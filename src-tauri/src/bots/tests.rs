//! Bots de extremo a extremo con CLIs simuladas. No verifican a ningún proveedor real.
use super::*;
use crate::agents::sim_tests::{app, Sim, CLAUDE_PRELUDE, STDIN_READER};
use crate::db::bots::{tests::input, BotFolder, BotInput, BotTask};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::Listener;

const WAIT: Duration = Duration::from_secs(30);

/// Claude simulado: cada proceso registra lo que recibe y contesta con `REPLY(turno)`.
fn claude(sim: &Sim, reply: &str) -> PathBuf {
    let log = sim.marker("claude.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}
import {{ appendFileSync, readFileSync }} from 'node:fs';
import {{ createInterface }} from 'node:readline';
const LOG = {log};
const REPLY = {reply};
createInterface({{ input: process.stdin }}).once('line', async (line) => {{
  appendFileSync(LOG, JSON.stringify({{ argv: process.argv.slice(2), cwd: process.cwd(), text: JSON.parse(line).message.content[0].text }}) + '\n');
  const turn = readFileSync(LOG, 'utf8').trim().split('\n').length;
  init('s-' + turn); start('m-' + turn); block(0); delta(0, REPLY(turn));
  await sleep(50);
  result('s-' + turn);
  process.exit(0);
}});
"#, log = json!(log)));
    log
}

fn close(status: &str) -> String {
    format!("\n```duovra-bot\n{{\"status\":\"{status}\",\"summary\":\"resumen\"}}\n```")
}

fn always(text: &str) -> String {
    format!("() => {}", json!(text))
}

fn records(path: &Path) -> Vec<Value> {
    std::fs::read_to_string(path).unwrap_or_default().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
}

fn bot(sim: &Sim, change: impl FnOnce(&mut BotInput)) -> String {
    let mut input = input("Lía");
    change(&mut input);
    let input = commands::validate(&sim.studio, input, |_| true).unwrap();
    commands::create(&sim.studio, &input).unwrap()
}

fn only(agent: &str) -> impl FnOnce(&mut BotInput) + '_ {
    move |i| i.models.retain(|m| m.agent == agent)
}

/// Última tarea del bot cuando deja de moverse: sin turno vivo y en el estado pedido.
async fn settled(sim: &Sim, bot: &str, state: &str) -> BotTask {
    sim.until(&format!("tarea en {state}"), WAIT, |s| {
        let task = s.studio.db.list_bot_tasks(bot, 50).unwrap().pop()?;
        (task.state == state && !s.studio.bots.busy(&s.studio, &s.studio.db.get_bot(bot).unwrap())).then_some(task)
    }).await
}

