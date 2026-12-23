// Navegador, servidores y procesos hijos de QA con cierre garantizado. Todo script de scripts/qa que abra
// un navegador o lance un proceso debe pasar por aquí:
//   const browser = await launchBrowser({ args });       // Chrome headless con perfil temporal propio
//   const server = own(await createServer({ … }));       // Vite u otro servidor con close()
//   const app = ownProcess(spawn(exe, …));                // duovra.exe, un CLI, un servidor en otro proceso
//
// Se usa Chrome y nunca Edge: en Windows 11, Edge registra en explorer.exe cada pestaña que abre para enseñarla
// en Alt+Tab, también con --headless, y esas entradas se quedan ahí aunque el navegador se cierre bien
// (medido con Edge 159: una entrada fantasma por página). Chrome es el mismo motor y no registra ninguna.
// Lo que dependa de WebView2 se prueba en la aplicación nativa.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Con `--headed` la ventana es visible: los recorridos van de uno en uno para no abrir más de una. */
export const headed = process.argv.includes('--headed');
export const workers = (count) => Array.from({ length: headed ? 1 : count }, (_, i) => i);

const PREFIX = 'duovra-qa-browser-';
const LIMIT = 5000;
const temp = tmpdir();
const closers = new Set(), children = new Set(), folders = new Set();

const alive = (child) => Boolean(child?.pid) && child.exitCode === null && child.signalCode === null;
const limited = (promise) => {
  let timer;
  return Promise.race([Promise.resolve(promise).catch(() => {}), new Promise((done) => { timer = setTimeout(done, LIMIT); })]).finally(() => clearTimeout(timer));
};

/** Mata el proceso y todos sus descendientes. `child.kill()` en Windows solo mata al padre (con `shell: true`, a cmd.exe). */
export function killTree(child) {
  if (!alive(child)) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: LIMIT });
    else child.kill('SIGKILL');
  } catch { /* terminó entre medias */ }
}

const removeFolder = (dir) => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); folders.delete(dir); } catch { /* lo retira la próxima ejecución */ }
};

/** Procesos que sigan usando ese perfil: al matar el script a la fuerza puede sobrevivir algún subproceso de Chrome. */
function killUsers(name) {
  if (process.platform !== 'win32') return;
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${name}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`],
    { stdio: 'ignore', windowsHide: true, timeout: 15_000 });
  } catch { /* ya no quedaba ninguno */ }
}

/** Restos de ejecuciones matadas a la fuerza: el nombre del perfil lleva el PID del script que lo creó. */
function sweep() {
  for (const name of readdirSync(temp)) {
    const pid = name.startsWith(PREFIX) && Number(name.slice(PREFIX.length).split('-')[0]);
    if (!pid || pid === process.pid) continue;
    try { process.kill(pid, 0); } catch (error) {
      if (error.code !== 'ESRCH') continue;
      killUsers(name);
      removeFolder(join(temp, name));
    }
  }
}

/** Registra algo con `close()` (Vite, http.Server) para cerrarlo pase lo que pase. */
export function own(server) {
  const close = server.close.bind(server);
  let closing;
  server.close = (...args) => { closers.delete(server.close); return closing ??= close(...args); };
  closers.add(server.close);
  return server;
}

/** Registra un proceso hijo: si sigue vivo al terminar el script, cae con todo su árbol. */
export function ownProcess(child) {
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}

/** Chrome headless con un perfil temporal propio que se borra al cerrar. `browser.close()` cierra también el proceso. */
export async function launchBrowser({ args = [] } = {}) {
  const { chromium } = await import('playwright-core');
  sweep();
  const dir = mkdtempSync(join(temp, `${PREFIX}${process.pid}-`));
  folders.add(dir);
  // Playwright crea su perfil en la carpeta temporal del momento: así perfil y artefactos caen en la nuestra.
  const saved = ['TEMP', 'TMP', 'TMPDIR'].map((key) => [key, process.env[key]]);
  for (const [key] of saved) process.env[key] = dir;
  let host;
  try {
    host = await chromium.launchServer({ channel: 'chrome', headless: !headed, args, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  } finally {
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
  const child = ownProcess(host.process());
  const stop = async () => {
    await limited(host.close());
    killTree(child);
    removeFolder(dir);
  };
  let stopping;
  const close = () => { closers.delete(close); return stopping ??= stop(); };
  closers.add(close);
  const browser = await chromium.connect(host.wsEndpoint());
  browser.close = close;
  return browser;
}

export async function cleanup() {
  await Promise.all([...closers].map((close) => limited(close())));
  for (const child of children) killTree(child);
}

let ending = false;
const end = (code, report) => async (reason) => {
  if (report) console.error(reason);
  if (ending) return;
  ending = true;
  await cleanup();
  process.exit(code);
};
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGBREAK', 149], ['SIGHUP', 129]]) process.on(signal, end(code));
process.on('uncaughtException', end(1, true));
process.on('unhandledRejection', end(1, true));
// Última red, síncrona: cubre `process.exit()` a mitad de una prueba.
process.on('exit', () => {
  for (const child of children) killTree(child);
  for (const dir of folders) removeFolder(dir);
});
