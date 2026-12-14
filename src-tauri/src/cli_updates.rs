//! Comprobación de actualizaciones y actualización segura de las CLIs (`claude`, `codex`, `agy`).
//!
//! - La comprobación remota se ejecuta en segundo plano, en paralelo y con timeout corto (5 s),
//!   con caché en memoria de 20 minutos para no ralentizar ni saturar registros públicos.
//! - Si la red falla o hay rate-limit, degrada en silencio sin mostrar errores ruidosos.
//! - La actualización respeta el origen del binario resuelto (npm, Homebrew, WinGet o nativo) para
//!   no crear binarios duplicados en `PATH` y nunca corta una ejecución activa del mismo agente.

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Serialize;
use serde_json::Value;

use crate::agents::Studio;
use crate::detect;
use crate::provider::Provider;
use crate::util::hidden_command;

const REMOTE_TIMEOUT: Duration = Duration::from_secs(5);
const UPDATE_TIMEOUT: Duration = Duration::from_secs(180);
const CACHE_TTL: Duration = Duration::from_secs(20 * 60);
const FAILURE_TTL: Duration = Duration::from_secs(2 * 60);

const CLAUDE_NPM_URL: &str = "https://registry.npmjs.org/@anthropic-ai/claude-code/latest";
const CODEX_NPM_URL: &str = "https://registry.npmjs.org/@openai/codex/latest";
const CODEX_GH_URL: &str = "https://api.github.com/repos/openai/codex/releases/latest";
const AGY_GH_URL: &str = "https://api.github.com/repos/google-antigravity/antigravity-cli/releases/latest";

/// Versión semver limpia `X.Y.Z` extraída de salidas heterogéneas de las CLIs o registros.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Semver {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
}

impl fmt::Display for Semver {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)
    }
}

/// Extrae el primer triplete `X.Y.Z` válido de cadenas como `2.1.337 (Claude Code)`,
/// `codex-cli 0.173.0`, `rust-v0.174.0`, `v1.5.30` o `1.5.30`.
pub fn parse_semver(raw: &str) -> Option<Semver> {
    let bytes = raw.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    while i < len {
        if bytes[i].is_ascii_digit() {
            let valid_before = i == 0 || matches!(
                bytes[i - 1],
                b' ' | b'\t' | b'\n' | b'\r' | b'/' | b'-' | b'_' | b'v' | b'V' | b'(' | b':' | b'@'
            );
            if valid_before {
                if let Some((ver, end)) = read_triplet(raw, i) {
                    let valid_after = end == len || matches!(
                        bytes[end],
                        b' ' | b'\t' | b'\n' | b'\r' | b')' | b',' | b';' | b'-' | b'+'
                    );
                    if valid_after {
                        return Some(ver);
                    }
                }
            }
            // Avanzamos más allá de este bloque numérico para no empezar en medio de un número.
            while i < len && bytes[i].is_ascii_digit() {
                i += 1;
            }
            continue;
        }
        i += 1;
    }
    None
}

fn read_triplet(raw: &str, start: usize) -> Option<(Semver, usize)> {
    let (major, p1) = read_u64(raw, start)?;
    if raw.as_bytes().get(p1) != Some(&b'.') {
        return None;
    }
    let (minor, p2) = read_u64(raw, p1 + 1)?;
    if raw.as_bytes().get(p2) != Some(&b'.') {
        return None;
    }
    let (patch, p3) = read_u64(raw, p2 + 1)?;
    // Rechaza números con 4 componentes (p. ej. direcciones IP 1.2.3.4).
    if raw.as_bytes().get(p3) == Some(&b'.') {
        return None;
    }
    Some((Semver { major, minor, patch }, p3))
}

fn read_u64(raw: &str, start: usize) -> Option<(u64, usize)> {
    let bytes = raw.as_bytes();
    let mut end = start;
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    if end == start {
        return None;
    }
    let n = raw[start..end].parse::<u64>().ok()?;
    Some((n, end))
}

