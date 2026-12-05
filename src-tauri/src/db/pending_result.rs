//! Diario de emergencia para resultados que SQLite no pudo confirmar.
//! Se guarda dentro del perfil actual, no en diagnósticos ni en reportes.
use super::{Db, Message};
use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use rusqlite::{Connection, OptionalExtension};
use std::{fs, path::{Path, PathBuf}};

/// La identidad forma parte de SQLite, pero se renueva ANTES de confirmar una
/// restauración. Así un fichero residual de la generación anterior no puede
/// aplicarse a una instantánea histórica, ni siquiera si contiene el mismo ID.
pub(super) fn open_owner(conn: &Connection, restored: bool) -> Result<String> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS pending_result_owner(id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT NOT NULL)")?;
    if restored {
        // El marcador de restauración se retirará después: la identidad debe
        // quedar durable incluso si se interrumpe el proceso en ese intervalo.
        conn.pragma_update(None, "synchronous", "FULL")?;
        let written = conn.execute("INSERT INTO pending_result_owner VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET generation=excluded.generation", [crate::util::new_id()]);
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        written?;
    } else {
        conn.execute("INSERT OR IGNORE INTO pending_result_owner VALUES(1,?1)", [crate::util::new_id()])?;
    }
    let owner: String = conn.query_row("SELECT generation FROM pending_result_owner WHERE id=1", [], |r| r.get(0))?;
    if uuid::Uuid::parse_str(&owner).context("Identidad de recuperación inválida")?.to_string() != owner {
        bail!("Identidad de recuperación no canónica.");
    }
    Ok(owner)
}

#[derive(PartialEq, Eq, Debug)]
enum Disposition { Pending, Confirmed, Obsolete }

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct PendingResult {
    pub conversation_id: String,
    pub message_id: String,
    pub queue_entry: Option<String>,
    pub content: String,
    pub items: Value,
    pub status: String,
    pub error: Option<String>,
    pub usage: Value,
    pub model: Option<String>,
}

impl PendingResult {
    fn file_name(&self) -> Result<String> {
        let id = uuid::Uuid::parse_str(&self.message_id)?;
        if !matches!(self.status.as_str(), "done" | "failed" | "cancelled" | "interrupted") {
            bail!("Estado de resultado pendiente inválido.");
        }
        Ok(format!("{id}.json"))
    }

    fn disposition(&self, db: &Db) -> Result<Disposition> {
        // No confundir ausencia de fila con error SQL: un fallo de lectura debe
        // impedir reconciliar, no descartar un resultado todavía recuperable.
        let existing = db.conn.lock().query_row("SELECT * FROM messages WHERE id=?1", [&self.message_id], super::map_message).optional()?;
        let Some(existing) = existing else { return Ok(Disposition::Obsolete) };
        if existing.conversation_id != self.conversation_id || existing.role != "assistant" {
            return Ok(Disposition::Obsolete);
        }
        if existing.status != "running" {
            let items = super::artifacts::checkpoint_items(&db.conn.lock(), &self.message_id, &self.items)?;
            if existing.status == self.status && existing.content == self.content && existing.items == items
                && existing.error == self.error && existing.usage == self.usage
                && self.model.as_ref().map_or(true, |m| existing.model.as_ref() == Some(m)) {
                return Ok(Disposition::Confirmed);
            }
            return Ok(Disposition::Obsolete);
        }
        Ok(Disposition::Pending)
    }

    pub fn commit(&self, db: &Db) -> Result<Message> {
        match self.disposition(db)? {
            Disposition::Confirmed => return db.get_message(&self.message_id),
            Disposition::Obsolete => bail!("La identidad del resultado pendiente no coincide con el mensaje."),
            Disposition::Pending => {}
        }
        db.finish_run(&self.conversation_id, &self.message_id, self.queue_entry.as_deref(), &self.content,
            &self.items, &self.status, self.error.as_deref(), &self.usage, self.model.as_deref())
    }

    fn directory(db: &Db) -> Option<PathBuf> {
        db.data_dir().map(|dir| dir.join("pending-results").join(&db.pending_result_owner))
    }

