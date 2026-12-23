// Control de envío del compositor (1.0.37), montado de verdad sobre el DOM mínimo y con el store real.
import { act, createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, byLabel, fire, hasLabel, installMiniDom, mountPoint, type, type Mounted } from '../../test/miniDom';
import type { AgentId, Conversation, QueueEntry, RunView } from '../../lib/types';

const invoke = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null));
vi.mock('../../lib/tauriTransport', () => ({ invoke, listen: vi.fn(async () => () => undefined) }));

installMiniDom();
/** El DOM mínimo no propaga eventos: se guardan los oyentes de `window` para simular Escape. */
const onWindow = new Map<string, Set<(event: unknown) => void>>();
Object.assign(globalThis, {
  CSS: { supports: () => true, escape: (value: string) => value },
  addEventListener: (name: string, run: (event: unknown) => void) => void (onWindow.get(name) ?? onWindow.set(name, new Set()).get(name)!).add(run),
  removeEventListener: (name: string, run: (event: unknown) => void) => void onWindow.get(name)?.delete(run),
});
Object.assign(document, { addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true });
Object.assign(document.documentElement, { dataset: { animations: 'off' } });
Object.assign(globalThis.HTMLElement.prototype, { getAnimations: () => [], cloneNode: () => document.createElement('div'), replaceChildren: () => undefined });

const { createRoot } = await import('react-dom/client');
const { Composer } = await import('./Composer');
const { useStore } = await import('../../state/store');
const { setLocale } = await import('../../i18n');

const CID = 'c1';
const model = (id: string) => ({ id, label: id, efforts: [], defaultEffort: null, isDefault: true });
const run = (agent: AgentId, over: Partial<RunView> = {}): RunView => ({
  runId: 'r1', conversationId: CID, messageId: 'm1', agent, model: `modelo-${agent}`, items: [], usage: null, approvals: [], startedAt: 0, ready: true, steerable: agent === 'codex', ...over,
});
const entry = (id: string, state: QueueEntry['state'] = 'pending') => ({
  id, projectId: 'p1', position: 0, state, detail: null, messageId: null, createdAt: 0,
  input: { request: { conversationId: CID, agent: 'claude', model: 'modelo-claude', effort: null, text: `encargo ${id}`, attachments: [] },
    target: { accountId: null, label: 'CLI' }, attachments: [], captureError: null, effectiveEffort: null },
}) as unknown as QueueEntry;

// Responden `false` (no enviado): el borrador se conserva y cada prueba puede repetir el envío.
const send = vi.fn(async () => false);
const steer = vi.fn(async () => false);
const cancel = vi.fn(async () => undefined);
const redirectQueued = vi.fn(async () => true);
const toast = vi.fn();
let root: { unmount: () => void } | undefined;

async function mount({ agent = 'claude', active, draft = '', settings = {}, entries = [] }: {
  agent?: AgentId; active?: RunView; draft?: string; settings?: Record<string, unknown>; entries?: QueueEntry[];
} = {}) {
  const conv = { id: CID, projectId: 'p1', title: 'Prueba', draft, lastAgent: agent, updatedAt: 0 } as unknown as Conversation;
  useStore.setState({
    conversations: [conv], activeConversationId: CID, messages: { [CID]: [] }, runs: active ? { [CID]: active } : {},
    queues: { [CID]: { entries, pauseReason: null } as never }, settings,
    prefs: { [CID]: { agent, model: `modelo-${agent}`, effort: null } } as never,
    catalogs: Object.fromEntries((['claude', 'codex', 'google'] as const).map((id) => [id, { models: [model(`modelo-${id}`)] }])) as never,
    capabilities: { claude: 'loading', codex: 'loading', google: 'loading' } as never,
    send: send as never, steer, cancel, redirectQueued, toast: toast as never, saveDraft: () => undefined, refreshCapabilities: (async () => undefined) as never,
    setSetting: (async (key: string, value: unknown) => useStore.setState((s) => ({ settings: { ...s.settings, [key]: value } }))) as never,
  });
  const next = createRoot(mountPoint() as unknown as Element);
  root = next;
  await act(async () => next.render(
    <Composer conv={conv} attachments={[]} setAttachments={() => undefined} activity={{ activity: 'idle' } as never} inputRef={createRef()} />,
  ));
}

