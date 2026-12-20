//! Evaluador ligero sin modelo (0 tokens) para rutinas programadas y disparadores locales.
//!
//! - Toda rutina nace desactivada (opt-in) y solo corre mientras Duovra está abierta.
//! - Si un horario venció mientras Duovra estaba cerrada, se agrupa en una única ejecución y se
//!   recalcula la próxima ejecución estrictamente en el futuro.
//! - Las rutinas `watch` comparan una huella ligera (rutas + tamaño + mtime, sin leer contenido)
//!   de `work/recibidos` (y `work/inbox`) o de una carpeta autorizada del bot. Si no hay archivos
//!   nuevos o modificados, no invoca ninguna CLI ni consume cuota.
//! - Respeta siempre la pausa global, la concurrencia máxima, el límite diario y el corte de cuota.

use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use super::{settings, supervisor};
use crate::agents::Studio;
use crate::db::bots::{BotFolder, BotRoutine, BotRoutineInput};
use crate::util::{now_ms, path_key};

pub const MIN_INTERVAL_MINUTES: i64 = 15;
pub const MAX_INTERVAL_MINUTES: i64 = 10_080; // 7 días
const TICK_SECONDS: u64 = 30;
const MAX_WATCH_FILES: usize = 2_000;

/// Parsea una hora `HH:MM` de 24 h.
pub fn parse_hhmm(raw: &str) -> Option<(u32, u32)> {
    let trimmed = raw.trim();
    let (h, m) = trimmed.split_once(':')?;
    if h.len() > 2 || m.len() != 2 {
        return None;
    }
    let hh: u32 = h.parse().ok()?;
    let mm: u32 = m.parse().ok()?;
    (hh < 24 && mm < 60).then_some((hh, mm))
}

pub fn format_hhmm(hh: u32, mm: u32) -> String {
    format!("{hh:02}:{mm:02}")
}

/// Normaliza y valida una rutina antes de guardarla en SQLite.
pub fn validate_input(mut input: BotRoutineInput, folders: &[BotFolder]) -> Result<BotRoutineInput> {
    let clip = |s: &str, max: usize| s.trim().chars().take(max).collect::<String>();
    input.name = clip(&input.name, 80);
    input.prompt = clip(&input.prompt, 2_000);
    if input.name.is_empty() {
        bail!("Ponle un nombre a la rutina.");
    }
    if input.prompt.is_empty() {
        bail!("Indica qué debe hacer el bot cuando se dispare la rutina.");
    }
    match input.kind.as_str() {
        "daily" | "weekdays" => {
            let raw = input.schedule_time.as_deref().unwrap_or("");
            let (hh, mm) = parse_hhmm(raw).ok_or_else(|| anyhow::anyhow!("Indica una hora válida en formato HH:MM."))?;
            input.schedule_time = Some(format_hhmm(hh, mm));
            input.interval_minutes = None;
            input.watch_target = None;
        }
        "interval" => {
            let mins = input.interval_minutes.unwrap_or(0);
            if !(MIN_INTERVAL_MINUTES..=MAX_INTERVAL_MINUTES).contains(&mins) {
                bail!("El intervalo debe estar entre {MIN_INTERVAL_MINUTES} minutos y 7 días.");
            }
            input.interval_minutes = Some(mins);
            input.schedule_time = None;
            input.watch_target = None;
        }
        "watch" => {
            let target = input.watch_target.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("inbox");
            let resolved = if target.eq_ignore_ascii_case("inbox") || target.eq_ignore_ascii_case("recibidos") {
                "inbox".to_owned()
            } else {
                let key = path_key(target);
                let found = folders.iter().find(|f| path_key(&f.path) == key)
                    .ok_or_else(|| anyhow::anyhow!("Solo se puede vigilar la bandeja del bot o una carpeta autorizada en su perfil."))?;
                found.path.clone()
            };
            input.watch_target = Some(resolved);
            input.schedule_time = None;
            input.interval_minutes = None;
        }
        _ => bail!("Tipo de rutina no admitido."),
    }
    Ok(input)
}

