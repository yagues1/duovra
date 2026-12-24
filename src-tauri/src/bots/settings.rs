//! Preferencias globales de la sección Bots persistidas en SQLite (`settings`).
//!
//! Centraliza defaults al crear bots, corte de cuota, pausa global de rutinas,
//! profundidad máxima de delegación y categorías de notificaciones nativas.

use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::Path;

use crate::db::Db;
use crate::notify::BOTS_SETTING as BOTS_NOTIFY_SETTING;

pub const DEFAULT_AGENT_KEY: &str = "bots.defaultAgent";
pub const DEFAULT_MODEL_KEY: &str = "bots.defaultModel";
pub const DEFAULT_EFFORT_KEY: &str = "bots.defaultEffort";
pub const DEFAULT_PERMISSION_KEY: &str = "bots.defaultPermission";
pub const QUOTA_STOP_ENABLED_KEY: &str = "bots.quotaStopEnabled";
pub const QUOTA_STOP_PERCENT_KEY: &str = "bots.quotaStopPercent";
pub const ROUTINES_PAUSED_KEY: &str = "bots.routinesPaused";
pub const MAX_DELEGATION_DEPTH_KEY: &str = "bots.maxDelegationDepth";
pub const NOTIFY_COMPLETED_KEY: &str = "bots.notify.completed";
pub const NOTIFY_PENDING_KEY: &str = "bots.notify.pending";
pub const NOTIFY_ERRORS_KEY: &str = "bots.notify.errors";

pub const DEFAULT_QUOTA_STOP_PERCENT: i64 = 85;
pub const MIN_DELEGATION_DEPTH: i64 = 1;
pub const MAX_DELEGATION_DEPTH_LIMIT: i64 = 6;
pub const DEFAULT_DELEGATION_DEPTH: i64 = 4;
pub const TEAM_SPECIALIST_DEFAULT_EFFORT: &str = "medium";
pub const TEAM_LEADER_DEFAULT_EFFORT: &str = "low";

/// Esfuerzo predeterminado para un especialista de equipo cuando el usuario no especificó otro.
pub fn default_team_specialist_effort(agent: &str, model: &str, explicit: Option<&str>) -> Option<String> {
    if let Some(effort) = explicit.map(str::trim).filter(|s| !s.is_empty()) {
        return Some(effort.to_owned());
    }
    if agent == "google" && crate::agents::google::is_orchestrator(model) {
        return None;
    }
    Some(TEAM_SPECIALIST_DEFAULT_EFFORT.to_owned())
}

