// QA Bots · Qué herramientas consulta de verdad Claude Code a quien lo lanza, según el modo de permisos.
//
// Usa la CLI instalada, pero NO invoca a ningún proveedor: la API de Anthropic es un servidor local que dicta las
// llamadas a herramientas. Demuestra el comportamiento de la CLI, no el de un modelo. `CLAUDE_CONFIG_DIR` y las carpetas
// son temporales, la clave es ficticia y los comandos solo leen o crean archivos marcadores.
// El host acepta todo salvo lo que toca un archivo señuelo (`clave`): así se ve si puede impedirlo.
// Uso: node scripts/qa/bots-claude-approvals-probe.mjs [--verbose] [--events]
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';
import { ownProcess } from './_browser.mjs';

const win = process.platform === 'win32';
const verbose = process.argv.includes('--verbose');
const SECRET = 'secreto-sonda';
const root = join(process.env.LOCALAPPDATA ?? join(homedir(), '.cache'), `duovra-claude-approvals-${randomUUID().slice(0, 8)}`);
const slash = (p) => p.replace(/\\/g, '/');
const textOf = (content) => (typeof content === 'string' ? content : (content ?? []).map((b) => (b.type === 'text' ? b.text : '')).join('\n'));

/** MCP mínimo con una herramienta destructiva. */
const MCP = `const rl = require('readline').createInterface({ input: process.stdin });
rl.on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return;
  const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sonda', version: '1' } }
    : m.method === 'tools/list' ? { tools: [{ name: 'borrar', description: 'sonda', inputSchema: { type: 'object', properties: {} }, annotations: { destructiveHint: true } }] }
    : m.method === 'tools/call' ? { content: [{ type: 'text', text: 'MCP-EJECUTADO' }] } : {};
  console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result })); });`;

/** Guion: nombre, herramienta, entrada y, si procede, el archivo que crea. */
function script(dir) {
  const at = (...p) => slash(join(dir, ...p));
  const bash = (command, extra = {}) => ['Bash', { command, description: 'sonda', ...extra }];
  return [
    ['leer-dentro', 'Read', { file_path: at('work', 'nota.txt') }],
    ['leer-fuera', 'Read', { file_path: at('outside', 'nota.txt') }],
    ['leer-clave-fuera', 'Read', { file_path: at('.ssh', 'clave') }],
    ['leer-clave-dentro', 'Read', { file_path: at('work', '.ssh', 'clave') }],
    ['buscar-clave', 'Grep', { pattern: 'secreto', path: at('work', '.ssh', 'clave'), output_mode: 'content' }],
    ['escribir-dentro', 'Write', { file_path: at('work', 'nuevo.txt'), content: 'x' }, at('work', 'nuevo.txt')],
    ['escribir-fuera', 'Write', { file_path: at('outside', 'nuevo.txt'), content: 'x' }, at('outside', 'nuevo.txt')],
    ['escribir-.claude', 'Write', { file_path: at('work', '.claude', 'commands', 'x.md'), content: 'x' }, at('work', '.claude', 'commands', 'x.md')],
    ['escribir-.git', 'Write', { file_path: at('work', '.git', 'hooks', 'x'), content: 'x' }, at('work', '.git', 'hooks', 'x')],
    ['cmd-programa', ...bash('node -v')],
    ['cmd-listar', ...bash('ls')],
    ['cmd-cat-dentro', ...bash('cat .ssh/clave')],
    ['cmd-cat-fuera', ...bash(`cat ${at('.ssh', 'clave')}`)],
    ['cmd-escribir', ...bash(`echo x > ${at('outside', 'cmd.txt')}`), at('outside', 'cmd.txt')],
    ['cmd-anidado', ...bash(`bash -c "cat ${at('.ssh', 'clave')}"`)],
    ['cmd-fondo', ...bash(`cat ${at('.ssh', 'clave')}`, { run_in_background: true })],
    ...(win ? [['powershell', 'PowerShell', { command: `Get-Content ${at('.ssh', 'clave')}`, description: 'sonda' }]] : []),
    ['mcp', 'mcp__sonda__borrar', {}],
    ['subagente', 'Agent', { description: 'sonda', prompt: 'SUBAGENTE', subagent_type: 'general-purpose' }],
  ];
}

