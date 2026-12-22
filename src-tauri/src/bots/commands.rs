//! Comandos de la sección Bots. Validan lo que llega de la interfaz; las decisiones son de `supervisor`.

use anyhow::{anyhow, bail, Result};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, State};

use super::{assistant, home, policy, rooms, scheduler, settings, supervisor};
use crate::agents::{redact_secrets, Studio};
use crate::db::bots::{
    Bot, BotDelegation, BotFolder, BotInput, BotModel, BotRoom, BotRoomConfigInput, BotRoomMessage,
    BotRoutine, BotRoutineInput,
};
use crate::db::memory::{Memory, MemoryInput};
use crate::grants::PathGrants;
use crate::notify::BOTS_SETTING as BOTS_NOTIFY_SETTING;
use crate::util::{new_id, now_ms, path_key};

type Res<T> = Result<T, String>;
type S<'a> = State<'a, Arc<Studio>>;

/// Trabajo con disco (copiar adjuntos de hasta 100 MB, borrar carpetas) fuera del hilo de la ventana. Los
/// cerrojos se toman y se sueltan dentro de `work`: nunca cruzan un `await`.
pub(super) async fn off_main<T: Send + 'static>(
    studio: &Arc<Studio>,
    work: impl FnOnce(&Arc<Studio>) -> Result<T> + Send + 'static,
) -> Res<T> {
    let studio = studio.clone();
    tauri::async_runtime::spawn_blocking(move || work(&studio)).await.map_err(|err| err.to_string())?.map_err(e)
}

/// Carpetas elegidas en el selector nativo durante esta sesión: la interfaz no puede proponer otras.
#[derive(Default)]
pub struct BotFolders(pub PathGrants);

pub(super) const SHAPES: [&str; 8] = ["circle", "capsule", "arch", "pebble", "egg", "clover", "triangle", "wave"];
pub(super) const COLORS: [&str; 10] = ["bone", "slate", "pink", "coral", "mustard", "olive", "jade", "lagoon", "indigo", "plum"];
pub(super) const DETAILS: [&str; 6] = ["none", "antenna", "ears", "tuft", "freckles", "cheeks"];
const PAGE: i64 = 50;

pub(super) fn clean_avatar(avatar: &Value) -> Result<Value> {
    let valid = |key: &str, options: &[&str]| avatar[key].as_str().is_some_and(|v| options.contains(&v));
    if !valid("shape", &SHAPES) || !valid("color", &COLORS) || !valid("detail", &DETAILS) {
        bail!("La mascota no es válida.");
    }
    Ok(json!({ "v": 1, "shape": avatar["shape"], "color": avatar["color"], "detail": avatar["detail"] }))
}

fn e(err: anyhow::Error) -> String {
    redact_secrets(&format!("{err:#}"))
}

pub(super) fn data_dir(studio: &Studio) -> Result<PathBuf> {
    studio.db.data_dir().ok_or_else(|| anyhow!("Duovra no tiene carpeta de datos."))
}

/// Carpetas que un bot nunca recibe: datos de Duovra y perfiles de las CLIs, con sus credenciales.
fn private_dirs(studio: &Studio) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = studio.db.data_dir().into_iter().collect();
    if let Some(home) = dirs::home_dir() {
        dirs.extend([".claude", ".codex", ".gemini", ".ssh"].map(|name| home.join(name)));
    }
    dirs.extend(studio.db.list_accounts().unwrap_or_default().into_iter().filter_map(|a| a.config_dir).map(PathBuf::from));
    dirs
}

pub(super) fn resolve(studio: &Studio, folder: &BotFolder) -> Result<BotFolder> {
    policy::resolve_folder(folder, dirs::home_dir().as_deref(), &private_dirs(studio))
}

pub(super) fn validate(studio: &Studio, mut input: BotInput, allowed: impl Fn(&str) -> bool) -> Result<BotInput> {
    let clip = |text: &str, max: usize| text.trim().chars().take(max).collect::<String>();
    input.name = clip(&input.name, 40);
    input.role = clip(&input.role, 80);
    input.instructions = clip(&input.instructions, 8_000);
    if input.name.is_empty() {
        bail!("Ponle un nombre al bot.");
    }
    input.avatar = clean_avatar(&input.avatar)?;
    if input.models.is_empty() || input.models.len() > 4 {
        bail!("Elige un modelo principal y hasta tres de respaldo.");
    }
    for m in &input.models {
        policy::permissions(&m.agent, &input.permission_level)?;
        if m.model.trim().is_empty() {
            bail!("Elige un modelo para el bot.");
        }
    }
    let l = &input.limits;
    let ranges = [(l.max_turns_per_task, 1, 30), (l.max_turns_per_day, 1, 500), (l.max_task_minutes, 1, 240), (l.quota_stop_percent, 10, 100)];
    // `0` es «sin límite».
    if ranges.iter().any(|(value, min, max)| *value != 0 && (value < min || value > max)) || !matches!(input.fallback_mode.as_str(), "off" | "ask" | "auto") {
        bail!("Alguno de los límites no es válido.");
    }
    if !matches!(input.capabilities.delegation_mode.as_str(), "confirm" | "auto") {
        input.capabilities.delegation_mode = "confirm".to_owned();
    }
    if input.folders.len() > 8 {
        bail!("Un bot admite hasta 8 carpetas.");
    }
    input.folders = input.folders.iter().map(|f| {
        if !allowed(&f.path) {
            bail!("Elige la carpeta con el selector.");
        }
        resolve(studio, f)
    }).collect::<Result<_>>()?;
    policy::check_overlap(&input.folders)?;
    Ok(input)
}

