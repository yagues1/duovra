// Humo del ZIP oficial después de la prueba de instalación: solo en un runner desechable.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Solo en un runner desechable de Actions');
const [exeArg, version, outArg] = process.argv.slice(2);
assert(exeArg && outArg && /^\d+\.\d+\.\d+$/.test(version ?? ''), 'Uso: portable-smoke.mjs <exe> <versión> <salida>');
const exe = resolve(exeArg), out = resolve(outArg);
assert(existsSync(join(dirname(exe), 'WebView2Loader.dll')), 'Falta el loader junto al ejecutable');
mkdirSync(out, { recursive: true });
const actual = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-Item -LiteralPath $env:DUOVRA_PORTABLE_EXE).VersionInfo.ProductVersion'], {
  encoding: 'utf8', env: { ...process.env, DUOVRA_PORTABLE_EXE: exe },
}).trim();
assert.equal(actual, version);
const child = spawn(exe, [], { stdio: 'ignore' });
try {
  const phase7 = process.argv.includes('--phase7');
  const texts = ['Proyecto de migración', 'Migración QA · conversación con historial'];
  if (!phase7) texts.push('Migración QA · borrador con adjunto');
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64');
  const ui = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('find-text.ps1', import.meta.url)),
    '-TargetPid', String(child.pid), '-TextsJson', b64(texts), '-TimeoutSeconds', '60',
    '-DismissJson', b64(['Continuar sin estadísticas', 'Continue without statistics'])], { encoding: 'utf8', timeout: 120_000 }).trim());
  assert.equal(child.exitCode, null, 'El ZIP se cerró al arrancar');
  assert.deepEqual(ui.missing, [], 'El ZIP debe mostrar los datos conservados');
  if (phase7) {
    execFileSync('powershell.exe', ['-NoProfile', '-Command',
      '$p=Get-Process -Id $env:DUOVRA_TARGET_PID; if (!$p.CloseMainWindow() -or !$p.WaitForExit(20000)) { exit 1 }',
    ], { env: { ...process.env, DUOVRA_TARGET_PID: String(child.pid) }, timeout: 25_000 });
  }
  writeFileSync(join(out, 'portable-report.json'), JSON.stringify({ status: 'passed', version, loader: true, ui }, null, 2));
  console.log(JSON.stringify({ status: 'passed', version, ui }));
} finally {
  spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
}
