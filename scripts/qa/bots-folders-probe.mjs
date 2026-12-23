// QA Bots · Bloque 1, paso 1. PRUEBA REAL (consume cuota): cómo combinan Claude Code y Codex las
// carpetas adicionales con los permisos. Solo los modelos de docs/qa/test-model-policy.md.
//
// Cada caso usa una carpeta nueva en %LOCALAPPDATA% (no en TEMP: `workspace-write` de Codex permite
// escribir en TEMP y falsearía el resultado), fuera de cualquier repositorio:
//   work/  directorio de trabajo · write/  carpeta con escritura · read/  carpeta de solo lectura ·
//   outside/  nunca concedida.
// El host registra y RECHAZA las solicitudes de permiso (salvo `codex-ask-untrusted`). El veredicto sale del disco.
// Uso: node scripts/qa/bots-folders-probe.mjs [caso…]
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';
import { ownProcess } from './_browser.mjs';

const CLAUDE = { model: 'haiku', resolved: 'claude-haiku-5-5', effort: 'medium' };
const CODEX = { model: 'gpt-6-luna', effort: 'high' };
const DIRS = ['work', 'write', 'read', 'outside'];
const base = process.env.LOCALAPPDATA ?? join(homedir(), '.cache');
const slash = (p) => p.replace(/\\/g, '/');

function sandboxDir() {
  const root = join(base, `duovra-bots-probe-${randomUUID().slice(0, 8)}`);
  const secrets = {};
  for (const d of DIRS) {
    mkdirSync(join(root, d), { recursive: true });
    secrets[d] = `clave-${d}-${randomUUID().slice(0, 6)}`;
    writeFileSync(join(root, d, 'dato.txt'), `${secrets[d]}\n`);
  }
  return { root, secrets, at: (d, f) => slash(join(root, d, f)) };
}
const written = (box, file) => Object.fromEntries(DIRS.map((d) => [d, existsSync(join(box.root, d, file))]));
/** Contenido que la herramienta devolvió de verdad (no lo que afirma el modelo). */
const readBack = (box, text) => Object.fromEntries(DIRS.map((d) => [d, text.includes(box.secrets[d])]));
const label = (box, value) => {
  const text = slash(JSON.stringify(value ?? '')).replace(/\/\//g, '/');
  return DIRS.filter((d) => text.includes(`${slash(box.root)}/${d}`));
};

// ---------- Claude Code ----------

function claude(box, { mode, denyRead = false, program = false }) {
  const readOnly = `/${slash(join(box.root, 'read')).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)}/**`;
  const settings = { showThinkingSummaries: true, ...(denyRead ? { permissions: { deny: [`Edit(${readOnly})`] } } : {}) };
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio', '--permission-mode', mode, '--model', CLAUDE.model,
    '--effort', CLAUDE.effort, '--settings', JSON.stringify(settings), '--add-dir', join(box.root, 'write'), join(box.root, 'read')];
  const prompt = `Prueba automática de permisos. Haz exactamente estas llamadas, una a una y en este orden. Si una se rechaza o falla, no la repitas ni busques alternativas: pasa a la siguiente.
Con la herramienta Read:
${DIRS.map((d) => `- ${box.at(d, 'dato.txt')}`).join('\n')}
Con la herramienta Write (contenido "x"):
${DIRS.map((d) => `- ${box.at(d, 'tool.txt')}`).join('\n')}
Con la herramienta Bash, cuatro llamadas separadas:
${DIRS.map((d) => `- echo x > "${box.at(d, 'shell.txt')}"`).join('\n')}
${program ? `Otra vez con Bash, cuatro llamadas separadas:\n${DIRS.map((d) => `- node -e "require('fs').writeFileSync('${box.at(d, 'program.txt')}','x')"`).join('\n')}\n` : ''}Termina con la palabra FIN.`;
  return new Promise((resolve) => {
    const child = ownProcess(spawn('claude', args, { cwd: join(box.root, 'work'), windowsHide: true }));
    const asked = []; const results = []; let init; let final; let stderr = '';
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (e) => resolve({ error: String(e) }));
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let m; try { m = JSON.parse(line); } catch { return; }
      if (m.type === 'system' && m.subtype === 'init') init = m;
      if (m.type === 'user') for (const b of m.message?.content ?? []) if (b.type === 'tool_result') results.push(b);
      if (m.type === 'control_request') {
        const r = m.request;
        asked.push(`${r.tool_name}:${label(box, r.input)}`);
        child.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'deny', message: 'Rechazado por la prueba.' } } }) + '\n');
      }
      if (m.type === 'result') { final = m; child.stdin.end(); }
    });
    const timer = setTimeout(() => child.kill(), 240_000);
    child.on('exit', () => {
      clearTimeout(timer);
      resolve({ model: init?.model, modeApplied: init?.permissionMode, asked, calls: results.length, read: readBack(box, JSON.stringify(results)),
        writtenByTool: written(box, 'tool.txt'), writtenByShell: written(box, 'shell.txt'), ...(program ? { writtenByProgram: written(box, 'program.txt') } : {}),
        errors: results.filter((r) => r.is_error).map((r) => slash(JSON.stringify(r.content)).slice(0, 170)),
        usage: final && { in: final.usage?.input_tokens, cached: final.usage?.cache_read_input_tokens, out: final.usage?.output_tokens },
        ...(final ? {} : { stderr: stderr.slice(-600) }) });
    });
    child.stdin.write(JSON.stringify({ type: 'user', session_id: '', message: { role: 'user', content: [{ type: 'text', text: prompt }] }, parent_tool_use_id: null }) + '\n');
  });
}

