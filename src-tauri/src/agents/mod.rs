//! Capa común de agentes.
//!
//! Cada envío crea una *ejecución* (`Run`) con un mensaje de asistente en estado `running`.
//! Los adaptadores (`codex`, `claude`) traducen el protocolo de su proveedor a una cronología
//! normalizada de elementos (texto, razonamiento, comandos, cambios de archivos, herramientas)
//! y a eventos `run-event` para la interfaz. La persistencia y el cierre de la ejecución son
//! comunes, de modo que ambos proveedores dejan el historial en el mismo formato.

pub mod capabilities;
pub mod claude;
pub mod claude_quota;
mod protocol;
pub mod codex;
pub mod google;
pub mod context;
mod insights;
pub mod interact;
pub mod queue;
pub mod shared_context;
mod steer;
// Arnés con una `App` real en un hilo propio (`any_thread`): tao solo lo admite en Windows y Linux;
// en macOS el bucle de eventos exige el hilo principal, que `cargo test` no ofrece.
#[cfg(all(test, not(target_os = "macos")))]
pub(crate) mod sim_tests;
/// Contrato del Chat previo a Bots (1.0.33): argumentos, protocolo, eventos y listados.
#[cfg(all(test, not(target_os = "macos")))]
mod chat_baseline_tests;

use anyhow::{anyhow, bail, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc::UnboundedSender;

use crate::db::Db;
use crate::provider::Provider;
use crate::util::new_id;
use crate::telemetry::{
    ActivationStep as AnalyticsActivation, ErrorKind as AnalyticsError, Event as AnalyticsEvent,
    Feature as AnalyticsFeature, MessageOutcome as AnalyticsMessageOutcome, Model as AnalyticsModel,
    Operation as AnalyticsOperation, ProviderKind as AnalyticsProvider,
};

fn analytics_provider(agent: &str) -> Option<AnalyticsProvider> {
    match agent {
        "claude" => Some(AnalyticsProvider::Claude),
        "codex" => Some(AnalyticsProvider::Codex),
        "google" => Some(AnalyticsProvider::Google),
        _ => None,
    }
}

// Los valores de catálogo se traducen a familias cerradas exclusivamente en memoria.
// Nunca se serializa el identificador original, aunque un proveedor lo haya comunicado.
// Al conocer siempre `agent`, ningún modelo de Claude, Codex o Google se fuga a `Other`.
fn analytics_model(agent: &str, model: &str) -> AnalyticsModel {
    let lower = model.trim().to_ascii_lowercase();
    if agent == "claude" {
        if lower.contains("haiku") { return AnalyticsModel::ClaudeHaiku; }
        if lower.contains("sonnet") { return AnalyticsModel::ClaudeSonnet; }
        if lower.contains("opus") { return AnalyticsModel::ClaudeOpus; }
        return AnalyticsModel::ClaudeOther;
    } else if agent == "codex" {
        if lower.contains("gpt-6") || lower.contains("gpt6") || lower.contains("luna") { return AnalyticsModel::CodexGpt6; }
        if lower.contains("gpt-5") || lower.contains("gpt5") { return AnalyticsModel::CodexGpt5; }
        return AnalyticsModel::CodexOther;
    } else if agent == "google" {
        if google::is_orchestrator(&lower) { return AnalyticsModel::GoogleOrchestrator; }
        if lower.contains("neon") { return AnalyticsModel::GoogleNeon; }
        if lower.contains("carbon") { return AnalyticsModel::GoogleCarbon; }
        if lower.contains("hydrogen") { return AnalyticsModel::GoogleHydrogen; }
        return AnalyticsModel::GoogleOther;
    }
    AnalyticsModel::Other
}

/// Clasifica un fallo de turno en códigos cerrados accionables sin conservar texto ni trazas. Parte de los
/// mensajes que Duovra ya normaliza (`provider_diagnostic`, `executable`) y de los patrones de las CLIs.
/// `None` con un límite de uso agotado: se cuenta como `quota_exhausted`, no es un fallo de la CLI.
fn classify_turn_error(error: Option<&str>) -> Option<AnalyticsError> {
    let detail = error.unwrap_or_default();
    if is_quota_error_text(detail) { return None; }
    let lower = detail.to_lowercase();
    let has = |patterns: &[&str]| patterns.iter().any(|p| lower.contains(p));
    Some(if has(&["no se encontró la cli", "program not found", "command not found", "enoent"]) {
        AnalyticsError::CliNotFound
    } else if has(&["la sesión del proveedor", "not logged in", "unauthorized", "authentication", "invalid api key", "login required", "/login"]) {
        AnalyticsError::CliAuthError
    } else if has(&["timed out", "timeout", "tardó demasiado", "sin respuesta"]) {
        AnalyticsError::StreamTimeout
    } else {
        AnalyticsError::CliNonzeroExit
    })
}

/// Proveedores con adaptador (ver `crate::provider`): Claude Code, Codex y Google (Antigravity CLI).
pub const AGENTS: [&str; 3] = crate::provider::RUNNABLE_IDS;

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendRequest {
    pub conversation_id: String,
    pub agent: String,
    pub model: String,
    pub effort: Option<String>,
    pub text: String,
    #[serde(default)]
    pub attachments: Vec<String>,
    /// Velocidad elegida antes del envío: `None` si el modelo no ofrece niveles de servicio,
    /// `"default"` para la estándar o el identificador del modo rápido que publica el proveedor.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<String>,
    /// Permisos elegidos en el compositor para este mensaje. `None` (encargos anteriores a la 1.0.9)
    /// usa los ajustes globales en el momento de ejecutar.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permissions: Option<Permissions>,
    /// Encargo especial de Duovra (1.0.11): `memorySummary` o `memoryCompact`. Siempre explícito, en
    /// solo lectura y fuera de la cola; su respuesta se revisa antes de tocar la memoria compartida.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub purpose: Option<String>,
    /// Modo de trabajo (1.0.11, fase 4): `build` (predeterminado) o `plan`. Es independiente de los
    /// permisos: planificar nunca eleva permisos y construir no cambia los elegidos.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_mode: Option<String>,
    /// Turno que implementa un plan aprobado por el usuario (identificador de la interacción). Nunca
    /// se encola: lo inicia la propia aprobación.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approved_plan: Option<String>,
    /// Revisión de código nativa (1.0.11, fase 5). Solo Codex (`review/start`): destino con la forma
    /// de `ReviewTarget` del App Server. El texto del mensaje es la etiqueta que guarda el historial.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review: Option<Value>,
    /// Comando rápido del proveedor elegido en el menú «/» (1.0.11, fase 5). Solo Claude Code: el texto
    /// se envía tal cual (empieza por «/») y sin el bloque de contexto compartido, que impediría a la CLI
    /// reconocerlo. El contexto pendiente viaja en el siguiente mensaje normal.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub provider_command: bool,
    /// Interna (nunca llega desde la interfaz): «Interrumpir y continuar» envía por delante de una cola
    /// en pausa con encargos pendientes. Las pausas de revisión (reinicio, almacenamiento, intervención)
    /// siguen bloqueando el envío.
    #[serde(skip)]
    pub ahead_of_queue: bool,
    /// Interna: respuesta que se cortó para enviar este mensaje. Redirigir es una decisión explícita, así que
    /// su encargo de la cola se da por cerrado y se levanta la pausa que dejó ese mismo corte.
    #[serde(skip)]
    pub interrupted: Option<String>,
}

/// Destinos de `review/start` que admite el esquema de Codex 0.172.0.
pub const REVIEW_TARGETS: [&str; 4] = ["uncommittedChanges", "baseBranch", "commit", "custom"];

/// Modos de trabajo del compositor (1.0.11, fase 4).
pub const WORK_MODES: [&str; 2] = ["build", "plan"];

pub const PURPOSES: [&str; 2] = ["memorySummary", "memoryCompact"];

/// Modos de permisos que admite `claude --permission-mode` (Claude Code 2.1.325).
pub const CLAUDE_PERMISSION_MODES: [&str; 6] = ["manual", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"];
/// `SandboxMode` del protocolo app-server de Codex (0.169).
pub const CODEX_SANDBOXES: [&str; 3] = ["read-only", "workspace-write", "danger-full-access"];
/// `AskForApproval` simple del protocolo app-server de Codex (la variante `granular` no se expone).
pub const CODEX_APPROVALS: [&str; 3] = ["untrusted", "on-request", "never"];

/// Permisos de un turno. Claude solo usa `mode`; Codex, `sandbox` y `approval` por separado.
#[derive(Debug, Clone, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Permissions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sandbox: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval: Option<String>,
}

impl Permissions {
    /// Rechaza valores desconocidos y la mezcla de opciones de un proveedor con el otro.
    pub fn validate(&self, agent: &str) -> Result<()> {
        let check = |value: &Option<String>, allowed: &[&str], what: &str| match value {
            Some(v) if !allowed.contains(&v.as_str()) => Err(anyhow!("{what} no admitido: {v}")),
            _ => Ok(()),
        };
        match agent {
            "claude" => {
                if self.sandbox.is_some() || self.approval.is_some() {
                    bail!("Claude Code no usa sandbox ni política de aprobación de Codex.");
                }
                check(&self.mode, &CLAUDE_PERMISSION_MODES, "Modo de permisos de Claude Code")
            }
            "codex" => {
                if self.mode.is_some() {
                    bail!("Codex no usa los modos de permisos de Claude Code.");
                }
                check(&self.sandbox, &CODEX_SANDBOXES, "Sandbox de Codex")?;
                check(&self.approval, &CODEX_APPROVALS, "Política de aprobación de Codex")
            }
            "google" => {
                if self.sandbox.is_some() || self.approval.is_some() {
                    bail!("Google no usa sandbox ni política de aprobación de Codex.");
                }
                check(&self.mode, &google::GOOGLE_PERMISSION_MODES, "Perfil de permisos de Google")
            }
            other => crate::provider::Provider::runnable(other).map(|_| ()),
        }
    }
}

impl SendRequest {
    fn validate(&self) -> Result<()> {
        crate::provider::Provider::runnable(&self.agent)?;
        if self.text.trim().is_empty() && self.attachments.is_empty() {
            return Err(anyhow!("El mensaje está vacío"));
        }
        if self.model.trim().is_empty() {
            return Err(anyhow!("Selecciona un modelo antes de enviar"));
        }
        if let Some(permissions) = &self.permissions {
            permissions.validate(&self.agent)?;
        }
        if self.purpose.as_deref().is_some_and(|p| !PURPOSES.contains(&p)) {
            return Err(anyhow!("Encargo de Duovra no admitido."));
        }
        if self.work_mode.as_deref().is_some_and(|m| !WORK_MODES.contains(&m)) {
            return Err(anyhow!("Modo de trabajo no admitido."));
        }
        if self.plans() && (self.purpose.is_some() || self.approved_plan.is_some()) {
            return Err(anyhow!("Este encargo no se puede enviar en modo Planificar."));
        }
        if let Some(target) = &self.review {
            if self.agent != "codex" {
                bail!("La revisión nativa solo está disponible con Codex.");
            }
            let kind = target["type"].as_str().unwrap_or_default();
            if !REVIEW_TARGETS.contains(&kind) {
                bail!("Destino de revisión no admitido.");
            }
            let field = match kind { "baseBranch" => Some("branch"), "commit" => Some("sha"), "custom" => Some("instructions"), _ => None };
            if field.is_some_and(|f| target[f].as_str().is_none_or(|v| v.trim().is_empty())) {
                bail!("Completa el destino de la revisión.");
            }
            if !self.attachments.is_empty() || self.purpose.is_some() || self.approved_plan.is_some() || self.provider_command {
                bail!("La revisión no admite adjuntos ni otros encargos.");
            }
        }
        if self.provider_command {
            if self.agent != "claude" {
                bail!("Codex no publica comandos rápidos: Duovra usa sus métodos oficiales.");
            }
            if !self.text.trim_start().starts_with('/') || !self.attachments.is_empty() || self.purpose.is_some() || self.approved_plan.is_some() {
                bail!("Comando del proveedor no válido.");
            }
        }
        Ok(())
    }

    /// El turno se envía en modo Planificar.
    pub fn plans(&self) -> bool {
        self.work_mode.as_deref() == Some("plan")
    }

    /// Los encargos de memoria se envían directamente: nunca entran en la cola.
    pub fn direct_only(&self) -> Result<()> {
        if self.purpose.is_some() {
            return Err(anyhow!("Los resúmenes de memoria no se pueden encolar. Espera a que termine la ejecución actual."));
        }
        if self.approved_plan.is_some() {
            return Err(anyhow!("La implementación de un plan se inicia desde su tarjeta, no desde la cola."));
        }
        if self.review.is_some() {
            return Err(anyhow!("La revisión se inicia cuando termine la ejecución actual: no se encola."));
        }
        if self.provider_command {
            return Err(anyhow!("Los comandos del proveedor no se encolan: envíalos cuando termine la ejecución actual."));
        }
        Ok(())
    }

    /// Permisos restrictivos para los encargos de memoria: el agente no debe ejecutar ni modificar nada.
    /// Codex: sandbox de solo lectura sin aprobaciones. Claude Code: modo `manual`, en el que cualquier
    /// herramienta que modifique algo pide aprobación en Duovra. No se usa el modo plan: con
    /// `"model": "opusplan"` en la configuración del usuario, Claude Code cambia el modelo elegido.
    fn read_only_for_purpose(&mut self) {
        if self.purpose.is_none() { return; }
        self.permissions = Some(match self.agent.as_str() {
            "claude" => Permissions { mode: Some("manual".into()), ..Default::default() },
            // Solo lectura de Google: reglas `deny` para escritura, comandos, MCP y URLs.
            "google" => Permissions { mode: Some("readOnly".into()), ..Default::default() },
            _ => Permissions { sandbox: Some("read-only".into()), approval: Some("never".into()), ..Default::default() },
        });
    }
}

/// Estado acumulado de una ejecución: la cronología que verá la interfaz y que se guarda.
#[derive(Default)]
pub struct RunState {
    pub items: Vec<Value>,
    index: HashMap<String, usize>,
    pub usage: Value,
    pub session_id: Option<String>,
    pub error: Option<String>,
    pub resolved_model: Option<String>,
    codex_usage: insights::CodexUsage,
    declined_claude_tools: HashSet<String>,
    last_flush: Option<Instant>,
    dirty_progress: bool,
    change_sequence: u64,
    /// Último evento del proveedor (ms).
    pub last_activity_ms: i64,
}

/// La salida en vivo se limita a su final; el resultado completo llega al terminar el comando.
fn live_tail(output: &str) -> &str {
    if output.len() <= 200_000 { return output; }
    let cut = output.len() - 150_000;
    &output[(cut..output.len()).find(|&i| output.is_char_boundary(i)).unwrap_or(output.len())..]
}

impl RunState {
    /// Inserta o actualiza un elemento por `id`. Los campos nuevos sustituyen a los anteriores;
    /// los ausentes se conservan (por ejemplo, la salida acumulada por deltas).
    pub fn upsert(&mut self, item: Value) -> Value {
        self.dirty_progress = true;
        let id = item.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
        if let Some(&i) = self.index.get(&id) {
            if let (Some(dst), Some(src)) = (self.items[i].as_object_mut(), item.as_object()) {
                for (k, v) in src {
                    if v.is_null() && dst.get(k).is_some_and(|x| !x.is_null()) {
                        continue;
                    }
                    if k == "input" && v.is_object() {
                        if let (Some(dst_in), Some(src_in)) = (dst.get_mut("input").and_then(Value::as_object_mut), v.as_object()) {
                            for (ik, iv) in src_in {
                                if !iv.is_null() || !dst_in.contains_key(ik) {
                                    dst_in.insert(ik.clone(), iv.clone());
                                }
                            }
                            continue;
                        }
                    }
                    if k == "changes" && v.as_array().is_some_and(|arr| arr.is_empty() || arr.iter().all(|c| c.get("path").and_then(Value::as_str).unwrap_or("").is_empty()))
                        && dst.get("changes").and_then(Value::as_array).is_some_and(|arr| arr.iter().any(|c| !c.get("path").and_then(Value::as_str).unwrap_or("").is_empty()))
                    {
                        continue;
                    }
                    if k == "text" && v.as_str().is_some_and(|s| s.is_empty())
                        && dst.get("text").and_then(Value::as_str).is_some_and(|s| !s.is_empty())
                    {
                        continue;
                    }
                    if k == "command" && v.as_str().is_some_and(|s| s.is_empty() || s == "run_command")
                        && dst.get("command").and_then(Value::as_str).is_some_and(|s| !s.is_empty() && s != "run_command")
                    {
                        continue;
                    }
                    dst.insert(k.clone(), v.clone());
                }
            }
            self.items[i].clone()
        } else {
            self.index.insert(id, self.items.len());
            self.items.push(item.clone());
            item
        }
    }

    pub fn get(&self, id: &str) -> Option<&Value> {
        self.index.get(id).map(|&i| &self.items[i])
    }

    /// Añade texto a un elemento (`text` o `reasoning`), creándolo si no existe.
    pub fn append_text(&mut self, id: &str, kind: &str, delta: &str) {
        self.dirty_progress = true;
        if !self.index.contains_key(id) {
            self.upsert(json!({ "id": id, "kind": kind, "status": "running", "text": "" }));
        }
        let i = self.index[id];
        if let Some(obj) = self.items[i].as_object_mut() {
            match obj.get_mut("text") {
                Some(Value::String(text)) => text.push_str(delta),
                _ => { obj.insert("text".into(), json!(delta)); }
            }
        }
    }

    pub fn append_output(&mut self, id: &str, delta: &str) {
        if let Some(&i) = self.index.get(id) {
            self.dirty_progress = true;
            if let Some(obj) = self.items[i].as_object_mut() {
                let Some(Value::String(output)) = obj.get_mut("output") else {
                    obj.insert("output".into(), json!(live_tail(delta)));
                    return;
                };
                output.push_str(delta);
                let keep = live_tail(output).len();
                output.drain(..output.len() - keep);
            }
        }
    }

    /// Texto final visible del asistente: los bloques de texto en orden.
    pub fn content(&self) -> String {
        self.items
            .iter()
            .filter(|i| i.get("kind").and_then(Value::as_str) == Some("text"))
            .filter_map(|i| i.get("text").and_then(Value::as_str))
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n")
    }

    /// Cierra los elementos que quedaron abiertos al terminar la ejecución.
    fn close_open_items(&mut self, status: &str) {
        for it in self.items.iter_mut() {
            if it.get("status").and_then(Value::as_str) == Some("running") {
                let next = if status == "done" { "completed" } else { "interrupted" };
                it["status"] = Value::String(next.into());
            }
        }
    }
}

pub enum Control {
    None,
    Codex {
        server: Arc<codex::CodexServer>,
        thread_id: String,
        turn_id: Option<String>,
    },
    Claude {
        stdin: UnboundedSender<String>,
        kill: Option<tokio::sync::oneshot::Sender<()>>,
    },
    /// Antigravity CLI: sin interrupción por protocolo verificada en inferencia; se termina el árbol.
    Google {
        kill: Option<tokio::sync::oneshot::Sender<()>>,
    },
}

pub struct Run {
    pub id: String,
    pub conversation_id: String,
    pub message_id: String,
    pub agent: String,
    pub model: String,
    pub effort: Option<String>,
    pub account_id: Option<String>,
    pub config_dir: Option<String>,
    pub queue_entry: Option<String>,
    pub resolved_request_model: Option<String>,
    pub effective_effort: Option<String>,
    /// Velocidad pedida para este turno (ver `SendRequest::speed`).
    pub speed: Option<String>,
    /// Permisos de este turno (ver `SendRequest::permissions`).
    pub permissions: Option<Permissions>,
    /// El turno se envió en modo Planificar (fase 4).
    pub plan_mode: bool,
    /// Revisión nativa de Codex (fase 5): destino de `review/start`.
    pub review: Option<Value>,
    /// Comando del proveedor enviado tal cual (fase 5): texto exacto, sin contexto compartido.
    pub raw_prompt: Option<String>,
    pub state: Mutex<RunState>,
    /// Entrega del contexto compartido de este turno (preparado, enviado, confirmado).
    pub delivery: Mutex<shared_context::DeliveryTrack>,
    pub control: Mutex<Control>,
    pub cancel_requested: AtomicBool,
    approval_io: tokio::sync::Mutex<()>,
    finished: AtomicBool,
    persistence_pending: AtomicBool,
    ready: AtomicBool,
    steerable: AtomicBool,
    quota_exhausted: AtomicBool,
    /// Compactaciones nativas observadas durante este turno (1.0.30). Cada una abre una época nueva
    /// del medidor de contexto: su primera lectura puede ser menor que la anterior.
    compaction_epoch: AtomicU32,
    /// Carpetas y perfil si el turno es de un bot (ver `crate::bots`). `None` en el Chat.
    pub bot: Option<crate::bots::Launch>,
    pub started_at: Instant,
}

impl Run {
    pub fn is_finished(&self) -> bool {
        self.finished.load(Ordering::SeqCst)
    }

    pub fn live_items(&self) -> Vec<Value> {
        self.state.lock().items.clone()
    }
}

#[derive(Clone)]
pub enum PendingApproval {
    Codex {
        run_id: String,
        server: Arc<codex::CodexServer>,
        rpc_id: Value,
        method: String,
        params: Value,
    },
    Claude {
        run_id: String,
        stdin: UnboundedSender<String>,
        request_id: String,
        tool_use_id: Option<String>,
        input: Value,
        suggestions: Value,
        /// Clave de esta solicitud en la sesión de Claude (ver `Studio::session_grant_key`).
        grant: Option<String>,
    },
    /// 1.0.30: operación que bloqueó la política del turno de Antigravity CLI. La decisión vuelve al
    /// adaptador, que reanuda la conversación con la puerta abierta o cierra el turno con un aviso.
    Google {
        run_id: String,
        reply: UnboundedSender<String>,
        /// Clave de la puerta en esta sesión (sin ella no se ofrece «en esta sesión»).
        grant: Option<String>,
    },
}

impl PendingApproval {
    fn run_id(&self) -> &str {
        match self {
            PendingApproval::Codex { run_id, .. } | PendingApproval::Claude { run_id, .. } | PendingApproval::Google { run_id, .. } => run_id,
        }
    }

    fn allows(&self, decision: &str) -> bool {
        match self {
            Self::Codex { params, .. } => codex::approval_options(params).contains(&decision),
            Self::Claude { suggestions, .. } => match decision {
                "accept" | "decline" => true,
                "acceptForSession" => suggestions.as_array().is_some_and(|items| !items.is_empty()),
                _ => false,
            },
            Self::Google { grant, .. } => match decision {
                "accept" | "decline" => true,
                "acceptForSession" => grant.is_some(),
                _ => false,
            },
        }
    }
}

pub struct Studio {
    pub app: AppHandle,
    pub db: Arc<Db>,
    runs: Mutex<HashMap<String, Arc<Run>>>,
    conv_runs: Mutex<HashMap<String, String>>,
    approvals: Mutex<HashMap<String, PendingApproval>>,
    /// Solicitudes exactas que el usuario aprobó «en esta sesión» (1.0.14, incidencia 18), por sesión de
    /// Claude Code. La CLI vuelve a preguntar por el mismo comando cuando la regla que sugiere no lo cubre
    /// (p. ej. con redirecciones); Duovra no repite la pregunta. Solo en memoria: no sobrevive al cierre.
    session_grants: Mutex<HashSet<String>>,
    /// Planes y preguntas cuya solicitud nativa sigue abierta (fase 4): interacción → canal de respuesta.
    pub(crate) live: Mutex<HashMap<String, interact::Live>>,
    installing_update: Mutex<bool>,
    lifecycle: Mutex<()>,
    workspace_mutations: Mutex<HashSet<String>>,
    preparing: Mutex<HashSet<String>>,
    capturing: Mutex<HashSet<String>>,
    steering: Mutex<HashSet<String>>,
    shutting_down: AtomicBool,
    pub codex: tokio::sync::Mutex<HashMap<(PathBuf, Option<String>), Arc<codex::CodexServer>>>,
    pub registry: capabilities::Registry,
    pub(crate) claude_quota: claude_quota::Probe,
    /// Compactaciones nativas en curso por conversación, con propietario único.
    compactions: Mutex<HashMap<String, shared_context::CompactionOwner>>,
    pub(crate) bots: crate::bots::State,
}

pub(crate) struct WorkspaceMutation<'a> {
    studio: &'a Studio,
    project: String,
}

