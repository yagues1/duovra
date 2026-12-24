import { CornerDownLeft } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { tr } from '../../i18n';
import type { SettingsSection } from '../../state/store';
import { fold, type SearchHit } from './settingsIndex';

/** Resalta en el nombre la primera aparición de cada palabra buscada, sin distinguir tildes. */
export function highlight(label: string, query: string): ReactNode {
  // `fold` puede cambiar la longitud del texto: se compara letra a letra para no desplazar el resaltado.
  const letters = [...label];
  const plain = letters.map(fold);
  const marked = new Set<number>();
  for (const word of fold(query).split(/\s+/).filter(Boolean)) {
    for (let start = 0; start < plain.length; start++) {
      let end = start, text = '';
      while (end < plain.length && text.length < word.length) text += plain[end++];
      if (text !== word) continue;
      for (let i = start; i < end; i++) marked.add(i);
      break;
    }
  }
  const parts: { on: boolean; text: string }[] = [];
  letters.forEach((letter, i) => {
    const on = marked.has(i);
    if (parts.at(-1)?.on === on) parts.at(-1)!.text += letter;
    else parts.push({ on, text: letter });
  });
  return parts.map(({ on, text }, i) => (on ? <mark key={i}>{text}</mark> : text));
}

export function SettingsResults({ id, query, hits, picked, sections, onPick, onJump }: {
  id: string;
  query: string;
  hits: SearchHit[];
  picked: number;
  sections: { id: SettingsSection; label: string; icon: (size: number) => ReactNode }[];
  onPick: (index: number) => void;
  onJump: (hit: SearchHit) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.children[picked]?.scrollIntoView({ block: 'nearest' });
  }, [picked, hits]);
  if (!hits.length) {
    return <div className="settings-empty" role="status"><strong>{tr('Sin resultados para «{query}»', { query: query.trim() })}</strong><p>{tr('Prueba con otra palabra, como «modelo», «avisos» o «copia».')}</p></div>;
  }
  return (
    <>
      <p className="sr-only" role="status">{hits.length === 1 ? tr('1 resultado') : tr('{n} resultados', { n: hits.length })}</p>
      <ul ref={list} id={`${id}-results`} className="settings-results" role="listbox" aria-label={tr('Resultados')}>
        {hits.map((hit, index) => {
          const section = sections.find((s) => s.id === hit.section)!;
          return (
            <li key={hit.id} id={`${id}-hit-${hit.id}`} role="option" aria-selected={index === picked} className="settings-hit"
              onMouseMove={() => { if (index !== picked) onPick(index); }} onMouseDown={(event) => event.preventDefault()} onClick={() => onJump(hit)}>
              <span className="settings-hit-icon" aria-hidden>{section.icon(15)}</span>
              <span className="settings-hit-text">
                <span className="settings-hit-label">{highlight(hit.label, query)}</span>
                {hit.hint && <span className="setting-hint">{hit.hint}</span>}
              </span>
              <span className="settings-hit-path">{hit.group && hit.group !== section.label ? `${section.label} › ${hit.group}` : section.label}</span>
              <CornerDownLeft size={13} className="settings-hit-enter" aria-hidden />
            </li>
          );
        })}
      </ul>
    </>
  );
}
