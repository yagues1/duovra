//! Adaptador de Google Antigravity CLI (`agy`, verificado con 1.5.25 en la Fase 2B).
//!
//! Se ejecuta la CLI instalada por el usuario, con su propia autenticación (OAuth de Google en el
//! Administrador de credenciales de Windows). Duovra nunca lee credenciales: lanza
//! `agy --input-format stream-json --output-format stream-json`, escribe una línea
//! `{"event":"user","message":{"content":…}}` y lee NDJSON (`init`, `step_update`, `result`).
//!
//! - **Sesiones:** `init.conversation_id` identifica la conversación nativa; los turnos siguientes
//!   la reanudan con `--conversation <id>`.
//! - **Modelos:** el catálogo sale de `agy models` (`id<TAB>etiqueta`). El esfuerzo va en el propio
//!   identificador (`gemini-4-neon-high`); Orchestrator (`gemini-pro-orchestrator-*`) no admite esfuerzo.
//! - **Permisos:** en modo headless `agy` no ofrece un canal de aprobación interactivo verificado:
//!   lo no aprobable se deniega. Duovra fija la política por turno con `--settings` (reglas `deny`
//!   verificadas en la Fase 2B) y `--mode`, y muestra cada denegación en la cronología.
//! - **Cancelación:** se termina el árbol de procesos (Job Object) y el turno queda interrumpido.
//! - **Cuota:** `agy usage --json` (sin prompt ni turnos), ventanas de 5 h y semanal por grupo.
//!
//! Los nombres de campo de `step_update` más allá de los observados en la Fase 2B (`step_index`,
//! `state`, `step_type`, `text_delta`, `tool_info.error.type`) se leen de forma tolerante con los
//! nombres que declara el binario 1.5.25 (`tool_name`, `tool_input`, `tool_output`, `thought_delta`,
//! `exit_code`, `orchestrator_executor_model`…): un campo ausente nunca rompe el turno.

use anyhow::{anyhow, Context, Result};
use serde_json::{json, Value};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::oneshot;

use super::{Control, Run, RunJob, Studio};
use crate::util::{cli_value, hidden_command};

/// Perfiles de permisos de Google en Duovra (`Permissions.mode`).
pub const GOOGLE_PERMISSION_MODES: [&str; 3] = ["readOnly", "acceptEdits", "auto"];
pub const GOOGLE_DEFAULT_PERMISSION: &str = "acceptEdits";
/// Sufijos de esfuerzo que publica `agy models` en los identificadores.
const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
/// Ejecutor predeterminado documentado por Google para Orchestrator (no lo informa el stream).
const ORCHESTRATOR_DEFAULT_EXECUTOR: &str = "Gemini 4 Hydrogen";

pub fn is_orchestrator(model: &str) -> bool {
    model.contains("orchestrator")
}

pub fn model_context_window(model: &str) -> Option<i64> {
    let m = model.trim().to_ascii_lowercase();
    if m.is_empty() { return None; }
    if m.starts_with("gemini-") { return Some(1_000_000); }
    if m.starts_with("claude-") {
        return Some(if m.contains("[1m]") { 1_000_000 } else { 200_000 });
    }
    None
}

// ---------- Catálogo ----------

/// Agrupa las filas `id<TAB>etiqueta` de `agy models` en modelos con niveles de esfuerzo.
pub fn parse_models(text: &str) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for line in text.lines() {
        let Some((id, label)) = line.split_once('\t') else { continue };
        let (id, label) = (id.trim(), label.trim());
        if id.is_empty() || id.contains(char::is_whitespace) { continue; }
        if is_orchestrator(id) {
            let planner = label.split_once('(').and_then(|(_, rest)| rest.strip_suffix(')')).map(str::trim);
            out.push(json!({
                "id": id, "label": label, "exact": id, "efforts": [], "defaultEffort": null,
                "group": "orchestrator",
                "description": "Planificador + ejecutor de Google en una sola tarea.",
                "traits": { "orchestrator": { "planner": planner, "executor": ORCHESTRATOR_DEFAULT_EXECUTOR } },
            }));
            continue;
        }
        let (base, effort) = match id.rsplit_once('-') {
            Some((base, suffix)) if EFFORTS.contains(&suffix) => (base, Some(suffix)),
            _ => (id, None),
        };
        let base_label = label.rsplit_once(" (").map_or(label, |(l, _)| l).trim();
        let group = if base.starts_with("gemini") { "gemini" } else { "partner" };
        match out.iter_mut().find(|m| m["id"] == base) {
            Some(existing) => {
                if let (Some(e), Some(list)) = (effort, existing["efforts"].as_array_mut()) {
                    if !list.iter().any(|x| x == e) { list.push(json!(e)); }
                }
            }
            None => out.push(json!({
                "id": base, "label": base_label, "exact": base, "group": group,
                "efforts": effort.map(|e| vec![json!(e)]).unwrap_or_default(), "defaultEffort": null,
            })),
        }
    }
    for m in out.iter_mut() {
        if let Some(list) = m["efforts"].as_array_mut() {
            list.sort_by_key(|e| EFFORTS.iter().position(|x| e == x).unwrap_or(99));
            let default = ["medium", "high"].iter().find(|d| list.iter().any(|e| e == *d)).map(|d| json!(d))
                .or_else(|| list.first().cloned()).unwrap_or(Value::Null);
            m["defaultEffort"] = default;
        }
    }
    if let Some(first) = out.iter_mut().find(|m| m["group"] == "gemini") {
        first["isDefault"] = json!(true);
    }
    out
}

