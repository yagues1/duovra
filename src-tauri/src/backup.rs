//! Copias de seguridad de los datos personales de Duovra y su restauración.
//!
//! Una copia es una base SQLite creada con `VACUUM INTO`: instantánea consistente, también con
//! el WAL activo, nunca una copia de archivos abiertos. Lleva una tabla `duovra_backup` con el
//! formato y se valida (integridad, formato, esquema y tablas) antes de publicarla o usarla.
//!
//! La restauración no sustituye nunca la base mientras Duovra la usa. Se valida y se prepara en
//! `restore/pending.duovra` con los agentes parados y se aplica al iniciar, con el bloqueo de
//! instancia ya tomado y antes de abrir los datos:
//! 1. Se guarda una copia del estado actual en `backups/antes-de-restaurar-*.duovra`.
//! 2. Se aparta la base anterior y la copia validada ocupa su lugar.
//! 3. Si la copia no abre, se devuelve la base anterior. Si no se pudo validar, se rechaza.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::{anyhow, bail, Context, Result};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::agents::Studio;
use crate::db::Db;
use crate::export::{ensure_extension, utc_stamp};
use crate::util::{new_id, now_ms};

/// Versión de la aplicación que escribe la copia (`CARGO_PKG_VERSION`).
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const EXTENSION: &str = "duovra";
const FORMAT: &str = "duovra-backup";
const FORMAT_VERSION: &str = "1";
/// Versión compartida con la inicialización de SQLite.
const MAX_SCHEMA_VERSION: i64 = crate::db::SCHEMA_VERSION;
const REQUIRED_TABLES: [&str; 4] = ["projects", "conversations", "messages", "settings"];
const RESTORE_DIR: &str = "restore";
const BACKUP_DIR: &str = "backups";
const PENDING: &str = "pending.duovra";
const APPLYING: &str = "applying.duovra";
const PREVIOUS: &str = "previous.sqlite3";
const TRANSACTION: &str = "transaction.json";
const NOTICE: &str = "last-restore.json";
const NOT_A_BACKUP: &str = "El archivo no es una copia de seguridad de Duovra.";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub created_at: Option<i64>,
    pub app_version: Option<String>,
    pub projects: i64,
    pub conversations: i64,
    pub messages: i64,
    pub backgrounds: i64,
}

/// Archivo de copia elegido en el selector y validado, pendiente de confirmar la restauración.
#[derive(Default)]
pub struct RestoreSelection(Mutex<(u64, Option<(PathBuf, [u8; 32])>)>);

/// `VACUUM INTO`: escribe una instantánea consistente de `conn` en `dest` (debe no existir).
pub(crate) fn snapshot_into(conn: &Connection, dest: &Path) -> Result<()> {
    let target = dest.to_str().context("La ruta de la copia no es válida.")?;
    conn.execute("VACUUM INTO ?1", [target])?;
    Ok(())
}

fn sync(path: &Path) -> Result<()> {
    std::fs::OpenOptions::new().write(true).open(path)?.sync_all()?;
    Ok(())
}

fn tmp_sibling(path: &Path) -> Result<PathBuf> {
    let name = path.file_name().and_then(|n| n.to_str()).context("Nombre de archivo no válido")?;
    Ok(path.with_file_name(format!(".{name}.{}.tmp", new_id())))
}

/// Publica `from` en `to`, sustituyendo el destino si ya existe.
fn publish(from: &Path, to: &Path) -> Result<()> {
    std::fs::rename(from, to).with_context(|| format!("No se pudo guardar el archivo en {}.", to.display()))
}

fn stamp_name(ms: i64) -> String {
    format!("{}-{}", utc_stamp(ms).replace([' ', ':'], "-"), &new_id()[..8])
}

/// Marca la copia con su formato. Deja la base en modo de diario clásico (sin WAL ajeno).
fn stamp(path: &Path, created_at: i64) -> Result<()> {
    let mut conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "DELETE")?;
    // VACUUM INTO also copies the metadata of a previously restored profile.
    // Replace it only in the private snapshot, never in the live database or source backup.
    let tx = conn.transaction()?;
    tx.execute_batch("DROP TABLE IF EXISTS duovra_backup; CREATE TABLE duovra_backup (key TEXT PRIMARY KEY, value TEXT NOT NULL);")?;
    for (key, value) in [
        ("format", FORMAT.to_string()),
        ("formatVersion", FORMAT_VERSION.to_string()),
        ("appVersion", APP_VERSION.to_string()),
        ("createdAt", created_at.to_string()),
    ] {
        tx.execute("INSERT INTO duovra_backup(key, value) VALUES(?1, ?2)", params![key, value])?;
    }
    tx.commit()?;
    conn.close().map_err(|(_, error)| error)?;
    Ok(())
}

fn table_exists(conn: &Connection, name: &str) -> Result<bool> {
    Ok(conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?1)", [name], |row| row.get(0))?)
}

fn count(conn: &Connection, table: &str) -> Result<i64> {
    Ok(conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row.get(0))?)
}

