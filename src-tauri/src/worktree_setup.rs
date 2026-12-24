//! Preparación de worktrees (1.0.27): archivos ignorados que se copian al crear un worktree y scripts
//! opcionales de *setup* (al crear) y *teardown* (al eliminar la carpeta).
//!
//! - La configuración es por proyecto y vive en la base de datos local (`worktrees.setup.<id>`), no
//!   en el repositorio. Además se leen los patrones de `.worktreeinclude` de la raíz del proyecto.
//! - Solo se copian archivos **ignorados** por Git que coinciden con los patrones (Git los selecciona
//!   con pathspecs `glob`), nunca carpetas regenerables (`node_modules`, `target`…), con límites de
//!   número y tamaño. Origen y destino se validan con las protecciones de [`crate::workspace`]:
//!   sin saltos de carpeta, sin enlaces ni puntos de montaje en el camino y sin hardlinks hacia fuera.
//! - Los scripts se ejecutan solo por orden expresa (crear o eliminar desde el diálogo), con un
//!   árbol de procesos controlado, inyectando `DUOVRA_PORT` y `PORT`.

use crate::workspace::Workspace;
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};

pub const SETTING_PREFIX: &str = "worktrees.setup.";
pub const INCLUDE_FILE: &str = ".worktreeinclude";
pub const DEFAULT_INCLUDE: &[&str] = &[".env*"];
const MAX_PATTERNS: usize = 50;
const MAX_PATTERN: usize = 200;
const MAX_COMMAND: usize = 400;
const MAX_FILES: usize = 200;
const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 50 * 1024 * 1024;
const MAX_INCLUDE_FILE: u64 = 64 * 1024;
const HOOK_TIMEOUT: Duration = Duration::from_secs(600);
const HOOK_TAIL: usize = 40;
/// Carpetas que nunca se recorren para copiar: se regeneran y pueden ser enormes.
const SKIPPED_DIRS: &[&str] = &["node_modules", "target", "dist", "build", ".next", ".nuxt", ".turbo", ".cache", ".venv", "venv", "__pycache__", ".git"];

/// Configuración por proyecto guardada en los ajustes locales.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SetupConfig {
    /// Patrones estilo `.gitignore` de archivos ignorados que se copian. Vacío: `.env*`.
    pub include: Vec<String>,
    pub setup: String,
    pub teardown: String,
}

impl SetupConfig {
    /// Lee el ajuste guardado y descarta lo que no sea válido (patrones o comandos fuera de límites).
    pub fn from_setting(value: Option<serde_json::Value>) -> Self {
        let mut config: SetupConfig = value.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
        config.include = clean_patterns(config.include.iter().map(String::as_str));
        config.setup = clean_command(&config.setup);
        config.teardown = clean_command(&config.teardown);
        config
    }
}

fn clean_command(command: &str) -> String {
    let command = command.trim();
    if command.len() > MAX_COMMAND || command.contains(['\n', '\r', '\0']) { String::new() } else { command.to_owned() }
}

fn clean_patterns<'a>(lines: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in lines {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.len() > MAX_PATTERN || line.contains(['\0', '\n', '\r']) {
            continue;
        }
        if !out.iter().any(|p| p == line) {
            out.push(line.to_owned());
        }
        if out.len() == MAX_PATTERNS {
            break;
        }
    }
    out
}

/// Patrones de `.worktreeinclude` (si existe) leídos con las protecciones del espacio de trabajo.
pub fn include_file_patterns(main: &Workspace) -> Vec<String> {
    let Ok((file, meta)) = main.open_file(INCLUDE_FILE) else { return Vec::new() };
    if meta.len() > MAX_INCLUDE_FILE {
        return Vec::new();
    }
    let mut text = String::new();
    if file.take(MAX_INCLUDE_FILE).read_to_string(&mut text).is_err() {
        return Vec::new();
    }
    clean_patterns(text.lines())
}

/// Patrones efectivos: los configurados (o `.env*`) más los de `.worktreeinclude`.
pub fn effective_patterns(config: &SetupConfig, file_patterns: &[String]) -> Vec<String> {
    let configured: Vec<&str> = if config.include.is_empty() { DEFAULT_INCLUDE.to_vec() } else { config.include.iter().map(String::as_str).collect() };
    clean_patterns(configured.into_iter().chain(file_patterns.iter().map(String::as_str)))
}

