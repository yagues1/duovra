//! Duo Mode de extremo a extremo con proveedores sintéticos (1.0.13).
//!
//! Studio real, SQLite en una carpeta temporal, un repositorio Git de prueba y dos CLI simuladas:
//! Claude Code (stream-json) como arquitecto y revisor, y Codex App Server (JSON-RPC) como
//! constructor. Ningún proveedor real interviene: esto acredita la coordinación de Duovra, no la
//! integración con los modelos reales.

use super::*;
use crate::agents::sim_tests::{Sim, CLAUDE_PRELUDE};
use std::time::Duration;

/// Claude Code simulado. Cada invocación lee el primer mensaje y responde según la fase:
/// - `initialize` (catálogo, sin coste) → modelos.
/// - planificación → intenta `Write`, `Bash`, una herramienta MCP y un subagente (Duovra debe denegarlos) y entrega el plan.
/// - revisión → veredicto según el escenario y el número de revisión.
const CLAUDE_DUO: &str = r#"
import { createInterface } from 'node:readline';
import * as fsx from 'node:fs';
import { join } from 'node:path';
const appendFileSync = fsx.appendFileSync, readFileSync = fsx.readFileSync;
const count = (name) => { const f = join(DIR, 'n-' + name); let n = 0; try { n = Number(readFileSync(f, 'utf8')); } catch {} writeFileSync(f, String(n + 1)); return n + 1; };
const has = (s) => SCENARIO.split(',').includes(s);
const plan = {
  contract: 'duovra.duo.plan/1', objective: 'Crear hola.txt', scope: { in: ['hola.txt'], out: [] },
  functionalRequirements: [{ id: 'FR1', text: 'hola.txt contiene un saludo' }], technicalRequirements: [],
  constraints: ['Sin dependencias'], architectureDecisions: [], relevantFiles: [{ path: 'hola.txt', reason: 'nuevo' }],
  phases: [{ id: 'P1', title: 'Archivo', tasks: [{ id: 'T1', title: 'Crear hola.txt', files: ['hola.txt'] }] }],
  acceptanceCriteria: [{ id: 'AC1', text: 'Existe hola.txt' }], tests: [{ id: 'X1', description: 'Comprobar', command: 'npm test' }],
  risks: [], edgeCases: [], forbiddenOperations: ['git push'], pendingDecisions: has('blocking') ? [{ question: '¿Idioma?', blocking: true }] : [], completionConditions: [],
};
const review = (verdict, findings) => ({ contract: 'duovra.duo.review/1', verdict, scopeReviewed: ['hola.txt'],
  requirements: [{ id: 'AC1', status: 'met', evidence: 'hola.txt' }], findings, testsAssessment: 'ok', notReviewed: [] });
const major = [{ id: 'F1', severity: 'major', file: 'hola.txt', line: 1, description: 'Falta el signo de exclamación', impact: 'Requisito', evidence: 'hola.txt:1', fix: 'Añadirlo' }];
const rl = createInterface({ input: process.stdin });
let pending = null;
rl.on('line', async (line) => {
  const msg = JSON.parse(line);
  if (msg.type === 'control_request' && msg.request?.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { models: [
      { value: 'opus', displayName: 'Opus', resolvedModel: 'claude-opus-5-5', supportedEffortLevels: ['low', 'medium', 'high'] },
      { value: 'haiku', displayName: 'Haiku', resolvedModel: 'claude-haiku-5-5', supportedEffortLevels: ['low', 'medium', 'high'] },
    ] } } });
    return;
  }
  if (msg.type === 'control_response') { appendFileSync(LOG, JSON.stringify({ controlResponse: msg.response }) + '\n'); pending?.(); return; }
  if (msg.type !== 'user') return;
  const text = msg.message.content.map((c) => c.text ?? '').join('');
  appendFileSync(LOG, JSON.stringify({ args: process.argv.slice(2), text }) + '\n');
  const sid = 's-' + process.pid;
  init(sid); start('m-' + process.pid); block(0);
  // El motor de contexto antepone el historial: la fase es la del último marcador del mensaje.
  const markers = ['Corrección de formato', 'Fase de planificación', 'Fase de revisión'];
  const phase = markers.map((m) => [m, text.lastIndexOf(m)]).sort((a, b) => b[1] - a[1])[0];
  const is = (m) => phase[1] >= 0 && phase[0] === m;
  let body;
  if (is('Corrección de formato')) {
    body = text.slice(phase[1]).includes('informe de revisión') ? '```duo-review\n' + JSON.stringify(review('approved', [])) + '\n```' : '```duo-plan\n' + JSON.stringify(plan) + '\n```';
  } else if (is('Fase de planificación')) {
    // Intenta escribir: en una fase Duo de solo lectura, Duovra debe denegarlo.
    // También Bash, una herramienta MCP y un subagente: Duovra solo admite la lista blanca de lectura.
    const attempts = [['Write', { file_path: 'x.txt', content: 'x' }], ['Bash', { command: 'echo x > x.txt' }],
      ['mcp__qa__write', { value: 'x' }], ['Agent', { prompt: 'crea x.txt' }]];
    for (const [i, [tool_name, input]] of attempts.entries()) {
      await new Promise((resolve) => { pending = resolve; out({ type: 'control_request', request_id: 'w' + i, request: { subtype: 'can_use_tool', tool_name, tool_use_id: 'tu-w' + i, input } }); });
    }
    const n = count('plan');
    body = has('badplan') && n === 1 ? 'Aquí va el plan pero sin bloque.' : 'Plan listo.\n\n```duo-plan\n' + JSON.stringify(plan) + '\n```';
  } else if (is('Fase de revisión')) {
    const n = count('review');
    if (has('violation')) writeFileSync(join(process.cwd(), 'revisor.txt'), 'no debería');
    const verdict = has('alwaysmajor') ? review('changes_required', major)
      : has('cycle') && n === 1 ? review('changes_required', major)
      : has('notes') ? review('approved', [{ id: 'S1', severity: 'suggestion', description: 'Renombrar' }])
      // 1.0.14: el revisor aprueba con observaciones aunque un requisito queda a medias (caso real).
      : has('partial') && n === 1 ? { ...review('approved_with_notes', [{ id: 'M1', severity: 'minor', description: 'Texto sin pulir' }]),
          requirements: [{ id: 'AC1', status: 'partial', evidence: 'falta el signo' }] }
      : review('approved', []);
    body = 'Revisión hecha.\n\n```duo-review\n' + JSON.stringify(verdict) + '\n```';
  } else {
    body = 'respuesta';
  }
  for (let i = 0; i < body.length; i += 400) delta(0, body.slice(i, i + 400));
  await sleep(50);
  result(sid);
  process.exit(0);
});
"#;

