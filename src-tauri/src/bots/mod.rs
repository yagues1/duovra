//! Bots (Bloque 1). Compañeros persistentes sobre los mismos runners que el Chat.
//!
//! El resto de la aplicación solo conoce cuatro entradas: `State::claims` (a quién pertenece un
//! evento), `launch` (carpetas y perfil de un turno), `State::deny` (rechazo automático en «Autónomo»)
//! y `finished` (cierre de un turno). Con una conversación del Chat ninguna hace nada.

pub mod assistant;
pub mod commands;
mod failover;
mod home;
pub mod leader;
mod limits;
pub mod policy;
mod protocol;
pub mod rooms;
mod safe_commands;
pub mod scheduler;
pub mod settings;
mod shell;
mod supervisor;
#[cfg(all(test, not(target_os = "macos")))]
mod tests;

use anyhow::{Context, Result};
use parking_lot::{Mutex, RwLock};
use serde_json::{json, Value};
use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{Hash, Hasher};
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
    /// Carpeta donde se detectan artefactos al cerrar el turno (`run_dir` en modo Equipo o `bots/<id>/work`).
    pub work_dir: String,
    /// Instantánea de `work_dir` al arrancar el turno, para detectar entregables al cerrar.
    pub work_before: HashMap<String, (u64, i64)>,
    /// Instantánea de `SOUL.md` y `MEMORY.md` al arrancar el turno, para sincronizar escritura directa.
    pub meta_before: HashMap<String, String>,
}

#[derive(Default)]
pub struct State {
    /// Conversaciones de bots. Vacío en quien no usa Bots: el Chat no paga nada.
    conversations: RwLock<HashSet<String>>,
    live: Mutex<HashMap<String, Live>>,
    pub(crate) room_queues: Mutex<HashMap<String, VecDeque<rooms::RoomTurnTicket>>>,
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

/// Codex pide permiso para una herramienta MCP con una solicitud propia, no con `requestApproval`.
pub const MCP_REQUEST: &str = "mcpServer/elicitation/request";

/// Decisión del supervisor de bots ante una solicitud de herramienta/permiso de una CLI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolDecision {
    Allow,
    Deny { message: &'static str, notice: Option<&'static str> },
    Ask,
}

