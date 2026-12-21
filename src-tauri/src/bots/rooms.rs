//! Motor de Salas Multi-Bot (Departamentos) en modo Libre y modo Equipo cooperativo.
//!
//! Dos modos claros por Sala:
//! - **Modo libre (`free`)**: chat normal donde solo responden los bots mencionados (`@NombreBot`
//!   en orden, `@todos` en secuencia ordenada, o el destinatario seleccionado / último en hablar).
//! - **Modo equipo (`team` / cooperativo)**: el usuario lanza un encargo al bot de entrada y los
//!   bots cooperan dinámicamente mediante `handoff` (pasar o devolver trabajo), `consult`
//!   (consulta rápida conservando el turno) y `complete` (entregar resultado final), con
//!   aislamiento `Sin sesgo` por miembro, protección real contra bucles (máximo 3 devoluciones por
//!   par y límite global de relevos 2–20) y pausa limpia ante permisos, preguntas o límites.

use anyhow::{bail, Result};
use serde_json::json;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;

use super::{commands, home, policy, protocol, supervisor};
use crate::agents::Studio;
use crate::db::bots::{
    Bot, BotRoom, BotRoomArtifact, BotRoomConfigInput, BotRoomMessage, BotRoomTeamRun,
    BotRoomTeamTurn, BotTask, DEFAULT_MAX_HANDOFFS, MAX_MAX_HANDOFFS, MIN_MAX_HANDOFFS,
};
use crate::db::memory::Memory;
use crate::util::now_ms;

pub const MIN_ROOM_MEMBERS: usize = 2;
pub const MAX_ROOM_MEMBERS: usize = 5;
pub const MAX_ROOM_FOLDERS: usize = 8;
pub const MAX_PAIR_RETURNS: i64 = 3;
const TURN_NOT_STARTED: &str = "No se pudo continuar el encargo del equipo.";
const ROOM_WINDOW_MESSAGES: i64 = 16;
const ROOM_MEMORY_CAP: usize = 20;

#[derive(Debug, Clone)]
pub struct RoomTurnTicket {
    pub bot_id: String,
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

/// Clave canónica (sin dirección) para un par de bots: `{A, B}` == `{B, A}`.
pub fn pair_key(a: &str, b: &str) -> String {
    if a <= b {
        format!("{a}:{b}")
    } else {
        format!("{b}:{a}")
    }
}

/// Normaliza texto en minúsculas y sin tildes básicas para comparar menciones `@Lia` / `@Lía`.
fn fold_mention(s: &str) -> String {
    s.chars()
        .map(|c| match c.to_ascii_lowercase() {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            other => other,
        })
        .collect()
}

fn is_word_boundary(ch: Option<char>) -> bool {
    match ch {
        None => true,
        Some(c) => !c.is_alphanumeric() && c != '_' && c != '-',
    }
}

/// Resuelve qué bots deben responder a un mensaje en sala (modo libre), en orden y sin disparar todos a la vez.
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
    let mut principals: Vec<&Bot> = members.iter().filter(|b| !support.contains(&b.id)).collect();
    if principals.is_empty() {
        principals = members.iter().collect();
    }
    let folded = fold_mention(text);
    let chars: Vec<(usize, char)> = folded.char_indices().collect();

    // Comprobamos primero `@todos` / `@all` con frontera de palabra.
    for (idx, &(byte_pos, ch)) in chars.iter().enumerate() {
        if ch != '@' {
            continue;
        }
        let prev = if idx > 0 { Some(chars[idx - 1].1) } else { None };
        if !is_word_boundary(prev) {
            continue;
        }
        let after = &folded[byte_pos + 1..];
        for keyword in ["todos", "all"] {
            if let Some(rest) = after.strip_prefix(keyword) {
                if is_word_boundary(rest.chars().next()) {
                    return (principals.iter().map(|b| b.id.clone()).collect(), vec!["todos".to_owned()]);
                }
            }
        }
    }

    // Ordenamos candidatos por longitud de nombre descendente para evitar prefijos ambiguos.
    let mut named: Vec<(&Bot, String)> = members
        .iter()
        .map(|b| (b, fold_mention(b.name.trim())))
        .filter(|(_, n)| !n.is_empty())
        .collect();
    named.sort_by(|a, b| b.1.len().cmp(&a.1.len()));

    let mut mentioned_ids = Vec::new();
    let mut seen = HashSet::new();
    for (idx, &(byte_pos, ch)) in chars.iter().enumerate() {
        if ch != '@' {
            continue;
        }
        let prev = if idx > 0 { Some(chars[idx - 1].1) } else { None };
        if !is_word_boundary(prev) {
            continue;
        }
        let after = &folded[byte_pos + 1..];
        for (bot, name_folded) in &named {
            if let Some(rest) = after.strip_prefix(name_folded.as_str()) {
                if is_word_boundary(rest.chars().next()) {
                    if seen.insert(bot.id.clone()) {
                        mentioned_ids.push(bot.id.clone());
                    }
                    break;
                }
            }
        }
    }

