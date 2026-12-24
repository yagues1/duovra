//! Motor de Salas Multi-Bot (Departamentos): modo Libre y modo Equipo con Líder fijo.
//!
//! - **Mención explícita, siempre primero**: si el mensaje nombra a uno o varios miembros (`@Juez`, `@todos`)
//!   o el usuario elige a un bot en el selector, responden ellos directamente, en orden, sin pasar por el
//!   Líder ni por ningún encargo de equipo.
//! - **Modo libre (`free`)**: sin mención responde el destinatario elegido o el último bot que habló.
//! - **Modo equipo (`team`)**: sin mención responde el Líder de la sala (`leader`). En cada turno decide
//!   contestar, proponer cambios en el equipo, encargar trabajo a un miembro o entregar el resultado. Cada
//!   miembro devuelve siempre su resultado al Líder, que retoma el control hasta cerrar el encargo. Topes
//!   anti-bucle: `max_handoffs` encargos por petición (2–20) y `MAX_BOT_ATTEMPTS` al mismo miembro; al
//!   llegar a uno, el encargo se pausa y el usuario decide cómo seguir.

use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::sync::Arc;

use super::leader::{self, LeaderDecision, LeaderFile, LEADER, MAX_BOT_ATTEMPTS};
use super::{commands, failover, home, policy, protocol, supervisor};
use crate::agents::Studio;
use crate::db::bots::{
    Bot, BotRoom, BotRoomArtifact, BotRoomConfigInput, BotRoomMessage, BotRoomTeamRun, BotRoomTeamTurn, BotTask,
    DEFAULT_MAX_HANDOFFS, MAX_MAX_HANDOFFS, MIN_MAX_HANDOFFS, NEW_TEAM,
};
use crate::db::memory::Memory;
use crate::util::now_ms;

/// Aviso cuando el Líder agota los pasos de su turno sin llegar a decidir.
const LEADER_STEP_CAP: &str = "El Líder se ha pausado al llegar al máximo de pasos de su turno sin tomar una decisión. Responde para que siga o detén el encargo.";

pub const MIN_ROOM_MEMBERS: usize = 2;
pub const MAX_ROOM_MEMBERS: usize = 5;
pub const MAX_ROOM_FOLDERS: usize = 8;
const TURN_NOT_STARTED: &str = "No se pudo continuar el encargo del equipo.";
const INCOMPLETE_DISPATCH: &str =
    "El Líder intentó encargar un trabajo, pero el encargo llegó incompleto. Responde para indicar cómo seguir o detén el encargo.";
const ROOM_WINDOW_MESSAGES: i64 = 16;
const ROOM_MEMORY_CAP: usize = 20;
const LEADER_NAME: &str = "Líder";
pub const MAX_RESULT_FOR_LEADER: usize = 24_000;
const ROUND_SUMMARY_MAX_CHARS: usize = 300;
/// Pausas que se resuelven escribiendo en la sala.
const AWAITS_USER: [&str; 4] = ["question", "handoff_limit", "invalid_target", "retry_limit"];

#[derive(Debug, Clone)]
pub struct RoomTurnTicket {
    pub bot_id: String,
    /// Mensaje del usuario al que responde.
    pub message_id: String,
    /// Adjuntos ya copiados en la carpeta de este bot.
    pub attachments: Vec<String>,
}

/// Extrae `room_id` de un `bot_tasks.source` de sala (`room:<id>`, `room:<id>:delegation:<del>`
/// o `room:<id>:team:<run>:turn:<idx>`).
pub fn room_id_of_source(source: &str) -> Option<String> {
    let rest = source.strip_prefix("room:")?;
    let id = rest.split(':').next()?;
    if id.is_empty() { None } else { Some(id.to_owned()) }
}

/// Extrae `(room_id, team_run_id, turn_index)` de `room:<rid>:team:<run_id>:turn:<idx>`.
pub fn team_run_of_source(source: &str) -> Option<(String, String, usize)> {
    let parts: Vec<&str> = source.split(':').collect();
    if parts.len() == 6 && parts[0] == "room" && parts[2] == "team" && parts[4] == "turn" {
        let idx = parts[5].parse::<usize>().ok()?;
        if !parts[1].is_empty() && !parts[3].is_empty() {
            return Some((parts[1].to_owned(), parts[3].to_owned(), idx));
        }
    }
    None
}

/// Texto para comparar nombres: minúsculas Unicode completas, sin tildes y con los espacios seguidos como
/// uno solo. Así `@ÁLVARO`, `@alvaro` y `@Álvaro` nombran al mismo bot, y `@Juez  Norte` a «Juez Norte».
pub fn fold_mention(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut space = false;
    for c in s.chars().flat_map(char::to_lowercase) {
        if ('\u{300}'..='\u{36f}').contains(&c) {
            continue; // Tilde suelta (texto descompuesto, NFD).
        }
        let c = match c {
            'á' | 'à' | 'ä' | 'â' | 'ã' | 'å' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            other => other,
        };
        if c.is_whitespace() {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            out.push(c);
            space = false;
        }
    }
    out
}

fn is_word_boundary(ch: Option<char>) -> bool {
    match ch {
        None => true,
        Some(c) => !c.is_alphanumeric() && c != '_' && c != '-',
    }
}

/// Bots nombrados con `@` en el texto, en orden y sin repetir. `@todos` / `@all` son todos los principales
/// (el segundo valor lo indica).
pub fn mentioned(text: &str, members: &[Bot], support: &[String]) -> (Vec<String>, bool) {
    let mut principals: Vec<&Bot> = members.iter().filter(|b| !support.contains(&b.id)).collect();
    if principals.is_empty() {
        principals = members.iter().collect();
    }
    let folded = fold_mention(text);
    let chars: Vec<(usize, char)> = folded.char_indices().collect();
    let ats: Vec<&str> = chars
        .iter()
        .enumerate()
        .filter_map(|(idx, &(pos, ch))| {
            let prev = idx.checked_sub(1).map(|i| chars[i].1);
            (ch == '@' && is_word_boundary(prev)).then(|| &folded[pos + 1..])
        })
        .collect();
    let starts = |after: &str, name: &str| after.strip_prefix(name).is_some_and(|rest| is_word_boundary(rest.chars().next()));
    if ats.iter().any(|after| starts(after, "todos") || starts(after, "all")) {
        return (principals.iter().map(|b| b.id.clone()).collect(), true);
    }
    // El nombre más largo primero: «@Juez Norte» no es «@Juez».
    let mut named: Vec<(&Bot, String)> =
        members.iter().map(|b| (b, fold_mention(b.name.trim()))).filter(|(_, n)| !n.is_empty()).collect();
    named.sort_by(|a, b| b.1.len().cmp(&a.1.len()));
    let mut found = vec![];
    let mut seen = HashSet::new();
    for after in ats {
        if let Some((bot, _)) = named.iter().find(|(_, name)| starts(after, name)) {
            if seen.insert(bot.id.clone()) {
                found.push(bot.id.clone());
            }
        }
    }
    (found, false)
}

/// Qué bots responden a un mensaje dirigido a miembros, en orden y sin disparar todos a la vez.
/// Los de apoyo (`support`) solo contestan si se les nombra o se les elige.
/// Devuelve `(target_bot_ids, explicit_mentions_found)`.
pub fn resolve_targets(
    text: &str,
    members: &[Bot],
    support: &[String],
    selected_bot_id: Option<&str>,
    last_speaker_bot_id: Option<&str>,
) -> (Vec<String>, Vec<String>) {
    if members.is_empty() {
        return (vec![], vec![]);
    }
    let (found, all) = mentioned(text, members, support);
    if all {
        return (found, vec!["todos".to_owned()]);
    }
    if !found.is_empty() {
        return (found.clone(), found);
    }
    // Sin mención explícita: destinatario elegido -> último principal que habló -> primer principal.
    let principals: Vec<&Bot> = members.iter().filter(|b| !support.contains(&b.id)).collect();
    let principals = if principals.is_empty() { members.iter().collect() } else { principals };
    if let Some(sel) = selected_bot_id.filter(|id| members.iter().any(|b| b.id == *id)) {
        return (vec![sel.to_owned()], vec![]);
    }
    if let Some(last) = last_speaker_bot_id.filter(|id| principals.iter().any(|b| b.id == *id)) {
        return (vec![last.to_owned()], vec![]);
    }
    (vec![principals[0].id.clone()], vec![])
}

pub(super) fn find_member_by_name<'a>(members: &'a [Bot], raw: &str) -> Option<&'a Bot> {
    let needle = fold_mention(raw.trim().trim_start_matches('@').trim());
    if needle.is_empty() {
        return None;
    }
    members.iter().find(|b| fold_mention(b.name.trim()) == needle || b.id == raw.trim())
}

pub(super) fn members_of(studio: &Studio, room: &BotRoom) -> Vec<Bot> {
    room.member_ids.iter().filter_map(|id| studio.db.get_bot(id).ok()).collect()
}

fn append_room_context(out: &mut String, room: &BotRoom, target: &Bot) {
    let desc = room.description.trim();
    if !desc.is_empty() {
        out.push_str("\nDepartment / room objective and context:\n");
        out.push_str(desc);
        out.push('\n');
    }
    if target.capabilities.files && !room.folders.is_empty() {
        out.push_str("\nShared room folders (respecting your permission level and safety guard):\n");
        for folder in &room.folders {
            let mode = if folder.access == "write" { "read and write" } else { "read only" };
            out.push_str(&format!("- {} ({mode})\n", folder.path));
        }
    }
}

/// Cómo pedir ayuda dentro de una sala libre. Vacío si el bot no puede delegar.
fn ask_teammates_rule(room: &BotRoom, target: &Bot) -> &'static str {
    if !target.capabilities.can_delegate || room.member_ids.len() < 2 {
        return "";
    }
    "If a room teammate is clearly better suited for part of this (those marked \"support\" are on call for it), ask them with the \"delegate\" field in duovra-bot, one teammate at a time: no approval is needed and their answer comes back to you so you can finish. Otherwise do it yourself."
}

fn append_memories(out: &mut String, memories: &[Memory]) {
    let own_mems: Vec<&Memory> = memories.iter().filter(|m| !m.archived).take(ROOM_MEMORY_CAP).collect();
    if !own_mems.is_empty() {
        out.push_str("\nYour personal memories (private to you):\n");
        for m in own_mems {
            out.push_str(&format!("- {}\n", m.content.trim()));
        }
    }
}

