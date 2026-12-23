//! Arnés de pruebas de `Studio` con un `AppHandle` real, SQLite en una carpeta temporal y CLIs
//! simuladas (scripts Node generados por cada prueba). Nunca invoca a un proveedor real: cada
//! simulador solo escribe el protocolo que la prueba necesita y su ruta se fija en los ajustes.
use super::*;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// Un único `App` por proceso de pruebas, retenido en un hilo propio (tao no admite varios bucles).
pub(crate) fn app() -> AppHandle {
    static APP: OnceLock<AppHandle> = OnceLock::new();
    APP.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut context = crate::context();
            // Sin ventanas: las pruebas solo necesitan el sistema de eventos y el estado gestionado.
            context.config_mut().app.windows.clear();
            let app = tauri::Builder::default().any_thread().build(context).expect("App de pruebas");
            tx.send(app.handle().clone()).unwrap();
            // El App vive mientras dure el proceso de pruebas.
            loop { std::thread::park(); }
        });
        rx.recv().expect("AppHandle de pruebas")
    }).clone()
}

pub(crate) struct Sim {
    pub dir: PathBuf,
    pub studio: Arc<Studio>,
    pub conversation: String,
    pub project: String,
}

impl Sim {
    pub fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("duovra-sim-{tag}-{}", uuid::Uuid::new_v4()));
        let project_dir = dir.join("project");
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::create_dir_all(dir.join("profiles")).unwrap();
        let db = Arc::new(crate::db::Db::open(&dir.join("studio.sqlite3")).unwrap());
        let project = db.create_project("sim-project", "Simulado", &project_dir.to_string_lossy()).unwrap();
        let conversation = db.create_conversation("sim-conv", &project.id, Some("Simulada")).unwrap();
        let studio = Studio::new(app(), db);
        Sim { dir, studio, conversation: conversation.id, project: project.id }
    }

    /// Instala un simulador: `body` es un módulo ES de Node. Devuelve el lanzador (`.cmd` en Windows,
    /// script `#!/bin/sh` ejecutable en macOS y Linux).
    pub fn agent(&self, agent: &str, body: &str) -> PathBuf {
        let script = self.dir.join(format!("{agent}-sim.mjs"));
        std::fs::write(&script, body).unwrap();
        let node = which::which("node").expect("node en PATH para los simuladores");
        #[cfg(windows)]
        let launcher = {
            let launcher = self.dir.join(format!("{agent}-sim.cmd"));
            std::fs::write(&launcher, format!("@\"{}\" \"{}\" %*\r\n", node.display(), script.display())).unwrap();
            launcher
        };
        #[cfg(unix)]
        let launcher = {
            use std::os::unix::fs::PermissionsExt;
            let quote = |p: &std::path::Path| crate::util::sh_quote(&p.to_string_lossy()).unwrap();
            let launcher = self.dir.join(format!("{agent}-sim"));
            std::fs::write(&launcher, format!("#!/bin/sh\nexec {} {} \"$@\"\n", quote(&node), quote(&script))).unwrap();
            std::fs::set_permissions(&launcher, std::fs::Permissions::from_mode(0o755)).unwrap();
            launcher
        };
        self.studio.db.set_setting(&format!("agents.{agent}.path"), &json!(launcher.to_string_lossy())).unwrap();
        launcher
    }

    pub fn marker(&self, name: &str) -> PathBuf { self.dir.join(name) }

    pub fn send(&self, agent: &str, text: &str) -> Value {
        let req: SendRequest = serde_json::from_value(json!({
            "conversationId": self.conversation, "agent": agent,
            "model": match agent { "claude" => "haiku", "google" => "gemini-4-neon", _ => "gpt-6-luna" },
            "effort": null, "text": text,
        })).unwrap();
        self.studio.send(req).unwrap()
    }

    pub fn message(&self, id: &str) -> crate::db::Message { self.studio.db.get_message(id).unwrap() }

    pub async fn until<T>(&self, what: &str, timeout: Duration, mut f: impl FnMut(&Self) -> Option<T>) -> T {
        let start = Instant::now();
        loop {
            if let Some(v) = f(self) { return v; }
            assert!(start.elapsed() < timeout, "simulación: tiempo agotado esperando {what}");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}

impl Drop for Sim {
    fn drop(&mut self) {
        self.studio.shutting_down.store(true, Ordering::SeqCst);
        // `studio` se suelta después de este `drop` y hay tareas que retienen su `Arc`.
        self.studio.db.close_for_tests();
        // Los simuladores ya terminaron; un fallo de borrado no invalida la prueba.
        for _ in 0..20 {
            if std::fs::remove_dir_all(&self.dir).is_ok() || !self.dir.exists() { break; }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

#[tokio::test]
async fn sim_borra_su_carpeta_aunque_la_prueba_falle_y_la_base_siga_retenida() {
    let mut retained = None;
    let failed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let sim = Sim::new("cleanup");
        retained = Some((sim.dir.clone(), sim.studio.clone()));
        panic!("fallo provocado");
    }));
    assert!(failed.is_err());
    let (dir, _studio) = retained.unwrap();
    assert!(!dir.exists(), "quedó {}", dir.display());
}

/// Cabecera común de los simuladores de Claude Code (stream-json por stdout).
pub(crate) const CLAUDE_PRELUDE: &str = r#"
import { writeFileSync, existsSync } from 'node:fs';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const init = (sid) => out({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-haiku-5-5', commands: [] });
const start = (id) => out({ type: 'stream_event', event: { type: 'message_start', message: { id } } });
const block = (index) => out({ type: 'stream_event', event: { type: 'content_block_start', index, content_block: { type: 'text', text: '' } } });
const delta = (index, text) => out({ type: 'stream_event', event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } } });
const result = (sid) => out({ type: 'result', subtype: 'success', is_error: false, session_id: sid, result: '', usage: { input_tokens: 1, output_tokens: 1 } });
"#;

#[tokio::test]
async fn checkpoint_periodico_guarda_el_progreso_durante_el_silencio_del_proveedor() {
    // DUO-AUD-0011: tras un delta no guardado (no había pasado 1,5 s desde el último checkpoint),
    // el proveedor deja de emitir. El progreso debe llegar a SQLite sin esperar a otro evento.
    let sim = Sim::new("0011");
    let silence = sim.marker("silence.started");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}
init('s-0011'); start('m1'); block(0); delta(0, 'progreso en silencio');
writeFileSync({silence:?}, '');
await sleep(6000);
result('s-0011');
"#, silence = silence.to_string_lossy()));
    let started = sim.send("claude", "hola");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    sim.until("inicio del silencio", Duration::from_secs(20), |s| s.marker("silence.started").exists().then_some(())).await;
    let since = Instant::now();
    let saved = sim.until("checkpoint en silencio", Duration::from_secs(5), |s| {
        let m = s.message(&msg_id);
        (m.content == "progreso en silencio").then_some(m)
    }).await;
    // Guardado mientras el simulador sigue callado (6 s) y la ejecución aún no ha terminado.
    assert!(since.elapsed() < Duration::from_millis(4000), "el checkpoint tardó {:?}", since.elapsed());
    assert_eq!(saved.status, "running");
    let done = sim.until("fin del turno", Duration::from_secs(20), |s| {
        let m = s.message(&msg_id);
        (m.status != "running").then_some(m)
    }).await;
    assert_eq!(done.status, "done");
    assert_eq!(done.content, "progreso en silencio");
}

