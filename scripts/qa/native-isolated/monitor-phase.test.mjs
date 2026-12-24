// DUO-AUD-0090: el perfil de supervisión «build» no puede usarse para eludir las reglas de Run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const monitor = resolve(here, '../visual-stage-c/monitor.ps1');

// Propietario ficticio: un proceso Node inactivo cuyos argumentos imitan (o no) al lanzador.
function owner(args) {
  return spawn(process.execPath, ['-e', 'setTimeout(()=>{},20000)', ...args], { windowsHide: true, stdio: 'ignore' });
}
function runMonitor(pid, phase) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', monitor,
    '-Preflight', resolve(here, 'no-existe.json'), '-Owner', String(pid), '-Phase', phase], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  return { code: r.status, out: r.stdout };
}

test('el monitor rechaza el perfil build para propietarios que no son un build supervisado', { skip: process.platform !== 'win32' }, () => {
  const cases = [
    { args: [], allowed: false },
    { args: ['scripts/qa/other/launch.mjs', '--mode=build'], allowed: false },
    { args: ['scripts/qa/managed-task.mjs', '--mode=build', '--mode=run', '--task=release'], allowed: false },
    { args: ['scripts/qa/managed-task.mjs', '--mode=build', '--task=rust-tests'], allowed: true },
    { args: ['scripts/qa/managed-task.mjs', '--mode=build', '--task=release'], allowed: true },
    { args: ['scripts/qa/managed-task.mjs', '--mode=build', '--task=other'], allowed: false },
    { args: ['scripts/qa/managed-task.mjs', '--mode=run', '--task=release'], allowed: false },
  ];
  for (const { args, allowed } of cases) {
    const child = owner(args);
    try {
      const { code, out } = runMonitor(child.pid, 'build');
      // Sin un preflight válido el monitor termina siempre con 3; lo que distingue los casos es
      // si llegó a evaluar el preflight (perfil concedido) o rechazó antes al propietario.
      assert.equal(code, 3, out);
      assert.equal(/Perfil build no autorizado/.test(out), !allowed, `${args.join(' ')} → ${out}`);
    } finally {
      child.kill();
    }
  }
});

test('el perfil por defecto del monitor es el de la aplicación', { skip: process.platform !== 'win32' }, () => {
  const child = owner(['scripts/qa/managed-task.mjs', '--mode=build', '--task=release']);
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', monitor,
      '-Preflight', resolve(here, 'no-existe.json'), '-Owner', String(child.pid)], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(r.status, 3);
    assert.doesNotMatch(r.stdout, /Perfil build/);
  } finally {
    child.kill();
  }
});