    if !mentioned_ids.is_empty() {
        return (mentioned_ids.clone(), mentioned_ids);
    }

    // Sin mención explícita: destinatario elegido -> último principal que habló -> primer principal.
    let is_member = |id: &str| members.iter().any(|b| b.id == id);
    if let Some(sel) = selected_bot_id.filter(|id| is_member(id)) {
        return (vec![sel.to_owned()], vec![]);
    }
    if let Some(last) = last_speaker_bot_id.filter(|id| principals.iter().any(|b| b.id == *id)) {
        return (vec![last.to_owned()], vec![]);
    }
    (vec![principals[0].id.clone()], vec![])
}

fn find_member_by_name<'a>(members: &'a [Bot], raw: &str) -> Option<&'a Bot> {
    let needle = fold_mention(raw.trim().trim_start_matches('@'));
    if needle.is_empty() {
        return None;
    }
    members
        .iter()
        .find(|b| fold_mention(b.name.trim()) == needle || b.id == raw.trim())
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
pub fn build_consult_prompt(
    room: &BotRoom,
    request: &str,
    from: &str,
    target: &Bot,
    brief: &str,
    memories: &[Memory],
    copied_files: &[String],
) -> String {
    let mut out = format!("<duovra_room_consult room=\"{}\" from=\"{from}\">\n", room.name);
    append_room_context(&mut out, room, target);
    append_memories(&mut out, memories);
    out.push_str(&format!("\n<original_request>\n{}\n</original_request>\n", request.trim()));
    out.push_str(&format!(
        "\n\"{from}\" is working on this request and asks for your quick help:\n{}\n",
        brief.trim()
    ));
    if !copied_files.is_empty() {
        out.push_str(&format!("\nFiles from \"{from}\" (in your work folder):\n- {}\n", copied_files.join("\n- ")));
    }
    out.push_str(&format!(
        "\nAnswer \"{from}\" as \"{}\": concrete, checked and only about what they ask. Your reply goes back to them, not to the user: if something is missing, say so instead of asking the user. {}\n</duovra_room_consult>",
        target.name,
        ask_teammates_rule(room, target)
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

/// Construye el prompt para un turno dentro de una sala en modo Equipo cooperativo.
/// Si `target` tiene activado «Sin sesgo» (`room.blind_ids`), solo recibe el encargo original y
/// la instrucción concreta recibida, sin el historial de opiniones de los demás bots.
#[allow(clippy::too_many_arguments)]
pub fn build_team_turn_prompt(
    room: &BotRoom,
    run: &BotRoomTeamRun,
    target: &Bot,
    members: &[Bot],
    memories: &[Memory],
    copied_attachments: &[String],
    user_answer: Option<&str>,
) -> String {
    let blind = room.blind_ids.contains(&target.id);
    let mut out = format!(
        "<duovra_room_team room=\"{}\" handoff=\"{}\" max_handoffs=\"{}\" blind=\"{blind}\">\nTeam members:\n",
        room.name, run.handoff_count, run.max_handoffs,
    );
    for m in members {
        let mut tags: Vec<&str> = vec![];
        if m.id == target.id {
            tags.push("you");
        }
        if room.support_ids.contains(&m.id) {
            tags.push("support");
        } else {
            tags.push("principal");
        }
        if room.blind_ids.contains(&m.id) {
            tags.push("unbiased/isolated");
        }
        let tag_str = format!(" ({})", tags.join(", "));
        let role = m.role.trim();
        if role.is_empty() {
            out.push_str(&format!("- {}{tag_str}\n", m.name));
        } else {
            out.push_str(&format!("- {}{tag_str}: {role}\n", m.name));
        }
    }

    let dynamics = room.dynamics.trim();
    if !dynamics.is_empty() {
        out.push_str("\nTeam collaboration dynamics:\n");
        out.push_str(dynamics);
        out.push('\n');
    }

    append_room_context(&mut out, room, target);
    append_memories(&mut out, memories);

    out.push_str("\n<original_request>\n");
    out.push_str(run.prompt.trim());
    out.push_str("\n</original_request>\n");

    let prev_name = run
        .previous_bot_id
        .as_deref()
        .and_then(|id| members.iter().find(|m| m.id == id))
        .map(|b| b.name.as_str());

    if blind {
        out.push_str("\nIsolation rule (unbiased / blind evaluation): you are working solely from the user's original request and the concrete task instruction below, without seeing any other bot's opinions or prior discussion.\n");
        if let Some(instr) = run.current_instruction.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            out.push_str(&format!("\nSpecific task instruction:\n{instr}\n"));
        }
    } else {
        if !run.turns.is_empty() {
            out.push_str("\nTeam work so far in this request:\n");
            for item in &run.turns {
                let snippet: String = item.content.trim().chars().take(4_000).collect();
                out.push_str(&format!(
                    "\n--- Turn {} · {} ---\n{}\n",
                    item.turn_index + 1,
                    item.bot_name,
                    snippet
                ));
            }
        }
        if let Some(instr) = run.current_instruction.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let returned = run.turns.iter().any(|t| t.bot_id == target.id);
            let header = match (prev_name, returned) {
                (Some(from), true) => format!("Returned by \"{from}\" for revision:"),
                (Some(from), false) => format!("Handoff from \"{from}\":"),
                (None, _) => "Specific instruction:".to_owned(),
            };
            out.push_str(&format!("\n{header}\n{instr}\n"));
        }
    }

    if !copied_attachments.is_empty() {
        out.push_str("\nFiles available for this turn (in your work folder):\n");
        for path in copied_attachments {
            out.push_str(&format!("- {path}\n"));
        }
    }

    if let Some(answer) = user_answer.map(str::trim).filter(|s| !s.is_empty()) {
        out.push_str(&format!(
            "\nThe user replied to guide or unblock this turn:\n{answer}\n\nContinue now taking this reply into account.\n"
        ));
    }

    let remaining = (run.max_handoffs - run.handoff_count).max(0);
    let consult_hint = if target.capabilities.can_delegate {
        "2) Quick consultation without giving up your turn (e.g. ask a support bot for a check and receive their reply back): include \"consult\":{\"to_bot\":\"TeammateName\",\"instruction\":\"specific question\",\"files\":[]}.\n"
    } else {
        ""
    };
    out.push_str(&format!(
        "\nYou are \"{}\" working cooperatively in this team ({remaining} handoffs remaining in budget). At the end of your turn, choose freely in the closing duovra-bot JSON block:\n\
1) Pass or return work to another room member (you MAY return work to a teammate who already participated if corrections are needed): include \"handoff\":{{\"to_bot\":\"TeammateName\",\"instruction\":\"clear concrete instruction or exact fixes needed\",\"files\":[]}}.\n\
{consult_hint}\
3) Deliver the final result to the user and close the team request: include \"action\":\"complete\" (or omit handoff/consult with status \"done\").\n\
If you genuinely need missing input from the user before proceeding, ask clearly and close with \"status\":\"blocked\". Never hand off to yourself.\n\
</duovra_room_team>",
        target.name,
    ));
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

/// Valida nombre, roles, aislamiento «Sin sesgo», modo, bot de entrada, dinámica y límite de relevos.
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
        bail!("El límite de relevos debe estar entre {MIN_MAX_HANDOFFS} y {MAX_MAX_HANDOFFS}.");
    }
    let cleaned_entry = input
        .entry_bot_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    if let Some(ref entry_id) = cleaned_entry {
        if !input.member_ids.contains(entry_id) {
            bail!("El bot de entrada debe pertenecer a esta sala.");
        }
        if input.support_ids.contains(entry_id) {
            bail!("Un bot de apoyo no puede ser el bot de entrada. Elige un bot principal.");
        }
        input.entry_bot_id = Some(entry_id.clone());
    } else if input.mode == "team" {
        input.entry_bot_id = input
            .member_ids
            .iter()
            .find(|id| !input.support_ids.contains(*id))
            .cloned();
    } else {
        input.entry_bot_id = None;
    }
    Ok(input)
}

