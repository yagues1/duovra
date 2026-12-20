import { CornerDownRight, FileCode2 } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import type { Bot, BotDelegation } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { consultAnswer } from '../../lib/bots/present';
import { basename } from '../../lib/format';
import { tr } from '../../i18n';
import { Markdown } from '../chat/Markdown';
import { Buddy } from './Buddy';

/**
 * Ayuda entre bots de una sala, como un paso del trabajo de quien la pidió: quién, a quién, qué está
 * haciendo ahora el consultado y, al terminar, qué respondió. `nested` es lo que él consultó a su vez.
 */
export function RoomConsult({ delegation: del, from, to, status, nested = [], onOpenArtifact }: {
  delegation: BotDelegation;
  from?: Bot;
  to?: Bot;
  /** Qué hace el consultado, mientras trabaja. */
  status?: string;
  nested?: readonly ReactNode[];
  onOpenArtifact: (botId: string, path: string) => void;
}) {
  const running = del.status === 'running';
  const names = { from: from?.name ?? tr('Bot'), to: to?.name ?? tr('Bot') };
  const label = !del.returnToMe ? tr('{from} se lo pasó a {to}', names)
    : running ? tr('{from} consulta a {to}', names) : tr('{from} consultó a {to}', names);
  const flag = del.status === 'failed' ? tr('No completado')
    : del.status === 'cancelled' || del.status === 'rejected' ? tr('Cancelado')
      : del.askedUser && !del.returnToMe ? tr('Preguntó en la sala') : null;
  const answer = consultAnswer(del);
  return (
    <li className="work-human-step work-consult" style={{ '--bot': to ? BUDDY_COLORS[to.avatar.color] : 'var(--text-secondary)' } as CSSProperties}>
      <span className="work-consult-avatar" aria-hidden>
        {to ? <Buddy avatar={to.avatar} variant="avatar" size={18} mood={running ? 'working' : 'idle'} still /> : <CornerDownRight size={12} />}
      </span>
      <div className="work-consult-body">
        <details open={running || undefined}>
          <summary>
            <strong>{label}</strong>
            {running && status
              ? <span className="work-consult-now" role="status"><i className="work-pulse" aria-hidden />{status}</span>
              : <span>{(del.resultSummary || answer || del.brief).replace(/\s+/g, ' ')}</span>}
          </summary>
          <p className="selectable">{del.brief}</p>
          {answer && (
            <div className="work-consult-answer selectable">
              <Markdown text={answer} streaming={false} basePath="" />
            </div>
          )}
          {del.resultArtifacts.length > 0 && (
            <div className="work-files" aria-label={tr('Archivos generados')}>
              {del.resultArtifacts.map((file) => (
                <button key={file.path} type="button" className="work-file-chip" onClick={() => onOpenArtifact(del.toBotId, file.path)}>
                  <FileCode2 size={11} aria-hidden />
                  <span>{basename(file.path)}</span>
                </button>
              ))}
            </div>
          )}
        </details>
        {nested.length > 0 && <ul className="work-human-steps">{nested}</ul>}
      </div>
      {flag && <em className="work-human-flag" data-error={del.status === 'failed' || undefined}>{flag}</em>}
    </li>
  );
}
