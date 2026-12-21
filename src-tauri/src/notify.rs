//! Notificaciones nativas de Windows con el plugin oficial de Tauri.
//!
//! La interfaz decide cuándo avisar (el usuario no está viendo esa conversación) y este módulo
//! compone el texto. Los avisos nunca incluyen prompts, respuestas, rutas ni errores: solo el
//! agente y el estado. Un tap en el aviso trae Duovra al frente y
//! pide a la interfaz que abra esa conversación.

use std::sync::Arc;

use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_notification::NotificationExt;

use crate::agents::Studio;

/// Ajuste persistido (Ajustes → Actualizaciones y avisos). Activado por defecto.
pub const SETTING: &str = "notify.native";
/// Ajuste persistido para las notificaciones nativas de Bots. Activado por defecto.
pub const BOTS_SETTING: &str = "bots.notifications";
/// Evento que recibe la interfaz al pulsar un aviso: `{ conversationId }` o `{ botId }`.
pub const OPEN_EVENT: &str = "notification-open";
const MAX_REMEMBERED: usize = 256;

/// Avisos ya mostrados (clave por ejecución o por autorización) para no repetirlos.
#[derive(Default)]
pub struct Delivered(Mutex<Vec<String>>);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notice {
    /// `finished`, `failed` o `approval`.
    pub kind: String,
    /// Identidad del evento: `run:<runId>:<estado>` o `approval:<approvalId>`.
    pub key: String,
    pub conversation_id: String,
    pub agent: String,
    /// Idioma de la interfaz (`es` o `en`). Ausente en versiones anteriores: español.
    #[serde(default)]
    pub locale: Option<String>,
}

/// Texto del aviso: título y cuerpo, en inglés si `english`. `None` si el tipo o el agente no son conocidos.
pub fn compose_in(kind: &str, agent: &str, english: bool) -> Option<(String, String)> {
    let label = match agent {
        "claude" => "Claude Code",
        "codex" => "Codex",
        "google" => "Google",
        _ => return None,
    };
    if english {
        let (head, body) = match kind {
            "finished" => (
                format!("{label} has finished"),
                "Your response is ready in Duovra.".to_string(),
            ),
            "failed" => (
                format!("{label} could not finish"),
                "Open Duovra to review the error.".to_string(),
            ),
            "approval" => (
                format!("{label} needs your approval"),
                "Open Duovra to respond.".to_string(),
            ),
            _ => return None,
        };
        return Some((head, body));
    }
    let (head, body) = match kind {
        "finished" => (
            format!("{label} ha terminado"),
            "Tu respuesta está lista en Duovra.".to_string(),
        ),
        "failed" => (
            format!("{label} no pudo terminar"),
            "Abre Duovra para revisar el error.".to_string(),
        ),
        "approval" => (
            format!("{label} necesita tu autorización"),
            "Abre Duovra para responder.".to_string(),
        ),
        _ => return None,
    };
    Some((head, body))
}

/// Registra la clave del aviso. Devuelve `false` si ya se había mostrado.
pub(crate) fn first_delivery(seen: &mut Vec<String>, key: &str) -> bool {
    if seen.iter().any(|known| known == key) {
        return false;
    }
    seen.push(key.to_owned());
    if seen.len() > MAX_REMEMBERED {
        seen.remove(0);
    }
    true
}

