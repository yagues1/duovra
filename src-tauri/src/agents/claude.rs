//! Adaptador de Claude Code mediante su modo no interactivo documentado (`claude -p`).
//!
//! Se ejecuta la CLI instalada por el usuario, con su propia autenticación y configuración
//! (CLAUDE.md, ajustes, hooks y plugins). La aplicación nunca lee ni reutiliza tokens: solo
//! lanza el ejecutable oficial con `--input-format stream-json --output-format stream-json`
//! y `--permission-prompts host --permission-prompt-tool stdio`, de modo que las solicitudes de
//! permiso llegan a la interfaz como `control_request` (`can_use_tool`) y el usuario decide.
//!
//! Cada envío es un proceso: el primero crea la sesión y los siguientes la reanudan con
//! `--resume <session_id>`.

use anyhow::{anyhow, Context, Result};
use base64::Engine;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

use super::{Control, PendingApproval, Run, RunJob, RunState, Studio};
use super::insights::{self, ClaudeUsage};
use crate::util::{cli_value, hidden_command, new_id};

const CLOSE: &str = "\u{0}__close__";
const TOOL_REVIEW: &str = "duovra-tool-review";
/// Espera tras acabar la última tarea en segundo plano: si la CLI no reanuda el turno, se cierra.
const RESUME_GRACE: Duration = Duration::from_secs(30);

fn claude_home(config_dir: Option<&str>) -> Option<PathBuf> {
    config_dir.map(PathBuf::from).or_else(|| dirs::home_dir().map(|h| h.join(".claude")))
}

/// Carpeta de sesiones de Claude Code de una cuenta (`<config>/projects`).
pub fn projects_dir(config_dir: Option<&str>) -> Option<PathBuf> {
    claude_home(config_dir).map(|h| h.join("projects"))
}

/// Identificador seguro para construir una ruta o buscar un elemento (UUID: hexadecimal y guiones).
pub fn valid_session_id(id: &str) -> bool {
    (8..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// Archivo de una sesión (`projects/<carpeta>/<sesión>.jsonl`). Solo se buscan transcripciones.
pub fn session_file(config_dir: Option<&str>, session_id: &str) -> Option<PathBuf> {
    if !valid_session_id(session_id) {
        return None;
    }
    let file = format!("{session_id}.jsonl");
    std::fs::read_dir(projects_dir(config_dir)?).ok()?
        .flatten().map(|e| e.path().join(&file)).find(|p| p.is_file())
}

/// Comprueba si la sesión sigue en disco antes de intentar reanudarla.
pub fn session_exists(config_dir: Option<&str>, session_id: &str) -> bool {
    session_file(config_dir, session_id).is_some()
}

/// La transcripción contiene el elemento desde el que se quiere bifurcar (`--resume-session-at`).
fn session_has_entry(config_dir: Option<&str>, session_id: &str, uuid: &str) -> bool {
    if !valid_session_id(uuid) {
        return false;
    }
    let needle = format!("\"uuid\":\"{uuid}\"");
    session_file(config_dir, session_id)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .is_some_and(|text| text.contains(&needle))
}

/// Bloque de imagen para Claude (DUO-AUD-0055). Comprueba que es un archivo regular dentro del
/// límite antes de leerlo y lee como mucho el límite más un byte. Un fallo se comunica: una imagen
/// registrada como adjunta nunca se omite en silencio.
fn image_block(path: &Path) -> Result<Value> {
    use std::io::Read;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let media = match path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        _ => return Err(anyhow!("La imagen «{name}» no tiene un formato admitido por Claude Code.")),
    };
    let unreadable = || anyhow!("No se pudo leer la imagen adjunta «{name}». Comprueba que sigue disponible y vuelve a enviarla.");
    let meta = std::fs::metadata(path).map_err(|_| unreadable())?;
    if !meta.is_file() {
        return Err(unreadable());
    }
    let too_large = || anyhow!("La imagen «{name}» supera el tamaño que admite Claude Code (5 MB).");
    if meta.len() > super::CLAUDE_IMAGE_MAX {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path).map_err(|_| unreadable())?
        .take(super::CLAUDE_IMAGE_MAX + 1).read_to_end(&mut bytes).map_err(|_| unreadable())?;
    if bytes.len() as u64 > super::CLAUDE_IMAGE_MAX {
        return Err(too_large());
    }
    Ok(json!({
        "type": "image",
        "source": { "type": "base64", "media_type": media, "data": base64::engine::general_purpose::STANDARD.encode(bytes) }
    }))
}

pub async fn execute(studio: Arc<Studio>, job: RunJob) -> Result<()> {
    let run = job.run.clone();
    if run.cancel_requested.load(Ordering::SeqCst) {
        studio.finish(&run.id, "interrupted");
        return Ok(());
    }
    // DUO-AUD-0055: las imágenes se preparan antes de iniciar la CLI; si alguna falla, el turno no
    // se envía (el contexto queda «no enviado») y el error explica qué imagen revisar.
    let images = job.attachments.iter()
        .filter(|a| a["image"] == true)
        .filter_map(|a| a["path"].as_str())
        .map(|p| image_block(Path::new(p)))
        .collect::<Result<Vec<_>>>()?;
    let exe = studio.executable("claude")?;
    let config_dir = &run.config_dir;
    let resumable = job
        .session_id
        .clone()
        .filter(|sid| session_exists(config_dir.as_deref(), sid));
    // Bifurcación nativa (1.0.11, fase 3): `--resume <origen> --fork-session [--resume-session-at <elemento>]`
    // crea una sesión nueva con el historial hasta ese punto; la de origen no se modifica. Solo si la
    // transcripción de origen sigue en disco y contiene el punto exacto.
    let fork = job.fork.clone().filter(|f| {
        session_exists(config_dir.as_deref(), &f.session_id)
            && f.anchor.as_deref().map_or(true, |a| session_has_entry(config_dir.as_deref(), &f.session_id, a))
    });
    let native = resumable.is_some() || fork.is_some();
    let plan = if native { job.resume_plan.as_ref().unwrap_or(&job.fresh_plan) } else { &job.fresh_plan };
    if job.fork.is_some() && fork.is_none() {
        let _ = studio.db.resolve_native_origin(&run.conversation_id, "claude", "rebuilt", None, Some("unavailable"));
        studio.set_context_note(&job.user_message_id, &plan.note);
        studio.item(
            &run,
            json!({ "id": "resume-notice", "kind": "notice", "status": "completed",
                    "text": "La sesión original de Claude Code no está disponible en ese punto. Duovra continúa en una sesión nueva con el contexto compartido: no es una copia exacta." }),
        );
    }
    if job.session_id.is_some() && resumable.is_none() {
        studio.set_context_note(&job.user_message_id, &plan.note);
        studio.item(
            &run,
            json!({ "id": "resume-notice", "kind": "notice", "status": "completed",
                    "text": "La sesión anterior de Claude Code ya no está disponible. Duovra reconstruye una sesión nueva con las instrucciones, la memoria y el historial compartidos: no es la sesión original y no se repite ningún mensaje." }),
        );
    }

    let permission_mode = studio.permission(run.permissions.as_ref().and_then(|p| p.mode.as_ref()), "claude.permissionMode", "manual");
    // Modo Planificar (fase 4): el modo plan nativo de la CLI, no una instrucción en el mensaje. Los
    // permisos elegidos se conservan para cuando el usuario apruebe el plan (ver `interact.rs`).
    let permission_mode = if run.plan_mode { "plan".to_owned() } else { permission_mode };
    let requested_model = run.resolved_request_model.clone().unwrap_or_else(|| run.model.clone());
    let model_arg = plan_mode_model(run.plan_mode, &requested_model,
        super::capabilities::catalog_resolution(&studio, "claude", config_dir.as_deref(), &requested_model).as_deref());
    if run.plan_mode && model_arg == "haiku" {
        studio.item(&run, json!({ "id": "plan-model-notice", "kind": "notice", "status": "completed",
            "text": "No se pudo confirmar el identificador exacto de Haiku. En modo plan, Claude Code sustituye el alias «haiku» por otro modelo: Duovra avisará si ocurre." }));
    }
    let mut cmd = hidden_command(&exe);
    cmd.args([
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-prompts",
        "host",
        // Sin esta opción, `host` no tiene a quién preguntar en modo -p y la CLI deniega sola
        // (comprobado con la 2.1.316). `stdio` es el canal que usa el Agent SDK oficial.
        "--permission-prompt-tool",
        "stdio",
        "--permission-mode",
        cli_value("el modo de permisos", &permission_mode)?,
        "--model",
        cli_value("el modelo", &model_arg)?,
    ]);
    if let Some(effort) = &run.effective_effort {
        cmd.args(["--effort", cli_value("el esfuerzo", effort)?]);
    }
    if let Some(sid) = &resumable {
        cmd.args(["--resume", cli_value("la sesión", sid)?]);
    } else if let Some(f) = &fork {
        cmd.args(["--resume", cli_value("la sesión", &f.session_id)?, "--fork-session"]);
        if let Some(anchor) = &f.anchor {
            cmd.args(["--resume-session-at", cli_value("el punto de bifurcación", anchor)?]);
        }
    }
    // Carpetas adicionales de un bot (el Chat no añade ninguna).
    for dir in run.bot.iter().flat_map(|b| b.write_dirs.iter().chain(&b.read_dirs)) {
        cmd.args(["--add-dir", dir]);
    }
    if let Some(max_turns) = bot_max_turns_arg(run.bot.as_ref()) {
        cmd.args(["--max-turns", &max_turns]);
    }
    // Ajustes de esta sesión (`--settings`): no modifican ~/.claude/settings.json.
    let session_settings = session_settings(studio.setting_bool("claude.thinkingSummaries", true), run.speed.as_deref().map(|speed| speed != "default"));
    let session_settings = bot_session_settings(session_settings, run.bot.as_ref());
    if let Some(settings) = &session_settings {
        cmd.args(["--settings", settings]);
    }
    if let Some(dir) = config_dir {
        cmd.env("CLAUDE_CONFIG_DIR", dir);
    }
    cmd.current_dir(&job.cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = crate::process_tree::spawn(&mut cmd).with_context(|| format!("No se pudo iniciar {}", exe.display()))?;
    studio.analytics_agent(&child);
    let mut stdin = child.stdin.take().ok_or_else(|| anyhow!("Sin stdin"))?;
    let stdout = child.stdout.take().ok_or_else(|| anyhow!("Sin stdout"))?;
    let stderr = child.stderr.take().ok_or_else(|| anyhow!("Sin stderr"))?;

    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let (kill_tx, kill_rx) = oneshot::channel::<()>();
    *run.control.lock() = Control::Claude { stdin: tx.clone(), kill: Some(kill_tx) };

    // Escritor de stdin: una línea JSON por mensaje; CLOSE cierra la entrada y la CLI termina.
    tauri::async_runtime::spawn(async move {
        while let Some(line) = rx.recv().await {
            if line == CLOSE {
                break;
            }
            if stdin.write_all(line.as_bytes()).await.is_err() || stdin.write_all(b"\n").await.is_err() {
                break;
            }
            let _ = stdin.flush().await;
        }
        let _ = stdin.shutdown().await;
    });

    let stderr_tail = Arc::new(parking_lot::Mutex::new(Vec::<String>::new()));
    {
        let tail = stderr_tail.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                let mut v = tail.lock();
                v.push(l);
                if v.len() > 30 {
                    v.remove(0);
                }
            }
        });
    }

    // Comando del proveedor (fase 5): el texto exacto, sin el bloque de contexto delante.
    let prompt = run.raw_prompt.clone().unwrap_or_else(|| plan.prompt.clone());
    let mut content = vec![json!({ "type": "text", "text": prompt })];
    content.extend(images);
    let user = json!({
        "type": "user",
        "session_id": "",
        "message": { "role": "user", "content": content },
        "parent_tool_use_id": null
    });
    let submitted = {
        let _control = run.control.lock();
        if run.cancel_requested.load(Ordering::SeqCst) {
            false
        } else {
            if run.bot.as_ref().is_some_and(|b| b.reviews_every_tool()) {
                let _ = tx.send(tool_review_request().to_string());
            }
            tx.send(user.to_string()).map_err(|_| anyhow!("No se pudo escribir en Claude Code"))?;
            true
        }
    };
    if !submitted {
        let _ = tx.send(CLOSE.to_string());
        let _ = child.kill().await;
        *run.control.lock() = Control::None;
        studio.finish(&run.id, "interrupted");
        return Ok(());
    }

    studio.context_chosen(&run, native);
    studio.context_sent(&run);
    studio.update_insights(&run, json!({
        "continuity": if fork.is_some() { "forkRequested" } else if resumable.is_some() { "resumeRequested" } else { "new" },
    }));
    let mut initial_window = model_context_window(&model_arg);
    if initial_window.is_none() {
        initial_window = studio.db.previous_metrics(&run.message_id, "claude").ok().flatten()
            .and_then(|v| insights::number(&v["contextWindow"]).filter(|n| *n > 0));
    }
    let reader = {
        let studio = studio.clone();
        let run = run.clone();
        let tx = tx.clone();
        tauri::async_runtime::spawn(async move {
            let mut parser = StreamParser {
                resumed: resumable,
                fork: fork.map(|f| (f.session_id, f.last_seq)),
                config_dir: run.config_dir.clone(),
                permission_mode,
                context_window: initial_window,
                reviews_tools: run.bot.as_ref().is_some_and(|b| b.reviews_every_tool()),
                ..Default::default()
            };
            let mut lines = super::protocol::Lines::new(stdout);
            let mut got_result = false;
            while let Ok(Some(line)) = lines.next_line().await {
                // DUO-AUD-0017: tras el cierre del Run, ningún evento tardío produce efectos.
                if run.is_finished() { break; }
                let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                if msg["type"] == "system" && msg["subtype"] == "init" {
                    studio.run_ready(&run, false);
                }
                if parser.handle(&studio, &run, &tx, msg) {
                    let _ = tx.send(CLOSE.to_string());
                }
                got_result = parser.got_result;
            }
            if !got_result {
                if let Control::Claude { kill, .. } = &mut *run.control.lock() {
                    if let Some(kill) = kill.take() { let _ = kill.send(()); }
                }
            }
            got_result
        })
    };
    drop(tx);

    tokio::select! {
        _ = child.wait() => {}
        _ = kill_rx => { let _ = child.kill().await; }
    }
    // DUO-AUD-0017: si el lector no termina (un descendiente conserva la tubería), se aborta en lugar
    // de desacoplarlo; así no sigue procesando eventos con referencias al Run cerrado.
    let mut reader = reader;
    let got_result = match tokio::time::timeout(Duration::from_secs(5), &mut reader).await {
        Ok(result) => result.unwrap_or(false),
        Err(_) => {
            reader.abort();
            false
        }
    };
    *run.control.lock() = Control::None;

    if got_result {
        let failed = run.state.lock().error.is_some();
        studio.finish(&run.id, if failed { "failed" } else { "done" });
    } else if run.cancel_requested.load(Ordering::SeqCst) {
        studio.finish(&run.id, "interrupted");
    } else {
        let tail = stderr_tail.lock().join("\n");
        let msg = super::provider_diagnostic(&tail, "Claude Code terminó sin devolver un resultado. Revisa la ejecución antes de reintentar.");
        studio.fail(&run.id, &msg);
    }
    Ok(())
}

