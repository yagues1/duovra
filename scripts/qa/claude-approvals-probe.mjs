// QA 1.0.14 · incidencias 17 y 18: solicitudes `can_use_tool` que envía la CLI real de Claude Code para
// comandos, SIN invocar modelos (API de Anthropic simulada en 127.0.0.1, CLAUDE_CONFIG_DIR y proyecto
// temporales, clave ficticia). No usa `native-qa-blocked.mjs` (mismo criterio que
// `duo-readonly-claude-protocol.mjs`): no abre Duovra ni toca la instalación personal.
//
// Escenarios: `single` (un Bash), `parallel` (dos Bash en la misma respuesta), `repeat` (el mismo Bash en
// dos respuestas seguidas) y `session` (igual que repeat, pero el host acepta «para la sesión» con las
// sugerencias de la CLI). Los argumentos de la CLI coinciden con los de `agents/claude.rs` en modo manual.
// Uso: node scripts/qa/claude-approvals-probe.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';
import { killTree, ownProcess } from './_browser.mjs';

const tool = (name, input) => ({ type: 'tool_use', id: `toolu_${Math.random().toString(16).slice(2, 14)}`, name, input });
const bash = (command) => tool('Bash', { command, description: 'Prueba' });
const SCENARIOS = {
  single: (n) => (n === 0 ? [bash('echo a > a.txt')] : null),
  parallel: (n) => (n === 0 ? [bash('echo a > a.txt'), bash('echo b > b.txt')] : null),
  repeat: (n) => (n < 2 ? [bash('echo a > a.txt')] : null),
  session: (n) => (n < 2 ? [bash('echo a > a.txt')] : null),
  // Igual que `session` con un comando sin redirección.
  'session-plain': (n) => (n < 2 ? [bash('npm --version --loglevel=silent')] : null),
  // 1.0.14: lo que envía Duovra al aceptar «para la sesión» (reglas con destino `session`).
  'session-scoped': (n) => (n < 2 ? [bash('npm --version --loglevel=silent')] : null),
};
const textOf = (content) => typeof content === 'string' ? content : (content ?? []).map((b) => b.type === 'text' ? b.text : '').join('\n');

function sse(res, model, content) {
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  send('message_start', { message: { id: `msg_${Date.now()}_${Math.random()}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null,
    usage: { input_tokens: 12, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
  content.forEach((block, index) => {
    if (block.type === 'text') {
      send('content_block_start', { index, content_block: { type: 'text', text: '' } });
      send('content_block_delta', { index, delta: { type: 'text_delta', text: block.text } });
    } else {
      send('content_block_start', { index, content_block: { ...block, input: {} } });
      send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
    }
    send('content_block_stop', { index });
  });
  send('message_delta', { delta: { stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 8 } });
  send('message_stop', {});
  res.end();
}

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const url = req.url ?? '';
    if (req.method === 'POST' && url.startsWith('/v1/messages/count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ input_tokens: 12 }));
    }
    if (req.method === 'POST' && url.startsWith('/v1/messages')) {
      const body = JSON.parse(raw || '{}');
      const first = body.messages?.find((m) => m.role === 'user');
      const scenario = /SCENARIO:([\w-]+)/.exec(textOf(first?.content))?.[1];
      const results = (body.messages ?? []).filter((m) => m.role === 'assistant').length;
      // Solo escenarios propios del guion (CodeQL js/unvalidated-dynamic-method-call).
      const play = scenario && Object.hasOwn(SCENARIOS, scenario) ? SCENARIOS[scenario] : null;
      const blocks = typeof play === 'function' ? play(results) : null;
      const content = blocks ?? [{ type: 'text', text: 'listo' }];
      if (body.stream) return sse(res, body.model, content);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ id: 'msg_plain', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }));
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{}');
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const config = mkdtempSync(join(tmpdir(), 'duovra-1014-claude-config-'));
const project = mkdtempSync(join(tmpdir(), 'duovra-1014-claude-project-'));
writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
writeFileSync(join(project, 'README.md'), '# QA\n');
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_)/.test(k))),
  CLAUDE_CONFIG_DIR: config, ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: 'qa-not-a-real-key',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
};

function run(scenario) {
  return new Promise((resolve) => {
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio', '--permission-mode', 'manual', '--model', 'claude-haiku-5-5'];
    const child = ownProcess(spawn('claude', args, { cwd: project, env, shell: true }));
    const asked = [];
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let m; try { m = JSON.parse(line); } catch { return; }
      if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
        asked.push({ tool: m.request.tool_name, toolUseId: m.request.tool_use_id, command: m.request.input?.command, suggestions: m.request.permission_suggestions ?? [] });
        const response = { behavior: 'allow', updatedInput: m.request.input };
        const suggestions = m.request.permission_suggestions ?? [];
        if ((scenario === 'session' || scenario === 'session-plain') && suggestions.length) response.updatedPermissions = suggestions;
        if (scenario === 'session-scoped' && suggestions.length) response.updatedPermissions = suggestions.map((x) => ({ ...x, destination: 'session' }));
        child.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } }) + '\n');
      }
      if (m.type === 'result') child.stdin.end();
    });
    const timer = setTimeout(() => killTree(child), 60_000);
    child.on('exit', () => { clearTimeout(timer); resolve(asked); });
    child.stdin.write(JSON.stringify({ type: 'user', session_id: '', message: { role: 'user', content: [{ type: 'text', text: `SCENARIO:${scenario}` }] }, parent_tool_use_id: null }) + '\n');
  });
}

const results = {};
for (const scenario of Object.keys(SCENARIOS)) {
  const asked = await run(scenario);
  const perToolUse = {};
  for (const a of asked) perToolUse[a.toolUseId] = (perToolUse[a.toolUseId] ?? 0) + 1;
  const { existsSync } = await import('node:fs');
  const local = join(project, '.claude', 'settings.local.json');
  results[scenario] = { asked: asked.map(({ suggestions, ...a }) => ({ ...a, suggestions: suggestions.map((x) => `${x.type}→${x.destination}`) })),
    duplicatedToolUse: Object.values(perToolUse).some((n) => n > 1), wroteLocalSettings: existsSync(local) };
  rmSync(join(project, '.claude'), { recursive: true, force: true });
}
server.close();
for (const dir of [config, project]) rmSync(dir, { recursive: true, force: true });
console.log(JSON.stringify(results, null, 2));
