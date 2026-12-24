// Las tres vistas de la mesa de revisión montadas de verdad sobre el DOM mínimo, con el IPC simulado.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, byLabel, fire, hasLabel, installMiniDom, mountPoint } from '../../test/miniDom';

const transport = vi.hoisted(() => ({ invoke: vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null) }));
vi.mock('../../lib/tauriTransport', () => ({ invoke: transport.invoke, listen: vi.fn(async () => () => undefined) }));
vi.mock('../livepreview/LivePreview', () => ({ default: () => null }));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { useStore } = await import('../../state/store');
const { useDialog } = await import('../ui/Dialog');
const { openFileTab } = await import('../chat/Markdown');
const { openDiffTab, openTerminalTab } = await import('../chat/TimelineItems');
const { Workbench } = await import('./Workbench');
type Message = import('../../lib/types').Message;
type TimelineItem = import('../../lib/types').TimelineItem;

const start = useStore.getState();
const text = () => document.body.textContent ?? '';
let unmount: (() => void) | null = null;
let entries: { path: string; index: string; worktree: string }[] = [];
let repository = true;

const change = (path: string, sign: string) => ({ path: `C:/demo/${path}`, kind: 'update' as const, diff: `@@ -1 +1 @@\n-antes\n+${sign}\n` });
const failing: TimelineItem = { id: 'k2', kind: 'command', status: 'completed', command: 'npm test', exitCode: 1, output: 'salida completa del fallo', durationMs: 1500, cwd: 'C:/demo' };
const message = (id: string, seq: number, items: TimelineItem[]) => ({ id, conversationId: 'c', seq, role: 'assistant', agent: 'claude', content: '', items, status: 'done', createdAt: seq * 60_000 }) as unknown as Message;
const MESSAGES = [
  message('m1', 1, [{ id: 'e0', kind: 'file_change', status: 'completed', changes: [change('viejo.ts', 'del-turno-uno')] }]),
  message('m2', 2, [{ id: 'k1', kind: 'command', status: 'completed', command: 'git status', exitCode: 0, output: 'limpio' }, failing,
    { id: 'e1', kind: 'file_change', status: 'completed', changes: [change('src/a.ts', 'cambio-a'), change('src/b.ts', 'cambio-b')] }]),
];

async function mount(active: string | null = null, messages = MESSAGES) {
  useStore.setState({
    projects: [{ id: 'p', name: 'Demo', path: 'C:/demo' }] as never, activeProjectId: 'p', activeConversationId: 'c',
    conversations: [{ id: 'c', projectId: 'p', title: 'Hilo' }] as never, messages: { c: messages }, panel: { open: true, tabs: [], active },
  });
  const root = createRoot(mountPoint() as unknown as Element);
  unmount = () => root.unmount();
  await act(async () => root.render(<Workbench mode="inline" />));
  await settle();
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 90)); });
const click = async (label: string) => { await act(async () => fire(byLabel(label), 'onClick')); await settle(); };
const tab = (name: string) => act(async () => fire(all(document.body as never).find((el) => el.attributes.role === 'tab' && el.textContent.startsWith(name))!, 'onClick'));
const row = (name: string) => act(async () => fire(all(document.body as never).find((el) => el.attributes.class?.startsWith('desk-row') && el.textContent.includes(name))!, 'onClick'));
const calls = (command: string) => transport.invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args as Record<string, unknown>);

beforeEach(() => {
  entries = [{ path: 'src/a.ts', index: '.', worktree: 'M' }, { path: 'nota.txt', index: '.', worktree: '?' }];
  repository = true;
  transport.invoke.mockReset().mockImplementation(async (command, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (command === 'workspace_git_status') return { repository, branch: 'feat/x', initial: false, limited: false, entries: entries.filter((e) => a.untracked === null || (e.worktree === '?') === a.untracked) };
    if (command === 'workspace_git_diff') return { diff: `@@ -1 +1 @@\n-x\n+git-${a.path}\n`, limited: false };
    if (command === 'workspace_read') return { path: `C:/demo/${a.path}`, relative: String(a.path), revision: '1', size: 9, truncated: false, binary: false, content: '# Título\n\nTexto del documento' };
    if (command === 'workspace_open_external') return 'reveal';
    return null;
  });
});
afterEach(async () => {
  await act(async () => unmount?.());
  unmount = null;
  useStore.setState(start, true);
  useDialog.setState({ req: null });
});

