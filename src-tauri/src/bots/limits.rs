//! Límites de un bot y detector de bucles. Funciones puras: se comprueban entre turnos, nunca a mitad.

use serde_json::Value;
use std::collections::HashSet;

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

impl BotLimits {
    pub fn day_spent(&self, today: i64) -> bool {
        self.max_turns_per_day > 0 && today >= self.max_turns_per_day
    }

    pub fn quota_spent(&self, quota: &Quota) -> bool {
        self.quota_stop_percent > 0 && quota.used_percent >= self.quota_stop_percent as f64
    }
}

pub fn check(limits: &BotLimits, task: &BotTask, runs: &[BotRun], today: i64, quota: Option<Quota>) -> Verdict {
    let turns = runs.iter().filter(|r| r.turn > task.grant_turn).count() as i64;
    if limits.max_turns_per_task > 0 && turns >= limits.max_turns_per_task {
        return Verdict::Grant;
    }
    if limits.day_spent(today) {
        return Verdict::Day;
    }
    if limits.max_task_minutes > 0 && worked_ms(task, runs) >= limits.max_task_minutes * 60_000 {
        return Verdict::Grant;
    }
    match quota {
        Some(q) if limits.quota_spent(&q) => Verdict::Quota(q),
        _ => Verdict::Go,
    }
}

/// Turnos seguidos con lo mismo que bastan para parar a un bot.
pub const LOOP_TURNS: usize = 3;

/// Lo que no avanzó en un turno: cada acción fallida o rechazada con su resultado o, si no hubo ninguna
/// acción, la propia respuesta. Probar, corregir y volver a probar da resultados distintos: no es un bucle.
pub fn stalls(items: &Value, reply: &str) -> HashSet<String> {
    let mut acted = false;
    let mut out = HashSet::new();
    for item in items.as_array().into_iter().flatten() {
        let kind = item["kind"].as_str().unwrap_or_default();
        if matches!(kind, "" | "text" | "reasoning" | "notice" | "plan" | "plan_proposal" | "question" | "diff") {
            continue;
        }
        acted = true;
        let failed = matches!(item["status"].as_str(), Some("failed" | "declined"))
            || (kind == "command" && item["exitCode"].as_i64().is_some_and(|code| code != 0));
        if failed {
            let what = ["command", "changes", "input"].iter().map(|key| &item[*key]).find(|v| !v.is_null()).unwrap_or(&Value::Null);
            let result = if item["output"].is_null() { &item["result"] } else { &item["output"] };
            out.insert(format!("{kind}|{}|{what}|{}", item["tool"], steady(&result.to_string())));
        }
    }
    if !acted {
        out.insert(format!("text|{}", steady(reply)));
    }
    out
}

/// Sin duraciones ni horas, que cambian en cada intento («in 0.53s», «10:42:07»).
fn steady(text: &str) -> String {
    let clock = |word: &str| {
        let word = word.trim_matches(|c: char| !c.is_alphanumeric());
        let rest = word.trim_start_matches(|c: char| c.is_ascii_digit() || matches!(c, '.' | ',' | ':'));
        word.len() > rest.len() && (matches!(rest, "ms" | "s" | "sec") || (rest.is_empty() && word.contains(':')))
    };
    text.split_whitespace().filter(|word| !clock(word)).collect::<Vec<_>>().join(" ")
}

/// ¿Los últimos turnos tropiezan todos con lo mismo?
pub fn looping(turns: &[HashSet<String>]) -> bool {
    turns.len() >= LOOP_TURNS && {
        let last = &turns[turns.len() - LOOP_TURNS..];
        last[0].iter().any(|stall| last[1..].iter().all(|turn| turn.contains(stall)))
    }
}

