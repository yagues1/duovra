import { ChevronRight, Image as ImageIcon, Layers } from 'lucide-react';
import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Message, RunView, TimelineItem } from '../../lib/types';
import { activityLabel, deriveActivity } from '../../lib/activity';
import { groupDetail, groupHeadline, groupSteps, summarizeActivity } from '../../lib/turnActivity';
import { fmtDuration } from '../../lib/format';
import { FindSelection, RevealStep, findId } from '../../lib/conversationFind';
import { TimelineEntry } from './TimelineItems';
import { ToolImages } from './ToolImages';
import { tr } from '../../i18n';

/**
 * Cápsula de pasos consecutivos (1.0.38), igual para todos los agentes: «4 pasos», su duración y, si hay
 * sitio, qué se hizo. Los mensajes de progreso del agente no entran aquí: van en la conversación.
 * - Contraída por defecto; al desplegar, cada paso con su salida, diff o razonamiento en orden.
 * - Un paso fallido o rechazado es uno más: el agente suele corregirlo solo, así que no se anuncia fuera.
 *   Solo si el turno entero terminó fallando (`failure`) la cápsula lo dice con un matiz y su motivo en una
 *   línea, sin desplegarse; el detalle y sus acciones están dentro.
 * - Las solicitudes de permiso pendientes son tarjetas propias del turno, nunca parte del grupo.
 *
 * `run` solo lo recibe el grupo que está en curso; `turnLive` indica que el turno sigue activo.
 */
export function TurnActivity({ items, run, turnLive = !!run, failure, messageId, message }: { items: TimelineItem[]; run?: RunView; turnLive?: boolean; failure?: { summary: string; body: ReactNode }; messageId: string; message?: Message }) {
  const live = !!run;
  const selection = useContext(FindSelection);
  const reveal = selection !== null && (items.some((item) => findId(messageId, item.id) === selection)
    || (!!failure && findId(messageId, 'error') === selection));
  const [open, setOpen] = useState(false);
  const summary = useMemo(() => summarizeActivity(items), [items]);
  const steps = useMemo(() => groupSteps(items), [items]);
  const imageCount = useMemo(() => items.reduce((acc, item) => acc + (item.artifacts?.length ?? 0), 0), [items]);
  const hasArtifactError = useMemo(() => items.some((item) => item.artifactError), [items]);
  // Al terminar el turno los grupos vuelven a su resumen; mientras sigue, lo que el usuario abrió se respeta.
  useEffect(() => { if (!turnLive) setOpen(false); }, [turnLive]);
  if (!items.length && !live && !failure) return null;

  const expanded = open || reveal;
  const status = live && run ? activityLabel(run, deriveActivity(run, undefined, 0)) : null;
  const visible = expanded ? items : [];
  const headline = groupHeadline(summary);
  return (
    <div className="activity" data-live={live || undefined} data-open={expanded || undefined} data-failed={failure ? true : undefined}>
      <button type="button" className="activity-head" onClick={() => setOpen((value) => !value)} aria-expanded={expanded}
        disabled={!items.length && !failure}>
        <span className="activity-ic" aria-hidden>{live ? <span className="activity-pulse" /> : <Layers size={13} />}</span>
        {live ? <span className="activity-title"><strong className="live-text">{tr('Trabajando')}</strong>{status && <span className="activity-detail">{status.label}{status.detail && <> · <code>{status.detail}</code></>}</span>}</span>
          : steps.count > 1 ? <span className="activity-title"><strong>{tr('{n} pasos', { n: steps.count })}</strong></span>
            : items.length > 0 && <span className="activity-title"><strong>{headline}</strong></span>}
        {live && steps.count > 0 && <span className="activity-meta">{steps.count === 1 ? tr('1 paso') : tr('{n} pasos', { n: steps.count })}</span>}
        {!live && steps.durationMs != null && <span className="activity-meta">{fmtDuration(steps.durationMs)}</span>}
        {!live && !failure && steps.count > 1 && <span className="activity-detail">{groupDetail(summary)}</span>}
        {failure && <span className="activity-failure">{`${tr('La ejecución falló')} · ${failure.summary}`}</span>}
        {imageCount > 0 && <span className="activity-meta activity-images-pill"><ImageIcon size={11} aria-hidden /> {imageCount}</span>}
        {(items.length > 0 || failure) && <ChevronRight size={13} className="activity-chev" aria-hidden />}
      </button>
      {expanded && (visible.length > 0 || failure) && (
        <div className="activity-list">
          {visible.map((item) => (
            <div className="find-step" key={item.id} data-find-id={findId(messageId, item.id)}>
              <RevealStep.Provider value={selection === findId(messageId, item.id)}>
                <TimelineEntry item={item} live={turnLive} />
              </RevealStep.Provider>
            </div>
          ))}
          {message && (imageCount > 0 || hasArtifactError) && <ToolImages items={visible} message={message} />}
          {failure && <div className="activity-failure-body selectable">{failure.body}</div>}
        </div>
      )}
    </div>
  );
}
