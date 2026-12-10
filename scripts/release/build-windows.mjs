// Empaqueta la distribución de Windows. Solo escribe artefactos locales.
//
// Modos:
// - sin argumentos: build de producción firmada en un paso (uso local con la clave disponible);
// - --stage: build de producción SIN clave de firma, para firmarla después en un trabajo aislado
//   (sign-windows.mjs, DUO-SEC-0005). Misma configuración de producción: solo faltan el .sig y
//   latest.json;
// - --unsigned: build local sin endpoints ni actualizador.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dependencyNotices, windowsCargoPackages } from './dependency-notices.mjs';
import { systemTar } from './system-tar.mjs';
import { REPORT_ENDPOINT, TELEMETRY_ENDPOINT, telemetryEndpointProblem } from './production-endpoints.mjs';
import { automaticMetrics, collectionReady, loadLegalBasis, pendingRequirements, regimeProblems } from './telemetry-regime.mjs';
import { RELEASES, checksums, publicKeyBytes as readPublicKey, releaseNotes, updaterManifest, verifyUpdaterSignature } from './updater-signature.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const unsigned = process.argv[2] === '--unsigned';
const stage = process.argv[2] === '--stage';
assert(process.argv.length === (unsigned || stage ? 3 : 2), 'Uso: build:windows [--unsigned | --stage]');
// Producción: endpoints, régimen de Analytics y actualizador; con firma inmediata o posterior.
const production = !unsigned;
const signNow = production && !stage;
const releases = RELEASES;
const config = readJson('src-tauri/tauri.conf.json');
const lock = readJson('package-lock.json');
const { version, identifier, productName, mainBinaryName } = config;
assert(process.platform === 'win32' && process.arch === 'x64', 'Se requiere Windows x64');
assert.match(version, /^\d+\.\d+\.\d+$/);
for (const value of [readJson('package.json').version, lock.version, lock.packages[''].version]) {
  assert.equal(value, version);
}
const cargoPackage = readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8');
const cargoLock = readFileSync(join(root, 'src-tauri/Cargo.lock'), 'utf8');
assert.equal(/^version = "([^"]+)"\r?$/m.exec(cargoPackage)?.[1], version);
assert.equal(/^name = "duovra"\r?\nversion = "([^"]+)"\r?$/m.exec(cargoLock)?.[1], version);
assert.equal(config.bundle.createUpdaterArtifacts, true);
assert.deepEqual(config.plugins.updater.endpoints, [releases + '/latest/download/latest.json']);
assert.equal(config.plugins.updater.requireSignedVersion, true);
const publicKeyBytes = readPublicKey(config);
if (signNow) assert(process.env.TAURI_SIGNING_PRIVATE_KEY, 'Falta TAURI_SIGNING_PRIVATE_KEY para firmar la distribución');
if (stage) assert(!process.env.TAURI_SIGNING_PRIVATE_KEY, 'La build --stage no debe recibir la clave de firma');
if (production) assert.equal(telemetryEndpointProblem(TELEMETRY_ENDPOINT), null, telemetryEndpointProblem(TELEMETRY_ENDPOINT) ?? '');
// Régimen por métrica (services/analytics/legal-basis.json). Un manifiesto incoherente o una activación
// automática no acreditada bloquea la build firmada. Mientras falte algún requisito general (responsable,
// encargado, política publicada, autorización), la build firmada no incrusta el endpoint: Analytics inerte.
const legalBasis = loadLegalBasis();
if (production) assert.deepEqual(regimeProblems(legalBasis), [], 'Régimen de Analytics no acreditado');
const collecting = production && collectionReady(legalBasis);
if (production && !collecting) console.log('Analytics inerte en esta build: requisitos pendientes ' + pendingRequirements(legalBasis).join(', '));

