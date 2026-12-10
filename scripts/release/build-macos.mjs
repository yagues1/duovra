// Empaqueta la distribución de macOS (1.0.25): binario universal (Apple Silicon e Intel) con firma
// ad hoc (`signingIdentity: "-"` en tauri.macos.conf.json; sin certificado de Apple ni notarización).
//
// Genera `Duovra.app`, el DMG de descarga y `Duovra.app` comprimida en `.app.tar.gz`, el archivo que
// usa el actualizador (lo firma después sign-stage.mjs). Uso: build-macos.mjs --stage | --unsigned
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildPlatform } from './build-unix.mjs';
import { inspectMacApp } from './verify-package.mjs';

assert(process.platform === 'darwin', 'Se requiere macOS');

buildPlatform({
  platform: 'macos',
  system: 'macOS',
  argv: process.argv,
  // Sin `--no-sign`: la firma ad hoc es necesaria para que macOS abra la app en Apple Silicon.
  tauriArgs: () => ['--target', 'universal-apple-darwin', '--bundles', 'app,dmg'],
  collect: ({ version, target, work, run }) => {
    const bundle = join(target, 'universal-apple-darwin', 'release', 'bundle');
    const app = join(bundle, 'macos', 'Duovra.app');
    inspectMacApp(app, version);
    const dmgs = readdirSync(join(bundle, 'dmg')).filter((name) => name.endsWith(`_${version}_universal.dmg`));
    assert.equal(dmgs.length, 1, 'Se esperaba un único DMG universal');
    const archive = join(work, 'Duovra.app.tar.gz');
    // Como el actualizador de Tauri: `Duovra.app` en la raíz del archivo, sin metadatos `._*`.
    run('/usr/bin/tar', ['-czf', archive, '-C', join(bundle, 'macos'), 'Duovra.app'], { stdio: 'inherit', env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const base = `Duovra-${version}-macos-universal`;
    return { [`${base}.dmg`]: join(bundle, 'dmg', dmgs[0]), [`${base}.app.tar.gz`]: archive };
  },
});
