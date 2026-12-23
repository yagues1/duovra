//! Reglas de proyección. Los contadores ausentes conservan su valor desconocido.

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub fn number(v: &Value) -> Option<i64> {
    v.as_i64().filter(|n| *n >= 0)
}

fn sum(values: &[Option<i64>]) -> Option<i64> {
    values.iter().try_fold(0i64, |acc, n| acc.checked_add((*n)?))
}

pub fn status(v: &Value) -> Option<&'static str> {
    match v.as_str()? {
        "pending" | "pendingInit" => Some("pending"),
        "in_progress" | "inProgress" | "running" | "started" => Some("running"),
        "completed" => Some("completed"),
        "blocked" => Some("blocked"),
        "failed" | "errored" => Some("failed"),
        "cancelled" | "stopped" | "shutdown" | "killed" => Some("cancelled"),
        "interrupted" => Some("interrupted"),
        _ => None,
    }
}

pub fn plan_steps(value: &Value, title_key: &str) -> Option<Vec<Value>> {
    let rows = value.as_array()?;
    rows.iter().map(|row| {
        Some(json!({
            "title": row[title_key].as_str()?, "status": status(&row["status"]),
            "description": row["description"], "activeForm": row["activeForm"],
        }))
    }).collect()
}

const CODEX_KEYS: [&str; 6] = [
    "inputTokens", "cachedInputTokens", "cacheWriteInputTokens",
    "outputTokens", "reasoningOutputTokens", "totalTokens",
];

#[derive(Default)]
pub struct CodexUsage {
    previous: Value,
    fresh: bool,
    first: bool,
    discontinuous: bool,
    pub partial: bool,
    added: [Option<i64>; CODEX_KEYS.len()],
}

impl CodexUsage {
    pub fn new(fresh: bool, baseline: Value) -> Self {
        Self { previous: baseline, fresh, first: true, ..Default::default() }
    }

    pub fn snapshot(&mut self, snapshot: &Value, session: &str) -> Option<Value> {
        let total = &snapshot["total"];
        let current_total = number(&total["totalTokens"])?;
        let last = &snapshot["last"];
        let trusted = self.fresh || self.previous.is_object();
        if !trusted { self.partial = true; }
        let prior_total = number(&self.previous["totalTokens"]);
        let regressed = prior_total.is_some_and(|p| current_total < p);
        let gap = self.first && !self.fresh && prior_total
            .is_some_and(|p| current_total > p && Some(current_total - p) != number(&last["totalTokens"]));
        // App Server también puede rellenar el contador hasta la ventana de
        // contexto. Ese snapshot sintético carece de entrada y salida.
        let synthetic = current_total > 0 && number(&total["inputTokens"]) == Some(0)
            && number(&total["outputTokens"]) == Some(0);
        self.discontinuous |= synthetic;
        self.first = false;
        if gap || regressed || synthetic { self.partial = true; }
        let advanced = prior_total.map_or(self.fresh && current_total > 0, |p| current_total > p);
        for (i, key) in CODEX_KEYS.iter().enumerate() {
            let before = if self.fresh { Some(0) } else { number(&self.previous[key]) };
            let delta = number(&total[key]).zip(before)
                .and_then(|(current, before)| current.checked_sub(before).filter(|n| *n >= 0));
            match delta {
                Some(n) if !gap && !regressed && !self.discontinuous && (advanced || self.added[i].is_some()) => {
                    self.added[i] = self.added[i].unwrap_or(0).checked_add(n);
                }
                None if i != 2 => self.partial = true,
                _ => {}
            }
        }
        if !regressed && !synthetic { self.previous = total.clone(); }
        self.fresh = false;
        let [input, read, write, output, reasoning, total_tokens] = self.added;
        let observed_request = total_tokens.is_some() && !regressed && !self.discontinuous;
        let context_window = number(&snapshot["modelContextWindow"])
            .or_else(|| number(&snapshot["contextWindow"]))
            .or_else(|| number(&snapshot["maxContextTokens"]))
            .filter(|n| observed_request && *n > 0);
        Some(json!({
            "accountingVersion": 1, "source": "codex", "sessionId": session,
            "inputTokens": input, "cachedInputTokens": read, "cacheWriteInputTokens": write,
            "freshInputTokens": input.zip(read).and_then(|(i, r)| i.checked_sub(r).filter(|n| *n >= 0)),
            "outputTokens": output, "reasoningTokens": reasoning, "totalTokens": total_tokens,
            "contextTokens": number(&last["inputTokens"]).filter(|n| observed_request && *n > 0),
            "contextWindow": context_window,
            "threadTotal": self.previous, "lastRequest": if observed_request { last } else { &Value::Null },
            "partial": self.partial || total_tokens.is_none(),
        }))
    }
}