describe('Cambios', () => {
  it('se abre en el turno actual con el primer diff delante', async () => {
    await mount();
    expect(text()).toContain('cambio-a');
    expect(text()).not.toContain('del-turno-uno');
    await row('b.ts');
    expect(text()).toContain('cambio-b');
  });
  it('un diff de un turno anterior abierto desde el chat dice de cuándo es y permite volver', async () => {
    await mount();
    await act(async () => openDiffTab(MESSAGES[0].items![0].changes![0]));
    expect(text()).toContain('del-turno-uno');
    expect(text()).toContain('Cambios del turno de las');
    await click('Volver al turno actual');
    expect(text()).toContain('cambio-a');
    expect(text()).not.toContain('Cambios del turno de las');
  });
  it('sin cambios en el último turno enseña los de Git; sin repositorio, una línea y los últimos archivos', async () => {
    const quiet = [...MESSAGES, message('m3', 3, [])];
    await mount(null, quiet);
    expect(text()).toContain('git-src/a.ts');
    await act(async () => unmount?.());
    repository = false; entries = [];
    await mount(null, quiet);
    expect(text()).toContain('El último turno no cambió archivos.');
    expect(text()).toContain('Últimos archivos tocados');
    expect(all(document.body as never).some((el) => el.attributes.class === 'desk-split')).toBe(false);
  });
  it('descarta solo tras confirmar y solo la ruta elegida', async () => {
    await mount();
    await act(async () => fire(byLabel('Descartar cambios de a.ts'), 'onClick'));
    expect(useDialog.getState().req).toMatchObject({ danger: true, title: '¿Descartar los cambios de a.ts?' });
    await act(async () => useDialog.getState().req!.resolve(null));
    expect(calls('workspace_git_apply')).toEqual([]);
    await act(async () => fire(byLabel('Descartar cambios de a.ts'), 'onClick'));
    await act(async () => useDialog.getState().req!.resolve(true));
    expect(calls('workspace_git_apply')).toEqual([{ projectId: 'p', action: 'discard', paths: ['src/a.ts'] }]);
    // `b.ts` ya no tiene cambios en Git: no hay nada que descartar.
    await row('b.ts');
    expect(hasLabel('Descartar cambios de b.ts')).toBe(false);
  });
  it('abre fuera de Duovra y avisa si solo puede mostrar la carpeta', async () => {
    await mount();
    await click('Abrir a.ts en el editor del sistema');
    expect(calls('workspace_open_external')).toEqual([{ projectId: 'p', path: 'src/a.ts' }]);
    expect(useStore.getState().toasts.at(-1)?.text).toContain('Se muestra en su carpeta');
  });
});

describe('Vista previa', () => {
  it('un archivo citado en el chat se abre aquí con su Markdown renderizado', async () => {
    await mount();
    await act(async () => openFileTab('README.md'));
    await settle();
    expect(calls('workspace_read')[0]).toMatchObject({ projectId: 'p' });
    expect(all(document.body as never).some((el) => el.tagName === 'H1' && el.textContent === 'Título')).toBe(true);
    await click('Ver código');
    // El DOM mínimo no interpreta `dangerouslySetInnerHTML`: basta con que aparezcan las líneas numeradas.
    expect(all(document.body as never).some((el) => el.attributes.class === 'code-view selectable')).toBe(true);
    expect(hasLabel('Copiar ruta')).toBe(true);
    await click('Cerrar README.md');
    expect(text()).toContain('Pulsa un archivo citado en el chat para verlo aquí.');
    expect(text()).toContain('a.ts');
  });
});

describe('Salidas', () => {
  it('lista los comandos, filtra los fallidos y enseña la salida completa', async () => {
    await mount('outputs');
    expect(text()).toContain('git status');
    expect(text()).toContain('salida completa del fallo');
    expect(text()).toContain('código 1');
    await act(async () => fire(all(document.body as never).find((el) => el.attributes.role === 'radio' && el.textContent.startsWith('Con error'))!, 'onClick'));
    expect(text()).not.toContain('git status');
    expect(hasLabel('Copiar salida')).toBe(true);
  });
  it('un comando abierto desde el chat queda seleccionado aunque el filtro lo ocultara', async () => {
    await mount('outputs');
    await act(async () => fire(all(document.body as never).find((el) => el.attributes.role === 'radio' && el.textContent.startsWith('Con error'))!, 'onClick'));
    await act(async () => openTerminalTab(MESSAGES[1].items![0]));
    expect(text()).toContain('limpio');
  });
});

it('cada pestaña recuerda lo que se estaba viendo', async () => {
  await mount();
  await act(async () => openFileTab('README.md'));
  await settle();
  await tab('Cambios');
  expect(useStore.getState().panel.active).toBe('git');
  await tab('Vista previa');
  expect(useStore.getState().panel.active).toMatch(/^file:p:/);
});
