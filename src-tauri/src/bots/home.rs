//! Carpeta persistente de cada bot: `<datos>/bots/<id>/work/{entregas,recibidos}`.

use anyhow::{anyhow, bail, Context, Result};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

const MAX_ATTACHMENT: u64 = 100 * 1024 * 1024;
const MAX_HANDOFF_BYTES: u64 = 10 * 1024 * 1024;
const MAX_HANDOFF_FILES: usize = 10;
const MAX_LISTED: usize = 200;
const MAX_ARTIFACT_BYTES: usize = 512 * 1024;
const MAX_META_BYTES: usize = 64 * 1024;
const MAX_TURN_ARTIFACTS: usize = 12;

/// `SOUL.md` y `MEMORY.md` en la raíz de `work/` son archivos de identidad/memoria sincronizados con SQLite.
pub fn is_meta_file(relative: &str) -> bool {
    let clean = relative.trim().replace('\\', "/");
    let clean = clean.trim_start_matches("./");
    !clean.contains('/') && (clean.eq_ignore_ascii_case("soul.md") || clean.eq_ignore_ascii_case("memory.md"))
}

fn read_meta_content(work: &Path, target_lower: &str) -> Option<String> {
    let entries = std::fs::read_dir(work).ok()?;
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        if !kind.is_file() || kind.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.eq_ignore_ascii_case(target_lower) {
            let bytes = std::fs::read(entry.path()).ok()?;
            let slice = if bytes.len() > MAX_META_BYTES { &bytes[..MAX_META_BYTES] } else { &bytes[..] };
            return Some(String::from_utf8_lossy(slice).into_owned());
        }
    }
    None
}

/// Instantánea del contenido exacto de `SOUL.md` y `MEMORY.md` en `work/` antes de lanzar un turno.
pub fn snapshot_meta_files(work: &Path) -> HashMap<String, String> {
    let mut out = HashMap::new();
    if let Some(soul) = read_meta_content(work, "soul.md") {
        out.insert("soul".to_owned(), soul);
    }
    if let Some(memory) = read_meta_content(work, "memory.md") {
        out.insert("memory".to_owned(), memory);
    }
    out
}

/// Detecta cambios directos escritos por el bot en `SOUL.md` o `MEMORY.md` durante el turno.
pub fn read_meta_changes(work: &Path, before: &HashMap<String, String>) -> (Option<String>, Option<(Option<String>, String)>) {
    let soul_changed = read_meta_content(work, "soul.md").and_then(|after| {
        let prev = before.get("soul").map(String::as_str);
        if prev != Some(after.as_str()) && !after.trim().is_empty() {
            Some(after)
        } else {
            None
        }
    });
    let memory_changed = read_meta_content(work, "memory.md").and_then(|after| {
        let prev = before.get("memory").cloned();
        if prev.as_deref() != Some(after.as_str()) && !after.trim().is_empty() {
            Some((prev, after))
        } else {
            None
        }
    });
    (soul_changed, memory_changed)
}

pub fn root(data: &Path) -> PathBuf {
    data.join("bots")
}

pub fn work(data: &Path, id: &str) -> PathBuf {
    root(data).join(id).join("work")
}

pub fn create(data: &Path, id: &str) -> Result<PathBuf> {
    let work = work(data, id);
    for dir in ["entregas", "recibidos"] {
        std::fs::create_dir_all(work.join(dir)).context("No se pudo crear la carpeta del bot")?;
    }
    Ok(work)
}

fn plain(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\").filter(|rest| !rest.starts_with("UNC")) {
        Some(rest) => PathBuf::from(rest),
        None => path,
    }
}

pub fn rooms_root(data: &Path) -> PathBuf {
    data.join("rooms")
}

pub fn room_run_dir(data: &Path, room_id: &str, run_id: &str) -> PathBuf {
    rooms_root(data).join(room_id).join("runs").join(run_id)
}

/// Crea una carpeta limpia y aislada para un encargo de equipo: `<datos>/rooms/<room_id>/runs/<run_id>/`.
pub fn create_room_run_dir(data: &Path, room_id: &str, run_id: &str) -> Result<PathBuf> {
    if uuid::Uuid::parse_str(room_id).is_err() || uuid::Uuid::parse_str(run_id).is_err() {
        bail!("Identificador de encargo no válido.");
    }
    let dir = room_run_dir(data, room_id, run_id);
    for sub in ["entregas", "recibidos"] {
        std::fs::create_dir_all(dir.join(sub)).context("No se pudo crear la carpeta del encargo")?;
    }
    let meta = std::fs::symlink_metadata(&dir)?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        bail!("La carpeta del encargo no es válida.");
    }
    let real_root = std::fs::canonicalize(rooms_root(data))?;
    let real_dir = std::fs::canonicalize(&dir)?;
    if !real_dir.starts_with(&real_root) {
        bail!("La carpeta del encargo no es válida.");
    }
    Ok(plain(real_dir))
}

