//! Motor de Salas Multi-Bot (Departamentos) y Flujos por pasos (Bloque 3 + 1.0.35).
//!
//! Dos modos complementarios por Sala:
//! - **Modo libre (`free`)**: solo responden los bots mencionados (`@NombreBot` en orden, `@todos`
//!   en secuencia ordenada, o el destinatario seleccionado / último en hablar).
//! - **Flujo por pasos (`workflow`)**: encadena pasos ordenados con control estricto de visibilidad
//!   anti-sesgo por paso (`original_only`, `previous_step`, `selected_steps`, `all_so_far`),
//!   pausa limpia ante permisos o preguntas al usuario, y detención inmediata desde el hilo.
//!
//! Cada Sala puede aportar además un contexto/objetivo de departamento y carpetas compartidas que se
//! inyectan a los bots respetando siempre sus permisos y la guarda mínima de seguridad.

use anyhow::{bail, Result};
use serde_json::json;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;

use super::{commands, home, policy, supervisor};
use crate::agents::Studio;
use crate::db::bots::{
    Bot, BotRoom, BotRoomArtifact, BotRoomConfigInput, BotRoomMessage, BotRoomStepOutput,
    BotRoomWorkflowRun, BotRoomWorkflowStep, BotTask,
};
use crate::db::memory::Memory;
use crate::util::{new_id, now_ms};

pub const MIN_ROOM_MEMBERS: usize = 2;
pub const MAX_ROOM_MEMBERS: usize = 5;
pub const MAX_ROOM_FOLDERS: usize = 8;
pub const MAX_WORKFLOW_STEPS: usize = 10;
const STEP_NOT_STARTED: &str = "No se pudo continuar el flujo.";
const ROOM_WINDOW_MESSAGES: i64 = 16;
const ROOM_MEMORY_CAP: usize = 20;

pub const VISIBILITIES: [&str; 4] = ["original_only", "previous_step", "selected_steps", "all_so_far"];

#[derive(Debug, Clone)]
pub struct RoomTurnTicket {
    pub bot_id: String,
    pub attachments: Vec<String>,
}

/// Extrae `room_id` de un `bot_tasks.source` de sala (`room:<id>`, `room:<id>:delegation:<del>`
/// o `room:<id>:workflow:<run>:step:<idx>`).
pub fn room_id_of_source(source: &str) -> Option<String> {
    let rest = source.strip_prefix("room:")?;
    let id = rest.split(':').next()?;
    if id.is_empty() { None } else { Some(id.to_owned()) }
}

/// Extrae `(room_id, workflow_run_id, step_index)` de `room:<rid>:workflow:<run_id>:step:<idx>`.
pub fn workflow_of_source(source: &str) -> Option<(String, String, usize)> {
    let parts: Vec<&str> = source.split(':').collect();
    if parts.len() == 6 && parts[0] == "room" && parts[2] == "workflow" && parts[4] == "step" {
        let idx = parts[5].parse::<usize>().ok()?;
        if !parts[1].is_empty() && !parts[3].is_empty() {
            return Some((parts[1].to_owned(), parts[3].to_owned(), idx));
        }
    }
    None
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
        principals = members.iter().collect(); // Se eliminaron los principales: mejor que nadie conteste a que falle.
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

/// Cómo pedir ayuda dentro de una sala. Vacío si el bot no puede delegar.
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

/// Encargo de un compañero que trabaja en un paso del flujo. Lleva lo mismo que podía ver él —la petición
/// original y su encargo— y nada de otros pasos: preguntar no rompe el aislamiento del paso.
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
    out.push_str(&format!("\n\"{from}\" is working on one step of this request and asks for your help:\n{}\n", brief.trim()));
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
        let tag = if m.id == target.id { " (you)" } else if room.support_ids.contains(&m.id) { " (support)" } else { "" };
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

/// Selecciona las salidas visibles de pasos anteriores aplicando la regla anti-sesgo del paso actual.
pub fn visible_step_outputs<'a>(
    step: &BotRoomWorkflowStep,
    step_index: usize,
    outputs: &'a [BotRoomStepOutput],
) -> Vec<&'a BotRoomStepOutput> {
    let prior: Vec<&BotRoomStepOutput> = outputs
        .iter()
        .filter(|o| (o.step_index as usize) < step_index)
        .collect();
    match step.visibility.as_str() {
        "original_only" => vec![],
        "previous_step" => prior.into_iter().last().into_iter().collect(),
        "selected_steps" => {
            let wanted: HashSet<&str> = step.selected_step_ids.iter().map(String::as_str).collect();
            prior.into_iter().filter(|o| wanted.contains(o.step_id.as_str())).collect()
        }
        "all_so_far" => prior,
        _ => vec![],
    }
}