#[tokio::test]
async fn un_descendiente_que_retiene_stdout_no_procesa_eventos_tras_cerrar_el_run() {
    // DUO-AUD-0017: el proceso principal termina sin resultado; un descendiente conserva la
    // tubería y escribe más tarde una sesión y texto nuevos. El Run debe cerrarse por el límite
    // de 5 s y ningún evento tardío puede cambiar la sesión registrada ni el mensaje guardado.
    let sim = Sim::new("0017");
    let late = sim.marker("late.written");
    let child = sim.dir.join("descendant.mjs");
    std::fs::write(&child, format!(r#"{CLAUDE_PRELUDE}
process.stdout.on('error', () => {{}});
await sleep(8000);
// La marca se escribe antes: si Duovra ya cerró la tubería, la escritura falla (EPIPE) y el proceso termina.
writeFileSync({late:?}, '');
init('s-tardia'); start('m2'); block(0); delta(0, 'texto tardío');
await sleep(300);
"#, late = late.to_string_lossy())).unwrap();
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}
import {{ spawn }} from 'node:child_process';
init('s-temprana'); start('m1'); block(0); delta(0, 'texto inicial');
// stdio heredado: el descendiente retiene el mismo stdout que lee Duovra. «detached» evita que libuv lo
// meta en el Job del stub (que lo terminaría al salir este) y reproduce un descendiente real.
spawn(process.execPath, [{child:?}], {{ stdio: ['ignore', 'inherit', 'ignore'], windowsHide: true, detached: true }}).unref();
await sleep(300);
process.exit(0);
"#, child = child.to_string_lossy()));
    let started = sim.send("claude", "hola");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    // Se comprueba el ORDEN, no el reloj: el Run debe estar cerrado antes de que el descendiente
    // escriba su marca (8 s después de nacer). Medir «< 8 s» desde el envío fallaba de forma
    // intermitente con la suite en paralelo, porque la carga retrasa el arranque de Node, no el cierre.
    // Si el cierre esperase al fin de la tubería, la marca ya existiría al cerrarse.
    let closed = sim.until("cierre del Run", Duration::from_secs(15), |s| {
        let m = s.message(&msg_id);
        (m.status != "running").then(|| (m, s.marker("late.written").exists()))
    }).await;
    let (closed, late_already) = closed;
    assert_eq!(closed.status, "failed", "sin resultado el turno debe fallar: {:?}", closed.error);
    assert!(!late_already, "el cierre esperó al descendiente");
    sim.until("escritura tardía del descendiente", Duration::from_secs(20), |s| s.marker("late.written").exists().then_some(())).await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    let after = sim.message(&msg_id);
    assert_eq!(after.status, closed.status);
    assert_eq!(after.content, closed.content);
    assert!(!after.content.contains("tardío"));
    let session = sim.studio.db.get_provider_session(&sim.conversation, "claude").unwrap();
    assert_eq!(session.map(|s| s.session_id).as_deref(), Some("s-temprana"));
    assert!(sim.studio.active_runs().is_empty(), "el Run cerrado no puede seguir registrado");
}

/// Lector de stdin para simuladores: registra cada línea en `log` y llama a `on` con el JSON.
pub(crate) const STDIN_READER: &str = r#"
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
const onStdin = (log, on) => createInterface({ input: process.stdin }).on('line', (l) => {
  appendFileSync(log, l + '\n');
  try { on(JSON.parse(l)); } catch {}
});
"#;

#[tokio::test]
async fn un_plan_cuyo_agente_no_se_detiene_vuelve_a_ser_accionable_sin_iniciar_turno() {
    // DUO-AUD-0018: Claude propone un plan y no atiende la interrupción. Al pedir cambios en un
    // turno nuevo, Duovra no puede iniciar el destino: el plan vuelve a «interrupted» y no se crea
    // ningún turno. Cuando la ejecución termina, la misma decisión se puede repetir.
    let sim = Sim::new("0018");
    let first = sim.marker("first.done");
    let stdin_log = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
const first = {first:?};
if (existsSync(first)) {{ init('s-0018-b'); start('m2'); block(0); delta(0, 'plan revisado'); result('s-0018-b'); process.exit(0); }}
writeFileSync(first, '');
onStdin({stdin_log:?}, () => {{}}); // ignora la interrupción y las respuestas
init('s-0018-a');
out({{ type: 'control_request', request_id: 'r-plan', request: {{ subtype: 'can_use_tool', tool_name: 'ExitPlanMode', tool_use_id: 't-plan', input: {{ plan: '# Plan QA\n\n- Paso único' }} }} }});
await sleep(20000);
process.exit(0);
"#, first = first.to_string_lossy(), stdin_log = stdin_log.to_string_lossy()));
    let started = sim.send("claude", "planifica");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let plan = sim.until("tarjeta de plan", Duration::from_secs(20), |s| {
        s.studio.db.list_interactions(&s.conversation).unwrap().into_iter().find(|i| i.kind == "plan" && i.status == "pending")
    }).await;
    let request = || -> SendRequest { serde_json::from_value(json!({
        "conversationId": sim.conversation, "agent": "claude", "model": "haiku", "effort": null, "text": "",
    })).unwrap() };
    let err = sim.studio.decide_plan(&plan.id, "changes", Some("añade pruebas".into()), Some(request()), None).await.unwrap_err();
    assert!(err.to_string().contains("no se detuvo a tiempo"), "{err:#}");
    let after = sim.studio.db.get_interaction(&plan.id).unwrap();
    assert_eq!(after.status, "interrupted");
    assert_eq!(sim.studio.db.list_messages(&sim.conversation).unwrap().len(), 2, "no debe crearse el turno de destino");
    // La solicitud nativa recibió su cierre (deny) antes de intentar detener la ejecución.
    let log = std::fs::read_to_string(&stdin_log).unwrap_or_default();
    assert!(log.contains("r-plan") && log.contains("deny"), "{log}");
    sim.until("fin de la ejecución que propuso el plan", Duration::from_secs(40), |s| {
        (s.message(&msg_id).status != "running" && s.studio.active_runs().is_empty()).then_some(())
    }).await;
    let repeated = sim.studio.decide_plan(&plan.id, "changes", Some("añade pruebas".into()), Some(request()), None).await.unwrap();
    assert_eq!(repeated["mode"], "started");
    assert_eq!(sim.studio.db.get_interaction(&plan.id).unwrap().status, "changes_requested");
    let new_id = repeated["started"]["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let done = sim.until("turno de destino", Duration::from_secs(20), |s| {
        let m = s.message(&new_id);
        (m.status != "running").then_some(m)
    }).await;
    assert_eq!(done.status, "done");
}

#[tokio::test]
async fn responder_y_descartar_a_la_vez_solo_resuelve_una_vez_la_pregunta() {
    // DUO-AUD-0021: respuesta y descarte concurrentes. Exactamente una gana, el proveedor recibe una
    // única respuesta para la solicitud y el estado guardado corresponde a la decisión enviada.
    let sim = Sim::new("0021");
    let stdin_log = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
let answered = false;
onStdin({stdin_log:?}, (m) => {{
  if (m.type === 'control_response' && !answered) {{ answered = true; setTimeout(() => {{ result('s-0021'); process.exit(0); }}, 1500); }}
}});
init('s-0021');
out({{ type: 'control_request', request_id: 'r-q', request: {{ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 't-q',
  input: {{ questions: [{{ question: '¿Qué base de datos?', header: 'BD', multiSelect: false, options: [{{ label: 'SQLite', description: 'local' }}, {{ label: 'Postgres', description: 'servidor' }}] }}] }} }} }});
await sleep(20000);
"#, stdin_log = stdin_log.to_string_lossy()));
    let started = sim.send("claude", "pregunta");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let question = sim.until("pregunta", Duration::from_secs(20), |s| {
        s.studio.db.list_interactions(&s.conversation).unwrap().into_iter().find(|i| i.kind == "question" && i.status == "pending")
    }).await;
    let answers = vec![interact::Answer { selected: vec!["SQLite".into()], custom: None }];
    let (answer, dismiss) = tokio::join!(sim.studio.answer_question(&question.id, answers), sim.studio.dismiss_question(&question.id));
    assert!(answer.is_ok() ^ dismiss.is_ok(), "exactamente una decisión: {answer:?} / {dismiss:?}");
    let expected = if answer.is_ok() { "answered" } else { "dismissed" };
    assert_eq!(sim.studio.db.get_interaction(&question.id).unwrap().status, expected);
    let done = sim.until("fin del turno", Duration::from_secs(20), |s| {
        let m = s.message(&msg_id);
        (m.status != "running").then_some(m)
    }).await;
    assert_eq!(done.status, "done");
    let log = std::fs::read_to_string(&stdin_log).unwrap();
    let responses = log.lines().filter(|l| l.contains("control_response") && l.contains("r-q")).count();
    assert_eq!(responses, 1, "el proveedor debe recibir una única respuesta: {log}");
    assert_eq!(log.contains("SQLite"), answer.is_ok());
    // Una segunda decisión tras resolverse se rechaza sin tocar el estado.
    assert!(sim.studio.dismiss_question(&question.id).await.is_err());
    assert_eq!(sim.studio.db.get_interaction(&question.id).unwrap().status, expected);
}

impl Sim {
    pub(crate) fn request(&self, conversation: &str, agent: &str, text: &str) -> SendRequest {
        serde_json::from_value(json!({
            "conversationId": conversation, "agent": agent,
            "model": match agent { "claude" => "haiku", "google" => "gemini-4-neon", _ => "gpt-6-luna" }, "effort": null, "text": text,
        })).unwrap()
    }

    async fn finished(&self, msg_id: &str) -> crate::db::Message {
        self.until("fin del turno", Duration::from_secs(20), |s| {
            let m = s.message(msg_id);
            (m.status != "running" && s.studio.active_runs().is_empty()).then_some(m)
        }).await
    }
}

/// Simulador de Claude que responde a cada turno; con `[compacta]` en el mensaje emite además una
/// compactación automática (`compact_boundary`) antes del resultado.
const CLAUDE_TURN: &str = r#"
import { createInterface } from 'node:readline';
const rl = createInterface({ input: process.stdin });
rl.once('line', async (line) => {
  const text = JSON.stringify(JSON.parse(line).message?.content ?? '');
  const sid = 's-' + process.pid;
  init(sid); start('m-' + process.pid); block(0); delta(0, 'respuesta');
  if (text.includes('[compacta]')) out({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 9000, post_tokens: 900 } });
  await sleep(200);
  result(sid);
  process.exit(0);
});
"#;

