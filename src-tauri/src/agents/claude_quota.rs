//! Transporte experimental de control, sin mensajes de usuario ni procesos residentes.
use super::Studio;
use anyhow::{anyhow, bail, ensure, Result};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::{collections::HashMap, path::Path, process::Stdio, sync::{Arc, atomic::{AtomicU64, Ordering}}, time::Duration};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

const OUTPUT_MAX: u64 = 512 * 1024;
const PERIOD: i64 = 5 * 60_000;
const CLOSE_GRACE: Duration = Duration::from_secs(5);

#[derive(Default)]
pub struct Probe {
    gate: tokio::sync::Mutex<()>,
    generation: AtomicU64,
    child: Mutex<Option<crate::process_tree::TreeKiller>>,
    retries: Mutex<HashMap<String, (u32, i64, &'static str)>>,
}
impl Probe { pub fn invalidate(&self) { self.generation.fetch_add(1, Ordering::SeqCst); if let Some(child) = self.child.lock().take() { child.terminate(); } } }

#[derive(Debug)]
enum ProbeIssue { Incompatible, Unknown }
impl std::fmt::Display for ProbeIssue { fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { write!(f,"{self:?}") } }
impl std::error::Error for ProbeIssue {}

/// Versiones de Claude Code cuyo `get_usage` se ha verificado (2.1.309 y 2.1.325) y las compatibles
/// posteriores de la rama 2.x. Una versión anterior o de otra rama mayor se trata como incompatible.
fn version_supported(raw: &str) -> bool {
    let core = raw.split(['-', '+']).next().unwrap_or_default();
    let parts: Vec<u64> = core.split('.').map_while(|p| p.parse().ok()).collect();
    match parts.as_slice() {
        [major, minor, patch, ..] => *major == 2 && (*minor, *patch) >= (1, 309),
        _ => false,
    }
}

fn delay(failures: u32) -> i64 { PERIOD * (1i64 << failures.saturating_sub(1).min(4)).min(12) }

/// ISO 8601 UTC de get_usage; no mezcla milisegundos con los segundos internos de renovación.
pub(crate) fn iso_seconds(raw: &str) -> Option<i64> {
    let utc = raw.strip_suffix('Z').or_else(|| raw.strip_suffix("+00:00"))?;
    let (date, time) = utc.split_once('T')?;
    let d: Vec<i64> = date.split('-').map(str::parse).collect::<std::result::Result<_,_>>().ok()?;
    let t: Vec<i64> = time.split('.').next()?.split(':').map(str::parse).collect::<std::result::Result<_,_>>().ok()?;
    if d.len()!=3 || t.len()!=3 || !(1970..=9999).contains(&d[0]) || !(1..=12).contains(&d[1]) || !(0..24).contains(&t[0]) || !(0..60).contains(&t[1]) || !(0..60).contains(&t[2]) { return None; }
    let leap = d[0]%4==0 && (d[0]%100!=0 || d[0]%400==0);
    let days = [31,if leap {29} else {28},31,30,31,30,31,31,30,31,30,31];
    if !(1..=days[(d[1]-1) as usize]).contains(&d[2]) { return None; }
    let y = d[0] - i64::from(d[1] <= 2); let era = y / 400; let yoe = y - era * 400;
    let m = d[1] + if d[1]>2 {-3} else {9};
    let civil = era*146097 + yoe*365 + yoe/4 - yoe/100 + (153*m+2)/5 + d[2]-1 - 719468;
    Some(civil*86400 + t[0]*3600 + t[1]*60 + t[2])
}

/// Esquema verificado en 2.1.325: las ventanas cuelgan de `rate_limits` y `rate_limits_available`
/// indica si la cuenta las tiene. En 2.1.309 las ventanas estaban en `usage` o en la raíz.
fn window_root(usage: &Value) -> &Value {
    for key in ["rate_limits", "usage"] {
        if usage[key].is_object() { return &usage[key]; }
    }
    usage
}

pub(crate) fn normalize(usage: &Value, account: Option<&str>, at: i64) -> Option<Value> {
    if usage["rate_limits_available"] == json!(false) { return None; }
    let mut windows = serde_json::Map::new();
    for (key, w) in window_root(usage).as_object()? {
        // Solo ventanas documentadas por el transporte. No suma modelos al plan.
        if !matches!(key.as_str(), "five_hour" | "seven_day" | "seven_day_opus" | "seven_day_sonnet" | "seven_day_oauth_apps" | "seven_day_cowork") { continue; }
        // `utilization_precise` (2.1.325) conserva decimales; si falta se usa el entero.
        let Some(used) = [&w["utilization_precise"], &w["utilization"]].into_iter().filter_map(|v| v.as_f64())
            .find(|v| v.is_finite() && (0.0..=100.0).contains(v)) else { continue };
        let reset = w["resets_at"].as_str().and_then(iso_seconds);
        windows.insert(key.clone(), json!({"usedPercent":used,"resetsAt":reset,"receivedAt":at}));
    }
    if windows.is_empty() { return None; }
    Some(json!({"accountId":account,"accountLabel":null,"receivedAt":at,"source":"get_usage","windows":windows}))
}

fn command(exe: &Path, dir: Option<&str>, cwd: &Path) -> tokio::process::Command {
    let mut cmd = crate::util::hidden_command(exe);
    if let Some(dir) = dir { cmd.env("CLAUDE_CONFIG_DIR", dir); }
    cmd.current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    cmd
}

fn spawn(studio: &Studio, generation: u64, cmd: &mut tokio::process::Command) -> Result<crate::process_tree::TreeChild> {
    let _lifecycle = studio.lifecycle.lock();
    ensure!(studio.claude_quota.generation.load(Ordering::SeqCst) == generation && studio.runs.lock().is_empty() && !studio.shutting_down.load(Ordering::SeqCst), "Sondeo cancelado antes de iniciar");
    let child = crate::process_tree::spawn_contained(cmd)?;
    *studio.claude_quota.child.lock() = child.terminator();
    Ok(child)
}

async fn identity(studio: &Studio, generation: u64, exe: &Path, dir: Option<&str>, cwd: &Path) -> Result<Value> {
    let mut cmd = command(exe, dir, cwd); cmd.args(["auth","status"]); cmd.stdin(Stdio::null());
    let mut child = spawn(studio, generation, &mut cmd)?;
    let mut bytes = Vec::new();
    child.stdout.take().ok_or_else(|| anyhow!("Sin stdout"))?.take(64*1024+1).read_to_end(&mut bytes).await?;
    ensure!(bytes.len() <= 64*1024 && child.wait().await?.success(), "Identidad no disponible");
    let auth: Value = serde_json::from_slice(&bytes)?;
    if auth["loggedIn"] != true || !auth["email"].is_string() { bail!(ProbeIssue::Incompatible); }
    if !auth["authMethod"].as_str().is_some_and(|s| matches!(s,"claude.ai" | "oauth")) { bail!(ProbeIssue::Incompatible); }
    Ok(json!({"email":auth["email"],"orgId":auth["orgId"],"authMethod":auth["authMethod"],"apiProvider":auth["apiProvider"]}))
}

pub(crate) fn control_request(id: &str, subtype: &str) -> Value {
    let mut request = json!({"subtype":subtype});
    if subtype == "initialize" { request["skip_behaviors"] = json!(true); }
    json!({"type":"control_request","request_id":id,"request":request})
}

async fn transport(studio: &Studio, generation: u64, exe: &Path, dir: Option<&str>, cwd: &Path) -> Result<Value> {
    let mut cmd = command(exe, dir, cwd);
    cmd.args(["-p","--input-format","stream-json","--output-format","stream-json","--verbose","--permission-prompts","host",
        "--no-session-persistence","--strict-mcp-config","--mcp-config","{\"mcpServers\":{}}","--tools","","--setting-sources","","--settings","{\"disableAllHooks\":true}"]);
    let mut child = spawn(studio, generation, &mut cmd)?;
    let mut stdin = child.stdin.take().ok_or_else(|| anyhow!("Sin stdin"))?;
    let mut lines = BufReader::new(child.stdout.take().ok_or_else(|| anyhow!("Sin stdout"))?.take(OUTPUT_MAX+1));
    let mut used = 0;
    let mut result = Value::Null;
    for (id, subtype) in [("duovra-quota-init","initialize"),("duovra-quota-usage","get_usage")] {
        let req = control_request(id, subtype);
        stdin.write_all(format!("{req}\n").as_bytes()).await?; stdin.flush().await?;
        loop {
            let mut line = Vec::new(); let size = lines.read_until(b'\n', &mut line).await?; used += size;
            ensure!(size > 0 && used as u64 <= OUTPUT_MAX, "Salida de cuota ausente o excesiva");
            let v: Value = serde_json::from_slice(&line)?;
            ensure!(!matches!(v["type"].as_str(), Some("user" | "assistant" | "stream_event")), "El sondeo recibió actividad de inferencia");
            if v["type"] != "control_response" || v["response"]["request_id"] != id { continue; }
            if v["response"]["subtype"] != "success" { bail!(ProbeIssue::Incompatible); }
            result = v["response"]["response"].clone();
            if subtype == "initialize" {
                // Allowlist por rango: 2.1.309 y 2.1.325 verificadas; la 2.x posterior degrada a `incompatible`
                // si get_usage deja de responder con ventanas reconocibles.
                if !result["claude_code_version"].as_str().is_some_and(version_supported) { bail!(ProbeIssue::Incompatible); }
            }
            break;
        }
    }
    // Cierre limpio: stdin cerrado y espera acotada a que la CLI salga; si no lo hace, se termina el árbol.
    drop(stdin);
    let drain = async {
        loop {
            let mut line=Vec::new(); let size=lines.read_until(b'\n',&mut line).await?; if size==0 {break;}
            used+=size; ensure!(used as u64 <= OUTPUT_MAX,"Salida de cuota excesiva");
            let event: Value=serde_json::from_slice(&line)?;
            ensure!(!matches!(event["type"].as_str(),Some("user"|"assistant"|"stream_event")),"Actividad de inferencia inesperada");
        }
        ensure!(child.wait().await?.success(), "La CLI no terminó normalmente");
        Ok::<_, anyhow::Error>(())
    };
    match tokio::time::timeout(CLOSE_GRACE, drain).await {
        Ok(done) => done?,
        Err(_) => { if let Some(killer) = studio.claude_quota.child.lock().take() { killer.terminate(); } bail!("La CLI no cerró tras la consulta"); }
    }
    Ok(result)
}

/// Lectura de cuota sin enviar mensajes de chat. `manual` ignora el backoff de errores previos
/// (el usuario pidió actualizar); la lectura automática lo respeta.
pub async fn refresh(studio: Arc<Studio>, manual: bool) -> Result<Value> {
    if !cfg!(windows) { return Ok(json!({"status":"validationRequired"})); }
    let Ok(_one) = studio.claude_quota.gate.try_lock() else { return Ok(json!({"status":"busy"})); };
    let (target, generation, started, exe) = {
        let _lifecycle = studio.lifecycle.lock();
        if !studio.runs.lock().is_empty() || !studio.preparing.lock().is_empty() || !studio.capturing.lock().is_empty() || studio.shutting_down.load(Ordering::SeqCst) { return Ok(json!({"status":"busy"})); }
        (studio.active_provider_target("claude")?, studio.claude_quota.generation.load(Ordering::SeqCst), crate::util::now_ms(), studio.executable("claude")?)
    };
    let key = target.account_id.clone().unwrap_or_else(|| "default".into());
    if !manual {
        if let Some((_,next,status)) = studio.claude_quota.retries.lock().get(&key).filter(|(_,next,_)| *next > started) { return Ok(json!({"status":status,"nextAt":next})); }
    }
    let scratch = std::env::temp_dir().join(format!("duovra-quota-{}", crate::util::new_id()));
    std::fs::create_dir(&scratch)?;
    let query = async {
        let before = identity(&studio, generation, &exe, target.config_dir.as_deref(), &scratch).await?;
        let usage = transport(&studio, generation, &exe, target.config_dir.as_deref(), &scratch).await?;
        let after = identity(&studio, generation, &exe, target.config_dir.as_deref(), &scratch).await?;
        ensure!(before == after, "La identidad cambió durante la consulta");
        normalize(&usage, target.account_id.as_deref(), started).ok_or_else(|| anyhow!(ProbeIssue::Unknown))
    };
    let cancel = async { loop { tokio::time::sleep(Duration::from_millis(100)).await; if studio.claude_quota.generation.load(Ordering::SeqCst) != generation { break; } } };
    let read = tokio::select! {
        result = tokio::time::timeout(Duration::from_secs(15), query) => result.map_err(|_| anyhow!("Tiempo de cuota agotado")).and_then(|v| v),
        _ = cancel => Err(anyhow!("Consulta de cuota cancelada")),
    };
    // Timeout o cancelación: el árbol de procesos se termina explícitamente, sin hijos huérfanos.
    if let Some(killer) = studio.claude_quota.child.lock().take() { killer.terminate(); }
    // Solo se retira el directorio vacío creado por esta consulta; nunca un perfil del usuario.
    let _ = std::fs::remove_dir(&scratch);
    let _lifecycle = studio.lifecycle.lock();
    if studio.claude_quota.generation.load(Ordering::SeqCst) != generation || studio.active_provider_target("claude")? != target || studio.executable("claude")? != exe { return Ok(json!({"status":"cancelled"})); }
    match read {
        Ok(snapshot) => {
            let all = studio.db.merge_claude_quota(&key, &snapshot)?;
            studio.claude_quota.retries.lock().remove(&key);
            studio.emit(json!({"type":"rateLimits","agent":"claude","data":all}));
            Ok(json!({"status":"fresh","data":all}))
        }
        Err(error) => {
            let status = match error.downcast_ref::<ProbeIssue>() { Some(ProbeIssue::Incompatible) => "incompatible", Some(ProbeIssue::Unknown) => "unknown", None => "failed" };
            let mut retries = studio.claude_quota.retries.lock(); let failures = retries.get(&key).map(|v| v.0).unwrap_or(0)+1;
            retries.insert(key, (failures, started+delay(failures), status));
            // Errores acotados, sin contenido ni identidad del proveedor.
            Ok(json!({"status":status,"nextAt":started+delay(failures)}))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn normalizacion_no_inventa_ceros_y_separa_escalas() {
        let n=normalize(&json!({"five_hour":{"utilization":25.5,"resets_at":"2026-12-04T12:00:00Z"},"seven_day":null,"seven_day_opus":{"utilization":100}}),Some("a"),1).unwrap();
        assert_eq!(n["windows"]["five_hour"]["usedPercent"],25.5);
        assert_eq!(n["windows"]["five_hour"]["resetsAt"],1796385600i64);
        assert!(n["windows"].get("seven_day").is_none());
        assert!(normalize(&json!({"five_hour":{"utilization":-1}}),None,1).is_none());
        assert!(iso_seconds("2026-02-29T12:00:00Z").is_none());
    }
    #[test] fn rango_de_versiones_admitidas() {
        for ok in ["2.1.309","2.1.325","2.1.400","2.2.0","2.10.1","2.1.325-beta.1"] { assert!(version_supported(ok), "{ok}"); }
        for bad in ["2.1.308","2.0.999","1.9.9","3.0.0","2.1","","abc"] { assert!(!version_supported(bad), "{bad}"); }
    }
    #[test] fn esquema_rate_limits_de_2_1_325() {
        // Extracto real verificado en la Fase 2B (valores de cuenta, sin datos personales).
        let real=json!({"session":{"total_cost_usd":0},"subscription_type":"pro","rate_limits_available":true,"rate_limits":{
            "five_hour":{"utilization":42,"utilization_precise":41.4,"resets_at":"2026-12-07T15:40:00.276277+00:00","limit_dollars":null,"locked_reason":null},
            "seven_day":{"utilization":11,"utilization_precise":10.8,"resets_at":"2026-12-13T14:00:00.276297+00:00"},
            "seven_day_opus":null,"seven_day_sonnet":null,"seven_day_oauth_apps":null,"seven_day_cowork":null,
            "limits":[{"kind":"session","percent":42}]}});
        let n=normalize(&real,Some("a"),7).unwrap();
        assert_eq!(n["windows"]["five_hour"]["usedPercent"],41.4);
        assert_eq!(n["windows"]["seven_day"]["usedPercent"],10.8);
        assert_eq!(n["windows"]["five_hour"]["resetsAt"],iso_seconds("2026-12-07T15:40:00Z").unwrap());
        assert_eq!(n["windows"].as_object().unwrap().len(),2,"ni `limits` ni ventanas nulas son ventanas");
        // Cuenta sin ventanas: desconocido, nunca ceros inventados.
        assert!(normalize(&json!({"rate_limits_available":false,"rate_limits":{"five_hour":{"utilization":5}}}),None,1).is_none());
        // 2.1.309: ventanas en la raíz o bajo `usage`.
        assert!(normalize(&json!({"usage":{"five_hour":{"utilization":5}}}),None,1).is_some());
    }
    #[test] fn solo_control_y_backoff_acotado() {
        assert_eq!(control_request("i","initialize")["request"]["skip_behaviors"],true);
        for s in ["initialize","get_usage"] { assert_eq!(control_request("i",s)["type"],"control_request"); }
        assert_eq!((1..=6).map(delay).collect::<Vec<_>>(),vec![300000,600000,1200000,2400000,3600000,3600000]);
    }
    #[test] fn ventanas_parciales_eventos_tardios_y_cuentas_concurrentes() {
        let db=Arc::new(crate::db::Db::open_memory().unwrap());
        let snapshot=|at, windows| json!({"accountId":"a","receivedAt":at,"windows":windows});
        db.merge_claude_quota("a",&snapshot(10,json!({"five_hour":{"usedPercent":10},"seven_day":{"usedPercent":20}}))).unwrap();
        db.merge_claude_quota("a",&snapshot(20,json!({"five_hour":{"usedPercent":30}}))).unwrap();
        let all=db.merge_claude_quota("a",&snapshot(15,json!({"five_hour":{"usedPercent":1},"seven_day":{"usedPercent":25}}))).unwrap();
        assert_eq!(all["a"]["windows"]["five_hour"]["usedPercent"],30);
        assert_eq!(all["a"]["windows"]["seven_day"]["receivedAt"],15);
        let threads:Vec<_>=(0..4).map(|i| { let db=db.clone();std::thread::spawn(move||db.merge_claude_quota(&format!("account-{i}"),&json!({"receivedAt":30,"windows":{"five_hour":{"usedPercent":i}}})).unwrap()) }).collect();
        for thread in threads {thread.join().unwrap();}
        assert_eq!(db.get_setting("quota.claude").unwrap().as_object().unwrap().len(),5);
        let probe=Probe::default(); let _lock=probe.gate.try_lock().unwrap();assert!(probe.gate.try_lock().is_err());
        probe.invalidate(); assert_eq!(probe.generation.load(Ordering::SeqCst),1);
    }
}

