// Arnés reutilizable (1.0.14): `codex app-server` instalado contra una API Responses simulada en
// 127.0.0.1, con CODEX_HOME y proyecto temporales y clave ficticia. Ninguna petición sale del equipo y
// no se invoca ningún modelo. `respond(body, index)` decide la salida simulada de cada petición.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';
import { killTree, ownProcess } from './_browser.mjs';

export async function startCodexMock({ respond, extraConfig = '' }) {
  const bodies = [];
  const stream = async (res, body) => {
    const id = `resp_${Math.random().toString(16).slice(2, 12)}`;
    const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    send({ type: 'response.created', response: { id, model: body.model, output: [] } });
    // `respond` puede devolver una promesa: retiene la respuesta (el turno sigue activo) hasta resolverla.
    const items = (await respond(body, bodies.length - 1)).map((o, index) => {
      if (o.type === 'message') {
        const item = { type: 'message', id: `msg_${index}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: o.text, annotations: [] }] };
        send({ type: 'response.output_item.added', output_index: index, item: { ...item, content: [] } });
        send({ type: 'response.output_text.delta', output_index: index, item_id: item.id, content_index: 0, delta: o.text });
        send({ type: 'response.output_item.done', output_index: index, item });
        return item;
      }
      // Codex 0.172 declara `exec` (modo código) como herramienta `custom`: su llamada es `custom_tool_call`.
      const item = o.type === 'custom_tool_call'
        ? { type: 'custom_tool_call', id: `ctc_${index}_${bodies.length}`, call_id: o.call_id, name: o.name, input: o.input, status: 'completed' }
        : { type: 'function_call', id: `fc_${index}_${bodies.length}`, call_id: o.call_id, name: o.name, arguments: o.arguments, status: 'completed' };
      send({ type: 'response.output_item.added', output_index: index, item });
      send({ type: 'response.output_item.done', output_index: index, item });
      return item;
    });
    send({ type: 'response.completed', response: { id, model: body.model, output: items,
      usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 } } });
    res.end();
  };
  const http = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.method === 'POST' && (req.url ?? '').includes('/responses')) {
        const body = JSON.parse(raw || '{}');
        bodies.push(body);
        return stream(res, body);
      }
      res.writeHead((req.url ?? '').includes('/models') ? 200 : 404, { 'content-type': 'application/json' });
      res.end((req.url ?? '').includes('/models') ? JSON.stringify({ object: 'list', data: [], models: [] }) : '{}');
    });
  });
  await new Promise((r) => http.listen(0, '127.0.0.1', r));
  const port = http.address().port;
  const home = mkdtempSync(join(tmpdir(), 'duovra-1014-codex-home-'));
  writeFileSync(join(home, 'config.toml'), `model = "gpt-6-luna"
model_reasoning_effort = "high"
model_provider = "qa"
${extraConfig}
[model_providers.qa]
name = "QA (simulado)"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
env_key = "DUOVRA_QA_FAKE_KEY"
request_max_retries = 0
stream_max_retries = 0
`);
  const project = mkdtempSync(join(tmpdir(), 'duovra-1014-codex-project-'));
  writeFileSync(join(project, 'README.md'), '# Proyecto QA\n');
  const env = { ...process.env, CODEX_HOME: home, DUOVRA_QA_FAKE_KEY: 'qa-not-a-real-key' };
  delete env.OPENAI_API_KEY;
  const child = ownProcess(spawn('codex', ['app-server'], { env, shell: true }));
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const pending = new Map();
  const notifications = [];
  const serverRequests = [];
  let next = 1;
  let onServerRequest = null;
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.id !== undefined && !m.method && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method && m.id !== undefined) { serverRequests.push({ id: m.id, method: m.method, params: m.params, at: Date.now() }); onServerRequest?.(m); return; }
    if (m.method) notifications.push({ method: m.method, params: m.params });
  });
  const write = (m) => child.stdin.write(JSON.stringify(m) + '\n');
  const request = (method, params, timeout = 20_000) => new Promise((resolve, reject) => {
    const id = next++;
    pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${JSON.stringify(m.error)}`)) : resolve(m.result)));
    write({ id, method, params });
    setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method}: sin respuesta`)); }, timeout);
  });
  const waitFor = (pred, timeout = 45_000) => new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const found = notifications.find(pred);
      if (found) return resolve(found);
      if (Date.now() - start > timeout) return reject(new Error(`tiempo agotado · stderr: ${stderr.slice(-400)}`));
      setTimeout(tick, 100);
    };
    tick();
  });
  await request('initialize', { clientInfo: { name: 'duovra', title: 'Duovra QA', version: '1.0.14' }, capabilities: { experimentalApi: true, requestAttestation: false } });
  write({ method: 'initialized' });
  return {
    project, bodies, notifications, serverRequests, request, write, waitFor,
    set onServerRequest(fn) { onServerRequest = fn; },
    respondTo: (id, result) => write({ id, result }),
    stderr: () => stderr,
    close: () => { killTree(child); http.close(); },
  };
}

/** Nombres de las herramientas que Codex ofrece al modelo en una petición. */
export function toolNames(body) {
  return (body.tools ?? []).map((t) => t.name ?? t.type).filter(Boolean);
}
