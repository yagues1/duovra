//! Asistente de equipos: una conversación guiada que propone una sala cooperativa completa y la aplica en un paso.
//!
//! Son turnos normales sobre los mismos runners que un bot, pero sin herramientas ni carpetas, y en un
//! proyecto oculto propio (`bot_team_drafts`): ni el Chat ni la lista de bots lo ven. La propuesta es un
//! bloque JSON al final de la respuesta. Es un dato: no cambia nada hasta que el usuario pulsa «Aplicar»,
//! y entonces se vuelve a leer del mensaje guardado, no de la interfaz.

use anyhow::{anyhow, bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

use super::{commands, home, policy, protocol, rooms, settings, supervisor, Launch};
use crate::agents::{redact_secrets, Permissions, SendRequest, Studio};
use crate::db::bots::{
    Bot, BotInput, BotLimits, BotModel, BotRoom, BotRoomConfigInput, TeamChange,
    DEFAULT_MAX_HANDOFFS, MAX_MAX_HANDOFFS, MIN_MAX_HANDOFFS, NEW_TEAM,
};
use crate::util::new_id;

const FENCE: &str = "```duovra-team";
/// Carpeta de trabajo vacía que comparten las conversaciones del asistente.
const WORK: &str = "asistente";
const PAGE: i64 = 60;
const MAX_SOUL: usize = protocol::MAX_SOUL_INSTRUCTIONS_CHARS;
const MAX_SPECIALTY: usize = protocol::MAX_SOUL_ROLE_CHARS;

const RULES: &str = r#"You are Duovra's team assistant. You help the user design a cooperative team of bots (a "room") by talking with them. You only design the team: never do the team's work, and never try to use tools, files or the web. There are none here.

How to talk:
- Reply in the user's language: short, warm and direct, with no technical plumbing (never mention JSON, blocks, SOUL or field names; say "instructions").
- Ask only what changes the design, one or two questions per message and two rounds at most. Offer concrete options the user can just pick. If the request is already clear, propose the team straight away.
- What you need to know: the goal, whether they want a cooperative team ("team") or free chat ("free"), which bots to create and which existing ones to reuse, who starts each request (entry bot), who is support on demand, who works unbiased/isolated ("blind"), and how they collaborate (including when a bot should return work to another if quality is not met).

How cooperative teams work:
- A room has 2 to 5 bots and at least one principal.
- mode: "team" (cooperative: the user sends a request to the entry bot, and bots dynamically hand off, return work for fixes, consult support bots, and deliver the final answer) or "free" (normal chat with @mentions).
- role: "principal" (active team member, can be the entry bot and own handoffs) or "support" (specialist consultant on demand; cannot be the entry bot).
- blind: true if that bot should work unbiased/isolated (receives only the user's original request and the specific instruction given to it, without seeing other bots' opinions or prior discussion). Great for independent reviewers, judges, or second opinions.
- entry_bot: exact name of the principal bot that receives each user request first (only for "team" mode).
- dynamics: short, clear collaboration rules in the user's language (2 to 5 lines): how work flows between teammates, who reviews/verifies, when a bot must return work to another with concrete corrections if quality or rigor is missing, when to consult support bots, and who delivers the final result to the user.
- max_handoffs: optional handoff limit per request (default 10, between 2 and 20).
- Reuse an existing bot when it already fits, using its exact name. Create only what is missing, with short names.
- soul: the instructions of that bot, in the user's language, in 3 to 8 short lines: what it does, how it delivers its work and what it must not do.
- Models, permissions and folders are not part of the design. They use the user's defaults and are changed later in each bot's settings.

When the design is clear, write one or two sentences and end your reply with this block and nothing after it. Duovra hides it and shows a summary card with a button to apply it. Nothing changes until the user presses it, so never say it is already done:
```duovra-team
{"name":"Short room name","context":"What the whole team must know","mode":"team","entry_bot":"Name","dynamics":"How teammates collaborate, return work for fixes, and deliver the final result","max_handoffs":10,"bots":[{"name":"Name","role":"principal","blind":false,"specialty":"2-4 words","soul":"Instructions"}]}
```
- Always send the whole team, not only what changes: whoever is missing leaves the room (the bot is not deleted).
- For an existing bot, omit specialty and soul to leave it as it is. Include them only to change them, complete, because they replace the previous ones everywhere that bot is used.
- For a "free" room, set "mode":"free" and omit entry_bot and dynamics.
- Omit the block while you are still asking.
"#;

pub(super) const NO_TOOLS: &str = "The team assistant has no tools. Answer from the conversation.";

#[derive(Deserialize)]
struct WireBot {
    name: String,
    #[serde(default)]
    role: String,
    #[serde(default, alias = "unbiased", alias = "isolated", alias = "sin_sesgo", alias = "sinSesgo")]
    blind: bool,
    #[serde(default)]
    specialty: Option<String>,
    #[serde(default)]
    soul: Option<String>,
}

#[derive(Deserialize)]
struct Wire {
    name: String,
    #[serde(default)]
    context: Option<String>,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default, alias = "entryBot", alias = "entry")]
    entry_bot: Option<String>,
    #[serde(default, alias = "collaboration")]
    dynamics: Option<String>,
    #[serde(default, alias = "maxHandoffs")]
    max_handoffs: Option<i64>,
    bots: Vec<WireBot>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlannedBot {
    /// `None`: se crea.
    id: Option<String>,
    name: String,
    support: bool,
    blind: bool,
    specialty: String,
    soul: String,
    avatar: Value,
    /// `create`, `update` (cambian sus instrucciones) o `keep`.
    action: &'static str,
}