/// Identificador que recibe `--model`: base + esfuerzo, o el identificador completo de Orchestrator.
pub fn model_arg(model: &str, effort: Option<&str>) -> String {
    match effort.filter(|e| EFFORTS.contains(e)) {
        Some(effort) if !is_orchestrator(model) && !model.ends_with(&format!("-{effort}")) => format!("{model}-{effort}"),
        _ => model.to_owned(),
    }
}

pub async fn cli_info_for(studio: &Arc<Studio>) -> Result<Value> {
    let exe = studio.executable("google")?;
    let text = run_short(&exe, &["models"], 30).await?;
    let models = parse_models(&text);
    if models.is_empty() {
        return Err(anyhow!("Antigravity CLI no devolvió modelos. Revisa el inicio de sesión de Google."));
    }
    let version = crate::detect::version(&exe).await;
    Ok(json!({ "source": "Antigravity CLI · agy models", "models": models, "version": version }))
}

async fn run_short(exe: &Path, args: &[&str], timeout: u64) -> Result<String> {
    let mut cmd = hidden_command(exe);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(timeout), crate::process_tree::output(&mut cmd)).await
        .map_err(|_| anyhow!("agy {} no respondió", args.join(" ")))??;
    if !out.status.success() {
        return Err(anyhow!("agy {} terminó con error", args.join(" ")));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

// ---------- Permisos ----------

/// Ajustes de sesión (`--settings`, nunca se guardan en el perfil del usuario). La forma de las reglas
/// `deny` y `toolPermission: request-review` se verificó en la Fase 2B con 1.5.25.
pub fn session_settings(mode: &str, read_only: bool) -> String {
    let deny: &[&str] = if read_only || mode == "readOnly" {
        &["write_file(*)", "command(*)", "mcp(*)", "read_url(*)"]
    } else if mode == "acceptEdits" {
        &["command(*)", "mcp(*)"]
    } else {
        &[]
    };
    json!({
        "toolPermission": "request-review", "allowNonWorkspaceAccess": false, "useG1Credits": false,
        "permissions": { "deny": deny },
    }).to_string()
}

/// `--mode` de la CLI para el perfil elegido (solo lectura no necesita modo: lo imponen las reglas).
fn cli_mode(mode: &str, read_only: bool) -> Option<&'static str> {
    if read_only { return None; }
    match mode {
        "acceptEdits" => Some("accept-edits"),
        "auto" => Some("auto"),
        _ => None,
    }
}

// ---------- Cronología ----------

fn str_field<'a>(v: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|k| v[*k].as_str().filter(|s| !s.is_empty()))
}

fn obj_field<'a>(v: &'a Value, keys: &[&str]) -> &'a Value {
    keys.iter().map(|k| &v[*k]).find(|x| !x.is_null()).unwrap_or(&Value::Null)
}

/// Entrada de la herramienta como objeto (algunas versiones la serializan como JSON en texto).
fn tool_input(info: &Value) -> Value {
    let raw = obj_field(info, &["tool_input", "input", "args", "arguments", "arguments_json"]);
    match raw {
        Value::String(s) => serde_json::from_str(s).unwrap_or_else(|_| json!({ "value": s })),
        other => other.clone(),
    }
}

fn output_text(info: &Value) -> Option<String> {
    match obj_field(info, &["tool_output", "output", "result", "stdout"]) {
        Value::String(s) => Some(s.clone()),
        Value::Null => None,
        other => Some(other.to_string()),
    }
}

fn path_of(input: &Value) -> Value {
    for key in ["file_path", "path", "absolute_path", "target_file", "TargetFile", "AbsolutePath", "uri"] {
        if let Some(s) = input[key].as_str().filter(|s| !s.is_empty()) { return json!(s); }
    }
    Value::Null
}

/// Traduce una herramienta de `agy` al mismo contrato visual que Claude y Codex. Los nombres
/// canónicos (`Read`, `Grep`, `Glob`) hacen que la interfaz muestre el mismo bloque y resumen.
pub fn normalize_tool(id: &str, name: &str, input: &Value) -> Value {
    let lower = name.to_ascii_lowercase();
    let base = |kind: &str, tool: &str, input: Value| json!({ "id": id, "kind": kind, "status": "running", "tool": tool, "providerTool": name, "input": input });
    match lower.as_str() {
        "run_command" | "command" | "shell" | "run_shell_command" => {
            let mut v = base("command", name, input.clone());
            v["command"] = json!(str_field(input, &["command_line", "CommandLine", "command", "cmd"]).unwrap_or(name));
            v["cwd"] = input["cwd"].clone();
            v
        }
        "view_file" | "read_file" | "view_code_item" | "read_many_files" =>
            base("tool", "Read", json!({ "file_path": path_of(input) })),
        "grep_search" | "grep" | "search_file_content" | "codebase_search" =>
            base("tool", "Grep", json!({ "pattern": str_field(input, &["query", "pattern", "Query"]), "path": path_of(input) })),
        "find_by_name" | "glob" | "list_dir" | "list_directory" =>
            base("tool", "Glob", json!({ "pattern": str_field(input, &["pattern", "Pattern", "glob"]).or(path_of(input).as_str()).map(str::to_owned) })),
        "write_to_file" | "write_file" | "create_file" => {
            let mut v = base("file_change", name, input.clone());
            v["changes"] = json!([{ "path": path_of(input), "kind": "write", "newText": obj_field(input, &["content", "code_content", "CodeContent", "file_content"]) }]);
            v
        }
        "replace_file_content" | "edit_file" | "replace" | "multi_replace_file_content" => {
            let mut v = base("file_change", name, input.clone());
            let chunks = input["replacement_chunks"].as_array().or_else(|| input["ReplacementChunks"].as_array());
            v["changes"] = match chunks {
                Some(list) => Value::Array(list.iter().map(|c| json!({
                    "path": path_of(input), "kind": "update",
                    "oldText": obj_field(c, &["target_content", "TargetContent", "old_string"]),
                    "newText": obj_field(c, &["replacement_content", "ReplacementContent", "new_string"]),
                })).collect()),
                None => json!([{ "path": path_of(input), "kind": "update",
                    "oldText": obj_field(input, &["old_string", "target_content", "TargetContent"]),
                    "newText": obj_field(input, &["new_string", "replacement_content", "ReplacementContent"]) }]),
            };
            v
        }
        "search_web" | "web_search" | "read_url" | "read_url_content" | "web_fetch" => {
            let mut v = base("web_search", name, input.clone());
            v["query"] = json!(str_field(input, &["query", "url", "Url", "Query"]));
            v
        }
        _ => base("tool", name, input.clone()),
    }
}

