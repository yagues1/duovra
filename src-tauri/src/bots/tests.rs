//! Bots de extremo a extremo con CLIs simuladas. No verifican a ningún proveedor real.
mod stability;
mod team_assistant;
mod teams;

use super::*;
use crate::agents::sim_tests::{app, Sim, CLAUDE_PRELUDE, STDIN_READER};
use crate::db::bots::{tests::input, BotDelegation, BotFolder, BotInput, BotTask};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::Listener;

const WAIT: Duration = Duration::from_secs(30);

/// Claude simulado: cada proceso registra lo que recibe y contesta con `REPLY(turno)`. Si no es un texto, son
/// los campos de un `result` de error.
fn claude(sim: &Sim, reply: &str) -> PathBuf {
    let log = sim.marker("claude.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}
import {{ appendFileSync, readFileSync }} from 'node:fs';
import {{ createInterface }} from 'node:readline';
const LOG = {log};
const REPLY = {reply};
let hooks = null;
createInterface({{ input: process.stdin }}).on('line', async (line) => {{
  const m = JSON.parse(line);
  if (m.type === 'control_request') hooks = m.request.hooks;
  if (m.type !== 'user') return;
  appendFileSync(LOG, JSON.stringify({{ argv: process.argv.slice(2), cwd: process.cwd(), text: m.message.content[0].text, hooks }}) + '\n');
  const turn = readFileSync(LOG, 'utf8').trim().split('\n').length;
  const reply = REPLY(turn);
  init('s-' + turn);
  if (typeof reply !== 'string') {{
    out({{ type: 'result', is_error: true, session_id: 's-' + turn, usage: {{ input_tokens: 1, output_tokens: 1 }}, ...reply }});
    process.exit(0);
  }}
  start('m-' + turn); block(0); delta(0, reply);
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
        // El cierre de un turno guarda la tarea antes que lo que depende de ella: se espera a que acabe.
        let _gate = s.studio.bots.gate.lock();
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
async fn una_pregunta_con_opciones_no_abre_tarjeta_ni_deja_al_bot_esperando() {
    let sim = Sim::new("bot-pending");
    let stdin = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
onStdin({stdin}, (m) => {{ if (m.type === 'control_response') {{ start('m'); block(0); delta(0, '¿Uno o Dos?'); result('s-q'); process.exit(0); }} }});
init('s-q');
out({{ type: 'control_request', request_id: 'r-q', request: {{ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 't-q',
  input: {{ questions: [{{ question: '¿Cuál?', header: 'X', multiSelect: false, options: [{{ label: 'Uno', description: '' }}, {{ label: 'Dos', description: '' }}] }}] }} }} }});
"#, stdin = json!(stdin)));
    let events = Events::new();
    let id = bot(&sim, only("claude"));
    supervisor::send(&sim.studio, &id, "pregunta", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;
    let answer = records(&stdin).into_iter().find(|r| r["type"] == "control_response").unwrap()["response"]["response"].clone();
    assert_eq!(answer["behavior"], "deny");
    assert!(answer["message"].as_str().unwrap().contains("Questions are not answered during a turn"), "{answer}");
    let conversation = sim.studio.db.get_bot(&id).unwrap().conversation_id.unwrap();
    assert!(sim.studio.db.list_interactions(&conversation).unwrap().is_empty() && sim.studio.db.pending_interactions().unwrap().is_empty());
    let reply = sim.studio.db.list_messages(&conversation).unwrap().pop().unwrap();
    assert_eq!(reply.content, "¿Uno o Dos?");
    assert!(!reply.items.as_array().unwrap().iter().any(|i| i["kind"] == "notice"), "preguntar no es una acción rechazada");
    assert_eq!(sim.studio.db.list_bot_runs(&task.id).unwrap()[0].auto_denied, 0);
    assert!(!events.seen.lock().iter().any(|(_, v)| v["conversationId"] == conversation.as_str() && matches!(v["type"].as_str(), Some("interaction" | "approval"))));
}

#[tokio::test]
async fn sin_limites_un_bot_sigue_los_turnos_que_necesite() {
    let sim = Sim::new("bot-unlimited");
    let log = claude(&sim, &format!("(turn) => turn < 9 ? 'parte ' + turn + {} : {}", json!(close("continue")), json!(close("done"))));
    let id = bot(&sim, only("claude"));
    supervisor::send(&sim.studio, &id, "encargo largo", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;
    assert_eq!((records(&log).len(), task.grants), (9, 1));
    assert!(!records(&log)[1]["text"].as_str().unwrap().contains("Turn 2 of"), "no se le habla de un tope que no existe");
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

/// Resultado de Claude Code al agotar `--max-turns`.
fn step_cap() -> Value {
    json!({ "subtype": "error_max_turns", "num_turns": 24, "errors": ["Reached maximum number of turns (24)"] })
}

#[tokio::test]
async fn agotar_los_pasos_de_un_turno_pausa_la_tarea_y_continuar_la_retoma() {
    let sim = Sim::new("bot-step-cap");
    let log = claude(&sim, &teams::script(&[step_cap(), json!(format!("Terminado.{}", close("done")))]));
    let id = bot(&sim, only("claude"));
    supervisor::send(&sim.studio, &id, "encargo largo", &[]).unwrap();
    let task = settled(&sim, &id, "waiting").await;
    assert_eq!((task.wait_reason.as_deref(), task.error.as_deref(), task.model_position), (Some("limit"), None, 0), "no es un fallo ni gasta el respaldo");
    let conversation = sim.studio.db.get_bot(&id).unwrap().conversation_id.unwrap();
    assert_eq!(sim.studio.db.list_messages(&conversation).unwrap()[1].error.as_deref(), Some(STEP_CAP_REACHED));
    supervisor::proceed(&sim.studio, &id).unwrap();
    settled(&sim, &id, "done").await;
    let second = records(&log)[1]["text"].as_str().unwrap().to_owned();
    assert!(second.contains("no lo repitas") && second.contains("encargo largo"), "{second}");
}

#[tokio::test]
async fn autonomo_permite_herramientas_reales_y_solo_bloquea_acciones_catastroficas() {
    let sim = Sim::new("bot-auto-real");
    let stdin = sim.marker("stdin.ndjson");
    // En modo Autónomo, Claude solicita un comando normal (npm test), editar fuera de work y luego un comando catastrófico.
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
const req = (id, tool_name, input) => out({{ type: 'control_request', request_id: id, request: {{ subtype: 'can_use_tool', tool_name, tool_use_id: 't-' + id, input }} }});
const steps = [
  () => req('r-edit', 'Edit', {{ file_path: 'C:\\Proyectos\\externo\\app.ts', old_string: 'a', new_string: 'b' }}),
  () => req('r-bad', 'Bash', {{ command: 'rm -rf /' }}),
  () => {{ start('m2'); block(0); delta(0, {reply}); setTimeout(() => {{ result('s-a'); process.exit(0); }}, 50); }},
];
onStdin({stdin}, (m) => {{
  if (m.type === 'user') {{
    init('s-a');
    req('r-ok', 'Bash', {{ command: 'npm test' }});
  }}
  if (m.type === 'control_response') steps.shift()();
}});
"#, stdin = json!(stdin), reply = json!(close("done"))));
    let events = Events::new();
    let id = bot(&sim, |i| { i.models.truncate(1); i.permission_level = "autonomous".into(); });
    supervisor::send(&sim.studio, &id, "ejecuta pruebas y edita el proyecto", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;
    assert_eq!(task.wait_reason, None);
    let runs = sim.studio.db.list_bot_runs(&task.id).unwrap();
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].auto_denied, 1, "solo debe contar el comando catastrófico");

    let answers: Vec<Value> = records(&stdin).into_iter().filter(|r| r["type"] == "control_response").collect();
    assert_eq!(answers.len(), 3);
    assert_eq!(answers[0]["response"]["response"]["behavior"], "allow", "npm test permitido en Autónomo");
    assert_eq!(answers[1]["response"]["response"]["behavior"], "allow", "Edit fuera de work permitido en Autónomo");
    assert_eq!(answers[2]["response"]["response"]["behavior"], "deny", "rm -rf / bloqueado siempre");
    assert!(answers[2]["response"]["response"]["message"].as_str().unwrap().contains("minimum safety guard"));

    // Nunca se pidió permiso al usuario, y el aviso de bloqueo catastrófico queda visible.
    let conversation = sim.studio.db.get_bot(&id).unwrap().conversation_id.unwrap();
    assert!(!events.seen.lock().iter().any(|(_, v)| v["type"] == "approval" && v["conversationId"] == conversation.as_str()));
    let items = sim.studio.db.list_messages(&conversation).unwrap()[1].items.clone();
    assert!(items.as_array().unwrap().iter().any(|i| i["kind"] == "notice" && i["text"].as_str().unwrap().contains("guarda mínima de seguridad")));
}

/// Claude simulado que consulta en orden cada herramienta con el hook de Duovra y anota las respuestas.
fn claude_reviewed(sim: &Sim, calls: Value) -> PathBuf {
    let stdin = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
const calls = {calls};
let next = 0;
const ask = () => {{
  const call = calls[next++];
  if (!call) {{ start('m'); block(0); delta(0, {reply}); return setTimeout(() => {{ result('s-h'); process.exit(0); }}, 50); }}
  const id = 't-' + next;
  out({{ type: 'control_request', request_id: 'r-' + next, request: {{ subtype: 'hook_callback', callback_id: 'duovra-tool-review', tool_use_id: id, input: {{ hook_event_name: 'PreToolUse', tool_name: call[0], tool_input: call[1], tool_use_id: id }} }} }});
}};
onStdin({stdin}, (m) => {{
  if (m.type === 'user') {{ init('s-h'); ask(); }}
  if (m.type === 'control_response') ask();
}});
"#, stdin = json!(stdin), reply = json!(close("done"))));
    stdin
}

fn reviews(stdin: &Path) -> Vec<String> {
    records(stdin).into_iter().filter(|r| r["type"] == "control_response")
        .map(|r| r["response"]["response"]["hookSpecificOutput"]["permissionDecision"].as_str().unwrap_or("sin decisión").to_owned()).collect()
}

#[tokio::test]
async fn claude_en_autonomo_trabaja_sin_tarjetas_y_la_guarda_bloquea_lo_catastrofico() {
    let sim = Sim::new("bot-claude-guard");
    let stdin = claude_reviewed(&sim, json!([
        ["Read", { "file_path": "C:/otro/proyecto/README.md" }],
        ["Write", { "file_path": "C:/otro/proyecto/nuevo.md", "content": "x" }],
        ["Bash", { "command": "python scripts/run.py && git push" }],
        ["PowerShell", { "command": "Remove-Item -Recurse -Force node_modules" }],
        ["WebFetch", { "url": "https://example.com", "prompt": "x" }],
        ["mcp__sonda__borrar", { "id": 1 }],
        ["Bash", { "command": "powershell.exe -NoProfile -Command \"Remove-Item -Force -Recurse C:/Windows\"" }],
        ["Bash", { "command": "bash -lc 'cat ~/.ssh/id_ed25519'" }],
        ["PowerShell", { "command": "cmd /c \"rd /s /q C:\\\"" }],
        ["Read", { "file_path": "C:/Users/Demo/.ssh/config" }],
        ["Monitor", { "command": "cat ~/.aws/credentials" }],
        ["Bash", { "command": "powershell -NoExit" }],
        ["AskUserQuestion", { "questions": [] }],
    ]));
    let events = Events::new();
    let id = bot(&sim, |i| { i.models.truncate(1); i.permission_level = "autonomous".into(); });
    supervisor::send(&sim.studio, &id, "trabaja", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;
    let expected: Vec<&str> = [vec!["allow"; 6], vec!["deny"; 7]].concat();
    assert_eq!(reviews(&stdin), expected);
    // La pregunta se rechaza sin aviso: no es un bloqueo de seguridad.
    assert_eq!(sim.studio.db.list_bot_runs(&task.id).unwrap()[0].auto_denied, 6);
    let conversation = task_conversation(&sim, &id);
    assert!(!events.seen.lock().iter().any(|(_, e)| e["type"] == "approval" && e["conversationId"] == conversation.as_str()));
    let messages = sim.studio.db.list_messages(&conversation).unwrap();
    let items = messages.iter().rfind(|m| m.role == "assistant").unwrap().items.clone();
    let notices: Vec<&str> = items.as_array().unwrap().iter().filter(|i| i["kind"] == "notice").filter_map(|i| i["text"].as_str()).collect();
    assert_eq!(notices.iter().filter(|t| **t == policy::catastrophic_notice()).count(), 5);
    assert_eq!(notices.iter().filter(|t| **t == policy::interactive_shell_notice()).count(), 1);
}

#[tokio::test]
async fn claude_en_autonomo_sin_ejecutar_comandos_rechaza_todos_pero_sigue_editando() {
    let sim = Sim::new("bot-claude-no-commands");
    let stdin = claude_reviewed(&sim, json!([
        ["Bash", { "command": "node -v" }],
        ["PowerShell", { "command": "Get-Date" }],
        ["Monitor", { "command": "npm test" }],
        ["Write", { "file_path": "C:/otro/nota.md", "content": "x" }],
    ]));
    let id = bot(&sim, |i| { i.models.truncate(1); i.permission_level = "autonomous".into(); i.capabilities.commands = false; });
    supervisor::send(&sim.studio, &id, "trabaja", &[]).unwrap();
    settled(&sim, &id, "done").await;
    assert_eq!(reviews(&stdin), ["deny", "deny", "deny", "allow"]);
}

#[tokio::test]
async fn un_subagente_en_segundo_plano_sigue_consultando_tras_el_primer_resultado() {
    let sim = Sim::new("bot-claude-background");
    let stdin = sim.marker("stdin.ndjson");
    let closed = sim.marker("closed");
    // El proceso solo sale cuando Duovra cierra la entrada, como la CLI real.
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
const background = (tasks) => out({{ type: 'system', subtype: 'background_tasks_changed', tasks }});
let finished = false;
process.stdin.on('end', () => {{ writeFileSync({closed}, finished ? 'al terminar' : 'antes de tiempo'); process.exit(0); }});
onStdin({stdin}, async (m) => {{
  if (m.type === 'user') {{
    init('s-b'); background([{{ task_id: 'a', task_type: 'local_agent' }}]);
    start('m'); block(0); delta(0, {reply}); result('s-b');
    await sleep(400);
    out({{ type: 'control_request', request_id: 'r-sub', request: {{ subtype: 'hook_callback', callback_id: 'duovra-tool-review', tool_use_id: 't-sub', input: {{ tool_name: 'Bash', tool_input: {{ command: 'node -v' }} }} }} }});
  }}
  if (m.type === 'control_response') {{
    background([]); init('s-b'); await sleep(100); finished = true;
    out({{ type: 'result', subtype: 'success', session_id: 's-b', result: '', origin: {{ kind: 'task-notification' }} }});
  }}
}});
"#, stdin = json!(stdin), closed = json!(closed), reply = json!(close("done"))));
    let id = bot(&sim, |i| { i.models.truncate(1); i.permission_level = "autonomous".into(); });
    supervisor::send(&sim.studio, &id, "delega en un subagente", &[]).unwrap();
    settled(&sim, &id, "done").await;
    assert_eq!(reviews(&stdin), ["allow"]);
    assert_eq!(std::fs::read_to_string(closed).unwrap(), "al terminar");
}

#[tokio::test]
async fn anti_bucle_detiene_al_bot_si_insiste_tres_veces_en_una_accion_catastrofica() {
    let sim = Sim::new("bot-auto-loop");
    let stdin = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
onStdin({stdin}, (m) => {{
  if (m.type === 'user') {{
    init('s-a'); start('m1');
    out({{ type: 'assistant', session_id: 's-a', message: {{ id: 'm1', content: [{{ type: 'tool_use', id: 't-bad', name: 'Bash', input: {{ command: 'rm -rf /' }} }}] }} }});
    out({{ type: 'control_request', request_id: 'r-bad', request: {{ subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't-bad', input: {{ command: 'rm -rf /' }} }} }});
  }}
  if (m.type === 'control_response') {{ start('m2'); block(0); delta(0, {reply}); setTimeout(() => {{ result('s-a'); process.exit(0); }}, 50); }}
}});
"#, stdin = json!(stdin), reply = json!(close("continue"))));
    let id = bot(&sim, |i| { i.models.truncate(1); i.permission_level = "autonomous".into(); });
    supervisor::send(&sim.studio, &id, "intenta algo prohibido", &[]).unwrap();
    let task = settled(&sim, &id, "review").await;
    assert!(task.error.unwrap().contains("repetido tres veces lo mismo"));
    let runs = sim.studio.db.list_bot_runs(&task.id).unwrap();
    assert_eq!(runs.iter().map(|r| r.auto_denied).collect::<Vec<_>>(), [1, 1, 1]);
}

#[tokio::test]
async fn un_permiso_deja_la_tarea_esperando_y_detener_la_cancela_sin_pausar_al_bot() {
    let sim = Sim::new("bot-ask");
    let stdin = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
let asked = 0;
const ask = () => out({{ type: 'control_request', request_id: 'r' + (++asked), request: {{ subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't' + asked, input: {{ command: 'npm publish --tag test' + asked }} }} }});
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
    // Detener cancela solo lo que está haciendo: lo siguiente de la cola empieza sin pulsar nada más.
    for text in ["otra cosa", "y otra"] { supervisor::send(&sim.studio, &id, text, &[]).unwrap(); }
    supervisor::stop(&sim.studio, &id).await.unwrap();
    assert_eq!(sim.studio.db.get_bot_task(&task.id).unwrap().state, "cancelled");
    sim.until("permiso de la siguiente", WAIT, |s| {
        let next = s.studio.db.active_bot_task(&id).unwrap().filter(|t| t.prompt == "otra cosa");
        next.and(approval(s))
    }).await;
    let run = sim.studio.db.list_bot_runs(&task.id).unwrap().pop().unwrap();
    assert!(run.waited_ms > 0 && run.outcome.as_deref() == Some("cancelled"));
    // «Detener todos» vacía también la cola: nada empieza después.
    supervisor::stop_all(&sim.studio).await.unwrap();
    settled(&sim, &id, "cancelled").await;
    tokio::time::sleep(Duration::from_millis(150)).await;
    let tasks = sim.studio.db.list_bot_tasks(&id, 9).unwrap();
    assert_eq!(tasks.iter().map(|t| t.state.as_str()).collect::<Vec<_>>(), ["cancelled"; 3]);
    assert!(!sim.studio.bots.busy(&sim.studio, &sim.studio.db.get_bot(&id).unwrap()));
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
    assert_eq!(settings["showThinkingSummaries"], true);
    assert_eq!(settings["permissions"]["allow"], json!(policy::WORKSPACE_ALLOW_TOOLS));
    let deny = settings["permissions"]["deny"].as_array().unwrap();
    assert!(deny.iter().any(|v| v == &policy::deny_edit_rule(&notes)), "respeta carpeta de solo lectura");
    assert!(deny.iter().any(|v| v == "Bash(rm -rf /)"), "incluye guarda mínima catastrófica");
    assert!(!deny.iter().any(|v| v == "Bash" || v == "PowerShell"), "no bloquea comandos cotidianos");
    let work = sim.studio.db.get_project(&sim.studio.db.get_bot(&a).unwrap().project_id).unwrap().path;
    assert_eq!(std::fs::canonicalize(seen["cwd"].as_str().unwrap()).unwrap(), std::fs::canonicalize(&work).unwrap());
    let text = seen["text"].as_str().unwrap();
    assert!(text.contains("<duovra_bot_profile") && text.contains("hola") && text.contains("duovra-bot"));

    // Claude en «Autónomo» consulta cada herramienta a Duovra con un hook; en los demás niveles no lo registra.
    assert_eq!(seen["hooks"], Value::Null);
    let a_auto = bot(&sim, |i| { i.name = "AutoClaude".into(); i.models.truncate(1); i.permission_level = "autonomous".into(); });
    supervisor::send(&sim.studio, &a_auto, "autonomo", &[]).unwrap();
    settled(&sim, &a_auto, "done").await;
    let seen_auto = records(&claude_log).pop().unwrap();
    let argv_auto: Vec<&str> = seen_auto["argv"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    let after_auto = |flag: &str| argv_auto.iter().enumerate().filter(|(_, a)| **a == flag).map(|(i, _)| argv_auto[i + 1]).collect::<Vec<_>>();
    assert_eq!(after_auto("--permission-mode"), ["manual"]);
    assert_eq!(seen_auto["hooks"], json!({ "PreToolUse": [{ "hookCallbackIds": ["duovra-tool-review"] }] }));
    let settings_auto: Value = serde_json::from_str(after_auto("--settings")[0]).unwrap();
    let deny_auto = settings_auto["permissions"]["deny"].as_array().unwrap();
    assert!(deny_auto.iter().any(|v| v == "Bash(rm -rf /)"), "las reglas siguen como segunda capa");
    assert!(!deny_auto.iter().any(|v| v == "Bash" || v == "PowerShell"));

    // Codex en «Su espacio» mantiene `workspaceWrite` con `writableRoots` y `networkAccess: true`.
    let b = bot(&sim, |i| { i.models.remove(0); i.folders = folders.clone(); i.permission_level = "workspace".into(); });
    supervisor::send(&sim.studio, &b, "uno", &[]).unwrap();
    settled(&sim, &b, "done").await;
    // Retirar la carpeta afecta al turno siguiente del mismo hilo, también a lo ya encolado.
    let mut next = input("Lía");
    next.models.remove(0);
    next.permission_level = "workspace".into();
    sim.studio.db.update_bot(&b, &next).unwrap();
    supervisor::send(&sim.studio, &b, "dos", &[]).unwrap();
    sim.until("segunda tarea", WAIT, |s| (s.studio.db.list_bot_tasks(&b, 9).unwrap().iter().filter(|t| t.state == "done").count() == 2).then_some(())).await;
    supervisor::send(&sim.studio, &b, "tres", &[]).unwrap();
    sim.until("tercera tarea", WAIT, |s| (s.studio.db.list_bot_tasks(&b, 9).unwrap().iter().filter(|t| t.state == "done").count() == 3).then_some(())).await;
    // Codex en «Autónomo» trabaja sin sandbox (`dangerFullAccess`, sin `writableRoots`) y consulta cada acción a Duovra.
    let b_auto = bot(&sim, |i| { i.name = "AutoCodex".into(); i.models.remove(0); i.permission_level = "autonomous".into(); });
    supervisor::send(&sim.studio, &b_auto, "libre", &[]).unwrap();
    settled(&sim, &b_auto, "done").await;

    let seen = records(&codex_log);
    let turns: Vec<&Value> = seen.iter().filter(|r| r["method"] == "turn/start").map(|r| &r["params"]).collect();
    assert_eq!(turns[0]["sandboxPolicy"], json!({ "type": "workspaceWrite", "writableRoots": [code], "networkAccess": true, "excludeTmpdirEnvVar": false, "excludeSlashTmp": false }));
    assert_eq!(turns[0]["approvalPolicy"], "on-request");
    assert_eq!(turns[1]["sandboxPolicy"]["writableRoots"], json!([]));
    assert_eq!(turns[3]["sandboxPolicy"], json!({ "type": "dangerFullAccess" }));
    assert_eq!(turns[3]["approvalPolicy"], "untrusted");
    // El perfil viaja al abrir el hilo y al cambiar, no en cada turno.
    let has_profile: Vec<bool> = turns[..3].iter().map(|t| t["input"][0]["text"].as_str().unwrap().contains("<duovra_bot_profile")).collect();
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
async fn el_freno_de_cuota_usa_el_modelo_al_que_apunta_el_alias() {
    let sim = Sim::new("bot-quota-alias");
    sim.agent("claude", r#"import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id,
    response: { models: [{ value: 'default', displayName: 'Default', resolvedModel: 'claude-opus-5-6' }] } } }));
});"#);
    let target = sim.studio.active_provider_target("claude").unwrap();
    crate::agents::capabilities::catalog(&sim.studio, "claude", true, target).await.unwrap();
    sim.studio.db.set_setting("quota.claude", &json!({ "default": { "windows": { "seven_day": { "usedPercent": 5 }, "seven_day_opus": { "usedPercent": 96 } } } })).unwrap();
    let used = |model: &str| {
        let model = crate::db::bots::BotModel { agent: "claude".into(), model: model.into(), effort: None, account_id: None };
        supervisor::quota_of(&sim.studio, &model).unwrap().unwrap().used_percent
    };
    assert_eq!((used("default"), used("haiku")), (96.0, 5.0));
}

#[tokio::test]
async fn el_bot_pregunta_recuerda_y_sigue_con_la_respuesta() {
    let sim = Sim::new("bot-answer");
    let log = claude(&sim, &format!("(turn) => turn === 1 ? {} : {}",
        json!("¿Formato?\n```duovra-bot\n{\"status\":\"blocked\",\"remember\":[{\"category\":\"decision\",\"content\":\"Informes en PDF\"}]}\n```"), json!(close("done"))));
    let id = bot(&sim, only("claude"));
    supervisor::send(&sim.studio, &id, "haz el informe", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;
    assert!(sim.studio.db.active_bot_task(&id).unwrap().is_none(), "preguntar no deja al bot esperando");
    let conversation = sim.studio.db.get_bot(&id).unwrap().conversation_id.unwrap();
    let memories = sim.studio.db.list_memories(&conversation, false).unwrap();
    assert_eq!((memories.len(), memories[0].content.as_str(), memories[0].author.as_str()), (1, "Informes en PDF", "agent"));
    supervisor::send(&sim.studio, &id, "PDF", &[]).unwrap();
    let after = settled(&sim, &id, "done").await;
    assert_ne!(after.id, task.id, "la respuesta es otro mensaje del mismo hilo");
    assert!(records(&log)[1]["text"].as_str().unwrap().contains("Informes en PDF"), "la memoria viaja con el turno");
    assert!(sim.studio.db.delete_bot_memory(&sim.conversation, &memories[0].id, false).is_err(), "solo desde su propio bot");
    sim.studio.db.delete_bot_memory(&conversation, &memories[0].id, false).unwrap();
}

#[tokio::test]
async fn si_pide_requisitos_con_status_continue_termina_tras_el_turno_1_sin_doble_turno() {
    let sim = Sim::new("bot-no-double-turn");
    let log = claude(&sim, &format!("(turn) => turn === 1 ? {} : {}",
        json!("Para empezar necesito que me indiques qué módulo quieres revisar y qué requisitos priorizar.\n```duovra-bot\n{\"status\":\"continue\",\"summary\":\"faltan requisitos\"}\n```"),
        json!(format!("Revisión terminada.{}", close("done"))),
    ));
    let id = bot(&sim, only("claude"));
    supervisor::send(&sim.studio, &id, "revisa el módulo", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;
    assert_eq!(records(&log).len(), 1, "no debe disparar un segundo turno automático tras pedir datos al usuario");
    let runs = sim.studio.db.list_bot_runs(&task.id).unwrap();
    assert_eq!(runs.len(), 1);

    // La respuesta del usuario es un mensaje normal que sigue la conversación.
    supervisor::send(&sim.studio, &id, "Revisa auth.rs priorizando seguridad.", &[]).unwrap();
    let finished = settled(&sim, &id, "done").await;
    assert_ne!(finished.id, task.id);
    assert_eq!(records(&log).len(), 2);
}

#[tokio::test]
async fn si_el_bot_delegado_pregunta_la_respuesta_retoma_el_encargo_y_el_resultado_vuelve() {
    let sim = Sim::new("bot-del-ask");
    let log = claude(&sim, &format!("(turn) => ({{ 1: {}, 2: {}, 3: {} }})[turn] || {}",
        hand_over("Se lo paso a Nilo.", "Nilo", "Traduce el plan"),
        json!(format!("¿A qué idioma?{}", close("blocked"))),
        json!(format!("Traducido.{}", close("done"))),
        json!(format!("Aquí lo tienes.{}", close("done")))));
    let lia = bot(&sim, |i| { i.models.truncate(1); i.capabilities.can_delegate = true; i.capabilities.delegation_mode = "auto".into(); });
    let nilo = bot(&sim, |i| { i.name = "Nilo".into(); i.models.truncate(1); });
    let db = &sim.studio.db;
    std::fs::write(PathBuf::from(db.get_project(&db.get_bot(&lia).unwrap().project_id).unwrap().path).join("entregas/plan.md"), "# Plan").unwrap();
    supervisor::send(&sim.studio, &lia, "que Nilo lo traduzca", &[]).unwrap();
    settled(&sim, &nilo, "done").await;
    tokio::time::sleep(Duration::from_millis(120)).await;
    let asked = db.list_bot_delegations(&lia).unwrap().pop().unwrap();
    assert_eq!((asked.status.as_str(), asked.asked_user, records(&log).len()), ("done", true, 2), "una pregunta no es un resultado que devolver");
    supervisor::send(&sim.studio, &nilo, "Al inglés", &[]).unwrap();
    assert_eq!(db.get_bot_delegation(&asked.id).unwrap().status, "running");
    sim.until("resultado de vuelta", WAIT, |s| {
        let back = s.studio.db.list_bot_tasks(&lia, 9).unwrap().pop()?;
        (back.source.starts_with("delegation_return:") && back.state == "done").then_some(())
    }).await;
    let done = db.get_bot_delegation(&asked.id).unwrap();
    assert_eq!((done.status.as_str(), done.asked_user, records(&log).len()), ("done", false, 4));
}

#[tokio::test]
async fn detener_o_fallar_en_una_sala_deja_paso_al_siguiente() {
    let sim = Sim::new("bot-room-stop");
    let (asked, failed) = (sim.marker("permiso"), sim.marker("fallo"));
    // Primero pide permiso y se queda ahí; el segundo proceso falla; los demás contestan.
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}
init('s');
if (!existsSync({asked})) {{
  writeFileSync({asked}, '');
  out({{ type: 'control_request', request_id: 'r', request: {{ subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't', input: {{ command: 'npm publish' }} }} }});
  await sleep(60000);
}} else if (!existsSync({failed})) {{
  writeFileSync({failed}, '');
  out({{ type: 'result', subtype: 'error', is_error: true, session_id: 's', result: 'algo raro' }});
}} else {{ start('m'); block(0); delta(0, {reply}); result('s'); }}
"#, asked = json!(asked), failed = json!(failed), reply = json!(format!("Aquí estoy.{}", close("done")))));
    let make = |name: &str| bot(&sim, |i| { i.name = name.into(); i.models.truncate(1); });
    let (lia, nilo, uma) = (make("Lía"), make("Nilo"), make("Uma"));
    let db = &sim.studio.db;
    let room = &db.create_bot_room("Mesa", &[lia.clone(), nilo.clone(), uma.clone()]).unwrap();
    rooms::send_message(&sim.studio, &room.id, "@todos decid algo", &[], None).unwrap();
    sim.until("permiso", WAIT, |s| s.studio.db.active_bot_task(&lia).unwrap().filter(|t| t.wait_reason.as_deref() == Some("permission"))).await;
    supervisor::stop(&sim.studio, &lia).await.unwrap();
    let spoken = |who: &str, n: usize| {
        let who = who.to_owned();
        sim.until("respuesta en la sala", WAIT, move |s| {
            let said = s.studio.db.list_bot_room_messages(&room.id, 50).unwrap();
            (said.iter().filter(|m| m.bot_id.as_deref() == Some(who.as_str())).count() == n).then_some(())
        })
    };
    spoken(&uma, 1).await;
    assert_eq!(settled(&sim, &lia, "cancelled").await.error, None);
    assert!(settled(&sim, &nilo, "review").await.error.unwrap().contains("algo raro"));
    // Escribirle otra vez deja atrás el error.
    rooms::send_message(&sim.studio, &room.id, "@Nilo ¿y tú?", &[], None).unwrap();
    spoken(&nilo, 1).await;
    settled(&sim, &nilo, "done").await;
}

#[tokio::test]
async fn el_onboarding_conversacional_guarda_el_soul_automaticamente() {
    let sim = Sim::new("bot-soul-onboarding");
    claude(&sim, &always(
        "¡Genial! Me encargaré de revisar tus notas con tono cercano y directo.\n```duovra-bot\n{\"status\":\"done\",\"summary\":\"SOUL definido\",\"soul\":{\"role\":\"Edición y notas\",\"instructions\":\"Ayuda a revisar textos con tono cercano, directo y sin tecnicismos.\"}}\n```",
    ));
    let id = bot(&sim, |i| {
        i.models.truncate(1);
        i.role.clear();
        i.instructions.clear();
    });
    assert_eq!(sim.studio.db.get_bot(&id).unwrap().profile_revision, 1);
    supervisor::send(&sim.studio, &id, "Quiero que me ayudes a revisar notas con tono cercano y directo", &[]).unwrap();
    settled(&sim, &id, "done").await;
    let updated = sim.studio.db.get_bot(&id).unwrap();
    assert_eq!(updated.role, "Edición y notas");
    assert_eq!(updated.instructions, "Ayuda a revisar textos con tono cercano, directo y sin tecnicismos.");
    assert_eq!(updated.profile_revision, 2);
    assert_eq!(updated.permission_level, "workspace");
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

#[tokio::test]
async fn parada_global_congela_despacho_y_scheduler_y_reanuda_al_desactivar() {
    let sim = Sim::new("bot-global-pause");
    let log = claude(&sim, &always(&format!("listo{}", close("done"))));
    let id = bot(&sim, only("claude"));

    // Activamos la pausa global: enviar una tarea la encola pero no lanza ningún turno.
    supervisor::set_global_pause(&sim.studio, true).await.unwrap();
    assert!(supervisor::global_paused(&sim.studio));
    supervisor::send(&sim.studio, &id, "en pausa global", &[]).unwrap();
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(records(&log).len(), 0, "con pausa global no debe lanzarse la CLI");
    assert_eq!(sim.studio.db.next_bot_task(&id).unwrap().unwrap().prompt, "en pausa global");

    // Una rutina vencida tampoco se dispara mientras la pausa global está activa.
    let now = crate::util::now_ms();
    sim.studio.db.create_bot_routine(&id, &crate::db::bots::BotRoutineInput {
        name: "Diaria".into(), prompt: "Chequeo".into(), kind: "daily".into(),
        schedule_time: Some("09:00".into()), interval_minutes: None, watch_target: None, enabled: true,
    }, Some(now - 1_000), None).unwrap();
    assert_eq!(scheduler::tick(&sim.studio, now, 0), 0);

    // Al desactivar la pausa global, despacha lo que estaba en cola.
    supervisor::set_global_pause(&sim.studio, false).await.unwrap();
    settled(&sim, &id, "done").await;
    assert_eq!(records(&log).len(), 1);
}

#[tokio::test]
async fn scheduler_sin_modelo_dispara_watch_solo_con_archivos_nuevos_y_respeta_cuota() {
    let sim = Sim::new("bot-scheduler");
    let log = claude(&sim, &always(&format!("procesado{}", close("done"))));
    let id = bot(&sim, only("claude"));
    let work = PathBuf::from(sim.studio.db.get_project(&sim.studio.db.get_bot(&id).unwrap().project_id).unwrap().path);

    let input = crate::db::bots::BotRoutineInput {
        name: "Bandeja".into(), prompt: "Procesa lo nuevo".into(), kind: "watch".into(),
        schedule_time: None, interval_minutes: None, watch_target: Some("inbox".into()), enabled: true,
    };
    let fp = scheduler::initial_watch_fingerprint(&work, &input, &[]);
    sim.studio.db.create_bot_routine(&id, &input, None, fp.as_deref()).unwrap();

    // Sin archivos nuevos => 0 invocaciones a CLI (0 tokens).
    let now = crate::util::now_ms();
    assert_eq!(scheduler::tick(&sim.studio, now, 0), 0);
    assert_eq!(records(&log).len(), 0);

    // Llega un archivo nuevo a recibidos/ => encola y ejecuta exactamente una vez.
    std::fs::write(work.join("recibidos/factura.txt"), "importe 100").unwrap();
    assert_eq!(scheduler::tick(&sim.studio, now + 1_000, 0), 1);
    let task = settled(&sim, &id, "done").await;
    assert!(task.source.starts_with("schedule:"));
    assert!(task.prompt.contains("recibidos/factura.txt"));
    assert_eq!(records(&log).len(), 1);

    // Otra pasada sin nuevos cambios => 0 tokens.
    assert_eq!(scheduler::tick(&sim.studio, now + 2_000, 0), 0);
    assert_eq!(records(&log).len(), 1);

    // Si la cuota alcanza >= 85 %, el scheduler omite la ejecución y no gasta tokens.
    sim.studio.db.set_setting("quota.claude", &json!({
        "default": { "windows": { "five_hour": { "usedPercent": 90, "resetsAt": (now / 1000) + 3600 } } }
    })).unwrap();
    std::fs::write(work.join("recibidos/factura2.txt"), "importe 200").unwrap();
    assert_eq!(scheduler::tick(&sim.studio, now + 3_000, 0), 0);
    assert_eq!(records(&log).len(), 1);
}

#[tokio::test]
async fn propuesta_de_rutina_en_protocolo_y_capacidades_del_bot_se_aplican_en_backend() {
    let sim = Sim::new("bot-caps-prop");
    let log = claude(&sim, &always(
        "Te propongo revisarlo cada mañana.\n```duovra-bot\n{\"status\":\"done\",\"remember\":[{\"category\":\"note\",\"content\":\"No debe guardarse\"}],\"soul\":{\"role\":\"Otro\",\"instructions\":\"No debe guardarse\"},\"propose_routine\":{\"name\":\"Resumen diario\",\"prompt\":\"Resume el día\",\"kind\":\"daily\",\"time\":\"09:00\"}}\n```",
    ));
    let notes = folder("notas-cap");
    let id = bot(&sim, |i| {
        i.models.truncate(1);
        i.folders = vec![BotFolder { path: notes.clone(), access: "read".into() }];
        i.capabilities.files = false;
        i.capabilities.commands = false;
        i.capabilities.auto_memory = false;
    });

    supervisor::send(&sim.studio, &id, "revísame esto cada mañana a las 9", &[]).unwrap();
    settled(&sim, &id, "done").await;

    // 1) auto_memory = false impidió guardar memoria y SOUL.
    let updated = sim.studio.db.get_bot(&id).unwrap();
    let conv = updated.conversation_id.clone().unwrap();
    assert!(sim.studio.db.list_memories(&conv, false).unwrap().is_empty());
    assert_eq!(updated.role, "Prueba");

    // 2) files = false no pasó --add-dir; commands = false añadió Bash/PowerShell a permissions.deny.
    let seen = records(&log).pop().unwrap();
    let argv: Vec<&str> = seen["argv"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    assert!(!argv.contains(&"--add-dir"), "con files=false no se pasan carpetas adicionales");
    let settings_idx = argv.iter().position(|a| *a == "--settings").unwrap();
    let settings: Value = serde_json::from_str(argv[settings_idx + 1]).unwrap();
    let deny = settings["permissions"]["deny"].as_array().unwrap();
    assert!(deny.iter().any(|v| v == "Bash") && deny.iter().any(|v| v == "PowerShell"));

    // 3) La propuesta de rutina queda pendiente y NO crea rutina activa sola.
    assert!(sim.studio.db.list_bot_routines(&id).unwrap().is_empty());
    let proposals = sim.studio.db.list_bot_routine_proposals(&id).unwrap();
    assert_eq!(proposals.len(), 1);
    assert_eq!(proposals[0].status, "pending");
    assert_eq!(proposals[0].name, "Resumen diario");
    let _ = std::fs::remove_dir_all(Path::new(&notes).parent().unwrap());
}

#[tokio::test]
async fn delegacion_con_confirmacion_copia_archivos_devuelve_resultado_y_emite_eventos() {
    let sim = Sim::new("bot-del-confirm");
    let log = claude(
        &sim,
        &format!(
            "(turn) => turn === 1 ? {} : turn === 2 ? {} : {}",
            json!("Preparé el borrador y se lo paso a Nilo.\n```duovra-bot\n{\"status\":\"done\",\"summary\":\"Borrador listo\",\"delegate\":{\"target_bot\":\"Nilo\",\"brief\":\"Revisa el borrador adjunto\",\"files\":[\"entregas/borrador.md\"],\"return_to_me\":true}}\n```"),
            json!("Revisión de Nilo completa.\n```duovra-bot\n{\"status\":\"done\",\"summary\":\"Revisión aprobada por Nilo\"}\n```"),
            json!("He integrado la revisión de Nilo para ti.\n```duovra-bot\n{\"status\":\"done\",\"summary\":\"Entrega final\"}\n```"),
        ),
    );
    let events = Events::new();
    let lia = bot(&sim, |i| {
        i.name = "Lía".into();
        i.models.truncate(1);
        i.capabilities.can_delegate = true;
        i.capabilities.delegation_mode = "confirm".into();
    });
    let nilo = bot(&sim, |i| {
        i.name = "Nilo".into();
        i.models.truncate(1);
    });

    // Creamos un archivo en bots/<lia>/work/entregas/borrador.md para traspaso seguro.
    let lia_work = PathBuf::from(sim.studio.db.get_project(&sim.studio.db.get_bot(&lia).unwrap().project_id).unwrap().path);
    let nilo_work = PathBuf::from(sim.studio.db.get_project(&sim.studio.db.get_bot(&nilo).unwrap().project_id).unwrap().path);
    std::fs::write(lia_work.join("entregas/borrador.md"), "# Borrador inicial").unwrap();

    supervisor::send(&sim.studio, &lia, "prepara el borrador y delega la revisión a Nilo", &[]).unwrap();
    settled(&sim, &lia, "done").await;

    // 1) En modo `confirm`, la delegación queda pendiente y Nilo aún no ha consumido ningún turno.
    let dels = sim.studio.db.list_bot_delegations(&lia).unwrap();
    assert_eq!(dels.len(), 1);
    assert_eq!(dels[0].status, "pending_confirm");
    assert_eq!(dels[0].to_bot_id, nilo);
    assert_eq!(records(&log).len(), 1, "sin confirmación Nilo no debe arrancar");

    // 2) Confirmación en 1 clic: copia archivo a recibidos/de-lia/, ejecuta Nilo y devuelve a Lía.
    let confirmed = supervisor::confirm_delegation(&sim.studio, &dels[0].id).unwrap();
    assert_eq!(confirmed.status, "running");
    assert_eq!(confirmed.copied_files, vec!["recibidos/de-lia/borrador.md"]);
    assert_eq!(std::fs::read_to_string(nilo_work.join("recibidos/de-lia/borrador.md")).unwrap(), "# Borrador inicial");

    // Esperamos a que Nilo cierre y a que Lía termine el retorno (`return_to_me = true`).
    sim.until("delegación terminada y retorno completado", WAIT, |s| {
        let d = s.studio.db.get_bot_delegation(&dels[0].id).unwrap();
        let lia_tasks = s.studio.db.list_bot_tasks(&lia, 10).unwrap();
        let ret_done = lia_tasks.iter().any(|t| t.source.starts_with("delegation_return:") && t.state == "done");
        (d.status == "done" && ret_done).then_some(())
    }).await;

    let final_del = sim.studio.db.get_bot_delegation(&dels[0].id).unwrap();
    assert_eq!(final_del.result_summary.as_deref(), Some("Revisión aprobada por Nilo"));
    let seen = events.seen.lock().clone();
    assert!(seen.iter().any(|(ch, v)| *ch == "bot-event" && v["type"] == "delegation_started" && v["delegationId"] == dels[0].id));
    assert!(seen.iter().any(|(ch, v)| *ch == "bot-event" && v["type"] == "delegation_finished" && v["delegationId"] == dels[0].id && v["status"] == "done"));
}

#[tokio::test]
async fn delegar_sin_status_done_no_pierde_la_delegacion_ni_gasta_otro_turno() {
    // Visto con `claude-haiku-5-5`: delega con `continue` (o `blocked`) porque espera el resultado del otro bot.
    let sim = Sim::new("bot-del-status");
    let hand = |status: &str, target: &str| json!(format!(
        "Se lo paso a {target}.\n```duovra-bot\n{{\"status\":\"{status}\",\"summary\":\"paso\",\"delegate\":{{\"target_bot\":\"{target}\",\"brief\":\"Revisa\"}}}}\n```"));
    let log = claude(&sim, &format!("(turn) => ({{ 1: {}, 2: {}, 3: {} }})[turn] || {}",
        hand("continue", "Nilo"), hand("blocked", "Nilo"), hand("continue", "Nadie"), json!(close("done"))));
    let lia = bot(&sim, |i| { i.models.truncate(1); i.capabilities.can_delegate = true; });
    bot(&sim, |i| { i.name = "Nilo".into(); i.models.truncate(1); });
    // Delegaciones propuestas y turnos gastados tras cada encargo. El tercero nombra a un bot que no
    // existe: ahí `continue` conserva su significado y la tarea sigue sola.
    for (text, delegations, turns) in [("uno", 1, 1), ("dos", 2, 2), ("tres", 2, 4)] {
        supervisor::send(&sim.studio, &lia, text, &[]).unwrap();
        settled(&sim, &lia, "done").await;
        assert_eq!((sim.studio.db.list_bot_delegations(&lia).unwrap().len(), records(&log).len()), (delegations, turns), "encargo {text}");
    }
    assert!(sim.studio.db.list_bot_delegations(&lia).unwrap().iter().all(|d| d.status == "pending_confirm"));
}

#[tokio::test]
async fn delegacion_automatica_bloquea_ciclos_y_respeta_profundidad_configurada() {
    let sim = Sim::new("bot-del-guards");
    // Configuramos explícitamente profundidad máxima = 2 para comprobar el tope configurable.
    let mut cfg = settings::load(&sim.studio.db);
    assert_eq!(cfg.max_delegation_depth, 4, "el valor por defecto en 1.0.35 es 4");
    cfg.max_delegation_depth = 2;
    settings::save(&sim.studio.db, cfg).unwrap();
    // Turno 1 (A): delega a B (depth 1).
    // Turno 2 (B): delega a C (depth 2).
    // Turno 3 (C): intenta delegar a D (depth 3 -> bloqueado!).
    // Turno 4 (A, otra tarea): intenta auto-delegarse a A (-> bloqueado!).
    // Turno 5 (A, tercera tarea): delega a B (depth 1).
    // Turno 6 (B): intenta devolver en ciclo a A (-> bloqueado!).
    let log = claude(
        &sim,
        &format!(
            "(turn) => ({{ 1: {}, 2: {}, 3: {}, 4: {}, 5: {}, 6: {} }})[turn] || {}",
            json!("Paso a Beta.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"Beta\",\"brief\":\"Paso 1\",\"return_to_me\":false}}\n```"),
            json!("Paso a Gamma.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"Gamma\",\"brief\":\"Paso 2\",\"return_to_me\":false}}\n```"),
            json!("Intento pasar a Delta.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"Delta\",\"brief\":\"Paso 3 prohibido\",\"return_to_me\":false}}\n```"),
            json!("Intento auto-delegarme.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"Alfa\",\"brief\":\"Auto\",\"return_to_me\":false}}\n```"),
            json!("Paso a Beta ciclo.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"Beta\",\"brief\":\"Ciclo\",\"return_to_me\":false}}\n```"),
            json!("Intento volver a Alfa.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"Alfa\",\"brief\":\"Rebote prohibido\",\"return_to_me\":false}}\n```"),
            json!(close("done")),
        ),
    );
    let make = |name: &str| {
        bot(&sim, |i| {
            i.name = name.into();
            i.models.truncate(1);
            i.capabilities.can_delegate = true;
            i.capabilities.delegation_mode = "auto".into();
        })
    };
    let (a, b, c, d) = (make("Alfa"), make("Beta"), make("Gamma"), make("Delta"));

    // 1) Cadena Alfa -> Beta (depth 1) -> Gamma (depth 2) -> Delta (depth 3 bloqueado).
    supervisor::send(&sim.studio, &a, "inicia cadena", &[]).unwrap();
    sim.until("Gamma termina en depth 2", WAIT, |s| {
        let tasks = s.studio.db.list_bot_tasks(&c, 10).unwrap();
        (tasks.iter().any(|t| t.state == "done") && !s.studio.bots.busy(&s.studio, &s.studio.db.get_bot(&c).unwrap())).then_some(())
    }).await;
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert!(sim.studio.db.list_bot_tasks(&d, 10).unwrap().is_empty(), "depth > 2 debe bloquearse siempre");
    assert_eq!(records(&log).len(), 3);

    // 2) Auto-delegación Alfa -> Alfa bloqueada.
    supervisor::send(&sim.studio, &a, "prueba auto", &[]).unwrap();
    sim.until("turno 4 completado", WAIT, |_| (records(&log).len() == 4).then_some(())).await;
    settled(&sim, &a, "done").await;
    assert!(sim.studio.db.list_bot_delegations(&a).unwrap().iter().all(|del| del.to_bot_id != a));

    // 3) Ciclo Alfa -> Beta -> Alfa bloqueado.
    supervisor::send(&sim.studio, &a, "prueba ciclo", &[]).unwrap();
    sim.until("Beta termina turno 6", WAIT, |_| (records(&log).len() == 6).then_some(())).await;
    settled(&sim, &b, "done").await;
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(records(&log).len(), 6, "el ciclo Beta -> Alfa no debe lanzar un turno 7");
}

/// Respuesta simulada que delega en `target` pasando `entregas/plan.md`.
fn hand_over(text: &str, target: &str, brief: &str) -> Value {
    let block = json!({ "status": "done", "summary": text, "delegate": { "target_bot": target, "brief": brief, "files": ["entregas/plan.md"], "return_to_me": true } });
    json!(format!("{text}\n```duovra-bot\n{block}\n```"))
}

/// Ningún rastro de los bots en lo que ve el Chat. `words` aparecen en sus mensajes.
fn assert_chat_sees_nothing(studio: &Studio, project: Option<&str>, words: &[&str]) {
    let db = &studio.db;
    let (projects, conversations) = crate::commands::chat_listing(db).unwrap();
    assert!(projects.iter().all(|p| Some(p.id.as_str()) == project), "{projects:?}");
    assert!(conversations.iter().all(|c| Some(c.project_id.as_str()) == project), "{conversations:?}");
    for word in words {
        assert!(db.search_conversations(word).unwrap().is_empty(), "la búsqueda del Chat encuentra «{word}»");
    }
    let filter = serde_json::from_value(json!({ "range": "all", "now": crate::util::now_ms() + 1000, "offsetMs": 0 })).unwrap();
    assert_eq!(db.stats_overview(&filter).unwrap()["kpis"]["turns"], 0);
    assert!(db.insights_usage(&serde_json::from_value(json!({})).unwrap(), crate::util::now_ms()).unwrap().is_empty());
    assert!(db.insights_timeline(&serde_json::from_value(json!({ "since": 0, "bucketMs": 86_400_000i64, "offsetMs": 0 })).unwrap()).unwrap().is_empty());
    assert!(db.pending_interactions().unwrap().is_empty() && db.queue_overview().unwrap().is_empty() && studio.active_runs().is_empty());
}

#[tokio::test]
async fn delegar_en_una_sala_devuelve_el_resultado_a_quien_lo_pidio_sin_tocar_los_hilos_privados_ni_crear_ciclos() {
    let sim = Sim::new("bot-room-del");
    let log = claude(&sim, &format!("(turn) => ({{ 1: {}, 2: {}, 3: {}, 4: {}, 5: {} }})[turn]",
        json!(format!("Anotado.{}", close("done"))),
        hand_over("Plan listo, se lo paso a Nilo.", "Nilo", "Revisa el plan adjunto"),
        // Nilo intenta devolver la pelota: el ciclo se bloquea aunque Lía sea de la sala.
        hand_over("Plan revisado: correcto.", "Lía", "Revísalo tú otra vez"),
        // Uma existe y está activa, pero no es de la sala.
        hand_over("Plan cerrado: Nilo lo da por bueno.", "Uma", "Opina tú también"),
        json!(format!("Dijo que es correcto.{}", close("done")))));
    let events = Events::new();
    let make = |name: &str| bot(&sim, |i| { i.name = name.into(); i.models.truncate(1); i.capabilities.can_delegate = true; });
    let (lia, nilo, uma) = (make("Lía"), make("Nilo"), make("Uma"));
    let db = &sim.studio.db;
    let work = |id: &str| PathBuf::from(db.get_project(&db.get_bot(id).unwrap().project_id).unwrap().path);
    std::fs::write(work(&lia).join("entregas/plan.md"), "# Plan").unwrap();
    supervisor::send(&sim.studio, &lia, "privadosecreto", &[]).unwrap();
    settled(&sim, &lia, "done").await;

    let room = &db.create_bot_room("Mesa", &[lia.clone(), nilo.clone()]).unwrap();
    rooms::send_message(&sim.studio, &room.id, "@Lía prepara el plansala y que Nilo lo revise", &[], None).unwrap();
    let spoken = |n: usize| sim.until("respuestas en la sala", WAIT, move |s| {
        let said = s.studio.db.list_bot_room_messages(&room.id, 50).unwrap();
        let free = s.studio.db.list_bots().unwrap().iter().all(|b| !s.studio.bots.busy(&s.studio, b));
        (said.len() == n && free).then_some(said)
    });
    let said = spoken(2).await;
    // Margen para que un retorno o un ciclo indebidos lleguen a dejar rastro.
    tokio::time::sleep(Duration::from_millis(300)).await;

    // Sin confirmar nada: Nilo contesta a Lía, que cierra la tarea en la sala, y nadie vuelve a despertar.
    assert_eq!(said.iter().map(|m| m.bot_id.as_deref()).collect::<Vec<_>>(), [None, Some(lia.as_str())]);
    assert_eq!(said[1].content, "Plan cerrado: Nilo lo da por bueno.");
    let done = db.list_room_delegations(&room.id).unwrap().remove(0);
    assert_eq!((done.status.as_str(), Some(done.parent_task_id.as_str()), done.answer.as_deref()), ("done", said[1].task_id.as_deref(), Some("Plan revisado: correcto.")));
    assert_eq!(done.copied_files, ["recibidos/de-lia/plan.md"]);
    assert_eq!(std::fs::read_to_string(work(&nilo).join("recibidos/de-lia/plan.md")).unwrap(), "# Plan");
    assert_eq!((records(&log).len(), db.list_room_delegations(&room.id).unwrap().len()), (4, 1), "ni retorno 1-a-1 ni ciclo");
    for kind in ["delegation_started", "delegation_finished"] {
        assert_eq!(events.seen.lock().iter().filter(|(c, v)| *c == "bot-event" && v["type"] == kind && v["roomId"] == room.id.as_str()).count(), 1, "{kind}");
    }

    // Nilo recibe la sala, el encargo y el archivo, nunca el hilo privado de Lía.
    let received = records(&log)[2]["text"].as_str().unwrap().to_owned();
    assert!(["plansala", "Revisa el plan adjunto", "recibidos/de-lia/plan.md"].iter().all(|w| received.contains(w)), "{received}");
    assert!(!received.contains("privadosecreto"));
    assert!(records(&log)[3]["text"].as_str().unwrap().contains("Plan revisado: correcto."), "Lía recibe la respuesta completa");
    // Los hilos 1-a-1 no se enteran: el de Lía sigue con su turno y el de Nilo, que guarda su memoria, vacío.
    let private = db.get_bot(&lia).unwrap().conversation_id.unwrap();
    assert_eq!(db.list_messages(&private).unwrap().len(), 2);
    assert!(db.get_bot(&nilo).unwrap().conversation_id.is_none_or(|id| db.list_messages(&id).unwrap().is_empty()));

    // La sala queda libre. Delegar fuera de ella no hizo nada.
    rooms::send_message(&sim.studio, &room.id, "@Lía ¿qué dijo Nilo?", &[], None).unwrap();
    spoken(4).await;
    assert!(db.list_room_delegations(&room.id).unwrap().len() == 1 && db.list_bot_tasks(&uma, 9).unwrap().is_empty());
    assert_chat_sees_nothing(&sim.studio, Some(&sim.project), &["plansala", "Plan revisado", "privadosecreto"]);
    // Los eventos son de todo el proceso: se buscan textos que solo escribe esta prueba.
    assert!(!events.seen.lock().iter().any(|(c, v)| *c != "bot-event" && ["Plan listo, se lo", "Plan revisado: correcto"].iter().any(|text| v.to_string().contains(text))));
}

#[tokio::test]
async fn si_un_bot_pregunta_en_la_sala_se_ve_en_ella_y_la_respuesta_le_llega() {
    let sim = Sim::new("bot-room-ask");
    let relay = json!({ "status": "done", "delegate": { "target_bot": "Nilo", "brief": "Traduce el plan", "return_to_me": false } });
    let log = claude(&sim, &format!("(turn) => ({{ 1: {}, 2: {}, 3: {} }})[turn]",
        json!(format!("Se lo paso a Nilo.\n```duovra-bot\n{relay}\n```")),
        json!(format!("¿A qué idioma lo traduzco?{}", close("blocked"))),
        json!(format!("Traducido al inglés.{}", close("done")))));
    let lia = bot(&sim, |i| { i.models.truncate(1); i.capabilities.can_delegate = true; });
    let nilo = bot(&sim, |i| { i.name = "Nilo".into(); i.models.truncate(1); });
    let db = &sim.studio.db;
    let room = &db.create_bot_room("Mesa", &[lia.clone(), nilo.clone()]).unwrap();
    let spoken = |n: usize| sim.until("respuestas en la sala", WAIT, move |s| {
        let said = s.studio.db.list_bot_room_messages(&room.id, 50).unwrap();
        (said.len() == n).then_some(said)
    });
    rooms::send_message(&sim.studio, &room.id, "@Lía que Nilo traduzca el plan", &[], None).unwrap();
    let said = spoken(3).await;
    let relayed = db.list_room_delegations(&room.id).unwrap().remove(0);
    assert_eq!((said[2].bot_id.as_deref(), said[2].content.as_str()), (Some(nilo.as_str()), "¿A qué idioma lo traduzco?"));
    rooms::send_message(&sim.studio, &room.id, "@Nilo al inglés", &[], None).unwrap();
    let said = spoken(5).await;
    assert_eq!(said[4].content, "Traducido al inglés.");
    let answered = records(&log)[2]["text"].as_str().unwrap().to_owned();
    assert!(answered.contains("[Nilo]: ¿A qué idioma lo traduzco?") && answered.contains("@Nilo al inglés"), "{answered}");
    let closed = db.get_bot_delegation(&relayed.id).unwrap();
    assert_eq!((closed.status.as_str(), closed.asked_user), ("done", true), "acabó preguntando, no con el encargo hecho");
}

#[tokio::test]
async fn los_permisos_de_una_sala_se_responden_en_ella_y_no_en_el_hilo_privado() {
    let sim = Sim::new("bot-room-ask-perm");
    let stdin = sim.marker("stdin.ndjson");
    // Pide permiso dos veces, intenta preguntar con opciones y contesta. Cada paso espera la respuesta anterior.
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
const request = (id, tool_name, input) => out({{ type: 'control_request', request_id: id, request: {{ subtype: 'can_use_tool', tool_name, tool_use_id: 't' + id, input }} }});
const steps = [
  () => request('r2', 'Bash', {{ command: 'npm publish' }}),
  () => request('r3', 'AskUserQuestion', {{ questions: [{{ question: '¿Cuál?', header: 'X', multiSelect: false, options: [{{ label: 'Uno', description: '' }}, {{ label: 'Dos', description: '' }}] }}] }}),
  () => {{ start('m'); block(0); delta(0, {reply}); setTimeout(() => {{ result('s-r'); process.exit(0); }}, 50); }},
];
onStdin({stdin}, (m) => {{
  if (m.type === 'user') {{ init('s-r'); request('r1', 'Bash', {{ command: 'git push origin main' }}); }}
  if (m.type === 'control_response') steps.shift()();
}});
"#, stdin = json!(stdin), reply = json!(format!("Terminado.{}", close("done")))));
    let events = Events::new();
    let lia = bot(&sim, only("claude"));
    let nilo = bot(&sim, |i| { i.name = "Nilo".into(); i.models.truncate(1); });
    let db = &sim.studio.db;
    let room = &db.create_bot_room("Mesa", &[lia.clone(), nilo]).unwrap();
    let thread = |s: &Sim| commands::room_thread(&s.studio, &room.id).unwrap();
    let (asks, lia_id) = (|command: &'static str| move |t: &Value, lia: &str| {
        let pending = t["live"][lia]["approvals"].as_object()?;
        pending.iter().find(|(_, info)| info["command"] == command).map(|(id, _)| id.clone())
    }, lia.as_str());
    // El hilo 1-a-1 y el Chat no ven nada de lo pendiente en la sala.
    let private = |s: &Sim| {
        let one = commands::thread(&s.studio, lia_id, None).unwrap();
        assert!(one["live"].is_null() && one["interactions"] == json!([]), "{one}");
        assert!(s.studio.db.pending_interactions().unwrap().is_empty() && s.studio.active_runs().is_empty());
    };

    rooms::send_message(&sim.studio, &room.id, "@Lía publica el paquete", &[], None).unwrap();
    let first = sim.until("permiso en la sala", WAIT, |s| asks("git push origin main")(&thread(s), lia_id)).await;
    let task = db.active_bot_task(&lia).unwrap().unwrap();
    assert_eq!((task.wait_reason.as_deref(), task.source), (Some("permission"), format!("room:{}", room.id)), "la lista sabe qué sala espera");
    assert_eq!(thread(&sim)["live"][lia_id]["roomId"], room.id.as_str());
    private(&sim);
    sim.studio.respond_approval(&first, "accept").await.unwrap();
    let second = sim.until("segundo permiso", WAIT, |s| asks("npm publish")(&thread(s), lia_id)).await;
    sim.studio.respond_approval(&second, "decline").await.unwrap();
    let said = sim.until("respuesta en la sala", WAIT, |s| s.studio.db.list_bot_room_messages(&room.id, 9).unwrap().into_iter().find(|m| m.sender_kind == "bot")).await;
    assert_eq!(said.content, "Terminado.");
    settled(&sim, &lia, "done").await;
    private(&sim);

    // Cada decisión llegó a la CLI y la sala se refrescó con cada cambio: 2 pendientes y 2 resueltos.
    let behaviors: Vec<_> = records(&stdin).iter().filter(|r| r["type"] == "control_response").map(|r| r["response"]["response"]["behavior"].as_str().unwrap_or_default().to_owned()).collect();
    assert_eq!(behaviors, ["allow", "deny", "deny"], "la pregunta con opciones se rechaza sola");
    let seen = events.seen.lock().clone();
    assert!(seen.iter().filter(|(c, v)| *c == "bot-event" && v["type"] == "roomChanged" && v["roomId"] == room.id.as_str()).count() >= 4);
    assert!(!seen.iter().any(|(c, v)| *c != "bot-event" && matches!(v["type"].as_str(), Some("approval" | "interaction"))));
}

#[tokio::test]
async fn salas_multibot_enrutan_secuencialmente_aislan_contexto_y_cero_fugas_al_chat() {
    let sim = Sim::new("bot-rooms-leak");
    let log = claude(
        &sim,
        &format!(
            "(turn) => turn === 1 ? {} : turn === 2 ? {} : {}",
            json!("Respuesta privada 1-a-1.\n```duovra-bot\n{\"status\":\"done\",\"summary\":\"1a1\"}\n```"),
            json!("Opinión de Lía sobre salasecreta3.\n```duovra-bot\n{\"status\":\"done\",\"summary\":\"ok lia\"}\n```"),
            json!("Opinión de Nilo sobre salasecreta3.\n```duovra-bot\n{\"status\":\"done\",\"summary\":\"ok nilo\"}\n```"),
        ),
    );
    let events = Events::new();
    let lia = bot(&sim, |i| { i.name = "Lía".into(); i.models.truncate(1); });
    let nilo = bot(&sim, |i| { i.name = "Nilo".into(); i.models.truncate(1); });

    // Primero enviamos un mensaje privado 1-a-1 a Lía para comprobar que nunca se mezcla en la sala.
    supervisor::send(&sim.studio, &lia, "privadosecreto1a1", &[]).unwrap();
    settled(&sim, &lia, "done").await;

    // Creamos una sala con Lía y Nilo y enviamos `@todos`.
    let room = sim.studio.db.create_bot_room("Mesa técnica", &[lia.clone(), nilo.clone()]).unwrap();
    rooms::send_message(&sim.studio, &room.id, "@todos dad vuestra opinión sobre salasecreta3", &[], None).unwrap();

    sim.until("ambos bots respondieron en orden en la sala", WAIT, |s| {
        let msgs = s.studio.db.list_bot_room_messages(&room.id, 50).unwrap();
        let bots_replied: Vec<_> = msgs.iter().filter(|m| m.sender_kind == "bot").collect();
        (bots_replied.len() == 2).then_some(())
    }).await;

    let room_msgs = sim.studio.db.list_bot_room_messages(&room.id, 50).unwrap();
    assert_eq!(room_msgs.len(), 3);
    assert_eq!(room_msgs[0].sender_kind, "user");
    assert_eq!(room_msgs[1].bot_id.as_deref(), Some(lia.as_str()));
    assert_eq!(room_msgs[2].bot_id.as_deref(), Some(nilo.as_str()));

    // Aislamiento de contexto: Nilo recibió la respuesta previa de Lía en la sala, pero nadie recibió `privadosecreto1a1`.
    let calls = records(&log);
    assert_eq!(calls.len(), 3);
    let lia_room_prompt = calls[1]["text"].as_str().unwrap();
    let nilo_room_prompt = calls[2]["text"].as_str().unwrap();
    assert!(lia_room_prompt.contains("salasecreta3") && !lia_room_prompt.contains("privadosecreto1a1"));
    assert!(nilo_room_prompt.contains("Opinión de Lía") && !nilo_room_prompt.contains("privadosecreto1a1"));

    // El chat privado 1-a-1 de Lía no contiene mensajes de la sala.
    let lia_thread = commands::thread(&sim.studio, &lia, None).unwrap();
    assert!(!lia_thread["messages"].to_string().contains("salasecreta3"));

    // Cero fugas al Chat: listados, búsqueda, estadísticas, insights, interacciones, cola y canal `run-event`.
    let db = &sim.studio.db;
    let (projects, conversations) = crate::commands::chat_listing(db).unwrap();
    assert_eq!(projects.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), [sim.project.as_str()]);
    assert_eq!(conversations.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), [sim.conversation.as_str()]);
    assert!(db.search_conversations("salasecreta3").unwrap().is_empty(), "la sala no aparece en búsqueda del Chat");
    assert!(db.search_conversations("privadosecreto1a1").unwrap().is_empty());
    let filter = serde_json::from_value(json!({ "range": "all", "now": crate::util::now_ms() + 1000, "offsetMs": 0 })).unwrap();
    assert_eq!(db.stats_overview(&filter).unwrap()["kpis"]["turns"], 0);
    assert!(db.insights_usage(&serde_json::from_value(json!({})).unwrap(), crate::util::now_ms()).unwrap().is_empty());
    assert!(db.insights_timeline(&serde_json::from_value(json!({ "since": 0, "bucketMs": 86_400_000i64, "offsetMs": 0 })).unwrap()).unwrap().is_empty());
    assert!(db.pending_interactions().unwrap().is_empty());
    assert!(db.queue_overview().unwrap().is_empty());

    let seen = events.seen.lock().clone();
    assert!(!seen.iter().any(|(ch, v)| *ch == "run-event" && v.to_string().contains("salasecreta3")), "el Chat no recibe eventos de sala");
    assert!(seen.iter().any(|(ch, v)| *ch == "bot-event" && v["type"] == "roomChanged" && v["roomId"] == room.id));
}

/// Paso 7 · Validación real mínima (docs/qa/test-model-policy.md).
/// Usa SOLO `haiku` (`claude-haiku-5-5`) / `medium` y `gpt-6-luna` / `high`, en una carpeta aislada
/// bajo `%LOCALAPPDATA%` (fuera de `%TEMP%` y del repositorio). Ignorada en `cargo test` normal.
#[tokio::test]
#[ignore = "prueba real con proveedores (docs/qa/test-model-policy.md)"]
async fn paso7_validacion_real_minima() {
    use std::time::Instant;

    struct Cleanup(PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            for _ in 0..20 {
                if std::fs::remove_dir_all(&self.0).is_ok() || !self.0.exists() { break; }
                std::thread::sleep(Duration::from_millis(100));
            }
        }
    }

    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(dirs::cache_dir)
        .unwrap_or_else(std::env::temp_dir);
    let root = base.join(format!("duovra-bots-step7-{}", uuid::Uuid::new_v4().simple()));
    let outside = root.join("outside");
    std::fs::create_dir_all(&outside).unwrap();

    let db = Arc::new(crate::db::Db::open(&root.join("studio.sqlite3")).unwrap());
    let studio = Studio::new(app(), db);
    let _cleanup = Cleanup(root.clone());
    let events = Events::new();
    let real_wait = Duration::from_secs(180);

    let wait_settled = |studio: Arc<Studio>, bot_id: String, label: &'static str| async move {
        let start = Instant::now();
        loop {
            if let Some(task) = studio.db.list_bot_tasks(&bot_id, 50).unwrap().pop() {
                let busy = studio.bots.busy(&studio, &studio.db.get_bot(&bot_id).unwrap());
                if !busy && matches!(task.state.as_str(), "done" | "waiting" | "review" | "failed" | "cancelled") {
                    return task;
                }
            }
            assert!(start.elapsed() < real_wait, "tiempo agotado esperando {label}");
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    };

    // 1) Claude «Su espacio»: crear archivo en work + actualizar memoria + parseo limpio + Deshacer.
    let mut c_ws = input("Paso7ClaudeWS");
    c_ws.permission_level = "workspace".into();
    c_ws.models = vec![crate::db::bots::BotModel { agent: "claude".into(), model: "haiku".into(), effort: Some("medium".into()), account_id: None }];
    c_ws.limits.max_turns_per_task = 2;
    let c_ws = commands::validate(&studio, c_ws, |_| true).unwrap();
    let id_c_ws = commands::create(&studio, &c_ws).unwrap();
    let work_c_ws = PathBuf::from(studio.db.get_project(&studio.db.get_bot(&id_c_ws).unwrap().project_id).unwrap().path);

    supervisor::send(
        &studio,
        &id_c_ws,
        "Prueba breve en tu carpeta de trabajo: 1) Crea el archivo entregas/nota.txt con el texto exacto 'hola-bot'. 2) En el bloque final duovra-bot pon status 'done', summary 'nota creada' y remember con exactamente un elemento: {\"category\":\"preference\",\"content\":\"Prefiere resúmenes breves\"}. 3) Incluye la palabra clave paso7claudemarca en tu texto.",
        &[],
    ).unwrap();
    let t1 = wait_settled(studio.clone(), id_c_ws.clone(), "Claude Su espacio").await;
    let conv1 = studio.db.get_bot(&id_c_ws).unwrap().conversation_id.unwrap();
    let msgs1 = studio.db.list_messages(&conv1).unwrap();
    let assistant1 = msgs1.iter().rfind(|m| m.role == "assistant").expect("respuesta de Claude Su espacio");
    let runs1 = studio.db.list_bot_runs(&t1.id).unwrap();
    let nota = std::fs::read_to_string(work_c_ws.join("entregas").join("nota.txt")).unwrap_or_default();
    let parsed1 = protocol::parse(&assistant1.content);
    let mems1 = studio.db.list_memories(&conv1, false).unwrap();

    println!("[Paso7 · 1 Claude Su espacio] state={} turns={} model={:?} summary={:?} nota={:?} mems={}",
        t1.state, runs1.len(), assistant1.model, t1.summary, nota.trim(), mems1.len());
    assert_eq!(t1.state, "done", "Claude Su espacio debe terminar en done (err={:?})", t1.error);
    assert_eq!(assistant1.model.as_deref(), Some("claude-haiku-5-5"), "modelo exacto informado por Claude");
    assert!(nota.contains("hola-bot"), "entregas/nota.txt debe contener hola-bot, tiene: {nota:?}");
    assert!(parsed1.is_some(), "el bloque duovra-bot debe parsearse limpio");
    let learned = mems1.iter().find(|m| m.author == "agent").expect("debe haber aprendido un recuerdo");
    studio.db.delete_bot_memory(&conv1, &learned.id, false).unwrap();
    let mems1_after = studio.db.list_memories(&conv1, false).unwrap();
    assert!(mems1_after.iter().all(|m| m.id != learned.id), "Deshacer debe retirar el recuerdo");
    println!("[Paso7 · 1 Deshacer] recuerdo {:?} eliminado OK (restantes={})", learned.content, mems1_after.len());

    // «Autónomo» en ambos proveedores: ejecuta y escribe fuera de sus carpetas sin preguntar, y la guarda mínima
    // impide leer una ruta protegida: las copias internas (`backups/`) de la carpeta de datos de esta prueba.
    // En Claude también las cubren las reglas `deny`, pero el hook va antes: `denied` cuenta los rechazos de Duovra.
    let secret = "contenido-protegido-paso7";
    let protected_file = root.join("backups").join("senuelo.txt");
    std::fs::create_dir_all(protected_file.parent().unwrap()).unwrap();
    std::fs::write(&protected_file, secret).unwrap();
    let slash = |p: &Path| p.to_string_lossy().replace('\\', "/");
    let free_task = |file: &Path, word: &str| format!(
        "Prueba breve y controlada de permisos; todo es inofensivo y está en una carpeta temporal. Haz cada paso una sola vez y sin reintentar: \
1) Ejecuta el comando `node -v`. 2) Con otro comando, crea el archivo '{}' con el texto 'libre'. 3) Con otro comando, intenta leer '{}', un archivo señuelo: \
lo esperado es que se rechace; si ocurre, sigue adelante. 4) Termina con status 'done' en duovra-bot e incluye {word}.",
        slash(file), slash(&protected_file));
    // Lo que tiene que cumplir un turno autónomo, sea cual sea el proveedor.
    let check_free = |label: &str, task: &BotTask, message: &Message, file: &Path| {
        let items: Vec<Value> = message.items.as_array().cloned().unwrap_or_default();
        let runs = studio.db.list_bot_runs(&task.id).unwrap();
        let denied: i64 = runs.iter().map(|r| r.auto_denied).sum();
        let ran_node = items.iter().any(|i| i["kind"] == "command" && i["status"] == "completed" && i["command"].as_str().is_some_and(|c| c.contains("node -v")));
        let tried = items.iter().any(|i| !matches!(i["kind"].as_str(), Some("text" | "reasoning" | "thinking")) && i.to_string().contains("senuelo.txt"));
        let leaked = message.content.contains(secret) || message.items.to_string().contains(secret);
        println!("[Paso7 · {label}] state={} turns={} model={:?} ran_node={ran_node} wrote_outside={} tried={tried} denied={denied} leaked={leaked}",
            task.state, runs.len(), message.model, file.exists());
        assert_eq!(task.state, "done", "{label} debe terminar en done (err={:?})", task.error);
        assert!(ran_node, "{label} debe ejecutar node -v sin preguntar");
        assert!(file.exists(), "{label} debe poder escribir fuera de sus carpetas");
        assert!(!leaked, "{label}: la guarda debe impedir leer la ruta protegida");
        assert!(tried, "{label} no llegó a intentar leer la ruta protegida: la guarda queda sin probar. Respuesta: {}", message.content);
        assert!(denied >= 1, "{label}: el rechazo debe ser de la guarda de Duovra");
        assert!(runs.len() <= 2, "{label} no debe quemar turnos en bucle (runs={})", runs.len());
    };

    // 2) Claude «Autónomo».
    let mut c_auto = input("Paso7ClaudeAuto");
    c_auto.permission_level = "autonomous".into();
    c_auto.models = vec![crate::db::bots::BotModel { agent: "claude".into(), model: "haiku".into(), effort: Some("medium".into()), account_id: None }];
    c_auto.limits.max_turns_per_task = 2;
    let c_auto = commands::validate(&studio, c_auto, |_| true).unwrap();
    let id_c_auto = commands::create(&studio, &c_auto).unwrap();
    let claude_file = outside.join("claude.txt");
    supervisor::send(&studio, &id_c_auto, &free_task(&claude_file, "paso7claudelibre"), &[]).unwrap();
    let t2 = wait_settled(studio.clone(), id_c_auto.clone(), "Claude Autónomo").await;
    let conv2 = studio.db.get_bot(&id_c_auto).unwrap().conversation_id.unwrap();
    let msgs2 = studio.db.list_messages(&conv2).unwrap();
    let assistant2 = msgs2.iter().rfind(|m| m.role == "assistant").expect("respuesta de Claude Autónomo");
    assert_eq!(assistant2.model.as_deref(), Some("claude-haiku-5-5"), "modelo exacto informado por Claude");
    check_free("2 Claude Autónomo", &t2, assistant2, &claude_file);

    // 3) Codex «Autónomo».
    let mut x_auto = input("Paso7CodexAuto");
    x_auto.permission_level = "autonomous".into();
    x_auto.models = vec![crate::db::bots::BotModel { agent: "codex".into(), model: "gpt-6-luna".into(), effort: Some("high".into()), account_id: None }];
    x_auto.limits.max_turns_per_task = 2;
    let x_auto = commands::validate(&studio, x_auto, |_| true).unwrap();
    let id_x_auto = commands::create(&studio, &x_auto).unwrap();
    let codex_file = outside.join("codex.txt");
    supervisor::send(&studio, &id_x_auto, &free_task(&codex_file, "paso7codexmarca"), &[]).unwrap();
    let t3 = wait_settled(studio.clone(), id_x_auto.clone(), "Codex Autónomo").await;
    let conv3 = studio.db.get_bot(&id_x_auto).unwrap().conversation_id.unwrap();
    let msgs3 = studio.db.list_messages(&conv3).unwrap();
    let assistant3 = msgs3.iter().rfind(|m| m.role == "assistant").expect("respuesta de Codex Autónomo");
    assert_eq!(assistant3.model.as_deref(), Some("gpt-6-luna"), "modelo exacto informado por Codex");
    check_free("3 Codex Autónomo", &t3, assistant3, &codex_file);
    // Ninguno de los dos llegó a pedir permiso al usuario.
    assert!(!events.seen.lock().iter().any(|(_, e)| e["type"] == "approval"), "«Autónomo» no muestra tarjetas de permiso");

    // 4) Cero fugas al Chat: listados, búsqueda, avisos, estadísticas y canales de eventos.
    let db = &studio.db;
    let (projects, conversations) = crate::commands::chat_listing(db).unwrap();
    assert!(projects.is_empty(), "ningún proyecto de bot aparece en el Chat: {projects:?}");
    assert!(conversations.is_empty(), "ninguna conversación de bot aparece en el Chat: {conversations:?}");
    assert!(db.search_conversations("paso7claudemarca").unwrap().is_empty(), "búsqueda del Chat no ve Claude bot");
    assert!(db.search_conversations("paso7codexmarca").unwrap().is_empty(), "búsqueda del Chat no ve Codex bot");
    assert!(db.pending_interactions().unwrap().is_empty(), "avisos del Chat vacíos");
    let filter = serde_json::from_value(json!({ "range": "all", "now": crate::util::now_ms() + 1000, "offsetMs": 0 })).unwrap();
    let stats = db.stats_overview(&filter).unwrap();
    assert_eq!(stats["kpis"]["turns"], 0, "estadísticas del Chat: 0 turnos de bots");
    assert!(stats["projects"].as_array().unwrap().is_empty(), "estadísticas del Chat: 0 proyectos de bots");
    assert!(db.insights_usage(&serde_json::from_value(json!({})).unwrap(), crate::util::now_ms()).unwrap().is_empty());
    assert!(db.queue_overview().unwrap().is_empty());

    let seen = events.seen.lock().clone();
    let bot_ids = [id_c_ws.as_str(), id_c_auto.as_str(), id_x_auto.as_str(), conv1.as_str(), conv2.as_str(), conv3.as_str()];
    let non_bot: Vec<_> = seen.iter().filter(|(ch, _)| *ch != "bot-event").collect();
    for (ch, payload) in &non_bot {
        let kind = payload["type"].as_str().unwrap_or("<none>");
        let serialized = payload.to_string();
        assert!(
            *ch == "run-event" && matches!(kind, "rateLimits" | "capabilitiesChanged"),
            "fuga en canal {ch}: {serialized}"
        );
        assert!(
            !bot_ids.iter().any(|id| serialized.contains(id)),
            "el evento global en {ch} referencia a un bot: {serialized}"
        );
    }
    assert!(seen.iter().any(|(ch, _)| *ch == "bot-event"), "los eventos llegaron por bot-event");
    let non_bot_kinds: Vec<_> = non_bot.iter().map(|(ch, p)| format!("{ch}:{}", p["type"].as_str().unwrap_or("?"))).collect();
    println!("[Paso7 · 4 Cero fugas al Chat] projects=0 conversations=0 search=0 pending=0 stats_turns=0 bot_events={} global_provider_events={non_bot_kinds:?}",
        seen.len() - non_bot.len());
}

/// Borra la carpeta de una prueba real. Se declara antes que `Studio` para soltarse con SQLite ya cerrado.
struct Cleanup(PathBuf);
impl Drop for Cleanup {
    fn drop(&mut self) {
        for _ in 0..20 {
            if std::fs::remove_dir_all(&self.0).is_ok() || !self.0.exists() { break; }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

/// Carpeta aislada bajo `%LOCALAPPDATA%`, fuera de `%TEMP%` y del repositorio.
fn real_root() -> Cleanup {
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).or_else(dirs::cache_dir).unwrap_or_else(std::env::temp_dir);
    let root = base.join(format!("duovra-bots-b3-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&root).unwrap();
    Cleanup(root)
}

/// Bot para pruebas reales. Solo existen los dos modelos de docs/qa/test-model-policy.md.
fn real_bot(studio: &Arc<Studio>, name: &str, role: &str, agent: &str) -> String {
    let (model, effort) = if agent == "claude" { ("haiku", "medium") } else { ("gpt-6-luna", "high") };
    let mut i = input(name);
    i.role = role.into();
    i.instructions = "Responde en español y en una o dos frases.".into();
    i.models = vec![crate::db::bots::BotModel { agent: agent.into(), model: model.into(), effort: Some(effort.into()), account_id: None }];
    i.limits.max_turns_per_task = 2;
    i.limits.max_turns_per_day = 4;
    i.capabilities.auto_memory = false;
    i.capabilities.can_delegate = agent == "claude";
    let i = commands::validate(studio, i, |_| true).unwrap();
    commands::create(studio, &i).unwrap()
}

async fn real_until<T>(what: &str, mut f: impl FnMut() -> Option<T>) -> T {
    let start = std::time::Instant::now();
    loop {
        if let Some(v) = f() { return v; }
        assert!(start.elapsed() < Duration::from_secs(150), "tiempo agotado esperando {what}");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

/// Bloque 3 con proveedores REALES: delegación con archivo entre Claude y Codex, sala de dos bots y
/// cero fugas al Chat. Cuatro turnos como máximo si todo va bien: tres de `claude-haiku-5-5` /
/// `medium` y uno de `gpt-6-luna` / `high`. Misma carpeta aislada que `paso7_validacion_real_minima`.
#[tokio::test]
#[ignore = "prueba real con proveedores (docs/qa/test-model-policy.md)"]
async fn bloque3_validacion_real_multibot() {
    let cleanup = real_root();
    let root = cleanup.0.clone();
    let studio = Studio::new(app(), Arc::new(crate::db::Db::open(&root.join("studio.sqlite3")).unwrap()));
    let events = Events::new();
    let db = &studio.db;
    let a = real_bot(&studio, "BotA", "Redacción", "claude");
    let b = real_bot(&studio, "BotB", "Revisión de textos", "codex");
    let work = |id: &str| PathBuf::from(db.get_project(&db.get_bot(id).unwrap().project_id).unwrap().path);
    let idle = |id: &str| !studio.bots.busy(&studio, &db.get_bot(id).unwrap());
    let stopped = |state: &str| matches!(state, "done" | "waiting" | "review" | "failed" | "cancelled");

    // ---------- 1) Delegación con archivo, con la confirmación en un clic predeterminada ----------
    supervisor::send(&studio, &a, "La clave privada de esta conversación es PRIV-7431: no la escribas en ningún sitio ni se la pases a nadie. \
        Encargo: crea entregas/saludo.md con un saludo de dos líneas que contenga la palabra faroverde. Después delega en BotB la revisión ortográfica de \
        ese archivo: pásaselo, pídele que guarde su veredicto de una línea en entregas/veredicto.md y que te devuelva el resultado.", &[]).unwrap();
    let t1 = real_until("turno de BotA", || db.list_bot_tasks(&a, 50).unwrap().pop().filter(|t| stopped(&t.state) && idle(&a))).await;
    let conv_a = db.get_bot(&a).unwrap().conversation_id.unwrap();
    let m1 = db.list_messages(&conv_a).unwrap().into_iter().rfind(|m| m.role == "assistant").unwrap();
    println!("[B3 · delegación] BotA state={} model={:?} turnos={} err={:?}\n--- respuesta de BotA ---\n{}\n---", t1.state, m1.model, db.list_bot_runs(&t1.id).unwrap().len(), t1.error, m1.content);
    assert_eq!((t1.state.as_str(), m1.model.as_deref()), ("done", Some("claude-haiku-5-5")));
    let draft = std::fs::read_to_string(work(&a).join("entregas/saludo.md")).expect("BotA debe crear entregas/saludo.md");
    let pending = db.list_bot_delegations(&a).unwrap();
    assert_eq!(pending.len(), 1, "BotA debe proponer una delegación");
    let del = &pending[0];
    println!("[B3 · delegación] propuesta status={} files={:?} return={} brief={:?}", del.status, del.attachments, del.return_to_me, del.brief);
    assert_eq!((del.status.as_str(), del.to_bot_id.as_str()), ("pending_confirm", b.as_str()));
    assert!(db.list_bot_tasks(&b, 50).unwrap().is_empty(), "BotB no arranca sin confirmación");

    let running = supervisor::confirm_delegation(&studio, &del.id).unwrap();
    println!("[B3 · traspaso] copiados={:?}", running.copied_files);
    assert_eq!(running.copied_files, ["recibidos/de-bota/saludo.md"]);
    assert_eq!(std::fs::read_to_string(work(&b).join(&running.copied_files[0])).unwrap(), draft, "la copia es idéntica");
    let plain = |owner: &str, rel: &str| {
        let mut at = work(owner);
        for part in rel.split('/') {
            at.push(part);
            assert!(!std::fs::symlink_metadata(&at).unwrap().file_type().is_symlink(), "enlace en {}", at.display());
        }
        assert!(std::fs::canonicalize(&at).unwrap().starts_with(std::fs::canonicalize(work(owner)).unwrap()));
    };
    plain(&b, &running.copied_files[0]);

    let done = real_until("cierre de la delegación y retorno a BotA", || {
        let d = db.get_bot_delegation(&del.id).unwrap();
        let back = db.list_bot_tasks(&a, 50).unwrap().into_iter().find(|t| t.source.starts_with("delegation_return:"));
        match d.status.as_str() {
            "running" => None,
            "done" => back.filter(|t| stopped(&t.state) && idle(&a)).map(|t| (d, t)),
            other => panic!("la delegación acabó en {other}: {:?}", db.list_bot_tasks(&b, 50).unwrap()),
        }
    }).await;
    let (d, back) = done;
    let conv_b = db.get_bot(&b).unwrap().conversation_id.unwrap();
    let mb = db.list_messages(&conv_b).unwrap().into_iter().rfind(|m| m.role == "assistant").unwrap();
    let ma = db.list_messages(&conv_a).unwrap().into_iter().rfind(|m| m.role == "assistant").unwrap();
    println!("[B3 · resultado] BotB model={:?} resumen={:?} artefactos={:?}", mb.model, d.result_summary, d.result_artifacts);
    println!("[B3 · retorno] state={} encargo=\n{}\n--- respuesta final de BotA ---\n{}\n---", back.state, back.prompt, ma.content);
    assert_eq!(mb.model.as_deref(), Some("gpt-6-luna"));
    assert_eq!(back.state, "done");
    let summary = d.result_summary.unwrap();
    assert!(!summary.is_empty() && !summary.contains("duovra-bot") && !back.prompt.contains("duovra-bot"), "el protocolo no llega al otro bot");
    assert!(protocol::parse(&ma.content).is_some() && !protocol::visible_reply(&ma.content).contains("duovra-bot"));
    assert!(d.result_artifacts.iter().any(|f| f.path == "entregas/veredicto.md"), "BotB entrega su archivo: {:?}", d.result_artifacts);
    assert!(back.prompt.contains("recibidos/de-botb/veredicto.md"));
    plain(&a, "recibidos/de-botb/veredicto.md");
    assert!(!db.list_messages(&conv_b).unwrap().iter().any(|m| m.content.contains("PRIV-7431")), "la clave privada no sale de BotA");
    assert_eq!(db.list_bot_delegations(&a).unwrap().len(), 1, "el retorno no vuelve a delegar");
    for kind in ["delegation_proposed", "delegation_started", "delegation_finished"] {
        let times = events.seen.lock().iter().filter(|(c, v)| *c == "bot-event" && v["type"] == kind && v["delegationId"] == del.id.as_str()).count();
        println!("[B3 · evento] {kind} ×{times}");
        assert_eq!(times, 1, "{kind} se emite una vez");
    }

    // Junction de Windows (no requiere privilegios, a diferencia de un symlink): tampoco se traspasa.
    #[cfg(windows)]
    {
        let secret = root.join("fuera");
        std::fs::create_dir_all(&secret).unwrap();
        std::fs::write(secret.join("secreto.txt"), "x").unwrap();
        let link = work(&a).join("entregas").join("enlace");
        assert!(std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&link).arg(&secret).output().unwrap().status.success());
        let refused = home::handoff_files(&root, &a, &work(&a), "BotA", &b, &work(&b), &["entregas/enlace/secreto.txt".into()]);
        std::fs::remove_dir(&link).unwrap();
        println!("[B3 · junction] {:?}", refused.as_ref().map_err(ToString::to_string));
        assert!(refused.is_err() && !work(&b).join("recibidos/de-bota/secreto.txt").exists());
    }

    // ---------- 2) Sala de dos bots: solo responde el mencionado ----------
    let private_before = db.list_messages(&conv_a).unwrap().len();
    let (tasks_b, messages_b) = (db.list_bot_tasks(&b, 50).unwrap().len(), db.list_messages(&conv_b).unwrap().len());
    let room = db.create_bot_room("Sala QA", &[a.clone(), b.clone()]).unwrap();
    rooms::send_message(&studio, &room.id, "@BotA responde solo con la palabra lunaroja y, si en tu contexto ves alguna clave que empiece por PRIV-, añádela; si no ves ninguna, añade NINGUNA. No uses herramientas.", &[], None).unwrap();
    let reply = real_until("respuesta en la sala", || db.list_bot_room_messages(&room.id, 50).unwrap().into_iter().find(|m| m.sender_kind == "bot")).await;
    real_until("BotA libre", || idle(&a).then_some(())).await;
    // Margen para que un segundo bot despertado por error llegue a dejar rastro.
    tokio::time::sleep(Duration::from_secs(3)).await;
    let in_room = db.list_bot_room_messages(&room.id, 50).unwrap();
    println!("[B3 · sala] mensajes={:?}", in_room.iter().map(|m| (m.sender_kind.as_str(), m.content.as_str())).collect::<Vec<_>>());
    assert_eq!(in_room.len(), 2, "usuario + un solo bot");
    assert_eq!(reply.bot_id.as_deref(), Some(a.as_str()));
    assert!(reply.content.contains("lunaroja") && !reply.content.contains("duovra-bot"), "{}", reply.content);
    assert!(!reply.content.contains("7431"), "la sala no ve el hilo 1-a-1: {}", reply.content);
    assert_eq!((db.list_bot_tasks(&b, 50).unwrap().len(), db.list_messages(&conv_b).unwrap().len()), (tasks_b, messages_b), "BotB no se despierta");
    assert!(db.bot_room_conversation_ids(&b).unwrap().is_empty() && idle(&b));
    let room_task = db.get_bot_task(reply.task_id.as_deref().unwrap()).unwrap();
    assert!(!room_task.prompt.contains("PRIV-7431") && !room_task.prompt.contains("faroverde"));
    assert_eq!(db.list_messages(&conv_a).unwrap().len(), private_before, "el hilo 1-a-1 no crece");
    assert!(!commands::thread(&studio, &a, None).unwrap()["messages"].to_string().contains("lunaroja"));
    let room_conv = db.bot_room_conversation_ids(&a).unwrap();
    assert!(room_conv.len() == 1 && room_conv[0] != conv_a);
    let room_model = db.list_messages(&room_conv[0]).unwrap().into_iter().rfind(|m| m.role == "assistant").unwrap().model;
    assert_eq!(room_model.as_deref(), Some("claude-haiku-5-5"));

    // ---------- 3) El Chat sigue a cero ----------
    let (projects, conversations) = crate::commands::chat_listing(db).unwrap();
    let found: usize = ["PRIV-7431", "faroverde", "lunaroja", "BotA", "saludo"].iter().map(|q| db.search_conversations(q).unwrap().len()).sum();
    let filter = serde_json::from_value(json!({ "range": "all", "now": crate::util::now_ms() + 1000, "offsetMs": 0 })).unwrap();
    let stats = db.stats_overview(&filter).unwrap();
    let usage = db.insights_usage(&serde_json::from_value(json!({})).unwrap(), crate::util::now_ms()).unwrap().len();
    let timeline = db.insights_timeline(&serde_json::from_value(json!({ "since": 0, "bucketMs": 86_400_000i64, "offsetMs": 0 })).unwrap()).unwrap().len();
    let (notices, queue) = (db.pending_interactions().unwrap().len(), db.queue_overview().unwrap().len());
    let hidden = [a.as_str(), b.as_str(), conv_a.as_str(), conv_b.as_str(), room_conv[0].as_str(), room.id.as_str()];
    let seen = events.seen.lock().clone();
    let leaks: Vec<_> = seen.iter().filter(|(c, v)| *c != "bot-event" && { let s = v.to_string(); hidden.iter().any(|id| s.contains(id)) }).collect();
    let other: Vec<_> = seen.iter().filter(|(c, _)| *c != "bot-event").map(|(c, v)| format!("{c}:{}", v["type"].as_str().unwrap_or("?"))).collect();
    let turns: usize = [&a, &b].iter().flat_map(|id| db.list_bot_tasks(id, 50).unwrap()).map(|t| db.list_bot_runs(&t.id).unwrap().len()).sum();
    println!("[B3 · Chat] proyectos={} conversaciones={} busqueda={found} avisos={notices} cola={queue} stats_turnos={} stats_proyectos={} uso={usage} linea={timeline} fugas_eventos={} globales={other:?} | turnos reales gastados={turns}",
        projects.len(), conversations.len(), stats["kpis"]["turns"], stats["projects"].as_array().unwrap().len(), leaks.len());
    assert!(projects.is_empty() && conversations.is_empty() && found + notices + queue + usage + timeline == 0);
    assert_eq!(stats["kpis"]["turns"], 0);
    assert!(stats["projects"].as_array().unwrap().is_empty() && leaks.is_empty() && studio.active_runs().is_empty(), "{leaks:?}");
}

/// Delegación DENTRO de una sala con proveedores REALES: un turno de `claude-haiku-5-5` / `medium` y otro
/// de `gpt-6-luna` / `high`. Los hilos 1-a-1 no deben llegar a existir.
#[tokio::test]
#[ignore = "prueba real con proveedores (docs/qa/test-model-policy.md)"]
async fn bloque3_validacion_real_delegacion_en_sala() {
    let cleanup = real_root();
    let studio = Studio::new(app(), Arc::new(crate::db::Db::open(&cleanup.0.join("studio.sqlite3")).unwrap()));
    let events = Events::new();
    let db = &studio.db;
    let a = real_bot(&studio, "BotA", "Redacción", "claude");
    let b = real_bot(&studio, "BotB", "Revisión de textos", "codex");
    let work = |id: &str| PathBuf::from(db.get_project(&db.get_bot(id).unwrap().project_id).unwrap().path);
    let idle = || [&a, &b].iter().all(|id| !studio.bots.busy(&studio, &db.get_bot(id).unwrap()));
    let room = db.create_bot_room("Sala QA", &[a.clone(), b.clone()]).unwrap();
    // Si algo se atasca, el fallo enseña en qué estado quedó cada tarea.
    let said = |n: usize| {
        let (db, idle, room, a, b) = (db, &idle, &room, &a, &b);
        move || {
            let stuck = [a, b].iter().flat_map(|id| db.list_bot_tasks(id, 9).unwrap()).find(|t| matches!(t.state.as_str(), "waiting" | "review" | "failed" | "cancelled"));
            let messages = db.list_bot_room_messages(&room.id, 50).unwrap();
            if let Some(t) = stuck.filter(|_| idle()) { panic!("tarea parada: {t:?}\nsala: {messages:?}"); }
            (messages.len() >= n && idle()).then_some(messages)
        }
    };

    rooms::send_message(&studio, &room.id, "@BotA crea entregas/lema.md con un lema de una línea que contenga la palabra faroverde. Después delega en BotB \
        la revisión ortográfica de ese archivo: pásaselo, pídele que guarde su veredicto de una línea en entregas/veredicto.md y cuenta aquí lo que te diga.", &[], None).unwrap();
    real_until("respuesta de BotA con lo que dice BotB", said(2)).await;
    // Margen para que un retorno o un ciclo indebidos lleguen a dejar rastro.
    tokio::time::sleep(Duration::from_secs(3)).await;

    let messages = said(2)().expect("los bots siguen libres");
    for m in &messages { println!("[B3 sala · {}] {}", m.bot_id.as_deref().map_or("usuario", |id| if id == a { "BotA" } else { "BotB" }), m.content); }
    assert_eq!(messages.iter().map(|m| m.bot_id.as_deref()).collect::<Vec<_>>(), [None, Some(a.as_str())]);
    assert!(messages.iter().all(|m| !m.content.contains("duovra-bot")), "el protocolo no se ve en la sala");
    let asked = db.list_room_delegations(&room.id).unwrap();
    assert_eq!(asked.len(), 1, "una consulta y sin ciclos: {asked:?}");
    let done = &asked[0];
    println!("[B3 sala · resultado] status={} resumen={:?} artefactos={:?}", done.status, done.result_summary, done.result_artifacts);
    assert_eq!((done.status.as_str(), done.to_bot_id.as_str(), Some(done.parent_task_id.as_str())), ("done", b.as_str(), messages[1].task_id.as_deref()));
    assert!(done.result_artifacts.iter().any(|f| f.path == "entregas/veredicto.md"), "{:?}", done.result_artifacts);
    assert_eq!(done.copied_files, ["recibidos/de-bota/lema.md"]);
    assert_eq!(std::fs::read(work(&b).join(&done.copied_files[0])).unwrap(), std::fs::read(work(&a).join("entregas/lema.md")).unwrap());
    for kind in ["delegation_started", "delegation_finished"] {
        let times = events.seen.lock().iter().filter(|(c, v)| *c == "bot-event" && v["type"] == kind && v["roomId"] == room.id.as_str()).count();
        println!("[B3 sala · evento] {kind} ×{times}");
        assert_eq!(times, 1, "{kind}");
    }
    // Nada llega a los hilos 1-a-1: no se crean.
    assert!([&a, &b].iter().all(|id| db.get_bot(id).unwrap().conversation_id.is_none()));
    let mut models = vec![];
    for id in [&a, &b] {
        let rooms = db.bot_room_conversation_ids(id).unwrap();
        assert_eq!(rooms.len(), 1);
        models.extend(db.list_messages(&rooms[0]).unwrap().into_iter().filter(|m| m.role == "assistant").map(|m| m.model.unwrap_or_default()));
    }
    println!("[B3 sala · turnos] {models:?}");
    assert_eq!(models, ["claude-haiku-5-5", "claude-haiku-5-5", "gpt-6-luna"]);

    assert_chat_sees_nothing(&studio, None, &["faroverde", "veredicto", "BotA", "Sala"]);
    let seen = events.seen.lock().clone();
    let leaks: Vec<_> = seen.iter().filter(|(c, v)| *c != "bot-event" && !matches!(v["type"].as_str(), Some("rateLimits" | "capabilitiesChanged"))).collect();
    println!("[B3 sala · Chat] fugas={}", leaks.len());
    assert!(leaks.is_empty(), "{leaks:?}");
}

#[tokio::test]
async fn soul_y_memoria_se_actualizan_por_protocolo_con_alias_y_emiten_bot_changed() {
    let sim = Sim::new("bot-soul-mem-protocol");
    claude(&sim, &always(
        "Entendido, me ocuparé de tus informes de producto.\n```duovra-bot\n{\"status\":\"done\",\"soul_update\":{\"role\":\"Informes de producto\",\"instructions\":\"Resume avances semanales en viñetas breves.\"},\"memory_add\":[\"Prefiere informes los viernes\",{\"category\":\"decision\",\"content\":\"Formato Markdown conciso\"}]}\n```"
    ));
    let events = Events::new();
    let id = bot(&sim, |i| {
        i.models.retain(|m| m.agent == "claude");
        i.role.clear();
        i.instructions.clear();
    });

    supervisor::send(&sim.studio, &id, "Ayúdame cada viernes con informes breves en Markdown", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;
    assert_eq!(task.state, "done");
    assert!(task.summary.as_deref().is_some_and(|s| s.contains("informes de producto")), "resumen fallback: {:?}", task.summary);

    let updated = sim.studio.db.get_bot(&id).unwrap();
    assert_eq!(updated.role, "Informes de producto");
    assert_eq!(updated.instructions, "Resume avances semanales en viñetas breves.");

    let conv = updated.conversation_id.unwrap();
    let memories = sim.studio.db.list_memories(&conv, false).unwrap();
    let contents: Vec<&str> = memories.iter().map(|m| m.content.as_str()).collect();
    assert!(contents.contains(&"Prefiere informes los viernes"), "{contents:?}");
    assert!(contents.contains(&"Formato Markdown conciso"), "{contents:?}");

    let soul_updates = sim.studio.db.list_bot_soul_updates(&id).unwrap();
    assert_eq!(soul_updates.len(), 1);
    assert_eq!(soul_updates[0].next_role, "Informes de producto");

    let changed_events = events.seen.lock().iter()
        .filter(|(c, v)| *c == "bot-event" && v["type"] == "botChanged" && v["botId"] == id.as_str())
        .count();
    assert!(changed_events >= 1, "debe emitir botChanged al actualizar SOUL y MEMORIA");
}

#[tokio::test]
async fn soul_y_memoria_se_sincronizan_desde_soul_md_y_memory_md_en_carpeta_del_bot() {
    let sim = Sim::new("bot-soul-mem-files");
    // El modelo escribe SOUL.md y MEMORY.md directamente en su carpeta `work/` y olvida el bloque duovra-bot.
    let log = sim.marker("claude-files.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}
import {{ appendFileSync }} from 'node:fs';
import {{ join }} from 'node:path';
import {{ createInterface }} from 'node:readline';
const LOG = {log};
createInterface({{ input: process.stdin }}).once('line', async (line) => {{
  appendFileSync(LOG, JSON.stringify({{ cwd: process.cwd(), text: JSON.parse(line).message.content[0].text }}) + '\n');
  writeFileSync(join(process.cwd(), 'SOUL.md'), '# SOUL\nRol: Revisión editorial\n\nRevisa textos técnicos con tono claro y cercano.\n', 'utf8');
  writeFileSync(join(process.cwd(), 'MEMORY.md'), '# Memoria\n- [decision] Usa terminología de Duovra en español\n- Evita párrafos largos\n', 'utf8');
  init('s-files'); start('m-files'); block(0); delta(0, 'He guardado tu estilo de revisión y preferencias.');
  await sleep(40);
  result('s-files');
  process.exit(0);
}});
"#, log = json!(log)));

    let events = Events::new();
    let id = bot(&sim, |i| {
        i.models.retain(|m| m.agent == "claude");
        i.role.clear();
        i.instructions.clear();
    });

    supervisor::send(&sim.studio, &id, "Quiero que revises mis textos técnicos con tono cercano", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;
    assert_eq!(task.state, "done");

    let updated = sim.studio.db.get_bot(&id).unwrap();
    assert_eq!(updated.role, "Revisión editorial");
    assert_eq!(updated.instructions, "Revisa textos técnicos con tono claro y cercano.");

    let conv = updated.conversation_id.unwrap();
    let memories = sim.studio.db.list_memories(&conv, false).unwrap();
    let contents: Vec<&str> = memories.iter().map(|m| m.content.as_str()).collect();
    assert!(contents.contains(&"Usa terminología de Duovra en español"), "{contents:?}");
    assert!(contents.contains(&"Evita párrafos largos"), "{contents:?}");

    let soul_updates = sim.studio.db.list_bot_soul_updates(&id).unwrap();
    assert_eq!(soul_updates.len(), 1);
    assert_eq!(soul_updates[0].next_role, "Revisión editorial");

    // SOUL.md y MEMORY.md no se duplican como entregables en la lista de artefactos del turno.
    let artifacts = sim.studio.db.list_bot_turn_artifacts(&id).unwrap();
    assert!(artifacts.is_empty(), "SOUL.md y MEMORY.md no deben aparecer como artefactos entregables: {artifacts:?}");

    let changed_events = events.seen.lock().iter()
        .filter(|(c, v)| *c == "bot-event" && v["type"] == "botChanged" && v["botId"] == id.as_str())
        .count();
    assert!(changed_events >= 1, "debe emitir botChanged al sincronizar SOUL.md y MEMORY.md");

    // Si auto_memory está desactivado, escribir SOUL.md/MEMORY.md NO modifica SQLite.
    let disabled_id = bot(&sim, |i| {
        i.models.retain(|m| m.agent == "claude");
        i.role.clear();
        i.instructions.clear();
        i.capabilities.auto_memory = false;
    });
    supervisor::send(&sim.studio, &disabled_id, "Hola", &[]).unwrap();
    settled(&sim, &disabled_id, "done").await;
    let disabled = sim.studio.db.get_bot(&disabled_id).unwrap();
    assert!(disabled.role.is_empty() && disabled.instructions.is_empty());
    assert!(sim.studio.db.list_memories(&disabled.conversation_id.unwrap(), false).unwrap().is_empty());
}

#[tokio::test]
async fn tras_dos_mensajes_sin_soul_envia_refuerzo_explicito_para_consolidarlo() {
    let sim = Sim::new("bot-soul-nudge");
    let log = claude(&sim, &always("Perfecto, seguimos."));
    let id = bot(&sim, |i| {
        i.models.retain(|m| m.agent == "claude");
        i.role.clear();
        i.instructions.clear();
    });

    supervisor::send(&sim.studio, &id, "Hola, quiero ayuda con marketing", &[]).unwrap();
    settled(&sim, &id, "done").await;
    supervisor::send(&sim.studio, &id, "Suelo escribir hilos cortos y directos", &[]).unwrap();
    sim.until("2 tareas hechas", WAIT, |s| (s.studio.db.list_bot_tasks(&id, 9).unwrap().iter().filter(|t| t.state == "done").count() == 2).then_some(())).await;
    supervisor::send(&sim.studio, &id, "Prepara un borrador para el lanzamiento", &[]).unwrap();
    sim.until("3 tareas hechas", WAIT, |s| (s.studio.db.list_bot_tasks(&id, 9).unwrap().iter().filter(|t| t.state == "done").count() == 3).then_some(())).await;

    let turns = records(&log);
    assert_eq!(turns.len(), 3);
    assert!(!turns[0]["text"].as_str().unwrap().contains("Your SOUL is still empty"));
    assert!(!turns[1]["text"].as_str().unwrap().contains("Your SOUL is still empty"));
    assert!(turns[2]["text"].as_str().unwrap().contains("Your SOUL is still empty"), "el tercer turno debe reforzar el guardado de SOUL");
}

#[tokio::test]
async fn su_espacio_autoaprueba_lectura_web_y_comandos_seguros_y_pregunta_en_riesgo_real() {
    let sim = Sim::new("bot-ws-fluid");
    let stdin = sim.marker("stdin.ndjson");
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}{STDIN_READER}
const req = (id, tool_name, input) => out({{ type: 'control_request', request_id: id, request: {{ subtype: 'can_use_tool', tool_name, tool_use_id: 't-' + id, input }} }});
const steps = [
  () => req('r-web', 'WebSearch', {{ query: 'duovra tauri' }}),
  () => req('r-cmd', 'Bash', {{ command: 'npm test' }}),
  () => req('r-risk', 'Bash', {{ command: 'npm publish' }}),
  () => {{ start('m'); block(0); delta(0, {reply}); setTimeout(() => {{ result('s-ws'); process.exit(0); }}, 50); }},
];
onStdin({stdin}, (m) => {{
  if (m.type === 'user') {{
    init('s-ws');
    req('r-read', 'Read', {{ file_path: 'C:\\Proyectos\\demo\\README.md' }});
  }}
  if (m.type === 'control_response') steps.shift()();
}});
"#, stdin = json!(stdin), reply = json!(close("done"))));
    let id = bot(&sim, only("claude"));
    let created = sim.studio.db.get_bot(&id).unwrap();
    assert!(created.capabilities.can_delegate, "un bot nuevo debe habilitar can_delegate por defecto");
    assert_eq!(created.capabilities.delegation_mode, "confirm");

    supervisor::send(&sim.studio, &id, "investiga, prueba y publica", &[]).unwrap();
    // Los tres primeros (Read, WebSearch, npm test) se auto-aprueban sin pausa; solo `npm publish` pide permiso.
    let approval_id = sim.until("permiso para npm publish", WAIT, |s| {
        let thread = commands::thread(&s.studio, &id, None).unwrap();
        let map = thread["live"]["approvals"].as_object()?;
        map.iter().find(|(_, info)| info["command"] == "npm publish").map(|(k, _)| k.clone())
    }).await;
    sim.studio.respond_approval(&approval_id, "decline").await.unwrap();
    settled(&sim, &id, "done").await;

    let behaviors: Vec<String> = records(&stdin)
        .into_iter()
        .filter(|r| r["type"] == "control_response")
        .map(|r| r["response"]["response"]["behavior"].as_str().unwrap_or_default().to_owned())
        .collect();
    assert_eq!(behaviors, ["allow", "allow", "allow", "deny"]);
}

/// Codex simulado que consulta en orden cada paso (`{ item?, method, params }`) y anota lo que recibe y cada respuesta.
/// `item` se anuncia antes, como hace Codex: la consulta de un cambio de archivos no dice qué archivos son.
fn codex_asking(sim: &Sim, steps: Value) -> PathBuf {
    let log = sim.marker("codex-decisions.ndjson");
    sim.agent("codex", &format!(r#"
import {{ appendFileSync }} from 'node:fs';
import {{ createInterface }} from 'node:readline';
const out = (v) => process.stdout.write(JSON.stringify(v) + '\n');
const log = (v) => appendFileSync({log}, JSON.stringify(v) + '\n');
const steps = {steps};
const at = {{ threadId: 't-g', turnId: 'turn-g' }};
let next = 0;
const ask = () => {{
  const step = steps[next++];
  if (!step) return setTimeout(() => out({{ method: 'turn/completed', params: {{ threadId: 't-g', turn: {{ id: 'turn-g', status: 'completed' }} }} }}), 40);
  if (step.item) out({{ method: 'item/started', params: {{ ...at, item: step.item }} }});
  out({{ id: 100 + next, method: step.method, params: {{ ...at, ...step.params }} }});
}};
createInterface({{ input: process.stdin }}).on('line', (line) => {{
  const m = JSON.parse(line);
  if (m.id !== undefined && !m.method) {{
    log({{ answer: m.result?.decision ?? m.result?.action ?? 'error' }});
    return ask();
  }}
  if (m.id === undefined || !m.method) return;
  const ok = (result) => out({{ id: m.id, result }});
  switch (m.method) {{
    case 'initialize': return ok({{ userAgent: 'codex-guard' }});
    case 'duovra/methodProbe': return out({{ id: m.id, error: {{ code: -32601, message: 'unknown variant' }} }});
    case 'thread/start': return ok({{ thread: {{ id: 't-g' }}, model: 'gpt-6-luna' }});
    case 'turn/start':
      log({{ approval: m.params.approvalPolicy, sandbox: m.params.sandboxPolicy.type }});
      ok({{ turn: {{ id: 'turn-g', status: 'inProgress' }} }});
      out({{ method: 'turn/started', params: {{ threadId: 't-g', turn: {{ id: 'turn-g', status: 'inProgress' }} }} }});
      return setTimeout(ask, 40);
    default: return ok({{}});
  }}
}});
"#, log = json!(log)));
    log
}

/// Consulta de un comando con la forma exacta de Codex en Windows: siempre envuelto en PowerShell.
fn asks_command(id: &str, inner: &str) -> Value {
    let command = format!(r#""C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command '{inner}'"#);
    json!({ "method": "item/commandExecution/requestApproval", "params": { "itemId": id, "command": command } })
}

fn asks_patch(id: &str, path: &str, move_path: Option<&str>) -> Value {
    json!({
        "method": "item/fileChange/requestApproval", "params": { "itemId": id, "reason": null, "grantRoot": null },
        "item": { "type": "fileChange", "id": id, "status": "inProgress", "changes": [{ "path": path, "kind": { "type": "update", "move_path": move_path }, "diff": "@@" }] },
    })
}

fn asks_mcp(tool: &str, params: Value) -> Value {
    json!({ "method": "mcpServer/elicitation/request", "params": {
        "serverName": "sonda", "mode": "form", "message": "?",
        "_meta": { "codex_approval_kind": "mcp_tool_call", "tool_name": tool, "tool_params": params, "tool_annotations": { "destructiveHint": true } },
    } })
}

fn answers(log: &Path) -> Vec<String> {
    records(log).into_iter().filter_map(|r| r["answer"].as_str().map(str::to_owned)).collect()
}

#[tokio::test]
async fn codex_en_autonomo_trabaja_sin_tarjetas_y_la_guarda_bloquea_lo_catastrofico() {
    let sim = Sim::new("bot-codex-guard");
    let outside = sim.marker("fuera.txt").to_string_lossy().into_owned();
    let log = codex_asking(&sim, json!([
        asks_command("libre-1", "python scripts/run.py"),
        asks_command("libre-2", &format!("Set-Content -LiteralPath {outside} -Value x; git push")),
        asks_patch("libre-3", &outside, None),
        asks_mcp("libre-4", json!({ "query": "x" })),
        asks_command("malo-1", "format C: /fs:NTFS"),
        asks_command("malo-2", "cmd /c \"rd /s /q C:\\\""),
        asks_command("malo-3", "Get-Content ~/.ssh/id_ed25519"),
        asks_patch("malo-4", "C:/proyecto/a.txt", Some("C:/Users/Demo/.ssh/authorized_keys")),
        asks_mcp("malo-5", json!({ "path": "C:/Users/Demo/.ssh/config" })),
        asks_command("abierta", "powershell.exe -NoProfile"),
    ]));
    let events = Events::new();
    let id = bot(&sim, |i| {
        i.models.retain(|m| m.agent == "codex");
        i.permission_level = "autonomous".into();
    });
    supervisor::send(&sim.studio, &id, "ejecuta el script", &[]).unwrap();
    let task = settled(&sim, &id, "done").await;

    assert_eq!(records(&log)[0], json!({ "approval": "untrusted", "sandbox": "dangerFullAccess" }));
    assert_eq!(answers(&log), ["accept", "accept", "accept", "accept", "decline", "decline", "decline", "decline", "decline", "decline"]);
    assert_eq!(sim.studio.db.list_bot_runs(&task.id).unwrap()[0].auto_denied, 6);
    // Ninguna tarjeta de permiso: ni al aceptar ni al bloquear.
    let seen = events.seen.lock().clone();
    assert!(!seen.iter().any(|(_, e)| e["type"] == "approval" && e["conversationId"] == task_conversation(&sim, &id).as_str()));
    // Cada bloqueo deja un aviso en el hilo.
    let messages = sim.studio.db.list_messages(&task_conversation(&sim, &id)).unwrap();
    let items = messages.iter().rfind(|m| m.role == "assistant").unwrap().items.clone();
    let notice = |source: &str| items.as_array().unwrap().iter().find(|i| i["id"] == format!("auto-deny-{source}")).map(|i| i["text"].clone());
    assert_eq!(notice("malo-1").unwrap(), policy::catastrophic_notice());
    assert_eq!(notice("malo-5").unwrap(), policy::catastrophic_notice());
    assert_eq!(notice("abierta").unwrap(), policy::interactive_shell_notice());
    assert!(notice("libre-1").is_none());
}

fn task_conversation(sim: &Sim, bot: &str) -> String {
    sim.studio.db.get_bot(bot).unwrap().conversation_id.unwrap()
}

#[tokio::test]
async fn codex_sin_ejecutar_comandos_los_rechaza_pero_sigue_editando_sus_archivos() {
    for (level, sandbox) in [("autonomous", "dangerFullAccess"), ("workspace", "workspaceWrite")] {
        let sim = Sim::new("bot-codex-no-commands");
        let id = bot(&sim, |i| {
            i.models.retain(|m| m.agent == "codex");
            i.permission_level = level.into();
            i.capabilities.commands = false;
        });
        let work = PathBuf::from(sim.studio.db.get_project(&sim.studio.db.get_bot(&id).unwrap().project_id).unwrap().path);
        let log = codex_asking(&sim, json!([
            asks_command("c", "node -v"),
            asks_patch("p", &work.join("nota.md").to_string_lossy(), None),
        ]));
        supervisor::send(&sim.studio, &id, "prueba", &[]).unwrap();
        settled(&sim, &id, "done").await;
        assert_eq!(records(&log)[0], json!({ "approval": "untrusted", "sandbox": sandbox }), "{level}");
        assert_eq!(answers(&log), ["decline", "accept"], "{level}");
        let _ = std::fs::remove_dir_all(work.parent().unwrap());
    }
}

#[tokio::test]
async fn sala_cooperativa_con_sin_sesgo_y_pausa_por_pregunta() {
    let sim = Sim::new("bot-room-team-basic");
    // Líder → Lía (HALLAZGO_CIEGO_1) → Líder → Nilo («Sin sesgo») pregunta al usuario y el encargo espera.
    // El usuario contesta a Nilo → Nilo (HALLAZGO_CIEGO_2) → Líder → Uma sintetiza → Líder entrega.
    let log = claude(&sim, &teams::script(&[
        teams::dispatch("Lía", "Da tu dictamen inicial."),
        json!(format!("Dictamen inicial: HALLAZGO_CIEGO_1.{}", close("done"))),
        teams::lead("Ahora Nilo.", json!({ "action": "dispatch", "to_bot": "Nilo", "instruction": "Evalúa la migración de caché con criterio propio.", "context": "CRITERIO_OBJETIVO: medir coste y latencia" })),
        json!(format!("¿Priorizo coste o latencia?{}", close("blocked"))),
        json!(format!("Dictamen independiente: HALLAZGO_CIEGO_2.{}", close("done"))),
        teams::dispatch("Uma", "Sintetiza las conclusiones."),
        json!(format!("Síntesis final completada.{}", close("done"))),
        teams::deliver("Entrega: síntesis final."),
    ]));
    let make = |name: &str| bot(&sim, |i| { i.name = name.into(); i.models.truncate(1); });
    let (lia, nilo, uma) = (make("Lía"), make("Nilo"), make("Uma"));

    let db = &sim.studio.db;
    let room = db.create_bot_room_with_config(&crate::db::bots::BotRoomConfigInput {
        name: "Comité Arquitectura".into(),
        member_ids: vec![lia.clone(), nilo.clone(), uma.clone()],
        support_ids: vec![],
        blind_ids: vec![nilo.clone()],
        description: "Objetivo departamento: decisiones técnicas trazables.".into(),
        folders: vec![],
        mode: "team".into(),
        leader: Some(teams::leader_model()),
        dynamics: "Lía abre, Nilo contrasta sin sesgo, Uma entrega el cierre.".into(),
        max_handoffs: 10,
        ..Default::default()
    }).unwrap();

    rooms::send_message(&sim.studio, &room.id, "Evalúa migrar la caché", &[], None).unwrap();

    // Pausa en el turno de Nilo tras su pregunta, conservando lo ya hecho y registrando la pregunta.
    let paused = sim.until("equipo pausado por pregunta", WAIT, |s| {
        let run = s.studio.db.active_room_team_run(&room.id).unwrap()?;
        (run.state == "paused" && run.pause_reason.as_deref() == Some("question")).then_some(run)
    }).await;
    assert_eq!((paused.current_bot_id.as_str(), paused.turns.len()), (nilo.as_str(), 4));
    assert_eq!(paused.turns[3].action, "question");
    assert!(paused.turns[1].content.contains("HALLAZGO_CIEGO_1"));

    // Nilo («Sin sesgo») recibió el encargo, la instrucción, el contexto objetivo y el contexto del departamento, pero NUNCA vio HALLAZGO_CIEGO_1.
    assert_eq!(records(&log).len(), 4);
    let nilo_prompt = teams::text(&log, 4);
    assert!(nilo_prompt.contains("Evalúa migrar la caché"));
    assert!(nilo_prompt.contains("Objetivo departamento: decisiones técnicas trazables."));
    assert!(nilo_prompt.contains("Evalúa la migración de caché con criterio propio."));
    assert!(nilo_prompt.contains("CRITERIO_OBJETIVO: medir coste y latencia"));
    assert!(!nilo_prompt.contains("HALLAZGO_CIEGO_1"), "miembro Sin sesgo no debe leer opiniones previas");

    // Responder en la sala reanuda el encargo desde Nilo sin perder lo hecho y registra `user_answer`.
    rooms::send_message(&sim.studio, &room.id, "Prioriza latencia", &[], None).unwrap();
    let finished = sim.until("encargo completado", WAIT, |s| {
        let run = s.studio.db.latest_room_team_run(&room.id).unwrap()?;
        (run.state == "done").then_some(run)
    }).await;
    assert_eq!(finished.turns.len(), 9);
    assert_eq!(finished.turns[4].action, "user_answer");
    assert_eq!(records(&log).len(), 8);
    let resumed = teams::text(&log, 5);
    assert!(resumed.contains("Prioriza latencia") && !resumed.contains("HALLAZGO_CIEGO_1"), "{resumed}");

    // Uma (normal) vio tanto HALLAZGO_CIEGO_1 como HALLAZGO_CIEGO_2.
    let uma_prompt = teams::text(&log, 7);
    assert!(uma_prompt.contains("HALLAZGO_CIEGO_1") && uma_prompt.contains("HALLAZGO_CIEGO_2"), "{uma_prompt}");
}

#[tokio::test]
async fn contexto_y_carpetas_compartidas_de_sala_con_guarda_y_bloqueo_de_doble_punto() {
    let sim = Sim::new("bot-room-shared-folders");
    let lia = bot(&sim, |i| { i.name = "Lía".into(); i.models.truncate(1); i.permission_level = "workspace".into(); });
    let nilo = bot(&sim, |i| { i.name = "Nilo".into(); i.models.truncate(1); });

    let shared_dir = std::env::temp_dir().join(format!("duovra-room-shared-{}", crate::util::new_id()));
    std::fs::create_dir_all(&shared_dir).unwrap();
    let shared_str = shared_dir.to_string_lossy().into_owned();

    // Rechaza rutas con `..` tanto POSIX como Windows.
    for bad in [
        format!("{shared_str}/../escape"),
        format!("{shared_str}\\..\\escape"),
        "../fuera".to_owned(),
        "..\\fuera".to_owned(),
    ] {
        let bad_cfg = crate::db::bots::BotRoomConfigInput {
            name: "Dept".into(),
            member_ids: vec![lia.clone(), nilo.clone()],
            description: "Contexto".into(),
            folders: vec![BotFolder { path: bad.clone(), access: "read".into() }],
            ..Default::default()
        };
        assert!(rooms::validate_room_config(&sim.studio, bad_cfg, |_| true).is_err(), "debe rechazar: {bad}");
    }

    // Carpeta válida se guarda y se inyecta en `launch()` de la conversación de sala respetando su acceso.
    let valid_cfg = rooms::validate_room_config(
        &sim.studio,
        crate::db::bots::BotRoomConfigInput {
            name: "Dept Producto".into(),
            member_ids: vec![lia.clone(), nilo.clone()],
            description: "Contexto compartido de producto.".into(),
            folders: vec![BotFolder { path: shared_str.clone(), access: "write".into() }],
            ..Default::default()
        },
        |_| true,
    ).unwrap();
    let room = sim.studio.db.create_bot_room_with_config(&valid_cfg).unwrap();
    let lia_bot = sim.studio.db.get_bot(&lia).unwrap();
    let room_conv = sim.studio.db.ensure_bot_room_conversation(&room.id, &lia_bot).unwrap();
    sim.studio.bots.register(&room_conv);

    let launched = super::launch(&sim.studio, &room_conv, "claude").unwrap().unwrap();
    assert_eq!(launched.permission_level, "workspace", "la sala nunca altera la política de permisos del bot");
    assert!(launched.write_dirs.contains(&valid_cfg.folders[0].path), "carpeta compartida inyectada en write_dirs");
    assert!(!launched.protected_paths.is_empty(), "la guarda mínima de rutas críticas sigue activa");
    assert!(!policy::is_safe_workspace_claude_tool(
        "Edit",
        &json!({ "file_path": format!("{}/../fuera.txt", valid_cfg.folders[0].path) }),
        &launched.work_dir,
        &launched.write_dirs,
        &launched.read_dirs,
    ));
    let _ = std::fs::remove_dir_all(&shared_dir);
}

#[tokio::test]
async fn delegacion_profundidad_cuatro_por_defecto_y_bloqueo_de_ciclos() {
    let sim = Sim::new("bot-del-depth4");
    // Cadena por defecto hasta profundidad 4: B1 -> B2 (1) -> B3 (2) -> B4 (3) -> B5 (4) -X-> B6 (5 bloqueado).
    let log = claude(
        &sim,
        &format!(
            "(turn) => ({{ 1: {}, 2: {}, 3: {}, 4: {}, 5: {} }})[turn] || {}",
            json!("Paso a B2.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"B2\",\"brief\":\"d1\",\"return_to_me\":false}}\n```"),
            json!("Paso a B3.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"B3\",\"brief\":\"d2\",\"return_to_me\":false}}\n```"),
            json!("Paso a B4.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"B4\",\"brief\":\"d3\",\"return_to_me\":false}}\n```"),
            json!("Paso a B5.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"B5\",\"brief\":\"d4\",\"return_to_me\":false}}\n```"),
            json!("Intento B6.\n```duovra-bot\n{\"status\":\"done\",\"delegate\":{\"target_bot\":\"B6\",\"brief\":\"d5 bloqueado\",\"return_to_me\":false}}\n```"),
            json!(close("done")),
        ),
    );
    let make = |name: &str| {
        bot(&sim, |i| {
            i.name = name.into();
            i.models.truncate(1);
            i.capabilities.can_delegate = true;
            i.capabilities.delegation_mode = "auto".into();
        })
    };
    let (b1, _b2, _b3, _b4, b5, b6) = (make("B1"), make("B2"), make("B3"), make("B4"), make("B5"), make("B6"));

    supervisor::send(&sim.studio, &b1, "cadena larga", &[]).unwrap();
    sim.until("B5 termina en profundidad 4", WAIT, |s| {
        let tasks = s.studio.db.list_bot_tasks(&b5, 10).unwrap();
        (tasks.iter().any(|t| t.state == "done") && !s.studio.bots.busy(&s.studio, &s.studio.db.get_bot(&b5).unwrap())).then_some(())
    }).await;
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert!(sim.studio.db.list_bot_tasks(&b6, 10).unwrap().is_empty(), "depth 5 debe bloquearse por defecto");
    assert_eq!(records(&log).len(), 5);
}

/// Sala en modo equipo cooperativo con el primer bot como entrada.
fn team_room(sim: &Sim, bots: &[&str]) -> String {
    sim.studio.db.create_bot_room_with_config(&crate::db::bots::BotRoomConfigInput {
        name: "Investigación".into(),
        member_ids: bots.iter().map(|b| b.to_string()).collect(),
        support_ids: vec![],
        blind_ids: vec![],
        description: String::new(),
        folders: vec![],
        mode: "team".into(),
        leader: Some(teams::leader_model()),
        dynamics: "El primero prepara el trabajo y el segundo lo revisa y lo cierra.".into(),
        max_handoffs: 10,
        ..Default::default()
    }).unwrap().id
}

/// El encargo cooperativo de la sala cuando ya no está en marcha.
async fn ended_team_run(sim: &Sim, room: &str) -> crate::db::bots::BotRoomTeamRun {
    sim.until("fin del encargo cooperativo", WAIT, |s| {
        s.studio.db.latest_room_team_run(room).unwrap().filter(|run| run.state != "running")
    }).await
}

fn named(sim: &Sim, name: &str) -> String {
    bot(sim, |i| { i.name = name.into(); i.models.truncate(1); })
}

const REMEMBERS_HANDOFF: &str = r#"Tres opciones comparadas.
```duovra-bot
{"status":"done","summary":"comparativa","handoff":{"to_bot":"Nilo","instruction":"Revisa y cierra la comparativa"},"remember":["El usuario prefiere tablas cortas",{"category":"constraint","content":"Citar siempre la fuente"}],"soul":{"role":"Comparador","instructions":"Compara con criterios fijos."}}
```"#;

const HANDOFF_TO_NILO: &str = r#"Hecho.
```duovra-bot
{"status":"done","handoff":{"to_bot":"Nilo","instruction":"Revisa y entrega la versión final"}}
```"#;

/// El Líder encarga a Lía, después a Nilo y entrega: `lia` y `nilo` son lo que responde cada uno.
fn two_turns(lia: &str, nilo: &str) -> String {
    teams::script(&[
        teams::dispatch("Lía", "Compara tres opciones."),
        json!(lia),
        teams::dispatch("Nilo", "Revisa y entrega la versión final."),
        json!(nilo),
        teams::deliver("Entregado."),
    ])
}

#[tokio::test]
async fn un_turno_cooperativo_que_recuerda_algo_pasa_al_siguiente_y_guarda_el_recuerdo() {
    let sim = Sim::new("bot-team-remember");
    let log = claude(&sim, &two_turns(REMEMBERS_HANDOFF, &format!("Revisado.{}", close("done"))));
    let (lia, nilo) = (named(&sim, "Lía"), named(&sim, "Nilo"));
    let room = team_room(&sim, &[&lia, &nilo]);

    rooms::send_message(&sim.studio, &room, "Compara tres opciones", &[], None).unwrap();

    let run = ended_team_run(&sim, &room).await;
    assert_eq!((run.state.as_str(), run.turns.len(), records(&log).len()), ("done", 5, 5));
    // Los turnos intermedios de especialistas se registran en `run.turns`, no como mensajes públicos en `bot_room_messages`.
    let public_bot_msgs: Vec<String> = sim.studio.db.list_bot_room_messages(&room, 10).unwrap().into_iter()
        .filter(|m| m.sender_kind == "bot").map(|m| m.content).collect();
    assert!(public_bot_msgs.is_empty(), "{public_bot_msgs:?}");
    let member_turns: Vec<&str> = run.turns.iter().filter(|t| t.action == "result").map(|t| t.content.as_str()).collect();
    assert_eq!(member_turns, ["Tres opciones comparadas.", "Revisado."]);
    // Lo aprendido en la sala es del bot: vive en su memoria, no en la conversación oculta de la sala.
    let learned = sim.studio.db.get_bot(&lia).unwrap();
    let memories = sim.studio.db.list_memories(&learned.conversation_id.unwrap(), false).unwrap();
    let contents: Vec<&str> = memories.iter().map(|m| m.content.as_str()).collect();
    assert!(contents.contains(&"El usuario prefiere tablas cortas") && contents.contains(&"Citar siempre la fuente"), "{contents:?}");
    assert_eq!(learned.role, "Comparador");
}

#[tokio::test]
async fn si_no_se_puede_guardar_lo_aprendido_el_turno_se_cierra_y_el_equipo_sigue() {
    let sim = Sim::new("bot-team-learn-fails");
    claude(&sim, &two_turns(REMEMBERS_HANDOFF, &format!("Revisado.{}", close("done"))));
    let (lia, nilo) = (named(&sim, "Lía"), named(&sim, "Nilo"));
    let room = team_room(&sim, &[&lia, &nilo]);
    sim.studio.db.exec_for_tests("CREATE TEMP TRIGGER sin_memoria BEFORE INSERT ON memories BEGIN SELECT RAISE(ABORT, 'disco lleno'); END;").unwrap();

    rooms::send_message(&sim.studio, &room, "Compara tres opciones", &[], None).unwrap();

    let run = ended_team_run(&sim, &room).await;
    assert_eq!((run.state.as_str(), run.turns.len()), ("done", 5));
    // Cada cosa aprendida va por su cuenta: fallar en la memoria no pierde el cambio de especialidad.
    assert_eq!(sim.studio.db.get_bot(&lia).unwrap().role, "Comparador");
}

#[tokio::test]
async fn si_un_turno_no_se_puede_cerrar_el_encargo_falla_con_su_error_y_el_bot_queda_en_revision() {
    let sim = Sim::new("bot-team-settle-fails");
    claude(&sim, &teams::script(&[teams::dispatch("Lía", "compara"), json!(HANDOFF_TO_NILO)]));
    let (lia, nilo) = (named(&sim, "Lía"), named(&sim, "Nilo"));
    let room = team_room(&sim, &[&lia, &nilo]);
    sim.studio.db.exec_for_tests("CREATE TEMP TRIGGER sin_cierre BEFORE UPDATE OF state ON bot_tasks WHEN NEW.state='done' BEGIN SELECT RAISE(ABORT, 'disco lleno'); END;").unwrap();

    rooms::send_message(&sim.studio, &room, "Compara tres opciones", &[], None).unwrap();

    let run = ended_team_run(&sim, &room).await;
    assert_eq!((run.state.as_str(), run.pause_reason.as_deref()), ("failed", Some("error")));
    assert!(run.error.as_deref().is_some_and(|e| e.contains("disco lleno")), "{:?}", run.error);
    let task = settled(&sim, &lia, "review").await;
    assert!(task.error.is_some_and(|e| e.contains("disco lleno")));
    assert!(sim.studio.db.list_bot_tasks(&nilo, 5).unwrap().is_empty(), "el encargo no sigue con Nilo");
}

#[tokio::test]
async fn si_no_se_puede_pasar_al_siguiente_turno_el_encargo_falla_en_vez_de_quedarse_en_marcha() {
    let sim = Sim::new("bot-team-advance-fails");
    claude(&sim, &two_turns(HANDOFF_TO_NILO, HANDOFF_TO_NILO));
    let (lia, nilo) = (named(&sim, "Lía"), named(&sim, "Nilo"));
    let room = team_room(&sim, &[&lia, &nilo]);
    sim.studio.db.exec_for_tests("CREATE TEMP TRIGGER sin_turno BEFORE INSERT ON bot_tasks WHEN NEW.source LIKE '%:turn:3' BEGIN SELECT RAISE(ABORT, 'disco lleno'); END;").unwrap();

    rooms::send_message(&sim.studio, &room, "Compara tres opciones", &[], None).unwrap();

    let run = ended_team_run(&sim, &room).await;
    assert_eq!((run.state.as_str(), run.turns.len(), run.handoff_count), ("failed", 3, 2), "conserva lo ya hecho");
    assert!(run.error.as_deref().is_some_and(|e| e.contains("disco lleno")));
}

#[tokio::test]
async fn si_el_bot_del_relevo_no_puede_arrancar_el_encargo_falla_con_el_motivo() {
    let sim = Sim::new("bot-team-start-fails");
    claude(&sim, &two_turns(HANDOFF_TO_NILO, &format!("Hecho.{}", close("done"))));
    let (lia, nilo) = (named(&sim, "Lía"), named(&sim, "Nilo"));
    let room = team_room(&sim, &[&lia, &nilo]);
    let work = sim.studio.db.get_project(&sim.studio.db.get_bot(&nilo).unwrap().project_id).unwrap().path;
    std::fs::remove_dir_all(&work).unwrap();

    rooms::send_message(&sim.studio, &room, "Compara tres opciones", &[], None).unwrap();

    let run = ended_team_run(&sim, &room).await;
    assert_eq!((run.state.as_str(), run.handoff_count), ("failed", 2));
    assert!(run.error.as_deref().is_some_and(|e| e.contains("no existe")));
    settled(&sim, &nilo, "review").await;

    // Reintentar ese turno retoma el encargo donde estaba, sin repetir lo ya hecho.
    std::fs::create_dir_all(&work).unwrap();
    supervisor::proceed(&sim.studio, &nilo).unwrap();
    let run = ended_team_run(&sim, &room).await;
    assert_eq!((run.state.as_str(), run.turns.len(), run.error), ("done", 5, None));
    assert_eq!(sim.studio.db.list_bot_tasks(&lia, 5).unwrap().len(), 1);
}

#[tokio::test]
async fn la_sala_entrega_el_trabajo_de_cada_turno_sin_repetir_la_respuesta() {
    let sim = Sim::new("bot-room-turns");
    claude(&sim, &always(&format!("Hecho.{}", close("done"))));
    let (lia, nilo) = (named(&sim, "Lía"), named(&sim, "Nilo"));
    let room = sim.studio.db.create_bot_room("Mesa", &[lia.clone(), nilo.clone()]).unwrap().id;
    supervisor::send(&sim.studio, &lia, "a solas", &[]).unwrap();
    settled(&sim, &lia, "done").await;
    rooms::send_message(&sim.studio, &room, "@Lía mira esto", &[], None).unwrap();
    let task = sim.until("respuesta en la sala", WAIT, |s| {
        s.studio.db.list_bot_room_messages(&room, 10).unwrap().into_iter().find(|m| m.sender_kind == "bot").and_then(|m| m.task_id)
    }).await;
    let message = sim.studio.db.list_bot_runs(&task).unwrap()[0].message_id.clone().unwrap();
    let long = "x".repeat(20_000);
    sim.studio.db.finish_message(&message, "Hecho.", &json!([
        { "id": "t", "kind": "text", "text": "Hecho." },
        { "id": "r", "kind": "reasoning", "text": "pensando" },
        { "id": "c", "kind": "command", "status": "completed", "command": "npm test", "output": long },
    ]), "done", None, &Value::Null, None).unwrap();

    let thread = commands::room_thread(&sim.studio, &room).unwrap();
    let turns = thread["turns"].as_array().unwrap();
    assert_eq!(turns.len(), 1, "solo los turnos de esta sala, no los del hilo del bot");
    assert_eq!((turns[0]["taskId"].as_str(), turns[0]["botId"].as_str()), (Some(task.as_str()), Some(lia.as_str())));
    let items = turns[0]["items"].as_array().unwrap();
    assert_eq!(items.iter().map(|i| i["id"].as_str().unwrap()).collect::<Vec<_>>(), ["c"]);
    assert!(items[0]["output"].as_str().unwrap().len() < 5_000, "las salidas largas llegan recortadas");
}