/// Calcula el próximo instante de ejecución (epoch ms) estrictamente posterior a `now_ms`.
/// `local_offset_ms`: desfase horario local respecto a UTC (p. ej. +3_600_000 para UTC+1).
pub fn compute_next_run_at(
    kind: &str,
    schedule_time: Option<&str>,
    interval_minutes: Option<i64>,
    now_ms: i64,
    local_offset_ms: i64,
) -> Option<i64> {
    match kind {
        "interval" => {
            let mins = interval_minutes?.clamp(MIN_INTERVAL_MINUTES, MAX_INTERVAL_MINUTES);
            Some(now_ms + mins * 60_000)
        }
        "daily" | "weekdays" => {
            let (hh, mm) = parse_hhmm(schedule_time?)?;
            let target_sec = (hh as i64) * 3_600 + (mm as i64) * 60;
            let now_local_sec = (now_ms + local_offset_ms).div_euclid(1_000);
            let mut day = now_local_sec.div_euclid(86_400);
            for _ in 0..8 {
                let candidate_local = day * 86_400 + target_sec;
                // 1970-01-01 fue jueves: (day + 3) % 7 => 0=Lun .. 4=Vie, 5=Sáb, 6=Dom.
                let weekday = (day + 3).rem_euclid(7);
                let day_ok = kind == "daily" || weekday < 5;
                if day_ok && candidate_local > now_local_sec {
                    return Some(candidate_local * 1_000 - local_offset_ms);
                }
                day += 1;
            }
            None
        }
        _ => None,
    }
}

/// Directorios reales que vigila una rutina `watch`.
pub fn watch_dirs(work: &Path, target: Option<&str>, folders: &[BotFolder]) -> Vec<PathBuf> {
    match target.map(str::trim) {
        None | Some("") | Some("inbox") | Some("recibidos") => {
            let mut dirs = vec![work.join("recibidos")];
            let inbox = work.join("inbox");
            if inbox.is_dir() {
                dirs.push(inbox);
            }
            dirs
        }
        Some(custom) => {
            let key = path_key(custom);
            folders.iter()
                .find(|f| path_key(&f.path) == key)
                .map(|f| vec![PathBuf::from(&f.path)])
                .unwrap_or_default()
        }
    }
}

/// Captura ligera de archivos `(ruta_relativa -> [size, mtime_ms])` sin leer el contenido.
pub fn scan_watch_entries(dirs: &[PathBuf]) -> BTreeMap<String, (u64, i64)> {
    let mut entries = BTreeMap::new();
    for root in dirs {
        if !root.is_dir() {
            continue;
        }
        let prefix = root.file_name().and_then(|n| n.to_str()).unwrap_or("dir");
        let mut pending = vec![root.clone()];
        while let Some(dir) = pending.pop() {
            for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                let Ok(ft) = entry.file_type() else { continue };
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') || name == "node_modules" || name == "target" {
                    continue;
                }
                if ft.is_dir() {
                    pending.push(entry.path());
                } else if ft.is_file() {
                    let Ok(meta) = entry.metadata() else { continue };
                    let modified = meta.modified().ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map_or(0, |d| d.as_millis() as i64);
                    let path = entry.path();
                    let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                    entries.insert(format!("{prefix}/{rel}"), (meta.len(), modified));
                    if entries.len() >= MAX_WATCH_FILES {
                        return entries;
                    }
                }
            }
        }
    }
    entries
}

pub fn serialize_watch_entries(entries: &BTreeMap<String, (u64, i64)>) -> String {
    serde_json::to_string(entries).unwrap_or_else(|_| "{}".into())
}

pub fn parse_watch_entries(raw: &str) -> Option<BTreeMap<String, (u64, i64)>> {
    serde_json::from_str(raw).ok()
}

/// Resultado de evaluar una carpeta vigilada sin invocar ningún modelo.
#[derive(Debug, Clone, PartialEq)]
pub enum WatchDiff {
    /// Primera medición: guarda base sin despertar al bot.
    Baseline { fingerprint: String },
    /// Sin archivos nuevos ni modificados (0 tokens).
    Unchanged,
    /// Solo se borraron archivos: actualiza la huella sin despertar al bot.
    RemovedOnly { fingerprint: String },
    /// Archivos nuevos o modificados detectados: conviene despertar al bot.
    Changed { fingerprint: String, changed_files: Vec<String> },
}

pub fn evaluate_watch(prev_raw: Option<&str>, current: &BTreeMap<String, (u64, i64)>) -> WatchDiff {
    let fingerprint = serialize_watch_entries(current);
    let Some(prev) = prev_raw.and_then(parse_watch_entries) else {
        return WatchDiff::Baseline { fingerprint };
    };
    let changed_files: Vec<String> = current.iter()
        .filter(|(path, meta)| prev.get(*path) != Some(*meta))
        .map(|(path, _)| path.clone())
        .collect();
    if !changed_files.is_empty() {
        return WatchDiff::Changed { fingerprint, changed_files };
    }
    if prev.len() != current.len() {
        return WatchDiff::RemovedOnly { fingerprint };
    }
    WatchDiff::Unchanged
}

