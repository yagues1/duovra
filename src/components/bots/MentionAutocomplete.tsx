import { Users } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Bot } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { foldText } from '../../lib/bots/present';
import { tr } from '../../i18n';
import { Buddy } from './Buddy';

export type MentionOption =
  | { kind: 'all'; id: 'todos'; label: string; subtitle: string; insert: string }
  | { kind: 'bot'; id: string; bot: Bot; label: string; subtitle: string; insert: string };

/** Filtra opciones del autocompletado `@` (bots + `@todos` opcional en salas). */
export function filterMentionOptions(
  bots: readonly Bot[],
  query: string,
  includeAll: boolean,
): MentionOption[] {
  const q = foldText(query.trim());
  const out: MentionOption[] = [];
  if (includeAll && (!q || 'todos'.startsWith(q) || 'all'.startsWith(q))) {
    out.push({
      kind: 'all',
      id: 'todos',
      label: '@todos',
      subtitle: tr('Responden en orden todos los bots activos'),
      insert: '@todos ',
    });
  }
  for (const bot of bots) {
    const nameFolded = foldText(bot.name);
    const roleFolded = foldText(bot.role);
    if (!q || nameFolded.includes(q) || roleFolded.includes(q)) {
      out.push({
        kind: 'bot',
        id: bot.id,
        bot,
        label: bot.name,
        subtitle: bot.role || tr('Bot'),
        insert: `@${bot.name} `,
      });
    }
  }
  return out.slice(0, 6);
}

/** Autocompletado ligero al escribir `@` en el compositor (chats 1-a-1 y salas). */
export function MentionAutocomplete({
  options,
  activeIndex,
  onSelect,
  onHover,
}: {
  options: readonly MentionOption[];
  activeIndex: number;
  onSelect: (option: MentionOption) => void;
  onHover: (index: number) => void;
}) {
  if (!options.length) return null;
  return (
    <div className="bt-mentions" role="listbox" aria-label={tr('Mencionar a un bot')}>
      {options.map((opt, idx) => {
        const active = idx === activeIndex;
        return (
          <button
            key={opt.id}
            type="button"
            role="option"
            aria-selected={active}
            className="bt-mention-opt"
            data-active={active || undefined}
            onMouseEnter={() => onHover(idx)}
            onMouseDown={(event) => {
              event.preventDefault();
              onSelect(opt);
            }}
          >
            {opt.kind === 'all' ? (
              <span className="bt-mention-all-ico" aria-hidden>
                <Users size={13} />
              </span>
            ) : (
              <span
                className="bt-mention-avatar"
                style={{ '--bot': BUDDY_COLORS[opt.bot.avatar.color] } as CSSProperties}
              >
                <Buddy avatar={opt.bot.avatar} variant="avatar" size={22} mood="idle" still />
              </span>
            )}
            <span className="bt-mention-text">
              <strong>{opt.label}</strong>
              {opt.subtitle && <small>{opt.subtitle}</small>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
