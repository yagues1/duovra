// 1.0.36 · La mascota de cada conversación en la barra lateral refleja su estado real, sin repetir avisos.
// Se monta la fila real sobre el DOM mínimo y se mueve con los eventos del backend.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, installMiniDom, mountPoint, type Mounted } from '../../test/miniDom';
import type { AgentId, Conversation, Message, MessageStatus, TimelineItem } from '../../lib/types';

vi.mock('../../lib/tauriTransport', () => ({ invoke: vi.fn(async () => null), listen: vi.fn(async () => () => undefined) }));
// El dibujo ya lo cubre `mascot-design.test.tsx`; aquí importan el agente, el estado y el tamaño pedidos.
const drawn = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('../mascot/engine/characters', () => ({
  createCharacter: () => { throw new Error('la barra lateral solo usa poses fijas'); },
  fixedCharacter: (...args: unknown[]) => { drawn.calls.push(args); return document.createElement('svg'); },
}));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { useStore } = await import('../../state/store');
const { useActivityCenter } = await import('../../state/activityCenter');
const { setLocale } = await import('../../i18n');
const { ConversationRow } = await import('./Sidebar');

const conv = (over: Partial<Conversation> = {}): Conversation => ({
  id: 'c1', projectId: 'p1', title: 'Pagos', createdAt: 1, updatedAt: 1, lastAgent: 'claude', lastModel: null, lastEffort: null, draft: '', started: true, ...over,
});
const message = (id: string, role: 'user' | 'assistant', agent: AgentId, status: MessageStatus): Message => ({
  id, conversationId: 'c1', seq: 1, role, agent, model: 'modelo', effort: null, content: '', items: [], status,
  error: null, usage: null, contextNote: null, attachments: null, createdAt: 1, completedAt: null,
} as unknown as Message);
type RunEvent = Parameters<ReturnType<typeof useStore.getState>['handleRunEvent']>[0];

let root: ReturnType<typeof createRoot>;
let host: Mounted;
const mount = (c = conv()) => act(async () => {
  useStore.setState({ conversations: [c] });
  root.render(<ConversationRow conv={c} open={false} menuId="m" onMenu={() => undefined} />);
});
const emit = (...events: Record<string, unknown>[]) => act(async () => {
  for (const e of events) useStore.getState().handleRunEvent({ conversationId: 'c1', runId: 'r1', ...e } as unknown as RunEvent);
});
const start = (agent: AgentId = 'codex', runId = 'r1') => emit({
  type: 'started', runId, renamedTitle: null, userMessage: message(`u-${runId}`, 'user', agent, 'done'), assistantMessage: message(`a-${runId}`, 'assistant', agent, 'running'),
});
const finish = (status: MessageStatus, agent: AgentId = 'codex') => emit({ type: 'finished', status, message: message('a-r1', 'assistant', agent, status) });
const item = (over: Partial<TimelineItem>) => emit({ type: 'item', item: { id: 'i1', kind: 'command', status: 'running', command: 'npm test', ...over } });
const asks = (count: number) => emit({ type: 'pendingInteractions', data: [{ conversationId: 'c1', count }] });
const approval = { type: 'approval', approvalId: 'ap1', approval: { agent: 'codex', kind: 'command', command: 'npm i', cwd: '', reason: null, options: ['accept', 'decline'] } };

const mascots = () => all(host).filter((n) => n.attributes.class === 'mascot');
const pose = () => { const m = mascots(); expect(m).toHaveLength(1); return [m[0].attributes['data-agent'], m[0].attributes['data-s']]; };
/** Lo que oye un lector de pantalla en el botón de la fila (sin lo que va con `aria-hidden`). */
const heard = () => {
  const read = (n: Mounted): string => n.attributes?.['aria-hidden'] === 'true' ? '' : n.nodeType === 3 ? n.nodeValue ?? '' : (n.childNodes as Mounted[]).map(read).join(' ');
  return read(all(host).find((n) => n.attributes.class === 'tree-conv')!).replace(/\s+/g, ' ').trim();
};
const seen = () => all(host).find((n) => n.attributes.class?.startsWith('tree-conv-time'))!.textContent;