#[tokio::test]
async fn una_compactacion_automatica_en_el_turno_deja_pendiente_lo_entregado_antes() {
    // DUO-AUD-0072: con el reenvío tras compactar activado, el objetivo entregado en un turno que
    // compactó no queda registrado como conocido por la sesión; sin compactación sí se registra.
    let sim = Sim::new("0072");
    sim.agent("claude", &format!("{CLAUDE_PRELUDE}{CLAUDE_TURN}"));
    let control = sim.studio.db.create_conversation("sim-conv-control", &sim.project, Some("Control")).unwrap().id;
    for conv in [sim.conversation.as_str(), control.as_str()] {
        sim.studio.db.set_goal(conv, "Objetivo QA sintético").unwrap();
    }
    let mut sessions = vec![];
    for (conv, text) in [(control.as_str(), "turno normal"), (sim.conversation.as_str(), "turno [compacta]")] {
        let started = sim.studio.send(sim.request(conv, "claude", text)).unwrap();
        let done = sim.finished(started["assistantMessage"]["id"].as_str().unwrap()).await;
        assert_eq!(done.status, "done");
        let session = sim.studio.db.get_provider_session(conv, "claude").unwrap().expect("sesión registrada");
        let delivered = sim.studio.db.memory_deliveries(conv, "claude", &session.session_id, None).unwrap();
        sessions.push((session, delivered));
    }
    let (_, normal) = &sessions[0];
    assert!(!normal.is_empty(), "control: sin compactación el objetivo queda entregado");
    let (compacted, after) = &sessions[1];
    assert!(after.is_empty(), "tras compactar no puede figurar como conocido: {after:?}");
    assert_eq!(compacted.native_context["compaction"]["state"], "completed");
    // El siguiente turno vuelve a incluir el objetivo en el contexto preparado.
    let conv = sim.studio.db.get_conversation(&sim.conversation).unwrap();
    let history = sim.studio.db.list_messages(&conv.id).unwrap();
    let root = sim.studio.db.conversation_root(&conv.id).unwrap();
    let (resume, _) = sim.studio.context_plans(&conv, "claude", &history, Some(compacted), "siguiente", "siguiente", &root).unwrap();
    assert!(!resume.expect("plan de reanudación").memories.is_empty(), "el objetivo debe reenviarse tras la compactación");
}

#[tokio::test]
async fn la_reserva_del_espacio_excluye_envios_y_un_envio_activo_impide_reservar() {
    // DUO-AUD-0026: mientras una retirada comprueba el worktree (reserva del espacio), ningún envío
    // nuevo puede empezar; y con una ejecución activa la reserva se rechaza.
    let sim = Sim::new("0026");
    sim.agent("claude", &format!("{CLAUDE_PRELUDE}{CLAUDE_TURN}"));
    let reservation = sim.studio.reserve_workspace_mutation(&sim.project).unwrap();
    let err = sim.studio.send(sim.request(&sim.conversation, "claude", "hola")).unwrap_err();
    assert!(err.to_string().contains("ocupado"), "{err:#}");
    assert!(sim.studio.db.list_messages(&sim.conversation).unwrap().is_empty(), "el envío rechazado no deja mensajes");
    drop(reservation);
    let started = sim.studio.send(sim.request(&sim.conversation, "claude", "hola")).unwrap();
    let busy = sim.studio.reserve_workspace_mutation(&sim.project).err().expect("la reserva debe rechazarse con un turno activo");
    assert!(busy.to_string().contains("Espera a que terminen"), "{busy:#}");
    let done = sim.finished(started["assistantMessage"]["id"].as_str().unwrap()).await;
    assert_eq!(done.status, "done");
    assert!(sim.studio.reserve_workspace_mutation(&sim.project).is_ok());
}

/// Simulador de Codex App Server (JSON-RPC por líneas). Cada `thread/compact/start` abre un turno de
/// compactación; el primero termina en 300 ms y el segundo en `SECOND_MS` o, si `GATE` es una ruta,
/// cuando la prueba crea ese archivo (sin depender de temporizadores reales).
const CODEX_COMPACT: &str = r#"
import { createInterface } from 'node:readline';
import { appendFileSync, existsSync } from 'node:fs';
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const note = (method, params) => send({ method, params });
const afterGate = (fn) => { const t = setInterval(() => { if (existsSync(GATE)) { clearInterval(t); fn(); } }, 20); };
let compactions = 0;
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  appendFileSync(LOG, line + '\n');
  if (m.method === undefined || m.id === undefined) return;
  const ok = (result) => send({ id: m.id, result });
  const fail = (message) => send({ id: m.id, error: { code: -32600, message } });
  switch (m.method) {
    case 'initialize': return ok({ userAgent: 'codex-sim/0.0' });
    case 'turn/steer': return fail('thread not found');
    case 'duovra/methodProbe': return fail('unknown variant `duovra/methodProbe`');
    case 'collaborationMode/list': return ok({ data: [] });
    case 'thread/resume': return ok({ thread: { id: m.params.threadId } });
    case 'thread/compact/start': {
      const n = ++compactions, threadId = m.params.threadId, turn = 'turn-compact-' + n;
      ok({});
      const finish = () => {
        note('item/completed', { threadId, turnId: turn, item: { type: 'contextCompaction', id: 'c' + n } });
        note('turn/completed', { threadId, turn: { id: turn, status: 'completed' } });
      };
      const gated = n > 1 && GATE;
      setTimeout(() => {
        note('turn/started', { threadId, turn: { id: turn, status: 'inProgress' } });
        note('item/started', { threadId, turnId: turn, item: { type: 'contextCompaction', id: 'c' + n } });
        // La compuerta solo cuenta después de anunciar el turno: un final antes del inicio no es válido.
        if (gated) afterGate(finish);
      }, 100);
      if (!gated) setTimeout(finish, n === 1 ? 300 : SECOND_MS);
      return;
    }
    default: return ok({});
  }
});
"#;

fn compaction_state(sim: &Sim) -> Value {
    sim.studio.db.get_provider_session(&sim.conversation, "codex").unwrap().unwrap().native_context["compaction"]["state"].clone()
}

#[tokio::test]
async fn el_temporizador_de_una_compactacion_codex_no_cierra_la_siguiente() {
    // DUO-AUD-0014: A termina enseguida; B sigue en curso cuando vence el plazo de A. B no puede
    // quedar «unknown» por A y termina como completada cuando Codex lo confirma.
    // 1.0.23: sin temporizadores reales. El vencimiento de A se dispara de forma explícita y B solo
    // termina cuando la prueba abre la compuerta, así que el orden no depende de la carga del equipo.
    let sim = Sim::new("0014");
    let (log, gate) = (sim.marker("codex.ndjson"), sim.marker("gate-b"));
    sim.agent("codex", &format!("const LOG = {:?}; const SECOND_MS = 0; const GATE = {:?};\n{CODEX_COMPACT}", log.to_string_lossy(), gate.to_string_lossy()));
    sim.studio.db.upsert_provider_session(&sim.conversation, "codex", "thread-sim", 0, None).unwrap();
    sim.studio.compact_native(&sim.conversation, "codex").await.unwrap();
    let server = sim.studio.codex_server_for(None).await.unwrap();
    let timers = || super::codex::COMPACTION_TIMERS.lock().iter()
        .filter(|(owner, thread, _)| *owner == Arc::as_ptr(&server) as usize && thread == "thread-sim")
        .map(|(_, _, generation)| generation.clone()).collect::<Vec<_>>();
    sim.until("compactación A", Duration::from_secs(30), |s| (!s.studio.compacting(&s.conversation)).then_some(())).await;
    assert_eq!(compaction_state(&sim), "completed");
    sim.studio.compact_native(&sim.conversation, "codex").await.unwrap();
    let generations = timers();
    assert_eq!(generations.len(), 2, "un temporizador por compactación");
    assert!(sim.studio.compacting(&sim.conversation), "B sigue en curso hasta abrir la compuerta");
    // Vence el plazo de A con B en curso: no debe cerrar B.
    super::codex::expire_compaction(&sim.studio, &server, "thread-sim", &generations[0]);
    assert!(sim.studio.compacting(&sim.conversation), "el temporizador de A cerró B");
    std::fs::write(&gate, "").unwrap();
    sim.until("compactación B", Duration::from_secs(30), |s| (!s.studio.compacting(&s.conversation)).then_some(())).await;
    assert_eq!(compaction_state(&sim), "completed", "B debe terminar con la confirmación de Codex");
    // Un vencimiento tardío de B, ya confirmada, tampoco la reescribe.
    super::codex::expire_compaction(&sim.studio, &server, "thread-sim", &generations[1]);
    assert_eq!(compaction_state(&sim), "completed");
    let requests = std::fs::read_to_string(&log).unwrap().matches("thread/compact/start").count();
    assert_eq!(requests, 2);
}