/// Verifica que la carpeta de encargo pertenezca a `<datos>/rooms/<room_id>/runs/<run_id>` sin enlaces.
pub fn verify_room_run_dir(data: &Path, room_id: &str, run_id: &str) -> Result<PathBuf> {
    if uuid::Uuid::parse_str(room_id).is_err() || uuid::Uuid::parse_str(run_id).is_err() {
        bail!("Identificador de encargo no válido.");
    }
    let dir = room_run_dir(data, room_id, run_id);
    let meta = std::fs::symlink_metadata(&dir).map_err(|_| anyhow!("La carpeta del encargo no existe."))?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        bail!("La carpeta del encargo no es válida.");
    }
    let real_root = std::fs::canonicalize(rooms_root(data))?;
    let real_dir = std::fs::canonicalize(&dir)?;
    if !real_dir.starts_with(&real_root) {
        bail!("La carpeta del encargo no es válida.");
    }
    Ok(real_dir)
}

/// Borra la carpeta de un encargo que no llegó a ejecutarse (conversación con el Líder sin delegaciones).
pub fn remove_room_run_dir(data: &Path, room_id: &str, run_id: &str) -> Result<()> {
    if uuid::Uuid::parse_str(room_id).is_err() || uuid::Uuid::parse_str(run_id).is_err() {
        bail!("Identificador de encargo no válido.");
    }
    let dir = room_run_dir(data, room_id, run_id);
    let Ok(meta) = std::fs::symlink_metadata(&dir) else { return Ok(()) };
    let real_root = std::fs::canonicalize(rooms_root(data))?;
    let real_dir = std::fs::canonicalize(&dir)?;
    if !meta.is_dir() || meta.file_type().is_symlink() || !real_dir.starts_with(&real_root) {
        bail!("La carpeta del encargo es un enlace. Bórrala a mano.");
    }
    std::fs::remove_dir_all(&dir).context("No se pudo borrar la carpeta del encargo")
}

/// Borra los encargos en disco de una sala eliminada.
pub fn remove_room_dir(data: &Path, room_id: &str) -> Result<()> {
    if uuid::Uuid::parse_str(room_id).is_err() {
        bail!("Identificador de sala no válido.");
    }
    let dir = rooms_root(data).join(room_id);
    let Ok(meta) = std::fs::symlink_metadata(&dir) else { return Ok(()) };
    let real_root = std::fs::canonicalize(rooms_root(data))?;
    let real_dir = std::fs::canonicalize(&dir)?;
    if !meta.is_dir() || meta.file_type().is_symlink() || real_dir != real_root.join(room_id) {
        bail!("La carpeta de la sala es un enlace. Bórrala a mano.");
    }
    std::fs::remove_dir_all(&dir).context("No se pudo borrar la carpeta de la sala")
}

/// Guarda un archivo de texto dentro de `run_dir` (p. ej. respuesta completa o instrucción extensa)
/// sin pisar archivos existentes. Devuelve `(nombre_relativo, ruta_absoluta)`.
pub fn write_run_file(run_dir: &Path, file_name: &str, content: &str) -> Result<(String, PathBuf)> {
    if file_name.is_empty()
        || file_name.contains(['/', '\\', ':', '\0'])
        || file_name == "."
        || file_name == ".."
    {
        bail!("Nombre de archivo no válido: {file_name}");
    }
    let meta = std::fs::symlink_metadata(run_dir).context("La carpeta del encargo no existe")?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        bail!("La carpeta del encargo no es válida.");
    }
    let (stem, ext) = file_name
        .rsplit_once('.')
        .filter(|(s, _)| !s.is_empty())
        .map_or((file_name, String::new()), |(s, e)| (s, format!(".{e}")));
    let target = (1..)
        .map(|n| run_dir.join(if n == 1 { file_name.to_owned() } else { format!("{stem}-{n}{ext}") }))
        .find(|p| !p.exists())
        .expect("nombre libre");
    std::fs::write(&target, content).context("No se pudo guardar el archivo del encargo")?;
    let rel = target.file_name().and_then(|n| n.to_str()).unwrap_or(file_name).to_owned();
    Ok((rel, plain(std::fs::canonicalize(&target).unwrap_or(target))))
}

/// Carpetas pesadas o de clones locales que nunca deben indexarse como entregables.
fn is_excluded_work_dir(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name.to_ascii_lowercase().as_str(),
            "fuentes" | "node_modules" | "vendor" | "target"
        )
}

/// ¿Está en la carpeta de entregas? Un modelo puede haberla creado como `Entregas/`.
fn in_deliverables(relative: &str) -> bool {
    relative.split_once('/').is_some_and(|(top, _)| top.eq_ignore_ascii_case("entregas"))
}