/// Devuelve `true` solo si ambas versiones tienen semver válido y `latest > installed`.
pub fn is_newer_version(installed: &str, latest: &str) -> bool {
    match (parse_semver(installed), parse_semver(latest)) {
        (Some(cur), Some(rem)) => rem > cur,
        _ => false,
    }
}

/// Origen de instalación detectado para el binario resuelto en `PATH`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InstallSource {
    Npm,
    Homebrew,
    Winget,
    Native,
}

/// Plan concreto de actualización (programa, argumentos y comando manual equivalente).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdatePlan {
    pub source: InstallSource,
    pub program: String,
    pub args: Vec<String>,
    pub manual_command: String,
    /// Si es `true`, `program` es la ruta exacta del ejecutable ya resuelto de la CLI.
    pub use_resolved_exe: bool,
}

/// Clasifica el origen de instalación a partir de la ruta del binario y su destino real tras symlinks.
pub fn detect_install_source(agent: &str, path: &Path, resolved: Option<&Path>) -> InstallSource {
    if agent == "google" {
        return InstallSource::Native;
    }
    let mut candidates = vec![normalize_path(path)];
    if let Some(real) = resolved {
        candidates.push(normalize_path(real));
    }

    if candidates.iter().any(|p| is_homebrew_path(p)) {
        return InstallSource::Homebrew;
    }
    if agent == "claude" && candidates.iter().any(|p| is_winget_path(p)) {
        return InstallSource::Winget;
    }
    if candidates.iter().any(|p| is_npm_path(p)) {
        return InstallSource::Npm;
    }
    InstallSource::Native
}

fn normalize_path(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/").to_ascii_lowercase()
}

fn is_homebrew_path(p: &str) -> bool {
    p.contains("/homebrew/")
        || p.contains("/cellar/")
        || p.contains("/caskroom/")
        || p.contains("/linuxbrew/")
}

fn is_winget_path(p: &str) -> bool {
    p.contains("/microsoft/winget/") || p.contains("/winget/packages/") || p.contains("/winget/links/")
}

fn is_npm_path(p: &str) -> bool {
    p.contains("/node_modules/")
        || p.contains("/npm/")
        || p.contains("/npm-global/")
        || p.contains("/.npm-global/")
        || p.contains("/.npm/")
        || p.contains("/.nvm/versions/node/")
        || p.contains("/nvm/v")
        || p.contains("/nodejs/")
        || p.ends_with(".cmd") && (p.contains("npm") || p.contains("node"))
}

/// Resuelve el comando de actualización apropiado para `agent` según su origen de instalación.
pub fn update_plan_for(agent: &str, path: &Path, resolved: Option<&Path>) -> Option<UpdatePlan> {
    let source = detect_install_source(agent, path, resolved);
    match agent {
        "claude" => Some(match source {
            InstallSource::Npm => UpdatePlan {
                source,
                program: npm_binary().to_owned(),
                args: vec!["install".into(), "-g".into(), "@anthropic-ai/claude-code@latest".into()],
                manual_command: "npm install -g @anthropic-ai/claude-code@latest".into(),
                use_resolved_exe: false,
            },
            InstallSource::Homebrew => UpdatePlan {
                source,
                program: "brew".into(),
                args: vec!["upgrade".into(), "--cask".into(), "claude-code".into()],
                manual_command: "brew upgrade --cask claude-code".into(),
                use_resolved_exe: false,
            },
            InstallSource::Winget => UpdatePlan {
                source,
                program: "winget".into(),
                args: vec![
                    "upgrade".into(),
                    "Anthropic.ClaudeCode".into(),
                    "--accept-source-agreements".into(),
                    "--accept-package-agreements".into(),
                ],
                manual_command: "winget upgrade Anthropic.ClaudeCode".into(),
                use_resolved_exe: false,
            },
            InstallSource::Native => UpdatePlan {
                source,
                program: path.to_string_lossy().into_owned(),
                args: vec!["update".into()],
                manual_command: "claude update".into(),
                use_resolved_exe: true,
            },
        }),
        "codex" => Some(match source {
            InstallSource::Npm => UpdatePlan {
                source,
                program: npm_binary().to_owned(),
                args: vec!["install".into(), "-g".into(), "@openai/codex@latest".into()],
                manual_command: "npm install -g @openai/codex@latest".into(),
                use_resolved_exe: false,
            },
            InstallSource::Homebrew => UpdatePlan {
                source,
                program: "brew".into(),
                args: vec!["upgrade".into(), "--cask".into(), "codex".into()],
                manual_command: "brew upgrade --cask codex".into(),
                use_resolved_exe: false,
            },
            InstallSource::Winget | InstallSource::Native => UpdatePlan {
                source: InstallSource::Native,
                program: path.to_string_lossy().into_owned(),
                args: vec!["update".into()],
                manual_command: "codex update".into(),
                use_resolved_exe: true,
            },
        }),
        "google" => Some(UpdatePlan {
            source: InstallSource::Native,
            program: path.to_string_lossy().into_owned(),
            args: vec!["update".into()],
            manual_command: "agy update".into(),
            use_resolved_exe: true,
        }),
        _ => None,
    }
}