const atStart = useStore.getState();
beforeEach(() => {
  setLocale('es');
  drawn.calls = [];
  useStore.setState({ ...atStart, activeConversationId: 'otra', view: 'chat', settings: { 'notify.taskAttention': false, 'notify.taskToast': false, 'notify.native': false } }, true);
  useActivityCenter.setState({ recent: [] });
  host = mountPoint();
  root = createRoot(host as unknown as Element);
});
afterEach(async () => { await act(async () => root.unmount()); });

describe('mascota de la conversación en la barra lateral', () => {
  it('reposo: la mascota del último agente, fija a 18 px y sin aviso', async () => {
    await mount();
    expect(pose()).toEqual(['claude', 'idle']);
    expect(mascots()[0].attributes).toHaveProperty('data-static');
    expect(drawn.calls).toEqual([['claude', 'idle', 18]]);
    expect(heard()).not.toMatch(/Error|Espera|Claude/);
  });

  it('trabajando: prepara, piensa, ejecuta y escribe con el agente del turno', async () => {
    await mount();
    await start();
    expect(pose()).toEqual(['codex', 'preparing']);
    await emit({ type: 'runReady', steerable: false });
    expect(pose()).toEqual(['codex', 'thinking']);
    await item({});
    expect(pose()).toEqual(['codex', 'command']);
    expect(seen()).toBe('activo');
    await item({ status: 'completed' });
    await emit({ type: 'item', item: { id: 'w1', kind: 'text', status: 'running', text: 'Listo' } });
    expect(pose()).toEqual(['codex', 'streaming']);
  });

  it('una acción fallida con el turno en curso no se pinta como error', async () => {
    await mount();
    await start();
    await item({ status: 'failed' });
    expect(pose()).toEqual(['codex', 'thinking']);
    expect(heard()).not.toContain('Error');
  });

  it('permiso pendiente: halo de aviso, un solo texto y vuelta al trabajo al resolverlo', async () => {
    await mount();
    await start();
    await item({});
    await emit(approval);
    expect(pose()).toEqual(['codex', 'permission']);
    expect(seen()).toBe('permiso');
    expect(heard()).toBe('Codex Esperando autorización Pagos');
    await emit({ type: 'approvalResolved', approvalId: 'ap1', decision: 'accept' });
    expect(pose()).toEqual(['codex', 'command']);
  });

  it('pregunta o plan pendiente: espera con y sin turno en curso, anunciada una vez', async () => {
    await mount();
    await asks(1);
    expect(pose()).toEqual(['claude', 'permission']);
    expect(seen()).toBe('espera');
    expect(heard()).toBe('Espera tu respuesta Pagos');
    await start();
    expect(pose()).toEqual(['codex', 'permission']);
    await asks(0);
    expect(pose()).toEqual(['codex', 'preparing']);
  });

  it('error: el turno fallido se ve aunque la conversación no esté abierta y lo retira el siguiente', async () => {
    await mount();
    await start();
    await finish('failed');
    expect(pose()).toEqual(['codex', 'error']);
    expect(heard()).toMatch(/^Error Pagos/);
    await start('claude', 'r2');
    expect(pose()).toEqual(['claude', 'preparing']);
    expect(heard()).not.toContain('Error');
  });

  it.each(['done', 'cancelled', 'interrupted'] as const)('turno %s: vuelve al reposo', async (status) => {
    await mount();
    await start();
    await finish(status);
    expect(pose()[1]).toBe('idle');
    expect(heard()).not.toContain('Error');
  });

  it('el resultado sin guardar es error y la parada pedida, cancelación', async () => {
    await mount();
    await start();
    await act(async () => useStore.setState((s) => ({ runs: { c1: { ...s.runs.c1, stopping: true } } })));
    expect(pose()).toEqual(['codex', 'cancelled']);
    await emit({ type: 'persistencePending', items: [] });
    expect(pose()).toEqual(['codex', 'error']);
    expect(heard()).toBe('Codex Guardando resultado… Pagos');
  });

  it('sin agente o con origen propio, el reposo conserva su icono; el estado manda sobre el origen', async () => {
    await mount(conv({ lastAgent: null }));
    expect(mascots()).toHaveLength(0);
    await mount(conv({ origin: { kind: 'fork' } as unknown as Conversation['origin'] }));
    expect(mascots()).toHaveLength(0);
    expect(heard()).toContain('Bifurcada');
    await asks(1);
    expect(pose()).toEqual(['claude', 'permission']);
  });
});
