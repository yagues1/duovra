// Fuente única de notas de versión (1.0.19): el JSON genera CHANGELOG.md sin pérdidas.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHANGELOG, changelogSections, load, parseSection, renderChangelog, renderSection, validate } from './release-notes.mjs';

test('CHANGELOG.md está sincronizado con src/content/release-notes.json', () => {
  const markdown = readFileSync(CHANGELOG, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(renderChangelog(markdown, load()), markdown);
});

test('cada versión bilingüe tiene los dos idiomas y la versión del paquete tiene entrada', () => {
  const data = load();
  assert.deepEqual(validate(data), []);
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  // La versión en desarrollo (siguiente parche) o la publicada deben estar documentadas.
  const candidates = [pkg.version, `${major}.${minor}.${patch + 1}`];
  assert.ok(data.releases.some((entry) => candidates.includes(entry.version)));
});

test('parseo y render de ida y vuelta, con lema y elementos sin título', () => {
  const body = '\n**Lema**\n\n### Español\n\nIntro ES.\n\n- **Uno.** Cuerpo `a`.\n- Sin título.\n\n### English\n\nIntro EN.\n\n- **One.** Body `a`.\n- Untitled.\n\n';
  const entry = parseSection('9.9.9', body);
  assert.deepEqual(entry.intro, { es: 'Intro ES.', en: 'Intro EN.' });
  assert.deepEqual(entry.items[0].title, { es: 'Uno.', en: 'One.' });
  assert.equal(entry.items[1].title, undefined);
  assert.equal(renderSection(entry), body);
});

test('rechaza mezclar idiomas o dejar uno vacío', () => {
  assert.equal(parseSection('1.0.0', '\n**X**\n\n### Español\n\n- **A.** a\n\n### English\n\n- **A.** a\n- **B.** b\n'), null);
  const errors = validate({ releases: [{ version: '1.2.3', title: { es: 'T', en: 'T' }, items: [{ body: { es: 'hola', en: '' } }] }] });
  assert.match(errors.join('\n'), /falta un idioma/);
});

test('una versión nueva del JSON se añade arriba sin tocar las antiguas', () => {
  const md = '# Changelog\n\nIntro.\n\n## 0.1.0\n\nTexto antiguo.\n';
  const data = { releases: [{ version: '0.2.0', title: { es: 'N', en: 'N' }, items: [{ body: { es: 'es', en: 'en' } }] }] };
  const out = renderChangelog(md, data);
  assert.ok(out.indexOf('## 0.2.0') < out.indexOf('## 0.1.0'));
  assert.ok(out.endsWith('## 0.1.0\n\nTexto antiguo.\n'));
  assert.equal(changelogSections(out).sections.length, 2);
});