fn npm_binary() -> &'static str {
    if cfg!(windows) { "npm.cmd" } else { "npm" }
}

/// Estado remoto y origen de instalación de una CLI concreta.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliUpdateInfo {
    pub agent: String,
    pub installed_version: Option<String>,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub install_source: Option<InstallSource>,
    pub manual_command: Option<String>,
}

/// Resultado de ejecutar `update_cli(agent)`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliUpdateResult {
    pub ok: bool,
    pub agent: String,
    pub previous_version: Option<String>,
    pub version: Option<String>,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub install_source: Option<InstallSource>,
    pub manual_command: Option<String>,
    pub error: Option<String>,
    pub blocked_by_active_run: bool,
}

#[derive(Debug, Clone)]
struct CachedLatest {
    latest: Option<String>,
    fetched_at: Instant,
}

impl CachedLatest {
    fn is_fresh(&self) -> bool {
        let ttl = if self.latest.is_some() { CACHE_TTL } else { FAILURE_TTL };
        self.fetched_at.elapsed() < ttl
    }
}

/// Caché en memoria (~20 min) de últimas versiones remotas y control de actualizaciones concurrentes.
#[derive(Default)]
pub struct CliUpdateCache {
    entries: Mutex<HashMap<String, CachedLatest>>,
    in_flight: Mutex<HashSet<String>>,
}

struct InFlightGuard<'a> {
    cache: &'a CliUpdateCache,
    agent: String,
}

impl Drop for InFlightGuard<'_> {
    fn drop(&mut self) {
        self.cache.in_flight.lock().remove(&self.agent);
    }
}

impl CliUpdateCache {
    fn get_fresh(&self, agent: &str) -> Option<Option<String>> {
        let guard = self.entries.lock();
        let entry = guard.get(agent)?;
        entry.is_fresh().then(|| entry.latest.clone())
    }

    fn set(&self, agent: &str, latest: Option<String>) {
        self.entries.lock().insert(
            agent.to_owned(),
            CachedLatest { latest, fetched_at: Instant::now() },
        );
    }

    fn try_acquire_update<'a>(&'a self, agent: &str) -> Option<InFlightGuard<'a>> {
        let mut set = self.in_flight.lock();
        if !set.insert(agent.to_owned()) {
            return None;
        }
        Some(InFlightGuard { cache: self, agent: agent.to_owned() })
    }
}