impl Drop for WorkspaceMutation<'_> {
    fn drop(&mut self) {
        self.studio.workspace_mutations.lock().remove(&self.project);
    }
}

/// JSON conserva los límites de cada campo, incluso si un identificador contiene separadores.
fn grant_key(scope: &Value, session: &str, tool: &str, input: &Value) -> String {
    json!([scope, session, tool, input]).to_string()
}

/// Timeout estricto por proveedor para consultas de cuota en paralelo.
/// Límite estricto por proveedor (1.0.21): por debajo del de la interfaz (5 s), de modo que el backend
/// termina y limpia su propio subproceso antes de que la vista dé la lectura por perdida.
pub const QUOTA_TIMEOUT: Duration = Duration::from_millis(4500);
/// Una lectura automática más reciente que esto se reutiliza sin arrancar otro subproceso de la CLI:
/// el planificador de la interfaz puede pedir varias seguidas (fin de turno + foco + sondeo).
pub const QUOTA_FRESH_MS: i64 = 10_000;

/// `true` si `received_at` (ms) es una lectura válida de hace menos de `QUOTA_FRESH_MS`.
pub(crate) fn quota_reading_is_recent(received_at: Option<i64>, now_ms: i64) -> bool {
    received_at.is_some_and(|at| at <= now_ms && now_ms - at < QUOTA_FRESH_MS)
}

/// Ejecuta en paralelo hasta tres consultas de cuota acotadas por `timeout`, de modo que
/// un proveedor lento o colgado nunca bloquee a los demás.
pub async fn refresh_providers_parallel<F1, F2, F3, T>(
    timeout: Duration,
    claude: F1,
    codex: F2,
    google: F3,
) -> (Result<T>, Result<T>, Result<T>)
where
    F1: std::future::Future<Output = Result<T>>,
    F2: std::future::Future<Output = Result<T>>,
    F3: std::future::Future<Output = Result<T>>,
{
    async fn bounded<F, T>(timeout: Duration, fut: F) -> Result<T>
    where
        F: std::future::Future<Output = Result<T>>,
    {
        match tokio::time::timeout(timeout, fut).await {
            Ok(res) => res,
            Err(_) => Err(anyhow!("Tiempo de espera agotado al consultar la cuota")),
        }
    }
    tokio::join!(bounded(timeout, claude), bounded(timeout, codex), bounded(timeout, google))
}

