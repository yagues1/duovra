// Verificación de integridad y empaquetado de macOS y Linux (1.0.25), sin instalar nada en el sistema.
//
// - macOS: monta el DMG en solo lectura y extrae el `.app.tar.gz`; en ambos, la app debe ser
//   `Duovra.app`, de la versión publicada, universal (arm64 y x86_64) y con firma ad hoc válida.
// - Linux: lee los campos del `.deb` (paquete, versión, arquitectura y binario) y extrae la AppImage
//   (`--appimage-extract`, sin FUSE) para comprobar su binario x86-64.
// En ambos casos, antes, cada archivo listado en SHA256SUMS.txt debe tener su hash.
//
// Uso: node scripts/release/verify-package.mjs <macos|linux> <carpeta>
// La carpeta puede ser la release final, la distribución firmada o la preparada (lee build.json).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, closeSync, readdirSync, rmSync } from 'node:fs';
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

/** `Duovra.app` de la versión dada, universal y con firma (ad hoc) válida. */
export function inspectMacApp(app, version) {
  const plist = join(app, 'Contents', 'Info.plist');
  const read = (key) => run('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist]);
  assert.equal(read('CFBundleShortVersionString'), version, 'Versión de Duovra.app');
  assert.equal(read('CFBundleExecutable'), BINARY);
  const archs = run('/usr/bin/lipo', ['-archs', join(app, 'Contents', 'MacOS', BINARY)]).split(/\s+/).sort();
  assert.deepEqual(archs, ['arm64', 'x86_64'], 'El binario debe ser universal (arm64 y x86_64)');
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
}

function verifyMac(directory, version) {
  const files = platformFiles('macos', version);
  const [dmg, archive] = files.assets.map((name) => join(directory, name));
  const scratch = mkdtempSync(join(tmpdir(), 'duovra-verify-macos-'));
  try {
    const mount = join(scratch, 'dmg');
    run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, dmg]);
    try {
      assert(existsSync(join(mount, 'Duovra.app')), 'El DMG no contiene Duovra.app');
      inspectMacApp(join(mount, 'Duovra.app'), version);
    } finally {
      run('/usr/bin/hdiutil', ['detach', mount, '-force']);
    }
    const extracted = join(scratch, 'tar');
    mkdirSync(extracted);
    run('/usr/bin/tar', ['-xzf', archive, '-C', extracted]);
    assert.deepEqual(readdirSync(extracted), ['Duovra.app'], 'El .app.tar.gz debe contener solo Duovra.app');
    inspectMacApp(join(extracted, 'Duovra.app'), version);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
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
  const { version } = JSON.parse(readFileSync(join(directory, 'build.json'), 'utf8'));
  const listed = verifySums(directory);
  const files = platformFiles(platform, version);
  for (const name of files.assets) assert(listed.includes(name), `SHA256SUMS no cubre ${name}`);
  if (platform === 'macos') verifyMac(directory, version);
  else if (platform === 'linux') {
    const [deb, appImage] = files.assets.map((name) => join(directory, name));
    inspectDeb(deb, version);
    inspectAppImage(appImage);
  } else throw new Error(`Plataforma no admitida: ${platform}`);
  return { version, assets: files.assets };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [platform, directory] = process.argv.slice(2);
  assert(platform && directory, 'Uso: verify-package.mjs <macos|linux> <carpeta>');
  const result = verifyPackage(platform, resolve(directory));
  console.log(`${platform} ${result.version} verificado: ${result.assets.join(', ')}`);
}
