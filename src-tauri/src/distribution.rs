//! Transporte de reportes y actualización firmada desde el proceso nativo.

use std::{sync::Arc, time::Duration};

use reqwest::{redirect, ClientBuilder, Url};
use serde::Serialize;
use serde_json::Value;
use tauri::{ipc::Channel, AppHandle, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

use crate::agents::Studio;
use crate::telemetry::{ErrorKind, Event, Telemetry, UpdaterStep};

const MAX_REPORT_BYTES: usize = 1_500_000;
const BUSY: &str = "Ya hay una operación de actualización en curso.";

fn https_client(client: ClientBuilder) -> ClientBuilder {
    let client = client.https_only(true);
    #[cfg(feature = "qa-loopback")]
    if let Some(certificate) = option_env!("STUDIO_QA_TLS_CERT_PEM") {
        let ca = reqwest::Certificate::from_pem(certificate.as_bytes()).expect("certificado TLS de QA");
        return client.add_root_certificate(ca).no_proxy();
    }
    client
}

fn report_endpoint(app: &AppHandle) -> Option<Url> {
    if app.config().identifier == crate::RC1_QA_IDENTIFIER || app.config().identifier == crate::qa_isolation::IDENTIFIER {
        return None;
    }
    let endpoint = option_env!("STUDIO_REPORT_ENDPOINT")?;
    #[cfg(feature = "qa-loopback")]
    let endpoint = if std::env::var_os("DUOVRA_QA_LIVE_REPORT").is_some() {
        "https://duovra-bug-reports.duovra.workers.dev/report"
    } else {
        endpoint
    };
    let url = Url::parse(endpoint).ok()?;
    (url.scheme() == "https" && url.host_str().is_some() && url.username().is_empty()
        && url.password().is_none() && url.query().is_none() && url.fragment().is_none())
        .then_some(url)
}

fn updater_enabled(app: &AppHandle) -> bool {
    if app.config().identifier == crate::qa_isolation::IDENTIFIER { return false; }
    app.config().plugins.0.get("updater").is_some_and(|config| {
        config["pubkey"].as_str().is_some_and(|key| !key.trim().is_empty())
            && config["endpoints"].as_array().is_some_and(|list| !list.is_empty())
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DistributionInfo {
    version: String,
    platform: String,
    reporting_enabled: bool,
    updater_enabled: bool,
}

#[tauri::command]
pub fn distribution_info(app: AppHandle) -> DistributionInfo {
    DistributionInfo {
        version: app.package_info().version.to_string(),
        platform: format!("{} ({})", crate::util::os_name(), std::env::consts::ARCH),
        reporting_enabled: report_endpoint(&app).is_some(),
        updater_enabled: updater_enabled(&app),
    }
}

#[tauri::command]
pub async fn submit_report(app: AppHandle, report: Value) -> Result<Value, String> {
    let endpoint = report_endpoint(&app).ok_or("El servicio de reportes aún no está configurado.")?;
    let body = serde_json::to_vec(&report).map_err(|_| "El reporte no es válido.")?;
    if body.len() > MAX_REPORT_BYTES {
        return Err("El reporte supera el tamaño permitido.".into());
    }
    let client = https_client(reqwest::Client::builder())
        .redirect(redirect::Policy::none())
        .timeout(Duration::from_secs(32))
        .build()
        .map_err(|_| "No se pudo iniciar la conexión con el servicio.")?;
    let response = client
        .post(endpoint)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|_| "No se recibió confirmación del servicio. Puedes reintentar con el mismo reporte.")?;
    match response.status().as_u16() {
        200 | 201 => response.json().await.map_err(|_| "La confirmación del servicio no es válida.".into()),
        409 => Err("El servicio ya está procesando este identificador. Reintenta más tarde.".into()),
        429 => Err("Se alcanzó el límite de reportes. Inténtalo más tarde.".into()),
        400 | 413 | 415 => Err("El servicio rechazó el contenido o el tamaño del reporte.".into()),
        _ => Err("El servicio no pudo confirmar la creación de la incidencia.".into()),
    }
}

#[derive(Default)]
pub struct Updates(Mutex<Option<Package>>);

struct Package {
    update: Update,
    bytes: Option<Vec<u8>>,
}

#[derive(Serialize)]
pub struct AvailableUpdate {
    version: String,
    notes: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DownloadEvent {
    Progress { received: u64, total: Option<u64> },
    Verifying,
}

/// Versión nueva ya contada y, mientras se instala una, `[versión anterior, versión nueva]`. Solo en local.
const ANNOUNCED: &str = "updates.announced";
const INSTALLING: &str = "updates.installing";

/// Cuenta cada versión disponible una sola vez por equipo, no en cada comprobación.
fn report_available(app: &AppHandle, version: &str) {
    let (Some(telemetry), Some(studio)) = (app.try_state::<Telemetry>(), app.try_state::<Arc<Studio>>()) else { return };
    if !telemetry.enabled() || studio.db.get_setting_str(ANNOUNCED).as_deref() == Some(version) { return; }
    telemetry.record(Event::Updater { step: UpdaterStep::UpdateAvailable });
    let _ = studio.db.set_setting(ANNOUNCED, &serde_json::json!(version));
}

/// Resultado de la instalación iniciada en el arranque anterior. No se puede saber antes: en Windows el
/// instalador cierra Duovra nada más empezar.
pub fn report_update_result(app: &AppHandle, telemetry: &Telemetry) {
    let Some(studio) = app.try_state::<Arc<Studio>>() else { return };
    let Some(marker) = studio.db.get_setting(INSTALLING).filter(|v| !v.is_null()) else { return };
    let _ = studio.db.set_setting(INSTALLING, &Value::Null);
    match update_installed(&marker, env!("CARGO_PKG_VERSION")) {
        Some(true) => telemetry.record(Event::Updater { step: UpdaterStep::UpdateInstalled }),
        Some(false) => report_failed(telemetry, ErrorKind::UpdaterInstallFail),
        None => {}
    }
}

/// `None` si la versión en marcha no es ninguna de las dos (p. ej. se instaló otra a mano).
fn update_installed(marker: &Value, current: &str) -> Option<bool> {
    let (from, to) = (marker.get(0)?.as_str()?, marker.get(1)?.as_str()?);
    if current == to { Some(true) } else if current == from { Some(false) } else { None }
}

fn report_failed(telemetry: &Telemetry, error: ErrorKind) {
    telemetry.record(Event::Updater { step: UpdaterStep::UpdateFailed });
    telemetry.record(Event::Error { error });
}

#[tauri::command]
pub async fn check_update(app: AppHandle, state: State<'_, Updates>) -> Result<Option<AvailableUpdate>, String> {
    let mut slot = state.0.try_lock().map_err(|_| BUSY)?;
    if !updater_enabled(&app) {
        return Ok(None);
    }
    // El updater también usa este cliente para el instalador y sus redirecciones.
    let update = app
        .updater_builder()
        .timeout(Duration::from_secs(120))
        .configure_client(https_client)
        .build()
        .map_err(|_| "La configuración del canal de actualización no es válida.")?
        .check()
        .await
        .map_err(|_| "No se pudo consultar el canal de actualización.")?;
    let Some(update) = update else {
        *slot = None;
        return Ok(None);
    };
    if update.download_url.scheme() != "https" {
        return Err("El canal devolvió un instalador sin HTTPS.".into());
    }
    let info = AvailableUpdate {
        version: update.version.clone(),
        notes: update.body.as_ref().map(|body| body.chars().take(12_000).collect()),
    };
    // Una comprobación en segundo plano no invalida el instalador ya verificado para esta versión.
    if !slot.as_ref().is_some_and(|package| package.update.version == update.version && package.bytes.is_some()) {
        *slot = Some(Package { update, bytes: None });
        report_available(&app, &info.version);
    }
    Ok(Some(info))
}

#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    state: State<'_, Updates>,
    version: String,
    events: Channel<DownloadEvent>,
) -> Result<(), String> {
    let mut slot = state.0.try_lock().map_err(|_| BUSY)?;
    let package = slot.as_mut().filter(|p| p.update.version == version)
        .ok_or("Vuelve a comprobar si hay una actualización.")?;
    let mut received = 0u64;
    let mut last_progress = std::time::Instant::now();
    let bytes = package.update.download(
        |length, total| {
            received += length as u64;
            if last_progress.elapsed() >= Duration::from_millis(120) || total == Some(received) {
                let _ = events.send(DownloadEvent::Progress { received, total });
                last_progress = std::time::Instant::now();
            }
        },
        || { let _ = events.send(DownloadEvent::Verifying); },
    ).await.map_err(|error| {
        if let Some(telemetry) = app.try_state::<Telemetry>() {
            report_failed(&telemetry, match error {
                tauri_plugin_updater::Error::Reqwest(_) | tauri_plugin_updater::Error::Network(_) => ErrorKind::Network,
                _ => ErrorKind::UpdaterSigFail,
            });
        }
        match error {
            tauri_plugin_updater::Error::Reqwest(_) | tauri_plugin_updater::Error::Network(_) =>
                "No se pudo descargar el instalador. Comprueba la conexión y reintenta.",
            _ => "No se pudo verificar la firma o la versión del instalador.",
        }
    })?;
    package.bytes = Some(bytes);
    Ok(())
}

#[tauri::command]
pub fn install_update(
    app: AppHandle,
    state: State<'_, Updates>,
    studio: State<'_, Arc<Studio>>,
    version: String,
) -> Result<(), String> {
    let slot = state.0.try_lock().map_err(|_| BUSY)?;
    let package = slot.as_ref().filter(|p| p.update.version == version)
        .ok_or("Vuelve a comprobar si hay una actualización.")?;
    let bytes = package.bytes.as_ref().ok_or("Descarga y verifica el instalador primero.")?;
    studio.when_idle_for_update(|| {
        let _ = studio.db.set_setting(INSTALLING, &serde_json::json!([env!("CARGO_PKG_VERSION"), version]));
        package.update.install(bytes)
    })
        .map_err(|error| error.to_string())?
        .map_err(|_| {
            let _ = studio.db.set_setting(INSTALLING, &Value::Null);
            if let Some(telemetry) = app.try_state::<Telemetry>() { report_failed(&telemetry, ErrorKind::UpdaterInstallFail); }
            "No se pudo iniciar el instalador verificado. Puedes reintentar.".into()
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_resultado_de_la_actualizacion_se_conoce_en_el_arranque_siguiente() {
        let marker = serde_json::json!(["1.0.32", "1.0.33"]);
        assert_eq!(update_installed(&marker, "1.0.33"), Some(true));
        assert_eq!(update_installed(&marker, "1.0.32"), Some(false), "el instalador se canceló o falló");
        assert_eq!(update_installed(&marker, "1.0.34"), None);
        assert_eq!(update_installed(&serde_json::json!("1.0.33"), "1.0.33"), None);
    }
}