/// Patrón estilo `.gitignore` → pathspec `glob` de Git. Sin barra interior coincide a cualquier
/// profundidad; con barra inicial o interior queda anclado a la raíz; `!` excluye. Las rutas con
/// `..` se descartan.
pub fn pathspec(pattern: &str) -> Option<String> {
    let (negated, body) = match pattern.strip_prefix('!') { Some(rest) => (true, rest), None => (false, pattern) };
    let body = body.trim();
    if body.is_empty() || body.split(['/', '\\']).any(|part| part == "..") || body.starts_with(':') {
        return None;
    }
    let directory = body.ends_with('/');
    let trimmed = body.trim_end_matches('/');
    let anchored = trimmed.starts_with('/') || trimmed.contains('/');
    let path = trimmed.trim_start_matches('/');
    if path.is_empty() {
        return None;
    }
    let mut glob = if anchored { path.to_owned() } else { format!("**/{path}") };
    if directory {
        glob.push_str("/**");
    }
    Some(format!(":({}glob){glob}", if negated { "exclude," } else { "" }))
}

fn skipped(path: &str) -> bool {
    path.split('/').any(|part| SKIPPED_DIRS.contains(&part))
}

/// Archivos ignorados del directorio principal que coinciden con los patrones (rutas con `/`).
pub async fn candidates(main: &Path, patterns: &[String]) -> Result<Vec<String>> {
    let specs: Vec<String> = patterns.iter().filter_map(|p| pathspec(p)).collect();
    if !specs.iter().any(|s| !s.starts_with(":(exclude")) {
        return Ok(Vec::new());
    }
    let mut args: Vec<String> = ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--"].map(String::from).to_vec();
    args.extend(specs);
    args.extend(SKIPPED_DIRS.iter().map(|dir| format!(":(exclude,glob)**/{dir}/**")));
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = crate::worktrees::git(main, &refs, Duration::from_secs(30)).await?;
    if out.code != Some(0) {
        bail!("Git no pudo listar los archivos ignorados: {}", out.stderr);
    }
    let mut files: Vec<String> = out.stdout.split('\0').filter(|p| !p.is_empty() && !p.ends_with('/') && !skipped(p)).map(str::to_owned).collect();
    files.sort();
    files.dedup();
    Ok(files)
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyReport {
    pub copied: Vec<String>,
    /// `ruta: motivo` de lo que no se copió.
    pub skipped: Vec<String>,
    pub bytes: u64,
}

/// Copia cada archivo de `files` desde la raíz `from` a la misma ruta relativa en `to`. Nunca
/// sobrescribe y rechaza enlaces, hardlinks hacia fuera y rutas que salgan de cualquiera de las raíces.
pub fn copy_files(from: &Workspace, to: &Workspace, files: &[String]) -> CopyReport {
    let mut report = CopyReport::default();
    for (index, relative) in files.iter().enumerate() {
        if index >= MAX_FILES {
            report.skipped.push(format!("{}: se alcanzó el máximo de {MAX_FILES} archivos", files.len() - MAX_FILES));
            break;
        }
        match copy_one(from, to, relative, MAX_TOTAL_BYTES.saturating_sub(report.bytes)) {
            Ok(bytes) => {
                report.bytes += bytes;
                report.copied.push(relative.clone());
            }
            Err(err) => report.skipped.push(format!("{relative}: {err}")),
        }
    }
    report
}

fn copy_one(from: &Workspace, to: &Workspace, relative: &str, budget: u64) -> Result<u64> {
    let (source, meta) = from.open_file(relative)?;
    if meta.len() > MAX_FILE_BYTES {
        bail!("supera {} MB", MAX_FILE_BYTES / 1024 / 1024);
    }
    if meta.len() > budget {
        bail!("se alcanzó el límite total de {} MB", MAX_TOTAL_BYTES / 1024 / 1024);
    }
    let mut target = to.create_file(relative)?;
    let copied = std::io::copy(&mut source.take(MAX_FILE_BYTES), &mut target)?;
    target.flush()?;
    // Mismos permisos que el original (p. ej. 0600 en un `.env` con secretos).
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = target.set_permissions(std::fs::Permissions::from_mode(meta.permissions().mode() & 0o777));
    }
    Ok(copied)
}

#[derive(Debug, Default, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HookReport {
    pub command: String,
    pub code: Option<i32>,
    pub timed_out: bool,
    /// Últimas líneas de la salida (stdout y stderr), sin secuencias ANSI.
    pub tail: Vec<String>,
}