/// Consulta rápida de un compañero dentro de una sala. Lleva el encargo original y la petición concreta
/// (sin volcar el historial de opiniones de otros bots): consultar nunca rompe el aislamiento.
#[allow(clippy::too_many_arguments)]
pub fn build_consult_prompt(
    room: &BotRoom,
    request: &str,
    from: &str,
    target: &Bot,
    brief: &str,
    memories: &[Memory],
    shared_files: &[String],
    run_dir: Option<&str>,
) -> String {
    let blind = room.blind_ids.contains(&target.id);
    let mut out = format!("<duovra_room_consult room=\"{}\" from=\"{from}\">\n", room.name);
    append_room_context(&mut out, room, target);
    if !blind {
        append_memories(&mut out, memories);
    }
    out.push_str(&format!("\n<original_request>\n{}\n</original_request>\n", request.trim()));
    out.push_str(&format!(
        "\n\"{from}\" is working on this request and asks for your quick help:\n{}\n",
        brief.trim()
    ));
    if let Some(dir) = run_dir.filter(|d| !d.is_empty() && target.capabilities.files) {
        out.push_str(&format!("\nShared run workspace: {dir}\n"));
    }
    if !shared_files.is_empty() {
        let where_label = if run_dir.is_some() { "in the shared run folder" } else { "in your work folder" };
        out.push_str(&format!("\nFiles from \"{from}\" ({where_label}):\n- {}\n", shared_files.join("\n- ")));
    }
    let ask_rule = if run_dir.is_some() { "" } else { ask_teammates_rule(room, target) };
    out.push_str(&format!(
        "\nAnswer \"{from}\" as \"{}\": concrete, checked and only about what they ask. Your reply goes back to them, not to the user: if something is missing, say so instead of asking the user. {ask_rule}\n</duovra_room_consult>",
        target.name,
    ));
    out
}

/// Construye el prompt aislado de sala en modo libre: contexto del departamento + ventana reciente
/// de la sala + memoria propia del bot. Nunca mezcla mensajes de chats privados 1-a-1.
pub fn build_room_prompt(
    room: &BotRoom,
    target: &Bot,
    members: &[Bot],
    recent_messages: &[BotRoomMessage],
    memories: &[Memory],
    copied_attachments: &[String],
) -> String {
    let by_id: HashMap<&str, &Bot> = members.iter().map(|b| (b.id.as_str(), b)).collect();
    let mut out = format!("<duovra_room name=\"{}\">\nParticipants:\n", room.name);
    for m in members {
        let tag = if m.id == target.id {
            " (you)"
        } else if room.support_ids.contains(&m.id) {
            " (support)"
        } else {
            ""
        };
        let role = if m.role.trim().is_empty() { "" } else { m.role.trim() };
        if role.is_empty() {
            out.push_str(&format!("- {}{tag}\n", m.name));
        } else {
            out.push_str(&format!("- {}{tag}: {role}\n", m.name));
        }
    }

    append_room_context(&mut out, room, target);
    append_memories(&mut out, memories);

    out.push_str("\nRecent room messages:\n");
    for msg in recent_messages {
        let author = match msg.sender_kind.as_str() {
            "user" => "Usuario".to_owned(),
            "system" => "Sistema".to_owned(),
            _ => msg
                .bot_id
                .as_deref()
                .and_then(|id| by_id.get(id))
                .map(|b| b.name.clone())
                .unwrap_or_else(|| "Bot".to_owned()),
        };
        let snippet: String = msg.content.trim().chars().take(1_800).collect();
        out.push_str(&format!("[{author}]: {snippet}\n"));
    }

    if !copied_attachments.is_empty() {
        out.push_str("\nFiles attached for this turn (in your work folder):\n");
        for path in copied_attachments {
            out.push_str(&format!("- {path}\n"));
        }
    }

    out.push_str(&format!(
        "\nRespond naturally as \"{}\" directly to the latest room message. Stay concise and collaborative. {}\n</duovra_room>",
        target.name,
        ask_teammates_rule(room, target)
    ));
    out
}

fn round_summary_line(turn: &BotRoomTeamTurn) -> String {
    let body = turn.content.trim();
    let text = if body.chars().count() <= ROUND_SUMMARY_MAX_CHARS {
        body.replace('\n', " ")
    } else if let Some(sum) = turn.summary.as_deref().map(str::trim).filter(|s| !s.is_empty() && s.len() > 12) {
        let (head, truncated, _, _) = protocol::clip_at_word_boundary(sum, ROUND_SUMMARY_MAX_CHARS);
        if truncated { format!("{head}…") } else { head }.replace('\n', " ")
    } else {
        let (head, truncated, _, _) = protocol::clip_at_word_boundary(body, ROUND_SUMMARY_MAX_CHARS);
        if truncated { format!("{head}…") } else { head }.replace('\n', " ")
    };
    let files: Vec<&str> = turn.artifacts.iter().map(|a| a.path.as_str()).collect();
    if files.is_empty() {
        format!("- {}: {text}", turn.bot_name)
    } else {
        format!("- {}: {text} (files: {})", turn.bot_name, files.join(", "))
    }
}

/// Encargo del Líder a un miembro de la sala en modo Equipo.
/// Pasa: (a) el encargo original, (b) el índice compacto de archivos en `run_dir` y un resumen breve
/// de rondas previas (omitidos para miembros «Sin sesgo»), y (c) la instrucción y contexto del Líder.
/// Si `target` tiene activado «Sin sesgo» (`room.blind_ids`), se aíslan sus memorias personales y los
/// turnos/opiniones de otros bots, conservando siempre el encargo original, el contexto/instrucción
/// preparado por el Líder y los archivos indicados.
pub fn build_team_turn_prompt(
    room: &BotRoom,
    run: &BotRoomTeamRun,
    target: &Bot,
    members: &[Bot],
    memories: &[Memory],
    focused_files: &[String],
    user_answer: Option<&str>,
) -> String {
    let blind = room.blind_ids.contains(&target.id);
    let mut out = format!(
        "<duovra_room_team room=\"{}\" blind=\"{blind}\">\nTeam members (coordinated by the room Leader):\n",
        room.name
    );
    for m in members {
        let mut tags: Vec<&str> = vec![];
        if m.id == target.id {
            tags.push("you");
        }
        tags.push(if room.support_ids.contains(&m.id) { "support" } else { "specialist" });
        if room.blind_ids.contains(&m.id) {
            tags.push("unbiased/isolated");
        }
        let role = m.role.trim();
        let tag_str = format!(" ({})", tags.join(", "));
        if role.is_empty() {
            out.push_str(&format!("- {}{tag_str}\n", m.name));
        } else {
            out.push_str(&format!("- {}{tag_str}: {role}\n", m.name));
        }
    }

    append_room_context(&mut out, room, target);
    if !blind {
        append_memories(&mut out, memories);
    }

    out.push_str("\n<original_request>\n");
    out.push_str(run.prompt.trim());
    out.push_str("\n</original_request>\n");

    let instruction = run.current_instruction.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let work: Vec<&BotRoomTeamTurn> = run.turns.iter().filter(|t| t.bot_id != LEADER && t.action == "result").collect();
    if blind {
        out.push_str("\nIsolation rule (unbiased / blind evaluation): you work solely from the user's original request, the Leader's task/context below, and the files explicitly pointed out for you—without seeing other bots' turns, opinions, or personal memories.\n");
    } else {
        let mut summary_lines: Vec<String> = vec![];
        for turn in &run.turns {
            match (turn.bot_id.as_str(), turn.action.as_str()) {
                (id, "result") if id != LEADER => summary_lines.push(round_summary_line(turn)),
                (id, "question") if id != LEADER => {
                    let (head, truncated, _, _) = protocol::clip_at_word_boundary(turn.content.trim(), ROUND_SUMMARY_MAX_CHARS);
                    let q = if truncated { format!("{head}…") } else { head }.replace('\n', " ");
                    summary_lines.push(format!("- {} asked the user: {q}", turn.bot_name));
                }
                (_, "user_answer") => {
                    let (head, truncated, _, _) = protocol::clip_at_word_boundary(turn.content.trim(), ROUND_SUMMARY_MAX_CHARS);
                    let a = if truncated { format!("{head}…") } else { head }.replace('\n', " ");
                    summary_lines.push(format!("- User clarification: {a}"));
                }
                _ => {}
            }
        }
        if !summary_lines.is_empty() {
            out.push_str(&format!("\nBrief summary of prior rounds in this request:\n{}\n", summary_lines.join("\n")));
        }
    }

    if target.capabilities.files {
        if let Some(dir) = run.run_dir.as_deref().filter(|d| !d.is_empty()) {
            let available = home::list_compact(Path::new(dir));
            if blind {
                let inbox: Vec<String> = available
                    .iter()
                    .filter(|(rel, _)| rel.starts_with("recibidos/"))
                    .map(|(rel, size)| format!("- {rel} ({})", leader::format_bytes(*size)))
                    .collect();
                out.push_str(&format!("\nShared run workspace: {dir} (save your deliverables here; inspect only the files listed for your evaluation).\n"));
                if !inbox.is_empty() {
                    out.push_str(&format!("User attachments available:\n{}\n", inbox.join("\n")));
                }
            } else {
                out.push_str(&format!("\nShared run workspace: {dir} (read relevant files directly from here and save finished deliverables in entregas/. Never clone whole repositories into this workspace; inspect and reuse existing files in entregas/ before repeating repository reads).\n"));
                if !available.is_empty() {
                    let index: Vec<String> = available
                        .iter()
                        .map(|(rel, size)| format!("- {rel} ({})", leader::format_bytes(*size)))
                        .collect();
                    out.push_str(&format!("Files available in the shared run folder:\n{}\n", index.join("\n")));
                }
            }
        }
    }

    if let Some(instr) = instruction {
        let returned = work.iter().any(|t| t.bot_id == target.id);
        let reviewer = work.last().filter(|t| t.bot_id != target.id).map(|t| t.bot_name.as_str());
        let header = match (returned, reviewer, blind) {
            (true, Some(from), false) => format!("Task from the Leader (returned for fixes after {from}'s review):"),
            (true, _, _) => "Task from the Leader (returned for fixes):".to_owned(),
            _ => "Task from the Leader:".to_owned(),
        };
        out.push_str(&format!("\n{header}\n{instr}\n"));
    }

    if !focused_files.is_empty() {
        let label = if run.run_dir.is_some() {
            "Files specifically referenced by the Leader (in the shared run folder):"
        } else {
            "Files available for this task (in your work folder):"
        };
        out.push_str(&format!("\n{label}\n"));
        for path in focused_files {
            out.push_str(&format!("- {path}\n"));
        }
    }

    if let Some(answer) = user_answer.map(str::trim).filter(|s| !s.is_empty()) {
        out.push_str(&format!(
            "\nThe user replied to guide or unblock this task:\n{answer}\n\nContinue now taking this reply into account.\n"
        ));
    }

    let has_support = target.capabilities.can_delegate && room.support_ids.iter().any(|id| id != &target.id);
    let consult_hint = if has_support {
        " If you get stuck, you may consult a support teammate without giving up your task: include \"consult\":{\"to_bot\":\"TeammateName\",\"instruction\":\"specific question\",\"files\":[]} and their answer comes back to you."
    } else {
        ""
    };
    out.push_str(&format!(
        "\nYou are \"{}\". Do this task and deliver your result in your reply (and save finished deliverables inside the shared run workspace): it always goes back to the Leader, who decides the next step. Do not pass the work to anyone else.{consult_hint} If you genuinely need missing input from the user, ask clearly and close with \"status\":\"blocked\". Otherwise close with \"status\":\"done\".\n</duovra_room_team>",
        target.name,
    ));
    out
}

