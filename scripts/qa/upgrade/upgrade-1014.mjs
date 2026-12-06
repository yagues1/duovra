#!/usr/bin/env node
// QA de actualización 1.0.14 → 1.0.15 en un runner limpio (GitHub Actions). NUNCA en un equipo personal:
// instala Duovra para el usuario actual y escribe en su perfil (%APPDATA%\dev.duovra.studio.beta).
//
// 1. Instala el instalador oficial de 1.0.14 (descargado de la release publicada) y lo arranca para
//    que cree su base de datos.
// 2. Añade datos representativos con el esquema de 1.0.14: proyecto, conversaciones con mensajes,
//    borradores y adjuntos, sesiones de proveedor, cuentas con su carpeta, ajustes y uso.
// 3. Toma una instantánea completa: todas las filas de todas las tablas y el resto de archivos del perfil.
// 4. Instala encima el instalador de 1.0.15 (el mismo modo que usa el actualizador: NSIS silencioso)
//    y arranca 1.0.15, que ejecuta sus migraciones.
// 5. Compara: ninguna fila ni archivo previo puede cambiar ni desaparecer, y la interfaz de 1.0.15
//    muestra los datos (UI Automation sobre WebView2; los builds de producción no admiten CDP).
//
// Uso: node scripts/qa/upgrade/upgrade-1014.mjs <setup-1.0.14.exe> <setup-1.0.15.exe | --public> [carpeta]
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
// Versiones de origen y destino (1.0.16: 1.0.15 → 1.0.16). Por defecto, la prueba original 1.0.14 → 1.0.15.
const FROM = process.env.DUOVRA_UPGRADE_FROM ?? '1.0.14', TO = process.env.DUOVRA_UPGRADE_TO ?? '1.0.15';
assert(/^\d+\.\d+\.\d+$/.test(FROM) && /^\d+\.\d+\.\d+$/.test(TO), 'Versiones de actualización inválidas');
const [oldSetup, newSetup, outArg = `output/qa/upgrade-${TO}`] = process.argv.slice(2);
assert(oldSetup && newSetup, `Uso: upgrade-1014.mjs <setup-${FROM}.exe> <setup-${TO}.exe | --public> [carpeta]`);
// --public: en lugar de instalar 1.0.15 encima, 1.0.14 se actualiza sola por el canal público publicado.
const publicChannel = newSetup === '--public';
const phase7 = process.argv.includes('--phase7');
if (phase7) {
  assert(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.GITHUB_REPOSITORY === 'yagues1/duovra-review-1.0.17' && FROM === '1.0.16' && TO === '1.0.17' && !publicChannel,
    'Fase 7 requiere el runner privado desechable y los dos instaladores');
}
assert(process.env.GITHUB_ACTIONS === 'true' || process.env.DUOVRA_UPGRADE_QA_SANDBOX === '1',
  'Esta prueba instala Duovra y escribe en el perfil real del usuario: solo en un runner o una máquina desechable.');
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const IDENTIFIER = 'dev.duovra.studio.beta';
const profile = join(process.env.APPDATA, IDENTIFIER);
const dbFile = join(profile, 'studio.sqlite3');
const installDir = join(process.env.LOCALAPPDATA, 'Duovra');
const exe = join(installDir, 'duovra.exe');
const uninstallKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Duovra';
assert(!existsSync(profile), 'El runner ya tiene un perfil de Duovra: la prueba necesita un perfil nuevo');
const report = { startedAt: new Date().toISOString(), steps: [], problems: [] };
const log = (name, data = {}) => { report.steps.push({ name, ...data }); console.log('·', name, Object.keys(data).length ? JSON.stringify(data) : ''); };
const save = () => writeFileSync(join(out, 'upgrade-report.json'), JSON.stringify(report, null, 2));
const b64 = (list) => Buffer.from(JSON.stringify(list)).toString('base64');
const ps = (script, args, ms) => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, script), ...args], { encoding: 'utf8', timeout: ms }).trim());
const diagnose = (pid, label) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'dump.ps1'),
  '-TargetPid', String(pid), '-OutPrefix', join(out, label)], { stdio: 'ignore', timeout: 15_000 });
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
function click(pid, ...names) {
  const button = ps('invoke.ps1', ['-TargetPid', String(pid), '-PrefixesJson', b64(names), '-TimeoutSeconds', '25'], 60_000);
  assert(button.invoked, 'Control no disponible: ' + names.join(', '));
}
function backupDialog(pid, path) {
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'file-dialog.ps1'),
    '-TargetPid', String(pid), '-Path', path], { timeout: 45_000 });
}
function privacy() {
  const path = join(profile, 'telemetry-v1.sqlite3');
  if (!existsSync(path)) return { store: false };
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const consent = db.prepare('SELECT enabled FROM consent WHERE singleton=1').get()?.enabled ?? null;
    return { store: true, consent };
  } finally { db.close(); }
}