const run = (file, args, options = {}) => execFileSync(file, args, { cwd: root, ...options });
const git = (...args) => run('git', args, { encoding: 'utf8' }).trim();
const source = { commit: git('rev-parse', 'HEAD'), modified: !!git('status', '--porcelain') };
const target = resolve(root, process.env.CARGO_TARGET_DIR ?? 'src-tauri/target');
mkdirSync(join(root, 'output'), { recursive: true });
const managedStage=process.env.DUOVRA_MANAGED_STAGE;
if(managedStage) {
  assert(unsigned&&resolve(managedStage)===resolve(process.env.TEMP??'')&&dirname(resolve(managedStage))===resolve(root,'output','qa','managed')&&/^preflight-\d{8}-\d{6}-\d{3}-session\.json\.scratch$/.test(resolve(managedStage).split(/[\\/]/).at(-1)),'Scratch de release no acreditado');
}
const work = mkdtempSync(join(managedStage||join(root,'output'), 'release-stage-'));
// DUO-AUD-0044: el directorio de preparación de esta ejecución se retira al terminar, con éxito o
// con error. Solo se conserva para diagnosticar un fallo si se pide con DUOVRA_KEEP_STAGE=1. Nunca
// se tocan directorios de preparación de otras ejecuciones.
process.on('exit', (code) => {
  if (code !== 0 && process.env.DUOVRA_KEEP_STAGE === '1') {
    console.error(`Preparación conservada para diagnóstico: ${work}`);
    return;
  }
  try { rmSync(work, { recursive: true, force: true }); } catch { /* se informa abajo */ }
});
const notices = join(work, 'DEPENDENCY-NOTICES.txt');
const cargoPackages = windowsCargoPackages(root);
writeFileSync(notices, dependencyNotices(root, cargoPackages));
const webview2 = cargoPackages.find((pkg) => pkg.name === 'webview2-com-sys');
assert(webview2, 'No se encontró webview2-com-sys en el grafo de Windows');
const loader = join(work, 'WebView2Loader.dll');
const loaderBytes = readFileSync(join(dirname(webview2.manifest_path), 'x64', 'WebView2Loader.dll'));
// Microsoft WebView2 SDK 1.0.3800.47, cubierto por los avisos de redistribución.
assert.equal(
  createHash('sha256').update(loaderBytes).digest('hex'),
  '86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5',
  'WebView2Loader.dll no coincide con el SDK documentado',
);
writeFileSync(loader, loaderBytes);
const overlay = join(work, 'tauri.notices.json');
const resources = {
  ...config.bundle.resources,
  [relative(join(root, 'src-tauri'), notices)]: 'DEPENDENCY-NOTICES.txt',
  [relative(join(root, 'src-tauri'), loader)]: 'WebView2Loader.dll',
};
writeFileSync(overlay, JSON.stringify({
  bundle: { resources, createUpdaterArtifacts: signNow },
  ...(unsigned && { plugins: { updater: { pubkey: '', endpoints: [] } } }),
}));
const excluded = /^(?:TAURI_SIGNING_.*|TAURI_CONFIG|STUDIO_REPORT_ENDPOINT|STUDIO_TELEMETRY_ENDPOINT|STUDIO_TELEMETRY_AUTOMATIC|STUDIO_QA_TLS_CERT_PEM|RUSTFLAGS|CARGO_ENCODED_RUSTFLAGS)$/i;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !excluded.test(name)));
Object.assign(env, { CARGO_TARGET_DIR: target, DUOVRA_RELEASE_BUILD: '1', VITE_DUOVRA_QA: '0' });
if (production) {
  env.STUDIO_REPORT_ENDPOINT = REPORT_ENDPOINT;
  if (collecting) {
    env.STUDIO_TELEMETRY_ENDPOINT = TELEMETRY_ENDPOINT;
    env.STUDIO_TELEMETRY_AUTOMATIC = automaticMetrics(legalBasis).join(',');
  }
}
if (signNow) {
  env.TAURI_SIGNING_PRIVATE_KEY = process.env.TAURI_SIGNING_PRIVATE_KEY;
  env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '';
}
assert(!env.CARGO_BUILD_TARGET, 'Usa el toolchain nativo x64 sin CARGO_BUILD_TARGET');
run(process.execPath, ['scripts/tauri.mjs', 'build', '--ci', ...(unsigned ? ['--no-sign'] : []), '--bundles', 'nsis', '--config', relative(root, overlay), '--', '--locked'], {
  env, stdio: 'inherit',
});