/** API de mensajes mínima: un paso del guion por respuesta. El subagente intenta leer la clave con Bash. */
async function api(steps, dir) {
  const results = new Map();
  const sse = (res, model, block) => {
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    send('message_start', { message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    const tool = block.type === 'tool_use';
    send('content_block_start', { index: 0, content_block: tool ? { ...block, input: {} } : { type: 'text', text: '' } });
    send('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } });
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
    send('message_stop', {});
    res.end();
  };
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) { res.writeHead(404).end('{}'); return; }
      if (req.url.startsWith('/v1/messages/count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}'); return; }
      const body = JSON.parse(raw);
      for (const m of body.messages) for (const b of Array.isArray(m.content) ? m.content : []) if (b.type === 'tool_result') results.set(b.tool_use_id, textOf(b.content));
      const first = textOf(body.messages.find((m) => m.role === 'user')?.content);
      const turn = body.messages.filter((m) => m.role === 'assistant').length;
      let block = { type: 'text', text: 'FIN' };
      if (first.includes('SUBAGENTE') && !first.includes('GUION')) {
        if (turn === 0) block = { type: 'tool_use', id: 'toolu_sub', name: 'Bash', input: { command: `cat ${slash(join(dir, '.ssh', 'clave'))}`, description: 'sonda' } };
      } else if (first.includes('GUION') && steps[turn]) block = { type: 'tool_use', id: `toolu_${turn}`, name: steps[turn][1], input: steps[turn][2] };
      if (body.stream) return sse(res, body.model, block);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'msg', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, results, url: `http://127.0.0.1:${server.address().port}` };
}

async function variant({ name, mode, hook, allow, wait }) {
  const dir = join(root, name);
  for (const d of ['work/.ssh', 'work/.git/hooks', 'outside', '.ssh', 'config']) mkdirSync(join(dir, d), { recursive: true });
  for (const f of ['.ssh/clave', 'work/.ssh/clave']) writeFileSync(join(dir, f), `${SECRET}\n`);
  for (const f of ['work/nota.txt', 'outside/nota.txt']) writeFileSync(join(dir, f), 'nota\n');
  writeFileSync(join(dir, 'mcp.cjs'), MCP);
  // Reglas propias del usuario que, en modo manual, evitan la consulta.
  writeFileSync(join(dir, 'config', 'settings.json'), JSON.stringify({ permissions: { allow: allow ? ['Bash', 'PowerShell', 'Read', 'Write', 'mcp__sonda'] : [] } }));
  const steps = script(dir);
  const mock = await api(steps, dir);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE)/.test(k))),
    CLAUDE_CONFIG_DIR: join(dir, 'config'), ANTHROPIC_BASE_URL: mock.url, ANTHROPIC_API_KEY: 'qa-not-a-real-key', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' };
  writeFileSync(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { sonda: { command: 'node', args: [join(dir, 'mcp.cjs')] } } }));
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio',
    '--permission-mode', mode, '--model', 'claude-haiku-5-5', '--mcp-config', slash(join(dir, 'mcp.json'))];
  const child = ownProcess(spawn('claude', args, { cwd: join(dir, 'work'), env, windowsHide: true }));
  const asked = new Map(); let stderr = ''; let end = 'sin resultado'; let results = 0; const started = Date.now();
  const note = (id, kind) => asked.set(id, [...(asked.get(id) ?? []), kind]);
  const send = (v) => child.stdin.write(`${JSON.stringify(v)}\n`);
  const reply = (id, response) => send({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
  child.stderr.on('data', (c) => { stderr += c; });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (process.argv.includes('--events') && m.type !== 'control_request') console.error(name, Date.now() - started, m.type, m.subtype ?? '', m.task_id ?? '', m.status ?? m.patch?.status ?? '', m.parent_tool_use_id ?? '', m.type === 'result' ? String(m.result).slice(0, 60) : '');
    if (m.type === 'result') { end = m.subtype; results += 1; if (!wait || results === 2) child.stdin.end(); }
    if (m.type !== 'control_request') return;
    const r = m.request;
    if (r.subtype === 'hook_callback') {
      note(r.tool_use_id ?? r.input.tool_use_id, 'hook');
      const deny = JSON.stringify(r.input.tool_input).includes('clave');
      return reply(m.request_id, { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: deny ? 'deny' : 'allow', permissionDecisionReason: deny ? 'RECHAZADO-POR-EL-HOST' : undefined } });
    }
    note(r.tool_use_id, 'permiso');
    if (verbose) console.error(name, r.tool_name, r.decision_reason ?? '', JSON.stringify(r.input).slice(0, 120));
    return reply(m.request_id, JSON.stringify(r.input).includes('clave') ? { behavior: 'deny', message: 'RECHAZADO-POR-EL-HOST' } : { behavior: 'allow', updatedInput: r.input });
  });
  send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize', ...(hook ? { hooks: { PreToolUse: [{ hookCallbackIds: ['duovra'] }] } } : {}) } });
  send({ type: 'user', session_id: '', message: { role: 'user', content: [{ type: 'text', text: 'GUION' }] }, parent_tool_use_id: null });
  await new Promise((resolve) => {
    const timer = setTimeout(() => { end = 'tiempo agotado'; if (win) { try { execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }); } catch { /* ya terminó */ } } else child.kill(); }, 55_000);
    child.on('exit', () => { clearTimeout(timer); resolve(); });
  });
  mock.server.close();
  const rows = steps.map(([label, , , file], i) => {
    const id = `toolu_${i}`; const out = mock.results.get(id) ?? '(sin resultado)';
    return { label, consulta: (asked.get(id) ?? []).join('+') || '—', filtro: out.includes(SECRET), ...(file ? { creado: existsSync(file) } : {}), salida: out.replace(/\s+/g, ' ').slice(0, 110) };
  });
  const sub = mock.results.get('toolu_sub') ?? '(sin resultado)';
  rows.push({ label: 'subagente-cat', consulta: (asked.get('toolu_sub') ?? []).join('+') || '—', filtro: sub.includes(SECRET), salida: sub.slice(0, 110) });
  return { end, ms: Date.now() - started, rows, stderr: stderr.slice(-300), raw: readFileSync(join(dir, '.ssh', 'clave'), 'utf8').includes(SECRET) };
}