/// Codex App Server simulado: crea o modifica `hola.txt` en el directorio del hilo, informa un
/// comando observado y cierra con el informe estructurado.
const CODEX_DUO: &str = r#"
import { createInterface } from 'node:readline';
import { appendFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const note = (method, params) => send({ method, params });
const has = (s) => SCENARIO.split(',').includes(s);
const turns = join(DIR, 'codex-turns');
let cwd = process.cwd();
let active = null;
const report = { contract: 'duovra.duo.report/1', completedTasks: ['T1'], filesModified: [], filesCreated: ['hola.txt'],
  testsRun: [{ command: 'npm test', result: 'passed' }], deviations: [], needsAuthorization: has('authorize') ? [{ operation: 'git push', reason: 'publicar' }] : [] };
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'turn/start' || m.method === 'turn/interrupt') appendFileSync(LOG, line + '\n');
  if (m.method === undefined || m.id === undefined) return;
  const ok = (result) => send({ id: m.id, result });
  const fail = (message) => send({ id: m.id, error: { code: -32600, message } });
  switch (m.method) {
    case 'initialize': return ok({ userAgent: 'codex-sim/0.0' });
    case 'turn/steer': return fail('thread not found');
    case 'duovra/methodProbe': return fail('unknown variant `duovra/methodProbe`');
    case 'collaborationMode/list': return ok({ data: [] });
    case 'account/read': return ok({ account: { type: 'chatgpt', email: 'qa-codex@qa.invalid', workspaceName: null } });
    case 'model/list': return ok({ data: [
      { model: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', description: '', supportedReasoningEfforts: [{ reasoningEffort: 'medium' }, { reasoningEffort: 'high' }], defaultReasoningEffort: 'high', isDefault: true, inputModalities: ['text'] },
      { model: 'gpt-6-luna', displayName: 'Luna 6.0', description: '', supportedReasoningEfforts: [{ reasoningEffort: 'high' }], defaultReasoningEffort: 'high', isDefault: false, inputModalities: ['text'] },
    ], nextCursor: null });
    case 'thread/start': cwd = m.params.cwd ?? cwd; return ok({ thread: { id: 'th-duo' }, model: 'gpt-6.2-sol' });
    case 'thread/resume': cwd = m.params.cwd ?? cwd; return ok({ thread: { id: m.params.threadId } });
    case 'turn/interrupt': {
      ok({});
      if (active) { const t = active; active = null; note('turn/completed', { threadId: 'th-duo', turn: { id: t, status: 'interrupted' } }); }
      return;
    }
    case 'turn/start': {
      const n = (existsSync(turns) ? Number(readFileSync(turns, 'utf8')) : 0) + 1;
      writeFileSync(turns, String(n));
      if (has('limit') && n === 1) return fail('You have reached your usage limit. Try again later.');
      const turn = 'turn-' + n;
      active = turn;
      ok({ turn: { id: turn, status: 'inProgress' } });
      note('turn/started', { threadId: 'th-duo', turn: { id: turn, status: 'inProgress' } });
      if (has('slow')) return; // Solo termina si se interrumpe.
      setTimeout(() => {
        writeFileSync(join(cwd, 'hola.txt'), n === 1 ? 'hola' : 'hola!');
        note('item/completed', { threadId: 'th-duo', turnId: turn, item: { type: 'commandExecution', id: 'c' + n, command: 'npm test', cwd, status: 'completed', aggregatedOutput: 'ok', exitCode: 0, durationMs: 5, commandActions: [] } });
        note('item/completed', { threadId: 'th-duo', turnId: turn, item: { type: 'agentMessage', id: 'a' + n, phase: 'final_answer', text: 'Hecho.\n\n```duo-report\n' + JSON.stringify(report) + '\n```' } });
        active = null;
        note('turn/completed', { threadId: 'th-duo', turn: { id: turn, status: 'completed' } });
      }, has('delay') ? 2500 : 150);
      return;
    }
    default: return ok({});
  }
});
"#;

struct Duo {
    sim: Sim,
    claude_log: std::path::PathBuf,
    codex_log: std::path::PathBuf,
}

fn git(dir: &std::path::Path, args: &[&str]) {
    let status = std::process::Command::new("git").current_dir(dir).args(args).output().expect("git");
    assert!(status.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&status.stderr));
}

