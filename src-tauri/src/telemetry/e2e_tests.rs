//! Contrato extremo a extremo: el cliente real envía a la recepción real (Worker de
//! `services/analytics` con su SQL de producción sobre SQLite en memoria) por loopback.
//! Arnés: `scripts/qa/analytics-loopback.mjs`. Sin Cloudflare, cuentas ni datos reales.
use super::*;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
#[cfg(windows)]
use serde_json::json;

struct Reception { child: Child, port: u16 }

impl Reception {
    fn start(fail_first: usize) -> Self {
        let node = which::which("node").expect("node para la recepción local");
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/qa/analytics-loopback.mjs");
        let mut child = Command::new(node).arg(script).arg(format!("--fail-first={fail_first}"))
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let port = line.trim().strip_prefix("READY ").expect("recepción preparada").parse().unwrap();
        Reception { child, port }
    }
    fn url(&self) -> Url { Url::parse(&format!("http://127.0.0.1:{}/api/v1/ingest", self.port)).unwrap() }
    async fn stats(&self) -> serde_json::Value {
        reqwest::Client::builder().no_proxy().build().unwrap()
            .get(format!("http://127.0.0.1:{}/__qa/stats", self.port)).send().await.unwrap().json().await.unwrap()
    }
    async fn until(&self, client: &Telemetry, what: &str, f: impl Fn(&serde_json::Value) -> bool) -> serde_json::Value {
        let start = Instant::now();
        loop {
            let s = self.stats().await;
            if f(&s) { return s; }
            assert!(start.elapsed() < Duration::from_secs(30), "recepción: tiempo agotado esperando {what}: {s}");
            tick(client).await;
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    }
}

impl Drop for Reception {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        if self.child.wait_timeout_ms(3000).is_none() { let _ = self.child.kill(); let _ = self.child.wait(); }
    }
}

trait WaitTimeout { fn wait_timeout_ms(&mut self, ms: u64) -> Option<std::process::ExitStatus>; }
impl WaitTimeout for Child {
    fn wait_timeout_ms(&mut self, ms: u64) -> Option<std::process::ExitStatus> {
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(ms) {
            if let Ok(Some(status)) = self.try_wait() { return Some(status); }
            std::thread::sleep(Duration::from_millis(20));
        }
        None
    }
}

fn client_for(path: PathBuf, url: Url) -> (Telemetry, std::thread::JoinHandle<()>) {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
    let (tx, rx) = mpsc::channel(512);
    let weak = tx.downgrade();
    let status = Arc::new(AtomicU8::new(Consent::Pending as u8));
    let interval = Duration::from_millis(80);
    let (worker_status, worker_weak) = (status.clone(), weak.clone());
    let worker = std::thread::spawn(move || run_worker(path, Some((url, client)), rx, worker_weak, worker_status, interval));
    let t = Telemetry { tx: Some(tx), status, available: true, owned: Default::default(), generation: Default::default(), consent_lock: Default::default(), ..Default::default() };
    (t, worker)
}

async fn tick(client: &Telemetry) {
    // Ejecutar el mismo comando periódico y esperar su paso por la cola. Los ticks de 80 ms en
    // segundo plano podían acumular E/S de SQLite bajo carga y ocultar los registros de la prueba.
    client.tx.as_ref().unwrap().send(super::Command::Tick).await.unwrap();
    client.status().await;
}

fn metric<'a>(stats: &'a serde_json::Value, metric: &str, key: &str) -> Option<&'a serde_json::Value> {
    stats["stats"]["metrics"].as_array()?.iter().find(|m| m["metric"] == metric && m["key"] == key)
}

