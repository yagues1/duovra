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
// Las versiones publicadas cuyos datos pueden seguir en el equipo al actualizar, y la actual.
// Sin 1.0.13 aquí, la migración del esquema 2 (que etiqueta desde el 01/12 como 1.0.13) los borraría;
// sin 1.0.14, la purga del arranque de 1.0.15 borraría lo que 1.0.14 dejó pendiente de enviar; y lo
// mismo ocurre con 1.0.15 a 1.0.18 al actualizar a 1.0.19, con 1.0.19 al actualizar a 1.0.20, con 1.0.20 al actualizar a 1.0.21, con 1.0.21 al actualizar a 1.0.22, con 1.0.22 al actualizar a 1.0.23, con 1.0.23 al actualizar a 1.0.24, con 1.0.24 al actualizar a 1.0.25, con 1.0.25 al actualizar a 1.0.26, con 1.0.26 al actualizar a 1.0.27, con 1.0.27 al actualizar a 1.0.28, con 1.0.28 al actualizar a 1.0.29, con 1.0.29 al actualizar a 1.0.30, con 1.0.30 al actualizar a 1.0.31 y con 1.0.31 al actualizar a 1.0.32.
const ACCEPTED_VERSIONS: [&str; 21] = ["1.0.12", "1.0.13", "1.0.14", "1.0.15", "1.0.16", "1.0.17", "1.0.18", "1.0.19", "1.0.20", "1.0.21", "1.0.22", "1.0.23", "1.0.24", "1.0.25", "1.0.26", "1.0.27", "1.0.28", "1.0.29", "1.0.30", "1.0.31", "1.0.32"];
// El esquema v2 no registraba la versión por fila. Conservamos las aportaciones con este
// corte por día UTC, que aproxima la versión desde la publicación de 1.0.13.
const LEGACY_V2_SPLIT_DAY: &str = "2026-12-01";
const LEGACY_V2_VERSIONS: [&str; 2] = ["1.0.12", "1.0.13"];
/// Versión del contrato de lote. La v1 (con identificador de instalación y horas) ya no se genera.
const SCHEMA: u8 = 2;
/// Esquema local. La v3 conserva la versión de origen de cada agregado y sesión.
const STORE_SCHEMA: i64 = 3;
/// Un lote pendiente se reintenta como máximo durante estos días y después se descarta sin enviarse.
/// El servidor recuerda los UUID de lote 10 días, así que un reintento tardío nunca se cuenta dos veces.
const PENDING_DAYS: i64 = 8;
/// Solo se envían días cerrados: el día UTC en curso se queda en el equipo hasta que termina.
/// En las pruebas se envía también el día actual para no depender de la hora.
const SEND_LAG_DAYS: i64 = if cfg!(test) { 0 } else { 1 };
/// Revisión del aviso informativo. Se incrementa solo ante un cambio material del tratamiento: el aviso
/// reaparece una vez y la recopilación automática se detiene hasta mostrarlo. La 2 corresponde a la
/// arquitectura sin identificadores.
pub(crate) const NOTICE_REVISION: i64 = 2;
/// Las 14 métricas que se originan en el cliente. La 15.ª del catálogo (descargas de GitHub) es externa.
const METRICS: [&str; 14] = ["opens", "new_installations", "active_installations", "messages", "session_seconds",
    "startup_ms", "unexpected_closes", "models", "features", "language", "errors", "failed_operations", "ram_mib",
    "cpu_percent"];
/// Únicas métricas que pueden pasar al régimen automático: encajan en la lista de mediciones de audiencia
/// estrictamente necesarias de la AEPD (audiencia, tiempo de carga, tiempo dedicado, acciones). El resto
/// (idioma, RAM, CPU, cierres inesperados, errores y operaciones fallidas) sigue siendo opcional aunque la
/// build pida otra cosa.
pub(crate) const AUTOMATIC_ELIGIBLE: [&str; 8] = ["opens", "new_installations", "active_installations", "messages",
    "session_seconds", "startup_ms", "models", "features"];

