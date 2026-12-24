//! Líder fijo de cada sala en modo Equipo (`hub-and-spoke`).
//!
//! El Líder no es un bot de la lista: es la conversación oculta de la sala (`bot_team_drafts`, la misma que
//! usaba el asistente de equipos), sin herramientas ni carpetas. Con él se habla en el hilo de la sala. En
//! cada turno decide una sola cosa con un bloque `duovra-leader`: contestar (`reply`), proponer cambios en
//! el equipo (`propose_team`), encargar trabajo a un miembro (`dispatch`) o entregar el resultado final
//! (`complete`). Los miembros siempre le devuelven su resultado; el motor de salas (`rooms`) hace el resto.

use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

use super::{commands, home, policy, protocol, rooms, settings, supervisor};
use crate::agents::{Permissions, SendRequest, Studio};
use crate::db::bots::{Bot, BotModel, BotRoom, BotRoomTeamRun, NEW_TEAM};

pub const FENCE: &str = "```duovra-leader";
/// Quién tiene el turno en `bot_room_team_runs.current_bot_id` cuando le toca al Líder.
pub const LEADER: &str = "leader";
/// Encargos al mismo miembro dentro de una misma petición antes de pausar.
pub const MAX_BOT_ATTEMPTS: i64 = 3;
/// Carpeta de trabajo vacía que comparten las conversaciones del Líder.
pub(super) const WORK: &str = "asistente";
pub const MAX_INSTRUCTION: usize = protocol::MAX_DELEGATION_BRIEF_CHARS;
pub const MAX_CONTEXT: usize = 16_000;
const MAX_SOUL: usize = protocol::MAX_SOUL_INSTRUCTIONS_CHARS;
const REDACTED: &str = "[secreto redactado]";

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
    /// Quiso encargar trabajo, pero no se entiende a quién o qué.
    Malformed,
}

