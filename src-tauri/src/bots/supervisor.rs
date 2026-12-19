//! Despacho de los bots: qué tarea toca, cuándo empieza un turno y qué pasa cuando termina.
//!
//! Se mueve por eventos, sin sondeo: un envío, el fin de un turno o una decisión del usuario. Cada
//! operación toma `State::gate`, así que dos nunca deciden a la vez sobre la misma tarea. El orden de
//! cerrojos es siempre `gate` → `lifecycle`; el cierre de un turno (que ya tiene `lifecycle`) no entra
//! aquí directamente, sino en una tarea aparte.

use anyhow::{anyhow, bail, Result};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

use super::{failover, home, limits, policy, protocol, rooms, Finished};
use crate::agents::{SendRequest, Studio};
use crate::db::bots::{Bot, BotDelegation, BotDelegationArtifact, BotModel, BotRoomArtifact, BotTask, RunClose, TaskChange};
use crate::util::now_ms;

pub const GLOBAL_PAUSE_SETTING: &str = "bots.globalPaused";
pub const MAX_DELEGATION_DEPTH: i64 = 2;

#[cfg(not(test))]
const RETRY_DELAY: Duration = Duration::from_secs(30);
#[cfg(test)]
const RETRY_DELAY: Duration = Duration::from_millis(200);

const STUCK: &str = "El bot ha chocado dos turnos seguidos con acciones que su nivel no permite. Dile cómo seguir o cambia el nivel en su perfil.";

pub fn max_concurrent(studio: &Studio) -> i64 {
    studio.db.get_setting("bots.maxConcurrent").and_then(|v| v.as_i64()).unwrap_or(2).clamp(1, 4)
}

pub fn global_paused(studio: &Studio) -> bool {
    studio.db.get_setting(GLOBAL_PAUSE_SETTING).and_then(|v| v.as_bool()).unwrap_or(false)
}

/// Pausa o reanuda al instante toda la autonomía local (bots activos y rutinas programadas).
pub async fn set_global_pause(studio: &Arc<Studio>, paused: bool) -> Result<()> {
    let runs_to_cancel: Vec<String> = {
        let _gate = studio.bots.gate.lock();
        studio.db.set_setting(GLOBAL_PAUSE_SETTING, &json!(paused))?;
        let mut active_runs = vec![];
        if paused {
            for bot in studio.db.list_bots()? {
                if let Some(run_id) = studio.bots.run_of(studio, &bot) {
                    active_runs.push(run_id);
                } else if let Some(task) = studio.db.active_bot_task(&bot.id)?.filter(|t| t.wait_reason.as_deref() == Some("retry")) {
                    let error = task.error.clone();
                    set(studio, &task, TaskChange { state: "review", error: error.as_deref(), ..Default::default() })?;
                    studio.bots.changed(studio, &bot.id);
                }
            }
        } else {
            dispatch(studio);
            rooms::advance_all_rooms_locked(studio);
        }
        studio.bots.emit_global(studio, json!({ "type": "globalPauseChanged", "paused": paused }));
        active_runs
    };
    for run in runs_to_cancel {
        if let Err(err) = studio.cancel(&run).await {
            if studio.run(&run).is_some_and(|r| !r.is_finished()) {
                return Err(err);
            }
        }
    }
    Ok(())
}

/// Encola una tarea disparada por una rutina programada o vigilada (0 tokens si está en pausa global).
pub fn enqueue_scheduled(studio: &Arc<Studio>, bot_id: &str, routine_id: &str, prompt: &str) -> Result<bool> {
    let _gate = studio.bots.gate.lock();
    if global_paused(studio) {
        return Ok(false);
    }
    let bot = studio.db.get_bot(bot_id)?;
    if bot.state != "active" {
        return Ok(false);
    }
    let source = format!("schedule:{routine_id}");
    if studio.db.has_pending_bot_task_source(bot_id, &source)? {
        return Ok(false);
    }
    studio.db.add_bot_task_with_source(bot_id, &source, prompt, &[])?;
    dispatch(studio);
    studio.bots.changed(studio, bot_id);
    Ok(true)
}

fn set(studio: &Studio, task: &BotTask, change: TaskChange) -> Result<()> {
    // Se relee la revisión: los permisos y preguntas la cambian mientras el turno está vivo.
    let fresh = studio.db.get_bot_task(&task.id)?;
    studio.db.change_bot_task(&fresh, &change)?;
    Ok(())
}

/// Mensaje nuevo. Si el bot espera una respuesta, es la respuesta; si no, otra tarea en la cola.
pub fn send(studio: &Arc<Studio>, bot_id: &str, text: &str, attachments: &[String]) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    let bot = studio.db.get_bot(bot_id)?;
    let text = text.trim();
    if text.is_empty() && attachments.is_empty() {
        bail!("El mensaje está vacío");
    }
    let asked = studio.db.active_bot_task(bot_id)?
        .filter(|t| t.state == "waiting" && t.wait_reason.as_deref() == Some("question") && !studio.bots.busy(studio, &bot));
    match asked {
        Some(task) => {
            if global_paused(studio) {
                bail!("La pausa global de Bots está activa. Reanúdala para responder a este bot.");
            }
            // Responder es una decisión del usuario: la tarea recibe otro tramo y el bot vuelve a estar activo.
            studio.db.set_bot_state(bot_id, "active")?;
            studio.db.grant_bot_task(&task.id)?;
            set(studio, &task, TaskChange { state: "running", ..Default::default() })?;
            turn(studio, bot_id, &task.id, "answer", Some((text, attachments)))?;
        }
        None => {
            studio.db.add_bot_task(bot_id, text, attachments)?;
            dispatch(studio);
        }
    }
    studio.bots.changed(studio, bot_id);
    Ok(())
}

