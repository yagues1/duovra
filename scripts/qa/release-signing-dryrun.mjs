#!/usr/bin/env node
// Validación del proceso separado de compilación y firma (DUO-SEC-0005) con una clave de PRUEBA.
//
// Se ejecuta en el trabajo de firma de `release-signing-qa.yml`, que reproduce `release.yml` sin
// secretos ni entorno `release`: genera aquí una clave efímera con la CLI de Tauri bloqueada en
// package-lock.json y usa las mismas funciones que `sign-windows.mjs` (verifyStage, signStage,
// tauriSigner). La clave de producción no interviene en ningún momento.
//
// Comprueba:
//  - que se rechaza una distribución de otro commit, con SHA256SUMS alterado, con un archivo
//    manipulado o con archivos de más;
//  - que la firma real produce .sig y el fragmento latest-windows.json (package-release.mjs lo une
//    con macOS y Linux en latest.json) verificables con la clave pública de prueba;
//  - que esa firma NO es válida con la clave pública integrada en tauri.conf.json, y que el comando de
//    producción (`sign-windows.mjs`) se niega a emitir una distribución firmada con otra clave.
//
// Uso: node scripts/qa/release-signing-dryrun.mjs <carpeta-stage> <carpeta-destino>
// Entorno: DUOVRA_EXPECTED_COMMIT, DUOVRA_EXPECTED_STAGE_SUMS (como en release.yml).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signStage, tauriSigner, verifyStage } from '../release/sign-windows.mjs';
import { publicKeyBytes, verifyUpdaterSignature } from '../release/updater-signature.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const [stageArg, outArg] = process.argv.slice(2);
assert(stageArg && outArg, 'Uso: release-signing-dryrun.mjs <carpeta-stage> <carpeta-destino>');
const stageDir = resolve(stageArg);
const outputDir = resolve(outArg);
const commit = process.env.DUOVRA_EXPECTED_COMMIT;
const stageSums = process.env.DUOVRA_EXPECTED_STAGE_SUMS;
assert.match(commit ?? '', /^[0-9a-f]{40}$/, 'Falta DUOVRA_EXPECTED_COMMIT');
assert.match(stageSums ?? '', /^[0-9a-f]{64}$/, 'Falta DUOVRA_EXPECTED_STAGE_SUMS');
const production = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const checks = [];
const ok = (name, detail) => { checks.push({ name, ok: true, ...(detail ? { detail } : {}) }); console.log('OK  ', name); };
const rejects = (name, fn, pattern) => {
  let message = null;
  try { fn(); } catch (error) { message = String(error?.message ?? error); }
  assert(message, `${name}: se esperaba un rechazo`);
  if (pattern) assert.match(message, pattern, `${name}: ${message}`);
  ok(name, message.split('\n')[0].slice(0, 160));
};