/// Continuación ligera cuando el usuario responde a una pregunta hecha por un especialista pausado:
/// envía únicamente la respuesta del usuario (y posibles nuevos adjuntos) en la misma sesión, sin
/// re-inyectar todo el contexto inicial del turno.
pub fn build_user_answer_prompt(answer: &str, new_attachments: &[String]) -> String {
    let mut out = format!("The user replied to your question:\n{}\n", answer.trim());
    if !new_attachments.is_empty() {
        out.push_str("\nNew files attached by the user (in the shared run folder):\n");
        for path in new_attachments {
            out.push_str(&format!("- {path}\n"));
        }
    }
    out.push_str("\nContinue and finish your assigned task now, then return your result to the Leader.");
    out
}

pub fn validate_room(studio: &Studio, name: &str, member_ids: &[String]) -> Result<(String, Vec<String>)> {
    for id in member_ids {
        studio.db.get_bot(id)?;
    }
    clean_room(name, member_ids)
}

/// Sala nueva en modo libre, con el papel de cada bot.
pub fn create(studio: &Studio, name: &str, member_ids: &[String], support_ids: Vec<String>) -> Result<BotRoom> {
    validate_room(studio, name, member_ids)?;
    studio.db.create_bot_room_with_config(&clean_room_config(BotRoomConfigInput {
        name: name.to_owned(),
        member_ids: member_ids.to_vec(),
        support_ids,
        ..Default::default()
    })?)
}

fn clean_room(name: &str, member_ids: &[String]) -> Result<(String, Vec<String>)> {
    let clean_name: String = name.trim().chars().take(60).collect();
    if clean_name.is_empty() {
        bail!("Ponle un nombre a la sala.");
    }
    let mut seen = HashSet::new();
    let unique: Vec<String> = member_ids.iter().filter(|id| seen.insert(id.as_str())).cloned().collect();
    if unique.len() < MIN_ROOM_MEMBERS || unique.len() > MAX_ROOM_MEMBERS {
        bail!("Una sala necesita entre {MIN_ROOM_MEMBERS} y {MAX_ROOM_MEMBERS} bots.");
    }
    Ok((clean_name, unique))
}

pub fn validate_room_config(
    studio: &Studio,
    mut input: BotRoomConfigInput,
    allowed_folder: impl Fn(&str) -> bool,
) -> Result<BotRoomConfigInput> {
    validate_room(studio, &input.name, &input.member_ids)?;
    if input.folders.len() > MAX_ROOM_FOLDERS {
        bail!("Una sala admite hasta 8 carpetas compartidas.");
    }
    input.folders = input
        .folders
        .iter()
        .map(|f| {
            if !allowed_folder(&f.path) {
                bail!("Elige la carpeta con el selector.");
            }
            commands::resolve(studio, f)
        })
        .collect::<Result<_>>()?;
    policy::check_overlap(&input.folders)?;
    clean_room_config(input)
}

/// Valida nombre, roles, aislamiento «Sin sesgo», modo, modelo del Líder y límite de encargos.
pub fn clean_room_config(mut input: BotRoomConfigInput) -> Result<BotRoomConfigInput> {
    (input.name, input.member_ids) = clean_room(&input.name, &input.member_ids)?;
    let mut seen_support = HashSet::new();
    input
        .support_ids
        .retain(|id| input.member_ids.contains(id) && seen_support.insert(id.clone()));
    if input.support_ids.len() == input.member_ids.len() {
        bail!("Una sala necesita al menos un bot principal.");
    }
    let mut seen_blind = HashSet::new();
    input
        .blind_ids
        .retain(|id| input.member_ids.contains(id) && seen_blind.insert(id.clone()));
    input.description = input.description.trim().chars().take(2_000).collect();
    input.dynamics = input.dynamics.trim().chars().take(2_000).collect();
    if !matches!(input.mode.as_str(), "free" | "team") {
        bail!("Modo de sala no admitido.");
    }
    if !(MIN_MAX_HANDOFFS..=MAX_MAX_HANDOFFS).contains(&input.max_handoffs) {
        bail!("El límite de delegaciones debe estar entre {MIN_MAX_HANDOFFS} y {MAX_MAX_HANDOFFS}.");
    }
    input.leader = match input.leader.take() {
        Some(mut model) if !model.model.trim().is_empty() => {
            policy::permissions(&model.agent, policy::ASK)?;
            model.model = model.model.trim().chars().take(120).collect();
            model.effort = model.effort.map(|e| e.trim().to_owned()).filter(|e| !e.is_empty());
            Some(model)
        }
        _ => None,
    };
    input.leader_appearance = match input.leader_appearance.take() {
        Some(val) if !val.is_null() => Some(commands::clean_avatar(&val)?),
        _ => None,
    };
    input.leader_name = input
        .leader_name
        .take()
        .map(|s| s.trim().chars().take(40).collect::<String>())
        .filter(|s| !s.is_empty());
    Ok(input)
}

fn awaits_user(run: &BotRoomTeamRun) -> bool {
    run.state == "paused"
        && (run.pause_reason.as_deref().is_some_and(|r| AWAITS_USER.contains(&r))
            || (run.pause_reason.as_deref() == Some("quota") && run.current_bot_id == LEADER))
}

/// Guarda el encargo tal como está en memoria.
fn save(studio: &Studio, run: &BotRoomTeamRun) -> Result<BotRoomTeamRun> {
    studio.db.update_room_team_run(
        &run.id,
        &run.current_bot_id,
        run.previous_bot_id.as_deref(),
        run.current_instruction.as_deref(),
        run.handoff_count,
        run.max_handoffs,
        &run.bot_attempts,
        &run.turns,
        &run.state,
        run.pause_reason.as_deref(),
        run.pause_detail.as_deref(),
        run.active_task_id.as_deref(),
    )
}

fn set_state(run: &mut BotRoomTeamRun, state: &str, reason: Option<&str>, detail: Option<&str>) {
    run.state = state.to_owned();
    run.pause_reason = reason.map(str::to_owned);
    run.pause_detail = detail.map(str::to_owned);
    run.active_task_id = None;
}

/// ¿Ha encargado ya el Líder algo a un miembro? Si no, era solo una conversación con él.
fn has_work(run: &BotRoomTeamRun) -> bool {
    run.handoff_count > 0 || run.turns.iter().any(|t| t.bot_id != LEADER)
}

/// ¿El encargo está ya en coordinación activa (más allá del primer mensaje al Líder)?
pub(super) fn is_active_work(run: &BotRoomTeamRun) -> bool {
    has_work(run) || run.current_bot_id != LEADER
}

pub fn send_message(
    studio: &Arc<Studio>,
    room_id: &str,
    text: &str,
    attachments: &[String],
    recipient_bot_id: Option<&str>,
) -> Result<BotRoomMessage> {
    let _gate = studio.bots.gate.lock();
    let text = text.trim();
    if text.is_empty() && attachments.is_empty() {
        bail!("El mensaje está vacío.");
    }
    let room = studio.db.get_bot_room(room_id)?;
    let members = members_of(studio, &room);
    if members.is_empty() {
        bail!("La sala no tiene bots disponibles.");
    }
    let content = if text.is_empty() { format!("Adjuntó {} archivo(s).", attachments.len()) } else { text.to_owned() };

    // La mención explícita o el bot elegido en el selector mandan: nunca pasan por el Líder.
    let (named, _) = mentioned(text, &members, &room.support_ids);
    let chosen = recipient_bot_id.filter(|id| room.member_ids.iter().any(|m| m == id));
    if named.is_empty() && chosen.is_none() && room.mode == "team" {
        return to_leader(studio, &room, &content, attachments);
    }
    if studio.db.active_room_team_run(room_id)?.is_some_and(|r| r.state == "running") {
        bail!("Ya hay un encargo de equipo en marcha en esta sala. Detenlo o espera a que termine.");
    }

    let recent = studio.db.list_bot_room_messages(room_id, ROOM_WINDOW_MESSAGES)?;
    let last_speaker = recent.iter().rev().find(|m| m.sender_kind == "bot").and_then(|m| m.bot_id.as_deref());
    let (targets, mentions) = resolve_targets(text, &members, &room.support_ids, chosen, last_speaker);
    if targets.is_empty() {
        bail!("No hay ningún bot disponible para responder en esta sala.");
    }
    // Todo lo que puede fallar va antes de guardar el mensaje: reintentar un envío fallido no lo duplica.
    for bot_id in &targets {
        supervisor::close_failed(studio, bot_id)?;
    }
    let received = receive_for_each(studio, &members, &targets, attachments)?;
    let sent = (|| {
        let msg = studio.db.add_bot_room_message(room_id, "user", None, None, &content, &mentions, &[])?;
        {
            let mut queues = studio.bots.room_queues.lock();
            let queue = queues.entry(room_id.to_owned()).or_default();
            for (bot_id, copies) in targets.iter().zip(&received) {
                queue.push_back(RoomTurnTicket { bot_id: bot_id.clone(), message_id: msg.id.clone(), attachments: copies.clone() });
            }
        }
        if let Err(err) = advance_room_queue_locked(studio, room_id) {
            if let Some(queue) = studio.bots.room_queues.lock().get_mut(room_id) {
                queue.retain(|ticket| ticket.message_id != msg.id);
            }
            studio.db.delete_bot_room_message(&msg.id)?;
            return Err(err);
        }
        Ok(msg)
    })();
    if sent.is_err() {
        received.iter().for_each(|copies| home::discard(copies));
    }
    studio.bots.room_changed(studio, room_id);
    sent
}

/// Copia los adjuntos en la carpeta de cada bot que va a contestar, en el mismo orden. Todos o ninguno.
fn receive_for_each(studio: &Studio, members: &[Bot], targets: &[String], attachments: &[String]) -> Result<Vec<Vec<String>>> {
    let mut received: Vec<Vec<String>> = vec![];
    for bot_id in targets {
        let copies = match members.iter().find(|b| b.id == *bot_id) {
            Some(bot) if !attachments.is_empty() => {
                studio.db.get_project(&bot.project_id).and_then(|work| home::receive(work.path.as_ref(), attachments))
            }
            _ => Ok(vec![]),
        };
        match copies {
            Ok(copies) => received.push(copies),
            Err(err) => {
                received.iter().for_each(|copies| home::discard(copies));
                return Err(err);
            }
        }
    }
    Ok(received)
}