/// Modelo y esfuerzo ligeros para el Líder de una sala cuando no se configuró un modelo explícito.
pub fn light_leader_model(agent: &str, model: &str, explicit_effort: Option<&str>) -> crate::db::bots::BotModel {
    let trimmed = model.trim();
    let lower = trimmed.to_ascii_lowercase();
    let light_model = match agent {
        "claude"
            if matches!(lower.as_str(), "default" | "opus" | "opusplan" | "fable")
                || lower.starts_with("claude-opus-")
                || lower.starts_with("claude-fable-") =>
        {
            "sonnet".to_owned()
        }
        "codex" if lower.starts_with("gpt-6-astra") => "gpt-6-sol".to_owned(),
        "codex" if lower.starts_with("gpt-6.2-astra") => "gpt-6.1-terra".to_owned(),
        "google"
            if lower.starts_with("gemini-4-carbon")
                || lower.starts_with("gemini-4-argon")
                || crate::agents::google::is_orchestrator(trimmed) =>
        {
            "gemini-4-hydrogen".to_owned()
        }
        _ => trimmed.to_owned(),
    };
    let effort = if agent == "google" && crate::agents::google::is_orchestrator(&light_model) {
        None
    } else {
        match explicit_effort.map(str::trim).filter(|s| !s.is_empty()) {
            Some(e @ ("low" | "medium")) => Some(e.to_owned()),
            _ => Some(TEAM_LEADER_DEFAULT_EFFORT.to_owned()),
        }
    };
    crate::db::bots::BotModel {
        agent: agent.to_owned(),
        model: light_model,
        effort,
        account_id: None,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotGlobalSettings {
    #[serde(default = "default_agent")]
    pub default_agent: String,
    #[serde(default)]
    pub default_model: String,
    #[serde(default)]
    pub default_effort: Option<String>,
    #[serde(default = "default_permission")]
    pub default_permission: String,
    #[serde(default = "default_true")]
    pub quota_stop_enabled: bool,
    #[serde(default = "default_quota_percent")]
    pub quota_stop_percent: i64,
    #[serde(default)]
    pub routines_paused: bool,
    #[serde(default = "default_delegation_depth")]
    pub max_delegation_depth: i64,
    #[serde(default = "default_true")]
    pub notifications_enabled: bool,
    #[serde(default = "default_true")]
    pub notify_completed: bool,
    #[serde(default = "default_true")]
    pub notify_pending: bool,
    #[serde(default = "default_true")]
    pub notify_errors: bool,
}

fn default_agent() -> String {
    "claude".to_owned()
}
fn default_permission() -> String {
    "workspace".to_owned()
}
fn default_true() -> bool {
    true
}
fn default_quota_percent() -> i64 {
    DEFAULT_QUOTA_STOP_PERCENT
}
fn default_delegation_depth() -> i64 {
    DEFAULT_DELEGATION_DEPTH
}

impl Default for BotGlobalSettings {
    fn default() -> Self {
        Self {
            default_agent: default_agent(),
            default_model: String::new(),
            default_effort: None,
            default_permission: default_permission(),
            quota_stop_enabled: true,
            quota_stop_percent: DEFAULT_QUOTA_STOP_PERCENT,
            routines_paused: false,
            max_delegation_depth: DEFAULT_DELEGATION_DEPTH,
            notifications_enabled: true,
            notify_completed: true,
            notify_pending: true,
            notify_errors: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotsStorageInfo {
    pub path: String,
    pub bytes: u64,
    pub file_count: u64,
    pub bot_count: usize,
}

fn read_bool(db: &Db, key: &str, fallback: bool) -> bool {
    db.get_setting(key).and_then(|v| v.as_bool()).unwrap_or(fallback)
}

fn read_str(db: &Db, key: &str, fallback: &str) -> String {
    db.get_setting(key)
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_else(|| fallback.to_owned())
}

pub fn load(db: &Db) -> BotGlobalSettings {
    let agent = read_str(db, DEFAULT_AGENT_KEY, "claude");
    let default_agent = if matches!(agent.as_str(), "claude" | "codex" | "google") { agent } else { "claude".to_owned() };
    let default_model = read_str(db, DEFAULT_MODEL_KEY, "").trim().chars().take(120).collect();
    let default_effort = db
        .get_setting(DEFAULT_EFFORT_KEY)
        .and_then(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned));
    let perm = read_str(db, DEFAULT_PERMISSION_KEY, "workspace");
    let default_permission = if matches!(perm.as_str(), "ask" | "workspace" | "autonomous") {
        perm
    } else {
        "workspace".to_owned()
    };
    let quota_stop_enabled = read_bool(db, QUOTA_STOP_ENABLED_KEY, true);
    let quota_stop_percent = db
        .get_setting(QUOTA_STOP_PERCENT_KEY)
        .and_then(|v| v.as_i64())
        .unwrap_or(DEFAULT_QUOTA_STOP_PERCENT)
        .clamp(10, 100);
    let routines_paused = read_bool(db, ROUTINES_PAUSED_KEY, false);
    let max_delegation_depth = db
        .get_setting(MAX_DELEGATION_DEPTH_KEY)
        .and_then(|v| v.as_i64())
        .unwrap_or(DEFAULT_DELEGATION_DEPTH)
        .clamp(MIN_DELEGATION_DEPTH, MAX_DELEGATION_DEPTH_LIMIT);

    BotGlobalSettings {
        default_agent,
        default_model,
        default_effort,
        default_permission,
        quota_stop_enabled,
        quota_stop_percent,
        routines_paused,
        max_delegation_depth,
        notifications_enabled: read_bool(db, BOTS_NOTIFY_SETTING, true),
        notify_completed: read_bool(db, NOTIFY_COMPLETED_KEY, true),
        notify_pending: read_bool(db, NOTIFY_PENDING_KEY, true),
        notify_errors: read_bool(db, NOTIFY_ERRORS_KEY, true),
    }
}

pub fn validate(mut input: BotGlobalSettings) -> Result<BotGlobalSettings> {
    if !matches!(input.default_agent.as_str(), "claude" | "codex" | "google") {
        bail!("El proveedor predeterminado para Bots no es válido.");
    }
    if !matches!(input.default_permission.as_str(), "ask" | "workspace" | "autonomous") {
        bail!("El nivel de autonomía predeterminado para Bots no es válido.");
    }
    if !(10..=100).contains(&input.quota_stop_percent) {
        bail!("El porcentaje de corte de cuota debe estar entre 10 % y 100 %.");
    }
    if !(MIN_DELEGATION_DEPTH..=MAX_DELEGATION_DEPTH_LIMIT).contains(&input.max_delegation_depth) {
        bail!("La profundidad máxima de delegación debe estar entre {MIN_DELEGATION_DEPTH} y {MAX_DELEGATION_DEPTH_LIMIT}.");
    }
    input.default_model = input.default_model.trim().chars().take(120).collect();
    input.default_effort = input
        .default_effort
        .map(|s| s.trim().chars().take(40).collect::<String>())
        .filter(|s| !s.is_empty());
    Ok(input)
}

pub fn save(db: &Db, input: BotGlobalSettings) -> Result<BotGlobalSettings> {
    let clean = validate(input)?;
    db.set_setting(DEFAULT_AGENT_KEY, &json!(clean.default_agent))?;
    db.set_setting(DEFAULT_MODEL_KEY, &json!(clean.default_model))?;
    db.set_setting(DEFAULT_EFFORT_KEY, &json!(clean.default_effort))?;
    db.set_setting(DEFAULT_PERMISSION_KEY, &json!(clean.default_permission))?;
    db.set_setting(QUOTA_STOP_ENABLED_KEY, &json!(clean.quota_stop_enabled))?;
    db.set_setting(QUOTA_STOP_PERCENT_KEY, &json!(clean.quota_stop_percent))?;
    db.set_setting(ROUTINES_PAUSED_KEY, &json!(clean.routines_paused))?;
    db.set_setting(MAX_DELEGATION_DEPTH_KEY, &json!(clean.max_delegation_depth))?;
    db.set_setting(BOTS_NOTIFY_SETTING, &json!(clean.notifications_enabled))?;
    db.set_setting(NOTIFY_COMPLETED_KEY, &json!(clean.notify_completed))?;
    db.set_setting(NOTIFY_PENDING_KEY, &json!(clean.notify_pending))?;
    db.set_setting(NOTIFY_ERRORS_KEY, &json!(clean.notify_errors))?;
    Ok(clean)
}

pub fn routines_paused(db: &Db) -> bool {
    read_bool(db, ROUTINES_PAUSED_KEY, false)
}

pub fn max_delegation_depth(db: &Db) -> i64 {
    db.get_setting(MAX_DELEGATION_DEPTH_KEY)
        .and_then(|v| v.as_i64())
        .unwrap_or(DEFAULT_DELEGATION_DEPTH)
        .clamp(MIN_DELEGATION_DEPTH, MAX_DELEGATION_DEPTH_LIMIT)
}

/// Aplica las preferencias globales de cuota sobre los límites de un bot.
/// Si el corte global está apagado explícitamente, devuelve `0`; si el bot conserva el valor
/// de fábrica (85 %), hereda el porcentaje global configurado.
pub fn effective_limits(db: &Db, bot_limits: &crate::db::bots::BotLimits) -> crate::db::bots::BotLimits {
    let mut out = bot_limits.clone();
    if let Some(enabled) = db.get_setting(QUOTA_STOP_ENABLED_KEY).and_then(|v| v.as_bool()) {
        if !enabled {
            out.quota_stop_percent = 0;
            return out;
        }
    }
    if out.quota_stop_percent == DEFAULT_QUOTA_STOP_PERCENT {
        if let Some(pct) = db.get_setting(QUOTA_STOP_PERCENT_KEY).and_then(|v| v.as_i64()) {
            out.quota_stop_percent = pct.clamp(10, 100);
        }
    }
    out
}

/// Comprueba si una categoría de notificación nativa de Bots está habilitada.
pub fn notification_allowed(db: &Db, kind: &str) -> bool {
    if !read_bool(db, BOTS_NOTIFY_SETTING, true) {
        return false;
    }
    match kind {
        "finished" | "scheduled_finished" | "delegation_finished" | "room_reply" | "team_run_finished" | "workflow_finished" => {
            read_bool(db, NOTIFY_COMPLETED_KEY, true)
        }
        "permission" | "question" | "delegation_confirm" => read_bool(db, NOTIFY_PENDING_KEY, true),
        "attention" | "team_run_failed" | "workflow_failed" => read_bool(db, NOTIFY_ERRORS_KEY, true),
        _ => true,
    }
}

/// Calcula el tamaño en disco ocupado por `<data_dir>/bots` sin seguir enlaces simbólicos.
pub fn storage_info(data_dir: &Path, bot_count: usize) -> BotsStorageInfo {
    let root = super::home::root(data_dir);
    let mut bytes = 0u64;
    let mut file_count = 0u64;
    if root.is_dir() {
        let mut stack = vec![root.clone()];
        let mut visited = 0usize;
        while let Some(dir) = stack.pop() {
            if visited >= 20_000 {
                break;
            }
            for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                let Ok(ft) = entry.file_type() else { continue };
                if ft.is_symlink() {
                    continue;
                }
                if ft.is_dir() {
                    stack.push(entry.path());
                } else if ft.is_file() {
                    if let Ok(meta) = entry.metadata() {
                        bytes = bytes.saturating_add(meta.len());
                        file_count = file_count.saturating_add(1);
                    }
                }
                visited += 1;
                if visited >= 20_000 {
                    break;
                }
            }
        }
    }
    let clean = root.to_string_lossy();
    let path = clean.strip_prefix(r"\\?\").unwrap_or(&clean).to_owned();
    BotsStorageInfo {
        path,
        bytes,
        file_count,
        bot_count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bots::BotLimits;
    use crate::db::Db;

    #[test]
    fn ajusta_persiste_y_valida_preferencias_globales_de_bots() {
        let db = Db::open_memory().unwrap();
        let initial = load(&db);
        assert_eq!(initial, BotGlobalSettings::default());
        assert_eq!(initial.max_delegation_depth, 4);
        assert_eq!(initial.quota_stop_percent, 85);
        assert!(initial.quota_stop_enabled);
        assert!(!initial.routines_paused);

        let custom = BotGlobalSettings {
            default_agent: "codex".into(),
            default_model: "gpt-6-luna".into(),
            default_effort: Some("high".into()),
            default_permission: "autonomous".into(),
            quota_stop_enabled: true,
            quota_stop_percent: 70,
            routines_paused: true,
            max_delegation_depth: 6,
            notifications_enabled: true,
            notify_completed: false,
            notify_pending: true,
            notify_errors: false,
        };
        save(&db, custom.clone()).unwrap();
        assert_eq!(load(&db), custom);
        assert!(routines_paused(&db));
        assert_eq!(max_delegation_depth(&db), 6);
        assert!(!notification_allowed(&db, "finished"));
        assert!(!notification_allowed(&db, "workflow_finished"));
        assert!(notification_allowed(&db, "permission"));
        assert!(notification_allowed(&db, "question"));
        assert!(!notification_allowed(&db, "attention"));

        // Efecto sobre cuota: hereda 70 % si el bot conserva 85 %, y 0 si se apaga el corte global.
        assert_eq!(effective_limits(&db, &BotLimits::default()).quota_stop_percent, 70);
        let mut off = custom.clone();
        off.quota_stop_enabled = false;
        save(&db, off).unwrap();
        assert_eq!(effective_limits(&db, &BotLimits::default()).quota_stop_percent, 0);

        // Rangos inválidos se rechazan.
        let mut bad_depth = custom.clone();
        bad_depth.max_delegation_depth = 7;
        assert!(save(&db, bad_depth).is_err());
        let mut bad_pct = custom;
        bad_pct.quota_stop_percent = 5;
        assert!(save(&db, bad_pct).is_err());

        // Google está habilitado como proveedor predeterminado en Bots.
        let google_cfg = BotGlobalSettings {
            default_agent: "google".into(),
            default_model: "gemini-4-neon".into(),
            default_effort: Some("medium".into()),
            ..BotGlobalSettings::default()
        };
        save(&db, google_cfg.clone()).unwrap();
        assert_eq!(load(&db), google_cfg);
        assert_eq!(default_team_specialist_effort("claude", "sonnet", None).as_deref(), Some("medium"));
        assert_eq!(default_team_specialist_effort("claude", "sonnet", Some("high")).as_deref(), Some("high"));
        assert_eq!(default_team_specialist_effort("google", "gemini-pro-orchestrator-neon", None), None);
        let light = light_leader_model("claude", "claude-opus-5-6", None);
        assert_eq!((light.model.as_str(), light.effort.as_deref()), ("sonnet", Some("low")));
        let light_google = light_leader_model("google", "gemini-4-carbon", Some("high"));
        assert_eq!((light_google.model.as_str(), light_google.effort.as_deref()), ("gemini-4-hydrogen", Some("low")));
    }

    #[test]
    fn storage_info_calcula_tamano_y_conteo_de_archivos() {
        let dir = std::env::temp_dir().join(format!("duovra-storage-{}", crate::util::new_id()));
        let w = super::super::home::create(&dir, &crate::util::new_id()).unwrap();
        std::fs::write(w.join("entregas/doc.md"), "1234567890").unwrap();
        let info = storage_info(&dir, 1);
        assert_eq!(info.bot_count, 1);
        assert_eq!(info.file_count, 1);
        assert_eq!(info.bytes, 10);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
