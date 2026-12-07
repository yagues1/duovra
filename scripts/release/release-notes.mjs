// Notas de versión de Duovra (1.0.19): fuente única bilingüe en `src/content/release-notes.json`.
//
// `CHANGELOG.md` se genera a partir del JSON para las versiones bilingües; las entradas antiguas que
// solo existen en un idioma se conservan tal cual. Uso:
//   node scripts/release/release-notes.mjs check   → falla si CHANGELOG.md no coincide con el JSON
//   node scripts/release/release-notes.mjs write   → reescribe esas secciones de CHANGELOG.md
//   node scripts/release/release-notes.mjs import  → crea el JSON desde CHANGELOG.md (migración inicial)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const SOURCE = join(ROOT, 'src', 'content', 'release-notes.json');
export const CHANGELOG = join(ROOT, 'CHANGELOG.md');

const ITEM = /^- \*\*(.+?)\*\* ([\s\S]*)$/;

/** Secciones `## x.y.z` de CHANGELOG.md, en orden, con su texto completo (sin el encabezado). */
export function changelogSections(markdown) {
  const text = markdown.replace(/\r\n/g, '\n');
  const parts = text.split(/^## /m);
  const head = parts.shift();
  return { head, sections: parts.map((part) => {
    const newline = part.indexOf('\n');
    return { version: part.slice(0, newline).trim(), body: part.slice(newline + 1) };
  }) };
}

function bullets(block) {
  const out = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('- ')) out.push(line);
    else if (out.length && line.trim()) out[out.length - 1] += '\n' + line;
  }
  return out;
}

/** Texto anterior a la lista (lema o párrafo introductorio), tal cual. */
const intro = (block) => block.slice(0, Math.max(0, block.search(/^- /m))).trim();

const parseItem = (line) => {
  const m = ITEM.exec(line);
  return m ? { title: m[1], body: m[2] } : { title: null, body: line.slice(2) };
};

/** Entrada bilingüe a partir de una sección con `### Español` y `### English`; `null` si no lo es. */
export function parseSection(version, body) {
  const m = /^\s*\*\*(.+?)\*\*\s*\n+### Español\n+([\s\S]*?)\n### English\n+([\s\S]*?)\s*$/.exec(body);
  if (!m) return null;
  const es = bullets(m[2]).map(parseItem);
  const en = bullets(m[3]).map(parseItem);
  if (!es.length || es.length !== en.length || es.some((item, i) => !item.title !== !en[i].title)) return null;
  const lead = { es: intro(m[2]), en: intro(m[3]) };
  if (!lead.es !== !lead.en) return null;
  return {
    version,
    title: { es: m[1], en: m[1] },
    ...(lead.es ? { intro: lead } : {}),
    items: es.map((item, i) => ({
      ...(item.title ? { title: { es: item.title, en: en[i].title } } : {}),
      body: { es: item.body, en: en[i].body },
    })),
  };
}

const renderItem = (item, lang) => `- ${item.title ? `**${item.title[lang]}** ` : ''}${item.body[lang]}`;

/** Sección de CHANGELOG.md (sin el encabezado `## versión`) generada desde una entrada del JSON. */
export function renderSection(entry) {
  const list = (lang) => (entry.intro ? entry.intro[lang] + '\n\n' : '') + entry.items.map((item) => renderItem(item, lang)).join('\n');
  return `\n**${entry.title.en}**\n\n### Español\n\n${list('es')}\n\n### English\n\n${list('en')}\n\n`;
}

/** Comprueba que cada entrada tiene los dos idiomas completos y sin mezclar. */
export function validate(data) {
  const errors = [];
  const seen = new Set();
  for (const entry of data.releases ?? []) {
    if (!/^\d+\.\d+\.\d+$/.test(entry.version ?? '')) errors.push(`versión no válida: ${entry.version}`);
    if (seen.has(entry.version)) errors.push(`versión repetida: ${entry.version}`);
    seen.add(entry.version);
    const texts = [entry.title, ...(entry.intro ? [entry.intro] : []), ...entry.items.flatMap((item) => [item.title, item.body].filter(Boolean))];
    for (const t of texts) {
      if (!t?.es?.trim() || !t?.en?.trim()) errors.push(`${entry.version}: falta un idioma`);
    }
    if (!entry.items.length) errors.push(`${entry.version}: sin novedades`);
  }
  return errors;
}

/** CHANGELOG.md con las secciones bilingües generadas desde el JSON (entradas nuevas arriba). */
export function renderChangelog(markdown, data) {
  const { head, sections } = changelogSections(markdown);
  const byVersion = new Map(data.releases.map((entry) => [entry.version, entry]));
  const known = new Set(sections.map((s) => s.version));
  const fresh = data.releases.filter((entry) => !known.has(entry.version)).map((entry) => ({ version: entry.version, body: '' }));
  const all = [...fresh, ...sections];
  return head + all.map(({ version, body }) => {
    const entry = byVersion.get(version);
    return `## ${version}\n${entry ? renderSection(entry) : body}`;
  }).join('').replace(/\n+$/, '\n');
}

export function load() {
  return JSON.parse(readFileSync(SOURCE, 'utf8'));
}

function main(command) {
  const markdown = readFileSync(CHANGELOG, 'utf8');
  if (command === 'import') {
    const releases = changelogSections(markdown).sections.map((s) => parseSection(s.version, s.body)).filter(Boolean);
    const data = { $comment: 'Fuente única de las notas de versión (es/en). Genera CHANGELOG.md con scripts/release/release-notes.mjs write.', releases };
    writeFileSync(SOURCE, JSON.stringify(data, null, 2) + '\n');
    console.log(`${releases.length} versiones importadas en ${SOURCE}`);
    return;
  }
  const data = load();
  const errors = validate(data);
  if (errors.length) throw new Error(errors.join('\n'));
  const next = renderChangelog(markdown, data);
  if (command === 'write') {
    writeFileSync(CHANGELOG, next);
    console.log('CHANGELOG.md generado desde release-notes.json');
  } else if (next !== markdown.replace(/\r\n/g, '\n')) {
    console.error('CHANGELOG.md no coincide con src/content/release-notes.json. Ejecuta: node scripts/release/release-notes.mjs write');
    process.exitCode = 1;
  } else {
    console.log(`CHANGELOG.md sincronizado (${data.releases.length} versiones bilingües)`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv[2] ?? 'check');
