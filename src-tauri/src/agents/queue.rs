//! Dueño del despacho. Las comprobaciones lentas no mantienen el bloqueo de ciclo de vida.
use super::{claude, codex, resolve_attachments, RunState, SendRequest, Studio};
use crate::db::queue::{QueueAction, QueueEntry, QueueView};
use anyhow::{anyhow, bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::Path, sync::Arc};

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTarget {
    pub account_id: Option<String>,
    pub label: String,
    pub config_dir: Option<String>,
}

/// Ausente en clientes anteriores; presente incluso para elegir explícitamente la cuenta CLI.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSelection {
    pub account_id: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuedInput {
    pub request: SendRequest,
    pub target: ProviderTarget,
    pub attachments: Vec<Value>,
    pub identity: Option<Value>,
    pub resolved_model: Option<String>,
    pub effective_effort: Option<String>,
    pub capture_error: Option<String>,
}

impl QueuedInput {
    fn same_target(&self, other: &Self) -> bool {
        self.target == other.target && self.request.agent == other.request.agent
            && self.request.model == other.request.model && self.request.effort == other.request.effort
            && self.request.speed == other.request.speed
    }

    fn apply_capture(&mut self, captured: Self) {
        self.identity = captured.identity;
        self.resolved_model = captured.resolved_model;
        self.effective_effort = captured.effective_effort;
        self.capture_error = captured.capture_error;
    }
}

struct Catalog {
    server: Option<Arc<codex::CodexServer>>,
    identity: Value,
    models: Value,
}

impl Studio {
    pub(crate) fn provider_target(&self, agent: &str, account_id: Option<&str>) -> Result<ProviderTarget> {
        resolve_provider_target(&self.db, agent, account_id)
    }

    pub(crate) fn active_provider_target(&self, agent: &str) -> Result<ProviderTarget> {
        let settings = self.db.get_settings()?;
        let id = match settings.get(&format!("accounts.active.{agent}")) {
            Some(Value::String(id)) if !id.is_empty() => Some(id.as_str()),
            Some(Value::String(_)) | Some(Value::Null) | None => None,
            _ => bail!("La selección de cuenta no es válida."),
        };
        self.provider_target(agent, id)
    }

    pub(crate) fn persist_active_provider(&self, agent: &str, value: &Value) -> Result<()> {
        let _gate = self.lifecycle.lock();
        let id = match value {
            Value::String(id) if !id.is_empty() => Some(id.as_str()),
            Value::String(_) | Value::Null => None,
            _ => bail!("La selección de cuenta no es válida."),
        };
        self.provider_target(agent, id)?;
        if agent == "claude" { self.claude_quota.invalidate(); }
        self.db.set_setting(&format!("accounts.active.{agent}"), value)
    }

    pub(crate) fn remove_inactive_account(&self, id: &str) -> Result<()> {
        let _gate = self.lifecycle.lock();
        remove_inactive_account(&self.db, id)
    }

    async fn queue_catalog(self: &Arc<Self>, agent: &str, target: &ProviderTarget) -> Result<Catalog> {
        if target.config_dir.as_deref().is_some_and(|dir| !Path::new(dir).is_dir()) {
            bail!("La carpeta de la cuenta «{}» ya no está disponible.", target.label);
        }
        let provider = crate::provider::Provider::runnable(agent)?;
        if provider == crate::provider::Provider::Google {
            // Antigravity CLI no publica una identidad legible sin credenciales: el catálogo de
            // `agy models` solo responde con una sesión de Google válida.
            let models = super::google::cli_info_for(self).await?;
            return Ok(Catalog { server: None, identity: json!({ "kind": "google", "cli": "agy" }), models });
        }
        if provider == crate::provider::Provider::Codex {
            let server = self.codex_server_for(target.config_dir.clone()).await?;
            let account = server.request("account/read", json!({ "refreshToken": false })).await?;
            let account = &account["account"];
            let email = account["email"].as_str().filter(|s| !s.is_empty())
                .ok_or_else(|| anyhow!("Codex no informó una identidad verificable para «{}». Revisa el inicio de sesión.", target.label))?;
            let identity = json!({ "kind": account["type"], "email": email, "workspaceName": account["workspaceName"] });
            let models = codex::models_on(&server).await?;
            Ok(Catalog { server: Some(server), identity, models })
        } else {
            let dir = target.config_dir.as_deref();
            let auth = claude::auth_status_for(self, dir).await?;
            let email = auth["email"].as_str().filter(|s| !s.is_empty());
            if auth["loggedIn"] != true || email.is_none() {
                bail!("Claude Code no informó una identidad verificable para «{}». Revisa el inicio de sesión.", target.label);
            }
            let identity = json!({ "email": email, "orgId": auth["orgId"], "authMethod": auth["authMethod"], "apiProvider": auth["apiProvider"] });
            let models = claude::cli_info_for(self, dir).await?;
            Ok(Catalog { server: None, identity, models })
        }
    }