/// Equipo cooperativo propuesto, ya comprobado contra los bots que existen.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct TeamPlan {
    name: String,
    context: String,
    mode: String,
    entry_bot: Option<String>,
    dynamics: String,
    max_handoffs: i64,
    bots: Vec<PlannedBot>,
    /// Miembros actuales que salen de la sala.
    leaving: Vec<String>,
}

fn clip(text: &str, max: usize) -> String {
    text.trim().chars().take(max).collect()
}

fn key(name: &str) -> String {
    name.trim().trim_start_matches('@').to_lowercase()
}

/// Mascota distinta de las que ya hay: el color y la forma menos usados.
fn avatar(taken: &[Value]) -> Value {
    let least = |field: &str, options: &[&str]| {
        let used = |option: &str| taken.iter().filter(|a| a[field] == option).count();
        let from = taken.len() % options.len();
        (0..options.len())
            .map(|i| options[(from + i) % options.len()])
            .min_by_key(|o| used(o))
            .unwrap_or_default()
            .to_owned()
    };
    json!({ "v": 1, "shape": least("shape", &commands::SHAPES), "color": least("color", &commands::COLORS), "detail": "none" })
}

/// Propuesta de una respuesta. `None` si no trae ninguna; error, con el motivo, si no se puede aplicar.
fn plan(content: &str, existing: &[Bot], room: Option<&BotRoom>) -> Result<Option<TeamPlan>> {
    let Some(at) = content.rfind(FENCE) else { return Ok(None) };
    let body = &content[at + FENCE.len()..];
    let body = body.split_once("\n```").map_or(body, |(inner, _)| inner);
    let wire: Wire = serde_json::from_str(body.trim().trim_end_matches('`').trim())
        .map_err(|_| anyhow!("La propuesta llegó incompleta."))?;
    if redact_secrets(body) != body {
        bail!("La propuesta incluye algo que parece una clave o una contraseña.");
    }
    let in_room = |bot: &Bot| room.is_some_and(|r| r.member_ids.contains(&bot.id));
    let mut avatars: Vec<Value> = existing.iter().map(|b| b.avatar.clone()).collect();
    let mut bots: Vec<PlannedBot> = vec![];
    for wired in &wire.bots {
        let name = clip(wired.name.trim().trim_start_matches('@'), 40);
        if bots.iter().any(|b| key(&b.name) == key(&name)) {
            bail!("La propuesta repite el nombre de un bot.");
        }
        let role = wired.role.to_lowercase();
        let support = role.starts_with("support") || role.starts_with("apoyo");
        let given = |text: &Option<String>, max| text.as_deref().map(|t| clip(t, max)).filter(|t| !t.is_empty());
        let (specialty, soul) = (given(&wired.specialty, MAX_SPECIALTY), given(&wired.soul, MAX_SOUL));
        let same = |bot: &&Bot| key(&bot.name) == key(&name);
        match existing.iter().filter(same).find(|b| in_room(b)).or_else(|| existing.iter().find(same)) {
            Some(bot) => {
                let specialty = specialty.unwrap_or_else(|| bot.role.clone());
                let soul = soul.unwrap_or_else(|| bot.instructions.clone());
                let action = if specialty == bot.role && soul == bot.instructions { "keep" } else { "update" };
                bots.push(PlannedBot {
                    id: Some(bot.id.clone()),
                    name: bot.name.clone(),
                    support,
                    blind: wired.blind,
                    specialty,
                    soul,
                    avatar: bot.avatar.clone(),
                    action,
                });
            }
            None => {
                let Some(soul) = soul else { bail!("A la propuesta le faltan las instrucciones de {name}.") };
                let avatar = avatar(&avatars);
                avatars.push(avatar.clone());
                bots.push(PlannedBot {
                    id: None,
                    name,
                    support,
                    blind: wired.blind,
                    specialty: specialty.unwrap_or_default(),
                    soul,
                    avatar,
                    action: "create",
                });
            }
        }
    }

    let dynamics = wire.dynamics.as_deref().map(|d| clip(d, 2_000)).unwrap_or_default();
    let raw_mode = wire.mode.as_deref().map(|m| m.trim().to_ascii_lowercase());
    let mode = match raw_mode.as_deref() {
        Some("free" | "libre") => "free".to_owned(),
        Some("team" | "equipo" | "cooperative" | "cooperativo" | "workflow") => "team".to_owned(),
        Some(other) if !other.is_empty() => other.to_owned(),
        _ => {
            if !dynamics.is_empty() || wire.entry_bot.as_deref().is_some_and(|s| !s.trim().is_empty()) {
                "team".to_owned()
            } else {
                "free".to_owned()
            }
        }
    };

    let entry_bot = if mode == "team" {
        if let Some(raw_entry) = wire.entry_bot.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let resolved = bots
                .iter()
                .find(|b| key(&b.name) == key(raw_entry))
                .map_or_else(|| raw_entry.trim_start_matches('@').to_owned(), |b| b.name.clone());
            Some(resolved)
        } else {
            bots.iter().find(|b| !b.support).map(|b| b.name.clone())
        }
    } else {
        None
    };

    let max_handoffs = wire
        .max_handoffs
        .unwrap_or_else(|| room.map(|r| r.max_handoffs).unwrap_or(DEFAULT_MAX_HANDOFFS))
        .clamp(MIN_MAX_HANDOFFS, MAX_MAX_HANDOFFS);

    let leaving = existing
        .iter()
        .filter(|b| in_room(b) && !bots.iter().any(|p| p.id.as_deref() == Some(b.id.as_str())))
        .map(|b| b.name.clone())
        .collect();

    let mut out = TeamPlan {
        name: wire.name,
        context: wire.context.unwrap_or_else(|| room.map(|r| r.description.clone()).unwrap_or_default()),
        mode,
        entry_bot,
        dynamics,
        max_handoffs,
        bots,
        leaving,
    };
    let checked = config(&out, &HashMap::new())?;
    out.name = checked.name;
    out.context = checked.description;
    out.dynamics = checked.dynamics;
    out.max_handoffs = checked.max_handoffs;
    Ok(Some(out))
}