#[tokio::test]
async fn una_compactacion_activa_bloquea_la_reserva_del_espacio() {
    // DUO-AUD-0022: eliminar o restaurar reservan el espacio; con una compactación nativa en curso
    // la reserva se rechaza y vuelve a ser posible cuando Codex confirma el final.
    let sim = Sim::new("0022");
    let log = sim.marker("codex.ndjson");
    sim.agent("codex", &format!("const LOG = {:?}; const SECOND_MS = 300; const GATE = null;\n{CODEX_COMPACT}", log.to_string_lossy()));
    sim.studio.db.upsert_provider_session(&sim.conversation, "codex", "thread-sim", 0, None).unwrap();
    sim.studio.compact_native(&sim.conversation, "codex").await.unwrap();
    assert!(sim.studio.compacting(&sim.conversation), "la compactación terminó antes de comprobar la barrera");
    let err = sim.studio.reserve_workspace_mutation(&sim.project).err().expect("reserva durante la compactación");
    assert!(err.to_string().contains("Espera a que terminen"), "{err:#}");
    sim.until("fin de la compactación", Duration::from_secs(10), |s| (!s.studio.compacting(&s.conversation)).then_some(())).await;
    let reservation = sim.studio.reserve_workspace_mutation(&sim.project).unwrap();
    // Con la reserva tomada, una compactación nueva tampoco empieza.
    let err = sim.studio.compact_native(&sim.conversation, "codex").await.unwrap_err();
    assert!(err.to_string().contains("ocupado"), "{err:#}");
    drop(reservation);
}

fn git(dir: &std::path::Path, args: &[&str]) -> String {
    let out = std::process::Command::new("git").current_dir(dir)
        .args(["-c", "user.name=Duovra QA", "-c", "user.email=qa@duovra.invalid", "-c", "commit.gpgsign=false"])
        .args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}

impl Sim {
    /// Convierte el proyecto sintético en un repositorio Git con un commit inicial en `main`.
    fn git_project(&self) -> PathBuf {
        let repo = self.dir.join("project");
        git(&repo, &["init", "-q", "-b", "main"]);
        std::fs::write(repo.join(".gitignore"), "*.log\n").unwrap();
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-q", "-m", "inicio"]);
        repo
    }

    fn worktree_request(&self, name: &str, branch: &str) -> crate::worktrees::CreateRequest {
        serde_json::from_value(json!({
            "name": name, "path": self.dir.join(name).to_string_lossy(), "newBranch": true, "branch": branch, "base": "main",
        })).unwrap()
    }
}

#[tokio::test]
async fn un_fallo_sqlite_tras_crear_el_worktree_conserva_carpeta_y_rama_y_se_puede_importar() {
    // DUO-AUD-0034: Git crea el worktree y SQLite falla al registrarlo (trigger temporal inyectado).
    let sim = Sim::new("0034");
    let repo = sim.git_project();
    let request = sim.worktree_request("wt-0034", "qa-0034");
    sim.studio.db.exec_for_tests("CREATE TEMP TRIGGER qa_fallo BEFORE INSERT ON worktrees BEGIN SELECT RAISE(ABORT, 'fallo SQLite inyectado'); END;").unwrap();
    let err = crate::commands::create_worktree(&sim.studio, &sim.project, &request).await.unwrap_err();
    assert!(err.contains("Importar worktree") && err.contains("fallo SQLite inyectado"), "{err}");
    let path = sim.dir.join("wt-0034");
    assert!(path.join(".git").exists(), "la carpeta creada por Git se conserva");
    assert!(git(&repo, &["branch", "--list", "qa-0034"]).contains("qa-0034"), "la rama se conserva");
    assert!(sim.studio.db.list_worktrees().unwrap().is_empty(), "no queda un registro a medias");
    // La reserva del espacio se liberó pese al error.
    drop(sim.studio.reserve_workspace_mutation(&sim.project).unwrap());
    sim.studio.db.exec_for_tests("DROP TRIGGER qa_fallo;").unwrap();
    let imported = crate::commands::import_worktree(&sim.studio, sim.project.clone(), path.to_string_lossy().into_owned()).await.unwrap();
    assert_eq!(imported.branch.as_deref(), Some("qa-0034"));
    assert!(crate::worktrees::same_path(&imported.path, &path.to_string_lossy()));
}

#[tokio::test]
async fn retirar_con_una_rama_que_dejo_de_ser_borrable_no_modifica_nada() {
    // DUO-AUD-0080: entre la comprobación del diálogo y la confirmación, la rama recibe un commit
    // que no está en main. La retirada combinada (carpeta + rama) se rechaza antes de tocar la
    // carpeta y el registro sigue activo. Una retirada solo de carpeta informa del resultado parcial.
    let sim = Sim::new("0080");
    sim.git_project();
    let servers = crate::live_preview::server::Servers::default();
    let created = crate::commands::create_worktree(&sim.studio, &sim.project, &sim.worktree_request("wt-0080", "qa-0080")).await.unwrap();
    let path = std::path::PathBuf::from(&created.path);
    std::fs::write(path.join("cambio.txt"), "sin integrar\n").unwrap();
    git(&path, &["add", "."]);
    git(&path, &["commit", "-q", "-m", "trabajo sin integrar"]);
    let err = crate::commands::remove_worktree(&sim.studio, &servers, &created.id, true, true).await.unwrap_err();
    assert!(!err.is_empty());
    assert!(path.join("cambio.txt").exists(), "la carpeta no se elimina si la rama no se puede borrar");
    assert!(!sim.studio.db.get_worktree(&created.id).unwrap().retired, "el registro sigue activo");
    let partial = crate::commands::remove_worktree(&sim.studio, &servers, &created.id, true, false).await.unwrap();
    assert_eq!(partial["directoryRemoved"], true);
    assert_eq!(partial["branchRemoved"], false);
    assert_eq!(partial["retired"], true);
    assert!(!path.exists());
    // Retirado: ya no figura entre los worktrees activos.
    assert!(sim.studio.db.get_worktree(&created.id).is_err());
}

/// App Server con dos vidas. En la primera acepta el turno y termina antes de completarlo (cierre
/// del proceso); en la segunda, `thread/read` acredita el turno exacto como completado.
const CODEX_RECOVERY: &str = r#"
import { createInterface } from 'node:readline';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
const second = existsSync(CRASHED);
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const note = (method, params) => send({ method, params });
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  appendFileSync(LOG, (second ? 'B ' : 'A ') + line + '\n');
  if (m.method === undefined || m.id === undefined) return;
  const ok = (result) => send({ id: m.id, result });
  const fail = (message) => send({ id: m.id, error: { code: -32600, message } });
  switch (m.method) {
    case 'initialize': return ok({ userAgent: 'codex-sim/0.0' });
    case 'turn/steer': return fail('thread not found');
    case 'duovra/methodProbe': return fail('unknown variant `duovra/methodProbe`');
    case 'collaborationMode/list': return ok({ data: [] });
    case 'account/read': return ok({ account: { type: 'chatgpt', email: 'qa-codex@qa.invalid', workspaceName: null } });
    case 'model/list': return ok({ data: [{ model: 'gpt-6-luna', displayName: 'Luna 6.0', description: '', supportedReasoningEfforts: [{ reasoningEffort: 'high' }], defaultReasoningEffort: 'high', isDefault: true, inputModalities: ['text'] }], nextCursor: null });
    case 'thread/start': return ok({ thread: { id: 'th-0010' }, model: 'gpt-6-luna' });
    case 'turn/start':
      ok({ turn: { id: 'turn-0010', status: 'inProgress' } });
      note('turn/started', { threadId: 'th-0010', turn: { id: 'turn-0010', status: 'inProgress' } });
      note('item/started', { threadId: 'th-0010', turnId: 'turn-0010', item: { type: 'agentMessage', id: 'a1', text: '' } });
      setTimeout(() => { writeFileSync(CRASHED, ''); process.exit(1); }, 300);
      return;
    case 'thread/read':
      return ok({ thread: { id: 'th-0010', turns: [{ id: 'turn-0010', status: 'completed',
        items: [{ type: 'agentMessage', id: 'a1', text: 'respuesta recuperada' }] }] } });
    default: return ok({});
  }
});
"#;

