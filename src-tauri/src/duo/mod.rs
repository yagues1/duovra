//! Duo Mode (1.0.13): Claude piensa, Codex construye y Duovra los conecta.
//!
//! Una ejecución Duo es una secuencia de fases dentro de una conversación normal:
//! planificación (Claude, solo lectura) → construcción (Codex) → validación (Duovra) →
//! revisión (Claude, solo lectura) → corrección (Codex) → … Cada fase es un turno ordinario de Duovra
//! (`Studio::start_run_for`), así que reutiliza adaptadores, streaming, permisos, cancelación, contexto
//! compartido, memoria, Activity Center y persistencia de mensajes. Este módulo solo coordina:
//!
//! - **Estado persistente** en SQLite (`db::duo`) con compare-and-set y tabla de transiciones
//!   (`state`). La interfaz nunca es la fuente de verdad.
//! - **Un único avance a la vez** por ejecución (cerrojo asíncrono por ejecución) y descarte de
//!   eventos tardíos, duplicados o de otra fase.
//! - **Sin relanzar nada solo** tras un cierre inesperado: `db::recover_duo` deja la ejecución en un
//!   punto seguro y el usuario decide.
//! - **Sin ampliar permisos**: las fases de Claude usan el modo `manual` en modo restringido, con
//!   solo `Read`, `Grep` y `Glob`, sin MCP (ver `agents/claude.rs`), y Duovra comprueba que el árbol de Git no cambie; la
//!   fase de Codex usa los permisos de Codex que el usuario eligió.
//! - **Sin coordinación externa**: no hay servicios, MCP ni API propia; solo las CLI oficiales.

pub mod contract;
pub mod evidence;
pub mod handoff;
pub mod state;
#[cfg(test)]
mod sim_tests;
#[cfg(test)]
mod real_tests;