impl Studio {
    /// Stale-while-revalidate: devuelve de inmediato las últimas cuotas cacheadas en SQLite y
    /// refresca todos los proveedores en paralelo en segundo plano con timeout de `QUOTA_TIMEOUT`.
    pub fn quota_refresh_all(
        self: &Arc<Self>,
        manual: bool,
        codex_account_id: Option<String>,
        codex_config_dir: Option<String>,
    ) -> Value {
        let cached_claude = self.db.get_setting("quota.claude").unwrap_or(Value::Null);
        let cached_google = self.db.get_setting("quota.google").unwrap_or(Value::Null);
        let codex_key = codex_config_dir.as_deref().unwrap_or("default");
        let cached_codex = self
            .db
            .get_setting("quota.codex")
            .and_then(|map| map.get(codex_key).and_then(|entry| entry.get("data")).cloned())
            .unwrap_or(Value::Null);

        let studio = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let s_claude = Arc::clone(&studio);
            let s_codex = Arc::clone(&studio);
            let s_google = Arc::clone(&studio);
            tauri::async_runtime::spawn(async move { let _ = google::quota_refresh(&s_google, manual).await; });
            let codex_cfg = codex_config_dir.clone();
            let (_c, codex_res, _g) = refresh_providers_parallel(
                QUOTA_TIMEOUT,
                async move { claude_quota::refresh(s_claude, manual).await },
                async move { codex::rate_limits(&s_codex, codex_cfg).await },
                // Google tiene su propio límite (20 s) y single-flight: va aparte (ver `google::quota_refresh`).
                async { Ok(Value::Null) },
            )
            .await;
            if let Ok(data) = codex_res {
                studio.emit(json!({
                    "type": "rateLimits",
                    "agent": "codex",
                    "accountId": codex_account_id,
                    "data": data,
                }));
            }
        });

        json!({
            "cached": {
                "claude": cached_claude,
                "codex": cached_codex,
                "google": cached_google,
            },
            "refreshing": true,
        })
    }

    pub fn new(app: AppHandle, db: Arc<Db>) -> Arc<Self> {
        let bots = crate::bots::State::load(&db);
        Arc::new(Studio {
            app,
            db,
            bots,
            runs: Mutex::new(HashMap::new()),
            conv_runs: Mutex::new(HashMap::new()),
            approvals: Mutex::new(HashMap::new()),
            session_grants: Mutex::new(HashSet::new()),
            live: Mutex::new(HashMap::new()),
            installing_update: Mutex::new(false),
            lifecycle: Mutex::new(()),
            workspace_mutations: Mutex::new(HashSet::new()),
            preparing: Mutex::new(HashSet::new()),
            capturing: Mutex::new(HashSet::new()),
            steering: Mutex::new(HashSet::new()),
            shutting_down: AtomicBool::new(false),
            codex: tokio::sync::Mutex::new(HashMap::new()),
            registry: capabilities::Registry::default(),
            claude_quota: claude_quota::Probe::default(),
            compactions: Mutex::new(HashMap::new()),
        })
    }

    pub fn emit(&self, payload: Value) {
        // Único emisor de eventos de ejecución: los de un bot van por su canal y el Chat no los recibe.
        let channel = if self.bots.claims(self, &payload) { "bot-event" } else { "run-event" };
        let _ = self.app.emit(channel, payload);
    }

    pub(crate) fn analytics(&self, event: AnalyticsEvent) {
        if let Some(analytics) = self.app.try_state::<crate::telemetry::Telemetry>() {
            analytics.record(event);
        }
    }
    pub(crate) fn note_quota_exhausted(&self, run: &Run) {
        if !run.quota_exhausted.swap(true, Ordering::SeqCst) {
            self.analytics(AnalyticsEvent::Feature { feature: AnalyticsFeature::QuotaExhausted });
        }
    }
    pub(crate) fn analytics_agent(&self, child:&tokio::process::Child) {
        if let Some(analytics)=self.app.try_state::<crate::telemetry::Telemetry>() {
            analytics.register_agent(child);
        }
    }

    pub fn run(&self, run_id: &str) -> Option<Arc<Run>> {
        self.runs.lock().get(run_id).cloned()
    }

    /// Ejecución en curso de una conversación.
    pub(crate) fn run_in(&self, conversation_id: &str) -> Option<String> {
        self.conv_runs.lock().get(conversation_id).cloned()
    }

    pub(crate) fn closing(&self) -> bool {
        self.shutting_down.load(Ordering::SeqCst)
    }

    /// Turno de un bot: las mismas comprobaciones que un envío del Chat, con la cuenta ya decidida.
    pub(crate) fn start_bot_turn(self: &Arc<Self>, req: SendRequest, target: queue::ProviderTarget) -> Result<Value> {
        let _gate = self.lifecycle.lock();
        if !self.conversation_free(&req.conversation_id)? {
            return Err(anyhow!("El bot todavía está terminando el turno anterior. Vuelve a intentarlo en unos segundos."));
        }
        self.start_run_for(req, None, None, target)?.ok_or_else(|| anyhow!("No se pudo iniciar el turno del bot."))
    }

    pub fn has_active_run_for(&self, agent: &str) -> bool {
        self.runs.lock().values().any(|r| r.agent == agent)
    }

    pub fn active_runs(&self) -> Vec<Value> {
        self.runs
            .lock()
            .values()
            .filter(|r| r.bot.is_none())
            .map(|r| {
                let st = r.state.lock();
                json!({
                    "runId": r.id, "conversationId": r.conversation_id, "messageId": r.message_id,
                    "agent": r.agent, "model": r.model, "items": st.items,
                    "ready": r.ready.load(Ordering::SeqCst), "steerable": r.steerable.load(Ordering::SeqCst),
                    "persistencePending": r.persistence_pending.load(Ordering::SeqCst),
                })
            })
            .collect()
    }

    // ---------- Cuentas y ejecutables ----------

    pub fn executable(&self, agent: &str) -> Result<PathBuf> {
        crate::detect::resolve_executable(agent, self.db.get_setting_str(&format!("agents.{agent}.path")))
            .ok_or_else(|| anyhow!("No se encontró la CLI de {}. Revisa Ajustes → Agentes.", context::agent_label(agent)))
    }

    pub fn setting_str(&self, key: &str, default: &str) -> String {
        self.db.get_setting_str(key).unwrap_or_else(|| default.to_string())
    }

    /// Permiso efectivo de un turno: el elegido en el mensaje o, si no lo trae, el ajuste global.
    pub fn permission(&self, chosen: Option<&String>, key: &str, default: &str) -> String {
        chosen.cloned().unwrap_or_else(|| self.setting_str(key, default))
    }

    // Las preferencias globales solo se consultan al aceptar un encargo. Una
    // respuesta tardía, un plan o la cola no deben heredar un permiso posterior.
    fn freeze_permissions(&self, request: &mut SendRequest) -> Result<()> {
        request.validate()?;
        let chosen = request.permissions.as_ref().cloned().unwrap_or_default();
        let effective = match Provider::runnable(&request.agent)? {
            Provider::Claude => Permissions { mode: Some(self.permission(chosen.mode.as_ref(), "claude.permissionMode", "manual")), ..Default::default() },
            Provider::Codex => Permissions {
                sandbox: Some(self.permission(chosen.sandbox.as_ref(), "codex.sandbox", "workspace-write")),
                approval: Some(self.permission(chosen.approval.as_ref(), "codex.approvalPolicy", "on-request")),
                ..Default::default()
            },
            Provider::Google => Permissions { mode: Some(self.permission(chosen.mode.as_ref(), "google.permissionMode", google::GOOGLE_DEFAULT_PERMISSION)), ..Default::default() },
        };
        effective.validate(&request.agent)?;
        request.permissions = Some(effective);
        Ok(())
    }

    pub fn setting_bool(&self, key: &str, default: bool) -> bool {
        self.db.get_setting(key).and_then(|v| v.as_bool()).unwrap_or(default)
    }

    // ---------- Envío ----------

    pub fn when_idle_for_update<T>(&self, action: impl FnOnce() -> T) -> Result<T> {
        self.when_idle_for("instalar", action)
    }

    /// Ejecuta `action` solo si no hay agentes trabajando; durante la acción no se aceptan envíos.
    pub fn when_idle_for<T>(&self, purpose: &str, action: impl FnOnce() -> T) -> Result<T> {
        let gate = self.lifecycle.lock();
        let mut installing = self.installing_update.lock();
        if *installing || !self.runs.lock().is_empty() || !self.preparing.lock().is_empty() || !self.capturing.lock().is_empty() || !self.steering.lock().is_empty() || !self.compactions.lock().is_empty() || !self.workspace_mutations.lock().is_empty() || self.shutting_down.load(Ordering::SeqCst) {
            return Err(anyhow!("Espera a que los agentes terminen o detén sus tareas antes de {purpose}."));
        }
        *installing = true;
        drop(installing);
        drop(gate);
        let result = action();
        *self.installing_update.lock() = false;
        Ok(result)
    }

    /// Editar y reenviar (1.0.23): descarta el mensaje y lo posterior bajo el bloqueo de ciclo de vida,
    /// así ningún envío, intervención o compactación de esta conversación empieza a la vez.
    pub fn truncate_for_edit(&self, conversation_id: &str, message_id: &str) -> Result<usize> {
        let _gate = self.lifecycle.lock();
        if self.conv_runs.lock().contains_key(conversation_id) || self.preparing.lock().contains(conversation_id)
            || self.steering.lock().contains(conversation_id) || self.compacting(conversation_id) {
            return Err(anyhow!("Espera a que termine la ejecución de esta conversación antes de editar un mensaje."));
        }
        self.db.truncate_for_edit(conversation_id, message_id)
    }

    // La reserva sobrevive a las consultas Git asíncronas; no se mantiene un mutex
    // durante un await. Es por proyecto porque todos sus worktrees comparten Git.
    pub(crate) fn reserve_workspace_mutation(&self, project: &str) -> Result<WorkspaceMutation<'_>> {
        let _gate = self.lifecycle.lock();
        self.ensure_workspace_available(project)?;
        let busy = self.db.list_conversations()?.iter().filter(|c| c.project_id == project).any(|c| {
            self.conv_runs.lock().contains_key(&c.id) || self.preparing.lock().contains(&c.id)
                || self.steering.lock().contains(&c.id) || self.compacting(&c.id)
        });
        if busy || !self.capturing.lock().is_empty() {
            return Err(anyhow!("Espera a que terminen las ejecuciones y operaciones pendientes antes de modificar el espacio."));
        }
        self.workspace_mutations.lock().insert(project.to_owned());
        Ok(WorkspaceMutation { studio: self, project: project.to_owned() })
    }

    // Llamar bajo lifecycle antes de registrar un envío o una operación asíncrona.
    fn ensure_workspace_available(&self, project: &str) -> Result<()> {
        if *self.installing_update.lock() || self.shutting_down.load(Ordering::SeqCst) || self.workspace_mutations.lock().contains(project) {
            return Err(anyhow!("El espacio está ocupado por una operación de mantenimiento."));
        }
        Ok(())
    }

    pub fn send(self: &Arc<Self>, mut req: SendRequest) -> Result<Value> {
        req.read_only_for_purpose();
        let _gate = self.lifecycle.lock();
        self.start_run(req, None, None)?.ok_or_else(|| anyhow!("No se pudo iniciar el mensaje."))
    }

    // El propietario del ciclo de vida mantiene lifecycle hasta registrar y anunciar el Run.
    fn start_run(
        self: &Arc<Self>, req: SendRequest, head: Option<&crate::db::queue::QueueEntry>,
        codex_server: Option<Arc<codex::CodexServer>>,
    ) -> Result<Option<Value>> {
        let target = match head {
            Some(entry) => entry.input.target.clone(),
            None => self.active_provider_target(&req.agent)?,
        };
        self.start_run_for(req, head, codex_server, target)
    }

    fn start_run_for(
        self: &Arc<Self>, req: SendRequest, head: Option<&crate::db::queue::QueueEntry>,
        codex_server: Option<Arc<codex::CodexServer>>, target: queue::ProviderTarget,
    ) -> Result<Option<Value>> {
        self.start_run_with_resume_policy(req, head, codex_server, target, false)
    }

    fn start_run_with_resume_policy(
        self: &Arc<Self>, mut req: SendRequest, head: Option<&crate::db::queue::QueueEntry>,
        codex_server: Option<Arc<codex::CodexServer>>, target: queue::ProviderTarget, resume_only: bool,
    ) -> Result<Option<Value>> {
        if *self.installing_update.lock() || self.shutting_down.load(Ordering::SeqCst) {
            return Err(anyhow!("La aplicación está cerrándose o iniciando el instalador de la actualización."));
        }
        self.claude_quota.invalidate();
        self.freeze_permissions(&mut req)?;
        if self.conv_runs.lock().contains_key(&req.conversation_id) || self.steering.lock().contains(&req.conversation_id) {
            return Err(anyhow!("Ya hay un agente trabajando en esta conversación. Espera a que termine o detenlo."));
        }
        if self.compacting(&req.conversation_id) {
            return Err(anyhow!("Hay una compactación de contexto en curso en esta conversación. Espera a que termine."));
        }
        if req.purpose.is_some() && head.is_some() {
            return Err(anyhow!("Los resúmenes de memoria no se pueden encolar. Espera a que termine la ejecución actual."));
        }
        let conv = self.db.get_conversation(&req.conversation_id)?;
        self.ensure_workspace_available(&conv.project_id)?;
        let project = self.db.get_project(&conv.project_id)?;
        if head.is_some_and(|entry| entry.project_id != project.id) {
            return Err(anyhow!("El proyecto de este encargo cambió."));
        }
        // Directorio de la conversación: el principal o su worktree (nunca otro por error).
        let mut root = self.db.conversation_root(&conv.id)?;
        let mut cwd = PathBuf::from(&root);
        if !cwd.is_dir() {
            return Err(anyhow!("La carpeta del proyecto no existe: {}", root));
        }
        let mut history = self.db.list_messages(&conv.id)?;
        let bot = crate::bots::launch(self, &conv.id, &req.agent)?;
        if let Some(bot) = &bot {
            history.retain(|m| m.seq > bot.context_from_seq);
            // En un encargo de equipo con carpeta compartida (`run_dir`), los especialistas
            // trabajan directamente en `run_dir` sin contaminar `bots/<id>/work/`.
            if bot.assistant.is_none() && !bot.work_dir.is_empty() && bot.work_dir != root {
                let run_cwd = PathBuf::from(&bot.work_dir);
                if !run_cwd.is_dir() {
                    return Err(anyhow!("La carpeta del encargo no existe: {}", bot.work_dir));
                }
                root = bot.work_dir.clone();
                cwd = run_cwd;
            }
        }
        // Revalidar el perfil congelado antes de registrar la ejecución, sin releer la selección activa.
        let current = self.provider_target(&req.agent, target.account_id.as_deref())?;
        if current.config_dir != target.config_dir {
            return Err(anyhow!("Cambió la configuración de la cuenta seleccionada."));
        }
        let (account_id, config_dir) = (target.account_id, target.config_dir);
        let stored = self.db.get_provider_session(&conv.id, &req.agent)?;
        let session = isolated_provider_session(stored.clone(), &req.agent, account_id.as_deref());
        // Bifurcación o importación pendiente (fase 3): la conversación aún no tiene sesión propia de este
        // agente y su origen permite bifurcar la sesión nativa de la que procede, con la misma cuenta.
        let fork = if stored.is_none() { pending_fork(&conv.origin["native"][&req.agent], account_id.as_deref()) } else { None };
        if stored.is_none() && fork.is_none() && conv.origin["native"][&req.agent]["state"] == "pending" {
            // Otra cuenta: nunca se cambia de cuenta para bifurcar; se reconstruye el contexto.
            let _ = self.db.resolve_native_origin(&conv.id, &req.agent, "rebuilt", None, Some("otherAccount"));
        }
        // Para preparar el contexto, la sesión bifurcada ya contiene lo confirmado hasta su punto de corte.
        let plan_session = session.clone().or_else(|| fork.as_ref().map(|f| crate::db::ProviderSession {
            conversation_id: conv.id.clone(), agent: req.agent.clone(), session_id: f.session_id.clone(), last_seq: f.last_seq,
            account_id: account_id.clone(), uncertain_seq: None, native_context: json!({}),
        }));

        let attachments = match head {
            Some(entry) => entry.input.attachments.clone(),
            None => resolve_attachments(&req, &root)?,
        };
        let mut user_text = with_attachment_note(&req.text, &attachments);
        // Implementación de un plan aprobado (fase 4): la versión exacta viaja con el turno cuando la
        // sesión que lo recibe no es la que lo propuso (otro agente o una sesión reconstruida).
        let approved = match &req.approved_plan {
            Some(id) => Some(self.db.approved_plan(&conv.id, id)?),
            None => None,
        };
        // DUO-AUD-0019: una sesión nueva (si la reanudación falla) nunca conoce el plan, así que su
        // alternativa siempre lleva la versión aprobada; la reanudación solo si no es la que lo propuso.
        let mut fresh_text;
        (user_text, fresh_text) = interact::plan_texts(user_text, approved.as_ref(), &req.agent, session.as_ref().map(|s| s.session_id.as_str()));
        if let Some(bot) = &bot {
            user_text = bot.wrap(&self.db, &req.agent, session.as_ref().map(|s| s.session_id.as_str()), &user_text);
            fresh_text = bot.wrap(&self.db, &req.agent, None, &fresh_text);
        }

        let (resume_plan, fresh_plan) = if resume_only {
            let plain = || context::ContextPlan {
                prompt: req.text.clone(), note: json!({ "mode": "none" }),
                memories: vec![], retracted: vec![], shared: String::new(),
            };
            (Some(plain()), plain())
        } else {
            self.context_plans(&conv, &req.agent, &history, plan_session.as_ref(), &user_text, &fresh_text, &root)?
        };
        let mut provisional_note = resume_plan.as_ref().map(|p| p.note.clone()).unwrap_or(fresh_plan.note.clone());
        if let Some(purpose) = &req.purpose {
            provisional_note["purpose"] = json!(purpose);
        }
        if req.plans() {
            provisional_note["workMode"] = json!("plan");
        }
        if let Some(target) = &req.review {
            provisional_note["review"] = target.clone();
        }
        if req.provider_command {
            provisional_note["providerCommand"] = json!(true);
        }
        if let Some(plan) = &approved {
            provisional_note["approvedPlan"] = json!({ "id": plan.id, "version": plan.version, "agent": plan.agent });
        }

        let Some((user_msg, assistant)) = self.db.start_messages(&req, head, &provisional_note, &attachments)? else {
            return Ok(None);
        };
        if head.is_none() {
            let _ = self.db.set_conversation_prefs(&conv.id, &req.agent, &req.model, req.effort.as_deref());
        }
        let _ = self.db.touch_conversation(&conv.id);
        // Si el mensaje solo trae ruido (código, etiquetas, rutas), el título sale del primer adjunto;
        // si tampoco hay, la conversación sigue pendiente y lo toma del siguiente mensaje.
        let mut title = auto_title(&req.text);
        if title.is_empty() {
            title = auto_title(attachments.first().and_then(|file| file["name"].as_str()).unwrap_or_default());
        }
        let renamed = self.db.set_automatic_title(&conv.id, title).ok().flatten();

        let run = Arc::new(Run {
            id: new_id(),
            conversation_id: conv.id.clone(),
            message_id: assistant.id.clone(),
            agent: req.agent.clone(),
            model: req.model.clone(),
            effort: req.effort.clone(),
            account_id,
            config_dir,
            queue_entry: head.map(|entry| entry.id.clone()),
            resolved_request_model: head.and_then(|entry| entry.input.resolved_model.clone()),
            effective_effort: head.and_then(|entry| entry.input.effective_effort.clone()).or(req.effort.clone()),
            speed: req.speed.clone(),
            permissions: req.permissions.clone(),
            plan_mode: req.plans(),
            review: req.review.clone(),
            raw_prompt: req.provider_command.then(|| req.text.trim().to_owned()),
            state: Mutex::new(RunState::default()),
            delivery: Mutex::new(shared_context::DeliveryTrack::new(&user_msg, resume_plan.as_ref(), &fresh_plan)),
            control: Mutex::new(Control::None),
            cancel_requested: AtomicBool::new(false),
            approval_io: tokio::sync::Mutex::new(()),
            finished: AtomicBool::new(false),
            persistence_pending: AtomicBool::new(false),
            ready: AtomicBool::new(false),
            steerable: AtomicBool::new(false),
            quota_exhausted: AtomicBool::new(false),
            compaction_epoch: AtomicU32::new(0),
            bot,
            started_at: Instant::now(),
        });
        let account_label = run.account_id.as_ref().and_then(|id| {
            self.db.list_accounts().ok()?.into_iter().find(|a| &a.id == id).map(|a| a.label)
        });
        self.update_insights(&run, json!({
            "userMessageId": user_msg.id, "historyMessages": history.len(),
            "accountId": run.account_id, "accountLabel": account_label,
            "accountSource": if run.account_id.is_some() { "profile" } else { "cli" },
            "requestedModel": run.model, "requestedEffort": run.effective_effort,
            // Resolución que anunciaba el catálogo al enviar (alias → exacto); no prueba el modelo usado.
            "catalogResolved": capabilities::catalog_resolution(self, &run.agent, run.config_dir.as_deref(), &run.model),
            "requestedSpeed": run.speed, "requestedPermissions": run.permissions,
            "workMode": if run.plan_mode { "plan" } else { "build" },
        }));
        self.runs.lock().insert(run.id.clone(), run.clone());
        self.conv_runs.lock().insert(conv.id.clone(), run.id.clone());
        self.analytics(AnalyticsEvent::Activation { step: AnalyticsActivation::FirstTurnSent });
        if run.plan_mode { self.analytics(AnalyticsEvent::Feature { feature: AnalyticsFeature::Plans }); }

        // Un único checkpoint periódico por ejecución, incluso durante el silencio del proveedor.
        let checkpoint_studio = Arc::downgrade(self);
        let checkpoint_run = Arc::downgrade(&run);
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(1500)).await;
                let (Some(studio), Some(run)) = (checkpoint_studio.upgrade(), checkpoint_run.upgrade()) else { break };
                if run.is_finished() || studio.shutting_down.load(Ordering::SeqCst) { break; }
                studio.maybe_flush(&run, true);
            }
        });

        let job = RunJob {
            run: run.clone(),
            cwd,
            session_id: session.map(|s| s.session_id),
            fork,
            resume_plan,
            fresh_plan,
            resume_only,
            user_message_id: user_msg.id.clone(),
            attachments,
            codex_server,
        };
        let started = json!({
            "runId": run.id, "conversationId": conv.id, "userMessage": user_msg,
            "assistantMessage": assistant, "renamedTitle": renamed,
        });
        // Los encargos de la cola no los inicia la interfaz: se anuncian como evento.
        if head.is_some() {
            let mut event = started.clone();
            event["type"] = json!("started");
            self.emit(event);
            self.queue_changed(&conv.id);
        }
        let studio = self.clone();
        let agent = req.agent.clone();
        tauri::async_runtime::spawn(async move {
            let run_id = job.run.id.clone();
            let result = match Provider::runnable(&agent) {
                Ok(Provider::Codex) => codex::execute(studio.clone(), job).await,
                Ok(Provider::Claude) => claude::execute(studio.clone(), job).await,
                Ok(Provider::Google) => google::execute(studio.clone(), job).await,
                Err(e) => Err(e),
            };
            if let Err(e) = result {
                studio.fail(&run_id, &format!("{e:#}"));
            }
        });

        Ok(Some(started))
    }

    /// Actualiza la nota de contexto del mensaje de usuario cuando el adaptador tuvo que
    /// abrir una sesión nueva (por ejemplo, si la sesión anterior ya no se podía reanudar).
    pub fn set_context_note(&self, user_message_id: &str, note: &Value) {
        let _ = self.db.update_context_note(user_message_id, note);
        self.emit(json!({ "type": "contextNote", "messageId": user_message_id, "note": note }));
    }

    // ---------- Eventos de progreso desde los adaptadores ----------

    pub fn item(&self, run: &Run, mut item: Value) {
        // Mismo cerrojo que los checkpoints: ninguno puede borrar la referencia recién confirmada.
        let mut state = run.state.lock();
        if run.is_finished() { return; }
        if run.agent == "claude" && item.get("imageContent").is_some() {
            let opened = state.get(item["id"].as_str().unwrap_or("")).is_some_and(|v| v["tool"] == "Read");
            if opened { item["imageProvenance"] = json!("opened"); }
        }
        if item.get("imageContent").is_some() || item.get("result").is_some() || item.get("moderation").is_some() {
            if self.db.tool_artifacts(&run.message_id, &run.agent, &mut item).is_err() {
                item.as_object_mut().map(|m| m.remove("imageContent"));
                crate::db::artifacts::scrub(&mut item);
                item["artifacts"] = json!([]);
                item["artifactError"] = json!(true);
            }
        }
        state.last_activity_ms = crate::util::now_ms();
        if matches!(item["kind"].as_str(), Some("file_change" | "diff")) {
            state.change_sequence += 1;
            item["changeSequence"] = json!(state.change_sequence);
        }
        let merged = state.upsert(item);
        drop(state);
        self.emit(json!({ "type": "item", "runId": run.id, "conversationId": run.conversation_id, "item": merged }));
        self.maybe_flush(run, false);
    }

    pub fn text_delta(&self, run: &Run, item_id: &str, kind: &str, delta: &str) {
        {
            let mut state = run.state.lock();
            if run.is_finished() { return; }
            state.last_activity_ms = crate::util::now_ms();
            state.append_text(item_id, kind, delta);
        }
        self.emit(json!({
            "type": "delta", "runId": run.id, "conversationId": run.conversation_id,
            "itemId": item_id, "kind": kind, "delta": delta,
        }));
        self.maybe_flush(run, false);
    }

    pub fn output_delta(&self, run: &Run, item_id: &str, delta: &str) {
        {
            let mut state = run.state.lock();
            if run.is_finished() { return; }
            state.last_activity_ms = crate::util::now_ms();
            state.append_output(item_id, delta);
        }
        self.emit(json!({
            "type": "output", "runId": run.id, "conversationId": run.conversation_id,
            "itemId": item_id, "delta": delta,
        }));
        self.maybe_flush(run, false);
    }

    pub fn run_ready(&self, run: &Run, steerable: bool) {
        if run.ready.swap(true, Ordering::SeqCst) { return; }
        run.steerable.store(steerable, Ordering::SeqCst);
        self.emit(json!({
            "type": "runReady", "runId": run.id, "conversationId": run.conversation_id, "steerable": steerable,
        }));
    }

    pub fn record_provider_turn(&self, run: &Run, session: &str, turn: &str) {
        self.update_insights(run, json!({ "providerTurnId": turn, "sessionId": session }));
        if let Some(entry) = run.queue_entry.as_deref() {
            let _ = self.db.record_queue_turn(entry, &run.message_id, session, turn);
        }
    }

    pub fn set_session(&self, run: &Run, session_id: &str) {
        // DUO-AUD-0017: un evento tardío de un Run cerrado no sustituye la sesión registrada después.
        if run.is_finished() { return; }
        run.state.lock().session_id = Some(session_id.to_string());
        self.update_insights(run, json!({ "sessionId": session_id }));
        // Se guarda en cuanto se conoce, para poder reanudar aunque la ejecución falle después, pero
        // sin dar por recibido nada: el cursor solo avanza cuando la entrega se confirma (ver `finish`).
        let _ = self.db.record_session_known(&run.conversation_id, &run.agent, session_id, run.account_id.as_deref());
        self.emit(json!({ "type": "session", "runId": run.id, "sessionId": session_id }));
    }

    pub fn set_usage(&self, run: &Run, mut usage: Value) {
        let epoch = run.compaction_epoch.load(Ordering::SeqCst);
        if epoch > 0 && usage.is_object() {
            usage["compactionEpoch"] = json!(epoch);
        }
        let merged = {
            let mut state = run.state.lock();
            if run.is_finished() { return; }
            let merged = merge_live_usage(&state.usage, usage);
            if state.usage == merged { return; }
            state.usage = merged.clone();
            if let Err(err) = self.db.checkpoint_metrics(&run.message_id, &merged) {
                eprintln!("No se pudo guardar el uso de la ejecución: {err}");
            }
            merged
        };
        self.emit(json!({ "type": "usage", "runId": run.id, "conversationId": run.conversation_id, "usage": merged }));
        self.insights_changed(run);
    }

    fn insights_changed(&self, run: &Run) {
        if run.bot.is_some() { return; }
        let _ = self.app.emit("agent-insights", &run.message_id);
    }

    pub fn update_insights(&self, run: &Run, patch: Value) {
        if patch.get("usageLimitExceeded").and_then(|v| v.as_bool()) == Some(true) {
            self.note_quota_exhausted(run);
        }
        match self.db.patch_insights(&run.message_id, &patch) {
            Ok(true) => self.insights_changed(run),
            Ok(false) => {}
            Err(err) => eprintln!("No se pudo guardar la actividad de la ejecución: {err}"),
        }
    }

    pub fn record_plan(&self, run: &Run, source: &str, tasks: Vec<Value>, explanation: &Value) {
        let plan = json!({ "source": source, "tasks": tasks, "explanation": explanation.as_str() });
        match self.db.record_plan(&run.message_id, &plan) {
            Ok(true) => self.insights_changed(run),
            Ok(false) => {}
            Err(err) => eprintln!("No se pudo guardar el plan: {err}"),
        }
    }

    pub fn provider_identity(&self, run: &Run, session: &str, id: &str) -> bool {
        let key = json!([run.agent, session, id]).to_string();
        match self.db.bind_insights(&run.message_id, &key) {
            Ok(bound) => bound,
            Err(err) => {
                eprintln!("No se pudo verificar la identidad de la ejecución: {err}");
                false
            }
        }
    }

    fn maybe_flush(&self, run: &Run, force: bool) {
        // Serializa snapshots; un checkpoint antiguo no puede adelantar a uno nuevo.
        let mut st = run.state.lock();
        if run.is_finished() || !st.dirty_progress { return; }
        let due = st.last_flush.map_or(true, |t| t.elapsed() >= Duration::from_millis(1500));
        if !force && !due { return; }
        st.last_flush = Some(Instant::now());
        match self.db.update_message_progress(&run.message_id, &st.content(), &Value::Array(st.items.clone())) {
            Ok(()) => st.dirty_progress = false,
            Err(err) => eprintln!("No se pudo guardar el checkpoint: {}", redact_secrets(&err.to_string())),
        }
    }

    // ---------- Aprobaciones ----------

    pub fn request_approval(&self, run: &Run, pending: PendingApproval, info: Value) -> bool {
        let mut approvals = self.approvals.lock();
        if run.is_finished() || run.cancel_requested.load(Ordering::SeqCst) {
            return false;
        }
        let id = new_id();
        approvals.insert(id.clone(), pending);
        self.emit(json!({
            "type": "approval", "runId": run.id, "conversationId": run.conversation_id,
            "approvalId": id, "approval": info,
        }));
        true
    }

    /// La aprobación exacta nunca cruza conversación/proyecto, cuenta, perfil ni permisos.
    pub fn session_grant_key(run: &Run, session: &str, tool: &str, input: &Value, mode: &str, restrictions: &Value) -> String {
        grant_key(&json!([run.conversation_id, run.account_id, run.config_dir, run.permissions, run.plan_mode, mode, restrictions]), session, tool, input)
    }

    /// ¿El usuario ya aprobó esta solicitud exacta «en esta sesión»?
    pub fn session_granted(&self, key: &str) -> bool {
        self.session_grants.lock().contains(key)
    }

    pub async fn respond_approval(&self, approval_id: &str, decision: &str) -> Result<()> {
        let run_id = self.approvals.lock().get(approval_id).map(|pending| pending.run_id().to_owned())
            .ok_or_else(|| anyhow!("La solicitud de permiso ya no está activa"))?;
        let run = self.run(&run_id).ok_or_else(|| anyhow!("La solicitud de permiso ya no está activa"))?;
        let _io = run.approval_io.lock().await;
        if run.is_finished() {
            return Err(anyhow!("La solicitud de permiso ya no está activa"));
        }
        let decision = if run.cancel_requested.load(Ordering::SeqCst) { "cancel" } else { decision };
        let pending = {
            let mut approvals = self.approvals.lock();
            let entry = approvals.get(approval_id)
                .ok_or_else(|| anyhow!("La solicitud de permiso ya no está activa"))?;
            if decision != "cancel" && !entry.allows(decision) {
                return Err(anyhow!("La solicitud no admite esa decisión."));
            }
            approvals.remove(approval_id).expect("solicitud presente")
        };
        let response = match pending.clone() {
            PendingApproval::Codex { server, rpc_id, method, params, .. } => {
                let result = codex::approval_response(&method, &params, decision);
                server.respond(rpc_id, result).await
            }
            PendingApproval::Claude { stdin, request_id, tool_use_id, input, grant, .. } => {
                let response = match decision {
                    "accept" => json!({ "behavior": "allow", "updatedInput": input }),
                    // La memoria de Duovra autoriza esta entrada exacta. Las sugerencias de la CLI
                    // pueden ser comodines o directorios enteros: no se instalan, ni siquiera en sesión.
                    "acceptForSession" => json!({ "behavior": "allow", "updatedInput": input }),
                    _ => {
                        if let Some(id) = tool_use_id {
                            run.state.lock().declined_claude_tools.insert(id);
                        }
                        json!({ "behavior": "deny", "message": "El usuario rechazó esta acción desde Duovra." })
                    }
                };
                let line = json!({
                    "type": "control_response",
                    "response": { "subtype": "success", "request_id": request_id, "response": response }
                });
                // El lector no puede recibir la repetición antes de registrar la autorización, y un
                // canal cerrado nunca deja una autorización que no llegó a entregarse.
                let mut grants = self.session_grants.lock();
                let sent = stdin.send(line.to_string()).map_err(|_| anyhow!("El proceso de Claude Code ya terminó"));
                if sent.is_ok() && decision == "acceptForSession" {
                    if let Some(key) = grant { grants.insert(key); }
                }
                sent
            }
            PendingApproval::Google { reply, grant, .. } => {
                // Igual que en Claude: la autorización de sesión solo queda si la respuesta llegó.
                let mut grants = self.session_grants.lock();
                let sent = reply.send(decision.to_owned()).map_err(|_| anyhow!("Antigravity CLI ya no espera esta respuesta"));
                if sent.is_ok() && decision == "acceptForSession" {
                    if let Some(key) = grant { grants.insert(key); }
                }
                sent
            }
        };
        if let Err(err) = response {
            let mut approvals = self.approvals.lock();
            if !run.is_finished() && !run.cancel_requested.load(Ordering::SeqCst) {
                approvals.insert(approval_id.to_owned(), pending);
            }
            return Err(err);
        }
        self.emit(json!({ "type": "approvalResolved", "runId": run_id, "approvalId": approval_id, "decision": decision }));
        Ok(())
    }

    // ---------- Cancelación y cierre ----------

    pub async fn cancel(&self, run_id: &str) -> Result<()> {
        let run = self.run(run_id).ok_or_else(|| anyhow!("La ejecución ya terminó"))?;
        if run.is_finished() { return Err(anyhow!("La ejecución ya terminó; espera a que se guarde el resultado.")); }
        {
            let _io = run.approval_io.lock().await;
            run.cancel_requested.store(true, Ordering::SeqCst);
        }
        // Las solicitudes de permiso pendientes se rechazan: el agente no debe quedarse esperando.
        let pending: Vec<String> = self
            .approvals
            .lock()
            .iter()
            .filter(|(_, p)| p.run_id() == run_id)
            .map(|(k, _)| k.clone())
            .collect();
        for id in pending {
            let _ = self.respond_approval(&id, "cancel").await;
        }
        // Planes y preguntas pendientes de esta ejecución: se cierran en el proveedor y quedan cancelados.
        self.close_live(&run, "cancelled").await;
        enum Action {
            Codex(Arc<codex::CodexServer>, String, Option<String>),
            Claude(UnboundedSender<String>),
            Google,
            None,
        }
        let action = match &*run.control.lock() {
            Control::Codex { server, thread_id, turn_id } => Action::Codex(server.clone(), thread_id.clone(), turn_id.clone()),
            Control::Claude { stdin, .. } => Action::Claude(stdin.clone()),
            Control::Google { .. } => Action::Google,
            Control::None => Action::None,
        };
        match action {
            Action::Codex(server, thread_id, Some(turn_id)) => {
                server.request("turn/interrupt", json!({ "threadId": thread_id, "turnId": turn_id })).await?;
            }
            Action::Codex(_, _, None) | Action::None => {
                // Todavía no hay turno: el adaptador comprobará la bandera antes de empezarlo.
            }
            Action::Google => {
                // Cancelación limpia: se termina el árbol de procesos de `agy` (Job Object) y el
                // adaptador cierra el turno como interrumpido.
                if let Control::Google { kill } = &mut *run.control.lock() {
                    if let Some(k) = kill.take() { let _ = k.send(()); }
                }
            }
            Action::Claude(stdin) => {
                let req = json!({ "type": "control_request", "request_id": new_id(), "request": { "subtype": "interrupt" } });
                let _ = stdin.send(req.to_string());
                // Si la CLI no confirma la interrupción, se termina el proceso.
                let run = run.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(8)).await;
                    if !run.finished.load(Ordering::SeqCst) {
                        if let Control::Claude { kill, .. } = &mut *run.control.lock() {
                            if let Some(k) = kill.take() {
                                let _ = k.send(());
                            }
                        }
                    }
                });
            }
        }
        Ok(())
    }

    pub fn fail(self: &Arc<Self>, run_id: &str, error: &str) {
        if let Some(run) = self.run(run_id) {
            let mut st = run.state.lock();
            if run.is_finished() { return; }
            st.error = Some(redact_secrets(error));
        }
        self.finish(run_id, "failed");
    }

    /// Cierra la ejecución una sola vez: guarda el mensaje, la referencia de sesión y el consumo.
    pub fn finish(self: &Arc<Self>, run_id: &str, status: &str) {
        let _gate = self.lifecycle.lock();
        let Some(run) = self.run(run_id) else { return };
        if run.finished.swap(true, Ordering::SeqCst) {
            return;
        }
        let status = if run.cancel_requested.load(Ordering::SeqCst) {
            "cancelled"
        } else {
            status
        };
        let outcome = match status {
            "done" => AnalyticsMessageOutcome::Completed,
            "cancelled" | "interrupted" => AnalyticsMessageOutcome::Cancelled,
            _ => AnalyticsMessageOutcome::Failed,
        };
        let (resolved_model, err_text) = {
            let st = run.state.lock();
            (st.resolved_model.clone(), st.error.clone())
        };
        let selected_model = resolved_model
            .as_deref()
            .or(run.resolved_request_model.as_deref())
            .unwrap_or(&run.model);
        // Contabilidad atómica por turno: Resumen (messages/total), Desenlaces (messages/{outcome}) y
        // Proveedores (models/* y provider_outcomes/*) siempre cuadran al 100 %.
        self.analytics(AnalyticsEvent::Message {});
        self.analytics(AnalyticsEvent::MessageOutcome { outcome });
        self.analytics(AnalyticsEvent::Model { model: analytics_model(&run.agent, selected_model) });
        if let Some(provider) = analytics_provider(&run.agent) {
            self.analytics(AnalyticsEvent::ProviderOutcome { provider, outcome });
            self.analytics(AnalyticsEvent::ProviderUsed { provider });
            let elapsed_ms = run.started_at.elapsed().as_millis().min(1_800_000) as u32;
            self.analytics(AnalyticsEvent::TurnDurationMs { provider, value: elapsed_ms });
        }
        if status == "done" {
            self.analytics(AnalyticsEvent::Activation { step: AnalyticsActivation::FirstTurnCompleted });
        }
        if status == "failed" {
            self.analytics(AnalyticsEvent::FailedOperation { operation: AnalyticsOperation::Send });
            if let Some(error) = classify_turn_error(err_text.as_deref()) { self.analytics(AnalyticsEvent::Error { error }); }
            if err_text.as_deref().is_some_and(is_quota_error_text) {
                self.note_quota_exhausted(&run);
            }
        }
        run.ready.store(false, Ordering::SeqCst);
        run.steerable.store(false, Ordering::SeqCst);
        if self.persist_finished(&run, status) { return; }
        let studio = Arc::downgrade(self);
        let run_id = run.id.clone();
        let status = status.to_owned();
        tauri::async_runtime::spawn(async move {
            let mut delay = 2;
            loop {
                tokio::time::sleep(Duration::from_secs(delay)).await;
                let Some(studio) = studio.upgrade() else { break };
                if studio.shutting_down.load(Ordering::SeqCst) { break; }
                let _gate = studio.lifecycle.lock();
                let Some(run) = studio.run(&run_id) else { break };
                if studio.persist_finished(&run, &status) { break; }
                delay = (delay * 2).min(30);
            }
        });
    }

    /// Debe llamarse bajo lifecycle. Mientras falle SQLite se conserva el Run y su reserva.
    fn persist_finished(self: &Arc<Self>, run: &Run, status: &str) -> bool {
        let run_id = &run.id;
        let (content, items, usage, session, error, resolved_model) = {
            let mut st = run.state.lock();
            st.close_open_items(status);
            (
                st.content(),
                Value::Array(st.items.clone()),
                st.usage.clone(),
                st.session_id.clone(),
                st.error.as_deref().map(redact_secrets),
                st.resolved_model.clone(),
            )
        };
        // El modelo exacto: si el proveedor resolvió un alias (p. ej. `haiku` → `claude-haiku-5-5`),
        // se guarda el resuelto y el alias elegido queda en `usage.requestedModel`.
        let mut usage = usage;
        let exact = resolved_model.clone().filter(|m| m != &run.model);
        if exact.is_some() {
            if usage.is_null() {
                usage = json!({});
            }
            usage["requestedModel"] = json!(run.model);
        }
        // El modo rápido queda registrado con el turno que lo pidió.
        if run.speed.as_deref().is_some_and(|speed| speed != "default") {
            if usage.is_null() {
                usage = json!({});
            }
            usage["fast"] = json!(true);
        }
        let pending = crate::db::pending_result::PendingResult {
            conversation_id: run.conversation_id.clone(), message_id: run.message_id.clone(),
            queue_entry: run.queue_entry.clone(), content, items, status: status.to_owned(),
            error, usage, model: exact,
        };
        let saved = pending.commit(&self.db);
        let msg = match saved {
            Ok(msg) => msg,
            Err(err) => {
                if let Err(spool_error) = pending.spool(&self.db) {
                    eprintln!("No se pudo guardar el diario del resultado: {}", redact_secrets(&spool_error.to_string()));
                }
                if !run.persistence_pending.swap(true, Ordering::SeqCst) {
                    self.analytics(AnalyticsEvent::Error { error: AnalyticsError::Storage });
                    let _ = self.db.result_storage_pause(&run.conversation_id, &run.message_id);
                    self.approvals.lock().retain(|_, p| p.run_id() != run_id);
                    self.forget_live(run);
                    self.emit(json!({
                        "type": "persistencePending", "runId": run_id,
                        "conversationId": run.conversation_id, "items": pending.items,
                    }));
                    self.emit(json!({
                        "type": "queueError", "conversationId": run.conversation_id,
                        "message": "No se pudo guardar el resultado. Se conserva en memoria y se reintentará la escritura.",
                    }));
                }
                eprintln!("No se pudo guardar el resultado: {}", redact_secrets(&err.to_string()));
                return false;
            }
        };
        if let Err(err) = pending.discard_committed_spool(&self.db) {
            eprintln!("No se pudo retirar el diario del resultado: {}", redact_secrets(&err.to_string()));
        }
        self.settle_delivery(run, session.as_deref(), Some(msg.seq));
        let _ = self.db.touch_conversation(&run.conversation_id);
        self.runs.lock().remove(run_id);
        self.conv_runs.lock().remove(&run.conversation_id);
        self.approvals.lock().retain(|_, p| p.run_id() != run_id);
        self.forget_live(run);
        self.emit(json!({
            "type": "finished", "runId": run_id, "conversationId": run.conversation_id,
            "status": status, "message": msg,
        }));
        self.queue_changed(&run.conversation_id);
        if run.bot.is_some() {
            crate::bots::finished(self, run, status, &msg, session.as_deref(), run.quota_exhausted.load(Ordering::SeqCst),
                run.compaction_epoch.load(Ordering::SeqCst) > 0);
        } else if status == "done" {
            let context_tokens = msg.usage["contextTokens"].as_i64().filter(|n| *n > 0);
            if self.should_auto_compact_after_turn(
                &run.conversation_id,
                &run.agent,
                run.account_id.as_deref(),
                context_tokens,
                msg.created_at,
            ) {
                self.analytics(AnalyticsEvent::Feature { feature: AnalyticsFeature::AutoCompact });
                let studio = self.clone();
                let cid = run.conversation_id.clone();
                let agent = run.agent.clone();
                tauri::async_runtime::spawn(async move {
                    if studio.compact_native(&cid, &agent).await.is_err() {
                        let _gate = studio.lifecycle.lock();
                        studio.kick_queue(&cid);
                    }
                });
            } else {
                self.kick_queue(&run.conversation_id);
            }
        }
        true
    }

    pub fn shutdown(&self) {
        let _gate = self.lifecycle.lock();
        self.shutting_down.store(true, Ordering::SeqCst);
        self.claude_quota.invalidate();
        let runs: Vec<Arc<Run>> = self.runs.lock().values().cloned().collect();
        for run in runs {
            match &mut *run.control.lock() {
                Control::Claude { kill, .. } | Control::Google { kill } => {
                    if let Some(k) = kill.take() {
                        let _ = k.send(());
                    }
                }
                Control::Codex { .. } | Control::None => {}
            }
        }
    }
}