/// Lo que un turno de bot añade al arranque normal.
#[derive(Debug, Clone)]
pub struct Launch {
    pub bot_id: String,
    pub revision: i64,
    /// Nivel de permisos del bot (`ask`, `workspace`, `autonomous`).
    pub permission_level: String,
    /// Carpeta de trabajo del bot (`bots/<id>/work`).
    pub work_dir: String,
    /// Rutas críticas protegidas frente a lectura/escritura/borrado (SSH, credenciales, BD interna).
    pub protected_paths: Vec<String>,
    /// La capacidad «Ejecutar comandos» está desactivada explícitamente para este bot.
    pub deny_commands: bool,
    /// La capacidad «Archivos de sus carpetas» está habilitada para este bot.
    pub allow_files: bool,
    /// Turno de un especialista dentro de un encargo de equipo (`team_run`).
    pub is_team_turn: bool,
    /// Límite de turnos internos por invocación para Claude Code (`--max-turns`). `None`: sin tope explícito.
    pub max_turns: Option<u32>,
    pub write_dirs: Vec<String>,
    pub read_dirs: Vec<String>,
    /// Perfil completo, para una sesión que no lo conoce.
    pub profile: String,
    pub reminder: String,
    pub context_from_seq: i64,
    /// Turno del asistente de equipos, que no es de ningún bot: cómo está la sala ahora.
    pub assistant: Option<String>,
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
        let Some(launch) = run.bot.as_ref().filter(|l| l.assistant.is_none()) else { return };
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
        // Lo pendiente en una sala se responde en ella, no en el hilo 1-a-1.
        if let Ok(Some(room)) = studio.db.room_of_conversation(&run.conversation_id) {
            if before != after {
                rooms::on_team_permission_changed(studio, &room, after);
            }
            self.room_changed(studio, &room);
        }
    }

    /// Decide si una solicitud `can_use_tool` de Claude Code en un bot se permite sola, se bloquea por
    /// seguridad/capacidades o se muestra al usuario. En el Chat devuelve siempre `Ask`.
    pub fn decide_claude_tool(&self, run: &Run, tool: &str, input: &Value) -> ToolDecision {
        let Some(launch) = run.bot.as_ref() else {
            return ToolDecision::Ask;
        };
        if launch.assistant.is_some() {
            if policy::is_leader_read_only_claude_tool(tool, input, &launch.read_dirs, &launch.protected_paths) {
                return ToolDecision::Allow;
            }
            let message = if launch.read_dirs.is_empty() { assistant::NO_TOOLS } else { assistant::READ_ONLY_TOOLS };
            return ToolDecision::Deny { message, notice: None };
        }
        // Un bot pregunta en su respuesta, como cualquier mensaje: no abre una tarjeta ni se queda esperando.
        if tool == policy::ASK_TOOL {
            return ToolDecision::Deny { message: policy::auto_denial(tool), notice: None };
        }
        // En modo Equipo el Líder ya coordina los miembros: bloquea subagentes anidados para evitar fugas de cuota.
        if launch.is_team_turn && matches!(tool, "Agent" | "Task") {
            return ToolDecision::Deny { message: policy::team_subagent_denial(), notice: None };
        }
        let deny = |message: &'static str, notice: &'static str| self.deny(run, message, notice);
        // Guarda mínima siempre activa contra borrado masivo, formateo, SSH, credenciales o BD interna.
        if policy::catastrophic_claude_tool(tool, input, &launch.protected_paths) {
            return deny(policy::catastrophic_denial(), policy::catastrophic_notice());
        }
        let is_command = policy::CLAUDE_COMMAND_TOOLS.contains(&tool);
        if launch.deny_commands && is_command {
            return deny(policy::capability_command_denial(), policy::capability_command_notice());
        }
        if launch.permission_level == policy::AUTONOMOUS {
            if is_command && input["command"].as_str().is_some_and(policy::opens_interactive_shell) {
                return deny(policy::interactive_shell_denial(), policy::interactive_shell_notice());
            }
            return ToolDecision::Allow;
        }
        if launch.permission_level == policy::WORKSPACE
            && policy::is_safe_workspace_claude_tool(tool, input, &launch.work_dir, &launch.write_dirs, &launch.read_dirs)
        {
            return ToolDecision::Allow;
        }
        ToolDecision::Ask
    }

    /// Rechazo con aviso en el hilo. Se cuenta en la ejecución del bot.
    fn deny(&self, run: &Run, message: &'static str, notice: &'static str) -> ToolDecision {
        self.live.lock().entry(run.id.clone()).or_default().denied += 1;
        ToolDecision::Deny { message, notice: Some(notice) }
    }

    /// Decide si una solicitud de aprobación de Codex en un bot se permite sola, se bloquea por
    /// seguridad/capacidades o se muestra al usuario. En el Chat devuelve siempre `Ask`.
    ///
    /// En «Autónomo» Codex consulta cada acción (`untrusted`) y aquí se acepta en silencio todo lo
    /// que la guarda puede revisar. `params` llega completado con los datos del elemento del turno.
    pub fn decide_codex_request(&self, run: &Run, method: &str, params: &Value) -> ToolDecision {
        let Some(launch) = run.bot.as_ref() else {
            return ToolDecision::Ask;
        };
        if launch.assistant.is_some() {
            let allowed = method == "item/commandExecution/requestApproval"
                && params["command"].as_str().is_some_and(|cmd| {
                    policy::is_leader_read_only_codex_command(cmd, params["cwd"].as_str(), &launch.read_dirs, &launch.protected_paths)
                });
            if allowed {
                return ToolDecision::Allow;
            }
            let message = if launch.read_dirs.is_empty() { assistant::NO_TOOLS } else { assistant::READ_ONLY_TOOLS };
            return ToolDecision::Deny { message, notice: None };
        }
        let deny = |message: &'static str, notice: &'static str| self.deny(run, message, notice);
        let autonomous = launch.permission_level == policy::AUTONOMOUS;
        let workspace = launch.permission_level == policy::WORKSPACE;
        if method == MCP_REQUEST {
            let meta = &params["_meta"];
            if policy::catastrophic_claude_tool("mcp", &meta["tool_params"], &launch.protected_paths) {
                return deny(policy::catastrophic_denial(), policy::catastrophic_notice());
            }
            // «Su espacio» sin comandos también usa `untrusted`: lo de solo lectura sigue sin preguntar.
            let read_only = workspace && meta["tool_annotations"]["readOnlyHint"] == true;
            return if autonomous || read_only { ToolDecision::Allow } else { ToolDecision::Ask };
        }
        if policy::catastrophic_codex_request(method, params, &launch.protected_paths) {
            return deny(policy::catastrophic_denial(), policy::catastrophic_notice());
        }
        let is_command = method == "item/commandExecution/requestApproval";
        let is_change = method == "item/fileChange/requestApproval";
        let command = params["command"].as_str();
        if launch.deny_commands && is_command {
            return deny(policy::capability_command_denial(), policy::capability_command_notice());
        }
        if autonomous {
            if is_command && command.is_some_and(policy::opens_interactive_shell) {
                return deny(policy::interactive_shell_denial(), policy::interactive_shell_notice());
            }
            // Sin el comando o los archivos no hay nada que revisar: mejor preguntar que aceptar a ciegas.
            let unknown = (is_command && command.is_none()) || (is_change && !params["changes"].is_array());
            return if unknown { ToolDecision::Ask } else { ToolDecision::Allow };
        }
        let safe = (is_command && command.is_some_and(policy::is_safe_workspace_command))
            || (is_change && policy::codex_changes_stay_inside(params, &launch.work_dir, &launch.write_dirs, &launch.read_dirs));
        if workspace && safe {
            return ToolDecision::Allow;
        }
        ToolDecision::Ask
    }

    pub(crate) fn record_turn_snapshots(
        &self,
        run_id: &str,
        work_dir: String,
        work_before: HashMap<String, (u64, i64)>,
        meta_before: HashMap<String, String>,
    ) {
        let mut all = self.live.lock();
        let entry = all.entry(run_id.to_owned()).or_default();
        entry.work_dir = work_dir;
        entry.work_before = work_before;
        entry.meta_before = meta_before;
    }

    /// La interfaz vuelve a pedir el estado del bot: el evento no lleva datos que puedan llegar tarde.
    fn changed(&self, studio: &Studio, bot_id: &str) {
        let _ = studio.app.emit("bot-event", json!({ "type": "botChanged", "botId": bot_id }));
    }

    pub(crate) fn room_changed(&self, studio: &Studio, room_id: &str) {
        let _ = studio.app.emit("bot-event", json!({ "type": "roomChanged", "roomId": room_id }));
    }

    fn emit_global(&self, studio: &Studio, payload: Value) {
        let _ = studio.app.emit("bot-event", payload);
    }

    fn run_of(&self, studio: &Studio, bot: &Bot) -> Option<String> {
        if let Some(conv) = bot.conversation_id.as_deref() {
            if let Some(run) = studio.run_in(conv) {
                return Some(run);
            }
        }
        if let Ok(convs) = studio.db.bot_room_conversation_ids(&bot.id) {
            for conv in convs {
                if let Some(run) = studio.run_in(&conv) {
                    return Some(run);
                }
            }
        }
        None
    }

    fn busy(&self, studio: &Studio, bot: &Bot) -> bool {
        self.run_of(studio, bot).is_some()
    }
}