/// Muestra un aviso del sistema salvo que el ajuste esté desactivado o la clave ya se mostrara.
/// Devuelve si se mostró.
#[tauri::command]
pub fn notify_native(app: AppHandle, studio: State<'_, Arc<Studio>>, delivered: State<'_, Delivered>, notice: Notice) -> Result<bool, String> {
    if !studio.setting_bool(SETTING, true) {
        return Ok(false);
    }
    let english = notice.locale.as_deref() == Some("en");
    let (title, body) = compose_in(&notice.kind, &notice.agent, english).ok_or("Aviso no reconocido.")?;
    if notice.key.is_empty() || notice.key.chars().count() > 200 || notice.conversation_id.is_empty() {
        return Err("Aviso no válido.".into());
    }
    if !first_delivery(&mut delivered.0.lock(), &notice.key) {
        return Ok(false);
    }
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .extra("conversationId", json!(notice.conversation_id))
        .show()
        .map_err(|error| format!("{} no mostró el aviso: {error}", crate::util::os_name()))?;
    Ok(true)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotNotice {
    /// `finished`, `scheduled_finished`, `permission`, `question`, `attention`, `delegation_confirm`, `delegation_finished` o `room_reply`.
    pub kind: String,
    pub key: String,
    #[serde(default)]
    pub bot_id: String,
    #[serde(default)]
    pub bot_name: String,
    #[serde(default)]
    pub room_id: Option<String>,
    #[serde(default)]
    pub room_name: Option<String>,
    #[serde(default)]
    pub locale: Option<String>,
}

/// Texto del aviso para un bot o una sala: nunca incluye prompts, respuestas ni rutas.
pub fn compose_bot_in(kind: &str, label_raw: &str, english: bool) -> Option<(String, String)> {
    let name: String = label_raw.trim().chars().take(40).collect();
    let label = if name.is_empty() { "Bot".to_owned() } else { name };
    if english {
        let (head, body) = match kind {
            "finished" => (format!("{label} has finished"), "Open Duovra to review the result.".to_string()),
            "scheduled_finished" => (format!("{label} finished a routine"), "Open Duovra to see the update.".to_string()),
            "permission" => (format!("{label} needs your permission"), "Open Duovra to approve or decline.".to_string()),
            "question" => (format!("{label} is waiting for your reply"), "Open Duovra to answer.".to_string()),
            "attention" => (format!("{label} needs your attention"), "Open Duovra to review and continue.".to_string()),
            "delegation_confirm" => (format!("{label} wants to delegate a task"), "Open Duovra to confirm or cancel.".to_string()),
            "delegation_finished" => (format!("{label} completed a delegation"), "Open Duovra to review the result.".to_string()),
            "room_reply" => (format!("New reply in {label}"), "Open Duovra to continue the conversation.".to_string()),
            "team_run_finished" | "workflow_finished" => (format!("Team finished in {label}"), "Open Duovra to review the room results.".to_string()),
            "team_run_failed" | "workflow_failed" => (format!("Team paused in {label}"), "Open Duovra to review the error.".to_string()),
            _ => return None,
        };
        return Some((head, body));
    }
    let (head, body) = match kind {
        "finished" => (format!("{label} ha terminado"), "Abre Duovra para revisar el resultado.".to_string()),
        "scheduled_finished" => (format!("{label} completó una rutina"), "Abre Duovra para ver el resultado.".to_string()),
        "permission" => (format!("{label} necesita tu permiso"), "Abre Duovra para aprobar o rechazar.".to_string()),
        "question" => (format!("{label} espera tu respuesta"), "Abre Duovra para contestar.".to_string()),
        "attention" => (format!("{label} requiere tu atención"), "Abre Duovra para revisar y continuar.".to_string()),
        "delegation_confirm" => (format!("{label} propone delegar una tarea"), "Abre Duovra para confirmar o cancelar.".to_string()),
        "delegation_finished" => (format!("{label} completó una delegación"), "Abre Duovra para revisar el resultado.".to_string()),
        "room_reply" => (format!("Nueva respuesta en {label}"), "Abre Duovra para ver la sala.".to_string()),
        "team_run_finished" | "workflow_finished" => (format!("Encargo completado en {label}"), "Abre Duovra para revisar el resultado de la sala.".to_string()),
        "team_run_failed" | "workflow_failed" => (format!("El equipo de {label} se detuvo"), "Abre Duovra para revisar el error.".to_string()),
        _ => return None,
    };
    Some((head, body))
}

/// Muestra un aviso nativo para un bot o una sala respetando el toggle global, sus categorías y permisos del SO.
#[tauri::command]
pub fn notify_bot_native(app: AppHandle, studio: State<'_, Arc<Studio>>, delivered: State<'_, Delivered>, notice: BotNotice) -> Result<bool, String> {
    if !crate::bots::settings::notification_allowed(&studio.db, &notice.kind) {
        return Ok(false);
    }
    let english = notice.locale.as_deref() == Some("en");
    let label = if matches!(notice.kind.as_str(), "room_reply" | "team_run_finished" | "team_run_failed" | "workflow_finished" | "workflow_failed") {
        notice.room_name.as_deref().unwrap_or(&notice.bot_name)
    } else {
        &notice.bot_name
    };
    let (title, body) = compose_bot_in(&notice.kind, label, english).ok_or("Aviso de bot no reconocido.")?;
    let has_target = !notice.bot_id.is_empty() || notice.room_id.as_deref().is_some_and(|r| !r.is_empty());
    if notice.key.is_empty() || notice.key.chars().count() > 200 || !has_target {
        return Err("Aviso de bot no válido.".into());
    }
    if !first_delivery(&mut delivered.0.lock(), &notice.key) {
        return Ok(false);
    }
    // En Linux/macOS/Windows respetamos los permisos del SO sin romper el flujo si el usuario los denegó.
    if let Ok(state) = app.notification().permission_state() {
        if matches!(state, tauri_plugin_notification::PermissionState::Denied) {
            return Ok(false);
        }
    }
    let mut builder = app.notification().builder().title(title).body(body);
    if let Some(room_id) = notice.room_id.as_deref().filter(|r| !r.is_empty()) {
        builder = builder.extra("roomId", json!(room_id));
    } else {
        builder = builder.extra("botId", json!(notice.bot_id));
    }
    match builder.show() {
        Ok(()) => Ok(true),
        Err(_) => Ok(false),
    }
}

/// Un tap en el aviso trae la ventana al frente y pide abrir su conversación, sala o bot.
pub fn register_tap_handler(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.notification().on_action(move |performed| {
        if performed.action_id() != "tap" {
            return;
        }
        let room_id = performed
            .notification()
            .and_then(|notification| notification.extra().get("roomId"))
            .and_then(|value| value.as_str())
            .map(str::to_owned);
        if let Some(room_id) = room_id {
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = handle.emit(OPEN_EVENT, json!({ "roomId": room_id }));
            return;
        }
        let bot_id = performed
            .notification()
            .and_then(|notification| notification.extra().get("botId"))
            .and_then(|value| value.as_str())
            .map(str::to_owned);
        if let Some(bot_id) = bot_id {
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = handle.emit(OPEN_EVENT, json!({ "botId": bot_id }));
            return;
        }
        let conversation = performed
            .notification()
            .and_then(|notification| notification.extra().get("conversationId"))
            .and_then(|value| value.as_str())
            .map(str::to_owned);
        if let Some(conversation_id) = conversation {
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = handle.emit(OPEN_EVENT, json!({ "conversationId": conversation_id }));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn avisos_sin_contenido_privado() {
        let (title, body) = compose_in("finished", "claude", false).unwrap();
        assert_eq!(title, "Claude Code ha terminado");
        assert_eq!(body, "Tu respuesta está lista en Duovra.");
        let (title, body) = compose_in("failed", "codex", false).unwrap();
        assert_eq!(title, "Codex no pudo terminar");
        assert_eq!(body, "Abre Duovra para revisar el error.");
        let (title, body) = compose_in("approval", "claude", false).unwrap();
        assert_eq!(title, "Claude Code necesita tu autorización");
        assert_eq!(body, "Abre Duovra para responder.");
    }

    #[test]
    fn avisos_en_ingles() {
        let (title, body) = compose_in("finished", "codex", true).unwrap();
        assert_eq!(title, "Codex has finished");
        assert_eq!(body, "Your response is ready in Duovra.");
        let (title, body) = compose_in("approval", "claude", true).unwrap();
        assert_eq!(title, "Claude Code needs your approval");
        assert_eq!(body, "Open Duovra to respond.");
        assert_eq!(compose_in("failed", "claude", true).unwrap().1, "Open Duovra to review the error.");
    }

    #[test]
    fn ignora_titulos_de_clientes_antiguos_y_conserva_ruta() {
        for kind in ["finished", "failed", "approval"] {
            for locale in ["es", "en"] {
                let notice: Notice = serde_json::from_value(json!({
                    "kind": kind, "key": "evento", "conversationId": "c1",
                    "title": "PROMPT_PRIVADO_FICTICIO", "agent": "codex", "locale": locale
                })).unwrap();
                let (title, body) = compose_in(&notice.kind, &notice.agent, locale == "en").unwrap();
                assert!(!title.contains("PROMPT_PRIVADO") && !body.contains("PROMPT_PRIVADO"));
                assert_eq!(notice.conversation_id, "c1");
            }
        }
        assert!(compose_in("started", "claude", false).is_none());
        assert!(compose_in("finished", "otro", false).is_none());
    }

    #[test]
    fn cada_aviso_se_muestra_una_sola_vez_y_la_memoria_tiene_limite() {
        let mut seen = Vec::new();
        assert!(first_delivery(&mut seen, "run:1:finished"));
        assert!(!first_delivery(&mut seen, "run:1:finished"), "el mismo evento no se repite");
        for index in 0..(MAX_REMEMBERED + 10) {
            first_delivery(&mut seen, &format!("approval:{index}"));
        }
        assert_eq!(seen.len(), MAX_REMEMBERED);
        assert!(first_delivery(&mut seen, "run:1:finished"), "una clave antigua puede volver a registrarse tras el límite");
    }

    #[test]
    fn avisos_de_bots_en_es_y_en_sin_contenido_privado() {
        let (title, body) = compose_bot_in("scheduled_finished", "Lía", false).unwrap();
        assert_eq!(title, "Lía completó una rutina");
        assert!(!body.contains("PROMPT"));
        let (title, body) = compose_bot_in("permission", "Lía", true).unwrap();
        assert_eq!(title, "Lía needs your permission");
        assert_eq!(body, "Open Duovra to approve or decline.");
        assert!(compose_bot_in("question", "Nilo", false).is_some());
        assert!(compose_bot_in("attention", "Nilo", true).is_some());
        assert_eq!(compose_bot_in("delegation_finished", "Lía", false).unwrap().0, "Lía completó una delegación");
        assert_eq!(compose_bot_in("delegation_finished", "Lía", true).unwrap().0, "Lía completed a delegation");
        assert!(compose_bot_in("desconocido", "Nilo", false).is_none());
    }
}
