// Release multiplataforma (1.0.25): une las distribuciones firmadas de Windows, macOS y Linux.
//
// No firma ni usa secretos. Antes de unir comprueba, para cada plataforma, que la distribución firmada
// procede del commit autorizado, que su SHA256SUMS cubre exactamente lo esperado y que la firma de su
// fragmento verifica el archivo del actualizador con la clave pública integrada y la versión. Después
// escribe un único `latest.json` (windows-x86_64, darwin-aarch64, darwin-x86_64 y linux-x86_64),
// `SHA256SUMS.txt` de todo lo publicado y `notes.md` (las mismas notas en las tres plataformas).
//
// Uso: node scripts/release/package-release.mjs <destino> <firmada-windows> <firmada-macos> <firmada-linux>
// Entorno: DUOVRA_EXPECTED_COMMIT.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLATFORM_IDS, platformFiles } from './platforms.mjs';
import { checksums, combineManifests, downloadUrl, publicKeyBytes, sha256, verifyUpdaterSignature } from './updater-signature.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** Valida una distribución firmada por sign-stage.mjs y devuelve su descripción. */
export function readSigned(directory, { commit, publicKey }) {
  const build = JSON.parse(readFileSync(join(directory, 'build.json'), 'utf8'));
  const { platform, version } = build;
  assert(PLATFORM_IDS.includes(platform), `Plataforma desconocida en ${directory}`);
  assert.equal(build.source?.commit, commit, `${platform}: la distribución no procede del commit autorizado`);
  assert.equal(build.source?.modified, false, `${platform}: compilada con cambios sin confirmar`);
  const files = platformFiles(platform, version);
  const expected = [...files.assets, files.updater + '.sig', files.fragment];
  const listed = readFileSync(join(directory, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').map((line) => {
    const [hash, name] = line.split('  ');
    assert.equal(sha256(join(directory, name)), hash, `${platform}: hash incorrecto de ${name}`);
    return name;
  });
  assert.deepEqual(listed, expected, `${platform}: la distribución firmada no contiene exactamente los archivos esperados`);
  const fragment = JSON.parse(readFileSync(join(directory, files.fragment), 'utf8'));
  assert.equal(fragment.platform, platform);
  assert.equal(fragment.version, version);
  assert.deepEqual(Object.keys(fragment.platforms).sort(), [...files.keys].sort(), `${platform}: claves del actualizador inesperadas`);
  const signature = readFileSync(join(directory, files.updater + '.sig'), 'utf8').trim();
  for (const [key, entry] of Object.entries(fragment.platforms)) {
    assert.equal(entry.signature, signature, `${key}: la firma del fragmento no es la del .sig`);
    assert.equal(entry.url, downloadUrl(version, files.updater), `${key}: URL inesperada`);
  }
  verifyUpdaterSignature({ signature, file: join(directory, files.updater), publicKey, version });
  const notes = readFileSync(join(directory, 'notes.md'), 'utf8').trim();
  return { platform, version, files, fragment, notes, directory };
}

/** Escribe la release completa en `outputDir` (vacía) a partir de las tres distribuciones firmadas. */
export function packageRelease(inputs, outputDir, { commit, config, date = new Date() }) {
  const publicKey = publicKeyBytes(config);
  const signed = inputs.map((directory) => readSigned(directory, { commit, publicKey }));
  assert.deepEqual(signed.map((s) => s.platform).sort(), [...PLATFORM_IDS].sort(), 'Se necesita exactamente una distribución de Windows, macOS y Linux');
  const ordered = PLATFORM_IDS.map((id) => signed.find((s) => s.platform === id));
  const [{ version, notes }] = ordered;
  for (const s of ordered) {
    assert.equal(s.version, version, `${s.platform} es de otra versión`);
    assert.equal(s.notes, notes, `${s.platform} tiene otras notas de versión`);
  }
  assert(!existsSync(outputDir) || readdirSync(outputDir).length === 0, 'La carpeta de destino debe estar vacía');
  mkdirSync(outputDir, { recursive: true });
  const published = [];
  for (const s of ordered) {
    for (const name of [...s.files.assets, s.files.updater + '.sig']) {
      copyFileSync(join(s.directory, name), join(outputDir, name));
      published.push(name);
    }
  }
  writeFileSync(join(outputDir, 'latest.json'), combineManifests({ version, notes, fragments: ordered.map((s) => s.fragment), date }));
  published.push('latest.json');
  writeFileSync(join(outputDir, 'SHA256SUMS.txt'), checksums(outputDir, published));
  writeFileSync(join(outputDir, 'notes.md'), notes + '\n');
  writeFileSync(join(outputDir, 'build.json'), JSON.stringify({ version, source: { commit, modified: false }, platforms: PLATFORM_IDS }, null, 2) + '\n');
  return { version, published };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [outputDir, ...inputs] = process.argv.slice(2);
  assert(outputDir && inputs.length === PLATFORM_IDS.length, 'Uso: package-release.mjs <destino> <firmada-windows> <firmada-macos> <firmada-linux>');
  const commit = process.env.DUOVRA_EXPECTED_COMMIT;
  assert.match(commit ?? '', /^[0-9a-f]{40}$/, 'Falta DUOVRA_EXPECTED_COMMIT');
  const config = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const result = packageRelease(inputs.map((dir) => resolve(dir)), resolve(outputDir), { commit, config });
  console.log(`Release ${result.version}: ${result.published.join(', ')}`);
}