fn teammate_summary(bot: &Bot) -> String {
    let role = bot.role.trim();
    if !role.is_empty() {
        return role.chars().take(80).collect();
    }
    let first = bot.instructions.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    first.chars().take(80).collect()
}

fn teammates_for(studio: &Studio, bot: &Bot, room_id: Option<&str>) -> Vec<protocol::TeammateBrief> {
    if !bot.capabilities.can_delegate {
        return vec![];
    }
    let Ok(all) = studio.db.list_bots() else { return vec![] };
    let room = room_id.and_then(|rid| studio.db.get_bot_room(rid).ok());
    all.into_iter()
        .filter(|other| other.id != bot.id)
        .filter(|other| room.as_ref().is_none_or(|r| r.member_ids.contains(&other.id)))
        .take(12)
        .map(|other| protocol::TeammateBrief {
            summary: teammate_summary(&other),
            support: room.as_ref().is_some_and(|r| r.support_ids.contains(&other.id)),
            name: other.name,
        })
        .collect()
}

fn effective_revision(bot: &Bot, teammates: &[protocol::TeammateBrief], is_team_turn: bool, blind: bool, work_dir: &str) -> i64 {
    if !is_team_turn && (!bot.capabilities.can_delegate || teammates.is_empty()) {
        return bot.profile_revision;
    }
    let mut h = DefaultHasher::new();
    bot.profile_revision.hash(&mut h);
    is_team_turn.hash(&mut h);
    blind.hash(&mut h);
    work_dir.hash(&mut h);
    for tm in teammates {
        tm.name.hash(&mut h);
        tm.summary.hash(&mut h);
        tm.support.hash(&mut h);
    }
    (h.finish() & 0x7FFF_FFFF_FFFF_FFFF) as i64
}