/// Empieza la siguiente tarea de cada bot libre mientras haya hueco. Con `gate` tomado.
pub(super) fn dispatch_locked(studio: &Arc<Studio>) {
    dispatch(studio);
}

fn dispatch(studio: &Arc<Studio>) {
    if global_paused(studio) {
        return;
    }
    let Ok(bots) = studio.db.list_bots() else { return };
    for bot in bots.into_iter().filter(|b| b.state == "active") {
        if studio.db.busy_bots().unwrap_or(i64::MAX) >= max_concurrent(studio) {
            return;
        }
        if !matches!(studio.db.active_bot_task(&bot.id), Ok(None)) {
            continue;
        }
        let Ok(Some(task)) = studio.db.next_bot_task(&bot.id) else { continue };
        if studio.db.begin_bot_task(&task).unwrap_or(false) {
            let _ = turn(studio, &bot.id, &task.id, "start", None);
            studio.bots.changed(studio, &bot.id);
        }
    }
}

fn prompt(task: &BotTask, reason: &str, text: Option<(&str, &[String])>) -> (String, Vec<String>) {
    let original = || if task.prompt.is_empty() { "Mira los archivos adjuntos.".to_owned() } else { task.prompt.clone() };
    match (reason, text) {
        (_, Some((text, attachments))) => (if text.is_empty() { "Mira los archivos adjuntos.".into() } else { text.to_owned() }, attachments.to_vec()),
        ("start", _) => (original(), task.attachments.clone()),
        ("continue", _) => (format!("Continúa con la tarea por donde la dejaste. Tarea: {}", original()), vec![]),
        _ => (format!("El turno anterior no terminó. Comprueba lo que ya está hecho, no lo repitas y completa la tarea: {}", original()), task.attachments.clone()),
    }
}

/// Cuenta con la que trabaja un modelo: la suya o la activa en Duovra.
fn target_of(studio: &Studio, model: &BotModel) -> Result<crate::agents::queue::ProviderTarget> {
    match model.account_id.as_deref() {
        Some(id) => studio.provider_target(&model.agent, Some(id)),
        None => studio.active_provider_target(&model.agent),
    }
}

pub fn quota_of(studio: &Studio, model: &BotModel) -> Result<Option<limits::Quota>> {
    let target = target_of(studio, model)?;
    let stored = studio.db.get_setting(&format!("quota.{}", model.agent)).unwrap_or(Value::Null);
    // Claude Code guarda la cuota por cuenta; Codex, por carpeta de configuración.
    let key = if model.agent == "codex" { target.config_dir } else { target.account_id };
    Ok(limits::quota_reading(&model.agent, &stored, key.as_deref().unwrap_or("default"), &model.model, now_ms()))
}

/// Comprueba los límites y lanza un turno de una tarea en estado `running`. Con `gate` tomado.
fn turn(studio: &Arc<Studio>, bot_id: &str, task_id: &str, reason: &str, text: Option<(&str, &[String])>) -> Result<()> {
    let bot = studio.db.get_bot(bot_id)?;
    let mut reason = reason;
    loop {
        let task = studio.db.get_bot_task(task_id)?;
        let runs = studio.db.list_bot_runs(task_id)?;
        let position = task.model_position as usize;
        let model = bot.models.get(position).ok_or_else(|| anyhow!("El bot no tiene modelo."))?;
        let start = || -> Result<Option<limits::Verdict>> {
            let target = target_of(studio, model)?;
            let quota = quota_of(studio, model)?;
            let verdict = limits::check(&bot.limits, &task, &runs, studio.db.bot_turns_today(bot_id)?, quota);
            if verdict != limits::Verdict::Go {
                return Ok(Some(verdict));
            }
            let room_id = rooms::room_id_of_source(&task.source);
            let conversation = match room_id.as_deref() {
                Some(rid) => studio.db.ensure_bot_room_conversation(rid, &bot)?,
                None => studio.db.ensure_bot_conversation(&bot)?,
            };
            studio.bots.register(&conversation);
            let work = studio.db.get_project(&bot.project_id)?.path;
            let work_before = home::snapshot_work(work.as_ref());
            let (prompt, attachments) = prompt(&task, reason, text);
            let request = SendRequest {
                conversation_id: conversation, agent: model.agent.clone(), model: model.model.clone(), effort: model.effort.clone(),
                text: prompt, attachments, speed: None, permissions: Some(policy::permissions(&model.agent, &bot.permission_level)?),
                purpose: None, work_mode: None, approved_plan: None, review: None, provider_command: false, ahead_of_queue: false,
            };
            let mut started = studio.start_bot_turn(request, target)?;
            if let Some(run_id) = started["runId"].as_str() {
                studio.bots.record_work_before(run_id, work_before);
            }
            let message = started["assistantMessage"]["id"].as_str().unwrap_or_default().to_owned();
            studio.db.open_bot_run(&task, &message, reason, model)?;
            started["type"] = json!("started");
            started["botId"] = json!(bot_id);
            started["taskId"] = json!(task_id);
            if let Some(rid) = room_id {
                started["roomId"] = json!(rid);
            }
            studio.emit(started);
            Ok(None)
        };
        let verdict = match start() {
            Ok(None) => return Ok(()),
            Ok(Some(verdict)) => verdict,
            Err(err) => {
                let message = crate::agents::redact_secrets(&format!("{err:#}"));
                return set(studio, &task, TaskChange { state: "review", error: Some(&message), ..Default::default() });
            }
        };
        let wait = |why: &'static str, resume_at: Option<i64>| set(studio, &task, TaskChange { state: "waiting", wait_reason: Some(why), resume_at, ..Default::default() });
        return match verdict {
            limits::Verdict::Go => unreachable!("se trata al arrancar"),
            limits::Verdict::Grant => wait("limit", None),
            limits::Verdict::Day => wait("day", None),
            limits::Verdict::Quota(quota) => {
                // Antes de empezar el turno no hay efectos que repetir: el respaldo automático es seguro.
                let has_next = position + 1 < bot.models.len();
                match failover::decide(failover::Failure::Quota { certain: true }, false, false, has_next, &bot.fallback_mode) {
                    failover::Step::Switch => {
                        studio.db.set_bot_task_model(task_id, task.model_position + 1)?;
                        if reason == "continue" { reason = "fallback"; }
                        continue;
                    }
                    failover::Step::Offer => wait("fallback", quota.resets_at),
                    _ => wait("quota", quota.resets_at),
                }
            }
        };
    }
}

