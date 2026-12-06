import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';

assert(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
  && process.env.GITHUB_REPOSITORY === 'yagues1/duovra-review-1.0.17', 'Runner privado desechable requerido');

process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--force-renderer-accessibility';
const task = process.argv[2];
const qa = resolve('output/qa/phase7', task);
mkdirSync(qa, { recursive: true });
const out = join(qa, 'result.json');
const report = { task, status: 'started', checks: {} };
const evidence = () => writeFileSync(out, JSON.stringify(report, null, 2));
const setup = resolve('stage/Duovra-1.0.17-windows-x64-setup.exe');
const run = (file, args, options = {}) => execFileSync(file, args, { stdio: 'inherit', timeout: 240_000, ...options });
const ps = (script, args, options = {}) => run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('scripts/qa/upgrade', script), ...args], options);
const readPs = (script, args) => JSON.parse(ps(script, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).trim());
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const b64 = items => Buffer.from(JSON.stringify(items)).toString('base64');
const lookup = (pid, texts, seconds = '35') => readPs('find-text.ps1', ['-TargetPid', String(pid), '-TextsJson', b64(texts), '-TimeoutSeconds', seconds]);
const click = (pid, ...labels) => {
  const response = readPs('invoke.ps1', ['-TargetPid', String(pid), '-PrefixesJson', b64(labels), '-TimeoutSeconds', '35']);
  assert(response.invoked, 'Control no disponible: ' + labels.join(' / '));
  return response.name;
};
const appPath = join(process.env.LOCALAPPDATA, 'Duovra', 'duovra.exe');
const dataPath = join(process.env.APPDATA, 'dev.duovra.studio.beta', 'studio.sqlite3');
const close = pid => run('powershell.exe', ['-NoProfile', '-Command', '$p=Get-Process -Id $env:DUOVRA_TARGET_PID; if (!$p.CloseMainWindow() -or !$p.WaitForExit(20000)) { exit 1 }'], { env: { ...process.env, DUOVRA_TARGET_PID: String(pid) } });
const checkSqlite = path => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    return { schema: db.prepare('PRAGMA user_version').get().user_version,
      projects: db.prepare('SELECT id,name,path FROM projects ORDER BY id').all(),
      conversations: db.prepare('SELECT id,project_id,title,draft FROM conversations ORDER BY id').all() };
  } finally { db.close(); }
};

function binaryInfo(file, machine) {
  const bytes = readFileSync(file);
  const pe = bytes.readUInt32LE(60);
  assert.equal(bytes.toString('latin1', pe, pe + 4), 'PE\x00\x00');
  assert.equal(bytes.readUInt16LE(pe + 4), machine);
  return { sha256: digest(file), size: bytes.length, machine: machine.toString(16) };
}

function compareInstalledPayload(installed, portable) {
  const actual = readFileSync(installed);
  const expected = readFileSync(portable);
  const token = Buffer.from('__TAURI_BUNDLE_TYPE_VAR_UNK');
  const position = expected.indexOf(token);
  assert(position >= 0 && position === expected.lastIndexOf(token), 'Marcador portable inesperado');
  expected.write('__TAURI_BUNDLE_TYPE_VAR_NSS', position, 'ascii');
  assert(actual.equals(expected), 'Los ejecutables difieren además del marcador NSIS');
  return { markerOffset: position, differingBytes: 3 };
}