    async fn capture_input(self: &Arc<Self>, req: SendRequest, target: ProviderTarget, attachments: Vec<Value>) -> QueuedInput {
        let captured = async {
            let catalog = self.queue_catalog(&req.agent, &target).await?;
            let (resolved, effort) = actual_config(&req, &catalog.models)?;
            Ok::<_, anyhow::Error>((catalog.identity, resolved, effort))
        }.await;
        let (identity, resolved_model, effective_effort, capture_error) = match captured {
            Ok((identity, resolved, effort)) => (Some(identity), resolved, effort, None),
            Err(err) => (None, None, None, Some(super::redact_secrets(&err.to_string()))),
        };
        QueuedInput { request: req, target, attachments, identity, resolved_model, effective_effort, capture_error }
    }

    pub async fn enqueue(self: &Arc<Self>, id: &str, mut req: SendRequest, account_id: Option<&str>, defer: bool) -> Result<QueueView> {
        self.freeze_permissions(&mut req)?;
        req.direct_only()?;
        let cid = req.conversation_id.clone();
        let conv = self.db.get_conversation(&cid)?;
        let attachments = resolve_attachments(&req, &self.db.conversation_root(&conv.id)?)?;
        let target = self.provider_target(&req.agent, account_id)?;
        // Anota la precaptura local antes de consultar un proveedor. Así un cierre durante
        // la consulta conserva el texto y nunca convierte una identidad desconocida en válida.
        let initial = QueuedInput {
            request: req.clone(), target: target.clone(), attachments: attachments.clone(),
            identity: None, resolved_model: None, effective_effort: None,
            capture_error: Some("La identidad del proveedor quedó sin verificar. Revisa la configuración del encargo.".into()),
        };
        let inserted = {
            let _gate = self.lifecycle.lock();
            self.ensure_workspace_available(&self.db.get_conversation(&cid)?.project_id)?;
            let inserted = self.db.enqueue(id, &conv.project_id, &initial, defer)?;
            if inserted {
                self.capturing.lock().insert(id.to_owned());
                self.queue_changed(&cid);
            }
            inserted
        };
        if inserted {
            let studio = self.clone();
            let cid = cid.clone();
            let id = id.to_owned();
            tauri::async_runtime::spawn(async move {
                let input = studio.capture_input(req, target, attachments).await;
                let _gate = studio.lifecycle.lock();
                studio.capturing.lock().remove(&id);
                // Una edición de texto o adjuntos conserva la captura en curso. Una
                // edición de destino o la retirada invalida esa captura.
                if let Ok(view) = studio.db.queue(&cid) {
                    if let Some(mut row) = view.entries.into_iter().find(|row| {
                        row.id == id && row.state == "pending" && row.input.identity.is_none() && row.input.same_target(&input)
                    }) {
                        row.input.apply_capture(input);
                        let _ = studio.db.edit_queue(&cid, &id, row.revision, &row.input);
                    }
                }
                studio.queue_changed(&cid);
                studio.kick_queue(&cid);
            });
        }
        self.db.queue(&cid)
    }

    /// Enviar desde el compositor: si la conversación está libre (sin ejecución, preparación,
    /// intervención ni cola pendiente o pausada) inicia el turno; si no, lo encola. La decisión y el
    /// inicio ocurren bajo el bloqueo de ciclo de vida, así que dos envíos rápidos nunca inician dos
    /// ejecuciones en la misma conversación: el segundo encuentra la primera y se encola.
    pub async fn submit(self: &Arc<Self>, id: &str, mut req: SendRequest, account_id: Option<&str>) -> Result<Value> {
        self.freeze_permissions(&mut req)?;
        // Revisiones y comandos del proveedor (fase 5) se inician si la conversación está libre, pero
        // nunca se encolan. Los encargos de memoria y los planes aprobados no pasan por aquí.
        let direct = req.review.is_some() || req.provider_command;
        if !direct {
            req.direct_only()?;
        }
        let cid = req.conversation_id.clone();
        {
            let _gate = self.lifecycle.lock();
            if self.conversation_free(&cid)? {
                let target = self.provider_target(&req.agent, account_id)?;
                if let Some(started) = self.start_run_for(req.clone(), None, None, target)? {
                    return Ok(json!({ "mode": "started", "started": started }));
                }
            }
        }
        if direct {
            req.direct_only()?;
        }
        let queue = self.enqueue(id, req, account_id, false).await?;
        Ok(json!({ "mode": "queued", "queue": queue }))
    }