/// Índice compacto de archivos disponibles en `dir`: `(ruta_relativa, tamaño_bytes)`.
/// Recorre `entregas/` primero para que nunca quede fuera del límite y excluye carpetas pesadas/clones
/// (`fuentes/`, `.git/`, `node_modules/`, `vendor/`, `target/`). Ordena `entregas/` primero, luego raíz
/// y deja `recibidos/` al final.
pub fn list_compact(dir: &Path) -> Vec<(String, u64)> {
    let mut found = vec![];
    let mut visited = HashSet::new();
    let lead = dir.join("entregas").is_dir();
    let mut walk = |start: PathBuf, skip_entregas: bool| {
        if !start.is_dir() {
            return;
        }
        let mut pending = vec![start];
        while let Some(cur) = pending.pop() {
            if found.len() >= 200 {
                break;
            }
            for entry in std::fs::read_dir(&cur).into_iter().flatten().flatten() {
                let Ok(kind) = entry.file_type() else { continue };
                if kind.is_symlink() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                if kind.is_dir() {
                    if is_excluded_work_dir(&name) || (skip_entregas && cur == dir && lead && name.eq_ignore_ascii_case("entregas")) {
                        continue;
                    }
                    pending.push(entry.path());
                } else if kind.is_file() {
                    let Ok(meta) = entry.metadata() else { continue };
                    let path = entry.path();
                    let rel = path.strip_prefix(dir).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                    if is_meta_file(&rel) || !visited.insert(rel.clone()) {
                        continue;
                    }
                    found.push((rel, meta.len()));
                }
                if found.len() >= 200 {
                    pending.clear();
                    break;
                }
            }
        }
    };
    walk(dir.join("entregas"), false);
    walk(dir.to_path_buf(), true);
    let rank = |rel: &str| if in_deliverables(rel) { 0u8 } else if rel.starts_with("recibidos/") { 2u8 } else { 1u8 };
    found.sort_by(|a, b| rank(&a.0).cmp(&rank(&b.0)).then_with(|| a.0.cmp(&b.0)));
    found.truncate(60);
    found
}

/// Comprueba si un archivo en la raíz de `run_dir` es un volcado interno de desborde del Líder.
fn is_internal_run_dump(relative: &str) -> bool {
    !relative.contains('/')
        && relative.starts_with("dispatch-")
        && (relative.ends_with("-instruction.md") || relative.ends_with("-context.md"))
}

/// Lista los entregables reales dentro de `run_dir` (`(ruta_relativa, tamaño_bytes, modified_ms)`),
/// priorizando `entregas/` y ordenando de más reciente a más antiguo. Omite enlaces simbólicos,
/// `recibidos/`, carpetas pesadas/clones (`fuentes/`, `.git/`, `node_modules/`, `vendor/`, `target/`),
/// `SOUL.md`/`MEMORY.md` y volcados internos de instrucciones.
pub fn list_run_deliverables(run_dir: &Path) -> Vec<(String, u64, i64)> {
    let mut found = vec![];
    let mut visited = HashSet::new();
    let lead = run_dir.join("entregas").is_dir();
    let mut walk = |start: PathBuf, skip_entregas: bool| {
        if !start.is_dir() {
            return;
        }
        let mut pending = vec![start];
        while let Some(dir) = pending.pop() {
            if found.len() >= 2_000 {
                break;
            }
            for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                let Ok(kind) = entry.file_type() else { continue };
                if kind.is_symlink() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                if kind.is_dir() {
                    if is_excluded_work_dir(&name)
                        || name.eq_ignore_ascii_case("recibidos")
                        || name.eq_ignore_ascii_case("inbox")
                        || (skip_entregas && dir == run_dir && lead && name.eq_ignore_ascii_case("entregas"))
                    {
                        continue;
                    }
                    pending.push(entry.path());
                } else if kind.is_file() {
                    if name.starts_with('.') {
                        continue;
                    }
                    let Ok(meta) = entry.metadata() else { continue };
                    let path = entry.path();
                    let rel = path.strip_prefix(run_dir).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                    if is_meta_file(&rel) || is_internal_run_dump(&rel) || !visited.insert(rel.clone()) {
                        continue;
                    }
                    let modified = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map_or(0, |d| d.as_millis() as i64);
                    found.push((rel, meta.len(), modified));
                }
                if found.len() >= 2_000 {
                    pending.clear();
                    break;
                }
            }
        }
    };
    walk(run_dir.join("entregas"), false);
    walk(run_dir.to_path_buf(), true);
    found.sort_by(|a, b| {
        let a_ent = in_deliverables(&a.0);
        let b_ent = in_deliverables(&b.0);
        b_ent.cmp(&a_ent).then_with(|| b.2.cmp(&a.2)).then_with(|| a.0.cmp(&b.0))
    });
    found
}

/// Lista solo los entregables reales dentro de `<run_dir>/entregas/` (para entrega parcial de 0 tokens).
pub fn list_entregas_deliverables(run_dir: &Path) -> Vec<(String, u64, i64)> {
    list_run_deliverables(run_dir)
        .into_iter()
        .filter(|(rel, _, _)| in_deliverables(rel))
        .collect()
}

/// Comprueba que una ruta relativa exista dentro de `run_dir` sin traversal ni symlinks.
pub fn resolve_in_run_dir(run_dir: &Path, relative: &str) -> Option<String> {
    let clean = relative.trim().replace('\\', "/");
    let clean = clean.trim_start_matches("./");
    if verify_relative_no_symlink(run_dir, clean).is_ok() {
        return Some(clean.to_owned());
    }
    if !clean.contains('/') {
        let in_entregas = format!("entregas/{clean}");
        if verify_relative_no_symlink(run_dir, &in_entregas).is_ok() {
            return Some(in_entregas);
        }
    }
    None
}

