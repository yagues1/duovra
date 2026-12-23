// Regresiones de 1.0.36 (bloque 1): caídas del chat y de «Conversaciones archivadas», borradores que se
// perdían y campos de los bots. Se montan los componentes reales sobre un DOM mínimo.
import { act, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, byLabel, fire, hasLabel, installMiniDom, mountPoint, type, type Mounted } from './miniDom';

const transport = vi.hoisted(() => ({ invoke: vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null) }));
vi.mock('../lib/tauriTransport', () => ({ invoke: transport.invoke, listen: vi.fn(async () => () => undefined) }));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => undefined }) }));
// Ajenos a lo que se prueba y dependientes de un navegador de verdad (canvas, animaciones, Radix).
vi.mock('../components/composer/Composer', () => ({ Composer: () => null }));
vi.mock('../components/shell/Background', () => ({ Background: () => null }));
vi.mock('../components/mascot/MascotHost', () => ({ MascotHost: () => null, HERO_SIZE: 1 }));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { useStore } = await import('../state/store');
const { useBots } = await import('../state/bots');
const { botsApi, DEFAULT_CAPABILITIES } = await import('../lib/bots/api');
const { ChatView } = await import('../components/chat/ChatView');
const { default: SessionDialogs } = await import('../components/sessions/SessionDialogs');
const { openSessionDialog, useSessionDialog } = await import('../components/sessions/SessionDialogHost');
const { ErrorBoundary } = await import('../components/ui/ErrorBoundary');
const { BotInspector } = await import('../components/bots/BotInspector');
const { BotRoomInspector } = await import('../components/bots/BotRoomInspector');
const { BotRoomThread } = await import('../components/bots/BotRoomThread');
const { BotThread } = await import('../components/bots/BotThread');
const { BotsView } = await import('../components/bots/BotsView');
const { WorkCard } = await import('../components/bots/WorkCard');

type Message = import('../lib/types').Message;
type Bot = import('../lib/bots/api').Bot;
type BotSummary = import('../lib/bots/api').BotSummary;
type BotRoom = import('../lib/bots/api').BotRoom;
type BotRun = import('../lib/bots/api').BotRun;
type BotTask = import('../lib/bots/api').BotTask;
type BotRoutineProposal = import('../lib/bots/api').BotRoutineProposal;
type BotThreadData = import('../lib/bots/api').BotThread;

const noop = () => undefined;
const storeAtStart = useStore.getState();
const botsAtStart = useBots.getState();
let unmount: (() => void) | null = null;

/** Monta y devuelve cómo volver a renderizar con otras props. */
async function mount(ui: ReactElement) {
  const root = createRoot(mountPoint() as unknown as Element);
  unmount = () => root.unmount();
  await act(async () => root.render(ui));
  return async (next: ReactElement) => { await act(async () => root.render(next)); };
}
const press = (el: Mounted, key: string) => act(async () => { fire(el, 'onKeyDown', { key }); fire(el, 'onKeyUp', { key }); });
const click = (label: string) => act(async () => fire(byLabel(label), 'onClick'));
const write = (el: Mounted, value: string) => act(async () => type(el, value));

beforeEach(() => {
  // Los fallos se comprueban en la pantalla de `ErrorBoundary`; React y ella los repiten en la consola.
  vi.spyOn(console, 'error').mockImplementation(noop);
  transport.invoke.mockReset().mockImplementation(async (command) => (/files|quota/.test(command) ? [] : null));
});
afterEach(async () => {
  await act(async () => unmount?.());
  unmount = null;
  useSessionDialog.setState({ req: null });
  useStore.setState(storeAtStart, true);
  useBots.setState(botsAtStart, true);
  vi.restoreAllMocks();
});

const project = (id: string) => ({ id, name: id, path: `C:/${id}` }) as never;
const conversation = (id: string, projectId: string, patch = {}) => ({
  id, projectId, title: id, draft: '', draftAttachments: [], createdAt: 1, updatedAt: 1, archivedAt: null, ...patch,
}) as never;