/// Ruta de SQLite en forma de URI: cada byte que no sea alfanumérico ni separador va codificado,
/// así espacios, `#`, `?`, `%` y acentos llegan intactos al motor.
fn encode_uri_path(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    let mut encoded = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b':' | b'.' | b'-' | b'_' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

/// Abre la copia solo para leerla. `immutable=1` impide que SQLite use o reproduzca un WAL o un
/// diario vecinos (p. ej. `copia.duovra-journal`) y garantiza que validar nunca modifica el archivo.
fn open_immutable(path: &Path) -> rusqlite::Result<Connection> {
    let uri = format!("file:{}?immutable=1", encode_uri_path(path));
    Connection::open_with_flags(uri, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX)
}

/// Valida una copia sin modificarla: integridad, marca de formato, esquema y tablas básicas.
pub fn inspect(path: &Path) -> Result<Summary> {
    let conn = open_immutable(path).map_err(|_| anyhow!(NOT_A_BACKUP))?;
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|_| anyhow!(NOT_A_BACKUP))?;
    if integrity != "ok" {
        bail!("La copia de seguridad está dañada y no se puede restaurar.");
    }
    if !table_exists(&conn, "duovra_backup")? {
        bail!(NOT_A_BACKUP);
    }
    let mut meta = std::collections::HashMap::new();
    {
        let mut statement = conn.prepare("SELECT key, value FROM duovra_backup")?;
        let rows = statement.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
        for row in rows {
            let (key, value) = row?;
            meta.insert(key, value);
        }
    }
    if meta.get("format").map(String::as_str) != Some(FORMAT) {
        bail!(NOT_A_BACKUP);
    }
    if meta.get("formatVersion").map(String::as_str) != Some(FORMAT_VERSION) {
        bail!("Esta copia usa un formato que esta versión de Duovra no entiende.");
    }
    let schema: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if schema > MAX_SCHEMA_VERSION {
        bail!("La copia se creó con una versión más reciente de Duovra. Actualiza Duovra antes de restaurarla.");
    }
    for table in REQUIRED_TABLES {
        if !table_exists(&conn, table)? {
            bail!(NOT_A_BACKUP);
        }
    }
    crate::db::artifacts::validate_backup(&conn)?;
    let backgrounds = if table_exists(&conn, "background_images")? { count(&conn, "background_images")? } else { 0 };
    Ok(Summary {
        created_at: meta.get("createdAt").and_then(|value| value.parse().ok()),
        app_version: meta.get("appVersion").cloned(),
        projects: count(&conn, "projects")?,
        conversations: count(&conn, "conversations")?,
        messages: count(&conn, "messages")?,
        backgrounds,
    })
}

