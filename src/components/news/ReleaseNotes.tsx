import { ArrowRight, Sparkles } from 'lucide-react';
import { useMemo } from 'react';
import { tr, useLocale, useTr, type Locale } from '../../i18n';
import { RELEASES, compareVersions, itemMarkdown, local, localizedNotes, notesTitle, releaseEntry, type ReleaseEntry } from '../../lib/releaseNotes';
import { Markdown } from '../chat/Markdown';

/**
 * Notas de una versión con la jerarquía de Duovra: número y nombre, lema opcional y la lista de
 * novedades (título en negrita y cuerpo) en el idioma activo. `limit` muestra solo las primeras y un
 * recuento del resto.
 */
export function ReleaseCard({ entry, locale, limit, installed, headingLevel = 2 }: {
  entry: ReleaseEntry; locale: Locale; limit?: number; installed?: boolean; headingLevel?: 2 | 3;
}) {
  const items = limit ? entry.items.slice(0, limit) : entry.items;
  const rest = entry.items.length - items.length;
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <article className="release-card" data-version={entry.version} aria-label={tr('Novedades de Duovra {version}', { version: entry.version })}>
      <header className="release-head">
        <Heading className="release-version">Duovra {entry.version}</Heading>
        <span className="release-name">{local(entry.title, locale)}</span>
        {installed && <span className="release-tag">{tr('Instalada')}</span>}
      </header>
      {entry.intro && <p className="release-intro">{local(entry.intro, locale)}</p>}
      <ul className="release-items">
        {items.map((item, i) => (
          <li key={i} className="release-item"><Markdown text={itemMarkdown(item, locale)} /></li>
        ))}
      </ul>
      {rest > 0 && <p className="release-more">{rest === 1 ? tr('1 novedad más') : tr('{n} novedades más', { n: rest })}</p>}
    </article>
  );
}

/**
 * Novedades del diálogo de actualización. Con la entrada empaquetada, la tarjeta estructurada; si la
 * versión es posterior a las notas incluidas en esta instalación, el bloque del idioma activo de las
 * notas del canal, renderizado como Markdown (nunca crudo ni con los dos idiomas).
 */
export function UpdateNotes({ version, raw, onShowAll }: { version: string; raw?: string | null; onShowAll?: () => void }) {
  useTr();
  const locale = useLocale();
  const entry = releaseEntry(version);
  const fallback = useMemo(() => (entry ? '' : localizedNotes(raw, locale)), [entry, raw, locale]);
  const title = entry ? null : notesTitle(raw);
  return (
    <div className="update-notes">
      {entry ? <ReleaseCard entry={entry} locale={locale} limit={4} headingLevel={3} /> : fallback ? (
        <article className="release-card" data-version={version}>
          <header className="release-head">
            <h3 className="release-version">Duovra {version}</h3>
            {title && <span className="release-name">{title}</span>}
          </header>
          <div className="release-items release-fallback"><Markdown text={fallback} /></div>
        </article>
      ) : <p className="studio-dialog-note">{tr('Esta versión no incluye notas de publicación.')}</p>}
      {onShowAll && (
        <button type="button" className="btn release-all" onClick={onShowAll}>
          {tr('Ver todas las novedades')} <ArrowRight size={13} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Vista Novedades: historial de la aplicación por versión, en el idioma activo. */
export function NewsView({ installed, available }: { installed?: string | null; available?: string | null }) {
  useTr();
  const locale = useLocale();
  const releases = useMemo(() => [...RELEASES].sort((a, b) => compareVersions(a.version, b.version)), []);
  return (
    <section className="news-view" aria-labelledby="news-title">
      <div className="news-scroll">
        <header className="news-header">
          <span className="news-icon" aria-hidden><Sparkles size={18} /></span>
          <div>
            <h1 id="news-title" className="news-title">{tr('Novedades')}</h1>
            <p className="news-sub">{tr('Lo nuevo de cada versión de Duovra.')}</p>
          </div>
        </header>
        {available && !releaseEntry(available) && (
          <p className="news-note" role="status">{tr('Duovra {version} está disponible: sus novedades aparecen en el aviso de actualización.', { version: available })}</p>
        )}
        <div className="news-list">
          {releases.map((entry) => (
            <ReleaseCard key={entry.version} entry={entry} locale={locale} installed={entry.version === installed} />
          ))}
        </div>
        <p className="news-foot">{tr('Las versiones anteriores a 1.0.11 se conservan en CHANGELOG.md en su idioma original.')}</p>
      </div>
    </section>
  );
}