/// Compactación nativa de una sesión existente (1.0.11). Comprobado con Claude Code 2.1.325: con
/// `--resume` y el mensaje `/compact` por stream-json, la CLI emite `status: compacting`, después
/// `compact_boundary` (con `pre_tokens` y `post_tokens`) y un `result` sin turnos del modelo. Solo se
/// da por completada si llega `compact_boundary` y el resultado es correcto.
pub async fn compact(studio: Arc<Studio>, conversation_id: String, session_id: String, config_dir: Option<String>, cwd: PathBuf, model: String, generation: String) -> Result<()> {
    if !session_exists(config_dir.as_deref(), &session_id) {
        return Err(anyhow!("La sesión de Claude Code ya no está disponible: no hay nada que compactar."));
    }
    let exe = studio.executable("claude")?;
    let mut cmd = hidden_command(&exe);
    cmd.args([
        "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
        // La compactación no ejecuta herramientas. No se usa el modo plan: con `"model": "opusplan"` en
        // la configuración del usuario, Claude Code cambia de modelo en ese modo (comprobado con 2.1.325).
        "--permission-mode", "manual", "--model", cli_value("el modelo", &model)?, "--resume", cli_value("la sesión", &session_id)?,
    ]);
    if let Some(dir) = &config_dir {
        cmd.env("CLAUDE_CONFIG_DIR", dir);
    }
    cmd.current_dir(&cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = crate::process_tree::spawn(&mut cmd).with_context(|| format!("No se pudo iniciar {}", exe.display()))?;
    studio.analytics_agent(&child);
    let mut stdin = child.stdin.take().ok_or_else(|| anyhow!("Sin stdin"))?;
    let stdout = child.stdout.take().ok_or_else(|| anyhow!("Sin stdout"))?;
    let line = json!({
        "type": "user", "session_id": "",
        "message": { "role": "user", "content": [{ "type": "text", "text": "/compact" }] },
        "parent_tool_use_id": null
    });
    stdin.write_all(format!("{line}\n").as_bytes()).await?;
    stdin.flush().await?;
    studio.compaction_progress(&conversation_id, "claude", &generation, "accepted");
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        let mut boundary: Option<Value> = None;
        let mut outcome: Option<(bool, Option<String>)> = None;
        let read = async {
            while let Ok(Some(l)) = lines.next_line().await {
                let Ok(msg) = serde_json::from_str::<Value>(&l) else { continue };
                match (msg["type"].as_str(), msg["subtype"].as_str()) {
                    (Some("system"), Some("status")) if msg["status"] == "compacting" => {
                        studio.compaction_progress(&conversation_id, "claude", &generation, "running");
                    }
                    (Some("system"), Some("compact_boundary")) => boundary = Some(msg["compact_metadata"].clone()),
                    (Some("result"), _) => {
                        let ok = msg["subtype"] == "success" && msg["is_error"] != true;
                        let text = msg["result"].as_str().filter(|t| !t.trim().is_empty()).map(str::to_owned);
                        outcome = Some((ok, text));
                        break;
                    }
                    _ => {}
                }
            }
        };
        let timed_out = tokio::time::timeout(Duration::from_secs(600), read).await.is_err();
        drop(stdin);
        let _ = tokio::time::timeout(Duration::from_secs(5), child.wait()).await;
        let _ = child.kill().await;
        let meta = boundary.clone().unwrap_or(Value::Null);
        let detail = json!({
            "preTokens": insights::number(&meta["pre_tokens"]), "postTokens": insights::number(&meta["post_tokens"]),
            "trigger": meta["trigger"].as_str().unwrap_or("manual"),
        });
        let (state, error) = match (timed_out, outcome, boundary.is_some()) {
            (true, ..) => ("unknown", Some("Claude Code no confirmó el final de la compactación.".to_owned())),
            (false, Some((true, _)), true) => ("completed", None),
            (false, Some((_, text)), _) => ("failed", Some(super::provider_diagnostic(text.as_deref().unwrap_or_default(),
                "Claude Code no compactó la sesión."))),
            (false, None, _) => ("failed", Some("Claude Code terminó sin devolver un resultado.".to_owned())),
        };
        studio.compaction_finished(&conversation_id, "claude", &session_id, &generation, state, error, detail);
    });
    Ok(())
}

/// Uso restante de la suscripción según el evento oficial `rate_limit_event` de stream-json.
/// Duovra no consulta nada aparte: guarda la última instantánea que la CLI entrega con cada turno,
/// por cuenta, con la hora de recepción, para mostrarla en Ajustes → Cuentas y uso.
pub(super) fn rate_limit_snapshot(info: &Value, account_id: Option<&str>, account_label: Option<&str>, now: i64) -> Option<Value> {
    let mut windows = serde_json::Map::new();
    if let Some(unified) = info["unifiedWindows"].as_object() {
        for (key, window) in unified {
            let Some(used) = window["utilization"].as_f64().filter(|v| v.is_finite() && (0.0..=1.0).contains(v)) else { continue };
            windows.insert(key.clone(), json!({
                "usedPercent": (used * 1000.0).round() / 10.0,
                "resetsAt": window["resetsAt"], "status": window["status"], "receivedAt": now,
            }));
        }
    } else if let (Some(kind), Some(used)) = (info["rateLimitType"].as_str(), info["utilization"].as_f64().filter(|v| v.is_finite() && (0.0..=1.0).contains(v))) {
        windows.insert(kind.to_owned(), json!({ "usedPercent": (used * 1000.0).round() / 10.0, "resetsAt": info["resetsAt"], "status": info["status"], "receivedAt": now }));
    }
    if windows.is_empty() && info["status"].is_null() { return None; }
    Some(json!({
        "accountId": account_id, "accountLabel": account_label, "receivedAt": now,
        "status": info["status"], "windows": windows,
    }))
}

fn record_rate_limits(studio: &Arc<Studio>, run: &Arc<Run>, info: &Value) {
    if info["status"].as_str() == Some("rejected") {
        studio.note_quota_exhausted(run);
    }
    let label = run.account_id.as_ref().and_then(|id| studio.db.list_accounts().ok()?.into_iter().find(|a| &a.id == id).map(|a| a.label));
    let Some(snapshot) = rate_limit_snapshot(info, run.account_id.as_deref(), label.as_deref(), crate::util::now_ms()) else { return };
    let key = run.account_id.clone().unwrap_or_else(|| "default".into());
    if let Ok(all) = studio.db.merge_claude_quota(&key, &snapshot) {
        studio.emit(json!({ "type": "rateLimits", "agent": "claude", "data": all }));
    }
}

/// Ajustes oficiales que Duovra aplica solo a la sesión que lanza:
/// - `showThinkingSummaries`: pide a la API los resúmenes de pensamiento que Claude Code muestra.
/// - `fastMode`: el modo rápido elegido en el compositor, solo si el modelo lo admite.
fn session_settings(thinking_summaries: bool, fast: Option<bool>) -> Option<String> {
    let mut settings = serde_json::Map::new();
    if thinking_summaries {
        settings.insert("showThinkingSummaries".into(), json!(true));
    }
    if let Some(fast) = fast {
        settings.insert("fastMode".into(), json!(fast));
    }
    (!settings.is_empty()).then(|| Value::Object(settings).to_string())
}

/// Registra un hook `PreToolUse` por el canal de control, como el Agent SDK: la CLI consulta a Duovra antes de
/// **cada** herramienta, sea cual sea el modo o las reglas del usuario, y la rechaza si no obtiene respuesta.
fn tool_review_request() -> Value {
    json!({ "type": "control_request", "request_id": "duovra-tool-review",
        "request": { "subtype": "initialize", "hooks": { "PreToolUse": [{ "hookCallbackIds": [TOOL_REVIEW] }] } } })
}

fn bot_max_turns_arg(bot: Option<&crate::bots::Launch>) -> Option<String> {
    bot.and_then(|b| b.max_turns).filter(|n| *n > 0).map(|n| n.to_string())
}

/// Ajustes específicos de un turno de bot (`--settings`). En el Chat (`bot == None`) no altera nada.
/// Incluye siempre la guarda mínima contra acciones catastróficas y rutas críticas, respeta las
/// carpetas de solo lectura o la desactivación explícita de comandos, bloquea subagentes anidados
/// dentro de equipos y en «Su espacio» permite herramientas de lectura/búsqueda/web para fluidez.
fn bot_session_settings(settings: Option<String>, bot: Option<&crate::bots::Launch>) -> Option<String> {
    let Some(bot) = bot else { return settings; };
    let mut value: Value = settings.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_else(|| json!({}));
    let mut deny = crate::bots::policy::claude_catastrophic_deny_rules(&bot.protected_paths);
    for dir in &bot.read_dirs {
        deny.push(crate::bots::policy::deny_edit_rule(dir));
    }
    if bot.deny_commands {
        deny.extend(crate::bots::policy::CLAUDE_COMMAND_TOOLS.map(String::from));
    }
    if bot.is_team_turn || bot.assistant.is_some() {
        deny.extend(["Agent", "Task"].map(String::from));
    }
    if bot.assistant.is_some() {
        deny.extend(["Write", "Edit", "MultiEdit", "NotebookEdit", "WebSearch", "WebFetch"].map(String::from));
    }
    let mut perms = serde_json::Map::new();
    if bot.permission_level == crate::bots::policy::WORKSPACE {
        perms.insert("allow".into(), json!(crate::bots::policy::WORKSPACE_ALLOW_TOOLS));
    }
    if !deny.is_empty() {
        perms.insert("deny".into(), json!(deny));
    }
    if !perms.is_empty() {
        value["permissions"] = Value::Object(perms);
    }
    Some(value.to_string())
}

/// Convierte los mensajes `stream-json` de Claude Code en la cronología normalizada.
#[derive(Default)]
struct StreamParser {
    /// Modelo que atendió la última petición (puede diferir del de la sesión, p. ej. con `opusplan` en modo plan).
    last_request_model: Option<String>,
    /// El proceso reanudó una sesión existente (`--resume`).
    resumed: Option<String>,
    /// Bifurcación nativa pedida (`--fork-session`): sesión de origen y último mensaje que contiene.
    fork: Option<(String, i64)>,
    /// Último elemento de la transcripción (`uuid`) de este turno: punto exacto para bifurcar después.
    last_entry: Option<String>,
    usage: ClaudeUsage,
    /// Coste del turno y total de la sesión según el último `result`.
    cost: Option<f64>,
    session_cost: Option<Value>,
    max_output: Option<i64>,
    /// La respuesta es de este turno (no repite la de otro mensaje): su consumo cuenta.
    counted: bool,
    context_tokens: Option<i64>,
    /// Petición en curso para el medidor de contexto: id, entrada (tres componentes) y salida.
    step: Option<(String, Option<i64>, i64)>,
    context_window: Option<i64>,
    /// `true` cuando `context_window` proviene dinámicamente de la CLI (`init` o `modelUsage`).
    context_window_dynamic: bool,
    claimed_requests: HashSet<String>,
    tasks: Vec<Value>,
    background_tasks: Vec<Value>,
    task_results: HashSet<String>,
    worker_keys: HashMap<String, Vec<String>>,
    tool_workers: HashMap<String, String>,
    worker_tools: HashMap<String, std::collections::BTreeSet<String>>,
    current_msg: Option<String>,
    /// Bloques ya emitidos por streaming parcial (id de mensaje → índices).
    streamed: HashMap<String, HashSet<u64>>,
    block_kind: HashMap<String, String>,
    /// Bloques transmitidos ya reconciliados con el mensaje definitivo (DUO-AUD-0023).
    reconciled: HashSet<String>,
    /// Textos definitivos ya incorporados por mensaje (tipo y texto), para no duplicarlos.
    finals: HashSet<String>,
    /// Carpeta de configuración de la cuenta (para leer un plan que la CLI guardó en su archivo).
    config_dir: Option<String>,
    /// Modo efectivo capturado al lanzar la CLI (también si provenía de Ajustes).
    permission_mode: String,
    /// Ya se avisó de que la CLI atendió una petición con otro modelo.
    model_change_noticed: bool,
    got_result: bool,
    /// La CLI consulta cada herramienta con un hook (bot autónomo): la entrada tiene que seguir abierta
    /// mientras trabaje un subagente o un comando en segundo plano, o se rechazaría todo lo que hicieran.
    reviews_tools: bool,
    background_open: bool,
    /// La CLI reanudó el turno tras terminar una tarea en segundo plano: llegará otro `result`.
    resumed_turn: Arc<std::sync::atomic::AtomicBool>,
}

/// Modelo que se pasa a `--model`. Comprobado en Claude Code 2.1.325: en modo plan la CLI sustituye
/// el ajuste de modelo cuando es el alias `haiku` (pasa a Sonnet) u `opusplan` (pasa a Opus), y
/// `--model` cuenta como ese ajuste. Con el identificador exacto no hay sustitución. `opusplan` se
/// respeta porque el usuario lo eligió precisamente por ese comportamiento.
fn plan_mode_model(plan: bool, requested: &str, exact: Option<&str>) -> String {
    match exact {
        Some(exact) if plan && !requested.starts_with("opusplan") => exact.to_owned(),
        _ => requested.to_owned(),
    }
}

pub(crate) fn model_context_window(model: &str) -> Option<i64> {
    let m = model.trim().to_ascii_lowercase();
    if m.is_empty() { return None; }
    if m.contains("[1m]") { return Some(1_000_000); }
    // 1.0.31: Opus/Sonnet ≥ 4.6, Haiku ≥ 5.5, Fable y sus alias (que apuntan al último) tienen 1M.
    // Versiones anteriores de Haiku (3 / 3.5 / 4.5) y de Opus/Sonnet (< 4.6) conservan 200k.
    // Si la CLI informa otra ventana (`init`, `maxContextTokens` o `modelUsage`), prevalece la real.
    if matches!(m.as_str(), "sonnet" | "opus" | "opusplan" | "haiku" | "fable") || large_window_family(&m) {
        return Some(1_000_000);
    }
    if m.starts_with("claude-")
        || m.contains("haiku")
        || m.contains("sonnet")
        || m.contains("opus")
    {
        return Some(200_000);
    }
    None
}