fn summary(studio: &Studio, bot: &Bot) -> Result<Value> {
    let db = &studio.db;
    let tasks = db.list_bot_tasks(&bot.id, 1)?;
    let active = tasks.iter().find(|t| matches!(t.state.as_str(), "running" | "waiting" | "review"));
    let active_turn = match active {
        Some(t) => {
            let max_turn = db.list_bot_runs(&t.id)?.iter().map(|r| r.turn).max().unwrap_or(0);
            (max_turn - t.grant_turn).max(0)
        }
        None => 0,
    };
    Ok(json!({
        "bot": bot, "task": active, "last": tasks.iter().rev().find(|t| t.finished_at.is_some()),
        "queued": tasks.iter().filter(|t| t.state == "queued").count(),
        "activeTurn": active_turn,
        "turnsToday": db.bot_turns_today(&bot.id)?,
        "workDir": db.get_project(&bot.project_id)?.path,
    }))
}

#[tauri::command]
pub fn bots_list(studio: S<'_>) -> Res<Value> {
    (|| {
        let bots = studio.db.list_bots()?.iter().map(|b| summary(&studio, b)).collect::<Result<Vec<_>>>()?;
        let rooms = studio.db.list_bot_rooms()?;
        let global_settings = settings::load(&studio.db);
        Ok(json!({
            "bots": bots,
            "rooms": rooms,
            "maxConcurrent": supervisor::max_concurrent(&studio),
            "globalPaused": supervisor::global_paused(&studio),
            "notificationsEnabled": global_settings.notifications_enabled,
            "globalSettings": global_settings,
        }))
    })().map_err(e)
}

#[tauri::command]
pub fn bots_settings_get(studio: S<'_>) -> Res<settings::BotGlobalSettings> {
    Ok(settings::load(&studio.db))
}

#[tauri::command]
pub fn bots_settings_set(studio: S<'_>, input: settings::BotGlobalSettings) -> Res<settings::BotGlobalSettings> {
    (|| {
        let saved = settings::save(&studio.db, input)?;
        studio.bots.emit_global(&studio, json!({ "type": "settingsChanged", "settings": saved }));
        studio.bots.emit_global(&studio, json!({ "type": "notificationsChanged", "enabled": saved.notifications_enabled }));
        Ok(saved)
    })().map_err(e)
}