/// Rutas críticas de este equipo: datos de Duovra y credenciales, también las de las cuentas adicionales.
fn protected_paths(studio: &Studio) -> Result<Vec<String>> {
    Ok(policy::protected_paths(studio.db.data_dir().as_deref(), dirs::home_dir().as_deref(), &studio.db.list_accounts()?))
}

/// Tope por defecto de pasos internos (`--max-turns`) en bots de Claude Code.
/// Respeta cualquier valor explícito en `settings` (`0` desactiva el tope).
pub const DEFAULT_BOT_CLAUDE_MAX_TURNS: u32 = 24;
pub const DEFAULT_LEADER_CLAUDE_MAX_TURNS: u32 = 8;

/// Error de un turno que agotó sus pasos internos. La tarea se pausa por límite, no falla.
pub const STEP_CAP_REACHED: &str = "El turno llegó al máximo de pasos seguidos. Lo hecho hasta aquí se conserva.";

pub(super) fn claude_max_turns(studio: &Studio, is_leader: bool) -> Option<u32> {
    let key = if is_leader { "bots.leaderMaxTurns" } else { "bots.claudeMaxTurns" };
    let default = if is_leader { DEFAULT_LEADER_CLAUDE_MAX_TURNS } else { DEFAULT_BOT_CLAUDE_MAX_TURNS };
    match studio.db.get_setting(key).and_then(|v| v.as_i64()) {
        Some(0) => None,
        Some(n) if n > 0 => Some(n.clamp(1, 200) as u32),
        _ => Some(default),
    }
}