/// Extrae `(major, minor)` justo después del nombre de familia (`opus`, `sonnet`, `haiku`),
/// admitiendo `-`, `.`, `_` o espacio como separador (p. ej. `claude-haiku-5-5`, `haiku-5.5`, `haiku 5.5`).
fn family_version(model: &str, family: &str) -> Option<(u32, u32)> {
    let bytes = model.as_bytes();
    let mut from = 0;
    while let Some(rel) = model[from..].find(family) {
        let start = from + rel;
        let end = start + family.len();
        from = end;
        let before_ok = start == 0 || !bytes[start - 1].is_ascii_alphanumeric();
        if !before_ok || end >= bytes.len() { continue; }
        let sep = bytes[end];
        if !matches!(sep, b'-' | b'.' | b'_' | b' ') { continue; }
        let mut parts = model[end + 1..].split(['-', '.', '_', ' ']).filter(|p| !p.is_empty());
        // Nomenclatura antigua (`claude-3-7-sonnet-20250219`, `claude-3-5-haiku-20241022`): tras la familia viene una fecha.
        let Some(major) = parts.next().filter(|p| p.len() <= 2).and_then(|p| p.parse::<u32>().ok()) else { continue };
        // Una fecha (`20250514`) no es la versión menor.
        let minor = parts.next().filter(|p| p.len() <= 2).and_then(|p| p.parse::<u32>().ok()).unwrap_or(0);
        return Some((major, minor));
    }
    None
}

/// `claude-opus-4-6`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `haiku 5.5`…
fn large_window_family(model: &str) -> bool {
    if ["opus", "sonnet"].iter().any(|family| {
        family_version(model, family).is_some_and(|(major, minor)| major > 4 || (major == 4 && minor >= 6))
    }) {
        return true;
    }
    family_version(model, "fable").is_some() || family_version(model, "haiku").is_some_and(|(major, minor)| major > 5 || (major == 5 && minor >= 5))
}

fn dynamic_window_from(v: &Value) -> Option<i64> {
    ["contextWindow", "maxContextTokens", "context_window", "max_context_tokens"]
        .iter()
        .find_map(|key| insights::number(&v[*key]).filter(|n| *n > 0))
}

fn find_model_usage<'a>(model_usage: &'a Value, model: Option<&str>) -> &'a Value {
    let Some(map) = model_usage.as_object() else { return &Value::Null };
    if let Some(m) = model.filter(|s| !s.is_empty()) {
        if let Some(v) = map.get(m) {
            return v;
        }
        let norm = |s: &str| s.trim().to_ascii_lowercase().split('[').next().unwrap_or("").to_owned();
        let target = norm(m);
        if let Some((_, v)) = map.iter().find(|(k, _)| same_model(&norm(k), &target)) {
            return v;
        }
    }
    if map.len() == 1 {
        return map.values().next().unwrap_or(&Value::Null);
    }
    &Value::Null
}

/// Bloque transmitido que corresponde a un texto definitivo (DUO-AUD-0023 / 1.0.31): primero, en orden de
/// índice, del mismo tipo, aún no reconciliado y cuyo texto parcial coincide como prefijo, supercadena
/// o equivalente al recortar espacios de borde (evita duplicados por normalización de saltos finales).
fn streamed_match(candidates: &[(String, Option<String>, Option<String>)], reconciled: &HashSet<String>, kind: &str, text: &str) -> Option<String> {
    let trimmed = text.trim();
    candidates.iter()
        .find(|(id, block, partial)| !reconciled.contains(id) && block.as_deref() == Some(kind)
            && partial.as_deref().is_none_or(|p| {
                let pt = p.trim();
                text.starts_with(p) || p.starts_with(text)
                    || (!pt.is_empty() && (trimmed == pt || trimmed.starts_with(pt) || pt.starts_with(trimmed)))
            }))
        .map(|(id, _, _)| id.clone())
}

/// Dos identificadores del mismo modelo (`claude-haiku-5-5` y su versión con fecha) no son un cambio.
fn same_model(a: &str, b: &str) -> bool {
    a == b || a.starts_with(b) || b.starts_with(a)
}

impl StreamParser {
    /// Devuelve `true` al recibir el mensaje `result`.
    fn handle(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, tx: &mpsc::UnboundedSender<String>, msg: Value) -> bool {
        if msg["isReplay"] == true { return false; }
        // Subagentes: nunca alteran la ocupación de contexto del hilo principal.
        if let Some(parent) = msg["parent_tool_use_id"].as_str() {
            if msg["type"] == "assistant" {
                self.child_tools(studio, run, parent, &msg["message"]);
            }
            if matches!(msg["type"].as_str(), Some("assistant" | "stream_event" | "user")) {
                return false;
            }
        }
        if msg["isSidechain"] == true && matches!(msg["type"].as_str(), Some("assistant" | "stream_event" | "user")) {
            return false;
        }
        if matches!(msg["type"].as_str(), Some("assistant" | "user")) {
            if let Some(uuid) = msg["uuid"].as_str() {
                self.last_entry = Some(uuid.to_owned());
            }
        }
        match msg["type"].as_str() {
            Some("system") => match msg["subtype"].as_str() {
                Some("init") => {
                    self.resumed_turn.store(true, Ordering::SeqCst);
                    studio.update_insights(run, json!({ "contextSent": true }));
                    if let Some(sid) = msg["session_id"].as_str() {
                        let continuity = match &self.fork {
                            // La sesión bifurcada contiene lo confirmado hasta el corte: se registra antes que la sesión.
                            Some((source, seq)) if source != sid => {
                                let _ = studio.db.upsert_provider_session(&run.conversation_id, "claude", sid, *seq, run.account_id.as_deref());
                                let _ = studio.db.resolve_native_origin(&run.conversation_id, "claude", "native", Some(sid), None);
                                "forked"
                            }
                            Some(_) => "resumed",
                            None if self.resumed.as_deref() == Some(sid) => "resumed",
                            None => "new",
                        };
                        studio.set_session(run, sid);
                        studio.update_insights(run, json!({ "continuity": continuity }));
                    }
                    if let Some(w) = dynamic_window_from(&msg)
                        .or_else(|| dynamic_window_from(find_model_usage(&msg["modelUsage"], msg["model"].as_str())))
                    {
                        self.context_window = Some(w);
                        self.context_window_dynamic = true;
                    }
                    if let Some(m) = msg["model"].as_str() {
                        run.state.lock().resolved_model = Some(m.to_string());
                        if !self.context_window_dynamic {
                            if let Some(w) = model_context_window(m) {
                                self.context_window = Some(w);
                            }
                        }
                        studio.update_insights(run, json!({ "sessionModel": m }));
                        studio.emit(json!({ "type": "model", "runId": run.id, "model": m }));
                    }
                }
                Some("compact_boundary") => {
                    let meta = &msg["compact_metadata"];
                    let post = insights::number(&meta["post_tokens"]).filter(|n| *n > 0);
                    // 1.0.30: la ocupación tras compactar es la que comunica la CLI (`post_tokens`); hasta
                    // la siguiente petición no hay otra lectura, y la anterior ya no describe la ventana.
                    self.context_tokens = post;
                    self.step = None;
                    studio.native_compacted(run, json!({
                        "trigger": meta["trigger"].as_str().unwrap_or("auto"),
                        "preTokens": insights::number(&meta["pre_tokens"]), "postTokens": post,
                    }));
                    studio.update_insights(run, json!({ "compacted": true, "lastInputTokens": post }));
                    studio.item(run, json!({ "id": new_id(), "kind": "notice", "status": "completed", "text": "Claude Code compactó el contexto de la sesión." }));
                }
                Some("background_tasks_changed") => {
                    self.background_open = msg["tasks"].as_array().is_some_and(|tasks| !tasks.is_empty());
                    if self.reviews_tools && self.got_result && !self.background_open {
                        self.close_unless_resumed(tx);
                    }
                }
                Some("task_started" | "task_updated" | "task_notification" | "task_progress") => {
                    self.worker_event(studio, run, &msg);
                }
                Some("api_retry") => studio.item(
                    run,
                    json!({ "id": new_id(), "kind": "notice", "status": "completed",
                            "text": format!("Claude Code reintenta la petición a la API (intento {}).", msg["attempt"]) }),
                ),
                _ => {}
            },
            Some("stream_event") => self.stream_event(studio, run, &msg["event"]),
            Some("assistant") => self.assistant(studio, run, &msg["message"]),
            Some("user") => self.tool_results(studio, run, &msg),
            Some("control_request") => self.control_request(studio, run, tx, &msg),
            Some("rate_limit_event") => record_rate_limits(studio, run, &msg["rate_limit_info"]),
            Some("result") => {
                let finished = !(self.reviews_tools && self.background_open);
                // Continuación tras una tarea en segundo plano: no es la respuesta del turno, pero sí consumo suyo.
                if msg["origin"]["kind"] == "task-notification" {
                    if self.counted || !self.got_result { self.account_result(studio, run, &msg); }
                    return self.got_result && finished;
                }
                self.result(studio, run, &msg);
                self.got_result = true;
                return finished;
            }
            _ => {}
        }
        false
    }

    fn stream_event(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, ev: &Value) {
        match ev["type"].as_str() {
            Some("message_start") => {
                // El modelo ya está respondiendo a la petición: el contexto enviado se recibió.
                studio.context_confirmed(run);
                let msg_id = ev["message"]["id"].as_str().map(str::to_string);
                self.current_msg = msg_id.clone();
                if let Some(id) = msg_id.as_deref() {
                    if ev["message"]["usage"].is_object() {
                        self.emit_live_usage(studio, run, id, &ev["message"]["usage"], ev["message"]["model"].as_str());
                    }
                }
            }
            Some("message_delta") => {
                if let Some(id) = self.current_msg.clone() {
                    if ev["usage"].is_object() {
                        self.emit_live_usage(studio, run, &id, &ev["usage"], None);
                    }
                }
            }
            Some("content_block_start") => {
                let (Some(msg), Some(idx)) = (self.current_msg.clone(), ev["index"].as_u64()) else { return };
                let block = &ev["content_block"];
                let id = format!("{msg}:{idx}");
                let kind = match block["type"].as_str() {
                    Some("text") => "text",
                    // `redacted_thinking` no contiene texto legible: no genera una entrada.
                    Some("thinking") => "reasoning",
                    _ => return,
                };
                self.streamed.entry(msg).or_default().insert(idx);
                self.block_kind.insert(id.clone(), kind.to_string());
                studio.item(run, json!({ "id": id, "kind": kind, "status": "running", "text": "" }));
            }
            Some("content_block_delta") => {
                let (Some(msg), Some(idx)) = (self.current_msg.clone(), ev["index"].as_u64()) else { return };
                let id = format!("{msg}:{idx}");
                let delta = &ev["delta"];
                let text = match delta["type"].as_str() {
                    Some("text_delta") => delta["text"].as_str(),
                    Some("thinking_delta") => delta["thinking"].as_str(),
                    _ => None,
                };
                if let (Some(t), Some(kind)) = (text, self.block_kind.get(&id).cloned()) {
                    studio.text_delta(run, &id, &kind, t);
                }
            }
            Some("content_block_stop") => {
                let (Some(msg), Some(idx)) = (self.current_msg.clone(), ev["index"].as_u64()) else { return };
                let id = format!("{msg}:{idx}");
                if self.block_kind.contains_key(&id) {
                    studio.item(run, json!({ "id": id, "status": "completed" }));
                }
            }
            _ => {}
        }
    }

    fn emit_live_usage(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, msg_id: &str, usage_obj: &Value, model: Option<&str>) {
        if msg_id.is_empty() || !usage_obj.is_object() { return; }
        let session = run.state.lock().session_id.clone();
        let claimed = if self.claimed_requests.contains(msg_id) {
            true
        } else if let Some(sid) = session.as_deref() {
            let ok = studio.db.claim_claude_request(&run.message_id, sid, msg_id).unwrap_or(false);
            if ok { self.claimed_requests.insert(msg_id.to_owned()); }
            ok
        } else {
            false
        };
        if !claimed && session.is_some() { return; }
        let req_added = if claimed { self.usage.request(msg_id, usage_obj) } else { false };
        let out_updated = if claimed { self.usage.record_output(msg_id, usage_obj) } else { false };
        if let Some(tokens) = self.step_tokens(msg_id, usage_obj) {
            self.context_tokens = Some(tokens);
        }
        if let Some(w) = dynamic_window_from(usage_obj) {
            self.context_window = Some(w);
            self.context_window_dynamic = true;
        }
        if let Some(m) = model.filter(|s| !s.is_empty()) {
            self.last_request_model = Some(m.to_owned());
            if !self.context_window_dynamic {
                if let Some(w) = model_context_window(m) {
                    self.context_window = Some(w);
                }
            }
        }
        if req_added || out_updated || self.context_tokens.is_some() {
            self.publish_usage(studio, run, session.as_deref());
            studio.update_insights(run, json!({
                "lastInputTokens": self.context_tokens,
                "lastRequestModel": self.last_request_model,
            }));
        }
        if req_added {
            if let Some(m) = model {
                self.check_model(studio, run, Some(m));
            }
        }
    }

    /// Publica el consumo del turno. Lo que ya cerró un `result` (coste incluido) se conserva aunque la CLI
    /// siga trabajando por una tarea en segundo plano (1.0.37: antes, la petición siguiente lo borraba).
    fn publish_usage(&self, studio: &Arc<Studio>, run: &Arc<Run>, session: Option<&str>) {
        let mut usage = self.usage.metrics();
        usage["sessionId"] = json!(session);
        usage["contextTokens"] = json!(self.context_tokens);
        usage["contextWindow"] = json!(self.context_window);
        if let Some(total) = &self.session_cost {
            usage["costUsd"] = json!(self.cost);
            usage["costKind"] = json!("estimate");
            usage["sessionCostUsd"] = total.clone();
            usage["maxOutputTokens"] = json!(self.max_output);
        }
        studio.set_usage(run, usage);
    }

    /// Suma el consumo de un `result`. `total_cost_usd` es acumulado de la sesión: vale el del último.
    fn account_result(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, msg: &Value) {
        if !self.usage.settle(msg) { return; }
        let previous = studio.db.previous_metrics(&run.message_id, "claude").ok().flatten();
        self.cost = insights::claude_cost(msg, self.resumed.as_deref(), previous.as_ref()).or(self.cost);
        self.session_cost = Some(msg["total_cost_usd"].clone());
        let model = find_model_usage(&msg["modelUsage"], self.last_request_model.as_deref());
        self.max_output = insights::number(&model["maxOutputTokens"]).filter(|n| *n > 0).or(self.max_output);
        self.publish_usage(studio, run, msg["session_id"].as_str());
    }