#[tokio::test]
async fn observacion_b_ndjson_acotado_falla_el_transporte_y_aisla_otro_perfil() {
    let sim=Sim::new("obs-b");
    sim.agent("codex", r#"
import {createInterface} from 'node:readline';
let threads=0, turns=0;
const send=o=>process.stdout.write(JSON.stringify(o)+'\n');
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line); if(m.id===undefined||!m.method)return;
 const ok=result=>send({id:m.id,result});
 switch(m.method){
 case 'initialize': return ok({userAgent:'qa-overflow'});
 case 'duovra/methodProbe': return send({id:m.id,error:{code:-32601,message:'unknown variant `duovra/methodProbe`'}});
 case 'collaborationMode/list': return ok({data:[]});
 case 'model/list': return ok({data:[{model:'gpt-6-luna',supportedReasoningEfforts:[{reasoningEffort:'high'}],defaultReasoningEffort:'high'}],nextCursor:null});
 case 'thread/start': return ok({thread:{id:'th-'+(++threads)},model:'gpt-6-luna'});
 case 'turn/start': {
   const threadId=m.params.threadId,turnId='turn-'+(++turns);
   ok({turn:{id:turnId,status:'inProgress'}});
   send({method:'turn/started',params:{threadId,turn:{id:turnId,status:'inProgress'}}});
   const text=(m.params.input??[]).map(i=>i.text??'').join('');
   if(text.includes('otro-perfil-valido'))setTimeout(()=>{
     send({method:'item/completed',params:{threadId,turnId,item:{type:'agentMessage',id:'valid',text:'perfil independiente'}}});
     send({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}});
   },1500);
   else if(turns===2)setTimeout(()=>process.stdout.write('x'.repeat(36*1024*1024+1)+'\n'),100);
   return;
 }
 default:return ok({});
 }
});
"#);
    let profile=sim.dir.join("profiles").join("isolated"); std::fs::create_dir(&profile).unwrap();
    sim.studio.db.add_account("qa-isolated","codex","QA",Some(&profile.to_string_lossy())).unwrap();
    sim.studio.db.set_setting("accounts.active.codex",&json!("qa-isolated")).unwrap();
    let other=sim.send("codex","otro-perfil-valido");
    sim.studio.db.set_setting("accounts.active.codex",&Value::Null).unwrap();
    let mut mids=Vec::new();
    for cid in ["overflow-a","overflow-b"] {
        sim.studio.db.create_conversation(cid,&sim.project,None).unwrap();
        let req:SendRequest=serde_json::from_value(json!({"conversationId":cid,"agent":"codex","model":"gpt-6-luna","effort":"high","text":"overflow"})).unwrap();
        let started=sim.studio.send(req).unwrap(); mids.push(started["assistantMessage"]["id"].as_str().unwrap().to_owned());
    }
    for mid in mids {
        let failed=sim.until("cierre acotado del stream compartido",Duration::from_secs(30),|s|{let m=s.message(&mid);(m.status!="running").then_some(m)}).await;
        assert_eq!(failed.status,"failed");
        assert!(failed.error.as_deref().unwrap_or_default().contains("demasiado grande"));
        assert!(failed.content.is_empty());
    }
    let mid=other["assistantMessage"]["id"].as_str().unwrap();
    let valid=sim.until("perfil independiente",Duration::from_secs(15),|s|{let m=s.message(mid);(m.status!="running").then_some(m)}).await;
    assert_eq!(valid.status,"done"); assert_eq!(valid.content,"perfil independiente");
}

#[tokio::test]
async fn la_recuperacion_de_un_turno_codex_completado_avanza_el_cursor_de_la_misma_sesion() {
    // DUO-AUD-0010: el App Server se cierra tras aceptar el turno; el encargo queda en revisión.
    // Al reconciliar, Codex acredita el turno exacto como completado: el mensaje recupera la
    // respuesta y el cursor de la sesión (mismo hilo y cuenta) avanza hasta ella.
    let sim = Sim::new("0010");
    let (log, crashed) = (sim.marker("codex.ndjson"), sim.marker("crashed"));
    sim.agent("codex", &format!("const LOG = {:?}; const CRASHED = {:?};\n{CODEX_RECOVERY}", log.to_string_lossy(), crashed.to_string_lossy()));
    let entry_id = uuid::Uuid::new_v4().to_string();
    sim.studio.enqueue(&entry_id, sim.request(&sim.conversation, "codex", "tarea en cola"), None, false).await.unwrap();
    // El encargo pasa a revisión al guardar el mensaje, antes de que `finish` cierre la entrega y
    // escriba el cursor. Se espera también a que el Run se retire: si no, ese cierre tardío pisaría
    // las sesiones que la prueba fija a continuación (intermitente bajo carga).
    let entry = sim.until("encargo en revisión", Duration::from_secs(30), |s| {
        if !s.studio.active_runs().is_empty() { return None; }
        s.studio.db.queue(&s.conversation).unwrap().entries.into_iter().find(|e| e.id == entry_id && e.state == "review")
    }).await;
    let message_id = entry.message_id.clone().expect("mensaje del encargo");
    assert_eq!(entry.session_id.as_deref(), Some("th-0010"));
    assert_eq!(entry.turn_id.as_deref(), Some("turn-0010"));
    let failed = sim.message(&message_id);
    assert_eq!(failed.status, "failed");
    let known = sim.studio.db.get_provider_session(&sim.conversation, "codex").unwrap().expect("sesión conocida");
    assert_eq!(known.session_id, "th-0010");
    // Estado de un cierre de Duovra antes del cierre de la entrega: la sesión es conocida, pero su
    // cursor sigue antes del turno. Se reproduce fijando el cursor previo; el resto es la ejecución real.
    let user_seq = sim.studio.db.list_messages(&sim.conversation).unwrap().iter().find(|m| m.role == "user").unwrap().seq;
    sim.studio.db.upsert_provider_session(&sim.conversation, "codex", "th-0010", user_seq - 1, None).unwrap();
    // Con otra sesión registrada (otro hilo), la reconciliación no mueve su cursor.
    sim.studio.db.upsert_provider_session(&sim.conversation, "codex", "th-otro", user_seq - 1, None).unwrap();
    let other = sim.studio.reconcile_queued(&sim.conversation, &entry_id).await.unwrap();
    assert!(other.contains("Codex confirmó"), "{other}");
    let untouched = sim.studio.db.get_provider_session(&sim.conversation, "codex").unwrap().unwrap();
    assert_eq!((untouched.session_id.as_str(), untouched.last_seq), ("th-otro", user_seq - 1), "otra sesión no avanza");
    sim.studio.db.upsert_provider_session(&sim.conversation, "codex", "th-0010", user_seq - 1, None).unwrap();
    // La primera reconciliación cerró el encargo: se vuelve a dejar en revisión para la comprobación principal.
    sim.studio.db.exec_for_tests(&format!("UPDATE execution_queue SET state='review' WHERE id='{entry_id}'")).unwrap();
    let outcome = sim.studio.reconcile_queued(&sim.conversation, &entry_id).await.unwrap();
    assert!(outcome.contains("Codex confirmó"), "{outcome}");
    let recovered = sim.message(&message_id);
    assert_eq!(recovered.content, "respuesta recuperada");
    let after = sim.studio.db.get_provider_session(&sim.conversation, "codex").unwrap().unwrap();
    assert_eq!(after.session_id, "th-0010");
    assert_eq!(after.last_seq, recovered.seq, "el cursor avanza hasta la respuesta acreditada");
    let lines = std::fs::read_to_string(&log).unwrap();
    assert!(lines.lines().any(|l| l.starts_with("B ") && l.contains("thread/read")), "la segunda vida del servidor consulta el hilo");
    assert_eq!(lines.lines().filter(|l| l.contains("\"turn/start\"")).count(), 1, "la recuperación no reenvía el turno");
}

#[test]
fn la_limpieza_de_arranque_no_se_repite_al_crear_otra_instancia_de_studio() {
    let sim = Sim::new("1014-bootstrap");
    sim.studio.db.create_conversation("abandoned", &sim.project, None).unwrap();
    sim.studio.db.create_conversation("draft", &sim.project, None).unwrap();
    sim.studio.db.set_draft("draft", "conservar borrador").unwrap();
    sim.studio.db.purge_empty_conversations().unwrap();
    let restarted = Studio::new(app(), sim.studio.db.clone());
    assert!(restarted.db.get_conversation("abandoned").is_err());
    assert_eq!(restarted.db.get_conversation("draft").unwrap().draft, "conservar borrador");
    restarted.db.create_conversation("current", &sim.project, None).unwrap();
    let another = Studio::new(app(), restarted.db.clone());
    assert!(another.db.list_conversations().unwrap().iter().any(|c| c.id == "current"));
}