    fn check_directory(dir: &Path) -> Result<()> {
        for path in [dir.parent().context("Ruta de diario inválida")?, dir] {
            let meta = fs::symlink_metadata(path)?;
            if !meta.is_dir() || meta.file_type().is_symlink() {
                bail!("El directorio del diario no puede ser un enlace.");
            }
        }
        Ok(())
    }

    fn path(&self, db: &Db) -> Result<Option<PathBuf>> {
        let Some(dir) = Self::directory(db) else { return Ok(None) };
        Ok(Some(dir.join(self.file_name()?)))
    }

    pub fn spool(&self, db: &Db) -> Result<()> {
        let Some(path) = self.path(db)? else { return Ok(()) };
        let dir = path.parent().ok_or_else(|| anyhow!("Ruta de diario inválida"))?;
        let parent = dir.parent().context("Ruta de diario inválida")?;
        for folder in [parent, dir] {
            match fs::create_dir(folder) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error.into()),
            }
            let meta = fs::symlink_metadata(folder)?;
            if !meta.is_dir() || meta.file_type().is_symlink() { bail!("Directorio de diario inválido."); }
        }
        if path.exists() {
            if fs::symlink_metadata(&path)?.file_type().is_symlink() { bail!("Diario enlazado."); }
            let previous: Self = serde_json::from_reader(fs::File::open(&path)?)?;
            if &previous != self { bail!("Ya existe un diario distinto; se conservan ambas copias."); }
            return Ok(());
        }
        let tmp = dir.join(format!(".{}.tmp", crate::util::new_id()));
        let result = (|| -> Result<()> {
            let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
            serde_json::to_writer(&mut file, self)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&tmp, &path)?;
            Ok(())
        })();
        if result.is_err() { let _ = fs::remove_file(&tmp); }
        result
    }

    pub fn discard_committed_spool(&self, db: &Db) -> Result<()> {
        if self.disposition(db)? != Disposition::Confirmed {
            bail!("No se puede retirar un resultado sin confirmación.");
        }
        let Some(path) = self.path(db)? else { return Ok(()) };
        if !path.exists() { return Ok(()) }
        Self::check_directory(path.parent().context("Ruta de diario inválida")?)?;
        if fs::symlink_metadata(&path)?.file_type().is_symlink() { bail!("Diario enlazado."); }
        let stored: Self = serde_json::from_reader(fs::File::open(&path)?)?;
        if &stored != self { bail!("El diario no coincide con el resultado guardado."); }
        fs::remove_file(path)?;
        Ok(())
    }
}

fn quarantine(path: &Path) {
    let target = path.with_extension(format!("{}.obsolete", crate::util::new_id()));
    if fs::rename(path, target).is_err() {
        eprintln!("No se pudo retirar un diario de resultado obsoleto.");
    }
}

impl Db {
    /// Antes de convertir mensajes running en interrumpidos: nunca reenvía solicitudes.
    pub(super) fn recover_pending_results(&self) -> Result<()> {
        self.recover_pending_results_with(|pending, db| pending.discard_committed_spool(db))
    }