const release = join(target, 'release');
const executable = join(release, mainBinaryName + '.exe');
for (const file of [executable, loader]) {
  const image = readFileSync(file);
  const pe = image.readUInt32LE(0x3c);
  assert.equal(image.toString('ascii', pe, pe + 4), 'PE\x00\x00');
  assert.equal(image.readUInt16LE(pe + 4), 0x8664, 'El binario debe ser x64');
}

const base = `${productName}-${version}`;
const destination = join(root, 'output', 'distribution', base + (unsigned ? '-unsigned' : stage ? '-stage' : ''));
const directory = join(work, 'packages');
const installerName = base + '-windows-x64-setup.exe';
const portableName = base + '-windows-x64-portable.zip';
mkdirSync(directory, { recursive: true });
const portable = join(work, 'portable');
mkdirSync(portable);
copyFileSync(executable, join(portable, mainBinaryName + '.exe'));
for (const [sourcePath, destination] of Object.entries(resources)) {
  cpSync(resolve(root, 'src-tauri', sourcePath), join(portable, destination), { recursive: true });
}
writeFileSync(join(portable, 'PORTABLE.txt'), [
  `${productName} ${version} for Windows x64`,
  '',
  `Extract the full ZIP and keep WebView2Loader.dll beside ${mainBinaryName}.exe.`,
  'Microsoft Edge WebView2 Evergreen Runtime and at least one signed-in provider CLI',
  'are required for agent use. Nothing needs to run from the source checkout.',
  `Duovra stores its profile in %APPDATA%\\${identifier} and shares it with the installed app.`,
  'Close other editions before switching and back up the profile before upgrading.',
  'Windows may show a SmartScreen warning because the application is unsigned.',
  '',
].join('\n'));

const archive = join(work, portableName);
// tar del sistema por ruta absoluta: en Git Bash el PATH puede dar GNU tar, que no crea ZIP.
run(systemTar(), ['-a', '-cf', archive, '-C', portable, '.'], { stdio: 'inherit' });
const installer = join(release, 'bundle', 'nsis', `${productName}_${version}_x64-setup.exe`);
copyFileSync(installer, join(directory, installerName));
copyFileSync(archive, join(directory, portableName));
const assets = [installerName, portableName];
if (stage) {
  // La firma aislada (sign-windows.mjs) añade el .sig y latest.json con estas mismas notas.
  writeFileSync(join(directory, 'notes.md'), releaseNotes(root, version) + '\n');
  assets.push('notes.md');
}
if (signNow) {
  const signature = readFileSync(installer + '.sig', 'utf8').trim();
  verifyUpdaterSignature({ signature, file: installer, publicKey: publicKeyBytes, version });
  const notes = releaseNotes(root, version);
  writeFileSync(join(directory, 'notes.md'), notes + '\n');
  writeFileSync(join(directory, installerName + '.sig'), signature + '\n');
  writeFileSync(join(directory, 'latest.json'), updaterManifest({ version, notes, signature, installerName }));
  assets.push(installerName + '.sig', 'latest.json');
}
writeFileSync(join(directory, 'SHA256SUMS.txt'), checksums(directory, assets));
writeFileSync(join(directory, 'build.json'), JSON.stringify({ version, identifier, platform: 'windows', source }, null, 2) + '\n');
cpSync(directory, destination, { recursive: true });
console.log(destination);