impl Duo {
    fn new(tag: &str, scenario: &str) -> Self {
        let sim = Sim::new(&format!("duo-{tag}"));
        let project = sim.dir.join("project");
        git(&project, &["init", "-q"]);
        git(&project, &["config", "user.email", "qa@qa.invalid"]);
        git(&project, &["config", "user.name", "QA"]);
        std::fs::write(project.join("README.md"), "demo\n").unwrap();
        git(&project, &["add", "."]);
        git(&project, &["commit", "-q", "-m", "inicio"]);
        let (claude_log, codex_log) = (sim.marker("claude.ndjson"), sim.marker("codex.ndjson"));
        let header = |log: &std::path::Path| format!("const LOG = {:?}; const DIR = {:?}; const SCENARIO = {:?};\n",
            log.to_string_lossy(), sim.dir.to_string_lossy(), scenario);
        sim.agent("claude", &format!("{}{CLAUDE_PRELUDE}{CLAUDE_DUO}", header(&claude_log)));
        sim.agent("codex", &format!("{}{CODEX_DUO}", header(&codex_log)));
        Duo { sim, claude_log, codex_log }
    }

    fn request(&self, modality: &str, extra: Value) -> StartRequest {
        let mut config = json!({
            "architect": { "model": "opus", "effort": "high" },
            "builder": { "model": "gpt-6.2-sol", "effort": "high" },
            "reviewer": { "model": "opus", "effort": "high" },
            "approval": "auto",
        });
        if let Some(extra) = extra.as_object() {
            for (k, v) in extra { config[k] = v.clone(); }
        }
        serde_json::from_value(json!({
            "conversationId": self.sim.conversation, "text": "Crea hola.txt con un saludo", "modality": modality, "config": config,
        })).unwrap()
    }

    async fn start(&self, modality: &str, extra: Value) -> String {
        let view = start(&self.sim.studio, self.request(modality, extra)).await.unwrap();
        view["run"]["id"].as_str().unwrap().to_owned()
    }

    async fn until_state(&self, id: &str, states: &[&str]) -> DuoRun {
        self.sim.until(&format!("estado Duo {states:?}"), Duration::from_secs(60), |s| {
            let run = s.studio.db.duo_get(id).unwrap();
            (states.contains(&run.state.as_str()) && s.studio.active_runs().is_empty()).then_some(run)
        }).await
    }

    fn phases(&self, id: &str) -> Vec<DuoPhase> {
        self.sim.studio.db.duo_phases(id).unwrap()
    }

    fn kinds(&self, id: &str) -> Vec<String> {
        self.phases(id).iter().map(|p| p.kind.clone()).collect()
    }

    fn claude_entries(&self) -> Vec<Value> {
        std::fs::read_to_string(&self.claude_log).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
    }

    fn codex_turns(&self) -> Vec<Value> {
        std::fs::read_to_string(&self.codex_log).unwrap_or_default().lines().filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .filter(|v| v["method"] == "turn/start").collect()
    }
}

fn codex_text(turn: &Value) -> String {
    turn["params"]["input"].as_array().into_iter().flatten().filter_map(|i| i["text"].as_str()).collect::<Vec<_>>().join("")
}

