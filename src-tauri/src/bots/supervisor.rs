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

use super::{failover, home, limits, policy, protocol, rooms, settings, Finished};
use crate::agents::{SendRequest, Studio};
use crate::db::bots::{Bot, BotDelegation, BotDelegationArtifact, BotModel, BotRoomArtifact, BotRoomTeamRun, BotTask, RunClose, TaskChange};
use crate::util::now_ms;

pub const GLOBAL_PAUSE_SETTING: &str = "bots.globalPaused";

pub fn max_delegation_depth(studio: &Studio) -> i64 {
    settings::max_delegation_depth(&studio.db)
}

#[cfg(not(test))]
const RETRY_DELAY: Duration = Duration::from_secs(30);
#[cfg(test)]
const RETRY_DELAY: Duration = Duration::from_millis(200);

const UNSETTLED: &str = "Duovra no pudo cerrar este turno.";
const UNPUBLISHED: &str = "No se pudo guardar la respuesta en la sala.";
/// Motivo con el que un compañero consultado devuelve el turno si sus límites no le dejan trabajar.
const OUT_OF_QUOTA: &str = "Ha llegado a su límite de uso.";
const MAX_ANSWER_CHARS: usize = 16_000;
const LOOPING: &str = "El bot ha repetido tres veces lo mismo sin avanzar y Duovra lo ha detenido.";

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
                let runs = stop_locked(studio, &bot, Stop::Pause)?;
                if !runs.is_empty() {
                    active_runs.extend(runs);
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
    cancel_runs(studio, runs_to_cancel).await
}

pub(super) async fn cancel_runs(studio: &Arc<Studio>, runs: Vec<String>) -> Result<()> {
    let mut failed = None;
    for run in runs {
        // Si terminó mientras tanto, su cierre ya encuentra la tarea cancelada.
        if let Err(err) = studio.cancel(&run).await {
            if studio.run(&run).is_some_and(|r| !r.is_finished()) {
                failed = Some(err);
            }
        }
    }
    failed.map_or(Ok(()), Err)
}

/// Encola una tarea disparada por una rutina programada o vigilada (0 tokens si está en pausa global).
pub fn enqueue_scheduled(studio: &Arc<Studio>, bot_id: &str, routine_id: &str, prompt: &str) -> Result<bool> {
    let _gate = studio.bots.gate.lock();
    if global_paused(studio) {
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

/// Mensaje del usuario con los archivos que ha elegido. La copia va con `gate` tomado: dos envíos seguidos
/// conservan su orden, no se pisan una copia y ninguno llega a un bot que se está eliminando.
pub fn send_files(studio: &Arc<Studio>, bot_id: &str, text: &str, files: &[String]) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    let work = studio.db.get_project(&studio.db.get_bot(bot_id)?.project_id)?.path;
    let copies = home::receive(work.as_ref(), files)?;
    send_locked(studio, bot_id, text, &copies).inspect_err(|_| home::discard(&copies))
}

#[cfg(test)]
pub fn send(studio: &Arc<Studio>, bot_id: &str, text: &str, attachments: &[String]) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    send_locked(studio, bot_id, text, attachments)
}

/// Mensaje nuevo: otra tarea en la cola. Escribir después de un error es pasar página, así que cierra la fallida.
/// Con `gate` tomado.
fn send_locked(studio: &Arc<Studio>, bot_id: &str, text: &str, attachments: &[String]) -> Result<()> {
    let text = text.trim();
    if text.is_empty() && attachments.is_empty() {
        bail!("El mensaje está vacío");
    }
    close_failed(studio, bot_id)?;
    match asked_delegation(studio, bot_id)? {
        // Lo último que hizo fue preguntar por un encargo de otro bot: esto es la respuesta y el encargo sigue.
        Some(del) => {
            let task = studio.db.add_bot_task_with_source(bot_id, &format!("delegation:{}", del.id), text, attachments)?;
            studio.db.mark_bot_delegation_running(&del.id, &task.id, &del.copied_files)?;
            studio.bots.changed(studio, &del.from_bot_id);
        }
        None => {
            studio.db.add_bot_task(bot_id, text, attachments)?;
        }
    }
    dispatch(studio);
    studio.bots.changed(studio, bot_id);
    Ok(())
}

/// Encargo de otro bot, fuera de las salas, que quedó pendiente de una respuesta del usuario.
fn asked_delegation(studio: &Studio, bot_id: &str) -> Result<Option<BotDelegation>> {
    let Some(last) = studio.db.list_bot_tasks(bot_id, 1)?.pop().filter(|t| t.state == "done") else { return Ok(None) };
    Ok(studio.db.delegation_by_child_task(&last.id)?.filter(|d| d.asked_user && d.status == "done" && d.room_id.is_none()))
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
    for bot in bots {
        if studio.db.busy_bots().unwrap_or(i64::MAX) >= max_concurrent(studio) {
            return;
        }
        // Un turno recién detenido tarda un momento en cerrarse: su cierre vuelve a despachar.
        if !matches!(studio.db.active_bot_task(&bot.id), Ok(None)) || studio.bots.busy(studio, &bot) {
            continue;
        }
        let Ok(Some(task)) = studio.db.next_bot_task(&bot.id) else { continue };
        if studio.db.begin_bot_task(&task).unwrap_or(false) {
            let started = turn(studio, &bot.id, &task.id, "start");
            let _ = review_unstarted(studio, &bot.id, &task.id, started);
            studio.bots.changed(studio, &bot.id);
        }
    }
}

/// `helped`: ayuda ya resuelta que pidió esta tarea en una sala. `last_turn`: cuándo empezó su último turno.
fn prompt(task: &BotTask, reason: &str, helped: &[(BotDelegation, String)], last_turn: i64) -> (String, Vec<String>) {
    let original = || if task.prompt.is_empty() { "Mira los archivos adjuntos.".to_owned() } else { task.prompt.clone() };
    let fresh = helped.last().filter(|(del, _)| del.finished_at.is_some_and(|at| at > last_turn));
    match (reason, fresh) {
        ("start", _) => (original(), task.attachments.clone()),
        ("continue" | "answer", Some((_, note))) => (format!("{note}\n\nSigue con tu tarea por donde la dejaste y termínala. No vuelvas a pedírselo."), vec![]),
        ("continue" | "answer", None) => (format!("Continúa con la tarea por donde la dejaste y resuélvela de punta a punta con tus herramientas. Tarea: {}", original()), vec![]),
        _ => {
            let notes: String = helped.iter().map(|(_, note)| format!("\n\n{note}")).collect();
            (format!("El turno anterior no terminó. Comprueba lo que ya está hecho, no lo repitas y completa la tarea: {}{notes}", original()), task.attachments.clone())
        }
    }
}