/// Conjunto de métricas del cliente (bit i = `METRICS[i]`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Metrics(u16);
impl Metrics {
    const ALL: Self = Self((1 << METRICS.len()) - 1);
    fn bit(metric: &str) -> Option<u16> { METRICS.iter().position(|m| *m == metric).map(|i| 1 << i) }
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
            fn key(self) -> &'static str { match self { $(Self::$variant => $key),+ } }
            fn accepts(key: &str) -> bool { matches!(key, $($key)|+) }
        }
    }
}
categories!(Model { ClaudeHaiku => "claude_haiku", ClaudeSonnet => "claude_sonnet",
    ClaudeOpus => "claude_opus", CodexGpt6 => "codex_gpt6", CodexGpt5 => "codex_gpt5",
    GoogleNeon => "google_neon", GoogleCarbon => "google_carbon", GoogleHydrogen => "google_hydrogen",
    GoogleOrchestrator => "google_orchestrator", GoogleOther => "google_other", Other => "other" });
categories!(MessageOutcome { Total => "total", Completed => "completed", Failed => "failed", Cancelled => "cancelled" });
categories!(Feature { Chat => "chat", Projects => "projects", Context => "context",
    Activity => "activity", Workbench => "workbench", LivePreview => "live_preview",
    Settings => "settings", Plans => "plans", Questions => "questions", Worktrees => "worktrees",
    Backup => "backup", Restore => "restore", Export => "export",
    Google => "google", GoogleOrchestrator => "google_orchestrator", News => "news",
    AutoCompact => "auto_compact", QuotaExhausted => "quota_exhausted" });
categories!(Language { Es => "es", En => "en" });
categories!(ErrorKind { Storage => "storage", Provider => "provider", Network => "network", Internal => "internal" });
categories!(Operation { Send => "send", Queue => "queue", Backup => "backup", Restore => "restore",
    Worktree => "worktree", Preview => "preview", Update => "update", Export => "export", Other => "other" });