    /// Ocupación de la ventana tras el último paso (1.0.24): `input_tokens + cache_read_input_tokens +
    /// cache_creation_input_tokens + output_tokens` de la petición más reciente. `message_start` y
    /// `message_delta` de una misma petición se combinan (la salida crece); una petición nueva la
    /// sustituye, también si es menor (tras compactar). Nunca se usa el total acumulado del turno.
    fn step_tokens(&mut self, msg_id: &str, usage: &Value) -> Option<i64> {
        let input = ClaudeUsage::context_tokens(usage);
        let output = insights::number(&usage["output_tokens"]);
        let (id, mut seen_input, mut seen_output) = match self.step.take() {
            Some(step) if step.0 == msg_id => step,
            _ => (msg_id.to_owned(), None, 0),
        };
        if let Some(n) = input { seen_input = Some(seen_input.map_or(n, |prev: i64| prev.max(n))); }
        if let Some(n) = output { seen_output = seen_output.max(n); }
        self.step = Some((id, seen_input, seen_output));
        seen_input.and_then(|n| n.checked_add(seen_output)).filter(|n| *n > 0)
    }

    fn assistant(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, message: &Value) {
        studio.context_confirmed(run);
        let msg_id = message["id"].as_str().unwrap_or_default().to_string();
        if message["usage"].is_object() {
            self.emit_live_usage(studio, run, &msg_id, &message["usage"], message["model"].as_str());
        }
        let Some(blocks) = message["content"].as_array() else { return };
        for (i, b) in blocks.iter().enumerate() {
            match b["type"].as_str() {
                Some("tool_use") => {
                    if let Some(id) = b["id"].as_str() {
                        let mut tool = normalize_tool(id, b["name"].as_str().unwrap_or("Tool"), &b["input"]);
                        // Inicio de la herramienta: permite mostrar la duración igual que Codex y Google.
                        tool["startedAt"] = json!(crate::util::now_ms());
                        studio.item(run, tool);
                    }
                }
                Some("text") => self.final_block(studio, run, &msg_id, i, "text", b["text"].as_str()),
                Some("thinking") => self.final_block(studio, run, &msg_id, i, "reasoning", b["thinking"].as_str()),
                _ => {}
            }
        }
    }

    /// Reconciliación del texto definitivo con el streaming parcial (DUO-AUD-0023). Cada bloque de
    /// texto o razonamiento del mensaje completo sustituye al bloque transmitido del mismo tipo cuyo
    /// contenido es un prefijo suyo (deltas incompletos); si ninguno coincide, porque faltó su
    /// `content_block_start`, se añade como bloque propio. Un texto ya incorporado no se repite.
    fn final_block(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, msg_id: &str, index: usize, kind: &str, text: Option<&str>) {
        let Some(text) = text.filter(|t| !t.is_empty()) else { return };
        // El identificador de mensaje y el tipo no contienen «|»: la clave es inequívoca.
        if !self.finals.insert(format!("{msg_id}|{kind}|{text}")) { return; }
        let mut indices: Vec<u64> = self.streamed.get(msg_id).map(|set| set.iter().copied().collect()).unwrap_or_default();
        indices.sort_unstable();
        let candidates: Vec<(String, Option<String>, Option<String>)> = {
            let state = run.state.lock();
            indices.into_iter().map(|idx| {
                let id = format!("{msg_id}:{idx}");
                let partial = state.get(&id).and_then(|item| item["text"].as_str()).map(str::to_owned);
                let block = self.block_kind.get(&id).cloned();
                (id, block, partial)
            }).collect()
        };
        let matched = streamed_match(&candidates, &self.reconciled, kind, text);
        if let Some(id) = matched {
            self.reconciled.insert(id.clone());
            let already_synced = {
                let state = run.state.lock();
                state.get(&id).is_some_and(|item| {
                    item["status"] == "completed" && item["text"].as_str() == Some(text)
                })
            };
            if !already_synced {
                studio.item(run, json!({ "id": id, "status": "completed", "text": text }));
            }
            return;
        }
        // Sin streaming parcial el identificador es el histórico (`t`/`r` + posición); con streaming,
        // un bloque no transmitido recibe uno propio que no choca con los transmitidos.
        let tag = if kind == "text" { "t" } else { "r" };
        let id = if self.streamed.get(msg_id).is_none_or(HashSet::is_empty) {
            format!("{msg_id}:{tag}{index}")
        } else {
            format!("{msg_id}:{tag}f{}", self.finals.len())
        };
        studio.item(run, json!({ "id": id, "kind": kind, "status": "completed", "text": text }));
    }

    /// Comunica cuando la CLI atiende una petición con un modelo distinto del de la sesión (por ejemplo,
    /// `opusplan` o `haiku` en modo plan, o un modelo de respaldo). Nunca se oculta ni se corrige solo.
    fn check_model(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, used: Option<&str>) {
        // `<synthetic>`: mensajes que la propia CLI genera sin llamar a la API (errores locales).
        let Some(used) = used.filter(|m| !m.starts_with('<')) else { return };
        let expected = run.state.lock().resolved_model.clone();
        let Some(expected) = expected else { return };
        if same_model(used, &expected) || self.model_change_noticed { return; }
        self.model_change_noticed = true;
        studio.update_insights(run, json!({ "modelChanged": { "expected": expected, "used": used } }));
        studio.item(run, json!({ "id": "model-change-notice", "kind": "notice", "status": "completed",
            "text": format!("Claude Code atendió este turno con {used} en lugar de {expected}.") }));
    }

    fn tool_results(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, message: &Value) {
        let Some(blocks) = message["message"]["content"].as_array() else { return };
        let single_result = blocks.iter().filter(|b| b["type"] == "tool_result").count() == 1;
        for b in blocks {
            let update = normalize_tool_result(&run.state.lock(), b);
            if let Some(mut update) = update {
                let structured = if single_result { &message["tool_use_result"] } else { &Value::Null };
                // Diff real de la edición aplicada (1.0.24): vale también fuera del repositorio Git.
                if update["status"] == "completed" {
                    let tool = b["tool_use_id"].as_str().and_then(|id| run.state.lock().get(id).cloned());
                    if let Some(changes) = tool.and_then(|tool| structured_changes(&tool, structured)) {
                        update["changes"] = changes;
                    }
                }
                let mut projection = update.clone();
                let mut structured = structured.clone();
                crate::db::artifacts::scrub(&mut projection);
                crate::db::artifacts::scrub(&mut structured);
                self.project_tool_result(studio, run, b, &structured, &projection);
                studio.item(run, update);
            }
        }
    }