struct Events {
    seen: Arc<Mutex<Vec<(&'static str, Value)>>>,
    ids: Vec<tauri::EventId>,
}

impl Events {
    fn new() -> Self {
        let seen = Arc::new(Mutex::new(vec![]));
        let ids = ["run-event", "bot-event", "agent-insights"].map(|channel| {
            let sink = seen.clone();
            app().listen_any(channel, move |event| {
                if let Ok(value) = serde_json::from_str(event.payload()) { sink.lock().push((channel, value)); }
            })
        }).to_vec();
        Events { seen, ids }
    }
}

impl Drop for Events {
    fn drop(&mut self) {
        for id in self.ids.drain(..) { app().unlisten(id); }
    }
}

#[tokio::test]
async fn un_bot_nunca_aparece_en_el_chat_ni_en_sus_busquedas_y_metricas() {
    let sim = Sim::new("bot-leak");
    claude(&sim, &always(&format!("palabrasecreta{}", close("done"))));
    let events = Events::new();
    let id = bot(&sim, only("claude"));
    // A la vez, un turno normal del Chat: cada uno recibe solo lo suyo.
    let chat = sim.send("claude", "palabravisible");
    supervisor::send(&sim.studio, &id, "busca palabrasecreta", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;
    assert_eq!(task.summary.as_deref(), Some("resumen"));
    let chat_message = chat["assistantMessage"]["id"].as_str().unwrap();
    sim.until("fin del turno del Chat", WAIT, |s| (s.message(chat_message).status == "done").then_some(())).await;

    let db = &sim.studio.db;
    let found = db.get_bot(&id).unwrap();
    let conversation = found.conversation_id.clone().unwrap();
    // Lo que recibe la interfaz al arrancar: proyectos, conversaciones y, de ahí, los recientes.
    let (projects, conversations) = crate::commands::chat_listing(db).unwrap();
    assert_eq!(projects.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), [sim.project.as_str()]);
    assert_eq!(conversations.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), [sim.conversation.as_str()]);
    // Contiene mensajes de verdad: las comprobaciones siguientes no pasan por estar vacío.
    assert_eq!(db.list_messages(&conversation).unwrap().len(), 2);
    let sent = db.search_conversations("palabravisible").unwrap();
    assert_eq!(sent.len(), 1);
    // El Chat también contestó «palabrasecreta»: solo debe aparecer su conversación.
    let hits = db.search_conversations("palabrasecreta").unwrap();
    assert_eq!(hits.iter().map(|h| h["conversationId"].as_str().unwrap()).collect::<Vec<_>>(), [sim.conversation.as_str()]);
    let filter = serde_json::from_value(json!({ "range": "all", "now": crate::util::now_ms() + 1000, "offsetMs": 0 })).unwrap();
    let stats = db.stats_overview(&filter).unwrap();
    assert_eq!(stats["kpis"]["turns"], 1);
    assert_eq!(stats["projects"].as_array().unwrap().iter().map(|p| p["projectId"].as_str().unwrap()).collect::<Vec<_>>(), [sim.project.as_str()]);
    let usage = db.insights_usage(&serde_json::from_value(json!({})).unwrap(), crate::util::now_ms()).unwrap();
    assert_eq!(usage.iter().map(|u| u["conversationId"].as_str().unwrap()).collect::<Vec<_>>(), [sim.conversation.as_str()]);
    let timeline = db.insights_timeline(&serde_json::from_value(json!({ "since": 0, "bucketMs": 86_400_000i64, "offsetMs": 0 })).unwrap()).unwrap();
    assert_eq!(timeline.iter().map(|t| t["runs"].as_i64().unwrap()).sum::<i64>(), 1);
    // `usage_log` es histórico: nadie escribe en él desde que existen las métricas por turno.
    assert!(db.usage_summary(0).unwrap().is_empty());
    assert!(db.queue_overview().unwrap().iter().all(|q| q["conversationId"] != conversation.as_str()));

    // Eventos: ninguno del bot por el canal del Chat, ni al revés.
    let seen = events.seen.lock().clone();
    let message = db.list_messages(&conversation).unwrap()[1].id.clone();
    let mine = |v: &Value| v["conversationId"] == conversation.as_str() || v.to_string().contains(&message);
    assert!(!seen.iter().any(|(channel, v)| *channel != "bot-event" && mine(v)), "el Chat recibió un evento del bot");
    assert!(!seen.iter().any(|(channel, v)| *channel == "bot-event" && v["conversationId"] == sim.conversation.as_str()));
    let kinds: Vec<_> = seen.iter().filter(|(c, v)| *c == "bot-event" && mine(v)).map(|(_, v)| v["type"].as_str().unwrap()).collect();
    assert!(kinds.contains(&"started") && kinds.contains(&"delta") && kinds.contains(&"finished"), "{kinds:?}");
}

