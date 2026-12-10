// Release multiplataforma (1.0.25) con una clave efímera generada en la prueba: nunca la clave real.
// Archivos sintéticos: aquí se prueban la firma por plataforma, los fragmentos y su unión en latest.json.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { packageRelease } from './package-release.mjs';
import { PLATFORM_IDS, UPDATER_KEYS, platformFiles } from './platforms.mjs';
import { signStage, tauriSigner, verifyStage } from './sign-stage.mjs';
import { checksums, combineManifests, publicKeyBytes, sha256, verifyUpdaterSignature } from './updater-signature.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const cli = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const commit = 'a'.repeat(40);
const version = '9.8.7';
let dir;
let config;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'duovra-release-test-'));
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

function stage(platform, { notes = 'Notas de prueba', v = version } = {}) {
  const stageDir = mkdtempSync(join(dir, `${platform}-stage-`));
  const files = platformFiles(platform, v);
  for (const name of files.assets) writeFileSync(join(stageDir, name), `${platform} sintético: ${name}`);
  writeFileSync(join(stageDir, 'notes.md'), notes + '\n');
  writeFileSync(join(stageDir, 'SHA256SUMS.txt'), checksums(stageDir, [...files.assets, 'notes.md']));
  writeFileSync(join(stageDir, 'build.json'), JSON.stringify({ version: v, identifier: 'dev.test', platform, source: { commit, modified: false } }));
  return { stageDir, stageSums: sha256(join(stageDir, 'SHA256SUMS.txt')) };
}

function signed(platform, options) {
  const { stageDir, stageSums } = stage(platform, options);
  const out = mkdtempSync(join(dir, `${platform}-signed-`));
  rmSync(out, { recursive: true });
  signStage(stageDir, out, { platform, commit, stageSums, config, sign: tauriSigner });
  return out;
}

test('cada plataforma firma su archivo del actualizador y escribe su fragmento', () => {
  for (const platform of PLATFORM_IDS) {
    const out = signed(platform);
    const files = platformFiles(platform, version);
    const fragment = JSON.parse(readFileSync(join(out, files.fragment), 'utf8'));
    assert.deepEqual(Object.keys(fragment.platforms), files.keys);
    const signature = readFileSync(join(out, files.updater + '.sig'), 'utf8').trim();
    verifyUpdaterSignature({ signature, file: join(out, files.updater), publicKey: publicKeyBytes(config), version });
    const listed = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').map((l) => l.split('  ')[1]);
    assert.deepEqual(listed, [...files.assets, files.updater + '.sig', files.fragment]);
  }
});

test('la build preparada de una plataforma no se firma como otra', () => {
  const { stageDir, stageSums } = stage('linux');
  assert.throws(() => verifyStage(stageDir, { platform: 'macos', commit, stageSums }), /no es de macos/);
});