const QUOTA_ERROR_PATTERNS: [&str; 9] = [
    "usage limit", "rate limit", "rate_limit", "429", "quota", "too many requests",
    "limit reached", "usagelimit", "credits",
];

pub(crate) fn is_quota_error_text(detail: &str) -> bool {
    let lower = detail.trim().to_ascii_lowercase();
    QUOTA_ERROR_PATTERNS.iter().any(|p| lower.contains(p))
}

fn provider_diagnostic(detail: &str, fallback: &str) -> String {
    let original = detail.trim();
    let lower = original.to_ascii_lowercase();
    let has = |patterns: &[&str]| patterns.iter().any(|p| lower.contains(p));
    let friendly = if is_quota_error_text(original) {
        "Se alcanzó un límite de uso del proveedor. Consulta los límites antes de volver a intentarlo."
    } else if has(&["not logged in", "unauthorized", "authentication", "invalid api key", "401", "login required", "please run /login"]) {
        "La sesión del proveedor no está disponible. Comprueba la cuenta en Ajustes y vuelve a iniciar sesión."
    } else if has(&["session expired", "token expired", "expired"]) && has(&["session", "token", "auth"]) {
        "La sesión del proveedor caducó. Vuelve a iniciar sesión en Ajustes."
    } else if has(&["model_not_found", "invalid_model", "model not found", "model is not available", "unsupported model", "does not have access to model"]) {
        "El proveedor no admite el modelo seleccionado. Actualiza el catálogo y elige un modelo disponible."
    } else if has(&["permission denied", "forbidden", "403", "access denied", "not permitted"]) {
        "El proveedor o el sistema denegó el permiso necesario para esta operación."
    } else if has(&["blocked by", "tool use was denied", "tool is not allowed", "denied by policy", "sandbox denied"]) {
        "Una herramienta quedó bloqueada por los permisos o la política vigente."
    } else if has(&["unknown option", "unexpected argument", "unknown variant", "method not found", "unrecognized"]) {
        "La versión instalada de la CLI no admite esta operación. Actualízala o revisa la compatibilidad."
    } else if has(&["connection", "network", "dns", "timed out", "offline", "econnrefused", "econnreset", "socket"]) {
        "El proveedor no pudo conectarse. Comprueba la red antes de volver a intentarlo."
    } else {
        fallback
    };
    // Solo el detalle saneado se conserva; redactar antes de recortar evita partir una credencial.
    if original.is_empty() || original == friendly {
        redact_secrets(friendly)
    } else {
        format!("{}\n\nDetalle del proveedor: {}", redact_secrets(friendly), crate::util::clip_middle(&redact_secrets(original), 1200))
    }
}

