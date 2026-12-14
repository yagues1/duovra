//! Contrato del Chat fijado sobre la 1.0.33, antes de añadir Bots. Estas pruebas no deben cambiar
//! para que Bots funcione: si una falla, el Chat ha dejado de comportarse como antes.
//!
//! Con CLIs simuladas: fija lo que Duovra envía y emite, no verifica a ningún proveedor.
use super::sim_tests::{app, Sim, CLAUDE_PRELUDE};
use super::*;
use std::time::Duration;
use tauri::Listener;

const WAIT: Duration = Duration::from_secs(20);

/// Simulador de Claude que registra argumentos, carpeta y entrada de cada proceso.
const CLAUDE_RECORDER: &str = r#"
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).once('line', async (line) => {
  appendFileSync(LOG, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), message: JSON.parse(line) }) + '\n');
  init('s-base'); start('m-base'); block(0); delta(0, 'respuesta');
  await sleep(150);
  result('s-base');
  process.exit(0);
});
"#;

/// App Server simulado que registra los parámetros de hilos y turnos.
const CODEX_RECORDER: &str = r#"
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
    case 'initialize': return ok({ userAgent: 'codex-baseline' });
    case 'duovra/methodProbe': return out({ id: m.id, error: { code: -32601, message: 'unknown variant' } });
    case 'thread/start': return ok({ thread: { id: 't-base' }, model: 'gpt-6-luna' });
    case 'turn/start': {
      const threadId = m.params.threadId, id = 'turn-' + (++turns);
      ok({ turn: { id, status: 'inProgress' } });
      out({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } });
      setTimeout(() => out({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed' } } }), 100);
      return;
    }
    default: return ok({});
  }
});
"#;

fn records(path: &std::path::Path) -> Vec<Value> {
    std::fs::read_to_string(path).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
}

/// Conversación propia: el `App` de pruebas se comparte y los eventos se filtran por su identificador.
fn conversation(sim: &Sim, title: &str) -> String {
    sim.studio.db.create_conversation(&new_id(), &sim.project, Some(title)).unwrap().id
}

async fn turn(sim: &Sim, conversation: &str, agent: &str, text: &str, permissions: Value) -> crate::db::Message {
    let mut req = sim.request(conversation, agent, text);
    req.permissions = serde_json::from_value(permissions).unwrap();
    let started = sim.studio.send(req).unwrap();
    let id = started["assistantMessage"]["id"].as_str().unwrap().to_owned();
    sim.until("fin del turno", WAIT, |s| {
        let m = s.message(&id);
        (m.status != "running" && s.studio.active_runs().is_empty()).then_some(m)
    }).await
}

#[tokio::test]
async fn claude_recibe_exactamente_los_argumentos_de_siempre() {
    let sim = Sim::new("base-claude");
    let log = sim.marker("claude.ndjson");
    sim.agent("claude", &format!("const LOG = {};\n{CLAUDE_PRELUDE}{CLAUDE_RECORDER}", json!(log)));
    for mode in ["manual", "acceptEdits", "auto"] {
        let conv = conversation(&sim, "Base");
        assert_eq!(turn(&sim, &conv, "claude", "hola base", json!({ "mode": mode })).await.status, "done");
        let seen = records(&log).pop().unwrap();
        assert_eq!(seen["argv"], json!([
            "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--include-partial-messages", "--permission-prompts", "host", "--permission-prompt-tool", "stdio",
            "--permission-mode", mode, "--model", "haiku", "--settings", "{\"showThinkingSummaries\":true}",
        ]));
        let cwd = std::fs::canonicalize(seen["cwd"].as_str().unwrap()).unwrap();
        assert_eq!(cwd, std::fs::canonicalize(sim.dir.join("project")).unwrap());
        // Primer turno sin memoria ni historial: el proveedor recibe solo el texto del usuario.
        assert_eq!(seen["message"]["message"]["content"], json!([{ "type": "text", "text": "hola base" }]));
    }
}

