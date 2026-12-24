//! Comandos Tauri expuestos a la interfaz.

use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};

use crate::agents::{claude, codex, SendRequest, Studio, AGENTS};
use crate::util::{new_id, now_ms};

type Res<T> = Result<T, String>;
type S<'a> = State<'a, Arc<Studio>>;

fn e<E: std::fmt::Display>(err: E) -> String {
    crate::agents::redact_secrets(&format!("{err:#}"))
}

// Los clientes nuevos distinguen explícitamente la configuración CLI (null)
// de una llamada histórica que no especifica cuenta.
fn selected_target(studio: &Studio, agent: &str, selection: Option<crate::agents::queue::AccountSelection>, legacy_id: Option<String>) -> Res<crate::agents::queue::ProviderTarget> {
    match selection {
        Some(selection) => studio.provider_target(agent, selection.account_id.as_deref()),
        None if legacy_id.is_some() => studio.provider_target(agent, legacy_id.as_deref()),
        None => studio.active_provider_target(agent),
    }.map_err(e)
}

/// Lo que el Chat lista: los proyectos y conversaciones de los bots son internos. El filtro va aquí y
/// no en la consulta, porque `reserve_workspace_mutation` necesita ver todas las conversaciones.
pub(crate) fn chat_listing(db: &crate::db::Db) -> anyhow::Result<(Vec<crate::db::Project>, Vec<crate::db::Conversation>)> {
    let (hidden_projects, hidden_conversations) = db.hidden_bot_ids()?;
    let (mut projects, mut conversations) = (db.list_projects()?, db.list_conversations()?);
    projects.retain(|p| !hidden_projects.contains(&p.id));
    conversations.retain(|c| !hidden_conversations.contains(&c.id));
    Ok((projects, conversations))
}

#[tauri::command]
pub async fn bootstrap(app: AppHandle) -> Res<Value> {
    let studio = app.try_state::<Arc<Studio>>().map(|state| state.inner().clone()).ok_or(
        "No se pudieron abrir los datos de Duovra. Cierra otras ventanas de Duovra y comprueba el acceso y el espacio libre de la carpeta de datos antes de reabrir.",
    )?;
    tauri::async_runtime::spawn_blocking(move || {
        let db = &studio.db;
        let (projects, conversations) = chat_listing(db).map_err(e)?;
        // Esta instantánea también se consulta durante la sesión. La limpieza de provisionales
        // pertenece al arranque de Studio: repetir bootstrap no debe borrar el chat abierto.
        Ok(json!({
            "projects": projects,
            "conversations": conversations,
            "worktrees": db.list_worktrees().map_err(e)?,
            // Proyectos dentro de un repositorio Git (comprobación de disco, sin ejecutar Git).
            "gitProjects": projects.iter()
                .filter(|p| std::path::Path::new(&p.path).ancestors().any(|dir| dir.join(".git").exists()))
                .map(|p| p.id.clone()).collect::<Vec<_>>(),
            "settings": db.get_settings().map_err(e)?,
            "restoreNotice": crate::backup::take_notice(db),
            "accounts": db.list_accounts().map_err(e)?,
            "activeRuns": studio.active_runs(),
            "appVersion": app.package_info().version.to_string(),
            "qaMode": if app.config().identifier == crate::qa_isolation::IDENTIFIER {
                Some("fixture")
            } else if app.config().identifier == crate::RC1_QA_IDENTIFIER {
                Some(if std::env::var_os("DUOVRA_RC1_TEST_PROFILE").is_some() { "fixture" } else { "native" })
            } else { None },
        }))
    }).await.map_err(e)?
}

// ---------- Proyectos ----------

#[tauri::command]
pub fn create_project(studio: S<'_>, name: String, path: String) -> Res<Value> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err("La carpeta seleccionada no existe".into());
    }
    let name = if name.trim().is_empty() {
        p.file_name().and_then(|n| n.to_str()).unwrap_or("Proyecto").to_string()
    } else {
        name.trim().to_string()
    };
    let project = studio.db.create_project(&new_id(), &name, &path).map_err(e)?;
    studio.analytics(crate::telemetry::Event::Activation { step: crate::telemetry::ActivationStep::ProjectOpened });
    Ok(serde_json::to_value(project).unwrap())
}

#[tauri::command]
pub fn rename_project(studio: S<'_>, id: String, name: String) -> Res<()> {
    if name.trim().is_empty() {
        return Err("El nombre no puede estar vacío".into());
    }
    studio.db.rename_project(&id, name.trim()).map_err(e)
}

#[tauri::command]
pub fn delete_project(studio: S<'_>, lp: tauri::State<'_, crate::live_preview::LivePreview>, id: String) -> Res<()> {
    // Solo elimina el proyecto de la aplicación; nunca toca la carpeta del disco.
    let _reservation = studio.reserve_workspace_mutation(&id).map_err(e)?;
    // DUO-AUD-0041: un servidor de Live Preview en marcha en el proyecto o en sus worktrees quedaría
    // sin control desde Workbench. Se pide detenerlo antes; nunca se detiene sin que el usuario lo decida.
    let worktrees = studio.db.list_worktrees().map_err(e)?;
    let mut spaces: Vec<&str> = worktrees.iter().filter(|w| w.project_id == id).map(|w| w.id.as_str()).collect();
    spaces.push(&id);
    if lp.servers.running_in(&spaces) {
        return Err(LIVE_PREVIEW_RUNNING.into());
    }
    studio.db.delete_project(&id).map_err(e)
}

const LIVE_PREVIEW_RUNNING: &str = "Detén el servidor de Live Preview de este espacio antes de eliminarlo.";

// ---------- Conversaciones ----------

#[tauri::command]
pub fn create_conversation(studio: S<'_>, project_id: String, title: Option<String>, worktree_id: Option<String>) -> Res<Value> {
    let title = title.as_deref().map(str::trim).filter(|t| !t.is_empty());
    let conv = studio.db.create_conversation_in(&new_id(), &project_id, title, worktree_id.as_deref()).map_err(e)?;
    Ok(serde_json::to_value(conv).unwrap())
}

#[tauri::command]
pub fn rename_conversation(studio: S<'_>, id: String, title: String) -> Res<()> {
    if title.trim().is_empty() {
        return Err("El título no puede estar vacío".into());
    }
    studio.db.rename_conversation(&id, title.trim()).map_err(e)
}

#[tauri::command]
pub fn delete_conversation(studio: S<'_>, id: String) -> Res<()> {
    let project = studio.db.get_conversation(&id).map_err(e)?.project_id;
    let _reservation = studio.reserve_workspace_mutation(&project).map_err(e)?;
    if studio.active_runs().iter().any(|r| r["conversationId"] == id.as_str()) {
        return Err("Detén la ejecución activa antes de eliminar la conversación".into());
    }
    studio.db.delete_conversation(&id).map_err(e)
}

/// Descarta un chat provisional que se abandona sin contenido. Nunca borra uno con mensajes,
/// borrador, adjuntos, encargos o sesiones de proveedor.
#[tauri::command]
pub fn discard_empty_conversation(studio: S<'_>, id: String) -> Res<bool> {
    if studio.active_runs().iter().any(|r| r["conversationId"] == id.as_str()) {
        return Ok(false);
    }
    studio.db.discard_empty_conversation(&id).map_err(e)
}

#[tauri::command]
pub fn set_conversation_permissions(
    studio: S<'_>, conversation_id: String, agent: String, permissions: crate::agents::Permissions,
) -> Res<()> {
    permissions.validate(&agent).map_err(e)?;
    let value = serde_json::to_value(&permissions).map_err(e)?;
    studio.db.set_conversation_permissions(&conversation_id, &agent, &value).map_err(e)
}

#[derive(Serialize)]
pub struct ConversationHistory {
    messages: Vec<crate::db::Message>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sessions: Option<Vec<crate::db::ProviderSession>>,
}

#[tauri::command]
pub async fn list_messages(studio: S<'_>, conversation_id: String, include_sessions: Option<bool>) -> Res<ConversationHistory> {
    let db = studio.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Ok(ConversationHistory {
            messages: db.list_messages(&conversation_id).map_err(e)?,
            sessions: include_sessions.unwrap_or(true)
                .then(|| db.list_provider_sessions(&conversation_id))
                .transpose().map_err(e)?,
        })
    }).await.map_err(e)?
}