const BOT: Bot = {
  id: 'lia', conversationId: 'conv-lia', name: 'Lía', role: 'Investigación', instructions: 'Resume.',
  avatar: { v: 1, shape: 'arch', color: 'jade', detail: 'antenna' }, permissionLevel: 'workspace',
  models: [{ agent: 'claude', model: 'haiku', effort: 'medium' }], folders: [],
  limits: { maxTurnsPerTask: 0, maxTurnsPerDay: 0, maxTaskMinutes: 0, quotaStopPercent: 85 },
  fallbackMode: 'ask', capabilities: { ...DEFAULT_CAPABILITIES }, createdAt: 1,
};
const NOA: Bot = { ...BOT, id: 'noa', name: 'Noa', conversationId: 'conv-noa' };
const summary = (bot: Bot = BOT): BotSummary => ({ bot, task: null, last: null, queued: 0, turnsToday: 0, workDir: 'C:/bots' });
const thread = (patch: Partial<BotThreadData> = {}): BotThreadData => ({ summary: summary(), hasMore: false, messages: [], runs: [], tasks: [], live: null, interactions: [], memories: [], ...patch });
const TASK: BotTask = { id: 't', botId: 'lia', prompt: 'x', attachments: [], state: 'done', waitReason: null, resumeAt: null, modelPosition: 0, summary: null, error: null, grants: 1, grantTurn: 0, createdAt: 1, startedAt: 1, finishedAt: 2 };
const RUN: BotRun = { id: 'r', taskId: 't', messageId: 'm', turn: 1, reason: 'start', agent: 'claude', model: 'haiku', outcome: 'done', autoDenied: 0, startedAt: 1, finishedAt: 2 };
const REPLY = { id: 'm', conversationId: 'conv-lia', role: 'assistant', content: 'Listo', status: 'done', items: [], attachments: [], seq: 1, createdAt: 1 } as unknown as Message;
const ROOM: BotRoom = {
  id: 'sala', name: 'Sala', memberIds: ['lia', 'noa'], mode: 'team', maxHandoffs: 6, leaderName: 'Capi', createdAt: 1, updatedAt: 1, lastMessage: null,
};
const number = () => all(document.body as never).find((el) => el.type === 'number')!;
const openTab = (name: string) => act(async () => fire(all(document.body as never).find((el) => el.attributes.role === 'tab' && el.textContent === name)!, 'onClick'));
const textarea = () => all(document.body as never).find((el) => el.tagName === 'TEXTAREA')!;

const mountBot = () => {
  useBots.setState({ selected: 'lia', bots: [summary(), summary(NOA)], thread: thread() });
  return mount(<BotThread summary={summary()} inspector={false} onInspector={noop} onOpenSoul={noop} onOpenArtifact={noop} onBack={noop} onEdit={noop} onDelete={noop} />);
};
const mountRoom = () => {
  useBots.setState({ selectedRoom: 'sala', bots: [summary(), summary(NOA)], rooms: [ROOM] });
  return mount(<BotRoomThread room={ROOM} roomThread={{ room: ROOM, messages: [], delegations: [], live: {} }} allBots={[BOT, NOA]} liveMap={{}}
    inspector={false} onInspector={noop} onJumpToBot={noop} onOpenArtifact={noop} onBack={noop} />);
};

describe('C1: proyecto sin conversaciones', () => {
  it('pasa de una conversación a un proyecto vacío y vuelve sin romper el orden de los Hooks', async () => {
    useStore.setState({
      projects: [project('lleno'), project('vacio')], conversations: [conversation('c1', 'lleno')],
      messages: { c1: [] }, activeProjectId: 'lleno', activeConversationId: 'c1',
    });
    await mount(<ErrorBoundary area="la conversación"><ChatView intensity="full" /></ErrorBoundary>);
    expect(hasLabel('Conversación')).toBe(true);
    await act(async () => useStore.setState({ activeProjectId: 'vacio', activeConversationId: null }));
    expect(document.body.textContent).not.toContain('No se pudo mostrar');
    expect(hasLabel('Conversación')).toBe(false);
    await act(async () => useStore.setState({ activeProjectId: 'lleno', activeConversationId: 'c1' }));
    expect(document.body.textContent).not.toContain('No se pudo mostrar');
    expect(hasLabel('Conversación')).toBe(true);
  });
});

