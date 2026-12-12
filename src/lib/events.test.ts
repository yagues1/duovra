import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, Conversation } from './types';

// Captura el manejador de `run-event` para inyectar el flujo tal como lo emite el backend.
const transport = vi.hoisted(() => ({ handler: null as null | ((e: { payload: unknown }) => void) }));
vi.mock('./tauriTransport', () => ({
  invoke: vi.fn(async () => null),
  listen: vi.fn(async (_name: string, handler: (e: { payload: unknown }) => void) => {
    transport.handler = handler;
    return () => undefined;
  }),
}));

import { subscribeRunEvents } from './events';
import { useStore, type RunEvent } from '../state/store';

const initial = useStore.getState();
let frames: (() => void)[] = [];
let handled: RunEvent[] = [];
let unsubscribe: (() => void) | null = null;

const emit = (payload: unknown) => transport.handler?.({ payload });
const delta = (conversationId: string, runId: string, itemId: string, text: string) =>
  emit({ type: 'delta', conversationId, runId, itemId, kind: 'text', delta: text });
const nextFrame = () => { const pending = frames; frames = []; for (const cb of pending) cb(); };
const items = (conversationId: string) => useStore.getState().runs[conversationId]?.items.map((i) => [i.id, i.text]);

function startRun(conversationId: string, runId: string, agent: AgentId = 'claude') {
  useStore.setState((s) => ({
    runs: { ...s.runs, [conversationId]: { runId, agent, model: 'm', messageId: `${runId}-a`, conversationId, approvals: [], items: [], startedAt: 1, usage: null } },
  }));
}

beforeEach(async () => {
  frames = [];
  handled = [];
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
  const original = useStore.getState().handleRunEvent;
  const conversation = (id: string): Conversation => ({ id, projectId: 'p', title: id, createdAt: 1, updatedAt: 1, lastAgent: null, lastModel: null, lastEffort: null, draft: '', started: true });
  useStore.setState({ conversations: [conversation('c1'), conversation('c2')], runs: {}, handleRunEvent: (ev: RunEvent) => { handled.push(ev); original(ev); } });
  unsubscribe = await subscribeRunEvents();
});

afterEach(() => {
  unsubscribe?.();
  useStore.setState(initial, true);
  vi.unstubAllGlobals();
});

describe('deltas de streaming agrupados por fotograma (1.0.30)', () => {
  it('dos ejecuciones intercaladas: un solo set() por elemento y fotograma, sin perder texto', () => {
    startRun('c1', 'r1');
    startRun('c2', 'r2', 'codex');
    for (let i = 0; i < 30; i++) {
      delta('c1', 'r1', 'a', `${i},`);
      delta('c2', 'r2', 'b', `${i};`);
    }
    expect(handled).toHaveLength(0);
    nextFrame();
    expect(handled).toHaveLength(2);
    expect(items('c1')).toEqual([['a', Array.from({ length: 30 }, (_, i) => `${i},`).join('')]]);
    expect(items('c2')).toEqual([['b', Array.from({ length: 30 }, (_, i) => `${i};`).join('')]]);
  });

  it('elementos intercalados de la misma ejecución conservan su orden de creación y su texto', () => {
    startRun('c1', 'r1');
    delta('c1', 'r1', 'razonamiento', 'pienso ');
    delta('c1', 'r1', 'respuesta', 'Hola');
    delta('c1', 'r1', 'razonamiento', 'más');
    delta('c1', 'r1', 'respuesta', ' mundo');
    nextFrame();
    expect(handled).toHaveLength(2);
    expect(items('c1')).toEqual([['razonamiento', 'pienso más'], ['respuesta', 'Hola mundo']]);
  });

  it('un evento que no es delta vacía antes la cola y no se fusiona a través de él', () => {
    startRun('c1', 'r1');
    delta('c1', 'r1', 'a', 'uno ');
    emit({ type: 'model', conversationId: 'c1', runId: 'r1', model: 'resuelto' });
    delta('c1', 'r1', 'a', 'dos');
    nextFrame();
    expect(handled.map((ev) => ev.type === 'delta' ? `delta:${ev.delta}` : ev.type)).toEqual(['delta:uno ', 'model', 'delta:dos']);
    expect(items('c1')).toEqual([['a', 'uno dos']]);
    expect(useStore.getState().runs.c1?.resolvedModel).toBe('resuelto');
  });

  it('cancelar la suscripción descarta los deltas pendientes', () => {
    startRun('c1', 'r1');
    delta('c1', 'r1', 'a', 'perdido');
    unsubscribe?.();
    unsubscribe = null;
    nextFrame();
    expect(handled).toHaveLength(0);
  });
});
