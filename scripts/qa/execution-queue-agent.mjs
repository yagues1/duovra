import dailyImages from './daily-images.json' with { type: 'json' };
// Dos adaptadores de protocolo locales. Nunca llaman a un proveedor ni ejecutan herramientas.
import { streamStart, streamEnd, toolOutput, visualResponse } from './visual-previews-content.mjs';
import { firstChunk, throughFence, followingText, interactiveResponse } from './interactive-views-content.mjs';

const fixtureResponse = (tag) => interactiveResponse(tag) ?? visualResponse(tag);
const refinementResponse = [
  '## Revisión del módulo de cálculo',
  'La suma y la resta comparten ahora la misma validación de entrada. El cambio deja intactas las firmas públicas para que las llamadas existentes sigan funcionando.',
  '### Casos revisados',
  '- Los números negativos y el cero siguen las reglas de JavaScript.\n- Las entradas inválidas devuelven un error explícito.\n- Las pruebas cubren transacciones con saldo de apertura y cierre.',
  '`'.repeat(3) + 'js\nexport function resta(a, b) {\n  if (!Number.isFinite(a) || !Number.isFinite(b)) {\n    throw new TypeError("Se esperaban dos importes numéricos");\n  }\n  return a - b;\n}\n' + '`'.repeat(3),
  '### Validación',
  'Revisé el cambio sobre valores positivos, negativos y decimales. También comprobé que el consumidor recibe el mismo tipo de retorno y que el mensaje de error permite localizar la entrada incorrecta.',
  '### Siguiente paso',
  'La tabla de casos queda lista para la revisión. El panel de actividad recoge la lectura del módulo, los cambios y el resultado de las pruebas.',
].join('\n\n');
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createInterface } from 'node:readline';

const [agent, mode] = process.argv.slice(2);
// Diagnóstico: el código de salida llega a la salida de error que Duovra conserva.
process.on('exit', (code) => { if (code) process.stderr.write(`fixture ${agent} ${mode}: salida ${code}
`); });
process.on('uncaughtException', (e) => { process.stderr.write(`fixture ${agent} ${mode}: ${e?.stack ?? e}
`); process.exit(70); });
const root = process.env.DUOVRA_QUEUE_FIXTURE;
if (!root) process.exit(2);
const profile = (agent === 'codex' ? process.env.CODEX_HOME : process.env.CLAUDE_CONFIG_DIR);
if (!profile) process.exit(2);
const account = basename(profile);
mkdirSync(profile, { recursive: true });
const settings = () => {
  const path = join(profile, 'controls.json');
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
};
const markers = (prompt) => prompt.split('</conversation_context>\n\n').at(-1);
const tagOf = (prompt) => markers(prompt).match(/\[QA:([A-Z0-9-]+)\]/)?.[1] ?? 'OTHER';
const log = (data) => appendFileSync(join(root, 'provider.ndjson'), JSON.stringify({ agent, account, ...data }) + '\n');
const emit = (data) => console.log(JSON.stringify(data));
const getFlag = (flag) => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const released = (tag) => existsSync(join(root, tag + '.release'));
async function catalogGate() {
  if (!settings().holdCatalog) return;
  writeFileSync(join(root, 'catalog-' + agent + '.requested'), '');
  while (!existsSync(join(root, 'catalog-' + agent + '.release'))) await wait(20);
}
// ---- Duo Mode (1.0.13): contratos de plan, informe y revisión para el build QA. Etiquetas:
// DUO-OK (aprueba), DUO-CYCLE (la 1.ª revisión pide corregir), DUO-ALWAYS (siempre pide corregir),
// DUO-HOLD (la construcción espera `DUO-HOLD-BUILD.release`), DUO-BLOCK (decisión bloqueante) y
// DUO-BADPLAN (plan sin bloque). La fase se deduce del último marcador de Duovra en el mensaje.
// 1.0.16 · DUO-LONG: objetivo extenso con una restricción final (resumen recortado junto a la decisión).
const duoCount = (name) => { const f = join(root, 'duo-' + name + '.count'); const n = (existsSync(f) ? Number(readFileSync(f, 'utf8')) : 0) + 1; writeFileSync(f, String(n)); return n; };
const duoPhase = (text) => [['format', 'Corrección de formato'], ['plan', 'Fase de planificación'], ['build', 'Fase de construcción'],
  ['review', 'Fase de revisión'], ['fix', 'Ciclo de corrección']].map(([k, m]) => [k, text.lastIndexOf(m)]).sort((a, b) => b[1] - a[1]).find(([, i]) => i >= 0)?.[0] ?? null;
const duoFence = (name, value) => '```' + name + '\n' + JSON.stringify(value) + '\n```';
const duoPlan = (tag) => ({
  contract: 'duovra.duo.plan/1', objective: tag === 'DUO-LONG' ? 'Crear hola.txt con un saludo. ' + 'Mantener los datos del usuario y las acciones existentes. '.repeat(8) + 'Restricción final: no publicar ni eliminar archivos.' : 'Crear hola.txt con un saludo', scope: { in: ['hola.txt'], out: ['Cualquier otro archivo'] },
  functionalRequirements: [{ id: 'FR1', text: 'hola.txt contiene un saludo con signo de exclamación' }], technicalRequirements: [],
  constraints: ['Sin dependencias nuevas'], architectureDecisions: [], relevantFiles: [{ path: 'hola.txt', reason: 'archivo nuevo' }],
  phases: [{ id: 'P1', title: 'Archivo', tasks: [{ id: 'T1', title: 'Crear hola.txt', files: ['hola.txt'] }] }],
  acceptanceCriteria: [{ id: 'AC1', text: 'Existe hola.txt con «hola!»' }, ...(tag === 'DUO-LONG' ? Array.from({ length: 14 }, (_, i) => ({ id: 'AC' + (i + 2), text: 'Criterio de aceptación ' + (i + 2) + ': conservar el comportamiento aprobado.' })) : [])], tests: [{ id: 'X1', description: 'Comprobar el contenido', command: 'npm test' }],
  risks: [], edgeCases: [], forbiddenOperations: ['git push'], completionConditions: ['AC1 cumplido'],
  pendingDecisions: tag === 'DUO-BLOCK' ? [{ question: '¿Saludo en español o en inglés?', blocking: true }] : [],
});
const duoReview = (verdict, findings) => ({ contract: 'duovra.duo.review/1', verdict, scopeReviewed: ['hola.txt'],
  requirements: [{ id: 'AC1', status: verdict === 'approved' ? 'met' : 'partial', evidence: 'hola.txt:1' }], findings, testsAssessment: 'npm test observado con código 0', notReviewed: [] });