categories!(Component { Backend => "backend", Webview => "webview", Agents => "agents" });

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Event {
    Model { model: Model },
    Message {},
    MessageOutcome { outcome: MessageOutcome },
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
            Self::Language { locale } => ("language", locale.key(), 1),
            Self::Feature { feature } => ("features", feature.key(), 1),
            Self::Error { error } => ("errors", error.key(), 1),
            Self::FailedOperation { operation } => ("failed_operations", operation.key(), 1),
            Self::RamMib { component, value } if value <= 1_048_576 => ("ram_mib", component.key(), value.into()),
            Self::CpuPercent { component, value } if value <= 100 => ("cpu_percent", component.key(), value.into()),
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
    value: Option<i64>,
    #[serde(default, rename = "counts", skip_serializing_if = "Option::is_none")]
    histogram: Option<[i64;9]>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Batch {
    schema: u8,
    /// UUID v4 aleatorio de este lote: solo deduplica sus reintentos. No identifica instalaciones.
    batch_id: String,
    version: String,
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
        "active_installations" => matches!(key, "day" | "month"),
        "unexpected_closes" => key == "unclean",
        "models" => Model::accepts(key),
        "features" => Feature::accepts(key),
        "language" => Language::accepts(key),
        "errors" => ErrorKind::accepts(key),
        "failed_operations" => Operation::accepts(key),
        "ram_mib" | "cpu_percent" => Component::accepts(key),
        _ => false,
    }
}
/// Intervalos cerrados de las medidas. Ninguna medida se envía como valor exacto ni como suma.
fn histogram_edges(metric: &str) -> Option<&'static [i64;8]> {
    match metric {
        "session_seconds" => Some(&[60,300,900,1800,3600,7200,14400,28800]),
        "startup_ms" => Some(&[250,500,1000,2000,4000,8000,16000,32000]),
        "ram_mib" => Some(&[32,64,128,256,512,1024,2048,4096]),
        "cpu_percent" => Some(&[1,5,10,20,35,50,75,90]),
        _ => None,
    }
}
fn valid_event(event: &WireEvent) -> bool {
    if !valid_day(&event.day) || !allowed(&event.metric, &event.key) { return false; }
    match (histogram_edges(&event.metric), event.value, event.histogram) {
        (None, Some(value), None) => (1..=MAX_VALUE).contains(&value),
        (Some(_), None, Some(counts)) => counts.iter().all(|&n| (0..=MAX_SAMPLES).contains(&n))
            && (1..=MAX_SAMPLES).contains(&counts.iter().sum::<i64>()),
        _ => false,
    }
}
impl Batch {
    fn valid(&self) -> bool {
        self.schema == SCHEMA && (ACCEPTED_VERSIONS.contains(&self.version.as_str()) || self.version == VERSION)
            && is_uuid(&self.batch_id) && !self.events.is_empty()
            && self.events.len() <= MAX_BATCH && self.events.iter().all(valid_event)
            && (self.scope == Scope::Optional || self.events.iter().all(|e| AUTOMATIC_ELIGIBLE.contains(&e.metric.as_str())))
            && self.events.iter().enumerate().all(|(index,event)| !self.events[..index].iter()
                .any(|other| (event.day.as_str(),event.metric.as_str(),event.key.as_str())
                    == (other.day.as_str(),other.metric.as_str(),other.key.as_str())))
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
              session_seconds INTEGER NOT NULL DEFAULT 0);
            -- Régimen automático: revisión del aviso mostrado (información, no consentimiento) y oposición.
            CREATE TABLE IF NOT EXISTS automatic (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
              notice_revision INTEGER NOT NULL, objected INTEGER NOT NULL CHECK(objected IN (0,1)),
              installation_id TEXT, id_day TEXT);")?;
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
            -- Memoria local de lo ya aportado: último día y mes contados como activos y si ya se contó la
            -- instalación nueva. Nunca sale del equipo.
            CREATE TABLE IF NOT EXISTS activity (singleton INTEGER PRIMARY KEY CHECK(singleton=1),
              last_day TEXT, last_month TEXT, installed INTEGER NOT NULL DEFAULT 0 CHECK(installed IN (0,1)));")?;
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
        let row: Option<bool> = self.0.query_row("SELECT enabled FROM consent WHERE singleton=1", [], |r| r.get(0)).optional()?;
        Ok(match row { None => Consent::Pending, Some(false) => Consent::Disabled, Some(true) => Consent::Enabled })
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
        tx.execute("INSERT INTO consent(singleton,enabled) VALUES(1,?1)", params![enabled])?;
        tx.commit()?;
        Ok(())
    }
    fn add_at(db: &Connection, day: &str, metric: &str, key: &str, value: i64) -> Result<()> {
        Self::add_versioned(db, day, metric, key, value, VERSION)
    }
    fn add_versioned(db: &Connection, day: &str, metric: &str, key: &str, value: i64, version: &str) -> Result<()> {
        let histogram = histogram_edges(metric).map(|edges| {
            let mut bins = [0;9];
            bins[edges.iter().position(|&edge| value <= edge).unwrap_or(8)] = 1;
            bins
        });
        let event = WireEvent { day: day.into(), metric: metric.into(), key: key.into(),
            value: histogram.is_none().then_some(value), histogram };
        ensure!(valid_event(&event), "métrica fuera de contrato");
        let (value, h) = (if histogram.is_some() { 0 } else { value }, histogram.unwrap_or([0;9]));
        // La clave compuesta limita la cardinalidad a 82 días por categoría y versión. Si se llega al límite de un
        // acumulador se descarta la nueva observación.
        db.execute("INSERT INTO aggregates(day,metric,key,version,value,h0,h1,h2,h3,h4,h5,h6,h7,h8)
            VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)
            ON CONFLICT(day,metric,key,version) DO UPDATE SET value=value+excluded.value,
            h0=h0+excluded.h0,h1=h1+excluded.h1,h2=h2+excluded.h2,h3=h3+excluded.h3,h4=h4+excluded.h4,
            h5=h5+excluded.h5,h6=h6+excluded.h6,h7=h7+excluded.h7,h8=h8+excluded.h8
            WHERE value+excluded.value<=?15 AND h0+h1+h2+h3+h4+h5+h6+h7+h8+1<=?16",
            params![day,metric,key,version,value,h[0],h[1],h[2],h[3],h[4],h[5],h[6],h[7],h[8],MAX_VALUE,MAX_SAMPLES])?;
        Ok(())
    }
    /// Contribución limitada por periodo: como máximo 1 instalación activa por día UTC y 1 por mes natural,
    /// y 1 instalación nueva por perfil. Solo se recuerda localmente lo ya aportado.
    fn mark_active(db: &Connection, active: Metrics, today: &str) -> Result<()> {
        let row: Option<(Option<String>, Option<String>, bool)> = db.query_row(
            "SELECT last_day,last_month,installed FROM activity WHERE singleton=1", [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
        let (mut last_day, mut last_month, mut installed) = row.unwrap_or_default();
        let month = &today[..7];
        let before = (last_day.clone(), last_month.clone(), installed);
        if active.contains("active_installations") {
            if last_day.as_deref() != Some(today) {
                Self::add_at(db, today, "active_installations", "day", 1)?;
                last_day = Some(today.into());
            }
            if last_month.as_deref() != Some(month) {
                Self::add_at(db, today, "active_installations", "month", 1)?;
                last_month = Some(month.into());
            }
        }
        if active.contains("new_installations") && !installed {
            Self::add_at(db, today, "new_installations", "total", 1)?;
            installed = true;
        }
        if before != (last_day.clone(), last_month.clone(), installed) {
            db.execute("INSERT INTO activity(singleton,last_day,last_month,installed) VALUES(1,?1,?2,?3)
                ON CONFLICT(singleton) DO UPDATE SET last_day=excluded.last_day,last_month=excluded.last_month,
                installed=excluded.installed", params![last_day, last_month, installed])?;
        }
        Ok(())
    }
    fn prune_aggregates(db: &Connection) -> Result<()> {
        // Incluso con cambios arbitrarios del reloj, la cola mantiene una cota absoluta.
        let [v12, v13, v14, v15, v16, v17, v18, v19, v20, v21, v22, v23, v24, v25, v26, v27, v28, v29, v30, v31, v32] = ACCEPTED_VERSIONS;
        db.execute("DELETE FROM aggregates WHERE day<?1 OR day>?2 OR version NOT IN (?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24)",
            params![utc_day(1-LIVE_DAYS), utc_day(0), v12, v13, v14, v15, v16, v17, v18, v19, v20, v21, v22, v23, v24, v25, v26, v27, v28, v29, v30, v31, v32, VERSION])?;
        Ok(())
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
        for event in events {
            if let Some((metric, key, value)) = event.metric() {
                Self::add_gated(&tx, active, day, metric, key, value)?;
            }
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
            if let Some((metric, key, value)) = event.metric() {
                Self::add_gated(&tx, active, day, metric, key, value)?;
            }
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
        if let Some((day, seconds, version)) = prior.filter(|(d, _, v)| valid_day(d) && (ACCEPTED_VERSIONS.contains(&v.as_str()) || v == VERSION)) {
            if active.contains("unexpected_closes") {
                Self::add_versioned(&tx,&day,"unexpected_closes","unclean",1,&version)?;
            }
            if active.contains("session_seconds") && (0..=7_776_000).contains(&seconds) {
                Self::add_versioned(&tx,&day,"session_seconds","total",seconds,&version)?;
            }
        }
        Self::mark_active(&tx, active, &today)?;
        Self::add_gated(&tx,active,&today,"opens","total",1)?;
        Self::add_gated(&tx,active,&today,"language",locale.key(),1)?;
        if let Some(ms) = startup_ms.filter(|ms| *ms <= 600_000) {
            Self::add_gated(&tx,active,&today,"startup_ms","total",ms.into())?;
        }
        tx.execute("INSERT INTO session(singleton,day,version,seconds) VALUES(1,?1,?2,0)
            ON CONFLICT(singleton) DO UPDATE SET day=excluded.day,version=excluded.version,seconds=0", params![today, VERSION])?;
        Self::prune_aggregates(&tx)?;
        tx.commit()?;
        Ok(())
    }
    /// Punto de control periódico: segundos de la sesión y, si la sesión cruza la medianoche UTC, la
    /// contribución de actividad del nuevo día.
    fn heartbeat(&self, seconds: i64) -> Result<()> {
        self.0.execute("UPDATE session SET seconds=?1 WHERE singleton=1", [seconds.clamp(0, 7_776_000)])?;
        Self::mark_active(&self.0, self.active()?, &utc_day(0))?;
        Ok(())
    }
    fn close_session(&mut self, seconds: i64) -> Result<()> {
        let active = self.active()?;
        let tx = self.0.transaction()?;
        if active.contains("session_seconds") {
            let prior: Option<(String, String)> = tx.query_row("SELECT day,version FROM session WHERE singleton=1", [],
                |r| Ok((r.get(0)?,r.get(1)?))).optional()?;
            if let Some((day, version)) = prior.filter(|(d, v)| valid_day(d) && (ACCEPTED_VERSIONS.contains(&v.as_str()) || v == VERSION)) {
                Self::add_versioned(&tx,&day,"session_seconds","total",seconds.clamp(0,7_776_000),&version)?;
            }
        }
        tx.execute("DELETE FROM session", [])?;
        Self::prune_aggregates(&tx)?;
        tx.commit()?;
        Ok(())
    }
    /// Siguiente lote que enviar: primero un lote pendiente (mismo UUID y mismo contenido en cada
    /// reintento) y, si no hay, uno nuevo con los días ya cerrados de una categoría activa.
    fn batch(&mut self) -> Result<Option<Batch>> { self.batch_until(&utc_day(-SEND_LAG_DAYS)) }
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
                    Ok(WireEvent { day:r.get(0)?, metric, key:r.get(2)?, value:(!measure).then_some(value), histogram })
                })?.collect::<rusqlite::Result<Vec<_>>>()?;
                rows
            };
            for row in &rows {
                tx.execute("DELETE FROM aggregates WHERE day=?1 AND metric=?2 AND key=?3 AND version=?4",
                    params![row.day,row.metric,row.key,version])?;
            }
            let events: Vec<_> = rows.into_iter().filter(valid_event).collect();
            if events.is_empty() { continue; }
            let batch = Batch { schema: SCHEMA, batch_id: Uuid::new_v4().to_string(), version, scope, events };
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
    fn enabled(&self)->bool {
        self.available && !self.is_excluded() && (Consent::load(&self.status)==Consent::Enabled || self.policy.live.load(Ordering::Acquire))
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
fn refresh_live(live: &AtomicBool, store: &Option<Store>) {
    live.store(store.as_ref().is_some_and(|s| s.automatic_active().unwrap_or(false)), Ordering::Release);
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
    let mut session: Option<Instant> = None;
    let mut sampler = BackendSampler::default();
    let mut failures = 0u32;
    let mut retry_after = Instant::now();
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
                        session = Some(Instant::now());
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
                    if let Some(start) = session {
                        let _ = store.heartbeat(start.elapsed().as_secs().min(7_776_000) as i64);
                        sampler.sample(store);
                    }
                    if in_flight.is_none() && Instant::now() >= retry_after {
                        if let Ok(Some(batch)) = store.batch() {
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
                if let (Some(start),Some(store)) = (session.take(),store.as_mut()) {
                    sampler.sample(store);
                    let _ = store.close_session(start.elapsed().as_secs().min(7_776_000) as i64);
                }
                // El cierre no espera una conexión lenta ni elimina un lote sin acuse.
                if collecting() && Instant::now() >= retry_after {
                    if let (Some(store),Some((endpoint,client))) = (store.as_mut(),transport.as_ref()) {
                        if let Ok(Some(batch)) = store.batch() {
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
            assert_eq!(keys,["batchId","events","schema","scope","version"],"ningún campo de instalación, usuario, sesión ni equipo");
            for event in body["events"].as_array().unwrap() {
                for key in event.as_object().unwrap().keys() {
                    assert!(["day","metric","key","value","counts"].contains(&key.as_str()),"campo inesperado {key}");
                }
                assert_eq!(event["day"].as_str().unwrap().len(),10,"solo el día UTC, sin hora");
            }
        }
        // Lo único común a dos lotes es lo que comparten todas las instalaciones de la misma versión.
        let shared: Vec<_> = ["schema","version","scope"].iter().filter(|k| bodies[0][**k]==bodies[1][**k]).collect();
        assert_eq!(shared.len(),3);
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
        let counter = WireEvent{day:day.clone(),metric:"messages".into(),key:"total".into(),value:Some(1),histogram:Some([1,0,0,0,0,0,0,0,0])};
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
        let previous = ACCEPTED_VERSIONS[0];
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
        assert!(ACCEPTED_VERSIONS.contains(&VERSION));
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
        assert!(ACCEPTED_VERSIONS.contains(&VERSION));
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
        assert!(ACCEPTED_VERSIONS.contains(&VERSION));
    }
    #[test]
    fn v2_upgrade_keeps_consent_activity_and_the_original_outbox() {
        let db_file = TempDb::new();
        let path = db_file.path();
        let body = {
            let mut s = Store::open(&path).unwrap();
            s.set_consent(true).unwrap();
            let day = utc_day(-1);
            Store::add_versioned(&s.0, &day, "messages", "total", 2, ACCEPTED_VERSIONS[0]).unwrap();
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
        s.0.execute("INSERT INTO activity VALUES(1,?1,?2,1)", params![today, &today[..7]]).unwrap();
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
    fn automatic_store() -> Store { Store::open_with(Path::new(":memory:"), automatic_set()).unwrap() }
    #[test]
    fn automatic_set_fails_closed_and_keeps_the_fifteen_metrics() {
        // 14 métricas del cliente + descargas de GitHub (fuente externa).
        assert_eq!(METRICS.len(), 14);
        assert_eq!(Metrics::ALL.names(), METRICS.to_vec());
        for m in METRICS { assert!(allowed(m, if m=="unexpected_closes" {"unclean"} else if m=="models" {"other"}
            else if m=="features" {"chat"} else if m=="language" {"es"} else if m=="errors" {"internal"}
            else if m=="active_installations" {"day"}
            else if m=="failed_operations" {"other"} else if matches!(m,"ram_mib"|"cpu_percent") {"backend"} else {"total"}), "{m}"); }
        assert!(Metrics::parse_automatic(None).is_empty());
        assert!(Metrics::parse_automatic(Some("  ")).is_empty());
        assert_eq!(Metrics::parse_automatic(Some("opens, features")).names(), vec!["opens","features"]);
        for bad in ["opens,language","opens,ram_mib","cpu_percent","errors","opens,bogus","opens;features"] {
            assert!(Metrics::parse_automatic(Some(bad)).is_empty(), "{bad}");
        }
        for m in AUTOMATIC_ELIGIBLE { assert!(METRICS.contains(&m)); }
        assert_eq!(Metrics::ALL.without(Metrics::parse_automatic(Some(AUTOMATIC_ELIGIBLE.join(",").as_str()))).names(),
            vec!["unexpected_closes","language","errors","failed_operations","ram_mib","cpu_percent"]);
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
            assert_eq!(status.consent_metrics.len(),9);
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
}