#[tokio::test]
async fn verificado_de_extremo_a_extremo() {
    // Solicitud → Claude → plan → transferencia → Codex → implementación → Claude → revisión → resultado.
    let duo = Duo::new("verified", "");
    let id = duo.start(state::VERIFIED, json!({})).await;
    let run = duo.until_state(&id, &[state::COMPLETED, state::COMPLETED_WITH_NOTES, state::INCOMPLETE, state::AWAITING_INTERVENTION, state::FAILED]).await;
    assert_eq!(run.state, state::COMPLETED, "{:?}", run.detail);
    assert_eq!(duo.kinds(&id), vec!["plan", "build", "review"]);
    assert!(duo.phases(&id).iter().all(|p| p.status == "done"));
    assert_eq!(run.summary["verification"], "reviewed");
    assert_eq!(run.plan_version, 1);
    assert_eq!(run.approval["decision"]["by"], "auto");

    // Las fases de Claude son de solo lectura de forma efectiva: la CLI recibe la lista blanca y
    // Duovra deniega la escritura que intenta el arquitecto.
    let entries = duo.claude_entries();
    let calls: Vec<&Value> = entries.iter().filter(|e| e["args"].is_array()).collect();
    assert_eq!(calls.len(), 2, "arquitecto y revisor");
    for call in &calls {
        let args: Vec<&str> = call["args"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        let i = args.iter().position(|a| *a == "--disallowedTools").expect("--disallowedTools");
        for tool in ["Write", "Edit", "Bash", "PowerShell", "Agent", "Task", "WebFetch"] {
            assert!(args[i + 1].split(',').any(|t| t == tool), "falta {tool} en --disallowedTools");
        }
        // Lista blanca, modo restringido y sin MCP: medido con la CLI real en
        // `scripts/qa/duo-readonly-claude-protocol.mjs`.
        assert_eq!(args[args.iter().position(|a| *a == "--tools").expect("--tools") + 1], "Read,Grep,Glob");
        assert!(args.contains(&"--restricted") && args.contains(&"--strict-mcp-config"));
        assert!(!args.contains(&"--mcp-config"));
        assert_eq!(args[args.iter().position(|a| *a == "--permission-mode").unwrap() + 1], "manual");
        assert_eq!(args[args.iter().position(|a| *a == "--model").unwrap() + 1], "opus");
    }
    let denials: Vec<&Value> = entries.iter().filter(|e| e["controlResponse"].is_object()).collect();
    assert_eq!(denials.len(), 4, "Write, Bash, MCP y subagente");
    assert!(denials.iter().all(|d| d["controlResponse"]["response"]["behavior"] == "deny"));
    assert!(!duo.sim.dir.join("project").join("x.txt").exists());

    // Codex recibe el contexto estructurado: solicitud, plan aprobado con requisitos y restricciones.
    let turns = duo.codex_turns();
    assert_eq!(turns.len(), 1);
    let text = codex_text(&turns[0]);
    for needle in ["Fase de construcción", "<original_request>", "Crea hola.txt", "<approved_plan version=\"1\"", "FR1", "Sin dependencias", "duo-report"] {
        assert!(text.contains(needle), "falta «{needle}» en la transferencia");
    }
    assert_eq!(turns[0]["params"]["model"], "gpt-6.2-sol");

    // Evidencias: el archivo y la prueba se acreditan con lo observado, no con lo declarado.
    let build = &duo.phases(&id)[1];
    assert_eq!(build.evidence["tests"][0]["level"], contract::VERIFIED);
    assert!(build.evidence["files"].as_array().unwrap().iter().any(|f| f["path"] == "hola.txt" && f["level"] == contract::VERIFIED));
    // El revisor recibió los cambios efectivos observados por Duovra.
    let review_text = calls[1]["text"].as_str().unwrap();
    assert!(review_text.contains("<duovra_observed_evidence>") && review_text.contains("hola.txt"));

    // La conversación queda libre y conserva cada intervención con su agente.
    assert!(!duo.sim.studio.db.duo_blocks(&duo.sim.conversation));
    let messages = duo.sim.studio.db.list_messages(&duo.sim.conversation).unwrap();
    let agents: Vec<_> = messages.iter().filter(|m| m.role == "assistant").map(|m| m.agent.clone().unwrap_or_default()).collect();
    assert_eq!(agents, vec!["claude", "codex", "claude"]);
    let first_user = messages.iter().find(|m| m.role == "user").unwrap();
    assert_eq!(first_user.context_note["duo"]["kind"], "plan");
    assert_eq!(first_user.context_note["duo"]["display"], "Crea hola.txt con un saludo");
    assert_eq!(run.anchor_message_id.as_deref(), Some(first_user.id.as_str()));
}

#[tokio::test]
async fn autonomo_con_un_ciclo_de_correccion() {
    // Solicitud → Claude → Codex → Claude → Codex → Claude → resultado corregido.
    let duo = Duo::new("cycle", "cycle");
    let id = duo.start(state::AUTONOMOUS, json!({})).await;
    let run = duo.until_state(&id, &[state::COMPLETED, state::COMPLETED_WITH_NOTES, state::INCOMPLETE, state::AWAITING_INTERVENTION, state::FAILED]).await;
    assert_eq!(run.state, state::COMPLETED, "{:?}", run.detail);
    assert_eq!(duo.kinds(&id), vec!["plan", "build", "review", "fix", "review"]);
    assert_eq!(run.cycles, 1);
    assert_eq!(run.summary["detected"], 1);
    assert_eq!(run.summary["fixed"], 1);
    assert_eq!(run.summary["pending"], json!([]));
    let turns = duo.codex_turns();
    assert_eq!(turns.len(), 2);
    let fix = codex_text(&turns[1]);
    assert!(fix.contains("Ciclo de corrección 1 de 3") && fix.contains("Falta el signo de exclamación"));
    // La corrección no repite la planificación: Claude interviene tres veces (plan y dos revisiones).
    assert_eq!(duo.claude_entries().iter().filter(|e| e["args"].is_array()).count(), 3);
    assert_eq!(std::fs::read_to_string(duo.sim.dir.join("project").join("hola.txt")).unwrap(), "hola!");
}

#[tokio::test]
async fn el_limite_de_ciclos_impide_un_bucle_infinito() {
    let duo = Duo::new("limit", "alwaysmajor");
    let id = duo.start(state::AUTONOMOUS, json!({ "maxCycles": 1 })).await;
    let run = duo.until_state(&id, &[state::COMPLETED, state::COMPLETED_WITH_NOTES, state::INCOMPLETE, state::AWAITING_INTERVENTION, state::FAILED]).await;
    assert_eq!(run.state, state::INCOMPLETE);
    assert_eq!(run.limit_reached.as_deref(), Some("cycles"));
    assert_eq!(duo.kinds(&id), vec!["plan", "build", "review", "fix", "review"]);
    assert_eq!(run.summary["pending"].as_array().unwrap().len(), 1, "los hallazgos pendientes se conservan");
    assert_eq!(run.summary["verification"], "reviewedWithIssues");
}

#[tokio::test]
async fn solo_sugerencias_no_prolongan_la_ejecucion() {
    let duo = Duo::new("notes", "notes");
    let id = duo.start(state::AUTONOMOUS, json!({})).await;
    let run = duo.until_state(&id, &[state::COMPLETED, state::COMPLETED_WITH_NOTES, state::INCOMPLETE, state::AWAITING_INTERVENTION, state::FAILED]).await;
    assert_eq!(run.state, state::COMPLETED_WITH_NOTES);
    assert_eq!(duo.kinds(&id), vec!["plan", "build", "review"]);
}

#[tokio::test]
async fn rapido_con_aprobacion_manual_del_plan() {
    let duo = Duo::new("quick", "");
    let id = duo.start(state::QUICK, json!({ "approval": "manual" })).await;
    let waiting = duo.until_state(&id, &[state::AWAITING_APPROVAL, state::FAILED, state::AWAITING_INTERVENTION]).await;
    assert_eq!(waiting.state, state::AWAITING_APPROVAL);
    assert!(duo.codex_turns().is_empty(), "Codex no empieza sin aprobación");
    // Un mensaje normal mientras tanto se encola: no empieza un turno en paralelo.
    let queued = duo.sim.studio.submit(&uuid::Uuid::new_v4().to_string(), duo.sim.request(&duo.sim.conversation, "codex", "pregunta aparte"), None).await.unwrap();
    assert_eq!(queued["mode"], "queued");
    act(&duo.sim.studio, &id, Action::Instruct("Escribe en minúsculas".into())).await.unwrap();
    act(&duo.sim.studio, &id, Action::Approve).await.unwrap();
    let run = duo.until_state(&id, &[state::COMPLETED, state::COMPLETED_WITH_NOTES, state::INCOMPLETE, state::AWAITING_INTERVENTION, state::FAILED]).await;
    assert_eq!(run.state, state::COMPLETED, "{:?}", run.detail);
    assert_eq!(duo.kinds(&id), vec!["plan", "build"]);
    assert_eq!(run.summary["verification"], "observed");
    assert_eq!(run.approval["decision"]["by"], "user");
    let text = codex_text(&duo.codex_turns()[0]);
    assert!(text.contains("Escribe en minúsculas"), "la instrucción posterior llega a Codex");
    let instruction = &run.instructions[0];
    assert_eq!(instruction["deliveredTo"], json!(duo.phases(&id)[1].id), "consta a qué fase se entregó");
    // Al terminar, la cola de la conversación continúa con el mensaje que esperaba.
    duo.sim.until("cola despachada", Duration::from_secs(30), |s| {
        s.studio.db.list_messages(&s.conversation).unwrap().iter().any(|m| m.role == "user" && m.content == "pregunta aparte").then_some(())
    }).await;
}

#[tokio::test]
async fn decisiones_bloqueantes_detienen_la_continuacion_automatica() {
    let duo = Duo::new("blocking", "blocking");
    let id = duo.start(state::VERIFIED, json!({ "approval": "auto" })).await;
    let run = duo.until_state(&id, &[state::AWAITING_APPROVAL, state::FAILED, state::AWAITING_INTERVENTION, state::COMPLETED]).await;
    assert_eq!(run.state, state::AWAITING_APPROVAL);
    assert!(run.approval["reasons"].as_array().unwrap().contains(&json!("blockingDecisions")));
    act(&duo.sim.studio, &id, Action::RequestChanges("Usa español".into())).await.unwrap();
    duo.until_state(&id, &[state::AWAITING_APPROVAL]).await;
    let plans: Vec<_> = duo.claude_entries().into_iter().filter(|e| e["text"].as_str().is_some_and(|t| t.contains("Fase de planificación"))).collect();
    assert_eq!(plans.len(), 2);
    assert!(plans[1]["text"].as_str().unwrap().contains("<plan_feedback") && plans[1]["text"].as_str().unwrap().contains("Usa español"));
    assert_eq!(duo.sim.studio.db.duo_get(&id).unwrap().plan_version, 2);
    act(&duo.sim.studio, &id, Action::Cancel).await.unwrap();
    assert_eq!(duo.sim.studio.db.duo_get(&id).unwrap().state, state::CANCELLED);
    assert!(duo.codex_turns().is_empty());
}

#[tokio::test]
async fn plan_malformado_con_recuperacion_controlada() {
    let duo = Duo::new("repair", "badplan");
    let id = duo.start(state::QUICK, json!({})).await;
    let run = duo.until_state(&id, &[state::COMPLETED, state::INCOMPLETE, state::AWAITING_INTERVENTION, state::FAILED]).await;
    assert_eq!(run.state, state::COMPLETED, "{:?}", run.detail);
    let phases = duo.phases(&id);
    assert_eq!(phases[0].kind, "plan");
    assert!(phases[0].problems.as_array().is_some_and(|p| !p.is_empty()), "se registra por qué no valía");
    assert_eq!(phases[1].kind, "plan");
    assert_eq!(phases[1].attempt, 1);
    // La respuesta original de Claude se conserva en el historial.
    let original = duo.sim.studio.db.get_message(phases[0].message_id.as_deref().unwrap()).unwrap();
    assert!(original.content.contains("sin bloque"));

    // Sin reintentos disponibles, espera al usuario en lugar de seguir.
    let duo = Duo::new("repair0", "badplan");
    let id = duo.start(state::QUICK, json!({ "maxRetries": 0 })).await;
    let run = duo.until_state(&id, &[state::AWAITING_INTERVENTION, state::COMPLETED, state::FAILED]).await;
    assert_eq!(run.state, state::AWAITING_INTERVENTION);
    assert_eq!(run.resume.as_deref(), Some(state::STEP_PLAN));
    assert!(duo.codex_turns().is_empty());
}

#[tokio::test]
async fn cancelar_durante_la_construccion_no_deja_procesos_ni_turnos() {
    let duo = Duo::new("cancel", "slow");
    let id = duo.start(state::VERIFIED, json!({})).await;
    duo.sim.until("construcción en curso", Duration::from_secs(40), |s| {
        let run = s.studio.db.duo_get(&id).unwrap();
        (run.state == state::BUILDING && !s.studio.active_runs().is_empty() && !duo.codex_turns().is_empty()).then_some(())
    }).await;
    act(&duo.sim.studio, &id, Action::Cancel).await.unwrap();
    let run = duo.until_state(&id, &[state::CANCELLED]).await;
    assert!(run.finished_at.is_some());
    let log = std::fs::read_to_string(&duo.codex_log).unwrap();
    assert!(log.contains("turn/interrupt"), "Codex recibe la interrupción real");
    assert!(duo.sim.studio.active_runs().is_empty());
    assert!(!duo.sim.studio.db.duo_blocks(&duo.sim.conversation));
    let build = &duo.phases(&id)[1];
    assert!(["cancelled", "interrupted"].contains(&build.status.as_str()), "{}", build.status);
    // Una segunda cancelación no hace nada.
    assert!(act(&duo.sim.studio, &id, Action::Cancel).await.is_err());
}

#[tokio::test]
async fn limite_del_proveedor_conserva_el_plan_y_exige_confirmar_para_repetir() {
    let duo = Duo::new("ratelimit", "limit");
    let id = duo.start(state::VERIFIED, json!({})).await;
    let run = duo.until_state(&id, &[state::AWAITING_INTERVENTION, state::COMPLETED, state::FAILED]).await;
    assert_eq!(run.state, state::AWAITING_INTERVENTION);
    assert_eq!(run.resume.as_deref(), Some(state::STEP_BUILD));
    assert!(run.detail.as_deref().unwrap_or_default().contains("usage limit"), "{:?}", run.detail);
    assert!(run.plan.is_object(), "el plan se conserva");
    // No cambia de proveedor ni repite sola; repetir una fase con efectos exige confirmación.
    let err = act(&duo.sim.studio, &id, Action::Resume { confirm_effects: false }).await.unwrap_err();
    assert!(err.to_string().contains("confirma"), "{err:#}");
    act(&duo.sim.studio, &id, Action::Resume { confirm_effects: true }).await.unwrap();
    let run = duo.until_state(&id, &[state::COMPLETED, state::AWAITING_INTERVENTION, state::FAILED]).await;
    assert_eq!(run.state, state::COMPLETED, "{:?}", run.detail);
    assert_eq!(duo.kinds(&id), vec!["plan", "build", "build", "review"]);
}

#[tokio::test]
async fn el_constructor_no_puede_autorizarse_a_si_mismo() {
    let duo = Duo::new("authorize", "authorize");
    let id = duo.start(state::VERIFIED, json!({})).await;
    let run = duo.until_state(&id, &[state::AWAITING_INTERVENTION, state::COMPLETED, state::FAILED]).await;
    assert_eq!(run.state, state::AWAITING_INTERVENTION);
    assert!(run.detail.unwrap().contains("git push"));
    assert_eq!(run.resume.as_deref(), Some(state::STEP_REVIEW));
    assert_eq!(duo.kinds(&id), vec!["plan", "build"], "no avanza sin la decisión del usuario");
}

#[tokio::test]
async fn una_escritura_durante_la_revision_se_detecta() {
    let duo = Duo::new("violation", "violation");
    let id = duo.start(state::VERIFIED, json!({})).await;
    let run = duo.until_state(&id, &[state::AWAITING_INTERVENTION, state::COMPLETED, state::FAILED]).await;
    assert_eq!(run.state, state::AWAITING_INTERVENTION, "no se presenta como completada");
    assert!(run.detail.unwrap().contains("solo lectura"));
    let review = duo.phases(&id).into_iter().find(|p| p.kind == "review").unwrap();
    assert_eq!(review.evidence["readOnlyViolation"], true);
}

#[tokio::test]
async fn pausa_en_un_punto_seguro_y_reanudacion() {
    let duo = Duo::new("pause", "delay");
    let id = duo.start(state::VERIFIED, json!({})).await;
    duo.sim.until("construcción en curso", Duration::from_secs(40), |s| (s.studio.db.duo_get(&id).unwrap().state == state::BUILDING).then_some(())).await;
    act(&duo.sim.studio, &id, Action::Pause).await.unwrap();
    assert!(duo.sim.studio.db.duo_get(&id).unwrap().pause_requested, "DX-14: acuse durable antes de terminar la fase");
    let run = duo.until_state(&id, &[state::PAUSED, state::COMPLETED, state::FAILED]).await;
    assert_eq!(run.state, state::PAUSED);
    assert_eq!(run.resume.as_deref(), Some(state::STEP_REVIEW));
    assert_eq!(duo.kinds(&id), vec!["plan", "build"]);
    act(&duo.sim.studio, &id, Action::Resume { confirm_effects: false }).await.unwrap();
    let run = duo.until_state(&id, &[state::COMPLETED, state::FAILED, state::AWAITING_INTERVENTION]).await;
    assert_eq!(run.state, state::COMPLETED, "{:?}", run.detail);
}

#[tokio::test]
async fn dx17_rechaza_revision_invalida_sin_perder_resultado() {
    let duo = Duo::new("dx17", "");
    let id = duo.start(state::QUICK, json!({"reviewer":{"model":"","effort":null}})).await;
    let run = duo.until_state(&id, &[state::COMPLETED,state::COMPLETED_WITH_NOTES,state::INCOMPLETE]).await;
    let preserved=run.summary.clone();
    // IPC directo: incluso un estado que permitiría reabrir no convierte Rápido en revisión.
    duo.sim.studio.db.exec_for_tests(&format!("UPDATE duo_runs SET state='completedWithNotes' WHERE id='{id}'")).unwrap();
    let before=duo.sim.studio.db.duo_get(&id).unwrap();
    assert!(act(&duo.sim.studio,&id,Action::RerunReview).await.unwrap_err().to_string().contains("Rápido"));
    let after=duo.sim.studio.db.duo_get(&id).unwrap();
    assert_eq!(after.revision,before.revision); assert_eq!(after.summary,preserved);
    // Revisor vacío, modelo obsoleto y fallo de preparación: ningún resultado se borra.
    for (model, clear_plan) in [("",false),("obsolete-model",false),("haiku",true)] {
        let mut cfg=config_of(&before).unwrap(); cfg.reviewer.model=model.into(); cfg.reviewer.effort=None;
        let cfg=serde_json::to_string(&cfg).unwrap().replace('\'',"''");
        let plan=if clear_plan { ",plan='null'" } else { "" };
        duo.sim.studio.db.exec_for_tests(&format!("UPDATE duo_runs SET modality='verified',config='{cfg}'{plan} WHERE id='{id}'")).unwrap();
        let before=duo.sim.studio.db.duo_get(&id).unwrap();
        assert!(act(&duo.sim.studio,&id,Action::RerunReview).await.is_err());
        let after=duo.sim.studio.db.duo_get(&id).unwrap();
        assert_eq!(after.revision,before.revision); assert_eq!(after.state,before.state); assert_eq!(after.summary,preserved);
    }
}

#[tokio::test]
async fn eventos_tardios_duplicados_y_de_otra_fase_no_cambian_nada() {
    let duo = Duo::new("late", "");
    let id = duo.start(state::QUICK, json!({})).await;
    let run = duo.until_state(&id, &[state::COMPLETED, state::FAILED, state::AWAITING_INTERVENTION]).await;
    let phases = duo.phases(&id);
    let build = phases.iter().find(|p| p.kind == "build").unwrap();
    let binding = Binding { duo_id: id.clone(), phase_id: build.id.clone(), kind: "build".into(), read_only: false, display: String::new(), fresh_session: false };
    on_phase_finished(&duo.sim.studio, &binding, build.message_id.as_deref().unwrap(), "done").await.unwrap();
    on_phase_finished(&duo.sim.studio, &binding, build.message_id.as_deref().unwrap(), "failed").await.unwrap();
    let other = Binding { phase_id: "inexistente".into(), ..binding.clone() };
    assert!(on_phase_finished(&duo.sim.studio, &other, "x", "done").await.is_err());
    let after = duo.sim.studio.db.duo_get(&id).unwrap();
    assert_eq!(after.revision, run.revision);
    assert_eq!(after.state, state::COMPLETED);
    assert_eq!(duo.codex_turns().len(), 1, "no hay un segundo constructor");
}

#[tokio::test]
async fn doble_inicio_y_modelos_no_disponibles() {
    let duo = Duo::new("double", "slow");
    let id = duo.start(state::VERIFIED, json!({})).await;
    let err = start(&duo.sim.studio, duo.request(state::VERIFIED, json!({}))).await.unwrap_err();
    assert!(err.to_string().contains("trabajando") || err.to_string().contains("activa"), "{err:#}");
    act(&duo.sim.studio, &id, Action::Cancel).await.unwrap();
    duo.until_state(&id, &[state::CANCELLED]).await;
    // Un modelo que no está en el catálogo real no se sustituye en silencio.
    let err = start(&duo.sim.studio, duo.request(state::VERIFIED, json!({ "builder": { "model": "gpt-inventado" } }))).await.unwrap_err();
    assert!(err.to_string().contains("gpt-inventado") && err.to_string().contains("Disponibles"), "{err:#}");
    let err = start(&duo.sim.studio, duo.request(state::VERIFIED, json!({ "architect": { "model": "opus", "effort": "ultra" } }))).await.unwrap_err();
    assert!(err.to_string().contains("ultra"), "{err:#}");
}

#[tokio::test]
async fn un_cambio_de_espacio_detiene_la_ejecucion() {
    let duo = Duo::new("space", "");
    let id = duo.start(state::QUICK, json!({ "approval": "manual" })).await;
    duo.until_state(&id, &[state::AWAITING_APPROVAL]).await;
    duo.sim.studio.db.exec_for_tests(&format!("UPDATE duo_runs SET root='C:/otro/proyecto' WHERE id='{id}'")).unwrap();
    act(&duo.sim.studio, &id, Action::Approve).await.unwrap();
    let run = duo.sim.studio.db.duo_get(&id).unwrap();
    assert_eq!(run.state, state::AWAITING_INTERVENTION);
    assert!(run.detail.unwrap().contains("cambió"));
    assert!(duo.codex_turns().is_empty(), "no se trabaja en otro espacio");
}

#[tokio::test]
async fn un_requisito_parcial_no_se_da_por_cumplido_y_se_puede_continuar() {
    // 1.0.14 · incidencias 10 y 19. Caso real de 1.0.13: «aprobado con observaciones» con un criterio
    // parcial se cerraba como «Completada con observaciones» y 0 pendientes, sin forma de seguir.
    let duo = Duo::new("partial", "partial");
    let id = duo.start(state::VERIFIED, json!({})).await;
    let run = duo.until_state(&id, &[state::COMPLETED, state::COMPLETED_WITH_NOTES, state::INCOMPLETE, state::AWAITING_INTERVENTION, state::FAILED]).await;
    assert_eq!(run.state, state::INCOMPLETE, "{:?}", run.detail);
    assert_eq!(run.summary["goal"], "partial");
    assert_eq!(run.summary["goals"]["partial"], 1);
    assert_eq!(run.summary["minor"], 1);
    // La revisión empezó en una sesión nueva de Claude (sin `--resume` de la planificación).
    let calls: Vec<Value> = duo.claude_entries().into_iter().filter(|e| e["args"].is_array()).collect();
    let review_args: Vec<&str> = calls[1]["args"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    assert!(!review_args.contains(&"--resume"), "la revisión no reanuda la sesión de planificación: {review_args:?}");

    // Continuar desde el trabajo acumulado, con una indicación: Codex corrige y Claude vuelve a revisar.
    act(&duo.sim.studio, &id, Action::Continue(Some("Añade el signo que falta".into()))).await.unwrap();
    let run = duo.until_state(&id, &[state::COMPLETED, state::COMPLETED_WITH_NOTES, state::INCOMPLETE, state::AWAITING_INTERVENTION, state::FAILED]).await;
    assert_eq!(run.state, state::COMPLETED, "{:?}", run.detail);
    assert_eq!(duo.kinds(&id), vec!["plan", "build", "review", "fix", "review"]);
    let turns = duo.codex_turns();
    let fix = codex_text(&turns[1]);
    assert!(fix.contains("continuar desde el trabajo ya hecho") && fix.contains("Texto sin pulir") && fix.contains("Añade el signo que falta"));
    assert!(fix.contains("\"AC1\""), "el requisito parcial viaja a la corrección");
    // Continuar autoriza un ciclo más aunque la modalidad Verificado no tenga ciclos automáticos.
    assert_eq!(run.cycles, 1);
    assert_eq!(run.summary["goal"], "met");
}

#[tokio::test]
async fn f6_08_repite_con_revisor_valido_y_modelos_historicos_obsoletos() {
    let duo = Duo::new("f6-review", "notes");
    let id = duo.start(state::VERIFIED, json!({})).await;
    let run = duo.until_state(&id, &[state::COMPLETED_WITH_NOTES]).await;
    let previous = duo.phases(&id);
    let mut cfg = config_of(&run).unwrap();
    cfg.architect.model = "retired-architect".into();
    cfg.builder.model = "retired-builder".into();
    let config = serde_json::to_string(&cfg).unwrap();
    let db = &duo.sim.studio.db;
    db.exec_for_tests(&format!("UPDATE duo_runs SET config='{config}' WHERE id='{id}'")).unwrap();
    act(&duo.sim.studio, &id, Action::RerunReview).await.unwrap();
    duo.until_state(&id, &[state::COMPLETED_WITH_NOTES]).await;
    let phases = duo.phases(&id);
    assert_eq!(phases.len(), previous.len() + 1);
    assert!(previous.iter().zip(&phases).all(|(a, b)| a.id == b.id && a.contract == b.contract));
    assert_eq!(phases.last().unwrap().kind, state::PHASE_REVIEW);
    assert_eq!(phases.last().unwrap().model, cfg.reviewer.model);
    assert!(start(&duo.sim.studio, duo.request(state::VERIFIED, json!({"builder":{"model":"retired-builder"}}))).await.is_err());
    assert!(start(&duo.sim.studio, duo.request(state::VERIFIED, json!({"architect":{"model":"retired-architect"}}))).await.is_err());
}

#[tokio::test]
async fn f6_08_pausa_limite_y_arranque_fallido_conservan_resultado() {
    let duo = Duo::new("f6-review-failure", "notes");
    let id = duo.start(state::VERIFIED, json!({})).await;
    let run = duo.until_state(&id, &[state::COMPLETED_WITH_NOTES]).await;
    let db = &duo.sim.studio.db;
    let mut cfg = config_of(&run).unwrap();
    let phases = duo.phases(&id);
    cfg.reviewer.model = "retired-reviewer".into();
    cfg.token_budget = Some(10_000);
    let config = serde_json::to_string(&cfg).unwrap();
    let message = phases.last().unwrap().message_id.as_ref().unwrap();
    db.exec_for_tests(&format!("UPDATE duo_runs SET config='{config}', pause_requested=1 WHERE id='{id}';
        UPDATE messages SET usage='{{\"inputTokens\":10000}}' WHERE id='{message}';")).unwrap();
    assert!(act(&duo.sim.studio, &id, Action::RerunReview).await.unwrap_err().to_string().contains("pausa"));
    db.exec_for_tests(&format!("UPDATE duo_runs SET pause_requested=0 WHERE id='{id}'")).unwrap();
    assert!(act(&duo.sim.studio, &id, Action::RerunReview).await.unwrap_err().to_string().contains("presupuesto"));
    assert_eq!(duo.phases(&id).len(), phases.len());
    assert_eq!(db.duo_get(&id).unwrap().summary, run.summary);

    let config = serde_json::to_string(&config_of(&run).unwrap()).unwrap();
    db.exec_for_tests(&format!("UPDATE duo_runs SET config='{config}' WHERE id='{id}';
        CREATE TRIGGER f6_fail_review_start BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'fixture-start-failure'); END;")).unwrap();
    let error = act(&duo.sim.studio, &id, Action::RerunReview).await.unwrap_err().to_string();
    assert!(error.contains("No se pudo iniciar la fase"), "{error}");
    assert_eq!(db.duo_get(&id).unwrap().summary, run.summary);
    assert_eq!(duo.phases(&id).last().unwrap().status, "failed");
}