const duoMajor = [{ id: 'F1', severity: 'major', file: 'hola.txt', line: 1, description: 'Falta el signo de exclamación', impact: 'Incumple FR1', evidence: 'hola.txt:1', fix: 'Escribir «hola!»' }];
function duoClaude(tag, text) {
  const phase = duoPhase(text);
  log({ type: 'duo', agent: 'claude', tag, phase });
  if (phase === 'format') return text.slice(text.lastIndexOf('Corrección de formato')).includes('revisión') ? duoFence('duo-review', duoReview('approved', [])) : duoFence('duo-plan', duoPlan(tag));
  if (phase === 'plan') return tag === 'DUO-BADPLAN' && duoCount(tag + '-plan') === 1 ? 'Este plan no trae el bloque del contrato.' : 'Plan listo.\n\n' + duoFence('duo-plan', duoPlan(tag));
  if (phase === 'review') {
    const n = duoCount(tag + '-review');
    // 1.0.14 · DUO-PARTIAL: la 1.ª revisión aprueba «con notas» con el criterio parcial (incidencia 19).
    const v = tag === 'DUO-ALWAYS' || (tag === 'DUO-CYCLE' && n === 1) ? duoReview('changes_required', duoMajor)
      : tag === 'DUO-PARTIAL' && n === 1 ? duoReview('approved_with_notes', []) : duoReview('approved', []);
    return 'Revisión hecha.\n\n' + duoFence('duo-review', v);
  }
  return 'Claude completó ' + tag;
}
const claudeTokens = { input_tokens: 120, cache_read_input_tokens: 1500, cache_creation_input_tokens: 300, output_tokens: 84 };
const codexKeys = ['inputTokens', 'cachedInputTokens', 'cacheWriteInputTokens', 'outputTokens', 'reasoningOutputTokens', 'totalTokens'];
const codexRequest = { inputTokens: 500, cachedInputTokens: 320, cacheWriteInputTokens: 0, outputTokens: 70, reasoningOutputTokens: 17, totalTokens: 570 };
const profiles = [
  { value: 'haiku', displayName: 'Haiku 5.5', resolvedModel: 'claude-haiku-5-5', supportedEffortLevels: ['medium'] },
  // Duo Mode (1.0.13): el arquitecto y el revisor preferidos usan el alias `opus`.
  { value: 'opus', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5-5', supportedEffortLevels: ['medium', 'high'] },
];
if (mode === '--version') {
  console.log(agent === 'claude' ? '2.1.325 (Claude Code)' : 'codex-cli 0.169.0');
} else if (agent === 'claude' && mode === 'auth') {
  emit({ loggedIn: !settings().offline, email: (settings().identity ?? account) + '@qa.invalid', orgId: 'qa', authMethod: 'claude.ai', apiProvider: 'firstParty' });
} else if (agent === 'claude' && mode === '-p') {
  let tag, sessionId, timer;
  const model = getFlag('--model');
  const toolId = 'claude-permission';
  const grantOrder = [['g2', 'echo a > a.txt'], ['g3', 'echo b > b.txt']];
  const grantAsk = (id, command) => {
    const block = { type: 'tool_use', id: 'tu-' + id, name: 'Bash', input: { command, description: 'Prueba' } };
    emit({ type: 'assistant', message: { id: randomUUID(), content: [block] } });
    log({ type: 'grant-ask', request: id, command });
    emit({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: block.id, input: block.input,
      permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'echo a *' }], behavior: 'allow', destination: 'localSettings' }] } });
  };
  const finish = (text, failed = false) => {
    clearInterval(timer);
    emit({ type: 'assistant', message: { id: randomUUID(), content: [{ type: 'thinking', thinking: '', signature: 'qa' }, { type: 'text', text }] } });
    emit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1795202400, rateLimitType: 'five_hour',
      unifiedWindows: { five_hour: { utilization: 0.42, resetsAt: 4102444800, status: 'allowed' }, seven_day: { utilization: 0.61, resetsAt: 4102444800, status: 'allowed' } } },
      uuid: randomUUID(), session_id: sessionId });
    const result = { type: 'result', subtype: failed ? 'error_during_execution' : 'success', is_error: failed,
      errors: failed ? [text] : [], uuid: randomUUID(), session_id: sessionId, usage: {} };
    if (tag.startsWith('INSIGHTS-CLAUDE')) {
      mkdirSync(join(profile, 'projects', 'qa'), { recursive: true });
      writeFileSync(join(profile, 'projects', 'qa', sessionId + '.jsonl'), '');
      Object.assign(result, {
        usage: claudeTokens, modelUsage: { 'claude-haiku-5-5': { contextWindow: 200_000, maxOutputTokens: 8192 } },
        total_cost_usd: getFlag('--resume') ? 0.0173 : 0.0123, duration_ms: 300, num_turns: 4,
      });
    }
    emit(result);
    if (tag.startsWith('INSIGHTS-CLAUDE')) emit(result);
  };
  const reportInsights = () => {
    const call = (id, name, input) => emit({ type: 'assistant', parent_tool_use_id: null,
      message: { id: randomUUID(), content: [{ type: 'tool_use', id, name, input }] } });
    const resolve = (id, text, tool_use_result) => emit({ type: 'user', parent_tool_use_id: null, tool_use_result,
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
    const task = (subtype, task_id, fields) => emit({ type: 'system', subtype, task_id,
      uuid: randomUUID(), session_id: sessionId, ...fields });
    const request = { type: 'assistant', parent_tool_use_id: null, message: { id: randomUUID(), model: 'claude-haiku-5-5',
      usage: claudeTokens, content: [] } };
    emit(request);
    emit(request);
    call('qa-todo', 'TodoWrite', { todos: [{ content: 'Verificar el estado inicial', status: 'completed' }] });
    resolve('qa-todo', 'Todos have been modified successfully.');
    call('qa-create', 'TaskCreate', { subject: 'Revisar el contrato del proveedor', description: 'Comprobar los campos de uso y caché.' });
    resolve('qa-create', 'Task #1 created successfully: Revisar el contrato del proveedor', { task: { id: '1' } });
    call('qa-create-2', 'TaskCreate', { subject: 'Validar la persistencia', description: 'Reabrir la base local de QA.' });
    resolve('qa-create-2', 'Task #2 created successfully: Validar la persistencia', { task: { id: '2' } });
    call('qa-update', 'TaskUpdate', { taskId: '1', status: 'completed' });
    resolve('qa-update', 'Updated task #1 status', { success: true });
    call('qa-update-2', 'TaskUpdate', { taskId: '2', status: 'in_progress', addBlockedBy: ['1'] });
    resolve('qa-update-2', 'Updated task #2 status', { success: true });
    call('qa-agent', 'Agent', { description: 'Comprobar los eventos del protocolo', subagent_type: 'Explore' });
    task('task_started', 'qa-worker-claude', { task_type: 'local_agent', run_id: 'qa-work-1', tool_use_id: 'qa-agent', description: 'Comprobar los eventos del protocolo' });
    emit({ type: 'assistant', parent_tool_use_id: 'qa-agent', message: { id: randomUUID(), usage: claudeTokens,
      content: [{ type: 'tool_use', id: 'child-read', name: 'Read', input: { file_path: 'contrato.json' } }] } });
    task('task_progress', 'qa-worker-claude', { run_id: 'qa-work-1', tool_use_id: 'qa-agent',
      summary: 'Contraste de campos en curso.', last_tool_name: 'Read', usage: { total_tokens: 240, tool_uses: 1, duration_ms: 85 } });
    task('task_notification', 'qa-worker-claude', { run_id: 'qa-work-1', tool_use_id: 'qa-agent', status: 'completed',
      summary: 'Contrato comprobado. El contador acumulado y la última solicitud tienen alcances distintos.',
      usage: { total_tokens: 320, tool_uses: 2, duration_ms: 160 } });
    task('task_notification', 'qa-unidentified', { status: 'completed', summary: 'Evento sin datos de delegación' });
    task('task_started', 'qa-background', { task_type: 'local_bash', description: 'Comprobar datos incompletos' });
    task('task_notification', 'qa-background', { status: 'failed', summary: 'El fixture omitió un campo requerido.' });
  };
  const input = createInterface({ input: process.stdin });
  for await (const line of input) {
    const msg = JSON.parse(line);
    if (msg.type === 'control_request' && msg.request.subtype === 'initialize') {
      await catalogGate();
      emit({ type: 'control_response', response: {
        request_id: msg.request_id, response: { models: settings().retired ? [] : profiles, account: { tokenSource: 'oauth' }, claude_code_version: '2.1.325' },
      } });
    } else if (msg.type === 'user') {
      const prompt = msg.message.content[0].text;
      tag = tagOf(prompt);
      sessionId = getFlag('--resume') ?? randomUUID();
      log({ type: 'start', tag, model, effort: getFlag('--effort'), settings: getFlag('--settings'), cwd: process.cwd(), prompt: markers(prompt), sessionId });
      const insights = tag.startsWith('INSIGHTS-CLAUDE');
      emit({ type: 'system', subtype: 'init', session_id: sessionId, model: insights || tag === 'CTX-1014' ? 'claude-haiku-5-5' : model });
      if (tag === 'IMAGE-1017' || tag === 'IMAGE-HOLD-1017') {
        const id='qa-image-1017';
        emit({type:'assistant',message:{id:randomUUID(),content:[{type:'tool_use',id,name:'RenderFixture',input:{}}]}});
        const result={type:'user',message:{content:[{type:'tool_result',tool_use_id:id,content:[{type:'image',source:{type:'base64',media_type:'image/png',data:dailyImages.png}}]}]}};
        emit(result); emit(result);
        if (tag !== 'IMAGE-HOLD-1017') finish('Imagen PNG recibida de la herramienta.');
      } else if (tag === 'LINKS-1017') {
        finish('[Documento](./native.md) · [Código](./native.json) · [Imagen](./native.png) · [Mismo documento](./native.md#L2) · [Externo](../outside.txt)');
      } else if (tag.startsWith('DUO-')) {
        if(tag==='DUO-ALT'&&duoPhase(prompt)==='build') {
          writeFileSync(join(process.cwd(),'hola.txt'),'hola!\n');
          finish('Hecho.\n\n'+duoFence('duo-report',{contract:'duovra.duo.report/1',completedTasks:['T1'],filesModified:['hola.txt'],filesCreated:[],testsRun:[{command:'fixture local',result:'passed'}],deviations:[],needsAuthorization:[]}));
          continue;
        }
        const body = duoClaude(tag, prompt);
        setTimeout(() => finish(body), 220);
      } else if (insights) {
        reportInsights();
        setTimeout(() => finish('Claude completó la comprobación de los eventos.'), 280);
      } else if (tag === 'CHAT-CLAUDE') {
        // 1.0.4: mensajes de progreso entre grupos de herramientas, en el orden real del protocolo.
        const say = (text) => emit({ type: 'assistant', message: { id: randomUUID(), content: [{ type: 'text', text }] } });
        const use = (id, name, input, output) => {
          emit({ type: 'assistant', message: { id: randomUUID(), content: [{ type: 'tool_use', id, name, input }] } });
          emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: output }] } });
        };
        const steps = [
          () => say('Voy a revisar el componente del chat.'),
          () => use('chat-read-1', 'Read', { file_path: 'src/Chat.tsx' }, 'export function Chat() {}'),
          () => use('chat-read-2', 'Read', { file_path: 'src/state.ts' }, 'export const state = {};'),
          () => say('He encontrado el problema en la gestión del estado.'),
          () => use('chat-bash', 'Bash', { command: 'npm run build', description: 'Compilar' }, 'built in 1.2s'),
        ];
        let at = 0;
        timer = setInterval(() => {
          if (at < steps.length) steps[at++]();
          else finish('He solucionado el problema y la compilación funciona correctamente.\n\n```ts\nexport const fixed = true;\n```');
        }, 180);
      } else if (tag === 'VISUAL-CLAUDE') {
        const id = 'qa-visual-tool';
        emit({ type: 'assistant', message: { id: randomUUID(), content: [{ type: 'tool_use', id, name: 'RenderReport', input: {} }] } });
        emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: toolOutput }] } });
        finish(fixtureResponse(tag));
      } else if (tag === 'GRANT-1014') {
        // 1.0.14 · incidencia 18: el mismo `echo a > a.txt` dos veces, como Claude Code 2.1.325 tras aceptarlo
        // «para la sesión» (la regla sugerida no cubre la redirección); después, un comando distinto.
        grantAsk('g1', 'echo a > a.txt');
      } else if (tag === 'CTX-1014') {
        // 1.0.14 · incidencia 16: uso de cada petición (`message.usage`) durante el turno, sin ventana hasta el final.
        let n = 0;
        timer = setInterval(() => {
          if (n < 3) emit({ type: 'assistant', message: { id: randomUUID(), model: 'claude-haiku-5-5', content: [],
            usage: { input_tokens: 400, cache_read_input_tokens: 40000 + 20000 * n++, cache_creation_input_tokens: 0, output_tokens: 30 } } });
          else if (released('CTX-1014')) {
            clearInterval(timer);
            emit({ type: 'assistant', message: { id: randomUUID(), content: [{ type: 'text', text: 'Contexto comprobado.' }] } });
            emit({ type: 'result', subtype: 'success', is_error: false, errors: [], uuid: randomUUID(), session_id: sessionId,
              usage: { input_tokens: 400, cache_read_input_tokens: 80000, cache_creation_input_tokens: 0, output_tokens: 30 },
              modelUsage: { 'claude-haiku-5-5': { contextWindow: 200_000, maxOutputTokens: 8192 } }, duration_ms: 300, num_turns: 3 });
          }
        }, 250);
      } else if (tag.startsWith('PERMISSION')) {
        const tool = { type: 'tool_use', id: toolId, name: 'Write', input: { file_path: 'qa.txt', content: 'simulado' } };
        emit({ type: 'assistant', message: { id: randomUUID(), content: [tool] } });
        emit({ type: 'control_request', request_id: toolId, request: {
          subtype: 'can_use_tool', tool_name: 'Write', tool_use_id: toolId, input: tool.input,
        } });
      } else if (tag.startsWith('HOLD')) {
        timer = setInterval(() => { if (released(tag)) finish('Claude completó ' + tag); }, 40);
      } else if (tag.startsWith('FAIL')) {
        setTimeout(() => finish('Fallo simulado de Claude', true), 150);
      } else {
        setTimeout(() => finish(fixtureResponse(tag) ?? 'Claude completó ' + tag), 220);
      }
    } else if (msg.type === 'control_response' && tag === 'GRANT-1014') {
      const r = msg.response.response;
      log({ type: 'grant', request: msg.response.request_id, behavior: r.behavior, destinations: (r.updatedPermissions ?? []).map((x) => x.destination) });
      const next = grantOrder.shift();
      if (next) grantAsk(next[0], next[1]);
      else finish('Claude procesó las autorizaciones');
    } else if (msg.type === 'control_response') {
      const declined = msg.response.response.behavior === 'deny';
      log({ type: 'permission', tag, decision: declined ? 'decline' : 'accept' });
      emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: toolId, is_error: declined,
        content: declined ? 'El usuario rechazó esta acción desde Duovra.' : 'Herramienta simulada.' }] } });
      finish(declined ? 'Claude respetó el rechazo' : 'Claude procesó la autorización');
    } else if (msg.type === 'control_request' && msg.request.subtype === 'interrupt') {
      log({ type: 'cancel', tag });
      finish('Claude se detuvo');
    }
  }
  clearInterval(timer);
} else if (agent === 'codex' && mode === 'app-server') {
  const active = new Map();
  const previous = new Map();
  const threadCwd = new Map();
  const notify = (method, params) => emit({ method, params });
  const tokenPath = (threadId) => join(profile, threadId + '.tokens.json');
  const reportTokens = (run, times, repeat = true) => {
    const path = tokenPath(run.threadId);
    let total = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
    for (let i = 0; i < times; i++) {
      total = Object.fromEntries(codexKeys.map((key) => [key, (total[key] ?? 0) + codexRequest[key]]));
      const params = {
        threadId: run.threadId, turnId: run.id,
        tokenUsage: { total, last: codexRequest, modelContextWindow: run.tag === 'INSIGHTS-RESUME' ? null : 258_400 },
      };
      writeFileSync(path, JSON.stringify(total));
      notify('thread/tokenUsage/updated', params);
      if (repeat) notify('thread/tokenUsage/updated', params);
    }
  };
  const reportInsights = (run) => {
    const emitTurn = (method, value) => notify(method, { threadId: run.threadId, turnId: run.id, ...value });
    const plan = (states) => emitTurn('turn/plan/updated', { explanation: 'Verificar el flujo de uso en Duovra.',
      plan: ['Leer eventos de ambos proveedores', 'Reconciliar tokens y caché', 'Comprobar reinicio en SQLite']
        .map((step, index) => ({ step, status: states[index] })) });
    plan(['inProgress', 'pending', 'pending']);
    plan(['completed', 'inProgress', 'pending']);
    plan(['completed', 'inProgress', 'pending']);
    emitTurn('item/completed', { item: { id: run.id + '-compaction', type: 'contextCompaction' } });
    const delegate = (method, id, tool, data) => emitTurn(method, { item: {
      id, type: 'collabAgentToolCall', senderThreadId: run.threadId, receiverThreadIds: [], agentsStates: {}, tool, ...data,
    } });
    delegate('item/completed', run.id + '-spawn', 'spawnAgent', {
      status: 'completed', receiverThreadIds: ['qa-sub-codex-a'], prompt: 'Revisar los snapshots acumulados del hilo.',
      model: 'gpt-6-luna', reasoningEffort: 'high', agentsStates: { 'qa-sub-codex-a': { status: 'running', message: null } },
    });
    emitTurn('item/completed', { item: { id: run.id + '-sub-b', type: 'subAgentActivity',
      agentThreadId: 'qa-sub-codex-b', agentPath: 'revisión', model: 'gpt-6-luna', kind: 'started' } });
    delegate('item/completed', run.id + '-wait', 'wait', {
      status: 'completed', receiverThreadIds: ['qa-sub-codex-a', 'qa-sub-codex-b', 'qa-no-evidence'],
      agentsStates: { 'qa-sub-codex-a': { status: 'completed', message: 'La repetición del snapshot conserva el mismo consumo.' },
        'qa-sub-codex-b': { status: 'interrupted', message: 'Resultado parcial de la revisión.' } },
    });
  };
  const completion = (run, status) => ({ threadId: run.threadId, turn: {
    id: run.id, status, error: status === 'failed' ? { message: 'Fallo simulado de Codex' } : null,
  } });
  const finish = (run, status, response = 'Codex completó ' + run.tag, silent = false) => {
    if (!active.has(run.threadId)) return;
    clearInterval(run.timer);
    active.delete(run.threadId);
    const item = { id: run.id + '-text', type: 'agentMessage', text: response };
    const event = completion(run, status);
    const file = join(profile, run.threadId + '.turns.json');
    const turns = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    writeFileSync(file, JSON.stringify([...turns, { ...event.turn, items: [item] }]));
    log({ type: 'terminal', tag: run.tag, status, threadId: run.threadId, turnId: run.id, silent });
    if (silent) return;
    notify('item/completed', { threadId: run.threadId, turnId: run.id, item });
    notify('turn/completed', event);
    previous.set(run.threadId, event);
    notify('turn/completed', event);
  };
  const input = createInterface({ input: process.stdin });
  const batchDecisions = [];
  const ask = (run, name, turnId = run.id) => emit({
    id: 'approval-' + name, method: 'item/commandExecution/requestApproval', params: {
      threadId: run.threadId, turnId, itemId: 'qa-' + name, command: 'Operación simulada',
      availableDecisions: ['accept', 'decline'],
    },
  });
  for await (const line of input) {
    const { id, method, params, result } = JSON.parse(line);
    if (!method && typeof id === 'string' && id.startsWith('question-sync-')) {
      const run = [...active.values()].find(r => id === 'question-sync-' + r.id);
      log({ type: 'sync-answer', requestId: id, tag: run?.tag, turnId: run?.id, answers: result?.answers });
      if (run) finish(run, 'completed', 'Pregunta síncrona respondida en el mismo turno.');
      continue;
    }
    if (!method && typeof id === 'string' && id.startsWith('approval-')) {
      log({ type: 'codex-permission', name: id, decision: result?.decision });
      if (id.startsWith('approval-batch-')) batchDecisions.push(id);
      continue;
    }
    const reply = (result) => emit({ id, result });
    const reject = (code, message) => emit({ id, error: { code, message } });
    if (method === 'initialize') reply({ userAgent: 'duovra-queue-fixture' });
    else if (method === 'config/read') reply({config:{mcp_servers:{}}});
    else if (method === 'account/read') reply({ account: settings().offline ? null : {
      type: 'chatgpt', email: (settings().identity ?? account) + '@qa.invalid',
    }, requiresOpenaiAuth: true });
    else if (method === 'model/list') {
      await catalogGate();
      if (settings().catalogError) {
        reject(-32603, 'Catálogo no disponible temporalmente');
        continue;
      }
      const models = ['gpt-6-luna', 'gpt-6.2-sol'].filter((model) => model !== settings().retired);
      reply({ data: models.map((model) => ({ model, displayName: model, supportedReasoningEfforts: [
        { reasoningEffort: 'medium' }, { reasoningEffort: 'high' },
      ], defaultReasoningEffort: 'high', isDefault: model === 'gpt-6-luna',
      serviceTiers: model === 'gpt-6-luna' ? [{ id: 'priority', name: 'Fast', description: '1.5x speed' }] : [] })) });
    } else if (method === 'thread/start') {
      // La política del hilo viaja aquí; turn/start solo la repite si cambia (prepare_turn_policy).
      const id = randomUUID();
      log({ type: 'thread', threadId: id, sandbox: params.sandbox, approvalPolicy: params.approvalPolicy });
      threadCwd.set(id, params.cwd ?? process.cwd());
      reply({ thread: { id }, model: params.model });
    }
    else if (method === 'thread/resume') reply({ thread: { id: params.threadId }, model: 'gpt-6-luna' });
    else if (method === 'thread/read') {
      const file = join(profile, params.threadId + '.turns.json');
      reply({ thread: { id: params.threadId, turns: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [] } });
    } else if (method === 'turn/start') {
      const threadId = params.threadId;
      const prompt = params.input[0].text;
      const tag = tagOf(prompt);
      if (tag.startsWith('SANDBOX-')) {
        log({ type: 'policy', tag, threadId, policy: params.sandboxPolicy?.type });
        if (tag === 'SANDBOX-REJECT') {
          reject(401, 'Unauthorized: qa-canario');
          continue;
        }
        if (tag === 'SANDBOX-INCOMPLETE') {
          reply({});
          continue;
        }
      }
      const run = { id: randomUUID(), threadId, tag };
      active.set(threadId, run);
      log({ type: 'start', tag, model: params.model, effort: params.effort, speed: params.serviceTierForTurn ?? null, prompt: markers(prompt), threadId, turnId: run.id, sandboxPolicy: params.sandboxPolicy, approvalPolicy: params.approvalPolicy });
      reply({ turn: { id: run.id, status: 'inProgress' } });
      notify('turn/started', { threadId, turn: { id: run.id } });
      const old = previous.get(threadId);
      if (old) {
        notify('turn/completed', old);
        log({ type: 'duplicate', tag, oldTurn: old.turn.id });
      }
      if (tag === 'IMAGE-1017' || tag === 'IMAGE-HOLD-1017') {
        const item={id:run.id+'-image',type:'mcpToolCall',server:'fixture',tool:'render',status:'completed',result:{content:[{type:'image',mimeType:'image/jpeg',data:dailyImages.jpeg}]}};
        notify('item/completed',{threadId,turnId:run.id,item}); notify('item/completed',{threadId,turnId:run.id,item});
        if (tag !== 'IMAGE-HOLD-1017') {
          const preview = process.env.DUOVRA_PHASE7_PREVIEW_URL;
          const link = /^http:\/\/127\.0\.0\.1:\d+\/local$/.test(preview ?? '') ? '\n\n[Vista local de Fase 7](' + preview + ')' : '';
          finish(run,'completed','Imagen JPEG recibida de la herramienta.' + link);
        }
        continue;
      }
      if (tag === 'PHASE3-1017') {
        const changes=Array.from({length:26},(_,i)=>({path:`agent-${String(i).padStart(2,'0')}.txt`,kind:{type:'update'},
          diff:i===0?'@@ -1,4000 +1,4000 @@\n'+Array.from({length:4000},(_,n)=>'-old '+n).join('\n')+'\n'+Array.from({length:4000},(_,n)=>'+new '+n).join('\n'):'@@ -1 +1 @@\n-old\n+new'}));
        notify('item/completed',{threadId,turnId:run.id,item:{id:run.id+'-files',type:'fileChange',status:'completed',changes}});
        // F6-03: el agregado rezagado no debe ocultar la edición individual ni las otras rutas.
        notify('turn/diff/updated',{threadId,turnId:run.id,diff:'diff --git a/agent-01.txt b/agent-01.txt\n--- a/agent-01.txt\n+++ b/agent-01.txt\n@@ -1 +1 @@\n-old\n+mid\n'});
        for(let i=0;i<3;i++)notify('item/completed',{threadId,turnId:run.id,item:{id:run.id+'-op'+i,type:'commandExecution',command:'qa operation '+i,cwd:process.cwd(),status:i===2?'failed':'completed',aggregatedOutput:'fixture '+i,exitCode:i===2?1:0,durationMs:20,commandActions:[]}});
        finish(run,'completed','Fixture nativa de cambios y operaciones.'); continue;
      }
      if (tag.startsWith('DUO-')) {
        const phase = duoPhase(prompt);
        if(tag==='DUO-ALT'&&['plan','review','format'].includes(phase)) {
          finish(run,'completed',duoClaude(tag,prompt));continue;
        }
        const n = duoCount(tag + '-build');
        const cwd = threadCwd.get(threadId) ?? process.cwd();
        log({ type: 'duo', agent: 'codex', tag, phase, cwd });
        const itemId = run.id + '-text';
        notify('item/agentMessage/delta', { threadId, turnId: run.id, itemId, delta: 'Implemento el plan aprobado' });
        const done = () => {
          writeFileSync(join(cwd, 'hola.txt'), phase === 'fix' || tag === 'DUO-OK' || tag === 'DUO-HOLD' ? 'hola!\n' : 'hola\n');
          notify('item/completed', { threadId, turnId: run.id, item: { id: 'duo-c' + n, type: 'commandExecution', command: 'npm test', cwd, status: 'completed', aggregatedOutput: '1 test ok', exitCode: 0, durationMs: 40, commandActions: [] } });
          const report = { contract: 'duovra.duo.report/1', completedTasks: ['T1'], filesModified: n > 1 ? ['hola.txt'] : [], filesCreated: n > 1 ? [] : ['hola.txt'],
            testsRun: [{ command: 'npm test', result: 'passed' }], deviations: [], needsAuthorization: [] };
          finish(run, 'completed', 'Hecho.\n\n' + duoFence('duo-report', report));
        };
        if (['DUO-HOLD', 'DUO-PARTIAL'].includes(tag) && phase === 'build') run.timer = setInterval(() => { if (released(tag + '-BUILD')) { clearInterval(run.timer); done(); } }, 40);
        else setTimeout(done, 400);
        continue;
      }
      if (tag === 'MASCOT-CODEX') {
        const at = (it, done) => notify(done ? 'item/completed' : 'item/started', { threadId, turnId: run.id, item: it });
        const read = { id: 'm1', type: 'commandExecution', command: 'Get-Content src/math.js', cwd: 'C:/qa', status: 'inProgress', commandActions: [{ type: 'read', command: 'Get-Content src/math.js', name: 'math.js', path: 'C:/qa/src/math.js' }] };
        const edit = { id: 'm2', type: 'fileChange', status: 'inProgress', changes: [{ path: 'C:/qa/src/math.js', kind: { type: 'update' }, diff: '@@ -1 +1,2 @@\n+export const resta = (a, b) => a - b;' }] };
        const tool = { id: 'm3', type: 'commandExecution', command: 'npm test', cwd: 'C:/qa', status: 'inProgress', commandActions: [] };
        const steps = [
          () => at({ id: 'm0', type: 'reasoning', summary: [], content: [] }, false),
          () => { at({ id: 'm0', type: 'reasoning', summary: [], content: [] }, true); at(read, false); },
          () => { at({ ...read, status: 'completed', exitCode: 0, aggregatedOutput: 'ok' }, true); at(edit, false); },
          () => { at({ ...edit, status: 'completed' }, true); at(tool, false); },
          () => { at({ ...tool, status: 'completed', exitCode: 0, aggregatedOutput: '4 tests ok' }, true); ask(run, 'mascot'); },
        ];
        let step = 0;
        run.timer = setInterval(() => {
          if (step < steps.length) {
            if (existsSync(join(root, 'MASCOT-STEP-' + step + '.release'))) steps[step++]();
          } else if (released('MASCOT-CODEX')) finish(run, 'completed', 'Listo: resta(a, b) añadida y probada.');
        }, 60);
        continue;
      }
      if (tag === 'ASK-SYNC-1014') {
        emit({ id: 'question-sync-' + run.id, method: 'item/tool/requestUserInput', params: {
          threadId, turnId: run.id, itemId: 'sync-question', questions: [{ id: 'database', header: 'Persistencia',
            question: '¿Qué base de datos uso?', options: [{ label: 'SQLite', description: 'Archivo local' }, { label: 'PostgreSQL', description: 'Servidor' }] }] } });
        continue;
      }
      if (tag === 'ASK-1014') {
        // 1.0.14 · incidencias 1, 2, 4, 6 y 16: nota de trabajo, paso correcto, paso fallido, uso del contexto en
        // vivo y una pregunta de `request_user_input_async` (agentMessage `delivery: async`). El turno sigue
        // activo hasta que llega la respuesta por `turn/steer`.
        const item = (it) => notify('item/completed', { threadId, turnId: run.id, item: it });
        const steps = [
          () => item({ id: 'k1', type: 'agentMessage', text: 'Reviso la configuración antes de elegir la base de datos.', phase: 'commentary' }),
          () => item({ id: 'k2', type: 'commandExecution', command: 'Get-Content package.json', cwd: 'C:/qa', status: 'completed', aggregatedOutput: '{ "name": "qa" }', exitCode: 0, durationMs: 90, commandActions: [{ type: 'read', command: 'Get-Content package.json', name: 'package.json', path: 'C:/qa/package.json' }] }),
          () => item({ id: 'k3', type: 'commandExecution', command: 'npm run db:check', cwd: 'C:/qa', status: 'failed', aggregatedOutput: 'Error: no hay ninguna base de datos configurada', exitCode: 2, durationMs: 310, commandActions: [] }),
          () => reportTokens(run, 1, false),
          () => item({ id: 'k4', type: 'agentMessage', text: '¿Qué base de datos uso?', phase: 'commentary', delivery: 'async',
            questions: [{ title: '¿Qué base de datos uso?', options: ['SQLite (Recomendado)', 'PostgreSQL'] }] }),
        ];
        let at = 0;
        run.timer = setInterval(() => { if (at < steps.length) steps[at++](); else clearInterval(run.timer); }, 220);
        continue;
      }
      if (tag === 'STREAM-1014') {
        // 1.0.14 · incidencia 3: tres ráfagas grandes (80, 144 y 33 caracteres) separadas por pausas.
        const itemId = run.id + '-text';
        const parts = ['La persistencia queda en SQLite con un único archivo junto al proyecto y migraciones ', 'versionadas. Las consultas pasan por una capa pequeña que valida cada entrada y devuelve errores claros cuando falta un dato obligatorio o el tipo ', 'no coincide. Las pruebas pasan.'];
        let at = 0;
        run.timer = setInterval(() => {
          if (at < parts.length) notify('item/agentMessage/delta', { threadId, turnId: run.id, itemId, delta: parts[at++] });
          else if (released('STREAM-1014')) finish(run, 'completed', parts.join(''));
        }, 700);
        continue;
      }
      if (tag === 'APPROVE-1014') {
        // 1.0.14 · incidencia 17: tres comandos en paralelo, una solicitud por comando (como codex-cli 0.172).
        for (const n of [1, 2, 3]) emit({ id: 'approval-batch-' + n, method: 'item/commandExecution/requestApproval', params: {
          threadId, turnId: run.id, itemId: 'qa-batch-' + n, command: 'echo paso ' + n, availableDecisions: ['accept', 'decline'] } });
        run.timer = setInterval(() => {
          if (batchDecisions.length >= 3) finish(run, 'completed', 'Codex ejecutó los tres pasos autorizados.');
        }, 60);
        continue;
      }
      if (tag.startsWith('ACTIVITY')) {
        const item = (it, done = true) => notify(done ? 'item/completed' : 'item/started', { threadId, turnId: run.id, item: it });
        const steps = [
          () => item({ id: 'r0', type: 'reasoning', summary: [], content: [] }),
          () => item({ id: 'n1', type: 'agentMessage', text: 'Reviso el módulo y ejecuto las pruebas.', phase: 'commentary' }),
          () => item({ id: 'c1', type: 'commandExecution', command: 'Get-Content src/math.js', cwd: 'C:/qa', status: 'completed', aggregatedOutput: 'export function suma(a, b) { return a + b; }', exitCode: 0, durationMs: 140, commandActions: [{ type: 'read', command: 'Get-Content src/math.js', name: 'math.js', path: 'C:/qa/src/math.js' }] }),
          () => item({ id: 'r1', type: 'reasoning', summary: [], content: [] }),
          () => item({ id: 'c2', type: 'commandExecution', command: 'rg -n resta src', cwd: 'C:/qa', status: 'completed', aggregatedOutput: '', exitCode: 1, durationMs: 60, commandActions: [{ type: 'search', command: 'rg -n resta src', query: 'resta', path: 'src' }] }),
          () => item({ id: 'r2', type: 'reasoning', summary: ['**Plan**\n\nAñadir resta(a, b) y comprobarla.'], content: [] }),
          () => item({ id: 'f1', type: 'fileChange', status: 'completed', changes: [{ path: 'C:/qa/src/math.js', kind: { type: 'update' }, diff: '@@ -1 +1,2 @@\n export function suma(a, b) { return a + b; }\n+export function resta(a, b) { return a - b; }' }] }),
          () => item({ id: 'c3', type: 'commandExecution', command: 'npm test', cwd: 'C:/qa', status: 'completed', aggregatedOutput: '4 tests ok', exitCode: 0, durationMs: 2100, commandActions: [] }),
        ];
        let at = 0;
        run.timer = setInterval(() => {
          if (at < steps.length) steps[at++]();
          else if (!tag.startsWith('ACTIVITY-HOLD') || released(tag)) {
            finish(run, 'completed', tag === 'ACTIVITY-HOLD-REFINEMENT' ? refinementResponse : 'Añadí `resta(a, b)` y las pruebas pasan.');
          }
        }, 160);
        continue;
      }
      if (tag === 'INSIGHTS-CODEX') reportInsights(run);
      if (tag === 'INSIGHTS-CODEX' || tag.startsWith('INSIGHTS-RESUME')) reportTokens(run, 2);
      if (tag === 'HOLD-CANCEL') {
        notify('turn/plan/updated', { threadId, turnId: run.id,
          plan: [{ step: 'Paso activo antes de cancelar', status: 'inProgress' }] });
      }
      if (tag === 'HOLD-APPROVAL') {
        ask(run, 'old', old?.turn.id ?? 'turno-anterior');
        ask(run, 'current');
      }
      if (tag === 'HOLD-CRASH') ask(run, 'crash');
      if (['HOLD-STEER', 'HOLD-CRASH', 'HOLD-CANCEL', 'DURABLE-CRASH'].includes(tag)) reportTokens(run, 1);
      if (tag === 'HOLD-WIDGET-CODEX') {
        const itemId = run.id + '-text';
        const stream = (delta) => notify('item/agentMessage/delta', { threadId, turnId: run.id, itemId, delta });
        stream(firstChunk);
        run.timer = setInterval(() => {
          if (released(tag + '-FENCE') && !run.closedFence) { stream(throughFence); run.closedFence = true; }
          if (run.closedFence && released(tag + '-CLOSE') && !run.confirmedFence) { stream('\n'); run.confirmedFence = true; }
          if (run.confirmedFence && released(tag + '-MORE') && !run.afterFence) { stream(followingText); run.afterFence = true; }
          if (released(tag)) finish(run, 'completed', fixtureResponse(tag));
        }, 40);
      } else if (tag === 'HOLD-CHAT-JUMP') {
        const itemId = run.id + '-text';
        const stream = (delta) => notify('item/agentMessage/delta', { threadId, turnId: run.id, itemId, delta });
        const content = Array.from({ length: 70 }, (_, i) => 'Párrafo largo de comprobación ' + (i + 1) + '.').join('\n\n');
        const tail = '\n\nÚltimo fragmento de la respuesta.';
        stream(content);
        run.timer = setInterval(() => {
          if (released(tag + '-MORE') && !run.afterText) { stream(tail); run.afterText = true; }
          if (released(tag)) finish(run, 'completed', content + tail);
        }, 40);
      } else if (tag === 'HOLD-VISUAL-CODEX') {
        const itemId = run.id + '-text';
        const stream = (delta) => notify('item/agentMessage/delta', { threadId, turnId: run.id, itemId, delta });
        stream(streamStart);
        run.timer = setInterval(() => {
          if (!released(tag + '-CLOSE')) return;
          if (!run.closedFence) { stream(streamEnd); run.closedFence = true; }
          if (released(tag)) finish(run, 'completed', fixtureResponse(tag));
        }, 40);
      } else if (tag.startsWith('HOLD') || tag.startsWith('DURABLE')) {
        run.timer = setInterval(() => {
          if (released(tag)) finish(run, 'completed', 'Codex completó ' + tag, tag.startsWith('DURABLE'));
        }, 40);
        if (tag === 'HOLD-CRASH') appendFileSync(join(root, 'efecto-antes-del-cierre.txt'), 'una modificación simulada\n');
      } else {
        setTimeout(() => finish(run, tag.startsWith('FAIL') ? 'failed' : 'completed', fixtureResponse(tag)), 280);
      }
    } else if (method === 'turn/steer') {
      const run = active.get(params.threadId);
      if (!run) reject(-32600, 'thread not found: ' + params.threadId);
      else if (run.id !== params.expectedTurnId) reject(-32600, 'active_turn_mismatch');
      else if (params.input[0].text.includes('QA-REJECT')) reject(-32600, 'intervención rechazada por el fixture');
      else {
        const text = params.input[0].text;
        log({ type: 'steer', tag: run.tag, text, threadId: run.threadId, turnId: run.id });
        reply({ turnId: run.id });
        reportTokens(run, 1);
        setTimeout(() => finish(run, 'completed', fixtureResponse(run.tag) ?? 'Intervención aplicada en el turno activo: ' + text), 220);
      }
    } else if (method === 'turn/interrupt') {
      const run = active.get(params.threadId);
      if (run?.id !== params.turnId) reject(-32600, 'active_turn_mismatch');
      else {
        log({ type: 'cancel', tag: run.tag, threadId: run.threadId, turnId: run.id });
        reply({});
        if (run.tag === 'HOLD-CANCEL') ask(run, 'late');
        finish(run, 'interrupted', 'Codex se detuvo');
      }
    } else if (id != null) reject(-32601, 'Método de QA sin respuesta: ' + method);
  }
  for (const run of active.values()) clearInterval(run.timer);
}
