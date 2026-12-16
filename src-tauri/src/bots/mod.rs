//! Bots (Bloque 1). Compañeros persistentes sobre los mismos runners que el Chat.
//!
//! El resto de la aplicación solo conoce cuatro entradas: `State::claims` (a quién pertenece un
//! evento), `launch` (carpetas y perfil de un turno), `State::deny` (rechazo automático en «Autónomo»)
//! y `finished` (cierre de un turno). Con una conversación del Chat ninguna hace nada.

pub mod commands;
mod failover;
mod home;
mod limits;
pub mod policy;
mod protocol;
pub mod scheduler;
mod supervisor;
#[cfg(all(test, not(target_os = "macos")))]
mod tests;

use anyhow::{Context, Result};
use parking_lot::{Mutex, RwLock};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Instant;
use tauri::Emitter;

use crate::agents::{Run, Studio};
use crate::db::bots::Bot;
use crate::db::{Db, Message};

/// Lo que Duovra sabe de un turno vivo y no guarda en SQLite.
#[derive(Default, Clone)]
pub struct Live {
    /// Permisos pendientes, con los datos de su tarjeta.
    approvals: HashMap<String, Value>,
    questions: HashSet<String>,
    since: Option<Instant>,
    pub waited_ms: i64,
    pub denied: i64,
    /// Instantánea de `work/` al arrancar el turno, para detectar entregables al cerrar.
    pub work_before: HashMap<String, (u64, i64)>,
}

#[derive(Default)]
pub struct State {
    /// Conversaciones de bots. Vacío en quien no usa Bots: el Chat no paga nada.
    conversations: RwLock<HashSet<String>>,
    live: Mutex<HashMap<String, Live>>,
    pub(crate) gate: Mutex<()>,
}

/// Turno de un bot ya guardado.
pub struct Finished {
    pub bot_id: String,
    pub status: String,
    pub message: Message,
    pub quota_signal: bool,
    pub live: Live,
}

/// Lo que un turno de bot añade al arranque normal.
#[derive(Debug, Clone)]
pub struct Launch {
    pub bot_id: String,
    pub revision: i64,
    /// Duovra rechaza lo que la CLI preguntaría (Claude Code en «Autónomo»).
    pub auto_deny: bool,
    /// La capacidad «Ejecutar comandos» está desactivada explícitamente para este bot.
    pub deny_commands: bool,
    pub write_dirs: Vec<String>,
    pub read_dirs: Vec<String>,
    /// Perfil completo, para una sesión que no lo conoce.
    pub profile: String,
    pub reminder: String,
    pub context_from_seq: i64,
}

impl State {
    pub fn load(db: &Db) -> Self {
        let state = State::default();
        if let Ok((_, conversations)) = db.hidden_bot_ids() {
            *state.conversations.write() = conversations;
        }
        state
    }

    fn register(&self, conversation: &str) {
        self.conversations.write().insert(conversation.to_owned());
    }

    pub fn owns(&self, conversation: &str) -> bool {
        self.conversations.read().contains(conversation)
    }

    /// ¿Este evento es de un bot? De paso anota permisos y preguntas pendientes.
    pub fn claims(&self, studio: &Studio, payload: &Value) -> bool {
        if self.conversations.read().is_empty() {
            return false;
        }
        let run = payload["runId"].as_str();
        let owned = if let Some(conversation) = payload["conversationId"].as_str() {
            self.owns(conversation)
        } else if let Some(run) = run {
            studio.run(run).is_some_and(|r| r.bot.is_some())
        } else if let Some(message) = payload["messageId"].as_str() {
            studio.db.get_message(message).is_ok_and(|m| self.owns(&m.conversation_id))
        } else {
            false
        };
        if owned {
            self.observe(studio, run, payload);
        }
        owned
    }

    fn observe(&self, studio: &Studio, run: Option<&str>, payload: &Value) {
        if !matches!(payload["type"].as_str(), Some("approval" | "approvalResolved" | "interaction")) {
            return;
        }
        let interaction = &payload["interaction"];
        let Some(run) = run.or(interaction["runId"].as_str()).and_then(|id| studio.run(id)) else { return };
        let Some(launch) = &run.bot else { return };
        let (before, after) = {
            let mut all = self.live.lock();
            let live = all.entry(run.id.clone()).or_default();
            let waiting = |l: &Live| if !l.approvals.is_empty() { Some("permission") } else if !l.questions.is_empty() { Some("question") } else { None };
            let before = waiting(live);
            match payload["type"].as_str() {
                Some("approval") => { live.approvals.insert(payload["approvalId"].as_str().unwrap_or_default().into(), payload["approval"].clone()); }
                Some("approvalResolved") => { live.approvals.remove(payload["approvalId"].as_str().unwrap_or_default()); }
                Some("interaction") => {
                    let id = interaction["id"].as_str().unwrap_or_default();
                    if interaction["status"] == "pending" { live.questions.insert(id.into()); } else { live.questions.remove(id); }
                }
                _ => return,
            }
            let after = waiting(live);
            match (before, after) {
                (None, Some(_)) => live.since = Some(Instant::now()),
                (Some(_), None) => live.waited_ms += live.since.take().map_or(0, |t| t.elapsed().as_millis() as i64),
                _ => {}
            }
            (before, after)
        };
        if before != after {
            if before.is_some() { let _ = studio.db.mark_bot_task_waiting(&launch.bot_id, None); }
            if after.is_some() { let _ = studio.db.mark_bot_task_waiting(&launch.bot_id, after); }
            self.changed(studio, &launch.bot_id);
        }
    }

