//! Puente con el protocolo de Chrome DevTools (CDP) integrado en WebView2.
//!
//! Live Preview no inyecta scripts en la página para inspeccionarla: consola, red, capturas e
//! inspector visual se obtienen desde el proceso de Duovra con `CallDevToolsProtocolMethod` y
//! `GetDevToolsProtocolEventReceiver`. Es la API oficial del host de WebView2, no abre ningún
//! puerto de depuración y la página no puede interceptarla ni falsificar sus eventos.
//!
//! Todas las llamadas COM se ejecutan en el hilo de la interfaz (`with_webview`).

use anyhow::{anyhow, Result};
use serde_json::Value;
use tauri::Webview;

#[cfg(any(windows, test))]
type Registration = std::result::Result<(), String>;

// El despacho al hilo UI no certifica que COM haya instalado los manejadores.
#[cfg(any(windows, test))]
async fn registration_result(rx: tokio::sync::oneshot::Receiver<Registration>, timeout: std::time::Duration) -> Result<()> {
    tokio::time::timeout(timeout, rx)
        .await
        .map_err(|_| anyhow!("Tiempo agotado al registrar la protección de Live Preview."))?
        .map_err(|_| anyhow!("Registro de Live Preview interrumpido."))?
        .map_err(|e| anyhow!("No se pudo registrar la protección de Live Preview: {e}"))
}

#[cfg(windows)]
mod imp {
    use super::*;
    use webview2_com::{
        take_pwstr, CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler,
        HistoryChangedEventHandler, Microsoft::Web::WebView2::Win32::*, PermissionRequestedEventHandler,
    };
    use windows::core::{BOOL, HSTRING, PWSTR};
    use windows::Win32::Foundation::RECT;

    /// Una WebView2 oculta puede dejar pendientes las peticiones de captura. Se activa fuera del
    /// área cliente manteniendo el tamaño del documento; nunca tapa el compositor ni un diálogo.
    pub struct CaptureView {
        webview: Webview,
        bounds: Option<RECT>,
        current: std::sync::Arc<dyn Fn()->bool+Send+Sync>,
    }
    impl Drop for CaptureView {
        fn drop(&mut self) {
            let Some(bounds)=self.bounds.take() else{return};
            if !(self.current)(){return;}
            let current=self.current.clone();
            let _=self.webview.with_webview(move |platform| unsafe {
                // Una orden de bounds puede adelantarse mientras se despacha a UI.
                if !current(){return;}
                let controller=platform.controller();
                let _=controller.SetIsVisible(false);
                let _=controller.SetBounds(bounds);
            });
        }
    }
    pub async fn prepare_capture(webview:&Webview,current:std::sync::Arc<dyn Fn()->bool+Send+Sync>)->Result<CaptureView> {
        let (tx,rx)=tokio::sync::oneshot::channel();
        let owned=webview.clone();
        webview.with_webview(move |platform| unsafe {
            let controller=platform.controller();
            let mut guard=CaptureView{webview:owned,bounds:None,current};
            if !(guard.current)() {let _=tx.send(Err("La vista cambió antes de capturar.".to_string()));return;}
            let result=(||->windows::core::Result<()> {
                let mut visible=BOOL::default();controller.IsVisible(&mut visible)?;
                if !visible.as_bool() {
                    let mut bounds=RECT::default();controller.Bounds(&mut bounds)?;
                    let width=(bounds.right-bounds.left).max(1);let height=(bounds.bottom-bounds.top).max(1);
                    controller.SetBounds(RECT{left:-width-32,top:-height-32,right:-32,bottom:-32})?;
                    guard.bounds=Some(bounds);
                    if let Err(e)=controller.SetIsVisible(true) {
                        let _=controller.SetBounds(bounds);guard.bounds=None;return Err(e);
                    }
                }
                Ok(())
            })();
            // Si el receptor se cancela, el propio token devuelto se destruye y restaura la vista.
            let _=tx.send(result.map(|_|guard).map_err(|e|e.to_string()));
        })?;
        tokio::time::timeout(std::time::Duration::from_secs(5),rx).await
            .map_err(|_|anyhow!("No se pudo preparar la vista para capturar."))?
            .map_err(|_|anyhow!("Preparación de captura interrumpida."))?
            .map_err(|e|anyhow!(e))
    }