fn step_status(state: &str) -> &'static str {
    match state {
        "DONE" | "COMPLETED" | "SUCCESS" => "completed",
        "ERROR" | "FAILED" => "failed",
        "CANCELED" | "CANCELLED" | "INTERRUPTED" => "interrupted",
        _ => "running",
    }
}

/// Error de herramienta que procede de la política de permisos del turno (regla `deny`).
fn denied(info: &Value) -> bool {
    let error = &info["error"];
    let text = [str_field(error, &["message", "error_message", "detail"]), error.as_str()].into_iter().flatten()
        .collect::<Vec<_>>().join(" ").to_ascii_lowercase();
    text.contains("denied") || text.contains("deny") || text.contains("not allowed") || text.contains("permission")
}

fn first_num(v: &Value, keys: &[&str]) -> Option<i64> {
    keys.iter().find_map(|k| super::insights::number(&v[*k]))
}

fn extract_usage_payload(sources: &[&Value], fallback_window: Option<i64>) -> Option<Value> {
    let mut found: Option<Value> = None;
    for src in sources {
        for key in ["usage", "token_usage", "usage_metadata", "metrics"] {
            if src[key].is_object() {
                found = Some(src[key].clone());
                break;
            }
        }
        if found.is_some() { break; }
    }
    let mut u = found?;
    let has_token = first_num(&u, &[
        "input_tokens", "prompt_token_count", "inputTokens",
        "output_tokens", "candidates_token_count", "outputTokens",
        "total_tokens", "total_token_count", "totalTokens",
        "context_tokens", "last_input_tokens", "contextTokens",
    ]).is_some();
    if !has_token { return None; }
    if first_num(&u, &["context_window", "model_context_window", "max_context_tokens", "contextWindow"]).is_none() {
        for src in sources {
            if let Some(w) = first_num(src, &["context_window", "model_context_window", "max_context_tokens", "contextWindow"]).filter(|n| *n > 0) {
                u["context_window"] = json!(w);
                break;
            }
        }
    }
    if first_num(&u, &["context_window", "model_context_window", "max_context_tokens", "contextWindow"]).is_none() {
        if let Some(w) = fallback_window.filter(|n| *n > 0) {
            u["context_window"] = json!(w);
        }
    }
    Some(u)
}

#[derive(Default)]
pub struct StreamParser {
    executor: Option<String>,
    model: Option<String>,
    context_window: Option<i64>,
    pub got_result: bool,
}

impl StreamParser {
    /// Procesa una línea NDJSON. Devuelve los efectos como elementos para poder probarlo sin Tauri.
    pub fn parse(&mut self, msg: &Value) -> Vec<Effect> {
        let mut out = Vec::new();
        match msg["event"].as_str() {
            Some("init") => {
                let init = &msg["init"];
                let model = str_field(init, &["model"]).map(str::to_owned);
                self.model = model.clone();
                self.context_window = first_num(init, &["context_window", "model_context_window", "max_context_tokens", "contextWindow"])
                    .filter(|n| *n > 0)
                    .or_else(|| model.as_deref().and_then(model_context_window));
                out.push(Effect::Init {
                    session: str_field(msg, &["conversation_id"]).or(str_field(init, &["conversation_id"])).map(str::to_owned),
                    model,
                    permission_mode: str_field(init, &["permission_mode"]).map(str::to_owned),
                });
                if let Some(u) = extract_usage_payload(&[msg, init], self.context_window) {
                    out.push(Effect::Usage(u));
                }
            }
            Some("step_update") => {
                let su = &msg["step_update"];
                self.step(su, &mut out);
                if let Some(u) = extract_usage_payload(&[su, &su["tool_info"], &su["checkpoint"], msg], self.context_window) {
                    out.push(Effect::Usage(u));
                }
            }
            Some("usage" | "token_usage") => {
                if let Some(u) = extract_usage_payload(&[msg], self.context_window).or_else(|| {
                    first_num(msg, &["input_tokens", "prompt_token_count", "output_tokens", "total_tokens", "context_tokens"]).map(|_| msg.clone())
                }) {
                    out.push(Effect::Usage(u));
                }
            }
            Some("result") => {
                self.got_result = true;
                out.push(Effect::Result(msg["result"].clone()));
            }
            _ => {}
        }
        out
    }