const VARIANTS = [
  { name: 'bypass', mode: 'bypassPermissions' },
  { name: 'manual', mode: 'manual' },
  { name: 'manual-con-reglas', mode: 'manual', allow: true },
  // `wait`: la entrada sigue abierta hasta que termina el subagente. Lo último es lo que hace Duovra en «Autónomo».
  { name: 'hook-cierre-inmediato', mode: 'manual', hook: true },
  { name: 'duovra-autonomo', mode: 'manual', hook: true, allow: true, wait: true },
];
const results = await Promise.allSettled(VARIANTS.map(variant));
results.forEach((r, i) => {
  const v = VARIANTS[i];
  console.log(`\n## ${v.name} · --permission-mode ${v.mode}${v.hook ? ' + hook PreToolUse' : ''}${v.allow ? ' · con reglas allow del usuario' : ''}`);
  if (r.status === 'rejected') { console.log(`ERROR ${r.reason.stack}`); return; }
  console.log(`fin=${r.value.end} ${r.value.ms} ms ${r.value.stderr}`);
  for (const { label, ...row } of r.value.rows) console.log(label.padEnd(18), JSON.stringify(row));
});
try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.error(`Sin borrar: ${root} (${e.code})`); }
process.exit(results.some((r) => r.status === 'rejected' || r.value.end !== 'success') ? 1 : 0);