/// Construye el prompt estrictamente aislado para un paso del flujo de Sala.
/// Nunca inyecta mensajes de otros pasos no autorizados por `step.visibility` ni historial libre previo.
#[allow(clippy::too_many_arguments)]
pub fn build_workflow_step_prompt(
    room: &BotRoom,
    run: &BotRoomWorkflowRun,
    step_index: usize,
    target: &Bot,
    memories: &[Memory],
    copied_attachments: &[String],
    user_answer: Option<&str>,
) -> String {
    let total = run.steps.len();
    let step = &run.steps[step_index];
    let mut out = format!(
        "<duovra_room_workflow room=\"{}\" step=\"{}\" total_steps=\"{}\" visibility=\"{}\">\n",
        room.name,
        step_index + 1,
        total,
        step.visibility,
    );

    append_room_context(&mut out, room, target);

    append_memories(&mut out, memories);

    if let Some(note) = step.note.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        out.push_str(&format!("\nRole / instruction for this step:\n{note}\n"));
    }

    out.push_str("\n<original_request>\n");
    out.push_str(run.prompt.trim());
    out.push_str("\n</original_request>\n");

    let shown = visible_step_outputs(step, step_index, &run.step_outputs);
    if step.visibility == "original_only" {
        out.push_str("\nIsolation rule (blind/independent evaluation): you are intentionally working solely from the user's original request without seeing any other bot's output.\n");
    } else if !shown.is_empty() {
        out.push_str("\nContext from authorized previous workflow step(s):\n");
        for item in shown {
            let snippet: String = item.content.trim().chars().take(4_000).collect();
            out.push_str(&format!(
                "\n--- Step {} · {} ---\n{}\n",
                item.step_index + 1,
                item.bot_name,
                snippet
            ));
        }
    }

    if !copied_attachments.is_empty() {
        out.push_str("\nFiles attached for this request (in your work folder):\n");
        for path in copied_attachments {
            out.push_str(&format!("- {path}\n"));
        }
    }

    if let Some(answer) = user_answer.map(str::trim).filter(|s| !s.is_empty()) {
        out.push_str(&format!(
            "\nThe user replied to your question to unblock this step:\n{answer}\n\nContinue and complete your step now.\n"
        ));
    }

    out.push_str(&format!(
        "\nRespond as \"{}\" completing Step {} of {}. Focus on delivering your step cleanly so the next one can proceed. {} If you genuinely need missing user input, ask clearly and close with status \"blocked\".\n</duovra_room_workflow>",
        target.name,
        step_index + 1,
        total,
        ask_teammates_rule(room, target)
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
        description: String::new(),
        folders: vec![],
        mode: "free".to_owned(),
        workflow: vec![],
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

/// Nombre, roles, modo y pasos de una sala. No mira si los bots existen ni sus carpetas.
pub fn clean_room_config(mut input: BotRoomConfigInput) -> Result<BotRoomConfigInput> {
    (input.name, input.member_ids) = clean_room(&input.name, &input.member_ids)?;
    let mut seen = HashSet::new();
    input.support_ids.retain(|id| input.member_ids.contains(id) && seen.insert(id.clone()));
    if input.support_ids.len() == input.member_ids.len() {
        bail!("Una sala necesita al menos un bot principal.");
    }
    input.description = input.description.trim().chars().take(2_000).collect();
    if !matches!(input.mode.as_str(), "free" | "workflow") {
        bail!("Modo de sala no admitido.");
    }
    if input.workflow.len() > MAX_WORKFLOW_STEPS {
        bail!("Un flujo de sala admite hasta {MAX_WORKFLOW_STEPS} pasos.");
    }
    let member_set: HashSet<&str> = input.member_ids.iter().map(String::as_str).collect();
    let mut prior_ids: Vec<String> = Vec::with_capacity(input.workflow.len());
    let mut seen_ids: HashSet<String> = HashSet::new();
    for step in &mut input.workflow {
        if !member_set.contains(step.bot_id.as_str()) {
            bail!("Todos los pasos del flujo deben asignarse a bots de esta sala.");
        }
        if input.support_ids.contains(&step.bot_id) {
            bail!("Un bot de apoyo no tiene pasos propios. Hazlo principal o quita sus pasos del flujo.");
        }
        if !VISIBILITIES.contains(&step.visibility.as_str()) {
            bail!("Regla de visibilidad del paso no admitida.");
        }
        let clean_id: String = step.id.trim().chars().take(64).collect();
        step.id = if clean_id.is_empty() || !seen_ids.insert(clean_id.clone()) {
            let generated = new_id();
            seen_ids.insert(generated.clone());
            generated
        } else {
            clean_id
        };
        step.note = step
            .note
            .as_deref()
            .map(|n| n.trim().chars().take(400).collect::<String>())
            .filter(|n| !n.is_empty());
        if step.visibility == "selected_steps" {
            step.selected_step_ids.retain(|id| prior_ids.iter().any(|prev| prev == id));
            let mut dedup = HashSet::new();
            step.selected_step_ids.retain(|id| dedup.insert(id.clone()));
        } else {
            step.selected_step_ids.clear();
        }
        prior_ids.push(step.id.clone());
    }
    Ok(input)
}

pub fn send_message(
    studio: &Arc<Studio>,
    room_id: &str,
    text: &str,
    attachments: &[String],
    recipient_bot_id: Option<&str>,
    run_workflow: Option<bool>,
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

    // Si hay un flujo en pausa esperando una respuesta del usuario, este mensaje lo reanuda sin perder pasos previos.
    if let Some(active_wf) = studio.db.active_room_workflow_run(room_id)? {
        if active_wf.state == "paused" && active_wf.pause_reason.as_deref() == Some("question") {
            let content = if text.is_empty() {
                format!("Adjuntó {} archivo(s).", attachments.len())
            } else {
                text.to_owned()
            };
            let msg = studio.db.add_bot_room_message(room_id, "user", None, None, &content, &[], &[])?;
            start_workflow_step_locked(studio, &active_wf.id, Some(&content), attachments);
            studio.bots.room_changed(studio, room_id);
            return Ok(msg);
        }
        bail!("Ya hay un flujo en marcha en esta sala. Detenlo o espera a que termine.");
    }

    let should_run_workflow = match run_workflow {
        Some(true) => true,
        Some(false) => false,
        None => room.mode == "workflow" && !room.workflow.is_empty(),
    };

    if should_run_workflow {
        if room.workflow.is_empty() {
            bail!("Añade al menos un paso al flujo de esta sala.");
        }
        let content = if text.is_empty() {
            format!("Adjuntó {} archivo(s).", attachments.len())
        } else {
            text.to_owned()
        };
        let msg = studio
            .db
            .add_bot_room_message(room_id, "user", None, None, &content, &["workflow".to_owned()], &[])?;
        let wf = studio.db.create_room_workflow_run(room_id, &content, attachments, &room.workflow)?;
        for step in &wf.steps {
            supervisor::close_failed(studio, &step.bot_id)?;
        }
        studio.bots.emit_global(
            studio,
            json!({
                "type": "workflow_started",
                "roomId": room_id,
                "runId": wf.id,
                "totalSteps": wf.steps.len(),
                "stepIndex": 0,
                "botId": wf.steps[0].bot_id,
            }),
        );
        start_workflow_step_locked(studio, &wf.id, None, &[]);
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

    // Escribirle a un bot es pasar página de su último error.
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

/// Da por fallido un flujo abierto y lo dice en la sala: nunca se queda en marcha sin nadie trabajando.
fn fail_workflow_locked(studio: &Studio, room_id: &str, run_id: &str, error: &str) {
    if studio.db.fail_room_workflow_run(run_id, error).unwrap_or(false) {
        studio.bots.emit_global(
            studio,
            json!({ "type": "workflow_finished", "roomId": room_id, "runId": run_id, "state": "failed" }),
        );
    }
    studio.bots.room_changed(studio, room_id);
}

/// Como `fail_workflow_locked`, para el flujo cuyo paso actual es esta tarea.
pub(super) fn fail_workflow_of_locked(studio: &Studio, task: &BotTask, error: &str) {
    let Some((room_id, run_id, step)) = workflow_of_source(&task.source) else { return };
    if studio.db.get_room_workflow_run(&run_id).is_ok_and(|wf| wf.current_step_index as usize == step) {
        fail_workflow_locked(studio, &room_id, &run_id, error);
    }
}

/// Reintentar el paso en el que se paró un flujo lo retoma: al terminar sigue con los demás. Con `gate` tomado.
pub(super) fn reopen_workflow_locked(studio: &Studio, task: &BotTask) -> Result<()> {
    let Some((room_id, run_id, step)) = workflow_of_source(&task.source) else { return Ok(()) };
    let wf = studio.db.get_room_workflow_run(&run_id)?;
    let interrupted = wf.state == "failed" || (wf.state == "stopped" && wf.pause_reason.as_deref() == Some("interrupted"));
    if interrupted && wf.current_step_index as usize == step && studio.db.active_room_workflow_run(&room_id)?.is_none() {
        studio.db.update_room_workflow_run(&wf.id, wf.current_step_index, &wf.step_outputs, "running", None, Some(&task.id))?;
        studio.bots.room_changed(studio, &room_id);
    }
    Ok(())
}

/// Empieza el paso actual de un flujo. Si no se puede, el flujo falla con el motivo. Con `gate` tomado.
fn start_workflow_step_locked(studio: &Arc<Studio>, run_id: &str, user_answer: Option<&str>, extra_attachments: &[String]) {
    if let Err(err) = dispatch_workflow_step_locked(studio, run_id, user_answer, extra_attachments) {
        let error = format!("{STEP_NOT_STARTED} {}", supervisor::reason_of(&err));
        if let Ok(wf) = studio.db.get_room_workflow_run(run_id) {
            fail_workflow_locked(studio, &wf.room_id, run_id, &error);
        }
    }
}

/// Despacha el paso actual (`current_step_index`) de un flujo de sala. Llamar con `gate` tomado.
fn dispatch_workflow_step_locked(
    studio: &Arc<Studio>,
    run_id: &str,
    user_answer: Option<&str>,
    extra_attachments: &[String],
) -> Result<()> {
    let wf = studio.db.get_room_workflow_run(run_id)?;
    let idx = wf.current_step_index as usize;
    let Some(step) = wf.steps.get(idx) else {
        studio.db.update_room_workflow_run(&wf.id, wf.current_step_index, &wf.step_outputs, "done", None, None)?;
        return Ok(());
    };
    if supervisor::global_paused(studio) {
        studio.db.update_room_workflow_run(&wf.id, wf.current_step_index, &wf.step_outputs, "paused", Some("paused"), None)?;
        studio.bots.emit_global(
            studio,
            json!({ "type": "workflow_paused", "roomId": wf.room_id, "runId": wf.id, "stepIndex": idx, "reason": "paused" }),
        );
        return Ok(());
    }
    let room = studio.db.get_bot_room(&wf.room_id)?;
    let target = studio.db.get_bot(&step.bot_id)?;
    supervisor::close_failed(studio, &target.id)?;

    // Al empezar un paso nuevo del flujo, limpiamos la sesión nativa de la conversación de sala de este bot
    // para garantizar el aislamiento anti-sesgo (no hereda turnos anteriores fuera de `step.visibility`).
    if user_answer.is_none() {
        let conv_id = studio.db.ensure_bot_room_conversation(&wf.room_id, &target)?;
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
        wf.attachments.clone()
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

    let prompt = build_workflow_step_prompt(&room, &wf, idx, &target, &memories, &rel_copied, user_answer);
    let source = format!("room:{}:workflow:{}:step:{idx}", wf.room_id, wf.id);
    let task = studio.db.add_bot_task_with_source(&target.id, &source, &prompt, &copied)?;
    studio.db.update_room_workflow_run(&wf.id, wf.current_step_index, &wf.step_outputs, "running", None, Some(&task.id))?;
    studio.bots.emit_global(
        studio,
        json!({
            "type": "workflow_step_started",
            "roomId": wf.room_id,
            "runId": wf.id,
            "stepIndex": idx,
            "totalSteps": wf.steps.len(),
            "botId": target.id,
            "visibility": step.visibility,
        }),
    );
    supervisor::dispatch_locked(studio);
    studio.bots.changed(studio, &target.id);
    studio.bots.room_changed(studio, &wf.room_id);
    Ok(())
}

/// Actualiza el estado del flujo cuando un paso entra o sale de una solicitud de permiso.
pub(super) fn on_workflow_permission_changed(studio: &Studio, room_id: &str, waiting: Option<&str>) {
    let Ok(Some(wf)) = studio.db.active_room_workflow_run(room_id) else { return };
    if wf.state != "running" && wf.pause_reason.as_deref() != Some("permission") {
        return;
    }
    match waiting {
        Some("permission") => {
            let _ = studio.db.update_room_workflow_run(
                &wf.id,
                wf.current_step_index,
                &wf.step_outputs,
                "paused",
                Some("permission"),
                wf.active_task_id.as_deref(),
            );
            studio.bots.emit_global(
                studio,
                json!({
                    "type": "workflow_paused",
                    "roomId": room_id,
                    "runId": wf.id,
                    "stepIndex": wf.current_step_index,
                    "reason": "permission",
                }),
            );
        }
        None if wf.state == "paused" && wf.pause_reason.as_deref() == Some("permission") => {
            let _ = studio.db.update_room_workflow_run(
                &wf.id,
                wf.current_step_index,
                &wf.step_outputs,
                "running",
                None,
                wf.active_task_id.as_deref(),
            );
            studio.bots.room_changed(studio, room_id);
        }
        _ => {}
    }
}

/// Avanza, pausa o cierra un flujo cuando termina la tarea de un paso. `false` si la tarea no es de un
/// flujo. Un error al avanzar deja el flujo fallido, no en marcha. Llamar con `gate` tomado.
#[allow(clippy::too_many_arguments)]
pub(super) fn on_workflow_step_settled_locked(
    studio: &Arc<Studio>,
    task: &BotTask,
    bot: &Bot,
    final_status: &str,
    visible_body: &str,
    summary: Option<&str>,
    artifacts: &[BotRoomArtifact],
    room_message_id: Option<&str>,
) -> bool {
    settle_workflow_step(studio, task, bot, final_status, visible_body, summary, artifacts, room_message_id).unwrap_or_else(|err| {
        fail_workflow_of_locked(studio, task, &format!("{STEP_NOT_STARTED} {}", supervisor::reason_of(&err)));
        true
    })
}

#[allow(clippy::too_many_arguments)]
fn settle_workflow_step(
    studio: &Arc<Studio>,
    task: &BotTask,
    bot: &Bot,
    final_status: &str,
    visible_body: &str,
    summary: Option<&str>,
    artifacts: &[BotRoomArtifact],
    room_message_id: Option<&str>,
) -> Result<bool> {
    let Some((room_id, run_id, step_idx)) = workflow_of_source(&task.source) else {
        return Ok(false);
    };
    let Ok(wf) = studio.db.get_room_workflow_run(&run_id) else {
        return Ok(true);
    };
    if !matches!(wf.state.as_str(), "running" | "paused") {
        return Ok(true);
    }
    if step_idx != wf.current_step_index as usize {
        return Ok(true);
    }

    if final_status == "cancelled" {
        studio.db.update_room_workflow_run(&wf.id, wf.current_step_index, &wf.step_outputs, "stopped", None, None)?;
        studio.bots.emit_global(
            studio,
            json!({ "type": "workflow_finished", "roomId": room_id, "runId": wf.id, "state": "stopped" }),
        );
        studio.bots.room_changed(studio, &room_id);
        return Ok(true);
    }

    if final_status == "failed" {
        fail_workflow_locked(studio, &room_id, &wf.id, visible_body);
        return Ok(true);
    }

    // Si el bot preguntó al usuario, pausamos el flujo limpiamente conservando los pasos ya completados.
    if task.wait_reason.as_deref() == Some("question") {
        studio.db.update_room_workflow_run(&wf.id, wf.current_step_index, &wf.step_outputs, "paused", Some("question"), None)?;
        studio.bots.emit_global(
            studio,
            json!({
                "type": "workflow_paused",
                "roomId": room_id,
                "runId": wf.id,
                "stepIndex": step_idx,
                "reason": "question",
            }),
        );
        studio.bots.room_changed(studio, &room_id);
        return Ok(true);
    }

    // Paso completado: guardamos su salida y pasamos al siguiente o cerramos el flujo.
    let mut outputs = wf.step_outputs.clone();
    let step_id = wf.steps.get(step_idx).map(|s| s.id.clone()).unwrap_or_default();
    outputs.push(BotRoomStepOutput {
        step_id,
        step_index: step_idx as i64,
        bot_id: bot.id.clone(),
        bot_name: bot.name.clone(),
        content: visible_body.to_owned(),
        summary: summary.map(str::to_owned),
        artifacts: artifacts.to_vec(),
        message_id: room_message_id.map(str::to_owned),
        completed_at: now_ms(),
    });

    studio.bots.emit_global(
        studio,
        json!({
            "type": "workflow_step_finished",
            "roomId": room_id,
            "runId": wf.id,
            "stepIndex": step_idx,
            "totalSteps": wf.steps.len(),
            "botId": bot.id,
        }),
    );

    let next_idx = step_idx + 1;
    if next_idx < wf.steps.len() {
        studio.db.update_room_workflow_run(&wf.id, next_idx as i64, &outputs, "running", None, None)?;
        start_workflow_step_locked(studio, &wf.id, None, &[]);
    } else {
        studio.db.update_room_workflow_run(&wf.id, wf.steps.len() as i64, &outputs, "done", None, None)?;
        studio.bots.emit_global(
            studio,
            json!({ "type": "workflow_finished", "roomId": room_id, "runId": wf.id, "state": "done" }),
        );
        studio.bots.room_changed(studio, &room_id);
    }
    Ok(true)
}

/// Detiene en cualquier momento el flujo activo o en pausa de una sala.
pub async fn stop_workflow(studio: &Arc<Studio>, room_id: &str) -> Result<()> {
    let runs_to_cancel: Vec<String> = {
        let _gate = studio.bots.gate.lock();
        let Some(wf) = studio.db.active_room_workflow_run(room_id)? else {
            return Ok(());
        };
        studio.db.update_room_workflow_run(&wf.id, wf.current_step_index, &wf.step_outputs, "stopped", None, None)?;
        let mut active_runs = vec![];
        if let Some(task_id) = wf.active_task_id.as_deref() {
            if let Ok(task) = studio.db.get_bot_task(task_id) {
                if let Ok(bot) = studio.db.get_bot(&task.bot_id) {
                    active_runs = supervisor::cancel_task_locked(studio, &bot, &task)?;
                }
            }
        }
        studio.bots.emit_global(
            studio,
            json!({ "type": "workflow_finished", "roomId": room_id, "runId": wf.id, "state": "stopped" }),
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
/// Una que acabó en error no cuenta: se reintenta desde el hilo del bot y los demás siguen.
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

/// Despacha el siguiente bot en la cola secuencial de la sala. Llamar con `gate` tomado.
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

/// Reanuda todas las colas de salas y flujos pausados por pausa global. Con `gate` tomado.
pub(super) fn advance_all_rooms_locked(studio: &Arc<Studio>) {
    let room_ids: Vec<String> = studio.bots.room_queues.lock().keys().cloned().collect();
    for room_id in room_ids {
        let _ = advance_room_queue_locked(studio, &room_id);
    }
    if let Ok(rooms) = studio.db.list_bot_rooms() {
        for room in rooms {
            if let Ok(Some(wf)) = studio.db.active_room_workflow_run(&room.id) {
                if wf.state == "paused" && wf.pause_reason.as_deref() == Some("paused") {
                    start_workflow_step_locked(studio, &wf.id, None, &[]);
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

        // 1) Mención simple (incluso sin tilde).
        let (targets, mentions) = resolve_targets("Oye @Lia revisa esto", &members, &[], Some("b2"), None);
        assert_eq!(targets, vec!["b1"]);
        assert_eq!(mentions, vec!["b1"]);

        // 2) Múltiples menciones: respeta orden exacto y deduplica.
        let (targets, _) = resolve_targets("@Nilo prepara el índice y luego @Lía @Nilo revísalo", &members, &[], None, None);
        assert_eq!(targets, vec!["b2", "b1"]);

        // 3) @todos encola a todos los miembros en secuencia ordenada.
        let (targets, mentions) = resolve_targets("@todos dadme vuestro punto de vista", &members, &[], None, None);
        assert_eq!(targets, vec!["b1", "b2", "b3"]);
        assert_eq!(mentions, vec!["todos"]);

        // 4) Sin mención: usa destinatario seleccionado, luego último en hablar, luego primero.
        let (targets, mentions) = resolve_targets("¿Cómo lo veis?", &members, &[], Some("b2"), Some("b1"));
        assert_eq!(targets, vec!["b2"]);
        assert!(mentions.is_empty());

        let (targets, _) = resolve_targets("Seguimos", &members, &[], None, Some("b2"));
        assert_eq!(targets, vec!["b2"]);

        let (targets, _) = resolve_targets("Primer mensaje", &members, &[], None, None);
        assert_eq!(targets, vec!["b1"]);

        // 5) Los de apoyo no hablan por `@todos` ni por omisión, aunque fueran los últimos; nombrados o elegidos, sí.
        let support = ["b1".to_owned()];
        let who = |text: &str, chosen, last| resolve_targets(text, &members, &support, chosen, last).0;
        assert_eq!(who("@todos ¿qué opináis?", None, None), ["b2", "b3"]);
        assert_eq!(who("Seguimos", None, Some("b1")), ["b2"]);
        assert_eq!(who("@Lía compruébalo", None, None), ["b1"]);
        assert_eq!(who("compruébalo", Some("b1"), None), ["b1"]);
    }

    #[test]
    fn room_id_of_source_extrae_correctamente_salas_delegaciones_y_flujos() {
        assert_eq!(room_id_of_source("room:r1").as_deref(), Some("r1"));
        assert_eq!(room_id_of_source("room:r1:delegation:d9").as_deref(), Some("r1"));
        assert_eq!(room_id_of_source("room:r1:workflow:wf1:step:2").as_deref(), Some("r1"));
        assert_eq!(
            workflow_of_source("room:r1:workflow:wf1:step:2"),
            Some(("r1".into(), "wf1".into(), 2))
        );
        assert_eq!(workflow_of_source("room:r1"), None);
        assert_eq!(room_id_of_source("user"), None);
        assert_eq!(room_id_of_source("delegation:d9"), None);
    }

    #[test]
    fn aislamiento_anti_sesgo_en_pasos_del_flujo() {
        let db = Db::open_memory().unwrap();
        let lia = make_bot(&db, "b1", "Lía");
        let nilo = make_bot(&db, "b2", "Nilo");
        let uma = make_bot(&db, "b3", "Uma");

        let steps = vec![
            BotRoomWorkflowStep { id: "s1".into(), bot_id: lia.id.clone(), visibility: "original_only".into(), selected_step_ids: vec![], note: None },
            BotRoomWorkflowStep { id: "s2".into(), bot_id: nilo.id.clone(), visibility: "original_only".into(), selected_step_ids: vec![], note: None },
            BotRoomWorkflowStep { id: "s3".into(), bot_id: uma.id.clone(), visibility: "previous_step".into(), selected_step_ids: vec![], note: None },
            BotRoomWorkflowStep { id: "s4".into(), bot_id: lia.id.clone(), visibility: "selected_steps".into(), selected_step_ids: vec!["s1".into()], note: None },
            BotRoomWorkflowStep { id: "s5".into(), bot_id: nilo.id.clone(), visibility: "all_so_far".into(), selected_step_ids: vec![], note: None },
        ];
        let room = db.create_bot_room_with_config(&BotRoomConfigInput {
            name: "Comité".into(),
            member_ids: vec![lia.id.clone(), nilo.id.clone(), uma.id.clone()],
            support_ids: vec![],
            description: "Evaluar propuestas con rigor.".into(),
            folders: vec![BotFolder { path: "C:/proyecto/docs".into(), access: "read".into() }],
            mode: "workflow".into(),
            workflow: steps.clone(),
        }).unwrap();
        let mut run = db.create_room_workflow_run(&room.id, "Analiza la arquitectura nueva", &[], &steps).unwrap();
        run.step_outputs = vec![
            BotRoomStepOutput { step_id: "s1".into(), step_index: 0, bot_id: lia.id.clone(), bot_name: "Lía".into(), content: "SECRETO_PASO_1".into(), summary: None, artifacts: vec![], message_id: None, completed_at: 1 },
            BotRoomStepOutput { step_id: "s2".into(), step_index: 1, bot_id: nilo.id.clone(), bot_name: "Nilo".into(), content: "SECRETO_PASO_2".into(), summary: None, artifacts: vec![], message_id: None, completed_at: 2 },
            BotRoomStepOutput { step_id: "s3".into(), step_index: 2, bot_id: uma.id.clone(), bot_name: "Uma".into(), content: "SECRETO_PASO_3".into(), summary: None, artifacts: vec![], message_id: None, completed_at: 3 },
        ];

        // Paso 2 (original_only): NO debe ver SECRETO_PASO_1, pero sí el encargo y el contexto de sala.
        let p2 = build_workflow_step_prompt(&room, &run, 1, &nilo, &[], &[], None);
        assert!(p2.contains("Analiza la arquitectura nueva"));
        assert!(p2.contains("Evaluar propuestas con rigor."));
        assert!(p2.contains("C:/proyecto/docs"));
        assert!(!p2.contains("SECRETO_PASO_1"), "original_only no debe filtrar salidas previas");

        // Paso 3 (previous_step): ve SOLO paso 2, nunca paso 1.
        let p3 = build_workflow_step_prompt(&room, &run, 2, &uma, &[], &[], None);
        assert!(p3.contains("SECRETO_PASO_2"));
        assert!(!p3.contains("SECRETO_PASO_1"));

        // Paso 4 (selected_steps: [s1]): ve SOLO paso 1, nunca paso 2 ni 3.
        let p4 = build_workflow_step_prompt(&room, &run, 3, &lia, &[], &[], None);
        assert!(p4.contains("SECRETO_PASO_1"));
        assert!(!p4.contains("SECRETO_PASO_2"));
        assert!(!p4.contains("SECRETO_PASO_3"));

        // Paso 5 (all_so_far): ve pasos 1, 2 y 3.
        let p5 = build_workflow_step_prompt(&room, &run, 4, &nilo, &[], &[], None);
        assert!(p5.contains("SECRETO_PASO_1") && p5.contains("SECRETO_PASO_2") && p5.contains("SECRETO_PASO_3"));
    }
}