    fn project_tool_result(&mut self, studio: &Studio, run: &Run, block: &Value, result: &Value, update: &Value) {
        let Some(id) = block["tool_use_id"].as_str() else { return };
        let Some(tool) = run.state.lock().get(id).cloned() else { return };
        if update["status"] != "completed" || !self.task_results.insert(id.to_owned()) { return; }
        let input = &tool["input"];
        let text = update["result"].as_str().unwrap_or_default();
        match tool["tool"].as_str() {
            Some("TodoWrite") => {
                if let Some(tasks) = insights::plan_steps(&input["todos"], "content") {
                    studio.record_plan(run, "Claude Code · TodoWrite", tasks, &Value::Null);
                }
            }
            Some(name @ ("TaskCreate" | "TaskUpdate")) => {
                if project_claude_task(&mut self.tasks, name, input, result, text) {
                    studio.record_plan(run, "Claude Code · Task tools", self.tasks.clone(), &Value::Null);
                }
            }
            Some("Agent" | "Task") => {
                // Un resultado de lanzamiento confirma una delegación, pero solo el
                // estado de la tarea o el resultado síncrono confirma su finalización.
                let agent_id = result["agentId"].as_str().or_else(|| text.lines().find_map(|line| {
                    let id = line.trim().strip_prefix("agentId:")?.split_whitespace().next()?;
                    id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).then_some(id)
                }));
                let existing = self.tool_workers.get(id).cloned();
                let Some(key) = existing.clone().or_else(|| agent_id.map(|agent| format!("agent:{agent}"))) else { return };
                self.tool_workers.insert(id.to_owned(), key.clone());
                let mut patch = json!({
                    "itemId": id, "description": input["description"], "role": input["subagent_type"],
                });
                if let Some(agent_id) = agent_id { patch["agentId"] = json!(agent_id); }
                if existing.is_none() { patch["id"] = json!(agent_id); }
                if result["status"] == "completed" {
                    patch["status"] = json!("completed");
                    patch["result"] = json!(text);
                    patch["totalTokens"] = result["totalTokens"].clone();
                    patch["durationMs"] = result["totalDurationMs"].clone();
                } else if existing.is_none() && result["status"] == "async_launched" {
                    patch["status"] = json!("running");
                }
                self.patch_worker(studio, run, &key, patch);
            }
            _ => {}
        }
    }

    fn patch_worker(&self, studio: &Studio, run: &Run, key: &str, mut patch: Value) {
        if let Some(fields) = patch.as_object_mut() { fields.retain(|_, v| !v.is_null()); }
        studio.update_insights(run, json!({ "subagents": { (key): patch } }));
    }

    fn child_tools(&mut self, studio: &Studio, run: &Run, parent: &str, message: &Value) {
        let Some(blocks) = message["content"].as_array() else { return };
        let tools = self.worker_tools.entry(parent.to_owned()).or_default();
        let mut changed = false;
        for name in blocks.iter().filter(|b| b["type"] == "tool_use").filter_map(|b| b["name"].as_str()) {
            changed |= tools.insert(name.to_owned());
        }
        if changed {
            if let Some(key) = self.tool_workers.get(parent) {
                let patch = json!({ "tools": tools });
                self.patch_worker(studio, run, key, patch);
            }
        }
    }

    fn worker_event(&mut self, studio: &Studio, run: &Run, event: &Value) {
        if event["ambient"] == true { return; }
        let Some(id) = event["task_id"].as_str().filter(|s| !s.is_empty()) else { return };
        let call = event["tool_use_id"].as_str();
        let tool = call.and_then(|id| run.state.lock().get(id).cloned()).unwrap_or_default();
        let start = event["subtype"] == "task_started";
        let mut key = match event["run_id"].as_str() {
            Some(native) => format!("task:{id}:{native}"),
            None => format!("task:{id}"),
        };
        if event["run_id"].is_null() {
            if let Some(known) = self.worker_keys.get(id) {
                if known.len() != 1 { return; }
                key = known[0].clone();
            }
        }
        let is_worker = matches!(event["task_type"].as_str(), Some("local_agent" | "remote_agent"))
            || matches!(tool["tool"].as_str(), Some("Agent" | "Task"))
            || self.worker_keys.get(id).is_some_and(|keys| keys.contains(&key));
        let payload = if event["subtype"] == "task_updated" { &event["patch"] } else { event };
        let status = insights::status(&payload["status"]).or_else(|| start.then_some("running"));
        if !is_worker {
            if start && event["task_type"] == "local_bash" && !self.background_tasks.iter().any(|t| t["id"] == id) {
                self.background_tasks.push(json!({ "id": id, "title": event["description"], "status": "running" }));
            }
            if let Some(task) = self.background_tasks.iter_mut().find(|t| t["id"] == id) {
                if let Some(status) = status { task["status"] = json!(status); }
                if let Some(summary) = event["summary"].as_str() { task["description"] = json!(summary); }
                studio.record_plan(run, "Claude Code · Tareas en segundo plano", self.background_tasks.clone(), &Value::Null);
            }
            return;
        }
        // Si el resultado del lanzamiento llegó primero, conservar su identidad y
        // asociar el ID nativo al mismo registro mediante el tool_use_id observado.
        if let Some(call) = call {
            if let Some(existing) = self.tool_workers.get(call).filter(|k| k.starts_with("agent:")) {
                key = existing.clone();
            }
            self.tool_workers.insert(call.to_owned(), key.clone());
        }
        let keys = self.worker_keys.entry(id.to_owned()).or_default();
        if !keys.contains(&key) { keys.push(key.clone()); }
        let description = payload["description"].as_str().or_else(|| tool["input"]["description"].as_str());
        let role = event["subagent_type"].as_str().or_else(|| tool["input"]["subagent_type"].as_str());
        let mut patch = json!({
            "id": id, "runId": event["run_id"], "itemId": call, "description": description,
            "role": role, "parentId": event["parent_task_id"], "status": status,
            "lastTool": event["last_tool_name"], "totalTokens": event["usage"]["total_tokens"],
            "toolCalls": event["usage"]["tool_uses"], "durationMs": event["usage"]["duration_ms"],
            "endedAt": payload["end_time"],
        });
        if let Some(tools) = call.and_then(|id| self.worker_tools.get(id)) { patch["tools"] = json!(tools); }
        if event["subtype"] == "task_progress" { patch["progress"] = event["summary"].clone(); }
        if event["subtype"] == "task_notification" { patch["result"] = event["summary"].clone(); }
        if let Some(error) = payload["error"].as_str() { patch["result"] = json!(error); }
        self.patch_worker(studio, run, &key, patch);
    }

    /// Sin tareas en segundo plano, la CLI reanuda el turno para contarlo y acaba con otro `result`. Si no lo
    /// hace, se cierra igualmente: un bot no puede quedarse «Trabajando» para siempre.
    fn close_unless_resumed(&mut self, tx: &mpsc::UnboundedSender<String>) {
        let resumed = Arc::new(std::sync::atomic::AtomicBool::new(false));
        self.resumed_turn = resumed.clone();
        let tx = tx.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(RESUME_GRACE).await;
            if !resumed.load(Ordering::SeqCst) { let _ = tx.send(CLOSE.to_string()); }
        });
    }

    /// Política de bots: guarda mínima catastrófica, autonomía real en «Autónomo» y fluidez en «Su espacio».
    /// Devuelve `false` si tiene que decidir el usuario. `hook`: la consulta llegó por `PreToolUse`.
    #[allow(clippy::too_many_arguments)]
    fn bot_decision(&self, studio: &Arc<Studio>, run: &Arc<Run>, tx: &mpsc::UnboundedSender<String>, request_id: &str,
        tool: &str, input: &Value, tool_use_id: Option<&str>, hook: bool) -> bool {
        let respond = |response: Value| {
            let _ = tx.send(json!({
                "type": "control_response",
                "response": { "subtype": "success", "request_id": request_id, "response": response }
            }).to_string());
        };
        let hook_output = |decision: &str, reason: Option<&str>| json!({ "hookSpecificOutput": {
            "hookEventName": "PreToolUse", "permissionDecision": decision, "permissionDecisionReason": reason,
        } });
        match studio.bots.decide_claude_tool(run, tool, input) {
            crate::bots::ToolDecision::Allow => {
                respond(if hook { hook_output("allow", None) } else { json!({ "behavior": "allow", "updatedInput": input }) });
                true
            }
            crate::bots::ToolDecision::Deny { message, notice } => {
                let id = tool_use_id.unwrap_or(request_id);
                let shown = {
                    let mut state = run.state.lock();
                    state.declined_claude_tools.insert(id.to_owned());
                    state.get(id).is_some()
                };
                if shown { studio.item(run, json!({ "id": id, "status": "declined" })); }
                respond(if hook { hook_output("deny", Some(message)) } else { json!({ "behavior": "deny", "message": message }) });
                if let Some(notice) = notice {
                    studio.item(run, json!({ "id": format!("auto-deny-{id}"), "kind": "notice", "status": "completed", "text": notice }));
                }
                true
            }
            crate::bots::ToolDecision::Ask => false,
        }
    }

    fn control_request(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, tx: &mpsc::UnboundedSender<String>, msg: &Value) {
        let request_id = msg["request_id"].as_str().unwrap_or_default().to_string();
        let req = &msg["request"];
        if self.reviews_tools && req["subtype"] == "hook_callback" && req["callback_id"] == TOOL_REVIEW {
            let call = &req["input"];
            let tool_use_id = req["tool_use_id"].as_str().or(call["tool_use_id"].as_str());
            let answered = self.bot_decision(studio, run, tx, &request_id, call["tool_name"].as_str().unwrap_or_default(), &call["tool_input"], tool_use_id, true);
            if !answered {
                // Sin decisión propia, la CLI sigue con sus permisos normales.
                let _ = tx.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": request_id, "response": {} } }).to_string());
            }
            return;
        }
        if req["subtype"] != "can_use_tool" {
            let resp = json!({
                "type": "control_response",
                "response": { "subtype": "error", "request_id": request_id, "error": "Duovra no admite esta petición" }
            });
            let _ = tx.send(resp.to_string());
            return;
        }
        let tool = req["tool_name"].as_str().unwrap_or("Herramienta");
        let input = req["input"].clone();
        let tool_use_id = req["tool_use_id"].as_str().map(str::to_string);
        if self.bot_decision(studio, run, tx, &request_id, tool, &input, tool_use_id.as_deref(), false) {
            return;
        }
        // Planes y preguntas (fase 4): tarjetas propias, no una aprobación de herramienta.
        // Claude Code 2.1.325 no repite `plan` en `can_use_tool` (llega `input: {}`): el plan está en el bloque
        // `tool_use` del asistente, que la CLI emite antes de la solicitud (comprobado con una API simulada).
        let announced = tool_use_id.as_deref().and_then(|id| run.state.lock().get(id).map(|item| item["input"].clone())).unwrap_or(Value::Null);
        let plan_input = if input["plan"].as_str().is_some_and(|p| !p.trim().is_empty()) { input.clone() } else {
            let mut merged = announced.clone();
            if !merged.is_object() { merged = json!({}); }
            if let Some(file) = input["planFilePath"].as_str() { merged["planFilePath"] = json!(file); }
            merged
        };
        let interaction = match tool {
            "ExitPlanMode" => plan_text(&plan_input, self.config_dir.as_deref())
                .map(|(plan, file)| ("plan", super::interact::plan_payload(&plan, "ExitPlanMode", file.as_deref()))),
            "AskUserQuestion" => super::interact::claude_questions(&input).map(|payload| ("question", payload)),
            _ => None,
        };
        if let Some((kind, payload)) = interaction {
            let native = super::interact::Native::Claude { stdin: tx.clone(), request_id: request_id.clone(), input: input.clone() };
            if studio.open_interaction(run, kind, tool_use_id.as_deref(), payload, Some(native)).is_none() {
                let response = json!({
                    "type": "control_response",
                    "response": { "subtype": "success", "request_id": request_id,
                        "response": { "behavior": "deny", "message": "La ejecución ya está cerrada o cancelándose." } }
                });
                let _ = tx.send(response.to_string());
            }
            return;
        }
        // 1.0.23: una pregunta que Duovra no sabe mostrar se rechaza igual que en Codex. Antes caía en la
        // aprobación genérica de herramientas y, con permisos amplios, podía aceptarse sin respuestas.
        if tool == "AskUserQuestion" {
            let _ = tx.send(question_unreadable_response(&request_id));
            return;
        }
        let preview = normalize_tool(tool_use_id.as_deref().unwrap_or("pending"), tool, &input);
        let suggestions = req.get("permission_suggestions").cloned().unwrap_or(Value::Null);
        // 1.0.14 (incidencia 18): la misma solicitud ya aprobada «en esta sesión» no se vuelve a preguntar.
        let session = run.state.lock().session_id.clone();
        let restrictions = json!([req.get("decision_reason"), &suggestions]);
        let grant = session.as_deref().filter(|_| self.permission_mode != "dontAsk")
            .map(|sid| Studio::session_grant_key(run, sid, tool, &input, &self.permission_mode, &restrictions));
        if grant.as_deref().is_some_and(|key| studio.session_granted(key)) {
            let allow = json!({ "behavior": "allow", "updatedInput": input });
            let response = json!({
                "type": "control_response",
                "response": { "subtype": "success", "request_id": request_id, "response": allow }
            });
            let _ = tx.send(response.to_string());
            studio.item(run, json!({ "id": format!("session-grant-{}", tool_use_id.as_deref().unwrap_or(&request_id)), "kind": "notice", "status": "completed",
                "text": format!("Duovra permitió «{tool}» sin volver a preguntar: ya lo aprobaste en esta sesión.") }));
            return;
        }
        let info = json!({
            "agent": "claude",
            "kind": preview["kind"],
            "tool": tool,
            "itemId": tool_use_id,
            "command": preview.get("command").cloned().unwrap_or(Value::Null),
            "changes": preview.get("changes").cloned().unwrap_or(Value::Null),
            "input": input,
            "reason": req.get("decision_reason").cloned().or_else(|| req.get("description").cloned()).unwrap_or(Value::Null),
            "options": if suggestions.as_array().is_some_and(|a| !a.is_empty()) { json!(["accept", "acceptForSession", "decline"]) } else { json!(["accept", "decline"]) },
            // En modo plan la CLI pide aprobación para lo que no es de solo lectura: no es un sandbox estricto.
            "planMode": run.plan_mode,
        });
        if !studio.request_approval(
            run,
            PendingApproval::Claude {
                run_id: run.id.clone(), stdin: tx.clone(), request_id: request_id.clone(), tool_use_id, input, suggestions, grant,
            },
            info,
        ) {
            let response = json!({
                "type": "control_response",
                "response": {
                    "subtype": "success", "request_id": request_id,
                    "response": { "behavior": "deny", "message": "La ejecución ya está cerrada o cancelándose." }
                }
            });
            let _ = tx.send(response.to_string());
        }
    }

    fn result(&mut self, studio: &Arc<Studio>, run: &Arc<Run>, msg: &Value) {
        if let Some(entry) = &self.last_entry {
            studio.update_insights(run, json!({ "nativeAnchor": entry }));
        }
        let session = msg["session_id"].as_str();
        if let Some(session) = session {
            studio.set_session(run, session);
        }
        let identified = session.zip(msg["uuid"].as_str()).is_some_and(|(session, id)| studio.provider_identity(run, session, id));
        // La ventana corresponde al modelo que atendió la última petición (la ocupación sale de ella).
        let model = self.last_request_model.clone().or_else(|| run.state.lock().resolved_model.clone());
        let matching_model = find_model_usage(&msg["modelUsage"], model.as_deref());
        let dynamic_window = dynamic_window_from(matching_model).or_else(|| dynamic_window_from(msg));
        if let Some(w) = dynamic_window {
            self.context_window = Some(w);
            self.context_window_dynamic = true;
        }
        // Si no llegaron eventos de streaming en un turno de una sola petición, `result.usage` describe esa petición.
        // Con varias peticiones (`num_turns > 1`), `result.usage` es acumulado: nunca se usa como `contextTokens`.
        let final_context_tokens = self.context_tokens.or_else(|| {
            let turns = insights::number(&msg["num_turns"]).unwrap_or(1);
            if turns > 1 { return None; }
            let input = ClaudeUsage::context_tokens(&msg["usage"])?;
            let output = insights::number(&msg["usage"]["output_tokens"]).unwrap_or(0);
            input.checked_add(output).filter(|n| *n > 0)
        });
        let final_window = dynamic_window
            .or(self.context_window)
            .or_else(|| model.as_deref().and_then(model_context_window));
        // Un `result` posterior del mismo proceso continúa este turno, aunque su identidad sea otra.
        self.counted |= identified;
        if self.counted {
            // `result.usage` suma todas las peticiones del tramo: no describe la ventana ocupada.
            self.context_tokens = final_context_tokens;
            self.context_window = final_window;
            self.account_result(studio, run, msg);
        }
        if run.speed.as_deref().is_some_and(|speed| speed != "default") {
            if let Some(state) = msg["fast_mode_state"].as_str().filter(|state| *state != "on") {
                let text = if state == "cooldown" {
                    "Claude Code no aplicó el modo rápido: está en pausa temporal por límite de uso."
                } else {
                    "Claude Code no aplicó el modo rápido en este turno."
                };
                studio.item(run, json!({ "id": "fast-mode-notice", "kind": "notice", "status": "completed", "text": text }));
            }
        }
        let ok = msg["subtype"] == "success" && msg["is_error"] != true;
        // Un comando local de la CLI responde solo con `result` (sin mensaje del modelo).
        if ok && run.raw_prompt.is_some() {
            let has_text = run.state.lock().items.iter().any(|i| i["kind"] == "text" && i["text"].as_str().is_some_and(|t| !t.trim().is_empty()));
            if let Some(text) = msg["result"].as_str().filter(|t| !t.trim().is_empty() && !has_text) {
                studio.item(run, json!({ "id": "command-output", "kind": "text", "status": "completed", "text": text }));
            }
        }
        if ok && insights::number(&msg["num_turns"]).is_some_and(|n| n > 0) {
            studio.context_confirmed(run);
        }
        if !ok && !run.cancel_requested.load(Ordering::SeqCst) {
            let text = msg["result"]
                .as_str()
                .map(str::to_string)
                .or_else(|| msg["errors"].as_array().map(|e| e.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join("\n")))
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_default();
            run.state.lock().error = Some(if msg["subtype"] == "error_max_turns" && run.bot.is_some() {
                crate::bots::STEP_CAP_REACHED.to_owned()
            } else {
                super::provider_diagnostic(&text, "Claude Code no pudo completar el turno. Revisa la ejecución antes de reintentar.")
            });
        }
    }
}

fn task_id(value: &Value) -> Option<String> {
    value.as_str().filter(|s| !s.is_empty()).map(str::to_owned).or_else(|| value.as_u64().map(|n| n.to_string()))
}

fn project_claude_task(tasks: &mut Vec<Value>, tool: &str, input: &Value, result: &Value, text: &str) -> bool {
    let create = tool == "TaskCreate";
    let id = if create {
        task_id(&result["task"]["id"]).or_else(|| {
            let (id, _) = text.strip_prefix("Task #")?.split_once(" created successfully")?;
            (!id.is_empty() && id.bytes().all(|b| b.is_ascii_digit())).then(|| id.to_owned())
        })
    } else {
        task_id(&input["taskId"]).filter(|id| {
            let textual = text.strip_prefix("Updated task #").is_some_and(|s| s.split_whitespace().next() == Some(id));
            result["success"] == true || textual
        })
    };
    let Some(id) = id else { return false };
    let index = tasks.iter().position(|task| task["id"] == id).unwrap_or_else(|| {
        tasks.push(json!({ "id": id }));
        tasks.len() - 1
    });
    let task = &mut tasks[index];
    for (dest, field) in [("title", "subject"), ("description", "description"), ("activeForm", "activeForm")] {
        if let Some(s) = input[field].as_str().or_else(|| result["task"][field].as_str()) {
            task[dest] = json!(s);
        }
    }
    let status = insights::status(&result["task"]["status"]).or_else(|| insights::status(&input["status"]));
    if create {
        task["status"] = json!(status.unwrap_or("pending"));
    } else if input["status"] == "deleted" {
        task["status"] = json!("removed");
    } else if let Some(status) = status {
        task["status"] = json!(status);
    }
    for (dest, field) in [("blockedBy", "addBlockedBy"), ("blocks", "addBlocks")] {
        if let Some(values) = input[field].as_array() {
            let mut known = task[dest].as_array().cloned().unwrap_or_default();
            for value in values.iter().filter_map(task_id).map(Value::String) {
                if !known.contains(&value) { known.push(value); }
            }
            task[dest] = json!(known);
        }
    }
    true
}

/// Texto del plan de `ExitPlanMode`: el campo `plan` o, si la CLI lo dejó en su archivo de plan, ese
/// archivo (solo dentro de `<config>/plans`). Sin ninguno de los dos no hay plan que mostrar.
fn plan_text(input: &Value, config_dir: Option<&str>) -> Option<(String, Option<String>)> {
    let file = input["planFilePath"].as_str().filter(|p| !p.is_empty()).map(str::to_owned);
    if let Some(plan) = input["plan"].as_str().filter(|p| !p.trim().is_empty()) {
        return Some((plan.to_owned(), file));
    }
    let path = PathBuf::from(file.as_deref()?);
    let plans = claude_home(config_dir)?.join("plans").canonicalize().ok()?;
    let real = path.canonicalize().ok()?;
    if !real.starts_with(&plans) || std::fs::metadata(&real).ok()?.len() > 512 * 1024 {
        return None;
    }
    let text = std::fs::read_to_string(&real).ok()?;
    (!text.trim().is_empty()).then_some((text, file))
}