#[tokio::test]
async fn los_avisos_pendientes_de_un_bot_no_llegan_al_chat() {
    let sim = Sim::new("bot-pending");
    let stdin = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
onStdin({stdin}, (m) => {{ if (m.type === 'control_response') {{ start('m'); block(0); delta(0, 'gracias'); result('s-q'); process.exit(0); }} }});
init('s-q');
out({{ type: 'control_request', request_id: 'r-q', request: {{ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 't-q',
  input: {{ questions: [{{ question: '¿Cuál?', header: 'X', multiSelect: false, options: [{{ label: 'Uno', description: '' }}, {{ label: 'Dos', description: '' }}] }}] }} }} }});
"#, stdin = json!(stdin)));
    let id = bot(&sim, only("claude"));
    supervisor::send(&sim.studio, &id, "pregunta", &[]).unwrap();
    let task = sim.until("pregunta", WAIT, |s| s.studio.db.active_bot_task(&id).unwrap().filter(|t| t.wait_reason.as_deref() == Some("question"))).await;
    assert_eq!(task.state, "waiting");
    let conversation = sim.studio.db.get_bot(&id).unwrap().conversation_id.unwrap();
    assert_eq!(sim.studio.db.list_interactions(&conversation).unwrap().len(), 1);
    assert!(sim.studio.db.pending_interactions().unwrap().is_empty(), "el Chat no cuenta las preguntas de los bots");
    assert!(sim.studio.active_runs().is_empty(), "ni ve sus turnos");
    let question = sim.studio.db.list_interactions(&conversation).unwrap()[0].id.clone();
    sim.studio.answer_question(&question, vec![crate::agents::interact::Answer { selected: vec!["Uno".into()], custom: None }]).await.unwrap();
    settled(&sim, &id, "done").await;
}

#[tokio::test]
async fn al_agotar_los_turnos_continuar_concede_otro_tramo_en_un_clic() {
    let sim = Sim::new("bot-limit");
    let log = claude(&sim, &always(&format!("sigo{}", close("continue"))));
    let id = bot(&sim, |i| { i.models.truncate(1); i.limits.max_turns_per_task = 2; });
    supervisor::send(&sim.studio, &id, "encargo largo", &[]).unwrap();
    let task = settled(&sim, &id, "waiting").await;
    assert_eq!((task.wait_reason.as_deref(), records(&log).len()), (Some("limit"), 2));
    supervisor::proceed(&sim.studio, &id).unwrap();
    let task = settled(&sim, &id, "waiting").await;
    assert_eq!((task.wait_reason.as_deref(), task.grants, records(&log).len()), (Some("limit"), 2, 4));
    assert_eq!(sim.studio.db.get_bot(&id).unwrap().limits.max_turns_per_task, 2, "el límite del bot no cambia");
    let text = records(&log)[1]["text"].as_str().unwrap().to_owned();
    assert!(text.contains("Continúa con la tarea") && text.contains("encargo largo"));
    // Cambiar el límite en el inspector vale desde el turno siguiente.
    let mut next = input("Lía");
    next.models.truncate(1);
    next.limits.max_turns_per_day = 5;
    sim.studio.db.update_bot(&id, &next).unwrap();
    supervisor::proceed(&sim.studio, &id).unwrap();
    let task = settled(&sim, &id, "waiting").await;
    assert_eq!((task.wait_reason.as_deref(), records(&log).len()), (Some("day"), 5));
}