use anyhow::{anyhow, bail, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::Emitter;

use crate::agents::{Permissions, SendRequest, Studio};
use crate::db::duo::{DuoPhase, DuoRun, NewDuo, NewPhase};
use crate::util::{new_id, now_ms};

/// Vínculo de un turno de Duovra con su fase Duo. Viaja en `SendRequest` (nunca desde la interfaz).
#[derive(Debug, Clone, PartialEq)]
pub struct Binding {
    pub duo_id: String,
    pub phase_id: String,
    pub kind: String,
    /// Fase de solo lectura: Duovra desactiva las herramientas de escritura y deniega las que lleguen.
    pub read_only: bool,
    /// Texto visible del mensaje de la fase (el título automático y la vista compacta lo usan).
    pub display: String,
    /// Sesión nueva del proveedor (1.0.14): la revisión no reanuda la sesión de planificación, que
    /// arrastra en cada turno todo lo que el arquitecto leyó. Los reintentos de formato sí la reanudan.
    pub fresh_session: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleConfig {
    pub model: String,
    #[serde(default)]
    pub agent: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
}

fn default_approval() -> String { "manual".into() }
fn default_cycles() -> i64 { 3 }
fn default_retries() -> i64 { 1 }

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuoConfig {
    pub architect: RoleConfig,
    pub builder: RoleConfig,
    pub reviewer: RoleConfig,
    /// `manual`: Codex no empieza sin aprobar el plan. `auto`: continúa si el plan es válido y no hay
    /// decisiones bloqueantes ni operaciones sensibles no pedidas.
    #[serde(default = "default_approval")]
    pub approval: String,
    #[serde(default = "default_cycles")]
    pub max_cycles: i64,
    /// Duración máxima opcional (1.0.14: sin límite por defecto). La protección frente a fases
    /// bloqueadas es la vigilancia de inactividad (`STALL_MS`), no un límite de duración total.
    #[serde(default)]
    pub max_minutes: Option<i64>,
    /// Reintentos técnicos de formato (contrato no válido) por fase.
    #[serde(default = "default_retries")]
    pub max_retries: i64,
    /// Presupuesto de tokens (entrada + salida) cuando los proveedores los informan.
    #[serde(default)]
    pub token_budget: Option<i64>,
    /// Permisos de Codex para construir y corregir (los del compositor si no se indican).
    #[serde(default)]
    pub builder_permissions: Option<Permissions>,
    #[serde(default)]
    pub claude_permissions: Option<Permissions>,
    /// Cuentas congeladas al empezar (las rellena Duovra).
    #[serde(default)]
    pub claude_account: Option<String>,
    #[serde(default)]
    pub codex_account: Option<String>,
}

impl DuoConfig {
    pub fn validate(&self) -> Result<()> { self.validate_for(false) }

    fn validate_for(&self, quick: bool) -> Result<()> {
        if !["manual", "auto"].contains(&self.approval.as_str()) {
            bail!("Modo de aprobación del plan no admitido.");
        }
        if !(0..=10).contains(&self.max_cycles) {
            bail!("El máximo de ciclos debe estar entre 0 y 10.");
        }
        if self.max_minutes.is_some_and(|m| !(5..=480).contains(&m)) {
            bail!("La duración máxima debe estar entre 5 y 480 minutos.");
        }
        if !(0..=3).contains(&self.max_retries) {
            bail!("Los reintentos técnicos deben estar entre 0 y 3.");
        }
        if self.token_budget.is_some_and(|b| b < 10_000) {
            bail!("El presupuesto de tokens debe ser de al menos 10 000.");
        }
        for (role, cfg) in [("arquitecto", &self.architect), ("constructor", &self.builder), ("revisor", &self.reviewer)] {
            if quick && role == "revisor" { continue; }
            if cfg.agent.as_deref().is_some_and(|a| !["claude", "codex"].contains(&a)) { bail!("Agente de Duo no admitido."); }
            if cfg.model.trim().is_empty() {
                bail!("Elige un modelo para el {role}.");
            }
        }
        if let Some(p) = &self.claude_permissions { p.validate("claude")?; }
        if let Some(p) = &self.builder_permissions {
            p.validate("codex")?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRequest {
    pub conversation_id: String,
    pub text: String,
    pub modality: String,
    pub config: DuoConfig,
    #[serde(default)]
    pub attachments: Vec<String>,
}

/// Estado compartido del coordinador dentro de `Studio`.
#[derive(Default)]
pub struct Coordinator {
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Ejecuciones con vigilancia de inactividad activa (una tarea por ejecución).
    guarded: Mutex<std::collections::HashSet<String>>,
}

impl Coordinator {
    fn lock_for(&self, duo_id: &str) -> Arc<tokio::sync::Mutex<()>> {
        self.locks.lock().entry(duo_id.to_owned()).or_default().clone()
    }

    fn forget(&self, duo_id: &str) {
        self.locks.lock().remove(duo_id);
    }

    /// Registra la vigilancia de inactividad de una ejecución. `false` si ya tenía una.
    fn guard(&self, duo_id: &str) -> bool {
        self.guarded.lock().insert(duo_id.to_owned())
    }

    fn unguard(&self, duo_id: &str) {
        self.guarded.lock().remove(duo_id);
    }
}

/// Vista completa para la interfaz: ejecución, fases y fases enlazadas con su mensaje.
pub fn view(studio: &Studio, run: &DuoRun) -> Result<Value> {
    let phases = studio.db.duo_phases(&run.id)?;
    Ok(json!({ "run": run, "phases": phases }))
}

fn emit(studio: &Studio, run: &DuoRun) {
    match view(studio, run) {
        Ok(v) => { let _ = studio.app.emit("duo-event", v); }
        Err(err) => eprintln!("Duo: no se pudo preparar la vista: {err}"),
    }
}

fn step_of(kind: &str) -> &'static str {
    match kind {
        state::PHASE_PLAN => state::STEP_PLAN,
        state::PHASE_BUILD => state::STEP_BUILD,
        state::PHASE_REVIEW => state::STEP_REVIEW,
        _ => state::STEP_FIX,
    }
}

fn agent_of<'a>(cfg: &'a DuoConfig, kind: &str) -> &'a str {
    match kind {
        state::PHASE_PLAN => cfg.architect.agent.as_deref().unwrap_or("claude"),
        state::PHASE_REVIEW => cfg.reviewer.agent.as_deref().unwrap_or("claude"),
        _ => cfg.builder.agent.as_deref().unwrap_or("codex"),
    }
}

/// Nunca reutiliza el hilo de solo lectura como hilo de construcción del mismo proveedor.
fn fresh_phase_session(cfg: &DuoConfig, kind: &str, attempt: i64) -> bool {
    let agent=agent_of(cfg,kind);
    let default=if matches!(kind,state::PHASE_BUILD|state::PHASE_FIX) {"codex"} else {"claude"};
    (attempt==0 && (kind==state::PHASE_REVIEW || agent!=default))
        || (kind==state::PHASE_BUILD && agent==agent_of(cfg,state::PHASE_PLAN))
        || (kind==state::PHASE_FIX && agent==agent_of(cfg,state::PHASE_REVIEW))
}

/// Plazo de la ejecución a partir de la duración máxima opcional.
fn deadline_from(minutes: Option<i64>) -> Option<i64> {
    minutes.map(|m| now_ms() + m * 60_000)
}

fn config_of(run: &DuoRun) -> Result<DuoConfig> {
    serde_json::from_value(run.config.clone()).map_err(|e| anyhow!("Configuración de Duo no válida: {e}"))
}

// ---------- Inicio ----------

fn check_model(catalog: &Value, agent: &str, role: &str, cfg: &RoleConfig) -> Result<()> {
    let models = catalog["models"].as_array().cloned().unwrap_or_default();
    let Some(model) = models.iter().find(|m| m["id"] == cfg.model.as_str()) else {
        let names: Vec<String> = models.iter().take(6).filter_map(|m| m["label"].as_str().or(m["id"].as_str()).map(str::to_owned)).collect();
        bail!("El modelo «{}» del {role} no figura en el catálogo de {agent} de esta cuenta. Disponibles: {}.", cfg.model, names.join(", "));
    };
    if let Some(effort) = &cfg.effort {
        let efforts: Vec<&str> = model["efforts"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        if !efforts.is_empty() && !efforts.contains(&effort.as_str()) {
            bail!("El esfuerzo «{effort}» no está disponible para «{}» ({role}).", cfg.model);
        }
    }
    Ok(())
}

/// Comprueba la configuración frente a los catálogos reales (sin coste: `initialize` / `model/list`).
async fn check_models(studio: &Arc<Studio>, cfg: &DuoConfig, quick: bool) -> Result<()> {
    let claude_target = studio.provider_target("claude", cfg.claude_account.as_deref())?;
    let codex_target = studio.provider_target("codex", cfg.codex_account.as_deref())?;
    let claude = crate::agents::capabilities::catalog(studio, "claude", false, claude_target).await
        .map_err(|e| anyhow!("Claude Code no está disponible para Duo Mode: {e:#}"))?;
    let codex = crate::agents::capabilities::catalog(studio, "codex", false, codex_target).await
        .map_err(|e| anyhow!("Codex no está disponible para Duo Mode: {e:#}"))?;
    for (kind, role, config) in [(state::PHASE_PLAN, "arquitecto", &cfg.architect), (state::PHASE_REVIEW, "revisor", &cfg.reviewer), (state::PHASE_BUILD, "constructor", &cfg.builder)] {
        if quick && kind == state::PHASE_REVIEW { continue; }
        let agent = agent_of(cfg, kind);
        check_model(if agent == "claude" { &claude } else { &codex }, agent, role, config)?;
    }
    Ok(())
}

pub async fn start(studio: &Arc<Studio>, req: StartRequest) -> Result<Value> {
    if !state::MODALITIES.contains(&req.modality.as_str()) {
        bail!("Modalidad de Duo no admitida.");
    }
    if req.text.trim().is_empty() {
        bail!("Describe qué quieres que planifiquen y construyan.");
    }
    if !req.attachments.is_empty() {
        bail!("Duo Mode no admite adjuntos en esta versión. Envía el mensaje sin adjuntos o usa un agente individual.");
    }
    let mut cfg = req.config.clone();
    cfg.validate_for(req.modality == "quick")?;
    let conv = studio.db.get_conversation(&req.conversation_id)?;
    let root = studio.db.conversation_root(&conv.id)?;
    if !PathBuf::from(&root).is_dir() {
        bail!("La carpeta del proyecto no existe: {root}");
    }
    studio.duo_conversation_ready(&conv.id)?;
    // Cuentas congeladas: cada fase usa la misma cuenta aunque cambie la selección activa.
    cfg.claude_account = studio.active_provider_target("claude")?.account_id;
    cfg.codex_account = studio.active_provider_target("codex")?.account_id;
    if cfg.builder_permissions.is_none() {
        cfg.builder_permissions = Some(Permissions {
            sandbox: Some(studio.setting_str("codex.sandbox", "workspace-write")),
            approval: Some(studio.setting_str("codex.approvalPolicy", "on-request")),
            ..Default::default()
        });
    }
    check_models(studio, &cfg, req.modality == "quick").await?;
    let baseline = evidence::git_state(&PathBuf::from(&root)).await.unwrap_or(Value::Null);
    let id = new_id();
    let config = serde_json::to_value(&cfg)?;
    let run = studio.db.duo_create(NewDuo {
        id: &id, conversation_id: &conv.id, project_id: &conv.project_id, worktree_id: conv.worktree_id.as_deref(),
        root: &root, modality: &req.modality, config: &config, request: req.text.trim(), baseline: &baseline,
        deadline: deadline_from(cfg.max_minutes),
    })?;
    // Telemetría: cada fase es un turno normal y ya cuenta con el contrato vigente (mensaje y familia de
    // modelo). Duo no tiene categoría propia y no se asigna a otra que la falsearía.
    let lock = studio.duo.lock_for(&run.id);
    let _guard = lock.lock().await;
    let run = advance(studio, run, state::STEP_PLAN, None).await?;
    watchdog(studio, &run);
    view(studio, &run)
}

/// Historial sin los mensajes de una ejecución Duo (1.0.14): cada mensaje de usuario de una fase lleva
/// en su nota el vínculo `duo.duoId`, y la respuesta del agente es el mensaje que le sigue.
pub fn without_run(history: &[crate::db::Message], duo_id: &str) -> Vec<crate::db::Message> {
    let mut out = Vec::with_capacity(history.len());
    let mut skip_reply = false;
    for m in history {
        let ours = m.role == "user" && m.context_note["duo"]["duoId"].as_str() == Some(duo_id);
        if ours { skip_reply = true; continue; }
        if skip_reply && m.role == "assistant" { skip_reply = false; continue; }
        skip_reply = false;
        out.push(m.clone());
    }
    out
}

// ---------- Fases ----------

/// Construye y lanza una fase. Debe llamarse con el cerrojo de la ejecución.
async fn start_phase(studio: &Arc<Studio>, run: DuoRun, kind: &str, attempt: i64, extra: Option<&str>) -> Result<DuoRun> {
    start_phase_inner(studio, run, kind, attempt, extra, None).await
}

#[derive(Clone, Copy)]
enum ReviewRestart { Resume, Repeat }

async fn start_phase_inner(studio: &Arc<Studio>, run: DuoRun, kind: &str, attempt: i64, extra: Option<&str>, restart: Option<ReviewRestart>) -> Result<DuoRun> {
    let cfg = config_of(&run)?;
    let agent = agent_of(&cfg, kind);
    let role = match kind {
        state::PHASE_PLAN => &cfg.architect,
        state::PHASE_REVIEW => &cfg.reviewer,
        _ => &cfg.builder,
    };
    // El espacio de la conversación debe seguir siendo el mismo (proyecto y worktree).
    let conv = studio.db.get_conversation(&run.conversation_id)?;
    let root = studio.db.conversation_root(&conv.id)?;
    if conv.project_id != run.project_id || conv.worktree_id != run.worktree_id || !crate::worktrees::same_path(&root, &run.root) {
        if kind == state::PHASE_REVIEW { bail!("El proyecto o el worktree de la revisión cambió."); }
        return intervene(studio, run, step_of(kind), "El proyecto o el worktree de la conversación cambió. Duo no continúa en otro espacio.").await;
    }
    if kind == state::PHASE_REVIEW { validate_review(studio, &run, &cfg).await?; }
    let root_path = PathBuf::from(&root);
    let git = if kind == state::PHASE_REVIEW { None } else { evidence::git_state(&root_path).await };
    let phases = studio.db.duo_phases(&run.id)?;
    let pending: Vec<Value> = run.instructions.as_array().into_iter().flatten()
        .filter(|i| i["deliveredTo"].is_null()).cloned().collect();
    let plan: Option<contract::Plan> = serde_json::from_value(run.plan.clone()).ok();
    let cycle = if kind == state::PHASE_FIX { run.cycles + 1 } else { run.cycles };
    let prompt = match kind {
        state::PHASE_PLAN if attempt > 0 => handoff::repair("plan", &extra.map(|e| serde_json::from_str(e).unwrap_or(Value::Null)).unwrap_or(Value::Null)),
        state::PHASE_PLAN => handoff::architect(&run, git.as_ref(), extra, &pending,agent),
        state::PHASE_REVIEW if attempt > 0 => handoff::repair("review", &extra.map(|e| serde_json::from_str(e).unwrap_or(Value::Null)).unwrap_or(Value::Null)),
        state::PHASE_BUILD => {
            let plan = plan.as_ref().ok_or_else(|| anyhow!("No hay un plan validado para construir."))?;
            handoff::builder(&run, plan, git.as_ref(), &pending)
        }
        state::PHASE_REVIEW => {
            let plan = plan.as_ref().ok_or_else(|| anyhow!("No hay un plan validado para revisar."))?;
            let built = phases.iter().rev().find(|p| (p.kind == state::PHASE_BUILD || p.kind == state::PHASE_FIX) && p.status == "done")
                .ok_or_else(|| anyhow!("No hay una construcción terminada que revisar."))?;
            let report: Option<contract::Report> = serde_json::from_value(built.contract.clone()).ok();
            let raw = built.message_id.as_deref().and_then(|m| studio.db.get_message(m).ok()).map(|m| m.content).unwrap_or_default();
            handoff::reviewer(&run, plan, report.as_ref(), &raw, &built.evidence, run.cycles,agent)
        }
        _ => {
            let plan = plan.as_ref().ok_or_else(|| anyhow!("No hay un plan validado."))?;
            let continuing = extra == Some(CONTINUE);
            let review = phases.iter().rev().find(|p| p.kind == state::PHASE_REVIEW && p.status == "done")
                .and_then(|p| serde_json::from_value::<contract::Review>(p.contract.clone()).ok());
            let report = phases.iter().rev().find(|p| (p.kind == state::PHASE_BUILD || p.kind == state::PHASE_FIX) && p.status == "done")
                .and_then(|p| serde_json::from_value::<contract::Report>(p.contract.clone()).ok());
            if review.is_none() && !continuing {
                bail!("No hay una revisión válida con hallazgos que corregir.");
            }
            handoff::fixer(&run, plan, review.as_ref(), report.as_ref(), cycle, cfg.max_cycles, &pending, continuing)
        }
    };
    let read_only = state::read_only_phase(kind);
    let before = if read_only { evidence::fingerprint(&root_path).await } else { None };
    let phase_id = new_id();
    let delivered: Vec<Value> = pending.iter().map(|i| i["id"].clone()).collect();
    studio.db.duo_insert_phase(&run.id, NewPhase {
        id: &phase_id, kind, cycle, attempt, agent, model: &role.model, effort: role.effort.as_deref(), instructions: &json!(pending),
    })?;
    studio.db.duo_update_phase(&phase_id, |p| { p.evidence = json!({ "before": before }); })?;
    let run = studio.db.duo_update(&run.id, run.revision, |r| {
        r.set_state(state::phase_state(kind))?;
        if let Some(restart) = restart {
            if matches!(restart, ReviewRestart::Repeat) { r.retries = 0; }
            r.deadline = deadline_from(cfg.max_minutes);
            r.limit_reached = None;
        }
        r.current_phase = Some(phase_id.clone());
        r.resume = None;
        r.detail = None;
        if kind == state::PHASE_FIX { r.cycles = cycle; }
        for i in r.instructions.as_array_mut().into_iter().flatten() {
            if delivered.contains(&i["id"]) && i["deliveredTo"].is_null() {
                i["deliveredTo"] = json!(phase_id);
            }
        }
        Ok(())
    })?;
    let display = if kind == state::PHASE_FIX && extra == Some(CONTINUE) {
        "Duovra pide al constructor completar lo pendiente".to_owned()
    } else {
        handoff::display(kind, &run, cycle, attempt)
    };
    let permissions = if agent == "codex" && read_only {
        Permissions { sandbox: Some("read-only".into()), approval: Some("never".into()), ..Default::default() }
    } else if agent == "claude" && !read_only {
        cfg.claude_permissions.clone().unwrap_or(Permissions { mode: Some("manual".into()), ..Default::default() })
    } else if agent == "claude" {
        Permissions { mode: Some("manual".into()), ..Default::default() }
    } else {
        cfg.builder_permissions.clone().unwrap_or_default()
    };
    let request = SendRequest {
        conversation_id: run.conversation_id.clone(), agent: agent.into(), model: role.model.clone(), effort: role.effort.clone(),
        text: prompt, attachments: vec![], speed: None, permissions: Some(permissions), purpose: None, work_mode: None,
        approved_plan: None, review: None, provider_command: false,
        // Los mensajes normales encolados esperan a que Duo termine: la fase va por delante de ellos.
        // Las pausas de revisión (reinicio, almacenamiento, intervención) siguen bloqueando el inicio.
        ahead_of_queue: true,
        duo: Some(Binding {
            duo_id: run.id.clone(), phase_id: phase_id.clone(), kind: kind.into(), read_only, display,
            fresh_session: fresh_phase_session(&cfg, kind, attempt),
        }),
    };
    let account = if agent == "claude" { cfg.claude_account.as_deref() } else { cfg.codex_account.as_deref() };
    let started = studio.provider_target(agent, account).and_then(|target| studio.start_duo_run(request, target));
    match started {
        Ok(started) => {
            let user_id = started["userMessage"]["id"].as_str().map(str::to_owned);
            let message_id = started["assistantMessage"]["id"].as_str().map(str::to_owned);
            let run_id = started["runId"].as_str().map(str::to_owned);
            studio.db.duo_update_phase(&phase_id, |p| {
                if p.status == "starting" { p.status = "running".into(); }
                p.run_id = run_id.clone();
                p.user_message_id = user_id.clone();
                p.message_id = message_id.clone();
            })?;
            let run = if run.anchor_message_id.is_none() {
                studio.db.duo_update(&run.id, run.revision, |r| { r.anchor_message_id = user_id.clone(); Ok(()) })?
            } else { run };
            emit(studio, &run);
            Ok(run)
        }
        Err(err) => {
            let text = crate::agents::redact_secrets(&format!("{err:#}"));
            let _ = studio.db.duo_update_phase(&phase_id, |p| { p.status = "failed".into(); p.error = Some(text.clone()); });
            // Las instrucciones no llegaron: vuelven a quedar pendientes.
            let run = studio.db.duo_update(&run.id, run.revision, |r| {
                for i in r.instructions.as_array_mut().into_iter().flatten() {
                    if i["deliveredTo"] == json!(phase_id) { i["deliveredTo"] = Value::Null; }
                }
                Ok(())
            })?;
            let detail = format!("No se pudo iniciar la fase: {text}");
            let run = intervene(studio, run, step_of(kind), &detail).await?;
            if restart.is_some() { bail!("{detail}"); }
            Ok(run)
        }
    }
}

/// Deja la ejecución esperando la decisión del usuario, con el paso desde el que continuar.
async fn intervene(studio: &Arc<Studio>, run: DuoRun, resume: &str, detail: &str) -> Result<DuoRun> {
    let run = studio.db.duo_update(&run.id, run.revision, |r| {
        // Desde un estado con fase activa se pasa primero por el estado de esa fase (ya lo está).
        r.set_state(state::AWAITING_INTERVENTION)?;
        r.resume = Some(resume.to_owned());
        r.detail = Some(detail.to_owned());
        r.pause_requested = false;
        Ok(())
    })?;
    emit(studio, &run);
    Ok(run)
}

/// Comprueba límites y pausa antes de dar el siguiente paso; después lo ejecuta.
async fn validate_review(studio: &Arc<Studio>, run: &DuoRun, cfg: &DuoConfig) -> Result<()> {
    if run.modality == state::QUICK { bail!("La modalidad Rápido no dispone de revisión."); }
    let _: contract::Plan = serde_json::from_value(run.plan.clone())
        .map_err(|_| anyhow!("No hay un plan validado para revisar."))?;
    let role = &cfg.reviewer;
    let agent = agent_of(cfg, state::PHASE_REVIEW);
    let account = match agent {
        "claude" => cfg.claude_account.as_deref(),
        "codex" => cfg.codex_account.as_deref(),
        _ => bail!("Agente de revisión de Duo no admitido."),
    };
    if role.model.trim().is_empty() { bail!("Elige un modelo para el revisor."); }
    let target = studio.provider_target(agent, account)?;
    let catalog = crate::agents::capabilities::catalog(studio, agent, false, target).await
        .map_err(|e| anyhow!("No se pudo consultar el catálogo del revisor de Duo: {e:#}"))?;
    check_model(&catalog, agent, "revisor", role)
}

async fn restart_review(studio: &Arc<Studio>, run: DuoRun, restart: ReviewRestart) -> Result<DuoRun> {
    if run.pause_requested { bail!("Hay una pausa solicitada para esta ejecución de Duo."); }
    let cfg = config_of(&run)?;
    if cfg.token_budget.is_some_and(|budget| tokens_used(studio, &run).is_some_and(|used| used >= budget)) {
        bail!("Se alcanzó el presupuesto de tokens configurado. Se conserva el resultado anterior.");
    }
    if run.is_terminal() {
        studio.duo_conversation_ready(&run.conversation_id)?;
    }
    start_phase_inner(studio, run, state::PHASE_REVIEW, 0, None, Some(restart)).await
}

async fn advance(studio: &Arc<Studio>, run: DuoRun, step: &str, extra: Option<&str>) -> Result<DuoRun> {
    let cfg = config_of(&run)?;
    if run.pause_requested {
        let run = studio.db.duo_update(&run.id, run.revision, |r| {
            r.set_state(state::PAUSED)?;
            r.resume = Some(step.to_owned());
            r.pause_requested = false;
            r.detail = Some("Pausada en un punto seguro. Reanuda cuando quieras.".into());
            Ok(())
        })?;
        emit(studio, &run);
        return Ok(run);
    }
    if run.deadline.is_some_and(|d| now_ms() > d) && step != state::STEP_APPROVAL {
        return finalize(studio, run, state::INCOMPLETE, Some("duration"), "Se alcanzó la duración máxima configurada. Se conservan todos los avances.").await;
    }
    if let Some(budget) = cfg.token_budget {
        let used = tokens_used(studio, &run);
        if used.is_some_and(|u| u >= budget) {
            return finalize(studio, run, state::INCOMPLETE, Some("tokens"), "Se alcanzó el presupuesto de tokens configurado. Se conservan todos los avances.").await;
        }
    }
    match step {
        state::STEP_PLAN => Box::pin(start_phase(studio, run, state::PHASE_PLAN, 0, extra)).await,
        state::STEP_BUILD => {
            let run = to_preparing(studio, run, state::STEP_BUILD)?;
            Box::pin(start_phase(studio, run, state::PHASE_BUILD, 0, None)).await
        }
        state::STEP_FIX => {
            if run.cycles >= cfg.max_cycles {
                return finalize(studio, run, state::INCOMPLETE, Some("cycles"), "Se alcanzó el máximo de ciclos de corrección. Quedan hallazgos pendientes.").await;
            }
            let run = to_preparing(studio, run, state::STEP_FIX)?;
            Box::pin(start_phase(studio, run, state::PHASE_FIX, 0, extra)).await
        }
        state::STEP_REVIEW => Box::pin(start_phase(studio, run, state::PHASE_REVIEW, 0, None)).await,
        state::STEP_VALIDATE => {
            let built = studio.db.duo_phases(&run.id)?.into_iter().rev()
                .find(|p| (p.kind == state::PHASE_BUILD || p.kind == state::PHASE_FIX) && p.status == "done")
                .ok_or_else(|| anyhow!("No hay una construcción terminada que validar."))?;
            Box::pin(validate(studio, run, built)).await
        }
        state::STEP_APPROVAL => {
            let run = studio.db.duo_update(&run.id, run.revision, |r| { r.set_state(state::AWAITING_APPROVAL)?; r.resume = None; Ok(()) })?;
            emit(studio, &run);
            Ok(run)
        }
        other => bail!("Paso de Duo desconocido: {other}"),
    }
}

/// Entra en «preparando la transferencia» guardando el paso siguiente: si la aplicación se cierra
/// aquí, la recuperación sabe qué fase iba a empezar (y nunca vuelve a planificar por defecto).
fn to_preparing(studio: &Arc<Studio>, run: DuoRun, step: &str) -> Result<DuoRun> {
    studio.db.duo_update(&run.id, run.revision, |r| {
        if r.state != state::PREPARING { r.set_state(state::PREPARING)?; }
        r.resume = Some(step.to_owned());
        Ok(())
    })
}

fn tokens_used(studio: &Studio, run: &DuoRun) -> Option<i64> {
    let phases = studio.db.duo_phases(&run.id).ok()?;
    let mut total = 0;
    let mut measured = false;
    for p in phases {
        if let Some(m) = p.message_id.as_deref().and_then(|id| studio.db.get_message(id).ok()) {
            let input = m.usage["inputTokens"].as_i64();
            let output = m.usage["outputTokens"].as_i64();
            if input.is_some() || output.is_some() { measured = true; }
            total += input.unwrap_or(0) + output.unwrap_or(0);
        }
    }
    measured.then_some(total)
}

// ---------- Cierre de una fase ----------

/// Lo llama `Studio` cuando un turno vinculado termina y su resultado ya está guardado.
pub fn phase_finished(studio: Arc<Studio>, binding: Binding, message_id: String, status: String) {
    tauri::async_runtime::spawn(async move {
        let lock = studio.duo.lock_for(&binding.duo_id);
        let _guard = lock.lock().await;
        if let Err(err) = on_phase_finished(&studio, &binding, &message_id, &status).await {
            eprintln!("Duo: error al cerrar la fase {}: {err:#}", binding.phase_id);
            if let Ok(run) = studio.db.duo_get(&binding.duo_id) {
                if !run.is_terminal() && run.state != state::AWAITING_INTERVENTION {
                    // Tras construir o corregir, lo que falló es la validación: se repite esa, no la fase con efectos.
                    let step = if binding.kind == state::PHASE_BUILD || binding.kind == state::PHASE_FIX { state::STEP_VALIDATE } else { step_of(&binding.kind) };
                    let _ = intervene(&studio, run, step, &format!("Duovra no pudo procesar el final de la fase: {}", crate::agents::redact_secrets(&format!("{err:#}")))).await;
                }
            }
        }
        if let Ok(run) = studio.db.duo_get(&binding.duo_id) {
            if run.is_terminal() {
                studio.duo.forget(&run.id);
                studio.duo_released(&run.conversation_id);
            }
        }
    });
}

async fn on_phase_finished(studio: &Arc<Studio>, binding: &Binding, message_id: &str, status: &str) -> Result<()> {
    let run = studio.db.duo_get(&binding.duo_id)?;
    let phase = studio.db.duo_phase(&binding.phase_id)?;
    // Eventos tardíos, duplicados o de otra fase: no cambian nada.
    if run.current_phase.as_deref() != Some(phase.id.as_str()) || crate::db::duo::PHASE_CLOSED.contains(&phase.status.as_str()) {
        return Ok(());
    }
    if run.is_terminal() || !(state::is_running(&run.state) || run.state == state::CANCELLING) {
        return Ok(());
    }
    let message = studio.db.get_message(message_id).ok();
    let phase_status = match status { "done" => "done", "cancelled" => "cancelled", "interrupted" => "interrupted", _ => "failed" };
    let error = message.as_ref().and_then(|m| m.error.clone());
    let phase = studio.db.duo_update_phase(&phase.id, |p| {
        p.status = phase_status.into();
        p.message_id = Some(message_id.to_owned());
        p.error = error.clone();
    })?;
    if run.state == state::CANCELLING {
        finalize(studio, run, state::CANCELLED, None, "Cancelada por el usuario. Se conservan los cambios realizados hasta ese momento.").await?;
        return Ok(());
    }
    if run.limit_reached.as_deref() == Some(STALLED) {
        // Fase detenida por inactividad (1.0.14): no es un resultado; el usuario decide si repetirla.
        let run = studio.db.duo_update(&run.id, run.revision, |r| { r.limit_reached = None; Ok(()) })?;
        let minutes = STALL_MS / 60_000;
        intervene(studio, run, step_of(&phase.kind), &format!("La fase no tuvo actividad del proveedor durante {minutes} min y Duovra la detuvo. Se conservan todos los avances: puedes repetirla o terminar aquí.")).await?;
        return Ok(());
    }
    if run.limit_reached.is_some() {
        let reason = run.limit_reached.clone();
        finalize(studio, run, state::INCOMPLETE, reason.as_deref(), "Se alcanzó la duración máxima configurada durante una fase. Se conservan todos los avances.").await?;
        return Ok(());
    }
    if phase_status != "done" {
        let detail = match (phase_status, error.as_deref()) {
            ("cancelled" | "interrupted", _) => "La fase se detuvo antes de terminar.".to_owned(),
            (_, Some(e)) => format!("La fase falló: {e}"),
            _ => "La fase falló sin un mensaje del proveedor.".to_owned(),
        };
        intervene(studio, run, step_of(&phase.kind), &detail).await?;
        return Ok(());
    }
    let content = message.map(|m| m.content).unwrap_or_default();
    // Fases de solo lectura: el árbol de Git no debe haber cambiado.
    let mut violation = false;
    if binding.read_only {
        let before = phase.evidence["before"].as_str().map(str::to_owned);
        let after = evidence::fingerprint(&PathBuf::from(&run.root)).await;
        violation = before.is_some() && after.is_some() && before != after;
        studio.db.duo_update_phase(&phase.id, |p| {
            p.evidence["after"] = json!(after);
            p.evidence["readOnlyViolation"] = json!(violation);
        })?;
    }
    match phase.kind.as_str() {
        state::PHASE_PLAN => plan_done(studio, run, phase, &content, violation).await.map(|_| ()),
        state::PHASE_REVIEW => review_done(studio, run, phase, &content, violation).await.map(|_| ()),
        _ => {
            let run = studio.db.duo_update(&run.id, run.revision, |r| r.set_state(state::VALIDATING))?;
            emit(studio, &run);
            validate(studio, run, phase).await.map(|_| ())
        }
    }
}

const VIOLATION: &str = "El proyecto cambió durante una fase de solo lectura. Revisa los cambios de Git antes de continuar: Duovra no sigue sola.";

async fn plan_done(studio: &Arc<Studio>, run: DuoRun, phase: DuoPhase, content: &str, violation: bool) -> Result<DuoRun> {
    let cfg = config_of(&run)?;
    let parsed = contract::parse_plan(content);
    let Some(plan) = parsed.value else {
        let problems = json!(parsed.problems);
        studio.db.duo_update_phase(&phase.id, |p| { p.problems = problems.clone(); })?;
        if run.retries < cfg.max_retries {
            let run = studio.db.duo_update(&run.id, run.revision, |r| { r.retries += 1; Ok(()) })?;
            return Box::pin(start_phase(studio, run, state::PHASE_PLAN, phase.attempt + 1, Some(&problems.to_string()))).await;
        }
        return intervene(studio, run, state::STEP_PLAN, "El plan no cumple el contrato de Duo. Puedes repetir la planificación o cancelar; la respuesta original de Claude se conserva.").await;
    };
    let mut warnings: Vec<String> = parsed.warnings;
    let sensitive = contract::unrequested_sensitive(&plan, &run.request);
    let blocking: Vec<String> = plan.blocking_decisions().iter().map(|d| d.question.clone()).collect();
    let mut reasons = Vec::new();
    if cfg.approval == "manual" { reasons.push("manual".to_owned()); }
    if !blocking.is_empty() { reasons.push("blockingDecisions".into()); }
    if !sensitive.is_empty() {
        reasons.push("sensitiveOperations".into());
        warnings.push(format!("El plan propone operaciones que no pediste: {}. Revisa antes de aprobar.", sensitive.join(", ")));
    }
    let plan_value = serde_json::to_value(&plan)?;
    studio.db.duo_update_phase(&phase.id, |p| { p.contract = plan_value.clone(); p.warnings = json!(warnings); })?;
    let approval = json!({ "required": !reasons.is_empty(), "reasons": reasons, "blocking": blocking, "sensitive": sensitive, "decision": null });
    let run = studio.db.duo_update(&run.id, run.revision, |r| {
        r.plan = plan_value.clone();
        r.plan_version += 1;
        r.plan_warnings = json!(warnings);
        r.approval = approval.clone();
        r.retries = 0;
        Ok(())
    })?;
    if violation {
        return intervene(studio, run, state::STEP_APPROVAL, VIOLATION).await;
    }
    if approval["required"] == true {
        return advance(studio, run, state::STEP_APPROVAL, None).await;
    }
    let run = studio.db.duo_update(&run.id, run.revision, |r| {
        r.approval["decision"] = json!({ "by": "auto", "at": now_ms(), "planVersion": r.plan_version });
        Ok(())
    })?;
    advance(studio, run, state::STEP_BUILD, None).await
}

/// Validación de Duovra tras construir o corregir: Git, comandos observados e informe declarado.
async fn validate(studio: &Arc<Studio>, run: DuoRun, phase: DuoPhase) -> Result<DuoRun> {
    let run = if run.state == state::VALIDATING { run } else {
        studio.db.duo_update(&run.id, run.revision, |r| r.set_state(state::VALIDATING))?
    };
    let message = phase.message_id.as_deref().and_then(|m| studio.db.get_message(m).ok());
    let content = message.as_ref().map(|m| m.content.clone()).unwrap_or_default();
    let items = message.as_ref().map(|m| m.items.clone()).unwrap_or(Value::Null);
    let parsed = contract::parse_report(&content);
    let observed = contract::observed_commands(&items);
    let base = run.baseline["head"].as_str().map(str::to_owned);
    let changes = evidence::changes(&PathBuf::from(&run.root), base.as_deref()).await.unwrap_or_else(|e| json!({ "git": false, "error": e.to_string() }));
    let changed = evidence::changed_paths(&changes);
    let tests = contract::classify_tests(parsed.value.as_ref(), &observed);
    let files = contract::classify_files(parsed.value.as_ref(), &changed);
    let pre_existing = run.baseline["changed"].as_array().map(|a| a.len()).unwrap_or(0);
    let evidence = json!({
        "changes": changes, "commands": observed, "tests": tests, "files": files,
        "reportValid": parsed.value.is_some(), "preExistingChanges": pre_existing,
    });
    let report_value = parsed.value.as_ref().map(|r| serde_json::to_value(r).unwrap_or(Value::Null)).unwrap_or(Value::Null);
    let problems = json!(parsed.problems);
    let phase = studio.db.duo_update_phase(&phase.id, |p| {
        p.contract = report_value.clone();
        p.problems = problems.clone();
        p.warnings = json!(parsed.warnings);
        let before = p.evidence["before"].clone();
        p.evidence = evidence.clone();
        if !before.is_null() { p.evidence["before"] = before; }
    })?;
    emit(studio, &run);
    if let Some(report) = &parsed.value {
        if !report.needs_authorization.is_empty() {
            let ops: Vec<String> = report.needs_authorization.iter().map(|a| a.operation.clone()).collect();
            let next = if run.modality == state::QUICK { state::STEP_VALIDATE } else { state::STEP_REVIEW };
            let mut run = intervene(studio, run, next, &format!("Codex pide tu autorización antes de seguir: {}. Duovra no la concede por ti.", ops.join("; "))).await?;
            if next == state::STEP_VALIDATE {
                // Reanudar una rápida tras la autorización solo cierra con el resultado observado.
                run = studio.db.duo_update(&run.id, run.revision, |r| { r.resume = Some("finish".into()); Ok(()) })?;
                emit(studio, &run);
            }
            return Ok(run);
        }
    }
    if run.modality == state::QUICK {
        return finish_quick(studio, run, &phase).await;
    }
    advance(studio, run, state::STEP_REVIEW, None).await
}

async fn finish_quick(studio: &Arc<Studio>, run: DuoRun, phase: &DuoPhase) -> Result<DuoRun> {
    let report: Option<contract::Report> = serde_json::from_value(phase.contract.clone()).ok();
    let contradicted = phase.evidence["tests"].as_array().into_iter().flatten().any(|t| t["level"] == contract::CONTRADICTED);
    let failing = phase.evidence["tests"].as_array().into_iter().flatten().any(|t| t["declared"] == "failed");
    let (outcome, detail) = match &report {
        None => (state::COMPLETED_WITH_NOTES, "Codex terminó sin el informe estructurado. Duovra muestra los cambios observados; no hubo revisión independiente."),
        Some(r) if !r.pending_tasks.is_empty() || !r.blockers.is_empty() => (state::INCOMPLETE, "Codex dejó tareas pendientes o bloqueos."),
        Some(_) if contradicted || failing => (state::INCOMPLETE, "Las pruebas no acreditan el resultado: hay fallos o afirmaciones contradichas por lo observado."),
        Some(_) => (state::COMPLETED, "Construcción terminada. Sin revisión independiente (modalidad Planificar y construir)."),
    };
    finalize(studio, run, outcome, None, detail).await
}

async fn review_done(studio: &Arc<Studio>, run: DuoRun, phase: DuoPhase, content: &str, violation: bool) -> Result<DuoRun> {
    let cfg = config_of(&run)?;
    let parsed = contract::parse_review(content);
    let Some(review) = parsed.value else {
        let problems = json!(parsed.problems);
        studio.db.duo_update_phase(&phase.id, |p| { p.problems = problems.clone(); })?;
        if run.retries < cfg.max_retries {
            let run = studio.db.duo_update(&run.id, run.revision, |r| { r.retries += 1; Ok(()) })?;
            return Box::pin(start_phase(studio, run, state::PHASE_REVIEW, phase.attempt + 1, Some(&problems.to_string()))).await;
        }
        return intervene(studio, run, state::STEP_REVIEW, "La revisión no cumple el contrato de Duo: el resultado no se presenta como verificado. Puedes repetir solo la revisión.").await;
    };
    let review_value = serde_json::to_value(&review)?;
    studio.db.duo_update_phase(&phase.id, |p| { p.contract = review_value.clone(); p.warnings = json!(parsed.warnings); })?;
    let run = studio.db.duo_update(&run.id, run.revision, |r| { r.retries = 0; Ok(()) })?;
    if violation {
        return intervene(studio, run, state::STEP_REVIEW, VIOLATION).await;
    }
    // 1.0.14: el resultado depende de los requisitos, no solo del veredicto. Un requisito parcial o
    // incumplido nunca se presenta como objetivo cumplido aunque el revisor apruebe.
    let goals = contract::goal_counts(&review);
    let relevant = !review.relevant_findings().is_empty() || goals.unmet + goals.partial > 0;
    let verdict = match review.verdict.as_str() {
        "approved" | "approved_with_notes" if goals.unmet + goals.partial > 0 => "changes_required",
        other => other,
    };
    match verdict {
        "approved" if goals.unverified == 0 => finalize(studio, run, state::COMPLETED, None, "Revisión aprobada dentro del alcance revisado.").await,
        "approved" | "approved_with_notes" if goals.unverified > 0 => finalize(studio, run, state::COMPLETED_WITH_NOTES, None, "Revisión aprobada, pero quedan requisitos sin verificar. Puedes continuar para comprobarlos.").await,
        "approved" | "approved_with_notes" => finalize(studio, run, state::COMPLETED_WITH_NOTES, None, "Revisión aprobada con observaciones no bloqueantes.").await,
        "changes_required" if !relevant => finalize(studio, run, state::COMPLETED_WITH_NOTES, None, "La revisión solo contiene sugerencias o desacuerdos de criterio: no justifican otro ciclo.").await,
        "changes_required" if run.modality == state::AUTONOMOUS => {
            if run.cycles >= cfg.max_cycles {
                return finalize(studio, run, state::INCOMPLETE, Some("cycles"), "Se alcanzó el máximo de ciclos de corrección. Quedan hallazgos pendientes.").await;
            }
            advance(studio, run, state::STEP_FIX, None).await
        }
        "changes_required" if review.verdict != "changes_required" => finalize(studio, run, state::INCOMPLETE, None, "Objetivo parcialmente cumplido: hay requisitos parciales o incumplidos. Puedes continuar desde el trabajo hecho.").await,
        "changes_required" => intervene(studio, run, state::STEP_FIX, "La revisión pide correcciones. Puedes enviarlas a Codex o terminar con el resultado actual.").await,
        "blocked" => intervene(studio, run, state::STEP_REVIEW, "El revisor indica un bloqueo que requiere tu decisión.").await,
        _ => intervene(studio, run, state::STEP_REVIEW, "La revisión quedó incompleta: el resultado no se presenta como verificado.").await,
    }
}

// ---------- Resumen final ----------

async fn finalize(studio: &Arc<Studio>, run: DuoRun, outcome: &str, limit: Option<&str>, detail: &str) -> Result<DuoRun> {
    // Una fase que siguiera abierta (cancelación simultánea con el cierre del turno) no queda «en curso».
    if let Some(open) = run.current_phase.as_deref().and_then(|id| studio.db.duo_phase(id).ok())
        .filter(|p| !crate::db::duo::PHASE_CLOSED.contains(&p.status.as_str())) {
        let status = if outcome == state::CANCELLED { "cancelled" } else { "interrupted" };
        let _ = studio.db.duo_update_phase(&open.id, |p| { p.status = status.into(); });
    }
    let summary = summarize(studio, &run, outcome)?;
    let run = studio.db.duo_update(&run.id, run.revision, |r| {
        r.set_state(outcome)?;
        r.detail = Some(detail.to_owned());
        r.summary = summary.clone();
        r.current_phase = None;
        r.resume = None;
        r.pause_requested = false;
        if limit.is_some() { r.limit_reached = limit.map(str::to_owned); }
        Ok(())
    })?;
    emit(studio, &run);
    Ok(run)
}

fn summarize(studio: &Studio, run: &DuoRun, outcome: &str) -> Result<Value> {
    let phases = studio.db.duo_phases(&run.id)?;
    let reviews: Vec<contract::Review> = phases.iter().filter(|p| p.kind == state::PHASE_REVIEW && p.status == "done")
        .filter_map(|p| serde_json::from_value(p.contract.clone()).ok()).collect();
    let last_review = reviews.last();
    let last_build = phases.iter().rev().find(|p| (p.kind == state::PHASE_BUILD || p.kind == state::PHASE_FIX) && p.status == "done");
    let detected: usize = reviews.iter().map(|r| r.relevant_findings().len()).sum();
    let pending: Vec<Value> = last_review.map(|r| r.relevant_findings().iter().map(|f| json!({ "id": f.id, "severity": f.severity, "description": f.description, "file": f.file, "line": f.line })).collect()).unwrap_or_default();
    // Corregidos según la revisión posterior: hallazgos relevantes de revisiones anteriores que la
    // última ya no repite. Es lo que acredita el revisor, no una comprobación independiente.
    let last_texts: Vec<String> = last_review.map(|r| r.relevant_findings().iter().map(|f| f.description.to_lowercase()).collect()).unwrap_or_default();
    let fixed: usize = if reviews.len() > 1 {
        reviews[..reviews.len() - 1].iter().flat_map(|r| r.relevant_findings()).filter(|f| !last_texts.contains(&f.description.to_lowercase())).count()
    } else { 0 };
    let level = match (run.modality.as_str(), last_review.map(|r| r.verdict.as_str())) {
        (_, Some("approved")) => "reviewed",
        (_, Some("approved_with_notes")) => "reviewedWithNotes",
        (_, Some(_)) => "reviewedWithIssues",
        (state::QUICK, None) if last_build.is_some_and(|b| b.evidence["changes"]["git"] == true) => "observed",
        (state::QUICK, None) if last_build.is_some() => "declared",
        _ => "unverified",
    };
    let mut usage = Vec::new();
    for p in &phases {
        let u = p.message_id.as_deref().and_then(|m| studio.db.get_message(m).ok()).map(|m| m.usage).unwrap_or(Value::Null);
        usage.push(json!({
            "phase": p.kind, "agent": p.agent, "model": p.model, "cycle": p.cycle,
            "inputTokens": u["inputTokens"], "outputTokens": u["outputTokens"], "cachedInputTokens": u["cachedInputTokens"],
        }));
    }
    let plan: Option<contract::Plan> = serde_json::from_value(run.plan.clone()).ok();
    let requirements: Value = match (last_review, &plan) {
        (Some(r), _) => json!(r.requirements),
        (None, Some(p)) => json!(p.acceptance_criteria.iter().map(|c| json!({ "id": c.id, "status": "unverified", "evidence": "" })).collect::<Vec<_>>()),
        _ => json!([]),
    };
    let goals = match last_review {
        Some(r) => contract::goal_counts(r),
        None => contract::GoalCounts { unverified: plan.as_ref().map(|p| p.acceptance_criteria.len()).unwrap_or(0), ..Default::default() },
    };
    let blocked = last_review.is_some_and(|r| r.verdict == "blocked") || outcome == state::CANCELLED || outcome == state::FAILED;
    Ok(json!({
        "outcome": outcome,
        "goals": { "met": goals.met, "partial": goals.partial, "unmet": goals.unmet, "unverified": goals.unverified },
        // Estado del objetivo (1.0.14): cumplido, parcial, bloqueado o pendiente de verificar.
        "goal": goals.status(blocked),
        "minor": last_review.map(|r| r.findings.iter().filter(|f| f.severity == "minor").count()).unwrap_or(0),
        "objective": plan.as_ref().map(|p| p.objective.clone()).unwrap_or_else(|| run.request.chars().take(400).collect()),
        "modality": run.modality,
        "phases": phases.iter().map(|p| json!({ "kind": p.kind, "agent": p.agent, "model": p.model, "status": p.status, "cycle": p.cycle,
            "durationMs": p.finished_at.map(|f| f - p.started_at) })).collect::<Vec<_>>(),
        "changes": last_build.map(|b| b.evidence["files"].clone()).unwrap_or(Value::Null),
        "tests": last_build.map(|b| b.evidence["tests"].clone()).unwrap_or(Value::Null),
        "requirements": requirements,
        "detected": detected, "fixed": fixed, "pending": pending,
        "cycles": run.cycles,
        "durationMs": now_ms() - run.created_at,
        "usage": usage,
        "verification": level,
    }))
}

// ---------- Acciones del usuario ----------

pub enum Action {
    Approve,
    RequestChanges(String),
    Instruct(String),
    Cancel,
    Pause,
    Resume { confirm_effects: bool },
    Finish,
    RerunReview,
    /// Continuar desde el trabajo acumulado (1.0.14): corrige lo pendiente (requisitos parciales,
    /// incumplidos o sin verificar y hallazgos, también los menores) con una instrucción opcional.
    Continue(Option<String>),
}

/// Marca interna de la corrección pedida por el usuario al continuar.
const CONTINUE: &str = "continue";
/// Inactividad del proveedor tras la que Duovra detiene una fase y pregunta (1.0.14).
pub const STALL_MS: i64 = 20 * 60_000;
const STALLED: &str = "stalled";

pub async fn act(studio: &Arc<Studio>, duo_id: &str, action: Action) -> Result<Value> {
    let lock = studio.duo.lock_for(duo_id);
    let guard = lock.lock().await;
    let run = studio.db.duo_get(duo_id)?;
    let result = match action {
        Action::Approve => {
            if run.state != state::AWAITING_APPROVAL { bail!("El plan no está esperando aprobación."); }
            let run = studio.db.duo_update(&run.id, run.revision, |r| {
                r.approval["decision"] = json!({ "by": "user", "at": now_ms(), "planVersion": r.plan_version });
                r.deadline = deadline_from(config_of(r).ok().and_then(|c| c.max_minutes));
                Ok(())
            })?;
            let run = advance(studio, run, state::STEP_BUILD, None).await?;
            watchdog(studio, &run);
            run
        }
        Action::RequestChanges(feedback) => {
            if run.state != state::AWAITING_APPROVAL { bail!("El plan no está esperando aprobación."); }
            if feedback.trim().is_empty() { bail!("Describe los cambios que quieres en el plan."); }
            let run = studio.db.duo_update(&run.id, run.revision, |r| {
                r.approval["decision"] = json!({ "by": "user", "at": now_ms(), "planVersion": r.plan_version, "changes": feedback.trim() });
                r.retries = 0;
                Ok(())
            })?;
            advance(studio, run, state::STEP_PLAN, Some(feedback.trim())).await?
        }
        Action::Instruct(text) => {
            if run.is_terminal() { bail!("La ejecución Duo ya terminó."); }
            let text = text.trim().to_owned();
            if text.is_empty() { bail!("La instrucción está vacía."); }
            let run = studio.db.duo_update(&run.id, run.revision, |r| {
                if let Some(list) = r.instructions.as_array_mut() {
                    list.push(json!({ "id": new_id(), "text": text, "at": now_ms(), "deliveredTo": null }));
                }
                Ok(())
            })?;
            emit(studio, &run);
            run
        }
        Action::Cancel => {
            if run.is_terminal() { bail!("La ejecución Duo ya terminó."); }
            if run.state == state::CANCELLING { bail!("La cancelación ya está en curso."); }
            let active = run.current_phase.as_deref().and_then(|id| studio.db.duo_phase(id).ok())
                .filter(|p| !crate::db::duo::PHASE_CLOSED.contains(&p.status.as_str()));
            let run_id = active.as_ref().and_then(|p| p.run_id.clone()).filter(|id| studio.run(id).is_some());
            match run_id {
                Some(run_id) if state::is_running(&run.state) => {
                    let run = studio.db.duo_update(&run.id, run.revision, |r| r.set_state(state::CANCELLING))?;
                    emit(studio, &run);
                    drop(guard);
                    // El cierre del turno (o su cancelación) completa la transición a «cancelada».
                    studio.cancel(&run_id).await?;
                    return view(studio, &studio.db.duo_get(duo_id)?);
                }
                _ => {
                    let run = finalize(studio, run, state::CANCELLED, None, "Cancelada por el usuario. Se conservan los cambios realizados hasta ese momento.").await?;
                    studio.duo.forget(&run.id);
                    studio.duo_released(&run.conversation_id);
                    run
                }
            }
        }
        Action::Pause => {
            if !state::is_running(&run.state) { bail!("Solo se puede pausar mientras una fase está en curso."); }
            let run = studio.db.duo_update(&run.id, run.revision, |r| { r.pause_requested = true; Ok(()) })?;
            emit(studio, &run);
            run
        }
        Action::Resume { confirm_effects } => {
            if run.state != state::PAUSED && run.state != state::AWAITING_INTERVENTION { bail!("La ejecución no está pausada ni esperando tu decisión."); }
            let step = run.resume.clone().ok_or_else(|| anyhow!("No hay un paso desde el que continuar."))?;
            if step == state::STEP_REVIEW {
                let run = restart_review(studio, run, ReviewRestart::Resume).await?;
                watchdog(studio, &run);
                run
            } else if step == "finish" {
                let built = studio.db.duo_phases(&run.id)?.into_iter().rev().find(|p| (p.kind == state::PHASE_BUILD || p.kind == state::PHASE_FIX) && p.status == "done")
                    .ok_or_else(|| anyhow!("No hay una construcción terminada."))?;
                let run = studio.db.duo_update(&run.id, run.revision, |r| r.set_state(state::VALIDATING))?;
                finish_quick(studio, run, &built).await?
            } else {
                // Repetir un paso que modifica archivos tras un intento interrumpido o fallido exige confirmar.
                let kind = match step.as_str() { state::STEP_BUILD => Some(state::PHASE_BUILD), state::STEP_FIX => Some(state::PHASE_FIX), _ => None };
                if let Some(kind) = kind {
                    let last = studio.db.duo_phases(&run.id)?.into_iter().rev().find(|p| p.kind == kind);
                    let rerun = last.is_some_and(|p| p.status == "interrupted" || p.status == "failed" || p.status == "cancelled");
                    if rerun && !confirm_effects {
                        bail!("El intento anterior pudo modificar archivos. Revisa los cambios y confirma para repetir la fase.");
                    }
                }
                let run = studio.db.duo_update(&run.id, run.revision, |r| {
                    r.deadline = deadline_from(config_of(r).ok().and_then(|c| c.max_minutes));
                    r.limit_reached = None;
                    Ok(())
                })?;
                let run = advance(studio, run, &step, None).await?;
                watchdog(studio, &run);
                run
            }
        }
        Action::Finish => {
            if ![state::AWAITING_INTERVENTION, state::PAUSED, state::AWAITING_APPROVAL].contains(&run.state.as_str()) {
                bail!("Solo se puede terminar una ejecución detenida o en espera.");
            }
            let run = finalize(studio, run, state::INCOMPLETE, None, "Terminada por el usuario con el resultado actual.").await?;
            studio.duo.forget(&run.id);
            studio.duo_released(&run.conversation_id);
            run
        }
        Action::RerunReview => {
            let allowed = [state::AWAITING_INTERVENTION, state::PAUSED, state::INCOMPLETE, state::COMPLETED_WITH_NOTES];
            if !allowed.contains(&run.state.as_str()) { bail!("La revisión no se puede repetir en este estado."); }
            let run = restart_review(studio, run, ReviewRestart::Repeat).await?;
            watchdog(studio, &run);
            run
        }
        Action::Continue(instruction) => {
            if ![state::INCOMPLETE, state::COMPLETED_WITH_NOTES].contains(&run.state.as_str()) {
                bail!("Solo se puede continuar una ejecución terminada con trabajo pendiente.");
            }
            if !studio.db.duo_phases(&run.id)?.iter().any(|p| (p.kind == state::PHASE_BUILD || p.kind == state::PHASE_FIX) && p.status == "done") {
                bail!("No hay una construcción terminada desde la que continuar.");
            }
            studio.duo_conversation_ready(&run.conversation_id)?;
            let text = instruction.map(|t| t.trim().to_owned()).filter(|t| !t.is_empty());
            let run = studio.db.duo_update(&run.id, run.revision, |r| {
                r.retries = 0;
                r.limit_reached = None;
                r.summary = Value::Null;
                r.deadline = deadline_from(config_of(r).ok().and_then(|c| c.max_minutes));
                // Continuar es una autorización expresa del usuario para un ciclo más.
                if let Ok(mut cfg) = config_of(r) {
                    if r.cycles >= cfg.max_cycles {
                        cfg.max_cycles = r.cycles + 1;
                        r.config = serde_json::to_value(&cfg).unwrap_or(r.config.clone());
                    }
                }
                if let (Some(text), Some(list)) = (text.as_ref(), r.instructions.as_array_mut()) {
                    list.push(json!({ "id": new_id(), "text": text, "at": now_ms(), "deliveredTo": null }));
                }
                Ok(())
            })?;
            let run = advance(studio, run, state::STEP_FIX, Some(CONTINUE)).await?;
            watchdog(studio, &run);
            run
        }
    };
    view(studio, &result)
}

// ---------- Inactividad ----------

/// Vigilancia de fases bloqueadas (1.0.14). Sustituye a la duración máxima como protección habitual:
/// una tarea válida puede durar lo que necesite, pero una fase sin ningún evento del proveedor durante
/// `STALL_MS` (y sin esperar una autorización o respuesta tuya) se detiene y Duo te pregunta.
/// Una sola tarea por ejecución; termina al cerrarse la ejecución.
fn stall_guard(studio: &Arc<Studio>, run: &DuoRun) {
    if run.is_terminal() || !studio.duo.guard(&run.id) { return; }
    let weak = Arc::downgrade(studio);
    let duo_id = run.id.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
            let Some(studio) = weak.upgrade() else { return };
            let Ok(run) = studio.db.duo_get(&duo_id) else { studio.duo.unguard(&duo_id); return };
            if run.is_terminal() { studio.duo.unguard(&duo_id); return; }
            if !state::is_running(&run.state) || run.limit_reached.is_some() { continue; }
            let Some(phase) = run.current_phase.as_deref().and_then(|id| studio.db.duo_phase(id).ok()) else { continue };
            let Some(active) = phase.run_id.as_deref().and_then(|id| studio.run(id)) else { continue };
            if studio.run_waiting_user(&active.id) { continue; }
            let last = active.state.lock().last_activity_ms.max(phase.started_at);
            if !stalled(last, now_ms()) { continue; }
            let lock = studio.duo.lock_for(&duo_id);
            let guard = lock.lock().await;
            let Ok(run) = studio.db.duo_get(&duo_id) else { continue };
            if run.current_phase.as_deref() != Some(phase.id.as_str()) || !state::is_running(&run.state) { continue; }
            let Ok(run) = studio.db.duo_update(&run.id, run.revision, |r| { r.limit_reached = Some(STALLED.into()); Ok(()) }) else { continue };
            emit(&studio, &run);
            drop(guard);
            let _ = studio.cancel(&active.id).await;
        }
    });
}