    fn step(&mut self, su: &Value, out: &mut Vec<Effect>) {
        let index = su["step_index"].as_i64().map(|n| n.to_string()).or_else(|| str_field(su, &["step_id"]).map(str::to_owned)).unwrap_or_default();
        let id = format!("g-{index}");
        let state = su["state"].as_str().unwrap_or("ACTIVE");
        // Ejecutor interno de Orchestrator: solo si el stream lo expone (1.5.25 no lo hizo en la Fase 2B).
        if let Some(executor) = str_field(su, &["orchestrator_executor_model", "executor", "subagent_name"]) {
            if self.executor.as_deref() != Some(executor) {
                self.executor = Some(executor.to_owned());
                out.push(Effect::Executor(executor.to_owned()));
            }
        }
        match su["step_type"].as_str().unwrap_or_default() {
            "agent_response" | "planner_response" => {
                if let Some(delta) = str_field(su, &["thought_delta", "thinking_delta"]) {
                    out.push(Effect::Delta { id: format!("{id}-r"), kind: "reasoning", text: delta.to_owned() });
                }
                if let Some(delta) = su["text_delta"].as_str().filter(|d| !d.is_empty()) {
                    out.push(Effect::Delta { id: id.clone(), kind: "text", text: delta.to_owned() });
                }
                if step_status(state) != "running" {
                    out.push(Effect::Close { id: id.clone(), status: step_status(state) });
                    out.push(Effect::Close { id: format!("{id}-r"), status: step_status(state) });
                }
            }
            "tool" => {
                let info = &su["tool_info"];
                let name = str_field(info, &["tool_name", "name"]).or(str_field(su, &["tool_name"])).unwrap_or("tool");
                let mut item = normalize_tool(&id, name, &tool_input(info));
                let status = step_status(state);
                item["status"] = json!(if status == "failed" && denied(info) { "declined" } else { status });
                if status != "running" {
                    let field = if item["kind"] == "command" { "output" } else { "result" };
                    let text = output_text(info).or_else(|| info["error"].is_null().then_some(String::new()))
                        .unwrap_or_else(|| str_field(&info["error"], &["message", "error_message"]).unwrap_or("Error de la herramienta").to_owned());
                    item[field] = json!(text);
                    if item["kind"] == "command" {
                        // Código de salida solo si la CLI lo informa; nunca se inventa (la UI muestra «sin código»).
                        item["exitCode"] = info["exit_code"].as_i64().map_or(Value::Null, |c| json!(c));
                    }
                }
                if let Some(executor) = &self.executor { item["executor"] = json!(executor); }
                out.push(Effect::Item(item));
            }
            _ => {}
        }
    }
}