impl LeaderDecision {
    pub fn key(&self) -> &'static str {
        match self {
            LeaderDecision::Reply => "reply",
            LeaderDecision::ProposeTeam => "propose_team",
            LeaderDecision::Dispatch { .. } => "dispatch",
            LeaderDecision::Complete => "complete",
            LeaderDecision::Malformed => "paused",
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

fn is_secret_field(word: &str) -> bool {
    let name = word.trim_start_matches('-').replace(['-', '.'], "_");
    matches!(
        name.as_str(),
        "password"
            | "passwd"
            | "pwd"
            | "secret"
            | "api_key"
            | "apikey"
            | "client_secret"
            | "private_key"
            | "access_token"
            | "refresh_token"
            | "auth_token"
            | "id_token"
            | "session_token"
            | "api_token"
            | "secret_key"
            | "access_key"
            | "authorization"
            | "bearer"
    ) || name.ends_with("_password")
        || name.ends_with("_passwd")
        || name.ends_with("_secret")
        || name.ends_with("_api_key")
        || name.ends_with("_apikey")
        || name.ends_with("_access_token")
        || name.ends_with("_refresh_token")
        || name.ends_with("_auth_token")
        || name.ends_with("_private_key")
        || name.ends_with("_secret_key")
        || name.ends_with("_access_key")
}

fn is_known_secret_token(word: &str) -> bool {
    let lower = word.to_ascii_lowercase();
    if (lower.starts_with("sk-") && word.len() >= 20)
        || ((lower.starts_with("ghp_")
            || lower.starts_with("gho_")
            || lower.starts_with("ghu_")
            || lower.starts_with("ghs_")
            || lower.starts_with("ghr_")
            || lower.starts_with("github_pat_")
            || lower.starts_with("glpat-")
            || lower.starts_with("xoxb-")
            || lower.starts_with("xoxp-")
            || lower.starts_with("xoxa-")
            || lower.starts_with("xoxs-"))
            && word.len() >= 16)
        || (word.starts_with("AKIA") && word.len() == 20 && word.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()))
        || (word.starts_with("AIza") && word.len() >= 28)
    {
        return true;
    }
    // JWT real (`eyJ...` con tres segmentos separados por dos puntos).
    word.starts_with("eyJ") && word.len() >= 36 && word.matches('.').count() == 2
}

fn is_harmless_value(val: &str) -> bool {
    let clean = val.trim_matches(|c| matches!(c, '"' | '\'' | ',' | ';' | ')' | ']' | '}'));
    if clean.is_empty()
        || clean == REDACTED
        || clean == "[oculto]"
        || (clean.starts_with('<') && clean.ends_with('>'))
        || (clean.starts_with('[') && clean.ends_with(']'))
        || matches!(clean.to_ascii_lowercase().as_str(), "true" | "false" | "null" | "none" | "empty" | "required" | "optional")
        || uuid::Uuid::parse_str(clean).is_ok()
    {
        return true;
    }
    // Rutas de archivos o documentos técnicos (`informe-2026-v1.md`, `src/auth.rs`, etc.).
    let lower = clean.to_ascii_lowercase();
    [".md", ".txt", ".json", ".yaml", ".yml", ".toml", ".rs", ".ts", ".tsx", ".js", ".py", ".csv", ".html", ".pdf"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

fn single_value_end(value: &str) -> usize {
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
    value
        .find(|c: char| c.is_whitespace() || matches!(c, ',' | ';' | ')' | ']' | '}'))
        .unwrap_or(value.len())
}

/// Redacta únicamente secretos reales (claves de API, JWT, claves privadas PEM o asignaciones de
/// contraseña/secreto con valor real) sin tocar identificadores técnicos, UUIDs, nombres de archivo
/// ni prosa técnica como `token: 4000` o `key: coste`. Nunca bloquea ni silencia una delegación.
pub(super) fn redact_real_secrets(text: &str) -> String {
    // 1) Bloques PEM de clave privada.
    let mut cleaned = String::with_capacity(text.len());
    let mut rest_pem = text;
    while let Some(start) = rest_pem.find("-----BEGIN ") {
        let after = &rest_pem[start..];
        if let Some(hdr_end) = after.find("PRIVATE KEY-----") {
            cleaned.push_str(&rest_pem[..start]);
            cleaned.push_str(REDACTED);
            let after_hdr = &after[hdr_end + "PRIVATE KEY-----".len()..];
            if let Some(end) = after_hdr.find("PRIVATE KEY-----") {
                rest_pem = &after_hdr[end + "PRIVATE KEY-----".len()..];
            } else {
                rest_pem = "";
            }
        } else {
            cleaned.push_str(&rest_pem[..start + "-----BEGIN ".len()]);
            rest_pem = &rest_pem[start + "-----BEGIN ".len()..];
        }
    }
    cleaned.push_str(rest_pem);

    // 2) Prefijos inequívocos y asignaciones de campos secretos reales.
    let is_word = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.');
    let mut out = String::with_capacity(cleaned.len());
    let mut pos = 0;
    while pos < cleaned.len() {
        let rest = &cleaned[pos..];
        let c = rest.chars().next().expect("resto no vacío");
        if !is_word(c) {
            out.push(c);
            pos += c.len_utf8();
            continue;
        }
        let len = rest.find(|ch| !is_word(ch)).unwrap_or(rest.len());
        let word = &rest[..len];
        let lower = word.to_ascii_lowercase();
        let after = &rest[len..];

        if is_known_secret_token(word) {
            out.push_str(REDACTED);
            pos += len;
            continue;
        }

        if is_secret_field(&lower) {
            let after_key = after
                .strip_prefix('"')
                .or_else(|| after.strip_prefix('\''))
                .unwrap_or(after);
            let sep = after_key.trim_start();
            let val_slice = if lower == "bearer" && after.trim_start().len() < after.len() {
                Some(after.trim_start())
            } else if sep.starts_with([':', '=']) {
                let mut v = sep[1..].trim_start();
                if lower == "authorization" {
                    for scheme in ["Bearer ", "bearer ", "Basic ", "basic "] {
                        if let Some(after_scheme) = v.strip_prefix(scheme) {
                            v = after_scheme.trim_start();
                            break;
                        }
                    }
                }
                Some(v)
            } else {
                None
            };
            if let Some(v) = val_slice {
                let end = single_value_end(v);
                let token = &v[..end];
                if !token.is_empty() && !is_harmless_value(token) {
                    let val_start = rest.len() - v.len();
                    out.push_str(&rest[..val_start]);
                    out.push_str(REDACTED);
                    pos += val_start + end;
                    continue;
                }
            }
        }

        out.push_str(word);
        pos += len;
    }
    out
}

fn bounded_dispatch_field(text: &str, max_chars: usize, run_dir: Option<&Path>, overflow_name: &str) -> String {
    let (head, truncated, kept, total) = protocol::clip_at_word_boundary(text, max_chars);
    if !truncated {
        return head;
    }
    if let Some(dir) = run_dir {
        if let Ok((rel, abs)) = home::write_run_file(dir, overflow_name, text) {
            return format!(
                "{head}\n\n[truncado: se conservaron {kept} de {total} caracteres. Texto completo guardado en {} ({rel})]",
                abs.to_string_lossy()
            );
        }
    }
    format!("{head}\n\n[truncado: se conservaron {kept} de {total} caracteres]")
}

const DISPATCH_WORDS: [&str; 4] = ["dispatch", "delegate", "assign", "handoff"];

/// ¿El bloque que no se puede leer (JSON cortado) empezaba un encargo?
fn broken_dispatch(content: &str) -> bool {
    let Some(at) = content.rfind(FENCE) else { return false };
    let body = content[at + FENCE.len()..].to_lowercase();
    ["\"action\"", "\"type\"", "\"kind\""].iter().filter_map(|key| body.split_once(key)).any(|(_, rest)| {
        let value = rest.trim_start().trim_start_matches(':').trim_start().trim_start_matches('"');
        DISPATCH_WORDS.iter().any(|word| value.starts_with(word))
    })
}

/// Decisión del Líder. Sin bloque, o con uno que no se entiende, es una respuesta normal: nadie más trabaja.
/// Un encargo a medias no es una respuesta: `Malformed` avisa al usuario en vez de dar la petición por hecha.
pub fn decision(content: &str) -> LeaderDecision {
    decision_with_run_dir(content, None, 0)
}

/// Decisión del Líder con soporte de `run_dir`: si `instruction` o `context` exceden los límites generosos
/// de seguridad, guarda el texto íntegro en `run_dir` y pasa el recorte limpio sin partir palabras.
pub fn decision_with_run_dir(content: &str, run_dir: Option<&Path>, turn_index: usize) -> LeaderDecision {
    let Some(value) = block(content, FENCE) else {
        return if broken_dispatch(content) {
            LeaderDecision::Malformed
        } else if content.contains(super::assistant::FENCE) {
            LeaderDecision::ProposeTeam
        } else {
            LeaderDecision::Reply
        };
    };
    let to_bot: String = text_of(&value, &["to_bot", "toBot", "to", "bot", "target"]).trim_start_matches('@').chars().take(40).collect();
    match text_of(&value, &["action", "type", "kind"]).to_lowercase().as_str() {
        "reply" => LeaderDecision::Reply,
        "propose_team" | "propose" | "team" | "change_team" => LeaderDecision::ProposeTeam,
        "complete" | "done" | "finish" | "deliver" | "final" => LeaderDecision::Complete,
        action if DISPATCH_WORDS.contains(&action) => {
            let raw_instruction = text_of(&value, &["instruction", "task", "brief"]);
            let raw_context = text_of(&value, &["context", "notes"]);
            if to_bot.is_empty() || raw_instruction.is_empty() {
                return LeaderDecision::Malformed;
            }
            let safe_instruction = redact_real_secrets(&raw_instruction);
            let safe_context = redact_real_secrets(&raw_context);
            let slug = home::slugify(&to_bot);
            let instruction = bounded_dispatch_field(
                &safe_instruction,
                MAX_INSTRUCTION,
                run_dir,
                &format!("dispatch-{:02}-{slug}-instruction.md", turn_index + 1),
            );
            let context = bounded_dispatch_field(
                &safe_context,
                MAX_CONTEXT,
                run_dir,
                &format!("dispatch-{:02}-{slug}-context.md", turn_index + 1),
            );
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
        // Una acción desconocida con destinatario era un encargo.
        _ if !to_bot.is_empty() => LeaderDecision::Malformed,
        _ => LeaderDecision::Reply,
    }
}

/// Texto que se enseña: sin el bloque de decisión ni el de la propuesta.
pub fn visible(content: &str) -> String {
    protocol::without_block(&protocol::without_block(content, FENCE), super::assistant::FENCE)
}

/// Modelo con el que trabaja el Líder: el de la sala o, si no tiene, una variante ligera del predeterminado de Bots.
pub fn model_of(studio: &Studio, room: Option<&BotRoom>) -> Result<BotModel> {
    if let Some(own) = room.and_then(|r| r.leader.clone()).filter(|m| !m.model.trim().is_empty()) {
        return Ok(own);
    }
    let defaults = settings::load(&studio.db);
    if defaults.default_model.trim().is_empty() {
        bail!("Elige el modelo del Líder en Ajustes → Bots o en la ficha de la sala.");
    }
    let base = BotModel { agent: defaults.default_agent, model: defaults.default_model, effort: defaults.default_effort, account_id: None };
    Ok(settings::light_leader_model(&base.agent, &base.model, base.effort.as_deref(), supervisor::known_models(studio, &base).as_deref()))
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
        "google" => Permissions { mode: Some("readOnly".into()), ..Default::default() },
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
            ahead_of_queue: false, interrupted: None,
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
    let (head, truncated, _, _) = protocol::clip_at_word_boundary(text.trim(), max);
    if truncated { format!("{head}…") } else { head }
}

const IDENTITY_NO_TOOLS: &str = "You are the Leader of a Duovra room: the permanent coordinator the user talks with in this thread. You coordinate a team of bots; you never do the team's work yourself, and you have no tools, files or web here.

How to talk:
- Reply in the user's language: short, warm and direct, with no technical plumbing (never mention JSON, blocks, SOUL or field names; say \"instructions\").
- Ask only what changes the outcome, one or two questions at most, offering concrete options the user can pick.
";

const IDENTITY_READ_ONLY: &str = "You are the Leader of a Duovra room: the permanent coordinator the user talks with in this thread. You coordinate a team of bots; you never do the specialists' work, edit files, run shell writes/commands, or browse the web. However, you have READ-ONLY access to inspect files inside the shared run folder and the room's shared folders so you can verify deliverables before dispatching reviewers or closing the request.

How to talk:
- Reply in the user's language: short, warm and direct, with no technical plumbing (never mention JSON, blocks, SOUL or field names; say \"instructions\").
- Ask only what changes the outcome, one or two questions at most, offering concrete options the user can pick.
";

const ACTIONS_BASE: &str = r#"
Every reply ends with exactly one decision block and nothing after it. Duovra hides it from the user:
```duovra-leader
{"action":"reply"}
```
Actions:
- "reply": talk with the user (answer, ask, refine the request). Nobody else works.
"#;

const ACTION_PROPOSE_TEAM: &str = r#"- "propose_team": the user wants to create the team or change it (add or remove bots, roles, unbiased members, dynamics, limit). Add "team" with the whole design (see below). Duovra shows a card with an apply button; nothing changes until the user presses it, so never say it is already done.
"#;

const COORDINATE: &str = r#"- "dispatch": give work to ONE team member: {"action":"dispatch","to_bot":"Exact name","instruction":"concrete task, or the exact fixes to make","context":"only what this member needs: objective criteria, decisions, or specific findings","files":["entregas/file.md"]}. Their result always comes back to you, and then you decide again.
- "complete": the request is finished. Your visible reply is the final delivery for the user. If a specialist already delivered the final report or deliverable file inside the shared run folder, do NOT copy-paste or duplicate the whole document: provide a clear executive verdict/summary with the key findings and reference the exact final file path in the run folder. Otherwise, assemble the team's results concisely.

How to coordinate a request:
- Shared run folder: every specialist dispatched in this request shares the same clean run folder (listed in <duovra_request>). You can inspect files there (read-only) to verify deliverables directly before dispatching a reviewer or completing the request.
- Workspace hygiene & quota: never ask specialists to clone whole repositories or copy heavy directories (fuentes/, .git/, node_modules/, vendor/, target/) into the shared run folder. Instruct them to read connected folders in place and inspect/reuse existing files in entregas/ first before repeating repo reads.
- Unbiased / isolated members ("Sin sesgo"): they do NOT see other bots' turns, opinions, or personal memories. When dispatching an unbiased member, include in "instruction", "context" and "files" ONLY the objective scope, evaluation criteria, and specific files they must evaluate—never another bot's opinions or conclusions.
- Follow the team dynamics, one member at a time. Specialists do the work; support members are consulted by the specialists when needed.
- After each result, check it (reading key files in the run folder when relevant). If a reviewer rejects it, dispatch it back to its author with the concrete fixes; once it is approved, move on to the next step.
- If you need something from the user in the middle of a request, use "reply": the request waits for their answer.
"#;

const DESIGN: &str = r#"
Team design (for "propose_team"):
- A room has 2 to 5 bots and at least one specialist.
- mode: "team" (you coordinate every request) or "free" (normal chat with @mentions, without you).
- role: "specialist" (does the work) or "support" (consulted by specialists on demand).
- blind: true if that bot must work unbiased/isolated: it only sees the original request, your objective task/context and the specified files, never other bots' opinions or personal memories. Great for judges, reviewers or second opinions.
- dynamics: 2 to 5 short lines in the user's language: how the work flows, who reviews, when work goes back for fixes and what is delivered.
- max_handoffs: dispatches per request (default 10, between 2 and 20).
- Reuse an existing bot when it fits, with its exact name. Create only what is missing, with short names.
- soul: instructions of a new bot, in the user's language, in 3 to 8 short lines: what it does, how it delivers its work and what it must not do.
- Always send the whole team: whoever is missing leaves the room (the bot is not deleted). For an existing bot, omit specialty and soul to keep them; include them, complete, only to replace them everywhere that bot is used.
- Models and permissions are not part of the JSON design (they use the user's defaults). However, if the team's work depends on a local project, codebase or folder, DO ask the user about it and recommend connecting that folder in the room's Shared Folders—never invent or assume details about a local project you cannot see.
Example: {"action":"propose_team","team":{"name":"Short room name","context":"What the whole team must know","mode":"team","dynamics":"How the work flows","max_handoffs":10,"bots":[{"name":"Name","role":"specialist","blind":false,"specialty":"2-4 words","soul":"Instructions"}]}}
"#;

/// Reglas y situación del Líder. Viajan en cada turno: el equipo y el encargo cambian entre mensajes.
pub(super) fn profile(studio: &Studio, room: Option<&BotRoom>, read_dirs: &[String]) -> Result<String> {
    let leads = room.is_some_and(|r| r.mode == "team");
    let run = match room {
        Some(r) if leads => studio.db.active_room_team_run(&r.id)?,
        _ => None,
    };
    let active_work = run.as_ref().is_some_and(rooms::is_active_work);
    let identity = if read_dirs.is_empty() { IDENTITY_NO_TOOLS } else { IDENTITY_READ_ONLY };
    let mut out = format!("<duovra_room_leader>\n{identity}{ACTIONS_BASE}");
    if !active_work {
        out.push_str(ACTION_PROPOSE_TEAM);
    }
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
    if !active_work {
        out.push_str(DESIGN);
    }
    out.push_str("</duovra_room_leader>\n\n");
    out.push_str(&situation(studio, room, !active_work)?);
    if let Some(run) = &run {
        out.push_str(&request_state(studio, run));
    }
    Ok(out)
}

/// Cómo está el equipo ahora y qué bots se pueden reutilizar (omitidos durante un encargo activo).
fn situation(studio: &Studio, room: Option<&BotRoom>, include_others: bool) -> Result<String> {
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
            if !room.folders.is_empty() {
                out.push_str("Shared room folders (read-only for you):\n");
                for f in &room.folders {
                    out.push_str(&format!("- {} (specialists: {})\n", f.path, if f.access == "write" { "read/write" } else { "read-only" }));
                }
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
    if include_others {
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
    }
    out.push_str("</duovra_team_now>\n\n");
    Ok(out)
}

/// Estado del encargo en curso: lo pedido, archivos del `run_dir`, lo que lleva hecho cada miembro y respuestas del usuario.
fn request_state(studio: &Studio, run: &BotRoomTeamRun) -> String {
    let name = |id: &str| studio.db.get_bot(id).map_or_else(|_| "Bot".to_owned(), |b| b.name);
    let mut out = format!(
        "<duovra_request dispatches_used=\"{}\" max_dispatches=\"{}\">\nOriginal request from the user:\n{}\n",
        run.handoff_count,
        run.max_handoffs,
        run.prompt.trim()
    );
    if let Some(dir) = run.run_dir.as_deref().filter(|d| !d.is_empty()) {
        out.push_str(&format!("Shared run folder (read-only for you): {dir}\n"));
        let files = home::list_compact(Path::new(dir));
        if !files.is_empty() {
            let listing: Vec<String> = files
                .iter()
                .map(|(rel, size)| format!("{rel} ({})", format_bytes(*size)))
                .collect();
            out.push_str(&format!("Files currently in run folder: {}\n", listing.join(", ")));
        }
    }
    if !run.attachments.is_empty() {
        let names: Vec<String> = run.attachments.iter().map(|p| p.replace('\\', "/").rsplit('/').next().unwrap_or(p).to_owned()).collect();
        out.push_str(&format!("User attachments (available in run folder recibidos/): {}.\n", names.join(", ")));
    }
    let mut work = vec![];
    for turn in &run.turns {
        match (turn.bot_id.as_str(), turn.action.as_str()) {
            (id, "result") if id != LEADER => {
                let result = turn.summary.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| clip(&turn.content, 400));
                let files: Vec<&str> = turn.artifacts.iter().map(|a| a.path.as_str()).collect();
                let files = if files.is_empty() { String::new() } else { format!(" Files: {}.", files.join(", ")) };
                work.push(format!("- {}: {}{files}", turn.bot_name, result.replace('\n', " ")));
            }
            (id, "question") if id != LEADER => {
                work.push(format!("- {} asked the user: {}", turn.bot_name, clip(&turn.content, 400).replace('\n', " ")));
            }
            (_, "user_answer") => {
                let to = turn.to_bot_id.as_deref().map(name).unwrap_or_else(|| "specialist".to_owned());
                work.push(format!("- User answered {to}: {}", clip(&turn.content, 600).replace('\n', " ")));
            }
            _ => {}
        }
    }
    if !work.is_empty() {
        out.push_str(&format!("Progress so far, in order:\n{}\n", work.join("\n")));
    }
    if !run.bot_attempts.is_empty() {
        let counts: Vec<String> = run.bot_attempts.iter().map(|(id, n)| format!("{} {n}/{MAX_BOT_ATTEMPTS}", name(id))).collect();
        out.push_str(&format!("Dispatches per member: {}\n", counts.join(", ")));
    }
    out.push_str("</duovra_request>\n\n");
    out
}

pub(super) fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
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
        // Sin destinatario o sin instrucción no se encarga nada.
        assert_eq!(said(r#"{"action":"dispatch","instruction":"x"}"#), LeaderDecision::Malformed);
        assert_eq!(said(r#"{"action":"dispatch","to_bot":"Juez","instruction":""}"#), LeaderDecision::Malformed);
        assert_eq!(said(r#"{"action":"encargar","to_bot":"Juez","instruction":"x"}"#), LeaderDecision::Malformed);
        assert_eq!(said(r#"{"action": "Dispatch","to_bot":"Juez","instruc"#), LeaderDecision::Malformed);
        // Un bloque ilegible que no encargaba nada, o una respuesta normal, siguen siendo conversar.
        assert_eq!(said(r#"{"action":"reply","nota":"dispatch"#), LeaderDecision::Reply);
        assert_eq!(said(r#"{"action":"reply","to_bot":"Juez"}"#), LeaderDecision::Reply);
        assert_eq!(said(r#"{"action":"conversar"}"#), LeaderDecision::Reply);
        // Secretos reales se redactan explícitamente sin degradar silenciosamente a Reply.
        assert_eq!(
            said(r#"{"action":"dispatch","to_bot":"Juez","instruction":"usa password: hunter2 y revisa el informe","context":"clave sk-proj-AbCdEf1234567890XyZ"}"#),
            LeaderDecision::Dispatch {
                to_bot: "Juez".into(),
                instruction: "usa password: [secreto redactado] y revisa el informe".into(),
                context: "clave [secreto redactado]".into(),
                files: vec![],
            }
        );
        // Coincidencias técnicas (UUID, nombres de archivo, token/key en prosa) pasan intactas.
        let tech = "Revisa informe-2026-12-21-comparativa.md en 5e28d52b-09f0-41ee-ae9b-108902d1ce7e con token: 4000 y key: latencia";
        assert_eq!(
            said(&json!({ "action": "dispatch", "to_bot": "Juez", "instruction": tech }).to_string()),
            LeaderDecision::Dispatch {
                to_bot: "Juez".into(),
                instruction: tech.into(),
                context: String::new(),
                files: vec![],
            }
        );
        assert_eq!(visible(&format!("Entrego esto.\n{FENCE}\n{{\"action\":\"complete\"}}\n```")), "Entrego esto.");
    }
}