/// ¿Trata de ese modelo un límite llamado así? `opus` cubre toda la familia; `opus_5` no es `opus-5-6`, pero
/// sí `opus-5-20260401`.
fn names_model(name: &str, model: &str) -> bool {
    let words = |text: &str| -> Vec<String> {
        text.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_owned).collect()
    };
    let number = |word: &String| word.chars().all(|c| c.is_ascii_digit());
    let (name, model) = (words(name), words(model));
    !name.is_empty() && model.windows(name.len()).enumerate().any(|(at, part)| {
        part == name && !(name.last().is_some_and(number) && model.get(at + name.len()).is_some_and(|next| next.len() <= 2 && number(next)))
    })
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
            .filter(|(name, w)| match name.as_str() {
                "five_hour" | "seven_day" => true,
                other => {
                    let name = ["seven_day_", "five_hour_"].iter().find_map(|prefix| other.strip_prefix(prefix)).unwrap_or(other);
                    names_model(w["label"].as_str().unwrap_or(name), model)
                }
            })
            .filter_map(|(_, w)| window(w)).collect(),
        "codex" => {
            let data = &stored[account]["data"];
            let main = data["rateLimits"]["limitId"].as_str().unwrap_or("codex");
            // El límite general y los propios del modelo (`rateLimitsByLimitId`, ausente en Codex antiguos).
            let own = data["rateLimitsByLimitId"].as_object().into_iter().flatten()
                .filter(|(id, limit)| id.as_str() != main && names_model(limit["limitName"].as_str().unwrap_or(id), model))
                .map(|(_, limit)| limit);
            std::iter::once(&data["rateLimits"]).chain(own)
                .flat_map(|limit| ["primary", "secondary"].map(|name| window(&limit[name]))).flatten().collect()
        }
        "google" => {
            let model_lc = model.trim().to_ascii_lowercase();
            let is_general = model_lc.is_empty()
                || model_lc.starts_with("gemini")
                || model_lc.contains("orchestrator");
            let groups = stored["groups"].as_array()?;
            let mut out = vec![];
            for group in groups {
                let group_general = group["general"].as_bool().unwrap_or(false);
                let applies = if is_general {
                    group_general
                } else {
                    !group_general && {
                        let name = group["name"].as_str().unwrap_or_default();
                        name.is_empty()
                            || name
                                .split(|c: char| !c.is_alphanumeric())
                                .filter(|w| !w.is_empty() && !matches!(w.to_ascii_lowercase().as_str(), "and" | "models" | "model"))
                                .any(|w| names_model(w, &model_lc))
                    }
                };
                if !applies {
                    continue;
                }
                for w in group["windows"].as_array().into_iter().flatten() {
                    let Some(rem) = w["remainingPercent"].as_f64() else { continue };
                    let used_percent = (100.0 - rem.clamp(0.0, 100.0)).clamp(0.0, 100.0);
                    let resets_at = w["resetsAt"].as_i64().map(|s| s * 1000);
                    if resets_at.is_none_or(|at| at > now) {
                        out.push(Quota { used_percent, resets_at });
                    }
                }
            }
            out
        }
        _ => return None,
    };
    // Con varias igual de gastadas manda la que más tarda en renovarse (o la que no dice cuándo).
    let renewal = |q: &Quota| q.resets_at.unwrap_or(i64::MAX);
    windows.into_iter().max_by(|a, b| a.used_percent.total_cmp(&b.used_percent).then(renewal(a).cmp(&renewal(b))))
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
        let free = BotLimits::default();
        let many: Vec<_> = (1..=200).map(|n| run(n, 60, 0)).collect();
        assert_eq!(check(&free, &task(0), &many, 900, None), Verdict::Go, "sin límites por defecto");
        let limits = BotLimits { max_turns_per_task: 6, max_turns_per_day: 40, max_task_minutes: 30, ..free };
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
        let spent = json!({ "default": { "windows": {
            "five_hour": { "usedPercent": 100, "resetsAt": now / 1000 + 60 }, "seven_day": { "usedPercent": 100, "resetsAt": now / 1000 + 9_000 },
        } } });
        assert_eq!(quota_reading("claude", &spent, "default", "haiku", now).unwrap().resets_at, Some(now + 9_000_000), "hasta que no se renuevan las dos no hay cuota");
        let codex = json!({ "default": { "data": { "rateLimits": { "primary": { "usedPercent": 86, "resetsAt": now / 1000 + 60 }, "secondary": null } } } });
        let quota = quota_reading("codex", &codex, "default", "gpt-6-luna", now).unwrap();
        assert_eq!(quota.resets_at, Some(now + 60_000));
        assert!(matches!(check(&BotLimits::default(), &task(0), &[], 0, Some(quota.clone())), Verdict::Quota(_)));
        let off = BotLimits { quota_stop_percent: 0, ..Default::default() };
        assert_eq!(check(&off, &task(0), &[], 0, Some(quota)), Verdict::Go, "el corte de cuota es opcional");
    }

    #[test]
    fn el_plan_gratuito_de_codex_frena_con_su_ventana_de_30_dias() {
        let now = 1_000_000_000_000;
        let stored = json!({ "default": { "data": { "rateLimits": { "limitId": "codex", "primary": { "usedPercent": 100, "windowDurationMins": 43200, "resetsAt": now / 1000 + 900_000 }, "secondary": null } } } });
        let quota = quota_reading("codex", &stored, "default", "gpt-6-luna", now).unwrap();
        assert_eq!(quota.resets_at, Some(now + 900_000_000));
        assert!(matches!(check(&BotLimits::default(), &task(0), &[], 0, Some(quota)), Verdict::Quota(_)));
    }

    #[test]
    fn los_limites_por_modelo_solo_frenan_a_su_modelo() {
        let now = 1_000_000_000_000;
        let main = json!({ "limitId": "codex", "primary": { "usedPercent": 10, "resetsAt": null }, "secondary": null });
        let codex = json!({ "default": { "data": { "rateLimits": main, "rateLimitsByLimitId": {
            "codex": main, "codex_spark": { "limitId": "codex_spark", "limitName": "GPT-5.3-Codex-Spark", "primary": { "usedPercent": 97, "resetsAt": null }, "secondary": null },
        } } } });
        let read = |model| quota_reading("codex", &codex, "default", model, now).unwrap().used_percent;
        assert_eq!((read("gpt-5.3-codex-spark"), read("gpt-6-luna")), (97.0, 10.0));
        let claude = json!({ "default": { "windows": {
            "seven_day": { "usedPercent": 1 }, "seven_day_fable": { "usedPercent": 91 }, "seven_day_opus_5": { "usedPercent": 92 }, "seven_day_cowork": { "usedPercent": 99 }, "seven_day_z": { "usedPercent": 93, "label": "Sonnet 5.6" },
        } } });
        let read = |model| quota_reading("claude", &claude, "default", model, now).unwrap().used_percent;
        assert_eq!([read("claude-fable-5-2"), read("claude-opus-5"), read("claude-opus-5-6"), read("claude-sonnet-5-6"), read("claude-haiku-5-5")], [91.0, 92.0, 1.0, 93.0, 1.0]);
    }

    #[test]
    fn cuota_de_google_separa_grupo_gemini_y_grupo_partner() {
        let now = 1_000_000_000_000;
        let stored = json!({
            "receivedAt": now,
            "groups": [
                {
                    "name": "Gemini Models",
                    "general": true,
                    "windows": [
                        { "id": "gemini-5h", "windowDurationMins": 300, "remainingPercent": 10, "resetsAt": now / 1000 + 3600 },
                        { "id": "gemini-weekly", "windowDurationMins": 10080, "remainingPercent": 70, "resetsAt": now / 1000 + 86400 },
                        { "id": "gemini-expired", "windowDurationMins": 300, "remainingPercent": 0, "resetsAt": now / 1000 - 10 }
                    ]
                },
                {
                    "name": "Claude and GPT models",
                    "general": false,
                    "windows": [
                        { "id": "3p-5h", "windowDurationMins": 300, "remainingPercent": 0, "resetsAt": now / 1000 + 1800 },
                        { "id": "3p-weekly", "windowDurationMins": 10080, "remainingPercent": 80, "resetsAt": null }
                    ]
                }
            ]
        });
        let neon = quota_reading("google", &stored, "default", "gemini-4-neon-high", now).unwrap();
        assert_eq!(neon.used_percent, 90.0);
        assert_eq!(neon.resets_at, Some(now + 3_600_000));
        let orch = quota_reading("google", &stored, "default", "gemini-pro-orchestrator-neon", now).unwrap();
        assert_eq!(orch.used_percent, 90.0);
        let partner = quota_reading("google", &stored, "default", "claude-opus-5-6-high", now).unwrap();
        assert_eq!(partner.used_percent, 100.0);
        assert_eq!(partner.resets_at, Some(now + 1_800_000));
        assert!(matches!(check(&BotLimits::default(), &task(0), &[], 0, Some(partner)), Verdict::Quota(_)));
        assert_eq!(quota_reading("google", &json!({}), "default", "gemini-4-neon", now), None);
    }

    #[test]
    fn solo_es_un_bucle_repetir_tres_turnos_seguidos_el_mismo_fallo() {
        let cmd = |command: &str, output: &str| json!([{ "kind": "command", "tool": "Bash", "status": "failed", "exitCode": 1, "command": command, "output": output }]);
        let turns = |list: &[Value]| list.iter().map(|items| stalls(items, "sigo")).collect::<Vec<_>>();
        let same = |time: &str| cmd("npm test", &format!("2 failed in {time}"));
        assert!(looping(&turns(&[same("0.5s"), same("1.2s"), same("900ms")])), "la duración no cuenta");
        assert!(!looping(&turns(&[same("1s"), same("1s")])), "dos no bastan");
        assert!(!looping(&turns(&[cmd("npm test", "3 failed"), cmd("npm test", "2 failed"), cmd("npm test", "1 failed")])), "arreglar por partes es avanzar");
        assert!(!looping(&turns(&[same("1s"), cmd("npm i", "red"), same("1s"), same("1s")])), "tienen que ser seguidos");
        let denied = json!([{ "kind": "command", "status": "declined", "command": "npm publish" }, { "kind": "tool", "tool": "Read", "status": "completed" }]);
        assert!(looping(&turns(&[denied.clone(), denied.clone(), denied])), "una lectura correcta entre medias no lo disimula");
        // Sin ninguna acción, cuenta decir lo mismo.
        let says = |text: &str| stalls(&json!([]), text);
        assert!(looping(&[says("Sigo en ello."), says("Sigo en ello."), says("Sigo en ello.")]));
        assert!(!looping(&[says("Parte 1"), says("Parte 2"), says("Parte 3")]));
        let read = json!([{ "kind": "tool", "tool": "Read", "status": "completed" }]);
        assert!(!looping(&turns(&[read.clone(), read.clone(), read])), "trabajar bien no es un bucle");
    }
}
