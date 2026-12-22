import { ArrowDown, ArrowUp, CornerDownRight, ListOrdered, Pencil, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, errorText } from '../../lib/ipc';
import type { QueueAction, QueueEntry, QueueView } from '../../lib/types';
import { useStore } from '../../state/store';
import { Mascot } from '../mascot/Mascot';
import { confirmDialog } from '../ui/Dialog';
import { tr } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { moveTargetBefore, queuePreviewLine } from '../../lib/queueShortcuts';

const pauseText = (reason: string) => ({
  manual: tr('Cola pausada.'),
  restored: tr('Cola recuperada. Reanuda cuando quieras continuar.'),
  restart: tr('Duovra se cerró durante una ejecución. Revisa el historial antes de continuar.'),
  failed: tr('Una ejecución falló. Revisa el historial antes de continuar.'),
  cancelled: tr('Se detuvo la ejecución. Revisa el historial antes de continuar.'),
  interrupted: tr('La ejecución se interrumpió. Revisa el historial antes de continuar.'),
  configuration: tr('Un encargo necesita que revises su configuración.'),
  steer: tr('Hay una intervención sin confirmar. Revisa el historial antes de continuar.'),
  storage: tr('No se pudo guardar el resultado. Reinicia Duovra para revisar la ejecución.'),
} as Record<string, string>)[reason];