fn credential_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')
}

fn credential_field(word: &str) -> bool {
    let name = word.trim_start_matches('-').replace(['-', '.'], "_");
    ["token", "key", "secret", "password", "authorization", "api_key", "apikey",
        "credential", "credentials", "passwd", "cookie", "set_cookie", "accesstoken",
        "refreshtoken", "idtoken", "authtoken", "sessiontoken", "clientsecret", "privatekey",
        "apitoken", "accesskey", "secretkey"].iter()
        .any(|field| name == *field || name.ends_with(&format!("_{field}")))
}

/// Devuelve el final de un valor sensible. Las comillas permiten espacios, saltos y escapes;
/// una comilla sin cierre se trata como valor incompleto hasta el final del diagnóstico.
fn credential_value_end(value: &str) -> usize {
    if value.starts_with("[oculto]") {
        return "[oculto]".len();
    }
    if let Some(quote @ ('"' | '\'')) = value.chars().next() {
        let mut escaped = false;
        for (offset, c) in value.char_indices().skip(1) {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == quote {
                return offset + c.len_utf8();
            }
        }
        return value.len();
    }
    // Un campo compuesto o una cabecera pueden contener múltiples valores. Ante la duda
    // se oculta más contexto en lugar de conservar una parte de la credencial.
    if value.starts_with(['[', '{', '(']) || value.starts_with("\\\"") || value.starts_with("\\'") {
        return value.len();
    }
    // En texto sin comillas no se puede distinguir con fiabilidad entre signos/espacios del
    // valor y delimitadores. Ocultar el resto de la línea (y las continuaciones indentadas).
    // Un esquema de autenticación puede además ir separado de su valor por un salto de línea.
    let mut rest = value;
    while let Some(end) = rest.find(char::is_whitespace) {
        if !matches!(rest[..end].to_ascii_lowercase().as_str(), "bearer" | "basic") {
            break;
        }
        rest = rest[end..].trim_start();
    }
    let mut end = value.len() - rest.len();
    loop {
        let tail = &value[end..];
        let Some(line_end) = tail.find(['\r', '\n']) else { return value.len() };
        end += line_end;
        let next = value[end..].strip_prefix("\r\n").or_else(|| value[end..].strip_prefix(['\r', '\n'])).unwrap_or("");
        if next.starts_with([' ', '\t']) {
            end = value.len() - next.len();
        } else {
            return end;
        }
    }
}