    /// Continuación explícita de un único turno, fuera de la cola y del arranque de hilos.
    pub async fn continue_after_quota(
        self: &Arc<Self>, mut req: SendRequest, account_id: Option<&str>, message_id: &str, blocked_until: i64, provider_account_id: &str,
    ) -> Result<Value> {
        let unavailable = || anyhow!("Ya no se puede continuar automáticamente este turno.");
        if req.agent != "codex" || req.text != "Contin\u{00fa}a" || !req.attachments.is_empty() || blocked_until <= 0 {
            return Err(unavailable());
        }
        req.direct_only()?;
        req.validate()?;
        let target = self.active_provider_target("codex")?;
        if target.account_id.as_deref() != account_id { return Err(unavailable()); }
        let quota = super::codex::rate_limits(self, target.config_dir.clone()).await?;
        if !quota_recovered(&quota, blocked_until, crate::util::now_ms() / 1000, provider_account_id) { return Err(unavailable()); }
        let _gate = self.lifecycle.lock();
        let current = self.active_provider_target("codex")?;
        if current.account_id != target.account_id || current.config_dir != target.config_dir { return Err(unavailable()); }
        let cid = &req.conversation_id;
        let queue = self.db.queue(cid)?;
        if queue.pause_reason.is_some() || !self.conversation_free(cid)? { return Err(unavailable()); }
        let last = self.db.list_messages(cid)?.pop().ok_or_else(unavailable)?;
        let session = self.db.get_provider_session(cid, "codex")?.ok_or_else(unavailable)?;
        let insights = self.db.run_insights(message_id)?.ok_or_else(unavailable)?;
        let turn = &insights["details"];
        self.freeze_permissions(&mut req)?;
        if last.id != message_id || last.status != "failed" || last.agent.as_deref() != Some("codex")
            || session.account_id != target.account_id || session.uncertain_seq.is_some()
            || turn["sessionId"].as_str() != Some(session.session_id.as_str())
            || turn["accountId"].as_str() != account_id || turn["usageLimitExceeded"] != true
            || turn["quotaIdentity"] != super::codex::quota_identity(provider_account_id)
            || turn["requestedModel"] != json!(req.model) || turn["requestedEffort"] != json!(req.effort)
            || turn["requestedSpeed"] != json!(req.speed) || turn["requestedPermissions"] != json!(req.permissions)
            || turn["workMode"] != if req.plans() { "plan" } else { "build" }
            || !turn["duo"].is_null() /* fase heredada de Duo Mode (≤ 1.0.19) */ || !turn["reroutedTo"].is_null()
        {
            return Err(unavailable());
        }
        let started = self.start_run_with_resume_policy(req, None, None, target, true)?.ok_or_else(unavailable)?;
        Ok(json!({ "mode": "started", "started": started }))
    }

    /// Redirigir: detiene el turno activo y envía este mensaje en cuanto se cierra, antes que la cola, que
    /// después continúa en su orden. Todo lo que pueda rechazar el envío se comprueba **antes** de cortar
    /// (1.0.37): un mensaje que no puede salir nunca detiene el trabajo en curso. Si el turno ya terminó, es
    /// un envío normal. Si el proveedor no confirma el corte, no envía nada: el mensaje sigue en el compositor.
    pub async fn interrupt_and_submit(self: &Arc<Self>, run_id: &str, mut req: SendRequest, account_id: Option<&str>) -> Result<Value> {
        self.freeze_permissions(&mut req)?;
        req.validate()?;
        req.direct_only()?;
        let target = self.provider_target(&req.agent, account_id)?;
        let cid = req.conversation_id.clone();
        for file in resolve_attachments(&req, &self.db.conversation_root(&cid)?)? {
            let path = Path::new(file["path"].as_str().unwrap_or_default());
            if path.is_absolute() && !path.exists() {
                bail!("No se encuentra el adjunto «{}». Quítalo o vuelve a añadirlo.", file["name"].as_str().unwrap_or_default());
            }
        }
        let Some(run) = self.run(run_id) else {
            return self.submit(&crate::util::new_id(), req, account_id).await;
        };
        if run.conversation_id != cid {
            bail!("La ejecución pertenece a otra conversación.");
        }
        self.redirect(&cid, Some(run), |interrupted| {
            req.ahead_of_queue = true;
            req.interrupted = interrupted;
            self.start_run_for(req, None, None, target)?.ok_or_else(|| anyhow!("No se pudo iniciar el mensaje."))
        }).await
    }