/// Consultas de sala ya resueltas de una tarea, contadas a quien preguntó.
fn helped(studio: &Studio, task: &BotTask) -> Result<Vec<(BotDelegation, String)>> {
    let mut out = vec![];
    for del in studio.db.delegations_of_task(&task.id)?.into_iter().filter(|d| d.room_id.is_some() && d.finished_at.is_some()) {
        let name = studio.db.get_bot(&del.to_bot_id).map_or_else(|_| "Tu compañero".to_owned(), |b| b.name);
        let note = match (del.status.as_str(), &del.answer) {
            ("done", Some(answer)) => format!("{name} responde a tu consulta:\n{answer}"),
            ("cancelled", _) => format!("{name} no ha podido responder a tu consulta: el usuario lo ha detenido. Termina sin su ayuda."),
            _ => format!("{name} no ha podido responder a tu consulta. Motivo: {} Termina sin su ayuda y di qué ha quedado sin comprobar.",
                del.result_summary.as_deref().unwrap_or("no estaba disponible.")),
        };
        out.push((del, note));
    }
    Ok(out)
}

/// Cuenta con la que trabaja un modelo: la suya o la activa en Duovra.
pub(super) fn target_of(studio: &Studio, model: &BotModel) -> Result<crate::agents::queue::ProviderTarget> {
    match model.account_id.as_deref() {
        Some(id) => studio.provider_target(&model.agent, Some(id)),
        None => studio.active_provider_target(&model.agent),
    }
}

pub fn quota_of(studio: &Studio, model: &BotModel) -> Result<Option<limits::Quota>> {
    let target = target_of(studio, model)?;
    let stored = studio.db.get_setting(&format!("quota.{}", model.agent)).unwrap_or(Value::Null);
    // Claude Code guarda la cuota por cuenta; Codex, por carpeta de configuración.
    let key = if model.agent == "codex" { &target.config_dir } else { &target.account_id };
    // Un alias (`default`) no dice a qué familia pertenece: cuenta el modelo al que lo resuelve la CLI.
    let real = crate::agents::capabilities::catalog_resolution(studio, &model.agent, target.config_dir.as_deref(), &model.model);
    Ok(limits::quota_reading(&model.agent, &stored, key.as_deref().unwrap_or("default"), real.as_deref().unwrap_or(&model.model), now_ms()))
}

/// Cuándo se renueva la cuota de un modelo que la agotó. `None` si la última lectura no lo refleja: su hora
/// sería la de otra ventana que no es la que lo tiene parado.
pub(super) fn quota_renewal(studio: &Studio, model: &BotModel) -> Option<i64> {
    quota_of(studio, model).ok().flatten().filter(|q| q.used_percent >= 99.0)?.resets_at
}

/// Último catálogo leído del proveedor de ese modelo.
pub(super) fn known_models(studio: &Studio, model: &BotModel) -> Option<Vec<Value>> {
    let target = target_of(studio, model).ok()?;
    crate::agents::capabilities::known_models(studio, &model.agent, target.config_dir.as_deref())
}

/// Comprueba los límites y lanza un turno de una tarea en estado `running`. Con `gate` tomado.
fn turn(studio: &Arc<Studio>, bot_id: &str, task_id: &str, reason: &str) -> Result<()> {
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
            let effective_limits = settings::effective_limits(&studio.db, &bot.limits);
            let verdict = limits::check(&effective_limits, &task, &runs, studio.db.bot_turns_today(bot_id)?, quota);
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
            let team_run = room_id
                .as_deref()
                .and_then(|_| team_run_of_task(studio, task.clone()).ok().flatten());
            let artifact_dir = team_run
                .as_ref()
                .and_then(|r| r.run_dir.clone())
                .filter(|d| std::path::Path::new(d).is_dir())
                .unwrap_or_else(|| work.clone());
            let work_before = home::snapshot_work(artifact_dir.as_ref());
            let meta_before = home::snapshot_meta_files(work.as_ref());
            let (prompt, attachments) = prompt(&task, reason, &helped(studio, &task)?, runs.last().map_or(0, |r| r.started_at));
            let effort = if team_run.is_some() {
                settings::default_team_specialist_effort(&model.agent, &model.model, model.effort.as_deref(), known_models(studio, model).as_deref())
            } else {
                model.effort.clone()
            };
            let request = SendRequest {
                conversation_id: conversation, agent: model.agent.clone(), model: model.model.clone(), effort,
                text: prompt, attachments, speed: None, permissions: Some(policy::turn_permissions(&model.agent, &bot.permission_level, bot.capabilities.commands)?),
                purpose: None, work_mode: None, approved_plan: None, review: None, provider_command: false, ahead_of_queue: false, interrupted: None,
            };
            let mut started = studio.start_bot_turn(request, target)?;
            if let Some(run_id) = started["runId"].as_str() {
                studio.bots.record_turn_snapshots(run_id, artifact_dir, work_before, meta_before);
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
                let message = reason_of(&err);
                set(studio, &task, TaskChange { state: "review", error: Some(&message), ..Default::default() })?;
                settle_failed(studio, task_id, &bot, &message);
                return Ok(());
            }
        };
        let wait = |why: &'static str, resume_at: Option<i64>| -> Result<()> {
            set(studio, &task, TaskChange { state: "waiting", wait_reason: Some(why), resume_at, ..Default::default() })?;
            settle_failed(studio, task_id, &bot, OUT_OF_QUOTA);
            if why == "quota" && requester_of(studio, &task).is_none() {
                rooms::pause_team_run_quota_locked(studio, &task, &bot, resume_at);
            }
            Ok(())
        };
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

/// Un turno que no llegó a empezar deja su tarea para revisar, con el motivo: sin él, seguiría «en marcha»
/// y ocuparía al bot para siempre. Devuelve el mismo resultado. Con `gate` tomado.
fn review_unstarted(studio: &Arc<Studio>, bot_id: &str, task_id: &str, started: Result<()>) -> Result<()> {
    if let Err(err) = &started {
        let error = reason_of(err);
        let review = TaskChange { state: "review", error: Some(&error), ..Default::default() };
        if let Err(err) = studio.db.get_bot_task(task_id).and_then(|task| set(studio, &task, review)) {
            eprintln!("No se pudo dejar para revisar la tarea {task_id}: {}", reason_of(&err));
        }
        if let Ok(bot) = studio.db.get_bot(bot_id) {
            settle_failed(studio, task_id, &bot, &error);
        }
    }
    started
}

/// Fin de un turno ya guardado.
pub(super) fn settle(studio: &Arc<Studio>, end: Finished) {
    if studio.closing() {
        return; // Al reabrir, `recover_bots` la deja en revisión.
    }
    let _gate = studio.bots.gate.lock();
    if let Err(err) = settle_turn(studio, &end) {
        settle_broken(studio, &end, &reason_of(&err));
    }
    dispatch(studio);
    studio.bots.changed(studio, &end.bot_id);
}

/// Motivo de un error para enseñarlo, sin credenciales.
pub(super) fn reason_of(err: &anyhow::Error) -> String {
    crate::agents::redact_secrets(&format!("{err:#}"))
}

