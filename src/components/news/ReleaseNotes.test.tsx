import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { RELEASES, compareVersions, localizedNotes, notesTitle, releaseEntry } from '../../lib/releaseNotes';
import { NewsView, UpdateNotes } from './ReleaseNotes';

/** Notas tal como llegan del canal (`latest.json`), con los dos idiomas del CHANGELOG. */
const RAW = '**Future Name**\n\n### Español\n\n- **Algo nuevo.** Descripción en español.\n\n### English\n\n- **Something new.** English description.';

afterEach(() => setLocale('es'));

describe('fuente única de notas de versión', () => {
  it('incluye 1.0.19 con los dos idiomas y sin mezclar', () => {
    const entry = releaseEntry('1.0.19')!;
    expect(entry).toBeTruthy();
    expect(releaseEntry('v1.0.19')).toBe(entry);
    for (const item of entry.items) {
      expect(item.body.es).not.toBe(item.body.en);
      expect(item.body.es.length).toBeGreaterThan(20);
      expect(item.body.en.length).toBeGreaterThan(20);
    }
    expect(RELEASES.length).toBeGreaterThanOrEqual(9);
  });

  it('ordena las versiones de forma semántica', () => {
    expect(['1.0.9', '1.0.19', '1.0.11'].sort(compareVersions)).toEqual(['1.0.19', '1.0.11', '1.0.9']);
  });

  it('el respaldo de notas no empaquetadas conserva solo el idioma activo', () => {
    expect(localizedNotes(RAW, 'es')).toBe('- **Algo nuevo.** Descripción en español.');
    expect(localizedNotes(RAW, 'en')).toBe('- **Something new.** English description.');
    expect(localizedNotes('- Solo una lista', 'en')).toBe('- Solo una lista');
    expect(localizedNotes('', 'es')).toBe('');
    expect(notesTitle(RAW)).toBe('Future Name');
  });
});

describe('diálogo de actualización', () => {
  it('muestra las novedades estructuradas de la versión en español, sin Markdown crudo', () => {
    const html = renderToStaticMarkup(<UpdateNotes version="1.0.19" raw={RAW} onShowAll={() => undefined} />);
    expect(html).toContain('Duovra 1.0.19');
    expect(html).toContain('Google como tercer proveedor.');
    expect(html).not.toContain('Google as a third provider.');
    expect(html).not.toContain('###');
    expect(html).not.toContain('**');
    expect(html).toContain('Ver todas las novedades');
    // Solo las primeras novedades y el recuento del resto.
    expect(html).toMatch(/\d novedades? más/);
  });

  it('en inglés, solo inglés', () => {
    setLocale('en');
    const html = renderToStaticMarkup(<UpdateNotes version="1.0.19" raw={RAW} />);
    expect(html).toContain('Google as a third provider.');
    expect(html).not.toContain('Google como tercer proveedor.');
    expect(html).not.toContain('Ver todas las novedades');
  });

  it('una versión posterior sin entrada empaquetada usa el bloque del idioma activo', () => {
    setLocale('en');
    const html = renderToStaticMarkup(<UpdateNotes version="9.9.9" raw={RAW} />);
    expect(html).toContain('Future Name');
    expect(html).toContain('English description.');
    expect(html).not.toContain('Descripción en español.');
    expect(html).not.toContain('###');
  });
});

describe('vista Novedades', () => {
  it('lista el historial con la versión instalada marcada, en el idioma activo', () => {
    const html = renderToStaticMarkup(<NewsView installed="1.0.18" />);
    expect(html).toContain('Novedades');
    expect(html.indexOf('Duovra 1.0.19')).toBeLessThan(html.indexOf('Duovra 1.0.18'));
    expect(html).toContain('Instalada');
    expect(html).toContain('Workbench y archivos.');
    expect(html).not.toContain('Workbench and files.');
    setLocale('en');
    const en = renderToStaticMarkup(<NewsView installed="1.0.18" />);
    expect(en).toContain('Workbench and files.');
    expect(en).not.toContain('Workbench y archivos.');
  });
});