#[cfg(test)]
impl HookReport {
    pub fn ok(&self) -> bool {
        self.code == Some(0) && !self.timed_out
    }
}

/// Primer y último puerto del intervalo de Duovra: fuera de los puertos efímeros de Windows y macOS
/// (49152+) y de Linux (32768+), y lejos de los habituales de desarrollo (3000, 5173, 8080…).
const PORT_BASE: u16 = 20_000;
const PORT_SPAN: u16 = 10_000;

/// Puerto estable y determinista de un espacio (proyecto o worktree): FNV-1a de 32 bits de su id
/// sobre el intervalo de Duovra.
pub fn assigned_port(space: &str) -> u16 {
    let mut hash: u32 = 0x811c_9dc5;
    for byte in space.as_bytes() {
        hash ^= u32::from(*byte);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    PORT_BASE + (hash % u32::from(PORT_SPAN)) as u16
}

/// Lanzador multiplataforma de los scripts del usuario: `cmd /D /S /C` en Windows y `/bin/sh -c` en un grupo de procesos propio en macOS/Linux.
fn shell_command(command: &str) -> tokio::process::Command {
    #[cfg(windows)]
    {
        let mut cmd = tokio::process::Command::new("cmd");
        cmd.arg("/D").arg("/S").arg("/C");
        // DUO-AUD-0091: `cmd` no interpreta el escapado `\"` de las reglas de argumentos de Windows;
        // con /S retira solo el primer y el último carácter de comilla y ejecuta el resto literal.
        cmd.raw_arg(format!("\"{command}\""));
        cmd
    }
    // macOS/Linux: `sh -c` en un grupo de procesos propio (PGID = PID del shell), con el PATH del
    // shell de inicio de sesión para encontrar `npm`, `pnpm` o `node` (nvm, Homebrew…).
    #[cfg(unix)]
    {
        let mut cmd = tokio::process::Command::new("/bin/sh");
        cmd.arg("-c").arg(command).process_group(0).env("PATH", crate::detect::child_path());
        cmd
    }
}

/// Ejecuta `command` en `root` con `DUOVRA_PORT`/`PORT` y un límite de tiempo. `on_line` recibe cada línea de salida para mostrar el progreso.
pub async fn run_hook(root: &Path, command: &str, port: u16, on_line: impl Fn(&str) + Send + Sync + 'static) -> Result<HookReport> {
    let command = clean_command(command);
    if command.is_empty() {
        bail!("El comando no es válido.");
    }
    if !root.is_dir() {
        bail!("La carpeta del worktree no existe.");
    }
    let mut cmd = shell_command(&command);
    cmd.current_dir(root)
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .env("FORCE_COLOR", "0").env("BROWSER", "none")
        .env("DUOVRA_PORT", port.to_string()).env("PORT", port.to_string())
        .kill_on_drop(true);
    let mut child = crate::process_tree::spawn(&mut cmd).map_err(|e| anyhow::anyhow!("No se pudo iniciar el comando: {e}"))?;
    let tail = std::sync::Arc::new(parking_lot::Mutex::new(std::collections::VecDeque::<String>::new()));
    let on_line = std::sync::Arc::new(on_line);
    let pump = |stream: Option<Box<dyn tokio::io::AsyncRead + Unpin + Send>>| {
        let tail = tail.clone();
        let on_line = on_line.clone();
        tokio::spawn(async move {
            let Some(stream) = stream else { return };
            let mut lines = BufReader::new(stream).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let mut line = crate::util::strip_ansi(&line);
                if line.len() > 600 {
                    let mut cut = 600;
                    while !line.is_char_boundary(cut) { cut -= 1; }
                    line.truncate(cut);
                }
                on_line(&line);
                let mut tail = tail.lock();
                if tail.len() >= HOOK_TAIL { tail.pop_front(); }
                tail.push_back(line);
            }
        })
    };
    let out = pump(child.stdout.take().map(|s| Box::new(s) as _));
    let err = pump(child.stderr.take().map(|s| Box::new(s) as _));
    let (code, timed_out) = match tokio::time::timeout(HOOK_TIMEOUT, child.wait()).await {
        Ok(status) => (status?.code(), false),
        Err(_) => {
            let _ = child.kill().await;
            (None, true)
        }
    };
    // Los lectores terminan al cerrarse las tuberías; un descendiente que las retenga no bloquea.
    let _ = tokio::time::timeout(Duration::from_secs(2), async { let _ = out.await; let _ = err.await; }).await;
    let tail = tail.lock().iter().cloned().collect();
    Ok(HookReport { command, code, timed_out, tail })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 1.0.27: puerto estable por espacio dentro del intervalo de Duovra.
    #[test]
    fn puerto_estable_por_espacio() {
        assert_eq!(assigned_port(""), 26_261);
        assert_eq!([assigned_port("a"), assigned_port("proyecto-1"), assigned_port("wt-feat")], [22_220, 28_360, 25_349]);
        for space in ["a", "b", "proyecto", "0b9f6e2c-1111-4a7e-9a3c-000000000000"] {
            assert!((PORT_BASE..PORT_BASE + PORT_SPAN).contains(&assigned_port(space)));
        }
    }

    #[test]
    fn patrones_a_pathspecs() {
        assert_eq!(pathspec(".env*").as_deref(), Some(":(glob)**/.env*"));
        assert_eq!(pathspec("/config/local.json").as_deref(), Some(":(glob)config/local.json"));
        assert_eq!(pathspec("config/*.key").as_deref(), Some(":(glob)config/*.key"));
        assert_eq!(pathspec("secrets/").as_deref(), Some(":(glob)**/secrets/**"));
        assert_eq!(pathspec("!.env.example").as_deref(), Some(":(exclude,glob)**/.env.example"));
        assert_eq!(pathspec("../fuera"), None);
        assert_eq!(pathspec("a/../../b"), None);
        assert_eq!(pathspec(":(top)x"), None);
        assert_eq!(pathspec("/"), None);
    }

    #[test]
    fn configuracion_y_patrones_efectivos() {
        let config = SetupConfig::from_setting(Some(serde_json::json!({
            "include": ["", "# comentario", ".env.local", ".env.local", "x".repeat(300)],
            "setup": "npm ci\nrm -rf /", "teardown": "  docker compose down  ",
        })));
        assert_eq!(config.include, vec![".env.local"]);
        assert_eq!(config.setup, "", "un comando con salto de línea se descarta");
        assert_eq!(config.teardown, "docker compose down");
        assert_eq!(effective_patterns(&SetupConfig::default(), &[]), vec![".env*"]);
        assert_eq!(effective_patterns(&config, &["config/*.json".into(), ".env.local".into()]), vec![".env.local", "config/*.json"]);
        assert_eq!(SetupConfig::from_setting(Some(serde_json::json!("roto"))), SetupConfig::default());
    }

    /// Repositorio Git real y temporal (nunca un proyecto del usuario).
    struct Sandbox(std::path::PathBuf);
    impl Sandbox {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("duovra-wtsetup-{}", crate::util::new_id()));
            std::fs::create_dir_all(root.join("main")).unwrap();
            std::fs::create_dir_all(root.join("copia")).unwrap();
            let s = Self(root);
            s.git(&["init", "-q", "-b", "main"]);
            std::fs::write(s.main().join(".gitignore"), ".env*\nnode_modules/\n*.local.json\nsecreto.txt\n").unwrap();
            std::fs::write(s.main().join(".env"), "TOKEN=1\n").unwrap();
            std::fs::write(s.main().join(".env.local"), "LOCAL=1\n").unwrap();
            std::fs::create_dir_all(s.main().join("api")).unwrap();
            std::fs::write(s.main().join("api/.env"), "API=1\n").unwrap();
            std::fs::write(s.main().join("api/app.local.json"), "{}").unwrap();
            std::fs::create_dir_all(s.main().join("node_modules/pkg")).unwrap();
            std::fs::write(s.main().join("node_modules/pkg/.env"), "NO=1\n").unwrap();
            std::fs::write(s.main().join("secreto.txt"), "no listado\n").unwrap();
            std::fs::write(s.main().join("README.md"), "demo\n").unwrap();
            s.git(&["add", "."]);
            s.git(&["-c", "user.name=QA", "-c", "user.email=qa@duovra.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "inicio"]);
            s
        }
        fn main(&self) -> std::path::PathBuf { self.0.join("main") }
        fn copy(&self) -> std::path::PathBuf { self.0.join("copia") }
        fn git(&self, args: &[&str]) {
            let out = std::process::Command::new("git").current_dir(self.main()).args(args).output().unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        }
    }
    impl Drop for Sandbox {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
    }

    #[tokio::test]
    async fn copia_ignorados_con_patrones_y_worktreeinclude() {
        let sb = Sandbox::new();
        std::fs::write(sb.main().join(INCLUDE_FILE), "# extra\n*.local.json\n!api/.env\n").unwrap();
        let from = Workspace::open(&sb.main().to_string_lossy()).unwrap();
        let to = Workspace::open(&sb.copy().to_string_lossy()).unwrap();
        let file_patterns = include_file_patterns(&from);
        assert_eq!(file_patterns, vec!["*.local.json", "!api/.env"]);
        let patterns = effective_patterns(&SetupConfig::default(), &file_patterns);
        let files = candidates(&sb.main(), &patterns).await.unwrap();
        assert_eq!(files, vec![".env", ".env.local", "api/app.local.json"], "ni node_modules, ni excluidos, ni ignorados sin patrón");
        let report = copy_files(&from, &to, &files);
        assert_eq!(report.copied.len(), 3, "{:?}", report.skipped);
        assert_eq!(std::fs::read_to_string(sb.copy().join("api/app.local.json")).unwrap(), "{}");
        // Nunca sobrescribe lo que ya existe en el destino.
        let again = copy_files(&from, &to, &files);
        assert!(again.copied.is_empty() && again.skipped.len() == 3);
        // Rutas que intentan salir de la raíz se rechazan.
        let escape = copy_files(&from, &to, &["../fuera.txt".into(), ".git/config".into()]);
        assert!(escape.copied.is_empty() && escape.skipped.len() == 2);
    }

    /// Unix: un `.env` que es un enlace simbólico hacia fuera del proyecto, o una carpeta de destino
    /// sustituida por un enlace, nunca se sigue.
    #[cfg(unix)]
    #[tokio::test]
    async fn unix_enlaces_en_origen_y_destino_se_rechazan() {
        let sb = Sandbox::new();
        let outside = sb.0.join("fuera");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secreto"), "S").unwrap();
        std::fs::remove_file(sb.main().join(".env.local")).unwrap();
        std::os::unix::fs::symlink(outside.join("secreto"), sb.main().join(".env.local")).unwrap();
        std::os::unix::fs::symlink(&outside, sb.copy().join("api")).unwrap();
        let from = Workspace::open(&sb.main().to_string_lossy()).unwrap();
        let to = Workspace::open(&sb.copy().to_string_lossy()).unwrap();
        let report = copy_files(&from, &to, &[".env".into(), ".env.local".into(), "api/.env".into()]);
        assert_eq!(report.copied, vec![".env"], "{:?}", report.skipped);
        assert!(!outside.join(".env").exists(), "no escribe a través de un enlace");
        // Hardlink hacia fuera: también se rechaza.
        std::fs::hard_link(outside.join("secreto"), sb.main().join(".env.prod")).unwrap();
        let report = copy_files(&from, &to, &[".env.prod".into()]);
        assert!(report.copied.is_empty(), "{:?}", report.skipped);
        // `.worktreeinclude` como enlace: se ignora.
        std::fs::write(outside.join("include"), "*\n").unwrap();
        std::os::unix::fs::symlink(outside.join("include"), sb.main().join(INCLUDE_FILE)).unwrap();
        assert!(include_file_patterns(&from).is_empty());
    }

    #[tokio::test]
    async fn script_recibe_el_puerto_y_se_informa_su_salida() {
        let dir = std::env::temp_dir().join(format!("duovra-hook-{}", crate::util::new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let seen = std::sync::Arc::new(parking_lot::Mutex::new(Vec::<String>::new()));
        let sink = seen.clone();
        #[cfg(windows)]
        let command = "echo puerto %DUOVRA_PORT% %PORT%";
        #[cfg(unix)]
        let command = "echo puerto $DUOVRA_PORT $PORT";
        let report = run_hook(&dir, command, 23456, move |line| sink.lock().push(line.to_owned())).await.unwrap();
        assert!(report.ok(), "{report:?}");
        assert_eq!(report.tail.iter().map(|l| l.trim()).collect::<Vec<_>>(), ["puerto 23456 23456"]);
        assert_eq!(seen.lock().len(), 1);
        #[cfg(windows)]
        let failing = "exit /b 3";
        #[cfg(unix)]
        let failing = "exit 3";
        let report = run_hook(&dir, failing, 23456, |_| {}).await.unwrap();
        assert_eq!((report.code, report.ok()), (Some(3), false));
        assert!(run_hook(&dir, "echo a\necho b", 1, |_| {}).await.is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