/// Mensaje para el Líder: abre un encargo nuevo o retoma el que espera al usuario. Con `gate` tomado.
fn to_leader(studio: &Arc<Studio>, room: &BotRoom, content: &str, attachments: &[String]) -> Result<BotRoomMessage> {
    let active = studio.db.active_room_team_run(&room.id)?;
    if active.as_ref().is_some_and(|r| !awaits_user(r)) {
        bail!("Ya hay un encargo de equipo en marcha en esta sala. Detenlo o espera a que termine.");
    }
    // Si un miembro preguntó, la respuesta es para él; en los demás casos contesta el Líder.
    let member_asked = active
        .as_ref()
        .is_some_and(|r| r.pause_reason.as_deref() == Some("question") && r.current_bot_id != LEADER);
    if !member_asked {
        leader::model_of(studio, Some(room))?;
        if leader::busy(studio, &room.id) {
            bail!("El Líder todavía está respondiendo.");
        }
    }
    let msg = match active {
        Some(run) => {
            let (msg, copied) = answer_run(studio, room, &run, member_asked, content, attachments)?;
            let answer = member_asked.then_some(content);
            start_team_turn_locked(studio, &run.id, answer, if member_asked { &copied } else { &[] }, &[]);
            msg
        }
        None => {
            let (msg, run_id) = open_run(studio, room, content, attachments)?;
            start_team_turn_locked(studio, &run_id, None, &[], &[]);
            msg
        }
    };
    studio.bots.room_changed(studio, &room.id);
    Ok(msg)
}

/// Encargo nuevo con su carpeta, sus adjuntos y el mensaje del usuario. Si algo falla no queda nada: ni un
/// encargo en marcha que bloquee la sala ni un mensaje que se duplicaría al reintentar.
fn open_run(studio: &Studio, room: &BotRoom, content: &str, attachments: &[String]) -> Result<(BotRoomMessage, String)> {
    let mut run = studio.db.create_room_team_run(
        &room.id,
        content,
        &[],
        LEADER,
        room.max_handoffs.clamp(MIN_MAX_HANDOFFS, MAX_MAX_HANDOFFS),
    )?;
    let run_id = run.id.clone();
    let data = studio.db.data_dir();
    let opened = (|| {
        if let Some(data) = &data {
            let dir = home::create_room_run_dir(data, &room.id, &run.id)?.to_string_lossy().into_owned();
            studio.db.set_room_team_run_dir(&run.id, &dir)?;
            run.run_dir = Some(dir);
        }
        let copied = receive_run_attachments(&run, attachments)?;
        add_attachments(studio, &run, &copied)?;
        run.current_instruction = Some(content.to_owned());
        save(studio, &run)?;
        studio.db.add_bot_room_message(&room.id, "user", None, None, content, &[], &[])
    })();
    match opened {
        Ok(msg) => Ok((msg, run_id)),
        Err(err) => {
            studio.db.delete_room_team_run(&run_id)?;
            if let Some(Err(err)) = data.map(|data| home::remove_room_run_dir(&data, &room.id, &run_id)) {
                eprintln!("No se pudo borrar la carpeta de un encargo que no empezó: {}", supervisor::reason_of(&err));
            }
            Err(err)
        }
    }
}

/// Respuesta del usuario a un encargo que lo esperaba, para el miembro que preguntó o para el Líder. Devuelve
/// el mensaje y los adjuntos recibidos. Si algo falla, el encargo sigue esperando como estaba.
fn answer_run(
    studio: &Studio,
    room: &BotRoom,
    waiting: &BotRoomTeamRun,
    member_asked: bool,
    content: &str,
    attachments: &[String],
) -> Result<(BotRoomMessage, Vec<String>)> {
    let copied = receive_run_attachments(waiting, attachments)?;
    let mut run = waiting.clone();
    let mut sent: Option<String> = None;
    let answered = (|| {
        add_attachments(studio, &run, &copied)?;
        let msg = studio.db.add_bot_room_message(&room.id, "user", None, None, content, &[], &[])?;
        sent = Some(msg.id.clone());
        if member_asked {
            // Registra la respuesta del usuario en el historial del encargo para que el Líder la vea.
            run.turns.push(BotRoomTeamTurn {
                turn_index: run.turns.len() as i64,
                bot_id: "user".to_owned(),
                bot_name: "Usuario".to_owned(),
                from_bot_id: Some("user".to_owned()),
                instruction: None,
                action: "user_answer".to_owned(),
                to_bot_id: Some(run.current_bot_id.clone()),
                content: content.to_owned(),
                summary: None,
                artifacts: vec![],
                message_id: Some(msg.id.clone()),
                completed_at: now_ms(),
            });
        } else {
            // Quedarse sin cuota no gasta intentos ni margen: no hay nada que renovar.
            if !matches!(run.pause_reason.as_deref(), Some("question" | "quota")) {
                // El usuario decide seguir tras un límite: renueva los intentos por bot y el margen si hacía falta.
                if run.handoff_count >= run.max_handoffs {
                    run.max_handoffs += room.max_handoffs.max(DEFAULT_MAX_HANDOFFS);
                }
                run.bot_attempts = HashMap::new();
            }
            run.current_bot_id = LEADER.to_owned();
            run.current_instruction = Some(content.to_owned());
            set_state(&mut run, "running", None, None);
        }
        save(studio, &run)?;
        Ok(msg)
    })();
    match answered {
        Ok(msg) => Ok((msg, copied)),
        Err(err) => {
            // `save` escribe todo de una vez: si falló, en la base el encargo sigue como estaba.
            if let Some(id) = sent {
                studio.db.delete_bot_room_message(&id)?;
            }
            studio.db.set_room_team_run_attachments(&waiting.id, &waiting.attachments)?;
            // Sin carpeta de encargo no hay copias, sino los archivos del usuario: esos no se tocan.
            let copies: Vec<String> = copied.into_iter().filter(|c| !attachments.contains(c)).collect();
            home::discard(&copies);
            Err(err)
        }
    }
}

/// Copia adjuntos del usuario una sola vez en `<run_dir>/recibidos/` si el encargo tiene carpeta compartida.
fn receive_run_attachments(run: &BotRoomTeamRun, attachments: &[String]) -> Result<Vec<String>> {
    if attachments.is_empty() {
        return Ok(vec![]);
    }
    if let Some(dir) = run.run_dir.as_deref().filter(|d| Path::new(d).is_dir()) {
        return home::receive(Path::new(dir), attachments);
    }
    Ok(attachments.to_vec())
}

fn add_attachments(studio: &Studio, run: &BotRoomTeamRun, attachments: &[String]) -> Result<()> {
    if attachments.is_empty() {
        return Ok(());
    }
    let mut all = run.attachments.clone();
    all.extend(attachments.iter().filter(|a| !run.attachments.contains(a)).cloned());
    studio.db.set_room_team_run_attachments(&run.id, &all)
}

/// Da por fallido un encargo de equipo abierto: nunca se queda en marcha sin nadie trabajando.
fn fail_team_run_locked(studio: &Studio, room_id: &str, run_id: &str, error: &str) {
    if studio.db.fail_room_team_run(run_id, error).unwrap_or(false) {
        studio.bots.emit_global(
            studio,
            json!({ "type": "team_run_finished", "roomId": room_id, "runId": run_id, "state": "failed" }),
        );
    }
    studio.bots.room_changed(studio, room_id);
}

/// Como `fail_team_run_locked`, para el encargo cuyo turno actual es esta tarea.
pub(super) fn fail_team_run_of_locked(studio: &Studio, task: &BotTask, error: &str) {
    let Some((room_id, run_id, turn_idx)) = team_run_of_source(&task.source) else { return };
    if studio.db.get_room_team_run(&run_id).is_ok_and(|run| run.turns.len() == turn_idx) {
        fail_team_run_locked(studio, &room_id, &run_id, error);
    }
}

/// Decide si limpiar la sesión nativa del especialista antes de despachar su turno de equipo.
/// - Con `user_answer`: conserva siempre la sesión (incluso en «Sin sesgo»).
/// - Miembro «Sin sesgo»: limpia en cada nuevo encargo del Líder para garantizar aislamiento.
/// - Miembro normal: limpia solo en su primer encargo de este `team_run`; al devolverle
///   correcciones dentro del mismo `team_run` reutiliza su sesión y evita repetir lecturas y tokens.
pub(crate) fn should_clear_team_session(
    run: &BotRoomTeamRun,
    bot_id: &str,
    blind: bool,
    user_answer: Option<&str>,
) -> bool {
    if user_answer.is_some() {
        return false;
    }
    if blind {
        return true;
    }
    let attempts = run.bot_attempts.get(bot_id).copied().unwrap_or(0);
    attempts <= 1 && !run.turns.iter().any(|t| t.bot_id == bot_id)
}

/// Reconstruye el aviso de 0 tokens y los entregables reales existentes en `<run_dir>/entregas/`
/// cuando un encargo de equipo queda en pausa por falta de cuota.
pub(crate) fn quota_pause_deliverables(
    actor_name: &str,
    run_dir: Option<&str>,
    artifact_bot_id: &str,
    run_id: &str,
) -> (String, Vec<BotRoomArtifact>) {
    let deliverables = run_dir
        .filter(|d| Path::new(d).is_dir())
        .map(|d| home::list_entregas_deliverables(Path::new(d)))
        .unwrap_or_default();
    if deliverables.is_empty() {
        let notice = format!(
            "El encargo quedó en pausa porque {actor_name} se ha quedado sin cuota. Reanuda o cambia de modelo cuando quieras continuar."
        );
        return (notice, vec![]);
    }
    let names: Vec<&str> = deliverables.iter().map(|(path, _, _)| path.as_str()).collect();
    let artifacts = deliverables
        .iter()
        .map(|(path, size, modified_at)| BotRoomArtifact {
            bot_id: artifact_bot_id.to_owned(),
            path: path.clone(),
            size: *size as i64,
            modified_at: *modified_at,
            run_id: Some(run_id.to_owned()),
        })
        .collect();
    let notice = format!(
        "El encargo quedó en pausa porque {actor_name} se ha quedado sin cuota. Ya puedes consultar las entregas generadas: {}.",
        names.join(", ")
    );
    (notice, artifacts)
}