fn entry_bot_of<'a>(room: &BotRoom, members: &'a [Bot]) -> Option<&'a Bot> {
    if let Some(ref eid) = room.entry_bot_id {
        if !room.support_ids.contains(eid) {
            if let Some(bot) = members.iter().find(|b| &b.id == eid) {
                return Some(bot);
            }
        }
    }
    members
        .iter()
        .find(|b| !room.support_ids.contains(&b.id))
        .or_else(|| members.first())
}

pub fn send_message(
    studio: &Arc<Studio>,
    room_id: &str,
    text: &str,
    attachments: &[String],
    recipient_bot_id: Option<&str>,
    run_team: Option<bool>,
) -> Result<BotRoomMessage> {
    let _gate = studio.bots.gate.lock();
    let text = text.trim();
    if text.is_empty() && attachments.is_empty() {
        bail!("El mensaje está vacío.");
    }
    let room = studio.db.get_bot_room(room_id)?;
    let mut members = Vec::new();
    for id in &room.member_ids {
        if let Ok(bot) = studio.db.get_bot(id) {
            members.push(bot);
        }
    }
    if members.is_empty() {
        bail!("La sala no tiene bots disponibles.");
    }

    // Si hay un encargo de equipo en pausa esperando respuesta del usuario (pregunta o límite/bucle),
    // este mensaje lo reanuda limpiamente conservando lo trabajado.
    if let Some(active_run) = studio.db.active_room_team_run(room_id)? {
        if active_run.state == "paused"
            && matches!(
                active_run.pause_reason.as_deref(),
                Some("question" | "pair_loop" | "handoff_limit" | "self_handoff" | "invalid_target")
            )
        {
            let content = if text.is_empty() {
                format!("Adjuntó {} archivo(s).", attachments.len())
            } else {
                text.to_owned()
            };
            let msg = studio.db.add_bot_room_message(room_id, "user", None, None, &content, &[], &[])?;
            if active_run.pause_reason.as_deref() != Some("question") {
                // El usuario decide continuar tras un límite o bucle: renovamos contadores de par y margen si hace falta.
                let (_, explicit) = resolve_targets(text, &members, &room.support_ids, None, None);
                let next_bot_id = explicit
                    .first()
                    .filter(|id| *id != "todos" && room.member_ids.contains(*id))
                    .cloned()
                    .unwrap_or_else(|| active_run.current_bot_id.clone());
                let next_max = if active_run.handoff_count >= active_run.max_handoffs {
                    active_run.max_handoffs + room.max_handoffs.max(DEFAULT_MAX_HANDOFFS)
                } else {
                    active_run.max_handoffs
                };
                let fresh_pairs = HashMap::new();
                studio.db.update_room_team_run(
                    &active_run.id,
                    &next_bot_id,
                    active_run.previous_bot_id.as_deref(),
                    active_run.current_instruction.as_deref(),
                    active_run.handoff_count,
                    next_max,
                    &fresh_pairs,
                    &active_run.turns,
                    "running",
                    None,
                    None,
                    None,
                )?;
            }
            start_team_turn_locked(studio, &active_run.id, Some(&content), attachments, &[]);
            studio.bots.room_changed(studio, room_id);
            return Ok(msg);
        }
        bail!("Ya hay un encargo de equipo en marcha en esta sala. Detenlo o espera a que termine.");
    }

    let should_run_team = match run_team {
        Some(true) => true,
        Some(false) => false,
        None => room.mode == "team",
    };

    if should_run_team {
        let entry = entry_bot_of(&room, &members)
            .ok_or_else(|| anyhow::anyhow!("No hay ningún bot disponible para responder en esta sala."))?;
        let content = if text.is_empty() {
            format!("Adjuntó {} archivo(s).", attachments.len())
        } else {
            text.to_owned()
        };
        let msg = studio
            .db
            .add_bot_room_message(room_id, "user", None, None, &content, &["team".to_owned()], &[])?;
        let run = studio.db.create_room_team_run(
            room_id,
            &content,
            attachments,
            &entry.id,
            room.max_handoffs.clamp(MIN_MAX_HANDOFFS, MAX_MAX_HANDOFFS),
        )?;
        for member in &members {
            supervisor::close_failed(studio, &member.id)?;
        }
        studio.bots.emit_global(
            studio,
            json!({
                "type": "team_run_started",
                "roomId": room_id,
                "runId": run.id,
                "botId": entry.id,
                "maxHandoffs": run.max_handoffs,
            }),
        );
        start_team_turn_locked(studio, &run.id, None, &[], &[]);
        studio.bots.room_changed(studio, room_id);
        return Ok(msg);
    }

    let recent = studio.db.list_bot_room_messages(room_id, ROOM_WINDOW_MESSAGES)?;
    let last_speaker = recent.iter().rev().find(|m| m.sender_kind == "bot").and_then(|m| m.bot_id.as_deref());
    let (targets, mentions) = resolve_targets(text, &members, &room.support_ids, recipient_bot_id, last_speaker);
    if targets.is_empty() {
        bail!("No hay ningún bot disponible para responder en esta sala.");
    }

    let content = if text.is_empty() {
        format!("Adjuntó {} archivo(s).", attachments.len())
    } else {
        text.to_owned()
    };
    let msg = studio
        .db
        .add_bot_room_message(room_id, "user", None, None, &content, &mentions, &[])?;

    for bot_id in &targets {
        supervisor::close_failed(studio, bot_id)?;
    }
    {
        let mut queues = studio.bots.room_queues.lock();
        let queue = queues.entry(room_id.to_owned()).or_insert_with(VecDeque::new);
        for bot_id in targets {
            queue.push_back(RoomTurnTicket {
                bot_id,
                attachments: attachments.to_vec(),
            });
        }
    }

    advance_room_queue_locked(studio, room_id)?;
    studio.bots.room_changed(studio, room_id);
    Ok(msg)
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
    if studio
        .db
        .get_room_team_run(&run_id)
        .is_ok_and(|run| run.turns.len() == turn_idx)
    {
        fail_team_run_locked(studio, &room_id, &run_id, error);
    }
}

