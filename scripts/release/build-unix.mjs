// Base común de build-macos.mjs y build-linux.mjs (1.0.25). Solo escribe artefactos locales.
//
// Modos (sin firma local en un paso: la firma del actualizador es siempre un trabajo aparte):
// - --stage: build de producción SIN clave de firma (endpoints, régimen de Analytics y actualizador con
//   la clave pública integrada) para firmarla después en un trabajo aislado (sign-stage.mjs,
//   DUO-SEC-0005). Deja los paquetes, `notes.md`, `SHA256SUMS.txt` y `build.json`.
// - --unsigned: build local o de CI sin endpoints ni actualizador.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dependencyNotices, hostCargoPackages } from './dependency-notices.mjs';
import { platformFiles } from './platforms.mjs';
import { REPORT_ENDPOINT, TELEMETRY_ENDPOINT, telemetryEndpointProblem } from './production-endpoints.mjs';
import { automaticMetrics, collectionReady, loadLegalBasis, pendingRequirements, regimeProblems } from './telemetry-regime.mjs';
import { RELEASES, checksums, publicKeyBytes, releaseNotes } from './updater-signature.mjs';

export const root = fileURLToPath(new URL('../..', import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

/**
 * Comprueba la coherencia de versión y configuración, compila con la CLI de Tauri y devuelve lo
 * necesario para que cada plataforma recoja sus paquetes. `build(ctx)` recibe el contexto y devuelve
 * `{ [nombre publicado]: ruta del archivo generado }` en el orden de `platformFiles(...).assets`.
 */
export function buildPlatform({ platform, system, argv, tauriArgs, collect }) {
  const mode = argv[2];
  assert(argv.length === 3 && (mode === '--stage' || mode === '--unsigned'), `Uso: build-${platform}.mjs --stage | --unsigned`);
  const stage = mode === '--stage';
  const config = readJson('src-tauri/tauri.conf.json');
  const lock = readJson('package-lock.json');
  const { version, identifier } = config;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  for (const value of [readJson('package.json').version, lock.version, lock.packages[''].version]) assert.equal(value, version);
  const cargoPackage = readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8');
  const cargoLock = readFileSync(join(root, 'src-tauri/Cargo.lock'), 'utf8');
  assert.equal(/^version = "([^"]+)"\r?$/m.exec(cargoPackage)?.[1], version);
  assert.equal(/^name = "duovra"\r?\nversion = "([^"]+)"\r?$/m.exec(cargoLock)?.[1], version);
  assert.equal(config.bundle.createUpdaterArtifacts, true);
  assert.deepEqual(config.plugins.updater.endpoints, [RELEASES + '/latest/download/latest.json']);
  assert.equal(config.plugins.updater.requireSignedVersion, true);
  publicKeyBytes(config);
  if (stage) {
    assert(!process.env.TAURI_SIGNING_PRIVATE_KEY, 'La build --stage no debe recibir la clave de firma');
    assert.equal(telemetryEndpointProblem(TELEMETRY_ENDPOINT), null, telemetryEndpointProblem(TELEMETRY_ENDPOINT) ?? '');
  }
  // Régimen por métrica (services/analytics/legal-basis.json), igual que en build-windows.mjs.
  const legalBasis = loadLegalBasis();
  if (stage) assert.deepEqual(regimeProblems(legalBasis), [], 'Régimen de Analytics no acreditado');
  const collecting = stage && collectionReady(legalBasis);
  if (stage && !collecting) console.log('Analytics inerte en esta build: requisitos pendientes ' + pendingRequirements(legalBasis).join(', '));

  const run = (file, args, options = {}) => execFileSync(file, args, { cwd: root, ...options });
  const git = (...args) => run('git', args, { encoding: 'utf8' }).trim();
  const source = { commit: git('rev-parse', 'HEAD'), modified: !!git('status', '--porcelain') };
  const target = resolve(root, process.env.CARGO_TARGET_DIR ?? 'src-tauri/target');
  mkdirSync(join(root, 'output'), { recursive: true });
  const work = mkdtempSync(join(root, 'output', `release-stage-${platform}-`));
  process.on('exit', (code) => {
    if (code !== 0 && process.env.DUOVRA_KEEP_STAGE === '1') return console.error(`Preparación conservada para diagnóstico: ${work}`);
    try { rmSync(work, { recursive: true, force: true }); } catch { /* sin efecto en el resultado */ }
  });
  const notices = join(work, 'DEPENDENCY-NOTICES.txt');
  writeFileSync(notices, dependencyNotices(root, hostCargoPackages(root), system));
  const overlay = join(work, 'tauri.release.json');
  // Sin artefactos del actualizador en la build: no hay clave aquí. La firma aislada firma después el
  // archivo del actualizador (`.app.tar.gz` o AppImage) con `tauri signer sign`.
  writeFileSync(overlay, JSON.stringify({
    bundle: { resources: { ...config.bundle.resources, [relative(join(root, 'src-tauri'), notices)]: 'DEPENDENCY-NOTICES.txt' }, createUpdaterArtifacts: false },
    ...(!stage && { plugins: { updater: { pubkey: '', endpoints: [] } } }),
  }));
  const excluded = /^(?:TAURI_SIGNING_.*|TAURI_CONFIG|STUDIO_REPORT_ENDPOINT|STUDIO_TELEMETRY_ENDPOINT|STUDIO_TELEMETRY_AUTOMATIC|STUDIO_QA_TLS_CERT_PEM|RUSTFLAGS|CARGO_ENCODED_RUSTFLAGS)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !excluded.test(name)));
  Object.assign(env, { CARGO_TARGET_DIR: target, DUOVRA_RELEASE_BUILD: '1', VITE_DUOVRA_QA: '0' });
  if (stage) {
    env.STUDIO_REPORT_ENDPOINT = REPORT_ENDPOINT;
    if (collecting) {
      env.STUDIO_TELEMETRY_ENDPOINT = TELEMETRY_ENDPOINT;
      env.STUDIO_TELEMETRY_AUTOMATIC = automaticMetrics(legalBasis).join(',');
    }
  }
  run(process.execPath, ['scripts/tauri.mjs', 'build', '--ci', ...tauriArgs(stage), '--config', relative(root, overlay), '--', '--locked'], { env, stdio: 'inherit' });

  const files = platformFiles(platform, version);
  const produced = collect({ config, version, target, work, run });
  assert.deepEqual(Object.keys(produced), files.assets, 'Paquetes generados inesperados');
  const directory = join(work, 'packages');
  mkdirSync(directory);
  for (const [name, path] of Object.entries(produced)) cpSync(path, join(directory, name));
  const assets = [...files.assets];
  if (stage) {
    writeFileSync(join(directory, 'notes.md'), releaseNotes(root, version) + '\n');
    assets.push('notes.md');
  }
  writeFileSync(join(directory, 'SHA256SUMS.txt'), checksums(directory, assets));
  writeFileSync(join(directory, 'build.json'), JSON.stringify({ version, identifier, platform, source }, null, 2) + '\n');
  const destination = join(root, 'output', 'distribution', `Duovra-${version}-${platform}-${stage ? 'stage' : 'unsigned'}`);
  rmSync(destination, { recursive: true, force: true });
  cpSync(directory, destination, { recursive: true });
  console.log(destination);
  return destination;
}
