//! Duovra: backend nativo.
//!
//! Módulos:
//! - `db`: persistencia local (SQLite).
//! - `agents`: capa común de ejecuciones, contexto compartido y adaptadores de proveedor.
//! - `detect`: detección de las CLIs instaladas.
//! - `commands`: API expuesta a la interfaz.

mod agents;
mod backup;
mod badge;
mod bots;
mod background_images;
mod cli_updates;
mod commands;
mod db;
mod detect;
mod distribution;
mod export;
mod grants;
mod importer;
mod live_preview;
mod notify;
mod provider;
mod process_tree;
mod qa_isolation;
mod telemetry;
mod util;
mod workspace;
mod worktrees;
mod worktree_setup;
mod window_geometry;

use std::sync::Arc;
use tauri::{Emitter, Manager};

const RC1_QA_IDENTIFIER: &str = "dev.duovra.studio.rc1.qa";
const BACKGROUND_QA_IDENTIFIER: &str = "dev.duovra.studio.qa.background";
const PATTERN_QA_IDENTIFIER: &str = "dev.duovra.studio.qa.pattern";
const PATTERN_REFINEMENT_QA_IDENTIFIER: &str = "dev.duovra.studio.qa.pattern-refinement";
const PATTERN_REVIEW_QA_IDENTIFIER: &str = "dev.duovra.studio.qa.pattern-review";
const PERSONAL_BETA_IDENTIFIER: &str = "dev.duovra.studio.beta";

/// Fija el tipo del manejador generado para poder envolverlo con la guarda de IPC.
fn typed_handler<F: Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static>(f: F) -> F {
    f
}

/// Contexto generado una sola vez; las pruebas de `Studio` construyen con él un `AppHandle` real.
pub(crate) fn context() -> tauri::Context {
    tauri::generate_context!()
}