fn pause_run_for_quota_locked(
    studio: &Studio,
    run: &mut BotRoomTeamRun,
    actor_name: &str,
    artifact_bot_id: &str,
    task_id: Option<&str>,
    resume_at: Option<i64>,
) {
    let detail = resume_at.map(|ms| json!({ "resumeAt": ms }).to_string());
    set_state(run, "paused", Some("quota"), detail.as_deref());
    run.active_task_id = task_id.map(str::to_owned);
    if save(studio, run).is_err() {
        return;
    }
    let (notice, artifacts) = quota_pause_deliverables(actor_name, run.run_dir.as_deref(), artifact_bot_id, &run.id);
    // Continuar cuando aún no hay cuota vuelve a pausar: el aviso ya está a la vista.
    let last = studio.db.list_bot_room_messages(&run.room_id, 1).ok().and_then(|mut m| m.pop());
    let told = last.is_some_and(|m| {
        m.sender_kind == "system" && m.content == notice && m.task_id.as_deref() == task_id && m.created_at >= run.created_at
    });
    if !told {
        let _ = studio.db.add_bot_room_message(&run.room_id, "system", None, task_id, &notice, &[], &artifacts);
    }
    studio.bots.emit_global(
        studio,
        json!({
            "type": "team_run_paused",
            "roomId": run.room_id,
            "runId": run.id,
            "reason": "quota",
            "detail": notice,
            "resumeAt": resume_at,
        }),
    );
    studio.bots.room_changed(studio, &run.room_id);
}

/// Propaga al `team_run` la falta de cuota de un especialista y publica un mensaje de 0 tokens con
/// los entregables reales que ya existan en `<run_dir>/entregas/`. Con `gate` tomado.
pub(super) fn pause_team_run_quota_locked(studio: &Studio, task: &BotTask, bot: &Bot, resume_at: Option<i64>) {
    let Some((_room_id, run_id, turn_idx)) = team_run_of_source(&task.source) else { return };
    let Ok(mut run) = studio.db.get_room_team_run(&run_id) else { return };
    if !matches!(run.state.as_str(), "running" | "paused") || turn_idx != run.turns.len() {
        return;
    }
    if run.state == "paused"
        && run.pause_reason.as_deref() == Some("quota")
        && run.active_task_id.as_deref() == Some(task.id.as_str())
    {
        return;
    }
    pause_run_for_quota_locked(studio, &mut run, &bot.name, &bot.id, Some(&task.id), resume_at);
}

/// Reintentar el turno en el que se paró un encargo de equipo lo retoma: al terminar vuelve al Líder.
pub(super) fn reopen_team_run_locked(studio: &Studio, task: &BotTask) -> Result<()> {
    let Some((room_id, run_id, turn_idx)) = team_run_of_source(&task.source) else { return Ok(()) };
    let mut run = studio.db.get_room_team_run(&run_id)?;
    let quota_paused = run.state == "paused" && run.pause_reason.as_deref() == Some("quota");
    let interrupted =
        run.state == "failed" || (run.state == "stopped" && run.pause_reason.as_deref() == Some("interrupted"));
    let can_reopen = quota_paused || (interrupted && studio.db.active_room_team_run(&room_id)?.is_none());
    if can_reopen && run.turns.len() == turn_idx {
        set_state(&mut run, "running", None, None);
        run.active_task_id = Some(task.id.clone());
        save(studio, &run)?;
        studio.bots.room_changed(studio, &room_id);
    }
    Ok(())
}

/// Archivos de un turno que la pausa global dejó en espera, guardados en `pause_detail`.
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct HeldFiles {
    attachments: Vec<String>,
    files: Vec<String>,
}

/// Empieza el turno actual de un encargo de equipo. Si no se puede, el encargo falla con el motivo. Con `gate` tomado.
fn start_team_turn_locked(
    studio: &Arc<Studio>,
    run_id: &str,
    user_answer: Option<&str>,
    extra_attachments: &[String],
    handed_files: &[String],
) {
    if let Err(err) = dispatch_team_turn_locked(studio, run_id, user_answer, extra_attachments, handed_files) {
        let error = format!("{TURN_NOT_STARTED} {}", supervisor::reason_of(&err));
        if let Ok(run) = studio.db.get_room_team_run(run_id) {
            fail_team_run_locked(studio, &run.room_id, run_id, &error);
        }
    }
}

/// Despacha el turno actual de un encargo: del Líder o del miembro al que encargó trabajo. Con `gate` tomado.
fn dispatch_team_turn_locked(
    studio: &Arc<Studio>,
    run_id: &str,
    user_answer: Option<&str>,
    extra_attachments: &[String],
    handed_files: &[String],
) -> Result<()> {
    let mut run = studio.db.get_room_team_run(run_id)?;
    if supervisor::global_paused(studio) {
        // Lo que iba a recibir este turno espera con el encargo hasta que se reanude.
        let held = HeldFiles { attachments: extra_attachments.to_vec(), files: handed_files.to_vec() };
        let held = (held != HeldFiles::default()).then(|| json!(held).to_string());
        set_state(&mut run, "paused", Some("paused"), held.as_deref());
        save(studio, &run)?;
        studio.bots.emit_global(
            studio,
            json!({ "type": "team_run_paused", "roomId": run.room_id, "runId": run.id, "reason": "paused" }),
        );
        return Ok(());
    }
    let room = studio.db.get_bot_room(&run.room_id)?;
    if run.current_bot_id == LEADER {
        let model = leader::model_of(studio, Some(&room))?;
        let prompt = run.current_instruction.clone().filter(|p| !p.trim().is_empty()).unwrap_or_else(|| run.prompt.clone());
        leader::start_turn(studio, &room.id, &prompt, &model)?;
        set_state(&mut run, "running", None, None);
        save(studio, &run)?;
        studio.bots.emit_global(
            studio,
            json!({
                "type": "team_run_turn_started", "roomId": run.room_id, "runId": run.id, "turnIndex": run.turns.len(),
                "botId": LEADER, "fromBotId": run.previous_bot_id, "handoffCount": run.handoff_count,
            }),
        );
        studio.bots.room_changed(studio, &run.room_id);
        return Ok(());
    }

    let target = studio.db.get_bot(&run.current_bot_id)?;
    let members = members_of(studio, &room);
    let blind = room.blind_ids.contains(&target.id);
    supervisor::close_failed(studio, &target.id)?;

    // Limpia la sesión de sala solo entre `team_run` distintos (primer intento del especialista) o en
    // miembros «Sin sesgo». Al devolver correcciones al mismo especialista dentro del mismo `team_run`
    // (y al responder preguntas del usuario), conserva su sesión para evitar releer todo el contexto.
    let conv_id = studio.db.ensure_bot_room_conversation(&run.room_id, &target)?;
    studio.bots.register(&conv_id);
    if should_clear_team_session(&run, &target.id, blind, user_answer) {
        let _ = studio.db.clear_conversation_sessions(&conv_id, &target.id);
    }

    let base_dir = run
        .run_dir
        .clone()
        .filter(|d| Path::new(d).is_dir())
        .or_else(|| studio.db.get_project(&target.project_id).ok().map(|p| p.path));

    let rel_paths = |paths: &[String]| -> Vec<String> {
        let Some(base) = base_dir.as_deref() else { return vec![] };
        let base_slash = base.replace('\\', "/");
        paths
            .iter()
            .map(|p| {
                let s = p.replace('\\', "/");
                s.strip_prefix(&format!("{base_slash}/")).unwrap_or(&s).to_owned()
            })
            .collect()
    };

    let (prompt, task_attachments) = if let Some(answer) = user_answer {
        let new_rel = rel_paths(extra_attachments);
        (build_user_answer_prompt(answer, &new_rel), extra_attachments.to_vec())
    } else {
        // Un miembro «Sin sesgo» nunca recibe sus memorias privadas previas.
        let memories = if blind {
            vec![]
        } else {
            match target.conversation_id.as_deref() {
                Some(conv_id) => studio.db.list_memories(conv_id, false).unwrap_or_default(),
                None => vec![],
            }
        };
        let first_attempt = run.bot_attempts.get(&target.id).copied().unwrap_or(0) <= 1;
        let att_paths: Vec<String> = if first_attempt { run.attachments.clone() } else { vec![] };
        let mut focused: Vec<String> = handed_files.to_vec();
        if run.run_dir.is_none() {
            for rel in rel_paths(&att_paths) {
                if !focused.contains(&rel) {
                    focused.push(rel);
                }
            }
        }
        let prompt = build_team_turn_prompt(&room, &run, &target, &members, &memories, &focused, None);
        (prompt, att_paths)
    };

    let turn_idx = run.turns.len();
    let source = format!("room:{}:team:{}:turn:{turn_idx}", run.room_id, run.id);
    let task = studio.db.add_bot_task_with_source(&target.id, &source, &prompt, &task_attachments)?;
    set_state(&mut run, "running", None, None);
    run.active_task_id = Some(task.id.clone());
    save(studio, &run)?;
    studio.bots.emit_global(
        studio,
        json!({
            "type": "team_run_turn_started", "roomId": run.room_id, "runId": run.id, "turnIndex": turn_idx,
            "botId": target.id, "fromBotId": LEADER, "handoffCount": run.handoff_count,
        }),
    );
    supervisor::dispatch_locked(studio);
    studio.bots.changed(studio, &target.id);
    studio.bots.room_changed(studio, &run.room_id);
    Ok(())
}

/// Actualiza el estado del encargo cooperativo cuando un turno entra o sale de una solicitud de permiso.
pub(super) fn on_team_permission_changed(studio: &Studio, room_id: &str, waiting: Option<&str>) {
    let Ok(Some(mut run)) = studio.db.active_room_team_run(room_id) else { return };
    if run.state != "running" && run.pause_reason.as_deref() != Some("permission") {
        return;
    }
    let task = run.active_task_id.clone();
    match waiting {
        Some("permission") => {
            set_state(&mut run, "paused", Some("permission"), None);
            run.active_task_id = task;
            let _ = save(studio, &run);
            studio.bots.emit_global(
                studio,
                json!({ "type": "team_run_paused", "roomId": room_id, "runId": run.id, "reason": "permission" }),
            );
        }
        None if run.state == "paused" && run.pause_reason.as_deref() == Some("permission") => {
            set_state(&mut run, "running", None, None);
            run.active_task_id = task;
            let _ = save(studio, &run);
            studio.bots.room_changed(studio, room_id);
        }
        _ => {}
    }
}

