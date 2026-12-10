// Firma aislada de una distribución preparada con `--stage` en cualquier plataforma (DUO-SEC-0005).
//
// Se ejecuta en un trabajo separado del que compila: aquí no se instala ni se ejecuta el código de
// la aplicación ni sus dependencias de build, solo la CLI de Tauri bloqueada en package-lock.json
// (`signer sign`). Antes de firmar comprueba que el artefacto es exactamente el que produjo la
// compilación revisada: plataforma, commit de origen, árbol limpio y SHA256SUMS esperado.
//
// Firma solo el archivo del actualizador de esa plataforma (instalador NSIS, `.app.tar.gz` universal o
// AppImage) y escribe su fragmento `latest-<plataforma>.json`; package-release.mjs los une después en
// un único `latest.json`.
//
// Uso: node scripts/release/sign-stage.mjs <windows|macos|linux> <carpeta-stage> <carpeta-destino>
// Entorno: TAURI_SIGNING_PRIVATE_KEY (+ _PASSWORD), DUOVRA_EXPECTED_COMMIT, DUOVRA_EXPECTED_STAGE_SUMS.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLATFORM_IDS, platformFiles } from './platforms.mjs';
import { checksums, publicKeyBytes, sha256, updaterFragment, verifyUpdaterSignature } from './updater-signature.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** Comprueba que `directory` contiene exactamente la distribución preparada de `platform` y la describe. */
export function verifyStage(directory, { platform, commit, stageSums }) {
  assert(PLATFORM_IDS.includes(platform), `Plataforma desconocida: ${platform}`);
  const build = JSON.parse(readFileSync(join(directory, 'build.json'), 'utf8'));
  const { version } = build;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(build.platform, platform, `La distribución preparada no es de ${platform}`);
  assert.equal(build.source?.commit, commit, 'La distribución no procede del commit autorizado');
  assert.equal(build.source?.modified, false, 'La distribución se compiló con cambios sin confirmar');
  const sumsFile = join(directory, 'SHA256SUMS.txt');
  assert.equal(sha256(sumsFile), stageSums, 'SHA256SUMS no coincide con el de la compilación revisada');
  const files = platformFiles(platform, version);
  const expected = [...files.assets, 'notes.md'];
  const listed = readFileSync(sumsFile, 'utf8').trim().split('\n').map((line) => {
    const [hash, name] = line.split('  ');
    assert.equal(sha256(join(directory, name)), hash, `Hash incorrecto: ${name}`);
    return name;
  });
  assert.deepEqual(listed, expected, 'La distribución preparada no contiene exactamente los archivos esperados');
  const present = readdirSync(directory).sort();
  assert.deepEqual(present, [...expected, 'SHA256SUMS.txt', 'build.json'].sort(), 'Archivos inesperados en la distribución');
  return { version, platform, files, notes: readFileSync(join(directory, 'notes.md'), 'utf8').trim() };
}

/** Firma el archivo del actualizador con la CLI de Tauri y escribe la distribución firmada de la plataforma. */
export function signStage(stageDir, outputDir, { platform, commit, stageSums, config, sign }) {
  const stage = verifyStage(stageDir, { platform, commit, stageSums });
  const { files, version } = stage;
  const work = mkdtempSync(join(tmpdir(), 'duovra-sign-'));
  try {
    cpSync(stageDir, work, { recursive: true });
    const updater = join(work, files.updater);
    sign(updater, version);
    const signature = readFileSync(updater + '.sig', 'utf8').trim();
    verifyUpdaterSignature({ signature, file: updater, publicKey: publicKeyBytes(config), version });
    writeFileSync(updater + '.sig', signature + '\n');
    writeFileSync(join(work, files.fragment), updaterFragment({ platform, version, keys: files.keys, signature, assetName: files.updater }));
    const assets = [...files.assets, files.updater + '.sig', files.fragment];
    writeFileSync(join(work, 'SHA256SUMS.txt'), checksums(work, assets));
    assert(!existsSync(outputDir) || readdirSync(outputDir).length === 0, 'La carpeta de destino debe estar vacía');
    mkdirSync(outputDir, { recursive: true });
    cpSync(work, outputDir, { recursive: true });
    return { ...stage, signature, installerName: files.updater };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** `tauri signer sign` de la CLI instalada (sin scripts de instalación) con la clave del entorno. */
export function tauriSigner(file, version) {
  const cli = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  execFileSync(process.execPath, [cli, 'signer', 'sign', '--app-version', version, file], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      SystemRoot: process.env.SystemRoot ?? '', PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? tmpdir(),
      TEMP: tmpdir(), TMP: tmpdir(), TMPDIR: tmpdir(),
      TAURI_SIGNING_PRIVATE_KEY: process.env.TAURI_SIGNING_PRIVATE_KEY ?? '',
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '',
    },
  });
}

/** Línea de órdenes común a sign-stage.mjs y sign-windows.mjs. */
export function signFromCommandLine(platform, stageDir, outputDir) {
  assert(stageDir && outputDir, 'Uso: sign-stage.mjs <windows|macos|linux> <carpeta-stage> <carpeta-destino>');
  assert(process.env.TAURI_SIGNING_PRIVATE_KEY, 'Falta TAURI_SIGNING_PRIVATE_KEY');
  const commit = process.env.DUOVRA_EXPECTED_COMMIT;
  const stageSums = process.env.DUOVRA_EXPECTED_STAGE_SUMS;
  assert.match(commit ?? '', /^[0-9a-f]{40}$/, 'Falta DUOVRA_EXPECTED_COMMIT');
  assert.match(stageSums ?? '', /^[0-9a-f]{64}$/, 'Falta DUOVRA_EXPECTED_STAGE_SUMS');
  const config = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const result = signStage(resolve(stageDir), resolve(outputDir), { platform, commit, stageSums, config, sign: tauriSigner });
  console.log(`Firmado ${result.files.updater} (${platform}, versión ${result.version})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [platform, stageDir, outputDir] = process.argv.slice(2);
  signFromCommandLine(platform, stageDir, outputDir);
}
