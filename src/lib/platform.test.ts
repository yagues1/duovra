import { afterEach, describe, expect, it } from 'vitest';
import { defaultConfigDir, detectPlatform, modPressed, previewDevTools, setPlatform, withMod } from './platform';
import { checkBinding, comboFromEvent, effectiveBindings, formatCombo, matchesCombo, parseCombo, serializeCombo } from './shortcuts';
import { onlyImageNames } from './attachments';
import { insideRoot } from './chatDrop';
import { foldPath, relativeTo } from './format';
import { relativeFolder } from './activityTimeline';

const press = (k: string, mods: Partial<{ ctrl: boolean; meta: boolean; shift: boolean; alt: boolean }> = {}) => ({
  key: k, code: k.length === 1 && /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : '',
  ctrlKey: !!mods.ctrl, metaKey: !!mods.meta, shiftKey: !!mods.shift, altKey: !!mods.alt,
});

afterEach(() => setPlatform(null));

describe('plataforma (1.0.25)', () => {
  it('se deduce del agente de usuario de cada WebView', () => {
    expect(detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/140.0')).toBe('windows');
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)')).toBe('macos');
    expect(detectPlatform('Mozilla/5.0 (X11; Ubuntu; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)')).toBe('linux');
  });

  it('solo Windows ofrece las herramientas CDP de Live Preview', () => {
    setPlatform('linux');
    expect(previewDevTools()).toBe(false);
    setPlatform('windows');
    expect(previewDevTools()).toBe(true);
  });
});

describe('tecla principal: ⌘ en macOS, Ctrl en Windows y Linux', () => {
  it('macOS usa Cmd, muestra ⌘ y guarda el mismo texto canónico', () => {
    setPlatform('macos');
    const combo = parseCombo('Ctrl+Shift+P')!;
    expect(formatCombo(combo)).toBe('⇧⌘P');
    expect(serializeCombo(combo)).toBe('Ctrl+Shift+P');
    expect(matchesCombo(press('p', { meta: true, shift: true }), combo)).toBe(true);
    expect(matchesCombo(press('p', { ctrl: true, shift: true }), combo)).toBe(false);
    expect(serializeCombo(comboFromEvent(press('k', { meta: true }))!)).toBe('Ctrl+K');
    expect(comboFromEvent(press('k', { ctrl: true }))).toBeNull();
    expect(formatCombo(parseCombo('Alt+M')!)).toBe('⌥M');
    expect(modPressed({ ctrlKey: false, metaKey: true })).toBe(true);
    expect(withMod('Enter')).toBe('⌘Enter');
  });

  it('macOS reserva ⌘Q, ⌘H y ⌘M además de la edición de texto', () => {
    setPlatform('macos');
    const bindings = effectiveBindings({ a: 'Ctrl+J' }, {});
    for (const reserved of ['Ctrl+Q', 'Ctrl+H', 'Ctrl+M', 'Ctrl+C', 'Ctrl+W']) {
      expect(checkBinding('a', parseCombo(reserved)!, bindings)).toEqual({ kind: 'reserved' });
    }
    setPlatform('windows');
    expect(checkBinding('a', parseCombo('Ctrl+M')!, bindings)).toBeNull();
  });

  it('Windows y Linux siguen con Ctrl y no aceptan la tecla Windows/Super', () => {
    for (const platform of ['windows', 'linux'] as const) {
      setPlatform(platform);
      const combo = parseCombo('Ctrl+J')!;
      expect(formatCombo(combo)).toBe('Ctrl+J');
      expect(matchesCombo(press('j', { ctrl: true }), combo)).toBe(true);
      expect(matchesCombo(press('j', { meta: true }), combo)).toBe(false);
      expect(withMod('Enter')).toBe('Ctrl+Enter');
    }
  });

  it('acepta Cmd/⌘ al leer combinaciones escritas a mano', () => {
    expect(serializeCombo(parseCombo('Cmd+Shift+L')!)).toBe('Ctrl+Shift+L');
    expect(serializeCombo(parseCombo('⌘+B')!)).toBe('Ctrl+B');
  });
});

describe('imagen pegada con texto (macOS)', () => {
  it('el nombre o la ruta de la imagen no se pega como texto', () => {
    expect(onlyImageNames('', ['captura.png'])).toBe(true);
    expect(onlyImageNames('Captura de pantalla 2026-12-10.png', ['Captura de pantalla 2026-12-10.png'])).toBe(true);
    expect(onlyImageNames('/Users/ana/Desktop/foto.jpg', ['foto.jpg'])).toBe(true);
    expect(onlyImageNames('file:///Users/ana/a.png', ['image.png'])).toBe(true);
  });

  it('otro texto sí se pega junto a la imagen', () => {
    expect(onlyImageNames('Mira este error en la captura', ['image.png'])).toBe(false);
    expect(onlyImageNames('foto.png\nY este texto', ['foto.png'])).toBe(false);
  });
});

describe('rutas: mayúsculas solo sin distinguir en raíces de Windows', () => {
  it('Windows ignora mayúsculas; macOS y Linux respetan la grafía', () => {
    expect(insideRoot('c:\\proyectos\\app\\a.ts', 'C:\\Proyectos\\App')).toBe('a.ts');
    expect(insideRoot('/home/ana/App/src/a.ts', '/home/ana/App')).toBe('src/a.ts');
    expect(insideRoot('/home/ana/app/src/a.ts', '/home/ana/App')).toBeNull();
    expect(relativeTo('/Users/ana/Proyecto/a.ts', '/Users/ana/proyecto')).toBe('/Users/ana/Proyecto/a.ts');
    expect(relativeTo('C:\\P\\a.ts', 'c:\\p')).toBe('a.ts');
    expect(relativeFolder('/srv/App/lib/', '/srv/app')).toBe('/srv/App/lib/');
    expect(relativeFolder('/srv/app/lib/', '/srv/app')).toBe('lib/');
    expect(foldPath('A', '\\\\srv\\recurso')).toBe('a');
  });
});

describe('carpeta predeterminada de cada CLI', () => {
  it.each([['windows', '%USERPROFILE%\\.codex'], ['macos', '~/.codex'], ['linux', '~/.codex']] as const)('%s', (os, path) => {
    setPlatform(os);
    expect(defaultConfigDir('codex')).toBe(path);
    setPlatform(null);
  });
});