#[tokio::test]
async fn claude_autonomo_rechaza_al_momento_con_un_motivo_claro_y_no_entra_en_bucle() {
    let sim = Sim::new("bot-auto");
    let stdin = sim.marker("stdin.ndjson");
    // Un agente terco: en cada turno vuelve a pedir un comando y dice que necesita otro turno.
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
onStdin({stdin}, (m) => {{
  if (m.type === 'user') {{
    init('s-a'); start('m1');
    out({{ type: 'assistant', session_id: 's-a', message: {{ id: 'm1', content: [{{ type: 'tool_use', id: 't-bash', name: 'Bash', input: {{ command: 'npm test' }} }}] }} }});
    out({{ type: 'control_request', request_id: 'r-bash', request: {{ subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't-bash', input: {{ command: 'npm test' }} }} }});
  }}
  if (m.type === 'control_response') {{ start('m2'); block(0); delta(0, {reply}); setTimeout(() => {{ result('s-a'); process.exit(0); }}, 50); }}
}});
"#, stdin = json!(stdin), reply = json!(close("continue"))));
    let events = Events::new();
    let id = bot(&sim, |i| { i.models.truncate(1); i.permission_level = "autonomous".into(); });
    supervisor::send(&sim.studio, &id, "prueba el proyecto", &[]).unwrap();
    let task = settled(&sim, &id, "waiting").await;
    // Dos turnos con rechazos bastan: no gasta los seis y pregunta al usuario.
    assert_eq!(task.wait_reason.as_deref(), Some("question"));
    assert!(task.error.unwrap().contains("dos turnos seguidos"));
    let runs = sim.studio.db.list_bot_runs(&task.id).unwrap();
    assert_eq!(runs.iter().map(|r| r.auto_denied).collect::<Vec<_>>(), [1, 1]);
    assert!(runs.iter().all(|r| !r.had_effects), "lo rechazado no es un efecto");
    let answers: Vec<Value> = records(&stdin).into_iter().filter(|r| r["type"] == "control_response").collect();
    let answer = &answers[0]["response"]["response"];
    assert_eq!(answer["behavior"], "deny");
    assert!(answer["message"].as_str().unwrap().contains("Command execution is disabled"), "{answer}");
    // Nunca se pidió permiso al usuario, pero el rechazo queda a la vista.
    assert!(!events.seen.lock().iter().any(|(_, v)| v["type"] == "approval"));
    let conversation = sim.studio.db.get_bot(&id).unwrap().conversation_id.unwrap();
    let items = sim.studio.db.list_messages(&conversation).unwrap()[1].items.clone();
    assert!(items.as_array().unwrap().iter().any(|i| i["kind"] == "notice" && i["text"].as_str().unwrap().contains("solo edita archivos")));
}

#[tokio::test]
async fn un_permiso_deja_la_tarea_esperando_y_detener_la_deja_en_revision() {
    let sim = Sim::new("bot-ask");
    let stdin = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
let asked = 0;
const ask = () => out({{ type: 'control_request', request_id: 'r' + (++asked), request: {{ subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't' + asked, input: {{ command: 'echo ' + asked }} }} }});
onStdin({stdin}, (m) => {{ if (m.type === 'user') {{ init('s-p'); ask(); }} if (m.type === 'control_response') setTimeout(ask, 300); }});
"#, stdin = json!(stdin)));
    let id = bot(&sim, only("claude"));
    supervisor::send(&sim.studio, &id, "ejecuta", &[]).unwrap();
    let approval = |s: &Sim| {
        let thread = commands::thread(&s.studio, &id, None).unwrap();
        let first = thread["live"]["approvals"].as_object()?.keys().next().cloned();
        first
    };
    let first = sim.until("permiso", WAIT, approval).await;
    let task = sim.studio.db.active_bot_task(&id).unwrap().unwrap();
    assert_eq!((task.state.as_str(), task.wait_reason.as_deref()), ("waiting", Some("permission")));
    assert_eq!(sim.studio.db.busy_bots().unwrap(), 0, "quien espera al usuario no ocupa el turno de otro bot");
    assert!(supervisor::close(&sim.studio, &task.id).is_err(), "no se cierra con el turno vivo");
    sim.studio.respond_approval(&first, "accept").await.unwrap();
    assert_eq!(sim.studio.db.active_bot_task(&id).unwrap().unwrap().state, "running");
    sim.until("segundo permiso", WAIT, |s| approval(s).filter(|a| *a != first)).await;
    supervisor::stop(&sim.studio, &id).await.unwrap();
    settled(&sim, &id, "review").await;
    assert_eq!(sim.studio.db.get_bot(&id).unwrap().state, "paused");
    let run = sim.studio.db.list_bot_runs(&task.id).unwrap().pop().unwrap();
    assert!(run.waited_ms > 0 && run.outcome.as_deref() == Some("cancelled"));
    // En pausa, lo nuevo espera en la cola; al cerrar la tarea tampoco empieza nada.
    supervisor::send(&sim.studio, &id, "otra cosa", &[]).unwrap();
    supervisor::close(&sim.studio, &task.id).unwrap();
    assert!(sim.studio.db.active_bot_task(&id).unwrap().is_none());
    assert_eq!(sim.studio.db.next_bot_task(&id).unwrap().unwrap().prompt, "otra cosa");
}