#[tokio::test]
async fn codex_recibe_exactamente_los_parametros_de_siempre() {
    let sim = Sim::new("base-codex");
    let log = sim.marker("codex.ndjson");
    sim.agent("codex", &format!("const LOG = {};\n{CODEX_RECORDER}", json!(log)));
    let conv = conversation(&sim, "Base");
    let ask = json!({ "sandbox": "workspace-write", "approval": "on-request" });
    for (text, permissions) in [("uno", &ask), ("dos", &ask), ("tres", &json!({ "sandbox": "read-only", "approval": "never" })), ("cuatro", &ask)] {
        assert_eq!(turn(&sim, &conv, "codex", text, permissions.clone()).await.status, "done");
    }
    let seen = records(&log);
    let methods: Vec<_> = seen.iter().map(|r| r["method"].as_str().unwrap()).collect();
    assert_eq!(methods, ["thread/start", "turn/start", "turn/start", "turn/start", "turn/start"]);
    let cwd = sim.dir.join("project").to_string_lossy().to_string();
    assert_eq!(seen[0]["params"], json!({ "model": "gpt-6-luna", "cwd": cwd, "approvalPolicy": "on-request", "sandbox": "workspace-write" }));
    let plain = |text: &str| json!({ "threadId": "t-base", "model": "gpt-6-luna", "input": [{ "type": "text", "text": text, "text_elements": [] }] });
    // Sin cambios de permisos, el turno no transmite ninguna política.
    assert_eq!(seen[1]["params"], plain("uno"));
    assert_eq!(seen[2]["params"], plain("dos"));
    let mut read_only = plain("tres");
    read_only["approvalPolicy"] = json!("never");
    read_only["sandboxPolicy"] = json!({ "type": "readOnly", "networkAccess": false });
    assert_eq!(seen[3]["params"], read_only);
    let mut workspace = plain("cuatro");
    workspace["approvalPolicy"] = json!("on-request");
    workspace["sandboxPolicy"] = json!({ "type": "workspaceWrite", "writableRoots": [], "networkAccess": false, "excludeTmpdirEnvVar": false, "excludeSlashTmp": false });
    assert_eq!(seen[4]["params"], workspace);
}

#[tokio::test]
async fn un_turno_del_chat_emite_los_eventos_de_siempre_por_run_event() {
    let sim = Sim::new("base-events");
    let log = sim.marker("claude.ndjson");
    sim.agent("claude", &format!("const LOG = {};\n{CLAUDE_PRELUDE}{CLAUDE_RECORDER}", json!(log)));
    let conv = conversation(&sim, "Base");
    let seen = Arc::new(Mutex::new(Vec::<Value>::new()));
    let sink = seen.clone();
    let listener = app().listen_any("run-event", move |event| {
        if let Ok(value) = serde_json::from_str(event.payload()) { sink.lock().push(value); }
    });
    let done = turn(&sim, &conv, "claude", "hola", json!({ "mode": "manual" })).await;
    let finished = |e: &Value| e["type"] == "finished" && e["conversationId"] == conv.as_str();
    sim.until("evento final", WAIT, |_| seen.lock().iter().any(finished).then_some(())).await;
    app().unlisten(listener);

    let all = seen.lock().clone();
    let end = all.iter().find(|e| finished(e)).unwrap();
    let run_id = end["runId"].clone();
    let own: Vec<&Value> = all.iter().filter(|e| e["conversationId"] == conv.as_str() || e["runId"] == run_id).collect();
    let mut kinds: Vec<&str> = Vec::new();
    for e in &own {
        let kind = e["type"].as_str().unwrap();
        if !kinds.contains(&kind) { kinds.push(kind); }
    }
    // Orden de aparición. Un envío directo no emite `started`: lo anuncia la respuesta del comando.
    assert_eq!(kinds, ["runReady", "session", "model", "item", "delta", "finished", "queueChanged"]);
    assert_eq!(own.iter().filter(|e| finished(e)).count(), 1);
    assert_eq!((end["status"].as_str(), end["message"]["id"].as_str()), (Some("done"), Some(done.id.as_str())));
    assert_eq!(end["message"]["content"], "respuesta");
}

#[tokio::test]
async fn una_conversacion_normal_aparece_en_listados_busqueda_y_estadisticas() {
    let sim = Sim::new("base-lists");
    let log = sim.marker("claude.ndjson");
    sim.agent("claude", &format!("const LOG = {};\n{CLAUDE_PRELUDE}{CLAUDE_RECORDER}", json!(log)));
    let conv = conversation(&sim, "Visible");
    turn(&sim, &conv, "claude", "palabraunica", json!({ "mode": "manual" })).await;
    let db = &sim.studio.db;
    assert!(db.list_projects().unwrap().iter().any(|p| p.id == sim.project));
    // Orden por actividad reciente: la conversación recién usada va primero.
    assert_eq!(db.list_conversations().unwrap()[0].id, conv);
    let found = db.search_conversations("palabraunica").unwrap();
    assert_eq!(found.iter().map(|f| f["conversationId"].as_str().unwrap()).collect::<Vec<_>>(), [conv.as_str()]);
    let filter = serde_json::from_value(json!({ "range": "all", "now": crate::util::now_ms() + 1000, "offsetMs": 0 })).unwrap();
    let stats = db.stats_overview(&filter).unwrap();
    assert_eq!(stats["projects"].as_array().unwrap().len(), 1);
    assert_eq!((&stats["projects"][0]["projectId"], &stats["projects"][0]["turns"]), (&json!(sim.project), &json!(1)));
}