/// Carpetas y perfil de una conversación. `None` en el Chat.
pub fn launch(studio: &Studio, conversation_id: &str, agent: &str) -> Result<Option<Launch>> {
    if !studio.bots.owns(conversation_id) {
        return Ok(None);
    }
    let Some(bot) = studio.db.bot_of_conversation(conversation_id)? else { return assistant::launch(studio, conversation_id) };
    let room_id = studio.db.room_of_conversation(conversation_id)?;
    let room = room_id.as_deref().and_then(|rid| studio.db.get_bot_room(rid).ok());
    let task = studio.db.active_bot_task(&bot.id)?;
    let team_run = match (&room_id, &task) {
        (Some(_), Some(t)) => supervisor::team_run_of_task(studio, t.clone()).ok().flatten(),
        _ => None,
    };
    let is_team_turn = team_run.is_some();
    let blind = is_team_turn && room.as_ref().is_some_and(|r| r.blind_ids.contains(&bot.id));
    let mut work = studio.db.get_project(&bot.project_id)?.path;
    if let Some(dir) = team_run
        .as_ref()
        .and_then(|r| r.run_dir.as_deref())
        .filter(|d| std::path::Path::new(d).is_dir())
    {
        work = dir.to_owned();
    }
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
        // Carpetas compartidas de la Sala: se inyectan respetando siempre la guarda de seguridad,
        // sin elevar la política de permisos del bot ni sobreescribir una carpeta propia de solo lectura.
        if let Some(room) = &room {
            let mut known_read: HashSet<String> = read_dirs.iter().map(|p| crate::util::path_key(p)).collect();
            let mut known_write: HashSet<String> = write_dirs.iter().map(|p| crate::util::path_key(p)).collect();
            for folder in &room.folders {
                let now = commands::resolve(studio, folder)
                    .with_context(|| format!("Revisa la carpeta compartida {} en la configuración de la sala", folder.path))?;
                anyhow::ensure!(
                    now.path == folder.path,
                    "La carpeta compartida {} apunta ahora a otro sitio. Vuelve a añadirla en la configuración de la sala.",
                    folder.path
                );
                let key = crate::util::path_key(&now.path);
                if folder.access == "write" {
                    if !known_read.contains(&key) && known_write.insert(key) {
                        write_dirs.push(now.path);
                    }
                } else if !known_write.contains(&key) && known_read.insert(key) {
                    read_dirs.push(now.path);
                }
            }
        }
    }
    let has_soul = !bot.instructions.trim().is_empty();
    let (teammates, profile, reminder) = if is_team_turn {
        let has_support = bot.capabilities.can_delegate
            && room.as_ref().is_some_and(|r| r.support_ids.iter().any(|id| id != &bot.id));
        let support_teammates: Vec<protocol::TeammateBrief> = if has_support {
            teammates_for(studio, &bot, room_id.as_deref()).into_iter().filter(|tm| tm.support).collect()
        } else {
            vec![]
        };
        let profile = protocol::profile_for(
            &bot,
            agent,
            &work,
            &support_teammates,
            protocol::ProfileMode::TeamTurn { has_support, blind },
        );
        let reminder = protocol::team_reminder(turn, bot.limits.max_turns_per_task);
        (support_teammates, profile, reminder)
    } else {
        let teammates = teammates_for(studio, &bot, room_id.as_deref());
        let prior_user_msgs = if !has_soul && bot.capabilities.auto_memory && room_id.is_none() {
            studio.db.bot_user_message_count(&bot).unwrap_or(0)
        } else {
            0
        };
        let nudge_soul = !has_soul && bot.capabilities.auto_memory && prior_user_msgs >= 2;
        let profile = protocol::profile(&bot, agent, &work, &teammates);
        let reminder = protocol::reminder(turn, bot.limits.max_turns_per_task, bot.capabilities.auto_memory, has_soul, nudge_soul);
        (teammates, profile, reminder)
    };
    let revision = effective_revision(&bot, &teammates, is_team_turn, blind, &work);
    let protected_paths = protected_paths(studio)?;
    let max_turns = claude_max_turns(studio, false);
    Ok(Some(Launch {
        revision,
        permission_level: bot.permission_level.clone(),
        work_dir: work,
        protected_paths,
        deny_commands: !bot.capabilities.commands,
        allow_files: bot.capabilities.files,
        is_team_turn,
        max_turns,
        write_dirs,
        read_dirs,
        profile,
        reminder,
        context_from_seq: if room_id.is_some() { 0 } else { bot.context_from_seq },
        bot_id: bot.id,
        assistant: None,
    }))
}

impl Launch {
    /// En «Autónomo», Claude Code consulta a Duovra cada herramienta con un hook, como Codex con `untrusted`.
    /// El asistente de equipos también: se le rechazan todas.
    pub fn reviews_every_tool(&self) -> bool {
        self.permission_level == policy::AUTONOMOUS || self.assistant.is_some()
    }

    /// Texto que recibe el proveedor: el perfil solo si la sesión no lo tiene ya.
    pub fn wrap(&self, db: &Db, agent: &str, session: Option<&str>, text: &str) -> String {
        if let Some(now) = &self.assistant {
            return format!("{}{text}", if session.is_some() { now } else { &self.profile });
        }
        let known = session.and_then(|s| db.bot_profile_delivered(&self.bot_id, agent, s).ok().flatten()) == Some(self.revision);
        format!("{}{text}{}", if known { "" } else { self.profile.as_str() }, self.reminder)
    }
}

/// Cierre de un turno de bot, con el resultado ya guardado y `lifecycle` tomado: solo prepara y delega.
pub fn finished(studio: &Arc<Studio>, run: &Run, status: &str, message: &Message, session: Option<&str>, quota_signal: bool, compacted: bool) {
    let Some(launch) = &run.bot else { return };
    if launch.assistant.is_some() {
        studio.bots.emit_global(studio, json!({ "type": "assistantChanged" }));
        // El turno del Líder de una sala puede mover su encargo: encargar trabajo, esperar o cerrar.
        let (studio, conversation, status, message_id) = (studio.clone(), run.conversation_id.clone(), status.to_owned(), message.id.clone());
        let (content, error) = (message.content.clone(), message.error.clone());
        tauri::async_runtime::spawn(async move {
            rooms::on_leader_settled(&studio, &conversation, &message_id, &status, &content, error.as_deref(), quota_signal);
        });
        return;
    }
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