function install(setup, label) {
  const r = spawnSync(setup, ['/S'], { stdio: 'inherit', timeout: 300_000 });
  assert.equal(r.status, 0, `Instalador ${label}: código ${r.status}`);
  assert(existsSync(exe), `Instalador ${label}: falta ${exe}`);
  const version = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).trim();
  const reg = execFileSync('reg.exe', ['query', uninstallKey, '/v', 'DisplayVersion'], { encoding: 'utf8' }).match(/DisplayVersion\s+REG_SZ\s+(\S+)/)?.[1];
  log(`instalado ${label}`, { version, registro: reg });
  return { version, reg };
}

async function launch(label, ready) {
  const child = spawn(exe, [], { detached: false, stdio: 'ignore' });
  const started = Date.now();
  let value = null;
  while (Date.now() - started < 120_000) {
    assert.equal(child.exitCode, null, `${label}: la aplicación terminó al arrancar (código ${child.exitCode})`);
    value = await ready(child).catch(() => null);
    if (value) break;
    await wait(1000);
  }
  assert(value, `${label}: no quedó lista en 120 s`);
  log(`arranque ${label}`, { ms: Date.now() - started });
  return { child, value };
}

async function close(child, label) {
  if (phase7) {
    execFileSync('powershell.exe', ['-NoProfile', '-Command',
      '$p=Get-Process -Id $env:DUOVRA_TARGET_PID; if (!$p.CloseMainWindow() -or !$p.WaitForExit(20000)) { exit 1 }',
    ], { env: { ...process.env, DUOVRA_TARGET_PID: String(child.pid) }, stdio: 'ignore', timeout: 25_000 });
    for (let i = 0; i < 20 && child.exitCode === null; i++) await wait(100);
    assert.equal(child.exitCode, 0, 'El proceso debe terminar mediante cierre normal');
    log(`cierre normal ${label}`, { exitCode: child.exitCode });
    return;
  }
  spawnSync('taskkill.exe', ['/PID', String(child.pid)], { stdio: 'ignore' });
  for (let i = 0; i < 20 && child.exitCode === null; i++) await wait(500);
  // La ventana puede quedarse abierta (bandeja, confirmaciones): se termina el árbol del proceso.
  if (child.exitCode === null) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  for (let i = 0; i < 20 && child.exitCode === null; i++) await wait(500);
  spawnSync('taskkill.exe', ['/IM', 'duovra.exe', '/T', '/F'], { stdio: 'ignore' });
  await wait(2000);
  log(`cierre ${label}`, { exitCode: child.exitCode });
}

const open = (readOnly) => new DatabaseSync(dbFile, { readOnly });
function checkDatabase() {
  const db = open(true);
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check);
    const foreignKeys = db.prepare('PRAGMA foreign_key_check').all();
    assert.deepEqual(integrity, ['ok']);
    assert.deepEqual(foreignKeys, []);
    return { integrity, foreignKeys, schema: db.prepare("SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").all() };
  } finally { db.close(); }
}
function tables(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
}
function snapshot() {
  const db = open(true);
  try {
    const data = {};
    for (const t of tables(db)) {
      const cols = db.prepare(`PRAGMA table_info("${t}")`).all();
      const pk = cols.filter((c) => c.pk).sort((a, b) => a.pk - b.pk).map((c) => c.name);
      const rows = db.prepare(`SELECT * FROM "${t}"`).all();
      if (phase7 && !pk.length) {
        data[t] = Object.fromEntries(rows.map(row => JSON.stringify(row)).sort().map((row, i) => [i, JSON.parse(row)]));
      } else {
        data[t] = Object.fromEntries(rows.map((r) => [pk.length ? pk.map((k) => String(r[k])).join('|') : JSON.stringify(r), r]));
      }
    }
    return { userVersion: db.prepare('PRAGMA user_version').get().user_version, data };
  } finally { db.close(); }
}
function files(dir, skip) {
  const outFiles = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      const rel = relative(dir, full);
      if (skip(rel)) continue;
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else outFiles[rel] = createHash('sha256').update(readFileSync(full)).digest('hex');
    }
  };
  if (existsSync(dir)) walk(dir);
  return outFiles;
}
// Lo que la propia aplicación reescribe en cada arranque (WebView2, base de datos viva, registros).
const volatile = (rel) => /^(EBWebView|studio\.sqlite3|logs?|crash)/i.test(rel) || /\.(log|tmp|lock)$/i.test(rel);