/// Codex simulado. Los turnos cuyo texto contiene `[cuota]` fallan con la señal estructurada del App Server.
const CODEX: &str = r#"
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const out = (v) => process.stdout.write(JSON.stringify(v) + '\n');
let turns = 0;
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined || !m.method) return;
  const ok = (result) => out({ id: m.id, result });
  if (m.method.startsWith('thread/') || m.method === 'turn/start') appendFileSync(LOG, JSON.stringify({ method: m.method, params: m.params }) + '\n');
  switch (m.method) {
    case 'initialize': return ok({ userAgent: 'codex-bots' });
    case 'duovra/methodProbe': return out({ id: m.id, error: { code: -32601, message: 'unknown variant' } });
    case 'thread/start': return ok({ thread: { id: 't-bot' }, model: 'gpt-6-luna' });
    case 'turn/start': {
      const threadId = m.params.threadId, id = 'turn-' + (++turns);
      const quota = m.params.input[0].text.includes('[cuota]');
      ok({ turn: { id, status: 'inProgress' } });
      out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } });
      setTimeout(() => out({ method: 'turn/completed', params: { threadId, turn: quota
        ? { id, status: 'failed', error: { message: 'limit', codexErrorInfo: 'usageLimitExceeded' } } : { id, status: 'completed' } } }), 100);
      return;
    }
    default: return ok({});
  }
});
"#;

fn codex(sim: &Sim) -> PathBuf {
    let log = sim.marker("codex.ndjson");
    sim.agent("codex", &format!("const LOG = {};\n{CODEX}", json!(log)));
    log
}

fn folder(name: &str) -> String {
    let dir = std::env::temp_dir().join(format!("duovra-botdir-{}", crate::util::new_id())).join(name);
    std::fs::create_dir_all(&dir).unwrap();
    dir.to_string_lossy().into_owned()
}

