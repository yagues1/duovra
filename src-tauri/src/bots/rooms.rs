//! Motor de Salas Multi-Bot (Bloque 3).
//!
//! Enruta mensajes sin quemar cuota: solo responden los bots mencionados (`@NombreBot` en orden,
//! `@todos` en secuencia ordenada, o el destinatario seleccionado / último en hablar). Cada bot
//! recibe solo la ventana reciente de la sala más su propio SOUL y MEMORIA, nunca su chat 1-a-1.

use anyhow::{bail, Result};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;

use super::{home, supervisor};
use crate::agents::Studio;
use crate::db::bots::{Bot, BotRoom, BotRoomMessage};
use crate::db::memory::Memory;

pub const MIN_ROOM_MEMBERS: usize = 2;
pub const MAX_ROOM_MEMBERS: usize = 5;
const ROOM_WINDOW_MESSAGES: i64 = 16;
const ROOM_MEMORY_CAP: usize = 20;

#[derive(Debug, Clone)]
pub struct RoomTurnTicket {
    pub bot_id: String,
    pub attachments: Vec<String>,
}

/// Extrae `room_id` de un `bot_tasks.source` de sala (`room:<id>` o `room:<id>:delegation:<del>`).
pub fn room_id_of_source(source: &str) -> Option<String> {
    let rest = source.strip_prefix("room:")?;
    let id = rest.split(':').next()?;
    if id.is_empty() { None } else { Some(id.to_owned()) }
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

/// Resuelve qué bots deben responder a un mensaje en sala, en orden y sin disparar todos a la vez.
/// Devuelve `(target_bot_ids, explicit_mentions_found)`.
pub fn resolve_targets(
    text: &str,
    members: &[Bot],
    selected_bot_id: Option<&str>,
    last_speaker_bot_id: Option<&str>,
) -> (Vec<String>, Vec<String>) {
    if members.is_empty() {
        return (vec![], vec![]);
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
                    let active: Vec<String> = members.iter().filter(|b| b.state == "active").map(|b| b.id.clone()).collect();
                    let chosen = if active.is_empty() {
                        members.iter().map(|b| b.id.clone()).collect()
                    } else {
                        active
                    };
                    return (chosen, vec!["todos".to_owned()]);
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

    // Sin mención explícita: destinatario elegido -> último bot que habló -> primer miembro.
    let is_member = |id: &str| members.iter().any(|b| b.id == id);
    if let Some(sel) = selected_bot_id.filter(|id| is_member(id)) {
        return (vec![sel.to_owned()], vec![]);
    }
    if let Some(last) = last_speaker_bot_id.filter(|id| is_member(id)) {
        return (vec![last.to_owned()], vec![]);
    }
    (vec![members[0].id.clone()], vec![])
}

/// Construye el prompt aislado de sala: ventana reciente de la sala + memoria propia del bot.
/// Nunca mezcla mensajes de chats privados 1-a-1.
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
        let tag = if m.id == target.id { " (you)" } else { "" };
        let role = if m.role.trim().is_empty() { "" } else { m.role.trim() };
        if role.is_empty() {
            out.push_str(&format!("- {}{tag}\n", m.name));
        } else {
            out.push_str(&format!("- {}{tag}: {role}\n", m.name));
        }
    }

    let own_mems: Vec<&Memory> = memories.iter().filter(|m| !m.archived).take(ROOM_MEMORY_CAP).collect();
    if !own_mems.is_empty() {
        out.push_str("\nYour personal memories (private to you):\n");
        for m in own_mems {
            out.push_str(&format!("- {}\n", m.content.trim()));
        }
    }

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
        "\nRespond naturally as \"{}\" directly to the latest room message. Stay concise and collaborative. If another room member is better suited for a follow-up subtask and you have delegation enabled, you may use the optional \"delegate\" field in duovra-bot.\n</duovra_room>",
        target.name
    ));
    out
}