/// Redacción conservadora de diagnósticos nuevos: campos sensibles con = o :, argumentos de
/// CLI, cabeceras, JSON y prefijos conocidos. No depende de que el secreto tenga cierta longitud.
pub fn redact_secrets(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut pos = 0;
    while pos < text.len() {
        let rest = &text[pos..];
        let c = rest.chars().next().expect("resto no vacío");
        if !credential_word(c) {
            out.push(c);
            pos += c.len_utf8();
            continue;
        }
        let len = rest.find(|c| !credential_word(c)).unwrap_or(rest.len());
        let word = &rest[..len];
        let lower = word.to_ascii_lowercase();
        let after = &rest[len..];
        // Se admite la comilla de cierre del nombre de campo JSON.
        let after_key = after.strip_prefix('"').or_else(|| after.strip_prefix('\''))
            .or_else(|| after.strip_prefix("\\\"")).or_else(|| after.strip_prefix("\\'")).unwrap_or(after);
        let separator = after_key.trim_start();
        let field = credential_field(&lower);
        let scheme = matches!(lower.as_str(), "bearer" | "basic");
        let value = if (field || scheme) && separator.starts_with([':', '=']) {
            Some(separator[1..].trim_start())
        } else if (field && lower.starts_with("--") || scheme)
            && after.trim_start().len() < after.len()
        {
            Some(after.trim_start())
        } else {
            None
        };
        if let Some(value) = value {
            let start = rest.len() - value.len();
            let end = credential_value_end(value);
            out.push_str(&rest[..start]);
            out.push_str("[oculto]");
            pos += start + end;
            continue;
        }
        let randomish = word.len() >= 24 && word.bytes().filter(|c| c.is_ascii_digit()).count() >= 3;
        if randomish || lower.starts_with("sk-") || lower.starts_with("ghp_")
            || lower.starts_with("github_pat_") || lower.starts_with("eyj")
        {
            out.push_str("[oculto]");
        } else {
            out.push_str(word);
        }
        pos += len;
    }
    out
}

/// Bifurcación nativa pendiente de una conversación bifurcada o importada (1.0.11, fase 3). La sesión
/// de origen nunca se reanuda: se bifurca (Codex `thread/fork`, Claude Code `--fork-session`).
#[derive(Debug, Clone, PartialEq)]
pub struct NativeFork {
    pub session_id: String,
    /// Punto exacto: turno de Codex (`lastTurnId`) o elemento de Claude Code (`--resume-session-at`).
    /// `None` bifurca la sesión completa (importaciones).
    pub anchor: Option<String>,
    /// Último mensaje de Duovra que contiene la sesión bifurcada.
    pub last_seq: i64,
}

/// Evita que eventos intermedios con `0`, `null` o deltas parciales reduzcan el medidor de ventana
/// de contexto o borren `contextWindow`/`sessionId` dentro del mismo turno.
///
/// 1.0.30: una compactación nativa observada en el turno abre una época nueva (`compactionEpoch`,
/// la marca `Studio::set_usage`). La primera lectura de una época posterior sustituye a la anterior
/// aunque sea menor, o la deja desconocida si el proveedor no informó de la ocupación tras compactar;
/// dentro de cada época rige la misma protección. Antes la bajada dependía del ajuste «reenviar tras
/// compactar» y la interfaz nunca recibía la marca, así que el medidor se quedaba en el valor previo.
pub(crate) fn merge_live_usage(prev: &Value, mut next: Value) -> Value {
    if !next.is_object() || !prev.is_object() {
        return next;
    }
    let epoch = |v: &Value| insights::number(&v["compactionEpoch"]).filter(|n| *n > 0).unwrap_or(0);
    let (prev_epoch, next_epoch) = (epoch(prev), epoch(&next));
    if next_epoch < prev_epoch {
        next["compactionEpoch"] = json!(prev_epoch);
    }
    let positive = |v: &Value| insights::number(&v["contextTokens"]).filter(|n| *n > 0);
    if next_epoch <= prev_epoch {
        if let Some(p) = positive(prev) {
            if positive(&next).is_none_or(|n| n < p) {
                next["contextTokens"] = json!(p);
            }
        }
    } else if positive(&next).is_none() {
        // Tras compactar sin lectura del proveedor, la ocupación es desconocida (nunca 0 inventado).
        next["contextTokens"] = Value::Null;
    }
    if insights::number(&next["contextWindow"]).filter(|n| *n > 0).is_none() {
        if let Some(w) = insights::number(&prev["contextWindow"]).filter(|n| *n > 0) {
            next["contextWindow"] = json!(w);
        }
    }
    if insights::number(&next["maxOutputTokens"]).filter(|n| *n > 0).is_none() && !prev["maxOutputTokens"].is_null() {
        next["maxOutputTokens"] = prev["maxOutputTokens"].clone();
    }
    if next["sessionId"].as_str().is_none_or(|s| s.is_empty()) && prev["sessionId"].as_str().is_some_and(|s| !s.is_empty()) {
        next["sessionId"] = prev["sessionId"].clone();
    }
    next
}

/// Garantiza que la sesión nativa recuperada pertenece exclusivamente al proveedor solicitado
/// y a su cuenta activa, evitando enviar un `session_id` nativo a otro CLI distinto.
pub fn isolated_provider_session(
    stored: Option<crate::db::ProviderSession>,
    agent: &str,
    account_id: Option<&str>,
) -> Option<crate::db::ProviderSession> {
    stored.filter(|s| s.agent == agent && s.account_id.as_deref() == account_id && !s.session_id.trim().is_empty())
}