#[cfg(all(test,windows))]
mod windows_tests {
    use super::*;
    use crate::agents::sim_tests::Sim;
    fn runtime() -> tokio::runtime::Runtime { tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap() }
    #[test] fn protocolo_de_control_en_windows_sin_mensajes_de_usuario() {
        let sim=Sim::new("quota-control");
        let exe=sim.agent("claude",r#"import {createInterface} from 'node:readline';
          const input=createInterface({input:process.stdin}); input.on('line',line=>{
            const r=JSON.parse(line); if(r.type!=='control_request'||!['initialize','get_usage'].includes(r.request.subtype))process.exit(21);
            if(r.request.subtype==='initialize'&&!r.request.skip_behaviors)process.exit(22);
            console.log(JSON.stringify({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:r.request.subtype==='initialize'?{claude_code_version:'2.1.309'}:{five_hour:{utilization:42,resets_at:'2026-12-04T12:00:00Z'}}}}));
          });"#);
        runtime().block_on(async {
            let usage=tokio::time::timeout(Duration::from_secs(8),transport(&sim.studio,0,&exe,None,&sim.dir)).await.unwrap().unwrap();
            assert_eq!(usage["five_hour"]["utilization"],42);
            sim.studio.claude_quota.invalidate();
            assert!(transport(&sim.studio,0,&exe,None,&sim.dir).await.is_err(),"una generación cancelada no inicia otro proceso");
        });
    }
    #[test] fn protocolo_2_1_325_lee_rate_limits_y_cierra_limpio() {
        let sim=Sim::new("quota-2-1-325");
        let exe=sim.agent("claude",r#"import {createInterface} from 'node:readline';
          const input=createInterface({input:process.stdin}); input.on('line',line=>{
            const r=JSON.parse(line); const init=r.request.subtype==='initialize';
            console.log(JSON.stringify({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:init?{claude_code_version:'2.1.325'}:{rate_limits_available:true,rate_limits:{five_hour:{utilization:42,utilization_precise:41.4,resets_at:'2026-12-07T15:40:00+00:00'}}}}}));
          });"#);
        runtime().block_on(async {
            let usage=tokio::time::timeout(Duration::from_secs(8),transport(&sim.studio,0,&exe,None,&sim.dir)).await.unwrap().unwrap();
            let n=normalize(&usage,None,1).unwrap();
            assert_eq!(n["windows"]["five_hour"]["usedPercent"],41.4);
        });
    }
    #[test] fn timeout_y_salida_excesiva_limpian_el_job() {
        let sim=Sim::new("quota-timeout");
        let exe=sim.agent("claude","setInterval(()=>{},1000);");
        runtime().block_on(async {
            assert!(tokio::time::timeout(Duration::from_millis(300),transport(&sim.studio,0,&exe,None,&sim.dir)).await.is_err());
            sim.studio.claude_quota.invalidate();
        });
        let exe=sim.agent("claude","console.log('x'.repeat(600000));setInterval(()=>{},1000);");
        runtime().block_on(async { assert!(tokio::time::timeout(Duration::from_secs(5),transport(&sim.studio,1,&exe,None,&sim.dir)).await.unwrap().is_err()); });
        sim.studio.claude_quota.invalidate();
    }
}