    /// Enviar ya un encargo de la cola (redirige si hay un turno activo) con el agente, el modelo, los permisos
    /// y los adjuntos con los que se encoló. No sale de la cola hasta que empieza: si algo falla, sigue en ella.
    pub async fn redirect_queued(self: &Arc<Self>, cid: &str, id: &str) -> Result<Value> {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        while self.capturing.lock().contains(id) {
            if std::time::Instant::now() > deadline {
                bail!("Duovra sigue comprobando la cuenta de este encargo. Inténtalo de nuevo en un momento.");
            }
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        }
        let find = || self.db.queue(cid)?.entries.into_iter().find(|e| e.id == id && e.state == "pending")
            .ok_or_else(|| anyhow!("El encargo ya salió de la cola."));
        // Cuenta, modelo y adjuntos se revisan antes de cortar nada.
        let server = self.prepare_entry(&find()?).await?;
        let active = self.conv_runs.lock().get(cid).cloned();
        let run = active.and_then(|run| self.run(&run));
        self.redirect(cid, run, |interrupted| {
            // El encargo del turno cortado (`review`) deja de estar delante al cerrarse con este mismo inicio.
            let first = self.db.queue(cid)?.entries.into_iter().map(|e| e.id).next();
            if first.as_deref() != Some(id) {
                self.db.queue_action(cid, QueueAction::Move { id: id.to_owned(), before: first })?;
            }
            let entry = find()?;
            let mut req = entry.input.request.clone();
            req.ahead_of_queue = true;
            req.interrupted = interrupted;
            self.start_run(req, Some(&entry), server)?.ok_or_else(|| anyhow!("El encargo ha cambiado. Inténtalo de nuevo."))
        }).await
    }

    /// Reserva la conversación (nada de la cola arranca mientras tanto), corta el turno activo por el mismo
    /// camino que «Detener», espera a que se cierre y guarde su trabajo, y solo entonces ejecuta `start`.
    async fn redirect(
        self: &Arc<Self>, cid: &str, run: Option<Arc<super::Run>>, start: impl FnOnce(Option<String>) -> Result<Value>,
    ) -> Result<Value> {
        {
            let _gate = self.lifecycle.lock();
            self.ensure_redirectable(cid, run.as_deref())?;
            if !self.preparing.lock().insert(cid.to_owned()) {
                bail!("Duovra está preparando otro envío en esta conversación. Inténtalo de nuevo en un momento.");
            }
        }
        let stopped = match &run {
            Some(run) => self.stop_for_redirect(run).await,
            None => Ok(()),
        };
        let _gate = self.lifecycle.lock();
        let outcome = stopped.and_then(|()| {
            if self.conv_runs.lock().contains_key(cid) || self.steering.lock().contains(cid) {
                bail!("Otra ejecución empezó en esta conversación. El mensaje no se ha enviado.");
            }
            start(run.as_ref().map(|run| run.message_id.clone()))
        });
        self.preparing.lock().remove(cid);
        if outcome.is_err() {
            // Sin envío, la cola no se queda esperando a nadie (si el corte la pausó, sigue en pausa).
            self.queue_changed(cid);
            self.kick_queue(cid);
        }
        Ok(json!({ "mode": "started", "started": outcome? }))
    }

    /// Se llama con lifecycle adquirido.
    fn ensure_redirectable(&self, cid: &str, run: Option<&super::Run>) -> Result<()> {
        // Antigravity CLI no ofrece una orden de interrupción: solo se puede terminar su proceso, sin confirmación
        // de lo que conserva la conversación. No se presenta como redirigir. Si ya se está deteniendo, sí espera.
        if run.is_some_and(|r| r.agent == "google" && !r.cancel_requested.load(std::sync::atomic::Ordering::SeqCst)) {
            bail!("Antigravity CLI no admite redirigir un turno en marcha. Encola el mensaje o detén el turno antes de enviarlo.");
        }
        if self.steering.lock().contains(cid) {
            bail!("Codex ya está confirmando una intervención.");
        }
        let queue = self.db.queue(cid)?;
        if queue.entries.iter().any(|e| matches!(e.state.as_str(), "review" | "blocked"))
            || queue.pause_reason.as_deref().is_some_and(|r| matches!(r, "restart" | "storage" | "steer")) {
            bail!("Resuelve los encargos de la cola antes de enviar otro directamente.");
        }
        Ok(())
    }

    async fn stop_for_redirect(self: &Arc<Self>, run: &super::Run) -> Result<()> {
        let active = || self.conv_runs.lock().get(&run.conversation_id).is_some_and(|id| *id == run.id);
        let mut wait = std::time::Duration::from_secs(20);
        let mut rejected = None;
        if !run.cancel_requested.load(std::sync::atomic::Ordering::SeqCst) {
            if let Err(err) = self.cancel(&run.id).await {
                // El turno pudo terminar solo justo antes del corte: se le da un momento para cerrarse.
                rejected = Some(err);
                wait = std::time::Duration::from_secs(3);
            }
        }
        let deadline = std::time::Instant::now() + wait;
        while active() {
            if std::time::Instant::now() > deadline {
                return Err(rejected.unwrap_or_else(|| anyhow!("El proveedor no confirmó la interrupción. El mensaje no se ha enviado: revisa la ejecución antes de repetirlo.")));
            }
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        }
        Ok(())
    }

