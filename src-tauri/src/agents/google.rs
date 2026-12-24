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
//!   lo no aprobable se deniega (en silencio: sale con 0 y avisa por stderr). Duovra fija la política
//!   por turno con `--settings` (reglas `deny` verificadas en la Fase 2B) y `--mode`. Desde 1.0.30,
//!   cada operación bloqueada por esa política se convierte en una solicitud del sistema de
//!   aprobaciones de Duovra (permitir una vez, en esta sesión o rechazar) y, si se permite, el turno
//!   continúa en la misma conversación (`--conversation`) con esa puerta abierta. Lo que bloquea la
//!   propia CLI (no el perfil de Duovra) y las esperas de aprobación imposibles se explican siempre
//!   en la cronología: el turno nunca se detiene sin aviso.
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
pub const GOOGLE_PERMISSION_MODES: [&str; 4] = ["ask", "readOnly", "acceptEdits", "auto"];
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
    if m.starts_with("claude-") || m.contains("haiku") || m.contains("sonnet") || m.contains("opus") {
        let stripped = match m.rsplit_once('-') {
            Some((base, suffix)) if EFFORTS.contains(&suffix) => base,
            _ => m.as_str(),
        };
        return super::claude::model_context_window(stripped);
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

/// Puertas que la política de un turno de Google puede cerrar (1.0.30). Cada una corresponde a una
/// regla de `--settings` verificada en la Fase 2B (`write_file(*)`, `command(*)`, `mcp(*)`,
/// `read_url(*)`) o a `allowNonWorkspaceAccess`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Gate { Write, Command, Mcp, Web, Workspace }

impl Gate {
    pub const ALL: [Gate; 5] = [Gate::Write, Gate::Command, Gate::Mcp, Gate::Web, Gate::Workspace];

    fn rule(self) -> Option<&'static str> {
        match self {
            Gate::Write => Some("write_file(*)"),
            Gate::Command => Some("command(*)"),
            Gate::Mcp => Some("mcp(*)"),
            Gate::Web => Some("read_url(*)"),
            Gate::Workspace => None,
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Gate::Write => "write",
            Gate::Command => "command",
            Gate::Mcp => "mcp",
            Gate::Web => "web",
            Gate::Workspace => "workspace",
        }
    }

    /// Operación en infinitivo para los avisos (con traducción exacta en `src/i18n/backend.ts`).
    fn action(self) -> &'static str {
        match self {
            Gate::Write => "modificar archivos",
            Gate::Command => "ejecutar comandos",
            Gate::Mcp => "usar herramientas MCP",
            Gate::Web => "leer URL",
            Gate::Workspace => "acceder a archivos fuera del proyecto",
        }
    }

    /// Lo mismo, en la petición de continuación que recibe el modelo.
    fn prompt_action(self) -> &'static str {
        match self {
            Gate::Write => "writing files",
            Gate::Command => "running shell commands",
            Gate::Mcp => "using MCP tools",
            Gate::Web => "reading URLs",
            Gate::Workspace => "accessing files outside the workspace",
        }
    }

    /// Motivo de la solicitud: qué se bloqueó y qué alcance tiene permitirlo.
    fn reason(self) -> &'static str {
        match self {
            Gate::Write => "La política de permisos de este turno impidió a Antigravity modificar archivos. Si lo permites, Duovra reanuda la tarea en la misma conversación y Antigravity podrá modificar archivos del proyecto hasta que termine.",
            Gate::Command => "La política de permisos de este turno impidió a Antigravity ejecutar comandos. Si lo permites, Duovra reanuda la tarea en la misma conversación y Antigravity podrá ejecutar comandos hasta que termine.",
            Gate::Mcp => "La política de permisos de este turno impidió a Antigravity usar herramientas MCP. Si lo permites, Duovra reanuda la tarea en la misma conversación y Antigravity podrá usar herramientas MCP hasta que termine.",
            Gate::Web => "La política de permisos de este turno impidió a Antigravity leer URL. Si lo permites, Duovra reanuda la tarea en la misma conversación y Antigravity podrá leer URL hasta que termine.",
            Gate::Workspace => "La política de permisos de este turno impidió a Antigravity acceder a archivos fuera de la carpeta del proyecto. Si lo permites, Duovra reanuda la tarea en la misma conversación y Antigravity podrá hacerlo hasta que termine.",
        }
    }
}

/// Puertas que cierra el perfil de Duovra: las únicas que Duovra puede volver a abrir con permiso.
pub fn profile_gates(mode: &str, read_only: bool) -> Vec<Gate> {
    if read_only || mode == "readOnly" {
        Gate::ALL.to_vec()
    } else if mode == "ask" {
        vec![Gate::Write, Gate::Command, Gate::Mcp, Gate::Workspace]
    } else if mode == "acceptEdits" {
        vec![Gate::Command, Gate::Mcp, Gate::Workspace]
    } else {
        vec![Gate::Workspace]
    }
}

/// Modo de permisos de Antigravity para un turno de bot (`ask`, `acceptEdits`, `auto` o `readOnly` en Líder).
pub fn bot_mode(bot: &crate::bots::Launch) -> &'static str {
    if bot.assistant.is_some() {
        return "readOnly";
    }
    match bot.permission_level.as_str() {
        crate::bots::policy::ASK => "ask",
        crate::bots::policy::AUTONOMOUS => "auto",
        _ => "acceptEdits",
    }
}

/// Puertas que el perfil del bot mantiene cerradas de forma estricta (nunca se pide elevarlas).
pub fn bot_hard_closed_gates(bot: &crate::bots::Launch) -> Vec<Gate> {
    if bot.assistant.is_some() {
        return Gate::ALL.to_vec();
    }
    let mut hard = Vec::new();
    if bot.deny_commands {
        hard.push(Gate::Command);
    }
    if !bot.allow_files {
        hard.push(Gate::Write);
        hard.push(Gate::Workspace);
    }
    hard
}

/// ¿Permite `allowNonWorkspaceAccess` en `--settings`? En Bots, las carpetas conectadas y de sala
/// (y las carpetas de lectura del Líder) requieren acceso fuera del `cwd` del turno. Antigravity no distingue
/// carpetas: si las ediciones se aceptan solas y alguna es de solo lectura, abrirlas las dejaría escribibles,
/// así que se pide permiso antes.
pub fn bot_allow_non_workspace(mode: &str, read_only: bool, open: &[Gate], bot: Option<&crate::bots::Launch>) -> bool {
    if let Some(b) = bot {
        if b.assistant.is_some() {
            return !b.read_dirs.is_empty();
        }
        if !b.allow_files {
            return false;
        }
        let writes_unasked = mode == "acceptEdits" || open.contains(&Gate::Write);
        if (!b.write_dirs.is_empty() || !b.read_dirs.is_empty()) && !(writes_unasked && !b.read_dirs.is_empty()) {
            return true;
        }
    }
    !profile_gates(mode, read_only).contains(&Gate::Workspace) || open.contains(&Gate::Workspace)
}

/// Puertas cerradas por el perfil que Duovra sí puede ofrecer abrir al usuario en este turno.
pub fn askable_gates(mode: &str, read_only: bool, open: &[Gate], bot: Option<&crate::bots::Launch>) -> Vec<Gate> {
    if bot.is_some_and(|b| b.assistant.is_some()) {
        return Vec::new();
    }
    let hard = bot.map(bot_hard_closed_gates).unwrap_or_default();
    let allow_non_ws = bot_allow_non_workspace(mode, read_only, open, bot);
    profile_gates(mode, read_only)
        .into_iter()
        .filter(|g| !open.contains(g) && !hard.contains(g) && !(*g == Gate::Workspace && allow_non_ws))
        .collect()
}

/// Ajustes de sesión (`--settings`, nunca se guardan en el perfil del usuario). La forma de las reglas
/// `deny` y `toolPermission: request-review` se verificó en la Fase 2B con 1.5.25.
#[cfg(test)]
pub fn session_settings(mode: &str, read_only: bool) -> String {
    session_settings_with(mode, read_only, &[])
}

/// Política del turno con las puertas que el usuario abrió desde Duovra (1.0.30).
#[cfg(test)]
pub fn session_settings_with(mode: &str, read_only: bool, open: &[Gate]) -> String {
    session_settings_for(mode, read_only, open, None)
}