    fn recover_pending_results_with(&self, cleanup: impl Fn(&PendingResult, &Db) -> Result<()>) -> Result<()> {
        let Some(dir) = PendingResult::directory(self) else { return Ok(()) };
        if !dir.try_exists()? { return Ok(()) }
        PendingResult::check_directory(&dir)?;
        for file in fs::read_dir(&dir)? {
            let file = file?;
            let path = file.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") { continue; }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()).filter(|s|
                uuid::Uuid::parse_str(s).is_ok_and(|id| id.to_string() == *s)) else {
                quarantine(&path);
                continue;
            };
            let status: Option<(String, String)> = self.conn.lock().query_row(
                "SELECT role,status FROM messages WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)),
            ).optional()?;
            // Si la fila no existe (p. ej. eliminación confirmada), el fichero
            // ya no puede ser propietario de una recuperación, aunque esté bloqueado.
            if status.as_ref().is_none_or(|(role, _)| role != "assistant") {
                quarantine(&path);
                continue;
            }
            let unresolved = status.as_ref().is_some_and(|(_, status)| status == "running");
            let loaded = (|| -> Result<PendingResult> {
                if !file.file_type()?.is_file() { bail!("Archivo de recuperación no válido."); }
                Ok(serde_json::from_reader(fs::File::open(&path)?)?)
            })();
            let pending = match loaded {
                Ok(pending) => pending,
                Err(error) if unresolved => return Err(error.context("No se pudo leer un resultado pendiente; se conserva el archivo.")),
                Err(_) => { quarantine(&path); continue; }
            };
            let expected_name = pending.file_name();
            if expected_name.as_ref().ok().map(String::as_str) != path.file_name().and_then(|n| n.to_str()) {
                if unresolved { bail!("La identidad del archivo de recuperación no coincide."); }
                quarantine(&path);
                continue;
            }
            match pending.disposition(self)? {
                Disposition::Obsolete => {
                    // Conservar fuera de la cola de recuperación. Si el sistema
                    // impide moverlo, sigue siendo obsoleto y no bloquea el arranque.
                    quarantine(&path);
                    continue;
                }
                Disposition::Pending => { pending.commit(self).context("No se pudo recuperar el resultado pendiente; se conserva el archivo.")?; }
                Disposition::Confirmed => {}
            }
            // La entrega nativa no se reconstruye por aproximación. El siguiente turno
            // se resolverá con el cursor previo y la pausa de cola correspondiente.
            if cleanup(&pending, self).is_err() {
                eprintln!("El resultado está confirmado; queda pendiente retirar su diario.");
            }
        }
        Ok(())
    }

    /// Se llama después del DELETE confirmado, bajo la reserva de ciclo de vida.
    /// No toca journals de otras conversaciones ni vuelve a ejecutar resultados.
    pub(super) fn retire_deleted_result_spools(&self, conversations: &[String]) {
        let Some(dir) = PendingResult::directory(self) else { return };
        if !dir.exists() || PendingResult::check_directory(&dir).is_err() { return; }
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json")
                || !entry.file_type().is_ok_and(|t| t.is_file()) { continue; }
            let parsed = fs::File::open(&path).ok().and_then(|file| serde_json::from_reader::<_, PendingResult>(file).ok());
            if parsed.as_ref().is_some_and(|p| conversations.contains(&p.conversation_id))
                && fs::remove_file(&path).is_err() {
                quarantine(&path);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn recupera_resultado_sin_duplicar_tras_fallo_y_reinicio() {
        let dir = std::env::temp_dir().join(format!("duovra-pending-{}", crate::util::new_id()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let db = Db::open(&path).unwrap();
        db.create_project("p", "QA", ".").unwrap();
        db.create_conversation("c", "p", None).unwrap();
        let id = crate::util::new_id();
        db.insert_message(&id, "c", "assistant", Some("codex"), Some("qa"), None, "checkpoint", "running", &Value::Null, &json!([])).unwrap();
        let pending = PendingResult { conversation_id: "c".into(), message_id: id.clone(), queue_entry: None,
            content: "respuesta completa".into(), items: json!([{"id":"t","kind":"text","text":"respuesta completa"}]),
            status: "done".into(), error: None, usage: Value::Null, model: None };
        db.conn.lock().execute_batch("CREATE TRIGGER pending_fail BEFORE UPDATE OF status ON messages WHEN NEW.status='done' BEGIN SELECT RAISE(FAIL,'QA'); END;").unwrap();
        assert!(pending.commit(&db).is_err());
        pending.spool(&db).unwrap();
        db.conn.lock().execute_batch("DROP TRIGGER pending_fail").unwrap();
        drop(db);
        let db = Db::open(&path).unwrap();
        assert_eq!(db.get_message(&id).unwrap().content, pending.content);
        assert_eq!(db.list_messages("c").unwrap().len(), 1);
        assert!(!pending.path(&db).unwrap().unwrap().exists());
        // Crash después del commit y antes de eliminar el archivo: no se duplica.
        pending.spool(&db).unwrap();
        drop(db);
        let db = Db::open(&path).unwrap();
        assert_eq!(db.list_messages("c").unwrap().len(), 1);
        drop(db);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn diario_confirmado_sin_poder_borrarse_no_bloquea_ni_resucita_conversacion() {
        let dir = std::env::temp_dir().join(format!("duovra-pending-{}", crate::util::new_id()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let db = Db::open(&path).unwrap();
        db.create_project("p", "QA", ".").unwrap();
        db.create_conversation("c", "p", None).unwrap();
        let id = crate::util::new_id();
        db.insert_message(&id, "c", "assistant", Some("codex"), Some("qa"), None, "", "running", &Value::Null, &json!([])).unwrap();
        let pending = PendingResult { conversation_id: "c".into(), message_id: id.clone(), queue_entry: None,
            content: "resultado".into(), items: json!([]), status: "done".into(), error: None, usage: Value::Null, model: None };
        pending.spool(&db).unwrap();
        pending.commit(&db).unwrap();
        for _ in 0..2 {
            db.recover_pending_results_with(|_, _| Err(anyhow!("QA: unlink denegado"))).unwrap();
            assert!(pending.path(&db).unwrap().unwrap().exists());
            assert_eq!(db.list_messages("c").unwrap().len(), 1);
        }
        db.delete_conversation("c").unwrap();
        // Simula un residual que no pudo retirarse durante DELETE.
        pending.spool(&db).unwrap();
        assert!(pending.path(&db).unwrap().unwrap().exists());
        drop(db);
        for _ in 0..2 {
            let db = Db::open(&path).unwrap();
            assert!(db.get_message(&id).is_err());
            assert!(!pending.path(&db).unwrap().unwrap().exists());
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restauracion_historica_no_reproduce_resultado_posterior_con_mismo_id() {
        let dir = std::env::temp_dir().join(format!("duovra-pending-{}", crate::util::new_id()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let db = Db::open(&path).unwrap();
        db.create_project("p", "QA", ".").unwrap();
        db.create_conversation("c", "p", None).unwrap();
        let id = crate::util::new_id();
        db.insert_message(&id, "c", "assistant", Some("codex"), Some("qa"), None, "checkpoint histórico", "running", &Value::Null, &json!([])).unwrap();
        let snapshot = dir.join("historica.duovra");
        crate::backup::write(&db, &snapshot).unwrap();
        let pending = PendingResult { conversation_id: "c".into(), message_id: id.clone(), queue_entry: None,
            content: "respuesta posterior".into(), items: json!([]), status: "done".into(), error: None, usage: Value::Null, model: None };
        pending.spool(&db).unwrap();
        pending.commit(&db).unwrap();
        let old = db.pending_result_owner.clone();
        let residual = pending.path(&db).unwrap().unwrap();
        crate::backup::stage(&snapshot, &dir).unwrap();
        drop(db);
        for _ in 0..2 {
            let db = Db::open(&path).unwrap();
            assert_ne!(db.pending_result_owner, old);
            let message = db.get_message(&id).unwrap();
            assert_eq!(message.content, "checkpoint histórico");
            assert_eq!(message.status, "interrupted");
            assert!(residual.exists());
            assert!(!pending.path(&db).unwrap().unwrap().exists());
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn diario_distinto_de_mensaje_final_se_conserva_sin_sobrescribir() {
        let dir = std::env::temp_dir().join(format!("duovra-pending-{}", crate::util::new_id()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let db = Db::open(&path).unwrap();
        db.create_project("p", "QA", ".").unwrap();
        db.create_conversation("c", "p", None).unwrap();
        let id = crate::util::new_id();
        db.insert_message(&id, "c", "assistant", Some("codex"), Some("qa"), None, "confirmado", "done", &Value::Null, &json!([])).unwrap();
        let pending = PendingResult { conversation_id: "c".into(), message_id: id.clone(), queue_entry: None,
            content: "distinto".into(), items: json!([]), status: "done".into(), error: None, usage: Value::Null, model: None };
        pending.spool(&db).unwrap();
        drop(db);
        for _ in 0..2 {
            let db = Db::open(&path).unwrap();
            assert_eq!(db.get_message(&id).unwrap().content, "confirmado");
            assert!(!pending.path(&db).unwrap().unwrap().exists());
            assert!(fs::read_dir(PendingResult::directory(&db).unwrap()).unwrap().any(|entry| entry.unwrap().path().extension().is_some_and(|ext| ext == "obsolete")));
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