/// Duovra no pudo cerrar el turno. La tarea queda en revisión con el motivo y el flujo, si lo hay, fallido:
/// nada se queda «Pensando…» por un error que solo vería quien mire la consola.
fn settle_broken(studio: &Arc<Studio>, end: &Finished, reason: &str) {
    eprintln!("No se pudo cerrar el turno del bot: {reason}");
    let error = format!("{UNSETTLED} {reason}");
    let (Ok(Some(task)), Ok(bot)) = (studio.db.bot_task_of_message(&end.message.id), studio.db.get_bot(&end.bot_id)) else { return };
    let _ = set(studio, &task, TaskChange { state: "review", error: Some(&error), ..Default::default() });
    settle_failed(studio, &task.id, &bot, &error);
    // Si el error llegó con la tarea ya cerrada, lo que falla es avanzar.
    rooms::fail_team_run_of_locked(studio, &task, &error);
}

/// Guarda lo que el bot aprendió en el turno. Es un extra del cierre: cada parte va por su cuenta y un
/// error no impide terminar la tarea, publicar la respuesta ni seguir el flujo.
fn learn(studio: &Studio, bot: &Bot, message_id: &str, reply: Option<&protocol::Reply>, files: (Option<String>, Option<(Option<String>, String)>)) {
    let (file_soul, file_memory) = files;
    for (what, saved) in [
        ("los recuerdos", learn_memories(studio, bot, message_id, reply, file_memory)),
        ("el SOUL", learn_soul(studio, bot, message_id, reply, file_soul)),
    ] {
        if let Err(err) = saved {
            eprintln!("No se pudieron guardar {what} del bot: {}", reason_of(&err));
        }
    }
}

fn learn_memories(studio: &Studio, bot: &Bot, message_id: &str, reply: Option<&protocol::Reply>, file: Option<(Option<String>, String)>) -> Result<()> {
    let mut proposed = reply.map_or_else(Vec::new, protocol::Reply::all_remember);
    if let Some((before, after)) = file {
        proposed.extend(protocol::parse_memory_markdown(before.as_deref(), &after));
    }
    let forget: &[String] = reply.map_or(&[], |r| r.forget.as_slice());
    if proposed.is_empty() && forget.is_empty() {
        return Ok(());
    }
    let conversation = studio.db.ensure_bot_conversation(bot)?;
    studio.bots.register(&conversation);
    let current = studio.db.list_memories(&conversation, true)?;
    let (add, archive) = (protocol::accept(&proposed, &current), protocol::retract(forget, &current));
    if !add.is_empty() || !archive.is_empty() {
        studio.db.import_memories(&conversation, message_id, &add, &archive)?;
    }
    Ok(())
}