/// Configuración de sala de un equipo. `ids`: identificador de cada bot nuevo, por nombre.
fn config(plan: &TeamPlan, ids: &HashMap<String, String>) -> Result<BotRoomConfigInput> {
    let id_of = |bot: &PlannedBot| {
        bot.id
            .clone()
            .or_else(|| ids.get(&key(&bot.name)).cloned())
            .unwrap_or_else(|| key(&bot.name))
    };
    let entry_bot_id = plan.entry_bot.as_deref().map(|entry_name| {
        plan.bots
            .iter()
            .find(|b| b.name == entry_name)
            .map_or_else(|| entry_name.to_owned(), id_of)
    });
    rooms::clean_room_config(BotRoomConfigInput {
        name: plan.name.clone(),
        description: plan.context.clone(),
        member_ids: plan.bots.iter().map(id_of).collect(),
        support_ids: plan.bots.iter().filter(|b| b.support).map(id_of).collect(),
        blind_ids: plan.bots.iter().filter(|b| b.blind).map(id_of).collect(),
        folders: vec![],
        mode: plan.mode.clone(),
        entry_bot_id,
        dynamics: plan.dynamics.clone(),
        max_handoffs: plan.max_handoffs,
    })
}

/// Cómo está la sala ahora y qué bots se pueden reutilizar. Cambia entre mensajes: viaja en todos.
fn situation(studio: &Studio, room: Option<&BotRoom>) -> Result<String> {
    let bots = studio.db.list_bots()?;
    let name = |id: &str| bots.iter().find(|b| b.id == id).map_or("", |b| b.name.as_str());
    let mut out = String::from("<duovra_team_now>\n");
    match room {
        Some(room) => {
            out.push_str(&format!(
                "Room \"{}\", which the user wants to configure. Mode: {}. Context: {}\nMembers:\n",
                room.name,
                room.mode,
                if room.description.is_empty() { "(none)" } else { &room.description }
            ));
            for id in &room.member_ids {
                let Some(bot) = bots.iter().find(|b| &b.id == id) else { continue };
                let role = if room.support_ids.contains(id) { "support" } else { "principal" };
                let blind = if room.blind_ids.contains(id) { ", blind/unbiased" } else { "" };
                let entry = if room.entry_bot_id.as_deref() == Some(id.as_str()) { ", entry bot" } else { "" };
                out.push_str(&format!(
                    "- {} ({role}{blind}{entry}). Specialty: {}\n  Instructions: {}\n",
                    bot.name,
                    bot.role,
                    clip(&bot.instructions, MAX_SOUL).replace('\n', "\n  ")
                ));
            }
            if room.mode == "team" {
                if let Some(eid) = room.entry_bot_id.as_deref() {
                    out.push_str(&format!("Entry bot: {}\n", name(eid)));
                }
                out.push_str(&format!("Max handoffs per request: {}\n", room.max_handoffs));
                if !room.dynamics.trim().is_empty() {
                    out.push_str(&format!("Team dynamics:\n{}\n", room.dynamics.trim()));
                }
            } else {
                out.push_str("Mode: free conversation.\n");
            }
        }
        None => out.push_str("There is no room yet: the user is creating a new one.\n"),
    }
    let others: Vec<&Bot> = bots
        .iter()
        .filter(|b| room.is_none_or(|r| !r.member_ids.contains(&b.id)))
        .take(30)
        .collect();
    if others.is_empty() {
        out.push_str("There are no other bots to reuse.\n");
    } else {
        out.push_str("Other existing bots that can be reused:\n");
        for bot in others {
            let about = clip(&bot.instructions.replace('\n', " "), 200);
            let specialty = if bot.role.is_empty() { String::new() } else { format!(" Specialty: {}.", bot.role) };
            out.push_str(&format!("- {}.{specialty} {about}\n", bot.name));
        }
    }
    out.push_str("</duovra_team_now>\n\n");
    Ok(out)
}