    /// Llama a un método CDP y devuelve su resultado JSON.
    pub async fn call(webview: &Webview, method: &str, params: Value) -> Result<Value> {
        let (tx, rx) = tokio::sync::oneshot::channel::<std::result::Result<String, String>>();
        let method_name = method.to_string();
        let params = params.to_string();
        webview.with_webview(move |platform| unsafe {
            let sent = (|| -> windows::core::Result<()> {
                let core = platform.controller().CoreWebView2()?;
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
                    let _ = tx.send(result.map(|_| json).map_err(|e| e.message().to_string()));
                    Ok(())
                }));
                core.CallDevToolsProtocolMethod(&HSTRING::from(method_name), &HSTRING::from(params), &handler)
            })();
            // Si la llamada falla, el manejador se descarta y `rx` informa del error.
            let _ = sent;
        })?;
        let json = tokio::time::timeout(std::time::Duration::from_secs(20), rx)
            .await
            .map_err(|_| anyhow!("La página no respondió a tiempo ({method})."))?
            .map_err(|_| anyhow!("La vista previa ya no está disponible."))?
            .map_err(|e| anyhow!("{method}: {e}"))?;
        Ok(serde_json::from_str(&json)?)
    }

    pub type Sink = std::sync::Arc<dyn Fn(&str, Value) + Send + Sync>;

    /// Suscribe eventos CDP, el historial (SPA incluidas) y deniega cualquier solicitud de
    /// permisos de la página (cámara, micrófono, ubicación, notificaciones…), avisando a `sink`.
    pub async fn subscribe(webview: &Webview, events: &'static [&'static str], sink: Sink) -> Result<()> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        webview.with_webview(move |platform| unsafe {
            let result = (|| -> windows::core::Result<()> {
                let controller = platform.controller().clone();
                let core = controller.CoreWebView2()?;
                // Instalar la denegación antes de cualquier observador opcional.
                let permissions = sink.clone();
                let mut token = 0i64;
                core.add_PermissionRequested(
                    &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                        let denied = args.as_ref().map(|args| args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY));
                        if !matches!(denied, Some(Ok(()))) {
                            // No se puede garantizar la denegación: bloquear navegación y cerrar
                            // también el controlador nativo, sin esperar al hilo de comandos.
                            permissions("Duovra.securityFailure", Value::Null);
                            let _ = controller.Close();
                            return match denied {
                                Some(Err(e)) => Err(e),
                                _ => Ok(()),
                            };
                        }
                        let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                        if let Some(args) = args {
                            let _ = args.PermissionKind(&mut kind);
                        }
                        let label = match kind {
                            COREWEBVIEW2_PERMISSION_KIND_MICROPHONE => "microphone",
                            COREWEBVIEW2_PERMISSION_KIND_CAMERA => "camera",
                            COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION => "geolocation",
                            COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS => "notifications",
                            COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ => "clipboard",
                            _ => "other",
                        };
                        permissions("Duovra.permission", serde_json::json!({ "kind": label }));
                        Ok(())
                    })),
                    &mut token,
                )?;
                for name in events {
                    let receiver = core.GetDevToolsProtocolEventReceiver(&HSTRING::from(*name))?;
                    let sink = sink.clone();
                    let mut token = 0i64;
                    receiver.add_DevToolsProtocolEventReceived(
                        &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                            let Some(args) = args else { return Ok(()) };
                            let mut raw = PWSTR::null();
                            args.ParameterObjectAsJson(&mut raw)?;
                            let json = take_pwstr(raw);
                            sink(name, serde_json::from_str(&json).unwrap_or(Value::Null));
                            Ok(())
                        })),
                        &mut token,
                    )?;
                }
                let history = sink.clone();
                let mut token = 0i64;
                core.add_HistoryChanged(
                    &HistoryChangedEventHandler::create(Box::new(move |sender, _| {
                        if let Some(sender) = sender {
                            history("Duovra.history", read_nav(&sender));
                        }
                        Ok(())
                    })),
                    &mut token,
                )?;
                Ok(())
            })();
            let _ = tx.send(result.map_err(|e| e.message().to_string()));
        })?;
        registration_result(rx, std::time::Duration::from_secs(20)).await
    }

    unsafe fn read_nav(core: &ICoreWebView2) -> Value {
        let mut url = PWSTR::null();
        let mut title = PWSTR::null();
        let mut back = BOOL::default();
        let mut forward = BOOL::default();
        let _ = core.Source(&mut url);
        let _ = core.DocumentTitle(&mut title);
        let _ = core.CanGoBack(&mut back);
        let _ = core.CanGoForward(&mut forward);
        serde_json::json!({
            "url": take_pwstr(url), "title": take_pwstr(title),
            "canGoBack": back.as_bool(), "canGoForward": forward.as_bool(),
        })
    }

    /// Estado de navegación actual (URL, título, atrás/adelante).
    pub async fn nav(webview: &Webview) -> Result<Value> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        webview.with_webview(move |platform| unsafe {
            if let Ok(core) = platform.controller().CoreWebView2() {
                let _ = tx.send(read_nav(&core));
            }
        })?;
        rx.await.map_err(|_| anyhow!("La vista previa ya no está disponible."))
    }

    /// Atrás, adelante o detener carga con la API nativa de WebView2.
    pub fn history(webview: &Webview, action: &str) -> Result<()> {
        let action = action.to_string();
        webview.with_webview(move |platform| unsafe {
            if let Ok(core) = platform.controller().CoreWebView2() {
                let _ = match action.as_str() {
                    "back" => core.GoBack(),
                    "forward" => core.GoForward(),
                    _ => core.Stop(),
                };
            }
        })?;
        Ok(())
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub struct CaptureView;
    pub async fn prepare_capture(_: &Webview,_:std::sync::Arc<dyn Fn()->bool+Send+Sync>)->Result<CaptureView>{Err(anyhow!("Live Preview solo está disponible en Windows."))}
    pub type Sink = std::sync::Arc<dyn Fn(&str, Value) + Send + Sync>;
    pub async fn call(_: &Webview, method: &str, _: Value) -> Result<Value> {
        Err(anyhow!("{method}: Live Preview solo está disponible en Windows."))
    }
    pub async fn subscribe(_: &Webview, _: &'static [&'static str], _: Sink) -> Result<()> {
        Err(anyhow!("Live Preview solo está disponible en Windows."))
    }
    pub async fn nav(_: &Webview) -> Result<Value> {
        Ok(Value::Null)
    }
    pub fn history(webview: &Webview, action: &str) -> Result<()> {
        if action == "back" || action == "forward" {
            webview.eval(if action == "back" { "history.back()" } else { "history.forward()" })?;
        }
        Ok(())
    }
}

pub use imp::*;

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn only_confirmed_registration_succeeds() {
        let (tx, rx) = tokio::sync::oneshot::channel();
        tx.send(Ok(())).unwrap();
        assert!(registration_result(rx, Duration::from_secs(1)).await.is_ok());
        let (tx, rx) = tokio::sync::oneshot::channel();
        tx.send(Err("fixture COM".into())).unwrap();
        assert!(registration_result(rx, Duration::from_secs(1)).await.unwrap_err().to_string().contains("fixture COM"));
        let (tx, rx) = tokio::sync::oneshot::channel();
        drop(tx);
        assert!(registration_result(rx, Duration::from_secs(1)).await.is_err());
        let (_tx, rx) = tokio::sync::oneshot::channel();
        assert!(registration_result(rx, Duration::from_millis(1)).await.is_err());
    }
}