    /// Se llama con lifecycle adquirido.
    pub(super) fn conversation_free(&self, cid: &str) -> Result<bool> {
        self.ensure_workspace_available(&self.db.get_conversation(cid)?.project_id)?;
        if self.conv_runs.lock().contains_key(cid) || self.preparing.lock().contains(cid) || self.steering.lock().contains(cid) || self.compacting(cid) {
            return Ok(false);
        }
        let queue = self.db.queue(cid)?;
        if !queue.entries.is_empty() { return Ok(false); }
        if queue.pause_reason.is_some() {
            // Sin encargos pendientes, enviar es la decisión explícita de continuar: la pausa se
            // levanta con las mismas comprobaciones que «Reanudar cola» (nunca tras un fallo al guardar).
            if self.db.queue_action(cid, QueueAction::Resume).is_err() { return Ok(false); }
            self.queue_changed(cid);
        }
        Ok(true)
    }

    pub async fn edit_queued(
        self: &Arc<Self>, id: &str, mut req: SendRequest, replace_target: bool, account_id: Option<&str>,
    ) -> Result<QueueView> {
        req.validate()?;
        req.direct_only()?;
        let cid = req.conversation_id.clone();
        let old = self.db.queue(&cid)?.entries.into_iter().find(|e| e.id == id && e.state != "running")
            .ok_or_else(|| anyhow!("El encargo ya no se puede editar."))?;

        let mut input = old.input.clone();
        if !replace_target && (req.agent != input.request.agent || req.model != input.request.model || req.effort != input.request.effort
            || req.speed != input.request.speed || req.permissions != input.request.permissions) {
            bail!("Confirma el cambio de configuración antes de guardar.");
        }
        let attachments = resolve_attachments(&req, &self.db.conversation_root(&cid)?)?;
        if replace_target {
            self.freeze_permissions(&mut req)?;
            let target = self.provider_target(&req.agent, account_id)?;
            input = self.capture_input(req, target, attachments).await;
        } else {
            input.request = req;
            input.attachments = attachments;
        }
        let _gate = self.lifecycle.lock();
        self.ensure_workspace_available(&self.db.get_conversation(&cid)?.project_id)?;
        let latest = self.db.queue(&cid)?.entries.into_iter().find(|e| e.id == id && e.state != "running")
            .ok_or_else(|| anyhow!("El encargo ya no se puede editar."))?;
        if latest.input.request != old.input.request || latest.input.target != old.input.target || latest.state != old.state {
            bail!("El encargo ha cambiado. Abre de nuevo la edición.");
        }
        if !replace_target {
            input.apply_capture(latest.input);
        }
        self.db.edit_queue(&cid, id, latest.revision, &input)?;
        self.queue_changed(&cid);
        self.kick_queue(&cid);
        self.db.queue(&cid)
    }

    pub fn update_queue(self: &Arc<Self>, cid: &str, action: QueueAction) -> Result<QueueView> {
        let _gate = self.lifecycle.lock();
        self.ensure_workspace_available(&self.db.get_conversation(cid)?.project_id)?;
        self.db.queue_action(cid, action)?;
        self.queue_changed(cid);
        self.kick_queue(cid);
        self.db.queue(cid)
    }