#[tokio::test]
async fn una_solicitud_identica_aprobada_en_esta_sesion_no_se_vuelve_a_preguntar() {
    // 1.0.14, incidencia 18: Claude Code 2.1.325 vuelve a pedir el mismo `echo a > a.txt` tras aceptarlo
    // «para la sesión» (la regla que sugiere no cubre la redirección; scripts/qa/claude-approvals-probe.mjs).
    // Duovra responde a la repetición sin instalar reglas de la CLI; un comando distinto sí se pregunta.
    let sim = Sim::new("1014-grant");
    let stdin_log = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
const ask = (id, command) => out({{ type: 'control_request', request_id: id, request: {{ subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't-' + id,
  input: {{ command, description: 'Prueba' }},
  permission_suggestions: [{{ type: 'addRules', rules: [{{ toolName: 'Bash', ruleContent: 'echo a *' }}], behavior: 'allow', destination: 'localSettings' }}] }} }});
const order = ['r2', 'r3'];
onStdin({stdin_log:?}, (m) => {{
  if (m.type !== 'control_response') return;
  const next = order.shift();
  if (next === 'r2') ask('r2', 'echo a > a.txt');
  else if (next === 'r3') ask('r3', 'echo b > b.txt');
  else {{ result('s-1014-grant'); process.exit(0); }}
}});
init('s-1014-grant');
ask('r1', 'echo a > a.txt');
await sleep(20000);
"#, stdin_log = stdin_log.to_string_lossy()));
    let started = sim.send("claude", "escribe");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let pending = |s: &Sim| s.studio.approvals.lock().keys().cloned().collect::<Vec<_>>();
    let first = sim.until("primera solicitud", Duration::from_secs(20), |s| pending(s).into_iter().next()).await;
    sim.studio.respond_approval(&first, "acceptForSession").await.unwrap();
    // La repetición idéntica (r2) no abre solicitud; la siguiente (r3, otro comando) sí.
    let third = sim.until("solicitud de otro comando", Duration::from_secs(20), |s| pending(s).into_iter().next()).await;
    let log = std::fs::read_to_string(&stdin_log).unwrap();
    let r2: Vec<&str> = log.lines().filter(|l| l.contains("control_response") && l.contains("\"r2\"")).collect();
    assert_eq!(r2.len(), 1, "una única respuesta automática para la repetición: {log}");
    assert!(r2[0].contains("\"allow\"") && !r2[0].contains("updatedPermissions"), "{}", r2[0]);
    sim.studio.respond_approval(&third, "accept").await.unwrap();
    let done = sim.until("fin del turno", Duration::from_secs(20), |s| {
        let m = s.message(&msg_id);
        (m.status != "running").then_some(m)
    }).await;
    assert_eq!(done.status, "done");
    let log = std::fs::read_to_string(&stdin_log).unwrap();
    assert_eq!(log.lines().filter(|l| l.contains("control_response")).count(), 3, "{log}");
    assert!(!log.contains("updatedPermissions"), "no instala comodines ni permisos permanentes: {log}");
    let notes = done.items.as_array().map(|a| a.iter().filter(|i| i["text"].as_str().is_some_and(|t| t.contains("sin volver a preguntar"))).count()).unwrap_or(0);
    assert_eq!(notes, 1, "una nota visible de la aprobación automática");
}

#[tokio::test]
async fn phase6c_continuation_sends_literal_once_in_the_same_codex_thread() {
    let sim = Sim::new("phase6c-quota");
    let profile = sim.dir.join("profiles").join("codex-quota");
    std::fs::create_dir(&profile).unwrap();
    let account = "quota-account-qa";
    sim.studio.db.add_account(account, "codex", "QA", Some(&profile.to_string_lossy())).unwrap();
    sim.studio.db.set_setting("accounts.active.codex", &json!(account)).unwrap();
    let control = sim.marker("quota-mode");
    let log = sim.marker("quota-turns.jsonl");
    let reset = crate::util::now_ms() / 1000 + 300;
    std::fs::write(&control, "blocked").unwrap();
    sim.agent("codex", &format!("const control = {}; const log = {}; const reset = {};\n{}",
        json!(control), json!(log), reset, r#"
import { createInterface } from 'node:readline';
import { appendFileSync, readFileSync } from 'node:fs';
const out = value => process.stdout.write(JSON.stringify(value) + '\n');
let turns = 0;
createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line);
  if (m.id === undefined || !m.method) return;
  const ok = result => out({ id: m.id, result });
  switch (m.method) {
    case 'initialize': return ok({ userAgent: 'codex-quota-qa' });
    case 'duovra/methodProbe': return out({ id: m.id, error: { code: -32601, message: 'unknown variant' } });
    case 'collaborationMode/list': return ok({ data: [] });
    case 'thread/start':
      appendFileSync(log, JSON.stringify({ start: true }) + '\n');
      return ok({ thread: { id: 'existing-thread' }, model: 'gpt-6-luna' });
    case 'account/rateLimits/read': {
      const mode = readFileSync(control, 'utf8');
      return ok({
        accountId: mode === 'wrong-account' ? 'wrong-account' : 'provider-fixture',
        ordinaryUsageAllowed: mode === 'unknown' ? null : mode !== 'blocked',
        rateLimits: {
          primary: { windowDurationMins: 300, usedPercent: mode === 'blocked' ? 100 : 30, resetsAt: reset + (mode === 'blocked' ? 0 : 3600) },
          secondary: { windowDurationMins: 10080, usedPercent: mode === 'weekly' ? 100 : 20, resetsAt: reset + 100000 },
        }
      });
    }
    case 'turn/start': {
      const count = ++turns, threadId = m.params.threadId, id = 'turn-' + count;
      appendFileSync(log, JSON.stringify({ threadId, input: m.params.input }) + '\n');
      ok({ turn: { id, status: 'inProgress' } });
      out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } });
      setTimeout(() => out({ method: 'turn/completed', params: { threadId, turn: count === 1 ?
        { id, status: 'failed', error: { message: 'Quota fixture', codexErrorInfo: 'usageLimitExceeded' } } :
        { id, status: 'completed' } } }), 100);
      return;
    }
    default: return ok({});
  }
});
"#));
    let target = sim.studio.active_provider_target("codex").unwrap();
    codex::rate_limits(&sim.studio, target.config_dir.clone()).await.unwrap();
    let started = sim.send("codex", "Trabajo QA");
    let blocked = started["assistantMessage"]["id"].as_str().unwrap();
    assert_eq!(sim.finished(blocked).await.status, "failed");
    let req = sim.request(&sim.conversation, "codex", "Contin\u{00fa}a");
    for mode in ["unknown", "weekly", "wrong-account"] {
        std::fs::write(&control, mode).unwrap();
        assert!(sim.studio.continue_after_quota(req.clone(), Some(account), blocked, reset, "provider-fixture").await.is_err(), "{mode}");
    }
    std::fs::write(&control, "recovered").unwrap();
    assert!(sim.studio.continue_after_quota(req.clone(), Some(account), blocked, reset, "wrong-account").await.is_err());
    let resumed = sim.studio.continue_after_quota(req.clone(), Some(account), blocked, reset, "provider-fixture").await.unwrap();
    let resumed_id = resumed["started"]["assistantMessage"]["id"].as_str().unwrap();
    assert_eq!(sim.finished(resumed_id).await.status, "done");
    assert!(sim.studio.continue_after_quota(req, Some(account), blocked, reset, "provider-fixture").await.is_err());
    let records = std::fs::read_to_string(log).unwrap().lines().map(|line| serde_json::from_str::<Value>(line).unwrap()).collect::<Vec<_>>();
    assert_eq!(records.len(), 3);
    assert_eq!(records[2]["threadId"], "existing-thread");
    assert_eq!(records[2]["input"].as_array().unwrap().len(), 1);
    assert_eq!(records[2]["input"][0]["text"], "Contin\u{00fa}a");
}


// ---------- 1.0.30 · Permisos de Google (Antigravity CLI simulada) ----------

/// Simulador de `agy` en stream-json. Cada invocación se registra (argumentos y prompt) en un
/// archivo junto al lanzador, y el número de invocación (1, 2, …) elige el guion de la prueba.
pub(crate) const AGY_PRELUDE: &str = r#"
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const prompt = await new Promise((resolve) => createInterface({ input: process.stdin }).once('line', resolve));
const log = fileURLToPath(new URL('./agy-invocations.ndjson', import.meta.url));
const n = (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0) + 1;
appendFileSync(log, JSON.stringify({ n, argv: process.argv.slice(2), prompt: JSON.parse(prompt).message.content }) + '\n');
const init = (cid) => out({ event: 'init', conversation_id: cid, init: { model: 'gemini-4-neon', permission_mode: 'request-review' } });
const text = (i, t) => { out({ event: 'step_update', step_update: { step_index: i, state: 'ACTIVE', step_type: 'agent_response', text_delta: t } });
  out({ event: 'step_update', step_update: { step_index: i, state: 'DONE', step_type: 'agent_response' } }); };
const denyCmd = (i, cmd) => out({ event: 'step_update', step_update: { step_index: i, state: 'ERROR', step_type: 'tool',
  tool_info: { tool_name: 'run_command', tool_input: { command_line: cmd }, error: { type: 'TOOL_ERROR', message: 'command(*) denied by permission rule' } } } });
const okCmd = (i, cmd) => out({ event: 'step_update', step_update: { step_index: i, state: 'DONE', step_type: 'tool',
  tool_info: { tool_name: 'run_command', tool_input: { command_line: cmd }, tool_output: 'ok', exit_code: 0 } } });
