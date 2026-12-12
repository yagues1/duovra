import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { attentionBadgeCount, type QueueOverview } from '../lib/activityCenter';
import { api } from '../lib/ipc';
import { ResponseOrder } from '../lib/requestEpoch';
import { invoke, listen } from '../lib/tauriTransport';
import { useStore } from '../state/store';

/**
 * Mantiene el contador del icono de la aplicación (1.0.28) con las conversaciones que requieren
 * atención en el Activity Center. Sin sondeo: la cola se relee solo cuando cambia, y el contador
 * solo se envía al sistema cuando su valor cambia.
 */
export function useAttentionBadge() {
  const ready = useStore((s) => s.ready);
  const { runs, pending } = useStore(useShallow((s) => ({ runs: s.runs, pending: s.pendingInteractions })));
  const [queues, setQueues] = useState<QueueOverview[]>([]);
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    let timer: number | undefined;
    const order = new ResponseOrder();
    const read = () => {
      const ticket = order.next();
      void invoke<QueueOverview[]>('queue_overview').then((q) => { if (alive && order.accept(ticket)) setQueues(q ?? []); }, () => undefined);
    };
    read();
    const off = listen<{ type?: string }>('run-event', ({ payload }) => {
      if (payload?.type !== 'queueChanged' && payload?.type !== 'finished' && payload?.type !== 'started') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 250);
    });
    return () => { alive = false; window.clearTimeout(timer); void off.then((u) => u(), () => undefined); };
  }, [ready]);
  const count = attentionBadgeCount(runs, pending, queues);
  useEffect(() => {
    if (!ready) return;
    // Un escritorio sin soporte de badges no es un error: el backend ya lo ignora.
    void api.setAttentionBadge(count).catch(() => undefined);
  }, [ready, count]);
}

/** Componente vacío: aísla las suscripciones del contador para no volver a pintar `App`. */
export function AttentionBadge() {
  useAttentionBadge();
  return null;
}