fn normalize_tool_result(state: &RunState, block: &Value) -> Option<Value> {
    if block["type"] != "tool_result" {
        return None;
    }
    let id = block["tool_use_id"].as_str()?;
    // Claude devuelve también is_error para una acción rechazada desde el canal de permisos.
    let status = if state.declined_claude_tools.contains(id) {
        "declined"
    } else if block["is_error"] == true {
        "failed"
    } else {
        "completed"
    };
    let item = state.get(id);
    let command = item.is_some_and(|item| item["kind"] == "command");
    let field = if command { "output" } else { "result" };
    let mut update = json!({ "id": id, "status": status });
    let text = tool_result_text(&block["content"]);
    if command {
        // Paridad con Codex: Claude Code informa un fallo de Bash/PowerShell como `is_error` con el
        // texto «Exit code N»; un resultado sin error es una salida correcta (código 0). Una
        // denegación no tiene código.
        update["exitCode"] = match status {
            "failed" => exit_code_of(&text).map_or(Value::Null, |c| json!(c)),
            "completed" => json!(0),
            _ => Value::Null,
        };
    }
    if let Some(started) = item.and_then(|item| item["startedAt"].as_i64()) {
        update["durationMs"] = json!((crate::util::now_ms() - started).max(0));
    }
    // `Write` sobre una ruta nueva: Claude Code confirma «File created successfully at: …». Se
    // presenta como archivo creado (todas sus líneas como añadidas), igual que en Codex.
    if status == "completed" && item.is_some_and(|i| i["tool"] == "Write") && text.trim_start().starts_with("File created successfully") {
        if let Some(mut changes) = item.and_then(|i| i["changes"].as_array().cloned()) {
            for change in changes.iter_mut() { change["kind"] = json!("add"); }
            update["changes"] = Value::Array(changes);
        }
    }
    update[field] = json!(text);
    if block["content"].as_array().is_some_and(|a| a.iter().any(|b| b["type"] == "image")) { update["imageContent"] = block["content"].clone(); }
    if let Some(moderation) = block.get("moderation") { update["moderation"] = moderation.clone(); }
    Some(update)
}

/// Límite del diff reconstruido; por encima se conservan los parámetros de la herramienta.
const MAX_STRUCTURED_DIFF: usize = 4 * 1024 * 1024;

/// Diff unificado del resultado estructurado de `Edit`/`MultiEdit`/`Write` (`tool_use_result`):
/// `structuredPatch` describe el cambio aplicado de verdad y `originalFile` el contenido previo de
/// una sobrescritura. Así el diff se puede abrir aunque el archivo esté fuera de Git (por ejemplo
/// `~/.claude/projects/...`) o el cambio ya no aparezca en `git diff`.
fn structured_changes(tool: &Value, result: &Value) -> Option<Value> {
    let name = tool["tool"].as_str()?;
    if !matches!(name, "Edit" | "MultiEdit" | "Write") || !result.is_object() { return None; }
    let input = &tool["input"];
    let path = input["file_path"].as_str().or_else(|| result["filePath"].as_str())?;
    let created = result["type"] == "create";
    if let Some(hunks) = result["structuredPatch"].as_array().filter(|h| !h.is_empty()) {
        let clean = !path.chars().any(|c| c.is_control() || c == '"');
        let mut diff = String::new();
        if clean {
            let old = if created { "/dev/null".to_owned() } else { format!("a/{path}") };
            diff.push_str(&format!("--- {old}\n+++ b/{path}\n"));
        }
        for hunk in hunks {
            let (old_start, old_lines) = (hunk["oldStart"].as_u64()?, hunk["oldLines"].as_u64()?);
            let (new_start, new_lines) = (hunk["newStart"].as_u64()?, hunk["newLines"].as_u64()?);
            diff.push_str(&format!("@@ -{old_start},{old_lines} +{new_start},{new_lines} @@\n"));
            for line in hunk["lines"].as_array()? {
                let line = line.as_str()?;
                if !line.starts_with([' ', '+', '-', '\\']) { return None; }
                diff.push_str(line);
                diff.push('\n');
            }
            if diff.len() > MAX_STRUCTURED_DIFF { return None; }
        }
        return Some(json!([{ "path": path, "kind": if created { "add" } else { "update" }, "diff": diff }]));
    }
    if name != "Write" { return None; }
    let content = result["content"].as_str().or_else(|| input["content"].as_str())?;
    if created { return Some(json!([{ "path": path, "kind": "add", "newText": content }])); }
    let original = result["originalFile"].as_str()?;
    (original.len() + content.len() <= MAX_STRUCTURED_DIFF)
        .then(|| json!([{ "path": path, "kind": "update", "oldText": original, "newText": content }]))
}

/// Código de salida del texto de error de Claude Code («Exit code 2», a veces tras «Error: »).
fn exit_code_of(text: &str) -> Option<i64> {
    let first = text.lines().next()?.trim();
    let rest = first.strip_prefix("Error: ").unwrap_or(first).strip_prefix("Exit code ")?;
    rest.split_whitespace().next()?.parse().ok()
}

fn tool_result_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .filter_map(|b| match b["type"].as_str() {
                Some("text") => b["text"].as_str().map(str::to_string),
                Some("image") => Some("[imagen]".into()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Null => String::new(),
        other => { let mut value = other.clone(); crate::db::artifacts::scrub(&mut value); value.to_string() },
    }
}

/// Traduce una llamada a herramienta de Claude Code a un elemento de la cronología.
/// Respuesta a un `AskUserQuestion` ilegible: se deniega con el mismo motivo que Codex.
fn question_unreadable_response(request_id: &str) -> String {
    json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": request_id,
            "response": { "behavior": "deny", "message": super::interact::UNREADABLE_QUESTIONS } }
    }).to_string()
}

pub fn normalize_tool(id: &str, name: &str, input: &Value) -> Value {
    let base = |kind: &str| json!({ "id": id, "kind": kind, "status": "running", "tool": name, "input": input });
    match name {
        "Bash" | "PowerShell" => {
            let mut v = base("command");
            v["command"] = input["command"].clone();
            v["description"] = input["description"].clone();
            v
        }
        "Edit" => {
            let mut v = base("file_change");
            v["changes"] = json!([{ "path": input["file_path"], "kind": "update", "oldText": input["old_string"], "newText": input["new_string"] }]);
            v
        }
        "MultiEdit" => {
            let mut v = base("file_change");
            let edits = input["edits"].as_array().cloned().unwrap_or_default();
            v["changes"] = Value::Array(
                edits
                    .iter()
                    .map(|e| json!({ "path": input["file_path"], "kind": "update", "oldText": e["old_string"], "newText": e["new_string"] }))
                    .collect(),
            );
            v
        }
        "Write" => {
            let mut v = base("file_change");
            v["changes"] = json!([{ "path": input["file_path"], "kind": "write", "newText": input["content"] }]);
            v
        }
        "NotebookEdit" => {
            let mut v = base("file_change");
            v["changes"] = json!([{ "path": input["notebook_path"], "kind": "update", "newText": input["new_source"] }]);
            v
        }
        "WebSearch" => {
            let mut v = base("web_search");
            v["query"] = input["query"].clone();
            v
        }
        "WebFetch" => {
            let mut v = base("web_search");
            v["query"] = input["url"].clone();
            v
        }
        // Plan propuesto con `ExitPlanMode` (fase 4). La tarjeta se asocia por el id de la llamada.
        "ExitPlanMode" => {
            let mut v = base("plan_proposal");
            v["text"] = input["plan"].clone();
            v
        }
        "AskUserQuestion" => {
            let mut v = base("question");
            v["questions"] = super::interact::claude_questions(input).map(|p| p["questions"].clone()).unwrap_or(Value::Null);
            v
        }
        "TodoWrite" => {
            let mut v = base("plan");
            let todos = input["todos"].as_array().cloned().unwrap_or_default();
            let text = todos
                .iter()
                .map(|t| {
                    let mark = match t["status"].as_str() {
                        Some("completed") => "[x]",
                        Some("in_progress") => "[~]",
                        _ => "[ ]",
                    };
                    format!("- {mark} {}", t["content"].as_str().unwrap_or_default())
                })
                .collect::<Vec<_>>()
                .join("\n");
            v["text"] = json!(text);
            v
        }
        _ => base("tool"),
    }
}

// ---------- Consultas para ajustes ----------

/// Consulta la CLI con `initialize` (sin enviar ningún mensaje al modelo): modelos disponibles,
/// niveles de esfuerzo, versión, modo de permisos, comandos y capacidades que comunica la CLI.
/// La caché vive en el registro de capacidades (`capabilities.rs`), no aquí.
pub async fn cli_info_for(studio: &Arc<Studio>, config_dir: Option<&str>) -> Result<Value> {
    let exe = studio.executable("claude")?;
    let mut cmd = hidden_command(&exe);
    cmd.args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-prompts", "host"]);
    if let Some(dir) = config_dir {
        cmd.env("CLAUDE_CONFIG_DIR", dir);
    }
    if let Some(home) = dirs::home_dir() {
        cmd.current_dir(home);
    }
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let mut child = crate::process_tree::spawn(&mut cmd).with_context(|| format!("No se pudo iniciar {}", exe.display()))?;
    let mut stdin = child.stdin.take().ok_or_else(|| anyhow!("Sin stdin"))?;
    let stdout = child.stdout.take().ok_or_else(|| anyhow!("Sin stdout"))?;
    let req = json!({ "type": "control_request", "request_id": "studio-init", "request": { "subtype": "initialize" } });
    stdin.write_all(format!("{req}\n").as_bytes()).await?;
    stdin.flush().await?;

    let read = async {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                if v["type"] == "control_response" && v["response"]["request_id"] == "studio-init" {
                    return Some(v["response"]["response"].clone());
                }
            }
        }
        None
    };
    let resp = tokio::time::timeout(Duration::from_secs(40), read).await.ok().flatten();
    drop(stdin);
    let _ = child.kill().await;
    let resp = resp.ok_or_else(|| anyhow!("Claude Code no respondió a initialize"))?;
    Ok(parse_init(&resp))
}