fn learn_soul(studio: &Studio, bot: &Bot, message_id: &str, reply: Option<&protocol::Reply>, file: Option<String>) -> Result<()> {
    let from_file = || file.as_deref().and_then(protocol::parse_soul_markdown).and_then(|u| protocol::accept_soul(Some(&u)));
    let Some((role, instructions)) = reply.and_then(|r| protocol::accept_soul(r.soul.as_ref())).or_else(from_file) else { return Ok(()) };
    if studio.db.update_bot_soul(&bot.id, role.as_deref(), instructions.as_deref())? {
        studio.db.record_bot_soul_update(
            message_id,
            &bot.id,
            &bot.role,
            &bot.instructions,
            role.as_deref().unwrap_or(&bot.role),
            instructions.as_deref().unwrap_or(&bot.instructions),
        )?;
    }
    Ok(())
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
    let project = studio.db.get_project(&bot.project_id).ok();
    let mut detected_artifacts: Vec<(String, u64, i64)> = vec![];
    let task = studio.db.get_bot_task(&run.task_id)?;
    let room_id = rooms::room_id_of_source(&task.source);
    let is_team_turn = rooms::team_run_of_source(&task.source).is_some();
    let is_blind_team_turn = is_team_turn
        && room_id
            .as_deref()
            .and_then(|rid| studio.db.get_bot_room(rid).ok())
            .is_some_and(|r| r.blind_ids.contains(&bot.id));

    if end.status == "done" && bot.capabilities.auto_memory && !is_blind_team_turn {
        // Doble vía de persistencia: bloque estructurado `duovra-bot` + escritura directa en `SOUL.md` / `MEMORY.md`.
        let files = project.as_ref().map(|p| home::read_meta_changes(p.path.as_ref(), &live.meta_before)).unwrap_or((None, None));
        learn(studio, &bot, &message.id, reply.as_ref(), files);
    }

    if !is_team_turn {
        if let Some(reply) = &reply {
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
    }
    let artifact_root = if !live.work_dir.is_empty() {
        Some(live.work_dir.as_str())
    } else {
        project.as_ref().map(|p| p.path.as_str())
    };
    if let Some(root) = artifact_root {
        let artifacts = home::detect_artifacts(root.as_ref(), &live.work_before, &message.items);
        if !artifacts.is_empty() {
            let _ = studio.db.record_bot_turn_artifacts(&bot.id, &run.task_id, Some(&message.id), &artifacts);
            detected_artifacts = artifacts;
        }
    }
    if !matches!(task.state.as_str(), "running" | "waiting") {
        return Ok(()); // El usuario la detuvo: `stop_locked` ya cerró lo que dependía de ella.
    }
    if outcome == "cancelled" || outcome == "interrupted" {
        set(studio, &task, TaskChange { state: "cancelled", ..Default::default() })?;
        if !rooms::on_team_turn_settled_locked(studio, &task, &bot, "cancelled", "", None, &[], None) {
            if let Some(rid) = room_id.as_deref() {
                studio.bots.room_changed(studio, rid);
                let _ = rooms::advance_room_queue_locked(studio, rid);
            }
        }
        let _ = settle_delegation_if_child(studio, &task, &bot, ChildEnd::cancelled());
        return Ok(());
    }
    if let Some(failure) = failure {
        let has_next = (task.model_position + 1) < bot.models.len() as i64;
        let stopped = global_paused(studio);
        let res = match failover::decide(failure, had_effects, run.reason == "retry", has_next, &bot.fallback_mode) {
            _ if stopped => set(studio, &task, TaskChange { state: "review", error: Some(error), ..Default::default() }),
            failover::Step::Retry => {
                set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("retry"), resume_at: Some(now_ms() + RETRY_DELAY.as_millis() as i64), error: Some(error), ..Default::default() })?;
                schedule_retry(studio, &bot, &task.id)
            }
            failover::Step::Switch => {
                studio.db.set_bot_task_model(&task.id, task.model_position + 1)?;
                turn(studio, &bot.id, &task.id, "fallback")
            }
            failover::Step::Offer => set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("fallback"), error: Some(error), ..Default::default() }),
            failover::Step::WaitQuota => {
                let resume_at = bot
                    .models
                    .get(task.model_position as usize)
                    .and_then(|m| quota_renewal(studio, m));
                let res = set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("quota"), resume_at, error: Some(error), ..Default::default() });
                if res.is_ok() && requester_of(studio, &task).is_none() {
                    rooms::pause_team_run_quota_locked(studio, &task, &bot, resume_at);
                }
                res
            }
            failover::Step::Limit => set(studio, &task, TaskChange { state: "waiting", wait_reason: Some("limit"), ..Default::default() }),
            failover::Step::Review => set(studio, &task, TaskChange { state: "review", error: Some(error), ..Default::default() }),
        };
        settle_failed(studio, &task.id, &bot, error);
        return res;
    }
    let proposed_consult = if is_team_turn {
        reply.as_ref().and_then(protocol::accept_consult)
    } else {
        None
    };
    let mut proposed_delegation = if is_team_turn {
        None
    } else {
        reply.as_ref().and_then(|r| protocol::accept_delegation(r.delegate.as_ref()))
    };
    let summary = reply.as_ref().and_then(|r| r.summary.as_deref()).map(str::trim).filter(|s| !s.is_empty())
        .map(|s| s.chars().take(200).collect::<String>())
        .or_else(|| protocol::fallback_summary(&message.content));
    let summary_ref = summary.as_deref();
    let asks_user = protocol::asks_for_user_input(&message.content);
    let requester = requester_of(studio, &task);
    // En modo Equipo, `consult` mantiene el turno abierto hasta que el miembro de apoyo responda.
    if let Some(req) = &proposed_consult {
        let asks = asks_user && reply.as_ref().is_some_and(|r| r.status == protocol::Status::Blocked);
        if !asks && !global_paused(studio) {
            let proposed = protocol::ProposedDelegation {
                target_bot: req.to_bot.clone(),
                brief: if req.instruction.trim().is_empty() { "Ayuda puntual con este encargo.".to_owned() } else { req.instruction.clone() },
                files: req.files.clone(),
                return_to_me: true,
            };
            if let Some(plan) = plan_delegation(studio, &bot, &task, &proposed, room_id.as_deref())? {
                set(studio, &task, TaskChange { state: "running", summary: summary_ref, ..Default::default() })?;
                return consult(studio, &bot, &task, &message.id, &proposed, plan);
            }
        }
    }
    // En una sala libre o consulta anidada, pedir ayuda a un compañero no cierra la tarea: sigue abierta hasta que responda.
    if let Some(proposed) = proposed_delegation.as_ref().filter(|_| room_id.is_some()) {
        let asks = asks_user && reply.as_ref().is_some_and(|r| r.status == protocol::Status::Blocked);
        let returns = proposed.return_to_me || requester.is_some();
        if returns && !asks && !global_paused(studio) {
            if let Some(plan) = plan_delegation(studio, &bot, &task, proposed, room_id.as_deref())? {
                set(studio, &task, TaskChange { state: "running", summary: summary_ref, ..Default::default() })?;
                return consult(studio, &bot, &task, &message.id, proposed, plan);
            }
        }
    }
    // En modo libre / 1-a-1, quien delega suele cerrar con `continue` o `blocked` porque espera al compañero.
    // Su turno acaba ahí igualmente.
    let hands_off = !asks_user && proposed_delegation.as_ref()
        .is_some_and(|p| matches!(plan_delegation(studio, &bot, &task, p, room_id.as_deref()), Ok(Some(_))));
    let mut task_completed = false;
    let status_res = match reply.map(|r| r.status) {
        Some(protocol::Status::Continue | protocol::Status::Blocked) if hands_off => {
            task_completed = true;
            set(studio, &task, TaskChange { state: "done", summary: summary_ref, ..Default::default() })
        }
        // Preguntar también es contestar: el turno acaba y la respuesta llega como otro mensaje, en el hilo
        // o en la sala. Con `continue`, además, evita un segundo turno repitiendo la pregunta.
        Some(status) if status == protocol::Status::Blocked || (status == protocol::Status::Continue && asks_user) => {
            task_completed = true;
            proposed_delegation = None; // Aún le falta un dato: no pasa el encargo a medias.
            // El motivo se conserva al cerrar: la tarjeta de la delegación dice que preguntó, no que acabó.
            set(studio, &task, TaskChange { state: "done", wait_reason: Some("question"), summary: summary_ref, ..Default::default() })
        }
        Some(protocol::Status::Done) => {
            task_completed = true;
            set(studio, &task, TaskChange { state: "done", summary: summary_ref, ..Default::default() })
        }
        None => {
            task_completed = true;
            let asked = !had_effects && asks_user;
            set(studio, &task, TaskChange { state: "done", wait_reason: asked.then_some("question"), summary: summary_ref, ..Default::default() })
        }
        Some(_) if global_paused(studio) => {
            set(studio, &task, TaskChange { state: "cancelled", summary: summary_ref, ..Default::default() })?;
            return settle_delegation_if_child(studio, &task, &bot, ChildEnd::cancelled());
        }
        Some(_) => {
            if looping(studio, &task)? {
                set(studio, &task, TaskChange { state: "review", summary: summary_ref, error: Some(LOOPING), ..Default::default() })?;
                settle_failed(studio, &task.id, &bot, LOOPING);
                return Ok(());
            }
            set(studio, &task, TaskChange { state: "running", summary: summary_ref, ..Default::default() })?;
            turn(studio, &bot.id, &task.id, "continue")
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

        let fresh_task = studio.db.get_bot_task(&task.id).unwrap_or(task);
        let mut room_artifacts: Vec<BotRoomArtifact> = vec![];
        let mut room_msg_id: Option<String> = None;
        let body_for_room = if visible.is_empty() {
            summary_ref.unwrap_or("Hecho.").to_owned()
        } else {
            visible.clone()
        };

        if let Some(rid) = room_id.as_deref() {
            let room_arts: Vec<BotRoomArtifact> = if !detected_artifacts.is_empty() {
                detected_artifacts
                    .iter()
                    .map(|(p, s, m)| BotRoomArtifact { bot_id: bot.id.clone(), path: p.clone(), size: *s as i64, modified_at: *m, run_id: None })
                    .collect()
            } else {
                task_artifacts
                    .iter()
                    .map(|a| BotRoomArtifact { bot_id: bot.id.clone(), path: a.path.clone(), size: a.size, modified_at: a.modified_at, run_id: None })
                    .collect()
            };
            let asked_user = fresh_task.wait_reason.as_deref() == Some("question");
            // En modo Equipo, los turnos intermedios de especialistas se guardan en `run.turns` (no como
            // mensajes públicos en `bot_room_messages`), salvo si el especialista pausa preguntando al usuario.
            // Las menciones directas `@Bot` (en modo libre o equipo) y el modo libre sí publican en la sala.
            let publish_room_message = requester.is_none() && (!is_team_turn || asked_user);
            if publish_room_message {
                match studio.db.add_bot_room_message(rid, "bot", Some(&bot.id), Some(&fresh_task.id), &body_for_room, &[], &room_arts) {
                    Ok(added) => room_msg_id = Some(added.id),
                    Err(err) => {
                        // Nadie vería la respuesta: la tarea vuelve a revisión con el motivo y la sala sigue.
                        let error = format!("{UNPUBLISHED} {}", reason_of(&err));
                        eprintln!("{error}");
                        studio.db.reopen_bot_task_for_review(&fresh_task.id, &error)?;
                        settle_failed(studio, &fresh_task.id, &bot, &error);
                        return Ok(());
                    }
                }
            }
            room_artifacts = room_arts;
            studio.bots.room_changed(studio, rid);
        }

        // Procesa una posible delegación saliente emitida por este bot.
        if let Some(proposed) = proposed_delegation {
            let _ = handle_proposed_delegation(studio, &bot, &fresh_task, &message.id, &proposed, room_id.as_deref());
        }

        // Cierra una posible delegación entrante si esta tarea era un encargo delegado.
        let del_summary = summary_ref
            .map(str::to_owned)
            .or_else(|| {
                let clipped: String = visible.chars().take(480).collect();
                (!clipped.is_empty()).then_some(clipped)
            });
        let _ = settle_delegation_if_child(studio, &fresh_task, &bot,
            ChildEnd { summary: del_summary.as_deref(), answer: Some(&body_for_room), artifacts: &task_artifacts, ..ChildEnd::new("done") });

        let team_handled = rooms::on_team_turn_settled_locked(
            studio,
            &fresh_task,
            &bot,
            "done",
            &body_for_room,
            summary_ref,
            &room_artifacts,
            room_msg_id.as_deref(),
        );

        if !team_handled {
            if let Some(rid) = room_id.as_deref() {
                let _ = rooms::advance_room_queue_locked(studio, rid);
            }
        }
    }

    Ok(())
}