const scratch = mkdtempSync(join(tmpdir(), 'duovra-signing-qa-'));
try {
  // ---------- Clave efímera de prueba ----------
  const keyFile = join(scratch, 'qa-test.key');
  const password = randomBytes(18).toString('base64url');
  const cli = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  execFileSync(process.execPath, [cli, 'signer', 'generate', '--ci', '-w', keyFile, '-p', password], { stdio: ['ignore', 'ignore', 'inherit'] });
  const testConfig = { plugins: { updater: { pubkey: readFileSync(keyFile + '.pub', 'utf8').trim() } } };
  const testKey = publicKeyBytes(testConfig);
  assert(!testKey.equals(publicKeyBytes(production)), 'La clave de prueba no puede coincidir con la de producción');
  ok('clave de prueba efímera distinta de la de producción', `id ${testKey.subarray(2, 10).toString('hex')}`);
  // La CLI la lee del entorno del proceso, como en release.yml (aquí con la clave de prueba).
  process.env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(keyFile, 'utf8');
  process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = password;

  // ---------- Distribución preparada por el trabajo de compilación ----------
  const stage = verifyStage(stageDir, { commit, stageSums });
  ok('la distribución preparada procede del commit y SHA256SUMS revisados', `${stage.installerName} · ${stage.version}`);

  // ---------- Rechazos ----------
  rejects('rechaza otro commit', () => verifyStage(stageDir, { commit: '0'.repeat(40), stageSums }), /commit autorizado/);
  rejects('rechaza un SHA256SUMS distinto del de la compilación', () => verifyStage(stageDir, { commit, stageSums: '0'.repeat(64) }), /SHA256SUMS/);
  const tampered = join(scratch, 'manipulada');
  cpSync(stageDir, tampered, { recursive: true });
  appendFileSync(join(tampered, 'notes.md'), '\nlínea añadida');
  rejects('rechaza un archivo manipulado aunque SHA256SUMS sea el original', () => verifyStage(tampered, { commit, stageSums }), /Hash incorrecto/);
  const extra = join(scratch, 'con-extra');
  cpSync(stageDir, extra, { recursive: true });
  writeFileSync(join(extra, 'payload.dll'), 'x');
  rejects('rechaza archivos inesperados', () => verifyStage(extra, { commit, stageSums }), /inesperados/);
  rejects('la firma no se escribe en una carpeta de destino con contenido', () => signStage(stageDir, extra, { commit, stageSums, config: testConfig, sign: tauriSigner }), /vacía/);

  // ---------- Firma real con la clave de prueba ----------
  const signed = signStage(stageDir, outputDir, { commit, stageSums, config: testConfig, sign: tauriSigner });
  const installer = join(outputDir, signed.installerName);
  const signature = readFileSync(installer + '.sig', 'utf8').trim();
  verifyUpdaterSignature({ signature, file: installer, publicKey: testKey, version: signed.version });
  const manifest = JSON.parse(readFileSync(join(outputDir, 'latest-windows.json'), 'utf8'));
  assert.equal(manifest.version, signed.version);
  const platform = manifest.platforms?.['windows-x86_64'];
  assert.equal(platform?.signature, signature, 'latest-windows.json lleva la firma del instalador');
  assert((platform?.url ?? '').endsWith(`/releases/download/v${signed.version}/${signed.installerName}`), `URL de latest-windows.json: ${platform?.url}`);
  ok('instalador firmado, .sig y latest-windows.json verificables con la clave de prueba', platform.url);
  const sums = readFileSync(join(outputDir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').map((l) => l.split('  ')[1]);
  assert.deepEqual(sums, [signed.installerName, `Duovra-${signed.version}-windows-x64-portable.zip`, signed.installerName + '.sig', 'latest-windows.json']);
  ok('SHA256SUMS final cubre instalador, portable, .sig y latest-windows.json', sums.join(', '));
  // Una firma alterada no se acepta.
  const broken = Buffer.from(Buffer.from(signature, 'base64').toString('utf8').replace(/version:\S+/, 'version:9.9.9')).toString('base64');
  rejects('una firma con el comentario de confianza alterado no se acepta', () => verifyUpdaterSignature({ signature: broken, file: installer, publicKey: testKey, version: '9.9.9' }));

  // ---------- La clave de producción sigue siendo la única aceptada ----------
  rejects('la firma de prueba no es válida con la clave pública integrada', () => verifyUpdaterSignature({ signature, file: installer, publicKey: publicKeyBytes(production), version: signed.version }), /clave pública integrada/);
  const refused = spawnSync(process.execPath, [join(root, 'scripts', 'release', 'sign-windows.mjs'), stageDir, join(scratch, 'produccion')], { encoding: 'utf8', env: process.env });
  assert.notEqual(refused.status, 0, 'sign-windows.mjs no puede terminar con una clave distinta de la integrada');
  assert.match(refused.stderr, /clave pública integrada/, refused.stderr);
  ok('sign-windows.mjs (comando de release.yml) se niega a emitir la distribución con otra clave');
} finally {
  delete process.env.TAURI_SIGNING_PRIVATE_KEY;
  delete process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
  rmSync(scratch, { recursive: true, force: true });
  writeFileSync(join(resolve(outArg, '..'), 'signing-qa.json'), JSON.stringify({ commit, stageSums, checks }, null, 2));
}