#[tokio::test]
async fn cada_proveedor_recibe_solo_las_carpetas_y_el_nivel_del_bot() {
    let sim = Sim::new("bot-args");
    let (claude_log, codex_log) = (claude(&sim, &always("hecho")), codex(&sim));
    let (notes, code) = (folder("notas"), folder("codigo"));
    let folders = vec![BotFolder { path: notes.clone(), access: "read".into() }, BotFolder { path: code.clone(), access: "write".into() }];

    let a = bot(&sim, |i| { i.models.truncate(1); i.folders = folders.clone(); });
    let stored = sim.studio.db.get_bot(&a).unwrap().folders;
    let (notes, code) = (stored[0].path.clone(), stored[1].path.clone());
    supervisor::send(&sim.studio, &a, "hola", &[]).unwrap();
    settled(&sim, &a, "done").await;
    let seen = records(&claude_log).pop().unwrap();
    let argv: Vec<&str> = seen["argv"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    let after = |flag: &str| argv.iter().enumerate().filter(|(_, a)| **a == flag).map(|(i, _)| argv[i + 1]).collect::<Vec<_>>();
    assert_eq!(after("--permission-mode"), ["acceptEdits"]);
    assert_eq!(after("--add-dir"), [code.as_str(), notes.as_str()]);
    let settings: Value = serde_json::from_str(after("--settings")[0]).unwrap();
    assert_eq!(settings, json!({ "showThinkingSummaries": true, "permissions": { "deny": [policy::deny_edit_rule(&notes)] } }));
    let work = sim.studio.db.get_project(&sim.studio.db.get_bot(&a).unwrap().project_id).unwrap().path;
    assert_eq!(std::fs::canonicalize(seen["cwd"].as_str().unwrap()).unwrap(), std::fs::canonicalize(&work).unwrap());
    let text = seen["text"].as_str().unwrap();
    assert!(text.contains("<duovra_bot_profile") && text.contains("hola") && text.contains("duovra-bot"));

    let b = bot(&sim, |i| { i.models.remove(0); i.folders = folders.clone(); i.permission_level = "autonomous".into(); });
    supervisor::send(&sim.studio, &b, "uno", &[]).unwrap();
    settled(&sim, &b, "done").await;
    // Retirar la carpeta afecta al turno siguiente del mismo hilo, también a lo ya encolado.
    let mut next = input("Lía");
    next.models.remove(0);
    next.permission_level = "autonomous".into();
    sim.studio.db.update_bot(&b, &next).unwrap();
    supervisor::send(&sim.studio, &b, "dos", &[]).unwrap();
    sim.until("segunda tarea", WAIT, |s| (s.studio.db.list_bot_tasks(&b, 9).unwrap().iter().filter(|t| t.state == "done").count() == 2).then_some(())).await;
    supervisor::send(&sim.studio, &b, "tres", &[]).unwrap();
    sim.until("tercera tarea", WAIT, |s| (s.studio.db.list_bot_tasks(&b, 9).unwrap().iter().filter(|t| t.state == "done").count() == 3).then_some(())).await;
    let seen = records(&codex_log);
    let turns: Vec<&Value> = seen.iter().filter(|r| r["method"] == "turn/start").map(|r| &r["params"]).collect();
    assert_eq!(turns[0]["sandboxPolicy"], json!({ "type": "workspaceWrite", "writableRoots": [code], "networkAccess": false, "excludeTmpdirEnvVar": false, "excludeSlashTmp": false }));
    assert_eq!(turns[0]["approvalPolicy"], "never");
    assert_eq!(turns[1]["sandboxPolicy"]["writableRoots"], json!([]));
    // El perfil viaja al abrir el hilo y al cambiar, no en cada turno.
    let has_profile: Vec<bool> = turns.iter().map(|t| t["input"][0]["text"].as_str().unwrap().contains("<duovra_bot_profile")).collect();
    assert_eq!(has_profile, [true, true, false]);
    for dir in stored { let _ = std::fs::remove_dir_all(Path::new(&dir.path).parent().unwrap()); }
}

#[tokio::test]
async fn sin_cuota_pasa_al_respaldo_o_lo_ofrece_segun_el_modo() {
    let sim = Sim::new("bot-fallback");
    let (claude_log, codex_log) = (claude(&sim, &always("hecho")), codex(&sim));
    let auto = bot(&sim, |i| { i.models.reverse(); i.fallback_mode = "auto".into(); });
    supervisor::send(&sim.studio, &auto, "tarea [cuota]", &[]).unwrap();
    let task = settled(&sim, &auto, "done").await;
    let runs = sim.studio.db.list_bot_runs(&task.id).unwrap();
    assert_eq!(runs.iter().map(|r| (r.agent.as_str(), r.reason.as_str(), r.failure.as_deref())).collect::<Vec<_>>(),
        [("codex", "start", Some("quota")), ("claude", "fallback", None)]);
    assert!(records(&claude_log)[0]["text"].as_str().unwrap().contains("tarea [cuota]"));

    let ask = bot(&sim, |i| i.models.reverse());
    supervisor::send(&sim.studio, &ask, "otra [cuota]", &[]).unwrap();
    assert_eq!(settled(&sim, &ask, "waiting").await.wait_reason.as_deref(), Some("fallback"));
    supervisor::switch(&sim.studio, &ask).unwrap();
    settled(&sim, &ask, "done").await;

    // Antes de gastar un turno: la última lectura de cuota ya supera el tope del bot.
    let turns = records(&codex_log).len();
    sim.studio.db.set_setting("quota.codex", &json!({ "default": { "data": { "rateLimits": { "primary": { "usedPercent": 90, "resetsAt": null } } } } })).unwrap();
    let off = bot(&sim, |i| { i.models.reverse(); i.fallback_mode = "off".into(); });
    supervisor::send(&sim.studio, &off, "una más", &[]).unwrap();
    assert_eq!(settled(&sim, &off, "waiting").await.wait_reason.as_deref(), Some("quota"));
    assert_eq!(records(&codex_log).len(), turns, "no se lanzó ningún turno");
}

#[tokio::test]
async fn el_bot_pregunta_recuerda_y_sigue_con_la_respuesta() {
    let sim = Sim::new("bot-answer");
    let log = claude(&sim, &format!("(turn) => turn === 1 ? {} : {}",
        json!("¿Formato?\n```duovra-bot\n{\"status\":\"blocked\",\"remember\":[{\"category\":\"decision\",\"content\":\"Informes en PDF\"}]}\n```"), json!(close("done"))));
    let id = bot(&sim, only("claude"));
    supervisor::send(&sim.studio, &id, "haz el informe", &[]).unwrap();
    let task = settled(&sim, &id, "waiting").await;
    assert_eq!(task.wait_reason.as_deref(), Some("question"));
    let conversation = sim.studio.db.get_bot(&id).unwrap().conversation_id.unwrap();
    let memories = sim.studio.db.list_memories(&conversation, false).unwrap();
    assert_eq!((memories.len(), memories[0].content.as_str(), memories[0].author.as_str()), (1, "Informes en PDF", "agent"));
    supervisor::send(&sim.studio, &id, "PDF", &[]).unwrap();
    let after = settled(&sim, &id, "done").await;
    assert_eq!(after.id, task.id, "la respuesta no abre otra tarea");
    assert!(records(&log)[1]["text"].as_str().unwrap().contains("Informes en PDF"), "la memoria viaja con el turno");
    assert!(sim.studio.db.delete_bot_memory(&sim.conversation, &memories[0].id, false).is_err(), "solo desde su propio bot");
    sim.studio.db.delete_bot_memory(&conversation, &memories[0].id, false).unwrap();
}

#[tokio::test]
async fn solo_trabajan_a_la_vez_los_bots_permitidos_y_un_fallo_no_vacia_la_cola() {
    let sim = Sim::new("bot-slots");
    sim.studio.db.set_setting("bots.maxConcurrent", &json!(1)).unwrap();
    let gate = sim.marker("seguir");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}
init('s'); while (!existsSync({gate})) await sleep(50);
out({{ type: 'result', subtype: 'error', is_error: true, session_id: 's', result: 'algo raro' }});
"#, gate = json!(gate)));
    let (a, b) = (bot(&sim, only("claude")), bot(&sim, only("claude")));
    for id in [&a, &b] { supervisor::send(&sim.studio, id, "uno", &[]).unwrap(); }
    supervisor::send(&sim.studio, &a, "dos", &[]).unwrap();
    assert!(sim.studio.db.active_bot_task(&b).unwrap().is_none(), "b espera su hueco");
    assert!(commands::delete(&sim.studio, &a, true).is_err(), "no se elimina trabajando");
    std::fs::write(&gate, "").unwrap();
    let failed = sim.until("revisión de a", WAIT, |s| s.studio.db.active_bot_task(&a).unwrap().filter(|t| t.state == "review")).await;
    assert!(failed.error.unwrap().contains("algo raro"));
    sim.until("turno de b", WAIT, |s| s.studio.db.active_bot_task(&b).unwrap().filter(|t| t.state == "review")).await;
    assert_eq!(sim.studio.db.next_bot_task(&a).unwrap().unwrap().prompt, "dos", "un error no arrastra lo siguiente");
    commands::delete(&sim.studio, &a, true).unwrap();
    assert!(sim.studio.db.get_bot(&a).is_err() && !sim.dir.join("bots").join(&a).exists());
}