/// Lee `origin.native.<agente>`: solo una bifurcación pendiente con la misma cuenta.
pub fn pending_fork(plan: &Value, account_id: Option<&str>) -> Option<NativeFork> {
    if plan["state"] != "pending" || plan["accountId"].as_str() != account_id {
        return None;
    }
    Some(NativeFork {
        session_id: plan["sessionId"].as_str().filter(|s| !s.is_empty())?.to_owned(),
        anchor: plan["anchor"].as_str().map(str::to_owned),
        last_seq: plan["lastSeq"].as_i64().unwrap_or(0).max(0),
    })
}

pub struct RunJob {
    pub run: Arc<Run>,
    pub cwd: PathBuf,
    pub session_id: Option<String>,
    pub fork: Option<NativeFork>,
    pub resume_only: bool,
    pub resume_plan: Option<context::ContextPlan>,
    pub fresh_plan: context::ContextPlan,
    pub user_message_id: String,
    pub attachments: Vec<Value>,
    pub codex_server: Option<Arc<codex::CodexServer>>,
}

fn resolve_attachments(req: &SendRequest, project_path: &str) -> Result<Vec<Value>> {
    let mut attachments: Vec<Value> = req.attachments.iter().map(|p| {
        let path = PathBuf::from(p);
        // Los archivos grandes siguen disponibles como referencia de ruta.
        let embeddable = is_image(&path)
            && (req.agent != "claude" || std::fs::metadata(&path).is_ok_and(|m| m.len() <= CLAUDE_IMAGE_MAX));
        json!({
            "path": p,
            "name": path.file_name().and_then(|n| n.to_str()).unwrap_or(p),
            "image": embeddable,
        })
    }).collect();
    attachments.extend(crate::workspace::Workspace::references(project_path, &req.text)?);
    Ok(attachments)
}

/// Tamaño máximo de imagen que se incrusta en el mensaje de Claude Code (ver claude::image_block).
pub const CLAUDE_IMAGE_MAX: u64 = 5 * 1024 * 1024;

pub fn is_image(path: &std::path::Path) -> bool {
    matches!(
        path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref(),
        Some("png" | "jpg" | "jpeg" | "gif" | "webp")
    )
}

/// Los archivos que no son imágenes se pasan como rutas: ambos agentes pueden leerlos con sus
/// propias herramientas, sin que la aplicación copie su contenido en el mensaje.
fn with_attachment_note(text: &str, attachments: &[Value]) -> String {
    let files: Vec<&str> = attachments
        .iter()
        .filter(|a| a["image"] != true)
        .filter_map(|a| a["path"].as_str())
        .collect();
    if files.is_empty() {
        return text.to_string();
    }
    let mut s = text.to_string();
    s.push_str("\n\nAttached files (read them from disk if needed):\n");
    for f in files {
        s.push_str(&format!("- {f}\n"));
    }
    s
}

/// Título automático de una conversación a partir del primer mensaje: una frase corta y legible,
/// sin bloques de código, etiquetas de sistema, rutas largas, URLs ni marcas de Markdown.
/// Devuelve una cadena vacía si no queda texto útil (la conversación sigue pendiente de título).
fn auto_title(text: &str) -> String {
    const MAX: usize = 60;
    let without_tags = strip_noise_blocks(text);
    let mut in_fence = false;
    let mut line = String::new();
    for raw in without_tags.lines() {
        let trimmed = raw.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence || trimmed.is_empty() {
            continue;
        }
        let cleaned = clean_title_line(trimmed);
        if cleaned.chars().any(char::is_alphanumeric) {
            line = cleaned;
            break;
        }
    }
    // Primera frase si la línea es larga; nunca corta por un punto de un nombre de archivo.
    if line.chars().count() > MAX {
        for sep in [". ", "? ", "! ", "; ", ": "] {
            if let Some(i) = line.find(sep) {
                let head = &line[..i + sep.trim_end().len()];
                if head.chars().count() >= 12 {
                    line = head.to_string();
                    break;
                }
            }
        }
    }
    let mut t = line.trim_end_matches([':', ',', ';', '-', '–', '—', ' ']).to_string();
    if t.chars().count() > MAX {
        let cut: String = t.chars().take(MAX).collect();
        let cut = match cut.rfind(' ') {
            Some(i) if i >= MAX / 2 => cut[..i].to_string(),
            _ => cut,
        };
        t = cut.trim_end_matches([':', ',', ';', '.', '-', ' ']).to_string() + "…";
    }
    let mut chars = t.chars();
    match chars.next() {
        Some(first) if first.is_lowercase() => first.to_uppercase().chain(chars).collect(),
        _ => t,
    }
}