const result = (cid, input, output) => out({ event: 'result', result: { conversation_id: cid, status: 'SUCCESS', num_turns: 1,
  usage: { input_tokens: input, output_tokens: output, total_tokens: input + output } } });
"#;

impl Sim {
    fn agy(&self, script: &str) -> PathBuf {
        self.agent("google", &format!("{AGY_PRELUDE}{script}"));
        self.marker("agy-invocations.ndjson")
    }
}

fn invocations(log: &std::path::Path) -> Vec<Value> {
    std::fs::read_to_string(log).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

fn arg_after<'a>(inv: &'a Value, flag: &str) -> Option<&'a str> {
    let argv = inv["argv"].as_array()?;
    let i = argv.iter().position(|a| a == flag)?;
    argv.get(i + 1)?.as_str()
}

fn deny_rules(inv: &Value) -> Value {
    serde_json::from_str::<Value>(arg_after(inv, "--settings").unwrap()).unwrap()["permissions"]["deny"].clone()
}

fn item_texts(m: &crate::db::Message) -> Vec<String> {
    m.items.as_array().map(|a| a.iter().filter_map(|i| i["text"].as_str().map(str::to_owned)).collect()).unwrap_or_default()
}

fn pending_approvals(s: &Sim) -> Vec<String> {
    s.studio.approvals.lock().keys().cloned().collect()
}

#[tokio::test]
async fn google_pide_permiso_para_lo_bloqueado_y_reanuda_la_misma_conversacion() {
    let sim = Sim::new("1030-agy-accept");
    let log = sim.agy(r#"
if (n === 1) { init('agy-1'); denyCmd(1, 'npm test'); text(2, 'No puedo ejecutar npm test: la política lo deniega.'); result('agy-1', 1000, 50); }
else { init('agy-1'); okCmd(1, 'npm test'); text(2, 'Pruebas en verde.'); result('agy-1', 1200, 30); }
"#);
    let started = sim.send("google", "ejecuta las pruebas");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let approval = sim.until("solicitud de permiso", Duration::from_secs(20), |s| pending_approvals(s).into_iter().next()).await;
    // El turno sigue abierto mientras espera la decisión del usuario.
    assert_eq!(sim.message(&msg_id).status, "running");
    assert_eq!(invocations(&log).len(), 1);
    sim.studio.respond_approval(&approval, "accept").await.unwrap();
    let done = sim.finished(&msg_id).await;
    assert_eq!(done.status, "done", "{:?}", done.error);
    let calls = invocations(&log);
    assert_eq!(calls.len(), 2);
    assert_eq!(arg_after(&calls[0], "--conversation"), None);
    assert_eq!(deny_rules(&calls[0]), json!(["command(*)", "mcp(*)"]));
    assert_eq!(arg_after(&calls[0], "--mode"), Some("accept-edits"));
    // Reanudación: misma conversación nativa, comandos permitidos y MCP todavía denegado.
    assert_eq!(arg_after(&calls[1], "--conversation"), Some("agy-1"));
    assert_eq!(deny_rules(&calls[1]), json!(["mcp(*)"]));
    assert_eq!(arg_after(&calls[1], "--mode"), Some("auto"));
    assert!(calls[1]["prompt"].as_str().unwrap().contains("running shell commands"));
    let items = done.items.as_array().unwrap();
    let ids: Vec<&str> = items.iter().filter_map(|i| i["id"].as_str()).collect();
    assert!(ids.contains(&"g-1") && ids.contains(&"g1-1") && ids.contains(&"g1-2"), "{ids:?}");
    assert_eq!(items.iter().find(|i| i["id"] == "g-1").unwrap()["status"], "declined");
    assert!(item_texts(&done).iter().any(|t| t == "Duovra reanuda la tarea de Antigravity con permiso para ejecutar comandos."));
    // Consumo de las dos ejecuciones de la CLI.
    let usage = done.usage.clone();
    assert_eq!(usage["outputTokens"], 80);
    assert_eq!(usage["inputTokens"], 2_200);
}

#[tokio::test]
async fn google_rechazar_el_permiso_cierra_el_turno_con_un_aviso_claro() {
    let sim = Sim::new("1030-agy-decline");
    let log = sim.agy(r#"init('agy-2'); denyCmd(1, 'rm -rf dist'); text(2, 'Necesito permiso.'); result('agy-2', 800, 20);"#);
    let started = sim.send("google", "limpia");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let approval = sim.until("solicitud de permiso", Duration::from_secs(20), |s| pending_approvals(s).into_iter().next()).await;
    // «En esta sesión» se ofrece porque la conversación nativa es conocida.
    assert!(sim.studio.approvals.lock()[&approval].allows("acceptForSession"));
    sim.studio.respond_approval(&approval, "decline").await.unwrap();
    let done = sim.finished(&msg_id).await;
    assert_eq!(done.status, "done");
    assert_eq!(invocations(&log).len(), 1, "un rechazo no relanza la CLI");
    assert!(item_texts(&done).iter().any(|t| t == "Rechazaste el permiso para ejecutar comandos: Antigravity terminó el turno sin hacerlo."));
}

#[tokio::test]
async fn google_permiso_en_esta_sesion_se_aplica_al_turno_siguiente_sin_preguntar() {
    let sim = Sim::new("1030-agy-session");
    let log = sim.agy(r#"
if (n === 1) { init('agy-3'); denyCmd(1, 'cargo build'); result('agy-3', 500, 10); }
else { init('agy-3'); okCmd(1, 'cargo build'); text(2, 'Compilado.'); result('agy-3', 600, 10); }
"#);
    let first = sim.send("google", "compila");
    let first_id = first["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let approval = sim.until("solicitud de permiso", Duration::from_secs(20), |s| pending_approvals(s).into_iter().next()).await;
    sim.studio.respond_approval(&approval, "acceptForSession").await.unwrap();
    assert_eq!(sim.finished(&first_id).await.status, "done");
    let second = sim.send("google", "compila otra vez");
    let second_id = second["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let done = sim.finished(&second_id).await;
    assert_eq!(done.status, "done");
    assert!(pending_approvals(&sim).is_empty());
    let calls = invocations(&log);
    assert_eq!(calls.len(), 3);
    assert_eq!(arg_after(&calls[2], "--conversation"), Some("agy-3"));
    assert_eq!(deny_rules(&calls[2]), json!(["mcp(*)"]));
    assert!(item_texts(&done).iter().any(|t| t == "Duovra permite ejecutar comandos sin volver a preguntar: ya lo aprobaste en esta sesión."));
}

#[tokio::test]
async fn google_cancelar_con_un_permiso_pendiente_cierra_el_turno_y_la_solicitud() {
    let sim = Sim::new("1030-agy-cancel");
    let log = sim.agy(r#"init('agy-4'); denyCmd(1, 'make'); result('agy-4', 100, 5);"#);
    let started = sim.send("google", "make");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let run_id = started["runId"].as_str().unwrap().to_owned();
    sim.until("solicitud de permiso", Duration::from_secs(20), |s| pending_approvals(s).into_iter().next()).await;
    sim.studio.cancel(&run_id).await.unwrap();
    let done = sim.finished(&msg_id).await;
    assert_eq!(done.status, "cancelled");
    assert!(pending_approvals(&sim).is_empty());
    assert_eq!(invocations(&log).len(), 1);
}

#[tokio::test]
async fn google_una_espera_de_aprobacion_sin_salida_no_cuelga_el_turno() {
    let sim = Sim::new("1030-agy-stall");
    let log = sim.agy(r#"
init('agy-5');
out({ event: 'step_update', step_update: { step_index: 1, state: 'WAITING_FOR_USER_APPROVAL', step_type: 'tool',
  tool_info: { tool_name: 'run_command', tool_input: { command_line: 'npm publish' } } } });
await sleep(30000);
"#);
    let started = sim.send("google", "publica");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let approval = sim.until("solicitud tras la espera", Duration::from_secs(20), |s| pending_approvals(s).into_iter().next()).await;
    sim.studio.respond_approval(&approval, "decline").await.unwrap();
    let done = sim.finished(&msg_id).await;
    assert_eq!(done.status, "done");
    assert_eq!(invocations(&log).len(), 1);
    let item = done.items.as_array().unwrap().iter().find(|i| i["id"] == "g-1").cloned().unwrap();
    assert_eq!(item["status"], "declined");
    assert!(item["output"].as_str().unwrap().contains("esperaba una aprobación"));
}

#[tokio::test]
async fn google_una_denegacion_que_solo_avisa_por_stderr_tambien_llega_al_usuario() {
    let sim = Sim::new("1030-agy-stderr");
    sim.agy(r#"
init('agy-6');
process.stderr.write('Tool run_command requires approval; denied in non-interactive mode\n');
text(1, 'No pude terminar.'); result('agy-6', 300, 10);
"#);
    let started = sim.send("google", "despliega");
    let msg_id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    let approval = sim.until("solicitud por stderr", Duration::from_secs(20), |s| pending_approvals(s).into_iter().next()).await;
    sim.studio.respond_approval(&approval, "decline").await.unwrap();
    assert_eq!(sim.finished(&msg_id).await.status, "done");
}

// ---------- Encolar y redirigir (1.0.37) ----------

/// Claude simulado: publica identidad y catálogo, responde a cada mensaje y, si acaba en `[larga]`, trabaja hasta que
/// recibe `interrupt`.
const CLAUDE_REDIRECT: &str = r#"
import { createInterface } from 'node:readline';
if (process.argv.includes('auth')) { out({ loggedIn: true, email: 'qa@qa.invalid' }); process.exit(0); }
const sid = 's-' + process.pid;
createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request.subtype === 'initialize') {
    return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [
      { value: 'haiku', displayName: 'Haiku', resolvedModel: 'claude-haiku-5-5', supportedEffortLevels: ['medium'] }] } } });
  }
  if (m.type === 'control_request' && m.request.subtype === 'interrupt') {
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: sid, uuid: 'r-' + sid, usage: { input_tokens: 0, output_tokens: 0 } });
    return process.exit(0);
  }
  if (m.type !== 'user') return;
  init(sid); start('m-' + sid); block(0); delta(0, 'respuesta');
  // El contexto recuperado tras un corte cita los mensajes anteriores: solo cuenta el actual, que va al final.
  const texts = [m.message.content].flat().map((part) => part.text ?? part);
  if (texts.some((text) => String(text).trim().endsWith('[larga]'))) return;
  await sleep(150); result(sid); process.exit(0);
});
"#;

