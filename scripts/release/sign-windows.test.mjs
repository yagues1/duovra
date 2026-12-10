// Firma aislada (DUO-SEC-0005) con una clave efímera generada en la prueba: nunca la clave real.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { signStage, tauriSigner, verifyStage } from './sign-windows.mjs';
import { checksums, sha256, verifyUpdaterSignature, publicKeyBytes } from './updater-signature.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const cli = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const commit = 'a'.repeat(40);
const version = '9.8.7';
let dir;
let config;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'duovra-sign-test-'));
  const key = join(dir, 'efimera.key');
  execFileSync(process.execPath, [cli, 'signer', 'generate', '--ci', '-p', 'prueba-efimera', '-w', key], { stdio: 'ignore' });
  process.env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(key, 'utf8').trim();
  process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = 'prueba-efimera';
  config = { plugins: { updater: { pubkey: readFileSync(key + '.pub', 'utf8').trim() } } };
});

after(() => {
  delete process.env.TAURI_SIGNING_PRIVATE_KEY;
  delete process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
  rmSync(dir, { recursive: true, force: true });
});

function stage(name, { modified = false, extra = false } = {}) {
  const stageDir = mkdtempSync(join(dir, name + '-'));
  const base = `Duovra-${version}-windows-x64`;
  writeFileSync(join(stageDir, `${base}-setup.exe`), 'instalador sintético');
  writeFileSync(join(stageDir, `${base}-portable.zip`), 'zip sintético');
  writeFileSync(join(stageDir, 'notes.md'), 'Notas de prueba\n');
  writeFileSync(join(stageDir, 'SHA256SUMS.txt'), checksums(stageDir, [`${base}-setup.exe`, `${base}-portable.zip`, 'notes.md']));
  writeFileSync(join(stageDir, 'build.json'), JSON.stringify({ version, identifier: 'dev.test', platform: 'windows', source: { commit, modified } }));
  if (extra) writeFileSync(join(stageDir, 'intruso.dll'), 'x');
  return { stageDir, stageSums: sha256(join(stageDir, 'SHA256SUMS.txt')) };
}

test('firma el artefacto revisado y escribe su fragmento de latest.json ligado a la versión', () => {
  const { stageDir, stageSums } = stage('ok');
  const out = join(dir, 'final');
  const result = signStage(stageDir, out, { commit, stageSums, config, sign: tauriSigner });
  const manifest = JSON.parse(readFileSync(join(out, 'latest-windows.json'), 'utf8'));
  assert.equal(manifest.version, version);
  assert.equal(manifest.platform, 'windows');
  assert.deepEqual(Object.keys(manifest.platforms), ['windows-x86_64']);
  assert.equal(manifest.platforms['windows-x86_64'].signature, result.signature);
  assert.match(manifest.platforms['windows-x86_64'].url, /\/download\/v9\.8\.7\/Duovra-9\.8\.7-windows-x64-setup\.exe$/);
  const installer = join(out, result.installerName);
  verifyUpdaterSignature({ signature: result.signature, file: installer, publicKey: publicKeyBytes(config), version });
  assert.throws(() => verifyUpdaterSignature({ signature: result.signature, file: installer, publicKey: publicKeyBytes(config), version: '9.8.6' }), /versión/);
  const listed = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').map((l) => l.split('  ')[1]);
  assert.deepEqual(listed, [result.installerName, 'Duovra-9.8.7-windows-x64-portable.zip', result.installerName + '.sig', 'latest-windows.json']);
  assert.equal(readdirSync(stageDir).length, 5, 'la carpeta preparada no se modifica');
});

test('rechaza artefactos que no son exactamente los de la compilación revisada', () => {
  const ok = stage('neg');
  assert.throws(() => verifyStage(ok.stageDir, { commit: 'b'.repeat(40), stageSums: ok.stageSums }), /commit autorizado/);
  assert.throws(() => verifyStage(ok.stageDir, { commit, stageSums: 'c'.repeat(64) }), /SHA256SUMS/);
  const dirty = stage('sucio', { modified: true });
  assert.throws(() => verifyStage(dirty.stageDir, { commit, stageSums: dirty.stageSums }), /sin confirmar/);
  const extra = stage('extra', { extra: true });
  assert.throws(() => verifyStage(extra.stageDir, { commit, stageSums: extra.stageSums }), /inesperados/);
  const tampered = stage('alterado');
  writeFileSync(join(tampered.stageDir, `Duovra-${version}-windows-x64-setup.exe`), 'instalador alterado');
  assert.throws(() => verifyStage(tampered.stageDir, { commit, stageSums: tampered.stageSums }), /Hash incorrecto/);
});

test('una firma de otra clave no se acepta', () => {
  const other = join(dir, 'otra.key');
  execFileSync(process.execPath, [cli, 'signer', 'generate', '--ci', '-p', 'otra', '-w', other], { stdio: 'ignore' });
  const { stageDir, stageSums } = stage('otra');
  const foreign = { plugins: { updater: { pubkey: readFileSync(other + '.pub', 'utf8').trim() } } };
  assert.throws(() => signStage(stageDir, join(dir, 'final-otra'), { commit, stageSums, config: foreign, sign: tauriSigner }), /clave pública/);
});
