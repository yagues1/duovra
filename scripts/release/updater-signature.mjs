// Firma del actualizador de Tauri (minisign Ed25519 con prehash BLAKE2b) y manifiesto latest.json.
// Compartido por build-windows.mjs (firma local en un paso), sign-stage.mjs (firma aislada en CI, un
// fragmento por plataforma) y package-release.mjs (un único latest.json con todas las plataformas).
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UPDATER_KEYS } from './platforms.mjs';

export const RELEASES = 'https://github.com/yagues1/duovra/releases';

/** Bytes de la clave pública minisign integrada en tauri.conf.json (42 bytes: algoritmo, id y clave). */
export function publicKeyBytes(config) {
  const publicKey = Buffer.from(config.plugins.updater.pubkey, 'base64').toString('utf8');
  const bytes = Buffer.from(publicKey.trim().split(/\r?\n/).at(-1), 'base64');
  assert(publicKey.startsWith('untrusted comment: ') && bytes.length === 42, 'Falta la clave pública de Tauri');
  return bytes;
}

/**
 * Comprueba que `signature` (contenido del .sig de Tauri, en base64) firma `file` con la clave pública
 * dada y que su comentario de confianza, también firmado, declara `version`.
 */
export function verifyUpdaterSignature({ signature, file, publicKey, version }) {
  const signatureText = Buffer.from(signature, 'base64').toString('utf8');
  const [, encodedSignature, trustedComment, encodedCommentSignature] = signatureText.trim().split(/\r?\n/);
  const signatureBytes = Buffer.from(encodedSignature ?? '', 'base64');
  const commentPrefix = 'trusted comment: ';
  assert(signatureBytes.length === 74 && signatureBytes.toString('ascii', 0, 2) === 'ED'
    && signatureBytes.subarray(2, 10).equals(publicKey.subarray(2, 10)),
    'La firma no corresponde a la clave pública integrada');
  assert(trustedComment?.startsWith(commentPrefix) && trustedComment.split(/\s/).includes(`version:${version}`),
    'La firma debe incluir la versión de esta release');
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey.subarray(10).toString('base64url') }, format: 'jwk' });
  const hash = createHash('blake2b512').update(readFileSync(file)).digest();
  const messageSignature = signatureBytes.subarray(10);
  const signedComment = Buffer.concat([messageSignature, Buffer.from(trustedComment.slice(commentPrefix.length))]);
  assert(verify(null, hash, key, messageSignature) &&
    verify(null, signedComment, key, Buffer.from(encodedCommentSignature ?? '', 'base64')),
    'La firma de Tauri y su versión deben ser verificables con la clave pública integrada');
}

/** Notas de la versión tomadas de CHANGELOG.md. */
export function releaseNotes(root, version) {
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
  const notes = changelog.split(`\n## ${version}\n`)[1]?.split(/^## /m)[0].trim();
  assert(notes, 'Faltan las notas de esta versión en CHANGELOG.md');
  return notes;
}

export const downloadUrl = (version, name) => `${RELEASES}/download/v${version}/${name}`;

/** Manifiesto de una sola plataforma (Windows), para la build firmada local en un paso. */
export function updaterManifest({ version, notes, signature, installerName, date = new Date() }) {
  return JSON.stringify({
    version,
    notes,
    pub_date: date.toISOString(),
    platforms: { 'windows-x86_64': { signature, url: downloadUrl(version, installerName) } },
  }, null, 2) + '\n';
}

export function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

export function checksums(directory, names) {
  return names.map((name) => `${sha256(join(directory, name))}  ${name}`).join('\n') + '\n';
}

/**
 * Fragmento firmado de una plataforma (`latest-<plataforma>.json`): la misma firma y URL para cada clave
 * (macOS universal publica un único `.app.tar.gz` para `darwin-aarch64` y `darwin-x86_64`).
 */
export function updaterFragment({ platform, version, keys, signature, assetName }) {
  assert(keys.length > 0 && keys.every((key) => UPDATER_KEYS.includes(key)), `Claves de actualizador no válidas: ${keys}`);
  const entry = { signature, url: downloadUrl(version, assetName) };
  return JSON.stringify({ platform, version, platforms: Object.fromEntries(keys.map((key) => [key, entry])) }, null, 2) + '\n';
}

/**
 * Une los fragmentos en el `latest.json` de la release. Exige la misma versión en todos, ninguna clave
 * repetida y exactamente las claves de `UPDATER_KEYS`: una release parcial no se anuncia.
 */
export function combineManifests({ version, notes, fragments, date = new Date() }) {
  const platforms = {};
  for (const fragment of fragments) {
    assert.equal(fragment.version, version, `El fragmento de ${fragment.platform} es de otra versión`);
    for (const [key, entry] of Object.entries(fragment.platforms ?? {})) {
      assert(!(key in platforms), `Clave repetida en latest.json: ${key}`);
      assert(typeof entry?.signature === 'string' && entry.signature && entry.url?.startsWith(`${RELEASES}/download/v${version}/`),
        `Entrada incompleta para ${key}`);
      platforms[key] = { signature: entry.signature, url: entry.url };
    }
  }
  assert.deepEqual(Object.keys(platforms).sort(), [...UPDATER_KEYS].sort(), 'latest.json debe incluir Windows, macOS (Apple Silicon e Intel) y Linux');
  const ordered = Object.fromEntries(UPDATER_KEYS.map((key) => [key, platforms[key]]));
  return JSON.stringify({ version, notes, pub_date: date.toISOString(), platforms: ordered }, null, 2) + '\n';
}