impl Sim {
    fn queue_ids(&self) -> Vec<String> {
        self.studio.db.queue(&self.conversation).unwrap().entries.into_iter().map(|e| e.id).collect()
    }

    /// Encola con la captura de identidad completa, como la interfaz.
    async fn enqueue_ready(&self, id: &str, text: &str) {
        self.studio.enqueue(id, self.request(&self.conversation, "claude", text), None, false).await.unwrap();
        self.until("captura del encargo", Duration::from_secs(20), |s| (!s.studio.capturing.lock().contains(id)).then_some(())).await;
    }

    async fn working(&self) -> Arc<Run> {
        self.until("turno en marcha", Duration::from_secs(20), |s| {
            let id = s.studio.conv_runs.lock().get(&s.conversation).cloned()?;
            let run = s.studio.run(&id)?;
            let started = !run.state.lock().items.is_empty();
            started.then_some(run)
        }).await
    }

    /// Mensajes del usuario en orden, con el estado de su respuesta.
    fn turns(&self) -> Vec<(String, String)> {
        let messages = self.studio.db.list_messages(&self.conversation).unwrap();
        messages.chunks(2).map(|pair| (pair[0].content.clone(), pair[1].status.clone())).collect()
    }

    async fn idle(&self, turns: usize) {
        self.until("cola terminada", Duration::from_secs(40), |s| {
            (s.studio.active_runs().is_empty() && s.queue_ids().is_empty() && s.turns().len() == turns).then_some(())
        }).await;
    }
}

fn turn(text: &str, status: &str) -> (String, String) { (text.into(), status.into()) }

#[tokio::test]
async fn redirigir_un_encargo_de_la_cola_envia_el_mensaje_y_la_cola_continua_en_orden() {
    let sim = Sim::new("1037-redirect-queue");
    sim.agent("claude", &format!("{CLAUDE_PRELUDE}{CLAUDE_REDIRECT}"));
    sim.enqueue_ready("a", "A [larga]").await;
    let run = sim.working().await;
    assert_eq!(run.queue_entry.as_deref(), Some("a"));
    sim.enqueue_ready("b", "B").await;
    sim.enqueue_ready("c", "C").await;
    let sent = sim.studio.interrupt_and_submit(&run.id, sim.request(&sim.conversation, "claude", "Ahora"), None).await;
    assert_eq!(sent.expect("el mensaje redirigido se envía")["mode"], "started");
    sim.idle(4).await;
    assert_eq!(sim.turns(), [turn("A [larga]", "cancelled"), turn("Ahora", "done"), turn("B", "done"), turn("C", "done")]);
    assert_eq!(sim.studio.db.queue(&sim.conversation).unwrap().pause_reason, None);
}

#[tokio::test]
async fn enviar_ya_un_encargo_lo_adelanta_y_conserva_el_orden_del_resto() {
    for from_queue in [false, true] {
        let sim = Sim::new(if from_queue { "1037-send-queued-q" } else { "1037-send-queued-d" });
        sim.agent("claude", &format!("{CLAUDE_PRELUDE}{CLAUDE_REDIRECT}"));
        if from_queue { sim.enqueue_ready("a", "A [larga]").await; } else { sim.send("claude", "A [larga]"); }
        sim.working().await;
        sim.enqueue_ready("b", "B").await;
        sim.enqueue_ready("c", "C").await;
        assert_eq!(sim.studio.redirect_queued(&sim.conversation, "c").await.expect("sale de la cola")["mode"], "started");
        sim.idle(3).await;
        assert_eq!(sim.turns(), [turn("A [larga]", "cancelled"), turn("C", "done"), turn("B", "done")]);
        assert!(sim.studio.redirect_queued(&sim.conversation, "c").await.is_err(), "no se envía dos veces");
    }
}

#[tokio::test]
async fn redirigir_respeta_una_pausa_que_ya_habia_puesto_el_usuario() {
    let sim = Sim::new("1037-redirect-paused");
    sim.agent("claude", &format!("{CLAUDE_PRELUDE}{CLAUDE_REDIRECT}"));
    sim.send("claude", "Directo [larga]");
    let run = sim.working().await;
    sim.enqueue_ready("b", "B").await;
    sim.studio.update_queue(&sim.conversation, crate::db::queue::QueueAction::Pause).unwrap();
    sim.studio.interrupt_and_submit(&run.id, sim.request(&sim.conversation, "claude", "Ahora"), None).await.unwrap();
    sim.until("fin del redirigido", Duration::from_secs(20), |s| (s.studio.active_runs().is_empty() && s.turns().len() == 2).then_some(())).await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(sim.turns(), [turn("Directo [larga]", "cancelled"), turn("Ahora", "done")]);
    assert_eq!(sim.queue_ids(), ["b"]);
    assert_eq!(sim.studio.db.queue(&sim.conversation).unwrap().pause_reason.as_deref(), Some("manual"));
}

#[tokio::test]
async fn redirigir_con_un_adjunto_que_no_existe_no_corta_el_turno() {
    let sim = Sim::new("1037-redirect-invalid");
    sim.agent("claude", &format!("{CLAUDE_PRELUDE}{CLAUDE_REDIRECT}"));
    sim.send("claude", "Directo [larga]");
    let run = sim.working().await;
    let mut req = sim.request(&sim.conversation, "claude", "Ahora");
    req.attachments = vec![sim.marker("no-existe.txt").to_string_lossy().into_owned()];
    assert!(sim.studio.interrupt_and_submit(&run.id, req, None).await.is_err());
    assert!(!run.cancel_requested.load(Ordering::SeqCst), "el turno sigue trabajando");
    sim.studio.cancel(&run.id).await.unwrap();
    sim.until("turno detenido", Duration::from_secs(20), |s| s.studio.active_runs().is_empty().then_some(())).await;
}

#[tokio::test]
async fn redirigir_cuando_el_turno_acaba_de_terminar_envia_el_mensaje_con_normalidad() {
    let sim = Sim::new("1037-redirect-ended");
    sim.agent("claude", &format!("{CLAUDE_PRELUDE}{CLAUDE_REDIRECT}"));
    let started = sim.send("claude", "Corto");
    let run_id = started["runId"].as_str().unwrap().to_owned();
    sim.finished(started["assistantMessage"]["id"].as_str().unwrap()).await;
    let sent = sim.studio.interrupt_and_submit(&run_id, sim.request(&sim.conversation, "claude", "Ahora"), None).await.unwrap();
    assert_eq!(sent["mode"], "started");
    sim.idle(2).await;
}

#[tokio::test]
async fn google_no_confirma_interrupciones_y_redirigir_se_rechaza_sin_cortar() {
    let sim = Sim::new("1037-redirect-google");
    sim.agy("init('agy-r'); text(1, 'Trabajando'); await new Promise(r => setTimeout(r, 60000));");
    sim.send("google", "Tarea larga");
    let run = sim.working().await;
    let err = sim.studio.interrupt_and_submit(&run.id, sim.request(&sim.conversation, "google", "Ahora"), None).await.unwrap_err();
    assert!(err.to_string().contains("Antigravity"), "{err}");
    assert!(!run.cancel_requested.load(Ordering::SeqCst));
    sim.studio.cancel(&run.id).await.unwrap();
    sim.until("turno detenido", Duration::from_secs(20), |s| s.studio.active_runs().is_empty().then_some(())).await;
}