/// Quita bloques de ruido del sistema (`<system-reminder>…</system-reminder>` y similares) y
/// cualquier etiqueta suelta con forma de XML.
fn strip_noise_blocks(text: &str) -> String {
    const BLOCKS: [&str; 6] = ["system-reminder", "system", "environment_details", "command-output", "local-command-stdout", "context"];
    let mut s = text.to_string();
    for tag in BLOCKS {
        let open = format!("<{tag}");
        let close = format!("</{tag}>");
        // 1.0.30: una etiqueta que solo empieza igual (`<systemd>`, `<contextual>`) se salta; antes
        // detenía la búsqueda y el bloque real posterior quedaba en el título con su contenido.
        let mut from = 0;
        while let Some(found) = s[from..].find(&open) {
            let start = from + found;
            if !s[start + open.len()..].starts_with(['>', ' ']) {
                from = start + open.len();
                continue;
            }
            match s[start..].find(&close) {
                Some(end) => {
                    s.replace_range(start..start + end + close.len(), " ");
                    from = start;
                }
                None => {
                    s.truncate(start);
                    break;
                }
            }
        }
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s.as_str();
    while let Some(i) = rest.find('<') {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        let looks_tag = tail[1..].starts_with(|c: char| c.is_ascii_alphabetic() || c == '/');
        match tail.find('>') {
            Some(j) if looks_tag && !tail[..j].contains('\n') => { out.push(' '); rest = &tail[j + 1..]; }
            _ => { out.push('<'); rest = &tail[1..]; }
        }
    }
    out.push_str(rest);
    out
}

/// Limpia una línea: marcas de Markdown, código en línea largo, URLs y rutas (queda el nombre del archivo).
fn clean_title_line(line: &str) -> String {
    let mut l = line.trim_start_matches(['#', '>', ' ', '\t']).trim_start();
    for marker in ["- [ ] ", "- [x] ", "- ", "* ", "+ "] {
        if let Some(rest) = l.strip_prefix(marker) { l = rest; break; }
    }
    let digits = l.chars().take_while(char::is_ascii_digit).count();
    if digits > 0 && (l[digits..].starts_with(". ") || l[digits..].starts_with(") ")) {
        l = l[digits + 2..].trim_start();
    }
    let l = l.replace("**", "").replace("__", "");
    // Código en línea: se conserva si es breve (un identificador), si no se descarta.
    let mut no_code = String::new();
    for (i, part) in l.split('`').enumerate() {
        if i % 2 == 1 && part.chars().count() > 32 { no_code.push(' '); } else { no_code.push_str(part); }
    }
    let words: Vec<String> = no_code.split_whitespace().filter_map(clean_title_word).collect();
    words.join(" ")
}

fn clean_title_word(word: &str) -> Option<String> {
    let lower = word.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("file://") {
        let host = word.split("://").nth(1)?.split(['/', '?', '#']).next()?.trim_start_matches("www.");
        return (!host.is_empty()).then(|| host.to_string());
    }
    let trimmed = word.trim_matches(['"', '\'', '(', ')', '[', ']', ',', ';', ':']);
    let separators = trimmed.matches(['/', '\\']).count();
    let drive = trimmed.len() > 2 && trimmed.as_bytes()[1] == b':' && trimmed.as_bytes()[0].is_ascii_alphabetic();
    if separators >= 2 || drive || (separators == 1 && trimmed.chars().count() > 24) {
        let name = trimmed.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or_default();
        return (!name.is_empty() && name.chars().count() <= 40).then(|| name.to_string());
    }
    Some(word.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aprobacion_exacta_no_comparte_alcances_ni_comandos() {
        let scope = json!(["conversation-a", "account-a", "profile-a", {"mode":"manual"}, false, "manual", null]);
        let input = json!({"command":"echo a > a.txt"});
        let key = grant_key(&scope, "session-a", "Bash", &input);
        assert_eq!(key, grant_key(&scope, "session-a", "Bash", &input));
        for i in 0..scope.as_array().unwrap().len() {
            let mut other = scope.clone();
            other[i] = json!("different");
            assert_ne!(key, grant_key(&other, "session-a", "Bash", &input), "campo {i}");
        }
        assert_ne!(key, grant_key(&scope, "session-b", "Bash", &input));
        assert_ne!(key, grant_key(&scope, "session-a", "PowerShell", &input));
        assert_ne!(key, grant_key(&scope, "session-a", "Bash", &json!({"command":"echo a > b.txt"})));
        assert_ne!(grant_key(&scope, "a|b", "c", &input), grant_key(&scope, "a", "b|c", &input));
    }

    fn request(agent: &str) -> SendRequest {
        SendRequest {
            conversation_id: "c".into(), agent: agent.into(), model: "m".into(), effort: None, text: "/review".into(),
            attachments: vec![], speed: None, permissions: None, purpose: None, work_mode: None, approved_plan: None,
            review: None, provider_command: false, ahead_of_queue: false, interrupted: None,
        }
    }

    #[test]
    fn revision_y_comandos_del_proveedor_validados() {
        let mut r = request("codex");
        r.review = Some(json!({ "type": "uncommittedChanges" }));
        assert!(r.validate().is_ok());
        assert!(r.direct_only().is_err(), "una revisión no se encola");
        r.review = Some(json!({ "type": "baseBranch", "branch": " " }));
        assert!(r.validate().is_err());
        r.review = Some(json!({ "type": "otra" }));
        assert!(r.validate().is_err());
        let mut c = request("claude");
        c.review = Some(json!({ "type": "uncommittedChanges" }));
        assert!(c.validate().is_err(), "Claude Code no usa review/start");
        let mut cmd = request("claude");
        cmd.provider_command = true;
        assert!(cmd.validate().is_ok());
        assert!(cmd.direct_only().is_err());
        cmd.text = "sin barra".into();
        assert!(cmd.validate().is_err());
        let mut codex_cmd = request("codex");
        codex_cmd.provider_command = true;
        assert!(codex_cmd.validate().is_err(), "Codex no publica comandos rápidos");
    }

    #[test]
    fn diagnostico_conserva_el_original_sin_credenciales() {
        let d = provider_diagnostic("Error 429: usage limit reached for sk-abc123 token", "fallback");
        assert!(d.starts_with("Se alcanzó un límite de uso"));
        assert!(d.contains("Detalle del proveedor: Error 429: usage limit reached for [oculto] token"));
        assert_eq!(provider_diagnostic("", "Fallo genérico."), "Fallo genérico.");
    }

    #[test]
    fn diagnosticos_redactan_valores_contextuales_y_multilinea() {
        for (raw, sensitive) in [
            ("Error 401: token: ficticioA", "ficticioA"),
            ("key =\t ficticioB", "ficticioB"),
            ("password:\r\nficticioC", "ficticioC"),
            ("Authorization:\tBearer ficticioD", "ficticioD"),
            ("Bearer\r\nficticioE", "ficticioE"),
            ("Authorization: Basic\r\nficticioF", "ficticioF"),
            (r#"{"api_key": "ficticioG con espacios", "code": 401}"#, "ficticioG con espacios"),
            (r#"{"accessToken":"ficticioH\"con escape"}"#, "ficticioH"),
            (r#"error {\"token\":\"ficticioI\"}"#, "ficticioI"),
            ("--api-key 'ficticioJ con espacios'", "ficticioJ con espacios"),
            ("OPENAI_API_KEY=ficticioK", "ficticioK"),
            ("password=ficticioL&resto", "ficticioL&resto"),
            ("X-API-Key:\tficticioM", "ficticioM"),
            ("Cookie: sid=ficticioN\r\n\tother=ficticioN", "ficticioN"),
            ("refresh_token = 'ficticioÑ sin cierre", "ficticioÑ"),
        ] {
            let redacted = redact_secrets(raw);
            assert!(redacted.contains("[oculto]"), "{raw:?}");
            assert!(!redacted.contains(sensitive), "{redacted:?}");
            assert_eq!(redact_secrets(&redacted), redacted, "saneado repetido");
        }
        let safe = redact_secrets("Error de red: token expired\nNo se pudo conectar.");
        assert_eq!(safe, "Error de red: token expired\nNo se pudo conectar.");
        let safe = redact_secrets(r#"{"token":"ficticio", "status":401}"#);
        assert!(safe.contains(r#""status":401"#));
        let d = provider_diagnostic("Error 401: token: ficticio", "fallback");
        assert!(d.starts_with("La sesión del proveedor no está disponible."));
        assert!(!d.contains("ficticio"));
    }

    #[test]
    fn diagnostico_saneado_se_persiste_sin_valor_en_mensaje_y_cola() {
        let db = Db::open_memory().unwrap();
        db.create_project("p", "Prueba", ".").unwrap();
        db.create_conversation("c", "p", None).unwrap();
        let input = queue::QueuedInput {
            request: request("codex"),
            target: queue::ProviderTarget { account_id: None, label: "Prueba".into(), config_dir: None },
            attachments: vec![], identity: None, resolved_model: None, effective_effort: None, capture_error: None,
        };
        db.enqueue("q", "p", &input, false).unwrap();
        let head = db.queue("c").unwrap().entries.remove(0);
        let (_, assistant) = db.start_messages(&head.input.request, Some(&head), &Value::Null, &[]).unwrap().unwrap();
        let diagnostic = provider_diagnostic("Error 401: api_key:\tvalorFicticio", "fallback");
        let safe = redact_secrets(&diagnostic);
        let saved = db.finish_run("c", &assistant.id, Some("q"), "", &json!([]), "failed", Some(&safe), &Value::Null, None).unwrap();
        let stored = db.get_message(&assistant.id).unwrap();
        let queue = db.queue("c").unwrap();
        for error in [saved.error.as_deref(), stored.error.as_deref(), queue.entries[0].detail.as_deref()] {
            let error = error.unwrap();
            assert!(error.contains("[oculto]"));
            assert!(!error.contains("valorFicticio"));
        }
    }

    #[test]
    fn permisos_validos_solo_para_su_proveedor() {
        let claude = Permissions { mode: Some("plan".into()), ..Default::default() };
        let codex = Permissions { sandbox: Some("read-only".into()), approval: Some("never".into()), ..Default::default() };
        assert!(claude.validate("claude").is_ok());
        assert!(codex.validate("codex").is_ok());
        assert!(claude.validate("codex").is_err());
        assert!(codex.validate("claude").is_err());
        assert!(Permissions { mode: Some("yolo".into()), ..Default::default() }.validate("claude").is_err());
        assert!(Permissions { approval: Some("on-failure".into()), ..Default::default() }.validate("codex").is_err());
        // Un encargo anterior a la 1.0.9 (sin permisos) sigue siendo válido y usa los ajustes globales.
        let old: SendRequest = serde_json::from_value(json!({
            "conversationId": "c", "agent": "codex", "model": "m", "effort": null, "text": "hola", "attachments": []
        })).unwrap();
        assert!(old.permissions.is_none() && old.validate().is_ok());
    }

    #[test]
    fn bifurcacion_pendiente_solo_con_la_misma_cuenta() {
        let plan = json!({ "state": "pending", "sessionId": "t1", "anchor": "turn-1", "lastSeq": 4, "accountId": null });
        assert_eq!(pending_fork(&plan, None), Some(NativeFork { session_id: "t1".into(), anchor: Some("turn-1".into()), last_seq: 4 }));
        assert_eq!(pending_fork(&plan, Some("otra")), None);
        assert_eq!(pending_fork(&json!({ "state": "rebuild" }), None), None);
        assert_eq!(pending_fork(&json!({ "state": "native", "sessionId": "t1" }), None), None);
        let import = json!({ "state": "pending", "sessionId": "s", "anchor": null, "lastSeq": 7, "accountId": "a" });
        assert_eq!(pending_fork(&import, Some("a")).unwrap().anchor, None);
    }

    #[test]
    fn upsert_conserva_salida_acumulada() {
        let mut st = RunState::default();
        st.upsert(json!({"id":"c1","kind":"command","status":"running","command":"ls"}));
        st.append_output("c1", "a\n");
        st.append_output("c1", "b\n");
        st.upsert(json!({"id":"c1","status":"completed","exitCode":0,"output":null}));
        let it = st.get("c1").unwrap();
        assert_eq!(it["output"], "a\nb\n");
        assert_eq!(it["status"], "completed");
    }

    #[test]
    fn deltas_acumulan_texto_y_acotan_la_salida_en_vivo() {
        let mut st = RunState::default();
        // Sin elemento previo se crea; con el campo vacío o nulo se empieza por el delta.
        st.append_text("t", "text", "ñ");
        st.append_text("t", "text", "andú 🦤");
        st.upsert(json!({"id":"n","kind":"text","text":null}));
        st.append_text("n", "text", "x");
        assert_eq!((st.get("t").unwrap()["text"].clone(), st.get("n").unwrap()["text"].clone()), (json!("ñandú 🦤"), json!("x")));
        st.append_output("ausente", "nada");
        assert!(st.get("ausente").is_none());

        st.upsert(json!({"id":"c","kind":"command","output":null}));
        st.append_output("c", "inicio");
        st.append_output("c", &"é".repeat(99_997));
        assert_eq!(st.get("c").unwrap()["output"].as_str().unwrap().len(), 200_000, "justo en el límite no se recorta");
        st.append_output("c", "fin");
        let output = st.get("c").unwrap()["output"].as_str().unwrap().to_owned();
        // 150.000 bytes desde el final caerían a mitad de una «é»: se recorta en el carácter siguiente.
        assert_eq!(output.len(), 149_999);
        assert!(output.starts_with('é') && output.ends_with("éfin"));
        // Primer delta ya por encima del límite.
        st.upsert(json!({"id":"g","kind":"command"}));
        st.append_output("g", &"a".repeat(200_001));
        assert_eq!(st.get("g").unwrap()["output"].as_str().unwrap().len(), 150_000);
    }

    #[test]
    fn contenido_une_bloques_de_texto() {
        let mut st = RunState::default();
        st.append_text("t1", "text", "Hola");
        st.append_text("t1", "text", " mundo");
        st.upsert(json!({"id":"r","kind":"reasoning","text":"pienso"}));
        st.append_text("t2", "text", "Fin");
        assert_eq!(st.content(), "Hola mundo\n\nFin");
    }

    #[test]
    fn titulo_automatico() {
        assert_eq!(auto_title("\n  Arregla el login  \nmás"), "Arregla el login");
        assert!(auto_title(&"a".repeat(80)).ends_with('…'));
        assert!(auto_title(&"palabra ".repeat(20)).chars().count() <= 61);
    }

    #[test]
    fn titulo_automatico_limpia_ruido() {
        assert_eq!(
            auto_title("<system-reminder>contexto\nlargo</system-reminder>\n## arregla el **login** de C:\\Users\\ana\\proyecto\\src\\auth\\Login.tsx"),
            "Arregla el login de Login.tsx"
        );
        assert_eq!(auto_title("```ts\nconst x = 1;\n```\nPor qué falla esto?"), "Por qué falla esto?");
        assert_eq!(auto_title("- revisa https://www.example.com/a/b?c=1 por favor"), "Revisa example.com por favor");
        assert_eq!(auto_title("1. Añade `useMemo` en el componente"), "Añade useMemo en el componente");
        assert_eq!(auto_title("```\nsolo código\n```"), "");
        assert_eq!(auto_title("/review"), "/review");
        assert_eq!(
            auto_title("Necesito que revises el flujo de autenticación completo. Además quiero tests y documentación nueva"),
            "Necesito que revises el flujo de autenticación completo."
        );
        assert_eq!(auto_title("Mira <img src=x> esto"), "Mira esto");
        // 1.0.30: una etiqueta que solo empieza igual no impide quitar el bloque real posterior.
        assert_eq!(auto_title("<contextual-note> <context>secreto del sistema</context>Revisa el login"), "Revisa el login");
        assert_eq!(auto_title("Usa <systemd> y <system>no mostrar</system> ahora"), "Usa y ahora");
    }

    #[test]
    fn analitica_clasifica_modelos_google_y_textos_de_cuota() {
        assert!(matches!(analytics_model("claude", "haiku"), AnalyticsModel::ClaudeHaiku));
        assert!(matches!(analytics_model("codex", "gpt-6-luna"), AnalyticsModel::CodexGpt6));
        assert!(matches!(analytics_model("google", "gemini-4-neon-high"), AnalyticsModel::GoogleNeon));
        assert!(matches!(analytics_model("google", "gemini-4-carbon-medium"), AnalyticsModel::GoogleCarbon));
        assert!(matches!(analytics_model("google", "gemini-4-hydrogen-low"), AnalyticsModel::GoogleHydrogen));
        assert!(matches!(analytics_model("google", "gemini-pro-orchestrator-1"), AnalyticsModel::GoogleOrchestrator));
        assert!(matches!(analytics_model("google", "partner-custom-1"), AnalyticsModel::GoogleOther));
        assert!(is_quota_error_text("HTTP 429: usageLimitExceeded"));
        assert!(!is_quota_error_text("Connection reset by peer"));
    }

    #[test]
    fn la_telemetria_clasifica_errores_y_modelos_sin_perder_el_proveedor() {
        let code = |text: &str| classify_turn_error(Some(text)).map(|e| e.key());
        assert_eq!(code("No se encontró la CLI de Claude Code. Revisa Ajustes → Agentes."), Some("cli_not_found"));
        assert_eq!(code(&provider_diagnostic("401 Unauthorized", "x")), Some("cli_auth_error"));
        assert_eq!(code("turn/start: sin respuesta de Codex App Server"), Some("stream_timeout"));
        assert_eq!(code("exit code 1"), Some("cli_nonzero_exit"));
        assert_eq!(classify_turn_error(None).map(|e| e.key()), Some("cli_nonzero_exit"));
        // Coincidencias parciales que no son autenticación ni una CLI ausente.
        for text in ["error in src/author.rs", "model not found", "file not found: oauth.ts"] {
            assert_eq!(code(text), Some("cli_nonzero_exit"), "{text}");
        }
        assert_eq!(code("HTTP 429: usageLimitExceeded"), None);
        for (agent, model, key) in [("claude", "sonnet[1m]", "claude_sonnet"), ("claude", "claude-fable-5-2", "claude_other"),
            ("claude", "", "claude_other"), ("codex", "", "codex_other"), ("codex", "gpt-6-luna", "codex_gpt6"), ("google", "agy", "google_other")] {
            assert_eq!(analytics_model(agent, model).key(), key, "{agent}/{model}");
        }
    }

    #[test]
    fn aislamiento_estricto_de_sesion_nativa_por_proveedor() {
        let claude_sess = crate::db::ProviderSession {
            conversation_id: "conv-1".into(),
            agent: "claude".into(),
            session_id: "sess-claude-1".into(),
            last_seq: 4,
            account_id: Some("acct-1".into()),
            uncertain_seq: None,
            native_context: json!({}),
        };
        assert!(isolated_provider_session(Some(claude_sess.clone()), "codex", Some("acct-1")).is_none());
        assert!(isolated_provider_session(Some(claude_sess.clone()), "google", Some("acct-1")).is_none());
        assert!(isolated_provider_session(Some(claude_sess.clone()), "claude", Some("acct-2")).is_none());

        let blank_sess = crate::db::ProviderSession { session_id: "   ".into(), ..claude_sess.clone() };
        assert!(isolated_provider_session(Some(blank_sess), "claude", Some("acct-1")).is_none());

        let matched = isolated_provider_session(Some(claude_sess), "claude", Some("acct-1"));
        assert_eq!(matched.map(|s| s.session_id), Some("sess-claude-1".into()));
    }

    #[test]
    fn merge_live_usage_evita_sobrescrituras_a_la_baja_en_streaming() {
        let prev = json!({
            "contextTokens": 48_000,
            "contextWindow": 200_000,
            "maxOutputTokens": 16_000,
            "sessionId": "s-1"
        });
        // Evento parcial con 0 y sin contextWindow/sessionId: conserva valores anteriores
        let drop_zero = merge_live_usage(&prev, json!({ "contextTokens": 0, "outputTokens": 120 }));
        assert_eq!(drop_zero["contextTokens"], 48_000);
        assert_eq!(drop_zero["contextWindow"], 200_000);
        assert_eq!(drop_zero["sessionId"], "s-1");

        // Evento con valor inferior: no retrocede salvo compactación
        let lower = merge_live_usage(&prev, json!({ "contextTokens": 1_200 }));
        assert_eq!(lower["contextTokens"], 48_000);

        // Una época de compactación posterior sí puede descender…
        let compacted = merge_live_usage(&prev, json!({ "contextTokens": 12_000, "compactionEpoch": 1 }));
        assert_eq!(compacted["contextTokens"], 12_000);
        assert_eq!(compacted["compactionEpoch"], 1);
        // …y dentro de esa época vuelve a ser monótona y conserva la marca.
        let same_epoch = merge_live_usage(&compacted, json!({ "contextTokens": 0, "outputTokens": 9 }));
        assert_eq!(same_epoch["contextTokens"], 12_000);
        assert_eq!(same_epoch["compactionEpoch"], 1);
        // Tras compactar sin lectura del proveedor (Codex), la ocupación queda desconocida, no a 0.
        let unknown = merge_live_usage(&prev, json!({ "contextTokens": null, "compactionEpoch": 1 }));
        assert!(unknown["contextTokens"].is_null());
        assert_eq!(unknown["contextWindow"], 200_000);
        let next = merge_live_usage(&unknown, json!({ "contextTokens": 9_000, "compactionEpoch": 1 }));
        assert_eq!(next["contextTokens"], 9_000);
    }

    #[tokio::test]
    async fn cuotas_en_paralelo_no_bloquean_proveedores_rapidos() {
        let t0 = Instant::now();
        let (c, x, g) = refresh_providers_parallel(
            Duration::from_millis(120),
            async { Ok(json!({ "ok": "claude" })) },
            async {
                tokio::time::sleep(Duration::from_millis(500)).await;
                Ok(json!({ "ok": "codex" }))
            },
            async { Ok(json!({ "ok": "google" })) },
        )
        .await;
        let elapsed = t0.elapsed();
        assert!(elapsed < Duration::from_millis(320), "tardó demasiado: {elapsed:?}");
        assert_eq!(c.unwrap()["ok"], "claude");
        assert!(x.is_err(), "el proveedor lento debe expirar por timeout");
        assert_eq!(g.unwrap()["ok"], "google");
    }

    #[test]
    fn lectura_de_cuota_reciente_evita_otro_subproceso() {
        let now = 1_000_000;
        assert!(quota_reading_is_recent(Some(now - 1), now));
        assert!(quota_reading_is_recent(Some(now - QUOTA_FRESH_MS + 1), now));
        assert!(!quota_reading_is_recent(Some(now - QUOTA_FRESH_MS), now));
        assert!(!quota_reading_is_recent(None, now));
        // Un reloj que retrocede no convierte una lectura futura en «reciente».
        assert!(!quota_reading_is_recent(Some(now + 5_000), now));
        assert!(QUOTA_TIMEOUT < Duration::from_secs(5), "el backend expira antes que la interfaz");
    }
}
