//! Telemetría: contrato cerrado v2, agregación en el equipo, persistencia independiente y transporte nativo.
//!
//! Anonimización desde el origen (docs/telemetry-analytics.md, «Arquitectura v2»):
//! - Ningún identificador de instalación, usuario, sesión ni equipo sale del equipo, ni se sustituye por
//!   hashes, identificadores rotatorios o huellas. Cada lote lleva solo un UUID aleatorio propio, que sirve
//!   para deduplicar sus reintentos y no se reutiliza en ningún otro lote.
//! - Todo se agrega en el equipo por **día UTC** (sin horas ni marcas de tiempo), con contadores,
//!   categorías cerradas e histogramas de 9 intervalos; se envían solo días ya cerrados.
//! - Las instalaciones activas se cuentan por contribución local limitada por periodo: cada perfil aporta
//!   como máximo 1 por día UTC y 1 por mes natural. La memoria de lo ya aportado no sale del equipo.
//! - Estadísticas automáticas y opcionales viajan en lotes separados (`scope`) y se borran por separado.
//!
//! Régimen por métrica:
//! - **Opcional** (por defecto para todas): nada se registra hasta aceptar; revocable.
//! - **Automático**: solo las métricas que la build firmada declara en `STUDIO_TELEMETRY_AUTOMATIC`
//!   (y solo si figuran en `AUTOMATIC_ELIGIBLE`) tras acreditar su base jurídica
//!   (services/analytics/legal-basis.json). Empieza cuando el aviso informativo vigente se ha mostrado
//!   y se detiene con la oposición. El aviso nunca se registra como consentimiento: la tabla `consent`
//!   solo cambia con `set_consent`.
use std::{
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, AtomicU8, Ordering}, Arc},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use anyhow::{ensure, Result};
use reqwest::{Client, Url};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;
mod processes;
#[cfg(test)]
mod e2e_tests;

const INTERVAL: Duration = Duration::from_secs(15 * 60);
const MAX_BATCH: usize = 100;
// El servidor acepta 82 días para reservar margen al borrado periódico de 90 días.
const LIVE_DAYS: i64 = 82;
const MAX_VALUE: i64 = 1_000_000_000;
const MAX_SAMPLES: i64 = 100_000;
const VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_SESSION_SECONDS: i64 = 86_400; // Acotado a 24 h (elimina el absurdo <= 2160 h).
const MAX_TURN_DURATION_MS: i64 = 1_800_000; // 30 min máximo por turno.
const MIN_VERSION_TUPLE: (u64, u64, u64) = (1, 0, 12);
// El esquema v2 no registraba la versión por fila. Conservamos las aportaciones con este
// corte por día UTC, que aproxima la versión desde la publicación de 1.0.13.
const LEGACY_V2_SPLIT_DAY: &str = "2026-12-01";
const LEGACY_V2_VERSIONS: [&str; 2] = ["1.0.12", "1.0.13"];
/// Versión del contrato de lote. La v1 (con identificador de instalación y horas) ya no se genera.
const SCHEMA: u8 = 2;
/// Esquema local. La v4 conserva además antigüedad local, hitos de activación y uso multi-agente
/// (siempre en local; solo salen agregados diarios anónimos).
const STORE_SCHEMA: i64 = 4;
/// Un lote pendiente se reintenta como máximo durante estos días y después se descarta sin enviarse.
/// El servidor recuerda los UUID de lote 10 días, así que un reintento tardío nunca se cuenta dos veces.
const PENDING_DAYS: i64 = 8;
/// El día UTC en curso también se envía, como total parcial que el servidor suma, pero como máximo una vez
/// en este plazo: mantiene «Hoy» al día sin agotar el presupuesto diario de recepción ni revelar horas.
const LIVE_INTERVAL: Duration = if cfg!(test) { Duration::ZERO } else { Duration::from_secs(3 * 60 * 60) };
/// Revisión del aviso informativo. Se incrementa solo ante un cambio material del tratamiento: el aviso
/// reaparece una vez y la recopilación automática se detiene hasta mostrarlo. La 2 corresponde a la
/// arquitectura sin identificadores.
pub(crate) const NOTICE_REVISION: i64 = 2;
/// Versión de la política de privacidad que se acepta o rechaza. Se cambia solo ante un cambio material: una
/// aceptación de otra versión deja de ser válida y se vuelve a pedir; un rechazo se conserva siempre.
pub(crate) const CONSENT_VERSION: &str = "2.4";
/// Las 21 métricas que se originan en el cliente. Descargas de GitHub sigue siendo externa.
const METRICS: [&str; 21] = [
    "opens", "new_installations", "active_installations", "messages", "provider_outcomes",
    "turn_duration_ms", "session_seconds", "startup_ms", "unexpected_closes", "models",
    "features", "activation", "install_age_bucket", "cli_combo", "multi_agent", "updater",
    "language", "errors", "failed_operations", "ram_mib", "cpu_percent",
];
/// Únicas métricas que pueden pasar al régimen automático (mediciones de audiencia/rendimiento/uso).
/// El resto (idioma, RAM, CPU, cierres inesperados, errores, operaciones fallidas y actualizador)
/// sigue siendo opcional aunque la build pida otra cosa.
pub(crate) const AUTOMATIC_ELIGIBLE: [&str; 14] = [
    "opens", "new_installations", "active_installations", "messages", "provider_outcomes",
    "turn_duration_ms", "session_seconds", "startup_ms", "models", "features",
    "activation", "install_age_bucket", "cli_combo", "multi_agent",
];

fn current_channel() -> &'static str {
    if cfg!(debug_assertions) { "dev" } else { "release" }
}

/// Plataforma del catálogo cerrado; `None` (el campo no se envía) en cualquier otra.
fn current_platform() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some("win-x64"),
        ("macos", "aarch64") => Some("macos-arm64"),
        ("macos", "x86_64") => Some("macos-x64"),
        ("linux", "x86_64") if std::env::var_os("APPIMAGE").is_some() => Some("linux-appimage"),
        ("linux", "x86_64") => Some("linux-deb"),
        _ => None,
    }
}