/// Turno del asistente: sin carpetas, sin comandos y con todas las herramientas rechazadas.
pub(super) fn launch(studio: &Studio, conversation_id: &str) -> Result<Option<Launch>> {
    let Some(draft) = studio.db.team_draft_of_conversation(conversation_id)? else { return Ok(None) };
    let room = (draft != NEW_TEAM).then(|| studio.db.get_bot_room(&draft)).transpose()?;
    let now = situation(studio, room.as_ref())?;
    Ok(Some(Launch {
        bot_id: String::new(),
        revision: 0,
        permission_level: policy::ASK.to_owned(),
        work_dir: home::work(&commands::data_dir(studio)?, WORK).to_string_lossy().into_owned(),
        protected_paths: policy::protected_paths(studio.db.data_dir().as_deref(), dirs::home_dir().as_deref()),
        deny_commands: true,
        write_dirs: vec![],
        read_dirs: vec![],
        profile: format!("<duovra_team_assistant>\n{RULES}</duovra_team_assistant>\n\n{now}"),
        reminder: String::new(),
        context_from_seq: 0,
        assistant: Some(now),
    }))
}

/// Lo que ve la interfaz: la conversación sin los bloques y la última propuesta, comprobada ahora mismo.
pub fn state(studio: &Studio, room: Option<&str>) -> Result<Value> {
    let current = room.map(|id| studio.db.get_bot_room(id)).transpose()?;
    let Some(draft) = studio.db.team_draft(room.unwrap_or(NEW_TEAM))? else {
        return Ok(json!({ "messages": [], "live": null, "appliedMessageId": null }));
    };
    let messages = studio.db.bot_messages(&draft.conversation_id, None, PAGE)?;
    let proposal = messages
        .iter()
        .rfind(|m| m.role == "assistant" && m.status == "done" && m.content.contains(FENCE))
        .map(|m| m.id.clone());
    let existing = studio.db.list_bots()?;
    let shown: Vec<Value> = messages
        .iter()
        .map(|m| {
            let (plan, error) = if proposal.as_ref() != Some(&m.id) {
                (None, None)
            } else {
                match plan(&m.content, &existing, current.as_ref()) {
                    Ok(plan) => (plan, None),
                    Err(err) => (None, Some(err.to_string())),
                }
            };
            let content = if m.role == "assistant" {
                protocol::without_block(&m.content, FENCE)
            } else {
                m.content.clone()
            };
            json!({
                "id": m.id,
                "role": m.role,
                "content": content,
                "status": m.status,
                "error": m.error,
                "createdAt": m.created_at,
                "plan": plan,
                "planError": error
            })
        })
        .collect();
    let live = studio
        .run_in(&draft.conversation_id)
        .and_then(|id| studio.run(&id))
        .map(|run| json!({ "runId": run.id, "messageId": run.message_id, "items": run.live_items() }));
    Ok(json!({ "messages": shown, "live": live, "appliedMessageId": draft.applied_message_id }))
}