/// La fase lleva `STALL_MS` sin eventos del proveedor.
pub fn stalled(last_activity: i64, now: i64) -> bool {
    now - last_activity >= STALL_MS
}

// ---------- Duración máxima ----------

/// Vigila la duración máxima. Al vencer, detiene la fase activa (el cierre termina la ejecución como
/// incompleta) o termina directamente si no hay fase. Los estados de espera del usuario no vencen: la
/// duración se renueva cuando el usuario aprueba o reanuda.
fn watchdog(studio: &Arc<Studio>, run: &DuoRun) {
    stall_guard(studio, run);
    let Some(deadline) = run.deadline else { return };
    if run.is_terminal() { return; }
    let studio = Arc::downgrade(studio);
    let duo_id = run.id.clone();
    tauri::async_runtime::spawn(async move {
        let wait = (deadline - now_ms()).max(0) as u64;
        tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
        let Some(studio) = studio.upgrade() else { return };
        let lock = studio.duo.lock_for(&duo_id);
        let guard = lock.lock().await;
        let Ok(run) = studio.db.duo_get(&duo_id) else { return };
        if run.is_terminal() || run.deadline != Some(deadline) || !state::is_running(&run.state) { return; }
        let Ok(run) = studio.db.duo_update(&run.id, run.revision, |r| { r.limit_reached = Some("duration".into()); Ok(()) }) else { return };
        emit(&studio, &run);
        let active = run.current_phase.as_deref().and_then(|id| studio.db.duo_phase(id).ok()).and_then(|p| p.run_id);
        drop(guard);
        if let Some(run_id) = active.filter(|id| studio.run(id).is_some()) {
            let _ = studio.cancel(&run_id).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> DuoConfig {
        serde_json::from_value(json!({
            "architect": { "model": "opus", "effort": "high" },
            "builder": { "model": "gpt-6.2-sol" },
            "reviewer": { "model": "opus", "effort": "high" },
        })).unwrap()
    }

    #[test]
    fn responsables_compartidos_aislan_los_hilos_de_lectura_y_escritura() {
        let mut c=cfg();
        assert!(!fresh_phase_session(&c,state::PHASE_BUILD,0));
        assert!(!fresh_phase_session(&c,state::PHASE_FIX,1));
        assert!(fresh_phase_session(&c,state::PHASE_REVIEW,0));
        c.architect.agent=Some("codex".into());
        assert!(fresh_phase_session(&c,state::PHASE_BUILD,0));
        c.reviewer.agent=Some("codex".into());
        assert!(fresh_phase_session(&c,state::PHASE_FIX,1));
        c.builder.agent=Some("claude".into());c.reviewer.agent=Some("claude".into());
        assert!(fresh_phase_session(&c,state::PHASE_FIX,2));
        c.reviewer.model.clear();assert!(c.validate_for(true).is_ok());assert!(c.validate().is_err());
    }

    #[test]
    fn valores_predeterminados_y_limites() {
        let c = cfg();
        // 1.0.14: sin duración máxima por defecto (la protección es la vigilancia de inactividad).
        assert_eq!((c.approval.as_str(), c.max_cycles, c.max_minutes, c.max_retries), ("manual", 3, None, 1));
        assert!(c.validate().is_ok());
        let mut bad = cfg(); bad.max_cycles = 50; assert!(bad.validate().is_err());
        let mut bad = cfg(); bad.max_minutes = Some(1); assert!(bad.validate().is_err());
        let mut ok = cfg(); ok.max_minutes = Some(60); assert!(ok.validate().is_ok());
        // Una configuración guardada por 1.0.13 conserva su límite.
        let old: DuoConfig = serde_json::from_value(json!({
            "architect": { "model": "opus" }, "builder": { "model": "sol" }, "reviewer": { "model": "opus" }, "maxMinutes": 60,
        })).unwrap();
        assert_eq!(old.max_minutes, Some(60));
        let mut bad = cfg(); bad.approval = "siempre".into(); assert!(bad.validate().is_err());
        let mut bad = cfg(); bad.builder.model = " ".into(); assert!(bad.validate().is_err());
        let mut bad = cfg(); bad.token_budget = Some(5); assert!(bad.validate().is_err());
        // Los permisos de Codex no admiten modos de Claude Code.
        let mut bad = cfg(); bad.builder_permissions = Some(Permissions { mode: Some("bypassPermissions".into()), ..Default::default() });
        assert!(bad.validate().is_err());
    }

    #[test]
    fn la_vigilancia_solo_salta_tras_veinte_minutos_sin_eventos() {
        assert!(!stalled(1_000, 1_000 + STALL_MS - 1));
        assert!(stalled(1_000, 1_000 + STALL_MS));
    }

    fn msg(seq: i64, role: &str, duo: Option<&str>) -> crate::db::Message {
        crate::db::Message {
            id: format!("m{seq}"), conversation_id: "c".into(), seq, role: role.into(), agent: Some("claude".into()), model: None,
            effort: None, content: format!("contenido {seq}"), items: json!([]), status: "done".into(), error: None, usage: Value::Null,
            context_note: duo.map(|d| json!({ "duo": { "duoId": d, "phaseId": "p", "kind": "plan" } })).unwrap_or(Value::Null),
            attachments: Value::Null, created_at: seq, completed_at: Some(seq),
        }
    }

    #[test]
    fn las_fases_no_reenvian_los_mensajes_de_su_propia_ejecucion() {
        let history = vec![
            msg(1, "user", None), msg(2, "assistant", None),
            msg(3, "user", Some("d1")), msg(4, "assistant", None),
            msg(5, "user", Some("d0")), msg(6, "assistant", None),
            msg(7, "user", Some("d1")), msg(8, "assistant", None),
        ];
        let kept: Vec<i64> = without_run(&history, "d1").iter().map(|m| m.seq).collect();
        assert_eq!(kept, vec![1, 2, 5, 6], "la conversación previa y otras ejecuciones se conservan");
    }

}