const CLAUDE_INPUT: [&str; 3] = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"];

/// Consumo del hilo principal de un turno de Claude Code.
///
/// Un turno puede traer varios `result` (comprobado con 2.1.356): si queda una tarea en segundo plano, la CLI
/// cierra la respuesta y, al terminar la tarea, continúa y emite otro `result` con `origin.kind =
/// "task-notification"`. El `usage` de cada uno cubre solo su tramo, así que se suman. `requests` y `outputs`
/// guardan únicamente las peticiones del tramo abierto, que todavía no cubre ningún `result`.
#[derive(Default)]
pub struct ClaudeUsage {
    seen: HashSet<String>,
    requests: HashMap<String, [Option<i64>; 3]>,
    outputs: HashMap<String, i64>,
    /// Entrada nueva, lectura de caché, creación de caché y salida de los tramos cerrados.
    settled: Option<[Option<i64>; 4]>,
    /// Parte de la creación de caché con vigencia de 5 min, por petición del tramo abierto y de los cerrados.
    /// Claude Code guarda casi todo a 1 h, que cuesta más: `None` es que la CLI no lo detalló.
    short_writes: HashMap<String, i64>,
    settled_short: Option<i64>,
    results: HashSet<String>,
    /// Algún tramo cerrado terminó mal o llegó incompleto.
    incomplete: bool,
    turns: Option<i64>,
    duration_ms: Option<i64>,
}

fn plus(a: Option<i64>, b: Option<i64>) -> Option<i64> {
    a?.checked_add(b?)
}

/// Suma lo que haya: un tramo sin el dato no borra el de los demás.
fn plus_known(a: Option<i64>, b: Option<i64>) -> Option<i64> {
    match (a, b) { (Some(a), Some(b)) => a.checked_add(b), (a, b) => a.or(b) }
}

/// Tokens guardados en caché a 5 min según el desglose de Anthropic (`cache_creation`).
fn short_write(usage: &Value) -> Option<i64> {
    number(&usage["cache_creation"]["ephemeral_5m_input_tokens"])
}

impl ClaudeUsage {
    pub fn context_tokens(usage: &Value) -> Option<i64> {
        let mut total = 0i64;
        let mut any = false;
        for key in CLAUDE_INPUT {
            if let Some(n) = number(&usage[key]) {
                total = total.checked_add(n)?;
                any = true;
            }
        }
        any.then_some(total)
    }
    pub fn request(&mut self, id: &str, usage: &Value) -> bool {
        if id.is_empty() || !usage.is_object() || self.seen.contains(id) { return false; }
        self.seen.insert(id.to_owned());
        self.requests.insert(id.to_owned(), CLAUDE_INPUT.map(|key| number(&usage[key])));
        if let Some(n) = short_write(usage) { self.short_writes.insert(id.to_owned(), n); }
        true
    }
    pub fn record_output(&mut self, id: &str, usage: &Value) -> bool {
        let Some(out) = number(&usage["output_tokens"]) else { return false };
        // Una petición que ya cubrió un `result` no se vuelve a contar.
        if id.is_empty() || (self.seen.contains(id) && !self.requests.contains_key(id)) { return false; }
        match self.outputs.get_mut(id) {
            Some(prev) if out > *prev => { *prev = out; true }
            Some(_) => false,
            None => { self.outputs.insert(id.to_owned(), out); true }
        }
    }

    /// Suma de las peticiones del tramo abierto. Vacío si no hay ninguna.
    fn open(&self) -> Option<[Option<i64>; 4]> {
        if self.requests.is_empty() && self.outputs.is_empty() { return None; }
        let input = |i: usize| if self.requests.is_empty() { None } else {
            self.requests.values().try_fold(0i64, |acc, usage| acc.checked_add(usage[i]?))
        };
        let output = if self.outputs.is_empty() { None } else {
            self.outputs.values().try_fold(0i64, |acc, v| acc.checked_add(*v))
        };
        Some([input(0), input(1), input(2), output])
    }

