import data from '../content/release-notes.json';
import type { Locale } from '../i18n';

/**
 * Notas de versión de Duovra (1.0.19). Fuente única bilingüe: `src/content/release-notes.json`, que
 * también genera `CHANGELOG.md` (`scripts/release/release-notes.mjs`). La interfaz nunca vuelca el
 * CHANGELOG crudo ni mezcla idiomas.
 */
export interface Localized { es: string; en: string }
export interface ReleaseItem { title?: Localized; body: Localized }
export interface ReleaseEntry { version: string; title: Localized; intro?: Localized; items: ReleaseItem[] }

export const RELEASES: readonly ReleaseEntry[] = (data as { releases: ReleaseEntry[] }).releases;

export function releaseEntry(version: string | null | undefined): ReleaseEntry | null {
  const v = (version ?? '').trim().replace(/^v/, '');
  return RELEASES.find((entry) => entry.version === v) ?? null;
}

/** Texto localizado; los títulos de las versiones se mantienen tal cual (nombre de la versión). */
export const local = (text: Localized, locale: Locale) => text[locale] || text.es;

/** Elemento como Markdown de una línea: título en negrita y cuerpo, en el idioma activo. */
export const itemMarkdown = (item: ReleaseItem, locale: Locale) =>
  `${item.title ? `**${local(item.title, locale)}** ` : ''}${local(item.body, locale)}`;

/**
 * Respaldo para notas que llegan del canal de actualización y no están empaquetadas en esta versión
 * (una versión posterior): conserva solo el bloque del idioma activo (`### Español` / `### English`)
 * y quita el lema en negrita que precede a ambos. Si las notas no tienen bloques de idioma, se usan
 * completas. El resultado se pinta con el componente Markdown, nunca como texto crudo.
 */
export function localizedNotes(raw: string | null | undefined, locale: Locale): string {
  const text = (raw ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';
  const heading = locale === 'en' ? /^### English\s*$/m : /^### Español\s*$/m;
  const match = heading.exec(text);
  if (!match) return text.replace(/^### (Español|English)\s*$/gm, '').trim();
  const rest = text.slice(match.index + match[0].length);
  const next = rest.search(/^### /m);
  return (next >= 0 ? rest.slice(0, next) : rest).trim();
}

/** Lema de las notas crudas (`**Nombre**` antes de los bloques de idioma), si lo tienen. */
export function notesTitle(raw: string | null | undefined): string | null {
  return /^\s*\*\*(.+?)\*\*\s*$/m.exec((raw ?? '').replace(/\r\n/g, '\n').split(/^### /m)[0])?.[1] ?? null;
}

/** Orden semántico descendente (1.0.19 antes que 1.0.9). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
