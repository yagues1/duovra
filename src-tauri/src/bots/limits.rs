//! Límites de un bot. Funciones puras: se comprueban antes de cada turno, nunca a mitad.

use serde_json::Value;

use crate::db::bots::{BotLimits, BotRun, BotTask};

#[derive(Debug, Clone, PartialEq)]
pub struct Quota {
    pub used_percent: f64,
    /// Renovación en milisegundos, si el proveedor la informa.
    pub resets_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    Go,
    /// Agotó los turnos o los minutos del tramo: «Continuar» concede otro igual.
    Grant,
    /// Agotó los turnos del día.
    Day,
    Quota(Quota),
}

/// Minutos de trabajo del tramo vigente. No cuenta lo que esperó un permiso o una respuesta.
pub fn worked_ms(task: &BotTask, runs: &[BotRun]) -> i64 {
    runs.iter()
        .filter(|r| r.turn > task.grant_turn)
        .filter_map(|r| Some((r.finished_at? - r.started_at - r.waited_ms).max(0)))
        .sum()
}

pub fn check(limits: &BotLimits, task: &BotTask, runs: &[BotRun], today: i64, quota: Option<Quota>) -> Verdict {
    let turns = runs.iter().filter(|r| r.turn > task.grant_turn).count() as i64;
    if turns >= limits.max_turns_per_task {
        return Verdict::Grant;
    }
    if today >= limits.max_turns_per_day {
        return Verdict::Day;
    }
    if worked_ms(task, runs) >= limits.max_task_minutes * 60_000 {
        return Verdict::Grant;
    }
    match quota {
        Some(q) if q.used_percent >= limits.quota_stop_percent as f64 => Verdict::Quota(q),
        _ => Verdict::Go,
    }
}

/// Ventana de cuota más gastada que afecta a ese modelo, según la última lectura guardada. `None` si la
/// CLI no la informa: entonces solo rigen los límites propios. Las ventanas ya renovadas no cuentan.
pub fn quota_reading(agent: &str, stored: &Value, account: &str, model: &str, now: i64) -> Option<Quota> {
    let window = |w: &Value| -> Option<Quota> {
        let used_percent = w["usedPercent"].as_f64()?;
        let resets_at = w["resetsAt"].as_i64().map(|s| s * 1000);
        (resets_at.is_none_or(|at| at > now)).then_some(Quota { used_percent, resets_at })
    };
    let windows: Vec<Quota> = match agent {
        "claude" => stored[account]["windows"].as_object()?.iter()
            .filter(|(name, _)| match name.as_str() {
                "five_hour" | "seven_day" => true,
                other => other.strip_prefix("seven_day_").is_some_and(|family| model.contains(family)),
            })
            .filter_map(|(_, w)| window(w)).collect(),
        "codex" => ["primary", "secondary"].iter().filter_map(|name| window(&stored[account]["data"]["rateLimits"][*name])).collect(),
        _ => return None,
    };
    windows.into_iter().max_by(|a, b| a.used_percent.total_cmp(&b.used_percent))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::json;

    pub(crate) fn task(grant_turn: i64) -> BotTask {
        BotTask {
            id: "t".into(), bot_id: "b".into(), source: "user".into(), prompt: String::new(), attachments: vec![], state: "running".into(), wait_reason: None,
            resume_at: None, model_position: 0, revision: 0, summary: None, error: None, grants: 1, grant_turn,
            created_at: 0, started_at: None, finished_at: None,
        }
    }

    pub(crate) fn run(turn: i64, minutes: i64, waited: i64) -> BotRun {
        BotRun {
            id: turn.to_string(), task_id: "t".into(), bot_id: "b".into(), message_id: None, turn, reason: "continue".into(),
            agent: "claude".into(), model: "haiku".into(), outcome: Some("done".into()), failure: None, had_effects: false, auto_denied: 0,
            waited_ms: waited * 60_000, started_at: 0, finished_at: Some(minutes * 60_000),
        }
    }

    #[test]
    fn cada_tramo_vuelve_a_contar_turnos_y_minutos() {
        let limits = BotLimits::default();
        let runs: Vec<_> = (1..=6).map(|n| run(n, 1, 0)).collect();
        assert_eq!(check(&limits, &task(0), &runs[..5], 5, None), Verdict::Go);
        assert_eq!(check(&limits, &task(0), &runs, 6, None), Verdict::Grant);
        assert_eq!(check(&limits, &task(6), &runs, 6, None), Verdict::Go, "«Continuar» concede otro tramo");
        assert_eq!(check(&limits, &task(6), &runs, 40, None), Verdict::Day, "el límite diario sigue mandando");
        assert_eq!(check(&limits, &task(0), &[run(1, 31, 0)], 1, None), Verdict::Grant);
        assert_eq!(check(&limits, &task(0), &[run(1, 31, 5)], 1, None), Verdict::Go, "esperar un permiso no gasta minutos");
    }

    #[test]
    fn la_cuota_ignora_ventanas_renovadas_y_las_de_otros_modelos() {
        let now = 1_000_000_000_000;
        let stored = json!({ "default": { "windows": {
            "five_hour": { "usedPercent": 99, "resetsAt": now / 1000 - 5 }, "seven_day": { "usedPercent": 40, "resetsAt": now / 1000 + 60 },
            "seven_day_opus": { "usedPercent": 95, "resetsAt": null },
        } } });
        let read = |model| quota_reading("claude", &stored, "default", model, now).unwrap().used_percent;
        assert_eq!((read("haiku"), read("claude-opus-5-5")), (40.0, 95.0));
        assert_eq!(quota_reading("claude", &stored, "otra", "haiku", now), None);
        let codex = json!({ "default": { "data": { "rateLimits": { "primary": { "usedPercent": 86, "resetsAt": now / 1000 + 60 }, "secondary": null } } } });
        let quota = quota_reading("codex", &codex, "default", "gpt-6-luna", now).unwrap();
        assert_eq!(quota.resets_at, Some(now + 60_000));
        assert!(matches!(check(&BotLimits::default(), &task(0), &[], 0, Some(quota)), Verdict::Quota(_)));
    }
}