/// Fin de un turno ya guardado.
pub(super) fn settle(studio: &Arc<Studio>, end: Finished) {
    if studio.closing() {
        return; // Al reabrir, `recover_bots` la deja en revisión.
    }
    let _gate = studio.bots.gate.lock();
    if let Err(err) = settle_turn(studio, &end) {
        eprintln!("No se pudo cerrar el turno del bot: {}", crate::agents::redact_secrets(&format!("{err:#}")));
    }
    dispatch(studio);
    studio.bots.changed(studio, &end.bot_id);
}

fn settle_turn(studio: &Arc<Studio>, end: &Finished) -> Result<()> {
    let (message, live) = (&end.message, &end.live);
    let failed = end.status == "failed";
    let error = message.error.as_deref().unwrap_or_default();
    let failure = failed.then(|| failover::classify(error, end.quota_signal));
    let had_effects = failover::had_effects(&message.items);
    let outcome = match end.status.as_str() { "done" => "done", "failed" => "failed", "cancelled" => "cancelled", _ => "interrupted" };
    let closed = studio.db.close_bot_run(&message.id, &RunClose {
        outcome, failure: failure.map(failover::Failure::key), had_effects, auto_denied: live.denied, waited_ms: live.waited_ms,
    })?;
    let Some(run) = closed else { return Ok(()) };
    let bot = studio.db.get_bot(&end.bot_id)?;
    let reply = if end.status == "done" { protocol::parse(&message.content) } else { None };
    let mut detected_artifacts: Vec<(String, u64, i64)> = vec![];
    if let Some(reply) = &reply {
        if bot.capabilities.auto_memory {
            let mem_conv = studio.db.ensure_bot_conversation(&bot)?;
            studio.bots.register(&mem_conv);
            let current = studio.db.list_memories(&mem_conv, true)?;
            let (add, archive) = (protocol::accept(&reply.remember, &current), protocol::retract(&reply.forget, &current));
            if !add.is_empty() || !archive.is_empty() {
                studio.db.import_memories(&mem_conv, &message.id, &add, &archive)?;
            }
            if let Some((role, instructions)) = protocol::accept_soul(reply.soul.as_ref()) {
                let prev_role = bot.role.clone();
                let prev_instructions = bot.instructions.clone();
                if studio.db.update_bot_soul(&bot.id, role.as_deref(), instructions.as_deref())? {
                    let next_role = role.as_deref().unwrap_or(&prev_role);
                    let next_instructions = instructions.as_deref().unwrap_or(&prev_instructions);
                    let _ = studio.db.record_bot_soul_update(
                        &message.id,
                        &bot.id,
                        &prev_role,
                        &prev_instructions,
                        next_role,
                        next_instructions,
                    );
                }
            }
        }
        if let Some(proposed) = protocol::accept_routine(reply.propose_routine.as_ref(), &bot.folders) {
            let _ = studio.db.create_bot_routine_proposal(
                &bot.id,
                &message.id,
                &proposed.name,
                &proposed.prompt,
                &proposed.kind,
                proposed.schedule_time.as_deref(),
                proposed.interval_minutes,
                proposed.watch_target.as_deref(),
            );
        }
    }
    if let Ok(project) = studio.db.get_project(&bot.project_id) {
        let artifacts = home::detect_artifacts(project.path.as_ref(), &live.work_before, &message.items);
        if !artifacts.is_empty() {
            let _ = studio.db.record_bot_turn_artifacts(&bot.id, &run.task_id, Some(&message.id), &artifacts);
            detected_artifacts = artifacts;
        }
    }
    let task = studio.db.get_bot_task(&run.task_id)?;
    let room_id = rooms::room_id_of_source(&task.source);
    if !matches!(task.state.as_str(), "running" | "waiting") {
        return Ok(()); // El usuario la cerró mientras terminaba.
    }
    if outcome == "cancelled" || outcome == "interrupted" {
        set(studio, &task, TaskChange { state: "review", ..Default::default() })?;
        if let Some(rid) = room_id.as_deref() {
            studio.bots.room_changed(studio, rid);
            let _ = rooms::advance_room_queue_locked(studio, rid);
        }
        let _ = settle_delegation_if_child(studio, &task, &bot, "cancelled", None, &[]);
        return Ok(());
    }
    if let Some(failure) = failure {
        let has_next = (task.model_position + 1) < bot.models.len() as i64;
        let stopped = bot.state != "active" || global_paused(studio);
        let res = match failover::decide(failure, had_effects, run.reason == "retry", has_next, &bot.fallback_mode) {
            _ if stopped => set(studio, &task, TaskChange { state: "review", error: Some(error), ..Default::default() }),
            failover::Step::Retry => {
                set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("retry"), resume_at: Some(now_ms() + RETRY_DELAY.as_millis() as i64), error: Some(error), ..Default::default() })?;
                schedule_retry(studio, &bot, &task.id)
            }
            failover::Step::Switch => {
                studio.db.set_bot_task_model(&task.id, task.model_position + 1)?;
                turn(studio, &bot.id, &task.id, "fallback", None)
            }
            failover::Step::Offer => set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("fallback"), error: Some(error), ..Default::default() }),
            failover::Step::WaitQuota => set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("quota"), error: Some(error), ..Default::default() }),
            failover::Step::Review => set(studio, &task, TaskChange { state: "review", error: Some(error), ..Default::default() }),
        };
        if let Ok(fresh) = studio.db.get_bot_task(&task.id) {
            if matches!(fresh.state.as_str(), "review" | "failed") {
                let _ = settle_delegation_if_child(studio, &fresh, &bot, "failed", Some(error), &[]);
                if let Some(rid) = room_id.as_deref() {
                    studio.bots.room_changed(studio, rid);
                    let _ = rooms::advance_room_queue_locked(studio, rid);
                }
            }
        }
        return res;
    }
    let mut proposed_delegation = reply.as_ref().and_then(|r| protocol::accept_delegation(r.delegate.as_ref()));
    let summary = reply.as_ref().and_then(|r| r.summary.as_deref()).map(str::trim).filter(|s| !s.is_empty())
        .map(|s| s.chars().take(200).collect::<String>());
    let summary_ref = summary.as_deref();
    let asks_user = protocol::asks_for_user_input(&message.content);
    // Quien delega suele cerrar con `continue` o `blocked` porque espera a su compañero. Su turno acaba ahí
    // igualmente: el resultado le llega como un encargo nuevo. Si las guardas la rechazan, nada cambia.
    let hands_off = !asks_user && proposed_delegation.as_ref()
        .is_some_and(|p| matches!(plan_delegation(studio, &bot, &task, p, room_id.as_deref()), Ok(Some(_))));
    let mut task_completed = false;
    let status_res = match reply.map(|r| r.status) {
        Some(protocol::Status::Continue | protocol::Status::Blocked) if hands_off => {
            task_completed = true;
            set(studio, &task, TaskChange { state: "done", summary: summary_ref, ..Default::default() })
        }
        // En una sala, preguntar también es contestar: se publica y la respuesta llega como otro mensaje.
        // Dejar la tarea en espera escondería la pregunta y bloquearía los turnos de la sala.
        Some(status) if room_id.is_some() && (status == protocol::Status::Blocked || (status == protocol::Status::Continue && asks_user)) => {
            task_completed = true;
            proposed_delegation = None; // Aún le falta un dato: no pasa el encargo a medias.
            // El motivo se conserva al cerrar: la tarjeta de la delegación dice que preguntó, no que acabó.
            set(studio, &task, TaskChange { state: "done", wait_reason: Some("question"), summary: summary_ref, ..Default::default() })
        }
        Some(protocol::Status::Done) => {
            task_completed = true;
            set(studio, &task, TaskChange { state: "done", summary: summary_ref, ..Default::default() })
        }
        None if !had_effects && asks_user && room_id.is_none() => set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("question"), summary: summary_ref, ..Default::default() }),
        None => {
            task_completed = true;
            let asked = room_id.is_some() && !had_effects && asks_user;
            set(studio, &task, TaskChange { state: "done", wait_reason: asked.then_some("question"), summary: summary_ref, ..Default::default() })
        }
        Some(protocol::Status::Blocked) => set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("question"), summary: summary_ref, ..Default::default() }),
        Some(protocol::Status::Continue) if asks_user => {
            // El modelo pidió información o requisitos al usuario pero marcó `continue`:
            // pausa de inmediato en «Espera tu respuesta» sin disparar un turno 2 duplicado.
            set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("question"), summary: summary_ref, ..Default::default() })
        }
        Some(protocol::Status::Continue) if bot.state != "active" || global_paused(studio) => set(studio, &task, TaskChange { state: "review", summary: summary_ref, ..Default::default() }),
        Some(protocol::Status::Continue) => {
            // Dos turnos seguidos topando con rechazos automáticos: insistir solo gastaría los que quedan.
            let runs = studio.db.list_bot_runs(&task.id)?;
            let stuck = runs.len() >= 2 && runs[runs.len() - 2..].iter().all(|r| r.auto_denied > 0);
            if stuck {
                return set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("question"), summary: summary_ref, error: Some(STUCK), ..Default::default() });
            }
            set(studio, &task, TaskChange { state: "running", summary: summary_ref, ..Default::default() })?;
            turn(studio, &bot.id, &task.id, "continue", None)
        }
    };
    status_res?;

    if task_completed {
        let visible = protocol::visible_reply(&message.content);
        let task_artifacts: Vec<BotDelegationArtifact> = studio
            .db
            .list_bot_turn_artifacts_for_task(&task.id)
            .unwrap_or_default()
            .into_iter()
            .map(|a| BotDelegationArtifact { path: a.path, size: a.size, modified_at: a.modified_at })
            .collect();

        if let Some(rid) = room_id.as_deref() {
            let room_arts: Vec<BotRoomArtifact> = if !detected_artifacts.is_empty() {
                detected_artifacts
                    .iter()
                    .map(|(p, s, m)| BotRoomArtifact { bot_id: bot.id.clone(), path: p.clone(), size: *s as i64, modified_at: *m })
                    .collect()
            } else {
                task_artifacts
                    .iter()
                    .map(|a| BotRoomArtifact { bot_id: bot.id.clone(), path: a.path.clone(), size: a.size, modified_at: a.modified_at })
                    .collect()
            };
            let body = if visible.is_empty() {
                summary_ref.unwrap_or("Hecho.").to_owned()
            } else {
                visible.clone()
            };
            let _ = studio.db.add_bot_room_message(rid, "bot", Some(&bot.id), Some(&task.id), &body, &[], &room_arts);
            studio.bots.room_changed(studio, rid);
        }

        // Procesa una posible delegación saliente emitida por este bot.
        if let Some(proposed) = proposed_delegation {
            let _ = handle_proposed_delegation(studio, &bot, &task, &message.id, &proposed, room_id.as_deref());
        }

        // Cierra una posible delegación entrante si esta tarea era un encargo delegado.
        let del_summary = summary_ref
            .map(str::to_owned)
            .or_else(|| {
                let clipped: String = visible.chars().take(480).collect();
                (!clipped.is_empty()).then_some(clipped)
            });
        let _ = settle_delegation_if_child(studio, &task, &bot, "done", del_summary.as_deref(), &task_artifacts);

        if let Some(rid) = room_id.as_deref() {
            let _ = rooms::advance_room_queue_locked(studio, rid);
        }
    }

    Ok(())
}