    pub async fn reconcile_queued(self: &Arc<Self>, cid: &str, id: &str) -> Result<String> {
        let entry = self.db.queue(cid)?.entries.into_iter().find(|row| row.id == id && row.state == "review")
            .ok_or_else(|| anyhow!("Este encargo ya no está en revisión."))?;
        let (Some(session), Some(turn), Some(message)) = (&entry.session_id, &entry.turn_id, &entry.message_id) else {
            return Ok("Duovra no guardó un identificador de turno verificable. Revisa el historial y los archivos.".into());
        };
        if entry.input.request.agent != "codex" {
            return Ok("El proveedor no permite comprobar el resultado de este turno desde Duovra.".into());
        }
        let frozen = &entry.input.target;
        let target = self.provider_target("codex", frozen.account_id.as_deref())?;
        if target.config_dir != frozen.config_dir {
            bail!("Cambió la configuración de la cuenta. Revisa el historial en el perfil original.");
        }
        let catalog = self.queue_catalog("codex", &target).await?;
        if Some(&catalog.identity) != entry.input.identity.as_ref() {
            bail!("La sesión de proveedor pertenece a la identidad capturada al encolar.");
        }
        let server = catalog.server.ok_or_else(|| anyhow!("Codex no está disponible"))?;
        let found = server.request("thread/read", json!({ "threadId": session, "includeTurns": true })).await?;
        let exact = found["thread"]["turns"].as_array().and_then(|turns| turns.iter().find(|value| value["id"] == *turn));
        let Some(exact) = exact else {
            return Ok("Codex no devolvió el turno exacto. Revisa el historial y los archivos.".into());
        };
        if exact["status"] != "completed" {
            let detail = match exact["status"].as_str() {
                Some("failed") => "Codex registra el turno como fallido.",
                Some("interrupted") => "Codex registra el turno como interrumpido.",
                _ => "Codex no confirmó un resultado final. El turno puede seguir en curso o estar incompleto.",
            };
            return Ok(detail.into());
        }
        let previous = self.db.get_message(message)?;
        let mut restored = RunState::default();
        for item in previous.items.as_array().into_iter().flatten() {
            restored.upsert(item.clone());
        }
        for item in exact["items"].as_array().into_iter().flatten() {
            if let Some(normalized) = codex::normalize_item(item, true) {
                restored.upsert(normalized);
            }
        }
        restored.close_open_items("done");
        let content = restored.content();
        let _gate = self.lifecycle.lock();
        let recovered = self.db.reconcile_completed(
            &entry, if content.is_empty() { &previous.content } else { &content }, &Value::Array(restored.items),
        )?;
        // DUO-AUD-0010: Codex acredita el turno exacto como completado, así que la sesión conoce la
        // conversación hasta esa respuesta. El cursor avanza solo si la sesión registrada sigue
        // siendo la misma (hilo y cuenta); las entregas de memoria no acreditadas no se confirman.
        let account = frozen.account_id.as_deref();
        if self.db.get_provider_session(cid, "codex")?.is_some_and(|s| &s.session_id == session && s.account_id.as_deref() == account) {
            self.db.upsert_provider_session(cid, "codex", session, recovered.seq, account)?;
        }
        self.emit(json!({ "type": "historyMessage", "conversationId": cid, "message": recovered }));
        self.queue_changed(cid);
        Ok("Codex confirmó que el turno terminó. La cola sigue pausada hasta que decidas reanudarla.".into())
    }

    pub(super) fn queue_changed(&self, cid: &str) {
        self.emit(json!({ "type": "queueChanged", "conversationId": cid }));
    }

    // Se llama con lifecycle adquirido. Un único candidato por conversación prepara el
    // despacho. SQLite vuelve a comprobar posición, revisión, pausa y exclusión al iniciar.
    pub(super) fn kick_queue(self: &Arc<Self>, cid: &str) {
        if self.db.get_conversation(cid).and_then(|c| self.ensure_workspace_available(&c.project_id)).is_err() || self.compacting(cid) {
            return;
        }
        if self.conv_runs.lock().contains_key(cid) || self.preparing.lock().contains(cid) || self.steering.lock().contains(cid)
            || *self.installing_update.lock() || self.shutting_down.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        let Ok(queue) = self.db.queue(cid) else { return };
        if queue.pause_reason.is_some() { return; }
        let Some(head) = queue.entries.into_iter().next().filter(|e| e.state == "pending") else { return };
        if self.capturing.lock().contains(&head.id) { return; }
        self.preparing.lock().insert(cid.to_owned());
        let studio = self.clone();
        let cid = cid.to_owned();
        tauri::async_runtime::spawn(async move {
            let result = studio.prepare_entry(&head).await;
            let _gate = studio.lifecycle.lock();
            studio.preparing.lock().remove(&cid);
            if studio.shutting_down.load(std::sync::atomic::Ordering::SeqCst) { return; }
            let started = result.and_then(|server| {
                studio.start_run(head.input.request.clone(), Some(&head), server)
            });
            match started {
                Ok(Some(_)) => {}
                Ok(None) => studio.kick_queue(&cid),
                Err(err) => {
                    match studio.db.block_queue(&cid, &head, &format!("{err:#}")) {
                        Ok(false) => studio.kick_queue(&cid),
                        Ok(true) => studio.queue_changed(&cid),
                        Err(save) => studio.emit(json!({ "type": "queueError", "conversationId": cid, "message": save.to_string() })),
                    }
                }
            }
        });
    }