pub fn run() {
    let context = context();
    qa_isolation::prepare(context.config()).expect("QA: preflight de identidad fallido");
    let _ = rustls::crypto::ring::default_provider().install_default();
    // macOS/Linux: el PATH del shell de inicio de sesión se resuelve en segundo plano desde el arranque.
    detect::prepare_child_path();
    let mut builder = tauri::Builder::default()
        // Wry ejecuta sus scripts de inicialización también en subframes de WebView2.
        // Solo el documento principal puede utilizar el transporte nativo. El CSP del
        // visor corta además el transporte HTTP y el sandbox impide scripts del contenido.
        .append_invoke_initialization_script(r#"
            ;if (window !== window.top && window.chrome?.webview) {
                Object.defineProperty(window.chrome, 'webview', {
                    value: undefined, configurable: false, writable: false
                });
            }
        "#);
    // Las rutas a archivos externos, login, avisos y distribución no se registran en la QA aislada.
    if qa_isolation::current().is_none() {
        builder = builder.plugin(tauri_plugin_dialog::init())
            .plugin(tauri_plugin_opener::init())
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .manage(distribution::Updates::default())
        .manage(cli_updates::CliUpdateCache::default())
        .manage(backup::RestoreSelection::default())
        .manage(notify::Delivered::default())
        .manage(live_preview::LivePreview::default())
        .manage(grants::AccountDirs::default())
        .manage(grants::Attachments::default())
        .manage(bots::commands::BotFolders::default())
        .setup(|app| {
            if let Some(session) = qa_isolation::current() {
                app.manage(telemetry::Telemetry::new(None, &app.config().identifier, app.handle().clone(), false));
                let db = session.open()?;
                // Una sola vez, antes de crear ventanas o turnos. Bootstrap es una instantánea
                // que puede reconsultarse durante la sesión sin descartar el provisional abierto.
                let _ = db.purge_empty_conversations();
                let proof = session.proof(&db)?;
                app.manage(agents::Studio::new(app.handle().clone(), Arc::new(db)));
                // No se crea ningún WebView ni se ejecuta bootstrap hasta confirmar el perfil.
                let pending_proof = session.root.join("attestation.pending");
                std::fs::write(&pending_proof, serde_json::to_vec(&proof)?)?;
                std::fs::rename(pending_proof, session.root.join("attestation.json"))?;
                let window = app.config().app.windows[0].clone();
                let _window_handle = tauri::WebviewWindowBuilder::from_config(app, &window)?
                    .data_directory(session.webview.clone())
                    .additional_browser_args(&session.webview_args())
                    .initialization_script("Object.defineProperty(window, '__DUOVRA_ISOLATED_QA__', {value:true});")
                    .on_navigation(qa_isolation::origin_allowed)
                    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                    .build()?;
                window_geometry::present(&_window_handle)?;
                #[cfg(feature = "qa-isolation")]
                qa_isolation::start_bridge(_window_handle)?;
                return Ok(());
            }
            let open = || -> anyhow::Result<db::Db> {
                let mut dir = app.path().app_data_dir()?;
                // La verificación del propio binario de distribución usa un perfil desechable.
                let test_profile = match app.config().identifier.as_str() {
                    RC1_QA_IDENTIFIER => std::env::var("DUOVRA_RC1_TEST_PROFILE").ok(),
                    BACKGROUND_QA_IDENTIFIER => std::env::var("DUOVRA_BACKGROUND_TEST_PROFILE").ok(),
                    PATTERN_QA_IDENTIFIER | PATTERN_REFINEMENT_QA_IDENTIFIER | PATTERN_REVIEW_QA_IDENTIFIER => {
                        std::env::var("DUOVRA_PATTERN_TEST_PROFILE").ok()
                    }
                    PERSONAL_BETA_IDENTIFIER => std::env::var("DUOVRA_BETA_TEST_PROFILE").ok(),
                    _ => None,
                };
                if let Some(profile) = test_profile {
                    let profile = uuid::Uuid::parse_str(&profile)?;
                    dir = dir.join("fixtures").join(profile.to_string());
                }
                std::fs::create_dir_all(&dir)?;
                db::Db::open(&dir.join("studio.sqlite3"))
            };
            // El manejador de avisos existe antes de mostrar ninguno: Windows solo informa de los taps registrados.
            notify::register_tap_handler(app.handle());
            live_preview::prune_all(app.handle());
            let opened_db = open().ok();
            let excluded_setting = opened_db
                .as_ref()
                .and_then(|db| db.get_setting("telemetry.excluded"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            app.manage(telemetry::Telemetry::new(
                app.path().app_data_dir().ok(),
                &app.config().identifier,
                app.handle().clone(),
                excluded_setting,
            ));
            if let Some(db) = opened_db {
                let _ = db.purge_empty_conversations();
                let studio = agents::Studio::new(app.handle().clone(), Arc::new(db));
                bots::scheduler::start(studio.clone());
                app.manage(studio);
            }
            if let Some(window) = app.get_webview_window("main") { window_geometry::present(&window)?; }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Las ventanas independientes de Live Preview no sobreviven a la principal.
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                live_preview::close_all(window.app_handle());
            }
            // DUO-SEC-0003: lo que el usuario arrastra a la ventana principal queda autorizado como
            // adjunto antes de que la interfaz reciba el evento (Tauri emite y después llama aquí, en
            // el mismo turno del bucle; la petición IPC de la interfaz llega después).
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                if window.label() == "main" {
                    window.state::<grants::Attachments>().0.grant(paths.iter().cloned());
                }
            }
        })
        .on_webview_event(|webview, event| {
            if let tauri::WebviewEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                if webview.label() == "main" {
                    webview.state::<grants::Attachments>().0.grant(paths.iter().cloned());
                }
            }
        })
        .invoke_handler({
        let handler = typed_handler(tauri::generate_handler![
            qa_isolation::qa_attestation,
            qa_isolation::qa_ready,
            qa_isolation::qa_activate,
            telemetry::telemetry_status,
            telemetry::telemetry_set_consent,
            telemetry::telemetry_acknowledge_notice,
            telemetry::telemetry_set_objection,
            telemetry::telemetry_set_excluded,
            telemetry::telemetry_ready,
            telemetry::telemetry_record,
            commands::bootstrap,
            bots::commands::bots_list,
            bots::commands::bots_settings_get,
            bots::commands::bots_settings_set,
            bots::commands::bots_storage_info,
            bots::commands::bots_open_storage_folder,
            bots::commands::bot_create,
            bots::commands::bot_update,
            bots::commands::bot_delete,
            bots::commands::bot_pick_folder,
            bots::commands::bot_thread,
            bots::commands::bot_send,
            bots::commands::bot_stop,
            bots::commands::bots_stop_all,
            bots::commands::bot_task_continue,
            bots::commands::bot_task_switch,
            bots::commands::bot_task_close,
            bots::commands::bot_reset_context,
            bots::commands::bot_memory_add,
            bots::commands::bot_memory_update,
            bots::commands::bot_memory_delete,
            bots::commands::bot_files,
            bots::commands::bot_reveal,
            bots::commands::bot_quota,
            bots::commands::bots_set_global_pause,
            bots::commands::bots_set_notifications,
            bots::commands::bot_routine_create,
            bots::commands::bot_routine_update,
            bots::commands::bot_routine_toggle,
            bots::commands::bot_routine_delete,
            bots::commands::bot_routine_run_now,
            bots::commands::bot_routine_proposal_accept,
            bots::commands::bot_routine_proposal_dismiss,
            bots::commands::bot_artifact_read,
            bots::commands::bot_delegation_confirm,
            bots::commands::bot_delegation_cancel,
            bots::commands::bot_send_mention,
            bots::commands::bot_rooms_list,
            bots::commands::bot_room_create,
            bots::commands::bot_room_update_config,
            bots::commands::bot_room_delete,
            bots::commands::bot_room_thread,
            bots::commands::bot_room_files,
            bots::commands::bot_team_assistant_get,
            bots::commands::bot_team_assistant_send,
            bots::commands::bot_team_assistant_stop,
            bots::commands::bot_team_assistant_apply,
            bots::commands::bot_team_assistant_reset,
            bots::commands::bot_room_send,
            bots::commands::bot_room_team_stop,
            commands::create_project,
            commands::rename_project,
            commands::delete_project,
            commands::create_conversation,
            commands::rename_conversation,
            commands::delete_conversation,
            commands::list_messages,
            commands::search_conversations,
            commands::set_draft,
            commands::set_draft_attachments,
            commands::set_conversation_prefs,
            commands::set_conversation_permissions,
            commands::set_conversation_work_mode,
            commands::list_interactions,
            commands::pending_interactions,
            commands::answer_question,
            commands::dismiss_question,
            commands::decide_plan,
            commands::discard_empty_conversation,
            commands::worktree_preflight,
            commands::worktree_create,
            commands::worktree_importable,
            commands::worktree_import,
            commands::worktree_rename,
            commands::worktree_status,
            commands::worktree_size,
            commands::worktree_removal_check,
            commands::worktree_remove,
            commands::worktree_repair,
            commands::worktree_integration,
            commands::worktree_setup_config,
            commands::worktree_prepare,
            commands::worktree_teardown,
            commands::forget_provider_session,
            commands::memory_list,
            commands::queue_overview,
            commands::memory_save,
            commands::memory_archive,
            commands::memory_delete,
            commands::memory_history,
            commands::memory_import,
            commands::set_context_prefs,
            commands::context_status,
            commands::compact_native,
            commands::interrupt_and_submit,
            commands::redirect_queued_message,
            commands::goal_set,
            commands::fork_conversation,
            commands::set_conversation_pinned,
            commands::set_conversation_archived,
            commands::import_list,
            commands::import_preview,
            commands::import_sessions,
            commands::set_setting,
            background_images::background_image_import,
            background_images::background_image_read,
            background_images::background_images_release,
            commands::detect_agents,
            commands::check_cli_updates,
            commands::update_cli,
            commands::agent_models,
            commands::agent_capabilities,
            commands::agent_account,
            commands::codex_rate_limits,
            commands::claude_quota_refresh,
            commands::google_quota_refresh,
            commands::quota_refresh_all,
            commands::tool_artifact_read,
            commands::message_attachments_info,
            commands::message_attachment_read,
            commands::start_login,
            commands::usage_summary,
            commands::stats_overview,
            commands::bots_stats_overview,
            commands::run_insights,
            commands::insights_usage,
            commands::insights_timeline,
            commands::add_account,
            commands::pick_account_dir,
            commands::remove_account,
            commands::send_message,
            commands::submit_message,
            commands::message_queue,
            commands::enqueue_message,
            commands::edit_queued_message,
            commands::update_message_queue,
            commands::reconcile_queued_message,
            commands::steer_run,
            commands::cancel_run,
            commands::respond_approval,
            commands::workspace_list,
            commands::workspace_catalog,
            commands::workspace_read,
            commands::workspace_open_external,
            commands::workspace_git_status,
            commands::workspace_git_diff,
            commands::workspace_git_apply,
            commands::workspace_git_branch,
            commands::workspace_git_commit_diff,
            commands::gh_available,
            commands::workspace_gh_pr,
            commands::set_attention_badge,
            commands::inspect_attachments,
            commands::pick_attachments,
            commands::save_pasted_image,
            commands::save_pasted_text,
            commands::truncate_conversation,
            export::export_conversation,
            backup::backup_create,
            backup::backup_pick_restore,
            backup::backup_confirm_restore,
            notify::notify_native,
            notify::notify_bot_native,
            distribution::distribution_info,
            distribution::submit_report,
            distribution::check_update,
            distribution::download_update,
            distribution::install_update,
            live_preview::live_preview_open,
            live_preview::live_preview_bounds,
            live_preview::live_preview_action,
            live_preview::live_preview_allow,
            live_preview::live_preview_close,
            live_preview::live_preview_state,
            live_preview::live_preview_console,
            live_preview::live_preview_network,
            live_preview::live_preview_clear,
            live_preview::live_preview_inspect,
            live_preview::live_preview_select_relative,
            live_preview::live_preview_capture,
            live_preview::live_preview_store_region,
            live_preview::live_preview_save_capture,
            live_preview::live_preview_emulate,
            live_preview::live_preview_open_external,
            live_preview::live_preview_port_open,
            live_preview::live_preview_detach,
            live_preview::live_preview_attach,
            live_preview::live_preview_focus_main,
            live_preview::live_preview_server,
            live_preview::live_preview_server_start,
            live_preview::live_preview_server_stop,
        ]);
        // Defensa en profundidad: además de las capacidades por WebView, solo la interfaz de Duovra
        // invoca comandos. Las páginas de Live Preview (`lp-*`) no pueden invocar ninguno.
        move |invoke: tauri::ipc::Invoke| {
            // DUO-SEC-0006: la barra se autoriza por identidad exacta (registrada y con el origen de
            // la ventana principal) y por el espacio de su etiqueta, no por prefijos.
            let view = invoke.message.webview_ref();
            let space = match invoke.message.payload() {
                tauri::ipc::InvokeBody::Json(args) => args.get("space").and_then(|s| s.as_str()).map(str::to_owned),
                _ => None,
            };
            let trusted_bar = live_preview::bar_registered(view.label()) && {
                let origin = |url: tauri::Url| (url.scheme().to_owned(), url.host_str().map(str::to_owned), url.port_or_known_default());
                let main = view.app_handle().get_webview("main").and_then(|m| m.url().ok()).map(origin);
                main.is_some() && view.url().ok().map(origin) == main
            };
            let allowed = live_preview::ipc_allowed(view.label(), invoke.message.command(), space.as_deref(), trusted_bar);
            if !allowed {
                invoke.resolver.reject("Comando no permitido desde esta vista.");
                return true;
            }
            if let Some(session) = qa_isolation::current() {
                let check = (|| -> anyhow::Result<()> {
                    anyhow::ensure!(invoke.message.webview_ref().label() == "main" &&
                        qa_isolation::origin_allowed(&invoke.message.webview_ref().url()?), "QA: origen no autorizado");
                    let studio = invoke.message.webview_ref().app_handle().try_state::<Arc<agents::Studio>>()
                        .ok_or_else(|| anyhow::anyhow!("QA: falta estado acreditado"))?;
                    let tauri::ipc::InvokeBody::Json(args) = invoke.message.payload() else {
                        anyhow::bail!("QA: IPC no JSON");
                    };
                    session.authorize(&studio.db, invoke.message.command(), args)
                })();
                if let Err(error) = check {
                    invoke.resolver.reject(error.to_string());
                    return true;
                }
            }
            handler(invoke)
        }
        })
        .build(context)
        .expect("error al iniciar la aplicación")
        .run(|app, event| {
            // Cmd+Q (macOS) y las salidas pedidas por el sistema llegan aquí sin pasar por el cierre de
            // la ventana: mientras la ventana principal existe, la interfaz confirma (turnos activos) y
            // guarda borradores; al destruirse la ventana, la salida siguiente ya se permite.
            if let tauri::RunEvent::ExitRequested { code: None, api, .. } = &event {
                if let Some(main) = app.get_webview_window("main") {
                    api.prevent_exit();
                    let _ = main.emit("duovra://exit-requested", ());
                    return;
                }
            }
            if let tauri::RunEvent::Exit = event {
                if let Some(analytics) = app.try_state::<telemetry::Telemetry>() {
                    // Persistir el cierre local con presupuesto acotado. Nunca esperar a la red.
                    tauri::async_runtime::block_on(async {
                        let _ = tokio::time::timeout(std::time::Duration::from_millis(150), analytics.shutdown()).await;
                    });
                }
                if let Some(studio) = app.try_state::<Arc<agents::Studio>>() {
                    studio.shutdown();
                }
                if let Some(lp) = app.try_state::<live_preview::LivePreview>() {
                    lp.servers.shutdown();
                }
                // macOS/Linux: ningún grupo de procesos de las CLI sobrevive a Duovra.
                process_tree::terminate_all();
            }
        });
}