describe('C2: diálogos de sesiones', () => {
  it('«Conversaciones archivadas» se abre sin bucle y ordena de la más reciente a la más antigua', async () => {
    const p = project('p');
    useStore.setState({
      projects: [p],
      conversations: [conversation('antigua', 'p', { archivedAt: 1 }), conversation('activa', 'p'), conversation('reciente', 'p', { archivedAt: 2 }), conversation('ajena', 'q', { archivedAt: 3 })],
    });
    openSessionDialog({ kind: 'archived', project: p });
    await mount(<ErrorBoundary area="el diálogo"><SessionDialogs /></ErrorBoundary>);
    expect(document.body.textContent).not.toContain('No se pudo mostrar');
    expect(all(document.body as never).filter((el) => el.tagName === 'STRONG').map((el) => el.textContent)).toEqual(['reciente', 'antigua']);
  });

  it('bifurcar se abre aunque el historial no esté cargado', async () => {
    useStore.setState({ projects: [project('p')], conversations: [conversation('c1', 'p')], messages: {} });
    openSessionDialog({ kind: 'fork', purpose: 'regenerate', message: { id: 'm', conversationId: 'c1', seq: 1, role: 'assistant', content: 'Hola' } as never });
    await mount(<ErrorBoundary area="el diálogo"><SessionDialogs /></ErrorBoundary>);
    expect(document.body.textContent).not.toContain('No se pudo mostrar');
    expect(document.body.textContent).toContain('Regenerar respuesta');
  });
});

const inspector = (bot: Bot, extra = {}) => (
  <ErrorBoundary area="Bots"><BotInspector key={bot.id} summary={summary(bot)} onOpenArtifact={noop} onEdit={noop} onClose={noop} {...extra} /></ErrorBoundary>
);

describe('A1: identidad del bot sin hilo cargado', () => {
  it('se muestra sin bucle mientras llega el hilo', async () => {
    useBots.setState({ bots: [summary()], thread: null });
    await mount(inspector(BOT, { initialTab: 'profile' }));
    expect(document.body.textContent).not.toContain('No se pudo mostrar');
    expect(document.body.textContent).toContain('SOUL');
  });

  it('al cambiar de bot la ficha vuelve a empezar en vez de heredar el SOUL del anterior', async () => {
    const quiet = async () => undefined;
    useBots.setState({ loaded: true, bots: [summary(), summary(NOA)], selected: 'lia', load: quiet, loadThread: quiet, loadRoomThread: quiet,
      thread: thread({ tasks: [TASK], runs: [RUN], messages: [REPLY], soulUpdates: [{ messageId: 'm' } as never] }) });
    await mount(<BotsView />);
    await click('Ver SOUL');
    expect(hasLabel('Ficha de Lía')).toBe(true);
    expect(hasLabel('Volver al perfil')).toBe(true);
    await act(async () => useBots.setState({ selected: 'noa' }));
    expect(hasLabel('Ficha de Noa')).toBe(true);
    expect(hasLabel('Volver al perfil')).toBe(false);
  });
});