fn build_http_client() -> Option<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(REMOTE_TIMEOUT)
        .user_agent(format!("duovra/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .ok()
}

async fn fetch_json_field(client: &reqwest::Client, url: &str, field: &str) -> Option<String> {
    let resp = client
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    let raw = body.get(field)?.as_str()?;
    parse_semver(raw).map(|v| v.to_string())
}

async fn fetch_latest_remote(client: &reqwest::Client, agent: &str) -> Option<String> {
    match agent {
        "claude" => fetch_json_field(client, CLAUDE_NPM_URL, "version").await,
        "codex" => match fetch_json_field(client, CODEX_NPM_URL, "version").await {
            Some(v) => Some(v),
            None => fetch_json_field(client, CODEX_GH_URL, "tag_name").await,
        },
        "google" => fetch_json_field(client, AGY_GH_URL, "tag_name").await,
        _ => None,
    }
}

/// Devuelve `true` salvo que el usuario haya desactivado explícitamente `updates.cliCheck` en Ajustes.
pub fn remote_check_enabled(studio: &Studio) -> bool {
    studio
        .db
        .get_setting("updates.cliCheck")
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

/// Comprueba en paralelo las actualizaciones disponibles para las 3 CLIs instaladas.
pub async fn check_updates(studio: &Studio, cache: &CliUpdateCache, force: bool) -> Vec<CliUpdateInfo> {
    let allow_remote = remote_check_enabled(studio) && crate::qa_isolation::current().is_none();
    let client = if allow_remote {
        build_http_client()
    } else {
        None
    };

    let (claude, codex, google) = tokio::join!(
        check_one(studio, cache, client.as_ref(), "claude", force, allow_remote),
        check_one(studio, cache, client.as_ref(), "codex", force, allow_remote),
        check_one(studio, cache, client.as_ref(), "google", force, allow_remote),
    );
    vec![claude, codex, google]
}

async fn check_one(
    studio: &Studio,
    cache: &CliUpdateCache,
    client: Option<&reqwest::Client>,
    agent: &str,
    force: bool,
    allow_remote: bool,
) -> CliUpdateInfo {
    let override_path = studio.db.get_setting_str(&format!("agents.{agent}.path"));
    let Some(exe) = detect::resolve_executable(agent, override_path) else {
        return CliUpdateInfo {
            agent: agent.to_owned(),
            installed_version: None,
            latest_version: None,
            update_available: false,
            install_source: None,
            manual_command: None,
        };
    };

    let canonical = std::fs::canonicalize(&exe).ok();
    let plan = update_plan_for(agent, &exe, canonical.as_deref());
    let local_raw = detect::version(&exe).await;
    let installed_semver = local_raw.as_deref().and_then(parse_semver).map(|v| v.to_string());

    let latest_version = if !allow_remote {
        None
    } else if let Some(cached) = (!force).then(|| cache.get_fresh(agent)).flatten() {
        cached
    } else if let Some(http) = client {
        let fetched = fetch_latest_remote(http, agent).await;
        cache.set(agent, fetched.clone());
        fetched
    } else {
        None
    };

    let update_available = match (&installed_semver, &latest_version) {
        (Some(cur), Some(rem)) => is_newer_version(cur, rem),
        _ => false,
    };

    CliUpdateInfo {
        agent: agent.to_owned(),
        installed_version: installed_semver.or(local_raw),
        latest_version,
        update_available,
        install_source: plan.as_ref().map(|p| p.source),
        manual_command: plan.map(|p| p.manual_command),
    }
}

/// Actualiza la CLI del agente indicado respetando su origen de instalación.
pub async fn update_cli(studio: &Studio, cache: &CliUpdateCache, agent: &str) -> Result<CliUpdateResult, String> {
    let provider = Provider::parse(agent).ok_or_else(|| format!("Agente desconocido: {agent}"))?;
    let override_path = studio.db.get_setting_str(&format!("agents.{agent}.path"));
    let Some(exe) = detect::resolve_executable(agent, override_path.clone()) else {
        return Ok(CliUpdateResult {
            ok: false,
            agent: agent.to_owned(),
            previous_version: None,
            version: None,
            latest_version: cache.get_fresh(agent).flatten(),
            update_available: false,
            install_source: None,
            manual_command: None,
            error: Some(format!("{} no está instalado en el sistema.", provider.label())),
            blocked_by_active_run: false,
        });
    };

    let canonical = std::fs::canonicalize(&exe).ok();
    let plan = update_plan_for(agent, &exe, canonical.as_deref())
        .ok_or_else(|| format!("No se encontró método de actualización para {agent}"))?;
    let previous_raw = detect::version(&exe).await;
    let previous_clean = previous_raw.as_deref().and_then(parse_semver).map(|v| v.to_string()).or(previous_raw);

    if studio.has_active_run_for(agent) {
        return Ok(CliUpdateResult {
            ok: false,
            agent: agent.to_owned(),
            previous_version: previous_clean.clone(),
            version: previous_clean,
            latest_version: cache.get_fresh(agent).flatten(),
            update_available: true,
            install_source: Some(plan.source),
            manual_command: Some(plan.manual_command),
            error: Some(format!("Hay una ejecución activa de {}. Espera a que termine antes de actualizar.", provider.label())),
            blocked_by_active_run: true,
        });
    }

    let Some(_guard) = cache.try_acquire_update(agent) else {
        return Ok(CliUpdateResult {
            ok: false,
            agent: agent.to_owned(),
            previous_version: previous_clean.clone(),
            version: previous_clean,
            latest_version: cache.get_fresh(agent).flatten(),
            update_available: true,
            install_source: Some(plan.source),
            manual_command: Some(plan.manual_command),
            error: Some(format!("Ya hay una actualización en curso para {}.", provider.label())),
            blocked_by_active_run: false,
        });
    };

    let program_path: PathBuf = if plan.use_resolved_exe {
        exe.clone()
    } else {
        match resolve_manager(&plan.program) {
            Some(p) => p,
            None => {
                return Ok(CliUpdateResult {
                    ok: false,
                    agent: agent.to_owned(),
                    previous_version: previous_clean.clone(),
                    version: previous_clean,
                    latest_version: cache.get_fresh(agent).flatten(),
                    update_available: true,
                    install_source: Some(plan.source),
                    manual_command: Some(plan.manual_command),
                    error: Some(format!("No se encontró «{}» en el PATH.", plan.program)),
                    blocked_by_active_run: false,
                });
            }
        }
    };

    let mut cmd = hidden_command(&program_path);
    cmd.args(&plan.args)
        .env("NO_COLOR", "1")
        .env("CI", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output = match tokio::time::timeout(UPDATE_TIMEOUT, crate::process_tree::output(&mut cmd)).await {
        Ok(Ok(out)) => out,
        Ok(Err(err)) => {
            return Ok(CliUpdateResult {
                ok: false,
                agent: agent.to_owned(),
                previous_version: previous_clean.clone(),
                version: previous_clean,
                latest_version: cache.get_fresh(agent).flatten(),
                update_available: true,
                install_source: Some(plan.source),
                manual_command: Some(plan.manual_command),
                error: Some(format!("No se pudo lanzar el actualizador: {err}")),
                blocked_by_active_run: false,
            });
        }
        Err(_) => {
            return Ok(CliUpdateResult {
                ok: false,
                agent: agent.to_owned(),
                previous_version: previous_clean.clone(),
                version: previous_clean,
                latest_version: cache.get_fresh(agent).flatten(),
                update_available: true,
                install_source: Some(plan.source),
                manual_command: Some(plan.manual_command),
                error: Some("La actualización tardó demasiado en responder.".into()),
                blocked_by_active_run: false,
            });
        }
    };

    // Re-verificamos el binario tras terminar el comando.
    let verified_exe = detect::resolve_executable(agent, override_path).unwrap_or(exe);
    let new_raw = detect::version(&verified_exe).await;
    let new_clean = new_raw.as_deref().and_then(parse_semver).map(|v| v.to_string()).or(new_raw);
    let latest = cache.get_fresh(agent).flatten();

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let reason = summarize_update_error(&stderr, &stdout);
        let still_outdated = match (&new_clean, &latest) {
            (Some(cur), Some(rem)) => is_newer_version(cur, rem),
            _ => true,
        };
        return Ok(CliUpdateResult {
            ok: false,
            agent: agent.to_owned(),
            previous_version: previous_clean,
            version: new_clean,
            latest_version: latest,
            update_available: still_outdated,
            install_source: Some(plan.source),
            manual_command: Some(plan.manual_command),
            error: Some(reason),
            blocked_by_active_run: false,
        });
    }

    let update_available = match (&new_clean, &latest) {
        (Some(cur), Some(rem)) => is_newer_version(cur, rem),
        _ => false,
    };

    Ok(CliUpdateResult {
        ok: true,
        agent: agent.to_owned(),
        previous_version: previous_clean,
        version: new_clean,
        latest_version: latest,
        update_available,
        install_source: Some(plan.source),
        manual_command: Some(plan.manual_command),
        error: None,
        blocked_by_active_run: false,
    })
}

fn resolve_manager(program: &str) -> Option<PathBuf> {
    if let Ok(path) = detect::which(program) {
        return Some(path);
    }
    #[cfg(windows)]
    if program == "npm.cmd" {
        if let Ok(path) = detect::which("npm") {
            return Some(path);
        }
    }
    None
}

fn summarize_update_error(stderr: &str, stdout: &str) -> String {
    let combined = format!("{stderr}\n{stdout}");
    let lower = combined.to_ascii_lowercase();
    if lower.contains("ebusy")
        || lower.contains("etxtbsy")
        || lower.contains("being used by another process")
        || lower.contains("used by another process")
        || lower.contains("en uso por otro proceso")
    {
        return "El archivo está en uso en Windows. Cierra procesos del agente o actualiza manualmente.".into();
    }
    if lower.contains("eacces")
        || lower.contains("eperm")
        || lower.contains("permission denied")
        || lower.contains("access is denied")
        || lower.contains("acceso denegado")
    {
        return "Permiso denegado al actualizar. Ejecuta el comando manualmente en tu terminal.".into();
    }
    let first_line = stderr
        .lines()
        .chain(stdout.lines())
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("npm notice"))
        .unwrap_or("La actualización terminó con error.");
    first_line.chars().take(180).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extrae_y_compara_semver_de_claude_codex_y_agy() {
        assert_eq!(parse_semver("2.1.337 (Claude Code)"), Some(Semver { major: 2, minor: 1, patch: 337 }));
        assert_eq!(parse_semver("codex-cli 0.173.0"), Some(Semver { major: 0, minor: 173, patch: 0 }));
        assert_eq!(parse_semver("rust-v0.174.2"), Some(Semver { major: 0, minor: 174, patch: 2 }));
        assert_eq!(parse_semver("v1.5.30"), Some(Semver { major: 1, minor: 5, patch: 30 }));
        assert_eq!(parse_semver("1.5.30"), Some(Semver { major: 1, minor: 5, patch: 30 }));
        assert_eq!(parse_semver("agy 1.6.0-beta.1"), Some(Semver { major: 1, minor: 6, patch: 0 }));
        assert_eq!(parse_semver("192.168.1.1"), None);
        assert_eq!(parse_semver("sin version"), None);

        assert!(is_newer_version("2.1.337 (Claude Code)", "2.1.338"));
        assert!(!is_newer_version("2.1.337 (Claude Code)", "2.1.337"));
        assert!(!is_newer_version("2.1.338 (Claude Code)", "2.1.337"));

        assert!(is_newer_version("codex-cli 0.173.0", "rust-v0.174.0"));
        assert!(!is_newer_version("codex-cli 0.174.0", "0.174.0"));

        assert!(is_newer_version("1.5.30", "v1.5.31"));
        assert!(is_newer_version("1.5.30", "2.0.0"));
        assert!(!is_newer_version("1.5.30", "1.5.29"));
        assert!(!is_newer_version("desconocida", "1.5.31"));
    }

    #[test]
    fn selecciona_metodo_de_actualizacion_segun_ruta_de_instalacion() {
        // Claude Code: npm (Windows y Unix), Homebrew (por symlink), WinGet y nativo.
        let claude_npm_win = update_plan_for(
            "claude",
            Path::new(r"C:\Users\Javier\AppData\Roaming\npm\claude.cmd"),
            None,
        ).unwrap();
        assert_eq!(claude_npm_win.source, InstallSource::Npm);
        assert_eq!(claude_npm_win.manual_command, "npm install -g @anthropic-ai/claude-code@latest");
        assert!(!claude_npm_win.use_resolved_exe);

        let claude_npm_unix = update_plan_for(
            "claude",
            Path::new("/usr/local/bin/claude"),
            Some(Path::new("/usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js")),
        ).unwrap();
        assert_eq!(claude_npm_unix.source, InstallSource::Npm);
        assert_eq!(claude_npm_unix.manual_command, "npm install -g @anthropic-ai/claude-code@latest");

        let claude_brew = update_plan_for(
            "claude",
            Path::new("/opt/homebrew/bin/claude"),
            Some(Path::new("/opt/homebrew/Caskroom/claude-code/2.1.337/claude")),
        ).unwrap();
        assert_eq!(claude_brew.source, InstallSource::Homebrew);
        assert_eq!(claude_brew.manual_command, "brew upgrade --cask claude-code");

        let claude_winget = update_plan_for(
            "claude",
            Path::new(r"C:\Users\Javier\AppData\Local\Microsoft\WinGet\Links\claude.exe"),
            Some(Path::new(r"C:\Users\Javier\AppData\Local\Microsoft\WinGet\Packages\Anthropic.ClaudeCode\claude.exe")),
        ).unwrap();
        assert_eq!(claude_winget.source, InstallSource::Winget);
        assert_eq!(claude_winget.manual_command, "winget upgrade Anthropic.ClaudeCode");

        let claude_native = update_plan_for(
            "claude",
            Path::new(r"C:\Users\Javier\.local\bin\claude.exe"),
            None,
        ).unwrap();
        assert_eq!(claude_native.source, InstallSource::Native);
        assert_eq!(claude_native.manual_command, "claude update");
        assert!(claude_native.use_resolved_exe);

        // Codex: npm, Homebrew y nativo/standalone.
        let codex_npm = update_plan_for(
            "codex",
            Path::new(r"C:\Users\Javier\AppData\Roaming\npm\codex.cmd"),
            None,
        ).unwrap();
        assert_eq!(codex_npm.source, InstallSource::Npm);
        assert_eq!(codex_npm.manual_command, "npm install -g @openai/codex@latest");

        let codex_brew = update_plan_for(
            "codex",
            Path::new("/opt/homebrew/bin/codex"),
            Some(Path::new("/opt/homebrew/Caskroom/codex/0.173.0/codex")),
        ).unwrap();
        assert_eq!(codex_brew.source, InstallSource::Homebrew);
        assert_eq!(codex_brew.manual_command, "brew upgrade --cask codex");

        let codex_native = update_plan_for(
            "codex",
            Path::new(r"C:\Users\Javier\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe"),
            None,
        ).unwrap();
        assert_eq!(codex_native.source, InstallSource::Native);
        assert_eq!(codex_native.manual_command, "codex update");
        assert!(codex_native.use_resolved_exe);

        // Antigravity CLI (`agy`): siempre nativo `agy update`.
        let agy = update_plan_for(
            "google",
            Path::new(r"C:\Users\Javier\AppData\Local\agy\bin\agy.exe"),
            None,
        ).unwrap();
        assert_eq!(agy.source, InstallSource::Native);
        assert_eq!(agy.manual_command, "agy update");
        assert!(agy.use_resolved_exe);
    }

    #[test]
    fn resume_errores_de_permisos_y_bloqueo_en_windows() {
        let busy = summarize_update_error("Error: EBUSY: resource busy or locked, unlink 'claude.exe'", "");
        assert!(busy.contains("en uso"));
        let perm = summarize_update_error("npm error code EACCES\npermission denied", "");
        assert!(perm.contains("Permiso denegado"));
    }

    #[test]
    fn cache_evita_actualizaciones_concurrentes_del_mismo_agente() {
        let cache = CliUpdateCache::default();
        cache.set("claude", Some("2.1.338".into()));
        assert_eq!(cache.get_fresh("claude"), Some(Some("2.1.338".into())));

        let guard = cache.try_acquire_update("claude");
        assert!(guard.is_some());
        assert!(cache.try_acquire_update("claude").is_none());
        assert!(cache.try_acquire_update("codex").is_some());
        drop(guard);
        assert!(cache.try_acquire_update("claude").is_some());
    }
}
