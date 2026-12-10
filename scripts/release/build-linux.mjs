// Empaqueta la distribución de Linux x64 (1.0.25): `.deb` (se actualiza a mano) y AppImage (la única
// forma que se actualiza sola; su firma la añade después sign-stage.mjs).
// Uso: build-linux.mjs --stage | --unsigned
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildPlatform } from './build-unix.mjs';
import { inspectAppImage, inspectDeb } from './verify-package.mjs';

assert(process.platform === 'linux' && process.arch === 'x64', 'Se requiere Linux x64');

buildPlatform({
  platform: 'linux',
  system: 'Linux',
  argv: process.argv,
  tauriArgs: () => ['--bundles', 'deb,appimage'],
  collect: ({ version, target }) => {
    const bundle = join(target, 'release', 'bundle');
    const find = (folder, suffix) => {
      const found = readdirSync(join(bundle, folder)).filter((name) => name.endsWith(suffix));
      assert.equal(found.length, 1, `Se esperaba un único ${suffix} en ${folder}`);
      return join(bundle, folder, found[0]);
    };
    const deb = find('deb', `_${version}_amd64.deb`);
    const appImage = find('appimage', `_${version}_amd64.AppImage`);
    inspectDeb(deb, version);
    inspectAppImage(appImage);
    const base = `Duovra-${version}-linux-x64`;
    return { [`${base}.deb`]: deb, [`${base}.AppImage`]: appImage };
  },
});