describe('A2: Escape en la ficha de la sala', () => {
  const save = async (label: string, tab: string, typed: string, key: string) => {
    const update = vi.spyOn(botsApi, 'updateRoomConfig').mockResolvedValue(ROOM as never);
    useBots.setState({ rooms: [ROOM], bots: [summary(), summary(NOA)] });
    await mount(<BotRoomInspector room={ROOM} roomThread={null} allBots={[BOT, NOA]} onAskLeader={noop} onJumpToBot={noop} onOpenArtifact={noop} onDeleted={noop} onClose={noop} />);
    await openTab(tab);
    const field = tab === 'Ajustes' ? number() : byLabel(label);
    await act(async () => field.focus());
    await write(field, typed);
    await press(field, key);
    return { update, field };
  };

  it.each([['Nombre del Líder', 'Equipo', 'Otro', 'Capi'], ['Delegaciones por encargo', 'Ajustes', '9', '6']])('%s: restaura el valor y no guarda', async (label, tab, typed, before) => {
    const { update, field } = await save(label, tab, typed, 'Escape');
    expect(update).not.toHaveBeenCalled();
    expect(field.value).toBe(before);
    // Cancelar una vez no bloquea el siguiente guardado.
    await act(async () => field.focus());
    await write(field, typed);
    await press(field, 'Enter');
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe('A3: escribir mientras se envía', () => {
  it.each(['bot', 'sala'])('%s: conserva lo escrito durante el envío y vacía solo lo enviado', async (where) => {
    let finish: () => void = noop;
    const pending = () => new Promise<never>((resolve) => { finish = () => resolve(null as never); });
    useBots.setState({ load: async () => undefined, loadThread: async () => undefined, loadRoomThread: async () => undefined });
    const room = where === 'sala';
    vi.spyOn(botsApi, 'send').mockImplementation(pending);
    vi.spyOn(botsApi, 'sendRoomMessage').mockImplementation(pending);
    const draft = () => room ? useBots.getState().roomDrafts.sala : useBots.getState().drafts.lia;
    await (room ? mountRoom() : mountBot());
    const input = textarea();
    const setFiles = (files: string[]) => act(async () => { if (room) useBots.getState().setRoomDraft('sala', { files }); else useBots.getState().setDraft('lia', { files }); });

    await setFiles(['a.txt']);
    await write(input, 'primero');
    await click('Enviar');
    await write(input, 'segundo');
    await setFiles(['a.txt', 'b.txt']);
    await act(async () => finish());
    expect(draft()).toMatchObject({ text: 'segundo', files: ['b.txt'] });

    await click('Enviar');
    await act(async () => finish());
    expect(draft()).toMatchObject({ text: '', files: [] });
  });
});

describe('A4: SOUL actualizado durante la edición', () => {
  it('no reinicia el formulario abierto; sin edición, muestra lo nuevo', async () => {
    useBots.setState({ bots: [summary()], thread: thread() });
    const soul = { initialTab: 'profile', initialIdentityView: 'soul' };
    const update = await mount(inspector(BOT, soul));
    await click('Editar SOUL');
    await write(textarea(), 'Mi texto');
    await update(inspector({ ...BOT, instructions: 'Cambio del bot' }, soul));
    expect(textarea().value).toBe('Mi texto');
    await click('Cancelar');
    expect(document.body.textContent).toContain('Cambio del bot');
    await update(inspector({ ...BOT, instructions: 'Otro cambio' }, soul));
    await click('Editar SOUL');
    expect(textarea().value).toBe('Otro cambio');
  });

  it('al guardar un campo no revierte lo que el bot cambió en el otro', async () => {
    const save = vi.spyOn(botsApi, 'update').mockResolvedValue(undefined);
    useBots.setState({ bots: [summary()], thread: thread(), load: async () => undefined });
    const soul = { initialTab: 'profile', initialIdentityView: 'soul' };
    const update = await mount(inspector(BOT, soul));
    await click('Editar SOUL');
    await write(all(document.body as never).find((el) => el.tagName === 'INPUT')!, 'Revisión');
    await update(inspector({ ...BOT, instructions: 'Cambio del bot' }, soul));
    await act(async () => fire(all(document.body as never).find((el) => el.tagName === 'FORM')!, 'onSubmit'));
    expect(save).toHaveBeenCalledWith('lia', expect.objectContaining({ role: 'Revisión', instructions: 'Cambio del bot' }));
  });
});

describe('Intervalo de las rutinas', () => {
  /** Teclea cifra a cifra sobre lo que muestre el campo en cada momento. */
  const keys = async (digits: string) => {
    await act(async () => number().focus());
    await write(number(), '');
    for (const digit of digits) await write(number(), number().value + digit);
  };

  it('nueva rutina: teclear 45 deja 45 y el mínimo se aplica al salir', async () => {
    useBots.setState({ bots: [summary()], thread: thread() });
    await mount(inspector(BOT, { initialTab: 'routines' }));
    await click('Nueva rutina');
    await act(async () => type(byLabel('Frecuencia'), 'interval'));
    await keys('45');
    expect(number().value).toBe('45');
    await act(async () => number().blur());
    expect(number().value).toBe('45');
    await keys('4');
    await act(async () => number().blur());
    expect(number().value).toBe('15');
  });

  it('propuesta: teclear 45 y activar guarda 45', async () => {
    const accept = vi.spyOn(botsApi, 'acceptProposal').mockResolvedValue(null as never);
    const proposal: BotRoutineProposal = { id: 'pr', botId: 'lia', messageId: 'm', name: 'Revisar', prompt: 'Revisa', kind: 'interval', intervalMinutes: 60, scheduleTime: null, watchTarget: null, status: 'pending', routineId: null, createdAt: 1 };
    await mount(<WorkCard task={TASK} runs={[RUN]} summary={summary()} thread={thread({ proposals: [proposal] })} />);
    await click('Ajustar');
    await keys('45');
    await click('Activar rutina');
    expect(accept).toHaveBeenCalledWith('pr', expect.objectContaining({ intervalMinutes: 45 }));
  });
});

describe('Escape en las menciones', () => {
  it.each(['bot', 'sala'])('%s: cierra la lista y no reaparece al soltar la tecla; vuelve al seguir escribiendo', async (where) => {
    await (where === 'sala' ? mountRoom() : mountBot());
    const input = textarea();
    const open = () => all(document.body as never).some((el) => el.attributes.role === 'listbox');
    await write(input, '@N');
    expect(open()).toBe(true);
    await press(input, 'Escape');
    expect(open()).toBe(false);
    await write(input, '@No');
    expect(open()).toBe(true);
  });
});
