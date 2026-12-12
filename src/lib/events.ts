// Suscripción a los eventos de ejecución del backend.
// Los deltas de texto y de salida llegan muy seguidos: se agrupan por fotograma para no
// provocar un render por token.
import { listen } from './tauriTransport';
import { useStore, type RunEvent } from '../state/store';
import { noteContextUsage, useContextStore } from '../state/context';
import { capLiveOutput } from './liveOutput';

type DeltaEv = Extract<RunEvent, { type: 'delta' | 'output' }>;

export async function subscribeRunEvents(): Promise<() => void> {
  let queue: DeltaEv[] = [];
  let frame = 0;
  const flush = () => {
    frame = 0;
    const batch = queue;
    queue = [];
    const handle = useStore.getState().handleRunEvent;
    for (const ev of batch) handle(ev);
  };

  const unlisten = await listen<RunEvent>('run-event', ({ payload }) => {
    if (payload.type === 'delta' || payload.type === 'output') {
      // Fusiona al recibir: la ventana minimizada puede tardar en entregar el siguiente fotograma.
      const last = queue.at(-1);
      if (last && last.type === payload.type && last.itemId === payload.itemId && last.runId === payload.runId) {
        // La salida de comandos se acota ya en la cola (DUO-AUD-0079); el texto de respuesta no.
        last.delta = payload.type === 'output' ? capLiveOutput(last.delta + payload.delta) : last.delta + payload.delta;
      } else queue.push({ ...payload });
      if (!frame) frame = requestAnimationFrame(flush);
      return;
    }
    // Cualquier otro evento respeta el orden: primero se vacían los deltas pendientes.
    if (queue.length) {
      cancelAnimationFrame(frame);
      flush();
    }
    useStore.getState().handleRunEvent(payload);
    if (payload.type === 'compaction' || payload.type === 'finished') useContextStore.getState().onRunEvent(payload);
    // 1.0.30: avisos de umbral de contexto con cada lectura de uso del turno (Claude, Codex y Google).
    if (payload.type === 'usage') noteContextUsage(payload.conversationId);
  });
  return () => {
    unlisten();
    cancelAnimationFrame(frame);
    queue = [];
  };
}

/** Un tap en un aviso del sistema abre su conversación; el backend ya trae la ventana al frente. */
export async function subscribeNotificationOpen(): Promise<() => void> {
  return listen<{ conversationId: string }>('notification-open', ({ payload }) => {
    void useStore.getState().selectConversation(payload.conversationId);
  });
}