function checkPortable(dir) {
  const entries = readdirSync(dir).sort();
  const expected = ['DEPENDENCY-NOTICES.txt','LICENSE.txt','PORTABLE.txt','THIRD_PARTY_NOTICES.md',
    'WebView2Loader.dll','duovra.exe','licenses','notification-icon.png','third-party-notices.txt'].sort();
  assert.deepEqual(entries, expected);
  assert.match(readFileSync(join(dir, 'PORTABLE.txt'), 'utf8'), /%APPDATA%\\dev\.duovra\.studio\.beta/);
  const licenses = readdirSync(join(dir, 'licenses'));
  assert(licenses.length > 0 && licenses.every(file => /\.(txt|md)$/.test(file)));
  const exe = join(dir, 'duovra.exe');
  const bytes = readFileSync(exe);
  for (const token of ['__DUOVRA_STAGE_C_', '__DUOVRA_PHASE6D_', 'ANTHROPIC_API_KEY=', 'OPENAI_API_KEY=', 'STUDIO_QA_TLS_CERT_PEM', 'phase6d-entry.ts', 'BEGIN PRIVATE KEY-----']) {
    assert(!bytes.includes(token), 'Marcador inesperado en el binario: ' + token);
  }
  report.checks.packages = { installer: binaryInfo(setup, 0x14c), portable: binaryInfo(exe, 0x8664), entries, licenses };
  return exe;
}

function extractPortable() {
  const dir = join(qa, 'Portable con espacios');
  assert.equal(dirname(dir), realpathSync(qa));
  run('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $env:DUOVRA_ZIP -DestinationPath $env:DUOVRA_EXTRACT'], {
    env: { ...process.env, DUOVRA_ZIP: resolve('stage/Duovra-1.0.17-windows-x64-portable.zip'), DUOVRA_EXTRACT: dir },
  });
  return checkPortable(dir);
}

async function checkStandalonePortable() {
  assert(!existsSync(dataPath) && !existsSync(appPath), 'El runner portable debe empezar sin instalación ni perfil');
  const portable = extractPortable();
  const initial = spawn(portable, [], { stdio: 'ignore' });
  const ui = readPs('find-text.ps1', ['-TargetPid', String(initial.pid), '-TextsJson', b64(['Añadir carpeta','Add folder']), '-Any',
    '-DismissJson', b64(['Continuar sin estadísticas','Continue without statistics']), '-TimeoutSeconds', '35']);
  assert(ui.found.length, 'El ZIP no presentó la interfaz inicial');
  close(initial.pid);
  assert(existsSync(dataPath), 'El ZIP debe inicializar el perfil común en APPDATA');
  const workspace = join(qa, 'Proyecto portable');
  mkdirSync(workspace);
  const db = new DatabaseSync(dataPath);
  try {
    const now = Date.now();
    db.prepare('INSERT INTO projects(id,name,path,created_at,updated_at) VALUES(?,?,?,?,?)').run('portable-p', 'Proyecto de migración', workspace, now, now);
    db.prepare('INSERT INTO conversations(id,project_id,title,created_at,updated_at,draft) VALUES(?,?,?,?,?,?)')
      .run('portable-c', 'portable-p', 'Migración QA · conversación con historial', now, now, 'Borrador portable');
    db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('ui.lastProjectId','"portable-p"');
    db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('ui.lastConversationId','"portable-c"');
  } finally { db.close(); }
  const before = checkSqlite(dataPath);
  for (const leg of ['portable', 'portable-reopened']) {
    run(process.execPath, ['scripts/qa/upgrade/portable-smoke.mjs', portable, '1.0.17', join(qa, leg), '--phase7']);
  }
  assert.deepEqual(checkSqlite(dataPath), before);
  report.checks.portable = { reopened: true, profile: before, initialUi: ui };
}