/// Envía un mensaje al asistente con el modelo predeterminado de Bots.
pub fn send(studio: &Arc<Studio>, room: Option<&str>, text: &str, model: &BotModel) -> Result<()> {
    let text = text.trim();
    if text.is_empty() {
        bail!("El mensaje está vacío.");
    }
    policy::permissions(&model.agent, policy::ASK)?;
    if model.model.trim().is_empty() {
        bail!("Elige un modelo para el bot.");
    }
    let _gate = studio.bots.gate.lock();
    if let Some(id) = room {
        studio.db.get_bot_room(id)?;
    }
    let work = home::create(&commands::data_dir(studio)?, WORK)?;
    let draft = studio.db.ensure_team_draft(room.unwrap_or(NEW_TEAM), &work.to_string_lossy())?;
    if studio.run_in(&draft.conversation_id).is_some() {
        bail!("El asistente todavía está respondiendo.");
    }
    studio.bots.register(&draft.conversation_id);
    let permissions = match model.agent.as_str() {
        "codex" => Permissions { sandbox: Some("read-only".into()), approval: Some("untrusted".into()), ..Default::default() },
        agent => policy::permissions(agent, policy::ASK)?,
    };
    let target = supervisor::target_of(studio, model)?;
    let started = studio.start_bot_turn(
        SendRequest {
            conversation_id: draft.conversation_id,
            agent: model.agent.clone(),
            model: model.model.clone(),
            effort: model.effort.clone(),
            text: text.to_owned(),
            attachments: vec![],
            speed: None,
            permissions: Some(permissions),
            purpose: None,
            work_mode: None,
            approved_plan: None,
            review: None,
            provider_command: false,
            ahead_of_queue: false,
        },
        target,
    )?;
    studio.bots.emit_global(
        studio,
        json!({ "type": "assistantStarted", "roomId": room, "runId": started["runId"], "messageId": started["assistantMessage"]["id"] }),
    );
    Ok(())
}

