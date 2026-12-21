//! Líder fijo de cada sala en modo Equipo (`hub-and-spoke`).
//!
//! El Líder no es un bot de la lista: es la conversación oculta de la sala (`bot_team_drafts`, la misma que
//! usaba el asistente de equipos), sin herramientas ni carpetas. Con él se habla en el hilo de la sala. En
//! cada turno decide una sola cosa con un bloque `duovra-leader`: contestar (`reply`), proponer cambios en
//! el equipo (`propose_team`), encargar trabajo a un miembro (`dispatch`) o entregar el resultado final
//! (`complete`). Los miembros siempre le devuelven su resultado; el motor de salas (`rooms`) hace el resto.

use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::sync::Arc;

use super::{commands, home, policy, protocol, settings, supervisor};
use crate::agents::{redact_secrets, Permissions, SendRequest, Studio};
use crate::db::bots::{Bot, BotModel, BotRoom, BotRoomTeamRun, NEW_TEAM};

pub const FENCE: &str = "```duovra-leader";
/// Quién tiene el turno en `bot_room_team_runs.current_bot_id` cuando le toca al Líder.
pub const LEADER: &str = "leader";
/// Encargos al mismo miembro dentro de una misma petición antes de pausar.
pub const MAX_BOT_ATTEMPTS: i64 = 3;
/// Carpeta de trabajo vacía que comparten las conversaciones del Líder.
pub(super) const WORK: &str = "asistente";
const MAX_CONTEXT: usize = 6_000;
const MAX_SOUL: usize = protocol::MAX_SOUL_INSTRUCTIONS_CHARS;

/// Archivo que el Líder pasa a un miembro: de quién es y su ruta en la carpeta de trabajo de ese bot.
#[derive(Debug, Clone, PartialEq)]
pub struct LeaderFile {
    pub from: Option<String>,
    pub path: String,
}

/// Lo que decide el Líder al terminar un turno.
#[derive(Debug, Clone, PartialEq)]
pub enum LeaderDecision {
    Reply,
    ProposeTeam,
    Dispatch { to_bot: String, instruction: String, context: String, files: Vec<LeaderFile> },
    Complete,
}

impl LeaderDecision {
    pub fn key(&self) -> &'static str {
        match self {
            LeaderDecision::Reply => "reply",
            LeaderDecision::ProposeTeam => "propose_team",
            LeaderDecision::Dispatch { .. } => "dispatch",
            LeaderDecision::Complete => "complete",
        }
    }
}

/// JSON del último bloque `fence` de una respuesta.
pub(super) fn block(content: &str, fence: &str) -> Option<Value> {
    let at = content.rfind(fence)?;
    let tail = &content[at + fence.len()..];
    let body = tail.split_once("\n```").map_or(tail, |(inner, _)| inner);
    serde_json::from_str(body.trim().trim_end_matches('`').trim()).ok()
}

fn text_of(value: &Value, keys: &[&str]) -> String {
    keys.iter().find_map(|k| value[*k].as_str()).unwrap_or_default().trim().to_owned()
}

fn clean_file(path: &str) -> Option<String> {
    protocol::clean_rel_files(&[path.to_owned()]).pop()
}

/// Decisión del Líder. Sin bloque, o con uno que no se entiende, es una respuesta normal: nadie más trabaja.
pub fn decision(content: &str) -> LeaderDecision {
    let Some(value) = block(content, FENCE) else {
        return if content.contains(super::assistant::FENCE) { LeaderDecision::ProposeTeam } else { LeaderDecision::Reply };
    };
    match text_of(&value, &["action", "type", "kind"]).to_lowercase().as_str() {
        "propose_team" | "propose" | "team" | "change_team" => LeaderDecision::ProposeTeam,
        "complete" | "done" | "finish" | "deliver" | "final" => LeaderDecision::Complete,
        "dispatch" | "delegate" | "assign" | "handoff" => {
            let to_bot: String = text_of(&value, &["to_bot", "toBot", "to", "bot", "target"]).trim_start_matches('@').chars().take(40).collect();
            let instruction: String = text_of(&value, &["instruction", "task", "brief"]).chars().take(protocol::MAX_DELEGATION_BRIEF_CHARS).collect();
            let context: String = text_of(&value, &["context", "notes"]).chars().take(MAX_CONTEXT).collect();
            if to_bot.is_empty() || instruction.is_empty() || redact_secrets(&instruction) != instruction || redact_secrets(&context) != context {
                return LeaderDecision::Reply;
            }
            let files = value["files"]
                .as_array()
                .into_iter()
                .flatten()
                .take(protocol::MAX_DELEGATION_FILES)
                .filter_map(|f| match f {
                    Value::String(path) => Some(LeaderFile { from: None, path: clean_file(path)? }),
                    other => {
                        let from = Some(text_of(other, &["from", "bot", "owner"]).trim_start_matches('@').to_owned()).filter(|s| !s.is_empty());
                        Some(LeaderFile { from, path: clean_file(&text_of(other, &["path", "file"]))? })
                    }
                })
                .collect();
            LeaderDecision::Dispatch { to_bot, instruction, context, files }
        }
        _ => LeaderDecision::Reply,
    }
}