async function restorePublishedBackup() {
  const backup = resolve('old-backup/copia-creada-en-1.0.16.duovra');
  const sha256 = digest(backup);
  assert.equal(sha256, 'c40144b665b17740ec485a5f4b660cf2bcbf9bd6e39cfa6729eec989e7886c8f');
  assert(!existsSync(dataPath) && !existsSync(appPath), 'La restauración requiere perfil desechable nuevo');
  const before = checkSqlite(backup);
  report.checks.backup = { sourceVersion: '1.0.16', sha256, before };
  evidence();
  run(setup, ['/S']);
  const app = spawn(appPath, [], { stdio: 'ignore' });
  const first = readPs('find-text.ps1', ['-TargetPid', String(app.pid), '-TextsJson', b64([
    'Añadir carpeta','Add folder','Continuar sin estadísticas','Continue without statistics',
  ]), '-Any', '-TimeoutSeconds', '60']);
  report.checks.backup.firstWindow = first;
  assert(first.found.length, '1.0.17 no presentó la interfaz inicial');
  const consent = first.found.find(label => label === 'Continuar sin estadísticas' || label === 'Continue without statistics');
  if (consent) {
    click(app.pid, consent);
    const workspaceLabel = consent === 'Continue without statistics' ? 'Add folder' : 'Añadir carpeta';
    assert.deepEqual(lookup(app.pid, [workspaceLabel]).missing, []);
  }
  click(app.pid, 'Ajustes', 'Settings');
  click(app.pid, 'Datos y diagnóstico', 'Data and diagnostics');
  click(app.pid, 'Gestionar', 'Manage');
  click(app.pid, 'Restaurar copia…', 'Restore backup…');
  ps('file-dialog.ps1', ['-TargetPid', String(app.pid), '-Path', backup]);
  const english = first.found.includes('Add folder') || consent === 'Continue without statistics';
  const confirm = english ? 'Restore and restart' : 'Restaurar y reiniciar';
  assert.deepEqual(lookup(app.pid, [confirm]).missing, []);
  report.checks.backup.confirmed = true;
  evidence();
  click(app.pid, confirm);
  let reopened;
  for (let attempt = 0; attempt < 30 && !reopened; attempt++) {
    const pid = Number(run('powershell.exe', ['-NoProfile', '-Command',
      '(Get-Process duovra -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1).Id'],
    { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).trim());
    if (pid > 0 && pid !== app.pid) reopened = pid;
    else await wait(500);
  }
  assert(reopened, 'No se observó el reinicio posterior a la restauración');
  assert.deepEqual(lookup(reopened, ['Proyecto de migración', 'Migración QA · conversación con historial']).missing, []);
  close(reopened);
  const restored = checkSqlite(dataPath);
  assert.deepEqual(restored, before);
  report.checks.backup.restored = restored;
}

async function updater() {
  const directory = resolve('output/qa/distribution');
  const { current, next, productName, mainBinaryName, identifier } = JSON.parse(readFileSync(join(directory, 'build.json'), 'utf8'));
  assert.equal(productName, 'Duovra Distribution QA');
  assert.equal(identifier, 'dev.duovra.studio.qa.distribution');
  assert.equal(mainBinaryName, 'duovra-distribution-qa');
  assert.equal(current, '1.0.17');
  assert.equal(next, '1.0.18');
  const installDir = join(process.env.LOCALAPPDATA, productName);
  const exe = join(installDir, mainBinaryName + '.exe');
  const dbPath = join(process.env.APPDATA, identifier, 'studio.sqlite3');
  assert(!existsSync(installDir) && !existsSync(dirname(dbPath)));
  const installer = join(directory, 'qa-' + current + '-setup.exe');
  const target = join(directory, 'qa-' + next + '-setup.exe');
  const ca = readFileSync(join(directory, 'ca.pem'));
  const server = spawn(process.execPath, ['scripts/qa/distribution-server.mjs', directory, target, next], { stdio: ['ignore', 'pipe', 'inherit'] });
  const requests = [];
  server.stdout.on('data', chunk => { requests.push(chunk.toString()); process.stdout.write(chunk); });
  const modeOnce = name => new Promise((ok, fail) => {
    const req = request('https://127.0.0.1:17443/qa?mode=' + name, { ca, method: 'POST', timeout: 1500 }, res => {
      res.resume();
      res.on('end', () => res.statusCode === 200 ? ok() : fail(Error('HTTP ' + res.statusCode)));
    });
    req.on('error', fail);
    req.on('timeout', () => req.destroy(Error('HTTPS de prueba sin respuesta')));
    req.end();
  });
  const mode = async name => {
    for (let attempt = 0; attempt < 20; attempt++) {
      try { await modeOnce(name); return; } catch (error) {
        if (attempt === 19 || server.exitCode !== null) throw error;
        await wait(300);
      }
    }
  };
  const expectDownload = async name => {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (requests.join('').includes('Instalador QA: ' + name)) return;
      await wait(250);
    }
    assert.fail('El actualizador no solicitó el fixture ' + name);
  };
  let app;
  try {
    await mode('current');
    run(installer, ['/S']);
    assert(existsSync(exe));
    app = spawn(exe, [], { stdio: 'ignore' });
    const first = readPs('find-text.ps1', ['-TargetPid', String(app.pid), '-TextsJson', b64(['Añadir carpeta','Add folder']), '-Any', '-TimeoutSeconds', '40']);
    const english = first.found.includes('Add folder');
    assert(english || first.found.includes('Añadir carpeta'), 'La variante no presentó la interfaz');
    click(app.pid, 'Ajustes', 'Settings');
    click(app.pid, 'Actualizaciones y avisos', 'Updates and notifications');
    click(app.pid, 'Buscar ahora', 'Check now');
    assert.deepEqual(lookup(app.pid, [english ? 'You have the latest version.' : 'Ya tienes la versión más reciente.']).missing, []);
    report.checks.noUpdate = true;
    close(app.pid);
    const workspace = join(qa, 'proyecto-sintetico');
    mkdirSync(workspace);
    const db = new DatabaseSync(dbPath);
    try {
      const now = Date.now();
      db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('ui.language','"es"');
      db.prepare('INSERT INTO projects(id,name,path,created_at,updated_at) VALUES(?,?,?,?,?)').run('update-qa-p', 'Proyecto de actualización local', workspace, now, now);
      db.prepare('INSERT INTO conversations(id,project_id,title,created_at,updated_at,draft) VALUES(?,?,?,?,?,?)')
        .run('update-qa-c', 'update-qa-p', 'Conversación local', now, now, 'Borrador conservado');
    } finally { db.close(); }
    const before = checkSqlite(dbPath);
    await mode('interrupted');
    app = spawn(exe, [], { stdio: 'ignore' });
    click(app.pid, 'Actualización disponible · ' + next);
    click(app.pid, 'Actualizar ahora');
    await expectDownload('interrupted');
    assert.deepEqual(lookup(app.pid, ['No se pudo descargar']).missing, []);
    report.checks.interrupted = true;
    for (const negative of ['signature', 'wrong-signature']) {
      await mode(negative);
      click(app.pid, 'Reintentar');
      await expectDownload(negative);
      assert.deepEqual(lookup(app.pid, ['No se pudo verificar']).missing, []);
      report.checks[negative] = true;
    }
    await mode('valid');
    click(app.pid, 'Reintentar');
    await expectDownload('valid');
    const deadline = Date.now() + 100_000;
    let installedVersion;
    while (Date.now() < deadline) {
      const actual = run('powershell.exe', ['-NoProfile', '-Command', '(Get-Item -LiteralPath $env:DUOVRA_QA_APP).VersionInfo.ProductVersion'], {
        stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', env: { ...process.env, DUOVRA_QA_APP: exe },
      }).trim();
      installedVersion = actual;
      if (installedVersion === next) break;
      await wait(1500);
    }
    assert.equal(installedVersion, next, 'El actualizador no instaló la versión superior');
    const restartedPid = Number(run('powershell.exe', ['-NoProfile', '-Command',
      '(Get-Process duovra-distribution-qa | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1).Id'],
    { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).trim());
    assert(restartedPid > 0 && restartedPid !== app.pid);
    assert.deepEqual(lookup(restartedPid, ['Proyecto de actualización local']).missing, []);
    close(restartedPid);
    assert.deepEqual(checkSqlite(dbPath), before);
    report.checks.restarted = { current, next, preserved: before };
  } finally {
    report.checks.network = requests.join('');
    server.kill();
  }
}

async function checkCleanInstallation() {
  const workspace = join(qa, 'Proyecto Fase 7');
  mkdirSync(workspace, { recursive: true });
  run('git', ['-C', workspace, 'init', '--quiet']);
  const changed = join(workspace, 'qa-change.txt');
  writeFileSync(changed, 'Base sintética\n');
  run('git', ['-C', workspace, 'add', '--', 'qa-change.txt']);
  run('git', ['-C', workspace, '-c', 'user.name=Duovra QA', '-c', 'user.email=qa@duovra.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Fixture de distribución']);
  writeFileSync(changed, 'Cambio sintético\n');
  const hit = join(qa, 'preview-hit.json');
  const server = spawn(process.execPath, ['-e', `
    const {createServer} = require('node:http');
    const {writeFileSync} = require('node:fs');
    const server = createServer((req, res) => {
      if (req.url === '/local') writeFileSync(process.argv[1], JSON.stringify({path: req.url, webview: req.headers['user-agent']}));
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<!doctype html><title>Duovra Fase 7</title><h1>Vista local sintética</h1>');
    });
    server.listen(0, '127.0.0.1', () => console.log(server.address().port));
  `, hit], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  try {
    const port = await new Promise((resolve, reject) => {
      server.stdout.once('data', chunk => resolve(Number(String(chunk).trim())));
      server.once('error', reject);
      server.once('exit', code => reject(new Error('Servidor local terminó con código ' + code)));
    });
    assert(port > 0);
    ps('clean-1017.ps1', ['-Setup', setup, '-Workspace', workspace, '-Report', join(qa, 'installation.json')], {
      env: { ...process.env, DUOVRA_PHASE7_PREVIEW_URL: 'http://127.0.0.1:' + port + '/local', DUOVRA_PHASE7_PREVIEW_HIT: hit },
    });
    report.checks.afterUninstall = checkSqlite(dataPath);
    assert.equal(report.checks.afterUninstall.projects.length, 1);
    assert.equal(report.checks.afterUninstall.conversations.length, 1);
  } finally { server.kill(); }
}

try {
  if (task === 'distribution-clean') {
    await checkCleanInstallation();
  } else if (task === 'distribution-upgrade') {
    let upgradeIssue;
    try {
      run(process.execPath, ['scripts/qa/upgrade/upgrade-1014.mjs', 'old/Duovra-1.0.16-windows-x64-setup.exe', setup, qa, '--phase7'],
        { env: { ...process.env, DUOVRA_UPGRADE_FROM: '1.0.16', DUOVRA_UPGRADE_TO: '1.0.17' } });
    } catch (error) {
      const reportPath = join(qa, 'upgrade-report.json');
      if (!existsSync(reportPath)) throw error;
      const upgrade = JSON.parse(readFileSync(reportPath, 'utf8'));
      if (!upgrade.idempotent) throw error;
      upgradeIssue = upgrade.problems;
    }
    const portable = extractPortable();
    report.checks.packages.installed = binaryInfo(appPath, 0x8664);
    if (digest(portable) !== digest(appPath)) copyFileSync(appPath, join(qa, 'installed-duovra.exe'));
    report.checks.packages.equivalence = compareInstalledPayload(appPath, portable);
    const before = checkSqlite(dataPath);
    for (const leg of ['portable', 'portable-reopened']) {
      run(process.execPath, ['scripts/qa/upgrade/portable-smoke.mjs', portable, '1.0.17', join(qa, leg), '--phase7']);
    }
    assert.deepEqual(checkSqlite(dataPath), before);
    report.checks.portable = { reopened: true, profile: before };
    if (upgradeIssue) assert.fail(JSON.stringify(upgradeIssue));
  } else if (task === 'distribution-portable') {
    await checkStandalonePortable();
  } else if (task === 'distribution-restore') {
    await restorePublishedBackup();
  } else if (task === 'distribution-updater-run') {
    await updater();
  } else {
    assert.fail('Tarea desconocida ' + task);
  }
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = String(error.stack ?? error);
  throw error;
} finally {
  evidence();
}