const field = () => byLabel('Mensaje');
const press = (patch: Record<string, unknown>) => act(async () => fire(field(), 'onKeyDown', { nativeEvent: { isComposing: false, key: patch.key }, key: 'Enter', ...patch }));
const click = (label: string) => act(async () => fire(byLabel(label), 'onClick'));
const mode = () => all(document as never).find((el) => el.attributes.class === 'send-split')?.getAttribute('data-mode');
const menu = () => all(document as never).filter((el) => el.attributes.role === 'menuitemradio' && el.attributes.class?.includes('send-option'));
const option = (title: string) => menu().find((el) => el.textContent.startsWith(title)) as Mounted;
const escape = () => act(async () => { for (const listener of [...onWindow.get('keydown') ?? []]) listener({ key: 'Escape', preventDefault: () => undefined, stopPropagation: () => undefined }); });

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(Date, 'now').mockReturnValue(1_000_000); });
afterEach(async () => {
  await act(async () => root?.unmount());
  setLocale('es');
  vi.restoreAllMocks();
});

describe('control de envío del compositor', () => {
  it('en reposo solo hay Enviar, deshabilitado sin texto', async () => {
    await mount();
    expect(hasLabel('Detener la ejecución')).toBe(false);
    expect(hasLabel('Cambiar cómo se envía')).toBe(false);
    expect(byLabel('Enviar mensaje').hasAttribute('disabled')).toBe(true);
    await act(async () => type(field(), 'Hola'));
    expect(byLabel('Enviar mensaje').hasAttribute('disabled')).toBe(false);
    await press({});
    expect(send).toHaveBeenCalledWith(CID, 'Hola', [], undefined);
  });

  it('ejecutando sin texto: solo Detener, con icono y nombre accesible, y detiene una vez', async () => {
    await mount({ active: run('claude') });
    expect(hasLabel('Enviar mensaje')).toBe(false);
    expect(mode()).toBe('stop');
    expect(byLabel('Cambiar cómo se envía').hasAttribute('disabled')).toBe(true);
    expect(byLabel('Detener la ejecución').textContent).not.toContain('Detener');
    expect(all(document as never).find((el) => el.attributes.class === 'send-tip')!.textContent).toBe('Detener la ejecuciónEsc');
    await click('Detener la ejecución');
    expect(cancel).toHaveBeenCalledExactlyOnceWith(CID);
    await act(async () => useStore.setState({ runs: { [CID]: run('claude', { stopping: true }) } }));
    expect(byLabel('Deteniendo…').hasAttribute('disabled')).toBe(true);
  });

  it('al escribir, el mismo botón pasa de Detener a la acción elegida y al vaciar el texto vuelve', async () => {
    await mount({ active: run('claude') });
    const button = byLabel('Detener la ejecución');
    await act(async () => type(field(), 'Cambia el plan'));
    expect(mode()).toBe('redirect');
    expect(byLabel('Redirigir')).toBe(button);
    expect(hasLabel('Detener la ejecución')).toBe(false);
    await act(async () => fire(button, 'onClick'));
    expect(cancel).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
    await act(async () => type(field(), ''));
    expect(byLabel('Detener la ejecución')).toBe(button);
    expect(mode()).toBe('stop');
  });

  it('con texto se detiene con Escape o desde el menú, sin enviar ni perder el borrador', async () => {
    await mount({ active: run('claude'), draft: 'Texto' });
    await press({ key: 'Escape' });
    expect(cancel).toHaveBeenCalledExactlyOnceWith(CID);
    await click('Cambiar cómo se envía');
    const stop = all(document as never).find((el) => el.attributes.role === 'menuitem' && el.textContent.startsWith('Detener la ejecución'))!;
    await act(async () => fire(stop, 'onClick'));
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(byLabel('Cambiar cómo se envía').getAttribute('aria-expanded')).toBe('false');
    expect(send).not.toHaveBeenCalled();
    expect((field() as unknown as { value: string }).value).toBe('Texto');
  });

  it('Escape no detiene nada en reposo, mientras se mantiene pulsado ni si antes cierra la búsqueda del chat', async () => {
    await mount({ draft: 'Texto' });
    await press({ key: 'Escape' });
    await act(async () => useStore.setState({ runs: { [CID]: run('claude') } }));
    await press({ key: 'Escape', repeat: true });
    await act(async () => useStore.setState({ chatFind: { conversationId: CID, query: '', request: 1 } }));
    await press({ key: 'Escape' });
    await act(async () => useStore.setState({ chatFind: null }));
    expect(cancel).not.toHaveBeenCalled();
  });

  it('ejecutando con texto: Enter redirige y Ctrl+Enter encola', async () => {
    await mount({ active: run('claude'), draft: 'Cambia el plan' });
    expect(all(document as never).filter((el) => el.attributes.class === 'send-split')).toHaveLength(1);
    await click('Redirigir');
    await press({});
    await press({ ctrlKey: true });
    expect(send.mock.calls).toEqual([
      [CID, 'Cambia el plan', [], { interrupt: true }],
      [CID, 'Cambia el plan', [], { interrupt: true }],
      [CID, 'Cambia el plan', [], undefined],
    ]);
    await press({ shiftKey: true });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('el menú abre desde la flecha, Escape lo cierra y devuelve el foco sin detener el turno', async () => {
    await mount({ active: run('claude'), draft: 'Texto' });
    const arrow = byLabel('Cambiar cómo se envía');
    expect(arrow.getAttribute('aria-expanded')).toBe('false');
    await click('Cambiar cómo se envía');
    expect(arrow.getAttribute('aria-expanded')).toBe('true');
    expect(menu().map((el) => el.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    await escape();
    expect(arrow.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(arrow);
    expect(cancel).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('elegir otra opción cambia la acción principal, se recuerda y no envía nada', async () => {
    await mount({ active: run('claude'), draft: 'Texto' });
    await click('Cambiar cómo se envía');
    await act(async () => fire(option('Encolar'), 'onClick'));
    expect(useStore.getState().settings['composer.duringRun']).toBe('queue');
    expect(send).not.toHaveBeenCalled();
    expect(hasLabel('Encolar')).toBe(true);
    await press({});
    expect(send).toHaveBeenLastCalledWith(CID, 'Texto', [], undefined);
    await press({ ctrlKey: true });
    expect(send).toHaveBeenLastCalledWith(CID, 'Texto', [], { interrupt: true });
  });

  it('un turno de Google no admite redirigir: la acción es Encolar, el menú dice por qué y el atajo no corta nada', async () => {
    await mount({ agent: 'claude', active: run('google'), draft: 'Texto' });
    expect(hasLabel('Encolar')).toBe(true);
    await click('Cambiar cómo se envía');
    const blocked = option('Redirigir');
    expect(blocked.getAttribute('aria-disabled')).toBe('true');
    expect(blocked.textContent).toContain('no admite redirigir');
    await act(async () => fire(blocked, 'onClick'));
    expect(useStore.getState().settings['composer.duringRun']).toBeUndefined();
    await press({ ctrlKey: true });
    expect(send).not.toHaveBeenCalled();
    expect(toast.mock.calls.at(-1)?.[0]).toContain('no admite redirigir');
    await press({});
    expect(send).toHaveBeenCalledWith(CID, 'Texto', [], undefined);
  });

  it('Codex ofrece Enviar ya; con otro agente en el turno, Alt+Enter lo explica y nunca encola en silencio', async () => {
    await mount({ agent: 'codex', active: run('codex'), draft: 'Texto' });
    await click('Cambiar cómo se envía');
    expect(menu()).toHaveLength(3);
    await escape();
    await press({ altKey: true });
    expect(steer).toHaveBeenCalledWith('r1', 'Texto', []);
    await act(async () => useStore.setState({ runs: { [CID]: run('claude') } }));
    await press({ altKey: true });
    expect(steer).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(toast.mock.calls.at(-1)?.[0]).toContain('no admite mensajes dentro del turno');
  });

  it('un encargo se envía ya sin retirarlo antes de la cola; con Google en marcha se explica por qué no', async () => {
    await mount({ active: run('claude'), entries: [entry('a')] });
    await click('Redirigir ya el encargo 1');
    expect(redirectQueued).toHaveBeenCalledExactlyOnceWith(CID, 'a');
    expect(invoke.mock.calls.some(([cmd]) => cmd === 'update_message_queue')).toBe(false);
    await act(async () => useStore.setState({ runs: { [CID]: run('google') } }));
    const button = all(document as never).find((el) => el.attributes['data-action'] === 'redirect')!;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await act(async () => fire(button, 'onClick'));
    expect(redirectQueued).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls.at(-1)?.[0]).toContain('no admite redirigir');
  });

  it('en inglés tiene los mismos nombres accesibles y ningún elemento usa `title`', async () => {
    setLocale('en');
    await mount({ agent: 'codex', active: run('codex'), draft: 'Text' });
    await click('Change how it is sent');
    expect(all(document as never).some((el) => el.attributes.role === 'menuitem' && el.textContent.startsWith('Stop the run'))).toBe(true);
    expect(menu().map((el) => el.textContent.match(/^(Redirect|Queue|Send now)/)?.[0])).toEqual(['Redirect', 'Queue', 'Send now']);
    expect(all(document as never).filter((el) => el.hasAttribute('title'))).toEqual([]);
  });
});