/// Crea la copia en `dest`. Se escribe en un temporal y solo se publica si la validación pasa.
pub fn write(db: &Db, dest: &Path) -> Result<Summary> {
    let tmp = tmp_sibling(dest)?;
    let result: Result<Summary> = (|| {
        db.snapshot_to(&tmp)?;
        stamp(&tmp, now_ms())?;
        let summary = inspect(&tmp)?;
        sync(&tmp)?;
        publish(&tmp, dest)?;
        Ok(summary)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

/// Copia `source` a la cola de restauración tras validarla. No toca la base en uso.
fn fingerprint(path: &Path) -> Result<[u8; 32]> {
    let mut file = std::fs::File::open(path)?;
    let mut digest = ring::digest::Context::new(&ring::digest::SHA256);
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 { break; }
        digest.update(&buffer[..read]);
    }
    Ok(digest.finish().as_ref().try_into().expect("SHA256"))
}

fn inspect_confirmed(path: &Path) -> Result<(Summary, [u8; 32])> {
    let identity = fingerprint(path)?;
    let summary = inspect(path)?;
    if fingerprint(path)? != identity {
        bail!("La copia cambió mientras se preparaba. Vuelve a elegirla.");
    }
    Ok((summary, identity))
}

#[cfg(test)]
pub fn stage(source: &Path, data_dir: &Path) -> Result<Summary> {
    let (_, identity) = inspect_confirmed(source)?;
    stage_confirmed(source, data_dir, &identity)
}

fn stage_confirmed(source: &Path, data_dir: &Path, identity: &[u8; 32]) -> Result<Summary> {
    let restore = data_dir.join(RESTORE_DIR);
    std::fs::create_dir_all(&restore)?;
    if [TRANSACTION, APPLYING, PREVIOUS].iter().any(|name| restore.join(name).exists()) {
        bail!("Hay una restauración anterior sin reconciliar. Reinicia Duovra antes de continuar.");
    }
    let pending = restore.join(PENDING);
    let tmp = tmp_sibling(&pending)?;
    let result: Result<Summary> = (|| {
        std::fs::copy(source, &tmp)?;
        sync(&tmp)?;
        // Bind the exact bytes applied to the backup the user inspected, not just counts.
        if &fingerprint(&tmp)? != identity {
            bail!("La copia cambió mientras se preparaba. Vuelve a elegirla.");
        }
        let staged = inspect(&tmp)?;
        publish(&tmp, &pending)?;
        Ok(staged)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

fn write_atomic(path: &Path, contents: &[u8]) -> Result<()> {
    let tmp = tmp_sibling(path)?;
    let result = (|| {
        std::fs::write(&tmp, contents)?;
        sync(&tmp)?;
        publish(&tmp, path)
    })();
    if result.is_err() { let _ = std::fs::remove_file(&tmp); }
    result
}

fn write_notice(restore: &Path, notice: Value) -> Result<()> {
    std::fs::create_dir_all(restore)?;
    write_atomic(&restore.join(NOTICE), notice.to_string().as_bytes())
}

/// Deja la copia que no pudo aplicarse en `restore/` y avisa al iniciar. Los datos no cambian.
fn reject(restore: &Path, applying: &Path, error: &anyhow::Error) -> Result<()> {
    let target = restore.join(format!("rechazada-{}.{EXTENSION}", stamp_name(now_ms())));
    publish(applying, &target)?;
    write_notice(
        restore,
        json!({
            "status": "failed",
            "at": now_ms(),
            "error": format!("La copia no se restauró: {error:#}. Tus datos actuales se conservan."),
        }),
    )
}

/// Guarda una instantánea validada del estado actual antes de sustituirlo.
fn snapshot_current(db_path: &Path, data_dir: &Path) -> Result<PathBuf> {
    let backups = data_dir.join(BACKUP_DIR);
    std::fs::create_dir_all(&backups)?;
    let target = backups.join(format!("antes-de-restaurar-{}.{EXTENSION}", stamp_name(now_ms())));
    let tmp = tmp_sibling(&target)?;
    let result: Result<()> = (|| {
        let conn = Connection::open(db_path)?;
        // Vuelca el WAL a la base y lo elimina al cerrar: la instantánea es el estado completo.
        let busy: i64 = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))?;
        anyhow::ensure!(busy == 0, "checkpoint WAL ocupado: la base anterior sigue en uso por otro proceso");
        // VACUUM INTO conserva el modo de diario de la conexión de origen.
        // Con el propietario exclusivo adquirido, pasar a DELETE acredita
        // que no quedan lectores WAL antes de sustituir el archivo.
        let journal: String = conn.query_row("PRAGMA journal_mode=DELETE", [], |row| row.get(0))
            .context("no se pudo cerrar el diario de la base anterior")?;
        anyhow::ensure!(journal.eq_ignore_ascii_case("delete"), "no se pudo cerrar el diario de la base anterior");
        snapshot_into(&conn, &tmp)?;
        drop(conn);
        stamp(&tmp, now_ms())?;
        inspect(&tmp)?;
        sync(&tmp)?;
        publish(&tmp, &target)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result.map(|()| target)
}

fn sidecar(db_path: &Path, suffix: &str) -> PathBuf {
    let mut name = db_path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

/// Journal survives the rename of applying.duovra into the live database.
#[derive(Debug, Serialize, Deserialize)]
struct RestoreJournal {
    summary: Option<Summary>,
    safety: Option<PathBuf>,
    had_previous: bool,
    #[serde(default)]
    committed: bool,
    #[serde(default)]
    preserve_previous: bool,
    #[serde(default)]
    rollback: Option<(String, String)>, // error, rejected filename inside restore
}

impl RestoreJournal {
    fn save(&self, restore: &Path) -> Result<()> {
        write_atomic(&restore.join(TRANSACTION), &serde_json::to_vec(self)?)
    }
}

/// Resultado de aplicar una restauración; se cierra con `finish` o `rollback`.
pub(crate) struct Applied {
    journal: RestoreJournal,
}

/// Aplica una restauración preparada, si la hay. Devuelve `None` cuando no hay nada que aplicar
/// o cuando la copia se rechazó (en ese caso Duovra abre los datos actuales).
pub(crate) fn apply_pending(db_path: &Path) -> Result<Option<Applied>> {
    let Some(data_dir) = db_path.parent() else { return Ok(None) };
    let restore = data_dir.join(RESTORE_DIR);
    let pending = restore.join(PENDING);
    let applying = restore.join(APPLYING);
    let previous = restore.join(PREVIOUS);
    let marker = restore.join(TRANSACTION);
    if marker.exists() {
        let journal: RestoreJournal = serde_json::from_slice(&std::fs::read(&marker)?)
            .context("No se pudo leer el estado de la restauración; se conservan todos los archivos.")?;
        if journal.rollback.is_some() {
            Applied { journal }.resume_rollback(db_path)?;
            return Ok(None);
        }
        if !applying.exists() && pending.exists() && !previous.exists() && !journal.committed
            && db_path.exists() == journal.had_previous {
            // Interrupted after returning applying to pending, before removing the marker.
            std::fs::remove_file(&marker)?;
        } else if !applying.exists() {
            if !db_path.exists() || (journal.had_previous && !journal.committed && !previous.exists()) {
                bail!("Estado de restauración incompleto; se conservan las copias para recuperación.");
            }
            return Ok(Some(Applied { journal }));
        } else {
            if journal.committed || pending.exists() || (previous.exists() && db_path.exists()) {
                bail!("Estado de restauración ambiguo; se conservan todas las copias.");
            }
            // The replacement has not happened. Restore the old name, then retry safely.
            if previous.exists() {
                publish(&previous, db_path)?;
            } else if journal.had_previous && !db_path.exists() {
                bail!("No se encontró la base anterior de la restauración.");
            }
            publish(&applying, &pending)?;
            std::fs::remove_file(&marker)?;
        }
    } else if previous.exists() && !applying.exists() {
        // Legacy interrupted restore (1.0.11). Preserve the old file even if the new
        // database opens; its safety backup cannot be correlated with certainty.
        if !db_path.exists() {
            publish(&previous, db_path)?;
            write_notice(&restore, json!({"status":"failed","at":now_ms(),"error":"La restauración se interrumpió. Se recuperó la base anterior."}))?;
            return Ok(None);
        }
        let journal = RestoreJournal { summary: inspect(db_path).ok(), safety: None, had_previous: true, committed: false, preserve_previous: true, rollback: None };
        journal.save(&restore)?;
        return Ok(Some(Applied { journal }));
    }
    if applying.exists() {
        // Un intento interrumpido: la base apartada vuelve a su sitio y el encargo queda pendiente.
        if pending.exists() || (previous.exists() && db_path.exists()) {
            bail!("Estado de restauración ambiguo; se conservan todas las copias.");
        }
        if previous.exists() && !db_path.exists() {
            publish(&previous, db_path)?;
        }
        publish(&applying, &pending)?;
    }
    if !pending.exists() {
        return Ok(None);
    }
    publish(&pending, &applying)?;
    let summary = match inspect(&applying) {
        Ok(summary) => summary,
        Err(error) => return reject(&restore, &applying, &error).map(|()| None),
    };
    let safety = if db_path.exists() {
        match snapshot_current(db_path, data_dir) {
            Ok(path) => Some(path),
            Err(error) => return reject(&restore, &applying, &error).map(|()| None),
        }
    } else {
        None
    };
    if db_path.exists() && sidecar(db_path, "-wal").exists() {
        // La instantánea y el cierre ya volcaron el WAL; si sigue ahí, otro proceso usa la base.
        // No se toca nada: la restauración se rechaza y los datos actuales siguen intactos.
        return reject(&restore, &applying, &anyhow!("la base anterior sigue en uso por otro proceso")).map(|()| None);
    }
    // Los sidecars de la base sustituida (WAL, memoria compartida y diario) no pueden acompañar a la
    // copia: SQLite los reproduciría sobre el archivo nuevo. Si no hay base, son huérfanos.
    for suffix in ["-wal", "-shm", "-journal"] {
        let path = sidecar(db_path, suffix);
        if path.exists() { std::fs::remove_file(path)?; }
    }
    let moved = db_path.exists();
    let journal = RestoreJournal { summary: Some(summary), safety, had_previous: moved, committed: false, preserve_previous: false, rollback: None };
    // Persist the transaction before moving either database.
    journal.save(&restore)?;
    if moved {
        publish(db_path, &previous)?;
    }
    publish(&applying, db_path)?;
    Ok(Some(Applied { journal }))
}

impl Applied {
    /// La restauración abrió bien: se retira la base anterior y se deja constancia.
    pub(crate) fn finish(mut self, db_path: &Path) -> Result<()> {
        if let Some(dir) = db_path.parent() {
            let restore = dir.join(RESTORE_DIR);
            let previous = restore.join(PREVIOUS);
            self.journal.committed = true;
            self.journal.save(&restore)?;
            let notice = json!({
                "status": "restored",
                "at": now_ms(),
                "summary": self.journal.summary,
                "safetyCopy": self.journal.safety.as_ref().map(|path| path.to_string_lossy().into_owned()),
            });
            write_notice(&restore, notice)?;
            if previous.exists() {
                if self.journal.preserve_previous {
                    publish(&previous, &restore.join(format!("previous-recovered-{}.sqlite3", new_id())))?;
                } else {
                    // A normal restore always has a separate validated safety copy.
                    let safety = self.journal.safety.as_ref().context("No hay copia de seguridad anterior acreditada")?;
                    inspect(safety)?;
                    std::fs::remove_file(previous)?;
                }
            }
            std::fs::remove_file(restore.join(TRANSACTION))?;
        }
        Ok(())
    }

    /// La copia no abrió: se recupera la base anterior y se avisa.
    pub(crate) fn rollback(mut self, db_path: &Path, error: &anyhow::Error) -> Result<()> {
        let restore = db_path.parent().context("Ruta de datos inválida")?.join(RESTORE_DIR);
        if self.journal.had_previous && !restore.join(PREVIOUS).exists() {
            bail!("No se pudo recuperar la base anterior. Se conservan la base actual y la copia de seguridad: {error:#}");
        }
        self.journal.rollback = Some((format!("{error:#}"), format!("rechazada-{}.sqlite3", new_id())));
        self.journal.save(&restore)?;
        self.resume_rollback(db_path)
    }

    fn resume_rollback(self, db_path: &Path) -> Result<()> {
        let restore = db_path.parent().context("Ruta de datos inválida")?.join(RESTORE_DIR);
        let previous = restore.join(PREVIOUS);
        let (error, rejected) = self.journal.rollback.as_ref().context("Falta estado de rollback")?;
        let name = Path::new(rejected);
        if name.file_name().and_then(|n| n.to_str()) != Some(rejected.as_str()) || !rejected.starts_with("rechazada-") || !rejected.ends_with(".sqlite3") {
            bail!("Ruta de recuperación inválida.");
        }
        let target = restore.join(name);
        if previous.exists() || !self.journal.had_previous {
            if db_path.exists() {
                if target.exists() { bail!("Archivos de rollback ambiguos; se conservan."); }
                publish(db_path, &target)?;
            }
            // Preserve the rejected database and its sidecars as a coherent recovery artifact.
            for suffix in ["-wal", "-shm", "-journal"] {
                let source = sidecar(db_path, suffix);
                if source.exists() {
                    let dest = sidecar(&target, suffix);
                    if dest.exists() { bail!("Archivos de rollback ambiguos; se conservan."); }
                    publish(&source, &dest)?;
                }
            }
            if previous.exists() {
                publish(&previous, db_path).context("No se pudo recuperar la base anterior. Su copia de seguridad está en la carpeta backups.")?;
            }
        } else if !db_path.exists() || !target.exists() {
            bail!("No se encontró la base anterior; se conservan los archivos restantes.");
        }
        write_notice(&restore, json!({
            "status": "failed", "at": now_ms(),
            "error": format!("La copia no se pudo abrir ({error}). Tus datos anteriores se conservan."),
        }))?;
        std::fs::remove_file(restore.join(TRANSACTION))?;
        Ok(())
    }
}

/// Lee y consume el aviso de la última restauración para mostrarlo una vez.
pub fn take_notice(db: &Db) -> Option<Value> {
    let restore = db.data_dir()?.join(RESTORE_DIR);
    let path = restore.join(NOTICE);
    let raw = std::fs::read_to_string(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    serde_json::from_str(&raw).ok()
}

// ---------- Comandos ----------

type Res<T> = Result<T, String>;

fn e<E: std::fmt::Display>(err: E) -> String {
    format!("{err:#}")
}

/// Crea una copia en la ubicación que elija el usuario. Devuelve la ruta o `None` si cancela.
#[tauri::command]
pub async fn backup_create(app: AppHandle, studio: State<'_, Arc<Studio>>) -> Res<Option<String>> {
    let suggested = format!("duovra-copia-{}.{EXTENSION}", utc_stamp(now_ms()).replace([' ', ':'], "-"));
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Crear copia de seguridad de Duovra")
        .set_file_name(&suggested)
        .add_filter("Copia de seguridad de Duovra", &[EXTENSION])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = ensure_extension(picked.into_path().map_err(e)?, EXTENSION);
    let db = studio.db.clone();
    let written = path.clone();
    tauri::async_runtime::spawn_blocking(move || write(&db, &written))
        .await
        .map_err(e)?
        .map_err(e)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Elige una copia y la valida. Muestra su resumen antes de cualquier cambio.
#[tauri::command]
pub async fn backup_pick_restore(app: AppHandle, selection: State<'_, RestoreSelection>) -> Res<Option<Summary>> {
    let generation = {
        let mut state = selection.0.lock();
        state.0 = state.0.wrapping_add(1);
        state.1 = None;
        state.0
    };
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Restaurar copia de seguridad de Duovra")
        .add_filter("Copia de seguridad de Duovra", &[EXTENSION])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(e)?;
    let checked = path.clone();
    let (summary, identity) = tauri::async_runtime::spawn_blocking(move || inspect_confirmed(&checked)).await.map_err(e)?.map_err(e)?;
    let mut state = selection.0.lock();
    if state.0 != generation { return Err("La selección de copia cambió. Vuelve a elegirla.".into()); }
    state.1 = Some((path, identity));
    Ok(Some(summary))
}

/// Confirma la restauración: prepara la copia y reinicia Duovra para aplicarla.
#[tauri::command]
pub fn backup_confirm_restore(app: AppHandle, studio: State<'_, Arc<Studio>>, selection: State<'_, RestoreSelection>) -> Res<()> {
    let (source, identity) = selection.0.lock().1.take().ok_or("Selecciona primero una copia de seguridad.")?;
    let data_dir = studio.db.data_dir().ok_or("Esta instancia no tiene una carpeta de datos.")?;
    // Con los agentes parados y la copia validada, se reinicia para aplicarla antes de abrir los datos.
    studio.when_idle_for("restaurar una copia", || -> Result<()> {
        stage_confirmed(&source, &data_dir, &identity)?;
        studio.analytics(crate::telemetry::Event::Feature { feature: crate::telemetry::Feature::Restore });
        // Mantener la barrera hasta el reinicio: no aceptar nuevas ejecuciones
        // entre la escritura del encargo de restauración y el cambio de perfil.
        app.restart()
    }).map_err(e)?.map_err(e)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("duovra-{label}-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn seeded(dir: &Path, project: &str, messages: usize) -> Db {
        let db = Db::open(&dir.join("studio.sqlite3")).unwrap();
        db.create_project(project, project, "C:/tmp").unwrap();
        db.create_conversation(&format!("{project}-c"), project, Some("Tema")).unwrap();
        for index in 0..messages {
            db.insert_message(&format!("{project}-m{index}"), &format!("{project}-c"), "user", None, None, None, &format!("texto {index}"), "done", &json!(null), &json!([]))
                .unwrap();
        }
        db
    }

    fn user_texts(db: &Db, conversation: &str) -> Vec<String> {
        db.list_messages(conversation).unwrap().into_iter().map(|m| m.content).collect()
    }

    #[test]
    fn restauracion_rechaza_lector_wal_antiguo() {
        concurrent_restore_rejected(true);
    }

    #[test]
    fn restauracion_rechaza_conexion_wal_sin_transaccion() {
        concurrent_restore_rejected(false);
    }

    fn concurrent_restore_rejected(old_reader: bool) {
        let source = temp_dir("concurrent-source");
        let db = seeded(&source, "origen", 2);
        let copy = source.join("copia.duovra");
        write(&db, &copy).unwrap();
        drop(db);
        let target = temp_dir("concurrent-target");
        let path = target.join("studio.sqlite3");
        let db = seeded(&target, "actual", 3);
        drop(db);
        let writer = Connection::open(&path).unwrap();
        writer.pragma_update(None, "journal_mode", "WAL").unwrap();
        let reader = Connection::open(&path).unwrap();
        if old_reader {
            reader.execute_batch("BEGIN").unwrap();
        }
        let before: i64 = reader.query_row("SELECT count(*) FROM messages", [], |r| r.get(0)).unwrap();
        writer.execute("UPDATE messages SET content='synthetic concurrent update' WHERE id='actual-m0'", []).unwrap();
        drop(writer);
        let probe = Connection::open(&path).unwrap();
        probe.busy_timeout(std::time::Duration::ZERO).unwrap();
        let busy: i64 = probe.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0)).unwrap();
        assert_eq!(busy, i64::from(old_reader));
        if !old_reader {
            let mode = probe.query_row("PRAGMA journal_mode=DELETE", [], |r| r.get::<_, String>(0));
            assert!(!matches!(mode, Ok(ref m) if m.eq_ignore_ascii_case("delete")));
        }
        drop(probe);
        stage(&copy, &target).unwrap();
        assert!(apply_pending(&path).unwrap().is_none());
        let notice: Value = serde_json::from_slice(&std::fs::read(target.join(RESTORE_DIR).join(NOTICE)).unwrap()).unwrap();
        let expected = if old_reader { "checkpoint WAL ocupado" } else { "no se pudo cerrar el diario de la base anterior" };
        assert_eq!(notice["status"], "failed");
        assert!(notice["error"].as_str().unwrap().contains(expected), "{notice}");
        let backups = target.join(BACKUP_DIR);
        assert!(backups.read_dir().unwrap().next().is_none(), "no se debe publicar ninguna copia previa");
        assert!(path.exists());
        assert!(!target.join(RESTORE_DIR).join(PREVIOUS).exists());
        assert!(sidecar(&path, "-wal").exists());
        let count: i64 = reader.query_row("SELECT count(*) FROM messages", [], |r| r.get(0)).unwrap();
        assert_eq!(count, before);
        drop(reader);
        let restored = Db::open(&path).unwrap();
        assert_eq!(user_texts(&restored, "actual-c").len(), 3);
        assert!(user_texts(&restored, "actual-c").iter().any(|s| s == "synthetic concurrent update"));
        assert!(user_texts(&restored, "origen-c").is_empty());
        assert_eq!(take_notice(&restored).unwrap()["status"], "failed");
        drop(restored);
        std::fs::remove_dir_all(&source).unwrap();
        std::fs::remove_dir_all(&target).unwrap();
    }

    #[test]
    fn copia_incluye_el_wal_y_se_valida() {
        let dir = temp_dir("backup-create");
        let db = seeded(&dir, "a", 3);
        let copy = dir.join("copia.duovra");
        let summary = write(&db, &copy).unwrap();
        assert_eq!((summary.projects, summary.conversations, summary.messages), (1, 1, 3));
        assert_eq!(summary.app_version.as_deref(), Some(APP_VERSION));
        assert!(summary.created_at.is_some());
        let inspected = inspect(&copy).unwrap();
        assert_eq!(inspected.messages, 3, "los mensajes aún en el WAL forman parte de la copia");
        assert!(!dir.join(".copia.duovra").exists());
        drop(db);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rechaza_archivos_que_no_son_copias() {
        let dir = temp_dir("backup-reject");
        let db = seeded(&dir, "a", 1);
        let live = dir.join("studio.sqlite3");
        assert!(inspect(&live).is_err(), "la base viva no tiene marca de copia");
        let text = dir.join("texto.duovra");
        std::fs::write(&text, "no es una base de datos").unwrap();
        assert_eq!(inspect(&text).unwrap_err().to_string(), NOT_A_BACKUP);
        assert!(inspect(&dir.join("no-existe.duovra")).is_err());

        let copy = dir.join("copia.duovra");
        write(&db, &copy).unwrap();
        let future = dir.join("futura.duovra");
        std::fs::copy(&copy, &future).unwrap();
        Connection::open(&future).unwrap().pragma_update(None, "user_version", 99).unwrap();
        assert!(inspect(&future).unwrap_err().to_string().contains("más reciente"));
        drop(db);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rechaza_copias_truncadas_o_alteradas() {
        let dir = temp_dir("backup-corrupt");
        let db = seeded(&dir, "a", 40);
        let copy = dir.join("copia.duovra");
        write(&db, &copy).unwrap();
        let bytes = std::fs::read(&copy).unwrap();
        let truncated = dir.join("truncada.duovra");
        std::fs::write(&truncated, &bytes[..bytes.len() / 2]).unwrap();
        assert!(inspect(&truncated).is_err());
        drop(db);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn raw_message_count(path: &Path) -> i64 {
        Connection::open(path).unwrap().query_row("SELECT COUNT(*) FROM messages", [], |row| row.get(0)).unwrap()
    }

    #[test]
    fn preparar_no_aplica_hasta_el_arranque() {
        let source = temp_dir("restore-source");
        let source_db = seeded(&source, "origen", 2);
        let copy = source.join("copia.duovra");
        write(&source_db, &copy).unwrap();
        drop(source_db);

        let target = temp_dir("restore-target");
        let target_db = seeded(&target, "actual", 5);
        drop(target_db);

        let summary = stage(&copy, &target).unwrap();
        assert_eq!(summary.messages, 2);
        // La copia preparada no se aplica hasta el siguiente arranque: la base sigue intacta.
        assert_eq!(raw_message_count(&target.join("studio.sqlite3")), 5);
        assert!(target.join(RESTORE_DIR).join(PENDING).exists());
    }

    #[test]
    fn aplica_la_copia_en_el_siguiente_arranque() {
        let source = temp_dir("apply-source");
        let source_db = seeded(&source, "origen", 2);
        let copy = source.join("copia.duovra");
        write(&source_db, &copy).unwrap();
        drop(source_db);

        let target = temp_dir("apply-target");
        let target_db = seeded(&target, "actual", 5);
        drop(target_db);
        stage(&copy, &target).unwrap();

        let restored = Db::open(&target.join("studio.sqlite3")).unwrap();
        assert_eq!(user_texts(&restored, "origen-c").len(), 2, "llegan los datos de la copia");
        assert!(restored.list_conversations().unwrap().iter().all(|c| c.project_id == "origen"));
        assert!(restored.list_projects().unwrap().iter().all(|p| p.id == "origen"));
        let notice = take_notice(&restored).expect("aviso de restauración");
        assert_eq!(notice["status"], "restored");
        let safety = notice["safetyCopy"].as_str().expect("copia de seguridad previa");
        assert!(Path::new(safety).exists());
        assert!(take_notice(&restored).is_none(), "el aviso se muestra una sola vez");
        let previous = inspect(Path::new(safety)).unwrap();
        assert_eq!(previous.messages, 5, "el estado anterior queda en la copia previa");
        assert!(!target.join(RESTORE_DIR).join(PREVIOUS).exists());
        drop(restored);
        std::fs::remove_dir_all(&source).unwrap();
        std::fs::remove_dir_all(&target).unwrap();
    }

    #[test]
    fn restaurar_y_volver_a_crear_y_restaurar_copias() {
        let source = temp_dir("backup-repeat-source");
        let db = seeded(&source, "origen", 2);
        let a = source.join("a.duovra");
        write(&db, &a).unwrap();
        drop(db);
        let original = std::fs::read(&a).unwrap();
        let target = temp_dir("backup-repeat-target");
        drop(seeded(&target, "actual", 3));
        stage(&a, &target).unwrap();
        let path = target.join("studio.sqlite3");
        let restored = Db::open(&path).unwrap();
        let b = target.join("b.duovra");
        write(&restored, &b).unwrap();
        assert_eq!(inspect(&b).unwrap().messages, 2);
        assert_eq!(std::fs::read(&a).unwrap(), original);
        drop(restored);
        stage(&b, &target).unwrap();
        let restored = Db::open(&path).unwrap();
        assert_eq!(user_texts(&restored, "origen-c").len(), 2);
        let notice = take_notice(&restored).unwrap();
        assert_eq!(notice["status"], "restored");
        assert_eq!(inspect(Path::new(notice["safetyCopy"].as_str().unwrap())).unwrap().messages, 2);
        drop(restored);
        std::fs::remove_dir_all(source).unwrap();
        std::fs::remove_dir_all(target).unwrap();
    }

    #[test]
    fn confirma_el_contenido_exacto_aunque_los_recuentos_coincidan() {
        let source = temp_dir("backup-identity");
        let db = seeded(&source, "origen", 2);
        let copy = source.join("copia.duovra");
        write(&db, &copy).unwrap();
        drop(db);
        let (_, identity) = inspect_confirmed(&copy).unwrap();
        Connection::open(&copy).unwrap().execute("UPDATE messages SET content='otro texto'", []).unwrap();
        assert_eq!(inspect(&copy).unwrap().messages, 2);
        let target = temp_dir("backup-identity-target");
        assert!(stage_confirmed(&copy, &target, &identity).is_err());
        assert!(!target.join(RESTORE_DIR).join(PENDING).exists());
        let (_, identity) = inspect_confirmed(&copy).unwrap();
        assert!(stage_confirmed(&copy, &target, &identity).is_ok());
        std::fs::remove_dir_all(source).unwrap();
        std::fs::remove_dir_all(target).unwrap();
    }

    #[test]
    fn reinicio_entre_instalacion_y_apertura_reconcilia_o_revierte() {
        for incompatible in [false, true] {
            let source = temp_dir("restore-interrupted-source");
            let db = seeded(&source, "origen", 2);
            let copy = source.join("copia.duovra");
            write(&db, &copy).unwrap();
            drop(db);
            if incompatible {
                Connection::open(&copy).unwrap().execute_batch("DROP TABLE run_insights; CREATE TABLE run_insights (conflict INTEGER); PRAGMA user_version = 0;").unwrap();
            }
            let target = temp_dir("restore-interrupted-target");
            drop(seeded(&target, "actual", 4));
            stage(&copy, &target).unwrap();
            let path = target.join("studio.sqlite3");
            let restore = target.join(RESTORE_DIR);
            assert!(apply_pending(&path).unwrap().is_some());
            // Simulated interruption: no finish/rollback call, applying has been renamed.
            assert!(restore.join(TRANSACTION).exists());
            assert!(restore.join(PREVIOUS).exists());
            assert!(!restore.join(APPLYING).exists());
            let reopened = Db::open(&path).unwrap();
            let notice = take_notice(&reopened).unwrap();
            if incompatible {
                assert_eq!(notice["status"], "failed");
                assert_eq!(user_texts(&reopened, "actual-c").len(), 4);
            } else {
                assert_eq!(notice["status"], "restored");
                assert_eq!(user_texts(&reopened, "origen-c").len(), 2);
            }
            assert!(!restore.join(TRANSACTION).exists());
            assert!(!restore.join(PREVIOUS).exists());
            drop(reopened);
            std::fs::remove_dir_all(source).unwrap();
            std::fs::remove_dir_all(target).unwrap();
        }
    }

    #[test]
    fn una_copia_invalida_no_toca_los_datos_actuales() {
        let target = temp_dir("reject-target");
        let target_db = seeded(&target, "actual", 4);
        drop(target_db);
        let restore = target.join(RESTORE_DIR);
        std::fs::create_dir_all(&restore).unwrap();
        std::fs::write(restore.join(PENDING), b"basura").unwrap();

        let reopened = Db::open(&target.join("studio.sqlite3")).unwrap();
        assert_eq!(user_texts(&reopened, "actual-c").len(), 4);
        let notice = take_notice(&reopened).expect("aviso de rechazo");
        assert_eq!(notice["status"], "failed");
        assert!(notice["error"].as_str().unwrap().contains("Tus datos actuales se conservan"));
        assert!(!restore.join(PENDING).exists());
        drop(reopened);
        std::fs::remove_dir_all(&target).unwrap();
    }

    #[test]
    fn una_copia_que_no_abre_devuelve_los_datos_anteriores() {
        let source = temp_dir("rollback-source");
        let source_db = seeded(&source, "origen", 2);
        let copy = source.join("copia.duovra");
        write(&source_db, &copy).unwrap();
        drop(source_db);
        // Pasa la validación, pero la migración falla al abrirla (tabla en conflicto con el esquema).
        Connection::open(&copy)
            .unwrap()
            .execute_batch("DROP TABLE run_insights; CREATE TABLE run_insights (conflict INTEGER); PRAGMA user_version = 0;")
            .unwrap();

        let target = temp_dir("rollback-target");
        let target_db = seeded(&target, "actual", 4);
        drop(target_db);
        stage(&copy, &target).unwrap();

        let reopened = Db::open(&target.join("studio.sqlite3")).unwrap();
        assert_eq!(user_texts(&reopened, "actual-c").len(), 4, "la base anterior vuelve a abrirse intacta");
        let notice = take_notice(&reopened).expect("aviso de la copia no abierta");
        assert_eq!(notice["status"], "failed");
        assert!(notice["error"].as_str().unwrap().contains("no se pudo abrir"));
        assert!(!target.join(RESTORE_DIR).join(PREVIOUS).exists());
        drop(reopened);
        std::fs::remove_dir_all(&source).unwrap();
        std::fs::remove_dir_all(&target).unwrap();
    }

    #[test]
    fn wal_pendiente_de_un_cierre_brusco_entra_en_la_copia_previa() {
        let source = temp_dir("crash-source");
        let source_db = seeded(&source, "origen", 2);
        let copy = source.join("copia.duovra");
        write(&source_db, &copy).unwrap();
        drop(source_db);

        let target = temp_dir("crash-target");
        drop(seeded(&target, "actual", 4));
        let db_file = target.join("studio.sqlite3");
        let wal_file = target.join("studio.sqlite3-wal");
        // Un cierre brusco deja el mensaje solo en el WAL: se captura el estado de los dos archivos.
        let crash = temp_dir("crash-state");
        {
            let conn = Connection::open(&db_file).unwrap();
            conn.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
            conn.execute(
                "INSERT INTO messages(id, conversation_id, seq, role, content, status, created_at) VALUES('crash', 'actual-c', 99, 'user', 'pendiente', 'done', 0)",
                [],
            )
            .unwrap();
            std::fs::copy(&db_file, crash.join("main")).unwrap();
            std::fs::copy(&wal_file, crash.join("wal")).unwrap();
            assert!(wal_file.exists() && wal_file.metadata().unwrap().len() > 0);
        }
        // La conexión cerrada volcó el WAL; se devuelve el estado del cierre brusco.
        std::fs::copy(crash.join("main"), &db_file).unwrap();
        std::fs::copy(crash.join("wal"), &wal_file).unwrap();

        stage(&copy, &target).unwrap();
        let restored = Db::open(&db_file).unwrap();
        let notice = take_notice(&restored).expect("aviso de restauración");
        assert_eq!(notice["status"], "restored");
        let safety = PathBuf::from(notice["safetyCopy"].as_str().unwrap());
        assert_eq!(inspect(&safety).unwrap().messages, 5, "el mensaje del WAL forma parte de la copia previa");
        assert_eq!(user_texts(&restored, "origen-c").len(), 2);
        drop(restored);
        assert_eq!(raw_message_count(&db_file), 2, "el mensaje del WAL antiguo no contamina la base restaurada");
        std::fs::remove_dir_all(&source).unwrap();
        std::fs::remove_dir_all(&target).unwrap();
        std::fs::remove_dir_all(&crash).unwrap();
    }

    #[test]
    fn wal_shm_y_diario_huerfanos_no_alteran_la_restauracion() {
        let source = temp_dir("orphan-source");
        let source_db = seeded(&source, "origen", 2);
        let copy = source.join("copia.duovra");
        write(&source_db, &copy).unwrap();
        drop(source_db);

        let target = temp_dir("orphan-target");
        // No hay base: quedan sidecars de una base desaparecida con contenido ajeno.
        for suffix in ["-wal", "-shm", "-journal"] {
            std::fs::write(target.join(format!("studio.sqlite3{suffix}")), b"contenido ajeno que no es una base").unwrap();
        }
        stage(&copy, &target).unwrap();
        let restored = Db::open(&target.join("studio.sqlite3")).unwrap();
        assert_eq!(take_notice(&restored).expect("aviso")["status"], "restored");
        assert_eq!(user_texts(&restored, "origen-c").len(), 2);
        drop(restored);
        assert_eq!(raw_message_count(&target.join("studio.sqlite3")), 2);
        std::fs::remove_dir_all(&source).unwrap();
        std::fs::remove_dir_all(&target).unwrap();
    }

    #[test]
    fn validar_no_modifica_la_copia_ni_reproduce_su_diario() {
        let dir = temp_dir("inspect-journal");
        let db = seeded(&dir, "a", 3);
        let copy = dir.join("copia.duovra");
        write(&db, &copy).unwrap();
        drop(db);
        // Diario caliente real junto a la copia: se captura mientras una transacción sin confirmar lo escribe.
        let journal = dir.join("copia.duovra-journal");
        let saved = dir.join("journal-saved");
        {
            let conn = Connection::open(&copy).unwrap();
            conn.execute_batch("BEGIN EXCLUSIVE; CREATE TABLE ghost (x INTEGER);").unwrap();
            assert!(journal.exists(), "la transacción debe escribir su diario");
            std::fs::copy(&journal, &saved).unwrap();
            conn.execute_batch("ROLLBACK;").unwrap();
        }
        assert!(!journal.exists());
        std::fs::copy(&saved, &journal).unwrap();
        let before = std::fs::read(&copy).unwrap();
        let summary = inspect(&copy).unwrap();
        assert_eq!(summary.messages, 3, "el diario vecino no impide validar");
        assert_eq!(std::fs::read(&copy).unwrap(), before, "validar no cambia ni un byte de la copia");
        assert!(journal.exists(), "validar no retira ni reproduce el diario");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn valida_rutas_con_caracteres_especiales() {
        // Windows no admite `?` en nombres: `#`, `%`, espacios y acentos son los casos a cubrir.
        let dir = temp_dir("ruta #1 % ñ");
        let db = seeded(&dir, "a", 1);
        let copy = dir.join("copia #2 %.duovra");
        write(&db, &copy).unwrap();
        assert_eq!(inspect(&copy).unwrap().messages, 1);
        drop(db);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn restaurar_en_un_perfil_vacio_crea_los_datos() {
        let source = temp_dir("empty-source");
        let source_db = seeded(&source, "origen", 1);
        let copy = source.join("copia.duovra");
        write(&source_db, &copy).unwrap();
        drop(source_db);

        let target = temp_dir("empty-target");
        std::fs::create_dir_all(&target).unwrap();
        stage(&copy, &target).unwrap();
        let restored = Db::open(&target.join("studio.sqlite3")).unwrap();
        assert_eq!(restored.list_projects().unwrap().len(), 1);
        assert!(!target.join(BACKUP_DIR).exists(), "sin datos previos no hay nada que guardar");
        drop(restored);
        std::fs::remove_dir_all(&source).unwrap();
        std::fs::remove_dir_all(&target).unwrap();
    }

    #[test]
    fn duovra_1018_compatibilidad_sintetica_1017_y_backup() {
        let source = temp_dir("compat-1017-source");
        let source_path = source.join("studio.sqlite3");
        {
            let conn = Connection::open(&source_path).unwrap();
            conn.execute_batch(include_str!("db/fixtures/schema-1.0.16.sql")).unwrap();
            conn.execute_batch(r#"
                INSERT INTO projects VALUES('p17','Proyecto 1.0.17','C:/QA/p17',100,200);
                INSERT INTO conversations(id,project_id,title,created_at,updated_at,last_agent,last_model,last_effort,draft,agent_prefs,permission_prefs)
                  VALUES('c17','p17','Hilo 1.0.17',100,200,'codex','gpt-6-luna','high','Borrador 1.0.17',
                  '{"codex":{"model":"gpt-6-luna","effort":"high"},"claude":{"model":"haiku","effort":"medium"}}',
                  '{"codex":{"sandbox":"workspace-write","approval":"on-request"},"claude":{"mode":"manual"}}');
                INSERT INTO messages(id,conversation_id,seq,role,agent,content,created_at)
                  VALUES('u17','c17',1,'user','codex','Revisa la imagen',110);
                INSERT INTO messages(id,conversation_id,seq,role,agent,model,effort,content,items,created_at,completed_at)
                  VALUES('a17','c17',2,'assistant','codex','gpt-6-luna','high','Hecho','[]',120,130);
                INSERT INTO settings VALUES('defaults.effort.codex','"high"'),
                  ('duo.mode','"verified"'),
                  ('duo.architect','{"agent":"claude","model":"haiku","effort":"medium"}');
            "#).unwrap();
        }
        let db = Db::open(&source_path).unwrap();
        let mut item = json!({
            "id": "cmd-img-1",
            "kind": "command",
            "status": "completed",
            "result": {
                "content": [{
                    "type": "image",
                    "mimeType": "image/png",
                    "data": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
                }]
            }
        });
        db.tool_artifacts("a17", "codex", &mut item).unwrap();
        let artifact_id = item["artifacts"][0]["id"].as_str().unwrap().to_owned();
        let expected_img = db.read_tool_artifact(&artifact_id, "c17", "a17", "p17").unwrap();

        let copy = source.join("perfil-1017.duovra");
        write(&db, &copy).unwrap();
        drop(db);

        let target = temp_dir("compat-1017-target");
        drop(seeded(&target, "actual", 2));
        stage(&copy, &target).unwrap();

        let restored = Db::open(&target.join("studio.sqlite3")).unwrap();
        let convs = restored.list_conversations().unwrap();
        assert_eq!(convs.len(), 1);
        assert_eq!(convs[0].id, "c17");
        assert_eq!(convs[0].draft, "Borrador 1.0.17");
        assert_eq!(convs[0].last_model.as_deref(), Some("gpt-6-luna"));
        assert_eq!(convs[0].last_effort.as_deref(), Some("high"));
        assert_eq!(user_texts(&restored, "c17"), vec!["Revisa la imagen", "Hecho"]);
        assert_eq!(restored.get_setting("defaults.effort.codex"), Some(json!("high")));
        assert_eq!(restored.get_setting("duo.mode"), Some(json!("verified")));
        assert_eq!(restored.read_tool_artifact(&artifact_id, "c17", "a17", "p17").unwrap(), expected_img);
        let notice = take_notice(&restored).expect("aviso de restauración");
        assert_eq!(notice["status"], "restored");
        drop(restored);
        std::fs::remove_dir_all(&source).unwrap();
        std::fs::remove_dir_all(&target).unwrap();
    }
}