/// Normaliza la respuesta de `initialize`. Solo copia campos presentes: nada se deduce del nombre.
pub(super) fn parse_init(resp: &Value) -> Value {
    let models: Vec<Value> = resp["models"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|m| {
                    json!({
                        "id": m["value"], "label": m["displayName"], "description": m["description"],
                        "resolved": m["resolvedModel"],
                        // Algunos modelos (p. ej. Haiku 4.5) no informan niveles: lista vacía, nunca null (AUD-001).
                        "efforts": m["supportedEffortLevels"].as_array().map(|a| a.iter().filter(|e| e.is_string()).cloned().collect::<Vec<_>>()).unwrap_or_default(),
                        "defaultEffort": Value::Null, "isDefault": m["value"] == "default",
                        // Modo rápido oficial (`fastMode`), solo en los modelos que lo declaran.
                        "fast": if m["supportsFastMode"] == true { json!({ "id": "fast", "label": "Rápido" }) } else { Value::Null },
                        // `value` puede ser un alias (`opus`, `default`): el exacto es `resolvedModel`.
                        "exact": m["resolvedModel"],
                        "alias": m["resolvedModel"].as_str().is_some_and(|r| Some(r) != m["value"].as_str()),
                        "contextWindow": dynamic_window_from(m),
                        "traits": {
                            "effort": m["supportsEffort"], "adaptiveThinking": m["supportsAdaptiveThinking"],
                            "autoMode": m["supportsAutoMode"], "thinkingOff": m["supportsThinkingOff"],
                        },
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    // DUO-AUD-0025: sin `commands` (o con un valor que no es lista) se conserva `null`: desconocido,
    // no una lista vacía que haría creer que la CLI no ofrece ningún comando.
    let commands: Value = resp["commands"].as_array().map(|list| Value::Array(list.iter().filter(|c| c["name"].is_string()).map(|c| json!({
        "name": c["name"], "description": c["description"], "argumentHint": c["argumentHint"],
        "aliases": c["aliases"], "builtin": c["builtin"] == true,
    })).collect())).unwrap_or(Value::Null);
    json!({
        "source": "Claude Code CLI · initialize",
        "models": models,
        "account": resp["account"],
        "version": resp["claude_code_version"],
        "permissionMode": resp["current_permission_mode"],
        "extras": {
            "commands": commands,
            "agents": resp["agents"].as_array().map(|a| a.iter().filter_map(|x| x["name"].as_str()).map(str::to_owned).collect::<Vec<_>>()),
            "fastModeState": resp["fast_mode_state"], "fastModeDisabledReason": resp["fast_mode_disabled_reason"],
            "cliCapabilities": resp["capabilities"], "sessionState": resp["session_state"],
        },
    })
}

/// `claude auth status` (JSON): si hay sesión iniciada y con qué método. No expone tokens.
pub async fn auth_status_for(studio: &Arc<Studio>, config_dir: Option<&str>) -> Result<Value> {
    let exe = studio.executable("claude")?;
    let mut cmd = hidden_command(&exe);
    cmd.args(["auth", "status"]);
    if let Some(dir) = config_dir {
        cmd.env("CLAUDE_CONFIG_DIR", dir);
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(30), crate::process_tree::output(&mut cmd))
        .await
        .map_err(|_| anyhow!("claude auth status no respondió"))??;
    let text = String::from_utf8_lossy(&out.stdout);
    serde_json::from_str(text.trim()).map_err(|_| anyhow!("Respuesta inesperada de claude auth status"))
}

/// Abre una consola visible con `claude auth login`: el usuario completa el inicio de sesión
/// oficial por sí mismo; la aplicación no interviene en las credenciales.
pub fn open_login_terminal(studio: &Arc<Studio>, config_dir: Option<&str>) -> Result<()> {
    let exe = studio.executable("claude")?;
    // DUO-SEC-0001: la ruta del ejecutable nunca se interpreta como sintaxis de `cmd.exe`.
    #[cfg(windows)]
    {
        let mut cmd = crate::util::console_command(&exe, &["auth", "login"], "Claude Code · inicio de sesión");
        if let Some(dir) = config_dir {
            cmd.env("CLAUDE_CONFIG_DIR", dir);
        }
        cmd.spawn().context("No se pudo abrir la consola")?;
    }
    // macOS (Terminal) y Linux (x-terminal-emulator, gnome-terminal o konsole): una terminal visible.
    #[cfg(unix)]
    {
        let env: Vec<(&str, &str)> = config_dir.map(|dir| ("CLAUDE_CONFIG_DIR", dir)).into_iter().collect();
        let mut cmd = crate::util::terminal_command(&exe, &["auth", "login"], &env, "Claude Code · inicio de sesión")?;
        let mut child = cmd.spawn().context("No se pudo abrir la terminal")?;
        std::thread::spawn(move || { let _ = child.wait(); });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn una_imagen_que_no_se_puede_preparar_produce_un_error_explicito() {
        // DUO-AUD-0055: inexistente, carpeta, formato no admitido y archivo válido.
        let dir = std::env::temp_dir().join(format!("duovra-img-{}", crate::util::new_id()));
        std::fs::create_dir_all(dir.join("carpeta.png")).unwrap();
        assert!(image_block(&dir.join("falta.png")).is_err());
        assert!(image_block(&dir.join("carpeta.png")).is_err());
        std::fs::write(dir.join("doc.txt"), b"x").unwrap();
        assert!(image_block(&dir.join("doc.txt")).is_err());
        std::fs::write(dir.join("ok.png"), [0x89, b'P', b'N', b'G']).unwrap();
        let block = image_block(&dir.join("ok.png")).unwrap();
        assert_eq!(block["source"]["media_type"], "image/png");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn el_diff_se_reconstruye_desde_el_resultado_estructurado() {
        // 1.0.24: archivos fuera de Git, creados o sobrescritos siempre tienen un diff que abrir.
        let edit = normalize_tool("t1", "Edit", &json!({"file_path":"C:/u/.claude/projects/x/notas.md","old_string":"a","new_string":"b"}));
        let patch = json!({"filePath":"C:/u/.claude/projects/x/notas.md","structuredPatch":[{"oldStart":1,"oldLines":2,"newStart":1,"newLines":2,"lines":[" uno","-a","+b"]}]});
        let changes = structured_changes(&edit, &patch).unwrap();
        assert_eq!(changes[0]["kind"], "update");
        assert_eq!(changes[0]["diff"], "--- a/C:/u/.claude/projects/x/notas.md\n+++ b/C:/u/.claude/projects/x/notas.md\n@@ -1,2 +1,2 @@\n uno\n-a\n+b\n");
        let write = normalize_tool("t2", "Write", &json!({"file_path":"n.ts","content":"x\n"}));
        let created = structured_changes(&write, &json!({"type":"create","filePath":"n.ts","content":"x\n","structuredPatch":[]})).unwrap();
        assert_eq!(created[0], json!({"path":"n.ts","kind":"add","newText":"x\n"}));
        let updated = structured_changes(&write, &json!({"type":"update","content":"x\n","originalFile":"y\n","structuredPatch":[]})).unwrap();
        assert_eq!(updated[0]["oldText"], "y\n");
        // Sin resultado estructurado o con líneas ilegibles se conservan los parámetros originales.
        assert!(structured_changes(&edit, &Value::Null).is_none());
        assert!(structured_changes(&edit, &json!({"structuredPatch":[{"oldStart":1,"oldLines":1,"newStart":1,"newLines":1,"lines":["?x"]}]})).is_none());
        let bash = normalize_tool("t3", "Bash", &json!({"command":"ls"}));
        assert!(structured_changes(&bash, &patch).is_none());
    }

    #[test]
    fn comandos_ausentes_no_se_presentan_como_incompatibles() {
        // DUO-AUD-0025: recorrido real parse_init → claude_capabilities.
        let status = |resp: Value| {
            let caps = crate::agents::capabilities::claude_capabilities(&parse_init(&resp), None);
            caps.iter().find(|c| c["id"] == "compact").map(|c| c["status"].as_str().unwrap_or_default().to_owned()).unwrap_or_default()
        };
        assert_eq!(status(json!({})), "unknown");
        assert_eq!(status(json!({ "commands": null })), "unknown");
        assert_eq!(status(json!({ "commands": "x" })), "unknown");
        assert_eq!(status(json!({ "commands": [] })), "unsupported");
        assert_eq!(status(json!({ "commands": [{ "name": "compact", "builtin": true }] })), "supported");
    }

    #[test]
    fn el_texto_definitivo_sustituye_al_parcial_y_recupera_bloques_sin_inicio() {
        // DUO-AUD-0023: deltas incompletos en el bloque 0 y bloque 1 de otro tipo.
        let c = |id: &str, kind: &str, partial: Option<&str>| (id.to_owned(), Some(kind.to_owned()), partial.map(str::to_owned));
        let candidates = vec![c("m:0", "text", Some("Hola, mun")), c("m:1", "reasoning", Some("pienso"))];
        let mut done = HashSet::new();
        assert_eq!(streamed_match(&candidates, &done, "text", "Hola, mundo completo").as_deref(), Some("m:0"));
        done.insert("m:0".to_owned());
        // Un segundo texto sin `content_block_start` no reutiliza el bloque ya reconciliado.
        assert_eq!(streamed_match(&candidates, &done, "text", "Otro bloque"), None);
        // Un texto que no continúa el parcial no lo sustituye.
        assert_eq!(streamed_match(&candidates, &HashSet::new(), "text", "Distinto"), None);
        assert_eq!(streamed_match(&candidates, &HashSet::new(), "reasoning", "pienso mucho").as_deref(), Some("m:1"));
        // Un bloque iniciado sin deltas acepta cualquier texto definitivo de su tipo.
        assert_eq!(streamed_match(&[c("m:2", "text", None)], &HashSet::new(), "text", "x").as_deref(), Some("m:2"));
    }

    #[test]
    fn instantanea_de_cuota_desde_rate_limit_event() {
        let info = json!({"status":"allowed","resetsAt":1795202400,"rateLimitType":"five_hour",
            "unifiedWindows":{"five_hour":{"utilization":0.54,"resetsAt":1795202400,"status":"allowed"},
                              "seven_day":{"utilization":0.7449,"resetsAt":1795356000,"status":"allowed"}}});
        let snap = rate_limit_snapshot(&info, None, None, 5).unwrap();
        assert_eq!(snap["windows"]["five_hour"]["usedPercent"], 54.0);
        assert_eq!(snap["windows"]["seven_day"]["usedPercent"], 74.5);
        assert_eq!(snap["windows"]["seven_day"]["resetsAt"], 1795356000);
        assert_eq!(snap["receivedAt"], 5);
        let legacy = json!({"status":"allowed_warning","rateLimitType":"seven_day","utilization":0.9,"resetsAt":7});
        assert_eq!(rate_limit_snapshot(&legacy, Some("a"), Some("Trabajo"), 1).unwrap()["windows"]["seven_day"]["usedPercent"], 90.0);
        assert!(rate_limit_snapshot(&json!({}), None, None, 1).is_none());
    }

    #[test]
    fn normaliza_herramientas() {
        let b = normalize_tool("t1", "Bash", &json!({"command":"npm test","description":"tests"}));
        assert_eq!(b["kind"], "command");
        assert_eq!(b["command"], "npm test");
        let e = normalize_tool("t2", "Edit", &json!({"file_path":"a.ts","old_string":"x","new_string":"y"}));
        assert_eq!(e["changes"][0]["path"], "a.ts");
        let t = normalize_tool("t3", "TodoWrite", &json!({"todos":[{"content":"A","status":"completed"},{"content":"B","status":"pending"}]}));
        assert_eq!(t["text"], "- [x] A\n- [ ] B");
        assert_eq!(normalize_tool("t4", "Grep", &json!({}))["kind"], "tool");
    }

    #[test]
    fn modelo_exacto_en_modo_plan() {
        assert_eq!(plan_mode_model(true, "haiku", Some("claude-haiku-5-5")), "claude-haiku-5-5");
        assert_eq!(plan_mode_model(false, "haiku", Some("claude-haiku-5-5")), "haiku");
        assert_eq!(plan_mode_model(true, "haiku", None), "haiku");
        assert_eq!(plan_mode_model(true, "opusplan", Some("claude-opus-5-5")), "opusplan");
        assert!(same_model("claude-haiku-5-5-20261001", "claude-haiku-5-5"));
        assert!(!same_model("claude-sonnet-5-5", "claude-haiku-5-5"));
    }

    #[test]
    fn pregunta_ilegible_se_rechaza_como_en_codex() {
        // Cinco preguntas superan el esquema de AskUserQuestion: no hay tarjeta y la CLI recibe un rechazo.
        let many: Vec<Value> = (0..5).map(|i| json!({ "question": format!("¿{i}?"), "options": [{ "label": "A" }, { "label": "B" }] })).collect();
        assert!(super::super::interact::claude_questions(&json!({ "questions": many })).is_none());
        let line: Value = serde_json::from_str(&question_unreadable_response("r1")).unwrap();
        assert_eq!(line["response"]["request_id"], "r1");
        assert_eq!(line["response"]["response"]["behavior"], "deny");
        assert_eq!(line["response"]["response"]["message"], super::super::interact::UNREADABLE_QUESTIONS);
    }

    #[test]
    fn plan_y_preguntas_en_la_cronologia() {
        let p = normalize_tool("t1", "ExitPlanMode", &json!({ "plan": "# Plan\n1. A" }));
        assert_eq!((p["kind"].as_str(), p["text"].as_str()), (Some("plan_proposal"), Some("# Plan\n1. A")));
        let q = normalize_tool("t2", "AskUserQuestion", &json!({ "questions": [{ "question": "¿A o B?", "header": "X", "multiSelect": false,
            "options": [{ "label": "A", "description": "a" }, { "label": "B", "description": "b" }] }] }));
        assert_eq!(q["kind"], "question");
        assert_eq!(q["questions"][0]["options"][1]["label"], "B");
        assert_eq!(plan_text(&json!({ "plan": "Hacer X" }), None).unwrap().0, "Hacer X");
        assert!(plan_text(&json!({ "planFilePath": "C:/Windows/win.ini" }), None).is_none());
    }

    #[test]
    fn texto_de_resultados() {
        assert_eq!(tool_result_text(&json!("ok")), "ok");
        assert_eq!(tool_result_text(&json!([{"type":"text","text":"a"},{"type":"text","text":"b"}])), "a\nb");
    }

    #[test]
    fn distingue_un_comando_rechazado_de_un_error() {
        let mut state = RunState::default();
        state.upsert(normalize_tool("t1", "Bash", &json!({"command":"node --version"})));
        let block = json!({"type":"tool_result","tool_use_id":"t1","content":"rechazado","is_error":true});
        assert_eq!(normalize_tool_result(&state, &block).unwrap()["status"], "failed");

        state.declined_claude_tools.insert("t1".into());
        let update = normalize_tool_result(&state, &block).unwrap();
        assert_eq!(update["status"], "declined");
        assert_eq!(update["output"], "rechazado");
        assert_eq!(update["exitCode"], Value::Null);
    }

    #[test]
    fn comandos_con_codigo_de_salida_y_duracion_como_codex() {
        let mut state = RunState::default();
        let mut tool = normalize_tool("t1", "Bash", &json!({"command":"npm test"}));
        tool["startedAt"] = json!(crate::util::now_ms() - 1500);
        state.upsert(tool);
        let failed = json!({"type":"tool_result","tool_use_id":"t1","content":"Exit code 2
npm ERR! test failed","is_error":true});
        let update = normalize_tool_result(&state, &failed).unwrap();
        assert_eq!(update["exitCode"], 2);
        assert!(update["durationMs"].as_i64().unwrap() >= 1500);
        let ok = json!({"type":"tool_result","tool_use_id":"t1","content":"ok","is_error":false});
        assert_eq!(normalize_tool_result(&state, &ok).unwrap()["exitCode"], 0);
        let unknown = json!({"type":"tool_result","tool_use_id":"t1","content":"Command timed out","is_error":true});
        assert_eq!(normalize_tool_result(&state, &unknown).unwrap()["exitCode"], Value::Null);
        assert_eq!(exit_code_of("Error: Exit code 127"), Some(127));
    }

    #[test]
    fn write_de_archivo_nuevo_se_presenta_como_creado() {
        let mut state = RunState::default();
        state.upsert(normalize_tool("w1", "Write", &json!({"file_path":"src/nuevo.ts","content":"a
b
"})));
        let created = json!({"type":"tool_result","tool_use_id":"w1","content":"File created successfully at: src/nuevo.ts"});
        let update = normalize_tool_result(&state, &created).unwrap();
        assert_eq!(update["changes"][0]["kind"], "add");
        assert_eq!(update["changes"][0]["newText"], "a
b
");
        let updated = json!({"type":"tool_result","tool_use_id":"w1","content":"The file src/nuevo.ts has been updated."});
        assert!(normalize_tool_result(&state, &updated).unwrap().get("changes").is_none());
    }

    /// Turno de Claude registrado en la base, sin proceso: el parser recibe los eventos directamente.
    #[cfg(not(target_os = "macos"))]
    fn parser_run(sim: &crate::agents::sim_tests::Sim, text: &str) -> Arc<Run> {
        let req = crate::agents::SendRequest {
            conversation_id: sim.conversation.clone(), agent: "claude".into(), model: "haiku".into(), effort: None,
            text: text.into(), attachments: vec![], speed: None, permissions: None, purpose: None, work_mode: None,
            approved_plan: None, review: None, provider_command: false, ahead_of_queue: false, interrupted: None,
        };
        let (_u, asst) = sim.studio.db.start_messages(&req, None, &Value::Null, &[]).unwrap().unwrap();
        Arc::new(Run {
            id: crate::util::new_id(),
            conversation_id: sim.conversation.clone(),
            message_id: asst.id.clone(),
            agent: "claude".into(),
            model: "haiku".into(),
            effort: None,
            account_id: None,
            config_dir: None,
            queue_entry: None,
            resolved_request_model: None,
            effective_effort: None,
            speed: None,
            permissions: None,
            plan_mode: false,
            review: None,
            raw_prompt: None,
            state: parking_lot::Mutex::new(RunState::default()),
            delivery: parking_lot::Mutex::new(Default::default()),
            control: parking_lot::Mutex::new(Control::None),
            cancel_requested: std::sync::atomic::AtomicBool::new(false),
            approval_io: tokio::sync::Mutex::new(()),
            finished: std::sync::atomic::AtomicBool::new(false),
            persistence_pending: std::sync::atomic::AtomicBool::new(false),
            ready: std::sync::atomic::AtomicBool::new(false),
            steerable: std::sync::atomic::AtomicBool::new(false),
            quota_exhausted: std::sync::atomic::AtomicBool::new(false),
            compaction_epoch: std::sync::atomic::AtomicU32::new(0),
            bot: None,
            started_at: std::time::Instant::now(),
        })
    }

    /// Capturas reales de `claude` 2.1.356 con `claude-haiku-5-5` / Medio, reducidas a los campos de consumo.
    const MULTISTEP: &str = include_str!("fixtures/claude-2.1.356-multistep.jsonl");
    const BACKGROUND: &str = include_str!("fixtures/claude-2.1.356-background.jsonl");
    const INTERRUPTED: &str = include_str!("fixtures/claude-2.1.356-interrupted.jsonl");

    /// Reproduce una captura y devuelve el consumo tras cada `result`, más el final guardado en SQLite.
    #[cfg(not(target_os = "macos"))]
    fn replay(tag: &str, capture: &str) -> (Vec<Value>, Value) {
        let sim = crate::agents::sim_tests::Sim::new(tag);
        let run = parser_run(&sim, tag);
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut parser = StreamParser::default();
        let mut after = Vec::new();
        for line in capture.lines() {
            let msg: Value = serde_json::from_str(line).unwrap();
            let result = msg["type"] == "result";
            parser.handle(&sim.studio, &run, &tx, msg);
            if result { after.push(run.state.lock().usage.clone()); }
        }
        let saved = sim.studio.db.run_insights(&run.message_id).unwrap().unwrap()["metrics"].clone();
        assert_eq!(saved["inputTokens"], after.last().unwrap()["inputTokens"], "SQLite guarda lo mismo que ve el chat");
        (after, saved)
    }

    #[cfg(not(target_os = "macos"))]
    #[tokio::test]
    async fn consumo_real_de_un_turno_multipaso_con_cache_alta() {
        let (_, usage) = replay("usage-multistep", MULTISTEP);
        // Tres peticiones: solo 6 tokens sin caché de 137 513 de entrada.
        assert_eq!(usage["freshInputTokens"], 6);
        assert_eq!(usage["cachedInputTokens"], 108_472);
        assert_eq!(usage["cacheWriteInputTokens"], 29_035);
        assert_eq!(usage["inputTokens"], 137_513);
        assert_eq!(usage["outputTokens"], 322);
        assert_eq!(usage["totalTokens"], 137_835);
        assert_eq!(usage["turns"], 3);
        assert_eq!(usage["partial"], false);
        assert_eq!(usage["costUsd"], 0.00705332);
        // La ventana ocupada es la de la última petición, no la suma del turno.
        assert_eq!(usage["contextTokens"], 2 + 45_889 + 114 + 7);
    }

    #[cfg(not(target_os = "macos"))]
    #[tokio::test]
    async fn una_tarea_en_segundo_plano_no_borra_el_consumo_ni_el_coste_del_turno() {
        let (after, usage) = replay("usage-background", BACKGROUND);
        assert_eq!(after.len(), 2);
        assert_eq!((after[0]["inputTokens"].as_i64(), after[0]["costUsd"].as_f64()), (Some(91_706), Some(0.00659468)));
        // El segundo `result` solo cubre su tramo; el total coincide con `modelUsage` de la CLI.
        assert_eq!(usage["freshInputTokens"], 6);
        assert_eq!(usage["cachedInputTokens"], 108_670);
        assert_eq!(usage["cacheWriteInputTokens"], 29_963);
        assert_eq!(usage["outputTokens"], 303);
        assert_eq!(usage["turns"], 3);
        assert_eq!(usage["durationMs"], 7_027 + 855);
        assert_eq!(usage["partial"], false);
        assert_eq!(usage["costUsd"], 0.007231400000000001);
        assert_eq!(usage["sessionCostUsd"], 0.007231400000000001);
    }

    #[cfg(not(target_os = "macos"))]
    #[tokio::test]
    async fn entre_dos_resultados_el_coste_ya_conocido_se_conserva() {
        let cut = BACKGROUND.lines().take_while(|l| !l.contains("task-notification")).collect::<Vec<_>>().join("\n");
        let sim = crate::agents::sim_tests::Sim::new("usage-between");
        let run = parser_run(&sim, "corte");
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut parser = StreamParser::default();
        for line in cut.lines() { parser.handle(&sim.studio, &run, &tx, serde_json::from_str(line).unwrap()); }
        let usage = run.state.lock().usage.clone();
        assert_eq!(usage["inputTokens"], 138_639);
        assert_eq!(usage["outputTokens"], 303);
        assert_eq!(usage["costUsd"], 0.00659468);
        assert_eq!(usage["partial"], true, "falta el `result` de la continuación");
    }

    #[cfg(not(target_os = "macos"))]
    #[tokio::test]
    async fn un_turno_interrumpido_conserva_la_entrada_observada_y_la_salida_real() {
        let (_, usage) = replay("usage-interrupted", INTERRUPTED);
        // `result.usage` llega a cero; `message_delta` se quedó en 6 tokens y `modelUsage` informa 1 643.
        assert_eq!(usage["inputTokens"], 45_586);
        assert_eq!(usage["freshInputTokens"], 2);
        assert_eq!(usage["outputTokens"], 1_643);
        assert_eq!(usage["partial"], true);
    }

    #[cfg(not(target_os = "macos"))] // usa el arnés `sim_tests` (App en otro hilo)
    #[tokio::test]
    async fn emite_contexto_y_uso_en_vivo_desde_stream_event() {
        let sim = crate::agents::sim_tests::Sim::new("claude-live-context");
        sim.agent("claude", r#"import {createInterface} from 'node:readline';
          const rl = createInterface({input: process.stdin});
          rl.once('line', () => {
            console.log(JSON.stringify({type:'system',subtype:'init',session_id:'11111111-1111-1111-1111-111111111111',model:'claude-haiku-5-5'}));
            console.log(JSON.stringify({type:'stream_event',event:{type:'message_start',message:{id:'msg_live_1',model:'claude-haiku-5-5',usage:{input_tokens:1200,cache_read_input_tokens:4800,cache_creation_input_tokens:0,output_tokens:2}}}}));
            console.log(JSON.stringify({type:'stream_event',event:{type:'content_block_start',index:0,content_block:{type:'text',text:''}}}));
            console.log(JSON.stringify({type:'stream_event',event:{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Hola'}}}));
            console.log(JSON.stringify({type:'stream_event',event:{type:'message_delta',usage:{output_tokens:45}}}));
            setTimeout(() => {
              console.log(JSON.stringify({type:'assistant',uuid:'22222222-2222-2222-2222-222222222222',message:{id:'msg_live_1',model:'claude-haiku-5-5',usage:{input_tokens:1200,cache_read_input_tokens:4800,cache_creation_input_tokens:0,output_tokens:45},content:[{type:'text',text:'Hola'}]}}));
              console.log(JSON.stringify({type:'result',subtype:'success',session_id:'11111111-1111-1111-1111-111111111111',uuid:'33333333-3333-3333-3333-333333333333',num_turns:1,duration_ms:150,total_cost_usd:0.002,modelUsage:{'claude-haiku-5-5':{contextWindow:200000,maxOutputTokens:16000}},usage:{input_tokens:1200,cache_read_input_tokens:4800,cache_creation_input_tokens:0,output_tokens:45}}));
              process.exit(0);
            }, 60);
          });"#);
        assert_eq!(model_context_window("claude-haiku-5-5"), Some(1_000_000));
        assert_eq!(model_context_window("claude-haiku-5-5-20261001"), Some(1_000_000));
        assert_eq!(model_context_window("haiku-5.5"), Some(1_000_000));
        assert_eq!(model_context_window("haiku 5.5"), Some(1_000_000));
        assert_eq!(model_context_window("claude-opus-5-5[1m]"), Some(1_000_000));
        // 1.0.31: Opus/Sonnet ≥ 4.6, Haiku ≥ 5.5 y sus alias arrancan en 1M; versiones previas conservan 200k.
        for model in ["opus", "sonnet", "opusplan", "haiku", "claude-opus-4-6", "claude-sonnet-4-6-20260115", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] {
            assert_eq!(model_context_window(model), Some(1_000_000), "{model}");
        }
        for model in ["fable", "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6"] {
            assert_eq!(model_context_window(model), Some(1_000_000), "{model}");
        }
        for model in ["claude-haiku-4-5", "haiku-4.5", "haiku 4.5", "claude-3-5-haiku-20241022", "claude-3-haiku-20240307", "haiku-3.5", "haiku 3", "claude-opus-4-5", "claude-sonnet-4-20250514", "claude-opus-4-1", "claude-3-7-sonnet-20250219"] {
            assert_eq!(model_context_window(model), Some(200_000), "{model}");
        }
        let started = sim.send("claude", "hola");
        let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
        let done = sim.until("fin del turno", Duration::from_secs(20), |s| {
            let m = s.message(&msg_id);
            (m.status != "running").then_some(m)
        }).await;
        assert_eq!(done.status, "done");
        // 1.0.24: ocupación = entrada + lectura y creación de caché + salida del último paso.
        assert_eq!(done.usage["contextTokens"], 6045);
        assert_eq!(done.usage["contextWindow"], 200_000);
        assert_eq!(done.usage["outputTokens"], 45);
        // También verificamos directamente que StreamParser emite set_usage incremental antes de `result`.
        let run = parser_run(&sim, "directo");
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut parser = StreamParser { context_window: model_context_window("haiku"), ..Default::default() };
        parser.handle(&sim.studio, &run, &tx, json!({"type":"system","subtype":"init","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","model":"claude-haiku-5-5"}));
        parser.handle(&sim.studio, &run, &tx, json!({"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_inc_1","model":"claude-haiku-5-5","usage":{"input_tokens":500,"cache_read_input_tokens":1500,"cache_creation_input_tokens":100,"output_tokens":1}}}}));
        let live_start = run.state.lock().usage.clone();
        assert_eq!(live_start["contextTokens"], 2101);
        assert_eq!(live_start["contextWindow"], 1_000_000);
        assert_eq!(live_start["outputTokens"], 1);
        parser.handle(&sim.studio, &run, &tx, json!({"type":"stream_event","event":{"type":"message_delta","usage":{"output_tokens":28}}}));
        let live_delta = run.state.lock().usage.clone();
        assert_eq!(live_delta["contextTokens"], 2128);
        assert_eq!(live_delta["outputTokens"], 28);
        assert_eq!(live_delta["freshInputTokens"], 500);
        // Un subagente (parent_tool_use_id o sidechain) nunca sobrescribe la ocupación del hilo principal.
        parser.handle(&sim.studio, &run, &tx, json!({"type":"assistant","parent_tool_use_id":"toolu_1","message":{"id":"msg_sub","model":"claude-haiku-5-5","usage":{"input_tokens":90000,"output_tokens":10},"content":[]}}));
        parser.handle(&sim.studio, &run, &tx, json!({"type":"assistant","isSidechain":true,"message":{"id":"msg_side","model":"claude-haiku-5-5","usage":{"input_tokens":80000,"output_tokens":10},"content":[]}}));
        assert_eq!(run.state.lock().usage["contextTokens"], 2128);
        // Un paso nuevo del hilo principal fija la ocupación con sus cuatro componentes (no se suma al anterior).
        parser.handle(&sim.studio, &run, &tx, json!({"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_inc_2","model":"claude-haiku-5-5","usage":{"input_tokens":10,"cache_read_input_tokens":3000,"cache_creation_input_tokens":0,"output_tokens":5}}}}));
        assert_eq!(run.state.lock().usage["contextTokens"], 3015);
        // En el parser, un paso menor también sustituye al anterior (no es un máximo acumulado); el
        // Studio solo impide que baje dentro de un turno sin compactar (`merge_live_usage`).
        assert_eq!(parser.step_tokens("msg_inc_3", &json!({"input_tokens":5,"cache_read_input_tokens":100,"output_tokens":1})), Some(106));

        // 1.0.30: compactación automática a mitad de turno. El medidor baja al instante a `post_tokens`
        // (también con «reenviar tras compactar» desactivado), la interfaz recibe la época nueva y la
        // siguiente petición, menor que la de antes de compactar, sí se refleja.
        sim.studio.db.set_setting("context.resendAfterCompaction", &json!(false)).unwrap();
        parser.handle(&sim.studio, &run, &tx, json!({"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_big","model":"claude-haiku-5-5","usage":{"input_tokens":2000,"cache_read_input_tokens":180000,"cache_creation_input_tokens":0,"output_tokens":1}}}}));
        assert_eq!(run.state.lock().usage["contextTokens"], 182_001);
        parser.handle(&sim.studio, &run, &tx, json!({"type":"system","subtype":"compact_boundary","compact_metadata":{"trigger":"auto","pre_tokens":182001,"post_tokens":13186}}));
        let after = run.state.lock().usage.clone();
        assert_eq!(after["contextTokens"], 13_186, "la ocupación tras compactar sustituye a la anterior");
        assert_eq!(after["compactionEpoch"], 1);
        assert_eq!(after["contextWindow"], 1_000_000);
        assert!(!run.delivery.lock().compacted, "el reenvío sigue desactivado: solo cambia el medidor");
        parser.handle(&sim.studio, &run, &tx, json!({"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_after","model":"claude-haiku-5-5","usage":{"input_tokens":400,"cache_read_input_tokens":13000,"cache_creation_input_tokens":0,"output_tokens":2}}}}));
        assert_eq!(run.state.lock().usage["contextTokens"], 13_402);
        // Dentro de la época nueva vuelve a regir la protección contra bajadas.
        parser.handle(&sim.studio, &run, &tx, json!({"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_tiny","model":"claude-haiku-5-5","usage":{"input_tokens":1,"output_tokens":1}}}}));
        assert_eq!(run.state.lock().usage["contextTokens"], 13_402);
        let session = sim.studio.db.get_provider_session(&run.conversation_id, "claude").unwrap().unwrap();
        assert_eq!(session.native_context["compaction"]["postTokens"], 13_186);
        let _ = std::fs::remove_dir_all(&sim.dir);
    }

    #[test]
    fn bot_de_equipo_limita_max_turns_y_bloquea_subagentes_anidados() {
        let base_launch = |is_team_turn: bool, assistant: Option<String>, max_turns: Option<u32>| crate::bots::Launch {
            bot_id: "b1".into(),
            revision: 1,
            permission_level: crate::bots::policy::WORKSPACE.into(),
            work_dir: "C:/work".into(),
            protected_paths: vec![],
            deny_commands: false,
            allow_files: true,
            is_team_turn,
            max_turns,
            write_dirs: vec![],
            read_dirs: vec![],
            profile: String::new(),
            reminder: String::new(),
            context_from_seq: 0,
            assistant,
        };
        let solo = base_launch(false, None, Some(24));
        assert_eq!(bot_max_turns_arg(Some(&solo)).as_deref(), Some("24"));
        assert_eq!(bot_max_turns_arg(None), None);
        let solo_cfg: Value = serde_json::from_str(&bot_session_settings(None, Some(&solo)).unwrap()).unwrap();
        let solo_deny = solo_cfg["permissions"]["deny"].as_array().unwrap();
        assert!(!solo_deny.iter().any(|v| v == "Agent" || v == "Task"));

        let team = base_launch(true, None, Some(24));
        let team_cfg: Value = serde_json::from_str(&bot_session_settings(None, Some(&team)).unwrap()).unwrap();
        let team_deny = team_cfg["permissions"]["deny"].as_array().unwrap();
        assert!(team_deny.iter().any(|v| v == "Agent"));
        assert!(team_deny.iter().any(|v| v == "Task"));

        let leader = base_launch(false, Some("leader".into()), Some(8));
        assert_eq!(bot_max_turns_arg(Some(&leader)).as_deref(), Some("8"));
        let leader_cfg: Value = serde_json::from_str(&bot_session_settings(None, Some(&leader)).unwrap()).unwrap();
        let leader_deny = leader_cfg["permissions"]["deny"].as_array().unwrap();
        assert!(leader_deny.iter().any(|v| v == "Agent"));
        assert!(leader_deny.iter().any(|v| v == "Task"));
        assert!(leader_deny.iter().any(|v| v == "Write"));
    }
}
