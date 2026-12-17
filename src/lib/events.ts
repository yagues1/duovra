// Suscripción a los eventos de ejecución del backend.
// Los deltas de texto y de salida llegan muy seguidos: se agrupan por fotograma para no
// provocar un render por token.
import { listen } from './tauriTransport';
import { DEFAULT_RUN_EVENT_HANDLER, useStore, type RunEvent } from '../state/store';
import { useBots } from '../state/bots';
import { noteContextUsage, useContextStore } from '../state/context';
import { capLiveOutput } from './liveOutput';
import { scheduleGitRefresh, shouldRefreshWorktreeDiffs } from './agyDiff';

type DeltaEv = Extract<RunEvent, { type: 'delta' | 'output' }>;

export async function subscribeRunEvents(): Promise<() => void> {
  let queue: DeltaEv[] = [];
  // 1.0.30 / 1.0.31: un delta pendiente por ejecución, elemento y tipo. Entre dos eventos que no son
  // deltas, el orden solo importa dentro de cada elemento (y la primera aparición fija dónde se crea):
  // fusionar y comprometer todo el lote con `handleRunEventBatch` garantiza como máximo 1 commit por frame.
  let pending = new Map<string, DeltaEv>();
  let frame = 0;
  const flush = () => {
    frame = 0;
    if (!queue.length) return;
    const batch = queue;
    queue = [];
    pending = new Map();
    const state = useStore.getState();
    if (state.handleRunEvent === DEFAULT_RUN_EVENT_HANDLER) {
      state.handleRunEventBatch(batch);
    } else {
      for (const ev of batch) state.handleRunEvent(ev);
    }
  };

  const unlisten = await listen<RunEvent>('run-event', ({ payload }) => {
    if (payload.type === 'delta' || payload.type === 'output') {
      // Fusiona al recibir: la ventana minimizada puede tardar en entregar el siguiente fotograma.
      const key = `${payload.type}\0${payload.runId}\0${payload.itemId}`;
      const queued = pending.get(key);
      if (queued) {
        // La salida de comandos se acota ya en la cola (DUO-AUD-0079); el texto de respuesta no.
        queued.delta = payload.type === 'output' ? capLiveOutput(queued.delta + payload.delta) : queued.delta + payload.delta;
      } else {
        const ev = { ...payload };
        queue.push(ev);
        pending.set(key, ev);
      }
      if (!frame) frame = requestAnimationFrame(flush);
      return;
    }
    // Cualquier otro evento (incluido `finished` / `item` / `usage`) vacía de inmediato los deltas
    // pendientes antes de aplicarse para no perder nunca el último fragmento ni dejar texto colgado.
    if (queue.length) {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      flush();
    }
    useStore.getState().handleRunEvent(payload);
    if (payload.type === 'compaction' || payload.type === 'finished') useContextStore.getState().onRunEvent(payload);
    // 1.0.30: avisos de umbral de contexto con cada lectura de uso del turno (Claude, Codex y Google).
    if (payload.type === 'usage') noteContextUsage(payload.conversationId);
    // 1.0.31: refresco del estado real del worktree tras escrituras/ediciones y al cerrar cada turno.
    if (shouldRefreshWorktreeDiffs(payload)) scheduleGitRefresh(payload.type === 'finished');
  });
  return () => {
    unlisten();
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    queue = [];
    pending = new Map();
  };
}

/** Un tap en un aviso del sistema abre su conversación, sala o enfoca el bot concreto; el backend ya trae la ventana al frente. */
export async function subscribeNotificationOpen(): Promise<() => void> {
  return listen<{ conversationId?: string; botId?: string; roomId?: string }>('notification-open', ({ payload }) => {
    if (payload.roomId) {
      useStore.getState().setView('bots');
      useBots.getState().selectRoom(payload.roomId);
      return;
    }
    if (payload.botId) {
      useStore.getState().setView('bots');
      useBots.getState().select(payload.botId);
      return;
    }
    if (payload.conversationId) {
      void useStore.getState().selectConversation(payload.conversationId);
    }
  });
}
