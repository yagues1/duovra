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
use std::collections::HashMap;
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
    let text = run_short(&exe, &["models"], Duration::from_secs(30)).await?;
    let models = parse_models(&text);
    if models.is_empty() {
        return Err(anyhow!("Antigravity CLI no devolvió modelos. Revisa el inicio de sesión de Google."));
    }
    let version = crate::detect::version(&exe).await;
    Ok(json!({ "source": "Antigravity CLI · agy models", "models": models, "version": version }))
}

async fn run_short(exe: &Path, args: &[&str], timeout: Duration) -> Result<String> {
    let mut cmd = hidden_command(exe);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let out = tokio::time::timeout(timeout, crate::process_tree::output(&mut cmd)).await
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
fn tool_input_from(info: &Value, su: &Value) -> Value {
    let raw = obj_field(info, &["tool_input", "input", "args", "arguments", "arguments_json", "parameters", "params"]);
    let raw = if raw.is_null() {
        obj_field(su, &["tool_input", "input", "args", "arguments", "arguments_json", "parameters", "params"])
    } else {
        raw
    };
    match raw {
        Value::String(s) => serde_json::from_str(s).unwrap_or_else(|_| json!({ "value": s })),
        Value::Null => json!({}),
        other => other.clone(),
    }
}

fn tool_info_from(su: &Value) -> Value {
    let base = obj_field(su, &["tool_info", "tool_call", "function_call", "functionCall"]);
    if base.is_object() { base.clone() } else { su.clone() }
}

fn output_text(info: &Value) -> Option<String> {
    match obj_field(info, &["tool_output", "output", "result", "stdout"]) {
        Value::String(s) => Some(s.clone()),
        Value::Null => None,
        other => Some(other.to_string()),
    }
}

fn path_of(input: &Value) -> Option<String> {
    for key in [
        "file_path", "TargetFile", "target_file", "AbsolutePath", "absolute_path",
        "path", "Path", "FilePath", "DirectoryPath", "directory_path",
        "SearchPath", "search_path", "SearchDirectory", "search_directory",
        "dir_path", "target_path", "TargetPath", "file", "filename", "uri",
    ] {
        if let Some(s) = input[key].as_str().filter(|s| !s.is_empty()) {
            return Some(s.to_owned());
        }
    }
    None
}

fn cmd_of(input: &Value) -> Option<&str> {
    str_field(input, &["command_line", "CommandLine", "command", "cmd", "Command", "script", "shell_command"])
}

fn query_of(input: &Value) -> Option<&str> {
    str_field(input, &["query", "Query", "pattern", "Pattern", "search_term", "regex", "search_query", "q"])
}

fn merge_input(prev: Option<&Value>, current: &Value) -> Value {
    let mut merged = prev.and_then(Value::as_object).cloned().unwrap_or_default();
    if let Some(cur) = current.as_object() {
        for (k, v) in cur {
            if !v.is_null() {
                merged.insert(k.clone(), v.clone());
            }
        }
    }
    Value::Object(merged)
}

/// Traduce una herramienta de `agy` al mismo contrato visual que Claude y Codex. Los nombres
/// canónicos (`Read`, `Grep`, `Glob`, `LS`) hacen que la interfaz muestre el mismo bloque y resumen.
pub fn normalize_tool(id: &str, name: &str, input: &Value) -> Value {
    let lower = name.to_ascii_lowercase();
    let base = |kind: &str, tool: &str, input: Value| json!({ "id": id, "kind": kind, "status": "running", "tool": tool, "providerTool": name, "input": input });
    let path = path_of(input);
    match lower.as_str() {
        "run_command" | "command" | "shell" | "run_shell_command" | "bash" | "execute_command" | "terminal" => {
            let mut v = base("command", name, input.clone());
            v["command"] = json!(cmd_of(input).unwrap_or(""));
            if let Some(desc) = str_field(input, &["description", "Description", "title", "label"]) {
                v["description"] = json!(desc);
            }
            if !input["cwd"].is_null() { v["cwd"] = input["cwd"].clone(); }
            v
        }
        "view_file" | "read_file" | "view_code_item" | "read_many_files" | "view_file_outline" => {
            let mut obj = serde_json::Map::new();
            if let Some(p) = path { obj.insert("file_path".into(), json!(p)); }
            base("tool", "Read", Value::Object(obj))
        }
        "grep_search" | "grep" | "search_file_content" | "codebase_search" | "ripgrep" => {
            let mut obj = serde_json::Map::new();
            if let Some(q) = query_of(input) { obj.insert("pattern".into(), json!(q)); }
            if let Some(p) = path { obj.insert("path".into(), json!(p)); }
            base("tool", "Grep", Value::Object(obj))
        }
        "find_by_name" | "glob" => {
            let mut obj = serde_json::Map::new();
            if let Some(q) = str_field(input, &["pattern", "Pattern", "glob", "name"]) {
                obj.insert("pattern".into(), json!(q));
            }
            if let Some(p) = path { obj.insert("path".into(), json!(p)); }
            base("tool", "Glob", Value::Object(obj))
        }
        "list_dir" | "list_directory" => {
            let mut obj = serde_json::Map::new();
            if let Some(p) = path { obj.insert("path".into(), json!(p)); }
            base("tool", "LS", Value::Object(obj))
        }
        "write_to_file" | "write_file" | "create_file" => {
            if let Some(p) = path {
                let mut v = base("file_change", name, input.clone());
                let new_text = obj_field(input, &["content", "code_content", "CodeContent", "file_content"]).clone();
                let mut entry = serde_json::Map::new();
                entry.insert("path".into(), json!(p));
                entry.insert("kind".into(), json!("write"));
                if !new_text.is_null() { entry.insert("newText".into(), new_text); }
                v["changes"] = Value::Array(vec![Value::Object(entry)]);
                v
            } else {
                base("tool", "Write", input.clone())
            }
        }
        "replace_file_content" | "edit_file" | "replace" | "multi_replace_file_content" | "multi_edit" => {
            if let Some(p) = path {
                let mut v = base("file_change", name, input.clone());
                let chunks = input["replacement_chunks"].as_array().or_else(|| input["ReplacementChunks"].as_array());
                v["changes"] = match chunks {
                    Some(list) => Value::Array(list.iter().map(|c| {
                        let mut entry = serde_json::Map::new();
                        entry.insert("path".into(), json!(p));
                        entry.insert("kind".into(), json!("update"));
                        let old_t = obj_field(c, &["target_content", "TargetContent", "old_string"]);
                        let new_t = obj_field(c, &["replacement_content", "ReplacementContent", "new_string"]);
                        if !old_t.is_null() { entry.insert("oldText".into(), old_t.clone()); }
                        if !new_t.is_null() { entry.insert("newText".into(), new_t.clone()); }
                        Value::Object(entry)
                    }).collect()),
                    None => {
                        let mut entry = serde_json::Map::new();
                        entry.insert("path".into(), json!(p));
                        entry.insert("kind".into(), json!("update"));
                        let old_t = obj_field(input, &["old_string", "target_content", "TargetContent", "oldText"]);
                        let new_t = obj_field(input, &["new_string", "replacement_content", "ReplacementContent", "newText"]);
                        if !old_t.is_null() { entry.insert("oldText".into(), old_t.clone()); }
                        if !new_t.is_null() { entry.insert("newText".into(), new_t.clone()); }
                        Value::Array(vec![Value::Object(entry)])
                    }
                };
                v
            } else {
                base("tool", "Edit", input.clone())
            }
        }
        "search_web" | "web_search" => {
            let mut v = base("web_search", name, input.clone());
            if let Some(q) = query_of(input) { v["query"] = json!(q); }
            v
        }
        "read_url" | "read_url_content" | "web_fetch" => {
            let mut obj = serde_json::Map::new();
            if let Some(u) = str_field(input, &["url", "Url", "uri", "query", "Query"]) {
                obj.insert("url".into(), json!(u));
            }
            base("tool", "WebFetch", Value::Object(obj))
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

// 1.0.30: claves de tokens reconocidas. Además de las de `agy` (snake_case, Fase 2B) se leen las de la
// API de Gemini (`usageMetadata`: `promptTokenCount`, `candidatesTokenCount`, `totalTokenCount`,
// `cachedContentTokenCount`, `thoughtsTokenCount`) y las de las estadísticas de Gemini CLI (`cached`).
// Antes, un uso con esa forma no movía el medidor de contexto ni disparaba sus avisos.
const INPUT_KEYS: [&str; 6] = ["input_tokens", "prompt_token_count", "inputTokens", "promptTokenCount", "prompt_tokens", "promptTokens"];
const OUTPUT_KEYS: [&str; 6] = ["output_tokens", "candidates_token_count", "outputTokens", "candidatesTokenCount", "completion_tokens", "candidatesTokens"];
const TOTAL_KEYS: [&str; 4] = ["total_tokens", "total_token_count", "totalTokens", "totalTokenCount"];
const CACHE_READ_KEYS: [&str; 7] = ["cache_read_tokens", "cache_read_input_tokens", "cached_content_token_count", "cachedInputTokens", "cachedContentTokenCount", "cached_tokens", "cached"];
const CACHE_WRITE_KEYS: [&str; 3] = ["cache_creation_tokens", "cache_creation_input_tokens", "cacheWriteInputTokens"];
const THINKING_KEYS: [&str; 5] = ["thinking_tokens", "thoughts_token_count", "reasoningTokens", "thoughtsTokenCount", "thoughts_tokens"];
const CONTEXT_KEYS: [&str; 3] = ["context_tokens", "last_input_tokens", "contextTokens"];
const WINDOW_KEYS: [&str; 5] = ["context_window", "model_context_window", "max_context_tokens", "contextWindow", "inputTokenLimit"];
/// Objetos que pueden contener el uso de tokens en un evento de `agy`.
const USAGE_CONTAINERS: [&str; 7] = ["usage", "token_usage", "usage_metadata", "usageMetadata", "metrics", "stats", "tokenUsage"];

fn has_token_counts(u: &Value) -> bool {
    [&INPUT_KEYS[..], &OUTPUT_KEYS[..], &TOTAL_KEYS[..], &CONTEXT_KEYS[..]].iter().any(|keys| first_num(u, keys).is_some())
}

/// Uso de un `result` (o de cualquier evento): el primer contenedor con recuentos de tokens.
fn usage_object(v: &Value) -> &Value {
    USAGE_CONTAINERS.iter().map(|k| &v[*k]).find(|u| u.is_object() && has_token_counts(u)).unwrap_or(&Value::Null)
}

/// ¿La caché va aparte de la entrada (estilo Anthropic) o incluida en ella (estilo Gemini)? Se decide
/// por el total cuando lo hay: cuadra con `entrada + caché + salida` o con `entrada + salida` (con o
/// sin los tokens de razonamiento, que la API de Gemini incluye en `totalTokenCount` y `agy` no).
/// Una entrada menor que la lectura de caché solo es posible si va aparte.
fn cache_is_additive(input: Option<i64>, read: i64, write: i64, output: Option<i64>, thinking: Option<i64>, total: Option<i64>) -> bool {
    let Some(i) = input else { return false };
    if read <= 0 && write <= 0 { return false; }
    if i < read { return true; }
    let (o, t) = (output.unwrap_or(0), thinking.unwrap_or(0));
    let Some(tot) = total else { return false };
    let additive = i.saturating_add(read).saturating_add(write).saturating_add(o);
    let inclusive = i.saturating_add(o);
    let add_match = tot == additive || tot == additive.saturating_add(t);
    let inc_match = tot == inclusive || tot == inclusive.saturating_add(t);
    if add_match != inc_match { return add_match; }
    // Sin coincidencia exacta: solo se suma la caché si el total no cabe de otro modo (nunca sobrestima).
    !inc_match && tot.saturating_sub(t) > inclusive && additive <= tot.saturating_sub(t)
}

fn extract_usage_payload(sources: &[&Value], fallback_window: Option<i64>) -> Option<Value> {
    let mut u = sources.iter().map(|src| usage_object(src)).find(|u| u.is_object())?.clone();
    if first_num(&u, &WINDOW_KEYS).is_none() {
        if let Some(w) = sources.iter().find_map(|src| first_num(src, &WINDOW_KEYS).filter(|n| *n > 0)).or(fallback_window.filter(|n| *n > 0)) {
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
    max_context_tokens: Option<i64>,
    /// Algún paso comunicó su propio uso: su ocupación describe la ventana mejor que el `result`.
    live_context: bool,
    tool_names: HashMap<String, String>,
    tool_inputs: HashMap<String, Value>,
    pub got_result: bool,
}

impl StreamParser {
    fn track_usage(&mut self, mut u: Value) -> Value {
        let metrics = build_usage_metrics(&u, None, self.model.as_deref(), self.context_window, None, Value::Null, true);
        if let Some(w) = super::insights::number(&metrics["contextWindow"]).filter(|n| *n > 0) {
            self.context_window = Some(w);
        }
        if let Some(ctx) = super::insights::number(&metrics["contextTokens"]).filter(|n| *n > 0) {
            self.live_context = true;
            let best = self.max_context_tokens.map_or(ctx, |prev| prev.max(ctx));
            self.max_context_tokens = Some(best);
            if ctx < best {
                u["context_tokens"] = json!(best);
            }
        } else if let Some(best) = self.max_context_tokens {
            u["context_tokens"] = json!(best);
        }
        if let Some(w) = self.context_window {
            if first_num(&u, &WINDOW_KEYS).is_none() {
                u["context_window"] = json!(w);
            }
        }
        u
    }

    /// Ocupación más alta que comunicaron los pasos de este proceso (si alguno lo hizo).
    pub fn live_context_tokens(&self) -> Option<i64> {
        self.live_context.then_some(self.max_context_tokens).flatten()
    }
    /// Procesa una línea NDJSON. Devuelve los efectos como elementos para poder probarlo sin Tauri.
    pub fn parse(&mut self, msg: &Value) -> Vec<Effect> {
        let mut out = Vec::new();
        match msg["event"].as_str() {
            Some("init") => {
                let init = &msg["init"];
                let model = str_field(init, &["model"]).map(str::to_owned);
                self.model = model.clone();
                self.context_window = first_num(init, &WINDOW_KEYS)
                    .filter(|n| *n > 0)
                    .or_else(|| model.as_deref().and_then(model_context_window));
                out.push(Effect::Init {
                    session: str_field(msg, &["conversation_id"]).or(str_field(init, &["conversation_id"])).map(str::to_owned),
                    model,
                    permission_mode: str_field(init, &["permission_mode"]).map(str::to_owned),
                });
                if let Some(u) = extract_usage_payload(&[msg, init], self.context_window) {
                    out.push(Effect::Usage(self.track_usage(u)));
                }
            }
            Some("step_update") => {
                let su = &msg["step_update"];
                self.step(su, &mut out);
                if let Some(u) = extract_usage_payload(&[su, &su["tool_info"], &su["checkpoint"], msg], self.context_window) {
                    out.push(Effect::Usage(self.track_usage(u)));
                }
            }
            Some("usage" | "token_usage" | "usage_metadata" | "usageMetadata") => {
                if let Some(u) = extract_usage_payload(&[msg], self.context_window).or_else(|| has_token_counts(msg).then(|| msg.clone())) {
                    out.push(Effect::Usage(self.track_usage(u)));
                }
            }
            Some("result") => {
                self.got_result = true;
                let mut result = msg["result"].clone();
                // 1.0.30: la ocupación medida en vivo acompaña al resultado (ver `usage_metrics_for`).
                if let (Some(live), true) = (self.live_context_tokens(), result.is_object()) {
                    result["_duovraLiveContext"] = json!(live);
                }
                out.push(Effect::Result(result));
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
            "tool" | "tool_call" | "tool_use" | "function_call" => {
                let info = tool_info_from(su);
                let raw_name = str_field(&info, &["tool_name", "name", "function_name", "tool"])
                    .or_else(|| str_field(su, &["tool_name", "name", "function_name"]));
                let name = match raw_name {
                    Some(n) => {
                        self.tool_names.insert(id.clone(), n.to_owned());
                        n.to_owned()
                    }
                    None => self.tool_names.get(&id).cloned().unwrap_or_else(|| "tool".into()),
                };
                let parsed_input = tool_input_from(&info, su);
                let merged_input = merge_input(self.tool_inputs.get(&id), &parsed_input);
                self.tool_inputs.insert(id.clone(), merged_input.clone());
                let mut item = normalize_tool(&id, &name, &merged_input);
                let status = step_status(state);
                item["status"] = json!(if status == "failed" && denied(&info) { "declined" } else { status });
                if status != "running" {
                    let field = if item["kind"] == "command" { "output" } else { "result" };
                    let text = output_text(&info).or_else(|| info["error"].is_null().then_some(String::new()))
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
    let input = first_num(u, &INPUT_KEYS);
    let read = first_num(u, &CACHE_READ_KEYS);
    let write = first_num(u, &CACHE_WRITE_KEYS);
    let output = first_num(u, &OUTPUT_KEYS);
    let thinking = first_num(u, &THINKING_KEYS);
    let raw_total = first_num(u, &TOTAL_KEYS);
    let cache_read = read.unwrap_or(0);
    let cache_write = write.unwrap_or(0);
    let additive_input = input.and_then(|i| i.checked_add(cache_read)).and_then(|i| i.checked_add(cache_write));
    let additive = cache_is_additive(input, cache_read, cache_write, output, thinking, raw_total);
    let full_input = if additive { additive_input } else { input };
    let total = raw_total.or_else(|| full_input.zip(output).and_then(|(i, o)| i.checked_add(o)));
    let context_tokens = first_num(u, &CONTEXT_KEYS)
        .filter(|n| *n > 0)
        .or_else(|| full_input.filter(|n| *n > 0));
    let context_window = first_num(u, &WINDOW_KEYS)
        .filter(|n| *n > 0)
        .or(fallback_window)
        .or_else(|| model.and_then(model_context_window));
    let fresh = if additive {
        input
    } else {
        input.and_then(|i| i.checked_sub(cache_read).filter(|x| *x >= 0))
    };
    json!({
        "accountingVersion": 1, "source": "google", "sessionId": session,
        "inputTokens": full_input, "cachedInputTokens": read, "cacheWriteInputTokens": cache_write,
        "freshInputTokens": fresh,
        "outputTokens": output, "reasoningTokens": thinking, "totalTokens": total,
        "contextTokens": context_tokens, "contextWindow": context_window,
        "durationMs": duration_ms,
        "turns": turns,
        "partial": partial,
    })
}

pub fn live_usage_metrics(raw: &Value, session: Option<&str>, model: Option<&str>, fallback_window: Option<i64>) -> Option<Value> {
    let u = match usage_object(raw) { Value::Null => raw, u => u };
    let metrics = build_usage_metrics(u, session, model, fallback_window, None, Value::Null, true);
    if metrics["contextTokens"].is_null() && metrics["outputTokens"].is_null() && metrics["totalTokens"].is_null() {
        return None;
    }
    Some(metrics)
}

/// Métricas normalizadas del `result` (mismo formato que Claude y Codex). `cache_read_tokens` se
/// considera incluida en `input_tokens` (`total = input + output` en la respuesta real de la Fase 2B).
///
/// 1.0.30: con varias llamadas al modelo en el turno (`num_turns > 1`) el `result` resume todo el
/// turno, como el de Claude Code: su entrada no es la ocupación de la ventana. Se usa, por orden, la
/// ocupación explícita del proveedor, la medida en vivo por los pasos y, si no hay ninguna, la media
/// por llamada como **cota inferior** marcada (`contextEstimate: "lowerBound"`): nunca avisa de más.
/// Con una sola llamada (caso verificado en la Fase 2B) la entrada del `result` es la ocupación exacta.
pub fn usage_metrics_for(result: &Value, session: Option<&str>, model: Option<&str>, fallback_window: Option<i64>) -> Value {
    let u = usage_object(result);
    let input = first_num(u, &INPUT_KEYS);
    let output = first_num(u, &OUTPUT_KEYS);
    let duration_ms = result["duration_seconds"].as_f64().map(|s| (s * 1000.0).round() as i64);
    let partial = input.is_none() || output.is_none() || result["status"] != "SUCCESS";
    let mut metrics = build_usage_metrics(u, session, model, fallback_window, duration_ms, result["num_turns"].clone(), partial);
    let explicit = first_num(u, &CONTEXT_KEYS).filter(|n| *n > 0);
    let live = super::insights::number(&result["_duovraLiveContext"]).filter(|n| *n > 0);
    let calls = super::insights::number(&result["num_turns"]).filter(|n| *n > 1);
    if let (None, Some(calls)) = (explicit, calls) {
        if let Some(live) = live {
            metrics["contextTokens"] = json!(live);
        } else if let Some(ctx) = super::insights::number(&metrics["contextTokens"]).filter(|n| *n > 0) {
            metrics["contextTokens"] = json!((ctx + calls - 1) / calls);
            metrics["contextEstimate"] = json!("lowerBound");
        }
    }
    metrics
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
    let read_only = run.plan_mode;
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
        Effect::Delta { id, kind, text } => {
            studio.context_confirmed(run);
            studio.text_delta(run, &id, kind, &text);
        }
        Effect::Close { id, status } => {
            if run.state.lock().get(&id).is_some() {
                studio.item(run, json!({ "id": id, "status": status }));
            }
        }
        Effect::Item(item) => {
            studio.context_confirmed(run);
            studio.item(run, item);
        }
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
            if let Some(sid) = result["conversation_id"].as_str().filter(|s| !s.is_empty()) {
                if run.state.lock().session_id.as_deref() != Some(sid) {
                    studio.set_session(run, sid);
                }
            }
            let (session, model) = {
                let st = run.state.lock();
                (result["conversation_id"].as_str().filter(|s| !s.is_empty()).map(str::to_owned).or_else(|| st.session_id.clone()),
                 st.resolved_model.clone().unwrap_or_else(|| run.model.clone()))
            };
            let usage = usage_metrics_for(&result, session.as_deref(), Some(&model), None);
            let ctx = usage["contextTokens"].clone();
            studio.set_usage(run, usage);
            if !ctx.is_null() {
                studio.update_insights(run, json!({ "lastInputTokens": ctx }));
            }
            let ok = result["status"] == "SUCCESS";
            let has_response_text = result["response"].as_str().is_some_and(|t| !t.trim().is_empty());
            let has_items = !run.state.lock().items.is_empty();
            if ok && (super::insights::number(&result["num_turns"]).is_some_and(|n| n > 0) || has_response_text || has_items) {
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

/// Límite de cada consulta de cuota (1.0.24): `agy` puede tardar en abrir sesión y validar credenciales.
pub const QUOTA_TIMEOUT: Duration = Duration::from_secs(20);

/// Single-flight: nunca corren dos procesos `agy` de cuota a la vez. Quien llega mientras otro consulta
/// espera y reutiliza su lectura si es reciente.
static QUOTA_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Hay un turno de Google en curso: el refresco automático se pospone para no competir con él.
fn google_turn_active(studio: &Studio) -> bool {
    studio.active_runs().iter().any(|r| r["agent"] == "google" && r["persistencePending"] != true)
}

/// Lectura automática: si la última es de hace menos de `QUOTA_FRESH_MS`, o hay un turno de Google
/// activo, se devuelve la guardada sin lanzar `agy`. La manual (clic del usuario) siempre consulta.
pub async fn quota_refresh(studio: &Arc<Studio>, manual: bool) -> Result<Value> {
    let cached = || studio.db.get_setting("quota.google").filter(|c| c["receivedAt"].as_i64().is_some());
    if !manual {
        if let Some(cached) = cached() {
            if super::quota_reading_is_recent(cached["receivedAt"].as_i64(), crate::util::now_ms()) || google_turn_active(studio) {
                return Ok(cached);
            }
        }
    }
    let _guard = QUOTA_LOCK.lock().await;
    // Otra consulta acaba de terminar mientras se esperaba: su lectura sirve.
    if let Some(cached) = cached() {
        if super::quota_reading_is_recent(cached["receivedAt"].as_i64(), crate::util::now_ms()) {
            return Ok(cached);
        }
    }
    quota_locked(studio).await
}

async fn quota_locked(studio: &Arc<Studio>) -> Result<Value> {
    let exe = studio.executable("google")?;
    // `agy usage --json` (1.5.22+) no abre una sesión de prompt. Si la versión no lo admite (error
    // inmediato o salida sin JSON), se recurre a `/usage` en modo `-p`. Un timeout no se reintenta:
    // duplicaría la espera y la carga sobre el servicio.
    let raw = match usage_output(&exe, &["usage", "--json"]).await {
        Ok(raw) => raw,
        Err(QuotaError::Timeout) => return Err(anyhow!("Antigravity CLI no respondió a tiempo al leer la cuota (timeout).")),
        Err(direct) => match usage_output(&exe, &["-p", "/usage", "--output-format", "json", "--print-timeout", "20s"]).await {
            Ok(raw) => raw,
            Err(QuotaError::Timeout) => return Err(anyhow!("Antigravity CLI no respondió a tiempo al leer la cuota (timeout).")),
            Err(fallback) => return Err(anyhow!(fallback.message().or(direct.message()).unwrap_or_else(||
                "Antigravity CLI no devolvió una lectura de cuota válida.".into()))),
        },
    };
    let data = normalize_usage(&raw, crate::util::now_ms())
        .ok_or_else(|| anyhow!("Antigravity CLI no informó ventanas de cuota."))?;
    let _ = studio.db.set_setting("quota.google", &data);
    studio.emit(json!({ "type": "rateLimits", "agent": "google", "data": data }));
    Ok(data)
}

enum QuotaError { Timeout, Failed(Option<String>) }

impl QuotaError {
    fn message(&self) -> Option<String> {
        match self { QuotaError::Failed(m) => m.clone(), QuotaError::Timeout => None }
    }
}

/// Ejecuta una variante de la consulta y devuelve el JSON con `command.data.groups`.
async fn usage_output(exe: &Path, args: &[&str]) -> std::result::Result<Value, QuotaError> {
    let mut cmd = hidden_command(exe);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let out = match tokio::time::timeout(QUOTA_TIMEOUT, crate::process_tree::output(&mut cmd)).await {
        Err(_) => return Err(QuotaError::Timeout),
        Ok(Err(e)) => return Err(QuotaError::Failed(Some(format!("No se pudo ejecutar Antigravity CLI: {e}")))),
        Ok(Ok(out)) => out,
    };
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    if let Some(raw) = usage_json(&stdout) {
        if raw["status"].is_null() || raw["status"] == "SUCCESS" { return Ok(raw); }
    }
    Err(QuotaError::Failed(Some(quota_failure_text(&format!("{stdout}\n{stderr}")))))
}

/// Busca la lectura en la salida: una línea JSON con `command.data.groups`, o la misma estructura
/// serializada dentro de `response`/`result` (salida de `-p … --output-format json`).
pub fn usage_json(text: &str) -> Option<Value> {
    let has_groups = |v: &Value| v["command"]["data"]["groups"].is_array();
    let values: Vec<Value> = text.lines().rev().filter_map(|l| serde_json::from_str::<Value>(l.trim()).ok())
        .chain(serde_json::from_str::<Value>(text.trim()).ok()).collect();
    for v in values {
        if has_groups(&v) { return Some(v); }
        for key in ["response", "result"] {
            if let Some(inner) = v[key].as_str().and_then(|t| serde_json::from_str::<Value>(t.trim()).ok()).filter(has_groups) {
                return Some(inner);
            }
            if has_groups(&v[key]) { return Some(v[key].clone()); }
        }
    }
    None
}

/// Texto del fallo, marcando los transitorios (`503`, `429`, red) para que la interfaz conserve la
/// última lectura válida y reintente con espera creciente.
pub fn quota_failure_text(output: &str) -> String {
    let lower = output.to_ascii_lowercase();
    let code = ["503", "429"].into_iter().find(|c| lower.contains(c));
    if let Some(code) = code {
        return format!("Antigravity CLI no pudo leer la cuota: el servicio respondió {code} (temporal).");
    }
    if ["unavailable", "resource_exhausted", "network", "econn", "etimedout", "enotfound", "socket", "deadline"].iter().any(|k| lower.contains(k)) {
        return "Antigravity CLI no pudo leer la cuota: error de red temporal.".into();
    }
    "Antigravity CLI no pudo leer la cuota (¿sesión con clave de API?).".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Salida real de `agy models` con 1.5.25 (Fase 3, 07/12/2026).
    const MODELS: &str = "Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\ngemini-4-neon-medium\tGemini 4 Neon (Medium)\ngemini-4-neon-low\tGemini 4 Neon (Low)\ngemini-4-carbon-medium\tGemini 4 Carbon (Medium)\ngemini-4-carbon-high\tGemini 4 Carbon (High)\ngemini-4-carbon-low\tGemini 4 Carbon (Low)\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)\ngemini-pro-orchestrator-neon\tOrchestrator (Neon)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n";

    #[test]
    fn la_cuota_se_lee_en_ambas_variantes_y_clasifica_fallos_temporales() {
        // 1.0.24: `agy usage --json` (una línea JSON) y `-p /usage --output-format json` (estructura en `response`).
        let direct = r#"{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Gemini","buckets":[{"window":"5h","remaining_fraction":0.5}]}]}}}"#;
        assert!(usage_json(&format!("aviso\n{direct}\n")).is_some());
        let wrapped = json!({ "response": direct }).to_string();
        assert!(usage_json(&wrapped).is_some());
        assert!(usage_json("Unknown command: usage").is_none());
        assert!(quota_failure_text("Error 503 Service Unavailable").contains("503 (temporal)"));
        assert!(quota_failure_text("HTTP 429 RESOURCE_EXHAUSTED").contains("429 (temporal)"));
        assert!(quota_failure_text("connect ECONNRESET").contains("red temporal"));
        assert_eq!(quota_failure_text("not logged in"), "Antigravity CLI no pudo leer la cuota (¿sesión con clave de API?).");
        assert!(QUOTA_TIMEOUT >= Duration::from_secs(20));
    }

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

    #[test]
    fn normaliza_herramientas_y_argumentos_google_sin_campos_nulos() {
        let mut p = StreamParser::default();
        // 1) ACTIVE con tool_input y DONE posterior sin tool_input: debe conservar comando/ruta y no emitir path null
        let active = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":10,"state":"ACTIVE","step_type":"tool_call","function_call":{"name":"edit_file","args":{"TargetFile":"src/App.tsx","old_string":"a","new_string":"b"}}}}"#));
        let Effect::Item(item_active) = &active[0] else { panic!() };
        assert_eq!(item_active["kind"], "file_change");
        assert_eq!(item_active["changes"][0]["path"], "src/App.tsx");

        let done = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":10,"state":"DONE","step_type":"tool","tool_info":{"tool_output":"ok"}}}"#));
        let Effect::Item(item_done) = &done[0] else { panic!() };
        assert_eq!(item_done["kind"], "file_change");
        assert_eq!(item_done["changes"][0]["path"], "src/App.tsx");
        assert_eq!(item_done["status"], "completed");

        // 2) Variantes de claves para bash/run_command, list_dir, find_by_name, grep_search, search_web
        let bash = normalize_tool("g-1", "bash", &json!({"cmd":"npm run typecheck","description":"Typecheck"}));
        assert_eq!(bash["kind"], "command");
        assert_eq!(bash["command"], "npm run typecheck");
        assert_eq!(bash["description"], "Typecheck");

        let ls = normalize_tool("g-2", "list_dir", &json!({"DirectoryPath":"src/components"}));
        assert_eq!(ls["tool"], "LS");
        assert_eq!(ls["input"]["path"], "src/components");

        let grep = normalize_tool("g-3", "grep_search", &json!({"Query":"replaceAll","SearchPath":"src/"}));
        assert_eq!(grep["tool"], "Grep");
        assert_eq!(grep["input"]["pattern"], "replaceAll");
        assert_eq!(grep["input"]["path"], "src/");

        let glob = normalize_tool("g-4", "find_by_name", &json!({"Pattern":"*.tsx","SearchDirectory":"src"}));
        assert_eq!(glob["tool"], "Glob");
        assert_eq!(glob["input"]["pattern"], "*.tsx");
        assert_eq!(glob["input"]["path"], "src");

        let web = normalize_tool("g-5", "search_web", &json!({"Query":"tauri webview2"}));
        assert_eq!(web["kind"], "web_search");
        assert_eq!(web["query"], "tauri webview2");

        // 3) edit_file sin ruta todavía no debe emitir path: null
        let no_path = normalize_tool("g-6", "edit_file", &json!({}));
        assert_eq!(no_path["kind"], "tool");
        assert_eq!(no_path["tool"], "Edit");
        assert!(no_path.get("changes").is_none());
    }

    #[test]
    fn medidor_de_contexto_google_es_monotono_y_suma_cache_aditivo() {
        let mut p = StreamParser::default();
        let _ = p.parse(&line(r#"{"event":"init","conversation_id":"g2","init":{"model":"gemini-4-neon-high"}}"#));
        // Caso aditivo: input_tokens solo reporta delta y cache_read suma el resto del contexto
        let fx1 = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","usage":{"input_tokens":1500,"cache_read_tokens":40000,"cache_creation_tokens":500,"output_tokens":200,"total_tokens":42200}}}"#));
        let Effect::Usage(u1) = fx1.iter().find(|e| matches!(e, Effect::Usage(_))).unwrap() else { panic!() };
        let m1 = live_usage_metrics(u1, Some("g2"), Some("gemini-4-neon-high"), None).unwrap();
        assert_eq!(m1["contextTokens"], 42000);
        assert_eq!(m1["freshInputTokens"], 1500);
        assert_eq!(m1["cacheWriteInputTokens"], 500);

        // Un evento intermedio con 0 o menos tokens no debe bajar el medidor acumulado del turno
        let fx2 = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"agent_response","usage":{"input_tokens":0,"output_tokens":250}}}"#));
        let Effect::Usage(u2) = fx2.iter().find(|e| matches!(e, Effect::Usage(_))).unwrap() else { panic!() };
        let m2 = live_usage_metrics(u2, Some("g2"), Some("gemini-4-neon-high"), None).unwrap();
        assert_eq!(m2["contextTokens"], 42000);
        assert_eq!(m2["contextWindow"], 1_000_000);
    }
    // ---------- 1.0.30: contexto de Google ----------

    fn usage_of(fx: &[Effect]) -> Value {
        let Some(Effect::Usage(raw)) = fx.iter().find(|e| matches!(e, Effect::Usage(_))) else { panic!("sin uso: {fx:?}") };
        live_usage_metrics(raw, Some("g"), Some("gemini-4-neon-high"), None).expect("métricas")
    }

    #[test]
    fn uso_con_forma_usage_metadata_de_gemini_mueve_el_medidor() {
        let mut p = StreamParser::default();
        let _ = p.parse(&line(r#"{"event":"init","conversation_id":"g","init":{"model":"gemini-4-neon-high"}}"#));
        // Forma de la API de Gemini: la caché va incluida en `promptTokenCount` y el total suma el razonamiento.
        let fx = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"a","usageMetadata":{"promptTokenCount":50000,"cachedContentTokenCount":10000,"candidatesTokenCount":400,"thoughtsTokenCount":80,"totalTokenCount":50480}}}"#));
        let m = usage_of(&fx);
        assert_eq!(m["contextTokens"], 50_000);
        assert_eq!(m["cachedInputTokens"], 10_000);
        assert_eq!(m["freshInputTokens"], 40_000);
        assert_eq!(m["reasoningTokens"], 80);
        assert_eq!(m["outputTokens"], 400);
        assert_eq!(m["contextWindow"], 1_000_000);
        // Evento de uso suelto con la misma forma.
        let fx = p.parse(&line(r#"{"event":"usageMetadata","promptTokenCount":61000,"candidatesTokenCount":10,"totalTokenCount":61010}"#));
        assert_eq!(usage_of(&fx)["contextTokens"], 61_000);
    }

    #[test]
    fn la_cache_incluida_con_razonamiento_no_se_suma_dos_veces() {
        // Antes: con el razonamiento dentro del total, una caché pequeña se sumaba como si fuera aparte.
        let u = json!({"promptTokenCount":50000,"cachedContentTokenCount":50,"candidatesTokenCount":400,"thoughtsTokenCount":80,"totalTokenCount":50480});
        let m = build_usage_metrics(&u, None, Some("gemini-4-neon"), None, None, Value::Null, true);
        assert_eq!(m["contextTokens"], 50_000);
        assert_eq!(m["freshInputTokens"], 49_950);
        // Caché aparte (estilo Anthropic) con el total que lo confirma.
        let add = json!({"input_tokens":2000,"cache_read_tokens":30000,"output_tokens":100,"total_tokens":32100});
        assert_eq!(build_usage_metrics(&add, None, None, None, None, Value::Null, true)["contextTokens"], 32_000);
        assert!(cache_is_additive(Some(10), 500, 0, Some(1), None, None), "entrada menor que la caché: va aparte");
        assert!(!cache_is_additive(Some(500), 0, 0, Some(1), None, Some(501)));
    }

    #[test]
    fn un_turno_de_varios_pasos_usa_la_ocupacion_en_vivo_y_no_el_acumulado() {
        let mut p = StreamParser::default();
        let _ = p.parse(&line(r#"{"event":"init","conversation_id":"g3","init":{"model":"gemini-4-neon-high"}}"#));
        let _ = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"tool","tool_info":{"tool_name":"read_file","tool_input":{"file_path":"a"},"usage":{"input_tokens":30000,"output_tokens":20,"total_tokens":30020}}}}"#));
        let _ = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"agent_response","text_delta":"ok","usage":{"input_tokens":42000,"output_tokens":50,"total_tokens":42050}}}"#));
        let fx = p.parse(&line(r#"{"event":"result","result":{"conversation_id":"g3","status":"SUCCESS","num_turns":3,"usage":{"input_tokens":114000,"output_tokens":120,"total_tokens":114120}}}"#));
        let Effect::Result(r) = &fx[0] else { panic!() };
        let m = usage_metrics_for(r, Some("g3"), Some("gemini-4-neon-high"), None);
        assert_eq!(m["contextTokens"], 42_000, "la ocupación es la del último paso, no la suma del turno");
        assert_eq!(m["inputTokens"], 114_000, "el consumo del turno se conserva para Estadísticas");
        assert!(m["contextEstimate"].is_null());
    }

    #[test]
    fn un_turno_de_varios_pasos_sin_uso_en_vivo_da_una_cota_inferior_marcada() {
        let mut p = StreamParser::default();
        let fx = p.parse(&line(r#"{"event":"result","result":{"conversation_id":"g4","status":"SUCCESS","num_turns":4,"usage":{"input_tokens":160002,"output_tokens":300,"total_tokens":160302}}}"#));
        let Effect::Result(r) = &fx[0] else { panic!() };
        let m = usage_metrics_for(r, Some("g4"), Some("gemini-4-neon-high"), None);
        assert_eq!(m["contextTokens"], 40_001);
        assert_eq!(m["contextEstimate"], "lowerBound");
        // Una sola llamada (Fase 2B): la entrada es la ocupación exacta.
        let single = usage_metrics_for(&json!({"status":"SUCCESS","num_turns":1,"usage":{"input_tokens":16928,"output_tokens":36,"total_tokens":16964}}), None, None, None);
        assert_eq!(single["contextTokens"], 16_928);
        assert!(single["contextEstimate"].is_null());
        // El resultado con `usageMetadata` también se lee.
        let camel = usage_metrics_for(&json!({"status":"SUCCESS","num_turns":1,"usageMetadata":{"promptTokenCount":900,"candidatesTokenCount":10,"totalTokenCount":910}}), None, None, None);
        assert_eq!(camel["contextTokens"], 900);
        assert_eq!(camel["partial"], false);
    }
}
