import { ChevronRight, CircleAlert, Image as ImageIcon, Layers } from 'lucide-react';
import { useContext, useEffect, useMemo, useState } from 'react';
import type { Message, RunView, TimelineItem } from '../../lib/types';
import { activityLabel, deriveActivity } from '../../lib/activity';
import { failureExcerpt, groupDetail, groupHeadline, groupSteps, pinned, summarizeActivity } from '../../lib/turnActivity';
import { fmtDuration } from '../../lib/format';
import { FindSelection, RevealStep, findId } from '../../lib/conversationFind';
import { TimelineEntry } from './TimelineItems';
import { ToolImages } from './ToolImages';
import { tr } from '../../i18n';

/** Incidencias visibles sin desplegar. Si hay más, el resto está a un clic en la cápsula. */
const PINNED_LIMIT = 3;

/**
 * Cápsula de pasos consecutivos (1.0.38), igual para todos los agentes: «4 pasos», su duración y, si hay
 * sitio, qué se hizo. Los mensajes de progreso del agente no entran aquí: van en la conversación.
 * - Contraída por defecto; al desplegar, cada paso con su salida, diff o razonamiento en orden.
 * - Un paso fallido o rechazado queda fuera de la cápsula, destacado, sin que haya que desplegar nada.
 * - Las solicitudes de permiso pendientes son tarjetas propias del turno, nunca parte del grupo.
 *
 * `run` solo lo recibe el grupo que está en curso; `turnLive` indica que el turno sigue activo.
 */
export function TurnActivity({ items, run, turnLive = !!run, messageId, message }: { items: TimelineItem[]; run?: RunView; turnLive?: boolean; messageId: string; message?: Message }) {
  const live = !!run;
  const selection = useContext(FindSelection);
  const reveal = selection !== null && items.some((item) => findId(messageId, item.id) === selection);
  const [open, setOpen] = useState(false);
  const summary = useMemo(() => summarizeActivity(items), [items]);
  const steps = useMemo(() => groupSteps(items), [items]);
  const imageCount = useMemo(() => items.reduce((acc, item) => acc + (item.artifacts?.length ?? 0), 0), [items]);
  const hasArtifactError = useMemo(() => items.some((item) => item.artifactError), [items]);
  // Al terminar el turno los grupos vuelven a su resumen; mientras sigue, lo que el usuario abrió se respeta.
  useEffect(() => { if (!turnLive) setOpen(false); }, [turnLive]);
  if (!items.length && !live) return null;

  const expanded = open || reveal;
  const status = live && run ? activityLabel(run, deriveActivity(run, undefined, 0)).label : null;
  const visible = expanded ? items : [];
  const issues = expanded ? [] : items.filter(pinned).slice(-PINNED_LIMIT);
  const failed = summary.failed + summary.declined;
  const headline = groupHeadline(summary);
  return (
    <div className="activity" data-live={live || undefined} data-open={expanded || undefined} data-failed={failed > 0 || undefined}>
      <button type="button" className="activity-head" onClick={() => setOpen((value) => !value)} aria-expanded={expanded}
        disabled={!items.length}>
        <span className="activity-ic" aria-hidden>{live ? <span className="activity-pulse" /> : failed ? <CircleAlert size={13} /> : <Layers size={13} />}</span>
        {live ? <span className="activity-title"><strong className="live-text">{tr('Trabajando')}</strong>{status && <span className="activity-detail">{status}</span>}</span>
          : steps.count > 1 ? <span className="activity-title"><strong>{tr('{n} pasos', { n: steps.count })}</strong></span>
            : <span className="activity-title"><strong>{headline}</strong></span>}
        {live && steps.count > 0 && <span className="activity-meta">{steps.count === 1 ? tr('1 paso') : tr('{n} pasos', { n: steps.count })}</span>}
        {!live && steps.durationMs != null && <span className="activity-meta">{fmtDuration(steps.durationMs)}</span>}
        {!live && steps.count > 1 && <span className="activity-detail">{groupDetail(summary)}</span>}
        {failed > 0 && <span className="activity-alert">{failed === 1 ? tr('1 incidencia') : tr('{n} incidencias', { n: failed })}</span>}
        {imageCount > 0 && <span className="activity-meta activity-images-pill"><ImageIcon size={11} aria-hidden /> {imageCount}</span>}
        {items.length > 0 && <ChevronRight size={13} className="activity-chev" aria-hidden />}
      </button>
      {issues.length > 0 && (
        <div className="activity-issues">
          {issues.map((item) => {
            const excerpt = failureExcerpt(item);
            return <div className="activity-issue" key={item.id} data-status={item.status === 'declined' ? 'declined' : 'failed'}>
              <TimelineEntry item={item} live={turnLive} />
              {excerpt && <p className="activity-issue-text selectable">{excerpt}</p>}
            </div>;
          })}
        </div>
      )}
      {visible.length > 0 && (
        <div className="activity-list">
          {visible.map((item) => (
            <div className="find-step" key={item.id} data-find-id={findId(messageId, item.id)}>
              <RevealStep.Provider value={selection === findId(messageId, item.id)}>
                <TimelineEntry item={item} live={turnLive} />
              </RevealStep.Provider>
            </div>
          ))}
          {message && (imageCount > 0 || hasArtifactError) && <ToolImages items={visible} message={message} />}
        </div>
      )}
    </div>
  );
}
