// Verificación de integridad y empaquetado de Linux (1.0.25), sin instalar nada en el sistema.
//
// Lee los campos del `.deb` (paquete, versión, arquitectura y binario) y extrae la AppImage
// (`--appimage-extract`, sin FUSE) para comprobar su binario x86-64. Antes, cada archivo
// listado en SHA256SUMS.txt debe tener su hash.
//
// Uso: node scripts/release/verify-package.mjs linux <carpeta>
// La carpeta puede ser la release final, la distribución firmada o la preparada (lee build.json).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, openSync, readFileSync, readSync, closeSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platformFiles } from './platforms.mjs';
import { sha256 } from './updater-signature.mjs';

const BINARY = 'duovra';
const run = (file, args, options = {}) => execFileSync(file, args, { encoding: 'utf8', ...options }).trim();

/** Cada archivo listado en SHA256SUMS.txt existe y tiene su hash. Devuelve los nombres listados. */
export function verifySums(directory) {
  return readFileSync(join(directory, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').map((line) => {
    const [hash, name] = line.split('  ');
    assert.equal(sha256(join(directory, name)), hash, `Hash incorrecto: ${name}`);
    return name;
  });
}

/** Cabecera ELF de 64 bits, little-endian, x86-64. */
export function assertElfX64(file) {
  const header = Buffer.alloc(20);
  const fd = openSync(file, 'r');
  try { readSync(fd, header, 0, 20, 0); } finally { closeSync(fd); }
  assert(header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])), `${file} no es ELF`);
  assert.equal(header[4], 2, 'ELF de 64 bits');
  assert.equal(header.readUInt16LE(18), 0x3e, 'ELF x86-64');
}

/** Campos del `.deb` y binario incluido. */
export function inspectDeb(deb, version) {
  const [name, debVersion, arch] = run('dpkg-deb', ['--field', deb, 'Package', 'Version', 'Architecture']).split('\n').map((l) => l.split(': ')[1]);
  assert.equal(name, BINARY, 'Paquete .deb');
  assert.equal(debVersion, version, 'Versión del .deb');
  assert.equal(arch, 'amd64', 'Arquitectura del .deb');
  assert.match(run('dpkg-deb', ['--contents', deb], { maxBuffer: 64 * 1024 * 1024 }), new RegExp(`\\s(?:\\./)?usr/bin/${BINARY}$`, 'm'), 'El .deb no instala /usr/bin/duovra');
}

/** La AppImage se extrae sin FUSE y lleva el binario x86-64. */
export function inspectAppImage(appImage) {
  assertElfX64(appImage);
  const scratch = mkdtempSync(join(tmpdir(), 'duovra-verify-appimage-'));
  try {
    const copy = join(scratch, 'Duovra.AppImage');
    execFileSync('/bin/cp', [appImage, copy]);
    chmodSync(copy, 0o755);
    execFileSync(copy, ['--appimage-extract'], { cwd: scratch, stdio: 'ignore' });
    assertElfX64(join(scratch, 'squashfs-root', 'usr', 'bin', BINARY));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function verifyPackage(platform, directory) {
  // El paquete de Windows se prueba instalándolo (trabajo `verify` de release.yml), no aquí.
  assert.equal(platform, 'linux', `Plataforma no admitida: ${platform}`);
  const { version } = JSON.parse(readFileSync(join(directory, 'build.json'), 'utf8'));
  const listed = verifySums(directory);
  const files = platformFiles(platform, version);
  for (const name of files.assets) assert(listed.includes(name), `SHA256SUMS no cubre ${name}`);
  const [deb, appImage] = files.assets.map((name) => join(directory, name));
  inspectDeb(deb, version);
  inspectAppImage(appImage);
  return { version, assets: files.assets };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [platform, directory] = process.argv.slice(2);
  assert(platform && directory, 'Uso: verify-package.mjs linux <carpeta>');
  const result = verifyPackage(platform, resolve(directory));
  console.log(`${platform} ${result.version} verificado: ${result.assets.join(', ')}`);
}