/// Copia los adjuntos a `recibidos/`: el bot trabaja con ellos sin recibir permiso sobre su carpeta de origen.
/// Todos o ninguno: se comprueban antes de empezar y, si una copia falla, se retiran las anteriores.
pub fn receive(work: &Path, paths: &[String]) -> Result<Vec<String>> {
    let inbox = work.join("recibidos");
    std::fs::create_dir_all(&inbox)?;
    let mut sources = vec![];
    for path in paths {
        let source = Path::new(path);
        let name = source.file_name().and_then(|n| n.to_str()).ok_or_else(|| anyhow!("Adjunto no válido: {path}"))?;
        let meta = std::fs::metadata(source).with_context(|| format!("No se encuentra {name}"))?;
        if meta.is_dir() {
            bail!("«{name}» es una carpeta. Añádela en el perfil del bot, en Carpetas.");
        }
        if meta.len() > MAX_ATTACHMENT {
            bail!("«{name}» supera 100 MB. Añade su carpeta en el perfil del bot.");
        }
        sources.push((source, name));
    }
    let mut copies: Vec<String> = vec![];
    for (source, name) in sources {
        let (stem, extension) = name.rsplit_once('.').filter(|(stem, _)| !stem.is_empty()).map_or((name, String::new()), |(s, e)| (s, format!(".{e}")));
        let target = (1..).map(|n| inbox.join(if n == 1 { name.to_owned() } else { format!("{stem} ({n}){extension}") }))
            .find(|p| !p.exists()).expect("nombre libre");
        copies.push(target.to_string_lossy().into_owned());
        if let Err(err) = std::fs::copy(source, &target) {
            discard(&copies);
            return Err(err).with_context(|| format!("No se pudo copiar {name}"));
        }
    }
    Ok(copies)
}

/// Retira las copias de un envío que no salió adelante.
pub fn discard(copies: &[String]) {
    for copy in copies {
        if let Err(err) = std::fs::remove_file(copy) {
            if err.kind() != std::io::ErrorKind::NotFound {
                eprintln!("No se pudo retirar la copia {copy}: {err}");
            }
        }
    }
}

/// Archivos de la carpeta, los más recientes primero. No sigue enlaces ni entra en carpetas ocultas.
pub fn list(work: &Path) -> Vec<Value> {
    let mut found = vec![];
    let mut pending = vec![work.to_path_buf()];
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name().to_string_lossy().into_owned();
            if kind.is_dir() && !name.starts_with('.') && name != "node_modules" {
                pending.push(entry.path());
            } else if kind.is_file() {
                let Ok(meta) = entry.metadata() else { continue };
                let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
                let path = entry.path();
                let relative = path.strip_prefix(work).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                found.push((modified, json!({ "path": relative, "size": meta.len(), "modifiedAt": modified })));
            }
            // Una carpeta enorme no puede bloquear la interfaz.
            if found.len() > 5_000 { pending.clear(); break; }
        }
    }
    found.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));
    found.into_iter().take(MAX_LISTED).map(|(_, v)| v).collect()
}

/// Verifica que la ruta `work` pertenezca de verdad a `<datos>/bots/<id>/work` y no sea un enlace.
pub fn verify_work(data: &Path, id: &str, work_path: &Path) -> Result<PathBuf> {
    if uuid::Uuid::parse_str(id).is_err() {
        bail!("Identificador de bot no válido.");
    }
    let expected = work(data, id);
    std::fs::create_dir_all(&expected).context("No se pudo preparar la carpeta del bot")?;
    let meta = std::fs::symlink_metadata(&expected)?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        bail!("La carpeta del bot no es válida.");
    }
    let real_expected = std::fs::canonicalize(&expected)?;
    let real_work = std::fs::canonicalize(work_path).map_err(|_| anyhow!("La carpeta del bot no existe."))?;
    let real_root = std::fs::canonicalize(root(data))?;
    if real_work != real_expected || !real_work.starts_with(&real_root) {
        bail!("La carpeta indicada no pertenece a este bot.");
    }
    Ok(real_work)
}

/// Ruta real de un archivo del bot, sin salir de su carpeta.
pub fn file(work: &Path, relative: &str) -> Result<PathBuf> {
    let base = std::fs::canonicalize(work)?;
    let real = std::fs::canonicalize(work.join(relative)).map_err(|_| anyhow!("El archivo ya no existe."))?;
    if !real.starts_with(&base) {
        bail!("Ese archivo no está en la carpeta del bot.");
    }
    Ok(real)
}

/// Borra la carpeta de un bot. Solo si es de verdad `bots/<id>` y no un enlace a otro sitio.
pub fn remove(data: &Path, id: &str) -> Result<()> {
    if uuid::Uuid::parse_str(id).is_err() {
        bail!("Identificador de bot no válido.");
    }
    let dir = root(data).join(id);
    let Ok(meta) = std::fs::symlink_metadata(&dir) else { return Ok(()) };
    let real = std::fs::canonicalize(&dir)?;
    if !meta.is_dir() || meta.file_type().is_symlink() || real != std::fs::canonicalize(root(data))?.join(id) {
        bail!("La carpeta del bot es un enlace. Bórrala a mano.");
    }
    std::fs::remove_dir_all(&dir).context("No se pudo borrar la carpeta del bot")
}

/// Extensiones que el visor integrado de Duovra puede previsualizar con seguridad.
pub fn artifact_kind(path: &str) -> Option<&'static str> {
    let ext = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "md" | "markdown" | "mdx" => Some("markdown"),
        "json" | "jsonl" => Some("json"),
        "csv" | "tsv" => Some("csv"),
        "html" | "htm" => Some("html"),
        "txt" | "log" => Some("text"),
        "js" | "mjs" | "cjs" | "ts" | "tsx" | "jsx" | "py" | "rs" | "go" | "java" | "kt" | "cs" | "c" | "cpp" | "h" | "hpp"
        | "css" | "scss" | "sql" | "yaml" | "yml" | "toml" | "xml" | "sh" | "bash" | "ps1" | "bat" | "ini" | "svg" => Some("code"),
        _ => None,
    }
}