/// Último tramo de la tarea: ¿tres turnos seguidos tropezando con lo mismo? Sin límite de turnos, es lo
/// único que impide a un bot atascado gastar cuota sin fin.
fn looping(studio: &Studio, task: &BotTask) -> Result<bool> {
    let runs = studio.db.list_bot_runs(&task.id)?;
    let last = &runs[runs.len().saturating_sub(limits::LOOP_TURNS)..];
    let mut turns = vec![];
    for message in last.iter().filter(|r| r.turn > task.grant_turn).filter_map(|r| r.message_id.as_deref()) {
        let message = studio.db.get_message(message)?;
        turns.push(limits::stalls(&message.items, &protocol::visible_reply(&message.content)));
    }
    Ok(limits::looping(&turns))
}

/// Si la tarea quedó fallida o por revisar, avisa a quien se la delegó y deja seguir a la sala.
fn settle_failed(studio: &Arc<Studio>, task_id: &str, bot: &Bot, error: &str) {
    let Ok(mut task) = studio.db.get_bot_task(task_id) else { return };
    // Una consulta no espera al usuario: si el consultado se queda parado, se cierra y quien preguntó sigue sin él.
    let parked = task.state == "review" || (task.state == "waiting" && matches!(task.wait_reason.as_deref(), Some("quota" | "fallback" | "limit" | "day")));
    if parked && requester_of(studio, &task).is_some() && set(studio, &task, TaskChange { state: "failed", error: Some(error), ..Default::default() }).is_ok() {
        task.state = "failed".to_owned();
    }
    if !matches!(task.state.as_str(), "review" | "failed") {
        return;
    }
    let _ = settle_delegation_if_child(studio, &task, bot, ChildEnd { summary: Some(error), ..ChildEnd::new("failed") });
    if !rooms::on_team_turn_settled_locked(studio, &task, bot, "failed", error, Some(error), &[], None) {
        if let Some(rid) = rooms::room_id_of_source(&task.source) {
            studio.bots.room_changed(studio, &rid);
            let _ = rooms::advance_room_queue_locked(studio, &rid);
        }
    }
}

/// Bot destino por nombre exacto (sin distinguir mayúsculas ni tildes) o ID. En una sala, solo entre sus
/// miembros: otro bot con el mismo nombre no cuenta.
fn find_target_bot(studio: &Studio, raw_name: &str, room_id: Option<&str>) -> Result<Option<Bot>> {
    let candidates = match room_id {
        Some(id) => studio.db.get_bot_room(id).map(|room| rooms::members_of(studio, &room)).unwrap_or_default(),
        None => studio.db.list_bots()?,
    };
    Ok(rooms::find_member_by_name(&candidates, raw_name).cloned())
}