#[test]
fn el_cliente_real_y_el_worker_real_comparten_contrato_reintento_y_revocacion() {
    tauri::async_runtime::block_on(async {
        let reception = Reception::start(1);
        let dir = std::env::temp_dir().join(format!("duovra-telemetry-e2e-{}", Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("telemetry.sqlite3");
        let (t, worker) = client_for(path.clone(), reception.url());
        // Antes del consentimiento: ningún envío y ninguna base local.
        t.record(Event::Message {});
        tick(&t).await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(reception.stats().await["log"].as_array().unwrap().is_empty());
        assert!(!path.exists());
        t.set_consent(true).await.unwrap();
        assert_eq!(t.ready(Language::Es, Some(1234)).await, Some(true));
        for event in [Event::Message {}, Event::Message {}, Event::Model { model: Model::ClaudeHaiku },
            Event::Feature { feature: Feature::Plans }, Event::Error { error: ErrorKind::Provider },
            Event::FailedOperation { operation: Operation::Send }, Event::RamMib { component: Component::Backend, value: 180 },
            Event::CpuPercent { component: Component::Backend, value: 7 }] {
            t.record(event);
        }
        let stats = reception.until(&t, "lotes aceptados", |s| metric(s, "messages", "total").is_some_and(|m| m["value"] == 2)
            && metric(s, "cpu_percent", "backend").is_some() && metric(s, "failed_operations", "send").is_some()).await;
        let log = stats["log"].as_array().unwrap();
        // El primer intento recibe un 503 inyectado; el reintento envía el mismo lote y el Worker lo acepta.
        assert_eq!(log[0]["status"], 503);
        assert_eq!(log[0]["injected"], true);
        assert_eq!(log[1]["body"], log[0]["body"], "el reintento conserva el lote exacto (deduplicable)");
        assert!(log.iter().all(|e| e["status"] == 202 || e["injected"] == true), "el Worker rechazó un lote del cliente: {log:?}");
        for expected in [("models", "claude_haiku", 1), ("features", "plans", 1), ("errors", "provider", 1), ("failed_operations", "send", 1), ("opens", "total", 1)] {
            let m = metric(&stats, expected.0, expected.1).unwrap_or_else(|| panic!("falta {expected:?} en {stats}"));
            assert_eq!(m["value"], expected.2, "{expected:?}");
        }
        assert_eq!(metric(&stats, "language", "es").unwrap()["value"], 1);
        let startup = metric(&stats, "startup_ms", "total").expect("arranque con histograma");
        assert_eq!(startup["samples"], 1);
        assert!(startup["value"].is_null(), "las medidas solo llegan como histograma, sin valor exacto");
        assert_eq!(startup["counts"].as_array().unwrap().iter().map(|c| c.as_i64().unwrap()).sum::<i64>(), 1);
        // El cliente añade además su propio muestreo periódico de RAM del backend.
        assert!(metric(&stats, "ram_mib", "backend").unwrap()["samples"].as_i64().unwrap() >= 1);
        // Instalaciones activas por contribución local limitada: 1 por día y 1 por mes, sin identificador.
        assert_eq!(metric(&stats, "active_installations", "day").unwrap()["value"], 1);
        assert_eq!(metric(&stats, "active_installations", "month").unwrap()["value"], 1);
        assert_eq!(metric(&stats, "new_installations", "total").unwrap()["value"], 1);
        assert_eq!(stats["receipts"], stats["accepted"], "un recibo de deduplicación por lote aceptado, sin filas por lote");
        assert_eq!(stats["stats"]["activeMonths"][0]["value"], 1);
        // Solo las claves del contrato: ningún texto, ruta, modelo exacto ni identificador personal.
        for entry in log {
            let batch: serde_json::Value = serde_json::from_str(entry["body"].as_str().unwrap()).unwrap();
            let mut keys: Vec<_> = batch.as_object().unwrap().keys().cloned().collect();
            keys.sort();
            assert_eq!(keys, ["batchId", "channel", "events", "platform", "schema", "scope", "version"], "sin identificador de instalación");
            for event in batch["events"].as_array().unwrap() {
                for key in event.as_object().unwrap().keys() {
                    assert!(["day", "metric", "key", "provider", "value", "counts"].contains(&key.as_str()), "{key}");
                }
            }
        }
        // Revocación: no hay más envíos y la cola local queda vacía.
        t.set_consent(false).await.unwrap();
        let sent = reception.stats().await["log"].as_array().unwrap().len();
        t.record(Event::Message {});
        tick(&t).await;
        tokio::time::sleep(Duration::from_millis(400)).await;
        assert_eq!(reception.stats().await["log"].as_array().unwrap().len(), sent);
        t.shutdown().await;
        worker.join().unwrap();
        let store = Store::open(&path).unwrap();
        assert_eq!(store.status().unwrap(), Consent::Disabled);
        for table in ["aggregates", "outbox"] {
            let count: i64 = store.0.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap();
            assert_eq!(count, 0, "{table}");
        }
        drop(store);
        let _ = std::fs::remove_dir_all(&dir);
    });
}

#[test]
fn el_worker_acepta_el_lote_pendiente_anterior_y_las_filas_de_la_version_actual() {
    tauri::async_runtime::block_on(async {
        let reception = Reception::start(1);
        let dir = std::env::temp_dir().join(format!("duovra-telemetry-upgrade-{}", Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("telemetry.sqlite3");
        let previous = "1.0.12";
        let legacy_day = utc_day(-1);
        let legacy_version = if legacy_day.as_str() < LEGACY_V2_SPLIT_DAY {
            LEGACY_V2_VERSIONS[0]
        } else {
            LEGACY_V2_VERSIONS[1]
        };
        let body = {
            let mut store = Store::open(&path).unwrap();
            store.set_consent(true).unwrap();
            Store::add_versioned(&store.0, &legacy_day, "messages", "total", 2, previous).unwrap();
            let body = serde_json::to_string(&store.batch().unwrap().unwrap()).unwrap();
            restore_v2_tables(&store.0).unwrap();
            store.0.execute("INSERT INTO aggregates(day,metric,key,value) VALUES(?1,'messages','total',3)", [&legacy_day]).unwrap();
            body
        };

        let (client, worker) = client_for(path.clone(), reception.url());
        // El frontend consulta el estado antes de ready. Espera a que el worker cargue el perfil.
        assert_eq!(client.status().await.decision, Consent::Enabled);
        assert_eq!(client.ready(Language::Es, None).await, Some(true));
        client.record(Event::Message {});
        let stats = reception.until(&client, "lotes de ambas versiones", |s| {
            metric(s, "messages", "total").is_some_and(|m| m["value"] == 6)
        }).await;
        let log = stats["log"].as_array().unwrap();
        assert_eq!(log[0]["status"], 503);
        assert_eq!(log[0]["body"], body);
        let mut previous_receipts = 0;
        let mut observed_legacy = false;
        let mut observed_current = false;
        for entry in &log[1..] {
            assert_eq!(entry["status"], 202);
            let submitted: Batch = serde_json::from_str(entry["body"].as_str().unwrap()).unwrap();
            if entry["body"] == body {
                assert_eq!(submitted.version, previous);
                previous_receipts += 1;
            } else {
                for event in submitted.events.iter().filter(|event| event.metric == "messages") {
                    if event.day == legacy_day {
                        assert_eq!(submitted.version, legacy_version);
                        assert_eq!(event.value, Some(3));
                        assert!(!observed_legacy);
                        observed_legacy = true;
                    } else {
                        assert_eq!(submitted.version, VERSION);
                        assert_eq!(event.value, Some(1));
                        assert!(!observed_current);
                        observed_current = true;
                    }
                }
            }
        }
        assert_eq!(previous_receipts, 1);
        assert!(observed_legacy && observed_current);
        assert_eq!(stats["receipts"], stats["accepted"]);
        client.shutdown().await;
        worker.join().unwrap();
        let store = Store::open(&path).unwrap();
        assert_eq!(store.0.query_row("SELECT COUNT(*) FROM outbox", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        drop(store);
        let _ = std::fs::remove_dir_all(&dir);
    });
}

/// Contadores del proceso actual: tiempo de CPU (100 ns), conjunto de trabajo y su pico (bytes).
#[cfg(windows)]
fn process_counters() -> (u64, usize, usize) {
    use windows::Win32::{Foundation::{FILETIME, HANDLE}, System::Threading::{GetCurrentProcess, GetProcessTimes}};
    #[repr(C)]
    #[derive(Default)]
    struct Counters { cb: u32, faults: u32, peak: usize, ws: usize, a: usize, b: usize, c: usize, d: usize, pf: usize, ppf: usize }
    #[link(name = "kernel32")]
    extern "system" { fn K32GetProcessMemoryInfo(process: HANDLE, counters: *mut std::ffi::c_void, size: u32) -> i32; }
    let process = unsafe { GetCurrentProcess() };
    let mut m = Counters { cb: std::mem::size_of::<Counters>() as u32, ..Default::default() };
    unsafe { K32GetProcessMemoryInfo(process, (&mut m as *mut Counters).cast(), m.cb) };
    let (mut c, mut e, mut k, mut u) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    let _ = unsafe { GetProcessTimes(process, &mut c, &mut e, &mut k, &mut u) };
    let t = |f: FILETIME| (u64::from(f.dwHighDateTime) << 32) | u64::from(f.dwLowDateTime);
    (t(k) + t(u), m.ws, m.peak)
}

#[cfg(windows)]
fn dir_bytes(dir: &Path) -> u64 {
    std::fs::read_dir(dir).map(|r| r.flatten().filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum()).unwrap_or(0)
}

/// Medición A/B del cliente de telemetría (no es una prueba de regresión: `--ignored`). Misma carga
/// sintética en las dos fases: A sin consentimiento (no recopila) y B con consentimiento y recepción
/// loopback real. Duración por fase con DUOVRA_AB_SECS (60 s por defecto); envío cada 5 s para que
/// la actividad en segundo plano sea observable (producción: 15 min).
#[cfg(windows)]
#[test]
#[ignore]
fn medicion_ab_del_cliente_de_telemetria() {
    let secs: u64 = std::env::var("DUOVRA_AB_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(60);
    let mut phases = vec![];
    for enabled in [false, true] {
        let reception = Reception::start(0);
        let dir = std::env::temp_dir().join(format!("duovra-telemetry-ab-{}", Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("telemetry.sqlite3");
        let phase = tauri::async_runtime::block_on(async {
            let _ = rustls::crypto::ring::default_provider().install_default();
            let client = Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
            let (tx, rx) = mpsc::channel(512);
            let weak = tx.downgrade();
            let status = Arc::new(AtomicU8::new(Consent::Pending as u8));
            let interval = Duration::from_secs(5);
            let (worker_status, worker_weak, url, p) = (status.clone(), weak.clone(), reception.url(), path.clone());
            let worker = std::thread::spawn(move || run_worker(p, Some((url, client)), rx, worker_weak, worker_status, interval));
            let t = Telemetry { tx: Some(tx), status, available: true, owned: Default::default(), generation: Default::default(), consent_lock: Default::default(), ..Default::default() };
            t.start_ticker(weak, None, interval);
            let ready_ms = if enabled {
                t.set_consent(true).await.unwrap();
                let start = Instant::now();
                assert_eq!(t.ready(Language::Es, Some(900)).await, Some(true));
                start.elapsed().as_secs_f64() * 1000.0
            } else { 0.0 };
            let (cpu0, ws0, _) = process_counters();
            let start = Instant::now();
            let mut events = 0u64;
            while start.elapsed() < Duration::from_secs(secs) {
                // Carga sintética: 5 eventos por segundo (mensajes, modelo y función).
                for event in [Event::Message {}, Event::Model { model: Model::ClaudeHaiku }, Event::Feature { feature: Feature::Chat },
                    Event::Message {}, Event::Error { error: ErrorKind::Network }] {
                    t.record(event); events += 1;
                }
                tokio::time::sleep(Duration::from_millis(1000)).await;
            }
            let wall = start.elapsed().as_secs_f64();
            let (cpu1, ws1, peak) = process_counters();
            let stats = reception.stats().await;
            let posts = stats["log"].as_array().map(|l| l.len()).unwrap_or(0);
            let bytes = dir_bytes(&dir);
            t.shutdown().await;
            worker.join().unwrap();
            json!({
                "analytics": if enabled { "on" } else { "off" }, "seconds": wall, "events": events,
                "cpuMs": (cpu1 - cpu0) as f64 / 10_000.0, "cpuPercentOneCore": (cpu1 - cpu0) as f64 / 10_000_000.0 / wall * 100.0,
                "workingSetStartMiB": ws0 as f64 / 1048576.0, "workingSetEndMiB": ws1 as f64 / 1048576.0, "peakWorkingSetMiB": peak as f64 / 1048576.0,
                "storageBytes": bytes, "posts": posts, "acceptedBatches": stats["batches"], "readyMs": ready_ms,
            })
        });
        let _ = std::fs::remove_dir_all(&dir);
        phases.push(phase);
    }
    let report = json!({ "schema": 1, "measuredAt": chrono_like_now(), "phases": phases,
        "note": "Mismo proceso de pruebas; la CPU y la memoria incluyen el runtime de pruebas y la recepción no (proceso Node aparte)." });
    println!("DUOVRA-AB {report}");
}

#[cfg(windows)]
fn chrono_like_now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

/// Costes unitarios del cliente (no es una prueba de regresión: `--ignored`). Separa la carga
/// acelerada de la medición A/B del uso normal: reposo con el intervalo de producción (15 min, sin
/// ticks en la ventana), un evento aislado (una transacción SQLite FULL), una ráfaga de 5 eventos
/// (una transacción agrupada) y un ciclo de envío completo (latido, muestreo, lote, POST loopback y
/// acuse). Cada operación espera su confirmación por la cola del worker (FIFO) y se descuenta el
/// coste de esa espera, medido aparte. DUOVRA_COST_IDLE_SECS ajusta el reposo (30 s por defecto).
#[cfg(windows)]
#[test]
#[ignore]
fn medicion_costes_unitarios_de_telemetria() {
    let idle_secs: u64 = std::env::var("DUOVRA_COST_IDLE_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(30);
    let reception = Reception::start(0);
    let dir = std::env::temp_dir().join(format!("duovra-telemetry-costs-{}", Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("telemetry.sqlite3");
    let report = tauri::async_runtime::block_on(async {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
        let (tx, rx) = mpsc::channel(512);
        let weak = tx.downgrade();
        let status = Arc::new(AtomicU8::new(Consent::Pending as u8));
        let (worker_status, worker_weak, url, p) = (status.clone(), weak.clone(), reception.url(), path.clone());
        let worker = std::thread::spawn(move || run_worker(p, Some((url, client)), rx, worker_weak, worker_status, INTERVAL));
        let ticks = tx.clone();
        let t = Telemetry { tx: Some(tx), status, available: true, owned: Default::default(), generation: Default::default(), consent_lock: Default::default(), ..Default::default() };
        // Sin ticker: los ciclos de envío se provocan uno a uno para medirlos.
        t.set_consent(true).await.unwrap();
        assert_eq!(t.ready(Language::Es, Some(900)).await, Some(true));
        let cpu = || process_counters().0;
        let per = |total: u64, n: u64| total as f64 / 10_000.0 / n as f64;
        // Reposo: el worker espera en su cola; en producción el ticker solo despierta cada 15 min.
        let c0 = cpu();
        tokio::time::sleep(Duration::from_secs(idle_secs)).await;
        let idle = cpu() - c0;
        // Coste de la espera de confirmación (ida y vuelta por la cola), para descontarlo.
        const N: u64 = 200;
        let c0 = cpu();
        for _ in 0..N { t.status().await; }
        let roundtrip = cpu() - c0;
        let c0 = cpu();
        for _ in 0..N { t.record(Event::Message {}); t.status().await; }
        let single = (cpu() - c0).saturating_sub(roundtrip);
        let c0 = cpu();
        for _ in 0..N / 2 {
            for event in [Event::Message {}, Event::Model { model: Model::ClaudeHaiku }, Event::Feature { feature: Feature::Chat },
                Event::Message {}, Event::Error { error: ErrorKind::Network }] { t.record(event); }
            t.status().await;
        }
        let burst = (cpu() - c0).saturating_sub(roundtrip / 2);
        // Ciclo de envío: un evento pendiente, un tick y su acuse. La espera fija no consume CPU.
        const CYCLES: u64 = 20;
        let before = reception.stats().await["batches"].as_u64().unwrap_or(0);
        let mut cycle = 0u64;
        for _ in 0..CYCLES {
            t.record(Event::Message {}); t.status().await;
            let c0 = cpu();
            ticks.send(super::Command::Tick).await.unwrap();
            tokio::time::sleep(Duration::from_millis(400)).await;
            t.status().await;
            cycle += cpu() - c0;
        }
        let accepted = reception.stats().await["batches"].as_u64().unwrap_or(0) - before;
        assert_eq!(accepted, CYCLES, "cada ciclo debe entregar exactamente un lote");
        let bytes = dir_bytes(&dir);
        t.shutdown().await;
        worker.join().unwrap();
        json!({
            "schema": 1, "measuredAt": chrono_like_now(), "idleSeconds": idle_secs,
            "idleCpuMs": idle as f64 / 10_000.0,
            "statusRoundtripMs": per(roundtrip, N),
            "singleEventMs": per(single, N), "burstOf5Ms": per(burst, N / 2),
            "sendCycleMs": per(cycle, CYCLES), "acceptedBatches": accepted, "storageBytes": bytes,
            "note": "CPU del proceso de pruebas (cliente y runtime); la recepción corre en otro proceso. Una sola repetición.",
        })
    });
    let _ = std::fs::remove_dir_all(&dir);
    println!("DUOVRA-COSTS {report}");
}