#[derive(Debug, PartialEq)]
pub enum Effect {
    Init { session: Option<String>, model: Option<String>, permission_mode: Option<String> },
    Delta { id: String, kind: &'static str, text: String },
    Close { id: String, status: &'static str },
    Item(Value),
    Executor(String),
    Usage(Value),
    Result(Value),
}

fn build_usage_metrics(
    u: &Value,
    session: Option<&str>,
    model: Option<&str>,
    fallback_window: Option<i64>,
    duration_ms: Option<i64>,
    turns: Value,
    partial: bool,
) -> Value {
    let input = first_num(u, &["input_tokens", "prompt_token_count", "inputTokens"]);
    let read = first_num(u, &["cache_read_tokens", "cached_content_token_count", "cachedInputTokens"]);
    let output = first_num(u, &["output_tokens", "candidates_token_count", "outputTokens"]);
    let thinking = first_num(u, &["thinking_tokens", "thoughts_token_count", "reasoningTokens"]);
    let total = first_num(u, &["total_tokens", "total_token_count", "totalTokens"])
        .or_else(|| input.zip(output).and_then(|(i, o)| i.checked_add(o)));
    let context_tokens = first_num(u, &["context_tokens", "last_input_tokens", "contextTokens"])
        .filter(|n| *n > 0)
        .or_else(|| input.filter(|n| *n > 0));
    let context_window = first_num(u, &["context_window", "model_context_window", "max_context_tokens", "contextWindow"])
        .filter(|n| *n > 0)
        .or(fallback_window)
        .or_else(|| model.and_then(model_context_window));
    let fresh = input.and_then(|i| i.checked_sub(read.unwrap_or(0)).filter(|x| *x >= 0));
    json!({
        "accountingVersion": 1, "source": "google", "sessionId": session,
        "inputTokens": input, "cachedInputTokens": read, "cacheWriteInputTokens": 0,
        "freshInputTokens": fresh,
        "outputTokens": output, "reasoningTokens": thinking, "totalTokens": total,
        "contextTokens": context_tokens, "contextWindow": context_window,
        "durationMs": duration_ms,
        "turns": turns,
        "partial": partial,
    })
}

pub fn live_usage_metrics(raw: &Value, session: Option<&str>, model: Option<&str>, fallback_window: Option<i64>) -> Option<Value> {
    let u = if raw["usage"].is_object() { &raw["usage"] } else { raw };
    let metrics = build_usage_metrics(u, session, model, fallback_window, None, Value::Null, true);
    if metrics["contextTokens"].is_null() && metrics["outputTokens"].is_null() && metrics["totalTokens"].is_null() {
        return None;
    }
    Some(metrics)
}

/// Métricas normalizadas del `result` (mismo formato que Claude y Codex). `cache_read_tokens` se
/// considera incluida en `input_tokens` (`total = input + output` en la respuesta real de la Fase 2B).
pub fn usage_metrics_for(result: &Value, session: Option<&str>, model: Option<&str>, fallback_window: Option<i64>) -> Value {
    let u = &result["usage"];
    let input = first_num(u, &["input_tokens", "prompt_token_count", "inputTokens"]);
    let output = first_num(u, &["output_tokens", "candidates_token_count", "outputTokens"]);
    let duration_ms = result["duration_seconds"].as_f64().map(|s| (s * 1000.0).round() as i64);
    let partial = input.is_none() || output.is_none() || result["status"] != "SUCCESS";
    build_usage_metrics(u, session, model, fallback_window, duration_ms, result["num_turns"].clone(), partial)
}

pub fn usage_metrics(result: &Value, session: Option<&str>) -> Value {
    usage_metrics_for(result, session, None, None)
}

// ---------- Ejecución ----------

pub async fn execute(studio: Arc<Studio>, job: RunJob) -> Result<()> {
    let run = job.run.clone();
    if run.cancel_requested.load(Ordering::SeqCst) {
        studio.finish(&run.id, "interrupted");
        return Ok(());
    }
    let exe = studio.executable("google")?;
    let native = job.session_id.is_some();
    let plan = if native { job.resume_plan.as_ref().unwrap_or(&job.fresh_plan) } else { &job.fresh_plan };
    let mode = studio.permission(run.permissions.as_ref().and_then(|p| p.mode.as_ref()), "google.permissionMode", GOOGLE_DEFAULT_PERMISSION);
    let read_only = run.plan_mode || run.duo.as_ref().is_some_and(|d| d.read_only);
    let requested = run.resolved_request_model.clone().unwrap_or_else(|| run.model.clone());
    let model = model_arg(&requested, run.effective_effort.as_deref());
    let settings = session_settings(&mode, read_only);

    let mut cmd = hidden_command(&exe);
    cmd.args(["--model", cli_value("el modelo", &model)?, "--settings", &settings, "--disable-slash-commands",
        "--input-format", "stream-json", "--output-format", "stream-json"]);
    if let Some(m) = cli_mode(&mode, read_only) {
        cmd.args(["--mode", m]);
    }
    if let Some(sid) = &job.session_id {
        cmd.args(["--conversation", cli_value("la conversación", sid)?]);
    }
    cmd.current_dir(&job.cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = crate::process_tree::spawn(&mut cmd).with_context(|| format!("No se pudo iniciar {}", exe.display()))?;
    studio.analytics_agent(&child);
    let mut stdin = child.stdin.take().ok_or_else(|| anyhow!("Sin stdin"))?;
    let stdout = child.stdout.take().ok_or_else(|| anyhow!("Sin stdout"))?;
    let stderr = child.stderr.take().ok_or_else(|| anyhow!("Sin stderr"))?;
    let (kill_tx, kill_rx) = oneshot::channel::<()>();
    {
        let mut control = run.control.lock();
        if run.cancel_requested.load(Ordering::SeqCst) {
            drop(control);
            let _ = child.kill().await;
            studio.finish(&run.id, "interrupted");
            return Ok(());
        }
        *control = Control::Google { kill: Some(kill_tx) };
    }

    let stderr_tail = Arc::new(parking_lot::Mutex::new(Vec::<String>::new()));
    {
        let tail = stderr_tail.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                let mut v = tail.lock();
                v.push(l);
                if v.len() > 30 { v.remove(0); }
            }
        });
    }

    let prompt = run.raw_prompt.clone().unwrap_or_else(|| plan.prompt.clone());
    let line = json!({ "event": "user", "message": { "content": prompt } }).to_string();
    stdin.write_all(line.as_bytes()).await.context("No se pudo escribir en Antigravity CLI")?;
    stdin.write_all(b"\n").await?;
    stdin.flush().await?;
    studio.context_chosen(&run, native);
    studio.context_sent(&run);
    studio.update_insights(&run, json!({
        "continuity": if native { "resumeRequested" } else { "new" },
        "permissionProfile": mode, "orchestrator": is_orchestrator(&model).then(|| json!({ "preset": model })),
    }));

    // stdin se cierra tras el `result`: con stream-json, `agy` espera otro mensaje hasta entonces.
    let (close_tx, close_rx) = oneshot::channel::<()>();
    tauri::async_runtime::spawn(async move {
        let _ = close_rx.await;
        let _ = stdin.shutdown().await;
    });
    let reader = {
        let studio = studio.clone();
        let run = run.clone();
        tauri::async_runtime::spawn(async move {
            let mut parser = StreamParser::default();
            let mut close = Some(close_tx);
            let mut lines = super::protocol::Lines::new(stdout);
            while let Ok(Some(line)) = lines.next_line().await {
                if run.is_finished() { break; }
                let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                for effect in parser.parse(&msg) {
                    apply(&studio, &run, effect);
                }
                if parser.got_result {
                    if let Some(tx) = close.take() { let _ = tx.send(()); }
                }
            }
            parser.got_result
        })
    };

    tokio::select! {
        _ = child.wait() => {}
        _ = kill_rx => { let _ = child.kill().await; }
    }
    let mut reader = reader;
    let got_result = match tokio::time::timeout(Duration::from_secs(5), &mut reader).await {
        Ok(result) => result.unwrap_or(false),
        Err(_) => { reader.abort(); false }
    };
    *run.control.lock() = Control::None;
    if run.cancel_requested.load(Ordering::SeqCst) {
        studio.finish(&run.id, "interrupted");
    } else if got_result {
        let failed = run.state.lock().error.is_some();
        studio.finish(&run.id, if failed { "failed" } else { "done" });
    } else {
        let tail = stderr_tail.lock().join("\n");
        studio.fail(&run.id, &super::provider_diagnostic(&tail, "Antigravity CLI terminó sin devolver un resultado. Revisa la ejecución antes de reintentar."));
    }
    Ok(())
}