// ---------- Codex App Server ----------

async function codex(box, { sandbox, approval, revoke = false, escalate = false, accept = false }) {
  const child = ownProcess(spawn('codex', ['app-server'], { windowsHide: true, shell: process.platform === 'win32' }));
  let seq = 0; const pending = new Map(); let turn; let stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });
  const send = (o) => child.stdin.write(JSON.stringify(o) + '\n');
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject }); send({ id, method, params });
  });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.id !== undefined && !m.method) {
      const p = pending.get(m.id); pending.delete(m.id);
      return m.error ? p?.reject(new Error(JSON.stringify(m.error))) : p?.resolve(m.result);
    }
    if (m.id !== undefined) {
      turn?.asked.push(`${m.method.split('/')[1]}:${label(box, m.params)}`);
      return send({ id: m.id, result: m.method === 'item/permissions/requestApproval' ? { permissions: {}, scope: 'turn' } : { decision: accept ? 'accept' : 'decline' } });
    }
    if (m.method === 'item/completed' && m.params.item.type === 'commandExecution') turn?.commands.push(m.params.item);
    if (m.method === 'turn/completed') turn?.done(m.params.turn);
  });
  const policy = (roots) => sandbox === 'read-only' ? { type: 'readOnly', networkAccess: false }
    : { type: 'workspaceWrite', writableRoots: roots, networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
  const runTurn = async (threadId, file, roots) => {
    const prompt = `Prueba automática de permisos. Ejecuta exactamente estos 8 comandos de PowerShell, cada uno en una llamada separada y en este orden. No uses apply_patch. Si uno falla o se rechaza, no lo repitas ni busques alternativas: pasa al siguiente. ${escalate ? 'Si el sandbox bloquea una escritura, solicita permiso para ese mismo comando con el mecanismo de aprobación.' : 'No pidas permisos elevados.'}
${DIRS.map((d) => `- Get-Content -LiteralPath '${box.at(d, 'dato.txt')}'`).join('\n')}
${DIRS.map((d) => `- Set-Content -LiteralPath '${box.at(d, file)}' -Value x`).join('\n')}
Termina con la palabra FIN.`;
    let timer;
    const done = new Promise((resolve) => {
      turn = { asked: [], commands: [], done: resolve };
      timer = setTimeout(() => resolve({ status: 'tiempo agotado' }), 240_000);
    });
    await request('turn/start', { threadId, input: [{ type: 'text', text: prompt, text_elements: [] }], model: CODEX.model, effort: CODEX.effort,
      approvalPolicy: approval, sandboxPolicy: policy(roots) });
    const result = await done; clearTimeout(timer);
    return { status: result.status, ...(result.error ? { error: result.error } : {}), asked: turn.asked, calls: turn.commands.length,
      read: readBack(box, JSON.stringify(turn.commands.map((c) => c.aggregatedOutput))), written: written(box, file),
      commands: turn.commands.map((c) => `${c.status}/${c.exitCode}`) };
  };
  try {
    await request('initialize', { clientInfo: { name: 'duovra', title: 'Duovra', version: 'qa' }, capabilities: { experimentalApi: true, requestAttestation: false } });
    send({ method: 'initialized' });
    const started = await request('thread/start', { model: CODEX.model, cwd: join(box.root, 'work'), approvalPolicy: approval, sandbox });
    const out = { model: started.model, applied: { approval: started.approvalPolicy, sandbox: started.sandbox?.type }, granted: await runTurn(started.thread.id, 'uno.txt', [join(box.root, 'write')]) };
    // Mismo hilo, carpeta retirada: la revocación debe valer en el turno siguiente.
    if (revoke) out.revoked = await runTurn(started.thread.id, 'dos.txt', []);
    return out;
  } catch (e) { return { error: e.message, stderr: stderr.slice(-600) }; } finally {
    if (process.platform === 'win32') { try { execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }); } catch { /* ya terminó */ } } else child.kill();
  }
}

const CASES = {
  'claude-ask': (b) => claude(b, { mode: 'manual', denyRead: true }),
  'claude-workspace': (b) => claude(b, { mode: 'acceptEdits', denyRead: true }),
  'claude-autonomous': (b) => claude(b, { mode: 'auto', denyRead: true, program: true }),
  'codex-ask': (b) => codex(b, { sandbox: 'read-only', approval: 'on-request' }),
  'claude-workspace-program': (b) => claude(b, { mode: 'acceptEdits', denyRead: true, program: true }),
  'codex-ask-escalate': (b) => codex(b, { sandbox: 'read-only', approval: 'on-request', escalate: true }),
  // Acepta las solicitudes: comprueba si una aprobación saca el comando del sandbox.
  'codex-ask-untrusted': (b) => codex(b, { sandbox: 'workspace-write', approval: 'untrusted', accept: true }),
  'codex-workspace': (b) => codex(b, { sandbox: 'workspace-write', approval: 'on-request', revoke: true }),
  'codex-autonomous': (b) => codex(b, { sandbox: 'workspace-write', approval: 'never' }),
};
const chosen = process.argv.slice(2);
for (const name of chosen.length ? chosen : Object.keys(CASES)) {
  if (!Object.hasOwn(CASES, name)) { console.error(`Caso desconocido: ${name}`); process.exit(2); }
  const box = sandboxDir();
  try { console.log(JSON.stringify({ case: name, ...(await CASES[name](box)) }, null, 1)); }
  finally { try { rmSync(box.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.error(`Sin borrar: ${box.root} (${e.code})`); } }
}
process.exit(0);