#[tauri::command]
pub async fn search_conversations(studio: S<'_>, query: String) -> Res<Vec<Value>> {
    let db = studio.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.search_conversations(&query)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
pub async fn set_draft(studio: S<'_>, conversation_id: String, draft: String) -> Res<()> {
    studio.db.set_draft(&conversation_id, &draft).map_err(e)
}

#[tauri::command]
pub fn set_draft_attachments(studio: S<'_>, grants: State<'_, crate::grants::Attachments>, conversation_id: String, paths: Vec<String>) -> Res<()> {
    // DUO-SEC-0003: el borrador solo admite rutas elegidas o arrastradas por el usuario, o las que ya
    // contenía. Así un borrador guardado también es una fuente fiable para `inspect_attachments`.
    let saved = studio.db.get_conversation(&conversation_id).map(|c| c.draft_attachments).unwrap_or_default();
    if let Some(unknown) = paths.iter().find(|p| !attachment_known(&grants, &saved, p)) {
        return Err(format!("Adjunto no autorizado: {unknown}. Añádelo con el botón de adjuntar o arrastrándolo a la ventana."));
    }
    studio.db.set_draft_attachments(&conversation_id, &paths).map_err(e)
}

#[tauri::command]
pub async fn set_conversation_prefs(studio: S<'_>, conversation_id: String, agent: String, model: String, effort: Option<String>) -> Res<()> {
    studio
        .db
        .set_conversation_prefs(&conversation_id, &agent, &model, effort.as_deref())
        .map_err(e)
}

#[tauri::command]
pub fn forget_provider_session(studio: S<'_>, conversation_id: String, agent: String) -> Res<()> {
    studio.db.delete_provider_session(&conversation_id, &agent).map_err(e)
}

// ---------- Ajustes ----------

#[tauri::command]
pub async fn set_setting(studio: S<'_>, key: String, value: Value) -> Res<()> {
    if let Some(agent) = key.strip_prefix("accounts.active.").filter(|agent| AGENTS.contains(agent)) {
        studio.persist_active_provider(agent, &value).map_err(e)?;
    } else {
        studio.db.set_setting(&key, &value).map_err(e)?;
    }
    if key == "telemetry.excluded" {
        if let Some(t) = studio.app.try_state::<crate::telemetry::Telemetry>() {
            t.set_excluded(value.as_bool().unwrap_or(false))
                .await
                .map_err(|err| e(anyhow::anyhow!(err)))?;
        }
    }
    if key.starts_with("agents.codex.") {
        studio.restart_codex().await;
    }
    // El registro ya distingue ejecutable, versión y cuenta; esto solo obliga a confirmar de nuevo.
    for agent in AGENTS {
        if key.starts_with(&format!("agents.{agent}.")) || key == format!("accounts.active.{agent}") {
            studio.registry.expire(agent);
        }
    }
    Ok(())
}

// ---------- Agentes ----------

#[tauri::command]
pub async fn detect_agents(studio: S<'_>) -> Res<Value> {
    let (claude, codex, google) = tokio::join!(
        crate::detect::detect("claude", studio.db.get_setting_str("agents.claude.path")),
        crate::detect::detect("codex", studio.db.get_setting_str("agents.codex.path")),
        crate::detect::detect("google", studio.db.get_setting_str("agents.google.path")),
    );
    let c = claude.get("installed").and_then(Value::as_bool).unwrap_or(false);
    let x = codex.get("installed").and_then(Value::as_bool).unwrap_or(false);
    let g = google.get("installed").and_then(Value::as_bool).unwrap_or(false);
    let count = usize::from(c) + usize::from(x) + usize::from(g);
    let combo = match (count, c, x, g) {
        (0, ..) => crate::telemetry::CliCombo::None,
        (3, ..) => crate::telemetry::CliCombo::AllThree,
        (2, ..) => crate::telemetry::CliCombo::TwoAgents,
        (1, true, _, _) => crate::telemetry::CliCombo::ClaudeOnly,
        (1, _, true, _) => crate::telemetry::CliCombo::CodexOnly,
        _ => crate::telemetry::CliCombo::GoogleOnly,
    };
    if let Some(telemetry) = studio.app.try_state::<crate::telemetry::Telemetry>() {
        telemetry.set_cli_combo(combo);
    }
    Ok(json!([claude, codex, google]))
}

#[tauri::command]
pub async fn check_cli_updates(
    studio: S<'_>,
    cache: State<'_, crate::cli_updates::CliUpdateCache>,
    force: Option<bool>,
) -> Res<Vec<crate::cli_updates::CliUpdateInfo>> {
    Ok(crate::cli_updates::check_updates(studio.inner(), cache.inner(), force.unwrap_or(false)).await)
}

#[tauri::command]
pub async fn update_cli(
    studio: S<'_>,
    cache: State<'_, crate::cli_updates::CliUpdateCache>,
    agent: String,
) -> Res<crate::cli_updates::CliUpdateResult> {
    let res = crate::cli_updates::update_cli(studio.inner(), cache.inner(), &agent).await?;
    if res.ok {
        studio.analytics(crate::telemetry::Event::Feature { feature: crate::telemetry::Feature::CliUpdate });
    } else if !res.blocked_by_active_run {
        studio.analytics(crate::telemetry::Event::Error { error: crate::telemetry::ErrorKind::CliUpdateFail });
        studio.analytics(crate::telemetry::Event::FailedOperation { operation: crate::telemetry::Operation::CliUpdate });
    }
    Ok(res)
}

#[tauri::command]
pub async fn agent_models(studio: S<'_>, agent: String, refresh: Option<bool>, account_selection: Option<crate::agents::queue::AccountSelection>) -> Res<Value> {
    let studio = studio.inner().clone();
    let target = selected_target(&studio, &agent, account_selection, None)?;
    crate::agents::capabilities::catalog(&studio, &agent, refresh.unwrap_or(false), target).await.map_err(e)
}

/// Registro de capacidades de un agente (Ajustes → Agentes y modelos). Bajo demanda y en caché.
#[tauri::command]
pub async fn agent_capabilities(studio: S<'_>, agent: String, refresh: Option<bool>, account_selection: Option<crate::agents::queue::AccountSelection>) -> Res<Value> {
    let studio = studio.inner().clone();
    let target = selected_target(&studio, &agent, account_selection, None)?;
    Ok(crate::agents::capabilities::report(&studio, &agent, refresh.unwrap_or(false), target).await)
}

#[tauri::command]
pub async fn agent_account(studio: S<'_>, agent: String, account_id: Option<String>, account_selection: Option<crate::agents::queue::AccountSelection>) -> Res<Value> {
    let studio = studio.inner().clone();
    let target = selected_target(&studio, &agent, account_selection, account_id)?;
    match agent.as_str() {
        "codex" => codex::account_status(&studio, target.config_dir).await.map_err(e),
        "claude" => {
            let status = claude::auth_status_for(&studio, target.config_dir.as_deref()).await.map_err(e)?;
            Ok(json!({ "status": status }))
        }
        // Sin lectura de identidad: la sesión se comprueba al listar modelos (`agy models`).
        "google" => Ok(json!({ "status": { "loggedIn": null, "authMethod": "google" } })),
        other => crate::provider::Provider::runnable(other).map(|_| json!(null)).map_err(e),
    }
}

#[tauri::command]
pub async fn codex_rate_limits(studio: S<'_>, account_selection: Option<crate::agents::queue::AccountSelection>) -> Res<Value> {
    let studio = studio.inner().clone();
    let target = selected_target(&studio, "codex", account_selection, None)?;
    codex::rate_limits(&studio, target.config_dir).await.map_err(e)
}

#[tauri::command]
pub async fn start_login(studio: S<'_>, agent: String, account_id: Option<String>, account_selection: Option<crate::agents::queue::AccountSelection>) -> Res<Value> {
    let studio = studio.inner().clone();
    let target = selected_target(&studio, &agent, account_selection, account_id)?;
    match agent.as_str() {
        "codex" => codex::start_login(&studio, target.config_dir).await.map_err(e),
        "claude" => {
            claude::open_login_terminal(&studio, target.config_dir.as_deref()).map_err(e)?;
            Ok(json!({ "terminal": true }))
        }
        "google" => Err("Inicia sesión ejecutando «agy» en una terminal: Duovra usa la sesión de Antigravity CLI.".into()),
        other => crate::provider::Provider::runnable(other).map(|_| json!(null)).map_err(e),
    }
}

/// Estadísticas a pantalla completa (1.0.20): solo lectura sobre el esquema v2, con filtros.
#[tauri::command]
pub async fn stats_overview(studio: S<'_>, filter: crate::db::stats::StatsFilter) -> Res<Value> {
    studio.db.stats_overview(&filter).map_err(e)
}

/// Estadísticas aisladas de Bots (1.0.35): solo lectura, sin contaminar las métricas del Chat.
#[tauri::command]
pub async fn bots_stats_overview(studio: S<'_>, filter: crate::db::stats::StatsFilter) -> Res<Value> {
    studio.db.bots_stats_overview(&filter).map_err(e)
}

#[tauri::command]
pub async fn usage_summary(studio: S<'_>, days: Option<i64>) -> Res<Value> {
    let days = days.unwrap_or(30).clamp(0, 365);
    let since = if days == 0 { 0 } else { now_ms() - days * 86_400_000 };
    Ok(json!({ "days": days, "rows": studio.db.usage_summary(since).map_err(e)? }))
}

#[tauri::command]
pub async fn run_insights(studio: S<'_>, message_id: String) -> Res<Option<Value>> {
    studio.db.run_insights(&message_id).map_err(e)
}

#[tauri::command]
pub async fn insights_timeline(studio: S<'_>, scope: crate::db::insights::TimelineScope) -> Res<Vec<Value>> {
    studio.db.insights_timeline(&scope).map_err(e)
}

#[tauri::command]
pub async fn insights_usage(studio: S<'_>, scope: crate::db::insights::UsageScope) -> Res<Vec<Value>> {
    studio.db.insights_usage(&scope, now_ms()).map_err(e)
}

// ---------- Cuentas ----------

/// Selector nativo de la carpeta de configuración de una cuenta (DUO-SEC-0002). La carpeta elegida
/// queda autorizada para un único `add_account`; la interfaz ya no puede proponer rutas libres.
#[tauri::command]
pub async fn pick_account_dir(app: AppHandle, grants: State<'_, crate::grants::AccountDirs>, title: String) -> Res<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app.dialog().file().set_title(title.chars().take(120).collect::<String>()).blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(e)?;
    grants.0.grant([path.clone()]);
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Comprueba en el backend la carpeta de una cuenta nueva (DUO-SEC-0002): ruta absoluta elegida
/// con el selector nativo en esta sesión. Las compilaciones de depuración admiten además las rutas
/// que preparan los scripts de QA locales (`scripts/qa/*-webview.mjs`); la build publicada, no.
fn account_dir(grants: &crate::grants::AccountDirs, dir: &str) -> Res<PathBuf> {
    let path = PathBuf::from(dir);
    if !path.is_absolute() {
        return Err("La carpeta de la cuenta debe ser una ruta absoluta.".into());
    }
    if !grants.0.take(&path) && !cfg!(debug_assertions) {
        return Err("Elige la carpeta de la cuenta con el selector de Duovra.".into());
    }
    match std::fs::metadata(&path) {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => return Err("La ruta elegida no es una carpeta.".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => std::fs::create_dir_all(&path).map_err(e)?,
        Err(error) => return Err(e(error)),
    }
    Ok(path)
}

#[tauri::command]
pub fn add_account(studio: S<'_>, grants: State<'_, crate::grants::AccountDirs>, agent: String, label: String, config_dir: Option<String>) -> Res<Value> {
    if !AGENTS.contains(&agent.as_str()) {
        return Err("Agente desconocido".into());
    }
    if agent == "google" {
        return Err("Google usa la sesión de Antigravity CLI del usuario: no admite perfiles de cuenta en Duovra.".into());
    }
    let dir = config_dir.filter(|d| !d.trim().is_empty());
    if let Some(d) = &dir {
        account_dir(&grants, d)?;
    }
    let id = new_id();
    studio.db.add_account(&id, &agent, label.trim(), dir.as_deref()).map_err(e)?;
    Ok(json!({ "accounts": studio.db.list_accounts().map_err(e)? }))
}

#[tauri::command]
pub async fn remove_account(studio: S<'_>, id: String) -> Res<Value> {
    studio.remove_inactive_account(&id).map_err(e)?;
    Ok(json!({ "accounts": studio.db.list_accounts().map_err(e)? }))
}

// ---------- Ejecuciones ----------

#[tauri::command]
pub fn send_message(studio: S<'_>, request: SendRequest) -> Res<Value> {
    studio.inner().send(request).map_err(e)
}

#[tauri::command]
pub async fn submit_message(
    studio: S<'_>, id: String, request: SendRequest, account_id: Option<String>,
    continuation: Option<(String, i64, String)>,
) -> Res<Value> {
    if let Some((message_id, blocked_until, provider_account_id)) = continuation {
        return studio.inner().continue_after_quota(request, account_id.as_deref(), &message_id, blocked_until, &provider_account_id).await.map_err(e);
    }
    studio.inner().submit(&id, request, account_id.as_deref()).await.map_err(e)
}

#[tauri::command]
pub fn message_queue(studio: S<'_>, conversation_id: String) -> Res<crate::db::queue::QueueView> {
    studio.db.queue(&conversation_id).map_err(e)
}

#[tauri::command]
pub async fn enqueue_message(studio: S<'_>, id: String, request: SendRequest, account_id: Option<String>, defer: Option<bool>) -> Res<crate::db::queue::QueueView> {
    studio.inner().enqueue(&id, request, account_id.as_deref(), defer.unwrap_or(false)).await.map_err(e)
}

#[tauri::command]
pub async fn edit_queued_message(studio: S<'_>, id: String, request: SendRequest, replace_target: bool, account_id: Option<String>) -> Res<crate::db::queue::QueueView> {
    let view = studio.inner().edit_queued(&id, request, replace_target, account_id.as_deref()).await.map_err(e)?;
    studio.analytics(crate::telemetry::Event::Feature { feature: crate::telemetry::Feature::QueueEdit });
    Ok(view)
}

#[tauri::command]
pub fn update_message_queue(studio: S<'_>, conversation_id: String, action: crate::db::queue::QueueAction) -> Res<crate::db::queue::QueueView> {
    studio.inner().update_queue(&conversation_id, action).map_err(e)
}

#[tauri::command]
pub async fn reconcile_queued_message(studio: S<'_>, conversation_id: String, id: String) -> Res<String> {
    studio.inner().reconcile_queued(&conversation_id, &id).await.map_err(e)
}

#[tauri::command]
pub async fn steer_run(studio: S<'_>, run_id: String, text: String, attachments: Vec<String>) -> Res<String> {
    studio.inner().steer(&run_id, text, attachments).await.map(str::to_owned).map_err(e)
}

/// Enviar ya un encargo de la cola, con la configuración con la que se encoló.
#[tauri::command]
pub async fn redirect_queued_message(studio: S<'_>, conversation_id: String, id: String) -> Res<Value> {
    studio.inner().redirect_queued(&conversation_id, &id).await.map_err(e)
}

/// Interrumpir y continuar (1.0.11, fase 5): detiene la ejecución, espera su cierre y envía el mensaje.
#[tauri::command]
pub async fn interrupt_and_submit(studio: S<'_>, run_id: String, request: SendRequest, account_id: Option<String>) -> Res<Value> {
    studio.inner().interrupt_and_submit(&run_id, request, account_id.as_deref()).await.map_err(e)
}

#[tauri::command]
pub async fn cancel_run(studio: S<'_>, run_id: String) -> Res<()> {
    studio.cancel(&run_id).await.map_err(e)
}

#[tauri::command]
pub async fn respond_approval(studio: S<'_>, approval_id: String, decision: String) -> Res<()> {
    studio.respond_approval(&approval_id, &decision).await.map_err(e)
}

// ---------- Planes y preguntas (1.0.11, fase 4) ----------

#[tauri::command]
pub fn set_conversation_work_mode(studio: S<'_>, conversation_id: String, agent: String, mode: String) -> Res<()> {
    studio.db.set_conversation_work_mode(&conversation_id, &agent, &mode).map_err(e)
}

#[tauri::command]
pub fn list_interactions(studio: S<'_>, conversation_id: String) -> Res<Vec<crate::db::interactions::Interaction>> {
    studio.db.list_interactions(&conversation_id).map_err(e)
}

#[tauri::command]
pub fn pending_interactions(studio: S<'_>) -> Res<Vec<serde_json::Value>> {
    studio.db.pending_interactions().map_err(e)
}

#[tauri::command]
pub async fn answer_question(studio: S<'_>, interaction_id: String, answers: Vec<crate::agents::interact::Answer>) -> Res<()> {
    studio.answer_question(&interaction_id, answers).await.map_err(e)
}

#[tauri::command]
pub async fn dismiss_question(studio: S<'_>, interaction_id: String) -> Res<()> {
    studio.dismiss_question(&interaction_id).await.map_err(e)
}

#[tauri::command]
pub async fn decide_plan(
    studio: S<'_>, interaction_id: String, action: String, feedback: Option<String>, request: Option<SendRequest>,
    account_selection: Option<crate::agents::queue::AccountSelection>,
) -> Res<serde_json::Value> {
    studio.inner().decide_plan(&interaction_id, &action, feedback, request, account_selection).await.map_err(e)
}

// ---------- Archivos (panel de consulta) ----------

use crate::workspace::{BranchReview, DiffScope, Document, GitAction, GitDiff, GitOptions, GitOutcome, GitStatus, Listing, OpenWith, Workspace};

/// Raíz de un espacio de Workbench: el id de un proyecto (directorio principal) o de un worktree.
fn project_path(studio: &Studio, space_id: &str) -> Res<String> {
    studio.db.space_root(space_id).map_err(e)
}

#[tauri::command]
pub async fn workspace_list(studio: S<'_>, project_id: String, path: String) -> Res<Listing> {
    let root = project_path(&studio, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || Workspace::open(&root)?.list(&path)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
pub async fn workspace_catalog(studio: S<'_>, project_id: String) -> Res<Listing> {
    let root = project_path(&studio, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || Workspace::open(&root)?.catalog()).await.map_err(e)?.map_err(e)
}

#[tauri::command]
pub async fn workspace_read(studio: S<'_>, project_id: String, path: String, revision: Option<String>) -> Res<Option<Document>> {
    let root = project_path(&studio, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || Workspace::open(&root)?.read_if_changed(&path, revision.as_deref())).await.map_err(e)?.map_err(e)
}

/// Abre un archivo del espacio fuera de Duovra (1.0.38): con su aplicación, en el editor de texto o, si
/// abrirlo podría ejecutarlo, mostrándolo en su carpeta. Devuelve cuál de las tres.
#[tauri::command]
pub async fn workspace_open_external(app: AppHandle, studio: S<'_>, project_id: String, path: String) -> Res<OpenWith> {
    use tauri_plugin_opener::OpenerExt;
    let root = project_path(&studio, &project_id)?;
    let (file, with) = tauri::async_runtime::spawn_blocking(move || Workspace::open(&root)?.external(&path)).await.map_err(e)?.map_err(e)?;
    let target = file.to_string_lossy();
    match with {
        OpenWith::Default => app.opener().open_path(target, None::<&str>),
        OpenWith::Editor => app.opener().open_path(target, Some(if cfg!(windows) { "notepad.exe" } else { "TextEdit" })),
        OpenWith::Reveal => app.opener().reveal_item_in_dir(&file),
    }.map_err(e)?;
    Ok(with)
}

#[tauri::command]
pub async fn workspace_git_status(studio: S<'_>, project_id: String, untracked: Option<bool>, status_paths: Option<Vec<String>>) -> Res<GitStatus> {
    let root = project_path(&studio, &project_id)?;
    Workspace::open(&root).map_err(e)?.git_status_paths(untracked, status_paths.as_deref().unwrap_or_default()).await.map_err(e)
}

#[tauri::command]
pub async fn workspace_git_apply(studio: S<'_>, project_id: String, action: GitAction, paths: Vec<String>, options: Option<GitOptions>) -> Res<GitOutcome> {
    let root = project_path(&studio, &project_id)?;
    let ws = Workspace::open(&root).map_err(e)?;
    let options = options.unwrap_or_default();
    match action {
        GitAction::Commit => Ok(GitOutcome { commit: Some(ws.git_commit(&options.message, options.allow_default_branch).await.map_err(e)?), push: None }),
        GitAction::Push => Ok(GitOutcome { commit: None, push: Some(ws.git_push(options.confirmed).await.map_err(e)?) }),
        _ => ws.git_apply(action, &paths).await.map(|_| GitOutcome::default()).map_err(e),
    }
}

/// Revisión de la rama actual frente a su base (1.0.28): archivos y commits propios.
#[tauri::command]
pub async fn workspace_git_branch(studio: S<'_>, project_id: String) -> Res<BranchReview> {
    let root = project_path(&studio, &project_id)?;
    Workspace::open(&root).map_err(e)?.git_branch_review().await.map_err(e)
}

#[tauri::command]
pub async fn workspace_git_commit_diff(studio: S<'_>, project_id: String, sha: String) -> Res<GitDiff> {
    let root = project_path(&studio, &project_id)?;
    Workspace::open(&root).map_err(e)?.git_commit_diff(&sha).await.map_err(e)
}

/// `true` si GitHub CLI (`gh`) está instalado: solo entonces se ofrece «Crear PR» (1.0.28).
#[tauri::command]
pub async fn gh_available() -> Res<bool> {
    Ok(tauri::async_runtime::spawn_blocking(|| crate::detect::gh_executable().is_some()).await.map_err(e)?)
}

/// Abre el formulario de PR de GitHub en el navegador (`gh pr create --web`). No crea nada por sí
/// mismo: el usuario revisa y envía el PR en GitHub.
#[tauri::command]
pub async fn workspace_gh_pr(studio: S<'_>, project_id: String) -> Res<()> {
    let root = project_path(&studio, &project_id)?;
    crate::detect::gh_pr_create_web(std::path::Path::new(&root)).await.map_err(e)
}

/// Contador del icono de la aplicación con las sesiones que esperan al usuario (1.0.28).
#[tauri::command]
pub fn set_attention_badge(window: tauri::WebviewWindow, count: u32) {
    crate::badge::apply(&window, count);
}

#[tauri::command]
pub async fn workspace_git_diff(studio: S<'_>, project_id: String, path: String, scope: DiffScope) -> Res<GitDiff> {
    let root = project_path(&studio, &project_id)?;
    let ws = Workspace::open(&root).map_err(|err| {
        studio.analytics(crate::telemetry::Event::Error { error: crate::telemetry::ErrorKind::GitDiffFail });
        e(err)
    })?;
    ws.git_diff(&path, scope).await.map_err(|err| {
        studio.analytics(crate::telemetry::Event::Error { error: crate::telemetry::ErrorKind::GitDiffFail });
        e(err)
    })
}

/// Datos reales de los adjuntos para explicar su tratamiento antes de enviar (AUD-005).
/// Solo metadatos: no lee el contenido. DUO-SEC-0003: solo de rutas conocidas (ver
/// `attachment_known`); el resto se marca `unavailable` sin consultar el sistema de archivos.
#[tauri::command]
pub async fn inspect_attachments(studio: S<'_>, grants: State<'_, crate::grants::Attachments>, conversation_id: String, paths: Vec<String>) -> Res<Value> {
    let saved = studio.db.get_conversation(&conversation_id).map(|c| c.draft_attachments).unwrap_or_default();
    let list: Vec<Value> = paths
        .iter()
        .map(|p| if !attachment_known(&grants, &saved, p) {
            json!({ "path": p, "unavailable": true })
        } else {
            match std::fs::metadata(p) {
                Ok(m) => json!({ "path": p, "exists": true, "isDir": m.is_dir(), "size": m.len() }),
                Err(_) => json!({ "path": p, "exists": false, "isDir": false, "size": 0 }),
            }
        })
        .collect();
    Ok(Value::Array(list))
}

/// Selector nativo de adjuntos (DUO-SEC-0003): registra las rutas elegidas por el usuario.
#[tauri::command]
pub async fn pick_attachments(app: AppHandle, grants: State<'_, crate::grants::Attachments>, title: String) -> Res<Vec<String>> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app.dialog().file().set_title(title.chars().take(120).collect::<String>()).blocking_pick_files() else {
        return Ok(Vec::new());
    };
    let paths = picked.into_iter().map(|p| p.into_path()).collect::<Result<Vec<_>, _>>().map_err(e)?;
    grants.0.grant(paths.iter().cloned());
    Ok(paths.into_iter().map(|p| p.to_string_lossy().into_owned()).collect())
}

/// Imagen pegada en el compositor (Ctrl+V, 1.0.23). Se valida como imagen, se guarda como PNG en la
/// caché de la aplicación con nombre por contenido y queda autorizada como adjunto, igual que lo
/// elegido en el selector o arrastrado. Solo se conservan las más recientes.
#[tauri::command]
pub fn save_pasted_image(app: AppHandle, grants: State<'_, crate::grants::Attachments>, data: String) -> Res<String> {
    use base64::Engine;
    use std::hash::{Hash, Hasher};
    const MAX_BYTES: usize = 25 * 1024 * 1024;
    if data.len() > MAX_BYTES / 3 * 4 + 4 {
        return Err("La imagen pegada es demasiado grande (máximo 25 MB).".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|_| "La imagen pegada no es válida.".to_string())?;
    let image = image::load_from_memory(&bytes).map_err(|_| "El portapapeles no contiene una imagen compatible (PNG, JPEG o WebP).".to_string())?;
    let mut png = std::io::Cursor::new(Vec::new());
    image.write_to(&mut png, image::ImageFormat::Png).map_err(e)?;
    let png = png.into_inner();
    let dir = pasted_dir(&app)?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    png.hash(&mut hasher);
    let path = dir.join(format!("captura-{:016x}.png", hasher.finish()));
    if !path.exists() {
        std::fs::write(&path, &png).map_err(e)?;
    }
    prune_pasted(&dir, &path);
    grants.0.grant([path.clone()]);
    Ok(path.to_string_lossy().into_owned())
}

/// Pegado largo como adjunto de texto (1.0.27). Se limpia (saltos de línea `\n`, sin secuencias ANSI
/// ni caracteres de control salvo el tabulador), se guarda como `.txt` en la misma caché que las
/// capturas pegadas, con nombre por contenido, y queda autorizado como adjunto.
#[tauri::command]
pub fn save_pasted_text(app: AppHandle, grants: State<'_, crate::grants::Attachments>, text: String) -> Res<String> {
    use std::hash::{Hash, Hasher};
    const MAX_BYTES: usize = 16 * 1024 * 1024;
    if text.len() > MAX_BYTES {
        return Err("El texto pegado es demasiado grande (máximo 16 MB).".into());
    }
    let clean = clean_pasted_text(&text);
    if clean.trim().is_empty() {
        return Err("El texto pegado está vacío.".into());
    }
    let dir = pasted_dir(&app)?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    clean.hash(&mut hasher);
    let path = dir.join(format!("pegado-{:016x}.txt", hasher.finish()));
    if !path.exists() {
        std::fs::write(&path, clean.as_bytes()).map_err(e)?;
    }
    prune_pasted(&dir, &path);
    grants.0.grant([path.clone()]);
    Ok(path.to_string_lossy().into_owned())
}

pub(crate) fn clean_pasted_text(text: &str) -> String {
    let unified = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = String::with_capacity(unified.len() + 1);
    for line in unified.split('\n') {
        let line = crate::live_preview::server::strip_ansi(line);
        out.extend(line.chars().filter(|c| *c == '\t' || !c.is_control()));
        out.push('\n');
    }
    let trimmed = out.trim_end_matches('\n').len();
    out.truncate(trimmed);
    out.push('\n');
    out
}

fn pasted_dir(app: &AppHandle) -> Res<PathBuf> {
    let dir = match crate::qa_isolation::current() {
        Some(session) => session.root.join("cache/pasted"),
        None => app.path().app_cache_dir().map_err(e)?.join("pasted"),
    };
    std::fs::create_dir_all(&dir).map_err(e)?;
    Ok(dir)
}

/// Conserva solo los pegados más recientes; un borrador que aún cite uno retirado mostrará «No encontrado».
fn prune_pasted(dir: &std::path::Path, keep: &std::path::Path) {
    const KEPT: usize = 40;
    if let Ok(entries) = std::fs::read_dir(dir) {
        let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries.flatten()
            .filter_map(|entry| Some((entry.metadata().ok()?.modified().ok()?, entry.path())))
            .collect();
        files.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, old) in files.iter().skip(KEPT) {
            if old != keep { let _ = std::fs::remove_file(old); }
        }
    }
}

/// Editar y reenviar (1.0.23): descarta el mensaje del usuario y todo lo posterior. El reenvío lo hace la interfaz.
#[tauri::command]
pub fn truncate_conversation(studio: S<'_>, conversation_id: String, message_id: String) -> Res<usize> {
    studio.truncate_for_edit(&conversation_id, &message_id).map_err(e)
}

/// Una ruta de adjunto es conocida si el usuario la eligió o la arrastró en esta sesión, o si ya
/// estaba guardada en el borrador de la conversación (borradores de sesiones y versiones anteriores).
fn attachment_known(grants: &crate::grants::Attachments, saved: &[String], path: &str) -> bool {
    let candidate = std::path::Path::new(path);
    grants.0.contains(candidate) || saved.iter().any(|s| crate::grants::key(std::path::Path::new(s)) == crate::grants::key(candidate))
}

#[cfg(test)]
mod grant_tests {
    use super::*;

    #[test]
    fn la_carpeta_de_una_cuenta_exige_el_selector_nativo() {
        // DUO-SEC-0002: sin selección previa no se crea nada (en la build publicada).
        let grants = crate::grants::AccountDirs::default();
        let dir = std::env::temp_dir().join(format!("duovra-cuenta-{}", new_id()));
        assert!(account_dir(&grants, "relativa/cuenta").is_err());
        if !cfg!(debug_assertions) {
            assert!(account_dir(&grants, dir.to_str().unwrap()).is_err());
            assert!(!dir.exists(), "una ruta no elegida no se crea");
        }
        grants.0.grant([dir.clone()]);
        assert_eq!(account_dir(&grants, dir.to_str().unwrap()).unwrap(), dir);
        assert!(dir.is_dir());
        if !cfg!(debug_assertions) {
            assert!(account_dir(&grants, dir.to_str().unwrap()).is_err(), "el permiso se consume");
        }
        let file = dir.join("archivo.txt");
        std::fs::write(&file, "x").unwrap();
        grants.0.grant([file.clone()]);
        assert!(account_dir(&grants, file.to_str().unwrap()).is_err(), "un archivo no es una carpeta");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 1.0.27: un pegado largo se guarda limpio: saltos `\n`, sin ANSI ni caracteres de control
    /// (salvo el tabulador) y con un único salto final.
    #[test]
    fn el_texto_pegado_se_guarda_limpio() {
        let raw = "línea 1\r\n\u{1b}[31mrojo\u{1b}[0m\tcol\rfin\u{0}\u{7}\n\n\n";
        assert_eq!(clean_pasted_text(raw), "línea 1\nrojo\tcol\nfin\n");
        assert_eq!(clean_pasted_text("sin salto"), "sin salto\n");
    }

    #[test]
    fn los_metadatos_solo_se_revelan_para_adjuntos_conocidos() {
        // DUO-SEC-0003: elegidos o arrastrados en esta sesión, o guardados en el borrador.
        let grants = crate::grants::Attachments::default();
        let base = std::env::temp_dir();
        let picked = base.join("elegido.txt");
        let saved = vec![base.join("Guardado.txt").to_string_lossy().into_owned()];
        grants.0.grant([picked.clone()]);
        assert!(attachment_known(&grants, &saved, picked.to_str().unwrap()));
        assert!(attachment_known(&grants, &saved, &saved[0]));
        assert!(!attachment_known(&grants, &saved, base.join("ajeno.txt").to_str().unwrap()));
        assert!(!attachment_known(&grants, &saved, r"\\servidor\recurso\a.txt"));
        assert!(!attachment_known(&grants, &saved, "relativo.txt"));
    }
}

// ---------- Worktrees (1.0.9) ----------

use crate::worktrees::{self as wt, CreateRequest};

async fn repo_for_project(studio: &Studio, project_id: &str) -> Res<wt::Repo> {
    let project = studio.db.get_project(project_id).map_err(e)?;
    wt::repo_of(&project.path).await.map_err(e)
}

fn worktree_location(studio: &Studio) -> Option<String> {
    studio.db.get_setting_str("worktrees.location")
}

#[tauri::command]
pub async fn worktree_preflight(studio: S<'_>, project_id: String, request: Option<CreateRequest>) -> Res<wt::Preflight> {
    let repo = repo_for_project(&studio, &project_id).await?;
    wt::preflight(&repo, worktree_location(&studio).as_deref(), request.as_ref()).await.map_err(e)
}

#[tauri::command]
pub async fn worktree_create(studio: S<'_>, project_id: String, request: CreateRequest) -> Res<crate::db::worktrees::Worktree> {
    create_worktree(&studio, &project_id, &request).await
}

/// Crea el worktree con Git y lo registra; un fallo SQLite posterior conserva carpeta y rama (DUO-AUD-0034).
pub(crate) async fn create_worktree(studio: &Studio, project_id: &str, request: &CreateRequest) -> Res<crate::db::worktrees::Worktree> {
    let project_id = project_id.to_owned();
    let _reservation = studio.reserve_workspace_mutation(&project_id).map_err(e)?;
    let repo = repo_for_project(studio, &project_id).await?;
    let check = wt::preflight(&repo, worktree_location(studio).as_deref(), Some(request)).await.map_err(e)?;
    if !check.errors.is_empty() {
        return Err(check.errors.join(" "));
    }
    wt::create(&repo, request).await.map_err(e)?;
    let base = request.new_branch.then(|| request.base.clone().unwrap_or_else(|| "HEAD".into()));
    studio.db.insert_worktree(crate::db::worktrees::NewWorktree {
        id: &new_id(), project_id: &project_id, path: request.path.trim(), branch: Some(request.branch.trim()),
        label: request.name.trim(), managed: true, base_ref: base.as_deref(),
    }).map_err(|err| format!("Git creó el worktree, pero Duovra no pudo registrarlo. La carpeta y la rama se conservan; usa Importar worktree para recuperar el registro. {}", e(err)))
}

/// Worktrees que Git conoce y Duovra todavía no tiene registrados (excepto el principal).
#[tauri::command]
pub async fn worktree_importable(studio: S<'_>, project_id: String) -> Res<Vec<wt::GitWorktree>> {
    let repo = repo_for_project(&studio, &project_id).await?;
    let registered: Vec<String> = studio.db.list_worktrees().map_err(e)?.into_iter()
        .filter(|w| w.project_id == project_id && !w.retired).map(|w| w.path).collect();
    let main = repo.main.to_string_lossy().into_owned();
    Ok(wt::list(&repo).await.map_err(e)?.into_iter()
        .filter(|w| !w.bare && !wt::same_path(&w.path, &main) && !registered.iter().any(|r| wt::same_path(r, &w.path)))
        .collect())
}

#[tauri::command]
pub async fn worktree_import(studio: S<'_>, project_id: String, path: String) -> Res<crate::db::worktrees::Worktree> {
    import_worktree(&studio, project_id, path).await
}

pub(crate) async fn import_worktree(studio: &Studio, project_id: String, path: String) -> Res<crate::db::worktrees::Worktree> {
    let _reservation = studio.reserve_workspace_mutation(&project_id).map_err(e)?;
    let repo = repo_for_project(studio, &project_id).await?;
    let found = wt::list(&repo).await.map_err(e)?.into_iter().find(|w| wt::same_path(&w.path, &path))
        .ok_or("Esa carpeta no es un worktree de este repositorio.")?;
    if wt::same_path(&found.path, &repo.main.to_string_lossy()) {
        return Err("El directorio principal ya es el propio proyecto.".into());
    }
    let label = std::path::Path::new(&found.path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "worktree".into());
    studio.db.insert_worktree(crate::db::worktrees::NewWorktree {
        id: &new_id(), project_id: &project_id, path: &found.path, branch: found.branch.as_deref(),
        label: &label, managed: false, base_ref: None,
    }).map_err(e)
}

#[tauri::command]
pub fn worktree_rename(studio: S<'_>, id: String, label: String) -> Res<()> {
    let label = label.trim();
    if label.is_empty() {
        return Err("El nombre no puede estar vacío".into());
    }
    studio.db.rename_worktree(&id, label).map_err(e)
}

#[tauri::command]
pub async fn worktree_status(studio: S<'_>, id: String) -> Res<wt::Status> {
    let worktree = studio.db.get_worktree(&id).map_err(e)?;
    wt::status(&worktree.path).await.map_err(e)
}

#[tauri::command]
pub async fn worktree_size(studio: S<'_>, id: String) -> Res<Value> {
    let path = studio.db.get_worktree(&id).map_err(e)?.path;
    let (bytes, partial) = tauri::async_runtime::spawn_blocking(move || wt::disk_usage(&path)).await.map_err(e)?.map_err(e)?;
    Ok(json!({ "bytes": bytes, "partial": partial }))
}

fn worktree_running(studio: &Studio, id: &str) -> bool {
    studio.active_runs().iter().filter_map(|run| run["conversationId"].as_str().map(str::to_owned))
        .any(|cid| studio.db.get_conversation(&cid).ok().and_then(|c| c.worktree_id).as_deref() == Some(id))
}

#[tauri::command]
pub async fn worktree_removal_check(studio: S<'_>, id: String) -> Res<wt::RemovalCheck> {
    let worktree = studio.db.get_worktree(&id).map_err(e)?;
    let repo = repo_for_project(&studio, &worktree.project_id).await?;
    let usage = studio.db.worktree_usage(&id).map_err(e)?;
    wt::removal_check(&repo, &worktree.path, worktree.branch.as_deref(), usage, worktree_running(&studio, &id)).await.map_err(e)
}

/// Retira el worktree de Duovra y, solo si se pide y es seguro, elimina su carpeta y su rama.
#[tauri::command]
pub async fn worktree_remove(studio: S<'_>, lp: tauri::State<'_, crate::live_preview::LivePreview>, id: String, delete_dir: bool, delete_branch: bool) -> Res<Value> {
    remove_worktree(&studio, &lp.servers, &id, delete_dir, delete_branch).await
}

/// Retirada con comprobación de rama previa a cualquier mutación y resultado parcial explícito (DUO-AUD-0080).
pub(crate) async fn remove_worktree(studio: &Studio, servers: &crate::live_preview::server::Servers, id: &str, delete_dir: bool, delete_branch: bool) -> Res<Value> {
    let id = id.to_owned();
    let worktree = studio.db.get_worktree(&id).map_err(e)?;
    let _reservation = studio.reserve_workspace_mutation(&worktree.project_id).map_err(e)?;
    if servers.running_in(&[id.as_str()]) {
        return Err(LIVE_PREVIEW_RUNNING.into());
    }
    let usage = studio.db.worktree_usage(&id).map_err(e)?;
    if usage.1 > 0 || usage.2 > 0 {
        return Err("Retira los encargos pendientes y detén las ejecuciones antes de retirar el worktree.".into());
    }
    let (mut directory_removed, mut branch_removed, mut warning) = (false, false, None);
    if delete_dir || delete_branch {
        let repo = repo_for_project(studio, &worktree.project_id).await?;
        let check = wt::removal_check(&repo, &worktree.path, worktree.branch.as_deref(), usage, worktree_running(studio, &id)).await.map_err(e)?;
        if delete_branch && !check.can_delete_branch {
            return Err(check.branch_note.unwrap_or_else(|| "La rama no se puede borrar de forma segura.".into()));
        }
        if delete_branch && !delete_dir && check.exists {
            return Err("Elimina primero la carpeta del worktree: Git no borra una rama en uso.".into());
        }
        if delete_dir {
            if !check.can_remove_dir {
                return Err(if check.blockers.is_empty() { "La carpeta ya no existe.".into() } else { check.blockers.join(" ") });
            }
            wt::remove_dir(&repo, &worktree.path).await.map_err(e)?;
            directory_removed = true;
        }
        if delete_branch {
            let branch = worktree.branch.as_deref().ok_or("Este worktree no tiene una rama propia.")?;
            let deleted = match (check.integrated, check.branch_tip.as_deref()) {
                (Some(_), Some(tip)) => wt::delete_integrated_branch(&repo, branch, tip).await,
                _ => wt::delete_branch(&repo, branch).await,
            };
            match deleted {
                Ok(()) => branch_removed = true,
                Err(err) if directory_removed => warning = Some(e(err)),
                Err(err) => return Err(e(err)),
            }
        }
    }
    let retired = match studio.db.retire_worktree(&id) {
        Ok(()) => true,
        Err(err) if directory_removed || branch_removed => {
            warning = Some(format!("{} {}", warning.unwrap_or_default(), e(err)));
            false
        }
        Err(err) => return Err(e(err)),
    };
    Ok(json!({"retired":retired, "directoryRemoved":directory_removed, "branchRemoved":branch_removed,
        "conversations":usage.0, "warning":warning}))
}

#[tauri::command]
pub async fn worktree_repair(studio: S<'_>, id: String, path: String) -> Res<crate::db::worktrees::Worktree> {
    let worktree = studio.db.get_worktree(&id).map_err(e)?;
    let _reservation = studio.reserve_workspace_mutation(&worktree.project_id).map_err(e)?;
    let repo = repo_for_project(&studio, &worktree.project_id).await?;
    if studio.db.list_worktrees().map_err(e)?.iter().any(|w| w.id != id && wt::same_path(&w.path, &path)) {
        return Err("La ruta ya pertenece a otro worktree registrado.".into());
    }
    let branch = wt::repair(&repo, &worktree.path, worktree.branch.as_deref(), &path).await.map_err(e)?;
    studio.db.update_worktree_location(&id, &path, branch.as_deref()).map_err(e)?;
    studio.db.get_worktree(&id).map_err(e)
}

#[tauri::command]
pub async fn worktree_integration(studio: S<'_>, id: String) -> Res<wt::Integration> {
    let worktree = studio.db.get_worktree(&id).map_err(e)?;
    let repo = repo_for_project(&studio, &worktree.project_id).await?;
    wt::integration(&repo, &worktree.path).await.map_err(e)
}

// ---------- Preparación de worktrees (1.0.27) ----------

use crate::worktree_setup as setup;

fn setup_config(studio: &Studio, project_id: &str) -> setup::SetupConfig {
    setup::SetupConfig::from_setting(studio.db.get_setting(&format!("{}{project_id}", setup::SETTING_PREFIX)))
}

/// Configuración guardada del proyecto, patrones de `.worktreeinclude` y efectivos.
#[tauri::command]
pub async fn worktree_setup_config(studio: S<'_>, project_id: String) -> Res<Value> {
    let config = setup_config(&studio, &project_id);
    let repo = repo_for_project(&studio, &project_id).await?;
    let file_patterns = crate::workspace::Workspace::open(&repo.main.to_string_lossy())
        .map(|main| setup::include_file_patterns(&main)).unwrap_or_default();
    let effective = setup::effective_patterns(&config, &file_patterns);
    Ok(json!({ "config": config, "filePatterns": file_patterns, "effective": effective,
        "defaults": setup::DEFAULT_INCLUDE, "port": crate::live_preview::server::assigned_port(&project_id) }))
}

fn hook_progress(app: &AppHandle, worktree_id: &str, phase: &'static str) -> impl Fn(&str) + Send + Sync + 'static {
    use tauri::Emitter;
    let (app, id) = (app.clone(), worktree_id.to_owned());
    move |line: &str| { let _ = app.emit("worktree-setup", json!({ "worktreeId": id, "phase": phase, "line": line })); }
}

/// Prepara un worktree recién creado: copia los archivos ignorados configurados desde el directorio
/// principal y ejecuta el script de setup si existe y se pide. El progreso llega como `worktree-setup`.
#[tauri::command]
pub async fn worktree_prepare(app: AppHandle, studio: S<'_>, id: String, run_setup: bool) -> Res<Value> {
    use tauri::Emitter;
    let worktree = studio.db.get_worktree(&id).map_err(e)?;
    let config = setup_config(&studio, &worktree.project_id);
    let repo = repo_for_project(&studio, &worktree.project_id).await?;
    if wt::same_path(&worktree.path, &repo.main.to_string_lossy()) {
        return Err("Es el directorio principal del repositorio.".into());
    }
    let main = crate::workspace::Workspace::open(&repo.main.to_string_lossy()).map_err(e)?;
    let target = crate::workspace::Workspace::open(&worktree.path).map_err(e)?;
    let patterns = setup::effective_patterns(&config, &setup::include_file_patterns(&main));
    let _ = app.emit("worktree-setup", json!({ "worktreeId": id, "phase": "copy", "line": null }));
    let files = setup::candidates(&repo.main, &patterns).await.map_err(e)?;
    let copy = tauri::async_runtime::spawn_blocking(move || setup::copy_files(&main, &target, &files)).await.map_err(e)?;
    let port = crate::live_preview::server::assigned_port(&id);
    let hook = if run_setup && !config.setup.is_empty() {
        let _ = app.emit("worktree-setup", json!({ "worktreeId": id, "phase": "setup", "line": null }));
        Some(setup::run_hook(std::path::Path::new(&worktree.path), &config.setup, port, hook_progress(&app, &id, "setup")).await.map_err(e)?)
    } else { None };
    Ok(json!({ "copy": copy, "setup": hook, "port": port }))
}

/// Ejecuta el script de teardown del proyecto en el worktree, antes de eliminar su carpeta.
#[tauri::command]
pub async fn worktree_teardown(app: AppHandle, studio: S<'_>, id: String) -> Res<Option<setup::HookReport>> {
    let worktree = studio.db.get_worktree(&id).map_err(e)?;
    let config = setup_config(&studio, &worktree.project_id);
    if config.teardown.is_empty() || !std::path::Path::new(&worktree.path).is_dir() {
        return Ok(None);
    }
    if worktree_running(&studio, &id) {
        return Err("Hay un agente trabajando en este worktree. Detén la ejecución antes de eliminarlo.".into());
    }
    let port = crate::live_preview::server::assigned_port(&id);
    setup::run_hook(std::path::Path::new(&worktree.path), &config.teardown, port, hook_progress(&app, &id, "teardown")).await.map(Some).map_err(e)
}

// ---------- Context Engine 2.0 (1.0.11) ----------

#[tauri::command]
pub fn memory_list(studio: S<'_>, conversation_id: String, include_archived: Option<bool>) -> Res<Vec<crate::db::memory::Memory>> {
    studio.db.list_memories(&conversation_id, include_archived.unwrap_or(true)).map_err(e)
}

#[tauri::command]
pub fn memory_save(studio: S<'_>, input: crate::db::memory::MemoryInput) -> Res<crate::db::memory::Memory> {
    studio.db.save_memory(&input).map_err(e)
}

/// Objetivo de la conversación (fase 5). Solo guarda: nunca inicia una ejecución.
#[tauri::command]
pub fn goal_set(studio: S<'_>, conversation_id: String, content: String) -> Res<crate::db::memory::Memory> {
    studio.db.set_goal(&conversation_id, &content).map_err(e)
}

#[tauri::command]
pub fn memory_archive(studio: S<'_>, id: String, archived: bool) -> Res<crate::db::memory::Memory> {
    studio.db.set_memory_archived(&id, archived).map_err(e)
}

#[tauri::command]
pub fn memory_delete(studio: S<'_>, id: String) -> Res<()> {
    studio.db.delete_memory_keeping(&id, studio.memory_in_flight(&id)).map_err(e)
}

#[tauri::command]
pub fn memory_history(studio: S<'_>, id: String) -> Res<Value> {
    let memory = studio.db.get_memory(&id).map_err(e)?;
    // Origen: los mensajes citados, resumidos (el texto original sigue en el historial).
    let sources: Vec<Value> = memory.source_messages.iter().filter_map(|mid| studio.db.get_message(mid).ok())
        .filter(|m| m.conversation_id == memory.conversation_id)
        .map(|m| json!({
            "id": m.id, "seq": m.seq, "role": m.role, "agent": m.agent, "model": m.model, "createdAt": m.created_at,
            "excerpt": crate::util::clip_middle(&m.content, 600),
        })).collect();
    Ok(json!({ "memory": memory, "revisions": studio.db.memory_revisions(&id).map_err(e)?, "sources": sources }))
}

#[tauri::command]
pub fn memory_import(
    studio: S<'_>, conversation_id: String, source_message_id: String,
    items: Vec<crate::db::memory::ProposedMemory>, archive: Vec<String>,
) -> Res<Vec<crate::db::memory::Memory>> {
    studio.db.import_memories(&conversation_id, &source_message_id, &items, &archive).map_err(e)
}

#[tauri::command]
pub fn set_context_prefs(studio: S<'_>, conversation_id: String, prefs: Value) -> Res<Value> {
    let current = studio.db.get_conversation(&conversation_id).map_err(e)?.context_prefs;
    let mut next = if current.is_object() { current } else { json!({}) };
    match &prefs["mode"] {
        // Sin modo propio: la conversación sigue el ajuste global. Lo demás se conserva.
        Value::Null => { next.as_object_mut().map(|o| o.remove("mode")); }
        mode => {
            serde_json::from_value::<crate::agents::context::Mode>(mode.clone()).map_err(|_| "Modo de transferencia no válido.".to_string())?;
            next["mode"] = mode.clone();
        }
    }
    for key in ["memories", "messages"] {
        if let Some(list) = prefs.get(key).filter(|v| v.is_array()) {
            next[key] = list.clone();
        }
    }
    studio.db.set_context_prefs(&conversation_id, &next).map_err(e)?;
    Ok(next)
}

#[tauri::command]
pub async fn context_status(studio: S<'_>, conversation_id: String, agent: String, include_block: Option<bool>) -> Res<Value> {
    let studio = studio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || studio.context_status(&conversation_id, &agent, include_block.unwrap_or(false)))
        .await.map_err(e)?.map_err(e)
}

#[tauri::command]
pub async fn compact_native(studio: S<'_>, conversation_id: String, agent: String) -> Res<()> {
    let studio = studio.inner().clone();
    studio.compact_native(&conversation_id, &agent).await.map_err(e)
}

// ---------- Session Manager (1.0.11, fase 3) ----------

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForkRequest {
    conversation_id: String,
    message_id: String,
    /// `fork` (desde aquí, inclusive), `edit` (antes del mensaje editado) o `regenerate` (antes del
    /// mensaje del usuario que originó la respuesta).
    purpose: String,
    /// `same` (predeterminado), `main` (directorio principal) o el id de un worktree activo.
    #[serde(default)]
    space: Option<String>,
    /// Texto editado (solo `edit`). Se guarda como borrador: nada se envía ni consume créditos.
    #[serde(default)]
    text: Option<String>,
}

/// Adjuntos que se pueden volver a enviar: archivos que siguen existiendo (las referencias del
/// proyecto se recalculan a partir del texto al enviar).
fn reusable_attachments(message: &crate::db::Message) -> Vec<String> {
    message.attachments.as_array().into_iter().flatten()
        .filter(|a| a["projectReference"] != true)
        .filter_map(|a| a["path"].as_str())
        .filter(|p| std::path::Path::new(p).is_file())
        .map(str::to_owned)
        .collect()
}

fn fork_now(studio: &Studio, req: ForkRequest) -> anyhow::Result<Value> {
    use crate::db::sessions::{ForkSpec, Space};
    let db = &studio.db;
    let message = db.get_message(&req.message_id)?;
    if message.conversation_id != req.conversation_id {
        anyhow::bail!("El mensaje no pertenece a esta conversación.");
    }
    let history = db.list_messages(&req.conversation_id)?;
    // Punto de corte, borrador y agente sugerido según el tipo de bifurcación.
    let (cut, draft, files, agent) = match req.purpose.as_str() {
        "fork" => (message.seq, String::new(), vec![], None),
        "edit" | "regenerate" => {
            let prompt = if message.role == "user" {
                message.clone()
            } else {
                history.iter().rev().find(|m| m.role == "user" && m.seq < message.seq).cloned()
                    .ok_or_else(|| anyhow::anyhow!("No se encontró el mensaje del usuario de esta respuesta."))?
            };
            if req.purpose == "edit" && message.role != "user" {
                anyhow::bail!("Solo se pueden editar mensajes del usuario.");
            }
            let text = match (&req.purpose[..], &req.text) {
                ("edit", Some(text)) => text.clone(),
                _ => prompt.content.clone(),
            };
            let agent = (message.role == "assistant").then(|| message.agent.clone()).flatten();
            (prompt.seq - 1, text, reusable_attachments(&prompt), agent)
        }
        _ => anyhow::bail!("Tipo de bifurcación no admitido."),
    };
    let source = db.get_conversation(&req.conversation_id)?;
    let space = match req.space.as_deref() {
        None | Some("same") => Space::Same,
        Some("main") => Space::Other(None),
        Some(id) => Space::Other(Some(id.to_owned())),
    };
    let target_root = match &space {
        Space::Same => db.conversation_root(&source.id)?,
        Space::Other(None) => db.get_project(&source.project_id)?.path,
        Space::Other(Some(id)) => db.space_root(id)?,
    };
    if !std::path::Path::new(&target_root).is_dir() {
        anyhow::bail!("La carpeta de destino no existe: {target_root}");
    }
    let source_root = db.conversation_root(&source.id).unwrap_or_default();
    let normalize = crate::util::path_key;
    let conv = db.fork_conversation(&ForkSpec {
        source: &source.id, cut_seq: cut.max(0), purpose: &req.purpose, from_message: &message.id, space,
        same_root: normalize(&source_root) == normalize(&target_root), draft: &draft, draft_attachments: &files,
    })?;
    // Regenerar con el mismo agente por defecto; el usuario puede cambiarlo en el compositor.
    let conv = match agent {
        Some(agent) => {
            let pref = &conv.agent_prefs[&agent];
            db.set_conversation_prefs(&conv.id, &agent, pref["model"].as_str().unwrap_or_default(), pref["effort"].as_str())?;
            db.get_conversation(&conv.id)?
        }
        None => conv,
    };
    Ok(serde_json::to_value(conv)?)
}

#[tauri::command]
pub async fn fork_conversation(studio: S<'_>, request: ForkRequest) -> Res<Value> {
    let studio = studio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || fork_now(&studio, request)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
pub fn set_conversation_pinned(studio: S<'_>, id: String, pinned: bool) -> Res<Value> {
    studio.db.set_conversation_pinned(&id, pinned).map_err(e)?;
    Ok(serde_json::to_value(studio.db.get_conversation(&id).map_err(e)?).unwrap())
}

#[tauri::command]
pub fn set_conversation_archived(studio: S<'_>, id: String, archived: bool) -> Res<Value> {
    studio.db.set_conversation_archived(&id, archived).map_err(e)?;
    Ok(serde_json::to_value(studio.db.get_conversation(&id).map_err(e)?).unwrap())
}

#[tauri::command]
pub async fn import_list(studio: S<'_>, target: crate::importer::ImportTarget, query: Option<String>, cursor: Option<String>) -> Res<Value> {
    let studio = studio.inner().clone();
    studio.import_list(target, query.unwrap_or_default(), cursor).await.map_err(e)
}

#[tauri::command]
pub async fn import_preview(studio: S<'_>, target: crate::importer::ImportTarget, session_id: String) -> Res<Value> {
    let studio = studio.inner().clone();
    studio.import_preview(target, session_id).await.map_err(e)
}

#[tauri::command]
pub async fn import_sessions(
    studio: S<'_>, target: crate::importer::ImportTarget, project_id: String, worktree_id: Option<String>, sessions: Vec<String>, native: bool,
) -> Res<Value> {
    let studio = studio.inner().clone();
    studio.import_sessions(target, project_id, worktree_id, sessions, native).await.map_err(e)
}

/// Activity Center: encargos en cola de todas las conversaciones (solo lectura).
#[tauri::command]
pub fn queue_overview(studio: S<'_>) -> Res<Vec<Value>> {
    studio.db.queue_overview().map_err(e)
}

#[tauri::command]
pub async fn tool_artifact_read(studio: S<'_>, id: String, conversation_id: String, message_id: String, space: String, thumbnail: Option<bool>) -> Res<Value> {
    static READS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let permit = READS.acquire().await.map_err(e)?;
    let db = studio.db.clone();
    let result = tauri::async_runtime::spawn_blocking(move || { let _permit = permit; db.read_tool_artifact_kind(&id, &conversation_id, &message_id, &space, thumbnail.unwrap_or(false)) }).await.map_err(e)?.map_err(e);
    result
}

/// Tamaño y dimensiones de los adjuntos de un mensaje del usuario, en su orden.
#[tauri::command]
pub async fn message_attachments_info(studio: S<'_>, conversation_id: String, message_id: String, space: String) -> Res<Value> {
    let db = studio.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.message_attachments_info(&conversation_id, &message_id, &space)).await.map_err(e)?.map_err(e)
}

/// Imagen adjunta a un mensaje del usuario. Se identifica por su posición: la ruta la pone la base de datos.
#[tauri::command]
pub async fn message_attachment_read(studio: S<'_>, conversation_id: String, message_id: String, space: String, index: usize, thumbnail: Option<bool>) -> Res<Value> {
    static READS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let permit = READS.acquire().await.map_err(e)?;
    let db = studio.db.clone();
    tauri::async_runtime::spawn_blocking(move || { let _permit = permit; db.message_attachment_read(&conversation_id, &message_id, &space, index, thumbnail.unwrap_or(false)) }).await.map_err(e)?.map_err(e)
}

/// Cuota de Google (`agy usage --json`): solo lectura, sin turnos ni prompts.
#[tauri::command]
pub async fn google_quota_refresh(studio: S<'_>, manual: Option<bool>) -> Res<Value> {
    crate::agents::google::quota_refresh(studio.inner(), manual.unwrap_or(false)).await.map_err(e)
}

#[tauri::command]
pub async fn claude_quota_refresh(studio: S<'_>, manual: Option<bool>) -> Res<Value> {
    crate::agents::claude_quota::refresh(studio.inner().clone(), manual.unwrap_or(false)).await.map_err(e)
}

/// Refresco paralelo con stale-while-revalidate para todos los proveedores (timeout acotado).
#[tauri::command]
pub async fn quota_refresh_all(
    studio: S<'_>,
    manual: Option<bool>,
    account_selection: Option<crate::agents::queue::AccountSelection>,
) -> Res<Value> {
    let studio = studio.inner().clone();
    let target = selected_target(&studio, "codex", account_selection, None)?;
    Ok(studio.quota_refresh_all(manual.unwrap_or(false), target.account_id, target.config_dir))
}