fn apply(studio: &Arc<Studio>, run: &Arc<Run>, effect: Effect) {
    match effect {
        Effect::Init { session, model, permission_mode } => {
            if let Some(sid) = session { studio.set_session(run, &sid); }
            if let Some(m) = &model { run.state.lock().resolved_model = Some(m.clone()); }
            studio.update_insights(run, json!({ "lastRequestModel": model, "providerPermissionMode": permission_mode }));
            studio.run_ready(run, false);
        }
        Effect::Delta { id, kind, text } => studio.text_delta(run, &id, kind, &text),
        Effect::Close { id, status } => {
            if run.state.lock().get(&id).is_some() {
                studio.item(run, json!({ "id": id, "status": status }));
            }
        }
        Effect::Item(item) => studio.item(run, item),
        Effect::Executor(executor) => {
            studio.update_insights(run, json!({ "orchestrator": { "executor": executor } }));
            studio.item(run, json!({ "id": "orchestrator-executor", "kind": "notice", "status": "completed",
                "text": format!("Orchestrator delega en el ejecutor {executor}.") }));
        }
        Effect::Usage(raw) => {
            let (session, model) = {
                let st = run.state.lock();
                (st.session_id.clone(), st.resolved_model.clone().unwrap_or_else(|| run.model.clone()))
            };
            if let Some(usage) = live_usage_metrics(&raw, session.as_deref(), Some(&model), None) {
                let ctx = usage["contextTokens"].clone();
                studio.set_usage(run, usage);
                if !ctx.is_null() {
                    studio.update_insights(run, json!({ "lastInputTokens": ctx }));
                }
            }
        }
        Effect::Result(result) => {
            let (session, model) = {
                let st = run.state.lock();
                (result["conversation_id"].as_str().map(str::to_owned).or_else(|| st.session_id.clone()),
                 st.resolved_model.clone().unwrap_or_else(|| run.model.clone()))
            };
            let usage = usage_metrics_for(&result, session.as_deref(), Some(&model), None);
            let ctx = usage["contextTokens"].clone();
            studio.set_usage(run, usage);
            if !ctx.is_null() {
                studio.update_insights(run, json!({ "lastInputTokens": ctx }));
            }
            let ok = result["status"] == "SUCCESS";
            if ok && super::insights::number(&result["num_turns"]).is_some_and(|n| n > 0) {
                studio.context_confirmed(run);
            }
            // El texto final solo se añade si el stream no emitió deltas (p. ej. un resultado sin pasos).
            let has_text = run.state.lock().items.iter().any(|i| i["kind"] == "text" && i["text"].as_str().is_some_and(|t| !t.trim().is_empty()));
            if ok && !has_text {
                if let Some(text) = result["response"].as_str().filter(|t| !t.trim().is_empty()) {
                    studio.item(run, json!({ "id": "g-result", "kind": "text", "status": "completed", "text": text }));
                }
            }
            if !ok && !run.cancel_requested.load(Ordering::SeqCst) {
                let text = str_field(&result, &["error", "response"]).unwrap_or_default();
                run.state.lock().error = Some(super::provider_diagnostic(text, "Antigravity CLI no pudo completar el turno. Revisa la ejecución antes de reintentar."));
            }
        }
    }
}

// ---------- Cuota (`agy usage --json`) ----------

/// Normaliza `command.data.groups[].buckets[]` de `agy usage --json` (esquema verificado en 1.5.25).
/// `remaining_fraction` es la cuota restante (0–1). Un `reset_time` de 1970 significa «sin renovación».
pub fn normalize_usage(raw: &Value, now_ms: i64) -> Option<Value> {
    let groups = raw["command"]["data"]["groups"].as_array()?;
    let mut out = Vec::new();
    for g in groups {
        let name = g["name"].as_str().unwrap_or_default();
        let general = name.to_ascii_lowercase().starts_with("gemini");
        let windows: Vec<Value> = g["buckets"].as_array().into_iter().flatten().filter_map(|b| {
            let remaining = b["remaining_fraction"].as_f64()?.clamp(0.0, 1.0) * 100.0;
            let mins = match b["window"].as_str()? { "5h" => 300, "weekly" => 10080, _ => return None };
            let resets = b["reset_time"].as_str().and_then(super::claude_quota::iso_seconds).filter(|s| *s > 0);
            Some(json!({ "id": b["id"], "windowDurationMins": mins, "remainingPercent": remaining.round() as i64, "resetsAt": resets }))
        }).collect();
        if !windows.is_empty() {
            out.push(json!({ "name": name, "general": general, "windows": windows }));
        }
    }
    (!out.is_empty()).then(|| json!({ "groups": out, "receivedAt": now_ms }))
}