/// Resuelve bot destino por nombre exacto (sin distinguir mayúsculas/tildes) o ID.
fn find_target_bot(studio: &Studio, raw_name: &str) -> Result<Option<Bot>> {
    let norm = |s: &str| {
        s.trim()
            .trim_start_matches('@')
            .chars()
            .map(|c| match c.to_ascii_lowercase() {
                'á' | 'à' | 'ä' | 'â' => 'a',
                'é' | 'è' | 'ë' | 'ê' => 'e',
                'í' | 'ì' | 'ï' | 'î' => 'i',
                'ó' | 'ò' | 'ö' | 'ô' => 'o',
                'ú' | 'ù' | 'ü' | 'û' => 'u',
                'ñ' => 'n',
                other => other,
            })
            .collect::<String>()
    };
    let needle = norm(raw_name);
    if needle.is_empty() {
        return Ok(None);
    }
    let all = studio.db.list_bots()?;
    Ok(all.into_iter().find(|b| norm(&b.name) == needle || b.id == raw_name.trim()))
}

/// Calcula profundidad y cadena de origen heredada de una tarea para impedir ciclos y `depth > 2`.
fn delegation_lineage(studio: &Studio, bot_id: &str, parent_task: &BotTask) -> Result<(i64, Vec<String>, Option<String>)> {
    if let Some(parent_del) = studio.db.delegation_by_child_task(&parent_task.id)? {
        let mut chain = parent_del.origin_chain;
        if !chain.iter().any(|id| id == bot_id) {
            chain.push(bot_id.to_owned());
        }
        return Ok((parent_del.depth + 1, chain, parent_del.room_id));
    }
    if let Some(ret_id) = parent_task.source.strip_prefix("delegation_return:") {
        if let Ok(prev) = studio.db.get_bot_delegation(ret_id) {
            return Ok((prev.depth + 1, prev.origin_chain, prev.room_id));
        }
    }
    Ok((1, vec![bot_id.to_owned()], rooms::room_id_of_source(&parent_task.source)))
}

