//! Carpeta persistente de cada bot: `<datos>/bots/<id>/work/{entregas,recibidos}`.

use anyhow::{anyhow, bail, Context, Result};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

const MAX_ATTACHMENT: u64 = 100 * 1024 * 1024;
const MAX_LISTED: usize = 200;
const MAX_ARTIFACT_BYTES: usize = 512 * 1024;
const MAX_TURN_ARTIFACTS: usize = 12;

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

/// Copia los adjuntos a `recibidos/`: el bot trabaja con ellos sin recibir permiso sobre su carpeta de origen.
pub fn receive(work: &Path, paths: &[String]) -> Result<Vec<String>> {
    let inbox = work.join("recibidos");
    std::fs::create_dir_all(&inbox)?;
    paths.iter().map(|path| {
        let source = Path::new(path);
        let name = source.file_name().and_then(|n| n.to_str()).ok_or_else(|| anyhow!("Adjunto no válido: {path}"))?;
        let meta = std::fs::metadata(source).with_context(|| format!("No se encuentra {name}"))?;
        if meta.is_dir() {
            bail!("«{name}» es una carpeta. Añádela en el perfil del bot, en Carpetas.");
        }
        if meta.len() > MAX_ATTACHMENT {
            bail!("«{name}» supera 100 MB. Añade su carpeta en el perfil del bot.");
        }
        let (stem, extension) = name.rsplit_once('.').filter(|(stem, _)| !stem.is_empty()).map_or((name, String::new()), |(s, e)| (s, format!(".{e}")));
        let target = (1..).map(|n| inbox.join(if n == 1 { name.to_owned() } else { format!("{stem} ({n}){extension}") }))
            .find(|p| !p.exists()).expect("nombre libre");
        std::fs::copy(source, &target).with_context(|| format!("No se pudo copiar {name}"))?;
        Ok(target.to_string_lossy().into_owned())
    }).collect()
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
/// Omite `recibidos/` y carpetas ocultas o `node_modules`.
pub fn snapshot_work(work: &Path) -> HashMap<String, (u64, i64)> {
    let mut out = HashMap::new();
    let mut pending = vec![work.to_path_buf()];
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name().to_string_lossy().into_owned();
            if kind.is_dir() {
                if name.starts_with('.') || name == "node_modules" || name == "recibidos" || name == "inbox" {
                    continue;
                }
                pending.push(entry.path());
            } else if kind.is_file() {
                let Ok(meta) = entry.metadata() else { continue };
                let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
                let path = entry.path();
                let relative = path.strip_prefix(work).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                out.insert(relative, (meta.len(), modified));
                if out.len() >= 3_000 {
                    return out;
                }
            }
        }
    }
    out
}

/// Detecta archivos creados o actualizados en `work/` durante el turno.
pub fn detect_artifacts(work: &Path, before: &HashMap<String, (u64, i64)>, items: &Value) -> Vec<(String, u64, i64)> {
    let after = snapshot_work(work);
    let mut seen = HashSet::new();
    let mut found: Vec<(String, u64, i64)> = vec![];

    for (rel, &(size, modified)) in &after {
        if artifact_kind(rel).is_none() {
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
    let norm_work = work.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_lowercase();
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
                let rel = if slash.to_lowercase().starts_with(&format!("{norm_work}/")) {
                    slash[norm_work.len() + 1..].to_owned()
                } else if !slash.starts_with('/') && !slash.contains(':') && !slash.contains("..") {
                    slash
                } else {
                    continue;
                };
                if artifact_kind(&rel).is_some() && !seen.contains(&rel) {
                    if let Some(&(size, modified)) = after.get(&rel) {
                        seen.insert(rel.clone());
                        found.push((rel, size, modified));
                    }
                }
            }
        }
    }

    found.sort_by(|a, b| {
        let a_ent = a.0.starts_with("entregas/");
        let b_ent = b.0.starts_with("entregas/");
        b_ent.cmp(&a_ent).then_with(|| b.2.cmp(&a.2)).then_with(|| a.0.cmp(&b.0))
    });
    found.truncate(MAX_TURN_ARTIFACTS);
    found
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
}