export function QueueTray({
  conversationId,
  queue,
  active,
  focusComposer,
  onEditEntry,
  redirectBlocked,
  onRedirectEntry,
}: {
  conversationId: string;
  queue: QueueView | undefined;
  active: boolean;
  focusComposer: () => void;
  onEditEntry: (text: string, attachments: string[]) => void;
  /** Por qué ahora no se puede enviar ya un encargo; `null` si se puede. */
  redirectBlocked: string | null;
  onRedirectEntry: (entry: QueueEntry) => Promise<boolean>;
}) {
  const [working, setWorking] = useState(false);
  const busy = useRef(false);
  const list = useRef<HTMLOListElement>(null);
  const update = useStore((s) => s.updateQueue);
  const announce = useStore((s) => s.toast);

  const entries = queue?.entries ?? [];
  const pending = entries.filter((row) => row.state !== 'running');
  const pause = queue?.pauseReason ?? null;

  // Una pausa sin encargos (de versiones anteriores o ya vaciada) no protege nada: se levanta sola
  // para que el siguiente mensaje no quede retenido en una cola vacía (1.0.9).
  const stalePause = !!pause && pause !== 'storage' && entries.length === 0;
  useEffect(() => {
    if (stalePause) void update(conversationId, { type: 'resume' });
  }, [stalePause, conversationId, update]);

  if (!pending.length && (!pause || stalePause)) return null;

  const change = async (action: QueueAction, feedback?: string) => {
    if (busy.current) return false;
    busy.current = true;
    setWorking(true);
    try {
      const ok = await update(conversationId, action);
      if (ok && feedback) announce(feedback);
      return ok;
    } finally {
      busy.current = false;
      setWorking(false);
    }
  };

  const focusRow = (id?: string, action?: string) => {
    requestAnimationFrame(() => {
      const row = id ? list.current?.querySelector<HTMLElement>('[data-queue-id="' + CSS.escape(id) + '"]') : null;
      const button = action && row?.querySelector<HTMLButtonElement>('[data-action="' + action + '"]:enabled');
      if (button) button.focus({ preventScroll: true });
      else if (row) row.focus({ preventScroll: true });
      else focusComposer();
    });
  };

  const remove = async (id: string, index: number) => {
    if (await change({ type: 'remove', id }, tr('Encargo retirado'))) {
      focusRow(pending[index + 1]?.id ?? pending[index - 1]?.id);
    }
  };

  const editInComposer = async (row: QueueEntry) => {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    try {
      const ok = await update(conversationId, { type: 'remove', id: row.id });
      if (!ok) return;
      onEditEntry(row.input.request.text, row.input.request.attachments);
      announce(tr('Mensaje recuperado de la cola para editarlo'));
    } finally {
      busy.current = false;
      setWorking(false);
    }
  };

  const redirectNow = async (row: QueueEntry) => {
    if (busy.current) return;
    if (redirectBlocked) return void announce(redirectBlocked, 'error');
    busy.current = true;
    setWorking(true);
    try {
      if (await onRedirectEntry(row)) focusComposer();
    } finally {
      busy.current = false;
      setWorking(false);
    }
  };

  const move = async (id: string, index: number, by: -1 | 1) => {
    const before = moveTargetBefore(pending, index, by);
    if (before === undefined) return;
    if (await change({ type: 'move', id, before }, tr('Encargo movido a la posición {n}', { n: index + by + 1 }))) {
      focusRow(id, by < 0 ? 'up' : 'down');
    }
  };

  const clear = async () => {
    if (await confirmDialog({
      title: tr('¿Vaciar la cola?'),
      body: tr('Se retirarán todos los encargos pendientes de esta conversación.'),
      confirmLabel: tr('Vaciar cola'),
      danger: true,
    }) && await change({ type: 'clear' }, tr('Cola vaciada'))) {
      focusComposer();
    }
  };

  const resume = async () => {
    if (pause && !['manual', 'restored', 'configuration'].includes(pause)) {
      if (!await confirmDialog({
        title: tr('¿Reanudar la cola?'),
        body: tr('Confirma que ya revisaste el resultado de la ejecución anterior. Los encargos pendientes podrán empezar.'),
        confirmLabel: tr('Reanudar cola'),
      })) return;
    }
    if (await change({ type: 'resume' }, tr('Cola reanudada')) && !pending.length) focusComposer();
  };

  const hasRecoveryBlock = pending.some((row) => row.state === 'blocked' || row.state === 'review');

  return (
    <section className="execution-queue queue-compact" aria-label={tr('Cola de mensajes')}>
      <div className="queue-compact-head">
        <span className="queue-compact-title">
          <ListOrdered size={13} aria-hidden className="queue-next-icon" />
          <span>{tr('En cola')}</span>
          <span className="queue-more">{pending.length}</span>
          {pause && <span className="queue-paused">{tr('Pausada')}</span>}
        </span>
        <span className="queue-compact-controls">
          {pause && (
            <button
              type="button"
              className="queue-mini-btn"
              disabled={working || pause === 'storage' || hasRecoveryBlock}
              onClick={() => void resume()}
            >
              {tr('Reanudar cola')}
            </button>
          )}
          {pending.length > 1 && (
            <button type="button" className="queue-mini-btn" disabled={working} onClick={() => void clear()}>
              {tr('Vaciar cola')}
            </button>
          )}
        </span>
      </div>

      {pause && (
        <div className="queue-explanation">
          <span>{pauseText(pause) ?? tr('Cola pausada.')}</span>
        </div>
      )}

      {pending.length > 0 && (
        <ol ref={list} className="queue-entries queue-compact-list" aria-label={tr('Encargos')}>
          {pending.map((row, pos) => {
            const { request } = row.input;
            const preview = queuePreviewLine(row, tr('Encargo con adjuntos'));
            const canUp = moveTargetBefore(pending, pos, -1) !== undefined;
            const canDown = moveTargetBefore(pending, pos, 1) !== undefined;
            const canRedirect = row.state === 'pending';
            return (
              <li key={row.id} data-queue-id={row.id} className="queue-entry queue-compact-row" tabIndex={-1}>
                <div className="queue-compact-main">
                  <span className="queue-position" aria-hidden>{pos + 1}</span>
                  <span aria-hidden className="queue-next-agent">
                    <Mascot agent={request.agent} state="idle" size={16} animated={false} />
                  </span>
                  <span className="queue-next-text">{preview}</span>
                  {row.state !== 'pending' && (
                    <span className="queue-entry-status" data-state={row.state}>
                      {row.state === 'review' ? tr('Por revisar') : tr('Configuración pendiente')}
                    </span>
                  )}
                  <div className="queue-actions">
                    {canRedirect && (
                      <button
                        type="button"
                        className="queue-redirect-btn"
                        data-action="redirect"
                        disabled={working}
                        aria-disabled={!!redirectBlocked || undefined}
                        aria-label={`${active ? tr('Redirigir ya el encargo {n}', { n: pos + 1 }) : tr('Enviar ya el encargo {n}', { n: pos + 1 })}${redirectBlocked ? `. ${redirectBlocked}` : ''}`}
                        onClick={() => void redirectNow(row)}
                      >
                        <CornerDownRight size={12} aria-hidden />
                        <span>{active ? tr('Redirigir ya') : tr('Enviar ya')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-icon"
                      data-action="edit"
                      disabled={working}
                      aria-label={tr('Editar encargo {n}', { n: pos + 1 })}
                      onClick={() => void editInComposer(row)}
                    >
                      <Pencil size={13} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      data-action="up"
                      disabled={!canUp || working}
                      aria-label={tr('Subir encargo {n}', { n: pos + 1 })}
                      onClick={() => void move(row.id, pos, -1)}
                    >
                      <ArrowUp size={13} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      data-action="down"
                      disabled={!canDown || working}
                      aria-label={tr('Bajar encargo {n}', { n: pos + 1 })}
                      onClick={() => void move(row.id, pos, 1)}
                    >
                      <ArrowDown size={13} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      data-action="remove"
                      disabled={working}
                      aria-label={tr('Retirar encargo {n}', { n: pos + 1 })}
                      onClick={() => void remove(row.id, pos)}
                    >
                      <X size={13} aria-hidden />
                    </button>
                  </div>
                </div>
                {row.detail && <p className="queue-problem">{trBackend(row.detail)}</p>}
                {row.state === 'review' && (
                  <div className="queue-recovery">
                    {request.agent === 'codex' && (
                      <button
                        type="button"
                        className="notice-link"
                        disabled={working}
                        onClick={async () => {
                          if (busy.current) return;
                          busy.current = true;
                          setWorking(true);
                          try {
                            const result = await api.reconcileQueuedMessage(conversationId, row.id);
                            await useStore.getState().refreshQueue(conversationId);
                            announce(result);
                          } catch (err) {
                            announce(errorText(err), 'error');
                          } finally {
                            busy.current = false;
                            setWorking(false);
                          }
                        }}
                      >
                        {tr('Consultar a Codex')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="notice-link"
                      disabled={working}
                      onClick={async () => {
                        if (await confirmDialog({
                          title: tr('¿Preparar un reintento?'),
                          body: tr('El intento anterior puede haber modificado archivos. Al reanudar, este encargo se ejecutará de nuevo.'),
                          confirmLabel: tr('Preparar reintento'),
                          danger: true,
                        })) {
                          if (await change({ type: 'retry', id: row.id }, tr('Reintento preparado'))) focusRow(row.id, 'edit');
                        }
                      }}
                    >
                      {tr('Preparar reintento')}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
