// 1.0.36 · La barra lateral y el Dock no se repintan con cada fragmento de la respuesta, pero sí en cuanto
// cambia quién espera al usuario.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMiniDom, mountPoint } from '../test/miniDom';

vi.mock('../lib/tauriTransport', () => ({ invoke: vi.fn(async () => null), listen: vi.fn(async () => () => undefined) }));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { useStore } = await import('./store');
const { useWaiting, useWaitingCount } = await import('./waiting');

const seen = { ids: [] as string[], count: -1, tree: 0, dock: 0 };
function Tree() { seen.ids = [...useWaiting()]; seen.tree++; return null; }
function DockProbe() { seen.count = useWaitingCount(); seen.dock++; return null; }

type RunEvent = Parameters<ReturnType<typeof useStore.getState>['handleRunEvent']>[0];
const emit = (id: string, event: Record<string, unknown>) => act(async () =>
  useStore.getState().handleRunEvent({ conversationId: id, runId: `run-${id}`, ...event } as unknown as RunEvent));
const message = (conversationId: string, role: string, status: string) => ({
  id: `${conversationId}-${role}`, conversationId, seq: 1, role, agent: 'claude', model: 'm', effort: null, content: '', items: [], status,
  error: null, usage: null, contextNote: null, attachments: null, createdAt: 1, completedAt: null,
});
const start = (id: string) => emit(id, { type: 'started', userMessage: message(id, 'user', 'done'), assistantMessage: message(id, 'assistant', 'running') });
const approval = { agent: 'claude', kind: 'command', command: 'npm test', options: ['accept', 'decline'] };

const initial = useStore.getState();
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  useStore.setState({ ...initial, conversations: ['a', 'b'].map((id) => ({ id, projectId: 'p', title: id, createdAt: 1, updatedAt: 1 }) as never),
    settings: { 'notify.taskAttention': false, 'notify.taskToast': false, 'notify.native': false } }, true);
  root = createRoot(mountPoint() as unknown as Element);
  await act(async () => root.render(<><Tree /><DockProbe /></>));
});
afterEach(() => act(async () => root.unmount()));

describe('conversaciones que esperan al usuario', () => {
  it('los fragmentos de texto no repintan a quien solo mira las esperas', async () => {
    await start('a');
    await emit('a', { type: 'item', item: { id: 't', kind: 'text', status: 'running', text: '' } });
    const before = { ...seen };
    const runs = useStore.getState().runs;
    for (let i = 0; i < 20; i++) await emit('a', { type: 'delta', itemId: 't', kind: 'text', delta: 'hola ' });
    expect(useStore.getState().runs).not.toBe(runs);
    expect([seen.tree, seen.dock]).toEqual([before.tree, before.dock]);
  });

  it('sigue permisos de varias conversaciones, incluidos los que se relevan con el mismo recuento', async () => {
    await start('a');
    await start('b');
    await emit('a', { type: 'approval', approvalId: 'p1', approval });
    expect([seen.ids, seen.count]).toEqual([['a'], 1]);
    // «a» se resuelve y «b» empieza a esperar en el mismo commit: el recuento no cambia, la conversación sí.
    await act(async () => useStore.setState((s) => ({ runs: {
      ...s.runs, a: { ...s.runs.a, approvals: [] }, b: { ...s.runs.b, approvals: [{ approvalId: 'p2', info: approval as never }] },
    } })));
    expect([seen.ids, seen.count]).toEqual([['b'], 1]);
    await emit('b', { type: 'approvalResolved', approvalId: 'p2' });
    expect([seen.ids, seen.count]).toEqual([[], 0]);
  });

  it('un plan o una pregunta cuentan sin ejecución viva y no se duplican con un permiso', async () => {
    await act(async () => useStore.setState({ pendingInteractions: { a: 1, z: 0 } }));
    expect([seen.ids, seen.count]).toEqual([['a'], 1]);
    await start('a');
    await emit('a', { type: 'approval', approvalId: 'p1', approval });
    expect([seen.ids, seen.count]).toEqual([['a'], 1]);
    await act(async () => useStore.setState({ pendingInteractions: {} }));
    expect(seen.ids).toEqual(['a']);
    // El turno falla con el permiso sin responder: deja de esperar.
    await emit('a', { type: 'finished', status: 'failed', message: { ...message('a', 'assistant', 'failed'), error: 'Fallo' } });
    expect([seen.ids, seen.count]).toEqual([[], 0]);
  });
});