/// Texto que se enseña: sin el bloque de decisión ni el de la propuesta.
pub fn visible(content: &str) -> String {
    protocol::without_block(&protocol::without_block(content, FENCE), super::assistant::FENCE)
}

/// Modelo con el que trabaja el Líder: el de la sala o, si no tiene, el predeterminado de Bots.
pub fn model_of(studio: &Studio, room: Option<&BotRoom>) -> Result<BotModel> {
    if let Some(own) = room.and_then(|r| r.leader.clone()).filter(|m| !m.model.trim().is_empty()) {
        return Ok(own);
    }
    let defaults = settings::load(&studio.db);
    if defaults.default_model.trim().is_empty() {
        bail!("Elige el modelo del Líder en Ajustes → Bots o en la ficha de la sala.");
    }
    Ok(BotModel { agent: defaults.default_agent, model: defaults.default_model, effort: defaults.default_effort, account_id: None })
}

/// Empieza un turno del Líder de `key` (una sala o `NEW_TEAM`) con `text`. Con `gate` tomado.
pub(super) fn start_turn(studio: &Arc<Studio>, key: &str, text: &str, model: &BotModel) -> Result<()> {
    policy::permissions(&model.agent, policy::ASK)?;
    if model.model.trim().is_empty() {
        bail!("Elige un modelo para el bot.");
    }
    let work = home::create(&commands::data_dir(studio)?, WORK)?;
    let draft = studio.db.ensure_team_draft(key, &work.to_string_lossy())?;
    if studio.run_in(&draft.conversation_id).is_some() {
        bail!("El Líder todavía está respondiendo.");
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
    let room = (key != NEW_TEAM).then_some(key);
    studio.bots.emit_global(
        studio,
        json!({ "type": "assistantStarted", "roomId": room, "runId": started["runId"], "messageId": started["assistantMessage"]["id"] }),
    );
    if let Some(room) = room {
        studio.bots.room_changed(studio, room);
    }
    Ok(())
}

/// Detiene el turno vivo del Líder de `key`, si lo hay.
pub async fn stop(studio: &Arc<Studio>, key: &str) -> Result<()> {
    let run = studio.db.team_draft(key)?.and_then(|d| studio.run_in(&d.conversation_id));
    supervisor::cancel_runs(studio, run.into_iter().collect()).await
}

/// ¿Está respondiendo ahora el Líder de esta sala?
pub fn busy(studio: &Studio, key: &str) -> bool {
    studio.db.team_draft(key).ok().flatten().is_some_and(|d| studio.run_in(&d.conversation_id).is_some())
}

fn clip(text: &str, max: usize) -> String {
    text.trim().chars().take(max).collect()
}

const IDENTITY: &str = "You are the Leader of a Duovra room: the permanent coordinator the user talks with in this thread. You coordinate a team of bots; you never do the team's work yourself, and you have no tools, files or web here.

How to talk:
- Reply in the user's language: short, warm and direct, with no technical plumbing (never mention JSON, blocks, SOUL or field names; say \"instructions\").
- Ask only what changes the outcome, one or two questions at most, offering concrete options the user can pick.
";

const ACTIONS: &str = r#"
Every reply ends with exactly one decision block and nothing after it. Duovra hides it from the user:
```duovra-leader
{"action":"reply"}
```
Actions:
- "reply": talk with the user (answer, ask, refine the request). Nobody else works.
- "propose_team": the user wants to create the team or change it (add or remove bots, roles, unbiased members, dynamics, limit). Add "team" with the whole design (see below). Duovra shows a card with an apply button; nothing changes until the user presses it, so never say it is already done.
"#;

const COORDINATE: &str = r#"- "dispatch": give work to ONE team member: {"action":"dispatch","to_bot":"Exact name","instruction":"concrete task, or the exact fixes to make","context":"only what this member needs: decisions and results of others","files":[{"from":"Member who made it","path":"entregas/file.md"}]}. Their result always comes back to you, and then you decide again. Members marked unbiased only receive the original request, your instruction and the files: write in the instruction exactly what they must evaluate.
- "complete": the request is finished. Your visible reply is the final delivery for the user: assemble the team's results, do not just say it is done.

How to coordinate a request:
- Follow the team dynamics, one member at a time. Specialists do the work; support members are consulted by the specialists when needed.
- After each result, check it. If a reviewer rejects it, dispatch it back to its author with the concrete fixes; once it is approved, move on to the next step.
- If you need something from the user in the middle of a request, use "reply": the request waits for their answer.
"#;

const DESIGN: &str = r#"
Team design (for "propose_team"):
- A room has 2 to 5 bots and at least one specialist.
- mode: "team" (you coordinate every request) or "free" (normal chat with @mentions, without you).
- role: "specialist" (does the work) or "support" (consulted by specialists on demand).
- blind: true if that bot must work unbiased/isolated: it only sees the original request and your instruction, never other bots' opinions. Great for judges, reviewers or second opinions.
- dynamics: 2 to 5 short lines in the user's language: how the work flows, who reviews, when work goes back for fixes and what is delivered.
- max_handoffs: dispatches per request (default 10, between 2 and 20).
- Reuse an existing bot when it fits, with its exact name. Create only what is missing, with short names.
- soul: instructions of a new bot, in the user's language, in 3 to 8 short lines: what it does, how it delivers its work and what it must not do.
- Always send the whole team: whoever is missing leaves the room (the bot is not deleted). For an existing bot, omit specialty and soul to keep them; include them, complete, only to replace them everywhere that bot is used.
- Models, permissions and folders are not part of the design: they use the user's defaults.
Example: {"action":"propose_team","team":{"name":"Short room name","context":"What the whole team must know","mode":"team","dynamics":"How the work flows","max_handoffs":10,"bots":[{"name":"Name","role":"specialist","blind":false,"specialty":"2-4 words","soul":"Instructions"}]}}
"#;

/// Reglas y situación del Líder. Viajan en cada turno: el equipo y el encargo cambian entre mensajes.
pub(super) fn profile(studio: &Studio, room: Option<&BotRoom>) -> Result<String> {
    let leads = room.is_some_and(|r| r.mode == "team");
    let run = match room {
        Some(r) if leads => studio.db.active_room_team_run(&r.id)?,
        _ => None,
    };
    let mut out = format!("<duovra_room_leader>\n{IDENTITY}{ACTIONS}");
    if leads {
        let max = run.as_ref().map_or_else(|| room.map_or(10, |r| r.max_handoffs), |r| r.max_handoffs);
        out.push_str(COORDINATE);
        out.push_str(&format!(
            "- Limits: at most {MAX_BOT_ATTEMPTS} dispatches to the same member and {max} dispatches per request. Beyond that Duovra pauses the request and asks the user.\n"
        ));
    } else if room.is_some() {
        out.push_str("- This room is in free mode: you only talk with the user and design the team. Nobody can be dispatched.\n");
    } else {
        out.push_str("- The room does not exist yet: talk with the user to understand the goal and propose the team. Nobody can be dispatched until the team is applied.\n");
    }
    out.push_str(DESIGN);
    out.push_str("</duovra_room_leader>\n\n");
    out.push_str(&situation(studio, room)?);
    if let Some(run) = &run {
        out.push_str(&request_state(studio, run));
    }
    Ok(out)
}

/// Cómo está el equipo ahora y qué bots se pueden reutilizar.
fn situation(studio: &Studio, room: Option<&BotRoom>) -> Result<String> {
    let bots = studio.db.list_bots()?;
    let mut out = String::from("<duovra_team_now>\n");
    match room {
        Some(room) => {
            out.push_str(&format!(
                "Room \"{}\". Mode: {}. Context: {}\nMembers:\n",
                room.name,
                room.mode,
                if room.description.is_empty() { "(none)" } else { &room.description }
            ));
            for id in &room.member_ids {
                let Some(bot) = bots.iter().find(|b| &b.id == id) else { continue };
                let role = if room.support_ids.contains(id) { "support" } else { "specialist" };
                let blind = if room.blind_ids.contains(id) { ", unbiased/isolated" } else { "" };
                let files = if bot.capabilities.files { "" } else { ", works without files" };
                out.push_str(&format!(
                    "- {} ({role}{blind}{files}). Specialty: {}\n  Instructions: {}\n",
                    bot.name,
                    if bot.role.is_empty() { "(none)" } else { &bot.role },
                    clip(&bot.instructions, MAX_SOUL).replace('\n', "\n  ")
                ));
            }
            if room.mode == "team" {
                out.push_str(&format!("Max dispatches per request: {}\n", room.max_handoffs));
                if !room.dynamics.trim().is_empty() {
                    out.push_str(&format!("Team dynamics:\n{}\n", room.dynamics.trim()));
                }
            }
        }
        None => out.push_str("There is no room yet: the user is creating a new one.\n"),
    }
    let others: Vec<&Bot> = bots.iter().filter(|b| room.is_none_or(|r| !r.member_ids.contains(&b.id))).take(30).collect();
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

/// Estado del encargo en curso: lo pedido, lo que lleva hecho cada miembro y cuánto margen queda.
fn request_state(studio: &Studio, run: &BotRoomTeamRun) -> String {
    let name = |id: &str| studio.db.get_bot(id).map_or_else(|_| "Bot".to_owned(), |b| b.name);
    let mut out = format!(
        "<duovra_request dispatches_used=\"{}\" max_dispatches=\"{}\">\nOriginal request from the user:\n{}\n",
        run.handoff_count,
        run.max_handoffs,
        run.prompt.trim()
    );
    if !run.attachments.is_empty() {
        let names: Vec<String> = run.attachments.iter().map(|p| p.replace('\\', "/").rsplit('/').next().unwrap_or(p).to_owned()).collect();
        out.push_str(&format!("The user attached: {}. Duovra hands them to each member you dispatch.\n", names.join(", ")));
    }
    let mut work = vec![];
    for turn in run.turns.iter().filter(|t| t.bot_id != LEADER && t.action == "result") {
        let result = turn.summary.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| clip(&turn.content, 600));
        let files: Vec<&str> = turn.artifacts.iter().map(|a| a.path.as_str()).collect();
        let files = if files.is_empty() { String::new() } else { format!(" Files: {}.", files.join(", ")) };
        work.push(format!("- {}: {}{files}", turn.bot_name, result.replace('\n', " ")));
    }
    if !work.is_empty() {
        out.push_str(&format!("Results so far, in order:\n{}\n", work.join("\n")));
    }
    if !run.pair_counts.is_empty() {
        let counts: Vec<String> = run.pair_counts.iter().map(|(id, n)| format!("{} {n}/{MAX_BOT_ATTEMPTS}", name(id))).collect();
        out.push_str(&format!("Dispatches per member: {}\n", counts.join(", ")));
    }
    out.push_str("</duovra_request>\n\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(json: &str) -> LeaderDecision {
        decision(&format!("Texto visible.\n{FENCE}\n{json}\n```"))
    }

    #[test]
    fn el_lider_decide_con_un_bloque_y_lo_que_no_entiende_es_conversar() {
        assert_eq!(decision("Hola, ¿qué necesitas?"), LeaderDecision::Reply);
        assert_eq!(said(r#"{"action":"reply"}"#), LeaderDecision::Reply);
        assert_eq!(said(r#"{"action":"complete"}"#), LeaderDecision::Complete);
        assert_eq!(said(r#"{"action":"propose_team","team":{}}"#), LeaderDecision::ProposeTeam);
        assert_eq!(decision("Así.\n```duovra-team\n{}\n```"), LeaderDecision::ProposeTeam);
        assert_eq!(
            said(r#"{"action":"dispatch","to_bot":"@Juez","instruction":"Revisa la tabla","context":"Comparador ya la hizo","files":[{"from":"Comparador","path":"./entregas/tabla.md"},"../fuera.md","entregas/b.md"]}"#),
            LeaderDecision::Dispatch {
                to_bot: "Juez".into(),
                instruction: "Revisa la tabla".into(),
                context: "Comparador ya la hizo".into(),
                files: vec![
                    LeaderFile { from: Some("Comparador".into()), path: "entregas/tabla.md".into() },
                    LeaderFile { from: None, path: "entregas/b.md".into() },
                ],
            }
        );
        // Sin destinatario, sin instrucción o con algo que parece una clave no se encarga nada.
        assert_eq!(said(r#"{"action":"dispatch","instruction":"x"}"#), LeaderDecision::Reply);
        assert_eq!(said(r#"{"action":"dispatch","to_bot":"Juez","instruction":"usa password: hunter2"}"#), LeaderDecision::Reply);
        assert_eq!(visible(&format!("Entrego esto.\n{FENCE}\n{{\"action\":\"complete\"}}\n```")), "Entrego esto.");
    }
}