    fn open_short(&self) -> Option<i64> {
        self.short_writes.values().fold(None, |acc, n| plus_known(acc, Some(*n)))
    }

    /// Cierra el tramo abierto con su `result`. Devuelve `false` si ese `result` ya se había contado.
    pub fn settle(&mut self, result: &Value) -> bool {
        if let Some(id) = result["uuid"].as_str() {
            if !self.results.insert(id.to_owned()) { return false; }
        }
        let usage = &result["usage"];
        // Un turno interrumpido llega con `error_during_execution` y todo a cero: no es el consumo real.
        let crash = result["subtype"] == "error_during_execution"
            && number(&usage["output_tokens"]).unwrap_or(0) == 0
            && !CLAUDE_INPUT.iter().any(|k| number(&usage[*k]).is_some_and(|n| n > 0));
        let open = self.open();
        let mut part: [Option<i64>; 4] = std::array::from_fn(|i| {
            let seen = open.and_then(|o| o[i]);
            match (crash, CLAUDE_INPUT.get(i)) {
                (true, _) => seen,
                (false, Some(key)) => number(&usage[*key]).or(seen),
                (false, None) => number(&usage["output_tokens"]),
            }
        });
        let before = self.settled;
        if crash && part[..3].iter().all(Option::is_some) {
            // `modelUsage` acumula lo del proceso. Si su entrada coincide exactamente con las peticiones
            // vistas, su salida es la de este hilo; el último `message_delta` interrumpido se queda corto.
            let total = |i: usize| before.map_or(part[i], |b| plus(b[i], part[i]));
            let exact = result["modelUsage"].as_object().into_iter().flat_map(|m| m.values()).find(|m| {
                ["inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"].iter().enumerate()
                    .all(|(i, key)| number(&m[*key]).is_some() && number(&m[*key]) == total(i))
            });
            if let Some(out) = exact.and_then(|m| number(&m["outputTokens"])) {
                let rest = out - before.and_then(|b| b[3]).unwrap_or(0);
                if rest >= part[3].unwrap_or(0) { part[3] = Some(rest); }
            }
        }
        self.settled = Some(match before {
            Some(b) => std::array::from_fn(|i| plus(b[i], part[i])),
            None => part,
        });
        let short = if crash { None } else { short_write(usage) };
        self.settled_short = plus_known(self.settled_short, short.or_else(|| self.open_short()));
        self.incomplete |= crash || part.iter().any(Option::is_none) || result["subtype"] != "success" || result["is_error"] == true;
        self.turns = plus_known(self.turns, number(&result["num_turns"]));
        self.duration_ms = plus_known(self.duration_ms, number(&result["duration_ms"]));
        self.requests.clear();
        self.short_writes.clear();
        self.outputs.clear();
        true
    }

    /// Consumo del turno hasta ahora: tramos cerrados más el abierto. Es parcial mientras haya un tramo abierto.
    pub fn metrics(&self) -> Value {
        let open = self.open();
        let [fresh, read, write, output] = match (self.settled, open) {
            (Some(s), Some(o)) => std::array::from_fn(|i| if i == 3 { plus_known(s[i], o[i]) } else { plus(s[i], o[i]) }),
            (Some(v), None) | (None, Some(v)) => v,
            (None, None) => [None; 4],
        };
        let input = sum(&[fresh, read, write]);
        json!({
            "accountingVersion": 1, "source": "claude", "scope": "main",
            "inputTokens": input, "freshInputTokens": fresh, "cachedInputTokens": read,
            "cacheWriteInputTokens": write, "cacheWrite5mInputTokens": plus_known(self.settled_short, self.open_short()),
            "outputTokens": output, "totalTokens": sum(&[input, output]),
            "turns": self.turns, "durationMs": self.duration_ms,
            "partial": self.settled.is_none() || open.is_some() || self.incomplete || input.is_none() || output.is_none(),
        })
    }
}