/// Instantánea ligera `(ruta_relativa -> (tamaño, modified_ms))` de `work/` para detectar entregas del turno.
/// Recorre `entregas/` primero y omite `recibidos/` y carpetas pesadas/clones
/// (`fuentes/`, `.git/`, `node_modules/`, `vendor/`, `target/`).
pub fn snapshot_work(work: &Path) -> HashMap<String, (u64, i64)> {
    let mut out = HashMap::new();
    let lead = work.join("entregas").is_dir();
    let mut walk = |start: PathBuf, skip_entregas: bool| {
        if !start.is_dir() || out.len() >= 3_000 {
            return;
        }
        let mut pending = vec![start];
        while let Some(dir) = pending.pop() {
            for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                let Ok(kind) = entry.file_type() else { continue };
                if kind.is_symlink() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                if kind.is_dir() {
                    if is_excluded_work_dir(&name)
                        || name.eq_ignore_ascii_case("recibidos")
                        || name.eq_ignore_ascii_case("inbox")
                        || (skip_entregas && dir == work && lead && name.eq_ignore_ascii_case("entregas"))
                    {
                        continue;
                    }
                    pending.push(entry.path());
                } else if kind.is_file() {
                    let Ok(meta) = entry.metadata() else { continue };
                    let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
                    let path = entry.path();
                    let relative = path.strip_prefix(work).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                    out.entry(relative).or_insert((meta.len(), modified));
                    if out.len() >= 3_000 {
                        return;
                    }
                }
            }
        }
    };
    walk(work.join("entregas"), false);
    walk(work.to_path_buf(), true);
    out
}

/// Parte de `path` que sigue a `folder/`, sin distinguir mayúsculas. Compara letra a letra: al pasar a
/// minúsculas, algunas (`İ`) ocupan más bytes y las posiciones de un texto ya no valen para el otro.
fn strip_folder<'a>(path: &'a str, folder: &str) -> Option<&'a str> {
    let mut rest = path.chars();
    for expected in folder.chars() {
        if !rest.next()?.to_lowercase().eq(expected.to_lowercase()) {
            return None;
        }
    }
    rest.as_str().strip_prefix('/')
}

/// Detecta archivos creados o actualizados en `work/` durante el turno.
pub fn detect_artifacts(work: &Path, before: &HashMap<String, (u64, i64)>, items: &Value) -> Vec<(String, u64, i64)> {
    let after = snapshot_work(work);
    let mut seen = HashSet::new();
    let mut found: Vec<(String, u64, i64)> = vec![];

    for (rel, &(size, modified)) in &after {
        if artifact_kind(rel).is_none() || is_meta_file(rel) {
            continue;
        }
        let changed = match before.get(rel) {
            None => true,
            Some(&(prev_size, prev_mod)) => prev_size != size || prev_mod != modified,
        };
        if changed && seen.insert(rel.clone()) {
            found.push((rel.clone(), size, modified));
        }
    }

    // Respaldo: si el bot modificó un archivo dentro de work/ en el mismo milisegundo con igual tamaño.
    let norm_work = work.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_owned();
    if let Some(arr) = items.as_array() {
        for item in arr {
            let mut candidates: Vec<String> = vec![];
            if let Some(changes) = item["changes"].as_array() {
                for c in changes {
                    if let Some(p) = c["path"].as_str() { candidates.push(p.to_owned()); }
                }
            }
            if let Some(p) = item["input"]["file_path"].as_str().or_else(|| item["input"]["path"].as_str()) {
                if matches!(item["tool"].as_str(), Some("Write" | "Edit" | "MultiEdit" | "NotebookEdit")) {
                    candidates.push(p.to_owned());
                }
            }
            for raw in candidates {
                let slash = raw.trim().replace('\\', "/");
                let rel = if let Some(rest) = strip_folder(&slash, &norm_work) {
                    rest.to_owned()
                } else if !slash.starts_with('/') && !slash.contains(':') && !slash.contains("..") {
                    slash
                } else {
                    continue;
                };
                if artifact_kind(&rel).is_some() && !is_meta_file(&rel) && !seen.contains(&rel) {
                    if let Some(&(size, modified)) = after.get(&rel) {
                        seen.insert(rel.clone());
                        found.push((rel, size, modified));
                    }
                }
            }
        }
    }

    found.sort_by(|a, b| {
        let a_ent = in_deliverables(&a.0);
        let b_ent = in_deliverables(&b.0);
        b_ent.cmp(&a_ent).then_with(|| b.2.cmp(&a.2)).then_with(|| a.0.cmp(&b.0))
    });
    found.truncate(MAX_TURN_ARTIFACTS);
    found
}