pub async fn quota(studio: &Arc<Studio>) -> Result<Value> {
    let exe = studio.executable("google")?;
    let text = run_short(&exe, &["usage", "--json"], 20).await?;
    let raw: Value = text.lines().rev().find_map(|l| serde_json::from_str(l).ok())
        .ok_or_else(|| anyhow!("Antigravity CLI no devolvió una lectura de cuota válida."))?;
    if raw["status"] != "SUCCESS" {
        return Err(anyhow!("Antigravity CLI no pudo leer la cuota (¿sesión con clave de API?)."));
    }
    let data = normalize_usage(&raw, crate::util::now_ms())
        .ok_or_else(|| anyhow!("Antigravity CLI no informó ventanas de cuota."))?;
    let _ = studio.db.set_setting("quota.google", &data);
    studio.emit(json!({ "type": "rateLimits", "agent": "google", "data": data }));
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Salida real de `agy models` con 1.5.25 (Fase 3, 07/12/2026).
    const MODELS: &str = "Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\ngemini-4-neon-medium\tGemini 4 Neon (Medium)\ngemini-4-neon-low\tGemini 4 Neon (Low)\ngemini-4-carbon-medium\tGemini 4 Carbon (Medium)\ngemini-4-carbon-high\tGemini 4 Carbon (High)\ngemini-4-carbon-low\tGemini 4 Carbon (Low)\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)\ngemini-pro-orchestrator-neon\tOrchestrator (Neon)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n";

    #[test]
    fn catalogo_agrupa_esfuerzos_y_separa_orchestrator() {
        let models = parse_models(MODELS);
        let neon = models.iter().find(|m| m["id"] == "gemini-4-neon").unwrap();
        assert_eq!(neon["label"], "Gemini 4 Neon");
        assert_eq!(neon["efforts"], json!(["low", "medium", "high", "xhigh"]));
        assert_eq!(neon["defaultEffort"], "medium");
        assert_eq!(neon["isDefault"], true);
        let orch = models.iter().find(|m| m["id"] == "gemini-pro-orchestrator-neon").unwrap();
        assert_eq!(orch["group"], "orchestrator");
        assert_eq!(orch["efforts"], json!([]));
        assert_eq!(orch["traits"]["orchestrator"]["planner"], "Neon");
        assert_eq!(models.iter().find(|m| m["id"] == "claude-opus-5-5").unwrap()["group"], "partner");
        assert!(models.iter().all(|m| m["id"] != "Fetching"));
    }

    #[test]
    fn modelo_con_esfuerzo_y_orchestrator_sin_esfuerzo() {
        assert_eq!(model_arg("gemini-4-hydrogen", Some("medium")), "gemini-4-hydrogen-medium");
        assert_eq!(model_arg("gemini-4-hydrogen-medium", Some("medium")), "gemini-4-hydrogen-medium");
        assert_eq!(model_arg("gemini-pro-orchestrator-neon", Some("high")), "gemini-pro-orchestrator-neon");
        assert_eq!(model_arg("gemini-4-neon", None), "gemini-4-neon");
        assert_eq!(model_arg("gemini-4-neon", Some("inventado")), "gemini-4-neon");
    }

    #[test]
    fn politica_de_permisos_por_perfil() {
        let ro: Value = serde_json::from_str(&session_settings("auto", true)).unwrap();
        assert_eq!(ro["permissions"]["deny"], json!(["write_file(*)", "command(*)", "mcp(*)", "read_url(*)"]));
        assert_eq!(ro["toolPermission"], "request-review");
        let edits: Value = serde_json::from_str(&session_settings("acceptEdits", false)).unwrap();
        assert_eq!(edits["permissions"]["deny"], json!(["command(*)", "mcp(*)"]));
        let auto: Value = serde_json::from_str(&session_settings("auto", false)).unwrap();
        assert_eq!(auto["permissions"]["deny"], json!([]));
        assert_eq!(cli_mode("acceptEdits", false), Some("accept-edits"));
        assert_eq!(cli_mode("auto", true), None);
    }

    fn line(s: &str) -> Value { serde_json::from_str(s).unwrap() }

    #[test]
    fn stream_hydrogen_real_de_la_fase_2b() {
        let mut p = StreamParser::default();
        let init = p.parse(&line(r#"{"event":"init","conversation_id":"c1","init":{"model":"gemini-4-hydrogen-medium","cwd":"x","tools":["run_command","view_file"],"permission_mode":"request-review"}}"#));
        assert_eq!(init, vec![Effect::Init { session: Some("c1".into()), model: Some("gemini-4-hydrogen-medium".into()), permission_mode: Some("request-review".into()) }]);
        let delta = p.parse(&line(r#"{"event":"step_update","step_update":{"conversation_id":"c1","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"DUOVRA_LIGHT"}}"#));
        assert_eq!(delta, vec![Effect::Delta { id: "g-1".into(), kind: "text", text: "DUOVRA_LIGHT".into() }]);
        let result = p.parse(&line(r#"{"event":"result","result":{"conversation_id":"c1","status":"SUCCESS","response":"DUOVRA_LIGHT_OK\n","duration_seconds":2.520871,"num_turns":1,"usage":{"input_tokens":16928,"output_tokens":36,"thinking_tokens":28,"cache_read_tokens":0,"total_tokens":16964}}}"#));
        assert!(p.got_result);
        let Effect::Result(r) = &result[0] else { panic!() };
        let m = usage_metrics(r, Some("c1"));
        assert_eq!(m["freshInputTokens"], 16928);
        assert_eq!(m["outputTokens"], 36);
        assert_eq!(m["reasoningTokens"], 28);
        assert_eq!(m["durationMs"], 2521);
        assert_eq!(m["partial"], false);
    }

    #[test]
    fn orchestrator_denegacion_y_lectura() {
        let mut p = StreamParser::default();
        let denied = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":3,"state":"ERROR","step_type":"tool","tool_info":{"tool_name":"run_command","tool_input":{"command_line":"dir"},"error":{"type":"TOOL_ERROR","message":"command(*) denied by permission rule"}}}}"#));
        let Effect::Item(cmd) = &denied[0] else { panic!() };
        assert_eq!(cmd["kind"], "command");
        assert_eq!(cmd["command"], "dir");
        assert_eq!(cmd["status"], "declined");
        assert_eq!(cmd["exitCode"], Value::Null);
        let read = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":4,"state":"DONE","step_type":"tool","tool_info":{"tool_name":"read_file","tool_input":"{\"file_path\":\"a.txt\"}","tool_output":"DUOVRA_READ_OK"}}}"#));
        let Effect::Item(item) = &read[0] else { panic!() };
        assert_eq!(item["tool"], "Read");
        assert_eq!(item["input"]["file_path"], "a.txt");
        assert_eq!(item["result"], "DUOVRA_READ_OK");
        assert_eq!(item["status"], "completed");
    }

    #[test]
    fn ejecutor_de_orchestrator_si_el_stream_lo_expone() {
        let mut p = StreamParser::default();
        let fx = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":5,"state":"ACTIVE","step_type":"tool","orchestrator_executor_model":"gemini-4-hydrogen-high","tool_info":{"tool_name":"write_to_file","tool_input":{"file_path":"n.txt","content":"a\nb"}}}}"#));
        assert_eq!(fx[0], Effect::Executor("gemini-4-hydrogen-high".into()));
        let Effect::Item(item) = &fx[1] else { panic!() };
        assert_eq!(item["kind"], "file_change");
        assert_eq!(item["changes"][0]["kind"], "write");
        assert_eq!(item["executor"], "gemini-4-hydrogen-high");
        // El mismo ejecutor no se repite.
        let again = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":6,"state":"DONE","step_type":"agent_response","orchestrator_executor_model":"gemini-4-hydrogen-high","text_delta":"ok"}}"#));
        assert!(!again.iter().any(|e| matches!(e, Effect::Executor(_))));
    }

    #[test]
    fn interrupcion_es_resultado_con_error() {
        let mut p = StreamParser::default();
        let fx = p.parse(&line(r#"{"event":"result","result":{"status":"ERROR","finished_reason":"interrupted","error":"stream input cancelled: context canceled"}}"#));
        let Effect::Result(r) = &fx[0] else { panic!() };
        assert_eq!(usage_metrics(r, None)["partial"], true);
    }

    #[test]
    fn cuota_real_de_agy_usage() {
        let raw = line(r#"{"conversation_id":"","status":"SUCCESS","command":{"name":"usage","data":{"groups":[
            {"name":"Gemini Models","description":"x","buckets":[
              {"id":"gemini-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.7289744019508362,"reset_time":"2026-12-13T20:08:10Z"},
              {"id":"gemini-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.4132077991962433,"reset_time":"2026-12-07T15:23:06Z"}]},
            {"name":"Claude and GPT models","buckets":[
              {"id":"3p-weekly","window":"weekly","remaining_fraction":0.7887226343154907,"reset_time":"2026-12-13T20:05:27Z"},
              {"id":"3p-5h","window":"5h","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"}]}]}}}"#);
        let q = normalize_usage(&raw, 1).unwrap();
        let gemini = &q["groups"][0];
        assert_eq!(gemini["general"], true);
        assert_eq!(gemini["windows"][0]["windowDurationMins"], 10080);
        assert_eq!(gemini["windows"][0]["remainingPercent"], 73);
        assert_eq!(gemini["windows"][1]["windowDurationMins"], 300);
        assert_eq!(gemini["windows"][1]["remainingPercent"], 41);
        assert_eq!(gemini["windows"][1]["resetsAt"], 1_796_656_986);
        let third = &q["groups"][1];
        assert_eq!(third["general"], false);
        assert_eq!(third["windows"][0]["remainingPercent"], 79);
        assert_eq!(third["windows"][1]["resetsAt"], Value::Null);
        assert_eq!(third["windows"][1]["remainingPercent"], 100);
        assert!(normalize_usage(&json!({"status":"SUCCESS"}), 1).is_none());
    }

    #[test]
    fn contexto_en_vivo_y_metricas_finales_de_google() {
        let mut p = StreamParser::default();
        let _ = p.parse(&line(r#"{"event":"init","conversation_id":"g1","init":{"model":"gemini-4-neon-high","permission_mode":"accept-edits"}}"#));
        let inc = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"agent_response","text_delta":"Avance","usage":{"input_tokens":42000,"cache_read_tokens":12000,"output_tokens":310,"total_tokens":42310}}}"#));
        let Effect::Usage(raw) = inc.iter().find(|e| matches!(e, Effect::Usage(_))).unwrap() else { panic!() };
        let live = live_usage_metrics(raw, Some("g1"), Some("gemini-4-neon-high"), None).unwrap();
        assert_eq!(live["contextTokens"], 42000);
        assert_eq!(live["contextWindow"], 1_000_000);
        assert_eq!(live["freshInputTokens"], 30000);
        assert_eq!(live["cachedInputTokens"], 12000);
        assert_eq!(live["outputTokens"], 310);
        assert_eq!(live["partial"], true);

        let res = p.parse(&line(r#"{"event":"result","result":{"conversation_id":"g1","status":"SUCCESS","duration_seconds":1.5,"num_turns":1,"usage":{"input_tokens":50000,"cache_read_tokens":10000,"output_tokens":400,"thinking_tokens":80,"total_tokens":50400}}}"#));
        let Effect::Result(r) = &res[0] else { panic!() };
        let final_m = usage_metrics_for(r, Some("g1"), Some("gemini-4-neon-high"), None);
        assert_eq!(final_m["contextTokens"], 50000);
        assert_eq!(final_m["contextWindow"], 1_000_000);
        assert_eq!(final_m["freshInputTokens"], 40000);
        assert_eq!(final_m["partial"], false);
        assert_eq!(model_context_window("claude-sonnet-5-5-high"), Some(200_000));
    }
}
