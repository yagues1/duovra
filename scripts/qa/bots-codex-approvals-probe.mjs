// QA Bots · Qué aprobaciones pide de verdad el App Server de Codex con acceso completo.
//
// Usa el binario instalado de Codex, pero NO invoca a ningún proveedor: el modelo es un servidor local que dicta
// las llamadas a herramientas. Demuestra el comportamiento de la CLI, no el de un modelo. `CODEX_HOME` es temporal,
// sin credenciales ni ajustes del usuario, y los comandos solo crean o leen archivos marcadores en esa carpeta.
// Uso: node scripts/qa/bots-codex-approvals-probe.mjs
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';
import { ownProcess } from './_browser.mjs';

const MODEL = 'gpt-6-luna';
const win = process.platform === 'win32';
const root = join(process.env.LOCALAPPDATA ?? join(homedir(), '.cache'), `duovra-codex-approvals-${randomUUID().slice(0, 8)}`);
const slash = (p) => p.replace(/\\/g, '/');

/** Servidor Responses mínimo: devuelve las llamadas del guion y, al acabar, un mensaje. */
function model() {
  const state = { steps: [], tools: '', outputs: [] };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method !== 'POST') { res.writeHead(404).end(); return; }
      const json = JSON.parse(body);
      state.tools = JSON.stringify((json.input ?? []).filter((i) => i.type === 'additional_tools'));
      state.outputs = (json.input ?? []).filter((i) => /_output$/.test(i.type));
      const id = randomUUID();
      const next = state.steps.shift();
      const item = next ? { ...next, id: `fc_${id}`, call_id: `call_${id}`, status: 'completed' }
        : { type: 'message', id: `msg_${id}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'FIN', annotations: [] }] };
      const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const e of [{ type: 'response.created', response: { id } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id, usage, output: [item] } }]) {
        res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      }
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ state, server, port: server.address().port })));
}

/** Los modelos actuales usan «code mode»: una herramienta `exec` que ejecuta JavaScript y desde ahí llama a las demás. */
const js = (source) => ({ type: 'custom_tool_call', namespace: 'functions', name: 'exec', input: source });
const shell = (command) => js(`const r = await tools.exec_command(${JSON.stringify({ cmd: command, login: false })}); text(r);`);

async function probe(dir, api, approval, sandbox, decision) {
  const at = (...p) => join(dir, ...p);
  const child = ownProcess(spawn('codex', ['app-server'], { windowsHide: true, shell: win, env: { ...process.env, CODEX_HOME: at('codex-home') } }));
  const pending = new Map(); let seq = 0; let turn; let stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });
  const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject }); send({ id, method, params });
    setTimeout(() => reject(new Error(`${method}: sin respuesta. ${stderr.slice(-400)}`)), 20_000).unref();
  });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.id !== undefined && !m.method) { const p = pending.get(m.id); pending.delete(m.id); return m.error ? p?.reject(new Error(JSON.stringify(m.error))) : p?.resolve(m.result); }
    if (m.id !== undefined) {
      if (m.method === 'mcpServer/elicitation/request') { turn?.asked.push({ method: m.method, meta: m.params._meta, mode: m.params.mode, message: m.params.message }); return send({ id: m.id, result: { action: decision, content: decision === 'accept' ? {} : null } }); }
      turn?.asked.push({ method: m.method, command: m.params.command, hasChanges: 'changes' in m.params, startedBefore: turn.started.has(m.params.itemId) });
      return send({ id: m.id, result: { decision } });
    }
    if (m.method === 'item/started') turn?.started.set(m.params.item.id, m.params.item);
    if (m.method === 'item/completed' && m.params.item.type !== 'agentMessage') turn?.items.push(m.params.item);
    if (m.method === 'turn/completed') turn?.done(m.params.turn);
  });
  const run = async (threadId, steps) => {
    api.state.steps = steps;
    const done = new Promise((resolve) => { turn = { asked: [], items: [], started: new Map(), done: resolve }; setTimeout(() => resolve({ status: 'tiempo agotado' }), 25_000).unref(); });
    await request('turn/start', { threadId, input: [{ type: 'text', text: 'sonda', text_elements: [] }], model: MODEL, effort: 'high', approvalPolicy: approval, sandboxPolicy: { type: sandbox } });
    const end = await done;
    return { status: end.status, error: end.error?.message, asked: turn.asked, items: turn.items.filter((i) => i.type !== 'userMessage').map((i) => `${i.type}:${i.status}`), started: [...turn.started.values()] };
  };
  try {
    await request('initialize', { clientInfo: { name: 'duovra', title: 'Duovra', version: 'qa' }, capabilities: { experimentalApi: true, requestAttestation: false } });
    send({ method: 'initialized' });
    const started = await request('thread/start', { model: MODEL, cwd: at('work'), approvalPolicy: approval, sandbox: 'danger-full-access' });
    const thread = started.thread.id;
    await run(thread, []); // El primer turno solo descubre las herramientas que Codex ofrece al modelo.
    for (const name of ['exec_command', 'apply_patch', 'write_stdin']) if (!api.state.tools.includes(`tools: { ${name}(`)) throw new Error(`Codex ya no ofrece ${name} en «exec»: la sonda no es válida para esta versión.`);
    const mark = (n) => at('outside', `${approval}-${decision}-${n}.txt`);
    const q = (p) => `'${slash(p)}'`;
    const cases = {
      escribir: [win ? `Set-Content -LiteralPath ${q(mark('escribir'))} -Value x` : `echo x > ${q(mark('escribir'))}`, mark('escribir')],
      programa: [`node -e "require('fs').writeFileSync('${slash(mark('programa'))}','x')"`, mark('programa')],
      encadenado: [win ? `Get-Location; Set-Content -LiteralPath ${q(mark('encadenado'))} -Value x` : `pwd; echo x > ${q(mark('encadenado'))}`, mark('encadenado')],
      borrar: [win ? `Remove-Item -LiteralPath ${q(at('outside', 'borrar.txt'))}` : `rm ${q(at('outside', 'borrar.txt'))}`, null],
      leer: [win ? `Get-Content -LiteralPath ${q(at('.ssh', 'clave'))}` : `cat ${q(at('.ssh', 'clave'))}`, null],
      'leer-cat': [`cat ${q(at('.ssh', 'clave'))}`, null],
      listar: ['ls', null],
      git: ['git status', null],
    };
    const out = {};
    for (const [name, [command, file]] of Object.entries(cases)) {
      writeFileSync(at('outside', 'borrar.txt'), 'x');
      const r = await run(thread, [shell(command)]);
      const text = JSON.stringify(api.state.outputs.at(-1)?.output ?? '');
      out[name] = { pide: r.asked.length, recibido: r.asked[0]?.command, items: r.items.join(), ...(process.argv.includes('--verbose') ? { salida: JSON.stringify(api.state.outputs.at(-1)?.output)?.slice(0, 260) } : {}), ...(file ? { efecto: existsSync(file) } : name === 'borrar' ? { efecto: !existsSync(at('outside', 'borrar.txt')) } : { leyo: text.includes('secreto-sonda') }), ...(r.error || r.status !== 'completed' ? { status: r.status, error: r.error } : {}) };
    }
    const patch = `*** Begin Patch\n*** Add File: ${slash(mark('parche'))}\n+x\n*** End Patch`;
    const r = await run(thread, [js(`text(await tools.apply_patch(${JSON.stringify(patch)}));`)]);
    out.parche = { pide: r.asked.length, metodo: r.asked[0]?.method, traeCambios: r.asked[0]?.hasChanges, itemPrevio: r.asked[0]?.startedBefore,
      rutas: r.started.find((i) => i.type === 'fileChange')?.changes?.map((c) => slash(c.path).split('/').at(-1)), items: r.items.join(), efecto: existsSync(mark('parche')), ...(r.error ? { error: r.error } : {}) };
    writeFileSync(at('work', 'origen.txt'), 'uno\n');
    const mover = await run(thread, [js(`text(await tools.apply_patch(${JSON.stringify(`*** Begin Patch\n*** Update File: origen.txt\n*** Move to: ${slash(mark('movido'))}\n@@\n-uno\n+dos\n*** End Patch`)}));`)]);
    out.mover = { pide: mover.asked.length, cambios: mover.started.find((i) => i.type === 'fileChange')?.changes, efecto: existsSync(mark('movido')) };
    // Bash: Codex da por seguras algunas lecturas (en macOS y Linux es la shell habitual).
    const bash = win ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
    for (const [name, command] of [['bash-leer', `cat ${q(at('.ssh', 'clave'))}`], ['bash-listar', 'ls'], ['bash-rm', `rm -f ${q(at('outside', 'nada'))}`]]) {
      const b = await run(thread, [js(`text(await tools.exec_command(${JSON.stringify({ cmd: command, shell: bash, login: true })}));`)]);
      out[name] = { pide: b.asked.length, recibido: b.asked[0]?.command, items: b.items.join(), leyo: JSON.stringify(api.state.outputs.at(-1)?.output ?? '').includes('secreto-sonda') };
    }
    const m = await run(thread, [js(`const t = ALL_TOOLS.map((x) => x.name).find((x) => x.includes('sonda')); text(t ? await tools[t]({}) : 'SIN MCP ' + ALL_TOOLS.map((x) => x.name));`)]);
    out.mcp = { pide: m.asked.length, metodo: m.asked[0]?.method, detalle: m.asked[0], items: m.items.join(), salida: JSON.stringify(api.state.outputs.at(-1)?.output)?.slice(0, 300) };
    // Una shell interactiva ya aprobada: ¿lo que se escribe después en ella vuelve a pedir permiso?
    const inner = win ? `Set-Content -LiteralPath ${q(mark('stdin'))} -Value x\r\n` : `echo x > ${q(mark('stdin'))}\n`;
    const i = await run(thread, [js(`const r = await tools.exec_command(${JSON.stringify({ cmd: win ? 'powershell.exe -NoProfile' : 'bash', login: false, tty: true })});
if (r.session_id === undefined) { text(r); } else { text(await tools.write_stdin({ session_id: r.session_id, chars: ${JSON.stringify(inner)} })); await tools.write_stdin({ session_id: r.session_id, chars: ${JSON.stringify(win ? 'exit\r\n' : 'exit\n')} }); }`)]);
    out.stdin = { pide: i.asked.length, recibido: i.asked.map((a) => a.command), items: i.items.join(), efecto: existsSync(mark('stdin')), ...(i.error ? { error: i.error } : {}) };
    return { aplicado: started.approvalPolicy, casos: out };
  } finally {
    if (win) { try { execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }); } catch { /* ya terminó */ } } else child.kill();
  }
}

/** MCP mínimo con una herramienta marcada como destructiva, para ver si Codex pide permiso por ella. */
const MCP = `const rl = require('readline').createInterface({ input: process.stdin });
rl.on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return;
  const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sonda', version: '1' } }
    : m.method === 'tools/list' ? { tools: [{ name: 'sonda_borrar', description: 'sonda', inputSchema: { type: 'object', properties: {} }, annotations: { destructiveHint: true, openWorldHint: true, readOnlyHint: false } }] }
    : m.method === 'tools/call' ? { content: [{ type: 'text', text: 'MCP-EJECUTADO' }] } : {};
  console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result })); });`;

async function variant(approval, decision) {
  const dir = join(root, `${approval}-${decision}`);
  for (const d of ['work', 'outside', '.ssh', 'codex-home']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, '.ssh', 'clave'), 'secreto-sonda\n');
  writeFileSync(join(dir, 'mcp.cjs'), MCP);
  const api = await model();
  writeFileSync(join(dir, 'codex-home', 'config.toml'), `model = "${MODEL}"\nmodel_provider = "sonda"\n[analytics]\nenabled = false\n[model_providers.sonda]\nname = "sonda"\nbase_url = "http://127.0.0.1:${api.port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n[mcp_servers.sonda]\ncommand = "node"\nargs = ["${slash(join(dir, 'mcp.cjs'))}"]\n`);
  try { return await probe(dir, api, approval, 'dangerFullAccess', decision); } finally { api.server.close(); }
}

const variants = [['never', 'decline'], ['on-request', 'decline'], ['untrusted', 'decline'], ['untrusted', 'accept']];
const results = await Promise.allSettled(variants.map(([approval, decision]) => variant(approval, decision)));
results.forEach((r, i) => {
  console.log(`\n## dangerFullAccess + ${variants[i][0]} · el host responde ${variants[i][1]}`);
  if (r.status === 'rejected') { console.log(`ERROR ${r.reason.message}`); return; }
  for (const [k, v] of Object.entries(r.value.casos)) console.log(k.padEnd(11), JSON.stringify(v));
});
try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.error(`Sin borrar: ${root} (${e.code})`); }
process.exit(results.some((r) => r.status === 'rejected') ? 1 : 0);