#[tauri::command]
pub async fn bots_storage_info(studio: S<'_>) -> Res<settings::BotsStorageInfo> {
    let data = data_dir(&studio).map_err(e)?;
    let bot_count = studio.db.list_bots().map_err(e)?.len();
    tauri::async_runtime::spawn_blocking(move || settings::storage_info(&data, bot_count))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn bots_open_storage_folder(app: AppHandle, studio: S<'_>) -> Res<()> {
    use tauri_plugin_opener::OpenerExt;
    (|| {
        let root = home::root(&data_dir(&studio)?);
        std::fs::create_dir_all(&root)?;
        let clean = root.to_string_lossy();
        let clean = clean.strip_prefix(r"\\?\").unwrap_or(&clean);
        app.opener().open_path(clean, None::<&str>)?;
        Ok(())
    })().map_err(e)
}

#[tauri::command]
pub fn bot_create(studio: S<'_>, folders: State<'_, BotFolders>, input: BotInput) -> Res<String> {
    (|| {
        let input = validate(&studio, input, |p| folders.0.contains(p.as_ref()))?;
        create(&studio, &input)
    })().map_err(e)
}

pub(super) fn create(studio: &Studio, input: &BotInput) -> Result<String> {
    let id = new_id();
    let work = home::create(&data_dir(studio)?, &id)?;
    studio.db.create_bot(&id, &work.to_string_lossy(), input)?;
    studio.bots.changed(studio, &id);
    Ok(id)
}

/// `changes`: solo los campos que el usuario ha cambiado.
#[tauri::command]
pub fn bot_update(studio: S<'_>, folders: State<'_, BotFolders>, bot_id: String, changes: serde_json::Map<String, Value>) -> Res<()> {
    update(&studio, &bot_id, changes, |p| folders.0.contains(p.as_ref())).map_err(e)
}

/// Aplica los cambios sobre el bot tal como está ahora, con `gate` tomado: lo que él mismo haya aprendido
/// mientras el usuario editaba otra cosa no se pisa.
pub(super) fn update(studio: &Studio, bot_id: &str, changes: serde_json::Map<String, Value>, picked: impl Fn(&str) -> bool) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    let bot = studio.db.get_bot(bot_id)?;
    let known: Vec<String> = bot.folders.iter().map(|f| path_key(&f.path)).collect();
    let mut input = serde_json::to_value(&bot)?;
    if let Some(fields) = input.as_object_mut() {
        fields.extend(changes);
    }
    let input = validate(studio, serde_json::from_value(input)?, |p| picked(p) || known.contains(&path_key(p)))?;
    studio.db.update_bot(bot_id, &input)?;
    studio.bots.changed(studio, bot_id);
    Ok(())
}

/// Elimina un bot. `false`: ya no existe, pero su carpeta no se pudo borrar.
#[tauri::command]
pub async fn bot_delete(studio: S<'_>, bot_id: String, remove_files: bool) -> Res<bool> {
    off_main(&studio, move |studio| delete(studio, &bot_id, remove_files)).await
}

pub(super) fn delete(studio: &Arc<Studio>, bot_id: &str, remove_files: bool) -> Result<bool> {
    let gate = studio.bots.gate.lock();
    let bot = studio.db.get_bot(bot_id)?;
    // Quien espera la respuesta de un compañero también está trabajando, aunque no tenga un turno vivo.
    if studio.bots.busy(studio, &bot) || studio.db.active_bot_task(bot_id)?.is_some_and(|t| t.state == "running") {
        bail!("Detén el bot antes de eliminarlo.");
    }
    supervisor::drop_tasks_locked(studio, &bot)?;
    studio.db.delete_project(&bot.project_id)?;
    studio.bots.changed(studio, bot_id);
    // El bot ya no existe y nadie más usa su carpeta: borrarla no retiene a los demás ni convierte en error
    // una eliminación que ha salido bien.
    drop(gate);
    if !remove_files {
        return Ok(true);
    }
    let removed = data_dir(studio).and_then(|data| home::remove(&data, bot_id));
    if let Err(err) = &removed {
        eprintln!("No se pudo borrar la carpeta del bot eliminado {bot_id}: {}", supervisor::reason_of(err));
    }
    Ok(removed.is_ok())
}

#[tauri::command]
pub async fn bot_pick_folder(app: AppHandle, folders: State<'_, BotFolders>, title: String) -> Res<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app.dialog().file().set_title(title.chars().take(120).collect::<String>()).blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|err| err.to_string())?;
    folders.0.grant([path.clone()]);
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Hilo de un bot: una página de mensajes con los turnos y tareas a los que pertenecen.
#[tauri::command(async)]
pub fn bot_thread(studio: S<'_>, bot_id: String, before: Option<i64>) -> Res<Value> {
    thread(&studio, &bot_id, before).map_err(e)
}

pub(super) fn thread(studio: &Studio, bot_id: &str, before: Option<i64>) -> Result<Value> {
    let db = &studio.db;
    let bot = db.get_bot(bot_id)?;
    let conversation = bot.conversation_id.clone().unwrap_or_default();
    let messages = db.bot_messages(&conversation, before, PAGE)?;
    let since = messages.first().map_or(i64::MAX, |m| m.created_at - 60_000);
    let live = bot
        .conversation_id
        .as_deref()
        .and_then(|cid| studio.run_in(cid))
        .and_then(|id| studio.run(&id))
        .map(|run| {
            let approvals = studio.bots.live.lock().get(&run.id).map(|l| l.approvals.clone()).unwrap_or_default();
            json!({ "runId": run.id, "messageId": run.message_id, "items": run.live_items(), "approvals": approvals })
        });
    Ok(json!({
        "summary": summary(studio, &bot)?,
        "hasMore": messages.len() as i64 == PAGE,
        "messages": messages,
        "runs": db.bot_runs_since(bot_id, since)?,
        "tasks": db.list_bot_tasks(bot_id, 200)?,
        "live": live,
        "interactions": db.list_interactions(&conversation)?,
        "memories": db.list_memories(&conversation, false)?,
        "routines": db.list_bot_routines(bot_id)?,
        "proposals": db.list_bot_routine_proposals(bot_id)?,
        "artifacts": db.list_bot_turn_artifacts(bot_id)?,
        "soulUpdates": db.list_bot_soul_updates(bot_id)?,
        "delegations": db.list_bot_delegations(bot_id)?,
    }))
}

/// Solo se aceptan archivos que el usuario ha elegido en el selector o ha soltado en la ventana.
fn granted(grants: &crate::grants::Attachments, attachments: &[String]) -> Res<()> {
    if attachments.iter().any(|p| !grants.0.contains(p.as_ref())) {
        return Err("Vuelve a adjuntar los archivos.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn bot_send(studio: S<'_>, grants: State<'_, crate::grants::Attachments>, bot_id: String, text: String, attachments: Vec<String>) -> Res<()> {
    granted(&grants, &attachments)?;
    off_main(&studio, move |studio| supervisor::send_files(studio, &bot_id, &text, &attachments)).await
}

#[tauri::command]
pub async fn bot_stop(studio: S<'_>, bot_id: String) -> Res<()> {
    supervisor::stop(&studio, &bot_id).await.map_err(e)
}

#[tauri::command]
pub async fn bots_stop_all(studio: S<'_>) -> Res<()> {
    supervisor::stop_all(&studio).await.map_err(e)
}

#[tauri::command]
pub fn bot_task_continue(studio: S<'_>, bot_id: String) -> Res<()> {
    supervisor::proceed(&studio, &bot_id).map_err(e)
}

#[tauri::command]
pub fn bot_task_switch(studio: S<'_>, bot_id: String) -> Res<()> {
    supervisor::switch(&studio, &bot_id).map_err(e)
}

#[tauri::command]
pub fn bot_task_close(studio: S<'_>, task_id: String) -> Res<()> {
    supervisor::close(&studio, &task_id).map_err(e)
}

#[tauri::command]
pub fn bot_reset_context(studio: S<'_>, bot_id: String) -> Res<()> {
    (|| {
        let _gate = studio.bots.gate.lock();
        let bot = studio.db.get_bot(&bot_id)?;
        if studio.bots.busy(&studio, &bot) {
            bail!("Detén el bot antes de empezar de cero.");
        }
        studio.db.reset_bot_context(&bot)?;
        studio.bots.changed(&studio, &bot_id);
        Ok(())
    })().map_err(e)
}

#[tauri::command]
pub fn bot_memory_add(studio: S<'_>, bot_id: String, content: String) -> Res<Memory> {
    (|| {
        let bot = studio.db.get_bot(&bot_id)?;
        let conversation = studio.db.ensure_bot_conversation(&bot)?;
        studio.bots.register(&conversation);
        let memory = studio.db.save_memory(&MemoryInput {
            id: None, conversation_id: conversation, content, category: "note".into(), priority: 1, origin: None, source_messages: vec![],
        })?;
        studio.bots.changed(&studio, &bot_id);
        Ok(memory)
    })().map_err(e)
}

#[tauri::command]
pub fn bot_memory_update(studio: S<'_>, bot_id: String, memory_id: String, content: String) -> Res<Memory> {
    (|| {
        let bot = studio.db.get_bot(&bot_id)?;
        let conversation = bot.conversation_id.ok_or_else(|| anyhow!("El recuerdo ya no existe."))?;
        let memory = studio.db.save_memory(&MemoryInput {
            id: Some(memory_id), conversation_id: conversation, content, category: "note".into(), priority: 1, origin: None, source_messages: vec![],
        })?;
        studio.bots.changed(&studio, &bot_id);
        Ok(memory)
    })().map_err(e)
}

#[tauri::command]
pub fn bot_memory_delete(studio: S<'_>, bot_id: String, memory_id: String) -> Res<()> {
    (|| {
        let bot = studio.db.get_bot(&bot_id)?;
        let busy = studio.bots.busy(&studio, &bot);
        studio.db.delete_bot_memory(&bot.conversation_id.ok_or_else(|| anyhow!("El recuerdo ya no existe."))?, &memory_id, busy)?;
        studio.bots.changed(&studio, &bot_id);
        Ok(())
    })().map_err(e)
}

#[tauri::command]
pub async fn bot_files(studio: S<'_>, bot_id: String) -> Res<Vec<Value>> {
    let work = studio.db.get_bot(&bot_id).and_then(|b| studio.db.get_project(&b.project_id)).map_err(e)?.path;
    tauri::async_runtime::spawn_blocking(move || home::list(work.as_ref())).await.map_err(|err| err.to_string())
}

/// Muestra la carpeta `work` del bot (o `run_dir` de un encargo de sala), o uno de sus archivos, en el
/// explorador. Nunca ejecuta nada y verifica estrictamente los límites de carpeta.
#[tauri::command]
pub fn bot_reveal(
    app: AppHandle,
    studio: S<'_>,
    bot_id: String,
    path: Option<String>,
    room_id: Option<String>,
    run_id: Option<String>,
) -> Res<()> {
    use tauri_plugin_opener::OpenerExt;
    (|| {
        let data = data_dir(&studio)?;
        let safe_work = match (room_id.as_deref(), run_id.as_deref()) {
            (Some(rid), Some(run)) => home::verify_room_run_dir(&data, rid, run)?,
            _ => {
                let work_path = studio.db.get_bot(&bot_id).and_then(|b| studio.db.get_project(&b.project_id))?.path;
                home::verify_work(&data, &bot_id, work_path.as_ref())?
            }
        };
        match path {
            Some(path) => {
                let target = home::file(&safe_work, &path)?;
                let clean = target.to_string_lossy();
                let clean = clean.strip_prefix(r"\\?\").unwrap_or(&clean);
                app.opener().reveal_item_in_dir(clean)?;
            }
            None => {
                let clean = safe_work.to_string_lossy();
                let clean = clean.strip_prefix(r"\\?\").unwrap_or(&clean);
                app.opener().open_path(clean, None::<&str>)?;
            }
        }
        Ok(())
    })().map_err(e)
}

/// Cuota conocida de cada modelo del bot, para «Hoy». `null` si la CLI no la informa.
#[tauri::command]
pub fn bot_quota(studio: S<'_>, bot_id: String) -> Res<Vec<Value>> {
    (|| {
        studio.db.get_bot(&bot_id)?.models.iter().map(|m| {
            let quota = supervisor::quota_of(&studio, m)?;
            Ok(json!({ "agent": m.agent, "model": m.model, "usedPercent": quota.as_ref().map(|q| q.used_percent), "resetsAt": quota.and_then(|q| q.resets_at) }))
        }).collect::<Result<Vec<_>>>()
    })().map_err(e)
}

/// Pausa o reanuda al instante todos los bots activos y rutinas programadas.
#[tauri::command]
pub async fn bots_set_global_pause(studio: S<'_>, paused: bool) -> Res<()> {
    supervisor::set_global_pause(&studio, paused).await.map_err(e)
}

/// Activa o desactiva las notificaciones nativas de escritorio de Bots.
#[tauri::command]
pub fn bots_set_notifications(studio: S<'_>, enabled: bool) -> Res<()> {
    (|| {
        studio.db.set_setting(BOTS_NOTIFY_SETTING, &json!(enabled))?;
        studio.bots.emit_global(&studio, json!({ "type": "notificationsChanged", "enabled": enabled }));
        Ok(())
    })().map_err(e)
}

// ---------- Rutinas programadas y disparadores locales ----------

#[tauri::command]
pub fn bot_routine_create(studio: S<'_>, bot_id: String, input: BotRoutineInput) -> Res<BotRoutine> {
    (|| {
        let bot = studio.db.get_bot(&bot_id)?;
        let valid = scheduler::validate_input(input, &bot.folders)?;
        let work = studio.db.get_project(&bot.project_id)?.path;
        let next = if valid.enabled {
            scheduler::compute_next_run_at(&valid.kind, valid.schedule_time.as_deref(), valid.interval_minutes, now_ms(), studio.db.local_offset_ms())
        } else {
            None
        };
        let fp = scheduler::initial_watch_fingerprint(work.as_ref(), &valid, &bot.folders);
        let routine = studio.db.create_bot_routine(&bot_id, &valid, next, fp.as_deref())?;
        studio.bots.changed(&studio, &bot_id);
        Ok(routine)
    })().map_err(e)
}

#[tauri::command]
pub fn bot_routine_update(studio: S<'_>, routine_id: String, input: BotRoutineInput) -> Res<BotRoutine> {
    (|| {
        let existing = studio.db.get_bot_routine(&routine_id)?;
        let bot = studio.db.get_bot(&existing.bot_id)?;
        let valid = scheduler::validate_input(input, &bot.folders)?;
        let work = studio.db.get_project(&bot.project_id)?.path;
        let next = if valid.enabled {
            scheduler::compute_next_run_at(&valid.kind, valid.schedule_time.as_deref(), valid.interval_minutes, now_ms(), studio.db.local_offset_ms())
        } else {
            None
        };
        let fp = if valid.kind == "watch" && (existing.kind != "watch" || existing.watch_target != valid.watch_target) {
            scheduler::initial_watch_fingerprint(work.as_ref(), &valid, &bot.folders)
        } else {
            None
        };
        let routine = studio.db.update_bot_routine(&routine_id, &valid, next, fp.as_deref())?;
        studio.bots.changed(&studio, &bot.id);
        Ok(routine)
    })().map_err(e)
}

#[tauri::command]
pub fn bot_routine_toggle(studio: S<'_>, routine_id: String, enabled: bool) -> Res<BotRoutine> {
    (|| {
        let existing = studio.db.get_bot_routine(&routine_id)?;
        let bot = studio.db.get_bot(&existing.bot_id)?;
        let work = studio.db.get_project(&bot.project_id)?.path;
        let next = if enabled {
            scheduler::compute_next_run_at(&existing.kind, existing.schedule_time.as_deref(), existing.interval_minutes, now_ms(), studio.db.local_offset_ms())
        } else {
            None
        };
        let fp = if enabled && existing.kind == "watch" {
            let input = BotRoutineInput {
                name: existing.name.clone(),
                prompt: existing.prompt.clone(),
                kind: existing.kind.clone(),
                schedule_time: existing.schedule_time.clone(),
                interval_minutes: existing.interval_minutes,
                watch_target: existing.watch_target.clone(),
                enabled: true,
            };
            scheduler::initial_watch_fingerprint(work.as_ref(), &input, &bot.folders)
        } else {
            None
        };
        let routine = studio.db.set_bot_routine_enabled(&routine_id, enabled, next, fp.as_deref())?;
        studio.bots.changed(&studio, &bot.id);
        Ok(routine)
    })().map_err(e)
}

#[tauri::command]
pub fn bot_routine_delete(studio: S<'_>, routine_id: String) -> Res<()> {
    (|| {
        let bot_id = studio.db.delete_bot_routine(&routine_id)?;
        studio.bots.changed(&studio, &bot_id);
        Ok(())
    })().map_err(e)
}

#[tauri::command]
pub fn bot_routine_run_now(studio: S<'_>, routine_id: String) -> Res<()> {
    (|| {
        if supervisor::global_paused(&studio) {
            bail!("La pausa global de Bots está activa. Reanúdala antes de ejecutar una rutina.");
        }
        let routine = studio.db.get_bot_routine(&routine_id)?;
        let bot = studio.db.get_bot(&routine.bot_id)?;
        let ok = supervisor::enqueue_scheduled(&studio, &bot.id, &routine.id, &routine.prompt)?;
        if !ok {
            bail!("Esta rutina ya tiene una ejecución pendiente en la cola.");
        }
        let now = now_ms();
        let next = if routine.enabled {
            scheduler::compute_next_run_at(&routine.kind, routine.schedule_time.as_deref(), routine.interval_minutes, now, studio.db.local_offset_ms())
        } else {
            routine.next_run_at
        };
        studio.db.record_bot_routine_eval(&routine.id, next, Some(now), None, Some("queued"), None)?;
        studio.bots.changed(&studio, &bot.id);
        Ok(())
    })().map_err(e)
}

#[tauri::command]
pub fn bot_routine_proposal_accept(studio: S<'_>, proposal_id: String, overrides: Option<BotRoutineInput>) -> Res<BotRoutine> {
    (|| {
        let prop = studio.db.get_bot_routine_proposal(&proposal_id)?;
        if prop.status != "pending" {
            bail!("Esta propuesta de rutina ya fue resuelta.");
        }
        let bot = studio.db.get_bot(&prop.bot_id)?;
        let raw = overrides.unwrap_or(BotRoutineInput {
            name: prop.name.clone(),
            prompt: prop.prompt.clone(),
            kind: prop.kind.clone(),
            schedule_time: prop.schedule_time.clone(),
            interval_minutes: prop.interval_minutes,
            watch_target: prop.watch_target.clone(),
            enabled: true,
        });
        let mut valid = scheduler::validate_input(raw, &bot.folders)?;
        valid.enabled = true;
        let work = studio.db.get_project(&bot.project_id)?.path;
        let next = scheduler::compute_next_run_at(&valid.kind, valid.schedule_time.as_deref(), valid.interval_minutes, now_ms(), studio.db.local_offset_ms());
        let fp = scheduler::initial_watch_fingerprint(work.as_ref(), &valid, &bot.folders);
        let routine = studio.db.create_bot_routine(&bot.id, &valid, next, fp.as_deref())?;
        studio.db.mark_bot_routine_proposal(&prop.id, "accepted", Some(&routine.id))?;
        studio.bots.changed(&studio, &bot.id);
        Ok(routine)
    })().map_err(e)
}

#[tauri::command]
pub fn bot_routine_proposal_dismiss(studio: S<'_>, proposal_id: String) -> Res<()> {
    (|| {
        let prop = studio.db.get_bot_routine_proposal(&proposal_id)?;
        studio.db.mark_bot_routine_proposal(&prop.id, "dismissed", None)?;
        studio.bots.changed(&studio, &prop.bot_id);
        Ok(())
    })().map_err(e)
}

/// Lee de forma segura el contenido de un artefacto dentro de `work/` (o `run_dir`) para el visor integrado.
#[tauri::command]
pub async fn bot_artifact_read(
    studio: S<'_>,
    bot_id: String,
    path: String,
    room_id: Option<String>,
    run_id: Option<String>,
) -> Res<Value> {
    let data = data_dir(&studio).map_err(e)?;
    let work_path = if room_id.is_some() && run_id.is_some() {
        None
    } else {
        Some(studio.db.get_bot(&bot_id).and_then(|b| studio.db.get_project(&b.project_id)).map_err(e)?.path)
    };
    tauri::async_runtime::spawn_blocking(move || {
        let safe_dir = match (room_id.as_deref(), run_id.as_deref()) {
            (Some(rid), Some(run)) => home::verify_room_run_dir(&data, rid, run)?,
            _ => home::verify_work(&data, &bot_id, work_path.as_deref().unwrap_or_default().as_ref())?,
        };
        home::read_artifact(&safe_dir, &path)
    })
    .await
    .map_err(|err| err.to_string())?
    .map_err(e)
}

// ---------- Delegaciones y Salas Multi-Bot (Bloque 3) ----------

#[tauri::command]
pub fn bot_delegation_confirm(studio: S<'_>, delegation_id: String) -> Res<BotDelegation> {
    supervisor::confirm_delegation(&studio, &delegation_id).map_err(e)
}

#[tauri::command]
pub fn bot_delegation_cancel(studio: S<'_>, delegation_id: String) -> Res<BotDelegation> {
    supervisor::cancel_delegation(&studio, &delegation_id).map_err(e)
}

#[tauri::command]
pub async fn bot_send_mention(
    studio: S<'_>,
    grants: State<'_, crate::grants::Attachments>,
    from_bot_id: String,
    to_bot_id: String,
    text: String,
    attachments: Vec<String>,
) -> Res<BotDelegation> {
    granted(&grants, &attachments)?;
    off_main(&studio, move |studio| supervisor::send_mention_delegation(studio, &from_bot_id, &to_bot_id, &text, &attachments)).await
}

#[tauri::command]
pub fn bot_rooms_list(studio: S<'_>) -> Res<Vec<BotRoom>> {
    studio.db.list_bot_rooms().map_err(e)
}

#[tauri::command]
pub fn bot_room_create(studio: S<'_>, name: String, member_ids: Vec<String>, support_ids: Option<Vec<String>>) -> Res<BotRoom> {
    rooms::create(&studio, &name, &member_ids, support_ids.unwrap_or_default())
        .inspect(|room| studio.bots.room_changed(&studio, &room.id))
        .map_err(e)
}

#[tauri::command]
pub fn bot_room_update_config(
    studio: S<'_>,
    folders: State<'_, BotFolders>,
    room_id: String,
    input: BotRoomConfigInput,
) -> Res<BotRoom> {
    (|| {
        let _gate = studio.bots.gate.lock();
        let known: Vec<String> = studio
            .db
            .get_bot_room(&room_id)?
            .folders
            .iter()
            .map(|f| path_key(&f.path))
            .collect();
        let valid = rooms::validate_room_config(&studio, input, |p| {
            folders.0.contains(p.as_ref()) || known.contains(&path_key(p))
        })?;
        let room = studio.db.update_bot_room_config(&room_id, &valid)?;
        studio.bots.room_changed(&studio, &room.id);
        Ok(room)
    })()
    .map_err(e)
}

#[tauri::command]
pub async fn bot_room_team_stop(studio: S<'_>, room_id: String) -> Res<()> {
    rooms::stop_team_run(&studio, &room_id).await.map_err(e)
}

/// ¿Hay trabajo en marcha o en cola en esta sala?
pub(super) fn room_busy(studio: &Studio, room: &BotRoom) -> Result<bool> {
    for bot_id in &room.member_ids {
        for conversation in studio.db.bot_room_conversation_ids(bot_id)? {
            if studio.run_in(&conversation).is_some() && studio.db.room_of_conversation(&conversation)?.as_deref() == Some(room.id.as_str()) {
                return Ok(true);
            }
        }
    }
    studio.db.room_is_working(&room.id)
}

#[tauri::command]
pub async fn bot_room_delete(studio: S<'_>, room_id: String) -> Res<()> {
    off_main(&studio, move |studio| delete_room(studio, &room_id)).await
}

fn delete_room(studio: &Arc<Studio>, room_id: &str) -> Result<()> {
    let gate = studio.bots.gate.lock();
    let room = studio.db.get_bot_room(room_id)?;
    if room_busy(studio, &room)? {
        bail!("Detén los bots activos en esta sala antes de eliminarla.");
    }
    if studio.db.team_draft(room_id)?.is_some_and(|d| studio.run_in(&d.conversation_id).is_some()) {
        bail!("Detén al Líder antes de eliminar la sala.");
    }
    studio.bots.room_queues.lock().remove(room_id);
    studio.db.delete_bot_room(room_id)?;
    studio.bots.room_changed(studio, room_id);
    // Igual que con un bot: la sala ya no existe y su carpeta se borra sin retener a los demás.
    drop(gate);
    if let Err(err) = data_dir(studio).and_then(|data| home::remove_room_dir(&data, room_id)) {
        eprintln!("No se pudo borrar la carpeta de la sala eliminada {room_id}: {}", supervisor::reason_of(&err));
    }
    Ok(())
}

// ---------- Líder de equipo (1.0.36). Sin `room_id`, la sala todavía no existe ----------

#[tauri::command]
pub fn bot_team_assistant_get(studio: S<'_>, room_id: Option<String>) -> Res<Value> {
    assistant::state(&studio, room_id.as_deref()).map_err(e)
}

#[tauri::command]
pub fn bot_team_assistant_send(studio: S<'_>, room_id: Option<String>, text: String, model: BotModel) -> Res<Value> {
    assistant::send(&studio, room_id.as_deref(), &text, &model)
        .and_then(|()| assistant::state(&studio, room_id.as_deref()))
        .map_err(e)
}

#[tauri::command]
pub async fn bot_team_assistant_stop(studio: S<'_>, room_id: Option<String>) -> Res<()> {
    assistant::stop(&studio, room_id.as_deref()).await.map_err(e)
}

#[tauri::command]
pub fn bot_team_assistant_apply(studio: S<'_>, room_id: Option<String>, message_id: String, model: BotModel) -> Res<String> {
    assistant::apply(&studio, room_id.as_deref(), &message_id, &model).map_err(e)
}

#[tauri::command]
pub fn bot_team_assistant_reset(studio: S<'_>, room_id: Option<String>) -> Res<()> {
    assistant::reset(&studio, room_id.as_deref()).map_err(e)
}

/// Entregable o archivo real de una sala (procedente de `run_dir` de `bot_room_team_runs` o de
/// artefactos adjuntos a mensajes de la sala).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoomFile {
    pub key: String,
    pub path: String,
    pub size: u64,
    pub modified_at: i64,
    pub bot_id: Option<String>,
    pub bot_name: Option<String>,
    pub run_id: Option<String>,
    pub run_prompt: Option<String>,
}

fn normalize_rel_path(raw: &str) -> String {
    raw.trim().replace('\\', "/").trim_start_matches("./").to_owned()
}

fn clip_run_prompt(prompt: &str) -> Option<String> {
    let collapsed = prompt.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    let mut chars = collapsed.chars();
    let head: String = chars.by_ref().take(100).collect();
    Some(if chars.next().is_some() { format!("{head}…") } else { head })
}

fn collect_room_files(
    room_id: &str,
    data: Option<&std::path::Path>,
    team_runs: Vec<crate::db::bots::BotRoomTeamRun>,
    messages: Vec<BotRoomMessage>,
    bots_map: std::collections::HashMap<String, String>,
) -> Vec<BotRoomFile> {
    const MAX_ROOM_FILES: usize = 200;
    let mut out: Vec<BotRoomFile> = vec![];
    let mut seen: std::collections::HashSet<(Option<String>, String)> = std::collections::HashSet::new();

    for run in team_runs {
        let mut author_by_path: std::collections::HashMap<String, (String, String)> = std::collections::HashMap::new();
        let mut fallback_author: Option<(String, String)> = None;
        for turn in &run.turns {
            if turn.bot_id != super::leader::LEADER && turn.bot_id != "user" {
                let name = bots_map.get(&turn.bot_id).cloned().unwrap_or_else(|| turn.bot_name.clone());
                fallback_author = Some((turn.bot_id.clone(), name));
            }
            for art in &turn.artifacts {
                let rel = normalize_rel_path(&art.path);
                if rel.is_empty() {
                    continue;
                }
                let name = bots_map
                    .get(&art.bot_id)
                    .cloned()
                    .unwrap_or_else(|| turn.bot_name.clone());
                author_by_path.insert(rel, (art.bot_id.clone(), name));
            }
        }
        if fallback_author.is_none() && run.current_bot_id != super::leader::LEADER && run.current_bot_id != "user" {
            if let Some(name) = bots_map.get(&run.current_bot_id) {
                fallback_author = Some((run.current_bot_id.clone(), name.clone()));
            }
        }
        let run_prompt = clip_run_prompt(&run.prompt);

        if let Some(safe_dir) = data.and_then(|d| home::verify_room_run_dir(d, room_id, &run.id).ok()) {
            for (rel, size, modified_at) in home::list_run_deliverables(&safe_dir) {
                if !seen.insert((Some(run.id.clone()), rel.clone())) {
                    continue;
                }
                let (bot_id, bot_name) = author_by_path
                    .get(&rel)
                    .cloned()
                    .or_else(|| fallback_author.clone())
                    .map_or((None, None), |(id, name)| (Some(id), Some(name)));
                out.push(BotRoomFile {
                    key: format!("run:{}:{rel}", run.id),
                    path: rel,
                    size,
                    modified_at: if modified_at > 0 { modified_at } else { run.finished_at.unwrap_or(run.created_at) },
                    bot_id,
                    bot_name,
                    run_id: Some(run.id.clone()),
                    run_prompt: run_prompt.clone(),
                });
            }
        } else if run.run_dir.is_none() {
            // Compatibilidad con encargos anteriores a `run_dir` cuyos artefactos viven en `bots/<id>/work/`.
            for turn in run.turns.iter().rev() {
                for art in &turn.artifacts {
                    let rel = normalize_rel_path(&art.path);
                    if rel.is_empty() {
                        continue;
                    }
                    let dedup_path = format!("{}:{rel}", art.bot_id);
                    if !seen.insert((None, dedup_path.clone())) {
                        continue;
                    }
                    let bot_name = bots_map
                        .get(&art.bot_id)
                        .cloned()
                        .or_else(|| Some(turn.bot_name.clone()));
                    out.push(BotRoomFile {
                        key: format!("bot:{dedup_path}"),
                        path: rel,
                        size: art.size.max(0) as u64,
                        modified_at: art.modified_at.max(turn.completed_at),
                        bot_id: Some(art.bot_id.clone()),
                        bot_name,
                        run_id: None,
                        run_prompt: run_prompt.clone(),
                    });
                }
            }
        }
    }

    for msg in messages.iter().rev() {
        for art in &msg.artifacts {
            let rel = normalize_rel_path(&art.path);
            if rel.is_empty() {
                continue;
            }
            let dedup_path = format!("{}:{rel}", art.bot_id);
            if !seen.insert((None, dedup_path.clone())) {
                continue;
            }
            let bot_name = bots_map.get(&art.bot_id).cloned();
            out.push(BotRoomFile {
                key: format!("bot:{dedup_path}"),
                path: rel,
                size: art.size.max(0) as u64,
                modified_at: art.modified_at.max(msg.created_at),
                bot_id: Some(art.bot_id.clone()),
                bot_name,
                run_id: None,
                run_prompt: None,
            });
        }
    }

    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at).then_with(|| a.path.cmp(&b.path)));
    out.truncate(MAX_ROOM_FILES);
    out
}

#[cfg(test)]
pub(super) fn room_files(studio: &Studio, room_id: &str) -> Result<Vec<BotRoomFile>> {
    let _ = studio.db.get_bot_room(room_id)?;
    let team_runs = studio.db.list_room_team_runs(room_id, 60)?;
    let messages = studio.db.list_bot_room_messages(room_id, 200)?;
    let bots_map: std::collections::HashMap<String, String> = studio
        .db
        .list_bots()?
        .into_iter()
        .map(|b| (b.id, b.name))
        .collect();
    let data = data_dir(studio).ok();
    Ok(collect_room_files(room_id, data.as_deref(), team_runs, messages, bots_map))
}

#[tauri::command]
pub async fn bot_room_files(studio: S<'_>, room_id: String) -> Res<Vec<BotRoomFile>> {
    let (team_runs, messages, bots_map, data) = (|| -> Result<_> {
        let _ = studio.db.get_bot_room(&room_id)?;
        let team_runs = studio.db.list_room_team_runs(&room_id, 60)?;
        let messages = studio.db.list_bot_room_messages(&room_id, 200)?;
        let bots_map: std::collections::HashMap<String, String> = studio
            .db
            .list_bots()?
            .into_iter()
            .map(|b| (b.id, b.name))
            .collect();
        let data = data_dir(&studio).ok();
        Ok((team_runs, messages, bots_map, data))
    })()
    .map_err(e)?;
    tauri::async_runtime::spawn_blocking(move || {
        collect_room_files(&room_id, data.as_deref(), team_runs, messages, bots_map)
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command(async)]
pub fn bot_room_thread(studio: S<'_>, room_id: String) -> Res<Value> {
    room_thread(&studio, &room_id).map_err(e)
}

/// Turnos de la sala cuyo trabajo se puede inspeccionar, y texto que se conserva de cada salida.
const ROOM_TURNS: i64 = 40;
const ROOM_OUTPUT_CHARS: usize = 4_000;

/// Lo que hizo el bot en un turno, para verlo en la sala: sin el texto, que ya es el mensaje, y con las
/// salidas recortadas para no cargar el hilo.
fn room_work(items: &Value) -> Vec<Value> {
    fn clip(value: &Value) -> Value {
        match value {
            Value::String(s) if s.len() > ROOM_OUTPUT_CHARS => json!(s.chars().take(ROOM_OUTPUT_CHARS).collect::<String>() + "\n…"),
            Value::Array(list) => list.iter().map(clip).collect(),
            Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), clip(v))).collect()),
            other => other.clone(),
        }
    }
    items.as_array().into_iter().flatten()
        .filter(|i| !matches!(i["kind"].as_str(), Some("text" | "reasoning" | "diff")))
        .map(clip).collect()
}

pub(super) fn room_thread(studio: &Studio, room_id: &str) -> Result<Value> {
    let db = &studio.db;
    let room = db.get_bot_room(room_id)?;
    let messages = db.list_bot_room_messages(room_id, 120)?;
    let delegations = db.list_room_delegations(room_id)?;
    let mut live_by_bot = serde_json::Map::new();
    for bot_id in &room.member_ids {
        if let Ok(convs) = db.bot_room_conversation_ids(bot_id) {
            for cid in convs {
                if db.room_of_conversation(&cid).ok().flatten().as_deref() == Some(room_id) {
                    if let Some(run_id) = studio.run_in(&cid) {
                        if let Some(run) = studio.run(&run_id) {
                            let approvals = studio.bots.live.lock().get(&run.id).map(|l| l.approvals.clone()).unwrap_or_default();
                            live_by_bot.insert(
                                bot_id.clone(),
                                json!({ "runId": run.id, "messageId": run.message_id, "roomId": room_id, "items": run.live_items(), "approvals": approvals }),
                            );
                        }
                    }
                }
            }
        }
    }
    let team_run = db
        .active_room_team_run(room_id)?
        .or_else(|| db.latest_room_team_run(room_id).ok().flatten());
    let team_runs = db.list_room_team_runs(room_id, 40)?;
    let turns: Vec<Value> = db.room_turns(room_id, ROOM_TURNS)?.iter()
        .map(|(task, bot, message, items)| json!({ "taskId": task, "botId": bot, "messageId": message, "items": room_work(items) }))
        .collect();
    // Lo que ha dicho el Líder de la sala: solo respuestas reales (`reply`, `propose_team`, `complete`),
    // errores visibles y mensajes previos del usuario que no estén ya en `bot_room_messages`.
    // Nunca se exponen mensajes intermedios de pura coordinación (`dispatch`) ni cabeceras vacías.
    let mut leader = assistant::state(studio, Some(room_id))?;
    if let Some(list) = leader["messages"].as_array_mut() {
        list.retain(|m| {
            let role = m["role"].as_str().unwrap_or_default();
            let content = m["content"].as_str().unwrap_or_default();
            if role == "user" {
                return !content.trim().is_empty()
                    && !content.trim_start().starts_with("<duovra")
                    && !messages.iter().any(|r| r.sender_kind == "user" && r.content == content);
            }
            if role != "assistant" {
                return false;
            }
            let status = m["status"].as_str().unwrap_or_default();
            let action = m["action"].as_str().unwrap_or("reply");
            if action == "dispatch" {
                return false;
            }
            let has_error = status == "error" || m["error"].as_str().is_some_and(|e| !e.trim().is_empty());
            if has_error {
                return true;
            }
            if status != "done" {
                return false;
            }
            !content.trim().is_empty() || m["plan"].is_object() || m["planError"].is_string()
        });

        // Adjunta los archivos entregados en cada encargo completado a la entrega final del Líder.
        for run in team_runs.iter().filter(|r| r.state == "done") {
            let mut delivered: Vec<crate::db::bots::BotRoomArtifact> = vec![];
            for turn in &run.turns {
                for art in &turn.artifacts {
                    if let Some(existing) = delivered.iter_mut().find(|a| a.path == art.path) {
                        *existing = art.clone();
                    } else {
                        delivered.push(art.clone());
                    }
                }
            }
            if delivered.is_empty() {
                continue;
            }
            let complete_turn = run.turns.iter().rfind(|t| t.bot_id == super::leader::LEADER && t.action == "complete");
            let target_idx = complete_turn
                .and_then(|t| t.message_id.as_deref())
                .and_then(|mid| list.iter().position(|m| m["id"].as_str() == Some(mid)))
                .or_else(|| {
                    let at = complete_turn.map(|t| t.completed_at).or(run.finished_at)?;
                    list.iter()
                        .enumerate()
                        .filter(|(_, m)| {
                            m["role"] == "assistant"
                                && m["action"] == "complete"
                                && m.get("artifacts").is_none()
                                && m["createdAt"].as_i64().is_some_and(|t| t <= at + 10_000)
                        })
                        .min_by_key(|(_, m)| (at - m["createdAt"].as_i64().unwrap_or(0)).abs())
                        .map(|(i, _)| i)
                });
            if let Some(idx) = target_idx {
                if let Some(obj) = list[idx].as_object_mut() {
                    obj.insert("artifacts".into(), json!(delivered));
                    obj.insert("runId".into(), json!(run.id));
                }
            }
        }
    }
    Ok(json!({
        "room": room,
        "leader": leader,
        "messages": messages,
        "delegations": delegations,
        "live": live_by_bot,
        "teamRun": team_run,
        "teamRuns": team_runs,
        "turns": turns,
    }))
}

#[tauri::command]
pub async fn bot_room_send(
    studio: S<'_>,
    grants: State<'_, crate::grants::Attachments>,
    room_id: String,
    text: String,
    attachments: Vec<String>,
    recipient_bot_id: Option<String>,
) -> Res<BotRoomMessage> {
    granted(&grants, &attachments)?;
    off_main(&studio, move |studio| rooms::send_message(studio, &room_id, &text, &attachments, recipient_bot_id.as_deref())).await
}