    async fn prepare_entry(self: &Arc<Self>, entry: &QueueEntry) -> Result<Option<Arc<codex::CodexServer>>> {
        let input = &entry.input;
        let req = &input.request;
        let identity = input.identity.as_ref().ok_or_else(|| anyhow!("{}", input.capture_error.as_deref().unwrap_or("Verifica la cuenta de este encargo.")))?;
        let target = self.provider_target(&req.agent, input.target.account_id.as_deref())?;
        if target.config_dir != input.target.config_dir {
            bail!("Cambió la configuración de la cuenta «{}». Edita el encargo para revisarla.", target.label);
        }
        let catalog = self.queue_catalog(&req.agent, &target).await?;
        if &catalog.identity != identity {
            bail!("Cambió la identidad de proveedor de «{}». Edita el encargo para revisarla.", target.label);
        }
        let (resolved, effort) = actual_config(req, &catalog.models)?;
        if resolved != input.resolved_model || effort != input.effective_effort {
            bail!("Cambió el modelo o esfuerzo asociado a «{}». Edita el encargo para revisarlo.", req.model);
        }
        let root = self.db.conversation_root(&req.conversation_id)?;
        if resolve_attachments(req, &root)? != input.attachments || req.attachments.iter().any(|p| !Path::new(p).exists()) {
            bail!("Cambió la disponibilidad de los adjuntos o referencias. Edita el encargo para revisarlos.");
        }
        Ok(catalog.server)
    }
}

fn resolve_provider_target(db: &crate::db::Db, agent: &str, account_id: Option<&str>) -> Result<ProviderTarget> {
    if !super::AGENTS.contains(&agent) {
        bail!("Agente desconocido");
    }
    if agent == "google" && account_id.is_some() {
        bail!("Google usa la sesión de Antigravity CLI del usuario: no admite perfiles de cuenta en Duovra.");
    }
    let account = match account_id {
        Some(id) => Some(db.list_accounts()?.into_iter().find(|a| a.id == id && a.agent == agent)
            .ok_or_else(|| anyhow!("La cuenta seleccionada de {} ya no existe.", super::context::agent_label(agent)))?),
        None => None,
    };
    let mut target = ProviderTarget {
        account_id: account_id.map(str::to_owned),
        label: account.as_ref().map(|a| a.label.clone()).unwrap_or_else(|| "Cuenta predeterminada".into()),
        config_dir: account.and_then(|a| a.config_dir),
    };
    if let Some(session) = crate::qa_isolation::current() {
        target.config_dir = Some(session.target(agent, target.account_id.as_deref(), target.config_dir.as_deref())?);
    }
    if target.config_dir.as_deref().is_some_and(|dir| !Path::new(dir).is_dir()) {
        bail!("La carpeta de la cuenta «{}» ya no está disponible.", target.label);
    }
    Ok(target)
}

fn remove_inactive_account(db: &crate::db::Db, id: &str) -> Result<()> {
    let settings = db.get_settings()?;
    if db.list_accounts()?.iter().any(|a| a.id == id &&
        settings.get(&format!("accounts.active.{}", a.agent)).and_then(Value::as_str) == Some(id)) {
        bail!("Selecciona otra cuenta antes de quitar la cuenta activa.");
    }
    db.remove_account(id)
}

fn actual_config(req: &SendRequest, catalog: &Value) -> Result<(Option<String>, Option<String>)> {
    let model = catalog["models"].as_array().and_then(|models| models.iter().find(|m| m["id"] == req.model))
        .ok_or_else(|| anyhow!("El modelo «{}» ya no está disponible para esta cuenta.", req.model))?;
    let effort = req.effort.clone().or_else(|| model["defaultEffort"].as_str().map(str::to_owned));
    if let Some(level) = &effort {
        if !model["efforts"].as_array().is_some_and(|levels| levels.iter().any(|value| value == level)) {
            bail!("El modelo «{}» no admite el esfuerzo «{}».", req.model, level);
        }
    }
    if let Some(speed) = req.speed.as_deref().filter(|speed| *speed != "default") {
        if model["fast"]["id"].as_str() != Some(speed) {
            bail!("El modelo «{}» no admite el modo rápido.", req.model);
        }
    }
    let resolved = model["resolved"].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
    if req.agent == "claude" && req.model == "default" && resolved.is_none() {
        bail!("Claude Code no informó el modelo asociado a «Predeterminado». Elige un modelo explícito.");
    }
    Ok((resolved, effort))
}

#[cfg(test)]
mod target_tests {
    use super::*;