test('une Windows, macOS y Linux en un único latest.json con las cuatro entradas', () => {
  const inputs = ['linux', 'windows', 'macos'].map((p) => signed(p));
  const out = join(dir, 'release');
  const result = packageRelease(inputs, out, { commit, config, date: new Date('2026-12-11T00:00:00Z') });
  const manifest = JSON.parse(readFileSync(join(out, 'latest.json'), 'utf8'));
  assert.equal(manifest.version, version);
  assert.equal(manifest.notes, 'Notas de prueba');
  assert.equal(manifest.pub_date, '2026-12-11T00:00:00.000Z');
  assert.deepEqual(Object.keys(manifest.platforms), [...UPDATER_KEYS]);
  const url = (key) => manifest.platforms[key].url;
  assert.match(url('windows-x86_64'), /\/download\/v9\.8\.7\/Duovra-9\.8\.7-windows-x64-setup\.exe$/);
  assert.match(url('darwin-aarch64'), /\/download\/v9\.8\.7\/Duovra-9\.8\.7-macos-universal\.app\.tar\.gz$/);
  assert.equal(url('darwin-x86_64'), url('darwin-aarch64'), 'el mismo archivo universal para Apple Silicon e Intel');
  assert.match(url('linux-x86_64'), /\/download\/v9\.8\.7\/Duovra-9\.8\.7-linux-x64\.AppImage$/);
  for (const key of UPDATER_KEYS) {
    const name = url(key).split('/').at(-1);
    verifyUpdaterSignature({ signature: manifest.platforms[key].signature, file: join(out, name), publicKey: publicKeyBytes(config), version });
  }
  const listed = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').map((l) => l.split('  ')[1]);
  assert.deepEqual(listed, result.published);
  assert.deepEqual(listed, [
    'Duovra-9.8.7-windows-x64-setup.exe', 'Duovra-9.8.7-windows-x64-portable.zip', 'Duovra-9.8.7-windows-x64-setup.exe.sig',
    'Duovra-9.8.7-macos-universal.dmg', 'Duovra-9.8.7-macos-universal.app.tar.gz', 'Duovra-9.8.7-macos-universal.app.tar.gz.sig',
    'Duovra-9.8.7-linux-x64.deb', 'Duovra-9.8.7-linux-x64.AppImage', 'Duovra-9.8.7-linux-x64.AppImage.sig',
    'latest.json',
  ]);
  for (const line of readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8').trim().split('\n')) {
    const [hash, name] = line.split('  ');
    assert.equal(sha256(join(out, name)), hash, name);
  }
  assert.equal(readFileSync(join(out, 'notes.md'), 'utf8'), 'Notas de prueba\n');
});

test('una release incompleta, de otro commit, alterada o con notas distintas no se empaqueta', () => {
  const windows = signed('windows');
  const macos = signed('macos');
  const linux = signed('linux');
  const target = (name) => join(dir, `rechazo-${name}`);
  assert.throws(() => packageRelease([windows, macos], target('incompleta'), { commit, config }), /Windows, macOS y Linux/);
  assert.throws(() => packageRelease([windows, macos, macos], target('repetida'), { commit, config }), /Windows, macOS y Linux/);
  assert.throws(() => packageRelease([windows, macos, linux], target('commit'), { commit: 'b'.repeat(40), config }), /commit autorizado/);
  const otherNotes = signed('linux', { notes: 'Otras notas' });
  assert.throws(() => packageRelease([windows, macos, otherNotes], target('notas'), { commit, config }), /otras notas/);
  const otherVersion = signed('linux', { v: '9.8.8' });
  assert.throws(() => packageRelease([windows, macos, otherVersion], target('version'), { commit, config }), /otra versión/);
  // Un AppImage sustituido tras firmar (y con SHA256SUMS recalculado) no pasa la firma.
  const tampered = signed('linux');
  const files = platformFiles('linux', version);
  writeFileSync(join(tampered, files.updater), 'AppImage alterada');
  writeFileSync(join(tampered, 'SHA256SUMS.txt'), checksums(tampered, [...files.assets, files.updater + '.sig', files.fragment]));
  assert.throws(() => packageRelease([windows, macos, tampered], target('alterada'), { commit, config }), /firma/);
});

test('combineManifests exige exactamente las cuatro claves', () => {
  const entry = (key) => ({ signature: 'x', url: `https://github.com/yagues1/duovra/releases/download/v${version}/${key}` });
  const fragment = (platform, keys) => ({ platform, version, platforms: Object.fromEntries(keys.map((k) => [k, entry(k)])) });
  const all = [fragment('windows', ['windows-x86_64']), fragment('macos', ['darwin-aarch64', 'darwin-x86_64']), fragment('linux', ['linux-x86_64'])];
  assert.doesNotThrow(() => combineManifests({ version, notes: 'n', fragments: all }));
  assert.throws(() => combineManifests({ version, notes: 'n', fragments: all.slice(0, 2) }), /Windows, macOS/);
  assert.throws(() => combineManifests({ version, notes: 'n', fragments: [...all, fragment('linux', ['linux-x86_64'])] }), /repetida/);
  assert.throws(() => combineManifests({ version, notes: 'n', fragments: [fragment('windows', ['windows-x86_64']), fragment('macos', ['darwin-aarch64'])] }), /Windows, macOS/);
});