    /// Respuesta automática de Claude Code en «Autónomo» o con comandos desactivados, o `None` si hay que preguntar.
    pub fn deny(&self, run: &Run, tool: &str) -> Option<&'static str> {
        let launch = run.bot.as_ref()?;
        if launch.auto_deny {
            self.live.lock().entry(run.id.clone()).or_default().denied += 1;
            return Some(policy::auto_denial(tool));
        }
        if launch.deny_commands && matches!(tool, "Bash" | "PowerShell") {
            self.live.lock().entry(run.id.clone()).or_default().denied += 1;
            return Some(policy::capability_command_denial());
        }
        None
    }

    pub fn deny_notice(&self, run: &Run, tool: &str) -> &'static str {
        let Some(launch) = run.bot.as_ref() else {
            return policy::auto_denial_notice(tool);
        };
        if !launch.auto_deny && launch.deny_commands && matches!(tool, "Bash" | "PowerShell") {
            policy::capability_command_notice()
        } else {
            policy::auto_denial_notice(tool)
        }
    }

    pub(crate) fn record_work_before(&self, run_id: &str, snapshot: HashMap<String, (u64, i64)>) {
        self.live.lock().entry(run_id.to_owned()).or_default().work_before = snapshot;
    }

    /// La interfaz vuelve a pedir el estado del bot: el evento no lleva datos que puedan llegar tarde.
    fn changed(&self, studio: &Studio, bot_id: &str) {
        let _ = studio.app.emit("bot-event", json!({ "type": "botChanged", "botId": bot_id }));
    }

    fn emit_global(&self, studio: &Studio, payload: Value) {
        let _ = studio.app.emit("bot-event", payload);
    }

    fn run_of(&self, studio: &Studio, bot: &Bot) -> Option<String> {
        studio.run_in(bot.conversation_id.as_deref()?)
    }

    fn busy(&self, studio: &Studio, bot: &Bot) -> bool {
        self.run_of(studio, bot).is_some()
    }
}

/// Carpetas y perfil de una conversación. `None` en el Chat.
pub fn launch(studio: &Studio, conversation_id: &str, agent: &str) -> Result<Option<Launch>> {
    if !studio.bots.owns(conversation_id) {
        return Ok(None);
    }
    let Some(bot) = studio.db.bot_of_conversation(conversation_id)? else { return Ok(None) };
    let work = studio.db.get_project(&bot.project_id)?.path;
    let task = studio.db.active_bot_task(&bot.id)?;
    let turn = match &task {
        Some(t) => studio.db.list_bot_runs(&t.id)?.len() as i64 - t.grant_turn + 1,
        None => 1,
    };
    let (mut write_dirs, mut read_dirs) = (vec![], vec![]);
    if bot.capabilities.files {
        for folder in &bot.folders {
            // La ruta se resolvió al guardarla: si ahora lleva a otro sitio (un enlace cambiado), no se usa.
            let now = commands::resolve(studio, folder).with_context(|| format!("Revisa la carpeta {} en el perfil del bot", folder.path))?;
            anyhow::ensure!(now.path == folder.path, "La carpeta {} apunta ahora a otro sitio. Vuelve a añadirla en el perfil del bot.", folder.path);
            if folder.access == "write" { write_dirs.push(now.path) } else { read_dirs.push(now.path) }
        }
    }
    Ok(Some(Launch {
        revision: bot.profile_revision,
        auto_deny: agent == "claude" && bot.permission_level == policy::AUTONOMOUS,
        deny_commands: !bot.capabilities.commands,
        write_dirs,
        read_dirs,
        profile: protocol::profile(&bot, agent, &work),
        reminder: protocol::reminder(turn, bot.limits.max_turns_per_task),
        context_from_seq: bot.context_from_seq,
        bot_id: bot.id,
    }))
}

impl Launch {
    /// Texto que recibe el proveedor: el perfil solo si la sesión no lo tiene ya.
    pub fn wrap(&self, db: &Db, agent: &str, session: Option<&str>, text: &str) -> String {
        let known = session.and_then(|s| db.bot_profile_delivered(&self.bot_id, agent, s).ok().flatten()) == Some(self.revision);
        format!("{}{text}{}", if known { "" } else { self.profile.as_str() }, self.reminder)
    }
}

/// Cierre de un turno de bot, con el resultado ya guardado y `lifecycle` tomado: solo prepara y delega.
pub fn finished(studio: &Arc<Studio>, run: &Run, status: &str, message: &Message, session: Option<&str>, quota_signal: bool, compacted: bool) {
    let Some(launch) = &run.bot else { return };
    let mut live = studio.bots.live.lock().remove(&run.id).unwrap_or_default();
    live.waited_ms += live.since.take().map_or(0, |t| t.elapsed().as_millis() as i64);
    if let Some(session) = session.filter(|_| status == "done") {
        // Una compactación puede haber resumido el perfil: se vuelve a enviar en el turno siguiente.
        let _ = studio.db.record_bot_profile(&launch.bot_id, &run.agent, session, (!compacted).then_some(launch.revision));
    }
    let end = Finished { bot_id: launch.bot_id.clone(), status: status.to_owned(), message: message.clone(), quota_signal, live };
    let studio = studio.clone();
    tauri::async_runtime::spawn(async move { supervisor::settle(&studio, end) });
}