/// Crea el prompt concreto de una tarea disparada por rutina.
fn build_routine_prompt(routine: &BotRoutine, changed_files: &[String]) -> String {
    if changed_files.is_empty() {
        return routine.prompt.clone();
    }
    let sample: Vec<&str> = changed_files.iter().take(6).map(String::as_str).collect();
    let suffix = if changed_files.len() > 6 {
        format!(" (+{} más)", changed_files.len() - 6)
    } else {
        String::new()
    };
    format!("{}\n\n[Cambios detectados: {}{}]", routine.prompt, sample.join(", "), suffix)
}

/// Comprueba si el bot puede aceptar una ejecución programada según límite diario y cuota.
fn can_run_within_budget(studio: &Studio, bot: &crate::db::bots::Bot) -> Result<Result<(), &'static str>> {
    let limits = settings::effective_limits(&studio.db, &bot.limits);
    let today = studio.db.bot_turns_today(&bot.id)?;
    if limits.day_spent(today) {
        return Ok(Err("skipped_day"));
    }
    if let Some(model) = bot.models.first() {
        if let Ok(Some(quota)) = supervisor::quota_of(studio, model) {
            if limits.quota_spent(&quota) {
                return Ok(Err("skipped_quota"));
            }
        }
    }
    Ok(Ok(()))
}

/// Ejecuta una pasada del evaluador ligero (0 tokens). Devuelve el número de rutinas encoladas.
pub fn tick(studio: &Arc<Studio>, now: i64, local_offset_ms: i64) -> usize {
    if studio.closing() || supervisor::global_paused(studio) || settings::routines_paused(&studio.db) {
        return 0;
    }
    let Ok(routines) = studio.db.list_enabled_bot_routines() else { return 0 };
    if routines.is_empty() {
        return 0;
    }
    let max_conc = supervisor::max_concurrent(studio);
    let mut enqueued = 0usize;

    for routine in routines {
        if studio.closing() || supervisor::global_paused(studio) {
            break;
        }
        let Ok(bot) = studio.db.get_bot(&routine.bot_id) else { continue };
        let source = format!("schedule:{}", routine.id);
        if studio.db.has_pending_bot_task_source(&bot.id, &source).unwrap_or(true) {
            continue;
        }
        let Ok(work) = studio.db.get_project(&bot.project_id).map(|p| PathBuf::from(p.path)) else { continue };

        let (due, next_run, next_fp, changed_files): (bool, Option<i64>, Option<String>, Vec<String>) =
            if routine.kind == "watch" {
                let dirs = watch_dirs(&work, routine.watch_target.as_deref(), &bot.folders);
                let entries = scan_watch_entries(&dirs);
                match evaluate_watch(routine.watch_fingerprint.as_deref(), &entries) {
                    WatchDiff::Baseline { fingerprint } | WatchDiff::RemovedOnly { fingerprint } => {
                        let _ = studio.db.record_bot_routine_eval(&routine.id, None, None, Some(&fingerprint), routine.last_status.as_deref(), None);
                        (false, None, None, vec![])
                    }
                    WatchDiff::Unchanged => (false, None, None, vec![]),
                    WatchDiff::Changed { fingerprint, changed_files } => (true, None, Some(fingerprint), changed_files),
                }
            } else {
                let Some(scheduled_at) = routine.next_run_at else {
                    let next = compute_next_run_at(&routine.kind, routine.schedule_time.as_deref(), routine.interval_minutes, now, local_offset_ms);
                    let _ = studio.db.record_bot_routine_eval(&routine.id, next, None, None, routine.last_status.as_deref(), None);
                    continue;
                };
                if scheduled_at > now {
                    continue;
                }
                let next = compute_next_run_at(&routine.kind, routine.schedule_time.as_deref(), routine.interval_minutes, now, local_offset_ms);
                (true, next, None, vec![])
            };

        if !due {
            continue;
        }

        // Respetar concurrencia máxima antes de despertar un bot adicional.
        if studio.db.busy_bots().unwrap_or(i64::MAX) >= max_conc {
            continue;
        }

        match can_run_within_budget(studio, &bot) {
            Ok(Ok(())) => {
                let prompt = build_routine_prompt(&routine, &changed_files);
                match supervisor::enqueue_scheduled(studio, &bot.id, &routine.id, &prompt) {
                    Ok(true) => {
                        let _ = studio.db.record_bot_routine_eval(
                            &routine.id,
                            next_run,
                            Some(now),
                            next_fp.as_deref(),
                            Some("queued"),
                            None,
                        );
                        enqueued += 1;
                    }
                    Ok(false) => {
                        let _ = studio.db.record_bot_routine_eval(
                            &routine.id,
                            next_run,
                            None,
                            next_fp.as_deref(),
                            Some("skipped_paused"),
                            None,
                        );
                    }
                    Err(err) => {
                        let msg = crate::agents::redact_secrets(&format!("{err:#}"));
                        let _ = studio.db.record_bot_routine_eval(
                            &routine.id,
                            next_run,
                            None,
                            next_fp.as_deref(),
                            Some("error"),
                            Some(&msg),
                        );
                    }
                }
            }
            Ok(Err(reason)) => {
                let _ = studio.db.record_bot_routine_eval(
                    &routine.id,
                    next_run,
                    None,
                    next_fp.as_deref(),
                    Some(reason),
                    None,
                );
                studio.bots.changed(studio, &bot.id);
            }
            Err(_) => {}
        }
    }

    enqueued
}

