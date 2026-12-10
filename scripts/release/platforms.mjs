// Plataformas de la release multiplataforma (1.0.25): qué deja cada build preparada (`--stage`), qué
// archivo firma el actualizador y con qué claves de `latest.json` se anuncia.
//
// - windows: instalador NSIS (también lo usa el actualizador) y ZIP portable.
// - macos: binario universal (Apple Silicon e Intel). El DMG es la descarga manual; el actualizador
//   reemplaza la app con `.app.tar.gz`, el mismo archivo para `darwin-aarch64` y `darwin-x86_64`.
// - linux: `.deb` (actualización manual) y AppImage (la única forma que se actualiza sola).

export const PLATFORM_IDS = Object.freeze(['windows', 'macos', 'linux']);

/** Claves de `latest.json` que debe tener una release completa, en orden. */
export const UPDATER_KEYS = Object.freeze(['windows-x86_64', 'darwin-aarch64', 'darwin-x86_64', 'linux-x86_64']);

const DESCRIPTORS = {
  windows: (version) => {
    const base = `Duovra-${version}-windows-x64`;
    return { base, assets: [`${base}-setup.exe`, `${base}-portable.zip`], updater: `${base}-setup.exe`, keys: ['windows-x86_64'] };
  },
  macos: (version) => {
    const base = `Duovra-${version}-macos-universal`;
    return { base, assets: [`${base}.dmg`, `${base}.app.tar.gz`], updater: `${base}.app.tar.gz`, keys: ['darwin-aarch64', 'darwin-x86_64'] };
  },
  linux: (version) => {
    const base = `Duovra-${version}-linux-x64`;
    return { base, assets: [`${base}.deb`, `${base}.AppImage`], updater: `${base}.AppImage`, keys: ['linux-x86_64'] };
  },
};

/** Archivos publicados, archivo del actualizador y claves de `latest.json` de una plataforma. */
export function platformFiles(platform, version) {
  const describe = DESCRIPTORS[platform];
  if (!describe) throw new Error(`Plataforma desconocida: ${platform}`);
  return { platform, ...describe(version), fragment: `latest-${platform}.json` };
}