pub async fn stop(studio: &Arc<Studio>, room: Option<&str>) -> Result<()> {
    let run = studio
        .db
        .team_draft(room.unwrap_or(NEW_TEAM))?
        .and_then(|d| studio.run_in(&d.conversation_id));
    supervisor::cancel_runs(studio, run.into_iter().collect()).await
}

/// «Empezar de cero»: borra lo hablado. El equipo no cambia.
pub fn reset(studio: &Studio, room: Option<&str>) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    let Some(draft) = studio.db.team_draft(room.unwrap_or(NEW_TEAM))? else { return Ok(()) };
    if studio.run_in(&draft.conversation_id).is_some() {
        bail!("Detén el asistente antes de empezar de cero.");
    }
    studio.db.delete_project(&draft.project_id)
}

/// Aplica la propuesta de un mensaje: crea los bots que faltan con los ajustes predeterminados, cambia las
/// instrucciones de los que lo necesitan y deja la sala cooperativa lista. Devuelve la sala.
pub fn apply(studio: &Arc<Studio>, room: Option<&str>, message_id: &str, model: &BotModel) -> Result<String> {
    let _gate = studio.bots.gate.lock();
    let gone = || anyhow!("Esa propuesta ya no existe.");
    let draft = studio.db.team_draft(room.unwrap_or(NEW_TEAM))?.ok_or_else(gone)?;
    if draft.applied_message_id.as_deref() == Some(message_id) {
        bail!("Este equipo ya está aplicado.");
    }
    let message = studio.db.get_message(message_id)?;
    if message.conversation_id != draft.conversation_id || message.role != "assistant" || message.status != "done" {
        return Err(gone());
    }
    let current = room.map(|id| studio.db.get_bot_room(id)).transpose()?;
    if let Some(room) = &current {
        if commands::room_busy(studio, room)? || studio.db.active_room_team_run(&room.id)?.is_some() {
            bail!("Detén los bots activos en esta sala antes de cambiar el equipo.");
        }
    }
    let plan = plan(&message.content, &studio.db.list_bots()?, current.as_ref())?.ok_or_else(gone)?;

    let defaults = settings::load(&studio.db);
    let quota_stop_percent = if defaults.quota_stop_enabled { defaults.quota_stop_percent } else { 0 };
    let mut created = vec![];
    for bot in plan.bots.iter().filter(|b| b.id.is_none()) {
        created.push((
            new_id(),
            commands::validate(
                studio,
                BotInput {
                    name: bot.name.clone(),
                    role: bot.specialty.clone(),
                    instructions: bot.soul.clone(),
                    avatar: bot.avatar.clone(),
                    permission_level: defaults.default_permission.clone(),
                    models: vec![model.clone()],
                    folders: vec![],
                    limits: BotLimits { quota_stop_percent, ..Default::default() },
                    fallback_mode: "ask".to_owned(),
                    capabilities: Default::default(),
                },
                |_| false,
            )?,
        ));
    }
    let ids = created.iter().map(|(id, input)| (key(&input.name), id.clone())).collect();
    let mut next = config(&plan, &ids)?;
    next.folders = current.as_ref().map(|r| r.folders.clone()).unwrap_or_default();
    let souls: Vec<_> = plan
        .bots
        .iter()
        .filter(|b| b.action == "update")
        .filter_map(|b| Some((b.id.clone()?, b.specialty.clone(), b.soul.clone())))
        .collect();

    let data = commands::data_dir(studio)?;
    let save = || -> Result<BotRoom> {
        let bots = created
            .iter()
            .map(|(id, input)| Ok((id.clone(), home::create(&data, id)?.to_string_lossy().into_owned(), input.clone())))
            .collect::<Result<Vec<_>>>()?;
        studio.db.apply_team(&TeamChange {
            draft_id: &draft.id,
            message_id,
            room_id: room,
            bots: &bots,
            souls: &souls,
            room: &next,
        })
    };
    let saved = save().inspect_err(|_| {
        for (id, _) in &created {
            let _ = home::remove(&data, id);
        }
    })?;
    for id in created.iter().map(|(id, _)| id).chain(souls.iter().map(|(id, ..)| id)) {
        studio.bots.changed(studio, id);
    }
    studio.bots.room_changed(studio, &saved.id);
    Ok(saved.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{bots::tests::input, Db};

    fn bots() -> Vec<Bot> {
        let db = Db::open_memory().unwrap();
        ["Lía", "Nilo"]
            .iter()
            .map(|name| db.create_bot(name, &format!("C:/bots/{name}/work"), &input(name)).unwrap())
            .collect()
    }

    fn read(plan_json: &str) -> Result<TeamPlan> {
        plan(&format!("Así.\n```duovra-team\n{plan_json}\n```"), &bots(), None)
            .map(|p| p.expect("hay propuesta"))
    }

    #[test]
    fn la_propuesta_cooperativa_se_valida_con_las_reglas_de_la_sala() {
        assert!(plan("¿Cuál es el objetivo?", &bots(), None).unwrap().is_none());
        let ok = read(
            r#"{"name":"Equipo","mode":"team","entry_bot":"@lía","dynamics":"Lía prepara, Uma revisa sin sesgo y devuelve si hay fallos.","max_handoffs":12,"bots":[{"name":"@lía"},{"name":"Nilo","role":"Apoyo"},{"name":"Uma","blind":true,"soul":"Revisa sin sesgo."}]}"#,
        )
        .unwrap();
        assert_eq!(ok.mode, "team");
        assert_eq!(ok.entry_bot.as_deref(), Some("Lía"));
        assert_eq!(ok.max_handoffs, 12);
        assert_eq!(
            ok.bots
                .iter()
                .map(|b| (b.name.as_str(), b.support, b.blind, b.action))
                .collect::<Vec<_>>(),
            [("Lía", false, false, "keep"), ("Nilo", true, false, "keep"), ("Uma", false, true, "create")]
        );

        let refused = |json: &str| read(json).unwrap_err().to_string();
        assert_eq!(refused(r#"{"name":"Equipo","bots":["#), "La propuesta llegó incompleta.");
        assert_eq!(refused(r#"{"name":"E","bots":[{"name":"Lía"},{"name":"lía"}]}"#), "La propuesta repite el nombre de un bot.");
        assert_eq!(refused(r#"{"name":"E","bots":[{"name":"Lía"},{"name":"Uma"}]}"#), "A la propuesta le faltan las instrucciones de Uma.");
        assert!(refused(r#"{"name":"E","mode":"team","entry_bot":"Nilo","bots":[{"name":"Lía"},{"name":"Nilo","role":"support"}]}"#).contains("apoyo"));
        assert!(refused(r#"{"name":"E","mode":"team","entry_bot":"Otro","bots":[{"name":"Lía"},{"name":"Nilo"}]}"#).contains("pertenecer a esta sala"));
        assert!(refused(r#"{"name":"E","bots":[{"name":"Lía"},{"name":"Uma","soul":"password: hunter2"}]}"#).contains("contraseña"));
    }

    #[test]
    fn cada_bot_nuevo_recibe_una_mascota_distinta() {
        let mut taken = vec![];
        for _ in 0..8 {
            let next = avatar(&taken);
            assert!(!taken.contains(&next), "{next}");
            taken.push(next);
        }
        assert_eq!(
            taken.iter().map(|a| a["color"].as_str().unwrap()).collect::<std::collections::HashSet<_>>().len(),
            8
        );
    }
}