/// Reintentar el turno en el que se paró un encargo de equipo lo retoma: al terminar sigue cooperando.
pub(super) fn reopen_team_run_locked(studio: &Studio, task: &BotTask) -> Result<()> {
    let Some((room_id, run_id, turn_idx)) = team_run_of_source(&task.source) else { return Ok(()) };
    let run = studio.db.get_room_team_run(&run_id)?;
    let interrupted = run.state == "failed" || (run.state == "stopped" && run.pause_reason.as_deref() == Some("interrupted"));
    if interrupted && run.turns.len() == turn_idx && studio.db.active_room_team_run(&room_id)?.is_none() {
        studio.db.update_room_team_run(
            &run.id,
            &run.current_bot_id,
            run.previous_bot_id.as_deref(),
            run.current_instruction.as_deref(),
            run.handoff_count,
            run.max_handoffs,
            &run.pair_counts,
            &run.turns,
            "running",
            None,
            None,
            Some(&task.id),
        )?;
        studio.bots.room_changed(studio, &room_id);
    }
    Ok(())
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

/// Despacha el turno actual de un encargo cooperativo. Llamar con `gate` tomado.
fn dispatch_team_turn_locked(
    studio: &Arc<Studio>,
    run_id: &str,
    user_answer: Option<&str>,
    extra_attachments: &[String],
    handed_files: &[String],
) -> Result<()> {
    let run = studio.db.get_room_team_run(run_id)?;
    if supervisor::global_paused(studio) {
        studio.db.update_room_team_run(
            &run.id,
            &run.current_bot_id,
            run.previous_bot_id.as_deref(),
            run.current_instruction.as_deref(),
            run.handoff_count,
            run.max_handoffs,
            &run.pair_counts,
            &run.turns,
            "paused",
            Some("paused"),
            None,
            None,
        )?;
        studio.bots.emit_global(
            studio,
            json!({ "type": "team_run_paused", "roomId": run.room_id, "runId": run.id, "reason": "paused" }),
        );
        return Ok(());
    }
    let room = studio.db.get_bot_room(&run.room_id)?;
    let target = studio.db.get_bot(&run.current_bot_id)?;
    let mut members = Vec::new();
    for id in &room.member_ids {
        if let Ok(b) = studio.db.get_bot(id) {
            members.push(b);
        }
    }
    supervisor::close_failed(studio, &target.id)?;

    // Al empezar un turno nuevo en sala cooperativa (y especialmente para miembros «Sin sesgo»),
    // limpiamos la sesión nativa de la conversación de sala de este bot para que no arrastre sesgos
    // ni contexto de otros encargos o turnos previos fuera del prompt controlado.
    if user_answer.is_none() || room.blind_ids.contains(&target.id) {
        let conv_id = studio.db.ensure_bot_room_conversation(&run.room_id, &target)?;
        studio.bots.register(&conv_id);
        let _ = studio.db.clear_conversation_sessions(&conv_id, &target.id);
    }

    let memories = match target.conversation_id.as_deref() {
        Some(conv_id) => studio.db.list_memories(conv_id, false).unwrap_or_default(),
        None => vec![],
    };

    let all_att: Vec<String> = if user_answer.is_some() {
        extra_attachments.to_vec()
    } else {
        run.attachments.clone()
    };
    let copied = if !all_att.is_empty() {
        if let Ok(proj) = studio.db.get_project(&target.project_id) {
            home::receive(proj.path.as_ref(), &all_att).unwrap_or_default()
        } else {
            vec![]
        }
    } else {
        vec![]
    };
    let mut rel_copied: Vec<String> = if let Ok(proj) = studio.db.get_project(&target.project_id) {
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
    for hf in handed_files {
        if !rel_copied.contains(hf) {
            rel_copied.push(hf.clone());
        }
    }

    let prompt = build_team_turn_prompt(&room, &run, &target, &members, &memories, &rel_copied, user_answer);
    let turn_idx = run.turns.len();
    let source = format!("room:{}:team:{}:turn:{turn_idx}", run.room_id, run.id);
    let task = studio.db.add_bot_task_with_source(&target.id, &source, &prompt, &copied)?;
    studio.db.update_room_team_run(
        &run.id,
        &run.current_bot_id,
        run.previous_bot_id.as_deref(),
        run.current_instruction.as_deref(),
        run.handoff_count,
        run.max_handoffs,
        &run.pair_counts,
        &run.turns,
        "running",
        None,
        None,
        Some(&task.id),
    )?;
    studio.bots.emit_global(
        studio,
        json!({
            "type": "team_run_turn_started",
            "roomId": run.room_id,
            "runId": run.id,
            "turnIndex": turn_idx,
            "botId": target.id,
            "fromBotId": run.previous_bot_id,
            "handoffCount": run.handoff_count,
        }),
    );
    supervisor::dispatch_locked(studio);
    studio.bots.changed(studio, &target.id);
    studio.bots.room_changed(studio, &run.room_id);
    Ok(())
}

/// Actualiza el estado del encargo cooperativo cuando un turno entra o sale de una solicitud de permiso.
pub(super) fn on_team_permission_changed(studio: &Studio, room_id: &str, waiting: Option<&str>) {
    let Ok(Some(run)) = studio.db.active_room_team_run(room_id) else { return };
    if run.state != "running" && run.pause_reason.as_deref() != Some("permission") {
        return;
    }
    match waiting {
        Some("permission") => {
            let _ = studio.db.update_room_team_run(
                &run.id,
                &run.current_bot_id,
                run.previous_bot_id.as_deref(),
                run.current_instruction.as_deref(),
                run.handoff_count,
                run.max_handoffs,
                &run.pair_counts,
                &run.turns,
                "paused",
                Some("permission"),
                None,
                run.active_task_id.as_deref(),
            );
            studio.bots.emit_global(
                studio,
                json!({
                    "type": "team_run_paused",
                    "roomId": room_id,
                    "runId": run.id,
                    "reason": "permission",
                }),
            );
        }
        None if run.state == "paused" && run.pause_reason.as_deref() == Some("permission") => {
            let _ = studio.db.update_room_team_run(
                &run.id,
                &run.current_bot_id,
                run.previous_bot_id.as_deref(),
                run.current_instruction.as_deref(),
                run.handoff_count,
                run.max_handoffs,
                &run.pair_counts,
                &run.turns,
                "running",
                None,
                None,
                run.active_task_id.as_deref(),
            );
            studio.bots.room_changed(studio, room_id);
        }
        _ => {}
    }
}

/// Avanza, pausa o cierra un encargo cooperativo cuando termina un turno. `false` si la tarea no es
/// de un encargo de equipo. Un error al avanzar deja el encargo fallido, no en marcha. Con `gate` tomado.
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
    decision: Option<&protocol::TeamDecision>,
) -> bool {
    settle_team_turn(
        studio,
        task,
        bot,
        final_status,
        visible_body,
        summary,
        artifacts,
        room_message_id,
        decision,
    )
    .unwrap_or_else(|err| {
        fail_team_run_of_locked(studio, task, &format!("{TURN_NOT_STARTED} {}", supervisor::reason_of(&err)));
        true
    })
}

fn pause_with_notice(
    studio: &Studio,
    run: &BotRoomTeamRun,
    turns: &[BotRoomTeamTurn],
    reason: &str,
    notice: &str,
) -> Result<()> {
    studio.db.update_room_team_run(
        &run.id,
        &run.current_bot_id,
        run.previous_bot_id.as_deref(),
        run.current_instruction.as_deref(),
        run.handoff_count,
        run.max_handoffs,
        &run.pair_counts,
        turns,
        "paused",
        Some(reason),
        Some(notice),
        None,
    )?;
    let _ = studio.db.add_bot_room_message(&run.room_id, "system", None, None, notice, &[], &[]);
    studio.bots.emit_global(
        studio,
        json!({
            "type": "team_run_paused",
            "roomId": run.room_id,
            "runId": run.id,
            "reason": reason,
            "detail": notice,
        }),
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
    decision: Option<&protocol::TeamDecision>,
) -> Result<bool> {
    let Some((room_id, run_id, turn_idx)) = team_run_of_source(&task.source) else {
        return Ok(false);
    };
    let Ok(run) = studio.db.get_room_team_run(&run_id) else {
        return Ok(true);
    };
    if !matches!(run.state.as_str(), "running" | "paused") {
        return Ok(true);
    }
    if turn_idx != run.turns.len() {
        return Ok(true);
    }

    if final_status == "cancelled" {
        studio.db.update_room_team_run(
            &run.id,
            &run.current_bot_id,
            run.previous_bot_id.as_deref(),
            run.current_instruction.as_deref(),
            run.handoff_count,
            run.max_handoffs,
            &run.pair_counts,
            &run.turns,
            "stopped",
            None,
            None,
            None,
        )?;
        studio.bots.emit_global(
            studio,
            json!({ "type": "team_run_finished", "roomId": room_id, "runId": run.id, "state": "stopped" }),
        );
        studio.bots.room_changed(studio, &room_id);
        return Ok(true);
    }

    if final_status == "failed" {
        fail_team_run_locked(studio, &room_id, &run.id, visible_body);
        return Ok(true);
    }

    // Si el bot preguntó al usuario, pausamos limpiamente conservando lo trabajado.
    if task.wait_reason.as_deref() == Some("question") {
        studio.db.update_room_team_run(
            &run.id,
            &run.current_bot_id,
            run.previous_bot_id.as_deref(),
            run.current_instruction.as_deref(),
            run.handoff_count,
            run.max_handoffs,
            &run.pair_counts,
            &run.turns,
            "paused",
            Some("question"),
            None,
            None,
        )?;
        studio.bots.emit_global(
            studio,
            json!({
                "type": "team_run_paused",
                "roomId": room_id,
                "runId": run.id,
                "reason": "question",
            }),
        );
        studio.bots.room_changed(studio, &room_id);
        return Ok(true);
    }

    let mut turns = run.turns.clone();
    let make_turn = |action: &str, to_bot_id: Option<String>| BotRoomTeamTurn {
        turn_index: turn_idx as i64,
        bot_id: bot.id.clone(),
        bot_name: bot.name.clone(),
        from_bot_id: run.previous_bot_id.clone(),
        instruction: run.current_instruction.clone(),
        action: action.to_owned(),
        to_bot_id,
        content: visible_body.to_owned(),
        summary: summary.map(str::to_owned),
        artifacts: artifacts.to_vec(),
        message_id: room_message_id.map(str::to_owned),
        completed_at: now_ms(),
    };

    if let Some(protocol::TeamDecision::Handoff { to_bot, instruction, files }) = decision {
        let room = studio.db.get_bot_room(&room_id)?;
        let mut members = Vec::new();
        for id in &room.member_ids {
            if let Ok(m) = studio.db.get_bot(id) {
                members.push(m);
            }
        }
        let Some(target) = find_member_by_name(&members, to_bot) else {
            turns.push(make_turn("paused", None));
            let notice = format!(
                "El equipo se ha pausado: {} intentó pasar la tarea a «{}», que no forma parte de esta sala. Responde para indicar cómo seguir o detén el encargo.",
                bot.name, to_bot
            );
            pause_with_notice(studio, &run, &turns, "invalid_target", &notice)?;
            return Ok(true);
        };
        if target.id == bot.id {
            turns.push(make_turn("paused", Some(bot.id.clone())));
            let notice = format!(
                "El equipo se ha pausado: {} intentó pasarse la tarea a sí mismo. Responde para continuar o detén el encargo.",
                bot.name
            );
            pause_with_notice(studio, &run, &turns, "self_handoff", &notice)?;
            return Ok(true);
        }
        if run.handoff_count >= run.max_handoffs {
            turns.push(make_turn("paused", Some(target.id.clone())));
            let notice = format!(
                "El equipo se ha pausado al alcanzar el límite de {} relevos en este encargo. Responde para continuar con más relevos o detén el encargo.",
                run.max_handoffs
            );
            pause_with_notice(studio, &run, &turns, "handoff_limit", &notice)?;
            return Ok(true);
        }
        let key = pair_key(&bot.id, &target.id);
        let exchanges = *run.pair_counts.get(&key).unwrap_or(&0);
        // 1er pase A→B: exchanges=0 (0 devoluciones); 2º B→A: exchanges=1 (1ª devolución); ...; 4º B→A: exchanges=3 (3ª devolución); 5º: pausa.
        if exchanges > MAX_PAIR_RETURNS {
            turns.push(make_turn("paused", Some(target.id.clone())));
            let notice = format!(
                "El equipo se ha pausado tras {MAX_PAIR_RETURNS} devoluciones entre {} y {} para evitar un bucle. Responde para continuar o detén el encargo.",
                bot.name, target.name
            );
            pause_with_notice(studio, &run, &turns, "pair_loop", &notice)?;
            return Ok(true);
        }

        // Copia de archivos indicados en el relevo (si ambos bots trabajan con archivos).
        let handed_files: Vec<String> = if !files.is_empty() && bot.capabilities.files && target.capabilities.files {
            if let (Some(data_dir), Ok(from_proj), Ok(to_proj)) = (
                studio.db.data_dir(),
                studio.db.get_project(&bot.project_id),
                studio.db.get_project(&target.project_id),
            ) {
                home::handoff_files(
                    &data_dir,
                    &bot.id,
                    from_proj.path.as_ref(),
                    &bot.name,
                    &target.id,
                    to_proj.path.as_ref(),
                    files,
                )
                .unwrap_or_default()
            } else {
                vec![]
            }
        } else {
            vec![]
        };

        let mut next_pairs = run.pair_counts.clone();
        next_pairs.insert(key, exchanges + 1);
        let next_handoffs = run.handoff_count + 1;
        turns.push(make_turn("handoff", Some(target.id.clone())));
        let instr_clean = instruction.trim();
        let instr_opt = (!instr_clean.is_empty()).then_some(instr_clean);
        studio.db.update_room_team_run(
            &run.id,
            &target.id,
            Some(&bot.id),
            instr_opt,
            next_handoffs,
            run.max_handoffs,
            &next_pairs,
            &turns,
            "running",
            None,
            None,
            None,
        )?;
        studio.bots.emit_global(
            studio,
            json!({
                "type": "team_run_handoff",
                "roomId": room_id,
                "runId": run.id,
                "fromBotId": bot.id,
                "toBotId": target.id,
                "handoffCount": next_handoffs,
            }),
        );
        start_team_turn_locked(studio, &run.id, None, &[], &handed_files);
        return Ok(true);
    }

    // Complete (explícito o por omisión al cerrar el turno con status "done").
    turns.push(make_turn("complete", None));
    studio.db.update_room_team_run(
        &run.id,
        &bot.id,
        run.previous_bot_id.as_deref(),
        run.current_instruction.as_deref(),
        run.handoff_count,
        run.max_handoffs,
        &run.pair_counts,
        &turns,
        "done",
        None,
        None,
        None,
    )?;
    studio.bots.emit_global(
        studio,
        json!({ "type": "team_run_finished", "roomId": room_id, "runId": run.id, "state": "done" }),
    );
    studio.bots.room_changed(studio, &room_id);
    Ok(true)
}

/// Detiene en cualquier momento el encargo cooperativo activo o en pausa de una sala.
pub async fn stop_team_run(studio: &Arc<Studio>, room_id: &str) -> Result<()> {
    let runs_to_cancel: Vec<String> = {
        let _gate = studio.bots.gate.lock();
        let Some(run) = studio.db.active_room_team_run(room_id)? else {
            return Ok(());
        };
        studio.db.update_room_team_run(
            &run.id,
            &run.current_bot_id,
            run.previous_bot_id.as_deref(),
            run.current_instruction.as_deref(),
            run.handoff_count,
            run.max_handoffs,
            &run.pair_counts,
            &run.turns,
            "stopped",
            None,
            None,
            None,
        )?;
        let mut active_runs = vec![];
        if let Some(task_id) = run.active_task_id.as_deref() {
            if let Ok(task) = studio.db.get_bot_task(task_id) {
                if let Ok(bot) = studio.db.get_bot(&task.bot_id) {
                    active_runs = supervisor::cancel_task_locked(studio, &bot, &task)?;
                }
            }
        }
        studio.bots.emit_global(
            studio,
            json!({ "type": "team_run_finished", "roomId": room_id, "runId": run.id, "state": "stopped" }),
        );
        studio.bots.room_changed(studio, room_id);
        active_runs
    };
    for run_id in runs_to_cancel {
        let _ = studio.cancel(&run_id).await;
    }
    Ok(())
}

/// Comprueba si algún bot tiene ya una tarea pendiente o en curso para esta sala.
fn room_has_pending_task(studio: &Studio, room_id: &str) -> Result<bool> {
    let room = studio.db.get_bot_room(room_id)?;
    let prefix = format!("room:{room_id}");
    for bot_id in &room.member_ids {
        for task in studio.db.list_bot_tasks(bot_id, 1)? {
            if matches!(task.state.as_str(), "queued" | "running" | "waiting")
                && (task.source == prefix || task.source.starts_with(&format!("{prefix}:")))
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

    let copied = if !ticket.attachments.is_empty() {
        if let Ok(proj) = studio.db.get_project(&target.project_id) {
            home::receive(proj.path.as_ref(), &ticket.attachments).unwrap_or_default()
        } else {
            vec![]
        }
    } else {
        vec![]
    };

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
    studio.db.add_bot_task_with_source(&target.id, &source, &prompt, &copied)?;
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
                    start_team_turn_locked(studio, &run.id, None, &[], &[]);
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
                entry_bot_id: Some(comp.id.clone()),
                dynamics: "Comparador prepara, Juez revisa sin sesgo y puede devolver fallos, Editor cierra.".into(),
                max_handoffs: 10,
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
            action: "handoff".into(),
            to_bot_id: Some(juez.id.clone()),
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
}
