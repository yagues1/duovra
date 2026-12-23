// Contratos de la cadena de suministro (Duovra 1.0.15): DUO-SEC-0005, 0009 y 0010.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const workflowsDir = join(root, '.github', 'workflows');
const workflows = readdirSync(workflowsDir).filter((f) => /\.ya?ml$/.test(f))
  .map((name) => ({ name, text: readFileSync(join(workflowsDir, name), 'utf8').replace(/\r\n/g, '\n') }));

/** Pasos de un trabajo (texto desde `<job>:` hasta el siguiente trabajo de primer nivel). */
function job(text, name) {
  const start = text.indexOf(`\n  ${name}:\n`);
  assert(start >= 0, `Falta el trabajo ${name}`);
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test('DUO-SEC-0009: toda acción está fijada por SHA completo', () => {
  for (const { name, text } of workflows) {
    const uses = [...text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)].map((m) => m[1]);
    assert(uses.length > 0, name);
    for (const ref of uses) {
      assert.match(ref, /^[\w.-]+\/[\w.-]+(?:\/[\w./-]+)?@[0-9a-f]{40}$/, `${name}: ${ref} no está fijada por SHA`);
    }
    // Al fijar rust-toolchain por SHA, la versión ya no sale de la referencia: debe declararse.
    for (const m of text.matchAll(/uses: dtolnay\/rust-toolchain@\S+.*\n(\s+)with:\n\s+toolchain: (\S+)/g)) {
      assert.equal(m[2], 'stable', name);
    }
    assert.equal((text.match(/dtolnay\/rust-toolchain@/g) ?? []).length, (text.match(/toolchain: stable/g) ?? []).length, `${name}: toolchain explícito`);
  }
});

test('DUO-SEC-0009: los checkouts no conservan credenciales', () => {
  for (const { name, text } of workflows) {
    const checkouts = text.split(/\n\s*- /).filter((step) => /uses: actions\/checkout@/.test(step));
    for (const step of checkouts) assert.match(step, /persist-credentials: false/, name);
  }
});

/** Nombres de los trabajos de primer nivel de un workflow. */
const jobNames = (text) => [...text.slice(text.indexOf('\njobs:\n')).matchAll(/\n {2}([a-z][\w-]*):\n/g)].map((m) => m[1]);

const PLATFORMS = {
  windows: { build: /npm run build:windows -- --stage/, sign: /node scripts\/release\/sign-windows\.mjs stage signed/ },
  linux: { build: /npm run build:linux -- --stage/, sign: /node scripts\/release\/sign-stage\.mjs linux stage signed/ },
};

test('DUO-SEC-0005: release multiplataforma con compilación y firma separadas', () => {
  const release = workflows.find((w) => w.name === 'release.yml').text;
  assert.deepEqual(jobNames(release), [
    'build-windows', 'build-linux', 'sign-windows', 'sign-linux',
    'package-release', 'verify', 'verify-linux',
  ]);
  assert.match(job(release, 'build-linux'), /runs-on: ubuntu-22\.04\n/);
  assert.match(job(release, 'build-windows'), /runs-on: windows-2025\n/);
  for (const [platform, commands] of Object.entries(PLATFORMS)) {
    const build = job(release, `build-${platform}`);
    const sign = job(release, `sign-${platform}`);
    assert.doesNotMatch(build, /secrets\./, `build-${platform} no ve secretos`);
    assert.doesNotMatch(build, /environment:/, `build-${platform} no entra en el entorno release`);
    assert.match(build, /if: github\.ref_name == github\.event\.repository\.default_branch/, `build-${platform} solo desde main`);
    assert.match(build, commands.build);
    assert.match(build, /stage-sums: \$\{\{ steps\.stage\.outputs\.sums \}\}/);
    assert.match(sign, /environment: release/);
    assert.match(sign, new RegExp(`needs: build-${platform}\\n`));
    assert.doesNotMatch(sign, /cargo |npm run|npm test|rust-cache|cache: npm|rustup/, `sign-${platform} no compila ni usa cachés`);
    assert.match(sign, /npm ci --ignore-scripts/);
    assert.match(sign, new RegExp(`DUOVRA_EXPECTED_STAGE_SUMS: \\$\\{\\{ needs\\.build-${platform}\\.outputs\\.stage-sums \\}\\}`));
    assert.match(sign, /DUOVRA_EXPECTED_COMMIT: \$\{\{ github\.sha \}\}/);
    assert.match(sign, new RegExp(`name: Duovra-\\$\\{\\{ inputs\\.version \\}\\}-${platform}-stage\\n`), `sign-${platform} firma la build de su plataforma`);
    // Los secretos solo aparecen en el paso de firma.
    const secretSteps = sign.split(/\n\s{6}- /).filter((step) => /secrets\./.test(step));
    assert.equal(secretSteps.length, 1, `sign-${platform}: un único paso con secretos`);
    assert.match(secretSteps[0], commands.sign);
  }
  // Solo los trabajos de firma entran en el entorno `release` o ven secretos.
  for (const name of jobNames(release).filter((n) => !n.startsWith('sign-'))) {
    const text = job(release, name);
    assert.doesNotMatch(text, /secrets\.|environment:|TAURI_SIGNING/, `${name} no usa secretos`);
  }
  const pack = job(release, 'package-release');
  assert.match(pack, /needs: \[sign-windows, sign-linux\]/);
  assert.match(pack, /node scripts\/release\/package-release\.mjs "output\/distribution\/Duovra-\$RELEASE_VERSION" signed\/windows signed\/linux/);
  assert.match(pack, /DUOVRA_EXPECTED_COMMIT: \$\{\{ github\.sha \}\}/);
  for (const platform of Object.keys(PLATFORMS)) assert.match(pack, new RegExp(`name: Duovra-\\$\\{\\{ inputs\\.version \\}\\}-${platform}-signed\\n`));
  assert.match(job(release, 'verify'), /needs: package-release\n[\s\S]*runs-on: windows-2025/);
  assert.match(job(release, 'verify-linux'), /runs-on: ubuntu-22\.04[\s\S]*verify-package\.mjs linux official/);
  for (const { name, text } of workflows.filter((w) => w.name !== 'release.yml')) {
    assert.doesNotMatch(text, /TAURI_SIGNING|secrets\./, `${name} no usa secretos`);
    assert.doesNotMatch(text, /environment: release/, `${name} no entra en el entorno release`);
  }
});

test('1.0.38: la CI y la release son solo de Windows y Linux', () => {
  const ci = workflows.find((w) => w.name === 'ci.yml').text;
  assert.deepEqual(jobNames(ci), ['frontend', 'windows', 'linux']);
  for (const { name, text } of workflows) {
    assert.doesNotMatch(text, /runs-on: macos|apple-darwin|build:macos|-macos-|signed\/macos|verify-package\.mjs macos/, `${name} no usa macOS`);
  }
});

test('DUO-SEC-0010: url fuera del rango afectado por RUSTSEC-2026-0592', () => {
  const lock = readFileSync(join(root, 'src-tauri', 'Cargo.lock'), 'utf8').replace(/\r\n/g, '\n');
  const versions = [...lock.matchAll(/\[\[package\]\]\nname = "url"\nversion = "(\d+)\.(\d+)\.(\d+)"/g)].map((m) => m.slice(1).map(Number));
  assert(versions.length > 0, 'url no aparece en Cargo.lock');
  for (const [major, minor, patch] of versions) {
    assert(major > 2 || (major === 2 && (minor > 5 || (minor === 5 && patch >= 9))), `url ${major}.${minor}.${patch} < 2.5.9`);
  }
});
