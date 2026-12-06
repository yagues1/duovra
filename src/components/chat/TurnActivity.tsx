import { ChevronRight, CircleAlert, Image as ImageIcon, Layers } from 'lucide-react';
import { useContext, useEffect, useMemo, useState } from 'react';
import type { Message, RunView, TimelineItem } from '../../lib/types';
import { activityLabel, deriveActivity } from '../../lib/activity';
import { groupHeadline, summarizeActivity } from '../../lib/turnActivity';
import { fmtDuration } from '../../lib/format';
import { FindSelection, RevealStep, findId } from '../../lib/conversationFind';
import { TimelineEntry } from './TimelineItems';
import { ToolImages } from './ToolImages';
import { tr } from '../../i18n';

/**
 * Grupo compacto de operaciones técnicas consecutivas, igual para Claude Code y Codex. Los mensajes
 * de progreso del agente no entran aquí: se muestran en la conversación, entre los grupos.
 * - Contraído por defecto: un resumen («3 archivos consultados», «1 archivo modificado · 2 comandos ejecutados»).
 * - En curso conserva el resumen vivo; los resultados no fuerzan su expansión.
 * - Al desplegar: todas las entradas reales en orden, con salidas, diffs, duraciones y errores.
 *
 * `run` solo lo recibe el grupo que está en curso; `turnLive` indica que el turno sigue activo.
 */
export function TurnActivity({ items, run, turnLive = !!run, messageId, message }: { items: TimelineItem[]; run?: RunView; turnLive?: boolean; messageId: string; message?: Message }) {
  const live = !!run;
  const selection = useContext(FindSelection);
  const reveal = selection !== null && items.some((item) => findId(messageId, item.id) === selection);
  const [open, setOpen] = useState(false);
  const summary = useMemo(() => summarizeActivity(items), [items]);
  const imageCount = useMemo(() => items.reduce((acc, item) => acc + (item.artifacts?.length ?? 0), 0), [items]);
  const hasArtifactError = useMemo(() => items.some((item) => item.artifactError), [items]);
  // Al terminar el turno los grupos vuelven a su resumen; mientras sigue, lo que el usuario abrió se respeta.
  useEffect(() => { if (!turnLive) setOpen(false); }, [turnLive]);
  if (!items.length && !live) return null;

  const expanded = open || reveal;
  const status = live && run ? activityLabel(run, deriveActivity(run, undefined, 0)).label : null;
  // Las decisiones y aprobaciones pendientes se representan fuera de este grupo.
  const visible = expanded ? items : [];
  const failed = summary.failed + summary.declined;
  return (
    <div className="activity" data-live={live || undefined} data-open={expanded || undefined}>
      <button type="button" className="activity-head" onClick={() => setOpen((value) => !value)} aria-expanded={expanded}
        disabled={!items.length}>
        <span className="activity-ic" aria-hidden>{live ? <span className="activity-pulse" /> : <Layers size={13} />}</span>
        <span className="activity-title">
          {live ? <><strong className="live-text">{tr('Trabajando')}</strong>{status && <span> · {status}</span>}</>
            : <strong>{groupHeadline(summary)}</strong>}
        </span>
        {live && summary.operations > 0 && <span className="turn-op-count">{summary.operations === 1 ? tr('1 operación') : tr('{n} operaciones', { n: summary.operations })}</span>}
        {failed > 0 && <span className="activity-alert"><CircleAlert size={12} aria-hidden /> {failed === 1 ? tr('1 incidencia') : tr('{n} incidencias', { n: failed })}</span>}
        {imageCount > 0 && <span className="activity-meta activity-images-pill" data-tip={imageCount === 1 ? tr('Imagen de herramienta') : tr('Adjuntos de imágenes')}><ImageIcon size={11} aria-hidden /> {imageCount}</span>}
        {!live && summary.durationMs ? <span className="activity-meta">{fmtDuration(summary.durationMs)}</span> : null}
        {items.length > 0 && <ChevronRight size={13} className="activity-chev" aria-hidden />}
      </button>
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