/// Política del turno teniendo en cuenta el perfil y capacidades del bot (si el turno es de un bot).
pub fn session_settings_for(mode: &str, read_only: bool, open: &[Gate], bot: Option<&crate::bots::Launch>) -> String {
    let hard = bot.map(bot_hard_closed_gates).unwrap_or_default();
    let mut closed: Vec<Gate> = profile_gates(mode, read_only)
        .into_iter()
        .filter(|g| !open.contains(g) || hard.contains(g))
        .collect();
    for g in hard {
        if !closed.contains(&g) {
            closed.push(g);
        }
    }
    let deny: Vec<&str> = closed.iter().filter_map(|g| g.rule()).collect();
    let allow_non_ws = bot_allow_non_workspace(mode, read_only, open, bot);
    json!({
        "toolPermission": "request-review", "allowNonWorkspaceAccess": allow_non_ws, "useG1Credits": false,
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

/// `--mode` con puertas abiertas: sin modo que las apruebe, `request-review` las volvería a denegar
/// en headless. Las reglas `deny` de lo que sigue cerrado mantienen el límite.
fn cli_mode_with(mode: &str, read_only: bool, open: &[Gate]) -> Option<&'static str> {
    if open.iter().any(|g| *g != Gate::Write) {
        return Some("auto");
    }
    match cli_mode(mode, read_only) {
        None if open.contains(&Gate::Write) => Some("accept-edits"),
        other => other,
    }
}

/// `--mode` adaptado a bots (Líder solo lectura y bots sin capacidad de archivos).
pub fn cli_mode_for(mode: &str, read_only: bool, open: &[Gate], bot: Option<&crate::bots::Launch>) -> Option<&'static str> {
    if bot.is_some_and(|b| b.assistant.is_some()) {
        return None;
    }
    let hard = bot.map(bot_hard_closed_gates).unwrap_or_default();
    let effective_open: Vec<Gate> = open.iter().copied().filter(|g| !hard.contains(g)).collect();
    let resolved = cli_mode_with(mode, read_only, &effective_open);
    if bot.is_some_and(|b| !b.allow_files) && resolved == Some("accept-edits") {
        return None;
    }
    resolved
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

fn clean_path_value(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("file:///") {
        // Windows file URI (`file:///C:/...`) -> `C:/...`; Unix (`file:///home/...`) -> `/home/...`.
        let bytes = rest.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return rest.to_owned();
        }
        return format!("/{rest}");
    }
    if let Some(rest) = trimmed.strip_prefix("file://") {
        return rest.to_owned();
    }
    trimmed.to_owned()
}

fn path_of(input: &Value) -> Option<String> {
    for key in [
        "file_path", "TargetFile", "target_file", "AbsolutePath", "absolute_path",
        "path", "Path", "FilePath", "DirectoryPath", "directory_path",
        "SearchPath", "search_path", "SearchDirectory", "search_directory",
        "dir_path", "target_path", "TargetPath", "file", "filename", "uri",
        "file_uri", "target_uri", "destination", "destination_path", "output_path",
        "new_path", "old_path", "notebook_path", "source_path",
    ] {
        if let Some(s) = input[key].as_str().filter(|s| !s.trim().is_empty()) {
            return Some(clean_path_value(s));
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
        "write_to_file" | "write_file" | "create_file" | "create_new_file" | "save_file" | "overwrite_file" | "write_file_content" | "write" => {
            if let Some(p) = path {
                let mut v = base("file_change", name, input.clone());
                let new_text = obj_field(input, &["content", "Content", "code_content", "CodeContent", "file_content", "FileContent", "text", "Text", "new_content", "NewContent", "body"]).clone();
                let is_create = matches!(lower.as_str(), "create_file" | "create_new_file")
                    || input["Overwrite"].as_bool() == Some(false)
                    || input["overwrite"].as_bool() == Some(false);
                let mut entry = serde_json::Map::new();
                entry.insert("path".into(), json!(p));
                entry.insert("kind".into(), json!(if is_create { "add" } else { "write" }));
                if !new_text.is_null() { entry.insert("newText".into(), new_text); }
                v["changes"] = Value::Array(vec![Value::Object(entry)]);
                v
            } else {
                base("tool", "Write", input.clone())
            }
        }
        "replace_file_content" | "edit_file" | "replace" | "multi_replace_file_content" | "multi_edit" | "edit"
        | "apply_patch" | "patch_file" | "update_file" | "modify_file" | "str_replace" | "str_replace_editor" | "insert_text" => {
            if let Some(p) = path {
                let mut v = base("file_change", name, input.clone());
                let chunks = input["replacement_chunks"].as_array()
                    .or_else(|| input["ReplacementChunks"].as_array())
                    .or_else(|| input["edits"].as_array())
                    .or_else(|| input["Edits"].as_array())
                    .or_else(|| input["changes"].as_array())
                    .or_else(|| input["Changes"].as_array());
                v["changes"] = match chunks {
                    Some(list) if !list.is_empty() => Value::Array(list.iter().map(|c| {
                        let mut entry = serde_json::Map::new();
                        entry.insert("path".into(), json!(p));
                        entry.insert("kind".into(), json!("update"));
                        let old_t = obj_field(c, &["target_content", "TargetContent", "Target", "target", "old_string", "OldString", "old_text", "oldText", "search", "find"]);
                        let new_t = obj_field(c, &["replacement_content", "ReplacementContent", "Replacement", "replacement", "new_string", "NewString", "new_text", "newText", "replace"]);
                        let diff_t = obj_field(c, &["diff", "Diff", "patch", "Patch", "unified_diff"]);
                        if !old_t.is_null() { entry.insert("oldText".into(), old_t.clone()); }
                        if !new_t.is_null() { entry.insert("newText".into(), new_t.clone()); }
                        if !diff_t.is_null() { entry.insert("diff".into(), diff_t.clone()); }
                        Value::Object(entry)
                    }).collect()),
                    _ => {
                        let mut entry = serde_json::Map::new();
                        entry.insert("path".into(), json!(p));
                        entry.insert("kind".into(), json!("update"));
                        let old_t = obj_field(input, &["old_string", "OldString", "target_content", "TargetContent", "Target", "target", "old_text", "oldText", "search", "find"]);
                        let new_t = obj_field(input, &["new_string", "NewString", "replacement_content", "ReplacementContent", "Replacement", "replacement", "new_text", "newText", "replace"]);
                        let diff_t = obj_field(input, &["diff", "Diff", "patch", "Patch", "unified_diff"]);
                        if !old_t.is_null() { entry.insert("oldText".into(), old_t.clone()); }
                        if !new_t.is_null() { entry.insert("newText".into(), new_t.clone()); }
                        if !diff_t.is_null() { entry.insert("diff".into(), diff_t.clone()); }
                        Value::Array(vec![Value::Object(entry)])
                    }
                };
                v
            } else {
                base("tool", "Edit", input.clone())
            }
        }
        "delete_file" | "remove_file" | "rm_file" | "unlink_file" => {
            if let Some(p) = path {
                let mut v = base("file_change", name, input.clone());
                v["changes"] = json!([{ "path": p, "kind": "delete" }]);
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

/// Texto del error de una herramienta (mensaje y tipo), tal como lo comunica la CLI.
fn error_text(info: &Value) -> String {
    let error = &info["error"];
    [str_field(error, &["message", "error_message", "detail"]), error.as_str()].into_iter().flatten()
        .collect::<Vec<_>>().join(" ")
}

/// Texto que describe una denegación por permisos (regla `deny`, revisión o acceso fuera del proyecto).
fn denial_text(text: &str) -> bool {
    let text = text.to_ascii_lowercase();
    ["denied", "deny", "not allowed", "not permitted", "permission", "approval", "outside the workspace", "outside of the workspace", "non-workspace"]
        .iter().any(|k| text.contains(k))
}

/// Error de herramienta que procede de la política de permisos del turno (regla `deny`).
fn denied(info: &Value) -> bool {
    let kind = str_field(&info["error"], &["type", "code"]).unwrap_or_default().to_ascii_uppercase();
    kind.contains("PERMISSION") || kind.contains("DENIED") || denial_text(&error_text(info))
}

/// Estados de paso que indican una espera de aprobación (no verificados en 1.5.25: se leen de forma
/// tolerante). En headless nadie puede responderla, así que Duovra no la deja esperar para siempre.
fn waiting_state(state: &str) -> bool {
    let state = state.to_ascii_uppercase();
    ["WAIT", "PENDING", "REVIEW", "APPROVAL", "CONFIRM"].iter().any(|k| state.contains(k))
}

/// Puerta de la política a la que pertenece una herramienta bloqueada (si Duovra la reconoce).
pub fn gate_of(item: &Value, detail: &str) -> Option<Gate> {
    let detail = detail.to_ascii_lowercase();
    if detail.contains("workspace") || detail.contains("outside the project") || detail.contains("outside of the project") {
        return Some(Gate::Workspace);
    }
    let tool = item["providerTool"].as_str().or_else(|| item["tool"].as_str()).unwrap_or_default().to_ascii_lowercase();
    match item["kind"].as_str().unwrap_or_default() {
        "command" => Some(Gate::Command),
        "file_change" => Some(Gate::Write),
        "web_search" => Some(Gate::Web),
        _ if tool.starts_with("mcp") || tool.contains("mcp_") => Some(Gate::Mcp),
        _ if item["tool"] == "WebFetch" || tool.contains("url") || tool.contains("fetch") => Some(Gate::Web),
        _ if item["tool"] == "Write" || item["tool"] == "Edit"
            || ["write", "edit", "replace", "create", "delete", "remove", "move", "rename"].iter().any(|w| tool.contains(w)) => Some(Gate::Write),
        _ => None,
    }
}

/// Puerta que menciona una línea de stderr (las denegaciones silenciosas solo avisan por ahí).
fn gate_in_text(text: &str) -> Option<Gate> {
    let text = text.to_ascii_lowercase();
    if text.contains("workspace") || text.contains("outside") { return Some(Gate::Workspace); }
    if text.contains("mcp") { return Some(Gate::Mcp); }
    if ["run_command", "command", "shell"].iter().any(|k| text.contains(k)) { return Some(Gate::Command); }
    if ["read_url", "url", "fetch"].iter().any(|k| text.contains(k)) { return Some(Gate::Web); }
    if ["write", "edit", "replace"].iter().any(|k| text.contains(k)) { return Some(Gate::Write); }
    None
}

/// Operación que la política del turno bloqueó (de un paso del stream o de una línea de stderr).
#[derive(Debug, Clone, PartialEq)]
pub struct Blocked {
    pub gate: Option<Gate>,
    /// Elemento normalizado de la cronología (`Null` si solo se supo por stderr).
    pub item: Value,
    pub detail: String,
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
const CONTEXT_KEYS: [&str; 4] = ["context_tokens", "last_input_tokens", "contextTokens", "lastInputTokens"];
const WINDOW_KEYS: [&str; 7] = ["context_window", "model_context_window", "max_context_tokens", "contextWindow", "maxContextTokens", "modelContextWindow", "inputTokenLimit"];
/// Objetos que pueden contener el uso de tokens en un evento de `agy`.
const USAGE_CONTAINERS: [&str; 7] = ["usage", "token_usage", "usage_metadata", "usageMetadata", "metrics", "stats", "tokenUsage"];

fn has_token_counts(u: &Value) -> bool {
    [&INPUT_KEYS[..], &OUTPUT_KEYS[..], &TOTAL_KEYS[..], &CONTEXT_KEYS[..]].iter().any(|keys| first_num(u, keys).is_some())
}

/// Uso de un `result` (o de cualquier evento): el primer contenedor con recuentos de tokens.
fn usage_object(v: &Value) -> &Value {
    USAGE_CONTAINERS.iter().map(|k| &v[*k]).find(|u| u.is_object() && has_token_counts(u)).unwrap_or(&Value::Null)
}

/// `agy` publica `input_tokens` frescos (separados de `cache_read_tokens`), a diferencia de la API de
/// Gemini (`usageMetadata`: `promptTokenCount` ya incluye `cachedContentTokenCount`) y de las estadísticas
/// de Gemini CLI (`input_tokens` con la caché incluida en `cached`).
fn is_agy_fresh_input(u: &Value) -> bool {
    let has_agy_input = !u["input_tokens"].is_null() || !u["inputTokens"].is_null();
    let has_gemini_prompt = [
        "promptTokenCount",
        "prompt_token_count",
        "cachedContentTokenCount",
        "cached_content_token_count",
        "candidatesTokenCount",
        "candidates_token_count",
        "cached",
        "cached_tokens",
    ]
    .iter()
    .any(|k| !u[*k].is_null());
    has_agy_input && !has_gemini_prompt
}

/// ¿La caché va aparte de la entrada (estilo Anthropic / `agy`) o incluida en ella (estilo Gemini)?
/// Para `agy` (`input_tokens` frescos) la caché siempre va aparte aunque `input_tokens >= cache_read_tokens`,
/// para no restar indebidamente `cache_read` de los tokens frescos. Para `usageMetadata` de Gemini se decide
/// por el total cuando lo hay (con o sin tokens de razonamiento).
fn cache_is_additive(
    agy_fresh: bool,
    input: Option<i64>,
    read: i64,
    write: i64,
    output: Option<i64>,
    thinking: Option<i64>,
    total: Option<i64>,
) -> bool {
    let Some(i) = input else { return false };
    if read <= 0 && write <= 0 { return false; }
    if agy_fresh || i < read { return true; }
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
    context_window_dynamic: bool,
    last_context_tokens: Option<i64>,
    /// Algún paso comunicó su propio uso: su ocupación describe la ventana mejor que el `result`.
    live_context: bool,
    usage_reports: usize,
    tool_steps: std::collections::HashSet<String>,
    tool_names: HashMap<String, String>,
    tool_inputs: HashMap<String, Value>,
    pub got_result: bool,
    /// Prefijo de los elementos de esta pasada (`g-` en la primera; `g1-`, `g2-`… al continuar tras
    /// un permiso), para que una reanudación nunca pise la cronología anterior.
    prefix: Option<String>,
    /// 1.0.30: operaciones que denegó la política del turno, en orden y sin repetir paso.
    pub blocked: Vec<Blocked>,
    /// Herramienta en un estado de espera de aprobación (ver `waiting_state`).
    waiting: Option<Value>,
}

impl StreamParser {
    /// Parser de una pasada concreta del turno (0 = la primera).
    pub fn for_pass(pass: usize) -> Self {
        Self { prefix: (pass > 0).then(|| format!("g{pass}-")), ..Self::default() }
    }

    pub fn prefix(&self) -> &str {
        self.prefix.as_deref().unwrap_or("g-")
    }

    /// Hay una herramienta esperando una aprobación que nadie puede dar en headless.
    pub fn waiting(&self) -> bool {
        self.waiting.is_some()
    }

    /// La espera no avanzó: Duovra detiene el proceso y la trata como una operación bloqueada.
    /// Devuelve el elemento actualizado para la cronología.
    pub fn stall(&mut self) -> Option<Value> {
        let mut item = self.waiting.take()?;
        let detail = "Antigravity CLI esperaba una aprobación que no puede pedirse sin terminal.".to_owned();
        item["status"] = json!("declined");
        let field = if item["kind"] == "command" { "output" } else { "result" };
        item[field] = json!(detail);
        self.note_blocked(&item, detail);
        Some(item)
    }

    fn note_blocked(&mut self, item: &Value, detail: String) {
        if self.blocked.iter().any(|b| b.item["id"] == item["id"]) {
            return;
        }
        self.blocked.push(Blocked { gate: gate_of(item, &detail), item: item.clone(), detail });
    }

    fn track_usage(&mut self, mut u: Value) -> Value {
        if let Some(w) = first_num(&u, &WINDOW_KEYS).filter(|n| *n > 0) {
            self.context_window = Some(w);
            self.context_window_dynamic = true;
        }
        let metrics = build_usage_metrics(&u, None, self.model.as_deref(), self.context_window, None, Value::Null, true);
        if !self.context_window_dynamic {
            if let Some(w) = super::insights::number(&metrics["contextWindow"]).filter(|n| *n > 0) {
                self.context_window = Some(w);
            }
        }
        if let Some(ctx) = super::insights::number(&metrics["contextTokens"]).filter(|n| *n > 0) {
            self.live_context = true;
            self.usage_reports += 1;
            self.last_context_tokens = Some(ctx);
            u["context_tokens"] = json!(ctx);
        } else if let Some(last) = self.last_context_tokens {
            u["context_tokens"] = json!(last);
        }
        if let Some(w) = self.context_window {
            if first_num(&u, &WINDOW_KEYS).is_none() {
                u["context_window"] = json!(w);
            }
        }
        u
    }

    /// Ocupación de la última petición individual que comunicaron los pasos de este proceso.
    pub fn live_context_tokens(&self) -> Option<i64> {
        self.live_context.then_some(self.last_context_tokens).flatten()
    }
    /// Procesa una línea NDJSON. Devuelve los efectos como elementos para poder probarlo sin Tauri.
    pub fn parse(&mut self, msg: &Value) -> Vec<Effect> {
        let mut out = Vec::new();
        match msg["event"].as_str() {
            Some("init") => {
                let init = &msg["init"];
                let model = str_field(init, &["model"]).map(str::to_owned);
                self.model = model.clone();
                if let Some(w) = first_num(init, &WINDOW_KEYS).or_else(|| first_num(msg, &WINDOW_KEYS)).filter(|n| *n > 0) {
                    self.context_window = Some(w);
                    self.context_window_dynamic = true;
                } else {
                    self.context_window = model.as_deref().and_then(model_context_window);
                }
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
                // 1.0.30/1.0.31: la ocupación medida en vivo y las rondas reales observadas acompañan al resultado.
                if result.is_object() {
                    if let Some(live) = self.live_context_tokens() {
                        result["_duovraLiveContext"] = json!(live);
                    }
                    let observed_calls = if self.tool_steps.is_empty() {
                        self.usage_reports
                    } else {
                        (self.tool_steps.len() + 1).max(self.usage_reports)
                    };
                    if observed_calls > 1 {
                        result["_duovraStepCalls"] = json!(observed_calls as i64);
                    }
                    if self.context_window_dynamic {
                        if let Some(w) = self.context_window {
                            result["_duovraContextWindow"] = json!(w);
                        }
                    }
                }
                out.push(Effect::Result(result));
            }
            _ => {}
        }
        out
    }

    fn step(&mut self, su: &Value, out: &mut Vec<Effect>) {
        let index = su["step_index"].as_i64().map(|n| n.to_string()).or_else(|| str_field(su, &["step_id"]).map(str::to_owned)).unwrap_or_default();
        let id = format!("{}{index}", self.prefix());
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
            "tool" | "tool_call" | "tool_use" | "function_call" | "tool_execution" | "tool_result" | "file_change" => {
                self.tool_steps.insert(id.clone());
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
                let blocked = status == "failed" && denied(&info);
                item["status"] = json!(if blocked { "declined" } else { status });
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
                if blocked {
                    self.note_blocked(&item, error_text(&info));
                }
                if status == "running" && waiting_state(state) {
                    self.waiting = Some(item.clone());
                } else if self.waiting.as_ref().is_some_and(|w| w["id"] == item["id"]) {
                    self.waiting = None;
                }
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

/// Contadores que `agy` acumula por sesión (`totalTokens` se deriva aparte, ver `apply_session_delta`).
const SESSION_COUNTERS: [&str; 7] = [
    "inputTokens",
    "cachedInputTokens",
    "cacheWriteInputTokens",
    "freshInputTokens",
    "outputTokens",
    "reasoningTokens",
    "turns",
];

fn counter(v: &Value, key: &str) -> Option<i64> {
    super::insights::number(&v[key])
}

/// ¿Informa de algún token? `agy` puede cerrar un turno con el uso ausente o a cero.
fn has_counters(metrics: &Value) -> bool {
    ["inputTokens", "outputTokens"].iter().any(|k| counter(metrics, k).is_some_and(|n| n > 0))
}

/// Suma dos lecturas contador a contador; lo que falta en ambas sigue siendo desconocido.
fn add_counters(into: &mut Value, extra: &Value) {
    for key in SESSION_COUNTERS.iter().chain(&["totalTokens"]) {
        let sum = match (counter(into, key), counter(extra, key)) {
            (Some(a), Some(b)) => a.checked_add(b),
            (a, b) => a.or(b),
        };
        if let Some(sum) = sum {
            into[*key] = json!(sum);
        }
    }
}

fn counters_of(metrics: &Value) -> Value {
    let mut out = json!({});
    for key in SESSION_COUNTERS.iter().chain(&["totalTokens"]) {
        out[*key] = metrics[*key].clone();
    }
    out
}

/// Métricas de un turno cortado antes del `result`: solo describen la última petición que se vio en vivo.
pub fn is_live_reading(metrics: &Value) -> bool {
    metrics["partial"] == true && metrics["turns"].is_null() && metrics["durationMs"].is_null()
}

/// Consumo de una sesión nativa anterior a un turno, plegado turno a turno en orden.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct SessionBaseline {
    /// Último acumulado que informó `agy`.
    total: Option<Value>,
    /// Lo visto después en turnos sin acumulado (cancelados o fallidos): `agy` también lo cuenta.
    pending: Option<Value>,
}

impl SessionBaseline {
    /// Línea base de `session` a partir de las métricas de sus turnos anteriores, en orden.
    pub fn fold<'a>(rows: impl IntoIterator<Item = &'a Value>, session: Option<&str>) -> Self {
        let mut base = Self::default();
        let Some(session) = session.filter(|s| !s.is_empty()) else { return base };
        rows.into_iter().filter(|m| m["sessionId"] == session).for_each(|m| base.push(m));
        base
    }

    /// Añade un turno. La presencia de `sessionTotal`, aunque sea `null`, distingue lo guardado con la
    /// contabilidad por turno de las filas anteriores, que contienen el acumulado de la sesión.
    pub fn push(&mut self, metrics: &Value) {
        let known = metrics.get("sessionTotal");
        if let Some(total) = known.filter(|t| t.is_object()) {
            *self = Self { total: Some(total.clone()), pending: None };
        } else if !has_counters(metrics) {
            // Sin tokens no dice nada: la línea base sigue siendo la que había.
        } else if known.is_some() || is_live_reading(metrics) {
            let mut seen = counters_of(metrics);
            if seen["turns"].is_null() {
                seen["turns"] = json!(1);
            }
            match &mut self.pending {
                Some(pending) => add_counters(pending, &seen),
                None => self.pending = Some(seen),
            }
        } else {
            *self = Self { total: Some(counters_of(metrics)), pending: None };
        }
    }

    /// Bases posibles, de la más completa a la mínima que `agy` confirmó.
    fn candidates(&self) -> Vec<Value> {
        let whole = match (&self.total, &self.pending) {
            (Some(total), Some(pending)) => {
                let mut sum = total.clone();
                add_counters(&mut sum, pending);
                Some(sum)
            }
            (total, pending) => total.clone().or_else(|| pending.clone()),
        };
        let mut out: Vec<Value> = whole.into_iter().collect();
        if self.pending.is_some() {
            out.extend(self.total.clone());
        }
        out
    }
}

/// ¿Algún contador acumulado retrocedió respecto a la línea base (reinicio de sesión)?
fn counters_regressed(current: &Value, baseline: &Value) -> bool {
    SESSION_COUNTERS.iter().any(|key| {
        counter(current, key).zip(counter(baseline, key)).is_some_and(|(cur, base)| cur < base)
    })
}

/// Convierte unas métricas acumuladas de sesión en las del turno y guarda el acumulado en `sessionTotal`.
///
/// - Sin tokens informados no hay acumulado nuevo: `sessionTotal` queda `null` y rige la línea base previa.
/// - Si algún contador retrocede con el turno completado, la sesión se reinició: valen los valores brutos.
///   Con un turno fallido no hay forma de saberlo, así que tampoco sustituye a la línea base.
///
/// Devuelve `true` si restó la línea base.
pub fn apply_session_delta(metrics: &mut Value, baseline: &SessionBaseline, completed: bool) -> bool {
    metrics["sessionTotal"] = Value::Null;
    if !has_counters(metrics) {
        return false;
    }
    let total = counters_of(metrics);
    let candidates = baseline.candidates();
    let Some(base) = candidates.iter().find(|base| !counters_regressed(&total, base)) else {
        if completed || candidates.is_empty() {
            metrics["sessionTotal"] = total;
        }
        return false;
    };
    for key in SESSION_COUNTERS {
        if let Some(cur) = counter(&total, key) {
            metrics[key] = json!(cur - counter(base, key).unwrap_or(0));
        }
    }
    if counter(&total, "freshInputTokens").is_some() && counter(base, "freshInputTokens").is_none() {
        let part = |key: &str| counter(metrics, key).unwrap_or(0);
        metrics["freshInputTokens"] = json!((part("inputTokens") - part("cachedInputTokens") - part("cacheWriteInputTokens")).max(0));
    }
    metrics["totalTokens"] = match (counter(&total, "totalTokens"), counter(base, "totalTokens")) {
        (Some(cur), Some(before)) if cur >= before => json!(cur - before),
        _ => counter(metrics, "inputTokens").zip(counter(metrics, "outputTokens")).map_or(Value::Null, |(i, o)| json!(i + o)),
    };
    // `duration_seconds` también es el de la sesión entera, con el tiempo muerto entre turnos.
    metrics["durationMs"] = Value::Null;
    metrics["sessionTotal"] = total;
    true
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
    let additive = cache_is_additive(is_agy_fresh_input(u), input, cache_read, cache_write, output, thinking, raw_total);
    let full_input = if additive { additive_input } else { input };
    let computed_total = full_input.zip(output).and_then(|(i, o)| i.checked_add(o));
    let total = match (raw_total, computed_total) {
        (Some(t), Some(c)) if additive => Some(t.max(c)),
        (Some(t), _) => Some(t),
        (None, c) => c,
    };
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
        "sessionTotal": null,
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

/// Métricas normalizadas del `result` (mismo formato que Claude y Codex).
///
/// `agy` informa contadores acumulados de toda la conversación nativa en `result.usage` y `result.num_turns`:
/// con la línea base de la sesión se obtiene lo que gastó este turno (ver `apply_session_delta`).
///
/// 1.0.30: con varias llamadas al modelo en el turno (`calls > 1`) el `result` resume todo el
/// turno, como el de Claude Code: su entrada no es la ocupación de la ventana. Se usa, por orden, la
/// ocupación explícita del proveedor, la medida en vivo por los pasos y, si no hay ninguna, la media
/// por llamada como **cota inferior** marcada (`contextEstimate: "lowerBound"`): nunca avisa de más.
pub fn usage_metrics_for_with_baseline(
    result: &Value,
    session: Option<&str>,
    model: Option<&str>,
    fallback_window: Option<i64>,
    baseline: &SessionBaseline,
) -> Value {
    let u = usage_object(result);
    let input = first_num(u, &INPUT_KEYS);
    let output = first_num(u, &OUTPUT_KEYS);
    let duration_ms = result["duration_seconds"].as_f64().map(|s| (s * 1000.0).round() as i64);
    let partial = input.is_none() || output.is_none() || result["status"] != "SUCCESS";
    let dynamic_window = first_num(u, &WINDOW_KEYS)
        .or_else(|| first_num(result, &WINDOW_KEYS))
        .or_else(|| super::insights::number(&result["_duovraContextWindow"]))
        .filter(|n| *n > 0);
    let mut metrics = build_usage_metrics(u, session, model, dynamic_window.or(fallback_window), duration_ms, result["num_turns"].clone(), partial);
    let subtracted = apply_session_delta(&mut metrics, baseline, result["status"] == "SUCCESS");
    let explicit = first_num(u, &CONTEXT_KEYS).filter(|n| *n > 0);
    let live = super::insights::number(&result["_duovraLiveContext"]).filter(|n| *n > 0);
    let delta_input = super::insights::number(&metrics["inputTokens"]).filter(|n| *n > 0);
    let num_turns = super::insights::number(&metrics["turns"]).unwrap_or(0);
    let step_calls = super::insights::number(&result["_duovraStepCalls"]).unwrap_or(0);
    let calls = num_turns.max(step_calls);
    let window = super::insights::number(&metrics["contextWindow"]).filter(|n| *n > 0);
    let current_ctx = if subtracted && explicit.is_none() {
        delta_input
    } else {
        super::insights::number(&metrics["contextTokens"]).filter(|n| *n > 0)
    };
    if explicit.is_none() {
        if calls > 1 {
            if let Some(live) = live {
                metrics["contextTokens"] = json!(live);
            } else if let Some(ctx) = current_ctx {
                metrics["contextTokens"] = json!((ctx + calls - 1) / calls);
                metrics["contextEstimate"] = json!("lowerBound");
            }
        } else if let (Some(live), Some(ctx), Some(w)) = (live, current_ctx, window) {
            // Si el `result` trae un total acumulado por encima de la ventana aunque `num_turns` sea 1/ausente,
            // se conserva la ocupación real de la última petición medida en vivo.
            if ctx > w && live <= w {
                metrics["contextTokens"] = json!(live);
            } else if subtracted {
                metrics["contextTokens"] = json!(ctx);
            }
        } else if subtracted {
            metrics["contextTokens"] = current_ctx.map_or(Value::Null, |n| json!(n));
        }
    }
    metrics
}

#[cfg(test)]
pub fn usage_metrics_for(result: &Value, session: Option<&str>, model: Option<&str>, fallback_window: Option<i64>) -> Value {
    usage_metrics_for_with_baseline(result, session, model, fallback_window, &SessionBaseline::default())
}

#[cfg(test)]
pub fn usage_metrics(result: &Value, session: Option<&str>) -> Value {
    usage_metrics_for(result, session, None, None)
}

// ---------- Ejecución ----------

/// Reanudaciones como máximo tras conceder permisos en un mismo turno (evita bucles si la CLI sigue
/// denegando lo que Duovra ya abrió).
const MAX_CONTINUATIONS: usize = 3;
/// Silencio tolerado mientras una herramienta espera una aprobación imposible en headless.
const WAIT_STALL: Duration = if cfg!(test) { Duration::from_millis(400) } else { Duration::from_secs(12) };

/// 1.0.31: lee el diff real del worktree (`job.cwd`) para los archivos modificados o nuevos
/// (`untracked`) durante el turno de Antigravity y actualiza el ítem `turn-diff`.
async fn emit_worktree_diff(
    studio: &Arc<Studio>,
    run: &Arc<Run>,
    cwd: &Path,
    before: Option<&HashMap<String, String>>,
) {
    if run.is_finished() || run.bot.is_some() {
        return;
    }
    let Some(root) = cwd.to_str() else { return };
    let Ok(ws) = crate::workspace::Workspace::open(root) else { return };
    if let Ok(diff) = ws.git_turn_diff(before).await {
        if !diff.trim().is_empty() && !run.is_finished() {
            studio.item(run, json!({
                "id": "turn-diff",
                "kind": "diff",
                "status": "completed",
                "diff": diff,
            }));
        }
    }
}

pub async fn execute(studio: Arc<Studio>, job: RunJob) -> Result<()> {
    let run = job.run.clone();
    if run.cancel_requested.load(Ordering::SeqCst) {
        studio.finish(&run.id, "interrupted");
        return Ok(());
    }
    let exe = studio.executable("google")?;
    let native = job.session_id.is_some();
    let plan = if native { job.resume_plan.as_ref().unwrap_or(&job.fresh_plan) } else { &job.fresh_plan };
    let (mode, read_only) = match run.bot.as_ref() {
        Some(bot) => (bot_mode(bot).to_owned(), bot.assistant.is_some()),
        None => (
            studio.permission(run.permissions.as_ref().and_then(|p| p.mode.as_ref()), "google.permissionMode", GOOGLE_DEFAULT_PERMISSION),
            run.plan_mode,
        ),
    };
    let requested = run.resolved_request_model.clone().unwrap_or_else(|| run.model.clone());
    let model = model_arg(&requested, run.effective_effort.as_deref());
    // 1.0.31: huella previa del worktree para atribuir con precisión los archivos modificados o nuevos (solo Chat).
    let pre_fingerprints: Option<Arc<HashMap<String, String>>> = if run.bot.is_some() {
        None
    } else {
        match job.cwd.to_str().and_then(|root| crate::workspace::Workspace::open(root).ok()) {
            Some(ws) => ws.worktree_fingerprints().await.ok().map(Arc::new),
            None => None,
        }
    };

    // Puertas que el usuario ya abrió «en esta sesión» para esta conversación de Antigravity.
    let mut open: Vec<Gate> = Vec::new();
    if let Some(sid) = &job.session_id {
        for gate in askable_gates(&mode, read_only, &[], run.bot.as_ref()) {
            if studio.session_granted(&grant_key(&run, sid, gate, &mode)) {
                open.push(gate);
                studio.item(&run, json!({ "id": format!("google-grant-{}", gate.id()), "kind": "notice", "status": "completed",
                    "text": format!("Duovra permite {} sin volver a preguntar: ya lo aprobaste en esta sesión.", gate.action()) }));
            }
        }
    }

    let mut prompt = run.raw_prompt.clone().unwrap_or_else(|| plan.prompt.clone());
    let mut pass = 0usize;
    let mut carry = Value::Null;
    loop {
        let session = if pass == 0 { job.session_id.clone() } else { run.state.lock().session_id.clone() };
        let ctx = PassCtx {
            exe: &exe, cwd: &job.cwd, model: &model, settings: session_settings_for(&mode, read_only, &open, run.bot.as_ref()),
            cli_mode: cli_mode_for(&mode, read_only, &open, run.bot.as_ref()), session: session.as_deref(), prompt: &prompt, pass,
            carry: carry.clone(), pre_fingerprints: pre_fingerprints.clone(),
        };
        let Some(outcome) = run_pass(&studio, &run, &ctx).await? else {
            emit_worktree_diff(&studio, &run, &job.cwd, pre_fingerprints.as_deref()).await;
            studio.finish(&run.id, "interrupted");
            return Ok(());
        };
        if pass == 0 {
            studio.update_insights(&run, json!({
                "continuity": if native { "resumeRequested" } else { "new" },
                "permissionProfile": mode, "orchestrator": is_orchestrator(&model).then(|| json!({ "preset": model })),
            }));
        }
        // Refresco real del worktree tras cada pasada (incluye archivos modificados y untracked; omitido en Bots).
        emit_worktree_diff(&studio, &run, &job.cwd, pre_fingerprints.as_deref()).await;
        if run.cancel_requested.load(Ordering::SeqCst) {
            studio.finish(&run.id, "interrupted");
            return Ok(());
        }
        if !outcome.got_result && !outcome.stalled {
            if super::is_quota_error_text(&outcome.stderr_tail) {
                studio.note_quota_exhausted(&run);
            }
            studio.fail(&run.id, &super::provider_diagnostic(&outcome.stderr_tail, "Antigravity CLI terminó sin devolver un resultado. Revisa la ejecución antes de reintentar."));
            return Ok(());
        }
        if run.state.lock().error.is_some() {
            studio.finish(&run.id, "failed");
            return Ok(());
        }

        // 1.0.30: ninguna denegación queda en silencio.
        let closed = askable_gates(&mode, read_only, &open, run.bot.as_ref());
        let (requests, foreign) = classify_blocked(outcome.blocked, &outcome.stderr_denials, &closed);
        for (i, b) in foreign.iter().enumerate() {
            studio.item(&run, foreign_notice(&format!("{}policy-{i}", ctx_prefix(pass)), b));
        }
        if requests.is_empty() {
            if outcome.stalled {
                let tool = foreign.first().and_then(|b| b.item["providerTool"].as_str().or_else(|| b.item["tool"].as_str()))
                    .unwrap_or("una herramienta").to_owned();
                studio.fail(&run.id, &format!("Antigravity CLI se quedó esperando una aprobación que no puede pedirse sin terminal ({tool}). Duovra detuvo el proceso: cambia el perfil de permisos de Google o reformula la tarea."));
            } else {
                studio.finish(&run.id, "done");
            }
            return Ok(());
        }
        if pass >= MAX_CONTINUATIONS {
            studio.item(&run, notice(&format!("{}limit", ctx_prefix(pass)),
                format!("Duovra dejó de reanudar la tarea: Antigravity siguió encontrando operaciones bloqueadas tras {MAX_CONTINUATIONS} permisos.")));
            studio.finish(&run.id, "done");
            return Ok(());
        }
        let Some(sid) = run.state.lock().session_id.clone() else {
            studio.item(&run, notice(&format!("{}no-session", ctx_prefix(pass)),
                "Antigravity no informó de su conversación: Duovra no puede reanudar la tarea con el permiso. Cambia el perfil de permisos de Google y vuelve a enviarla.".to_owned()));
            studio.finish(&run.id, "done");
            return Ok(());
        };
        match ask_permissions(&studio, &run, &requests, &mode, &sid).await {
            Asked::Cancelled => {
                studio.finish(&run.id, "interrupted");
                return Ok(());
            }
            Asked::Answered { granted, declined } => {
                for gate in &declined {
                    studio.item(&run, notice(&format!("{}declined-{}", ctx_prefix(pass), gate.id()),
                        format!("Rechazaste el permiso para {}: Antigravity terminó el turno sin hacerlo.", gate.action())));
                }
                if granted.is_empty() {
                    studio.finish(&run.id, "done");
                    return Ok(());
                }
                for gate in &granted {
                    studio.item(&run, notice(&format!("{}granted-{}", ctx_prefix(pass), gate.id()),
                        format!("Duovra reanuda la tarea de Antigravity con permiso para {}.", gate.action())));
                }
                prompt = continuation_prompt(&granted);
                open.extend(granted);
            }
        }
        carry = run.state.lock().usage.clone();
        pass += 1;
    }
}

fn ctx_prefix(pass: usize) -> String {
    if pass == 0 { "g-".to_owned() } else { format!("g{pass}-") }
}

fn notice(id: &str, text: String) -> Value {
    json!({ "id": id, "kind": "notice", "status": "completed", "text": text })
}

/// Aviso accionable de una denegación que Duovra no puede levantar (la impone la propia CLI o una
/// puerta ya abierta que la CLI siguió denegando).
fn foreign_notice(id: &str, b: &Blocked) -> Value {
    let text = match b.item["providerTool"].as_str().or_else(|| b.item["tool"].as_str()) {
        Some(tool) => format!("Antigravity bloqueó «{tool}» por su propia política, no por el perfil de permisos de Duovra. Revisa la configuración de Antigravity CLI o pide otra forma de hacerlo."),
        None => format!("Antigravity CLI denegó una operación que necesitaba aprobación. Revisa el perfil de permisos de Google en Ajustes. Detalle: {}", b.detail),
    };
    notice(id, text)
}

/// Clave de una puerta aprobada «en esta sesión»: nunca cruza conversación, cuenta, perfil ni permisos.
fn grant_key(run: &Run, session: &str, gate: Gate, mode: &str) -> String {
    Studio::session_grant_key(run, session, &format!("google:{}", gate.id()), &Value::Null, mode, &Value::Null)
}

/// Separa lo que Duovra puede volver a permitir (puertas que cerró su perfil) de lo que no.
/// Las líneas de stderr solo cuentan si el stream no explicó ninguna denegación.
pub fn classify_blocked(blocked: Vec<Blocked>, stderr: &[String], closed: &[Gate]) -> (Vec<(Gate, Vec<Blocked>)>, Vec<Blocked>) {
    let mut blocked = blocked;
    if blocked.is_empty() {
        blocked = stderr.iter().map(|line| Blocked { gate: gate_in_text(line), item: Value::Null, detail: line.clone() }).collect();
    }
    let mut requests: Vec<(Gate, Vec<Blocked>)> = Vec::new();
    let mut foreign = Vec::new();
    for b in blocked {
        match b.gate.filter(|g| closed.contains(g)) {
            Some(gate) => match requests.iter_mut().find(|(g, _)| *g == gate) {
                Some((_, list)) => list.push(b),
                None => requests.push((gate, vec![b])),
            },
            None => foreign.push(b),
        }
    }
    requests.sort_by_key(|(g, _)| *g);
    (requests, foreign)
}

/// Solicitud para el sistema de aprobaciones unificado (mismo contrato que Claude y Codex).
pub fn approval_info(gate: Gate, blocked: &[Blocked], plan_mode: bool, session_option: bool) -> Value {
    let items: Vec<&Value> = blocked.iter().map(|b| &b.item).filter(|i| !i.is_null()).collect();
    let first = items.first().copied().unwrap_or(&Value::Null);
    let commands: Vec<&str> = items.iter().filter_map(|i| i["command"].as_str()).filter(|c| !c.is_empty()).collect();
    let changes: Vec<Value> = items.iter().filter_map(|i| i["changes"].as_array()).flatten().cloned().collect();
    let details: Vec<&str> = blocked.iter().map(|b| b.detail.as_str()).filter(|d| !d.is_empty()).collect();
    let input = match gate {
        Gate::Command | Gate::Write if !commands.is_empty() || !changes.is_empty() => Value::Null,
        _ if !first.is_null() => first["input"].clone(),
        _ => json!({ "detail": details }),
    };
    json!({
        "agent": "google",
        "kind": match gate { Gate::Command => "command", Gate::Write => "file_change", Gate::Workspace => "permissions", _ => "tool" },
        "tool": first["providerTool"].as_str().or_else(|| first["tool"].as_str()).unwrap_or(gate.id()),
        "itemId": first["id"],
        "command": if commands.is_empty() { Value::Null } else { json!(commands.join("\n")) },
        "changes": if changes.is_empty() { Value::Null } else { json!(changes) },
        "input": input,
        "reason": gate.reason(),
        "options": if session_option { json!(["accept", "acceptForSession", "decline"]) } else { json!(["accept", "decline"]) },
        "planMode": plan_mode,
    })
}

enum Asked {
    Answered { granted: Vec<Gate>, declined: Vec<Gate> },
    Cancelled,
}

/// Pide al usuario, por puerta, permiso para lo bloqueado y espera sus respuestas sin plazo: el
/// turno sigue abierto (y cancelable) mientras haya una solicitud pendiente.
async fn ask_permissions(studio: &Arc<Studio>, run: &Arc<Run>, requests: &[(Gate, Vec<Blocked>)], mode: &str, sid: &str) -> Asked {
    let mut granted = Vec::new();
    let mut declined = Vec::new();
    let mut waiting = Vec::new();
    for (gate, blocked) in requests {
        let key = grant_key(run, sid, *gate, mode);
        if studio.session_granted(&key) {
            granted.push(*gate);
            continue;
        }
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        let pending = super::PendingApproval::Google { run_id: run.id.clone(), reply: tx, grant: Some(key) };
        if !studio.request_approval(run, pending, approval_info(*gate, blocked, run.plan_mode, true)) {
            return Asked::Cancelled;
        }
        waiting.push((*gate, rx));
    }
    for (gate, mut rx) in waiting {
        match rx.recv().await.as_deref() {
            Some("accept" | "acceptForSession") => granted.push(gate),
            Some("decline") => declined.push(gate),
            _ => return Asked::Cancelled,
        }
    }
    if run.cancel_requested.load(Ordering::SeqCst) {
        return Asked::Cancelled;
    }
    Asked::Answered { granted, declined }
}

/// Petición con la que continúa la conversación nativa tras conceder permisos.
pub fn continuation_prompt(granted: &[Gate]) -> String {
    let list = granted.iter().map(|g| g.prompt_action()).collect::<Vec<_>>().join(", ");
    format!("The user approved, from Duovra, the operations that the previous permission policy blocked ({list}). \
The policy now allows them for this task. Retry only the blocked operations that are still needed and continue the task where you left off.")
}

struct PassCtx<'a> {
    exe: &'a Path,
    cwd: &'a Path,
    model: &'a str,
    settings: String,
    cli_mode: Option<&'static str>,
    session: Option<&'a str>,
    prompt: &'a str,
    pass: usize,
    /// Consumo de las pasadas anteriores del mismo turno.
    carry: Value,
    /// Huella previa del worktree para refrescar diffs reales tras escrituras/ediciones.
    pre_fingerprints: Option<Arc<HashMap<String, String>>>,
}

struct PassOutcome {
    got_result: bool,
    stalled: bool,
    blocked: Vec<Blocked>,
    stderr_tail: String,
    stderr_denials: Vec<String>,
}

/// Una ejecución de `agy` dentro del turno. `None` si el turno se canceló antes de empezar.
async fn run_pass(studio: &Arc<Studio>, run: &Arc<Run>, ctx: &PassCtx<'_>) -> Result<Option<PassOutcome>> {
    let mut cmd = hidden_command(ctx.exe);
    cmd.args(["--model", cli_value("el modelo", ctx.model)?, "--settings", &ctx.settings, "--disable-slash-commands",
        "--input-format", "stream-json", "--output-format", "stream-json"]);
    if let Some(m) = ctx.cli_mode {
        cmd.args(["--mode", m]);
    }
    if let Some(sid) = ctx.session {
        cmd.args(["--conversation", cli_value("la conversación", sid)?]);
    }
    cmd.current_dir(ctx.cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if run.cancel_requested.load(Ordering::SeqCst) {
        return Ok(None);
    }
    let mut child = crate::process_tree::spawn(&mut cmd).with_context(|| format!("No se pudo iniciar {}", ctx.exe.display()))?;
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
            return Ok(None);
        }
        *control = Control::Google { kill: Some(kill_tx) };
    }

    // stderr: cola para el diagnóstico y, aparte, las denegaciones (que en headless solo avisan aquí).
    let stderr_lines = Arc::new(parking_lot::Mutex::new((Vec::<String>::new(), Vec::<String>::new())));
    let stderr_task = {
        let lines_out = stderr_lines.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                let mut v = lines_out.lock();
                if denial_text(&l) && v.1.len() < 10 { v.1.push(l.trim().to_owned()); }
                v.0.push(l);
                if v.0.len() > 30 { v.0.remove(0); }
            }
        })
    };

    let line = json!({ "event": "user", "message": { "content": ctx.prompt } }).to_string();
    stdin.write_all(line.as_bytes()).await.context("No se pudo escribir en Antigravity CLI")?;
    stdin.write_all(b"\n").await?;
    stdin.flush().await?;
    if ctx.pass == 0 {
        studio.context_chosen(run, ctx.session.is_some());
        studio.context_sent(run);
    }

    // stdin se cierra tras el `result`: con stream-json, `agy` espera otro mensaje hasta entonces.
    let (close_tx, close_rx) = oneshot::channel::<()>();
    tauri::async_runtime::spawn(async move {
        let _ = close_rx.await;
        let _ = stdin.shutdown().await;
    });
    let reader = {
        let studio = studio.clone();
        let run = run.clone();
        let cwd = ctx.cwd.to_path_buf();
        let pre = ctx.pre_fingerprints.clone();
        let (pass, carry) = (ctx.pass, ctx.carry.clone());
        tauri::async_runtime::spawn(async move {
            let mut parser = StreamParser::for_pass(pass);
            let mut close = Some(close_tx);
            let mut stalled = false;
            let mut lines = super::protocol::Lines::new(stdout);
            loop {
                // Solo con una espera de aprobación en curso se vigila el silencio: el modelo puede
                // pensar mucho rato, pero nadie responderá a esa espera en headless.
                let next = if parser.waiting() {
                    match tokio::time::timeout(WAIT_STALL, lines.next_line()).await {
                        Ok(next) => next,
                        Err(_) => {
                            if let Some(item) = parser.stall() { apply(&studio, &run, Effect::Item(item), parser.prefix(), &carry); }
                            stalled = true;
                            if let Control::Google { kill } = &mut *run.control.lock() {
                                if let Some(k) = kill.take() { let _ = k.send(()); }
                            }
                            break;
                        }
                    }
                } else {
                    lines.next_line().await
                };
                let Ok(Some(line)) = next else { break };
                if run.is_finished() { break; }
                let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                for effect in parser.parse(&msg) {
                    let trigger_diff = run.bot.is_none()
                        && matches!(&effect, Effect::Item(item)
                            if item["status"] == "completed"
                                && matches!(item["kind"].as_str(), Some("file_change" | "command")));
                    apply(&studio, &run, effect, parser.prefix(), &carry);
                    if trigger_diff {
                        let s = studio.clone();
                        let r = run.clone();
                        let c = cwd.clone();
                        let p = pre.clone();
                        tauri::async_runtime::spawn(async move {
                            emit_worktree_diff(&s, &r, &c, p.as_deref()).await;
                        });
                    }
                }
                if parser.got_result {
                    if let Some(tx) = close.take() { let _ = tx.send(()); }
                }
            }
            (parser.got_result, stalled, std::mem::take(&mut parser.blocked))
        })
    };

    tokio::select! {
        _ = child.wait() => {}
        _ = kill_rx => { let _ = child.kill().await; }
    }
    let mut reader = reader;
    let (got_result, stalled, blocked) = match tokio::time::timeout(Duration::from_secs(5), &mut reader).await {
        Ok(result) => result.unwrap_or((false, false, Vec::new())),
        Err(_) => { reader.abort(); (false, false, Vec::new()) }
    };
    // El proceso ya terminó: stderr se vacía enseguida (un nieto que lo herede no puede bloquear el turno).
    let _ = tokio::time::timeout(Duration::from_secs(2), stderr_task).await;
    *run.control.lock() = Control::None;
    let (tail, denials) = std::mem::take(&mut *stderr_lines.lock());
    Ok(Some(PassOutcome { got_result, stalled, blocked, stderr_tail: tail.join("\n"), stderr_denials: denials }))
}

/// Suma a `usage` lo que gastaron las pasadas anteriores del turno. Cada pasada trae ya solo lo suyo: la
/// línea base de una reanudación incluye el acumulado de la pasada previa.
pub fn accumulate_usage(carry: &Value, usage: &mut Value) {
    if !carry.is_object() || !usage.is_object() {
        return;
    }
    add_counters(usage, carry);
    let duration = counter(carry, "durationMs").zip(counter(usage, "durationMs")).and_then(|(a, b)| a.checked_add(b));
    usage["durationMs"] = json!(duration);
}

/// Lectura en vivo de una reanudación: solo mueve la ocupación. Los contadores siguen siendo los de las
/// pasadas terminadas, que se conservan si el turno se corta.
fn live_over_carry(carry: &Value, live: &Value) -> Value {
    let mut usage = carry.clone();
    for key in ["contextTokens", "contextWindow", "sessionId"] {
        if !live[key].is_null() {
            usage[key] = live[key].clone();
        }
    }
    usage
}

fn apply(studio: &Arc<Studio>, run: &Arc<Run>, effect: Effect, prefix: &str, carry: &Value) {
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
                studio.set_usage(run, if carry.is_object() { live_over_carry(carry, &usage) } else { usage });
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
            let earlier = session.as_deref().and_then(|sid| studio.db.google_session_metrics(&run.message_id, sid).ok()).unwrap_or_default();
            let baseline = SessionBaseline::fold(earlier.iter().chain([carry]), session.as_deref());
            let mut usage = usage_metrics_for_with_baseline(&result, session.as_deref(), Some(&model), None, &baseline);
            let ctx = usage["contextTokens"].clone();
            // Un `result` sin tokens no borra lo que ya se vio en vivo ni lo de las pasadas anteriores.
            if has_counters(&usage) || !run.state.lock().usage.is_object() {
                accumulate_usage(carry, &mut usage);
                studio.set_usage(run, usage);
            }
            if !ctx.is_null() {
                studio.update_insights(run, json!({ "lastInputTokens": ctx }));
            }
            let ok = result["status"] == "SUCCESS";
            let has_response_text = result["response"].as_str().is_some_and(|t| !t.trim().is_empty());
            let has_items = !run.state.lock().items.is_empty();
            if ok && (super::insights::number(&result["num_turns"]).is_some_and(|n| n > 0) || has_response_text || has_items) {
                studio.context_confirmed(run);
            }
            // Reconciliación limpia del texto final: si hubo streaming parcial en esta pasada y `result.response`
            // aporta un fragmento final que no llegó por `step_update`, se actualiza el mismo bloque por ID estable
            // (sin duplicar ni perder la cola). Solo si no hubo texto en esta pasada se crea `{prefix}result`.
            let last_streamed_text = {
                let st = run.state.lock();
                st.items.iter().rev().find(|i| {
                    i["kind"] == "text"
                        && i["id"].as_str().is_some_and(|id| id.starts_with(prefix))
                        && i["text"].as_str().is_some_and(|t| !t.trim().is_empty())
                }).and_then(|i| Some((i["id"].as_str()?.to_owned(), i["text"].as_str()?.to_owned())))
            };
            if ok {
                if let Some(text) = result["response"].as_str().filter(|t| !t.trim().is_empty()) {
                    match last_streamed_text {
                        None => {
                            studio.item(run, json!({ "id": format!("{prefix}result"), "kind": "text", "status": "completed", "text": text }));
                        }
                        Some((id, streamed)) if text.starts_with(&streamed) && text.len() > streamed.len() => {
                            studio.item(run, json!({ "id": id, "kind": "text", "status": "completed", "text": text }));
                        }
                        Some(_) => {}
                    }
                }
            }
            if !ok && !run.cancel_requested.load(Ordering::SeqCst) {
                let text = str_field(&result, &["error", "response"]).unwrap_or_default();
                if super::is_quota_error_text(text) {
                    studio.note_quota_exhausted(run);
                }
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

/// Hay un turno de Google en curso (Chat o Bots): el refresco automático se pospone para no competir con él.
fn google_turn_active(studio: &Studio) -> bool {
    studio.has_active_run_for("google")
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
        // En `agy`, `input_tokens` son frescos incluso cuando `input_tokens >= cache_read_tokens`.
        let inc = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"agent_response","text_delta":"Avance","usage":{"input_tokens":30000,"cache_read_tokens":12000,"output_tokens":310,"total_tokens":42310}}}"#));
        let Effect::Usage(raw) = inc.iter().find(|e| matches!(e, Effect::Usage(_))).unwrap() else { panic!() };
        let live = live_usage_metrics(raw, Some("g1"), Some("gemini-4-neon-high"), None).unwrap();
        assert_eq!(live["contextTokens"], 42000);
        assert_eq!(live["contextWindow"], 1_000_000);
        assert_eq!(live["freshInputTokens"], 30000);
        assert_eq!(live["cachedInputTokens"], 12000);
        assert_eq!(live["outputTokens"], 310);
        assert_eq!(live["partial"], true);

        let res = p.parse(&line(r#"{"event":"result","result":{"conversation_id":"g1","status":"SUCCESS","duration_seconds":1.5,"num_turns":1,"usage":{"input_tokens":40000,"cache_read_tokens":10000,"output_tokens":400,"thinking_tokens":80,"total_tokens":50400}}}"#));
        let Effect::Result(r) = &res[0] else { panic!() };
        let final_m = usage_metrics_for(r, Some("g1"), Some("gemini-4-neon-high"), None);
        assert_eq!(final_m["contextTokens"], 50000);
        assert_eq!(final_m["contextWindow"], 1_000_000);
        assert_eq!(final_m["freshInputTokens"], 40000);
        assert_eq!(final_m["cachedInputTokens"], 10000);
        assert_eq!(final_m["inputTokens"], 50000);
        assert_eq!(final_m["sessionTotal"]["inputTokens"], 50000);
        assert_eq!(final_m["partial"], false);
        assert_eq!(model_context_window("claude-sonnet-5-5-high"), Some(1_000_000));
        assert_eq!(model_context_window("claude-haiku-5-5-medium"), Some(1_000_000));
        assert_eq!(model_context_window("claude-haiku-4-5-medium"), Some(200_000));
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
        // API de Gemini (`usageMetadata`): la caché va incluida en `promptTokenCount`.
        let u = json!({"promptTokenCount":50000,"cachedContentTokenCount":50,"candidatesTokenCount":400,"thoughtsTokenCount":80,"totalTokenCount":50480});
        let m = build_usage_metrics(&u, None, Some("gemini-4-neon"), None, None, Value::Null, true);
        assert_eq!(m["contextTokens"], 50_000);
        assert_eq!(m["freshInputTokens"], 49_950);
        // Caché aparte en `agy` (`input_tokens` frescos), tanto con `input_tokens < cache_read` como con `input_tokens >= cache_read`
        // e incluso si `total_tokens` omite la caché o falta.
        let add = json!({"input_tokens":2000,"cache_read_tokens":30000,"output_tokens":100,"total_tokens":32100});
        assert_eq!(build_usage_metrics(&add, None, None, None, None, Value::Null, true)["contextTokens"], 32_000);
        let agy_big_fresh = json!({"input_tokens":12000,"cache_read_tokens":8000,"output_tokens":150,"total_tokens":12150});
        let m_agy = build_usage_metrics(&agy_big_fresh, Some("g"), Some("gemini-4-neon"), None, None, Value::Null, false);
        assert_eq!(m_agy["freshInputTokens"], 12_000);
        assert_eq!(m_agy["cachedInputTokens"], 8_000);
        assert_eq!(m_agy["inputTokens"], 20_000);
        assert_eq!(m_agy["totalTokens"], 20_150);
        assert!(cache_is_additive(false, Some(10), 500, 0, Some(1), None, None), "entrada menor que la caché: va aparte");
        assert!(cache_is_additive(true, Some(12_000), 8_000, 0, Some(150), None, Some(12_150)), "agy nunca resta cache_read de input_tokens");
        assert!(!cache_is_additive(true, Some(500), 0, 0, Some(1), None, Some(501)));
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

        // Incluso si la CLI reporta `num_turns: 1` tras múltiples pasos de herramientas con caché alta,
        // el resultado final conserva la última petición individual y no el acumulado del turno.
        let mut p2 = StreamParser::default();
        let _ = p2.parse(&line(r#"{"event":"init","conversation_id":"g3b","init":{"model":"claude-haiku-5-5-medium"}}"#));
        let _ = p2.parse(&line(r#"{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"tool","tool_info":{"tool_name":"read_file","tool_input":{"file_path":"a"},"usage":{"input_tokens":5000,"cache_read_tokens":45000,"output_tokens":20,"total_tokens":50020}}}}"#));
        let _ = p2.parse(&line(r#"{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"agent_response","text_delta":"listo","usage":{"input_tokens":4000,"cache_read_tokens":58000,"output_tokens":40,"total_tokens":62040}}}"#));
        let fx2 = p2.parse(&line(r#"{"event":"result","result":{"conversation_id":"g3b","status":"SUCCESS","num_turns":1,"usage":{"input_tokens":126000,"cache_read_tokens":5300000,"output_tokens":240,"total_tokens":5426240}}}"#));
        let Effect::Result(r2) = &fx2[0] else { panic!() };
        let m2 = usage_metrics_for(r2, Some("g3b"), Some("claude-haiku-5-5-medium"), None);
        assert_eq!(m2["contextTokens"], 62_000);
        assert_eq!(m2["contextWindow"], 1_000_000);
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

    // ---------- 1.0.30 · Permisos de Google en el sistema de aprobaciones ----------

    fn deny_step(index: i64, tool: &str, input: &str, message: &str) -> Value {
        line(&format!(r#"{{"event":"step_update","step_update":{{"step_index":{index},"state":"ERROR","step_type":"tool","tool_info":{{"tool_name":"{tool}","tool_input":{input},"error":{{"type":"TOOL_ERROR","message":"{message}"}}}}}}}}"#))
    }

    #[test]
    fn politica_con_puertas_abiertas_y_modo_que_las_aprueba() {
        let deny = |mode: &str, ro: bool, open: &[Gate]| -> Value {
            serde_json::from_str::<Value>(&session_settings_with(mode, ro, open)).unwrap()
        };
        // Sin puertas abiertas, idéntico a la política verificada en la Fase 2B.
        assert_eq!(session_settings_with("acceptEdits", false, &[]), session_settings("acceptEdits", false));
        assert_eq!(deny("acceptEdits", false, &[])["allowNonWorkspaceAccess"], false);
        // Abrir comandos quita solo su regla; MCP sigue denegado y el modo pasa a aprobar.
        let cmd = deny("acceptEdits", false, &[Gate::Command]);
        assert_eq!(cmd["permissions"]["deny"], json!(["mcp(*)"]));
        assert_eq!(cli_mode_with("acceptEdits", false, &[Gate::Command]), Some("auto"));
        // Solo lectura + escritura: acepta ediciones, pero comandos, MCP y URL siguen cerrados.
        let write = deny("readOnly", false, &[Gate::Write]);
        assert_eq!(write["permissions"]["deny"], json!(["command(*)", "mcp(*)", "read_url(*)"]));
        assert_eq!(cli_mode_with("readOnly", false, &[Gate::Write]), Some("accept-edits"));
        assert_eq!(cli_mode_with("readOnly", false, &[]), None);
        // Fuera del proyecto: solo con esa puerta abierta.
        let ws = deny("auto", false, &[Gate::Workspace]);
        assert_eq!(ws["allowNonWorkspaceAccess"], true);
        assert_eq!(ws["permissions"]["deny"], json!([]));
        assert_eq!(profile_gates("auto", false), vec![Gate::Workspace]);
        assert_eq!(profile_gates("auto", true), Gate::ALL.to_vec());
    }

    #[test]
    fn cada_denegacion_se_clasifica_en_su_puerta() {
        let mut p = StreamParser::default();
        p.parse(&deny_step(1, "run_command", r#"{"command_line":"npm test"}"#, "command(*) denied by permission rule"));
        p.parse(&deny_step(2, "write_to_file", r#"{"file_path":"a.txt","content":"x"}"#, "write_file(*) denied by permission rule"));
        p.parse(&deny_step(3, "mcp_github_create_issue", r#"{"title":"t"}"#, "mcp(*) denied by permission rule"));
        p.parse(&deny_step(4, "read_url_content", r#"{"url":"https://example.com"}"#, "read_url(*) denied by permission rule"));
        p.parse(&deny_step(5, "view_file", r#"{"file_path":"/etc/hosts"}"#, "Access outside the workspace is not allowed"));
        p.parse(&deny_step(6, "browser_click", r#"{}"#, "Permission denied by administrator policy"));
        // El mismo paso repetido no duplica la solicitud.
        p.parse(&deny_step(1, "run_command", r#"{"command_line":"npm test"}"#, "command(*) denied by permission rule"));
        let gates: Vec<Option<Gate>> = p.blocked.iter().map(|b| b.gate).collect();
        assert_eq!(gates, vec![Some(Gate::Command), Some(Gate::Write), Some(Gate::Mcp), Some(Gate::Web), Some(Gate::Workspace), None]);
        assert_eq!(p.blocked[0].item["command"], "npm test");
        assert_eq!(p.blocked[0].item["status"], "declined");
        // Un fallo normal de herramienta no es una denegación.
        let mut q = StreamParser::default();
        q.parse(&deny_step(1, "run_command", r#"{"command_line":"false"}"#, "exit status 1"));
        assert!(q.blocked.is_empty());
    }

    #[test]
    fn una_espera_de_aprobacion_sin_respuesta_se_corta_como_bloqueo() {
        let mut p = StreamParser::for_pass(2);
        let fx = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":7,"state":"WAITING_FOR_USER_APPROVAL","step_type":"tool","tool_info":{"tool_name":"run_command","tool_input":{"command_line":"rm -rf build"}}}}"#));
        let Effect::Item(item) = &fx[0] else { panic!() };
        assert_eq!(item["id"], "g2-7");
        assert_eq!(item["status"], "running");
        assert!(p.waiting());
        let stalled = p.stall().unwrap();
        assert_eq!(stalled["status"], "declined");
        assert!(stalled["output"].as_str().unwrap().contains("aprobación"));
        assert!(!p.waiting());
        assert_eq!(p.blocked[0].gate, Some(Gate::Command));
        // Si la CLI sale de la espera por sí misma, deja de vigilarse.
        let mut q = StreamParser::default();
        q.parse(&line(r#"{"event":"step_update","step_update":{"step_index":1,"state":"PENDING_REVIEW","step_type":"tool","tool_info":{"tool_name":"run_command","tool_input":{"command_line":"ls"}}}}"#));
        assert!(q.waiting());
        q.parse(&line(r#"{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"tool","tool_info":{"tool_name":"run_command","tool_output":"ok"}}}"#));
        assert!(!q.waiting());
    }

    #[test]
    fn solo_se_pide_permiso_para_lo_que_cerro_el_perfil_de_duovra() {
        let mut p = StreamParser::default();
        p.parse(&deny_step(1, "run_command", r#"{"command_line":"npm test"}"#, "command(*) denied by permission rule"));
        p.parse(&deny_step(2, "run_command", r#"{"command_line":"npm run lint"}"#, "command(*) denied by permission rule"));
        p.parse(&deny_step(3, "write_to_file", r#"{"file_path":"a.txt","content":"x"}"#, "denied by permission rule"));
        // Perfil «acceptEdits»: la escritura no la cerró Duovra, así que la bloqueó la propia CLI.
        let closed = profile_gates("acceptEdits", false);
        let (requests, foreign) = classify_blocked(p.blocked.clone(), &[], &closed);
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, Gate::Command);
        assert_eq!(requests[0].1.len(), 2);
        assert_eq!(foreign.len(), 1);
        let info = approval_info(Gate::Command, &requests[0].1, false, true);
        assert_eq!(info["agent"], "google");
        assert_eq!(info["kind"], "command");
        assert_eq!(info["command"], "npm test\nnpm run lint");
        assert_eq!(info["options"], json!(["accept", "acceptForSession", "decline"]));
        assert!(info["reason"].as_str().unwrap().contains("ejecutar comandos"));
        let notice = foreign_notice("g-policy-0", &foreign[0]);
        assert!(notice["text"].as_str().unwrap().contains("«write_to_file» por su propia política"));
    }

    #[test]
    fn las_denegaciones_silenciosas_de_stderr_tambien_se_piden_o_se_explican() {
        let closed = profile_gates("acceptEdits", false);
        let stderr = vec!["Tool run_command requires approval; denied in non-interactive mode".to_owned(), "Request denied: unknown capability".to_owned()];
        let (requests, foreign) = classify_blocked(Vec::new(), &stderr, &closed);
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, Gate::Command);
        let info = approval_info(Gate::Command, &requests[0].1, false, true);
        assert_eq!(info["input"]["detail"][0], stderr[0]);
        assert_eq!(foreign.len(), 1);
        assert!(foreign_notice("x", &foreign[0])["text"].as_str().unwrap().ends_with("Detalle: Request denied: unknown capability"));
        // Con denegaciones en el stream, stderr no duplica la solicitud.
        let stream = vec![Blocked { gate: Some(Gate::Mcp), item: json!({ "id": "g-1", "tool": "mcp_x" }), detail: "denied".into() }];
        let (requests, _) = classify_blocked(stream, &stderr, &closed);
        assert_eq!(requests.iter().map(|(g, _)| *g).collect::<Vec<_>>(), vec![Gate::Mcp]);
        assert!(denial_text("permission denied") && !denial_text("--mode plan has no effect with --disable-slash-commands"));
    }

    #[test]
    fn contabilidad_delta_por_sesion_y_proteccion_contra_reinicio() {
        let t1 = usage_metrics_for_with_baseline(
            &json!({"conversation_id":"g-delta","status":"SUCCESS","duration_seconds":1.2,"num_turns":1,
                "usage":{"input_tokens":15_000,"cache_read_tokens":0,"output_tokens":200,"thinking_tokens":40,"total_tokens":15_200}}),
            Some("g-delta"), Some("gemini-4-neon-high"), None, &SessionBaseline::default(),
        );
        assert_eq!(t1["inputTokens"], 15_000);
        assert_eq!(t1["freshInputTokens"], 15_000);
        assert_eq!(t1["outputTokens"], 200);
        assert_eq!(t1["turns"], 1);
        assert_eq!(t1["sessionTotal"]["inputTokens"], 15_000);

        // Turno 2 en la misma sesión: `agy` devuelve el acumulado de sesión; Duovra guarda solo el delta.
        let base1 = SessionBaseline::fold([&t1], Some("g-delta"));
        let t2 = usage_metrics_for_with_baseline(
            &json!({"conversation_id":"g-delta","status":"SUCCESS","duration_seconds":1.8,"num_turns":2,
                "usage":{"input_tokens":18_000,"cache_read_tokens":14_000,"output_tokens":500,"thinking_tokens":100,"total_tokens":32_500}}),
            Some("g-delta"), Some("gemini-4-neon-high"), None, &base1,
        );
        assert_eq!(t2["freshInputTokens"], 3_000);
        assert_eq!(t2["cachedInputTokens"], 14_000);
        assert_eq!(t2["inputTokens"], 17_000);
        assert_eq!(t2["outputTokens"], 300);
        assert_eq!(t2["reasoningTokens"], 60);
        assert_eq!(t2["totalTokens"], 17_300);
        assert_eq!(t2["turns"], 1);
        assert!(t2["durationMs"].is_null(), "`duration_seconds` es de toda la sesión: no se atribuye al turno");
        assert_eq!(t2["contextTokens"], 17_000);
        assert!(t2["contextEstimate"].is_null());
        assert_eq!(t2["sessionTotal"]["inputTokens"], 32_000);
        assert_eq!(t2["sessionTotal"]["turns"], 2);

        // Reinicio de sesión (contadores y `turns` decrecen): usa los valores brutos sin underflow.
        let base2 = SessionBaseline::fold([&t1, &t2], Some("g-delta"));
        let reset = usage_metrics_for_with_baseline(
            &json!({"conversation_id":"g-delta","status":"SUCCESS","duration_seconds":0.9,"num_turns":1,
                "usage":{"input_tokens":2_500,"cache_read_tokens":0,"output_tokens":80,"total_tokens":2_580}}),
            Some("g-delta"), Some("gemini-4-neon-high"), None, &base2,
        );
        assert_eq!(reset["inputTokens"], 2_500);
        assert_eq!(reset["freshInputTokens"], 2_500);
        assert_eq!(reset["outputTokens"], 80);
        assert_eq!(reset["turns"], 1);
        assert_eq!(reset["sessionTotal"]["inputTokens"], 2_500);

        // Otra `sessionId` no resta la línea base de la sesión anterior.
        assert_eq!(SessionBaseline::fold([&t2], Some("g-otra")), SessionBaseline::default());
    }

    #[test]
    fn un_turno_sin_acumulado_no_rompe_la_linea_base_de_la_sesion() {
        let result = |status: &str, turns: i64, input: i64, cached: i64, output: i64| json!({"conversation_id":"s","status":status,
            "num_turns":turns,"usage":{"input_tokens":input,"cache_read_tokens":cached,"output_tokens":output,"total_tokens":input + output}});
        let read = |r: &Value, base: &SessionBaseline| usage_metrics_for_with_baseline(r, Some("s"), Some("gemini-4-neon"), None, base);
        let fold = |rows: &[&Value]| SessionBaseline::fold(rows.iter().copied(), Some("s"));
        let t1 = read(&result("SUCCESS", 1, 10_000, 0, 100), &SessionBaseline::default());

        // Turno 2 cancelado: solo queda la última lectura en vivo, que `agy` también acumula.
        let live = live_usage_metrics(&json!({"input_tokens":2_000,"cache_read_tokens":10_000,"output_tokens":50}), Some("s"), None, None).unwrap();
        assert!(is_live_reading(&live));
        let t3 = read(&result("SUCCESS", 3, 13_000, 21_000, 200), &fold(&[&t1, &live]));
        assert_eq!((t3["freshInputTokens"].as_i64(), t3["cachedInputTokens"].as_i64(), t3["outputTokens"].as_i64(), t3["turns"].as_i64()),
            (Some(1_000), Some(11_000), Some(50), Some(1)));

        // Si `agy` no llegó a contar el turno cortado, se resta el último acumulado confirmado.
        let t3 = read(&result("SUCCESS", 2, 11_000, 10_000, 130), &fold(&[&t1, &live]));
        assert_eq!((t3["freshInputTokens"].as_i64(), t3["outputTokens"].as_i64()), (Some(1_000), Some(30)));

        // Un resultado sin tokens conserva la línea base; uno fallido que retrocede no la sustituye.
        let empty = read(&result("ERROR", 0, 0, 0, 0), &fold(&[&t1]));
        assert!(empty["sessionTotal"].is_null());
        let failed = read(&result("ERROR", 1, 400, 0, 5), &fold(&[&t1, &empty]));
        assert_eq!((failed["inputTokens"].as_i64(), failed["sessionTotal"].is_null()), (Some(400), true));
        let t4 = read(&result("SUCCESS", 3, 12_000, 0, 150), &fold(&[&t1, &empty, &failed]));
        assert_eq!((t4["inputTokens"].as_i64(), t4["outputTokens"].as_i64()), (Some(1_600), Some(45)));
        // Un fallo con el acumulado completo sí avanza la línea base.
        let failed = read(&result("ERROR", 2, 11_000, 0, 120), &fold(&[&t1]));
        assert_eq!((failed["inputTokens"].as_i64(), failed["sessionTotal"]["inputTokens"].as_i64()), (Some(1_000), Some(11_000)));
    }

    #[test]
    fn las_estadisticas_de_gemini_cli_llevan_la_cache_dentro_de_la_entrada() {
        let m = build_usage_metrics(&json!({"input_tokens":9_000,"cached":6_000,"output_tokens":100,"total_tokens":9_100}), None, None, None, None, Value::Null, true);
        assert_eq!((m["inputTokens"].as_i64(), m["freshInputTokens"].as_i64(), m["totalTokens"].as_i64()), (Some(9_000), Some(3_000), Some(9_100)));
    }

    #[test]
    fn cada_pasada_conserva_su_cronologia_y_reconcilia_delta_sin_duplicar() {
        let mut p = StreamParser::for_pass(1);
        let fx = p.parse(&line(r#"{"event":"step_update","step_update":{"step_index":0,"state":"ACTIVE","step_type":"agent_response","text_delta":"Hecho"}}"#));
        assert_eq!(fx[0], Effect::Delta { id: "g1-0".into(), kind: "text", text: "Hecho".into() });

        // Turno 2 con permiso a mitad (`pass 0` + `pass 1`) sobre la misma sesión `s1`. `agy` acumula siempre.
        let result = |sid: &str, turns: i64, input: i64, cached: i64, output: i64| json!({"conversation_id":sid,"status":"SUCCESS",
            "duration_seconds":1.2,"num_turns":turns,"usage":{"input_tokens":input,"cache_read_tokens":cached,"output_tokens":output,"total_tokens":input + output}});
        let read = |r: &Value, base: &SessionBaseline| usage_metrics_for_with_baseline(r, r["conversation_id"].as_str(), Some("gemini-4-neon"), None, base);
        let t1 = read(&result("s1", 1, 1_000, 0, 50), &SessionBaseline::default());
        assert_eq!(t1["durationMs"], 1_200);
        let pass0 = read(&result("s1", 2, 1_400, 800, 90), &SessionBaseline::fold([&t1], Some("s1")));
        assert_eq!((pass0["inputTokens"].as_i64(), pass0["outputTokens"].as_i64()), (Some(1_200), Some(40)));

        let mut pass1 = read(&result("s1", 3, 1_700, 2_000, 160), &SessionBaseline::fold([&t1, &pass0], Some("s1")));
        accumulate_usage(&pass0, &mut pass1);
        // Turno completo = acumulado final menos el del turno 1.
        assert_eq!(pass1["freshInputTokens"], 700);
        assert_eq!(pass1["cachedInputTokens"], 2_000);
        assert_eq!(pass1["inputTokens"], 2_700);
        assert_eq!(pass1["outputTokens"], 110);
        assert_eq!(pass1["totalTokens"], 2_810);
        assert_eq!(pass1["turns"], 2);
        assert!(pass1["durationMs"].is_null());
        assert_eq!(pass1["sessionTotal"]["inputTokens"], 3_700);

        // Reinicio a mitad de turno en la misma sesión: la segunda pasada cuenta entera y la primera no se pierde.
        let mut restarted = read(&result("s1", 1, 300, 0, 10), &SessionBaseline::fold([&t1, &pass0], Some("s1")));
        accumulate_usage(&pass0, &mut restarted);
        assert_eq!((restarted["inputTokens"].as_i64(), restarted["sessionTotal"]["inputTokens"].as_i64()), (Some(1_500), Some(300)));

        // Si una reanudación abriese otra sesión disjunta, suma ambas pasadas sin perder tokens.
        let mut disjoint = read(&result("s2", 1, 500, 0, 20), &SessionBaseline::fold([&t1, &pass0], Some("s2")));
        accumulate_usage(&pass0, &mut disjoint);
        assert_eq!(disjoint["inputTokens"], 1_700);
        assert_eq!(disjoint["outputTokens"], 60);
        assert_eq!(disjoint["contextTokens"], 500);
        assert_eq!(disjoint["sessionTotal"]["inputTokens"], 500);
        assert!(continuation_prompt(&[Gate::Command, Gate::Web]).contains("running shell commands, reading URLs"));
    }

    #[test]
    fn normaliza_write_file_edit_file_con_claves_agy_y_modo_manual() {
        let w = normalize_tool("g-w", "write_file", &json!({
            "Path": "file:///C:/repo/src/nuevo.ts",
            "Content": "export const ok = true;\n",
            "Overwrite": false
        }));
        assert_eq!(w["kind"], "file_change");
        assert_eq!(w["changes"][0]["path"], "C:/repo/src/nuevo.ts");
        assert_eq!(w["changes"][0]["kind"], "add");
        assert_eq!(w["changes"][0]["newText"], "export const ok = true;\n");

        let e = normalize_tool("g-e", "edit_file", &json!({
            "Path": "src/App.tsx",
            "Edits": [{ "Target": "antes", "Replacement": "despues" }]
        }));
        assert_eq!(e["kind"], "file_change");
        assert_eq!(e["changes"][0]["oldText"], "antes");
        assert_eq!(e["changes"][0]["newText"], "despues");

        let d = normalize_tool("g-d", "delete_file", &json!({ "Path": "src/viejo.ts" }));
        assert_eq!(d["kind"], "file_change");
        assert_eq!(d["changes"][0]["kind"], "delete");

        assert_eq!(profile_gates("ask", false), vec![Gate::Write, Gate::Command, Gate::Mcp, Gate::Workspace]);
    }

    #[test]
    fn integracion_de_bots_en_google_mapea_modos_capacidades_carpetas_y_lider() {
        let make = |level: &str, deny_commands: bool, allow_files: bool, read_dirs: Vec<String>, write_dirs: Vec<String>, assistant: Option<String>| crate::bots::Launch {
            bot_id: "b1".into(),
            revision: 1,
            permission_level: level.into(),
            work_dir: "C:/bots/b1/work".into(),
            protected_paths: vec![],
            deny_commands,
            allow_files,
            is_team_turn: false,
            max_turns: None,
            write_dirs,
            read_dirs,
            profile: String::new(),
            reminder: String::new(),
            context_from_seq: 0,
            assistant,
        };
        // 1) Mapeo ask / workspace / autonomous y Líder readOnly.
        let ask = make(crate::bots::policy::ASK, false, true, vec![], vec![], None);
        assert_eq!(bot_mode(&ask), "ask");
        assert_eq!(cli_mode_for(bot_mode(&ask), false, &[], Some(&ask)), None);

        let ws = make(crate::bots::policy::WORKSPACE, false, true, vec![], vec!["C:/repo".into()], None);
        assert_eq!(bot_mode(&ws), "acceptEdits");
        assert_eq!(cli_mode_for(bot_mode(&ws), false, &[], Some(&ws)), Some("accept-edits"));
        let ws_cfg: Value = serde_json::from_str(&session_settings_for("acceptEdits", false, &[], Some(&ws))).unwrap();
        assert_eq!(ws_cfg["allowNonWorkspaceAccess"], true, "carpetas conectadas habilitan acceso fuera del cwd");
        assert_eq!(ws_cfg["permissions"]["deny"], json!(["command(*)", "mcp(*)"]));
        assert_eq!(askable_gates("acceptEdits", false, &[], Some(&ws)), vec![Gate::Command, Gate::Mcp]);

        // Una carpeta de solo lectura no se vuelve escribible sin preguntar.
        let access = |mode: &str, open: &[Gate], bot: &crate::bots::Launch| bot_allow_non_workspace(mode, false, open, Some(bot));
        let mixed = make(crate::bots::policy::WORKSPACE, false, true, vec!["C:/docs".into()], vec!["C:/repo".into()], None);
        assert!(!access("acceptEdits", &[], &mixed));
        assert_eq!(askable_gates("acceptEdits", false, &[], Some(&mixed)), vec![Gate::Command, Gate::Mcp, Gate::Workspace]);
        assert!(access("acceptEdits", &[Gate::Workspace], &mixed), "el usuario puede abrirla");
        let reader = make(crate::bots::policy::ASK, false, true, vec!["C:/docs".into()], vec![], None);
        assert!(access("ask", &[], &reader), "leer no necesita permiso: escribir sigue cerrado");
        assert!(!access("ask", &[Gate::Write], &reader));

        // 2) Autónomo con `deny_commands = true`: bloquea `command(*)` y no ofrece abrirlo.
        let auto_no_cmd = make(crate::bots::policy::AUTONOMOUS, true, true, vec![], vec!["C:/repo".into()], None);
        assert_eq!(bot_mode(&auto_no_cmd), "auto");
        let auto_cfg: Value = serde_json::from_str(&session_settings_for("auto", false, &[Gate::Command], Some(&auto_no_cmd))).unwrap();
        assert_eq!(auto_cfg["permissions"]["deny"], json!(["command(*)"]));
        assert_eq!(auto_cfg["allowNonWorkspaceAccess"], true);
        assert!(askable_gates("auto", false, &[], Some(&auto_no_cmd)).is_empty());

        // 3) `!allow_files`: cierra escritura y acceso fuera del espacio de trabajo y no pasa `accept-edits`.
        let no_files = make(crate::bots::policy::WORKSPACE, false, false, vec!["C:/docs".into()], vec![], None);
        let nf_cfg: Value = serde_json::from_str(&session_settings_for("acceptEdits", false, &[], Some(&no_files))).unwrap();
        assert_eq!(nf_cfg["allowNonWorkspaceAccess"], false);
        assert!(nf_cfg["permissions"]["deny"].as_array().unwrap().contains(&json!("write_file(*)")));
        assert_eq!(cli_mode_for("acceptEdits", false, &[], Some(&no_files)), None);
        assert!(!askable_gates("acceptEdits", false, &[], Some(&no_files)).contains(&Gate::Write));

        // 4) Líder: siempre `readOnly`, nunca pide permisos, `allowNonWorkspaceAccess` solo si tiene `read_dirs`.
        let leader_ro = make(crate::bots::policy::ASK, true, false, vec!["C:/run_dir".into()], vec![], Some("leader".into()));
        assert_eq!(bot_mode(&leader_ro), "readOnly");
        assert_eq!(cli_mode_for("readOnly", true, &[Gate::Write], Some(&leader_ro)), None);
        let lr_cfg: Value = serde_json::from_str(&session_settings_for("readOnly", true, &[], Some(&leader_ro))).unwrap();
        assert_eq!(lr_cfg["permissions"]["deny"], json!(["write_file(*)", "command(*)", "mcp(*)", "read_url(*)"]));
        assert_eq!(lr_cfg["allowNonWorkspaceAccess"], true);
        assert!(askable_gates("readOnly", true, &[], Some(&leader_ro)).is_empty());

        let leader_no_dirs = make(crate::bots::policy::ASK, true, false, vec![], vec![], Some("leader".into()));
        let lnd_cfg: Value = serde_json::from_str(&session_settings_for("readOnly", true, &[], Some(&leader_no_dirs))).unwrap();
        assert_eq!(lnd_cfg["allowNonWorkspaceAccess"], false);
    }
}