try {
  // ---------- 1.0.14 ----------
  const before = install(resolve(oldSetup), `${FROM}`);
  assert.equal(before.reg, `${FROM}`);
  let first = await launch(`${FROM} (primer arranque)`, async () => {
    if (!existsSync(dbFile)) return null;
    const db = open(true);
    try { return tables(db).includes('conversations') && db.prepare('PRAGMA user_version').get().user_version > 0 ? true : null; } finally { db.close(); }
  });
  await wait(4000);
  if (phase7) {
    const firstWindow = ps('find-text.ps1', ['-TargetPid', String(first.child.pid), '-TextsJson', b64(['Añadir carpeta', 'Add folder']), '-Any', '-TimeoutSeconds', '30',
      '-DismissJson', b64(['Continuar sin estadísticas', 'Continue without statistics'])], 60_000);
    if (!Object.keys(firstWindow.found).length) diagnose(first.child.pid, 'primer-arranque-1016');
    report.oldFirstWindow = firstWindow;
  }
  await close(first.child, `${FROM}`);

  // ---------- Datos de usuario con el esquema de 1.0.14 ----------
  const now = Date.now();
  const workspace = join(process.env.RUNNER_TEMP ?? process.env.TEMP, 'duovra-upgrade-project');
  mkdirSync(join(workspace, 'src'), { recursive: true });
  writeFileSync(join(workspace, 'src', 'main.ts'), 'export const hola = "mundo";\n');
  const attach = join(workspace, 'notas.md');
  writeFileSync(attach, '# Notas adjuntas\n');
  const accountDir = join(process.env.APPDATA, 'DuovraUpgradeQA', 'claude-trabajo');
  mkdirSync(accountDir, { recursive: true });
  writeFileSync(join(accountDir, 'settings.json'), JSON.stringify({ qa: 'cuenta de trabajo' }));
  const seed = {
    project: { id: 'qa-up-project', name: 'Proyecto de migración', path: workspace },
    convA: 'qa-up-conv-a', convB: 'qa-up-conv-b',
    titleA: 'Migración QA · conversación con historial', titleB: 'Migración QA · borrador con adjunto',
    message: `Respuesta conservada tras actualizar a ${TO}`,
  };
  {
    const db = open(false);
    db.exec('PRAGMA foreign_keys=ON');
    db.prepare('INSERT INTO projects (id,name,path,created_at,updated_at) VALUES (?,?,?,?,?)').run(seed.project.id, seed.project.name, seed.project.path, now, now);
    const conv = db.prepare(`INSERT INTO conversations (id,project_id,title,created_at,updated_at,last_agent,last_model,last_effort,draft,agent_prefs,draft_attachments,permission_prefs,context_prefs,pinned_at,origin,work_modes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    conv.run(seed.convA, seed.project.id, seed.titleA, now - 3600_000, now - 60_000, 'claude', 'haiku', 'medium', '', '{"claude":{"model":"haiku","effort":"medium"}}', '[]', '{"claude":{"mode":"default"}}', '{}', now - 30_000, '{}', '{"duo":"off"}');
    conv.run(seed.convB, seed.project.id, seed.titleB, now - 1800_000, now - 120_000, 'codex', 'gpt-6-luna', 'high', 'Borrador pendiente de enviar', '{}', JSON.stringify([attach]), '{}', '{}', null, '{}', '{"duo":"on"}');
    const msg = db.prepare('INSERT INTO messages (id,conversation_id,seq,role,agent,model,effort,content,items,status,usage,attachments,created_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    msg.run('qa-up-m1', seed.convA, 1, 'user', 'claude', 'haiku', 'medium', `Pregunta original de ${FROM}`, '[]', 'done', 'null', JSON.stringify([{ path: attach, name: 'notas.md', image: false }]), now - 3500_000, now - 3500_000);
    msg.run('qa-up-m2', seed.convA, 2, 'assistant', 'claude', 'haiku', 'medium', seed.message, JSON.stringify([{ id: 'qa-up-m2:0', kind: 'text', status: 'completed', text: seed.message }]), 'done', '{"inputTokens":120,"outputTokens":30}', '[]', now - 3490_000, now - 3480_000);
    msg.run('qa-up-m3', seed.convA, 3, 'assistant', 'codex', 'gpt-6-luna', 'high', 'Segunda respuesta, de Codex', '[]', 'done', 'null', '[]', now - 3000_000, now - 2990_000);
    db.prepare('INSERT INTO provider_sessions (conversation_id,agent,session_id,last_seq,account_id,updated_at,native_context) VALUES (?,?,?,?,?,?,?)')
      .run(seed.convA, 'claude', 'qa-up-session-claude', 2, 'qa-up-account', now - 3480_000, '{"tokens":150}');
    db.prepare('INSERT INTO accounts (id,agent,label,config_dir,created_at) VALUES (?,?,?,?,?)').run('qa-up-account', 'claude', 'Trabajo (QA)', accountDir, now - 86400_000);
    db.prepare('INSERT INTO usage_log (conversation_id,agent,model,input_tokens,cached_input_tokens,output_tokens,cost_usd,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(seed.convA, 'claude', 'haiku', 120, 40, 30, 0.0012, now - 3480_000);
    const setting = db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)');
    for (const [k, v] of Object.entries({
      'ui.language': 'es', 'ui.lastProjectId': seed.project.id, 'ui.lastConversationId': seed.convA, 'ui.sidebarCollapsed': false,
      'appearance.hue': 'violet', 'appearance.intensity': 'balanced', 'defaults.agent': 'claude', 'accounts.active.claude': 'qa-up-account',
      'duo.modality': 'verified', 'duo.approval': 'manual', 'duo.maxCycles': 2, 'duo.architect': { model: 'haiku', effort: 'medium' },
      'quota.claude': { 'qa-up-account': { accountId: 'qa-up-account', accountLabel: 'Trabajo (QA)', receivedAt: now - 600_000, status: 'allowed', windows: { five_hour: { usedPercent: 41, resetsAt: Math.floor(now / 1000) + 7200, status: 'allowed' } } } },
    })) setting.run(k, JSON.stringify(v));
    if (phase7) {
      setting.run('quota.claude', JSON.stringify({ 'qa-up-account': {
        accountId: 'qa-up-account', accountLabel: 'Trabajo (QA)', receivedAt: now, status: 'rejected',
        windows: {
          five_hour: { usedPercent: 41, resetsAt: Math.floor(now / 1000) + 3600, status: 'allowed' },
          seven_day: { usedPercent: 100, resetsAt: Math.floor(now / 1000) + 7200, status: 'rejected' },
        },
      } }));
      const worktree = join(workspace, 'workspace-secundario');
      mkdirSync(worktree);
      writeFileSync(join(worktree, 'notas.md'), '# Espacio secundario\n');
      db.prepare('INSERT INTO worktrees (id,project_id,path,branch,label,created_at) VALUES (?,?,?,?,?,?)')
        .run('qa-up-worktree', seed.project.id, worktree, 'qa-migracion', 'Espacio secundario', now);
      db.prepare('UPDATE conversations SET worktree_id=? WHERE id=?').run('qa-up-worktree', seed.convB);
      db.prepare('INSERT INTO instructions (id,scope,project_id,content,created_at,updated_at) VALUES (?,?,?,?,?,?)')
        .run('qa-up-instruction', 'project', seed.project.id, 'Instrucción histórica sintética', now, now);
      db.prepare('INSERT INTO memories (id,conversation_id,category,content,author,origin,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
        .run('qa-up-memory', seed.convA, 'decision', 'Memoria sintética de migración', 'user', 'manual', now, now);
      db.prepare('INSERT INTO duo_runs (id,conversation_id,project_id,root,modality,state,active,request,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run('qa-up-duo', seed.convA, seed.project.id, workspace, 'verified', 'completed', 0, 'Operación Duo sintética', now, now);
      db.prepare('INSERT INTO duo_phases (id,duo_id,seq,kind,cycle,attempt,agent,model,effort,status,started_at,finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run('qa-up-phase', 'qa-up-duo', 1, 'plan', 1, 1, 'claude', 'haiku', 'medium', 'done', now, now);
      setting.run('startup.restoreConversation', 'true');
      setting.run('startup.view', '"last"');
      setting.run('defaults.model.codex', '"gpt-6-luna"');
      setting.run('defaults.effort.codex', '"high"');
    }
    db.close();
  }
  log(`datos sembrados con el esquema de ${FROM}`);
  const pre = snapshot();
  const preFiles = { profile: files(profile, volatile), account: files(accountDir, () => false), project: files(workspace, () => false) };
  writeFileSync(join(out, `snapshot-${FROM}.json`), JSON.stringify({ ...pre, files: preFiles }, null, 1));
  // 1.0.14 vuelve a abrir los datos sembrados (la siembra es válida para la versión anterior).
  first = await launch(`${FROM} con datos`, async () => true);
  await wait(6000);
  assert.equal(first.child.exitCode, null, `${FROM} se cerró con los datos sembrados`);
  const backupPath = join(out, 'copia-creada-en-1.0.16.duovra');
  if (phase7) try {
    click(first.child.pid, 'Ajustes');
    click(first.child.pid, 'Datos');
    click(first.child.pid, 'Crear copia de seguridad');
    backupDialog(first.child.pid, backupPath);
    for (let i = 0; i < 40 && !existsSync(backupPath); i++) await wait(250);
    assert(existsSync(backupPath), '1.0.16 no generó la copia solicitada');
    const backup = new DatabaseSync(backupPath, { readOnly: true });
    try {
      assert.equal(backup.prepare('SELECT content FROM messages WHERE id=?').get('qa-up-m2')?.content, seed.message);
      assert.equal(backup.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally { backup.close(); }
    report.backup = { sha256: sha(backupPath), createdIn: FROM };
  } catch (error) {
    report.problems.push({ copiaAnterior: String(error.message) });
    diagnose(first.child.pid, 'copia-1016');
  }
  await close(first.child, `${FROM} con datos`);
  const preAfterOld = snapshot();
  if (phase7) {
    report.before = checkDatabase();
    report.privacyBefore = privacy();
    writeFileSync(join(out, 'reference-1.0.16.json'), JSON.stringify(preAfterOld, null, 2));
  }

  const texts = phase7 ? [seed.titleA, seed.message, seed.project.name] : [seed.titleA, seed.titleB, seed.message, seed.project.name];
  let second;
  if (publicChannel) {
    // ---------- Actualización por el canal público, desde la interfaz de 1.0.14 ----------
    // 1.0.14 consulta releases/latest/download/latest.json al arrancar, verifica la firma con su clave
    // pública integrada, instala en modo pasivo y se reabre sola.
    const old = await launch(`${FROM} (busca la actualización publicada)`, async (child) => {
      const r = ps('find-text.ps1', ['-TargetPid', String(child.pid), '-TextsJson', b64([seed.project.name]), '-TimeoutSeconds', '15', '-DismissJson', b64(['Continuar sin estadísticas', 'Continue without statistics'])], 60_000);
      return r.title ? r : null;
    });
    const offer = ps('invoke.ps1', ['-TargetPid', String(old.child.pid), '-PrefixesJson', b64(['Actualización disponible · ', `Duovra ${TO} lista para instalar`, 'Actualizar ahora']), '-TimeoutSeconds', '150'], 200_000);
    log(`${FROM} ofrece la actualización`, offer);
    if (!offer.invoked) spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'dump.ps1'), '-TargetPid', String(old.child.pid), '-OutPrefix', join(out, 'diagnostico-oferta')], { stdio: 'ignore', timeout: 120_000 });
    const direct = !!offer.name?.startsWith('Actualizar ahora');
    assert(offer.invoked && (direct || offer.name?.includes(TO)), `El canal público no ofreció ${TO} a ${FROM}: ` + JSON.stringify(offer));
    // Si 1.0.14 abrió sola el diálogo de novedades, el primer clic ya fue «Actualizar ahora».
    const start = direct ? offer : ps('invoke.ps1', ['-TargetPid', String(old.child.pid), '-PrefixesJson', b64(['Actualizar ahora']), '-TimeoutSeconds', '30'], 90_000);
    log(`${FROM} inicia la actualización`, start);
    assert(start.invoked, 'No se pudo pulsar «Actualizar ahora»');
    const version = () => { try { return execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).trim(); } catch { return null; } };
    const running = () => execFileSync('powershell.exe', ['-NoProfile', '-Command', `@(Get-Process duovra -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -ExpandProperty Id) -join ','`], { encoding: 'utf8' }).trim().split(',').filter(Boolean).map(Number);
    const t0 = Date.now();
    let pid = null;
    while (Date.now() - t0 < 360_000) {
      const ids = running().filter((id) => id !== old.child.pid);
      if (version() === `${TO}` && ids.length) { pid = ids[0]; break; }
      await wait(3000);
    }
    const reg = execFileSync('reg.exe', ['query', uninstallKey, '/v', 'DisplayVersion'], { encoding: 'utf8' }).match(/DisplayVersion\s+REG_SZ\s+(\S+)/)?.[1];
    log('actualización aplicada y Duovra reabierta', { ms: Date.now() - t0, version: version(), registro: reg, pid });
    assert(pid && reg === `${TO}`, `${TO} no quedó instalada y abierta tras actualizar`);
    assert(existsSync(dbFile), 'La actualización eliminó la base de datos');
    const fake = { pid, exitCode: null };
    const r = ps('find-text.ps1', ['-TargetPid', String(pid), '-TextsJson', b64(texts), '-TimeoutSeconds', '60', '-DismissJson', b64(['Continuar sin estadísticas', 'Continue without statistics'])], 120_000);
    second = { child: fake, value: r };
  } else {
  // ---------- 1.0.15 instalado encima ----------
  const after = install(resolve(newSetup), `${TO}`);
  assert.equal(after.reg, `${TO}`);
  assert(existsSync(dbFile), 'La instalación eliminó la base de datos');
  second = await launch(`${TO}`, async (child) => {
    const r = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'find-text.ps1'), '-TargetPid', String(child.pid), '-TextsJson', Buffer.from(JSON.stringify(texts)).toString('base64'), '-TimeoutSeconds', '20', '-DismissJson', Buffer.from(JSON.stringify(['Continuar sin estadísticas', 'Continue without statistics'])).toString('base64')], { encoding: 'utf8', timeout: 60_000 }).trim());
    return r.title || phase7 ? r : null;
  });
  }
  report.ui = second.value;
  // Lo que la interfaz no mostró en la primera pasada se busca otra vez con más margen.
  if (second.value.missing.length) {
    report.ui = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'find-text.ps1'), '-TargetPid', String(second.child.pid), '-TextsJson', Buffer.from(JSON.stringify(texts)).toString('base64'), '-TimeoutSeconds', '40'], { encoding: 'utf8', timeout: 90_000 }).trim());
  }
  log(`interfaz de ${TO}`, report.ui);
  if (phase7) {
    if (report.ui.missing.length) diagnose(second.child.pid, 'interfaz-1017');
    const quota = ps('find-text.ps1', ['-TargetPid', String(second.child.pid), '-TextsJson', b64(['Límite alcanzado']), '-TimeoutSeconds', '25'], 60_000);
    if (quota.missing.length) report.problems.push({ cuota: quota.missing });
    report.quota = quota;
  }
  spawnSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save('${join(out, 'duovra-${TO}-tras-actualizar.png')}')`], { stdio: 'ignore' });
  await wait(3000);
  await close(second.child, `${TO}`);

  // ---------- Comparación ----------
  const post = snapshot();
  const postFiles = { profile: files(profile, volatile), account: files(accountDir, () => false), project: files(workspace, () => false) };
  writeFileSync(join(out, `snapshot-${TO}.json`), JSON.stringify({ ...post, files: postFiles }, null, 1));
  // Claves que la aplicación mantiene sola al arrancar (no son datos del usuario).
  const appMaintained = /^(ui\.lastSeenVersion|distribution\.|telemetry\.|install\.|update\.|app\.)/;
  const changes = [];
  for (const [table, rows] of Object.entries(preAfterOld.data)) {
    assert(post.data[table], `Tabla eliminada: ${table}`);
    for (const [key, row] of Object.entries(rows)) {
      const now2 = post.data[table][key];
      if (!now2) { changes.push({ table, key, kind: 'eliminada' }); continue; }
      for (const [col, v] of Object.entries(row)) {
        if (JSON.stringify(now2[col]) !== JSON.stringify(v)) changes.push({ table, key, col, kind: 'modificada', antes: v, despues: now2[col] });
      }
    }
  }
  const userChanges = changes.filter((c) => !(c.table === 'settings' && appMaintained.test(c.key)));
  if (phase7) {
    const extra = [];
    for (const [table, rows] of Object.entries(post.data)) {
      if (table === 'settings') continue;
      for (const key of Object.keys(rows)) {
        if (!Object.hasOwn(preAfterOld.data[table] ?? {}, key)) extra.push({ table, key });
      }
    }
    report.newRows = extra;
    if (extra.length) report.problems.push({ filasNuevas: extra });
    report.after = checkDatabase();
    report.privacyAfter = privacy();
    if (report.privacyBefore.store && report.privacyBefore.consent !== null) {
      assert.deepEqual(report.privacyAfter, report.privacyBefore, 'Cambió el consentimiento guardado');
    }
    const reopened = await launch(`${TO} (reapertura)`, async (child) => {
      const r = ps('find-text.ps1', ['-TargetPid', String(child.pid), '-TextsJson', b64([seed.project.name, seed.message]), '-TimeoutSeconds', '35'], 70_000);
      return r;
    });
    report.reopen = reopened.value;
    if (reopened.value.missing.length) {
      report.problems.push({ reaperturaInterfaz: reopened.value.missing });
      diagnose(reopened.child.pid, 'reapertura-1017');
    }
    await close(reopened.child, `${TO} (reapertura)`);
    const reopenedDb = checkDatabase();
    const stable = ({ data, userVersion }) => ({ userVersion, data: { ...data,
      settings: Object.fromEntries(Object.entries(data.settings).filter(([key]) => !appMaintained.test(key))) } });
    assert.deepEqual(stable(snapshot()), stable(post), 'La reapertura cambió los datos lógicos');
    assert.deepEqual(reopenedDb, report.after, 'La reapertura cambió el esquema');
    report.idempotent = true;
    if (report.backup?.createdIn) try {
      const restoreApp = await launch(`${TO} (copia anterior)`, async (child) => {
        const r = ps('find-text.ps1', ['-TargetPid', String(child.pid), '-TextsJson', b64([seed.project.name]), '-TimeoutSeconds', '35'], 70_000);
        return r.missing.length ? null : r;
      });
      click(restoreApp.child.pid, 'Ajustes');
      click(restoreApp.child.pid, 'Datos');
      click(restoreApp.child.pid, 'Gestionar');
      click(restoreApp.child.pid, 'Restaurar copia…');
      backupDialog(restoreApp.child.pid, backupPath);
      const restore = ps('find-text.ps1', ['-TargetPid', String(restoreApp.child.pid), '-TextsJson',
        b64(['¿Restaurar esta copia de seguridad?','Restaurar y reiniciar']), '-TimeoutSeconds', '35'], 70_000);
      assert.deepEqual(restore.missing, [], '1.0.17 no logró validar la copia anterior');
      report.backup = { ...report.backup, validatedIn: TO, confirmation: restore };
      const oldPid = restoreApp.child.pid;
      click(oldPid, 'Restaurar y reiniciar');
      const deadline = Date.now() + 60_000;
      let restarted = null;
      while (Date.now() < deadline) {
        const currentPid = execFileSync('powershell.exe', ['-NoProfile', '-Command',
          '(Get-Process duovra -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1).Id'],
          { encoding: 'utf8' }).trim();
        if (currentPid && Number(currentPid) !== oldPid) {
          restarted = Number(currentPid);
          break;
        }
        await wait(500);
      }
      assert(restarted, 'La restauración no reabrió Duovra');
      const restored = ps('find-text.ps1', ['-TargetPid', String(restarted), '-TextsJson', b64([seed.project.name, seed.message]), '-TimeoutSeconds', '35'], 70_000);
      assert.deepEqual(restored.missing, [], 'Los datos restaurados no reaparecieron');
      execFileSync('powershell.exe', ['-NoProfile', '-Command',
        '$p=Get-Process -Id $env:DUOVRA_TARGET_PID; if (!$p.CloseMainWindow() -or !$p.WaitForExit(20000)) { exit 1 }',
      ], { env: { ...process.env, DUOVRA_TARGET_PID: String(restarted) }, timeout: 25_000 });
      report.backup.restoredIn = TO;
      report.backup.reopened = restored;
      assert.deepEqual(stable(snapshot()), stable(post), 'La restauración cambió los datos lógicos');
    } catch (error) {
      report.problems.push({ restauracion: String(error.message) });
    }
    if (!report.problems.some(problem => problem.restauracion)) {
      const historical = await launch(`${TO} (conversación de worktree)`, async (child) => {
        const r = ps('find-text.ps1', ['-TargetPid', String(child.pid), '-TextsJson', b64(['Espacio secundario']), '-TimeoutSeconds', '35'], 70_000);
        return r.missing.length ? null : r;
      });
      try {
        click(historical.child.pid, 'Espacio secundario');
        const secondary = ps('find-text.ps1', ['-TargetPid', String(historical.child.pid), '-TextsJson',
          b64([seed.titleB]), '-TimeoutSeconds', '25'], 60_000);
        if (secondary.missing.length) report.problems.push({ conversacionSecundaria: secondary.missing });
        else report.secondary = secondary;
      } finally {
        await close(historical.child, `${TO} (conversación de worktree)`);
      }
    }
  }
  report.dataChanges = changes;
  report.userVersion = { before: preAfterOld.userVersion, after: post.userVersion };
  const seededTables = ['projects', 'conversations', 'messages', 'provider_sessions', 'accounts', 'usage_log', 'settings'];
  report.counts = Object.fromEntries(seededTables.map((t) => [t, { before: Object.keys(preAfterOld.data[t]).length, after: Object.keys(post.data[t]).length }]));
  // Lo sembrado sigue intacto también respecto a lo que se escribió antes de reabrir 1.0.14.
  for (const t of ['projects', 'messages', 'accounts', 'provider_sessions', 'usage_log']) {
    for (const key of Object.keys(pre.data[t])) if (!post.data[t][key]) userChanges.push({ table: t, key, kind: 'sembrada y perdida' });
  }
  const fileChanges = [];
  for (const scope of ['profile', 'account', 'project']) {
    for (const [rel, hash] of Object.entries(preFiles[scope])) {
      if (postFiles[scope][rel] !== hash) fileChanges.push({ scope, file: rel, kind: postFiles[scope][rel] ? 'modificado' : 'eliminado' });
    }
  }
  report.fileChanges = fileChanges;
  if (userChanges.length) report.problems.push({ datos: userChanges });
  if (fileChanges.filter((f) => f.scope !== 'profile').length) report.problems.push({ archivos: fileChanges });
  if (report.ui.missing.length) report.problems.push({ interfaz: report.ui.missing });
  if (!(post.userVersion >= preAfterOld.userVersion)) report.problems.push({ esquema: report.userVersion });
} catch (error) {
  report.problems.push({ error: String(error?.stack ?? error) });
} finally {
  spawnSync('taskkill.exe', ['/IM', 'duovra.exe', '/T', '/F'], { stdio: 'ignore' });
  report.finishedAt = new Date().toISOString();
  report.status = report.problems.length ? 'failed' : 'passed';
  save();
  console.log(JSON.stringify({ status: report.status, problems: report.problems, counts: report.counts, ui: report.ui, fileChanges: report.fileChanges?.length }, null, 1));
  process.exit(report.problems.length ? 1 : 0);
}