pub fn claude_cost(result: &Value, resume: Option<&str>, previous: Option<&Value>) -> Option<f64> {
    let total = result["total_cost_usd"].as_f64().filter(|n| *n >= 0.0)?;
    if result["subtype"] == "error_during_execution" && total == 0.0 { return None; }
    let session = result["session_id"].as_str()?;
    if resume != Some(session) { return Some(total); }
    let prev = previous.filter(|v| {
        v["sessionId"].as_str() == Some(session) && v["previousStatus"] == "done"
    })?["sessionCostUsd"].as_f64()?;
    (total >= prev).then_some(total - prev)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn codex(n: i64) -> Value {
        json!({
            "inputTokens": n * 500, "cachedInputTokens": n * 320,
            "outputTokens": n * 70, "reasoningOutputTokens": n * 17, "totalTokens": n * 570,
        })
    }

    fn packet(n: i64) -> Value {
        json!({ "total": codex(n), "last": codex(1), "modelContextWindow": 258400 })
    }

    #[test]
    fn codex_reemplaza_snapshots_y_conserva_el_alcance_de_cada_contador() {
        let mut usage = CodexUsage::new(true, Value::Null);
        let first = usage.snapshot(&packet(1), "thread").unwrap();
        assert_eq!(first, usage.snapshot(&packet(1), "thread").unwrap());
        let final_usage = usage.snapshot(&packet(2), "thread").unwrap();
        assert_eq!(final_usage["inputTokens"], 1000);
        assert_eq!(final_usage["contextTokens"], 500);
        assert_eq!(final_usage["reasoningTokens"], 34);
        assert_eq!(final_usage["totalTokens"], 1140);
        assert!(final_usage["cacheWriteInputTokens"].is_null());
        let mut resumed = CodexUsage::new(false, final_usage["threadTotal"].clone());
        let replay = resumed.snapshot(&packet(2), "thread").unwrap();
        assert!(replay["inputTokens"].is_null());
        assert!(replay["contextTokens"].is_null());
        let later = resumed.snapshot(&packet(3), "thread").unwrap();
        assert_eq!(later["inputTokens"], 500);
        assert_eq!(later["threadTotal"]["inputTokens"], 1500);
        // Las notificaciones atrasadas y un reset no vuelven a sumar tokens.
        assert_eq!(resumed.snapshot(&packet(2), "thread").unwrap()["inputTokens"], 500);
        assert_eq!(resumed.snapshot(&packet(3), "thread").unwrap()["inputTokens"], 500);
    }

    #[test]
    fn codex_no_contabiliza_un_relleno_sintetico_de_contexto() {
        let mut usage = CodexUsage::new(true, Value::Null);
        usage.snapshot(&packet(1), "thread").unwrap();
        let synthetic = json!({
            "total": { "inputTokens": 0, "outputTokens": 0, "totalTokens": 258400 },
            "last": { "inputTokens": 0, "outputTokens": 0, "totalTokens": 257830 },
            "modelContextWindow": 258400,
        });
        let metrics = usage.snapshot(&synthetic, "thread").unwrap();
        assert_eq!(metrics["totalTokens"], 570);
        assert_eq!(metrics["partial"], true);
        assert!(metrics["contextTokens"].is_null());
        assert_eq!(usage.snapshot(&packet(2), "thread").unwrap()["totalTokens"], 570);
    }

    #[test]
    fn codex_reanudado_sin_base_o_con_salto_marca_cobertura_parcial() {
        for base in [Value::Null, codex(1)] {
            let mut usage = CodexUsage::new(false, base);
            let first = usage.snapshot(&packet(5), "thread").unwrap();
            assert!(first["inputTokens"].is_null());
            assert_eq!(first["partial"], true);
            let second = usage.snapshot(&packet(6), "thread").unwrap();
            assert_eq!(second["inputTokens"], 500);
            assert_eq!(second["partial"], true);
        }
    }

    #[test]
    fn claude_reconcilia_resultado_coste_y_solicitudes_repetidas() {
        let mut usage = ClaudeUsage::default();
        let request = json!({ "input_tokens": 120, "cache_read_input_tokens": 1500, "cache_creation_input_tokens": 300, "output_tokens": 1 });
        assert!(usage.request("one", &request));
        assert!(!usage.request("one", &request));
        // Interrumpido sin `usage` ni `modelUsage`: queda lo observado en las peticiones, marcado como parcial.
        let crash = json!({ "subtype": "error_during_execution", "usage": { "input_tokens": 0, "output_tokens": 0 } });
        assert!(usage.settle(&crash));
        let partial = usage.metrics();
        assert_eq!(partial["inputTokens"], 1920);
        assert_eq!(partial["partial"], true);
        assert!(partial["outputTokens"].is_null());
        let result = json!({
            "subtype": "success", "session_id": "s", "uuid": "r1", "total_cost_usd": 0.014,
            "usage": { "input_tokens": 120, "cache_read_input_tokens": 1500, "cache_creation_input_tokens": 300, "output_tokens": 84 },
        });
        let mut usage = ClaudeUsage::default();
        assert!(usage.request("one", &request));
        assert!(usage.settle(&result));
        assert!(!usage.settle(&result), "el mismo `result` no se cuenta dos veces");
        assert!(!usage.request("one", &request), "una petición ya cubierta no abre otro tramo");
        assert!(!usage.record_output("one", &json!({ "output_tokens": 900 })));
        let final_usage = usage.metrics();
        assert_eq!(final_usage["totalTokens"], 2004);
        assert_eq!(final_usage["partial"], false);
        assert_eq!(claude_cost(&result, None, None), Some(0.014));
        assert!(claude_cost(&result, Some("s"), None).is_none());
        let prior = json!({ "sessionId": "s", "sessionCostUsd": 0.01, "previousStatus": "done" });
        assert!((claude_cost(&result, Some("s"), Some(&prior)).unwrap() - 0.004).abs() < 1e-10);
        let decreasing = json!({ "sessionId": "s", "sessionCostUsd": 0.02, "previousStatus": "done" });
        assert!(claude_cost(&result, Some("s"), Some(&decreasing)).is_none());
        let mut empty = ClaudeUsage::default();
        empty.settle(&json!({ "subtype": "success", "usage": {} }));
        assert!(empty.metrics()["outputTokens"].is_null());
        assert_eq!(empty.metrics()["partial"], true);
    }

    #[test]
    fn claude_separa_la_cache_guardada_a_5_min_de_la_de_1_h() {
        let usage = |write: i64, short: i64| json!({
            "input_tokens": 2, "cache_read_input_tokens": 0, "cache_creation_input_tokens": write, "output_tokens": 5,
            "cache_creation": { "ephemeral_5m_input_tokens": short, "ephemeral_1h_input_tokens": write - short },
        });
        let mut run = ClaudeUsage::default();
        run.request("a", &usage(300, 0));
        run.request("b", &usage(100, 40));
        assert_eq!(run.metrics()["cacheWrite5mInputTokens"], 40, "tramo abierto: suma de las peticiones");
        run.settle(&json!({ "subtype": "success", "uuid": "r1", "usage": usage(400, 40) }));
        assert_eq!(run.metrics()["cacheWrite5mInputTokens"], 40, "el `result` cubre las peticiones, no se suma a ellas");
        // Un segundo tramo cuyo `result` no trae el desglose usa el de sus peticiones.
        run.request("c", &usage(50, 50));
        run.settle(&json!({ "subtype": "success", "uuid": "r2", "usage": { "input_tokens": 2, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 50, "output_tokens": 5 } }));
        let total = run.metrics();
        assert_eq!((total["cacheWriteInputTokens"].as_i64(), total["cacheWrite5mInputTokens"].as_i64()), (Some(450), Some(90)));
        assert_eq!(total["partial"], false);
        // Sin desglose no se inventa.
        let mut old = ClaudeUsage::default();
        old.request("a", &json!({ "input_tokens": 1, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 9 }));
        assert!(old.metrics()["cacheWrite5mInputTokens"].is_null());
    }

    #[test]
    fn claude_context_tokens_suma_claves_parciales_con_y_sin_cache() {
        assert_eq!(
            ClaudeUsage::context_tokens(&json!({
                "input_tokens": 120,
                "cache_read_input_tokens": 1500,
                "cache_creation_input_tokens": 300
            })),
            Some(1920)
        );
        assert_eq!(
            ClaudeUsage::context_tokens(&json!({
                "input_tokens": 80,
                "cache_read_input_tokens": 42_000
            })),
            Some(42_080)
        );
        assert_eq!(ClaudeUsage::context_tokens(&json!({ "input_tokens": 500 })), Some(500));
        assert_eq!(ClaudeUsage::context_tokens(&json!({ "output_tokens": 50 })), None);
    }
}