pub fn validate_room(studio: &Studio, name: &str, member_ids: &[String]) -> Result<(String, Vec<String>)> {
    let clean_name: String = name.trim().chars().take(60).collect();
    if clean_name.is_empty() {
        bail!("Ponle un nombre a la sala.");
    }
    let mut unique = Vec::new();
    let mut seen = HashSet::new();
    for id in member_ids {
        if seen.insert(id.clone()) {
            let _ = studio.db.get_bot(id)?;
            unique.push(id.clone());
        }
    }
    if unique.len() < MIN_ROOM_MEMBERS || unique.len() > MAX_ROOM_MEMBERS {
        bail!("Una sala necesita entre {MIN_ROOM_MEMBERS} y {MAX_ROOM_MEMBERS} bots.");
    }
    Ok((clean_name, unique))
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
    let mut members = Vec::new();
    for id in &room.member_ids {
        if let Ok(bot) = studio.db.get_bot(id) {
            members.push(bot);
        }
    }
    if members.is_empty() {
        bail!("La sala no tiene bots disponibles.");
    }

    let recent = studio.db.list_bot_room_messages(room_id, ROOM_WINDOW_MESSAGES)?;
    let last_speaker = recent.iter().rev().find(|m| m.sender_kind == "bot").and_then(|m| m.bot_id.as_deref());
    let (targets, mentions) = resolve_targets(text, &members, recipient_bot_id, last_speaker);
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

/// Comprueba si algún bot tiene ya una tarea pendiente o en curso para esta sala.
fn room_has_pending_task(studio: &Studio, room_id: &str) -> Result<bool> {
    let room = studio.db.get_bot_room(room_id)?;
    let prefix = format!("room:{room_id}");
    for bot_id in &room.member_ids {
        for task in studio.db.list_bot_tasks(bot_id, 1)? {
            if matches!(task.state.as_str(), "queued" | "running" | "waiting" | "review")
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
    if target.state != "active" {
        return advance_room_queue_locked(studio, room_id);
    }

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

/// Reanuda todas las colas de salas pendientes (p. ej. al desactivar la pausa global). Con `gate` tomado.
pub(super) fn advance_all_rooms_locked(studio: &Arc<Studio>) {
    let room_ids: Vec<String> = studio.bots.room_queues.lock().keys().cloned().collect();
    for room_id in room_ids {
        let _ = advance_room_queue_locked(studio, &room_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::bots::tests::input;
    use crate::db::Db;

    fn make_bot(db: &Db, id: &str, name: &str, state: &str) -> Bot {
        let b = db.create_bot(id, &format!("C:/bots/{id}/work"), &input(name)).unwrap();
        if state != "active" {
            db.set_bot_state(id, state).unwrap();
            return db.get_bot(id).unwrap();
        }
        b
    }

    #[test]
    fn enrutado_de_salas_respeta_menciones_orden_todos_y_destinatario_por_defecto() {
        let db = Db::open_memory().unwrap();
        let lia = make_bot(&db, "b1", "Lía", "active");
        let nilo = make_bot(&db, "b2", "Nilo", "active");
        let uma = make_bot(&db, "b3", "Uma", "paused");
        let members = vec![lia, nilo, uma];

        // 1) Mención simple (incluso sin tilde).
        let (targets, mentions) = resolve_targets("Oye @Lia revisa esto", &members, Some("b2"), None);
        assert_eq!(targets, vec!["b1"]);
        assert_eq!(mentions, vec!["b1"]);

        // 2) Múltiples menciones: respeta orden exacto y deduplica.
        let (targets, _) = resolve_targets("@Nilo prepara el índice y luego @Lía @Nilo revísalo", &members, None, None);
        assert_eq!(targets, vec!["b2", "b1"]);

        // 3) @todos encola solo miembros activos en secuencia ordenada (excluye pausados).
        let (targets, mentions) = resolve_targets("@todos dadme vuestro punto de vista", &members, None, None);
        assert_eq!(targets, vec!["b1", "b2"]);
        assert_eq!(mentions, vec!["todos"]);

        // 4) Sin mención: usa destinatario seleccionado, luego último en hablar, luego primero.
        let (targets, mentions) = resolve_targets("¿Cómo lo veis?", &members, Some("b2"), Some("b1"));
        assert_eq!(targets, vec!["b2"]);
        assert!(mentions.is_empty());

        let (targets, _) = resolve_targets("Seguimos", &members, None, Some("b2"));
        assert_eq!(targets, vec!["b2"]);

        let (targets, _) = resolve_targets("Primer mensaje", &members, None, None);
        assert_eq!(targets, vec!["b1"]);
    }

    #[test]
    fn room_id_of_source_extrae_correctamente_salas_y_delegaciones_de_sala() {
        assert_eq!(room_id_of_source("room:r1").as_deref(), Some("r1"));
        assert_eq!(room_id_of_source("room:r1:delegation:d9").as_deref(), Some("r1"));
        assert_eq!(room_id_of_source("user"), None);
        assert_eq!(room_id_of_source("delegation:d9"), None);
    }
}