/// Verifica si el bot receptor puede aceptar una ejecución automática ahora mismo sin violar límites ni cuota.
fn target_allows_auto_execution(studio: &Studio, target: &Bot) -> Result<bool> {
    if global_paused(studio) || target.state != "active" {
        return Ok(false);
    }
    if studio.db.bot_turns_today(&target.id)? >= target.limits.max_turns_per_day {
        return Ok(false);
    }
    if let Some(model) = target.models.first() {
        if let Ok(Some(q)) = quota_of(studio, model) {
            if q.used_percent >= target.limits.quota_stop_percent as f64 {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

struct DelegationPlan {
    target: Bot,
    depth: i64,
    chain: Vec<String>,
    room_id: Option<String>,
}

/// Guardas de una delegación propuesta, sin efectos. `None` si no puede hacerse.
fn plan_delegation(
    studio: &Studio,
    from_bot: &Bot,
    parent_task: &BotTask,
    proposed: &protocol::ProposedDelegation,
    room_id_override: Option<&str>,
) -> Result<Option<DelegationPlan>> {
    if !from_bot.capabilities.can_delegate {
        return Ok(None);
    }
    let Some(target) = find_target_bot(studio, &proposed.target_bot)? else {
        return Ok(None);
    };
    if target.id == from_bot.id {
        return Ok(None);
    }
    let (depth, mut chain, inherited_room) = delegation_lineage(studio, &from_bot.id, parent_task)?;
    let room_id = room_id_override.map(str::to_owned).or(inherited_room);

    // En sala solo se delega a otro miembro de la misma sala.
    if let Some(rid) = room_id.as_deref() {
        if let Ok(room) = studio.db.get_bot_room(rid) {
            if !room.member_ids.contains(&target.id) {
                return Ok(None);
            }
        }
    }

    // Guardas estrictas: depth <= 2 y bloqueo de ciclos (A -> B -> A o auto-delegación).
    if depth > MAX_DELEGATION_DEPTH || chain.iter().any(|id| id == &target.id) {
        return Ok(None);
    }
    chain.push(target.id.clone());
    Ok(Some(DelegationPlan { target, depth, chain, room_id }))
}

fn handle_proposed_delegation(
    studio: &Arc<Studio>,
    from_bot: &Bot,
    parent_task: &BotTask,
    source_message_id: &str,
    proposed: &protocol::ProposedDelegation,
    room_id_override: Option<&str>,
) -> Result<Option<BotDelegation>> {
    let Some(DelegationPlan { target, depth, chain, room_id }) = plan_delegation(studio, from_bot, parent_task, proposed, room_id_override)? else {
        return Ok(None);
    };

    let delegation = studio.db.create_bot_delegation(
        &from_bot.id,
        &target.id,
        &parent_task.id,
        room_id.as_deref(),
        depth,
        &proposed.brief,
        &proposed.files,
        proposed.return_to_me,
        Some(source_message_id),
        &chain,
        "pending_confirm",
    )?;

    if from_bot.capabilities.delegation_mode == "auto" && target_allows_auto_execution(studio, &target).unwrap_or(false) {
        if let Ok(started) = execute_delegation_locked(studio, &delegation) {
            return Ok(Some(started));
        }
    }

    studio.bots.emit_global(
        studio,
        json!({
            "type": "delegation_proposed",
            "delegationId": delegation.id,
            "fromBotId": delegation.from_bot_id,
            "toBotId": delegation.to_bot_id,
            "roomId": delegation.room_id,
        }),
    );
    studio.bots.changed(studio, &from_bot.id);
    if let Some(rid) = delegation.room_id.as_deref() {
        studio.bots.room_changed(studio, rid);
    }
    Ok(Some(delegation))
}

/// Ejecuta una delegación validada: copia segura de archivos, encola tarea hija y emite `delegation_started`.
/// Llamar con `gate` tomado.
fn execute_delegation_locked(studio: &Arc<Studio>, del: &BotDelegation) -> Result<BotDelegation> {
    if global_paused(studio) {
        bail!("La pausa global de Bots está activa. Reanúdala para confirmar la delegación.");
    }
    if del.depth > MAX_DELEGATION_DEPTH {
        bail!("Se alcanzó la profundidad máxima de delegación ({MAX_DELEGATION_DEPTH}).");
    }
    if del.from_bot_id == del.to_bot_id {
        bail!("Un bot no puede delegarse una tarea a sí mismo.");
    }
    let from_bot = studio.db.get_bot(&del.from_bot_id)?;
    let to_bot = studio.db.get_bot(&del.to_bot_id)?;
    if to_bot.state != "active" {
        bail!("{} está en pausa. Reanúdalo para recibir la delegación.", to_bot.name);
    }

    // Paso seguro de archivos desde bots/<from>/work/ hacia bots/<to>/work/recibidos/de-<from_slug>/.
    let mut copied_files: Vec<String> = vec![];
    if !del.attachments.is_empty() {
        if !from_bot.capabilities.files || !to_bot.capabilities.files {
            bail!("Alguno de los bots tiene desactivada la capacidad de trabajar con archivos.");
        }
        let data_dir = studio.db.data_dir().ok_or_else(|| anyhow!("Duovra no tiene carpeta de datos."))?;
        let from_work = studio.db.get_project(&from_bot.project_id)?.path;
        let to_work = studio.db.get_project(&to_bot.project_id)?.path;
        copied_files = home::handoff_files(
            &data_dir,
            &from_bot.id,
            from_work.as_ref(),
            &from_bot.name,
            &to_bot.id,
            to_work.as_ref(),
            &del.attachments,
        )?;
    }

    let (source, prompt) = if let Some(rid) = del.room_id.as_deref() {
        let room = studio.db.get_bot_room(rid)?;
        let mut members = vec![];
        for mid in &room.member_ids {
            if let Ok(b) = studio.db.get_bot(mid) {
                members.push(b);
            }
        }
        let recent = studio.db.list_bot_room_messages(rid, 16)?;
        let memories = match to_bot.conversation_id.as_deref() {
            Some(cid) => studio.db.list_memories(cid, false).unwrap_or_default(),
            None => vec![],
        };
        let base_room_prompt = rooms::build_room_prompt(&room, &to_bot, &members, &recent, &memories, &copied_files);
        let full = format!(
            "{base_room_prompt}\n\n[Delegated task from {}]: {}",
            from_bot.name, del.brief
        );
        (format!("room:{rid}:delegation:{}", del.id), full)
    } else {
        let mut full = format!("Encargo delegado por {}:\n{}", from_bot.name, del.brief);
        if !copied_files.is_empty() {
            full.push_str("\n\nArchivos entregados en tu carpeta de trabajo:");
            for f in &copied_files {
                full.push_str(&format!("\n- {f}"));
            }
        }
        (format!("delegation:{}", del.id), full)
    };

    let child_task = studio.db.add_bot_task_with_source(&to_bot.id, &source, &prompt, &[])?;
    let updated = studio.db.mark_bot_delegation_running(&del.id, &child_task.id, &copied_files)?;

    studio.bots.emit_global(
        studio,
        json!({
            "type": "delegation_started",
            "delegationId": updated.id,
            "fromBotId": updated.from_bot_id,
            "toBotId": updated.to_bot_id,
            "parentTaskId": updated.parent_task_id,
            "childTaskId": updated.child_task_id,
            "roomId": updated.room_id,
            "depth": updated.depth,
        }),
    );
    dispatch(studio);
    studio.bots.changed(studio, &from_bot.id);
    studio.bots.changed(studio, &to_bot.id);
    if let Some(rid) = updated.room_id.as_deref() {
        studio.bots.room_changed(studio, rid);
    }
    Ok(updated)
}

/// Cierra una delegación cuando termina su `child_task`, emite `delegation_finished` y devuelve resultado si `return_to_me`.
fn settle_delegation_if_child(
    studio: &Arc<Studio>,
    child_task: &BotTask,
    to_bot: &Bot,
    final_status: &str,
    result_summary: Option<&str>,
    result_artifacts: &[BotDelegationArtifact],
) -> Result<()> {
    let Some(del) = studio.db.delegation_by_child_task(&child_task.id)? else {
        return Ok(());
    };
    if del.status != "running" {
        return Ok(());
    }
    let updated = studio.db.finish_bot_delegation(&del.id, final_status, result_summary, result_artifacts)?;
    studio.bots.emit_global(
        studio,
        json!({
            "type": "delegation_finished",
            "delegationId": updated.id,
            "fromBotId": updated.from_bot_id,
            "toBotId": updated.to_bot_id,
            "parentTaskId": updated.parent_task_id,
            "childTaskId": updated.child_task_id,
            "roomId": updated.room_id,
            "status": updated.status,
            "resultSummary": updated.result_summary,
            "askedUser": updated.asked_user,
            "artifacts": updated.result_artifacts,
        }),
    );

    // Entrega de vuelta al bot origen en chat 1-a-1 (en sala ya quedó publicado en la propia sala).
    if final_status == "done" && updated.return_to_me && updated.room_id.is_none() && !global_paused(studio) {
        if let Ok(from_bot) = studio.db.get_bot(&updated.from_bot_id) {
            if from_bot.state == "active" {
                let mut returned_files: Vec<String> = vec![];
                if !result_artifacts.is_empty() && from_bot.capabilities.files && to_bot.capabilities.files {
                    if let (Some(data_dir), Ok(to_proj), Ok(from_proj)) = (
                        studio.db.data_dir(),
                        studio.db.get_project(&to_bot.project_id),
                        studio.db.get_project(&from_bot.project_id),
                    ) {
                        let rels: Vec<String> = result_artifacts.iter().take(5).map(|a| a.path.clone()).collect();
                        returned_files = home::handoff_files(
                            &data_dir,
                            &to_bot.id,
                            to_proj.path.as_ref(),
                            &to_bot.name,
                            &from_bot.id,
                            from_proj.path.as_ref(),
                            &rels,
                        )
                        .unwrap_or_default();
                    }
                }
                let mut prompt = format!(
                    "{} completó el encargo que le delegaste.\nResumen: {}",
                    to_bot.name,
                    result_summary.unwrap_or("Completado.")
                );
                if !returned_files.is_empty() {
                    prompt.push_str("\nArchivos devueltos en tu carpeta de trabajo:");
                    for f in &returned_files {
                        prompt.push_str(&format!("\n- {f}"));
                    }
                }
                prompt.push_str("\n\nPresenta el resultado al usuario con claridad sin volver a delegar esta tarea.");
                let _ = studio.db.add_bot_task_with_source(
                    &from_bot.id,
                    &format!("delegation_return:{}", updated.id),
                    &prompt,
                    &[],
                );
            }
        }
    }

    studio.bots.changed(studio, &updated.from_bot_id);
    studio.bots.changed(studio, &updated.to_bot_id);
    if let Some(rid) = updated.room_id.as_deref() {
        studio.bots.room_changed(studio, rid);
    }
    Ok(())
}

/// Confirma en 1 clic una delegación pendiente.
pub fn confirm_delegation(studio: &Arc<Studio>, delegation_id: &str) -> Result<BotDelegation> {
    let _gate = studio.bots.gate.lock();
    let del = studio.db.get_bot_delegation(delegation_id)?;
    if del.status != "pending_confirm" {
        bail!("Esta delegación ya fue resuelta.");
    }
    execute_delegation_locked(studio, &del)
}

/// Cancela una delegación pendiente de confirmación.
pub fn cancel_delegation(studio: &Arc<Studio>, delegation_id: &str) -> Result<BotDelegation> {
    let _gate = studio.bots.gate.lock();
    let del = studio.db.get_bot_delegation(delegation_id)?;
    if del.status != "pending_confirm" {
        bail!("Esta delegación ya no está pendiente.");
    }
    let updated = studio.db.finish_bot_delegation(delegation_id, "cancelled", None, &[])?;
    studio.bots.changed(studio, &updated.from_bot_id);
    studio.bots.changed(studio, &updated.to_bot_id);
    if let Some(rid) = updated.room_id.as_deref() {
        studio.bots.room_changed(studio, rid);
    }
    Ok(updated)
}

/// Encola un encargo directo iniciado por el usuario al mencionar `@OtroBot` dentro de un chat 1-a-1.
pub fn send_mention_delegation(
    studio: &Arc<Studio>,
    from_bot_id: &str,
    to_bot_id: &str,
    text: &str,
    attachments: &[String],
) -> Result<BotDelegation> {
    let _gate = studio.bots.gate.lock();
    let text = text.trim();
    if text.is_empty() && attachments.is_empty() {
        bail!("El mensaje está vacío.");
    }
    if from_bot_id == to_bot_id {
        bail!("Elige otro bot distinto para delegar el encargo.");
    }
    let from_bot = studio.db.get_bot(from_bot_id)?;
    let to_bot = studio.db.get_bot(to_bot_id)?;
    let to_work = studio.db.get_project(&to_bot.project_id)?.path;
    let copies = home::receive(to_work.as_ref(), attachments)?;

    let parent_task = studio
        .db
        .list_bot_tasks(from_bot_id, 1)?
        .into_iter()
        .last()
        .map(Ok)
        .unwrap_or_else(|| {
            let t = studio.db.add_bot_task_with_source(from_bot_id, "mention_origin", text, &[])?;
            studio.db.change_bot_task(&t, &TaskChange { state: "done", summary: Some("Encargo pasado por mención"), ..Default::default() })?;
            studio.db.get_bot_task(&t.id)
        })?;

    let del = studio.db.create_bot_delegation(
        &from_bot.id,
        &to_bot.id,
        &parent_task.id,
        None,
        1,
        text,
        &[],
        false,
        None,
        &[from_bot.id.clone(), to_bot.id.clone()],
        "pending_confirm",
    )?;

    let prompt = format!("Encargo desde la conversación con {}:\n{text}", from_bot.name);
    let child_task = studio.db.add_bot_task_with_source(&to_bot.id, &format!("delegation:{}", del.id), &prompt, &copies)?;
    let updated = studio.db.mark_bot_delegation_running(&del.id, &child_task.id, &[])?;
    studio.bots.emit_global(
        studio,
        json!({
            "type": "delegation_started",
            "delegationId": updated.id,
            "fromBotId": updated.from_bot_id,
            "toBotId": updated.to_bot_id,
            "parentTaskId": updated.parent_task_id,
            "childTaskId": updated.child_task_id,
            "roomId": null,
            "depth": 1,
        }),
    );
    dispatch(studio);
    studio.bots.changed(studio, &from_bot.id);
    studio.bots.changed(studio, &to_bot.id);
    Ok(updated)
}

fn schedule_retry(studio: &Arc<Studio>, bot: &Bot, task_id: &str) -> Result<()> {
    let expected = studio.db.get_bot_task(task_id)?.revision;
    let (weak, bot_id, task_id) = (Arc::downgrade(studio), bot.id.clone(), task_id.to_owned());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(RETRY_DELAY).await;
        let Some(studio) = weak.upgrade().filter(|s| !s.closing()) else { return };
        let _gate = studio.bots.gate.lock();
        // Si el usuario ya decidió otra cosa, la revisión es distinta y no hay nada que reintentar.
        let Ok(task) = studio.db.get_bot_task(&task_id) else { return };
        if global_paused(&studio) {
            return;
        }
        if task.revision == expected && task.wait_reason.as_deref() == Some("retry")
            && studio.db.change_bot_task(&task, &TaskChange { state: "running", ..Default::default() }).unwrap_or(false) {
            let _ = turn(&studio, &bot_id, &task_id, "retry", None);
        }
        studio.bots.changed(&studio, &bot_id);
    });
    Ok(())
}

/// Tarea parada sobre la que el usuario puede decidir.
fn parked(studio: &Studio, bot: &Bot) -> Result<BotTask> {
    studio.db.active_bot_task(&bot.id)?.filter(|t| t.state != "running" && !studio.bots.busy(studio, bot))
        .ok_or_else(|| anyhow!("La tarea ya no está esperando."))
}

/// «Continuar»: otro tramo de turnos y minutos para la tarea parada, en un clic.
pub fn proceed(studio: &Arc<Studio>, bot_id: &str) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    proceed_locked(studio, bot_id)
}

fn proceed_locked(studio: &Arc<Studio>, bot_id: &str) -> Result<()> {
    if global_paused(studio) {
        bail!("La pausa global de Bots está activa. Reanúdala para continuar.");
    }
    let bot = studio.db.get_bot(bot_id)?;
    let task = parked(studio, &bot)?;
    let reason = match studio.db.list_bot_runs(&task.id)?.last() {
        None => "start",
        Some(run) if run.outcome.as_deref() == Some("done") => "continue",
        Some(_) => "retry",
    };
    studio.db.set_bot_state(bot_id, "active")?;
    studio.db.grant_bot_task(&task.id)?;
    set(studio, &task, TaskChange { state: "running", ..Default::default() })?;
    turn(studio, bot_id, &task.id, reason, None)?;
    studio.bots.changed(studio, bot_id);
    Ok(())
}

/// Acepta el modelo de respaldo ofrecido.
pub fn switch(studio: &Arc<Studio>, bot_id: &str) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    if global_paused(studio) {
        bail!("La pausa global de Bots está activa. Reanúdala para continuar.");
    }
    let bot = studio.db.get_bot(bot_id)?;
    let task = parked(studio, &bot)?;
    if task.model_position + 1 >= bot.models.len() as i64 {
        bail!("Este bot no tiene más modelos de respaldo.");
    }
    let reason = if studio.db.list_bot_runs(&task.id)?.is_empty() { "start" } else { "fallback" };
    studio.db.set_bot_state(bot_id, "active")?;
    studio.db.set_bot_task_model(&task.id, task.model_position + 1)?;
    set(studio, &task, TaskChange { state: "running", ..Default::default() })?;
    turn(studio, bot_id, &task.id, reason, None)?;
    studio.bots.changed(studio, bot_id);
    Ok(())
}