/// Validación semver abierta `^\d+\.\d+\.\d+$` con mínimo `1.0.12` (sin ceros a la izquierda).
pub(crate) fn valid_version(v: &str) -> bool {
    let mut parts = v.split('.');
    let (Some(a), Some(b), Some(c), None) = (parts.next(), parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let parse = |s: &str| -> Option<u64> {
        if s.is_empty() || s.len() > 4 || (s.len() > 1 && s.starts_with('0')) || !s.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        s.parse::<u64>().ok()
    };
    let (Some(maj), Some(min), Some(pat)) = (parse(a), parse(b), parse(c)) else { return false; };
    (maj, min, pat) >= MIN_VERSION_TUPLE
}

/// Conjunto de métricas del cliente (bit i = `METRICS[i]`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Metrics(u32);
impl Metrics {
    const ALL: Self = Self((1u32 << METRICS.len()) - 1);
    fn bit(metric: &str) -> Option<u32> { METRICS.iter().position(|m| *m == metric).map(|i| 1u32 << i) }
    fn contains(self, metric: &str) -> bool { Self::bit(metric).is_some_and(|b| self.0 & b != 0) }
    fn is_empty(self) -> bool { self.0 == 0 }
    fn union(self, other: Self) -> Self { Self(self.0 | other.0) }
    fn without(self, other: Self) -> Self { Self(self.0 & !other.0) }
    fn names(self) -> Vec<&'static str> { METRICS.iter().copied().filter(|m| self.contains(m)).collect() }
    /// Lista SQL de nombres (constantes cerradas, nunca datos externos).
    fn sql(self) -> String {
        let names = self.names();
        if names.is_empty() { "''".into() } else { names.iter().map(|m| format!("'{m}'")).collect::<Vec<_>>().join(",") }
    }
    /// Falla cerrado: un nombre desconocido o no elegible anula toda la lista (todo opcional).
    fn parse_automatic(raw: Option<&str>) -> Self {
        let Some(raw) = raw.map(str::trim).filter(|r| !r.is_empty()) else { return Self(0) };
        let mut set = 0;
        for name in raw.split(',').map(str::trim) {
            if !AUTOMATIC_ELIGIBLE.contains(&name) { return Self(0); }
            set |= Self::bit(name).unwrap_or(0);
        }
        Self(set)
    }
}

/// Categoría técnica de un lote. Cada lote contiene solo métricas de una categoría.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Scope { Automatic, Optional }
impl Scope {
    fn key(self) -> &'static str { match self { Self::Automatic => "automatic", Self::Optional => "optional" } }
    fn metrics(self, automatic: Metrics) -> Metrics {
        match self { Self::Automatic => automatic, Self::Optional => Metrics::ALL.without(automatic) }
    }
}

macro_rules! categories {
    ($name:ident { $($variant:ident => $key:literal),+ $(,)? }) => {
        #[derive(Debug, Clone, Copy, Deserialize, Serialize)]
        pub enum $name { $(#[serde(rename = $key)] $variant),+ }
        impl $name {
            pub(crate) fn key(self) -> &'static str { match self { $(Self::$variant => $key),+ } }
            fn accepts(key: &str) -> bool { matches!(key, $($key)|+) }
        }
    }
}
categories!(ProviderKind { Claude => "claude", Codex => "codex", Google => "google" });
categories!(Model { ClaudeHaiku => "claude_haiku", ClaudeSonnet => "claude_sonnet",
    ClaudeOpus => "claude_opus", ClaudeOther => "claude_other",
    CodexGpt6 => "codex_gpt6", CodexGpt5 => "codex_gpt5", CodexOther => "codex_other",
    GoogleNeon => "google_neon", GoogleCarbon => "google_carbon", GoogleHydrogen => "google_hydrogen",
    GoogleOrchestrator => "google_orchestrator", GoogleOther => "google_other", Other => "other" });
impl ActivationStep {
    const ALL: [Self; 5] = [Self::AppOpened, Self::CliDetected, Self::ProjectOpened, Self::FirstTurnSent, Self::FirstTurnCompleted];
}
impl Model {
    fn provider_for_key(key: &str) -> Option<&'static str> {
        if key.starts_with("claude_") { Some("claude") }
        else if key.starts_with("codex_") { Some("codex") }
        else if key.starts_with("google_") { Some("google") }
        else { None }
    }
}
categories!(MessageOutcome { Total => "total", Completed => "completed", Failed => "failed", Cancelled => "cancelled" });
categories!(ProviderOutcomeKey {
    ClaudeCompleted => "claude_completed", ClaudeFailed => "claude_failed", ClaudeCancelled => "claude_cancelled",
    CodexCompleted => "codex_completed", CodexFailed => "codex_failed", CodexCancelled => "codex_cancelled",
    GoogleCompleted => "google_completed", GoogleFailed => "google_failed", GoogleCancelled => "google_cancelled"
});
impl ProviderOutcomeKey {
    pub fn from_parts(provider: ProviderKind, outcome: MessageOutcome) -> Option<Self> {
        Some(match (provider, outcome) {
            (ProviderKind::Claude, MessageOutcome::Completed) => Self::ClaudeCompleted,
            (ProviderKind::Claude, MessageOutcome::Failed) => Self::ClaudeFailed,
            (ProviderKind::Claude, MessageOutcome::Cancelled) => Self::ClaudeCancelled,
            (ProviderKind::Codex, MessageOutcome::Completed) => Self::CodexCompleted,
            (ProviderKind::Codex, MessageOutcome::Failed) => Self::CodexFailed,
            (ProviderKind::Codex, MessageOutcome::Cancelled) => Self::CodexCancelled,
            (ProviderKind::Google, MessageOutcome::Completed) => Self::GoogleCompleted,
            (ProviderKind::Google, MessageOutcome::Failed) => Self::GoogleFailed,
            (ProviderKind::Google, MessageOutcome::Cancelled) => Self::GoogleCancelled,
            (_, MessageOutcome::Total) => return None,
        })
    }
}
categories!(Feature { Chat => "chat", Projects => "projects", Context => "context",
    Activity => "activity",
    Settings => "settings", Plans => "plans", Questions => "questions", Worktrees => "worktrees",
    Worktree => "worktree", Backup => "backup", Restore => "restore", Export => "export",
    Google => "google", GoogleOrchestrator => "google_orchestrator", News => "news",
    AutoCompact => "auto_compact", QuotaExhausted => "quota_exhausted",
    Handoff => "handoff", Steer => "steer", QueueEdit => "queue_edit", CliUpdate => "cli_update" });
categories!(ActivationStep {
    AppOpened => "app_opened", CliDetected => "cli_detected", ProjectOpened => "project_opened",
    FirstTurnSent => "first_turn_sent", FirstTurnCompleted => "first_turn_completed"
});
categories!(InstallAgeBucket {
    Day0 => "day_0", Day1To3 => "day_1_3", Day4To7 => "day_4_7", Day8To30 => "day_8_30", Day30Plus => "day_30_plus"
});
categories!(CliCombo {
    None => "none", ClaudeOnly => "claude_only", CodexOnly => "codex_only",
    GoogleOnly => "google_only", TwoAgents => "two_agents", AllThree => "all_three"
});
categories!(MultiAgentDay { SingleProviderDay => "single_provider_day", MultiProviderDay => "multi_provider_day" });
categories!(UpdaterStep {
    UpdateAvailable => "update_available", UpdateInstalled => "update_installed", UpdateFailed => "update_failed"
});
categories!(Language { Es => "es", En => "en" });
categories!(ErrorKind {
    CliNotFound => "cli_not_found", CliAuthError => "cli_auth_error", CliNonzeroExit => "cli_nonzero_exit",
    StreamTimeout => "stream_timeout", UpdaterSigFail => "updater_sig_fail",
    UpdaterInstallFail => "updater_install_fail", CliUpdateFail => "cli_update_fail", InternalError => "internal_error",
    Storage => "storage", Provider => "provider", Network => "network", Internal => "internal"
});
categories!(Operation { Send => "send", Queue => "queue", Backup => "backup", Restore => "restore",
    Worktree => "worktree", Update => "update", CliUpdate => "cli_update", Export => "export", Other => "other" });
categories!(Component { Backend => "backend", Webview => "webview", Agents => "agents" });

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Event {
    Model { model: Model },
    Message {},
    MessageOutcome { outcome: MessageOutcome },
    ProviderOutcome { provider: ProviderKind, outcome: MessageOutcome },
    TurnDurationMs { provider: ProviderKind, value: u32 },
    ProviderUsed { provider: ProviderKind },
    Activation { step: ActivationStep },
    CliCombo { combo: CliCombo },
    Updater { step: UpdaterStep },
    Language { locale: Language },
    Feature { feature: Feature },
    Error { error: ErrorKind },
    FailedOperation { operation: Operation },
    RamMib { component: Component, value: u32 },
    CpuPercent { component: Component, value: u32 },
}
impl Event {
    /// (métrica, categoría, valor). En las métricas con histograma el valor es la muestra que se
    /// clasifica en su intervalo; nunca se envía.
    fn metric(self) -> Option<(&'static str, &'static str, i64)> {
        Some(match self {
            Self::Model { model } => ("models", model.key(), 1),
            Self::Message {} => ("messages", "total", 1),
            Self::MessageOutcome { outcome } => ("messages", outcome.key(), 1),
            Self::ProviderOutcome { provider, outcome } => {
                let key = ProviderOutcomeKey::from_parts(provider, outcome)?;
                ("provider_outcomes", key.key(), 1)
            }
            Self::TurnDurationMs { provider, value } if i64::from(value) <= MAX_TURN_DURATION_MS => {
                ("turn_duration_ms", provider.key(), i64::from(value))
            }
            Self::Updater { step } => ("updater", step.key(), 1),
            Self::Language { locale } => ("language", locale.key(), 1),
            Self::Feature { feature } => ("features", feature.key(), 1),
            Self::Error { error } => ("errors", error.key(), 1),
            Self::FailedOperation { operation } => ("failed_operations", operation.key(), 1),
            Self::RamMib { component, value } if value <= 1_048_576 => ("ram_mib", component.key(), value.into()),
            Self::CpuPercent { component, value } if value <= 100 => ("cpu_percent", component.key(), value.into()),
            // `Activation`, `CliCombo` y `ProviderUsed` tienen deduplicación local en `Store`.
            Self::Activation { .. } | Self::CliCombo { .. } | Self::ProviderUsed { .. } => return None,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum Consent { Pending = 0, Disabled = 1, Enabled = 2, Unavailable = 3 }
/// Servicio no configurado (sin endpoint en la build), configurado, o configurado pero sin respuesta.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Service { Unconfigured, Configured, Unreachable }
/// Régimen de la build: todo opcional, todo automático o mixto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode { Consent, Automatic, Hybrid }
/// Aviso pendiente, ya mostrado (registro de información, no de consentimiento) o no aplicable.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Notice { NotApplicable, Pending, Shown }
/// Estado del régimen automático: inactivo (sin aviso o sin régimen), activo u objeto de oposición.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Automatic { Inactive, Active, Objected }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Snapshot {
    consent: Consent,
    renewal: bool,
    notice: Notice,
    automatic: Automatic,
    unreachable: bool,
    pending_aggregates: u32,
    pending_batches: u32,
    pending_days: u32,
}
impl Snapshot {
    const UNAVAILABLE: Self = Self {
        consent: Consent::Unavailable,
        renewal: false,
        notice: Notice::NotApplicable,
        automatic: Automatic::Inactive,
        unreachable: false,
        pending_aggregates: 0,
        pending_batches: 0,
        pending_days: 0,
    };
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryStatus {
    /// Decisión sobre las estadísticas opcionales (no cambia con el aviso informativo).
    decision: Consent,
    available: bool,
    service: Service,
    mode: Mode,
    notice: Notice,
    automatic: Automatic,
    automatic_metrics: Vec<&'static str>,
    consent_metrics: Vec<&'static str>,
    notice_revision: i64,
    /// Versión de la política a la que se refiere la decisión.
    consent_version: &'static str,
    /// Pendiente porque la aceptación guardada es de otra versión de la política.
    consent_renewal: bool,
    excluded: bool,
    excluded_by_setting: bool,
    excluded_by_env: bool,
    pending_aggregates: u32,
    pending_batches: u32,
    pending_days: u32,
}
impl Consent {
    fn load(value: &AtomicU8) -> Self {
        match value.load(Ordering::Acquire) { 0 => Self::Pending, 1 => Self::Disabled,
            2 => Self::Enabled, _ => Self::Unavailable }
    }
}
/// Fila del lote: un agregado diario. Contadores con `value`; medidas solo con `counts` (histograma).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct WireEvent {
    day: String,
    metric: String,
    key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    value: Option<i64>,
    #[serde(default, rename = "counts", skip_serializing_if = "Option::is_none")]
    histogram: Option<[i64; 9]>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Batch {
    schema: u8,
    /// UUID v4 aleatorio de este lote: solo deduplica sus reintentos. No identifica instalaciones.
    batch_id: String,
    version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    channel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    platform: Option<String>,
    scope: Scope,
    events: Vec<WireEvent>,
}
fn is_uuid(value: &str) -> bool {
    Uuid::parse_str(value).is_ok_and(|u| u.get_version_num() == 4
        && u.get_variant() == uuid::Variant::RFC4122 && u.to_string() == value)
}
fn utc_day(offset: i64) -> String {
    let days = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() / 86400;
    civil_day(days as i64 + offset)
}
// Conversión del día UTC desde la época Unix, sin zona horaria ni dependencia adicional.
fn civil_day(days: i64) -> String {
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    let year = y + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}
fn valid_day(day: &str) -> bool {
    // Solo las fechas UTC reales de la ventana de retención.
    day.len() == 10 && (1-LIVE_DAYS..=0).any(|offset| utc_day(offset) == day)
}
fn allowed(metric: &str, key: &str) -> bool {
    match metric {
        "opens" | "new_installations" | "session_seconds" | "startup_ms" => key == "total",
        "messages" => MessageOutcome::accepts(key),
        "provider_outcomes" => ProviderOutcomeKey::accepts(key),
        "turn_duration_ms" => ProviderKind::accepts(key),
        "active_installations" => matches!(key, "day" | "month"),
        "unexpected_closes" => key == "unclean",
        "models" => Model::accepts(key),
        // Las claves literales se retiraron en 1.0.38, pero un lote pendiente de otra versión puede traerlas.
        "features" => Feature::accepts(key) || matches!(key, "workbench" | "live_preview"),
        "activation" => ActivationStep::accepts(key),
        "install_age_bucket" => InstallAgeBucket::accepts(key),
        "cli_combo" => CliCombo::accepts(key),
        "multi_agent" => MultiAgentDay::accepts(key),
        "updater" => UpdaterStep::accepts(key),
        "language" => Language::accepts(key),
        "errors" => ErrorKind::accepts(key) || key == "git_diff_fail",
        "failed_operations" => Operation::accepts(key) || key == "preview",
        "ram_mib" | "cpu_percent" => Component::accepts(key),
        _ => false,
    }
}
/// Intervalos cerrados de las medidas. Ninguna medida se envía como valor exacto ni como suma.
fn histogram_edges(metric: &str) -> Option<&'static [i64; 8]> {
    match metric {
        "session_seconds" => Some(&[60, 300, 900, 1800, 3600, 7200, 14400, 28800]),
        "startup_ms" => Some(&[250, 500, 1000, 2000, 4000, 8000, 16000, 32000]),
        "turn_duration_ms" => Some(&[1000, 3000, 8000, 15000, 30000, 60000, 120000, 300000]),
        "ram_mib" => Some(&[32, 64, 128, 256, 512, 1024, 2048, 4096]),
        "cpu_percent" => Some(&[1, 5, 10, 20, 35, 50, 75, 90]),
        _ => None,
    }
}
fn valid_event(event: &WireEvent) -> bool {
    if !valid_day(&event.day) || !allowed(&event.metric, &event.key) { return false; }
    if let Some(p) = event.provider.as_deref() {
        if !ProviderKind::accepts(p) { return false; }
    }
    match (histogram_edges(&event.metric), event.value, event.histogram) {
        (None, Some(value), None) => (1..=MAX_VALUE).contains(&value),
        (Some(_), None, Some(counts)) => counts.iter().all(|&n| (0..=MAX_SAMPLES).contains(&n))
            && (1..=MAX_SAMPLES).contains(&counts.iter().sum::<i64>()),
        _ => false,
    }
}
impl Batch {
    fn valid(&self) -> bool {
        let valid_channel = self.channel.as_deref().is_none_or(|c| matches!(c, "release" | "dev"));
        let valid_platform = self.platform.as_deref().is_none_or(|p| {
            matches!(p, "win-x64" | "macos-arm64" | "macos-x64" | "linux-appimage" | "linux-deb")
        });
        self.schema == SCHEMA && valid_version(&self.version)
            && valid_channel && valid_platform
            && is_uuid(&self.batch_id) && !self.events.is_empty()
            && self.events.len() <= MAX_BATCH && self.events.iter().all(valid_event)
            && (self.scope == Scope::Optional || self.events.iter().all(|e| AUTOMATIC_ELIGIBLE.contains(&e.metric.as_str())))
            && self.events.iter().enumerate().all(|(index, event)| !self.events[..index].iter()
                .any(|other| (event.day.as_str(), event.metric.as_str(), event.key.as_str())
                    == (other.day.as_str(), other.metric.as_str(), other.key.as_str())))
    }
}

/// Base local y métricas que la build declara automáticas (vacío = todo opcional).
struct Store(Connection, Metrics);

#[cfg(test)]
fn restore_v2_tables(db: &Connection) -> Result<()> {
    db.execute_batch("DROP TABLE aggregates; DROP TABLE session;
        CREATE TABLE aggregates (day TEXT NOT NULL, metric TEXT NOT NULL, key TEXT NOT NULL,
          value INTEGER NOT NULL DEFAULT 0,
          h0 INTEGER NOT NULL DEFAULT 0,h1 INTEGER NOT NULL DEFAULT 0,h2 INTEGER NOT NULL DEFAULT 0,
          h3 INTEGER NOT NULL DEFAULT 0,h4 INTEGER NOT NULL DEFAULT 0,h5 INTEGER NOT NULL DEFAULT 0,
          h6 INTEGER NOT NULL DEFAULT 0,h7 INTEGER NOT NULL DEFAULT 0,h8 INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(day,metric,key));
        CREATE TABLE session (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
          day TEXT NOT NULL, hour INTEGER NOT NULL, seconds INTEGER NOT NULL DEFAULT 0);
        PRAGMA user_version=2;")?;
    Ok(())
}

impl Store {
    #[cfg(test)]
    fn open(path: &Path) -> Result<Self> { Self::open_with(path, Metrics::default()) }
    fn open_with(path: &Path, automatic: Metrics) -> Result<Self> {
        let mut db = Connection::open(path)?;
        // Valida antes de cambiar el journal: el modo es persistente incluso si después
        // se rechaza el esquema o se deshace la transacción.
        let schema: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
        ensure!(schema <= STORE_SCHEMA, "esquema de telemetría desconocido");
        db.execute_batch("PRAGMA page_size=4096; PRAGMA secure_delete=ON; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;")?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let schema: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        ensure!(schema <= STORE_SCHEMA, "esquema de telemetría desconocido");
        tx.execute_batch("
            -- Decisión sobre las estadísticas opcionales. `installation_id` y `session_*` son columnas
            -- heredadas del formato v1: siempre NULL/0 desde el esquema 2.
            CREATE TABLE IF NOT EXISTS consent (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
              enabled INTEGER NOT NULL, installation_id TEXT, session_day TEXT, session_hour INTEGER,
              session_seconds INTEGER NOT NULL DEFAULT 0, consent_version TEXT);
            -- Régimen automático: revisión del aviso mostrado (información, no consentimiento) y oposición.
            CREATE TABLE IF NOT EXISTS automatic (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
              notice_revision INTEGER NOT NULL, objected INTEGER NOT NULL CHECK(objected IN (0,1)),
              installation_id TEXT, id_day TEXT);")?;
        // Sin versión guardada, la decisión es de la política 2.3 o anterior.
        if !Self::has_column(&tx, "consent", "consent_version")? {
            tx.execute_batch("ALTER TABLE consent ADD COLUMN consent_version TEXT;")?;
        }
        if schema < 2 {
            // Formato v1: la cola y el lote pendiente llevaban el identificador de instalación y horas.
            // Se eliminan sin enviarse. Un rechazo previo se conserva; una aceptación previa no se reutiliza
            // porque las condiciones cambian materialmente: se vuelve a preguntar una vez.
            tx.execute_batch("DROP TABLE IF EXISTS events; DROP TABLE IF EXISTS pending;
                DROP TABLE IF EXISTS aggregates; DROP TABLE IF EXISTS session;
                DELETE FROM consent WHERE enabled<>0;
                UPDATE consent SET installation_id=NULL, session_day=NULL, session_hour=NULL, session_seconds=0;
                UPDATE automatic SET installation_id=NULL, id_day=NULL;")?;
        }
        // Los nombres originales se reutilizan para crear el esquema nuevo con las mismas
        // definiciones que en un perfil vacío. Cada copia y su limpieza quedan en la transacción.
        let migrate_aggregates = schema == 2 && Self::needs_version(&tx, "aggregates")?;
        let migrate_session = schema == 2 && Self::needs_version(&tx, "session")?;
        if migrate_aggregates {
            tx.execute_batch("ALTER TABLE aggregates RENAME TO aggregates_v2;")?;
        }
        if migrate_session {
            tx.execute_batch("ALTER TABLE session RENAME TO session_v2;")?;
        }
        tx.execute_batch("
            -- Sesión en curso: día UTC, versión de origen y segundos transcurridos (sin hora).
            CREATE TABLE IF NOT EXISTS session (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
              day TEXT NOT NULL, version TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0);
            -- Agregados diarios pendientes de enviar. Medidas: solo histograma (h0..h8); `value` vale 0.
            CREATE TABLE IF NOT EXISTS aggregates (day TEXT NOT NULL, metric TEXT NOT NULL, key TEXT NOT NULL, version TEXT NOT NULL,
              value INTEGER NOT NULL DEFAULT 0,
              h0 INTEGER NOT NULL DEFAULT 0,h1 INTEGER NOT NULL DEFAULT 0,h2 INTEGER NOT NULL DEFAULT 0,
              h3 INTEGER NOT NULL DEFAULT 0,h4 INTEGER NOT NULL DEFAULT 0,h5 INTEGER NOT NULL DEFAULT 0,
              h6 INTEGER NOT NULL DEFAULT 0,h7 INTEGER NOT NULL DEFAULT 0,h8 INTEGER NOT NULL DEFAULT 0,
              PRIMARY KEY(day,metric,key,version));
            -- Un lote inmutable pendiente por categoría, con su día de creación para caducarlo.
            CREATE TABLE IF NOT EXISTS outbox (scope TEXT PRIMARY KEY CHECK(scope IN ('automatic','optional')),
              body TEXT NOT NULL, created_day TEXT NOT NULL);
            -- Memoria local de lo ya aportado: último día y mes contados como activos, fecha local del
            -- primer arranque (solo para calcular install_age_bucket localmente; nunca sale del equipo),
            -- hitos de activación ya contados, último día de cli_combo, proveedores usados hoy y momento del
            -- último envío del día en curso (solo para espaciarlos; nunca sale del equipo).
            CREATE TABLE IF NOT EXISTS activity (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
              last_day TEXT, last_month TEXT, installed INTEGER NOT NULL DEFAULT 0 CHECK(installed IN (0,1)),
              first_seen_day TEXT, milestones TEXT NOT NULL DEFAULT '',
              providers_day TEXT, providers_used TEXT NOT NULL DEFAULT '',
              cli_combo_day TEXT, live_sent_at INTEGER);")?;
        // Migración aditiva v3 -> v4 en perfiles ya existentes.
        for (col, ddl) in [
            ("first_seen_day", "ALTER TABLE activity ADD COLUMN first_seen_day TEXT;"),
            ("milestones", "ALTER TABLE activity ADD COLUMN milestones TEXT NOT NULL DEFAULT '';"),
            ("providers_day", "ALTER TABLE activity ADD COLUMN providers_day TEXT;"),
            ("providers_used", "ALTER TABLE activity ADD COLUMN providers_used TEXT NOT NULL DEFAULT '';"),
            ("cli_combo_day", "ALTER TABLE activity ADD COLUMN cli_combo_day TEXT;"),
            ("live_sent_at", "ALTER TABLE activity ADD COLUMN live_sent_at INTEGER;"),
        ] {
            if !Self::has_column(&tx, "activity", col)? {
                tx.execute_batch(ddl)?;
            }
        }
        // Un perfil que ya aportaba antes de v4 no es una instalación nueva: su antigüedad parte de la
        // creación de este archivo local (o de su último día activo) y no entra en el embudo de activación.
        let created = std::fs::metadata(path).and_then(|m| m.created()).ok().map(day_of);
        tx.execute("UPDATE activity SET first_seen_day=MIN(COALESCE(?1,last_day,?2),COALESCE(last_day,?2)), milestones=?3
            WHERE first_seen_day IS NULL", params![created, utc_day(0), ActivationStep::ALL.map(|s| s.key()).join(",")])?;
        let [before, after] = LEGACY_V2_VERSIONS;
        if migrate_aggregates {
            tx.execute("INSERT INTO aggregates(day,metric,key,version,value,h0,h1,h2,h3,h4,h5,h6,h7,h8)
                SELECT day,metric,key,CASE WHEN day<?1 THEN ?2 ELSE ?3 END,value,h0,h1,h2,h3,h4,h5,h6,h7,h8
                FROM aggregates_v2", params![LEGACY_V2_SPLIT_DAY, before, after])?;
            tx.execute_batch("DROP TABLE aggregates_v2;")?;
        }
        if migrate_session {
            tx.execute("INSERT INTO session(singleton,day,version,seconds)
                SELECT singleton,day,CASE WHEN day<?1 THEN ?2 ELSE ?3 END,seconds FROM session_v2",
                params![LEGACY_V2_SPLIT_DAY, before, after])?;
            tx.execute_batch("DROP TABLE session_v2;")?;
        }
        tx.pragma_update(None, "user_version", STORE_SCHEMA)?;
        tx.commit()?;
        let pages:i64=db.query_row("PRAGMA max_page_count=8192",[],|r|r.get(0))?;
        let page_size:i64=db.query_row("PRAGMA page_size",[],|r|r.get(0))?;
        ensure!(pages.saturating_mul(page_size)<=32*1024*1024,"cola fuera del límite");
        Ok(Self(db, automatic))
    }
    fn has_column(db: &Connection, table: &str, column: &str) -> Result<bool> {
        Ok(db.query_row("SELECT COUNT(*) > 0 FROM pragma_table_info(?1) WHERE name=?2", [table, column], |r| r.get(0))?)
    }
    fn live_sent_at(&self) -> Option<i64> {
        self.0.query_row("SELECT live_sent_at FROM activity WHERE singleton=1", [], |r| r.get(0)).optional().ok().flatten().flatten()
    }
    fn mark_live_sent(&self, at: i64) {
        // Sin fila todavía no hay sesión ni nada que enviar.
        let _ = self.0.execute("UPDATE activity SET live_sent_at=?1 WHERE singleton=1", [at]);
    }
    fn needs_version(db: &Connection, table: &str) -> Result<bool> {
        Ok(db.query_row("SELECT COUNT(*) > 0 AND COUNT(CASE WHEN name='version' THEN 1 END)=0
            FROM pragma_table_info(?1)", [table], |row| row.get(0))?)
    }
    /// (revisión del aviso, oposición).
    fn automatic_row(db: &Connection) -> Result<Option<(i64, bool)>> {
        Ok(db.query_row("SELECT notice_revision,objected FROM automatic WHERE singleton=1", [],
            |r| Ok((r.get(0)?, r.get(1)?))).optional()?)
    }
    fn automatic_active(&self) -> Result<bool> {
        Ok(!self.1.is_empty() && Self::automatic_row(&self.0)?
            .is_some_and(|(revision, objected)| revision >= NOTICE_REVISION && !objected))
    }
    fn optional_metrics(&self) -> Metrics { Scope::Optional.metrics(self.1) }
    /// Métricas que se pueden registrar ahora: las opcionales con consentimiento; con el régimen automático
    /// activo, además, las declaradas automáticas.
    fn active(&self) -> Result<Metrics> {
        let optional = if self.status()? == Consent::Enabled { self.optional_metrics() } else { Metrics::default() };
        Ok(if self.automatic_active()? { optional.union(self.1) } else { optional })
    }
    fn notice_state(&self) -> Result<(Notice, Automatic)> {
        if self.1.is_empty() { return Ok((Notice::NotApplicable, Automatic::Inactive)); }
        Ok(match Self::automatic_row(&self.0)? {
            None => (Notice::Pending, Automatic::Inactive),
            Some((revision, true)) => (if revision >= NOTICE_REVISION { Notice::Shown } else { Notice::NotApplicable }, Automatic::Objected),
            Some((revision, false)) if revision >= NOTICE_REVISION => (Notice::Shown, Automatic::Active),
            Some(_) => (Notice::Pending, Automatic::Inactive),
        })
    }
    /// Registra que el aviso vigente se ha mostrado. No es consentimiento: no toca la tabla `consent`.
    /// Conserva una oposición previa.
    fn acknowledge_notice(&mut self) -> Result<()> {
        self.0.execute("INSERT INTO automatic(singleton,notice_revision,objected) VALUES(1,?1,0)
            ON CONFLICT(singleton) DO UPDATE SET notice_revision=excluded.notice_revision", [NOTICE_REVISION])?;
        Ok(())
    }
    /// Borra los datos locales de una categoría (agregados y lote pendiente) y la sesión si ya no queda
    /// ningún régimen que la ampare.
    fn clear_scope(tx: &Connection, scope: Scope, metrics: Metrics, keep_session: bool) -> Result<()> {
        tx.execute(&format!("DELETE FROM aggregates WHERE metric IN ({})", metrics.sql()), [])?;
        tx.execute("DELETE FROM outbox WHERE scope=?1", [scope.key()])?;
        if !keep_session { tx.execute("DELETE FROM session", [])?; }
        Ok(())
    }
    /// Vacía toda la cola local pendiente sin alterar la memoria de aportaciones (`activity`) ni las decisiones guardadas.
    fn clear_all(&mut self) -> Result<()> {
        let tx = self.0.transaction()?;
        tx.execute("DELETE FROM aggregates", [])?;
        tx.execute("DELETE FROM outbox", [])?;
        tx.execute("DELETE FROM session", [])?;
        tx.commit()?;
        Ok(())
    }
    fn queue_summary(&self) -> (u32, u32, u32) {
        let aggregates: i64 = self.0.query_row("SELECT COUNT(*) FROM aggregates", [], |r| r.get(0)).unwrap_or(0);
        let mut days: std::collections::HashSet<String> = {
            let mut stmt = match self.0.prepare("SELECT DISTINCT day FROM aggregates") {
                Ok(s) => s,
                Err(_) => return (0, 0, 0),
            };
            stmt.query_map([], |r| r.get::<_, String>(0))
                .ok()
                .into_iter()
                .flatten()
                .filter_map(|r| r.ok())
                .collect()
        };
        let mut batches = 0u32;
        if let Ok(mut stmt) = self.0.prepare("SELECT body FROM outbox") {
            if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                for body in rows.flatten() {
                    batches = batches.saturating_add(1);
                    if let Ok(b) = serde_json::from_str::<Batch>(&body) {
                        for e in b.events {
                            days.insert(e.day);
                        }
                    }
                }
            }
        }
        (aggregates.max(0) as u32, batches, days.len() as u32)
    }
    /// Oposición (RGPD art. 21) al régimen automático, o su retirada. Oponerse borra los agregados y el
    /// lote pendiente automáticos.
    fn set_objection(&mut self, objected: bool) -> Result<()> {
        let automatic = self.1;
        let consent = self.status()? == Consent::Enabled;
        let tx = self.0.transaction()?;
        let revision = Self::automatic_row(&tx)?.map_or(0, |r| r.0);
        if objected { Self::clear_scope(&tx, Scope::Automatic, automatic, consent)?; }
        tx.execute("INSERT INTO automatic(singleton,notice_revision,objected) VALUES(1,?1,?2)
            ON CONFLICT(singleton) DO UPDATE SET objected=excluded.objected", params![revision, objected])?;
        tx.commit()?;
        Ok(())
    }
    /// Registra solo si la métrica está activa en el régimen aplicable; en otro caso no deja rastro.
    fn add_gated(db: &Connection, active: Metrics, day: &str, metric: &str, key: &str, value: i64) -> Result<()> {
        if active.contains(metric) { Self::add_at(db, day, metric, key, value) } else { Ok(()) }
    }
    fn status(&self) -> Result<Consent> {
        Ok(match self.consent_row()? {
            Some((false, _)) => Consent::Disabled,
            Some((true, true)) => Consent::Enabled,
            None | Some((true, false)) => Consent::Pending,
        })
    }
    /// (aceptado, de la versión vigente de la política).
    fn consent_row(&self) -> Result<Option<(bool, bool)>> {
        Ok(self.0.query_row("SELECT enabled, consent_version IS ?1 FROM consent WHERE singleton=1", [CONSENT_VERSION],
            |r| Ok((r.get(0)?, r.get(1)?))).optional()?)
    }
    /// Hay una aceptación, pero de otra versión de la política: no ampara nada hasta renovarla.
    fn needs_renewal(&self) -> Result<bool> { Ok(self.consent_row()? == Some((true, false))) }
    /// Borra sin enviar lo reunido con la aceptación de otra versión. La decisión anterior se conserva para
    /// poder explicar el cambio al volver a preguntar.
    fn clear_outdated(&mut self) -> Result<()> {
        let keep_session = self.automatic_active()?;
        let optional = self.optional_metrics();
        let tx = self.0.transaction()?;
        Self::clear_scope(&tx, Scope::Optional, optional, keep_session)?;
        tx.commit()?;
        Ok(())
    }
    /// Decisión sobre las estadísticas opcionales. Retirarla borra sus agregados y su lote pendiente; las
    /// automáticas, si siguen activas, no se tocan.
    fn set_consent(&mut self, enabled: bool) -> Result<()> {
        // Retirar se repite siempre: completa una retirada anterior que no llegó a guardarse.
        if enabled && self.status()? == Consent::Enabled { return Ok(()); }
        let automatic = self.automatic_active()?;
        let optional = self.optional_metrics();
        let tx = self.0.transaction()?;
        if !enabled { Self::clear_scope(&tx, Scope::Optional, optional, automatic)?; }
        tx.execute("DELETE FROM consent", [])?;
        tx.execute("INSERT INTO consent(singleton,enabled,consent_version) VALUES(1,?1,?2)", params![enabled, CONSENT_VERSION])?;
        tx.commit()?;
        Ok(())
    }
    fn add_at(db: &Connection, day: &str, metric: &str, key: &str, value: i64) -> Result<()> {
        Self::add_versioned(db, day, metric, key, value, VERSION)
    }
    fn add_versioned(db: &Connection, day: &str, metric: &str, key: &str, value: i64, version: &str) -> Result<()> {
        let histogram = histogram_edges(metric).map(|edges| {
            let mut bins = [0; 9];
            bins[edges.iter().position(|&edge| value <= edge).unwrap_or(8)] = 1;
            bins
        });
        let provider = if metric == "models" { Model::provider_for_key(key).map(str::to_owned) } else { None };
        let event = WireEvent {
            day: day.into(),
            metric: metric.into(),
            key: key.into(),
            provider,
            value: histogram.is_none().then_some(value),
            histogram,
        };
        ensure!(valid_event(&event), "métrica fuera de contrato");
        let (value, h) = (if histogram.is_some() { 0 } else { value }, histogram.unwrap_or([0; 9]));
        // La clave compuesta limita la cardinalidad a 82 días por categoría y versión. Si se llega al límite de un
        // acumulador se descarta la nueva observación.
        db.execute("INSERT INTO aggregates(day,metric,key,version,value,h0,h1,h2,h3,h4,h5,h6,h7,h8)
            VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)
            ON CONFLICT(day,metric,key,version) DO UPDATE SET value=value+excluded.value,
            h0=h0+excluded.h0,h1=h1+excluded.h1,h2=h2+excluded.h2,h3=h3+excluded.h3,h4=h4+excluded.h4,
            h5=h5+excluded.h5,h6=h6+excluded.h6,h7=h7+excluded.h7,h8=h8+excluded.h8
            WHERE value+excluded.value<=?15 AND h0+h1+h2+h3+h4+h5+h6+h7+h8+1<=?16",
            params![day, metric, key, version, value, h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], h[8], MAX_VALUE, MAX_SAMPLES])?;
        Ok(())
    }
    /// Días entre dos fechas `YYYY-MM-DD` (algoritmo civil de Howard Hinnant).
    fn days_from_civil(day: &str) -> Option<i64> {
        let mut parts = day.split('-');
        let y: i64 = parts.next()?.parse().ok()?;
        let m: i64 = parts.next()?.parse().ok()?;
        let d: i64 = parts.next()?.parse().ok()?;
        if parts.next().is_some() { return None; }
        let y = y - i64::from(m <= 2);
        let era = y.div_euclid(400);
        let yoe = y - era * 400;
        let mp = m + if m > 2 { -3 } else { 9 };
        let doy = (153 * mp + 2) / 5 + d - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        Some(era * 146097 + doe - 719468)
    }
    fn install_age_bucket_for(first_seen: &str, today: &str) -> InstallAgeBucket {
        let delta = Self::days_from_civil(today)
            .zip(Self::days_from_civil(first_seen))
            .map(|(t, f)| (t - f).max(0))
            .unwrap_or(0);
        match delta {
            0 => InstallAgeBucket::Day0,
            1..=3 => InstallAgeBucket::Day1To3,
            4..=7 => InstallAgeBucket::Day4To7,
            8..=30 => InstallAgeBucket::Day8To30,
            _ => InstallAgeBucket::Day30Plus,
        }
    }
    /// Contribución limitada por periodo: como máximo 1 instalación activa por día UTC y 1 por mes natural,
    /// 1 instalación nueva por perfil y 1 tramo de antigüedad (`install_age_bucket`) por día activo.
    /// La fecha local del primer arranque (`first_seen_day`) nunca sale del equipo.
    fn mark_active(db: &Connection, active: Metrics, today: &str) -> Result<()> {
        let row: Option<(Option<String>, Option<String>, bool, Option<String>)> = db.query_row(
            "SELECT last_day,last_month,installed,first_seen_day FROM activity WHERE singleton=1", [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).optional()?;
        let (mut last_day, mut last_month, mut installed, mut first_seen) = row.unwrap_or_default();
        let month = &today[..7];
        let before = (last_day.clone(), last_month.clone(), installed, first_seen.clone());
        let first_day_for_age = first_seen.clone().unwrap_or_else(|| today.to_owned());
        if first_seen.is_none() {
            first_seen = Some(first_day_for_age.clone());
        }
        let new_day = last_day.as_deref() != Some(today);
        if active.contains("active_installations") {
            if new_day {
                Self::add_at(db, today, "active_installations", "day", 1)?;
                last_day = Some(today.into());
            }
            if last_month.as_deref() != Some(month) {
                Self::add_at(db, today, "active_installations", "month", 1)?;
                last_month = Some(month.into());
            }
        }
        if new_day && active.contains("install_age_bucket") {
            let bucket = Self::install_age_bucket_for(&first_day_for_age, today);
            Self::add_at(db, today, "install_age_bucket", bucket.key(), 1)?;
            if last_day.as_deref() != Some(today) {
                last_day = Some(today.into());
            }
        }
        if active.contains("new_installations") && !installed {
            Self::add_at(db, today, "new_installations", "total", 1)?;
            installed = true;
        }
        if before != (last_day.clone(), last_month.clone(), installed, first_seen.clone()) {
            db.execute("INSERT INTO activity(singleton,last_day,last_month,installed,first_seen_day) VALUES(1,?1,?2,?3,?4)
                ON CONFLICT(singleton) DO UPDATE SET last_day=excluded.last_day,last_month=excluded.last_month,
                installed=excluded.installed,first_seen_day=COALESCE(activity.first_seen_day,excluded.first_seen_day)",
                params![last_day, last_month, installed, first_seen])?;
        }
        Ok(())
    }
    /// Registra cada hito del embudo de activación como máximo una vez por perfil (memoria solo local).
    /// Un hito implica los anteriores: quien envía un turno tiene una CLI y un proyecto, aunque se detectaran
    /// antes de aceptar las estadísticas. Así ningún paso supera al previo.
    fn record_activation_once(db: &Connection, active: Metrics, day: &str, step: ActivationStep) -> Result<()> {
        if !active.contains("activation") { return Ok(()); }
        let raw: String = db.query_row("SELECT milestones FROM activity WHERE singleton=1", [], |r| r.get(0))
            .optional()?.unwrap_or_default();
        let mut reached: Vec<&str> = raw.split(',').filter(|s| !s.is_empty()).collect();
        let before = reached.len();
        for implied in ActivationStep::ALL {
            if !reached.contains(&implied.key()) {
                Self::add_at(db, day, "activation", implied.key(), 1)?;
                reached.push(implied.key());
            }
            if implied.key() == step.key() { break; }
        }
        if reached.len() == before { return Ok(()); }
        db.execute("INSERT INTO activity(singleton,milestones,first_seen_day) VALUES(1,?1,?2)
            ON CONFLICT(singleton) DO UPDATE SET milestones=excluded.milestones,
            first_seen_day=COALESCE(activity.first_seen_day,excluded.first_seen_day)",
            params![reached.join(","), day])?;
        Ok(())
    }
    /// Registra la combinación de CLIs instalados como máximo una vez por día UTC.
    fn record_cli_combo_daily(db: &Connection, active: Metrics, day: &str, combo: CliCombo) -> Result<()> {
        if !active.contains("cli_combo") { return Ok(()); }
        let last: Option<String> = db.query_row("SELECT cli_combo_day FROM activity WHERE singleton=1", [], |r| r.get(0))
            .optional()?.flatten();
        if last.as_deref() == Some(day) { return Ok(()); }
        Self::add_at(db, day, "cli_combo", combo.key(), 1)?;
        db.execute("INSERT INTO activity(singleton,cli_combo_day,first_seen_day) VALUES(1,?1,?1)
            ON CONFLICT(singleton) DO UPDATE SET cli_combo_day=excluded.cli_combo_day,
            first_seen_day=COALESCE(activity.first_seen_day,excluded.first_seen_day)", [day])?;
        Ok(())
    }
    /// Registra uso diario de proveedores (1 único vs >1 proveedor distinto en el mismo día UTC).
    fn record_provider_used_daily(db: &Connection, active: Metrics, day: &str, provider: ProviderKind) -> Result<()> {
        if !active.contains("multi_agent") { return Ok(()); }
        let row: Option<(Option<String>, String)> = db.query_row(
            "SELECT providers_day,providers_used FROM activity WHERE singleton=1", [],
            |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        let (stored_day, stored_used) = row.unwrap_or_default();
        let mut used: Vec<&str> = if stored_day.as_deref() == Some(day) {
            stored_used.split(',').filter(|s| !s.is_empty()).collect()
        } else {
            Vec::new()
        };
        let pkey = provider.key();
        if used.contains(&pkey) { return Ok(()); }
        // El primer proveedor del día cuenta el día; el segundo lo marca además como multi-agente.
        let prev_len = used.len();
        used.push(pkey);
        if prev_len == 0 {
            Self::add_at(db, day, "multi_agent", MultiAgentDay::SingleProviderDay.key(), 1)?;
        } else if prev_len == 1 {
            Self::add_at(db, day, "multi_agent", MultiAgentDay::MultiProviderDay.key(), 1)?;
        }
        let joined = used.join(",");
        db.execute("INSERT INTO activity(singleton,providers_day,providers_used,first_seen_day) VALUES(1,?1,?2,?1)
            ON CONFLICT(singleton) DO UPDATE SET providers_day=excluded.providers_day,providers_used=excluded.providers_used,
            first_seen_day=COALESCE(activity.first_seen_day,excluded.first_seen_day)", params![day, joined])?;
        Ok(())
    }
    fn prune_aggregates(db: &Connection) -> Result<()> {
        // Incluso con cambios arbitrarios del reloj, la cola mantiene una cota absoluta.
        db.execute("DELETE FROM aggregates WHERE day<?1 OR day>?2", params![utc_day(1-LIVE_DAYS), utc_day(0)])?;
        let versions: Vec<String> = {
            let mut stmt = db.prepare("SELECT DISTINCT version FROM aggregates")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows
        };
        for version in versions {
            if !valid_version(&version) {
                db.execute("DELETE FROM aggregates WHERE version=?1", [version])?;
            }
        }
        Ok(())
    }
    fn record_single_event(db: &Connection, active: Metrics, day: &str, event: Event) -> Result<()> {
        match event {
            Event::Activation { step } => Self::record_activation_once(db, active, day, step),
            Event::CliCombo { combo } => Self::record_cli_combo_daily(db, active, day, combo),
            Event::ProviderUsed { provider } => Self::record_provider_used_daily(db, active, day, provider),
            other => {
                if let Some((metric, key, value)) = other.metric() {
                    Self::add_gated(db, active, day, metric, key, value)?;
                }
                Ok(())
            }
        }
    }
    #[cfg_attr(not(test), allow(dead_code))]
    fn record_batch(&mut self, events: &[Event]) -> Result<()> {
        self.record_batch_on(&utc_day(0), events)
    }
    #[cfg_attr(not(test), allow(dead_code))]
    fn record_batch_on(&mut self, day: &str, events: &[Event]) -> Result<()> {
        ensure!(valid_day(day), "día fuera de la ventana");
        let active = self.active()?;
        let tx = self.0.transaction()?;
        for &event in events {
            Self::record_single_event(&tx, active, day, event)?;
        }
        Self::prune_aggregates(&tx)?;
        tx.commit()?;
        Ok(())
    }
    fn record_events_on(&mut self, events: &[(String, Event)]) -> Result<()> {
        let active = self.active()?;
        let tx = self.0.transaction()?;
        for (day, event) in events {
            if !valid_day(day) { continue; }
            Self::record_single_event(&tx, active, day, *event)?;
        }
        Self::prune_aggregates(&tx)?;
        tx.commit()?;
        Ok(())
    }
    /// Descarta lotes caducados, inválidos o de una categoría que ya no está activa.
    fn prune(&self) -> Result<()> {
        Self::prune_aggregates(&self.0)?;
        let active = self.active()?;
        let rows: Vec<(String, String, String)> = {
            let mut stmt = self.0.prepare("SELECT scope,body,created_day FROM outbox")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows
        };
        for (scope, body, created) in rows {
            let keep = serde_json::from_str::<Batch>(&body).is_ok_and(|b| b.valid() && b.scope.key() == scope
                && b.events.iter().all(|e| active.contains(&e.metric)))
                && created.as_str() >= utc_day(-PENDING_DAYS).as_str() && created.as_str() <= utc_day(0).as_str();
            if !keep { self.0.execute("DELETE FROM outbox WHERE scope=?1", [scope])?; }
        }
        Ok(())
    }
    fn start_session(&mut self, locale: Language, startup_ms: Option<u32>) -> Result<()> {
        let active = self.active()?;
        ensure!(!active.is_empty(), "sin régimen activo");
        let today = utc_day(0);
        let tx = self.0.transaction()?;
        let prior: Option<(String, i64, String)> = tx.query_row("SELECT day,seconds,version FROM session WHERE singleton=1", [],
            |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
        if let Some((day, seconds, version)) = prior.filter(|(d, _, v)| valid_day(d) && valid_version(v)) {
            if active.contains("unexpected_closes") {
                Self::add_versioned(&tx, &day, "unexpected_closes", "unclean", 1, &version)?;
            }
            if active.contains("session_seconds") && (0..=MAX_SESSION_SECONDS).contains(&seconds) {
                Self::add_versioned(&tx, &day, "session_seconds", "total", seconds, &version)?;
            }
        }
        Self::mark_active(&tx, active, &today)?;
        Self::record_activation_once(&tx, active, &today, ActivationStep::AppOpened)?;
        Self::add_gated(&tx, active, &today, "opens", "total", 1)?;
        Self::add_gated(&tx, active, &today, "language", locale.key(), 1)?;
        if let Some(ms) = startup_ms.filter(|ms| *ms <= 600_000) {
            Self::add_gated(&tx, active, &today, "startup_ms", "total", ms.into())?;
        }
        tx.execute("INSERT INTO session(singleton,day,version,seconds) VALUES(1,?1,?2,0)
            ON CONFLICT(singleton) DO UPDATE SET day=excluded.day,version=excluded.version,seconds=0", params![today, VERSION])?;
        Self::prune_aggregates(&tx)?;
        tx.commit()?;
        Ok(())
    }
    /// Punto de control periódico: segundos activos de la sesión (acotados a 24 h) y, si cruza la
    /// medianoche UTC, la contribución de actividad del nuevo día.
    fn heartbeat(&self, seconds: i64) -> Result<()> {
        self.0.execute("UPDATE session SET seconds=?1 WHERE singleton=1", [seconds.clamp(0, MAX_SESSION_SECONDS)])?;
        Self::mark_active(&self.0, self.active()?, &utc_day(0))?;
        Ok(())
    }
    fn close_session(&mut self, seconds: i64) -> Result<()> {
        let active = self.active()?;
        let tx = self.0.transaction()?;
        if active.contains("session_seconds") {
            let prior: Option<(String, String)> = tx.query_row("SELECT day,version FROM session WHERE singleton=1", [],
                |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
            if let Some((day, version)) = prior.filter(|(d, v)| valid_day(d) && valid_version(v)) {
                Self::add_versioned(&tx, &day, "session_seconds", "total", seconds.clamp(0, MAX_SESSION_SECONDS), &version)?;
            }
        }
        tx.execute("DELETE FROM session", [])?;
        Self::prune_aggregates(&tx)?;
        tx.commit()?;
        Ok(())
    }
    /// Siguiente lote que enviar: primero un lote pendiente (mismo UUID y mismo contenido en cada
    /// reintento) y, si no hay, uno nuevo de una categoría activa con los días hasta `cutoff`.
    #[cfg(test)]
    fn batch(&mut self) -> Result<Option<Batch>> { self.batch_until(&utc_day(0)) }
    fn batch_until(&mut self, cutoff: &str) -> Result<Option<Batch>> {
        self.prune()?;
        let active = self.active()?;
        let tx = self.0.transaction()?;
        for scope in [Scope::Automatic, Scope::Optional] {
            let pending: Option<String> = tx.query_row("SELECT body FROM outbox WHERE scope=?1", [scope.key()], |r| r.get(0)).optional()?;
            if let Some(batch) = pending.and_then(|b| serde_json::from_str::<Batch>(&b).ok()) { return Ok(Some(batch)); }
        }
        for scope in [Scope::Automatic, Scope::Optional] {
            let metrics = Metrics(scope.metrics(self.1).0 & active.0);
            if metrics.is_empty() { continue; }
            let keys = metrics.sql();
            let version: Option<String> = tx.query_row(&format!("SELECT version FROM aggregates
                WHERE day<=?1 AND metric IN ({keys}) ORDER BY day,version LIMIT 1"), [cutoff], |r| r.get(0)).optional()?;
            let Some(version) = version else { continue; };
            let rows = {
                let mut stmt = tx.prepare(&format!("SELECT day,metric,key,value,h0,h1,h2,h3,h4,h5,h6,h7,h8
                    FROM aggregates WHERE day<=?1 AND version=?2 AND metric IN ({keys}) ORDER BY day,metric,key LIMIT ?3"))?;
                let rows = stmt.query_map(params![cutoff, version, MAX_BATCH as i64], |r| {
                    let metric: String = r.get(1)?;
                    let measure = histogram_edges(&metric).is_some();
                    let value: i64 = r.get(3)?;
                    let histogram = if measure {
                        Some([r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?,r.get(8)?,r.get(9)?,r.get(10)?,r.get(11)?,r.get(12)?])
                    } else { None };
                    let key: String = r.get(2)?;
                    let provider = if metric == "models" { Model::provider_for_key(&key).map(str::to_owned) } else { None };
                    Ok(WireEvent { day: r.get(0)?, metric, key, provider, value: (!measure).then_some(value), histogram })
                })?.collect::<rusqlite::Result<Vec<_>>>()?;
                rows
            };
            for row in &rows {
                tx.execute("DELETE FROM aggregates WHERE day=?1 AND metric=?2 AND key=?3 AND version=?4",
                    params![row.day, row.metric, row.key, version])?;
            }
            let events: Vec<_> = rows.into_iter().filter(valid_event).collect();
            if events.is_empty() { continue; }
            let batch = Batch {
                schema: SCHEMA,
                batch_id: Uuid::new_v4().to_string(),
                version,
                channel: Some(current_channel().to_owned()),
                platform: current_platform().map(str::to_owned),
                scope,
                events,
            };
            ensure!(batch.valid(), "lote inválido");
            tx.execute("INSERT INTO outbox(scope,body,created_day) VALUES(?1,?2,?3)",
                params![scope.key(), serde_json::to_string(&batch)?, utc_day(0)])?;
            tx.commit()?;
            return Ok(Some(batch));
        }
        tx.commit()?;
        Ok(None)
    }
    /// Acuse del servidor (HTTP 202): elimina el lote y, con él, su UUID. No queda registro local.
    fn acknowledge(&self, id: &str) -> Result<()> {
        let rows: Vec<(String, String)> = {
            let mut stmt = self.0.prepare("SELECT scope,body FROM outbox")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            rows
        };
        for (scope, body) in rows {
            if serde_json::from_str::<Batch>(&body).is_ok_and(|b| b.batch_id == id) {
                self.0.execute("DELETE FROM outbox WHERE scope=?1", [scope])?;
            }
        }
        Ok(())
    }
}

enum Command {
    Status(oneshot::Sender<Snapshot>),
    Consent(bool, oneshot::Sender<Result<Consent,String>>),
    Notice(oneshot::Sender<Result<(),String>>),
    Objection(bool, oneshot::Sender<Result<(),String>>),
    Exclude(bool, oneshot::Sender<Result<(),String>>),
    Ready(Language, Option<u32>, oneshot::Sender<Option<bool>>),
    Record(String, Event),
    Tick,
    Sent(String, bool),
    Shutdown(oneshot::Sender<()>),
}
/// Régimen automático de la build y su estado vivo (aviso mostrado, oposición y exclusión local).
#[derive(Clone, Default)]
struct Policy {
    automatic: Metrics,
    live: Arc<AtomicBool>,
    excluded: Arc<AtomicBool>,
}
#[derive(Clone, Default)]
pub struct Telemetry {
    tx: Option<mpsc::Sender<Command>>,
    status: Arc<AtomicU8>,
    available: bool,
    excluded_by_env: bool,
    excluded_by_setting: Arc<AtomicBool>,
    owned: Arc<parking_lot::Mutex<processes::Sampler>>,
    generation: Arc<std::sync::atomic::AtomicU64>,
    consent_lock: Arc<tokio::sync::Mutex<()>>,
    policy: Policy,
    /// Última combinación de CLIs detectada (solo en memoria). La detección del arranque llega antes que la
    /// sesión de estadísticas, así que se registra al empezar esta y en cada tic (una vez por día UTC).
    cli_combo: Arc<parking_lot::Mutex<Option<CliCombo>>>,
}
/// Métricas automáticas declaradas por la build firmada (vacío salvo base jurídica acreditada).
fn automatic_config() -> Metrics { Metrics::parse_automatic(option_env!("STUDIO_TELEMETRY_AUTOMATIC")) }
fn qa_env_active() -> bool {
    ["DUOVRA_BETA_TEST_PROFILE","DUOVRA_RC1_TEST_PROFILE","DUOVRA_BACKGROUND_TEST_PROFILE",
        "DUOVRA_PATTERN_TEST_PROFILE","DUOVRA_ISOLATED_QA_SESSION","DUOVRA_ISOLATED_QA_ROOT",
        "DUOVRA_QA_LIVE_REPORT","DUOVRA_QA"].iter().any(|name| std::env::var_os(name).is_some())
}
fn is_official_release_target(
    debug: bool,
    qa_feature: bool,
    is_dev: bool,
    identifier: &str,
    release_build: Option<&str>,
    qa_env: bool,
) -> bool {
    !debug && !qa_feature && !is_dev && identifier == "dev.duovra.studio.beta"
        && release_build == Some("1") && !qa_env
}
fn production(identifier: &str) -> bool {
    is_official_release_target(
        cfg!(debug_assertions),
        cfg!(any(feature = "qa-loopback", feature = "qa-isolation")),
        tauri::is_dev(),
        identifier,
        option_env!("DUOVRA_RELEASE_BUILD"),
        qa_env_active(),
    )
}
fn parse_env_flag(raw: Option<&str>) -> bool {
    raw.map(str::trim)
        .is_some_and(|v| matches!(v.to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
}
fn env_telemetry_disabled() -> bool {
    parse_env_flag(std::env::var("DUOVRA_DISABLE_TELEMETRY").ok().as_deref())
}
fn endpoint(identifier: &str) -> Option<Url> {
    if !production(identifier) { return None; }
    validated_endpoint(option_env!("STUDIO_TELEMETRY_ENDPOINT")?)
}
fn validated_endpoint(raw: &str) -> Option<Url> {
    let url = Url::parse(raw).ok()?;
    (url.scheme() == "https" && url.host_str().is_some() && url.username().is_empty()
        && url.password().is_none() && url.query().is_none() && url.fragment().is_none()
        && url.path() == "/api/v1/ingest").then_some(url)
}
// Solo se observa el proceso nativo propio. No se enumeran procesos, usuarios,
// ventanas ni rutas. La CPU se normaliza por la capacidad lógica disponible.
#[derive(Default)]
struct BackendSampler {
    // Solo `sample` (Windows) mide la CPU del proceso propio.
    #[cfg_attr(not(windows), allow(dead_code))]
    previous: Option<(Instant,u64)>,
}
impl BackendSampler {
    #[cfg(windows)]
    fn sample(&mut self, store: &Store) {
        use windows::Win32::{
            Foundation::{FILETIME,HANDLE},
            System::Threading::{GetCurrentProcess, GetProcessTimes},
        };
        // ABI de PROCESS_MEMORY_COUNTERS (psapi.h, disponible en kernel32 desde Windows 7).
        // Evita habilitar otro módulo de bindings de Windows para una sola consulta.
        #[repr(C)]
        #[derive(Default)]
        struct ProcessMemoryCounters {
            cb: u32,
            page_fault_count: u32,
            peak_working_set_size: usize,
            working_set_size: usize,
            quota_peak_paged_pool_usage: usize,
            quota_paged_pool_usage: usize,
            quota_peak_non_paged_pool_usage: usize,
            quota_non_paged_pool_usage: usize,
            pagefile_usage: usize,
            peak_pagefile_usage: usize,
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn K32GetProcessMemoryInfo(process: HANDLE, counters: *mut std::ffi::c_void, size: u32) -> i32;
        }
        let now = Instant::now();
        let mut memory = ProcessMemoryCounters::default();
        let cb = std::mem::size_of::<ProcessMemoryCounters>() as u32;
        memory.cb = cb;
        let (mut created,mut exited,mut kernel,mut user) =
            (FILETIME::default(),FILETIME::default(),FILETIME::default(),FILETIME::default());
        let process = unsafe { GetCurrentProcess() };
        let day = utc_day(0);
        let active = store.active().unwrap_or_default();
        if unsafe { K32GetProcessMemoryInfo(process,(&mut memory as *mut ProcessMemoryCounters).cast(),cb) } != 0 {
            let mib = memory.working_set_size / (1024 * 1024);
            if mib <= 1_048_576 {
                let _ = Store::add_gated(&store.0,active,&day,"ram_mib","backend",mib as i64);
            }
        }
        if unsafe { GetProcessTimes(process,&mut created,&mut exited,&mut kernel,&mut user) }.is_ok() {
            let ticks = |t: FILETIME| (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime);
            let total = ticks(kernel).saturating_add(ticks(user));
            if let Some((previous,old)) = self.previous.replace((now,total)) {
                let elapsed = now.duration_since(previous).as_secs_f64();
                if elapsed >= 1.0 && total >= old {
                    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1) as f64;
                    let percent = ((total-old) as f64 / 10_000_000.0 / elapsed / cores * 100.0)
                        .round().clamp(0.0,100.0) as i64;
                    let _ = Store::add_gated(&store.0,active,&day,"cpu_percent","backend",percent);
                }
            }
        }
    }
    #[cfg(not(windows))]
    fn sample(&mut self, _store: &Store) {}
}
async fn send_batch(client: &Client, endpoint: Url, batch: &Batch) -> bool {
    client.post(endpoint).json(batch).send().await
        .is_ok_and(|r| r.status().as_u16() == 202)
}
fn write_revocation_marker(path: &Path) -> std::io::Result<()> {
    std::fs::OpenOptions::new().write(true).create(true).truncate(true).open(path)?.sync_all()
}
fn remove_revocation_marker(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}
impl Telemetry {
    pub fn new(data_dir: Option<PathBuf>, identifier: &str, app: tauri::AppHandle, excluded_setting: bool) -> Self {
        let excluded_by_env = env_telemetry_disabled();
        let excluded_flag = excluded_by_env || excluded_setting;
        let mut this = Self {
            status: Arc::new(AtomicU8::new(Consent::Unavailable as u8)),
            excluded_by_env,
            excluded_by_setting: Arc::new(AtomicBool::new(excluded_setting)),
            policy: Policy { excluded: Arc::new(AtomicBool::new(excluded_flag)), ..Default::default() },
            ..Default::default()
        };
        if !production(identifier) { return this; }
        let Some(dir) = data_dir else { return this; };
        let transport = endpoint(identifier).and_then(|endpoint| {
            let client = Client::builder().https_only(true).redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(20)).build().ok()?;
            Some((endpoint,client))
        });
        this.available = transport.is_some();
        // Sin servicio configurado no hay régimen automático que aplicar.
        if this.available { this.policy.automatic = automatic_config(); }
        let (tx, rx) = mpsc::channel(512);
        let weak = tx.downgrade();
        let worker_weak = weak.clone();
        this.status.store(Consent::Pending as u8, Ordering::Release);
        let status = Arc::clone(&this.status);
        let policy = this.policy.clone();
        let path = dir.join("telemetry-v1.sqlite3");
        let worker = std::thread::Builder::new().name("duovra-telemetry".into()).spawn(move || {
            run_worker_with(path, transport, rx, worker_weak, status, INTERVAL, policy);
        });
        if worker.is_err() {
            this.status.store(Consent::Unavailable as u8, Ordering::Release);
            this.available = false;
            return this;
        }
        this.tx = Some(tx);
        if this.available { this.start_ticker(weak,Some(app),INTERVAL); }
        this
    }
    fn start_ticker(&self, weak:mpsc::WeakSender<Command>, app:Option<tauri::AppHandle>, interval:Duration) {
        let mut sampler=self.clone();
        sampler.tx=None;
        tauri::async_runtime::spawn(async move {
            let mut timer = tokio::time::interval(interval);
            timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            timer.tick().await;
            loop {
                timer.tick().await;
                let Some(tx) = weak.upgrade() else { break; };
                let mut active=sampler.clone();
                active.tx=Some(tx.clone());
                if let Some(app)=app.as_ref() {active.sample_owned(app).await;}
                if tx.send(Command::Tick).await.is_err() { break; }
            }
        });
    }
    fn is_excluded(&self) -> bool {
        self.excluded_by_env || self.excluded_by_setting.load(Ordering::Acquire) || self.policy.excluded.load(Ordering::Acquire)
    }
    /// Hay algún régimen activo: no está excluido y tiene consentimiento otorgado o régimen automático vivo.
    pub(crate) fn enabled(&self)->bool {
        self.available && !self.is_excluded() && (Consent::load(&self.status)==Consent::Enabled || self.policy.live.load(Ordering::Acquire))
    }
    pub fn set_cli_combo(&self, combo: CliCombo) {
        *self.cli_combo.lock() = Some(combo);
        self.record_cli_combo();
    }
    fn record_cli_combo(&self) {
        let Some(combo) = *self.cli_combo.lock() else { return };
        self.record(Event::CliCombo { combo });
        if !matches!(combo, CliCombo::None) { self.record(Event::Activation { step: ActivationStep::CliDetected }); }
    }
    pub fn record(&self, event: Event) {
        if self.enabled() {
            if let Some(tx) = &self.tx { let _ = tx.try_send(Command::Record(utc_day(0), event)); }
        }
    }
    pub(crate) fn register_agent(&self, child:&tokio::process::Child) {
        let mut owned=self.owned.lock();
        if self.enabled() {owned.register(child);}
    }
    async fn sample_owned(&self, app:&tauri::AppHandle) {
        if !self.enabled() {return}
        self.record_cli_combo();
        let generation=self.generation.load(Ordering::Acquire);
        let valid=|| self.enabled() && self.generation.load(Ordering::Acquire)==generation;
        let mut events={
            let mut owned=self.owned.lock();
            if !valid() {return}
            owned.agent_events()
        };
        events.extend(processes::webview_events(app,&self.owned,valid).await);
        // Serializa con la retirada: no introducir muestras de una participación anterior.
        let _owned=self.owned.lock();
        if valid() {for event in events {self.record(event);}}
    }
    fn describe(&self, s: Snapshot) -> TelemetryStatus {
        let automatic = self.policy.automatic;
        let mode = if automatic.is_empty() { Mode::Consent }
            else if automatic == Metrics::ALL { Mode::Automatic } else { Mode::Hybrid };
        let service = if !self.available { Service::Unconfigured }
            else if s.unreachable { Service::Unreachable } else { Service::Configured };
        let excluded_by_setting = self.excluded_by_setting.load(Ordering::Acquire);
        let excluded = self.is_excluded();
        TelemetryStatus {
            decision: s.consent,
            available: self.available && s.consent != Consent::Unavailable,
            service,
            mode,
            notice: s.notice,
            automatic: s.automatic,
            automatic_metrics: automatic.names(),
            consent_metrics: Metrics::ALL.without(automatic).names(),
            notice_revision: NOTICE_REVISION,
            consent_version: CONSENT_VERSION,
            consent_renewal: s.renewal,
            excluded,
            excluded_by_setting,
            excluded_by_env: self.excluded_by_env,
            pending_aggregates: if excluded { 0 } else { s.pending_aggregates },
            pending_batches: if excluded { 0 } else { s.pending_batches },
            pending_days: if excluded { 0 } else { s.pending_days },
        }
    }
    pub async fn status(&self) -> TelemetryStatus {
        let Some(tx) = &self.tx else { return self.describe(Snapshot::UNAVAILABLE); };
        let (reply, rx) = oneshot::channel();
        if tx.send(Command::Status(reply)).await.is_err() { return self.describe(Snapshot::UNAVAILABLE); }
        self.describe(rx.await.unwrap_or(Snapshot::UNAVAILABLE))
    }
    /// Activa o desactiva la exclusión de este equipo y vacía cualquier agregado o lote pendiente.
    pub async fn set_excluded(&self, excluded: bool) -> Result<TelemetryStatus, String> {
        let _consent = self.consent_lock.lock().await;
        self.excluded_by_setting.store(excluded, Ordering::Release);
        let effective = self.excluded_by_env || excluded;
        self.policy.excluded.store(effective, Ordering::Release);
        if effective {
            self.policy.live.store(false, Ordering::Release);
            self.stop_sampling();
        }
        if let Some(tx) = &self.tx {
            let (reply, rx) = oneshot::channel();
            tx.send(Command::Exclude(effective, reply)).await.map_err(|_| "Telemetría no disponible.".to_owned())?;
            rx.await.map_err(|_| "Telemetría no disponible.".to_owned())??;
        }
        Ok(self.status().await)
    }
    /// Detiene en el acto la observación de procesos de una participación que se retira.
    fn stop_sampling(&self) {
        let mut owned=self.owned.lock();
        self.generation.fetch_add(1,Ordering::AcqRel);
        *owned=Default::default();
    }
    pub async fn set_consent(&self, enabled: bool) -> Result<TelemetryStatus,String> {
        let _consent=self.consent_lock.lock().await;
        if enabled && self.is_excluded() {return Err("Telemetría excluida en este equipo.".into());}
        if enabled && !self.available {return Err("Telemetría no disponible.".into());}
        // Sin servicio configurado no hay consentimiento que pedir: rechazar desde un estado pendiente
        // no se guarda, para que la decisión se tome cuando exista Analytics y no quede un «no» ficticio.
        // Una participación previa sí se puede retirar (borra la cola y el identificador locales).
        if !enabled && !self.available && self.status().await.decision != Consent::Enabled {
            return Ok(self.status().await);
        }
        if !enabled {
            self.status.store(Consent::Disabled as u8,Ordering::Release);
            self.stop_sampling();
        }
        let tx = self.tx.as_ref().ok_or("Telemetría no disponible.")?;
        let (reply, rx) = oneshot::channel();
        tx.send(Command::Consent(enabled, reply)).await.map_err(|_| "Telemetría no disponible.")?;
        rx.await.map_err(|_| "Telemetría no disponible.")??;
        Ok(self.status().await)
    }
    /// «Continuar» en el aviso informativo: registra que la información se ha mostrado. No es
    /// consentimiento y no existe sin régimen automático ni servicio configurado.
    pub async fn acknowledge_notice(&self) -> Result<TelemetryStatus,String> {
        let _consent=self.consent_lock.lock().await;
        if self.is_excluded() { return Err("Telemetría excluida en este equipo.".into()); }
        if !self.available || self.policy.automatic.is_empty() { return Err("Aviso informativo no aplicable.".into()); }
        let tx = self.tx.as_ref().ok_or("Telemetría no disponible.")?;
        let (reply, rx) = oneshot::channel();
        tx.send(Command::Notice(reply)).await.map_err(|_| "Telemetría no disponible.")?;
        rx.await.map_err(|_| "Telemetría no disponible.")??;
        Ok(self.status().await)
    }
    /// Oposición al régimen automático (o su retirada). Sin régimen automático no hay a qué oponerse:
    /// el régimen de consentimiento se retira con `set_consent(false)`.
    pub async fn set_objection(&self, objected: bool) -> Result<TelemetryStatus,String> {
        let _consent=self.consent_lock.lock().await;
        if self.policy.automatic.is_empty() { return Err("No hay estadísticas automáticas.".into()); }
        if objected {
            self.policy.live.store(false, Ordering::Release);
            if Consent::load(&self.status) != Consent::Enabled { self.stop_sampling(); }
        }
        let tx = self.tx.as_ref().ok_or("Telemetría no disponible.")?;
        let (reply, rx) = oneshot::channel();
        tx.send(Command::Objection(objected, reply)).await.map_err(|_| "Telemetría no disponible.")?;
        rx.await.map_err(|_| "Telemetría no disponible.")??;
        Ok(self.status().await)
    }
    pub async fn ready(&self, locale: Language, startup_ms: Option<u32>) -> Option<bool> {
        if self.enabled() {
            if let Some(tx) = &self.tx {
                let (reply,rx)=oneshot::channel();
                if tx.send(Command::Ready(locale,startup_ms,reply)).await.is_ok() {return rx.await.ok().flatten()}
            }
        }
        None
    }
    pub async fn shutdown(&self) {
        if let Some(tx) = &self.tx {
            let (reply, rx) = oneshot::channel();
            if tx.send(Command::Shutdown(reply)).await.is_ok() { let _ = rx.await; }
        }
    }
}
/// Régimen de consentimiento únicamente (pruebas y builds sin métricas automáticas acreditadas).
#[cfg(test)]
fn run_worker(path: PathBuf, transport: Option<(Url,Client)>, rx: mpsc::Receiver<Command>,
    weak: mpsc::WeakSender<Command>, status: Arc<AtomicU8>, retry_interval:Duration) {
    run_worker_with(path, transport, rx, weak, status, retry_interval, Policy::default());
}
fn day_of(time: SystemTime) -> String {
    civil_day(time.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64 / 86_400)
}
fn refresh_live(live: &AtomicBool, store: &Option<Store>) {
    live.store(store.as_ref().is_some_and(|s| s.automatic_active().unwrap_or(false)), Ordering::Release);
}
/// Reparte los envíos del día en curso: un lote por categoría activa cada `LIVE_INTERVAL`. El resto del
/// tiempo solo salen días cerrados. El último envío se recuerda en el equipo: reabrir Duovra no lo adelanta.
struct LiveSend { batches: u8, left: u8, interval: Duration }
impl LiveSend {
    fn new(batches: u8, interval: Duration) -> Self { Self { batches, left: 0, interval } }
    fn cutoff(&mut self, store: &Store) -> String {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
        // Un envío «futuro» indica que el reloj se ha atrasado: no bloquea el siguiente.
        if store.live_sent_at().is_none_or(|sent| sent > now || now - sent >= self.interval.as_secs() as i64) {
            store.mark_live_sent(now);
            self.left = self.batches;
        }
        let live = self.left > 0;
        self.left = self.left.saturating_sub(1);
        utc_day(if live { 0 } else { -1 })
    }
}
/// Duración activa de la sesión: suma como máximo un intervalo por tic. Tras una suspensión o hibernación
/// el reloj salta horas de golpe y ese salto no cuenta como uso. El total se acota a 24 h.
struct SessionClock {
    active: Duration,
    last: Instant,
}
impl SessionClock {
    fn start() -> Self { Self { active: Duration::ZERO, last: Instant::now() } }
    fn advance(&mut self) -> i64 { self.advance_to(Instant::now()) }
    fn advance_to(&mut self, now: Instant) -> i64 {
        self.active += now.saturating_duration_since(self.last).min(INTERVAL);
        self.last = now;
        (self.active.as_secs() as i64).min(MAX_SESSION_SECONDS)
    }
}

fn run_worker_with(path: PathBuf, transport: Option<(Url,Client)>, mut rx: mpsc::Receiver<Command>,
    weak: mpsc::WeakSender<Command>, status: Arc<AtomicU8>, retry_interval:Duration, policy: Policy) {
    // Sin transporte no hay régimen automático: ni aviso informativo ni identificador.
    let automatic = if transport.is_some() { policy.automatic } else { Metrics::default() };
    let live = policy.live;
    let excluded_flag = policy.excluded;
    let is_excluded = || excluded_flag.load(Ordering::Acquire);
    // Un marcador vacío y sin identificador permite que un fallo de SQLite al revocar
    // no reactive el consentimiento anterior al reiniciar. Solo se elimina tras opt-in.
    let revoked = path.with_extension("revoked");
    // Mismo criterio para la oposición al régimen automático: solo se elimina al retirarla.
    let objected_marker = path.with_extension("objected");
    let mut store = if path.exists() { Store::open_with(&path, automatic).ok() } else { None };
    let mut initial = if path.exists() {
        store.as_ref().and_then(|s| s.status().ok()).unwrap_or(Consent::Unavailable)
    } else { Consent::Pending };
    if revoked.try_exists().unwrap_or(true) {
        initial = Consent::Disabled;
        if let Some(s) = store.as_mut() {
            if s.set_consent(false).is_err() { initial = Consent::Unavailable; }
        } else if path.exists() {
            initial = Consent::Unavailable;
        }
    }
    if let Some(s) = store.as_mut() {
        if s.needs_renewal().unwrap_or(false) && s.clear_outdated().is_err() { initial = Consent::Unavailable; }
    }
    if !automatic.is_empty() && initial != Consent::Unavailable {
        // Una oposición sin persistir o un rechazo previo del consentimiento se conservan como
        // oposición: nunca se interpretan como una autorización nueva.
        let marker = objected_marker.try_exists().unwrap_or(true);
        if marker && store.is_none() { store = Store::open_with(&path, automatic).ok(); }
        if let Some(s) = store.as_mut() {
            let first = Store::automatic_row(&s.0).map(|row| row.is_none()).unwrap_or(false);
            if marker || (first && initial == Consent::Disabled) { let _ = s.set_objection(true); }
        }
    }
    if is_excluded() {
        if let Some(s) = store.as_mut() { let _ = s.clear_all(); }
    } else if initial == Consent::Enabled {
        if store.as_ref().is_none_or(|s| s.prune().is_err()) { initial = Consent::Unavailable; }
    } else if let Some(s) = store.as_ref() {
        if s.automatic_active().unwrap_or(false) { let _ = s.prune(); }
    }
    status.store(initial as u8, Ordering::Release);
    if is_excluded() {
        live.store(false, Ordering::Release);
    } else {
        refresh_live(&live, &store);
    }
    let collecting = || !is_excluded() && (Consent::load(&status) == Consent::Enabled || live.load(Ordering::Acquire));
    let mut session: Option<SessionClock> = None;
    let mut sampler = BackendSampler::default();
    let mut failures = 0u32;
    let mut retry_after = Instant::now();
    let mut live_send = LiveSend::new(if automatic.is_empty() { 1 } else { 2 }, LIVE_INTERVAL);
    let mut in_flight: Option<(String, tauri::async_runtime::JoinHandle<()>)> = None;
    let mut deferred = None;
    while let Some(command) = deferred.take().or_else(|| rx.blocking_recv()) {
        match command {
            Command::Status(reply) => {
                let consent = Consent::load(&status);
                let (notice, automatic_state) = if transport.is_none() {
                    (Notice::NotApplicable, Automatic::Inactive)
                } else if automatic.is_empty() {
                    // Régimen de consentimiento: el aviso es la solicitud de consentimiento.
                    (match consent { Consent::Pending => Notice::Pending, Consent::Unavailable => Notice::NotApplicable,
                        _ => Notice::Shown }, Automatic::Inactive)
                } else {
                    match store.as_ref() {
                        Some(s) => s.notice_state().unwrap_or((Notice::NotApplicable, Automatic::Inactive)),
                        None if path.exists() => (Notice::NotApplicable, Automatic::Inactive),
                        None => (Notice::Pending, Automatic::Inactive),
                    }
                };
                let (pending_aggregates, pending_batches, pending_days) = if is_excluded() {
                    (0, 0, 0)
                } else {
                    store.as_ref().map_or((0, 0, 0), Store::queue_summary)
                };
                let _ = reply.send(Snapshot {
                    consent,
                    renewal: consent == Consent::Pending && store.as_ref().is_some_and(|s| s.needs_renewal().unwrap_or(false)),
                    notice,
                    automatic: automatic_state,
                    unreachable: failures > 0,
                    pending_aggregates,
                    pending_batches,
                    pending_days,
                });
            }
            Command::Consent(enabled, reply) => {
                if !enabled {
                    status.store(Consent::Disabled as u8, Ordering::Release);
                    // El régimen automático, si sigue activo, conserva su sesión.
                    if !live.load(Ordering::Acquire) {
                        session = None;
                        sampler = BackendSampler::default();
                    }
                    failures = 0;
                    retry_after = Instant::now();
                    if let Some((_, task)) = in_flight.take() { task.abort(); }
                }
                let result = (|| -> Result<Consent> {
                    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent)?; }
                    // Ante un fallo del marcador aún se intenta el borrado transaccional.
                    // Si ambos fallan, la interfaz recibe un error y queda deshabilitada.
                    if !enabled { let _ = write_revocation_marker(&revoked); }
                    if store.is_none() {
                        store = Some(Store::open_with(&path, automatic)?);
                    }
                    store.as_mut().unwrap().set_consent(enabled)?;
                    if enabled { remove_revocation_marker(&revoked)?; }
                    Ok(if enabled { Consent::Enabled } else { Consent::Disabled })
                })();
                match result {
                    Ok(consent) => { status.store(consent as u8, Ordering::Release); let _ = reply.send(Ok(consent)); }
                    Err(_) => {
                        status.store(Consent::Unavailable as u8, Ordering::Release);
                        let _ = reply.send(Err("No se pudo guardar la decisión de telemetría.".into()));
                    }
                }
            }
            Command::Notice(reply) => {
                let result = (|| -> Result<()> {
                    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent)?; }
                    if store.is_none() { store = Some(Store::open_with(&path, automatic)?); }
                    store.as_mut().unwrap().acknowledge_notice()
                })();
                if !is_excluded() { refresh_live(&live, &store); }
                let _ = reply.send(result.map_err(|_| "No se pudo registrar el aviso.".into()));
            }
            Command::Objection(objected, reply) => {
                if objected && Consent::load(&status) != Consent::Enabled {
                    session = None;
                    sampler = BackendSampler::default();
                    failures = 0;
                    retry_after = Instant::now();
                    if let Some((_, task)) = in_flight.take() { task.abort(); }
                }
                let result = (|| -> Result<()> {
                    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent)?; }
                    if objected { let _ = write_revocation_marker(&objected_marker); }
                    if store.is_none() { store = Some(Store::open_with(&path, automatic)?); }
                    store.as_mut().unwrap().set_objection(objected)?;
                    if !objected { remove_revocation_marker(&objected_marker)?; }
                    Ok(())
                })();
                if !is_excluded() { refresh_live(&live, &store); }
                let _ = reply.send(result.map_err(|_| "No se pudo guardar la oposición.".into()));
            }
            Command::Exclude(excluded, reply) => {
                excluded_flag.store(excluded, Ordering::Release);
                let mut res = Ok(());
                if excluded {
                    session = None;
                    sampler = BackendSampler::default();
                    failures = 0;
                    retry_after = Instant::now();
                    if let Some((_, task)) = in_flight.take() { task.abort(); }
                    live.store(false, Ordering::Release);
                    if let Some(s) = store.as_mut() {
                        res = s.clear_all().map_err(|_| "No se pudo limpiar la cola pendiente de telemetría.".to_owned());
                    }
                } else {
                    refresh_live(&live, &store);
                }
                let _ = reply.send(res);
            }
            Command::Ready(locale, startup, reply) => {
                let mut started=None;
                if transport.is_some() && collecting() {
                  if session.is_some() {
                    started=Some(false);
                  } else if let Some(store) = store.as_mut() {
                    if store.start_session(locale,startup).is_ok() {
                        session = Some(SessionClock::start());
                        sampler.sample(store);
                        started=Some(true);
                    } else {
                        if Consent::load(&status) == Consent::Enabled { status.store(Consent::Unavailable as u8,Ordering::Release); }
                        live.store(false, Ordering::Release);
                    }
                  }
                }
                let _=reply.send(started);
            }
            Command::Record(day, event) if collecting() && session.is_some() => {
                // Agrupa ráfagas conservando el día UTC de captura de cada evento.
                let mut events = vec![(day, event)];
                while events.len() < 64 {
                    match rx.try_recv() {
                        Ok(Command::Record(day, event)) => events.push((day, event)),
                        Ok(control) => { deferred = Some(control); break; }
                        Err(_) => break,
                    }
                }
                if let Some(store) = store.as_mut() {
                    let _ = store.record_events_on(&events);
                }
            }
            Command::Tick if collecting() && transport.is_some() => {
                if let Some(store) = store.as_mut() {
                    if let Some(clock) = session.as_mut() {
                        let secs = clock.advance();
                        let _ = store.heartbeat(secs);
                        sampler.sample(store);
                    }
                    if in_flight.is_none() && Instant::now() >= retry_after {
                        if let Ok(Some(batch)) = store.batch_until(&live_send.cutoff(store)) {
                            let id = batch.batch_id.clone();
                            let done_id = id.clone();
                            let (endpoint,client) = transport.as_ref().unwrap();
                            let client = client.clone();
                            let endpoint = endpoint.clone();
                            let weak = weak.clone();
                            let task = tauri::async_runtime::spawn(async move {
                                let confirmed = send_batch(&client,endpoint,&batch).await;
                                if let Some(tx) = weak.upgrade() { let _ = tx.send(Command::Sent(done_id,confirmed)).await; }
                            });
                            in_flight = Some((id,task));
                        }
                    }
                }
            }
            Command::Sent(id, confirmed) => {
                if in_flight.as_ref().is_some_and(|(current,_)| *current == id) {
                    in_flight = None;
                    if confirmed && collecting() {
                        failures = 0;
                        retry_after = Instant::now();
                        if let Some(store) = store.as_ref() { let _ = store.acknowledge(&id); }
                    } else {
                        failures = failures.saturating_add(1).min(3);
                        retry_after = Instant::now() + retry_interval * (1 << failures);
                    }
                }
            }
            Command::Shutdown(reply) => {
                if let Some((_, task)) = in_flight.take() { task.abort(); }
                if let (Some(mut clock), Some(store)) = (session.take(), store.as_mut()) {
                    sampler.sample(store);
                    let secs = clock.advance();
                    let _ = store.close_session(secs);
                }
                // El cierre no espera una conexión lenta ni elimina un lote sin acuse.
                if collecting() && Instant::now() >= retry_after {
                    if let (Some(store),Some((endpoint,client))) = (store.as_mut(),transport.as_ref()) {
                        if let Ok(Some(batch)) = store.batch_until(&live_send.cutoff(store)) {
                            let confirmed = tauri::async_runtime::block_on(async {
                                tokio::time::timeout(Duration::from_secs(2),send_batch(client,endpoint.clone(),&batch))
                                    .await.unwrap_or(false)
                            });
                            if confirmed { let _ = store.acknowledge(&batch.batch_id); }
                        }
                    }
                }
                let _ = reply.send(());
                break;
            }
            _ => {}
        }
    }
    if let Some((_,task)) = in_flight { task.abort(); }
    live.store(false, Ordering::Release);
    status.store(Consent::Unavailable as u8, Ordering::Release);
}

#[tauri::command]
pub async fn telemetry_status(state: State<'_, Telemetry>) -> Result<TelemetryStatus,String> { Ok(state.status().await) }
#[tauri::command]
pub async fn telemetry_set_consent(state: State<'_, Telemetry>, enabled: bool) -> Result<TelemetryStatus,String> {
    state.set_consent(enabled).await
}
/// «Continuar» del aviso informativo. Registra información recibida, nunca consentimiento.
#[tauri::command]
pub async fn telemetry_acknowledge_notice(state: State<'_, Telemetry>) -> Result<TelemetryStatus,String> {
    state.acknowledge_notice().await
}
#[tauri::command]
pub async fn telemetry_set_objection(state: State<'_, Telemetry>, objected: bool) -> Result<TelemetryStatus,String> {
    state.set_objection(objected).await
}
#[tauri::command]
pub async fn telemetry_set_excluded(app: tauri::AppHandle, state: State<'_, Telemetry>, excluded: bool) -> Result<TelemetryStatus,String> {
    use tauri::Manager;
    if let Some(studio) = app.try_state::<Arc<crate::agents::Studio>>() {
        studio.db.set_setting("telemetry.excluded", &serde_json::json!(excluded)).map_err(|e| e.to_string())?;
    }
    state.set_excluded(excluded).await
}
#[tauri::command]
pub async fn telemetry_ready(app:tauri::AppHandle,state: State<'_, Telemetry>, locale: Language, startup_ms: Option<u32>) -> Result<(),String> {
    let started=state.ready(locale,startup_ms).await.ok_or("Telemetría no disponible.")?;
    let sampler=state.inner().clone();
    if started { crate::distribution::report_update_result(&app,&sampler); }
    if started && sampler.enabled() {tauri::async_runtime::spawn(async move {sampler.sample_owned(&app).await;});}
    Ok(())
}
#[tauri::command]
pub fn telemetry_record(state: State<'_, Telemetry>, event: Event) {
    // Los gauges solo proceden de mediciones nativas, nunca del renderer.
    if !matches!(event,Event::RamMib{..}|Event::CpuPercent{..}) {state.record(event);}
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool,AtomicUsize};
    use std::io::{BufRead,BufReader,Read,Write};
    struct Fixture {
        url:Url,
        bodies:Arc<parking_lot::Mutex<Vec<Vec<u8>>>>,
        stop:Arc<AtomicBool>,
        server:Option<std::thread::JoinHandle<()>>,
    }
    impl Fixture {
        fn new(failures:usize)->Self {
            let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            listener.set_nonblocking(true).unwrap();
            let url=Url::parse(&format!("http://{}/api/v1/ingest",listener.local_addr().unwrap())).unwrap();
            let bodies=Arc::new(parking_lot::Mutex::new(Vec::new()));
            let stop=Arc::new(AtomicBool::new(false));
            let (copy,stopped)=(bodies.clone(),stop.clone());
            let remaining=AtomicUsize::new(failures);
            let server=std::thread::spawn(move || {
                while !stopped.load(Ordering::Acquire) {
                    match listener.accept() {
                        Ok((mut conn,_))=>{
                            conn.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
                            conn.set_write_timeout(Some(Duration::from_secs(1))).unwrap();
                            let mut reader=BufReader::new(&mut conn);
                            let mut line=String::new();
                            if reader.read_line(&mut line).is_err() || !line.starts_with("POST /api/v1/ingest ") {continue}
                            let mut length=None;
                            loop {
                                line.clear();
                                if reader.read_line(&mut line).unwrap_or(0)==0 || line=="\r\n" {break}
                                if let Some((key,value))=line.split_once(':') {
                                    if key.eq_ignore_ascii_case("content-length") {length=value.trim().parse::<usize>().ok();}
                                }
                            }
                            let Some(length)=length.filter(|n| *n<=32768) else {continue};
                            let mut body=vec![0;length];
                            if reader.read_exact(&mut body).is_err() {continue}
                            copy.lock().push(body);
                            let failed=remaining.try_update(Ordering::AcqRel,Ordering::Acquire,|n|n.checked_sub(1)).is_ok();
                            let reply=if failed {"503 Service Unavailable"}else{"202 Accepted"};
                            let _=write!(conn,"HTTP/1.1 {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",reply);
                        }
                        Err(e) if e.kind()==std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(5)),
                        Err(_)=>break,
                    }
                }
            });
            Self {url,bodies,stop,server:Some(server)}
        }
        async fn wait_for(&self,count:usize) {
            tokio::time::timeout(Duration::from_secs(5),async {
                while self.bodies.lock().len()<count {tokio::time::sleep(Duration::from_millis(10)).await;}
            }).await.expect("lote sintético no recibido");
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            self.stop.store(true,Ordering::Release);
            if let Some(thread)=self.server.take() {let _=thread.join();}
        }
    }
    struct TempDb(PathBuf);
    impl TempDb {
        fn new()->Self {
            let p=std::env::temp_dir().join(format!("duovra-telemetry-test-{}",Uuid::new_v4()));
            std::fs::create_dir(&p).unwrap();Self(p)
        }
        fn path(&self)->PathBuf {self.0.join("telemetry.sqlite3")}
    }
    impl Drop for TempDb {fn drop(&mut self) {let _=std::fs::remove_dir_all(&self.0);}}
    fn test_worker(path:PathBuf, fixture:&Fixture)->(Telemetry,std::thread::JoinHandle<()>) {
        let _=rustls::crypto::ring::default_provider().install_default();
        let client=Client::builder().no_proxy().timeout(Duration::from_secs(1)).build().unwrap();
        let (tx,rx)=mpsc::channel(512);
        let weak=tx.downgrade();
        let status=Arc::new(AtomicU8::new(Consent::Pending as u8));
        let interval=Duration::from_millis(80);
        let (transport,worker_status,worker_weak)=(Some((fixture.url.clone(),client)),status.clone(),weak.clone());
        let worker=std::thread::spawn(move ||run_worker(path,transport,rx,worker_weak,worker_status,interval));
        let t=Telemetry {tx:Some(tx),status,available:true,owned:Default::default(),generation:Default::default(),consent_lock:Default::default(),..Default::default()};
        t.start_ticker(weak,None,interval);
        (t,worker)
    }
    #[test]
    fn real_loopback_periodic_retry_and_revocation() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(1);let temp=TempDb::new();
            let (t,worker)=test_worker(temp.path(),&fixture);
            assert_eq!(t.status().await.decision,Consent::Pending);
            t.record(Event::Message{});
            tokio::time::sleep(Duration::from_millis(240)).await;
            assert!(fixture.bodies.lock().is_empty());
            assert!(!temp.path().exists());
            t.set_consent(true).await.unwrap();
            assert_eq!(t.ready(Language::Es,Some(100)).await,Some(true));
            assert_eq!(t.ready(Language::Es,Some(100)).await,Some(false));
            t.record(Event::Message{});
            fixture.wait_for(2).await;
            let bodies=fixture.bodies.lock().clone();
            assert_eq!(bodies[0],bodies[1],"el reintento debe preservar el lote");
            let batch:Batch=serde_json::from_slice(&bodies[0]).unwrap();
            assert!(batch.valid());
            assert_eq!(batch.scope,Scope::Optional);
            t.set_consent(false).await.unwrap();
            let received=fixture.bodies.lock().len();
            t.record(Event::Message{});
            tokio::time::sleep(Duration::from_millis(320)).await;
            assert_eq!(fixture.bodies.lock().len(),received);
            t.shutdown().await;worker.join().unwrap();
            let s=Store::open(&temp.path()).unwrap();
            assert_eq!(s.status().unwrap(),Consent::Disabled);
            for table in ["aggregates","outbox"] {
                let count:i64=s.0.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get(0)).unwrap();
                assert_eq!(count,0);
            }
        });
    }
    #[test]
    fn disk_queue_recovers_exact_batch_after_restart() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(0);let temp=TempDb::new();
            let expected={
                let mut s=Store::open(&temp.path()).unwrap();
                s.set_consent(true).unwrap();
                s.start_session(Language::En,None).unwrap();
                s.batch().unwrap().unwrap()
            };
            let (t,worker)=test_worker(temp.path(),&fixture);
            assert_eq!(t.status().await.decision,Consent::Enabled);
            fixture.wait_for(1).await;
            let actual:Batch=serde_json::from_slice(&fixture.bodies.lock()[0]).unwrap();
            assert_eq!(actual.batch_id,expected.batch_id);
            assert_eq!(actual.events,expected.events);
            t.shutdown().await;worker.join().unwrap();
        });
    }
    fn offline_worker(path:PathBuf)->(Telemetry,std::thread::JoinHandle<()>) {
        let (tx,rx)=mpsc::channel(512);
        let weak=tx.downgrade();
        let status=Arc::new(AtomicU8::new(Consent::Pending as u8));
        let worker_status=status.clone();
        let worker=std::thread::spawn(move ||run_worker(path,None,rx,weak,worker_status,Duration::from_millis(80)));
        (Telemetry {tx:Some(tx),status,available:false,owned:Default::default(),generation:Default::default(),consent_lock:Default::default(),..Default::default()},worker)
    }
    #[test]
    fn unconfigured_service_records_no_fictitious_decision() {
        tauri::async_runtime::block_on(async {
            let temp=TempDb::new();
            let (t,worker)=offline_worker(temp.path());
            let status=t.status().await;
            assert_eq!((status.decision,status.available),(Consent::Pending,false));
            assert!(t.set_consent(true).await.is_err());
            let declined=t.set_consent(false).await.unwrap();
            assert_eq!((declined.decision,declined.available),(Consent::Pending,false));
            t.shutdown().await;worker.join().unwrap();
            assert!(!temp.path().exists(),"sin servicio no se crea base ni decisión");
            assert!(!temp.path().with_extension("revoked").exists());
        });
    }
    #[test]
    fn explicit_decisions_survive_restart_and_service_outage() {
        tauri::async_runtime::block_on(async {
            // Servidor caído durante toda la prueba: la decisión no cambia ni se reinicia.
            let fixture=Fixture::new(usize::MAX);
            let accepted=TempDb::new();
            let (t,worker)=test_worker(accepted.path(),&fixture);
            t.set_consent(true).await.unwrap();
            assert_eq!(t.ready(Language::Es,None).await,Some(true));
            fixture.wait_for(2).await;
            assert_eq!(t.status().await.decision,Consent::Enabled);
            t.shutdown().await;worker.join().unwrap();
            let (t,worker)=test_worker(accepted.path(),&fixture);
            assert_eq!(t.status().await.decision,Consent::Enabled,"la aceptación persiste tras reiniciar");
            t.shutdown().await;worker.join().unwrap();
            let declined=TempDb::new();
            let (t,worker)=test_worker(declined.path(),&fixture);
            t.set_consent(false).await.unwrap();
            t.shutdown().await;worker.join().unwrap();
            let sent=fixture.bodies.lock().len();
            let (t,worker)=test_worker(declined.path(),&fixture);
            assert_eq!(t.status().await.decision,Consent::Disabled,"el rechazo persiste y no vuelve a pendiente");
            t.record(Event::Message{});
            tokio::time::sleep(Duration::from_millis(240)).await;
            assert_eq!(fixture.bodies.lock().len(),sent,"tras rechazar no se envía nada");
            t.shutdown().await;worker.join().unwrap();
        });
    }
    fn store() -> Store { Store::open(Path::new(":memory:")).unwrap() }
    fn count(s:&Store, sql:&str) -> i64 { s.0.query_row(sql,[],|r|r.get(0)).unwrap() }
    fn queued(s:&Store) -> Vec<String> {
        let mut stmt=s.0.prepare("SELECT DISTINCT metric FROM aggregates ORDER BY metric").unwrap();
        stmt.query_map([],|r|r.get(0)).unwrap().collect::<rusqlite::Result<Vec<String>>>().unwrap()
    }
    fn value(b:&Batch, metric:&str, key:&str) -> Option<i64> {
        b.events.iter().find(|e| e.metric==metric && e.key==key).and_then(|e| e.value)
    }
    #[test]
    fn local_storage_has_hard_page_budget() {
        let s=store();
        let cap:i64=s.0.query_row("PRAGMA max_page_count",[],|r|r.get(0)).unwrap();
        let size:i64=s.0.query_row("PRAGMA page_size",[],|r|r.get(0)).unwrap();
        assert!(cap*size<=32*1024*1024);
    }
    #[test]
    fn explicit_consent_revocation_and_limited_contributions() {
        let mut s = store();
        assert_eq!(s.status().unwrap(),Consent::Pending);
        assert!(s.batch().unwrap().is_none(),"sin consentimiento no hay nada que enviar");
        s.set_consent(true).unwrap();
        s.start_session(Language::Es,Some(120)).unwrap();
        s.start_session(Language::Es,None).unwrap();
        let first = s.batch().unwrap().unwrap();
        assert_eq!(value(&first,"new_installations","total"),Some(1));
        assert_eq!(value(&first,"active_installations","day"),Some(1),"una sola contribución diaria por perfil");
        assert_eq!(value(&first,"active_installations","month"),Some(1),"una sola contribución mensual por perfil");
        assert_eq!(value(&first,"opens","total"),Some(2));
        s.set_consent(false).unwrap();
        assert_eq!(s.status().unwrap(),Consent::Disabled);
        for table in ["aggregates","outbox","session"] { assert_eq!(count(&s,&format!("SELECT count(*) FROM {table}")),0,"{table}"); }
        s.set_consent(true).unwrap();
        s.start_session(Language::Es,None).unwrap();
        let again = s.batch().unwrap().unwrap();
        assert_ne!(first.batch_id,again.batch_id);
        assert_eq!(value(&again,"new_installations","total"),None,"volver a aceptar no cuenta otra instalación");
        assert_eq!(value(&again,"active_installations","day"),None,"ni otra instalación activa el mismo día");
    }
    #[test]
    fn batches_carry_no_persistent_identifier_and_cannot_be_linked() {
        let mut s = store();
        s.set_consent(true).unwrap();
        let mut bodies = Vec::new();
        for _ in 0..3 {
            s.start_session(Language::En,Some(900)).unwrap();
            s.record_batch(&[Event::Message{},Event::Feature{feature:Feature::Chat}]).unwrap();
            let batch = s.batch().unwrap().unwrap();
            bodies.push(serde_json::to_value(&batch).unwrap());
            s.acknowledge(&batch.batch_id).unwrap();
        }
        let ids: std::collections::HashSet<_> = bodies.iter().map(|b| b["batchId"].as_str().unwrap().to_owned()).collect();
        assert_eq!(ids.len(),3,"cada lote lleva un UUID propio");
        for body in &bodies {
            let mut keys: Vec<_> = body.as_object().unwrap().keys().cloned().collect();
            keys.sort();
            assert_eq!(keys,["batchId","channel","events","platform","schema","scope","version"],"ningún campo de instalación, usuario, sesión ni equipo");
            for event in body["events"].as_array().unwrap() {
                for key in event.as_object().unwrap().keys() {
                    assert!(["day","metric","key","provider","value","counts"].contains(&key.as_str()),"campo inesperado {key}");
                }
                assert_eq!(event["day"].as_str().unwrap().len(),10,"solo el día UTC, sin hora");
            }
        }
        // Lo único común a dos lotes es lo que comparten todas las instalaciones de la misma versión.
        let shared: Vec<_> = ["schema","version","scope","channel","platform"].iter().filter(|k| bodies[0][**k]==bodies[1][**k]).collect();
        assert_eq!(shared.len(),5);
        assert_eq!(count(&s,"SELECT count(*) FROM outbox"),0,"el acuse elimina el UUID del lote");
        let text = bodies.iter().map(|b| b.to_string()).collect::<String>();
        // Ninguna clave identificativa (los nombres de métrica `*_installations` son categorías, no claves).
        for forbidden in ["installationId","installation_id","sessionId","session_id","userId","deviceId","machineId","hostname","\"hour\"","timestamp"] {
            assert!(!text.contains(forbidden),"{forbidden}");
        }
    }
    #[test]
    fn retry_batch_immutable_and_ack_exact() {
        let mut s = store();
        s.set_consent(true).unwrap();
        s.start_session(Language::Es,None).unwrap();
        let batch = s.batch().unwrap().unwrap();
        Store::add_at(&s.0,&utc_day(0),"messages","total",1).unwrap();
        let retry = s.batch().unwrap().unwrap();
        assert_eq!(batch.batch_id,retry.batch_id);
        assert_eq!(batch.events,retry.events);
        s.acknowledge(&Uuid::new_v4().to_string()).unwrap();
        assert_eq!(s.batch().unwrap().unwrap().batch_id,batch.batch_id);
        s.acknowledge(&batch.batch_id).unwrap();
        let next = s.batch().unwrap().unwrap();
        assert_ne!(next.batch_id,batch.batch_id);
        assert_eq!(next.events.len(),1);
        assert_eq!(next.events[0].metric,"messages");
    }
    #[test]
    fn strict_wire_histograms_and_daily_aggregation() {
        assert!(serde_json::from_str::<Event>(r#"{"kind":"feature","feature":"private path"}"#).is_err());
        assert!(serde_json::from_str::<Event>(r#"{"kind":"message","content":"secret"}"#).is_err());
        assert!(Event::CpuPercent{component:Component::Backend,value:101}.metric().is_none());
        let mut s = store();
        s.set_consent(true).unwrap();
        let day = utc_day(0);
        for n in [10,20] { Store::add_at(&s.0,&day,"cpu_percent","backend",n).unwrap(); }
        for n in [0,250,251,32_000,32_001] { Store::add_at(&s.0,&day,"startup_ms","total",n).unwrap(); }
        for n in [30,4000] { Store::add_at(&s.0,&day,"session_seconds","total",n).unwrap(); }
        let b = s.batch().unwrap().unwrap();
        let cpu = b.events.iter().find(|e| e.metric=="cpu_percent").unwrap();
        assert_eq!((cpu.value,cpu.histogram),(None,Some([0,0,1,1,0,0,0,0,0])),"las medidas viajan solo como histograma");
        let startup: Vec<_> = b.events.iter().filter(|e| e.metric=="startup_ms").collect();
        assert_eq!(startup.len(),1,"una fila por día, sin horas");
        assert_eq!(startup[0].histogram,Some([2,1,0,0,0,0,0,1,1]));
        let session = b.events.iter().find(|e| e.metric=="session_seconds").unwrap();
        assert_eq!(session.histogram,Some([1,0,0,0,0,1,0,0,0]));
        let json = serde_json::to_value(cpu).unwrap();
        assert!(json.get("counts").is_some() && json.get("value").is_none() && json.get("histogram").is_none());
        assert!(Store::add_at(&s.0,&day,"errors","secret",1).is_err());
        // Formas inválidas: valor en una medida, histograma en un contador, totales vacíos.
        let mut invalid = cpu.clone(); invalid.value = Some(15); assert!(!valid_event(&invalid));
        invalid = cpu.clone(); invalid.histogram = Some([0;9]); assert!(!valid_event(&invalid));
        let counter = WireEvent{day:day.clone(),metric:"messages".into(),key:"total".into(),provider:None,value:Some(1),histogram:Some([1,0,0,0,0,0,0,0,0])};
        assert!(!valid_event(&counter));
        // El formato v1 (identificador de instalación y horas) ya no se acepta ni se genera.
        let v1 = format!(r#"{{"batchId":"{}","installationId":"{}","version":"{VERSION}","events":[]}}"#, Uuid::new_v4(), Uuid::new_v4());
        assert!(serde_json::from_str::<Batch>(&v1).is_err());
        let hourly = format!(r#"{{"day":"{day}","hour":3,"metric":"messages","key":"total","value":1}}"#);
        assert!(serde_json::from_str::<WireEvent>(&hourly).is_err());
    }
    #[test]
    fn only_closed_days_are_sent() {
        let mut s = store();
        s.set_consent(true).unwrap();
        Store::add_at(&s.0,&utc_day(0),"messages","total",3).unwrap();
        assert!(s.batch_until(&utc_day(-1)).unwrap().is_none(),"el día en curso no sale del equipo");
        Store::add_at(&s.0,&utc_day(-1),"messages","total",2).unwrap();
        let b = s.batch_until(&utc_day(-1)).unwrap().unwrap();
        assert_eq!(b.events.len(),1);
        assert_eq!((b.events[0].day.as_str(),b.events[0].value),(utc_day(-1).as_str(),Some(2)));
        assert_eq!(count(&s,"SELECT value FROM aggregates WHERE metric='messages'"),3);
    }
    #[test]
    fn batches_keep_the_origin_version_for_the_same_day_and_metric() {
        let mut s = store();
        s.set_consent(true).unwrap();
        let day = utc_day(-1);
        let previous = "1.0.12";
        Store::add_versioned(&s.0, &day, "messages", "total", 2, previous).unwrap();
        Store::add_at(&s.0, &day, "messages", "total", 3).unwrap();
        Store::add_versioned(&s.0, &day, "messages", "total", 9, "0.0.0").unwrap();

        for (version, expected) in [(previous, 2), (VERSION, 3)] {
            let batch = s.batch().unwrap().unwrap();
            assert_eq!(batch.version, version);
            assert_eq!(batch.events.len(), 1);
            assert_eq!(value(&batch, "messages", "total"), Some(expected));
            s.acknowledge(&batch.batch_id).unwrap();
        }
        assert!(s.batch().unwrap().is_none());
        assert_eq!(count(&s, "SELECT COUNT(*) FROM aggregates"), 0);
    }
    #[test]
    fn la_actualizacion_conserva_lo_registrado_por_1_0_13() {
        // 1.0.14: lo que 1.0.13 dejó en el equipo (agregados de esa versión) se envía con su versión.
        let mut s = store();
        s.set_consent(true).unwrap();
        let day = utc_day(-1);
        Store::add_versioned(&s.0, &day, "messages", "total", 4, "1.0.13").unwrap();
        Store::prune_aggregates(&s.0).unwrap();
        let batch = s.batch().unwrap().unwrap();
        assert_eq!(batch.version, "1.0.13");
        assert!(batch.valid());
        assert_eq!(value(&batch, "messages", "total"), Some(4));
        assert!(valid_version(VERSION));
        assert!(valid_version("1.0.33"));
        assert!(valid_version("2.0.0"));
        assert!(!valid_version("1.0.11"));
        assert!(!valid_version("1.0.32-beta"));
    }
    #[test]
    fn la_actualizacion_conserva_lo_registrado_por_1_0_14() {
        // 1.0.15: los agregados pendientes de 1.0.14 sobreviven a la purga del arranque y se envían
        // con su versión de origen; una versión no publicada sigue descartándose.
        let mut s = store();
        s.set_consent(true).unwrap();
        let day = utc_day(-1);
        Store::add_versioned(&s.0, &day, "messages", "total", 5, "1.0.14").unwrap();
        Store::add_versioned(&s.0, &day, "messages", "total", 7, "1.0.14-beta").unwrap();
        Store::prune_aggregates(&s.0).unwrap();
        assert_eq!(count(&s, "SELECT COUNT(*) FROM aggregates"), 1);
        let batch = s.batch().unwrap().unwrap();
        assert_eq!(batch.version, "1.0.14");
        assert!(batch.valid());
        assert_eq!(value(&batch, "messages", "total"), Some(5));
    }
    #[test]
    fn la_actualizacion_conserva_lo_registrado_por_1_0_15() {
        // 1.0.16: los agregados pendientes de 1.0.15 sobreviven a la purga del arranque y se envían
        // con su versión de origen; una versión no publicada sigue descartándose.
        let mut s = store();
        s.set_consent(true).unwrap();
        let day = utc_day(-1);
        Store::add_versioned(&s.0, &day, "messages", "total", 6, "1.0.15").unwrap();
        Store::add_versioned(&s.0, &day, "messages", "total", 8, "1.0.15-beta").unwrap();
        Store::prune_aggregates(&s.0).unwrap();
        assert_eq!(count(&s, "SELECT COUNT(*) FROM aggregates"), 1);
        let batch = s.batch().unwrap().unwrap();
        assert_eq!(batch.version, "1.0.15");
        assert!(batch.valid());
        assert_eq!(value(&batch, "messages", "total"), Some(6));
        assert!(valid_version(VERSION));
        assert!(valid_version("1.0.33"));
        assert!(valid_version("2.0.0"));
        assert!(!valid_version("1.0.11"));
        assert!(!valid_version("1.0.32-beta"));
    }
    #[test]
    fn la_actualizacion_conserva_lo_registrado_por_1_0_17() {
        // 1.0.18: los agregados pendientes de 1.0.16 y 1.0.17 sobreviven a la purga del arranque.
        let mut s = store();
        s.set_consent(true).unwrap();
        let day = utc_day(-1);
        Store::add_versioned(&s.0, &day, "messages", "total", 5, "1.0.17").unwrap();
        Store::add_versioned(&s.0, &day, "messages", "total", 9, "1.0.17-beta").unwrap();
        Store::prune_aggregates(&s.0).unwrap();
        assert_eq!(count(&s, "SELECT COUNT(*) FROM aggregates"), 1);
        let batch = s.batch().unwrap().unwrap();
        assert_eq!(batch.version, "1.0.17");
        assert!(batch.valid());
        assert_eq!(value(&batch, "messages", "total"), Some(5));
        assert!(valid_version(VERSION));
        assert!(valid_version("1.0.33"));
        assert!(valid_version("2.0.0"));
        assert!(!valid_version("1.0.11"));
        assert!(!valid_version("1.0.32-beta"));
    }
    #[test]
    fn v2_upgrade_keeps_consent_activity_and_the_original_outbox() {
        let db_file = TempDb::new();
        let path = db_file.path();
        let body = {
            let mut s = Store::open(&path).unwrap();
            s.set_consent(true).unwrap();
            let day = utc_day(-1);
            Store::add_versioned(&s.0, &day, "messages", "total", 2, "1.0.12").unwrap();
            let batch = s.batch().unwrap().unwrap();
            restore_v2_tables(&s.0).unwrap();
            s.0.execute("INSERT INTO aggregates(day,metric,key,value) VALUES(?1,'messages','total',3)", [&day]).unwrap();
            s.0.execute("INSERT INTO session VALUES(1,?1,0,10)", [&day]).unwrap();
            s.0.execute_batch("INSERT INTO activity(singleton,installed) VALUES(1,1);").unwrap();
            serde_json::to_string(&batch).unwrap()
        };
        let mut s = Store::open(&path).unwrap();
        assert_eq!(count(&s, "PRAGMA user_version"), STORE_SCHEMA);
        assert_eq!(s.status().unwrap(), Consent::Enabled);
        assert_eq!(count(&s, "SELECT installed FROM activity"), 1);
        assert_eq!(count(&s, "SELECT SUM(value) FROM aggregates"), 3);
        assert_eq!(count(&s, "SELECT seconds FROM session"), 10);
        let batch = s.batch().unwrap().unwrap();
        assert_eq!(serde_json::to_string(&batch).unwrap(), body);
        s.acknowledge(&batch.batch_id).unwrap();
        let migrated = s.batch().unwrap().unwrap();
        assert_eq!(value(&migrated, "messages", "total"), Some(3));
        assert_eq!(migrated.version, if utc_day(-1).as_str() < LEGACY_V2_SPLIT_DAY {
            LEGACY_V2_VERSIONS[0]
        } else {
            LEGACY_V2_VERSIONS[1]
        });
        s.acknowledge(&migrated.batch_id).unwrap();
        s.record_batch(&[Event::Message {}]).unwrap();
        assert_eq!(s.batch().unwrap().unwrap().version, VERSION);
    }
    #[test]
    fn v2_upgrade_preserves_counters_bins_and_version_cutoff_across_reopens() {
        let temp = TempDb::new();
        let path = temp.path();
        let s = Store::open(&path).unwrap();
        restore_v2_tables(&s.0).unwrap();
        s.0.execute_batch("INSERT INTO aggregates(day,metric,key,value,h0,h4,h8) VALUES
            ('2026-11-30','messages','total',1000000000,0,0,0),
            ('2026-12-01','messages','total',5,0,0,0),
            ('2026-11-30','startup_ms','total',0,2,7,9),
            ('2026-12-01','startup_ms','total',0,1,3,99996);
            INSERT INTO session VALUES(1,'2026-11-30',17,58);").unwrap();
        let rows = |db: &Connection, sql: &str| {
            db.prepare(sql).unwrap().query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?, [r.get::<_, i64>(4)?, r.get(5)?, r.get(6)?, r.get(7)?,
                        r.get(8)?, r.get(9)?, r.get(10)?, r.get(11)?, r.get(12)?]))
            }).unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap()
        };
        let sql = "SELECT day,metric,key,value,h0,h1,h2,h3,h4,h5,h6,h7,h8 FROM aggregates ORDER BY day,metric,key";
        let before = rows(&s.0, sql);
        drop(s);

        for _ in 0..2 {
            let s = Store::open(&path).unwrap();
            assert_eq!(rows(&s.0, sql), before);
            assert_eq!(count(&s, "SELECT COUNT(*) FROM aggregates WHERE day='2026-11-30' AND version='1.0.12'"), 2);
            assert_eq!(count(&s, "SELECT COUNT(*) FROM aggregates WHERE day='2026-12-01' AND version='1.0.13'"), 2);
            assert_eq!(count(&s, "SELECT COUNT(*) FROM session WHERE day='2026-11-30' AND version='1.0.12' AND seconds=58"), 1);
            assert!(!Store::needs_version(&s.0, "session").unwrap());
        }
    }
    #[test]
    fn v2_upgrade_keeps_activity_and_recovers_the_original_session_once() {
        let temp = TempDb::new();
        let path = temp.path();
        let today = utc_day(0);
        let mut s = Store::open(&path).unwrap();
        s.set_consent(true).unwrap();
        restore_v2_tables(&s.0).unwrap();
        s.0.execute("INSERT INTO activity(singleton,last_day,last_month,installed) VALUES(1,?1,?2,1)", params![today, &today[..7]]).unwrap();
        s.0.execute("INSERT INTO aggregates(day,metric,key,value) VALUES
            (?1,'active_installations','day',1),(?1,'active_installations','month',1),
            (?1,'new_installations','total',1)", [&today]).unwrap();
        s.0.execute("INSERT INTO session VALUES(1,?1,0,58)", [&today]).unwrap();
        drop(s);
        let mut s = Store::open(&path).unwrap();
        let prior_version: String = s.0.query_row("SELECT version FROM session", [], |r| r.get(0)).unwrap();
        s.start_session(Language::Es, None).unwrap();
        s.heartbeat(60).unwrap();
        assert_eq!(count(&s, "SELECT SUM(value) FROM aggregates WHERE metric IN ('new_installations','active_installations')"), 3);
        for (metric, column) in [("session_seconds", "h0"), ("unexpected_closes", "value")] {
            let value: i64 = s.0.query_row(&format!("SELECT {column} FROM aggregates WHERE version=?1 AND metric=?2"),
                params![prior_version, metric], |r| r.get(0)).unwrap();
            assert_eq!(value, 1);
        }
        assert_eq!(count(&s, "SELECT COUNT(*) FROM activity WHERE installed=1 AND last_day IS NOT NULL AND last_month IS NOT NULL"), 1);
    }
    #[test]
    fn v2_upgrade_rolls_back_after_an_invalid_session() {
        let temp = TempDb::new();
        let path = temp.path();
        let s = Store::open(&path).unwrap();
        restore_v2_tables(&s.0).unwrap();
        s.0.execute_batch("INSERT INTO aggregates(day,metric,key,value) VALUES('2026-12-01','opens','total',11);
            DROP TABLE session;
            CREATE TABLE session(singleton INTEGER PRIMARY KEY, day TEXT, hour INTEGER, seconds INTEGER);
            INSERT INTO session VALUES(1,'2026-12-01',0,NULL);").unwrap();
        drop(s);
        assert!(Store::open(&path).is_err());
        let db = Connection::open(&path).unwrap();
        assert_eq!(db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).unwrap(), 2);
        assert!(Store::needs_version(&db, "aggregates").unwrap());
        assert!(Store::needs_version(&db, "session").unwrap());
        assert_eq!(db.query_row("SELECT value FROM aggregates", [], |r| r.get::<_, i64>(0)).unwrap(), 11);
        assert_eq!(db.query_row("SELECT seconds FROM session", [], |r| r.get::<_, Option<i64>>(0)).unwrap(), None);
    }
    #[test]
    fn v2_upgrade_tolerates_missing_or_already_versioned_tables() {
        let temp = TempDb::new();
        let path = temp.path();
        let db = Connection::open(&path).unwrap();
        db.pragma_update(None, "user_version", 2).unwrap();
        drop(db);
        let s = Store::open(&path).unwrap();
        assert_eq!(count(&s, "SELECT COUNT(*) FROM aggregates"), 0);
        Store::add_at(&s.0, &utc_day(0), "messages", "total", 11).unwrap();
        s.0.pragma_update(None, "user_version", 2).unwrap();
        drop(s);
        let s = Store::open(&path).unwrap();
        assert_eq!(count(&s, "SELECT SUM(value) FROM aggregates"), 11);
        s.0.pragma_update(None, "user_version", STORE_SCHEMA + 1).unwrap();
        let journal: String = s.0.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0)).unwrap();
        assert_eq!(journal, "wal");
        drop(s);
        assert!(Store::open(&path).is_err());
        let db = Connection::open(&path).unwrap();
        assert_eq!(db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).unwrap(), STORE_SCHEMA + 1);
        assert_eq!(db.pragma_query_value(None, "journal_mode", |r| r.get::<_, String>(0)).unwrap(), "wal");
        assert_eq!(db.query_row("SELECT value FROM aggregates", [], |r| r.get::<_, i64>(0)).unwrap(), 11);
    }
    #[test]
    fn v2_upgrade_leaves_retention_and_revocation_to_the_normal_paths() {
        let temp = TempDb::new();
        let path = temp.path();
        let mut s = Store::open(&path).unwrap();
        s.set_consent(true).unwrap();
        restore_v2_tables(&s.0).unwrap();
        s.0.execute("INSERT INTO aggregates(day,metric,key,value) VALUES
            (?1,'opens','total',2),(?2,'opens','total',3)", params![utc_day(-LIVE_DAYS), utc_day(0)]).unwrap();
        // Simula una revocación persistida antes de que terminara el borrado.
        s.0.execute("UPDATE consent SET enabled=0", []).unwrap();
        drop(s);
        let mut s = Store::open(&path).unwrap();
        assert_eq!(s.status().unwrap(), Consent::Disabled);
        assert_eq!(count(&s, "SELECT SUM(value) FROM aggregates"), 5);
        s.prune().unwrap();
        assert_eq!(count(&s, "SELECT SUM(value) FROM aggregates"), 3);
        s.set_consent(false).unwrap();
        assert_eq!(count(&s, "SELECT COUNT(*) FROM aggregates"), 0);
        assert!(s.batch().unwrap().is_none());
    }
    #[test]
    fn active_installations_contribute_once_per_day_and_once_per_month() {
        let mut s = store();
        s.set_consent(true).unwrap();
        s.start_session(Language::Es,None).unwrap();
        s.heartbeat(60).unwrap();
        s.heartbeat(120).unwrap();
        let b = s.batch().unwrap().unwrap();
        assert_eq!((value(&b,"active_installations","day"),value(&b,"active_installations","month")),(Some(1),Some(1)));
        s.acknowledge(&b.batch_id).unwrap();
        // Nuevo día del mismo mes (la sesión cruza la medianoche): cuenta el día, no el mes.
        let month = utc_day(0)[..7].to_owned();
        s.0.execute("UPDATE activity SET last_day=?1, last_month=?2",params![utc_day(-1),month]).unwrap();
        s.heartbeat(180).unwrap();
        s.heartbeat(240).unwrap();
        let b = s.batch().unwrap().unwrap();
        assert_eq!((value(&b,"active_installations","day"),value(&b,"active_installations","month")),(Some(1),None));
        assert_eq!(value(&b,"new_installations","total"),None);
    }
    #[test]
    fn pending_batch_is_discarded_after_its_retry_window() {
        let mut s = store();
        s.set_consent(true).unwrap();
        s.start_session(Language::Es,None).unwrap();
        let batch = s.batch().unwrap().unwrap();
        s.0.execute("UPDATE outbox SET created_day=?1",[utc_day(-PENDING_DAYS)]).unwrap();
        assert_eq!(s.batch().unwrap().unwrap().batch_id,batch.batch_id,"dentro de la ventana se reintenta igual");
        s.0.execute("UPDATE outbox SET created_day=?1",[utc_day(-PENDING_DAYS-1)]).unwrap();
        s.prune().unwrap();
        assert_eq!(count(&s,"SELECT count(*) FROM outbox"),0,"fuera de la ventana se descarta sin reenviar");
        let mut stale = batch.clone();
        stale.events[0].day = utc_day(-LIVE_DAYS);
        s.0.execute("INSERT INTO outbox(scope,body,created_day) VALUES('optional',?1,?2)",params![serde_json::to_string(&stale).unwrap(),utc_day(0)]).unwrap();
        s.prune().unwrap();
        assert_eq!(count(&s,"SELECT count(*) FROM outbox"),0,"un lote con días caducados se descarta");
    }
    #[test]
    fn v1_profile_is_migrated_without_identifiers_and_refusals_are_kept() {
        let temp=TempDb::new();
        let make=|enabled:i64| {
            let path=temp.0.join(format!("v1-{enabled}.sqlite3"));
            let db=Connection::open(&path).unwrap();
            db.execute_batch("CREATE TABLE consent (singleton INTEGER PRIMARY KEY, enabled INTEGER NOT NULL, installation_id TEXT, session_day TEXT, session_hour INTEGER, session_seconds INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE events (day TEXT, hour INTEGER, metric TEXT, key TEXT, value INTEGER, samples INTEGER);
                CREATE TABLE pending (singleton INTEGER PRIMARY KEY, body TEXT NOT NULL);
                CREATE TABLE automatic (singleton INTEGER PRIMARY KEY, notice_revision INTEGER NOT NULL, objected INTEGER NOT NULL, installation_id TEXT, id_day TEXT);").unwrap();
            let id=Uuid::new_v4().to_string();
            db.execute("INSERT INTO consent(singleton,enabled,installation_id) VALUES(1,?1,?2)",params![enabled,enabled.eq(&1).then_some(&id)]).unwrap();
            db.execute("INSERT INTO pending VALUES(1,?1)",[format!(r#"{{"installationId":"{id}"}}"#)]).unwrap();
            db.execute("INSERT INTO automatic VALUES(1,1,0,?1,'2026-11-01')",[&id]).unwrap();
            path
        };
        let accepted=Store::open_with(&make(1),Metrics::parse_automatic(Some("opens"))).unwrap();
        assert_eq!(accepted.status().unwrap(),Consent::Pending,"una aceptación v1 no se reutiliza: se vuelve a preguntar");
        assert_eq!(accepted.notice_state().unwrap(),(Notice::Pending,Automatic::Inactive),"el cambio material vuelve a informar");
        let refused=Store::open(&make(0)).unwrap();
        assert_eq!(refused.status().unwrap(),Consent::Disabled,"el rechazo se conserva");
        for s in [&accepted,&refused] {
            assert_eq!(count(s,"SELECT count(*) FROM sqlite_master WHERE name IN ('events','pending')"),0);
            assert_eq!(count(s,"SELECT count(*) FROM consent WHERE installation_id IS NOT NULL"),0);
            assert_eq!(count(s,"SELECT count(*) FROM automatic WHERE installation_id IS NOT NULL OR id_day IS NOT NULL"),0);
            assert_eq!(count(s,"PRAGMA user_version"),STORE_SCHEMA);
        }
    }
    #[test]
    fn utc_retention_and_clean_close() {
        assert_eq!(civil_day(0),"1970-01-01");
        assert_eq!(civil_day(11016),"2000-02-29");
        assert!(!valid_day(&utc_day(-90)));
        let mut s = store();
        s.set_consent(true).unwrap();
        s.start_session(Language::Es,Some(100)).unwrap();
        s.close_session(42).unwrap();
        s.start_session(Language::En,None).unwrap();
        let b = s.batch().unwrap().unwrap();
        assert!(!b.events.iter().any(|e| e.metric=="unexpected_closes"));
        assert!(b.events.iter().any(|e| e.metric=="session_seconds" && e.histogram==Some([1,0,0,0,0,0,0,0,0])));
    }
    #[test]
    fn unclean_close_is_counted_at_next_launch() {
        let mut s = store();
        s.set_consent(true).unwrap();
        assert!(!valid_day(&utc_day(-LIVE_DAYS)));
        assert!(valid_day(&utc_day(1-LIVE_DAYS)));
        s.start_session(Language::Es,None).unwrap();
        s.heartbeat(123).unwrap();
        s.start_session(Language::En,None).unwrap();
        let b = s.batch().unwrap().unwrap();
        assert_eq!(value(&b,"unexpected_closes","unclean"),Some(1));
        assert!(b.events.iter().any(|e| e.metric=="session_seconds" && e.histogram==Some([0,1,0,0,0,0,0,0,0])));
    }
    #[test]
    fn https_only_and_debug_excluded() {
        assert!(validated_endpoint("http://example.com/api/v1/ingest").is_none());
        assert!(validated_endpoint("https://example.com/api/v1/ingest?secret=x").is_none());
        assert!(validated_endpoint("https://example.com/api/v1/ingest").is_some());
        assert!(endpoint("dev.duovra.studio.qa.isolated").is_none());
        if cfg!(debug_assertions) { assert!(endpoint("dev.duovra.studio.beta").is_none()); }
    }
    // ---- Régimen automático e informativo ----
    fn automatic_set() -> Metrics { Metrics::parse_automatic(Some("opens,new_installations,active_installations,messages,features")) }
    #[test]
    fn la_sesion_no_cuenta_la_suspension_y_no_supera_24_horas() {
        let mut clock = SessionClock::start();
        let t0 = clock.last;
        assert_eq!(clock.advance_to(t0 + INTERVAL), 900);
        // Ocho horas de hibernación entre dos tics cuentan, como máximo, un intervalo.
        assert_eq!(clock.advance_to(t0 + INTERVAL + Duration::from_secs(8 * 3600)), 1800);
        let mut now = clock.last;
        for _ in 0..200 { now += INTERVAL; clock.advance_to(now); }
        assert_eq!(clock.advance_to(now), MAX_SESSION_SECONDS);
        let mut s = store();
        s.set_consent(true).unwrap();
        s.start_session(Language::Es, None).unwrap();
        s.close_session(7_776_000).unwrap();
        let batch = s.batch().unwrap().unwrap();
        let session = batch.events.iter().find(|e| e.metric == "session_seconds").unwrap();
        assert_eq!(session.histogram.unwrap(), [0,0,0,0,0,0,0,0,1]);
    }
    #[test]
    fn el_embudo_es_monotono_y_cada_hito_cuenta_una_vez() {
        let mut s = store();
        s.set_consent(true).unwrap();
        s.start_session(Language::Es, None).unwrap();
        // Sin haber visto la detección ni el proyecto: el turno los implica.
        let sent = Event::Activation { step: ActivationStep::FirstTurnSent };
        s.record_batch(&[sent, sent, Event::Activation { step: ActivationStep::CliDetected }]).unwrap();
        let batch = s.batch().unwrap().unwrap();
        for key in ["app_opened", "cli_detected", "project_opened", "first_turn_sent"] {
            assert_eq!(value(&batch, "activation", key), Some(1), "{key}");
        }
        assert_eq!(value(&batch, "activation", "first_turn_completed"), None);
        assert_eq!(value(&batch, "install_age_bucket", "day_0"), Some(1));
    }
    #[test]
    fn un_turno_cuadra_en_todas_las_metricas_y_el_dia_multiagente_cuenta_una_vez() {
        let mut s = store();
        s.set_consent(true).unwrap();
        let turn = |provider, model, outcome| [Event::Message {}, Event::MessageOutcome { outcome }, Event::Model { model },
            Event::ProviderOutcome { provider, outcome }, Event::ProviderUsed { provider }, Event::TurnDurationMs { provider, value: 4_000 }];
        s.record_batch(&turn(ProviderKind::Claude, Model::ClaudeOther, MessageOutcome::Completed)).unwrap();
        s.record_batch(&turn(ProviderKind::Codex, Model::CodexGpt6, MessageOutcome::Failed)).unwrap();
        s.record_batch(&turn(ProviderKind::Google, Model::GoogleNeon, MessageOutcome::Cancelled)).unwrap();
        s.record_batch(&[Event::CliCombo { combo: CliCombo::AllThree }, Event::CliCombo { combo: CliCombo::TwoAgents }]).unwrap();
        let batch = s.batch().unwrap().unwrap();
        let total = |metric: &str| batch.events.iter().filter(|e| e.metric == metric && e.key != "total").filter_map(|e| e.value).sum::<i64>();
        assert_eq!(value(&batch, "messages", "total"), Some(3));
        assert_eq!([total("messages"), total("models"), total("provider_outcomes")], [3, 3, 3]);
        assert_eq!(value(&batch, "multi_agent", "single_provider_day"), Some(1));
        assert_eq!(value(&batch, "multi_agent", "multi_provider_day"), Some(1));
        assert_eq!((value(&batch, "cli_combo", "all_three"), value(&batch, "cli_combo", "two_agents")), (Some(1), None));
        assert!(batch.events.iter().filter(|e| e.metric == "models").all(|e| e.provider.is_some()));
        assert_eq!(batch.channel.as_deref(), Some(if cfg!(debug_assertions) { "dev" } else { "release" }));
        assert_eq!(batch.platform.as_deref(), current_platform());
    }
    #[test]
    fn un_perfil_anterior_no_cuenta_como_instalacion_nueva() {
        let dir = std::env::temp_dir().join(format!("duovra-telemetry-age-{}", Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("telemetry.sqlite3");
        {
            // Perfil de 1.0.32: activo por última vez hace 12 días, sin las columnas de la v4.
            let mut s = Store::open(&path).unwrap();
            s.set_consent(true).unwrap();
            s.0.execute_batch(&format!("DROP TABLE activity; CREATE TABLE activity (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                last_day TEXT, last_month TEXT, installed INTEGER NOT NULL DEFAULT 0);
                INSERT INTO activity VALUES(1,'{0}','{1}',1); PRAGMA user_version=3;", utc_day(-12), &utc_day(-12)[..7])).unwrap();
        }
        let mut s = Store::open(&path).unwrap();
        s.start_session(Language::Es, None).unwrap();
        s.record_batch(&[Event::Activation { step: ActivationStep::FirstTurnCompleted }]).unwrap();
        let batch = s.batch().unwrap().unwrap();
        assert_eq!(value(&batch, "install_age_bucket", "day_8_30"), Some(1));
        assert_eq!(value(&batch, "new_installations", "total"), None);
        assert!(batch.events.iter().all(|e| e.metric != "activation"));
        // La fecha del primer arranque no sale del equipo.
        assert!(!serde_json::to_string(&batch).unwrap().contains(&utc_day(-12)));
        drop(s);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn el_dia_en_curso_se_envia_una_vez_por_categoria_y_plazo() {
        let mut s = store();
        s.set_consent(true).unwrap(); s.start_session(Language::Es, None).unwrap();
        let mut live = LiveSend::new(2, Duration::from_secs(3600));
        let days: Vec<_> = (0..4).map(|_| live.cutoff(&s)).collect();
        assert_eq!(days, [utc_day(0), utc_day(0), utc_day(-1), utc_day(-1)]);
        live.interval = Duration::ZERO;
        assert_eq!(live.cutoff(&s), utc_day(0), "vencido el plazo vuelve a incluir hoy");
    }
    #[test]
    fn el_plazo_del_dia_en_curso_sobrevive_a_los_reinicios() {
        let temp = TempDb::new();
        let hour = Duration::from_secs(3600);
        {
            let mut s = Store::open(&temp.path()).unwrap();
            s.set_consent(true).unwrap(); s.start_session(Language::Es, None).unwrap();
            assert_eq!(LiveSend::new(1, hour).cutoff(&s), utc_day(0));
        }
        let s = Store::open(&temp.path()).unwrap();
        assert_eq!(LiveSend::new(1, hour).cutoff(&s), utc_day(-1), "reabrir Duovra no adelanta el siguiente envío");
        s.0.execute("UPDATE activity SET live_sent_at=live_sent_at-3601", []).unwrap();
        assert_eq!(LiveSend::new(1, hour).cutoff(&s), utc_day(0));
        s.0.execute("UPDATE activity SET live_sent_at=live_sent_at+86400", []).unwrap();
        assert_eq!(LiveSend::new(1, hour).cutoff(&s), utc_day(0), "un reloj atrasado no bloquea los envíos");
    }
    fn automatic_store() -> Store { Store::open_with(Path::new(":memory:"), automatic_set()).unwrap() }
    #[test]
    fn automatic_set_fails_closed_and_keeps_the_fifteen_metrics() {
        assert_eq!(METRICS.len(), 21);
        assert_eq!(Metrics::ALL.names(), METRICS.to_vec());
        for m in METRICS {
            let sample_key = match m {
                "unexpected_closes" => "unclean",
                "models" => "other",
                "features" => "chat",
                "language" => "es",
                "errors" => "cli_not_found",
                "active_installations" => "day",
                "failed_operations" => "other",
                "ram_mib" | "cpu_percent" => "backend",
                "provider_outcomes" => "claude_completed",
                "turn_duration_ms" => "claude",
                "activation" => "app_opened",
                "install_age_bucket" => "day_0",
                "cli_combo" => "none",
                "multi_agent" => "single_provider_day",
                "updater" => "update_available",
                _ => "total",
            };
            assert!(allowed(m, sample_key), "{m}");
        }
        assert!(Metrics::parse_automatic(None).is_empty());
        assert!(Metrics::parse_automatic(Some("  ")).is_empty());
        assert_eq!(Metrics::parse_automatic(Some("opens, features")).names(), vec!["opens","features"]);
        for bad in ["opens,language","opens,ram_mib","cpu_percent","errors","opens,bogus","opens;features"] {
            assert!(Metrics::parse_automatic(Some(bad)).is_empty(), "{bad}");
        }
        for m in AUTOMATIC_ELIGIBLE { assert!(METRICS.contains(&m)); }
        assert_eq!(Metrics::ALL.without(Metrics::parse_automatic(Some(AUTOMATIC_ELIGIBLE.join(",").as_str()))).names(),
            vec!["unexpected_closes","updater","language","errors","failed_operations","ram_mib","cpu_percent"]);
    }
    #[test]
    fn informative_notice_is_never_recorded_as_consent() {
        let mut s=automatic_store();
        assert_eq!(s.notice_state().unwrap(),(Notice::Pending,Automatic::Inactive));
        assert!(s.active().unwrap().is_empty(), "antes del aviso no se registra nada");
        s.record_batch(&[Event::Message{}]).unwrap();
        assert!(queued(&s).is_empty());
        s.acknowledge_notice().unwrap();
        assert_eq!(s.status().unwrap(),Consent::Pending,"el aviso no es consentimiento");
        assert_eq!(count(&s,"SELECT count(*) FROM consent"),0);
        assert_eq!(s.notice_state().unwrap(),(Notice::Shown,Automatic::Active));
        s.start_session(Language::Es,Some(300)).unwrap();
        s.record_batch(&[Event::Message{},Event::Language{locale:Language::En},Event::Error{error:ErrorKind::Internal},
            Event::Feature{feature:Feature::Chat}]).unwrap();
        assert_eq!(queued(&s),vec!["active_installations","features","messages","new_installations","opens"]);
        let batch=s.batch().unwrap().unwrap();
        assert!(batch.valid());
        assert_eq!(batch.scope,Scope::Automatic);
        s.acknowledge_notice().unwrap();
        s.start_session(Language::Es,None).unwrap();
        assert_eq!(count(&s,"SELECT count(*) FROM aggregates WHERE metric IN ('new_installations','active_installations')"),0,
            "repetir el aviso no cuenta otra instalación");
    }
    #[test]
    fn objection_stops_collection_and_clears_local_data() {
        let mut s=automatic_store();
        s.acknowledge_notice().unwrap();
        s.start_session(Language::Es,None).unwrap();
        s.batch().unwrap().unwrap();
        s.set_objection(true).unwrap();
        assert_eq!(s.notice_state().unwrap(),(Notice::Shown,Automatic::Objected));
        assert!(s.active().unwrap().is_empty());
        for table in ["aggregates","outbox","session"] { assert_eq!(count(&s,&format!("SELECT count(*) FROM {table}")),0,"{table}"); }
        s.record_batch(&[Event::Message{}]).unwrap();
        assert!(queued(&s).is_empty(),"tras oponerse no se registra nada");
        s.acknowledge_notice().unwrap();
        assert_eq!(s.notice_state().unwrap().1,Automatic::Objected,"repetir el aviso conserva la oposición");
        s.set_objection(false).unwrap();
        assert_eq!(s.notice_state().unwrap(),(Notice::Shown,Automatic::Active));
    }
    #[test]
    fn material_change_reinforms_once_and_pauses_automatic_collection() {
        let mut s=automatic_store();
        s.acknowledge_notice().unwrap();
        s.0.execute("UPDATE automatic SET notice_revision=?1",[NOTICE_REVISION-1]).unwrap();
        assert_eq!(s.notice_state().unwrap(),(Notice::Pending,Automatic::Inactive));
        assert!(s.active().unwrap().is_empty());
        s.acknowledge_notice().unwrap();
        assert_eq!(s.notice_state().unwrap(),(Notice::Shown,Automatic::Active));
    }
    #[test]
    fn automatic_and_optional_statistics_travel_and_are_erased_separately() {
        let mut s=automatic_store();
        s.acknowledge_notice().unwrap();
        s.set_consent(true).unwrap();
        assert_eq!(s.active().unwrap(),Metrics::ALL);
        s.start_session(Language::Es,Some(700)).unwrap();
        s.record_batch(&[Event::Message{},Event::Error{error:ErrorKind::Internal}]).unwrap();
        let first=s.batch().unwrap().unwrap();
        assert_eq!(first.scope,Scope::Automatic);
        assert!(first.events.iter().all(|e| automatic_set().contains(&e.metric)));
        s.acknowledge(&first.batch_id).unwrap();
        let second=s.batch().unwrap().unwrap();
        assert_eq!(second.scope,Scope::Optional);
        assert!(second.events.iter().all(|e| !automatic_set().contains(&e.metric)));
        assert!(second.events.iter().any(|e| e.metric=="errors") && second.events.iter().any(|e| e.metric=="language"));
        s.acknowledge(&second.batch_id).unwrap();
        // Retirar el consentimiento no es oponerse: lo automático sigue y lo opcional se borra.
        s.record_batch(&[Event::Message{},Event::Error{error:ErrorKind::Network}]).unwrap();
        s.set_consent(false).unwrap();
        assert_eq!(s.notice_state().unwrap(),(Notice::Shown,Automatic::Active));
        assert_eq!(count(&s,"SELECT count(*) FROM session"),1,"el régimen automático conserva su sesión");
        assert_eq!(queued(&s),vec!["messages"]);
        s.record_batch(&[Event::Language{locale:Language::En}]).unwrap();
        assert_eq!(queued(&s),vec!["messages"]);
    }
    fn automatic_worker(path:PathBuf, fixture:Option<&Fixture>)->(Telemetry,std::thread::JoinHandle<()>) {
        let _=rustls::crypto::ring::default_provider().install_default();
        let transport=fixture.map(|f| (f.url.clone(),Client::builder().no_proxy().timeout(Duration::from_secs(1)).build().unwrap()));
        let available=transport.is_some();
        let (tx,rx)=mpsc::channel(512);
        let weak=tx.downgrade();
        let status=Arc::new(AtomicU8::new(Consent::Pending as u8));
        let policy=Policy{automatic:automatic_set(),live:Default::default(),excluded:Default::default()};
        let interval=Duration::from_millis(80);
        let (worker_status,worker_weak,worker_policy)=(status.clone(),weak.clone(),policy.clone());
        let worker=std::thread::spawn(move ||run_worker_with(path,transport,rx,worker_weak,worker_status,interval,worker_policy));
        let t=Telemetry{tx:Some(tx),status,available,policy,..Default::default()};
        if available { t.start_ticker(weak,None,interval); }
        (t,worker)
    }
    #[test]
    fn automatic_regime_end_to_end_once_per_profile() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(1);let temp=TempDb::new();
            let (t,worker)=automatic_worker(temp.path(),Some(&fixture));
            let status=t.status().await;
            assert_eq!((status.mode,status.notice,status.automatic,status.decision),(Mode::Hybrid,Notice::Pending,Automatic::Inactive,Consent::Pending));
            assert_eq!(status.service,Service::Configured);
            assert_eq!(status.automatic_metrics,vec!["opens","new_installations","active_installations","messages","features"]);
            assert_eq!(status.consent_metrics.len(), 16);
            t.record(Event::Message{});
            assert_eq!(t.ready(Language::Es,Some(100)).await,None,"sin aviso no hay sesión");
            tokio::time::sleep(Duration::from_millis(240)).await;
            assert!(fixture.bodies.lock().is_empty());
            assert!(!temp.path().exists(),"sin aviso no se crea base");
            let shown=t.acknowledge_notice().await.unwrap();
            assert_eq!((shown.notice,shown.automatic,shown.decision),(Notice::Shown,Automatic::Active,Consent::Pending));
            assert_eq!(t.ready(Language::Es,Some(100)).await,Some(true));
            t.record(Event::Message{});
            t.record(Event::Error{error:ErrorKind::Internal});
            fixture.wait_for(1).await;
            let start=Instant::now();
            while t.status().await.service!=Service::Unreachable {
                assert!(start.elapsed()<Duration::from_secs(2),"la caída del servicio debe reflejarse en el estado");
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            fixture.wait_for(2).await;
            let bodies=fixture.bodies.lock().clone();
            assert_eq!(bodies[0],bodies[1],"el reintento conserva el lote");
            let text=String::from_utf8(bodies.concat()).unwrap();
            assert!(!text.contains("\"errors\""),"las métricas opcionales no salen sin consentimiento");
            let batch:Batch=serde_json::from_slice(&bodies[0]).unwrap();
            assert!(batch.valid() && batch.scope==Scope::Automatic);
            assert!(batch.events.iter().all(|e| automatic_set().contains(&e.metric)));
            t.shutdown().await;worker.join().unwrap();
            let (t,worker)=automatic_worker(temp.path(),Some(&fixture));
            let again=t.status().await;
            assert_eq!((again.notice,again.automatic,again.decision),(Notice::Shown,Automatic::Active,Consent::Pending),"el aviso no reaparece");
            let objected=t.set_objection(true).await.unwrap();
            assert_eq!(objected.automatic,Automatic::Objected);
            let sent=fixture.bodies.lock().len();
            t.record(Event::Message{});
            tokio::time::sleep(Duration::from_millis(320)).await;
            assert_eq!(fixture.bodies.lock().len(),sent,"tras oponerse no se envía nada");
            t.shutdown().await;worker.join().unwrap();
            assert!(temp.path().with_extension("objected").exists());
            let (t,worker)=automatic_worker(temp.path(),Some(&fixture));
            assert_eq!(t.status().await.automatic,Automatic::Objected,"la oposición persiste tras reiniciar");
            t.shutdown().await;worker.join().unwrap();
        });
    }
    #[test]
    fn previous_refusal_is_kept_as_objection_not_as_new_authorization() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(0);let temp=TempDb::new();
            { let mut s=Store::open(&temp.path()).unwrap(); s.set_consent(false).unwrap(); }
            let (t,worker)=automatic_worker(temp.path(),Some(&fixture));
            let status=t.status().await;
            assert_eq!((status.decision,status.automatic,status.notice),(Consent::Disabled,Automatic::Objected,Notice::NotApplicable));
            assert_eq!(t.ready(Language::Es,None).await,None);
            t.record(Event::Message{});
            tokio::time::sleep(Duration::from_millis(240)).await;
            assert!(fixture.bodies.lock().is_empty());
            t.shutdown().await;worker.join().unwrap();
        });
    }
    #[test]
    fn unconfigured_service_shows_no_informative_notice() {
        tauri::async_runtime::block_on(async {
            let temp=TempDb::new();
            let (t,worker)=automatic_worker(temp.path(),None);
            let status=t.status().await;
            assert_eq!((status.service,status.notice,status.automatic),(Service::Unconfigured,Notice::NotApplicable,Automatic::Inactive));
            assert!(t.acknowledge_notice().await.is_err());
            t.shutdown().await;worker.join().unwrap();
            assert!(!temp.path().exists());
        });
    }
    /// Perfil real de 1.0.32 (esquema 3, sin `consent_version`) con su decisión y datos en cola.
    fn profile_1_0_32(path: &Path, enabled: bool) {
        let mut s = Store::open(path).unwrap();
        s.set_consent(true).unwrap();
        s.start_session(Language::Es, None).unwrap();
        s.batch().unwrap().unwrap();
        s.record_batch(&[Event::Message{}]).unwrap();
        if !enabled { s.set_consent(false).unwrap(); }
        s.0.execute_batch(&format!("DROP TABLE consent;
            CREATE TABLE consent (singleton INTEGER PRIMARY KEY CHECK(singleton=1), enabled INTEGER NOT NULL,
              installation_id TEXT, session_day TEXT, session_hour INTEGER, session_seconds INTEGER NOT NULL DEFAULT 0);
            INSERT INTO consent(singleton,enabled) VALUES(1,{}); PRAGMA user_version=3;", i64::from(enabled))).unwrap();
    }
    fn stored_consent(path: &Path) -> (bool, Option<String>) {
        Connection::open(path).unwrap().query_row("SELECT enabled,consent_version FROM consent", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap()
    }
    async fn status_json(t: &Telemetry) -> serde_json::Value { serde_json::to_value(t.status().await).unwrap() }
    #[test]
    fn una_aceptacion_de_una_politica_anterior_vuelve_a_preguntar_sin_enviar_nada() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(0);let temp=TempDb::new();
            profile_1_0_32(&temp.path(), true);
            let (t,worker)=test_worker(temp.path(),&fixture);
            let status=status_json(&t).await;
            assert_eq!((&status["decision"],&status["notice"]),(&"pending".into(),&"pending".into()));
            assert_eq!((&status["consentVersion"],&status["consentRenewal"]),(&"2.4".into(),&true.into()));
            assert_eq!((&status["pendingAggregates"],&status["pendingBatches"]),(&0.into(),&0.into()),"la cola de la política anterior se borra");
            assert_ne!(t.ready(Language::Es,None).await,Some(true));
            t.record(Event::Message{});
            tokio::time::sleep(Duration::from_millis(300)).await;
            assert!(fixture.bodies.lock().is_empty(),"sin la nueva aceptación no sale nada");
            t.shutdown().await;worker.join().unwrap();
            // Cerrar sin decidir no cuenta como respuesta: se vuelve a preguntar en el siguiente arranque.
            let (t,worker)=test_worker(temp.path(),&fixture);
            assert_eq!(status_json(&t).await["consentRenewal"],true);
            t.shutdown().await;worker.join().unwrap();
        });
    }
    #[test]
    fn renovar_el_consentimiento_guarda_la_version_y_no_vuelve_a_preguntar() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(0);let temp=TempDb::new();
            profile_1_0_32(&temp.path(), true);
            let (t,worker)=test_worker(temp.path(),&fixture);
            t.set_consent(true).await.unwrap();
            let status=status_json(&t).await;
            assert_eq!((&status["decision"],&status["consentRenewal"]),(&"enabled".into(),&false.into()));
            assert_eq!(t.ready(Language::Es,None).await,Some(true));
            fixture.wait_for(1).await;
            t.shutdown().await;worker.join().unwrap();
            assert_eq!(stored_consent(&temp.path()),(true,Some("2.4".into())));
            let (t,worker)=test_worker(temp.path(),&fixture);
            let status=status_json(&t).await;
            assert_eq!((&status["decision"],&status["notice"]),(&"enabled".into(),&"shown".into()));
            t.shutdown().await;worker.join().unwrap();
        });
    }
    #[test]
    fn rechazar_la_renovacion_se_conserva_y_no_envia_nada() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(0);let temp=TempDb::new();
            profile_1_0_32(&temp.path(), true);
            let (t,worker)=test_worker(temp.path(),&fixture);
            t.set_consent(false).await.unwrap();
            t.shutdown().await;worker.join().unwrap();
            assert_eq!(stored_consent(&temp.path()),(false,Some("2.4".into())));
            let (t,worker)=test_worker(temp.path(),&fixture);
            let status=status_json(&t).await;
            assert_eq!((&status["decision"],&status["notice"],&status["consentRenewal"]),(&"disabled".into(),&"shown".into(),&false.into()));
            t.record(Event::Message{});
            tokio::time::sleep(Duration::from_millis(240)).await;
            assert!(fixture.bodies.lock().is_empty());
            t.shutdown().await;worker.join().unwrap();
        });
    }
    #[test]
    fn un_rechazo_anterior_no_se_vuelve_a_preguntar_y_un_perfil_nuevo_no_es_renovacion() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(0);
            let refused=TempDb::new();
            profile_1_0_32(&refused.path(), false);
            let (t,worker)=test_worker(refused.path(),&fixture);
            let status=status_json(&t).await;
            assert_eq!((&status["decision"],&status["notice"],&status["consentRenewal"]),(&"disabled".into(),&"shown".into(),&false.into()));
            t.shutdown().await;worker.join().unwrap();
            let fresh=TempDb::new();
            let (t,worker)=test_worker(fresh.path(),&fixture);
            let status=status_json(&t).await;
            assert_eq!((&status["decision"],&status["notice"],&status["consentRenewal"]),(&"pending".into(),&"pending".into(),&false.into()));
            t.shutdown().await;worker.join().unwrap();
        });
    }
    #[test]
    fn una_retirada_sin_confirmar_prevalece_sobre_la_renovacion() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(0);let temp=TempDb::new();
            profile_1_0_32(&temp.path(), true);
            write_revocation_marker(&temp.path().with_extension("revoked")).unwrap();
            let (t,worker)=test_worker(temp.path(),&fixture);
            let status=status_json(&t).await;
            assert_eq!((&status["decision"],&status["consentRenewal"]),(&"disabled".into(),&false.into()));
            t.shutdown().await;worker.join().unwrap();
        });
    }
    #[test]
    fn consent_only_build_rejects_notice_and_objection() {
        tauri::async_runtime::block_on(async {
            let fixture=Fixture::new(0);let temp=TempDb::new();
            let (t,worker)=test_worker(temp.path(),&fixture);
            let status=t.status().await;
            assert_eq!((status.mode,status.notice),(Mode::Consent,Notice::Pending));
            assert!(t.acknowledge_notice().await.is_err(),"sin régimen automático el aviso solo pide consentimiento");
            assert!(t.set_objection(true).await.is_err());
            assert_eq!(t.status().await.decision,Consent::Pending);
            t.shutdown().await;worker.join().unwrap();
        });
    }
    #[test]
    fn official_release_gate_blocks_debug_candidate_qa_and_missing_release_flag() {
        assert!(is_official_release_target(false, false, false, "dev.duovra.studio.beta", Some("1"), false));
        assert!(!is_official_release_target(true, false, false, "dev.duovra.studio.beta", Some("1"), false));
        assert!(!is_official_release_target(false, true, false, "dev.duovra.studio.beta", Some("1"), false));
        assert!(!is_official_release_target(false, false, true, "dev.duovra.studio.beta", Some("1"), false));
        assert!(!is_official_release_target(false, false, false, "dev.duovra.studio.candidate.1019", Some("1"), false));
        assert!(!is_official_release_target(false, false, false, "dev.duovra.studio.rc1", Some("1"), false));
        assert!(!is_official_release_target(false, false, false, "dev.duovra.studio.beta", None, false));
        assert!(!is_official_release_target(false, false, false, "dev.duovra.studio.beta", Some("0"), false));
        assert!(!is_official_release_target(false, false, false, "dev.duovra.studio.beta", Some("1"), true));
        for val in ["1", "true", "TRUE", " yes ", "On"] {
            assert!(parse_env_flag(Some(val)), "{val}");
        }
        for val in ["0", "false", "", "  ", "no", "off"] {
            assert!(!parse_env_flag(Some(val)), "{val}");
        }
        assert!(!parse_env_flag(None));
    }
    #[test]
    fn self_exclusion_purges_pending_queue_and_blocks_collection_and_sending() {
        tauri::async_runtime::block_on(async {
            let fixture = Fixture::new(0);
            let temp = TempDb::new();
            let day_prev = utc_day(-2);
            {
                let mut s = Store::open(&temp.path()).unwrap();
                s.set_consent(true).unwrap();
                s.record_batch_on(&day_prev, &[Event::MessageOutcome { outcome: MessageOutcome::Completed }]).unwrap();
                assert_eq!(s.queue_summary(), (1, 0, 1));
            }
            let (t, worker) = test_worker(temp.path(), &fixture);
            fixture.wait_for(1).await;
            let sent_before = fixture.bodies.lock().len();
            // Registrar actividad sin enviar todavía y luego excluir el equipo.
            Store::add_at(&Store::open(&temp.path()).unwrap().0, &utc_day(0), "opens", "total", 1).unwrap();
            let excluded = t.set_excluded(true).await.unwrap();
            assert!(excluded.excluded && excluded.excluded_by_setting && !excluded.excluded_by_env);
            assert_eq!((excluded.pending_aggregates, excluded.pending_batches, excluded.pending_days), (0, 0, 0));
            assert!(t.set_consent(true).await.is_err());
            assert_eq!(t.ready(Language::Es, Some(100)).await, None);
            t.record(Event::Feature { feature: Feature::News });
            tokio::time::sleep(Duration::from_millis(260)).await;
            assert_eq!(fixture.bodies.lock().len(), sent_before, "excluido no envía paquetes");
            t.shutdown().await;
            worker.join().unwrap();
            let s = Store::open(&temp.path()).unwrap();
            for table in ["aggregates", "outbox", "session"] {
                assert_eq!(count(&s, &format!("SELECT count(*) FROM {table}")), 0, "{table}");
            }
        });
    }
    #[test]
    fn offline_multi_day_events_and_unclean_close_preserve_real_utc_day() {
        let mut s = store();
        s.set_consent(true).unwrap();
        let d5 = utc_day(-5);
        let d3 = utc_day(-3);
        let d1 = utc_day(-1);
        let today = utc_day(0);
        // Simula sesión interrumpida hace 3 días en una versión anterior (1.0.17).
        s.0.execute("INSERT INTO session(singleton,day,version,seconds) VALUES(1,?1,'1.0.17',240)", [&d3]).unwrap();
        s.start_session(Language::Es, Some(500)).unwrap();
        // Lotes acumulados offline en días pasados.
        s.record_batch_on(&d5, &[Event::Feature { feature: Feature::Google }]).unwrap();
        s.record_batch_on(&d3, &[Event::MessageOutcome { outcome: MessageOutcome::Completed }]).unwrap();
        s.record_batch_on(&d1, &[Event::MessageOutcome { outcome: MessageOutcome::Failed }]).unwrap();
        let close_day: String = s.0.query_row(
            "SELECT day FROM aggregates WHERE metric='unexpected_closes' AND key='unclean'",
            [], |r| r.get(0)).unwrap();
        assert_eq!(close_day, d3, "el cierre inesperado debe imputarse al día real de la sesión interrumpida");
        let (aggs, batches, days) = s.queue_summary();
        assert!(aggs >= 6 && batches == 0 && days >= 3);
        // Al reconectar: se empaquetan todos los días cerrados conservando versión y día UTC real, sin tocar today.
        let mut batches = Vec::new();
        while let Some(b) = s.batch_until(&d1).unwrap() {
            assert!(b.valid());
            s.acknowledge(&b.batch_id).unwrap();
            batches.push(b);
        }
        let b_prev = batches.iter().find(|b| b.version == "1.0.17").expect("lote de sesión previa 1.0.17");
        assert!(b_prev.events.iter().all(|e| e.day == d3));
        assert!(b_prev.events.iter().any(|e| e.metric == "unexpected_closes" && e.key == "unclean"));
        let b_cur = batches.iter().find(|b| b.version == VERSION).expect("lote de versión actual");
        assert!(b_cur.events.iter().any(|e| e.day == d5 && e.metric == "features" && e.key == "google"));
        assert!(b_cur.events.iter().any(|e| e.day == d3 && e.metric == "messages" && e.key == "completed"));
        assert!(b_cur.events.iter().any(|e| e.day == d1 && e.metric == "messages" && e.key == "failed"));
        assert!(!batches.iter().flat_map(|b| &b.events).any(|e| e.day == today), "el día en curso permanece en local");
    }
    #[test]
    fn turn_outcomes_google_models_and_1019_features_validate_within_contract() {
        let mut s = store();
        s.set_consent(true).unwrap();
        let day = utc_day(-1);
        let events = [
            Event::MessageOutcome { outcome: MessageOutcome::Completed },
            Event::MessageOutcome { outcome: MessageOutcome::Failed },
            Event::MessageOutcome { outcome: MessageOutcome::Cancelled },
            Event::Model { model: Model::GoogleNeon },
            Event::Model { model: Model::GoogleCarbon },
            Event::Model { model: Model::GoogleHydrogen },
            Event::Model { model: Model::GoogleOrchestrator },
            Event::Model { model: Model::GoogleOther },
            Event::Feature { feature: Feature::Google },
            Event::Feature { feature: Feature::GoogleOrchestrator },
            Event::Feature { feature: Feature::News },
            Event::Feature { feature: Feature::AutoCompact },
            Event::Feature { feature: Feature::QuotaExhausted },
        ];
        s.record_batch_on(&day, &events).unwrap();
        // Un agregado pendiente de la versión publicada anterior viaja antes, en su propio lote.
        Store::add_versioned(&s.0, &day, "opens", "total", 1, "1.0.18").unwrap();
        let batch_prev = s.batch().unwrap().unwrap();
        assert_eq!(batch_prev.version, "1.0.18");
        assert!(batch_prev.valid());
        assert_eq!(batch_prev.events.len(), 1);
        s.acknowledge(&batch_prev.batch_id).unwrap();
        let batch_cur = s.batch().unwrap().unwrap();
        assert_eq!(batch_cur.version, VERSION);
        assert!(batch_cur.valid());
        assert_eq!(batch_cur.events.len(), events.len());
    }
    #[test]
    fn v3_enrichment_channel_platform_provider_age_bucket_funnel_and_session_cap() {
        let mut s = store();
        s.set_consent(true).unwrap();
        let today = utc_day(0);
        // Antigüedad local: se calcula en el equipo sin enviar jamás la fecha exacta.
        assert_eq!(Store::install_age_bucket_for("2026-12-01", "2026-12-01").key(), "day_0");
        assert_eq!(Store::install_age_bucket_for("2026-12-01", "2026-12-03").key(), "day_1_3");
        assert_eq!(Store::install_age_bucket_for("2026-12-01", "2026-12-06").key(), "day_4_7");
        assert_eq!(Store::install_age_bucket_for("2026-12-01", "2026-12-20").key(), "day_8_30");
        assert_eq!(Store::install_age_bucket_for("2026-11-01", "2026-12-10").key(), "day_30_plus");

        // Duración de sesión acotada a 24 h (86_400 s), nunca 2160 h.
        s.start_session(Language::Es, Some(400)).unwrap();
        s.heartbeat(9_999_999).unwrap();
        assert_eq!(count(&s, "SELECT seconds FROM session"), MAX_SESSION_SECONDS);
        s.close_session(9_999_999).unwrap();

        // Hitos de activación (deduplicados una sola vez por perfil), cli_combo diario y multi-agente.
        s.record_batch_on(&today, &[
            Event::Activation { step: ActivationStep::AppOpened }, // ya contado en start_session
            Event::Activation { step: ActivationStep::CliDetected },
            Event::Activation { step: ActivationStep::CliDetected }, // repetido -> solo 1
            Event::CliCombo { combo: CliCombo::TwoAgents },
            Event::CliCombo { combo: CliCombo::AllThree }, // mismo día -> ignorado
            Event::ProviderUsed { provider: ProviderKind::Claude },
            Event::ProviderUsed { provider: ProviderKind::Claude }, // mismo proveedor -> no multi
            Event::ProviderUsed { provider: ProviderKind::Codex }, // 2º proveedor -> multi_provider_day
            Event::Model { model: Model::ClaudeOther },
            Event::ProviderOutcome { provider: ProviderKind::Claude, outcome: MessageOutcome::Completed },
            Event::TurnDurationMs { provider: ProviderKind::Claude, value: 4200 },
            Event::Feature { feature: Feature::Handoff },
            Event::Feature { feature: Feature::Steer },
            Event::Feature { feature: Feature::QueueEdit },
            Event::Feature { feature: Feature::Worktree },
            Event::Feature { feature: Feature::CliUpdate },
            Event::Error { error: ErrorKind::CliAuthError },
            Event::Updater { step: UpdaterStep::UpdateInstalled },
        ]).unwrap();

        let batch = s.batch().unwrap().unwrap();
        assert!(batch.valid());
        assert_eq!(batch.channel.as_deref(), Some(current_channel()));
        assert_eq!(batch.platform.as_deref(), current_platform());
        assert_eq!(value(&batch, "activation", "app_opened"), Some(1));
        assert_eq!(value(&batch, "activation", "cli_detected"), Some(1));
        assert_eq!(value(&batch, "install_age_bucket", "day_0"), Some(1));
        assert_eq!(value(&batch, "cli_combo", "two_agents"), Some(1));
        assert_eq!(value(&batch, "cli_combo", "all_three"), None);
        assert_eq!(value(&batch, "multi_agent", "single_provider_day"), Some(1));
        assert_eq!(value(&batch, "multi_agent", "multi_provider_day"), Some(1));
        let model_ev = batch.events.iter().find(|e| e.metric == "models" && e.key == "claude_other").unwrap();
        assert_eq!(model_ev.provider.as_deref(), Some("claude"));
        assert_eq!(value(&batch, "provider_outcomes", "claude_completed"), Some(1));
        assert_eq!(value(&batch, "errors", "cli_auth_error"), Some(1));
        assert_eq!(value(&batch, "updater", "update_installed"), Some(1));
    }
}