/// Calcula profundidad y cadena de origen heredada de una tarea para impedir ciclos y `depth > 2`.
fn delegation_lineage(studio: &Studio, bot_id: &str, parent_task: &BotTask) -> Result<(i64, Vec<String>, Option<String>)> {
    // Cada consulta de una misma tarea gasta un nivel y no repite compañero: pedir ayuda siempre termina.
    if let Some(last) = studio.db.delegations_of_task(&parent_task.id)?.into_iter().rfind(|d| d.room_id.is_some()) {
        return Ok((last.depth + 1, last.origin_chain, last.room_id));
    }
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
    let effective = settings::effective_limits(&studio.db, &target.limits);
    if global_paused(studio) || effective.day_spent(studio.db.bot_turns_today(&target.id)?) {
        return Ok(false);
    }
    if let Some(model) = target.models.first() {
        if let Ok(Some(q)) = quota_of(studio, model) {
            if effective.quota_spent(&q) {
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
    let (depth, mut chain, inherited_room) = delegation_lineage(studio, &from_bot.id, parent_task)?;
    let room_id = room_id_override.map(str::to_owned).or(inherited_room);
    // En sala solo se delega a otro miembro de la misma sala.
    let Some(target) = find_target_bot(studio, &proposed.target_bot, room_id.as_deref())? else {
        return Ok(None);
    };
    if target.id == from_bot.id {
        return Ok(None);
    }

    // Guardas estrictas: depth <= límite configurado (por defecto 4) y bloqueo de ciclos (A -> B -> A o auto-delegación).
    let max_depth = max_delegation_depth(studio);
    if depth > max_depth || chain.iter().any(|id| id == &target.id) {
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

    // Entre compañeros de una sala el relevo no se confirma.
    let in_room = delegation.room_id.is_some();
    if in_room || (from_bot.capabilities.delegation_mode == "auto" && target_allows_auto_execution(studio, &target).unwrap_or(false)) {
        match execute_delegation_locked(studio, &delegation) {
            Ok(started) => return Ok(Some(started)),
            Err(err) if in_room => return Ok(Some(studio.db.finish_bot_delegation(&delegation.id, "failed", Some(&reason_of(&err)), &[])?)),
            Err(_) => {}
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

/// Tarea que espera la respuesta de esta: la de un compañero de sala que pidió ayuda y sigue abierta.
fn requester_of(studio: &Studio, child: &BotTask) -> Option<BotTask> {
    let del = studio.db.delegation_by_child_task(&child.id).ok()??;
    if del.status != "running" || del.room_id.is_none() {
        return None;
    }
    studio.db.get_bot_task(&del.parent_task_id).ok().filter(|t| t.state == "running")
}

/// ¿Esta tarea está parada hasta que responda un compañero?
fn awaits_teammate(studio: &Studio, task: &BotTask) -> Result<bool> {
    Ok(task.state == "running" && studio.db.delegations_of_task(&task.id)?.iter().any(|d| d.status == "running" && d.room_id.is_some()))
}

/// Pide ayuda a un compañero de la sala, sin aprobación. Con `gate` tomado y la tarea de quien pregunta
/// abierta. Si el compañero no puede, quien pregunta sigue en el acto: nunca espera a alguien que no vendrá.
fn consult(studio: &Arc<Studio>, from: &Bot, task: &BotTask, message_id: &str, proposed: &protocol::ProposedDelegation, plan: DelegationPlan) -> Result<()> {
    let DelegationPlan { target, depth, chain, room_id } = plan;
    let del = studio.db.create_bot_delegation(
        &from.id, &target.id, &task.id, room_id.as_deref(), depth, &proposed.brief, &proposed.files, true, Some(message_id), &chain, "pending_confirm",
    )?;
    if let Err(err) = can_help(studio, &target).and_then(|()| execute_delegation_locked(studio, &del)) {
        studio.db.finish_bot_delegation(&del.id, "failed", Some(&reason_of(&err)), &[])?;
        resume(studio, task);
    }
    Ok(())
}

/// Un compañero ocupado se espera; uno parado, no. Si además espera a otro, esperarse entre sí no acabaría nunca.
fn can_help(studio: &Arc<Studio>, target: &Bot) -> Result<()> {
    close_failed(studio, &target.id)?;
    let Some(active) = studio.db.active_bot_task(&target.id)? else { return Ok(()) };
    if awaits_teammate(studio, &active)? {
        bail!("Está esperando la respuesta de otro bot.");
    }
    if active.state == "waiting" && active.wait_reason.as_deref() != Some("retry") {
        bail!("Está parado en otra tarea que necesita tu respuesta.");
    }
    Ok(())
}

/// Devuelve el turno a quien preguntó. Con `gate` tomado.
fn resume(studio: &Arc<Studio>, task: &BotTask) {
    let started = turn(studio, &task.bot_id, &task.id, "answer");
    let _ = review_unstarted(studio, &task.bot_id, &task.id, started);
    studio.bots.changed(studio, &task.bot_id);
}

/// Encargo cooperativo en el que trabaja una tarea, aunque sea ayudando a quien tiene el turno.
pub(super) fn team_run_of_task(studio: &Studio, mut task: BotTask) -> Result<Option<BotRoomTeamRun>> {
    loop {
        if let Some((_, run, _)) = rooms::team_run_of_source(&task.source) {
            return Ok(Some(studio.db.get_room_team_run(&run)?));
        }
        let Some(del) = studio.db.delegation_by_child_task(&task.id)? else { return Ok(None) };
        task = studio.db.get_bot_task(&del.parent_task_id)?;
    }
}

/// Ejecuta una delegación validada: comparte `run_dir` en modo Equipo o copia archivos en 1-a-1/modo libre,
/// encola tarea hija y emite `delegation_started`. Llamar con `gate` tomado.
fn execute_delegation_locked(studio: &Arc<Studio>, del: &BotDelegation) -> Result<BotDelegation> {
    if global_paused(studio) {
        bail!("La pausa global de Bots está activa. Reanúdala para confirmar la delegación.");
    }
    let max_depth = max_delegation_depth(studio);
    if del.depth > max_depth {
        bail!("Se alcanzó la profundidad máxima de delegación ({max_depth}).");
    }
    if del.from_bot_id == del.to_bot_id {
        bail!("Un bot no puede delegarse una tarea a sí mismo.");
    }
    let from_bot = studio.db.get_bot(&del.from_bot_id)?;
    let to_bot = studio.db.get_bot(&del.to_bot_id)?;

    let team_run = if del.room_id.is_some() {
        team_run_of_task(studio, studio.db.get_bot_task(&del.parent_task_id)?)?
    } else {
        None
    };
    let shared_run_dir = team_run
        .as_ref()
        .and_then(|r| r.run_dir.as_deref())
        .filter(|d| std::path::Path::new(d).is_dir());

    // En encargos de equipo ambos bots comparten `run_dir`: no se copian archivos a `bots/<to>/work/`.
    let mut copied_files: Vec<String> = vec![];
    if !del.attachments.is_empty() {
        if !from_bot.capabilities.files || !to_bot.capabilities.files {
            bail!("Alguno de los bots tiene desactivada la capacidad de trabajar con archivos.");
        }
        if let Some(dir) = shared_run_dir {
            for rel in &del.attachments {
                if let Some(found) = home::resolve_in_run_dir(std::path::Path::new(dir), rel) {
                    copied_files.push(found);
                }
            }
        } else {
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
    }

    let (source, prompt) = if let Some(rid) = del.room_id.as_deref() {
        let room = studio.db.get_bot_room(rid)?;
        let mut members = vec![];
        for mid in &room.member_ids {
            if let Ok(b) = studio.db.get_bot(mid) {
                members.push(b);
            }
        }
        let blind = room.blind_ids.contains(&to_bot.id);
        let memories = if blind {
            vec![]
        } else {
            match to_bot.conversation_id.as_deref() {
                Some(cid) => studio.db.list_memories(cid, false).unwrap_or_default(),
                None => vec![],
            }
        };
        let full = match &team_run {
            // Dentro de un encargo cooperativo (o si el consultado tiene «Sin sesgo»), no ve opiniones ajenas ni sesiones previas.
            Some(run) => {
                let conversation = studio.db.ensure_bot_room_conversation(rid, &to_bot)?;
                studio.bots.register(&conversation);
                studio.db.clear_conversation_sessions(&conversation, &to_bot.id)?;
                rooms::build_consult_prompt(&room, &run.prompt, &from_bot.name, &to_bot, &del.brief, &memories, &copied_files, shared_run_dir)
            }
            None if blind => {
                let conversation = studio.db.ensure_bot_room_conversation(rid, &to_bot)?;
                studio.bots.register(&conversation);
                studio.db.clear_conversation_sessions(&conversation, &to_bot.id)?;
                let orig = studio
                    .db
                    .list_bot_room_messages(rid, 16)?
                    .into_iter()
                    .rev()
                    .find(|m| m.sender_kind == "user")
                    .map(|m| m.content)
                    .unwrap_or_default();
                rooms::build_consult_prompt(&room, &orig, &from_bot.name, &to_bot, &del.brief, &memories, &copied_files, None)
            }
            None => {
                let recent = studio.db.list_bot_room_messages(rid, 16)?;
                let base_room_prompt = rooms::build_room_prompt(&room, &to_bot, &members, &recent, &memories, &copied_files);
                format!("{base_room_prompt}\n\n[Delegated task from {}]: {}", from_bot.name, del.brief)
            }
        };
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

/// Cómo terminó una tarea delegada.
struct ChildEnd<'a> {
    status: &'static str,
    summary: Option<&'a str>,
    /// Respuesta completa, para quien preguntó en una sala.
    answer: Option<&'a str>,
    artifacts: &'a [BotDelegationArtifact],
    /// Se está deteniendo todo: nadie retoma su tarea.
    stopping: bool,
}

impl ChildEnd<'_> {
    fn new(status: &'static str) -> Self {
        ChildEnd { status, summary: None, answer: None, artifacts: &[], stopping: false }
    }

    fn cancelled() -> Self {
        Self::new("cancelled")
    }
}

/// Copia a quien delegó los archivos que entregó el otro bot. Devuelve sus rutas en la carpeta de destino.
fn return_files(studio: &Studio, from_bot: &Bot, to_bot: &Bot, artifacts: &[BotDelegationArtifact]) -> Vec<String> {
    if artifacts.is_empty() || !from_bot.capabilities.files || !to_bot.capabilities.files {
        return vec![];
    }
    let (Some(data_dir), Ok(to_proj), Ok(from_proj)) =
        (studio.db.data_dir(), studio.db.get_project(&to_bot.project_id), studio.db.get_project(&from_bot.project_id)) else { return vec![] };
    let rels: Vec<String> = artifacts.iter().take(5).map(|a| a.path.clone()).collect();
    home::handoff_files(&data_dir, &to_bot.id, to_proj.path.as_ref(), &to_bot.name, &from_bot.id, from_proj.path.as_ref(), &rels).unwrap_or_default()
}

/// Cierra una delegación cuando termina su `child_task`, emite `delegation_finished` y devuelve el resultado a quien lo espera.
fn settle_delegation_if_child(studio: &Arc<Studio>, child_task: &BotTask, to_bot: &Bot, end: ChildEnd) -> Result<()> {
    let ChildEnd { status: final_status, summary: result_summary, artifacts: result_artifacts, .. } = end;
    let Some(del) = studio.db.delegation_by_child_task(&child_task.id)? else {
        return Ok(());
    };
    if del.status != "running" {
        return Ok(());
    }
    let requester = requester_of(studio, child_task);
    if let (Some(answer), Some(task)) = (end.answer, &requester) {
        let team_run = team_run_of_task(studio, task.clone()).ok().flatten();
        let shared_dir = team_run.as_ref().and_then(|r| r.run_dir.as_deref()).filter(|d| std::path::Path::new(d).is_dir());
        let (mut answer, _) = protocol::truncate_with_notice(answer.trim(), MAX_ANSWER_CHARS);
        let files = if shared_dir.is_some() {
            // Ambos bots comparten `run_dir`: los archivos producidos ya están ahí sin copiarlos.
            result_artifacts.iter().take(5).map(|a| a.path.clone()).collect::<Vec<_>>()
        } else {
            studio.db.get_bot(&task.bot_id).map_or_else(|_| vec![], |from| return_files(studio, &from, to_bot, result_artifacts))
        };
        if !files.is_empty() {
            let label = if shared_dir.is_some() {
                "Archivos en la carpeta compartida del encargo"
            } else {
                "Archivos en tu carpeta de trabajo"
            };
            answer.push_str(&format!("\n\n{label}:\n- {}", files.join("\n- ")));
        }
        studio.db.set_delegation_answer(&del.id, &answer)?;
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
            "returnToMe": updated.return_to_me,
            "artifacts": updated.result_artifacts,
        }),
    );

    // Entrega de vuelta al bot origen en chat 1-a-1 (en sala ya quedó publicado en la propia sala).
    // Si acabó preguntando no hay resultado que entregar: `send` retoma el encargo con la respuesta del usuario.
    if final_status == "done" && !updated.asked_user && updated.return_to_me && updated.room_id.is_none() && !global_paused(studio) {
        if let Ok(from_bot) = studio.db.get_bot(&updated.from_bot_id) {
            let returned_files = return_files(studio, &from_bot, to_bot, result_artifacts);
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

    // En pausa no se retoma nada: la propia pausa cancela también la tarea de quien preguntó.
    if let Some(task) = requester.filter(|_| !end.stopping && !global_paused(studio)) {
        resume(studio, &task);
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
            let started = turn(&studio, &bot_id, &task_id, "retry");
            let _ = review_unstarted(&studio, &bot_id, &task_id, started);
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

/// «Reintentar» o «Continuar» la tarea parada, en un clic.
pub fn proceed(studio: &Arc<Studio>, bot_id: &str) -> Result<()> {
    let _gate = studio.bots.gate.lock();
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
    studio.db.grant_bot_task(&task.id)?;
    set(studio, &task, TaskChange { state: "running", ..Default::default() })?;
    let started = rooms::reopen_team_run_locked(studio, &task).and_then(|()| turn(studio, bot_id, &task.id, reason));
    let started = review_unstarted(studio, bot_id, &task.id, started);
    studio.bots.changed(studio, bot_id);
    started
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
    studio.db.set_bot_task_model(&task.id, task.model_position + 1)?;
    set(studio, &task, TaskChange { state: "running", ..Default::default() })?;
    let started = rooms::reopen_team_run_locked(studio, &task).and_then(|()| turn(studio, bot_id, &task.id, reason));
    let started = review_unstarted(studio, bot_id, &task.id, started);
    studio.bots.changed(studio, bot_id);
    started
}

/// Cancela lo que el bot esté haciendo. Sigue disponible: lo que tuviera en cola empieza después.
pub async fn stop(studio: &Arc<Studio>, bot_id: &str) -> Result<()> {
    let runs = {
        let _gate = studio.bots.gate.lock();
        let runs = stop_locked(studio, &studio.db.get_bot(bot_id)?, Stop::One)?;
        dispatch(studio);
        runs
    };
    cancel_runs(studio, runs).await
}

/// Cancela todo: los turnos en curso y lo que esperaba en las colas, que si no empezaría a continuación.
pub async fn stop_all(studio: &Arc<Studio>) -> Result<()> {
    let runs = {
        let _gate = studio.bots.gate.lock();
        studio.bots.room_queues.lock().clear();
        let mut leaders = vec![];
        if let Ok(rooms_list) = studio.db.list_bot_rooms() {
            for room in rooms_list {
                // El Líder de la sala también se detiene si estaba respondiendo.
                leaders.extend(studio.db.team_draft(&room.id).ok().flatten().and_then(|d| studio.run_in(&d.conversation_id)));
                if let Ok(Some(run)) = studio.db.active_room_team_run(&room.id) {
                    let _ = studio.db.update_room_team_run(
                        &run.id,
                        &run.current_bot_id,
                        run.previous_bot_id.as_deref(),
                        run.current_instruction.as_deref(),
                        run.handoff_count,
                        run.max_handoffs,
                        &run.bot_attempts,
                        &run.turns,
                        "stopped",
                        None,
                        None,
                        None,
                    );
                    studio.bots.emit_global(studio, json!({ "type": "team_run_finished", "roomId": room.id, "runId": run.id, "state": "stopped" }));
                    studio.bots.room_changed(studio, &room.id);
                }
            }
        }
        let bots = studio.db.list_bots()?;
        for bot in &bots {
            while let Some(task) = studio.db.next_bot_task(&bot.id)? {
                set(studio, &task, TaskChange { state: "cancelled", ..Default::default() })?;
                settle_delegation_if_child(studio, &task, bot, ChildEnd { stopping: true, ..ChildEnd::cancelled() })?;
            }
        }
        let mut runs = leaders;
        for bot in &bots {
            runs.extend(stop_locked(studio, bot, Stop::All)?);
            studio.bots.changed(studio, &bot.id);
        }
        runs
    };
    cancel_runs(studio, runs).await
}

#[derive(Clone, Copy, PartialEq)]
enum Stop {
    /// Solo este bot: quien le hubiera pedido ayuda sigue sin él.
    One,
    /// Todos: nadie retoma nada.
    All,
    /// La pausa global. Un reintento pendiente no es trabajo en curso.
    Pause,
}

/// Cierra la tarea en marcha y devuelve los turnos que faltan por cancelar, también los de quien le ayudaba.
/// Cerrarla antes evita que un turno que acaba justo ahora encadene otro.
fn stop_locked(studio: &Arc<Studio>, bot: &Bot, how: Stop) -> Result<Vec<String>> {
    let mut runs: Vec<String> = studio.bots.run_of(studio, bot).into_iter().collect();
    let task = studio.db.active_bot_task(&bot.id)?
        .filter(|t| !runs.is_empty() || t.state == "running" || (how != Stop::Pause && t.wait_reason.as_deref() == Some("retry")));
    if let Some(task) = task {
        set(studio, &task, TaskChange { state: "cancelled", ..Default::default() })?;
        runs.extend(cancel_consults_locked(studio, &task)?);
        settle_delegation_if_child(studio, &task, bot, ChildEnd { stopping: how != Stop::One, ..ChildEnd::cancelled() })?;
        if !rooms::on_team_turn_settled_locked(studio, &task, bot, "cancelled", "", None, &[], None) {
            if let Some(rid) = rooms::room_id_of_source(&task.source) {
                studio.bots.room_changed(studio, &rid);
                let _ = rooms::advance_room_queue_locked(studio, &rid);
            }
        }
        studio.bots.changed(studio, &bot.id);
    }
    Ok(runs)
}

/// Cancela una tarea concreta (p. ej. el paso activo de un flujo de sala) y la ayuda que hubiera pedido.
/// Devuelve los turnos vivos que faltan por cancelar.
pub(super) fn cancel_task_locked(studio: &Arc<Studio>, bot: &Bot, task: &BotTask) -> Result<Vec<String>> {
    if matches!(task.state.as_str(), "done" | "failed" | "cancelled") {
        return Ok(vec![]);
    }
    // Si seguía en la cola, lo que el bot tenga en marcha es otra cosa.
    let mut runs: Vec<String> = if task.state == "queued" { vec![] } else { studio.bots.run_of(studio, bot).into_iter().collect() };
    set(studio, task, TaskChange { state: "cancelled", ..Default::default() })?;
    runs.extend(cancel_consults_locked(studio, task)?);
    studio.bots.changed(studio, &bot.id);
    Ok(runs)
}

/// Detiene a los compañeros que ayudaban a una tarea ya cerrada: su respuesta no le sirve a nadie.
fn cancel_consults_locked(studio: &Arc<Studio>, task: &BotTask) -> Result<Vec<String>> {
    let mut runs = vec![];
    for del in studio.db.delegations_of_task(&task.id)?.into_iter().filter(|d| d.status == "running" && d.room_id.is_some()) {
        let Some(child) = del.child_task_id.as_deref().and_then(|id| studio.db.get_bot_task(id).ok()) else { continue };
        let helper = studio.db.get_bot(&del.to_bot_id)?;
        runs.extend(cancel_task_locked(studio, &helper, &child)?);
        settle_delegation_if_child(studio, &child, &helper, ChildEnd::cancelled())?;
    }
    Ok(runs)
}

/// Cierra todo lo que un bot libre tuviera pendiente antes de eliminarlo: nadie se queda esperándolo.
pub(super) fn drop_tasks_locked(studio: &Arc<Studio>, bot: &Bot) -> Result<()> {
    let open = studio.db.list_bot_tasks(&bot.id, 0)?;
    for task in &open {
        cancel_task_locked(studio, bot, task)?;
    }
    for task in &open {
        leave(studio, bot, task)?;
    }
    Ok(())
}

/// Avisa a quien esperaba una tarea que el usuario ha quitado: quien pidió la ayuda o el encargo de equipo.
fn leave(studio: &Arc<Studio>, bot: &Bot, task: &BotTask) -> Result<()> {
    settle_delegation_if_child(studio, task, bot, ChildEnd::cancelled())?;
    rooms::on_team_turn_settled_locked(studio, task, bot, "cancelled", "", None, &[], None);
    Ok(())
}

/// Quita una tarea: de la cola, o la parada. Si llegó a responder cuenta como hecha.
pub fn close(studio: &Arc<Studio>, task_id: &str) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    let task = studio.db.get_bot_task(task_id)?;
    close_locked(studio, &task)?;
    leave(studio, &studio.db.get_bot(&task.bot_id)?, &task)?;
    if let Some(rid) = rooms::room_id_of_source(&task.source) {
        let _ = rooms::advance_room_queue_locked(studio, &rid);
    }
    dispatch(studio);
    studio.bots.changed(studio, &task.bot_id);
    Ok(())
}

/// Cierra la tarea que quedó con un error, si la hay. Con `gate` tomado.
pub(super) fn close_failed(studio: &Arc<Studio>, bot_id: &str) -> Result<()> {
    match studio.db.active_bot_task(bot_id)?.filter(|t| t.state == "review") {
        Some(failed) => close_locked(studio, &failed),
        None => Ok(()),
    }
}

fn close_locked(studio: &Arc<Studio>, task: &BotTask) -> Result<()> {
    let bot = studio.db.get_bot(&task.bot_id)?;
    if task.state == "running" || (task.state != "queued" && studio.bots.busy(studio, &bot)) {
        bail!("Detén el bot antes de cerrar la tarea.");
    }
    let last = studio.db.list_bot_runs(&task.id)?.pop();
    let state = match last.as_ref().and_then(|r| r.outcome.as_deref()) {
        Some("done") => "done",
        Some("failed") => "failed",
        _ => "cancelled",
    };
    set(studio, task, TaskChange { state, error: task.error.as_deref(), ..Default::default() })
}
