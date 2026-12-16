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

use super::{failover, home, limits, policy, protocol, Finished};
use crate::agents::{SendRequest, Studio};
use crate::db::bots::{Bot, BotModel, BotTask, RunClose, TaskChange};
use crate::util::now_ms;

pub const GLOBAL_PAUSE_SETTING: &str = "bots.globalPaused";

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
            let conversation = studio.db.ensure_bot_conversation(&bot)?;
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
    if let Some(reply) = &reply {
        if bot.capabilities.auto_memory {
            let current = studio.db.list_memories(&message.conversation_id, true)?;
            let (add, archive) = (protocol::accept(&reply.remember, &current), protocol::retract(&reply.forget, &current));
            if !add.is_empty() || !archive.is_empty() {
                studio.db.import_memories(&message.conversation_id, &message.id, &add, &archive)?;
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
        }
    }
    let task = studio.db.get_bot_task(&run.task_id)?;
    if !matches!(task.state.as_str(), "running" | "waiting") {
        return Ok(()); // El usuario la cerró mientras terminaba.
    }
    if outcome == "cancelled" || outcome == "interrupted" {
        return set(studio, &task, TaskChange { state: "review", ..Default::default() });
    }
    if let Some(failure) = failure {
        let has_next = (task.model_position + 1) < bot.models.len() as i64;
        let stopped = bot.state != "active" || global_paused(studio);
        return match failover::decide(failure, had_effects, run.reason == "retry", has_next, &bot.fallback_mode) {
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
    }
    let summary = reply.as_ref().and_then(|r| r.summary.as_deref()).map(str::trim).filter(|s| !s.is_empty())
        .map(|s| s.chars().take(200).collect::<String>());
    let summary = summary.as_deref();
    let asks_user = protocol::asks_for_user_input(&message.content);
    match reply.map(|r| r.status) {
        Some(protocol::Status::Done) => set(studio, &task, TaskChange { state: "done", summary, ..Default::default() }),
        None if !had_effects && asks_user => set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("question"), summary, ..Default::default() }),
        None => set(studio, &task, TaskChange { state: "done", summary, ..Default::default() }),
        Some(protocol::Status::Blocked) => set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("question"), summary, ..Default::default() }),
        Some(protocol::Status::Continue) if asks_user => {
            // El modelo pidió información o requisitos al usuario pero marcó `continue`:
            // pausa de inmediato en «Espera tu respuesta» sin disparar un turno 2 duplicado.
            set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("question"), summary, ..Default::default() })
        }
        Some(protocol::Status::Continue) if bot.state != "active" || global_paused(studio) => set(studio, &task, TaskChange { state: "review", summary, ..Default::default() }),
        Some(protocol::Status::Continue) => {
            // Dos turnos seguidos topando con rechazos automáticos: insistir solo gastaría los que quedan.
            let runs = studio.db.list_bot_runs(&task.id)?;
            let stuck = runs.len() >= 2 && runs[runs.len() - 2..].iter().all(|r| r.auto_denied > 0);
            if stuck {
                return set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("question"), summary, error: Some(STUCK), ..Default::default() });
            }
            set(studio, &task, TaskChange { state: "running", summary, ..Default::default() })?;
            turn(studio, &bot.id, &task.id, "continue", None)
        }
    }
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