    #[test]
    fn cuenta_explicita_independiente_del_ajuste_activo() {
        let db = crate::db::Db::open_memory().unwrap();
        db.add_account("a", "codex", "A", None).unwrap();
        db.add_account("b", "codex", "B", None).unwrap();
        db.add_account("c", "claude", "C", None).unwrap();
        db.set_setting("accounts.active.codex", &json!("a")).unwrap();
        let target = resolve_provider_target(&db, "codex", Some("b")).unwrap();
        assert_eq!(target.account_id.as_deref(), Some("b"));
        assert_eq!(target.label, "B");
        assert!(resolve_provider_target(&db, "codex", None).unwrap().account_id.is_none());
        assert!(resolve_provider_target(&db, "codex", Some("c")).is_err());
        assert!(resolve_provider_target(&db, "codex", Some("missing")).is_err());
        db.remove_account("b").unwrap();
        assert!(resolve_provider_target(&db, "codex", target.account_id.as_deref()).is_err());
        assert_eq!(db.get_setting_str("accounts.active.codex").as_deref(), Some("a"));
    }

    #[test]
    fn eliminar_cuenta_activa_no_cambia_al_perfil_predeterminado() {
        let db = crate::db::Db::open_memory().unwrap();
        db.add_account("a", "codex", "A", None).unwrap();
        db.add_account("b", "codex", "B", None).unwrap();
        db.set_setting("accounts.active.codex", &json!("a")).unwrap();
        assert!(remove_inactive_account(&db, "a").is_err());
        assert_eq!(db.list_accounts().unwrap().len(), 2);
        assert_eq!(db.get_setting_str("accounts.active.codex").as_deref(), Some("a"));
        db.set_setting("accounts.active.codex", &json!("b")).unwrap();
        remove_inactive_account(&db, "a").unwrap();
        assert!(resolve_provider_target(&db, "codex", Some("a")).is_err());
        assert_eq!(db.get_setting_str("accounts.active.codex").as_deref(), Some("b"));
    }
}

/// Recuperación acreditada por Codex: uso ordinario permitido y todas las ventanas que informa el plan
/// disponibles y en un ciclo posterior al bloqueo. El plan gratuito solo tiene una, de 30 días.
fn quota_recovered(value: &Value, blocked_until: i64, now: i64, provider_account_id: &str) -> bool {
    if provider_account_id.is_empty() || value["ordinaryUsageAllowed"] != true
        || value["accountId"].as_str() != Some(provider_account_id) { return false; }
    let limits = value.get("rateLimits").unwrap_or(value);
    let reported: Vec<_> = ["primary", "secondary"].into_iter().map(|key| &limits[key]).filter(|w| !w.is_null()).collect();
    !reported.is_empty() && reported.iter().all(|w| {
        w["usedPercent"].as_f64().is_some_and(|p| (0.0..100.0).contains(&p))
            && w["resetsAt"].as_i64().is_some_and(|t| t > now && t > blocked_until)
    })
}

#[cfg(test)]
mod quota_tests {
    use super::*;

    #[test]
    fn continuation_requires_a_new_cycle_and_every_reported_window_available() {
        let mut data = json!({ "ordinaryUsageAllowed": true, "accountId": "fixture", "rateLimits": {
            "primary": { "windowDurationMins": 300, "usedPercent": 1, "resetsAt": 140 },
            "secondary": { "windowDurationMins": 10080, "usedPercent": 20, "resetsAt": 300 }
        } });
        assert!(quota_recovered(&data, 100, 110, "fixture"));
        assert!(!quota_recovered(&data, 100, 110, "other"));
        data["ordinaryUsageAllowed"] = Value::Null;
        assert!(!quota_recovered(&data, 100, 110, "fixture"));
        data["ordinaryUsageAllowed"] = json!(true);
        assert!(!quota_recovered(&data, 140, 110, "fixture"));
        assert!(!quota_recovered(&data, 100, 150, "fixture"));
        data["rateLimits"]["secondary"]["usedPercent"] = json!(100);
        assert!(!quota_recovered(&data, 100, 110, "fixture"));
        data["rateLimits"]["secondary"] = json!({ "windowDurationMins": 10080 });
        assert!(!quota_recovered(&data, 100, 110, "fixture"), "una ventana informada e ilegible no se da por disponible");
    }

    #[test]
    fn el_plan_gratuito_se_recupera_con_su_unica_ventana_de_30_dias() {
        let mut data = json!({ "ordinaryUsageAllowed": true, "accountId": "fixture", "rateLimits": {
            "primary": { "windowDurationMins": 43200, "usedPercent": 3, "resetsAt": 9000 }, "secondary": null
        } });
        assert!(quota_recovered(&data, 100, 110, "fixture"));
        assert!(!quota_recovered(&data, 9000, 110, "fixture"), "sigue siendo el ciclo agotado");
        data["rateLimits"]["primary"]["usedPercent"] = json!(100);
        assert!(!quota_recovered(&data, 100, 110, "fixture"));
        data["rateLimits"]["primary"] = Value::Null;
        assert!(!quota_recovered(&data, 100, 110, "fixture"), "sin ventanas no hay nada que confirmar");
    }
}