/// Avanza, pausa o cierra un encargo cuando termina el turno de un miembro. `false` si la tarea no es de
/// un encargo de equipo. Un error al avanzar deja el encargo fallido, no en marcha. Con `gate` tomado.
#[allow(clippy::too_many_arguments)]
pub(super) fn on_team_turn_settled_locked(
    studio: &Arc<Studio>,
    task: &BotTask,
    bot: &Bot,
    final_status: &str,
    visible_body: &str,
    summary: Option<&str>,
    artifacts: &[BotRoomArtifact],
    room_message_id: Option<&str>,
) -> bool {
    settle_team_turn(studio, task, bot, final_status, visible_body, summary, artifacts, room_message_id).unwrap_or_else(
        |err| {
            fail_team_run_of_locked(studio, task, &format!("{TURN_NOT_STARTED} {}", supervisor::reason_of(&err)));
            true
        },
    )
}

/// Pausa el encargo hasta que el usuario responda, con un aviso en la sala.
fn pause_with_notice(studio: &Studio, run: &mut BotRoomTeamRun, reason: &str, notice: &str) -> Result<()> {
    set_state(run, "paused", Some(reason), Some(notice));
    save(studio, run)?;
    let _ = studio.db.add_bot_room_message(&run.room_id, "system", None, None, notice, &[], &[]);
    studio.bots.emit_global(
        studio,
        json!({ "type": "team_run_paused", "roomId": run.room_id, "runId": run.id, "reason": reason, "detail": notice }),
    );
    studio.bots.room_changed(studio, &run.room_id);
    Ok(())
}