/// Detiene el turno y pausa el bot. No empieza nada más hasta que el usuario lo reanude.
pub async fn stop(studio: &Arc<Studio>, bot_id: &str) -> Result<()> {
    let run = {
        let _gate = studio.bots.gate.lock();
        let bot = studio.db.get_bot(bot_id)?;
        studio.db.set_bot_state(bot_id, "paused")?;
        let run = studio.bots.run_of(studio, &bot);
        if run.is_none() {
            if let Some(task) = studio.db.active_bot_task(bot_id)?.filter(|t| t.wait_reason.as_deref() == Some("retry")) {
                let error = task.error.clone();
                set(studio, &task, TaskChange { state: "review", error: error.as_deref(), ..Default::default() })?;
            }
        }
        studio.bots.changed(studio, bot_id);
        run
    };
    if let Some(run) = run {
        // Si terminó mientras tanto, su cierre ya encuentra el bot en pausa.
        if let Err(err) = studio.cancel(&run).await {
            if studio.run(&run).is_some_and(|r| !r.is_finished()) { return Err(err); }
        }
    }
    Ok(())
}

/// Reanuda el bot. La tarea que quedó a medias sigue si el usuario la había detenido.
pub fn resume(studio: &Arc<Studio>, bot_id: &str) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    studio.db.set_bot_state(bot_id, "active")?;
    if !global_paused(studio) && studio.db.active_bot_task(bot_id)?.is_some_and(|t| t.state == "review" && t.error.is_none()) {
        return proceed_locked(studio, bot_id);
    }
    dispatch(studio);
    studio.bots.changed(studio, bot_id);
    Ok(())
}

/// Quita una tarea: de la cola, o la parada. Si llegó a responder cuenta como hecha.
pub fn close(studio: &Arc<Studio>, task_id: &str) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    let task = studio.db.get_bot_task(task_id)?;
    let bot = studio.db.get_bot(&task.bot_id)?;
    if task.state == "running" || (task.state != "queued" && studio.bots.busy(studio, &bot)) {
        bail!("Detén el bot antes de cerrar la tarea.");
    }
    let last = studio.db.list_bot_runs(task_id)?.pop();
    let state = match last.as_ref().and_then(|r| r.outcome.as_deref()) {
        Some("done") => "done",
        Some("failed") => "failed",
        _ => "cancelled",
    };
    set(studio, &task, TaskChange { state, error: task.error.as_deref(), ..Default::default() })?;
    dispatch(studio);
    studio.bots.changed(studio, &task.bot_id);
    Ok(())
}