/// Inicializa la huella de una rutina `watch` al crearla o activarla.
pub fn initial_watch_fingerprint(work: &Path, input: &BotRoutineInput, folders: &[BotFolder]) -> Option<String> {
    if input.kind != "watch" {
        return None;
    }
    let dirs = watch_dirs(work, input.watch_target.as_deref(), folders);
    Some(serialize_watch_entries(&scan_watch_entries(&dirs)))
}

/// Arranca el bucle de comprobación periódica en local mientras Duovra está abierta.
pub fn start(studio: Arc<Studio>) {
    let weak = Arc::downgrade(&studio);
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(TICK_SECONDS));
        // La primera pasada espera un intervalo para no competir con el arranque de la ventana.
        interval.tick().await;
        loop {
            interval.tick().await;
            let Some(studio) = weak.upgrade() else { break };
            if studio.closing() {
                break;
            }
            let offset = studio.db.local_offset_ms();
            let _ = tick(&studio, now_ms(), offset);
        }
    });
}

#[allow(dead_code)]
pub fn status_json(routine: &BotRoutine) -> Value {
    json!({
        "id": routine.id,
        "enabled": routine.enabled,
        "nextRunAt": routine.next_run_at,
        "lastRunAt": routine.last_run_at,
        "lastStatus": routine.last_status,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn calcula_proxima_ejecucion_diaria_laborables_e_intervalo() {
        // 2026-06-05 es viernes. 08:30 UTC (epoch seconds = 1780648200).
        // Verifiquemos weekday: 1780648200 / 86400 = 20609 días; (20609 + 3) % 7 = 4 (viernes).
        let fri_0830 = 20_609 * 86_400_000 + 8 * 3_600_000 + 30 * 60_000;
        let fri_0900 = 20_609 * 86_400_000 + 9 * 3_600_000;
        let sat_0900 = 20_610 * 86_400_000 + 9 * 3_600_000;
        let mon_0900 = 20_612 * 86_400_000 + 9 * 3_600_000;

        assert_eq!(compute_next_run_at("daily", Some("09:00"), None, fri_0830, 0), Some(fri_0900));
        // Si ya son las 09:00 exactas, la siguiente diaria es mañana sábado a las 09:00.
        assert_eq!(compute_next_run_at("daily", Some("09:00"), None, fri_0900, 0), Some(sat_0900));
        // En días laborables, tras el viernes a las 09:00 salta al lunes a las 09:00.
        assert_eq!(compute_next_run_at("weekdays", Some("09:00"), None, fri_0900, 0), Some(mon_0900));
        // Con offset UTC+2 (+7_200_000 ms), 08:30 UTC son las 10:30 local => diaria a las 09:00 local pasa a mañana 07:00 UTC.
        assert_eq!(
            compute_next_run_at("daily", Some("09:00"), None, fri_0830, 7_200_000),
            Some(20_610 * 86_400_000 + 7 * 3_600_000)
        );
        // Intervalo aplica mínimo de 15 minutos.
        assert_eq!(compute_next_run_at("interval", None, Some(30), fri_0830, 0), Some(fri_0830 + 30 * 60_000));
        assert_eq!(compute_next_run_at("interval", None, Some(2), fri_0830, 0), Some(fri_0830 + 15 * 60_000));
    }

    #[test]
    fn valida_rutinas_y_rechaza_intervalos_cortos_o_carpetas_ajenas() {
        let folders = vec![BotFolder { path: "C:/proyecto/docs".into(), access: "read".into() }];
        let ok = validate_input(BotRoutineInput {
            name: "Revisión diaria".into(),
            prompt: "Resume novedades".into(),
            kind: "daily".into(),
            schedule_time: Some("9:05".into()),
            interval_minutes: None,
            watch_target: None,
            enabled: false,
        }, &folders).unwrap();
        assert_eq!(ok.schedule_time.as_deref(), Some("09:05"));

        // Intervalo menor de 15 minutos se rechaza para no quemar cuota.
        assert!(validate_input(BotRoutineInput {
            name: "Muy frecuente".into(),
            prompt: "Comprueba".into(),
            kind: "interval".into(),
            schedule_time: None,
            interval_minutes: Some(5),
            watch_target: None,
            enabled: false,
        }, &folders).is_err());

        // Carpeta no autorizada en el bot se rechaza.
        assert!(validate_input(BotRoutineInput {
            name: "Vigilar".into(),
            prompt: "Revisa".into(),
            kind: "watch".into(),
            schedule_time: None,
            interval_minutes: None,
            watch_target: Some("C:/Windows/System32".into()),
            enabled: false,
        }, &folders).is_err());

        // Inbox siempre se admite.
        let inbox = validate_input(BotRoutineInput {
            name: "Vigilar bandeja".into(),
            prompt: "Procesa lo nuevo".into(),
            kind: "watch".into(),
            schedule_time: None,
            interval_minutes: None,
            watch_target: Some("inbox".into()),
            enabled: false,
        }, &folders).unwrap();
        assert_eq!(inbox.watch_target.as_deref(), Some("inbox"));
    }

    #[test]
    fn el_disparador_watch_detecta_archivos_nuevos_y_omite_sin_cambios() {
        let dir = std::env::temp_dir().join(format!("duovra-watch-{}", crate::util::new_id()));
        let inbox = dir.join("recibidos");
        std::fs::create_dir_all(&inbox).unwrap();

        let first = scan_watch_entries(std::slice::from_ref(&inbox));
        let WatchDiff::Baseline { fingerprint: fp0 } = evaluate_watch(None, &first) else {
            panic!("primera lectura debe ser baseline");
        };
        // Sin cambios => Unchanged (0 tokens).
        assert_eq!(evaluate_watch(Some(&fp0), &first), WatchDiff::Unchanged);

        // Llega un archivo nuevo => Changed.
        std::fs::write(inbox.join("informe.md"), "# Informe").unwrap();
        let second = scan_watch_entries(std::slice::from_ref(&inbox));
        let WatchDiff::Changed { fingerprint: fp1, changed_files } = evaluate_watch(Some(&fp0), &second) else {
            panic!("archivo nuevo debe disparar Changed");
        };
        assert_eq!(changed_files, ["recibidos/informe.md"]);

        // Sin cambios tras procesar => Unchanged.
        assert_eq!(evaluate_watch(Some(&fp1), &second), WatchDiff::Unchanged);

        // Si el usuario borra el archivo, actualiza baseline sin despertar al modelo.
        std::fs::remove_file(inbox.join("informe.md")).unwrap();
        let third = scan_watch_entries(std::slice::from_ref(&inbox));
        assert!(matches!(evaluate_watch(Some(&fp1), &third), WatchDiff::RemovedOnly { .. }));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn las_rutinas_nacen_desactivadas_en_sqlite() {
        let db = Db::open_memory().unwrap();
        let bot = db.create_bot("b", "C:/bots/b/work", &crate::db::bots::tests::input("Lía")).unwrap();
        let routine = db.create_bot_routine(&bot.id, &BotRoutineInput {
            name: "Mañanas".into(),
            prompt: "Resumen".into(),
            kind: "daily".into(),
            schedule_time: Some("09:00".into()),
            interval_minutes: None,
            watch_target: None,
            enabled: false,
        }, None, None).unwrap();
        assert!(!routine.enabled);
        assert!(db.list_enabled_bot_routines().unwrap().is_empty());
    }
}