/// Cierra un encargo. Si ningún miembro llegó a trabajar era solo una conversación con el Líder: no se guarda.
fn finish(studio: &Studio, run: &mut BotRoomTeamRun, state: &str) -> Result<()> {
    if !has_work(run) {
        studio.db.delete_room_team_run(&run.id)?;
        if run.run_dir.is_some() {
            if let Some(data) = studio.db.data_dir() {
                let _ = home::remove_room_run_dir(&data, &run.room_id, &run.id);
            }
        }
        studio.bots.room_changed(studio, &run.room_id);
        return Ok(());
    }
    set_state(run, state, None, None);
    save(studio, run)?;
    studio.bots.emit_global(
        studio,
        json!({ "type": "team_run_finished", "roomId": run.room_id, "runId": run.id, "state": state }),
    );
    studio.bots.room_changed(studio, &run.room_id);
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn settle_team_turn(
    studio: &Arc<Studio>,
    task: &BotTask,
    bot: &Bot,
    final_status: &str,
    visible_body: &str,
    summary: Option<&str>,
    artifacts: &[BotRoomArtifact],
    room_message_id: Option<&str>,
) -> Result<bool> {
    let Some((room_id, run_id, turn_idx)) = team_run_of_source(&task.source) else {
        return Ok(false);
    };
    let Ok(mut run) = studio.db.get_room_team_run(&run_id) else {
        return Ok(true);
    };
    if !matches!(run.state.as_str(), "running" | "paused") || turn_idx != run.turns.len() {
        return Ok(true);
    }
    if final_status == "cancelled" {
        finish(studio, &mut run, "stopped")?;
        return Ok(true);
    }
    if final_status == "failed" {
        fail_team_run_locked(studio, &room_id, &run.id, visible_body);
        return Ok(true);
    }
    // Si el bot preguntó al usuario, registra la pregunta en `run.turns` y pausa esperando respuesta.
    if task.wait_reason.as_deref() == Some("question") {
        run.turns.push(BotRoomTeamTurn {
            turn_index: turn_idx as i64,
            bot_id: bot.id.clone(),
            bot_name: bot.name.clone(),
            from_bot_id: Some(LEADER.to_owned()),
            instruction: run.current_instruction.clone(),
            action: "question".to_owned(),
            to_bot_id: Some("user".to_owned()),
            content: visible_body.to_owned(),
            summary: summary.map(str::to_owned),
            artifacts: artifacts.to_vec(),
            message_id: room_message_id.map(str::to_owned),
            completed_at: now_ms(),
        });
        set_state(&mut run, "paused", Some("question"), None);
        save(studio, &run)?;
        studio.bots.emit_global(
            studio,
            json!({ "type": "team_run_paused", "roomId": room_id, "runId": run.id, "reason": "question" }),
        );
        studio.bots.room_changed(studio, &room_id);
        return Ok(true);
    }

    // Recoge las aclaraciones pregunta/respuesta con el usuario producidas desde el último turno del Líder.
    let mut qa_notes: Vec<String> = vec![];
    let last_leader_idx = run.turns.iter().rposition(|t| t.bot_id == LEADER).map_or(0, |i| i + 1);
    for prev in &run.turns[last_leader_idx..] {
        if prev.action == "question" && prev.bot_id == bot.id {
            qa_notes.push(format!("{} asked the user: {}", prev.bot_name, prev.content.trim()));
        } else if prev.action == "user_answer" && prev.to_bot_id.as_deref() == Some(bot.id.as_str()) {
            qa_notes.push(format!("User answered {}: {}", bot.name, prev.content.trim()));
        }
    }

    // El resultado siempre vuelve al Líder, que retoma el control y decide el siguiente paso.
    run.turns.push(BotRoomTeamTurn {
        turn_index: turn_idx as i64,
        bot_id: bot.id.clone(),
        bot_name: bot.name.clone(),
        from_bot_id: Some(LEADER.to_owned()),
        instruction: run.current_instruction.clone(),
        action: "result".to_owned(),
        to_bot_id: Some(LEADER.to_owned()),
        content: visible_body.to_owned(),
        summary: summary.map(str::to_owned),
        artifacts: artifacts.to_vec(),
        message_id: room_message_id.map(str::to_owned),
        completed_at: now_ms(),
    });
    let files: Vec<&str> = artifacts.iter().map(|a| a.path.as_str()).collect();
    let files = if files.is_empty() {
        String::new()
    } else if let Some(dir) = run.run_dir.as_deref() {
        format!("Files it produced in the shared run folder ({dir}): {}\n", files.join(", "))
    } else {
        format!("Files it produced (in {}'s work folder): {}\n", bot.name, files.join(", "))
    };
    let trimmed = visible_body.trim();
    let (head, truncated, kept, total) = protocol::clip_at_word_boundary(trimmed, MAX_RESULT_FOR_LEADER);
    let result = if !truncated {
        head
    } else if let Some(dir) = run.run_dir.as_deref().filter(|d| Path::new(d).is_dir()) {
        let filename = format!("{:02}-{}.md", turn_idx + 1, home::slugify(&bot.name));
        match home::write_run_file(Path::new(dir), &filename, trimmed) {
            Ok((rel, abs)) => format!(
                "{head}\n\n[truncado: se muestran {kept} de {total} caracteres. La respuesta íntegra está guardada en {} ({rel}) para que puedas leerla directamente.]",
                abs.to_string_lossy()
            ),
            Err(_) => format!("{head}\n\n[truncado: se conservaron {kept} de {total} caracteres]"),
        }
    } else {
        format!("{head}\n\n[truncado: se conservaron {kept} de {total} caracteres]")
    };
    let qa_block = if qa_notes.is_empty() {
        String::new()
    } else {
        format!(
            "<duovra_user_clarification>\n{}\n</duovra_user_clarification>\n",
            qa_notes.join("\n")
        )
    };
    run.current_instruction = Some(format!(
        "{qa_block}<duovra_team_result from=\"{name}\">\n{result}\n</duovra_team_result>\n{files}\"{name}\" finished the task you gave them; their result is above. Check it (and inspect any key files in the run folder if needed) and decide the next step.",
        name = bot.name
    ));
    run.current_bot_id = LEADER.to_owned();
    run.previous_bot_id = Some(bot.id.clone());
    set_state(&mut run, "running", None, None);
    save(studio, &run)?;
    start_team_turn_locked(studio, &run.id, None, &[], &[]);
    Ok(true)
}

/// Cierre de un turno del Líder (ya guardado): lee su decisión y mueve el encargo de la sala. Sin `gate`.
pub(super) fn on_leader_settled(
    studio: &Arc<Studio>,
    conversation_id: &str,
    message_id: &str,
    status: &str,
    content: &str,
    error: Option<&str>,
    quota_signal: bool,
) {
    let _gate = studio.bots.gate.lock();
    let Ok(Some(key)) = studio.db.team_draft_of_conversation(conversation_id) else { return };
    if key == NEW_TEAM {
        return;
    }
    if status == "done" && !matches!(leader::decision(content), LeaderDecision::Dispatch { .. }) {
        let _ = studio.db.touch_bot_room(&key);
    }
    if let Ok(Some(run)) = studio.db.active_room_team_run(&key) {
        if run.current_bot_id == LEADER && run.state == "running" {
            let id = run.id.clone();
            if let Err(err) = settle_leader(studio, run, message_id, status, content, error, quota_signal) {
                fail_team_run_locked(studio, &key, &id, &format!("{TURN_NOT_STARTED} {}", supervisor::reason_of(&err)));
            }
        }
    }
    studio.bots.room_changed(studio, &key);
}

fn settle_leader(
    studio: &Arc<Studio>,
    mut run: BotRoomTeamRun,
    message_id: &str,
    status: &str,
    content: &str,
    error: Option<&str>,
    quota_signal: bool,
) -> Result<()> {
    match status {
        "done" => {}
        "failed" if has_work(&run) => {
            let failure = failover::classify(error.unwrap_or_default(), quota_signal);
            if failure == failover::Failure::StepCap {
                return pause_with_notice(studio, &mut run, "retry_limit", LEADER_STEP_CAP);
            }
            if matches!(failure, failover::Failure::Quota { .. }) {
                let room = studio.db.get_bot_room(&run.room_id).ok();
                let resume_at = leader::model_of(studio, room.as_ref())
                    .ok()
                    .and_then(|m| supervisor::quota_renewal(studio, &m));
                let artifact_bot_id = run
                    .turns
                    .iter()
                    .rev()
                    .find(|t| t.bot_id != LEADER && t.bot_id != "user")
                    .map_or(LEADER, |t| t.bot_id.as_str())
                    .to_owned();
                pause_run_for_quota_locked(studio, &mut run, LEADER_NAME, &artifact_bot_id, None, resume_at);
                return Ok(());
            }
            let reason = error.map(str::trim).filter(|e| !e.is_empty()).unwrap_or("El Líder no pudo terminar su turno.");
            fail_team_run_locked(studio, &run.room_id, &run.id, &format!("{TURN_NOT_STARTED} {reason}"));
            return Ok(());
        }
        "failed" => return finish(studio, &mut run, "failed"),
        _ => return finish(studio, &mut run, "stopped"),
    }
    let decision = leader::decision_with_run_dir(content, run.run_dir.as_deref().map(Path::new), run.turns.len());
    let mut turn = BotRoomTeamTurn {
        turn_index: run.turns.len() as i64,
        bot_id: LEADER.to_owned(),
        bot_name: LEADER_NAME.to_owned(),
        from_bot_id: run.previous_bot_id.clone(),
        instruction: None,
        action: decision.key().to_owned(),
        to_bot_id: None,
        content: leader::visible(content),
        summary: None,
        artifacts: vec![],
        message_id: Some(message_id.to_owned()),
        completed_at: now_ms(),
    };
    let (to_bot, instruction, context, files) = match decision {
        // En mitad de un encargo, contestar es preguntar: el encargo espera al usuario con lo ya hecho.
        LeaderDecision::Reply if has_work(&run) => {
            run.turns.push(turn);
            set_state(&mut run, "paused", Some("question"), None);
            save(studio, &run)?;
            studio.bots.emit_global(
                studio,
                json!({ "type": "team_run_paused", "roomId": run.room_id, "runId": run.id, "reason": "question" }),
            );
            return Ok(());
        }
        LeaderDecision::Reply | LeaderDecision::ProposeTeam | LeaderDecision::Complete => {
            run.turns.push(turn);
            return finish(studio, &mut run, "done");
        }
        LeaderDecision::Malformed => {
            run.turns.push(turn);
            return pause_with_notice(studio, &mut run, "invalid_target", INCOMPLETE_DISPATCH);
        }
        LeaderDecision::Dispatch { to_bot, instruction, context, files } => (to_bot, instruction, context, files),
    };
    let room = studio.db.get_bot_room(&run.room_id)?;
    let members = members_of(studio, &room);
    let Some(target) = find_member_by_name(&members, &to_bot).cloned() else {
        turn.action = "paused".to_owned();
        run.turns.push(turn);
        let notice = format!(
            "El Líder intentó encargar el trabajo a «{to_bot}», que no forma parte de esta sala. Responde para indicar cómo seguir o detén el encargo."
        );
        return pause_with_notice(studio, &mut run, "invalid_target", &notice);
    };
    turn.to_bot_id = Some(target.id.clone());
    turn.instruction = Some(instruction.clone());
    if run.handoff_count >= run.max_handoffs {
        turn.action = "paused".to_owned();
        run.turns.push(turn);
        let notice = format!(
            "El Líder se ha pausado al alcanzar el límite de {} delegaciones en este encargo. Responde para continuar o detén el encargo.",
            run.max_handoffs
        );
        return pause_with_notice(studio, &mut run, "handoff_limit", &notice);
    }
    let attempts = run.bot_attempts.get(&target.id).copied().unwrap_or(0);
    if attempts >= MAX_BOT_ATTEMPTS {
        turn.action = "paused".to_owned();
        run.turns.push(turn);
        let notice = format!(
            "El Líder se ha pausado: ya encargó {MAX_BOT_ATTEMPTS} veces trabajo a {} en este encargo. Responde para indicar cómo seguir o detén el encargo.",
            target.name
        );
        return pause_with_notice(studio, &mut run, "retry_limit", &notice);
    }
    let focused_files = resolve_dispatch_files(&run, &files);
    // Conserva el `context` que el Líder preparó específicamente para este miembro (también en «Sin sesgo»,
    // ya que el prompt del Líder le indica explícitamente que ese miembro es imparcial/aislado).
    let full = if context.trim().is_empty() {
        instruction
    } else {
        format!("{instruction}\n\nContext from the Leader:\n{context}")
    };
    run.turns.push(turn);
    run.bot_attempts.insert(target.id.clone(), attempts + 1);
    run.handoff_count += 1;
    run.current_bot_id = target.id.clone();
    run.current_instruction = Some(full);
    set_state(&mut run, "running", None, None);
    save(studio, &run)?;
    studio.bots.emit_global(
        studio,
        json!({
            "type": "team_run_handoff", "roomId": run.room_id, "runId": run.id,
            "fromBotId": LEADER, "toBotId": target.id, "handoffCount": run.handoff_count,
        }),
    );
    start_team_turn_locked(studio, &run.id, None, &[], &focused_files);
    Ok(())
}

/// Resuelve en `run_dir` las rutas señaladas por el Líder sin copias manuales frágiles entre carpetas de bots.
fn resolve_dispatch_files(run: &BotRoomTeamRun, files: &[LeaderFile]) -> Vec<String> {
    let Some(dir) = run.run_dir.as_deref().filter(|d| Path::new(d).is_dir()) else {
        return files.iter().map(|f| f.path.clone()).collect();
    };
    let mut out = vec![];
    for file in files {
        match home::resolve_in_run_dir(Path::new(dir), &file.path) {
            Some(rel) => {
                if !out.contains(&rel) {
                    out.push(rel);
                }
            }
            None => {
                eprintln!("Aviso: el Líder señaló «{}», que no existe en {}", file.path, dir);
            }
        }
    }
    out
}

/// Detiene en cualquier momento el encargo activo o en pausa de una sala, y al Líder si está respondiendo.
pub async fn stop_team_run(studio: &Arc<Studio>, room_id: &str) -> Result<()> {
    let runs_to_cancel: Vec<String> = {
        let _gate = studio.bots.gate.lock();
        let mut cancel: Vec<String> =
            studio.db.team_draft(room_id)?.and_then(|d| studio.run_in(&d.conversation_id)).into_iter().collect();
        if let Some(mut run) = studio.db.active_room_team_run(room_id)? {
            let task_id = run.active_task_id.clone();
            finish(studio, &mut run, "stopped")?;
            if let Some(task) = task_id.and_then(|id| studio.db.get_bot_task(&id).ok()) {
                if let Ok(bot) = studio.db.get_bot(&task.bot_id) {
                    cancel.extend(supervisor::cancel_task_locked(studio, &bot, &task)?);
                }
            }
        }
        studio.bots.room_changed(studio, room_id);
        cancel
    };
    supervisor::cancel_runs(studio, runs_to_cancel).await
}

/// Comprueba si algún bot tiene ya una tarea pendiente o en curso para esta sala. El turno de un encargo en
/// pausa por cuota no cuenta: puede tardar días en seguir y nadie recibiría las menciones directas.
fn room_has_pending_task(studio: &Studio, room_id: &str) -> Result<bool> {
    let room = studio.db.get_bot_room(room_id)?;
    let prefix = format!("room:{room_id}");
    for bot_id in &room.member_ids {
        for task in studio.db.list_bot_tasks(bot_id, 1)? {
            if matches!(task.state.as_str(), "queued" | "running" | "waiting")
                && (task.source == prefix || task.source.starts_with(&format!("{prefix}:")))
                && !(task.wait_reason.as_deref() == Some("quota") && team_run_of_source(&task.source).is_some())
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// Despacha el siguiente bot en la cola secuencial de la sala (modo libre). Llamar con `gate` tomado.
pub(super) fn advance_room_queue_locked(studio: &Arc<Studio>, room_id: &str) -> Result<()> {
    if supervisor::global_paused(studio) {
        return Ok(());
    }
    if room_has_pending_task(studio, room_id).unwrap_or(false) {
        return Ok(());
    }
    let next = {
        let mut queues = studio.bots.room_queues.lock();
        let ticket = queues.get_mut(room_id).and_then(VecDeque::pop_front);
        if queues.get(room_id).is_some_and(VecDeque::is_empty) {
            queues.remove(room_id);
        }
        ticket
    };
    let Some(ticket) = next else { return Ok(()) };
    let started = start_ticket_locked(studio, room_id, &ticket);
    if started.is_err() {
        // Conserva su sitio: el siguiente aviso de la sala lo vuelve a intentar.
        studio.bots.room_queues.lock().entry(room_id.to_owned()).or_default().push_front(ticket);
    }
    started
}

/// Encola la tarea del bot al que le toca contestar en la sala. Si ya no es miembro, pasa al siguiente.
fn start_ticket_locked(studio: &Arc<Studio>, room_id: &str, ticket: &RoomTurnTicket) -> Result<()> {
    let Ok(room) = studio.db.get_bot_room(room_id) else { return Ok(()) };
    if !room.member_ids.contains(&ticket.bot_id) {
        return advance_room_queue_locked(studio, room_id);
    }
    let Ok(target) = studio.db.get_bot(&ticket.bot_id) else {
        return advance_room_queue_locked(studio, room_id);
    };

    let mut members = Vec::new();
    for id in &room.member_ids {
        if let Ok(b) = studio.db.get_bot(id) {
            members.push(b);
        }
    }
    let recent = studio.db.list_bot_room_messages(room_id, ROOM_WINDOW_MESSAGES)?;
    let memories = match target.conversation_id.as_deref() {
        Some(conv_id) => studio.db.list_memories(conv_id, false).unwrap_or_default(),
        None => vec![],
    };

    let copied = &ticket.attachments;
    let rel_copied: Vec<String> = if let Ok(proj) = studio.db.get_project(&target.project_id) {
        let work_slash = proj.path.replace('\\', "/");
        copied
            .iter()
            .map(|p| {
                let s = p.replace('\\', "/");
                s.strip_prefix(&format!("{work_slash}/")).unwrap_or(&s).to_owned()
            })
            .collect()
    } else {
        vec![]
    };

    let prompt = build_room_prompt(&room, &target, &members, &recent, &memories, &rel_copied);
    let source = format!("room:{room_id}");
    studio.db.add_bot_task_with_source(&target.id, &source, &prompt, copied)?;
    supervisor::dispatch_locked(studio);
    studio.bots.changed(studio, &target.id);
    studio.bots.room_changed(studio, room_id);
    Ok(())
}

/// Reanuda todas las colas de salas y encargos de equipo pausados por pausa global. Con `gate` tomado.
pub(super) fn advance_all_rooms_locked(studio: &Arc<Studio>) {
    let room_ids: Vec<String> = studio.bots.room_queues.lock().keys().cloned().collect();
    for room_id in room_ids {
        let _ = advance_room_queue_locked(studio, &room_id);
    }
    if let Ok(rooms) = studio.db.list_bot_rooms() {
        for room in rooms {
            if let Ok(Some(run)) = studio.db.active_room_team_run(&room.id) {
                if run.state == "paused" && run.pause_reason.as_deref() == Some("paused") {
                    let held: HeldFiles =
                        run.pause_detail.as_deref().and_then(|d| serde_json::from_str(d).ok()).unwrap_or_default();
                    // El usuario contestó durante la pausa: el miembro que preguntó recibe ahora su respuesta.
                    let answer = run
                        .turns
                        .last()
                        .filter(|t| t.action == "user_answer" && t.to_bot_id.as_deref() == Some(run.current_bot_id.as_str()))
                        .map(|t| t.content.as_str());
                    start_team_turn_locked(studio, &run.id, answer, &held.attachments, &held.files);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bots::tests::input;
    use crate::db::bots::BotFolder;
    use crate::db::Db;

    fn make_bot(db: &Db, id: &str, name: &str) -> Bot {
        db.create_bot(id, &format!("C:/bots/{id}/work"), &input(name)).unwrap()
    }

    #[test]
    fn enrutado_de_salas_respeta_menciones_orden_todos_y_destinatario_por_defecto() {
        let db = Db::open_memory().unwrap();
        let lia = make_bot(&db, "b1", "Lía");
        let nilo = make_bot(&db, "b2", "Nilo");
        let uma = make_bot(&db, "b3", "Uma");
        let members = vec![lia, nilo, uma];

        let (targets, mentions) = resolve_targets("Oye @Lia revisa esto", &members, &[], Some("b2"), None);
        assert_eq!(targets, vec!["b1"]);
        assert_eq!(mentions, vec!["b1"]);

        let (targets, _) = resolve_targets("@Nilo prepara el índice y luego @Lía @Nilo revísalo", &members, &[], None, None);
        assert_eq!(targets, vec!["b2", "b1"]);

        let (targets, mentions) = resolve_targets("@todos dadme vuestro punto de vista", &members, &[], None, None);
        assert_eq!(targets, vec!["b1", "b2", "b3"]);
        assert_eq!(mentions, vec!["todos"]);

        let (targets, mentions) = resolve_targets("¿Cómo lo veis?", &members, &[], Some("b2"), Some("b1"));
        assert_eq!(targets, vec!["b2"]);
        assert!(mentions.is_empty());

        let (targets, _) = resolve_targets("Seguimos", &members, &[], None, Some("b2"));
        assert_eq!(targets, vec!["b2"]);

        let (targets, _) = resolve_targets("Primer mensaje", &members, &[], None, None);
        assert_eq!(targets, vec!["b1"]);

        let support = ["b1".to_owned()];
        let who = |text: &str, chosen, last| resolve_targets(text, &members, &support, chosen, last).0;
        assert_eq!(who("@todos ¿qué opináis?", None, None), ["b2", "b3"]);
        assert_eq!(who("Seguimos", None, Some("b1")), ["b2"]);
        assert_eq!(who("@Lía compruébalo", None, None), ["b1"]);
        assert_eq!(who("compruébalo", Some("b1"), None), ["b1"]);
    }

    #[test]
    fn room_id_of_source_extrae_correctamente_salas_delegaciones_y_turnos_de_equipo() {
        assert_eq!(room_id_of_source("room:r1").as_deref(), Some("r1"));
        assert_eq!(room_id_of_source("room:r1:delegation:d9").as_deref(), Some("r1"));
        assert_eq!(room_id_of_source("room:r1:team:tr1:turn:2").as_deref(), Some("r1"));
        assert_eq!(
            team_run_of_source("room:r1:team:tr1:turn:2"),
            Some(("r1".into(), "tr1".into(), 2))
        );
        assert_eq!(team_run_of_source("room:r1"), None);
        assert_eq!(room_id_of_source("user"), None);
        assert_eq!(room_id_of_source("delegation:d9"), None);
    }

    #[test]
    fn aislamiento_sin_sesgo_en_cooperacion_dinamica() {
        let db = Db::open_memory().unwrap();
        let comp = make_bot(&db, "b1", "Comparador");
        let juez = make_bot(&db, "b2", "Juez");
        let editor = make_bot(&db, "b3", "Editor");

        let room = db
            .create_bot_room_with_config(&BotRoomConfigInput {
                name: "Comité".into(),
                member_ids: vec![comp.id.clone(), juez.id.clone(), editor.id.clone()],
                support_ids: vec![],
                blind_ids: vec![juez.id.clone()],
                description: "Evaluar propuestas con rigor.".into(),
                folders: vec![BotFolder { path: "C:/proyecto/docs".into(), access: "read".into() }],
                mode: "team".into(),
                leader: None,
                dynamics: "Comparador prepara, Juez revisa sin sesgo, Editor cierra.".into(),
                max_handoffs: 10,
                ..Default::default()
            })
            .unwrap();
        let mut run = db
            .create_room_team_run(&room.id, "Analiza la arquitectura nueva", &[], &comp.id, 10)
            .unwrap();
        run.previous_bot_id = Some(comp.id.clone());
        run.current_instruction = Some("Evalúa de forma independiente si la propuesta cumple criterios.".into());
        run.turns = vec![BotRoomTeamTurn {
            turn_index: 0,
            bot_id: comp.id.clone(),
            bot_name: "Comparador".into(),
            from_bot_id: None,
            instruction: None,
            action: "result".into(),
            to_bot_id: Some(LEADER.into()),
            content: "OPINION_SESGADA_DE_COMPARADOR".into(),
            summary: None,
            artifacts: vec![],
            message_id: None,
            completed_at: 1,
        }];

        // Juez («Sin sesgo»): recibe encargo original + instrucción concreta + contexto, pero NUNCA la opinión del Comparador.
        let p_juez = build_team_turn_prompt(&room, &run, &juez, &[comp.clone(), juez.clone(), editor.clone()], &[], &[], None);
        assert!(p_juez.contains("Analiza la arquitectura nueva"));
        assert!(p_juez.contains("Evalúa de forma independiente"));
        assert!(p_juez.contains("Evaluar propuestas con rigor."));
        assert!(p_juez.contains("C:/proyecto/docs"));
        assert!(!p_juez.contains("OPINION_SESGADA_DE_COMPARADOR"), "un miembro Sin sesgo no debe ver opiniones previas");

        // Editor (normal): sí ve el trabajo previo del equipo.
        let p_editor = build_team_turn_prompt(&room, &run, &editor, &[comp, juez, editor.clone()], &[], &[], None);
        assert!(p_editor.contains("OPINION_SESGADA_DE_COMPARADOR"));
    }

    #[test]
    fn las_menciones_ignoran_mayusculas_tildes_y_espacios_y_prefieren_el_nombre_mas_largo() {
        let db = Db::open_memory().unwrap();
        let juez = make_bot(&db, "b1", "Juez");
        let norte = make_bot(&db, "b2", "Juez Norte");
        let alvaro = make_bot(&db, "b3", "Álvaro");
        let members = vec![juez, norte, alvaro];
        let named = |text: &str| mentioned(text, &members, &[]).0;
        assert_eq!(named("@Juez revisa esto"), ["b1"]);
        assert_eq!(named("@JUEZ revisa esto"), ["b1"]);
        assert_eq!(named("@juez norte y luego @Juez"), ["b2", "b1"]);
        assert_eq!(named("@Juez   Norte, mira"), ["b2"]);
        assert_eq!(named("@ÁLVARO y @alvaro"), ["b3"]);
        assert_eq!(named("@A\u{301}lvaro"), ["b3"], "texto descompuesto (NFD)");
        assert!(named("correo@juez.es").is_empty(), "una @ dentro de una palabra no es una mención");
        assert!(named("@Jueza").is_empty(), "un nombre más largo no es el del bot");
        assert_eq!(fold_mention("  Ñandú \t Feliz "), " nandu feliz ");
    }

    #[test]
    fn conserva_sesion_en_devoluciones_del_mismo_team_run_y_limpia_en_nuevo_o_sin_sesgo() {
        let db = Db::open_memory().unwrap();
        let a = make_bot(&db, "b1", "Autor");
        let j = make_bot(&db, "b2", "Juez");
        let room = db
            .create_bot_room_with_config(&BotRoomConfigInput {
                name: "Equipo".into(),
                member_ids: vec![a.id.clone(), j.id.clone()],
                blind_ids: vec![j.id.clone()],
                mode: "team".into(),
                ..Default::default()
            })
            .unwrap();
        let mut run = db.create_room_team_run(&room.id, "Haz el informe", &[], &a.id, 10).unwrap();
        // Primer encargo de Autor dentro del team_run: limpia sesión de encargos previos.
        run.bot_attempts.insert(a.id.clone(), 1);
        assert!(should_clear_team_session(&run, &a.id, false, None));
        // Devolución para correcciones dentro del mismo team_run: conserva la sesión.
        run.bot_attempts.insert(a.id.clone(), 2);
        run.turns.push(BotRoomTeamTurn {
            turn_index: 0,
            bot_id: a.id.clone(),
            bot_name: a.name.clone(),
            from_bot_id: Some(LEADER.into()),
            instruction: Some("Borrador".into()),
            action: "result".into(),
            to_bot_id: Some(LEADER.into()),
            content: "Listo".into(),
            summary: None,
            artifacts: vec![],
            message_id: None,
            completed_at: 1,
        });
        assert!(!should_clear_team_session(&run, &a.id, false, None));
        // Miembro «Sin sesgo»: limpia siempre en nuevos encargos, pero conserva si responde el usuario.
        run.bot_attempts.insert(j.id.clone(), 2);
        assert!(should_clear_team_session(&run, &j.id, true, None));
        assert!(!should_clear_team_session(&run, &j.id, true, Some("Sí, sigue")));
        // Nuevo `team_run` distinto: vuelve a empezar limpio.
        let mut run2 = db.create_room_team_run(&room.id, "Otro encargo", &[], &a.id, 10).unwrap();
        run2.bot_attempts.insert(a.id.clone(), 1);
        assert!(should_clear_team_session(&run2, &a.id, false, None));
    }

    #[test]
    fn pausa_por_cuota_recoge_entregas_reales_de_entregas_sin_clones() {
        let dir = std::env::temp_dir().join(format!("duovra-quota-entregas-{}", crate::util::new_id()));
        std::fs::create_dir_all(dir.join("entregas")).unwrap();
        std::fs::create_dir_all(dir.join("fuentes")).unwrap();
        std::fs::write(dir.join("entregas/resumen.md"), "# Resumen").unwrap();
        std::fs::write(dir.join("fuentes/clon.rs"), "fn main() {}").unwrap();
        std::fs::write(dir.join("borrador.txt"), "temp").unwrap();

        let (notice, artifacts) = quota_pause_deliverables("Analista", Some(&dir.to_string_lossy()), "b1", "r1");
        assert!(notice.contains("Analista se ha quedado sin cuota"));
        assert!(notice.contains("entregas/resumen.md"));
        assert!(!notice.contains("fuentes/clon.rs"));
        assert!(!notice.contains("borrador.txt"));
        assert_eq!(artifacts.len(), 1);
        assert_eq!(artifacts[0].path, "entregas/resumen.md");
        assert_eq!(artifacts[0].bot_id, "b1");

        // Sin entregas aún: mensaje claro sin lista vacía.
        let empty = std::env::temp_dir().join(format!("duovra-quota-vacio-{}", crate::util::new_id()));
        std::fs::create_dir_all(&empty).unwrap();
        let (notice_empty, arts_empty) = quota_pause_deliverables("Analista", Some(&empty.to_string_lossy()), "b1", "r1");
        assert!(notice_empty.contains("Reanuda o cambia de modelo"));
        assert!(arts_empty.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&empty);
    }
}