/// Slug seguro ASCII para subcarpetas `recibidos/de-<slug>/`.
pub fn slugify(name: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in name.trim().chars() {
        let mapped = match ch.to_ascii_lowercase() {
            'á' | 'à' | 'ä' | 'â' => Some('a'),
            'é' | 'è' | 'ë' | 'ê' => Some('e'),
            'í' | 'ì' | 'ï' | 'î' => Some('i'),
            'ó' | 'ò' | 'ö' | 'ô' => Some('o'),
            'ú' | 'ù' | 'ü' | 'û' => Some('u'),
            'ñ' => Some('n'),
            c if c.is_ascii_alphanumeric() => Some(c),
            _ => None,
        };
        if let Some(c) = mapped {
            out.push(c);
            prev_dash = false;
        } else if !out.is_empty() && !prev_dash {
            out.push('-');
            prev_dash = true;
        }
        if out.len() >= 32 {
            break;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() { "bot".to_owned() } else { trimmed.to_owned() }
}

/// Comprueba que una ruta relativa dentro de `base` no contenga traversal, prefijos absolutos ni symlinks en ningún tramo.
fn verify_relative_no_symlink(base: &Path, relative: &str) -> Result<PathBuf> {
    let clean = relative.trim().replace('\\', "/");
    let clean = clean.trim_start_matches("./");
    if clean.is_empty() || clean.starts_with('/') || clean.contains(':') || clean.contains('\0') {
        bail!("Ruta de archivo no válida para traspaso: {relative}");
    }
    let mut cur = base.to_path_buf();
    let mut depth = 0usize;
    for comp in Path::new(clean).components() {
        match comp {
            std::path::Component::Normal(part) => {
                cur.push(part);
                let meta = std::fs::symlink_metadata(&cur)
                    .with_context(|| format!("No se encuentra el archivo {clean}"))?;
                if meta.file_type().is_symlink() {
                    bail!("No se permiten enlaces simbólicos al pasar archivos entre bots: {clean}");
                }
                depth += 1;
            }
            _ => bail!("Ruta relativa no válida para traspaso: {relative}"),
        }
    }
    if depth == 0 {
        bail!("Ruta vacía para traspaso.");
    }
    let real_base = std::fs::canonicalize(base)?;
    let real_target = std::fs::canonicalize(&cur)?;
    if !real_target.starts_with(&real_base) {
        bail!("El archivo sale de la carpeta del bot origen: {clean}");
    }
    let meta = std::fs::symlink_metadata(&real_target)?;
    if !meta.is_file() || meta.file_type().is_symlink() {
        bail!("Solo se pueden pasar archivos normales entre bots: {clean}");
    }
    if meta.len() > MAX_HANDOFF_BYTES {
        bail!("«{clean}» supera el límite de 10 MB para traspasos entre bots.");
    }
    Ok(real_target)
}

/// Copia segura de archivos explícitos desde `bots/<from>/work/` hacia `bots/<to>/work/recibidos/de-<from_slug>/`.
/// Valida ambas carpetas con `verify_work`, rechaza symlinks y traversal, y nunca abre carpetas compartidas globales.
#[allow(clippy::too_many_arguments)]
pub fn handoff_files(
    data: &Path,
    from_bot_id: &str,
    from_work: &Path,
    from_bot_name: &str,
    to_bot_id: &str,
    to_work: &Path,
    relative_files: &[String],
) -> Result<Vec<String>> {
    if relative_files.is_empty() {
        return Ok(vec![]);
    }
    if relative_files.len() > MAX_HANDOFF_FILES {
        bail!("Demasiados archivos en una sola delegación (máximo {MAX_HANDOFF_FILES}).");
    }
    let safe_from = verify_work(data, from_bot_id, from_work)?;
    let safe_to = verify_work(data, to_bot_id, to_work)?;
    let slug = slugify(from_bot_name);
    let inbox = safe_to.join("recibidos");
    if let Ok(meta) = std::fs::symlink_metadata(&inbox) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            bail!("La carpeta recibidos/ del bot receptor no es válida.");
        }
    }
    let dest_dir = inbox.join(format!("de-{slug}"));
    if let Ok(meta) = std::fs::symlink_metadata(&dest_dir) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            bail!("La carpeta de entrega entre bots no es válida.");
        }
    }
    std::fs::create_dir_all(&dest_dir).context("No se pudo preparar la carpeta de entrega del bot receptor")?;

    let mut copied = Vec::with_capacity(relative_files.len());
    for rel in relative_files {
        let src = verify_relative_no_symlink(&safe_from, rel)?;
        let name = src
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| anyhow!("Nombre de archivo no válido: {rel}"))?;
        let (stem, extension) = name
            .rsplit_once('.')
            .filter(|(s, _)| !s.is_empty())
            .map_or((name, String::new()), |(s, e)| (s, format!(".{e}")));
        let target = (1..)
            .map(|n| dest_dir.join(if n == 1 { name.to_owned() } else { format!("{stem} ({n}){extension}") }))
            .find(|p| !p.exists())
            .expect("nombre libre");
        std::fs::copy(&src, &target).with_context(|| format!("No se pudo copiar {name} al bot receptor"))?;
        let rel_dest = target
            .strip_prefix(&safe_to)
            .unwrap_or(&target)
            .to_string_lossy()
            .replace('\\', "/");
        copied.push(rel_dest);
    }
    Ok(copied)
}

