// node --test scripts/qa/_browser.test.mjs   (abre Chrome headless; sin red, proveedores ni datos de Duovra)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const helper = pathToFileURL(join(here, '_browser.mjs')).href;
const profiles = (pid) => readdirSync(tmpdir()).filter((name) => name.startsWith(`duovra-qa-browser-${pid}-`));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Procesos cuya línea de comandos menciona el perfil de esa ejecución. */
const browsers = (pid) => Number(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  `@(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*duovra-qa-browser-${pid}-*' }).Count`], { encoding: 'utf8', windowsHide: true }));

/** Script con navegador, servidor y un proceso con nieto; al estar listo ejecuta `ending`. */
const run = (ending) => new Promise((done) => {
  const code = `
    import { createServer } from 'node:http';
    import { spawn } from 'node:child_process';
    const { launchBrowser, own, ownProcess } = await import(${JSON.stringify(helper)});
    const server = own(createServer((q, r) => r.end('<title>QA</title>')));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await launchBrowser();
    for (let i = 0; i < 3; i++) await (await browser.newPage()).goto('http://127.0.0.1:' + server.address().port);
    const nested = ownProcess(spawn(process.execPath, ['-e', "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e3)'],{windowsHide:true});console.log(c.pid);setInterval(()=>{},1e3)"], { windowsHide: true }));
    const grandchild = await new Promise((r) => nested.stdout.once('data', (d) => r(Number(d))));
    console.log(JSON.stringify([nested.pid, grandchild]));
    ${ending}`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { cwd: here, windowsHide: true });
  let out = '';
  child.stdout.on('data', (d) => { out += d; if (ending.includes('MATAR') && out.includes(']')) child.kill('SIGKILL'); });
  child.once('close', (exit) => done({ pid: child.pid, exit, pids: JSON.parse(out.trim().split('\n')[0]) }));
});

const cases = {
  'fin normal con finally': ["try {} finally { await browser.close(); await server.close(); } process.exit();", 0],
  'error sin capturar': ["throw new Error('provocado');", 1],
  'promesa rechazada': ["Promise.reject(new Error('provocado')); await new Promise(() => {});", 1],
  'SIGINT': ["process.emit('SIGINT'); await new Promise(() => {});", 130],
  'SIGTERM': ["process.emit('SIGTERM'); await new Promise(() => {});", 143],
  'process.exit a medias': ['process.exit(7);', 7],
};
test('no deja navegador, procesos ni perfiles', { skip: process.platform !== 'win32', concurrency: 2 }, async (t) => {
  await Promise.all(Object.entries(cases).map(([name, [ending, exit]]) => t.test(name, async () => {
    const r = await run(ending);
    assert.equal(r.exit, exit);
    assert.equal(browsers(r.pid), 0, 'queda Chrome');
    assert.deepEqual(r.pids.filter(alive), [], 'queda un proceso hijo');
    assert.deepEqual(profiles(r.pid), [], 'queda el perfil temporal');
  })));
});

test('matado a la fuerza: Chrome cae solo y la siguiente ejecución retira el perfil', { skip: process.platform !== 'win32' }, async () => {
  const r = await run('/* MATAR */ await new Promise(() => {});');
  // Aquí no puede correr ningún manejador: los procesos ajenos al navegador los retira la prueba.
  for (const pid of r.pids) try { process.kill(pid); } catch { /* ya terminó */ }
  for (let i = 0; i < 30 && browsers(r.pid); i++) await new Promise((next) => setTimeout(next, 200));
  assert.equal(browsers(r.pid), 0);
  // Un subproceso rezagado que aún usa el perfil: también lo retira la siguiente ejecución.
  const straggler = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e3)', profiles(r.pid)[0]], { stdio: 'ignore', windowsHide: true });
  await run('await browser.close(); process.exit(0);');
  assert.equal(alive(straggler.pid), false);
  assert.deepEqual(profiles(r.pid), []);
});

test('ningún script abre Edge ni lanza el navegador por su cuenta', () => {
  for (const name of readdirSync(here, { recursive: true }).filter((n) => n.endsWith('.mjs') && !/^_browser|^visual-stage-c/.test(n))) {
    assert.doesNotMatch(readFileSync(join(here, name), 'utf8'), /chromium\.launch|channel: ?['"]msedge/, name);
  }
});