/// Lee un artefacto de `work/` de forma segura para el visor integrado.
pub fn read_artifact(work: &Path, relative: &str) -> Result<Value> {
    let clean_rel = relative.trim().replace('\\', "/");
    let kind = artifact_kind(&clean_rel).ok_or_else(|| anyhow!("Este tipo de archivo no se puede previsualizar aquí. Ábrelo en el sistema."))?;
    let real = file(work, &clean_rel)?;
    let meta = std::fs::metadata(&real)?;
    if !meta.is_file() {
        bail!("El artefacto no es un archivo.");
    }
    let bytes = std::fs::read(&real).context("No se pudo leer el archivo")?;
    let probe = &bytes[..bytes.len().min(8192)];
    if probe.contains(&0) {
        bail!("El archivo es binario. Ábrelo en el sistema.");
    }
    let truncated = bytes.len() > MAX_ARTIFACT_BYTES;
    let slice = if truncated { &bytes[..MAX_ARTIFACT_BYTES] } else { &bytes[..] };
    let content = String::from_utf8_lossy(slice).into_owned();
    let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
    let name = Path::new(&clean_rel).file_name().and_then(|n| n.to_str()).unwrap_or(&clean_rel).to_owned();
    let ext = Path::new(&clean_rel).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    Ok(json!({
        "path": clean_rel,
        "name": name,
        "ext": ext,
        "kind": kind,
        "size": meta.len(),
        "modifiedAt": modified,
        "content": content,
        "truncated": truncated,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn los_adjuntos_se_copian_sin_pisarse_y_el_borrado_no_sale_de_su_carpeta() {
        let data = std::env::temp_dir().join(format!("duovra-home-{}", uuid::Uuid::new_v4()));
        let id = uuid::Uuid::new_v4().to_string();
        let work = create(&data, &id).unwrap();
        let source = data.join("nota.txt");
        std::fs::write(&source, "hola").unwrap();
        let path = source.to_string_lossy().into_owned();
        let copies = receive(&work, &[path.clone(), path]).unwrap();
        assert!(copies[0].ends_with("nota.txt") && copies[1].ends_with("nota (2).txt"));
        assert!(receive(&work, &[data.to_string_lossy().into_owned()]).is_err(), "una carpeta no se adjunta");
        assert_eq!(list(&work).len(), 2);
        assert!(file(&work, "recibidos/nota.txt").is_ok());
        assert!(file(&work, "../../../nota.txt").is_err());
        assert!(verify_work(&data, &id, &work).is_ok());
        assert!(verify_work(&data, &id, &data).is_err());
        assert!(verify_work(&data, "../..", &work).is_err());
        assert!(remove(&data, "../..").is_err());
        remove(&data, &id).unwrap();
        assert!(source.exists() && !root(&data).join(&id).exists());
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn detecta_y_lee_artefactos_seguros_en_work() {
        let data = std::env::temp_dir().join(format!("duovra-art-{}", uuid::Uuid::new_v4()));
        let id = uuid::Uuid::new_v4().to_string();
        let work = create(&data, &id).unwrap();
        let before = snapshot_work(&work);

        std::fs::write(work.join("entregas/informe.md"), "# Informe\n\nTodo correcto.").unwrap();
        std::fs::write(work.join("entregas/binario.txt"), [0u8, 1, 2, 3]).unwrap();
        let detected = detect_artifacts(&work, &before, &json!([]));
        assert!(detected.iter().any(|(p, _, _)| p == "entregas/informe.md"));

        let read = read_artifact(&work, "entregas/informe.md").unwrap();
        assert_eq!(read["kind"], "markdown");
        assert_eq!(read["name"], "informe.md");
        assert!(read["content"].as_str().unwrap().contains("Todo correcto"));
        assert!(read_artifact(&work, "entregas/binario.txt").is_err(), "rechaza binarios");
        assert!(read_artifact(&work, "../../../etc/passwd").is_err(), "bloquea traversal");
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn handoff_copia_archivos_seguro_y_bloquea_traversal_y_tamanos() {
        let data = std::env::temp_dir().join(format!("duovra-handoff-{}", uuid::Uuid::new_v4()));
        let from_id = uuid::Uuid::new_v4().to_string();
        let to_id = uuid::Uuid::new_v4().to_string();
        let from_work = create(&data, &from_id).unwrap();
        let to_work = create(&data, &to_id).unwrap();

        std::fs::write(from_work.join("entregas/resumen.md"), "# Hola").unwrap();
        let outside = data.join("secreto.txt");
        std::fs::write(&outside, "privado").unwrap();

        let copied = handoff_files(&data, &from_id, &from_work, "Lía QA", &to_id, &to_work, &["entregas/resumen.md".into()]).unwrap();
        assert_eq!(copied, vec!["recibidos/de-lia-qa/resumen.md"]);
        assert_eq!(std::fs::read_to_string(to_work.join(&copied[0])).unwrap(), "# Hola");

        // Bloquea path traversal y rutas absolutas.
        assert!(handoff_files(&data, &from_id, &from_work, "Lía", &to_id, &to_work, &["../../../secreto.txt".into()]).is_err());
        assert!(handoff_files(&data, &from_id, &from_work, "Lía", &to_id, &to_work, &[outside.to_string_lossy().into_owned()]).is_err());

        // Bloquea si work no corresponde al bot real.
        assert!(handoff_files(&data, &from_id, &data, "Lía", &to_id, &to_work, &["secreto.txt".into()]).is_err());

        // Bloquea enlaces simbólicos (si el SO permite crear symlinks en este entorno).
        #[cfg(windows)]
        let link_res = std::os::windows::fs::symlink_file(&outside, from_work.join("entregas/enlace.txt"));
        #[cfg(unix)]
        let link_res = std::os::unix::fs::symlink(&outside, from_work.join("entregas/enlace.txt"));
        if link_res.is_ok() {
            assert!(
                handoff_files(&data, &from_id, &from_work, "Lía", &to_id, &to_work, &["entregas/enlace.txt".into()]).is_err(),
                "debe rechazar enlaces simbólicos al pasar archivos entre bots"
            );
        }

        // Bloquea archivo mayor de 10 MB.
        let big = from_work.join("entregas/grande.bin");
        let f = std::fs::File::create(&big).unwrap();
        f.set_len(MAX_HANDOFF_BYTES + 1).unwrap();
        drop(f);
        assert!(handoff_files(&data, &from_id, &from_work, "Lía", &to_id, &to_work, &["entregas/grande.bin".into()]).is_err());

        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn una_ruta_con_letras_que_cambian_de_longitud_en_minusculas_se_reconoce() {
        // «İ» ocupa dos bytes y su minúscula, tres.
        let work = std::env::temp_dir().join(format!("duovra-İİİ-{}", uuid::Uuid::new_v4())).join("work");
        std::fs::create_dir_all(work.join("entregas")).unwrap();
        std::fs::write(work.join("entregas/ñu.md"), "hola").unwrap();
        // Sin cambios de tamaño ni fecha: solo lo delata la herramienta que lo escribió.
        let before = snapshot_work(&work);
        let wrote = |path: String| json!([{ "tool": "Write", "input": { "file_path": path } }]);
        let path = work.join("entregas/ñu.md").to_string_lossy().into_owned();
        for path in [path.clone(), path.replace("duovra-", "DUOVRA-")] {
            let found = detect_artifacts(&work, &before, &wrote(path));
            assert_eq!(found.iter().map(|(p, ..)| p.as_str()).collect::<Vec<_>>(), ["entregas/ñu.md"]);
        }
        assert!(detect_artifacts(&work, &before, &wrote("C:/İ".into())).is_empty());
        let _ = std::fs::remove_dir_all(work.parent().unwrap());
    }

    #[test]
    fn snapshot_y_list_compact_priorizan_entregas_y_excluyen_clones_pesados() {
        let dir = std::env::temp_dir().join(format!("duovra-home-clean-{}", uuid::Uuid::new_v4()));
        for sub in ["entregas", "recibidos", "fuentes/repo", ".git/objects", "node_modules/pkg", "vendor/lib", "target/debug"] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        std::fs::write(dir.join("entregas/final.md"), "# Final").unwrap();
        std::fs::write(dir.join("borrador.md"), "borrador").unwrap();
        std::fs::write(dir.join("recibidos/adjunto.txt"), "adj").unwrap();
        std::fs::write(dir.join("fuentes/repo/main.rs"), "fn main() {}").unwrap();
        std::fs::write(dir.join(".git/objects/abc"), "git").unwrap();
        std::fs::write(dir.join("node_modules/pkg/index.js"), "js").unwrap();
        std::fs::write(dir.join("vendor/lib/a.go"), "go").unwrap();
        std::fs::write(dir.join("target/debug/app.d"), "d").unwrap();

        let compact: Vec<String> = list_compact(&dir).into_iter().map(|(p, _)| p).collect();
        assert_eq!(compact, vec!["entregas/final.md", "borrador.md", "recibidos/adjunto.txt"]);

        let snap = snapshot_work(&dir);
        assert!(snap.contains_key("entregas/final.md"));
        assert!(snap.contains_key("borrador.md"));
        for excluded in ["fuentes/repo/main.rs", ".git/objects/abc", "node_modules/pkg/index.js", "vendor/lib/a.go", "target/debug/app.d", "recibidos/adjunto.txt"] {
            assert!(!snap.contains_key(excluded), "no debe indexar {excluded}");
        }

        let entregas = list_entregas_deliverables(&dir);
        assert_eq!(entregas.iter().map(|(p, ..)| p.as_str()).collect::<Vec<_>>(), vec!["entregas/final.md"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn la_carpeta_de_entregas_se_reconoce_aunque_lleve_mayusculas() {
        let dir = std::env::temp_dir().join(format!("duovra-home-case-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("Entregas")).unwrap();
        std::fs::write(dir.join("Entregas/final.md"), "# Final").unwrap();
        std::fs::write(dir.join("borrador.md"), "borrador").unwrap();
        // En Windows se lista como `entregas/`; donde las mayúsculas cuentan, con su nombre real.
        let only = |paths: Vec<String>| assert_eq!(paths.iter().map(|p| p.to_ascii_lowercase()).collect::<Vec<_>>(), ["entregas/final.md"]);
        only(list_entregas_deliverables(&dir).into_iter().map(|(p, ..)| p).collect());
        only(list_compact(&dir).into_iter().take(1).map(|(p, _)| p).collect());
        only(snapshot_work(&dir).into_keys().filter(|p| in_deliverables(p)).collect());
        assert!(!in_deliverables("entregas.md") && !in_deliverables("otras/entregas/a.md"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
