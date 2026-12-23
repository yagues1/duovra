// Regresiones de 1.0.36 (bloque 3): una carga o un error nunca se pintan como «vacío», nada se guarda sobre
// datos que no llegaron a leerse y ningún aviso ni fallo se pierde en silencio.
import { act, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, byLabel, fire, installMiniDom, mountPoint, type, type Mounted } from './miniDom';

const transport = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null),
  emit: null as null | ((payload: unknown) => void),
}));
vi.mock('../lib/tauriTransport', () => ({
  invoke: transport.invoke,
  listen: vi.fn(async (_channel: string, handler: (event: { payload: unknown }) => void) => {
    transport.emit = (payload) => handler({ payload });
    return () => undefined;
  }),
}));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => undefined }) }));
vi.mock('../components/composer/Composer', () => ({ Composer: () => null }));
vi.mock('../components/shell/Background', () => ({ Background: () => null }));
vi.mock('../components/mascot/MascotHost', () => ({ MascotHost: () => null, HERO_SIZE: 1 }));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { useStore } = await import('../state/store');
const { subscribeBotEvents, useBots } = await import('../state/bots');
const { botsApi, DEFAULT_BOT_GLOBAL_SETTINGS, DEFAULT_CAPABILITIES } = await import('../lib/bots/api');
const { ChatView } = await import('../components/chat/ChatView');
const { BootError } = await import('../components/shell/BootError');
const { BotsSettingsSection } = await import('../components/settings/BotsSettings');
const { DialogHost, useDialog } = await import('../components/ui/Dialog');
const { ArtifactViewer } = await import('../components/bots/ArtifactViewer');
const { BotCreator } = await import('../components/bots/BotCreator');
const { BotInspector } = await import('../components/bots/BotInspector');
const { BotRoomAssistant } = await import('../components/bots/BotRoomAssistant');
const { BotRoomInspector } = await import('../components/bots/BotRoomInspector');
const { BotRoomThread } = await import('../components/bots/BotRoomThread');
const { DeleteBot } = await import('../components/bots/BotsView');

type Bot = import('../lib/bots/api').Bot;
type BotRoom = import('../lib/bots/api').BotRoom;
type BotSummary = import('../lib/bots/api').BotSummary;
type BotThreadData = import('../lib/bots/api').BotThread;
type TeamMessage = import('../lib/bots/api').TeamMessage;

const noop = () => undefined;
const storeAtStart = useStore.getState();
const botsAtStart = useBots.getState();
let unmount: (() => void) | null = null;

async function mount(ui: ReactElement) {
  const root = createRoot(mountPoint() as unknown as Element);
  unmount = () => root.unmount();
  await act(async () => root.render(ui));
}
const click = (label: string) => act(async () => fire(byLabel(label), 'onClick'));
const body = () => document.body.textContent ?? '';
const elements = () => all(document.body as never);
const switches = () => elements().filter((el) => el.attributes.role === 'switch');
/** Responde a un comando; los demás devuelven vacío. Una función decide en cada llamada. */
const answer = (replies: Record<string, unknown>) => transport.invoke.mockImplementation(async (command, args) => {
  const reply = replies[command];
  if (reply instanceof Error) throw reply.message;
  if (typeof reply === 'function') return reply(args);
  return reply ?? (/files|quota|pending/.test(command) ? [] : null);
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(noop);
  transport.invoke.mockReset();
  answer({});
});
afterEach(async () => {
  await act(async () => unmount?.());
  unmount = null;
  useDialog.setState({ req: null });
  useStore.setState(storeAtStart, true);
  useBots.setState(botsAtStart, true);
  vi.restoreAllMocks();
});

const BOT: Bot = {
  id: 'lia', conversationId: 'conv-lia', name: 'Lía', role: 'Investigación', instructions: 'Resume.',
  avatar: { v: 1, shape: 'arch', color: 'jade', detail: 'antenna' }, permissionLevel: 'workspace',
  models: [{ agent: 'claude', model: 'haiku', effort: 'medium' }], folders: [],
  limits: { maxTurnsPerTask: 0, maxTurnsPerDay: 0, maxTaskMinutes: 0, quotaStopPercent: 85 },
  fallbackMode: 'ask', capabilities: { ...DEFAULT_CAPABILITIES }, createdAt: 1,
};
const NOA: Bot = { ...BOT, id: 'noa', name: 'Noa', conversationId: 'conv-noa' };
const summary = (bot: Bot = BOT, patch: Partial<BotSummary> = {}): BotSummary => ({ bot, task: null, last: null, queued: 0, turnsToday: 0, workDir: 'C:/bots', ...patch });
const thread = (patch: Partial<BotThreadData> = {}): BotThreadData => ({ summary: summary(), hasMore: false, messages: [], runs: [], tasks: [], live: null, interactions: [], memories: [], ...patch });
const ROOM: BotRoom = { id: 'sala', name: 'Sala', memberIds: ['lia', 'noa'], mode: 'team', maxHandoffs: 6, leaderName: 'Capi', createdAt: 1, updatedAt: 1, lastMessage: null };

describe('Ajustes de Bots que no se pudieron leer', () => {
  it('no enseña controles ni guarda nada; tras reintentar parte de los valores reales', async () => {
    const real = { ...DEFAULT_BOT_GLOBAL_SETTINGS, quotaStopPercent: 60, routinesPaused: true, maxDelegationDepth: 2 };
    let fail = true;
    answer({ bots_settings_get: () => { if (fail) throw 'base ocupada'; return real; }, bots_settings_set: (args: { input: unknown }) => args.input });
    await mount(<BotsSettingsSection />);
    expect(body()).toContain('No se pudieron leer los ajustes de Bots');
    expect(body()).toContain('base ocupada');
    expect(switches()).toHaveLength(0);
    expect(transport.invoke).not.toHaveBeenCalledWith('bots_settings_set', expect.anything());

    fail = false;
    await click('Reintentar');
    expect(byLabel('Pausar rutinas programadas').attributes['aria-checked']).toBe('true');
    await click('Corte de cuota para bots');
    expect(transport.invoke).toHaveBeenCalledWith('bots_settings_set', { input: { ...real, quotaStopEnabled: false } });
  });

  it('mientras llegan dice que está cargando', async () => {
    answer({ bots_settings_get: () => new Promise(noop) });
    await mount(<BotsSettingsSection />);
    expect(body()).toContain('Cargando los ajustes de Bots…');
    expect(switches()).toHaveLength(0);
  });
});

describe('Conversación del Chat', () => {
  const conversation = { id: 'c1', projectId: 'p', title: 'c1', draft: '', draftAttachments: [], createdAt: 1, updatedAt: 1, archivedAt: null } as never;
  const open = async () => {
    useStore.setState({ projects: [{ id: 'p', name: 'p', path: 'C:/p' } as never], conversations: [conversation], activeProjectId: 'p' });
    await mount(<ChatView intensity="full" />);
    await act(async () => { await useStore.getState().selectConversation('c1'); });
  };

  it('mientras llega el historial no da la bienvenida', async () => {
    answer({ list_messages: () => new Promise(noop) });
    useStore.setState({ projects: [{ id: 'p', name: 'p', path: 'C:/p' } as never], conversations: [conversation], activeProjectId: 'p', activeConversationId: 'c1' });
    await mount(<ChatView intensity="full" />);
    expect(body()).toContain('Cargando la conversación…');
    expect(body()).not.toContain('Trabaja en p');
  });

  it('si falla lo dice y reintentar la carga; vacía de verdad, da la bienvenida', async () => {
    let fail = true;
    answer({ list_messages: () => { if (fail) throw 'disco ocupado'; return { messages: [] }; } });
    await open();
    expect(body()).toContain('No se pudo cargar la conversación');
    expect(body()).toContain('disco ocupado');
    expect(body()).not.toContain('Trabaja en p');
    fail = false;
    await click('Reintentar');
    expect(body()).toContain('Trabaja en p');
    expect(body()).not.toContain('disco ocupado');
  });
});

describe('Hilo de una sala', () => {
  const ui = () => {
    const roomThread = useBots.getState().roomThread;
    return <BotRoomThread room={ROOM} roomThread={roomThread} allBots={[BOT, NOA]} liveMap={{}} inspector={false} onInspector={noop} onJumpToBot={noop} onOpenArtifact={noop} onBack={noop} />;
  };
  const welcome = 'Equipo listo con';

  it('distingue cargando, error y sala vacía', async () => {
    let settle: (value?: unknown) => void = noop;
    let reply: () => unknown = () => new Promise((_, reject) => { settle = () => reject('sin acceso'); });
    answer({ bot_room_thread: () => reply() });
    useBots.setState({ bots: [summary(), summary(NOA)], rooms: [ROOM] });
    useBots.getState().selectRoom('sala');
    const View = () => { useBots((s) => s.roomThread); return ui(); };
    await mount(<View />);
    expect(body()).toContain('Cargando la sala…');
    expect(body()).not.toContain(welcome);

    await act(async () => settle());
    expect(body()).toContain('No se pudo cargar la sala');
    expect(body()).toContain('sin acceso');
    expect(body()).not.toContain(welcome);

    reply = () => ({ room: ROOM, messages: [], delegations: [], live: {} });
    await click('Reintentar');
    expect(body()).toContain(welcome);
    expect(body()).not.toContain('sin acceso');
  });
});

describe('Archivos de una sala', () => {
  it('un error de lectura no dice «Sin archivos» y se puede reintentar', async () => {
    let fail = true;
    answer({ bot_room_files: () => { if (fail) throw 'carpeta bloqueada'; return []; } });
    useBots.setState({ rooms: [ROOM], bots: [summary(), summary(NOA)] });
    await mount(<BotRoomInspector room={ROOM} roomThread={null} allBots={[BOT, NOA]} initialTab="files" onAskLeader={noop} onJumpToBot={noop} onOpenArtifact={noop} onDeleted={noop} onClose={noop} />);
    expect(body()).toContain('No se pudieron leer los archivos de la sala.');
    expect(body()).toContain('carpeta bloqueada');
    expect(body()).not.toContain('Sin archivos en la sala.');
    fail = false;
    await click('Reintentar');
    expect(body()).toContain('Sin archivos en la sala.');
    expect(body()).not.toContain('carpeta bloqueada');
  });
});

describe('Arranque fallido', () => {
  it('«Reintentar» vuelve a arrancar y quita el error solo si sale bien', async () => {
    let fail = true;
    answer({ bootstrap: () => { if (fail) throw 'base bloqueada'; return { projects: [], conversations: [], accounts: [], settings: {}, appVersion: '1.0.36' }; } });
    await useStore.getState().init();
    expect(useStore.getState().bootError).toContain('base bloqueada');
    const View = () => { const error = useStore((s) => s.bootError); return error ? <BootError error={error} /> : <p>Dentro</p>; };
    await mount(<View />);
    await click('Reintentar');
    expect(body()).toContain('base bloqueada');
    fail = false;
    await click('Reintentar');
    expect(useStore.getState()).toMatchObject({ bootError: null, ready: true, appVersion: '1.0.36' });
    expect(body()).toContain('Dentro');
  });
});

describe('Ediciones con datos antiguos', () => {
  it('el editor del bot envía solo lo que cambió, no el SOUL con el que se abrió', async () => {
    const update = vi.spyOn(botsApi, 'update').mockResolvedValue(undefined);
    useBots.setState({ bots: [summary()], load: async () => undefined });
    await mount(<BotCreator bot={BOT} onClose={noop} />);
    const name = elements().find((el) => el.tagName === 'INPUT' && el.value === 'Lía')!;
    await act(async () => type(name, 'Lía 2'));
    await act(async () => fire(elements().find((el) => el.tagName === 'FORM')!, 'onSubmit'));
    expect(update).toHaveBeenCalledWith('lia', { name: 'Lía 2' });
  });

  it('un interruptor de la ficha solo envía las capacidades', async () => {
    const update = vi.spyOn(botsApi, 'update').mockResolvedValue(undefined);
    useBots.setState({ bots: [summary()], thread: thread(), load: async () => undefined });
    await mount(<BotInspector summary={summary()} onOpenArtifact={noop} onEdit={noop} onClose={noop} />);
    await click('Ejecutar comandos');
    expect(update).toHaveBeenLastCalledWith('lia', { capabilities: { ...DEFAULT_CAPABILITIES, commands: false } });
    await act(async () => fire(elements().find((el) => el.attributes.role === 'radio' && el.textContent === 'Automática')!, 'onClick'));
    expect(update).toHaveBeenLastCalledWith('lia', { capabilities: { ...DEFAULT_CAPABILITIES, delegationMode: 'auto' } });
  });
});

describe('Avisos nativos con lecturas solapadas', () => {
  const done = (bot: Bot, id: string) => summary(bot, { last: { id, botId: bot.id, state: 'done', source: 'schedule:r', startedAt: 1, finishedAt: 2, createdAt: 1 } as never });

  it.each([['adelantada', [1, 2]], ['nueva', [2, 1]]])('avisa de los dos bots si responde antes la lectura %s', async (_first, order) => {
    const notify = vi.spyOn(botsApi, 'notifyNative').mockResolvedValue(undefined as never);
    const replies: Array<(value: unknown) => void> = [];
    const list = (bots: BotSummary[]) => ({ bots, rooms: [], maxConcurrent: 2 });
    answer({ bots_list: () => new Promise((resolve) => replies.push(resolve)) });
    const off = await subscribeBotEvents();
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    replies[0](list([summary(), summary(NOA)]));
    await vi.waitFor(() => expect(useBots.getState().bots).toHaveLength(2));

    transport.emit!({ type: 'botChanged', botId: 'lia' });
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    transport.emit!({ type: 'botChanged', botId: 'noa' });
    await vi.waitFor(() => expect(replies).toHaveLength(3));
    const fresh = list([done(BOT, 'l1'), done(NOA, 'n1')]);
    for (const at of order) {
      replies[at](fresh);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await vi.waitFor(() => expect(notify.mock.calls.map(([n]) => n.key).sort()).toEqual(['bot:done:l1', 'bot:done:n1']));

    // Otra lectura sin cambios no repite ninguno.
    void useBots.getState().load();
    await vi.waitFor(() => expect(replies).toHaveLength(4));
    replies[3](fresh);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(notify).toHaveBeenCalledTimes(2);
    off();
  });
});

describe('Eliminar', () => {
  it('una rutina pide confirmación antes de borrarse', async () => {
    const remove = vi.spyOn(botsApi, 'deleteRoutine').mockResolvedValue(undefined);
    const routine = { id: 'r1', botId: 'lia', name: 'Matinal', prompt: 'Revisa', kind: 'daily', scheduleTime: '09:00', intervalMinutes: null, watchTarget: null, enabled: false, createdAt: 1 };
    useBots.setState({ bots: [summary()], thread: thread({ routines: [routine as never] }) });
    await mount(<><BotInspector summary={summary()} initialTab="routines" onOpenArtifact={noop} onEdit={noop} onClose={noop} /><DialogHost /></>);
    await click('Eliminar rutina Matinal');
    expect(remove).not.toHaveBeenCalled();
    expect(body()).toContain('¿Eliminar la rutina «Matinal»?');
    await click('Cancelar');
    expect(remove).not.toHaveBeenCalled();
    await click('Eliminar rutina Matinal');
    await act(async () => fire(elements().find((el) => el.tagName === 'FORM')!, 'onSubmit'));
    expect(remove).toHaveBeenCalledExactlyOnceWith('r1');
  });

  it.each([[false, 1], [true, 0]])('un bot cuya carpeta se borró=%s se cierra sin error y avisa si queda', async (removed, notices) => {
    answer({ bot_delete: removed, bots_list: { bots: [], rooms: [], maxConcurrent: 2 } });
    const close = vi.fn();
    await mount(<DeleteBot bot={BOT} onClose={close} />);
    await act(async () => fire(elements().find((el) => el.tagName === 'FORM')!, 'onSubmit'));
    expect(close).toHaveBeenCalledOnce();
    expect(useStore.getState().toasts.filter((t) => t.text.includes('no se pudo borrar su carpeta'))).toHaveLength(notices);
  });
});

describe('Visor de archivos', () => {
  it('si no se puede abrir en el sistema, lo dice en el propio visor', async () => {
    answer({ bot_artifact_read: { name: 'nota.md', path: 'nota.md', ext: 'md', kind: 'code', content: 'x', truncated: false }, bot_reveal: new Error('El archivo ya no existe.') });
    await mount(<ArtifactViewer botId="lia" path="nota.md" workDir="C:/bots" onClose={noop} />);
    await click('Abrir en el sistema');
    const alert = elements().find((el) => el.attributes.role === 'alert');
    expect(alert?.textContent).toContain('El archivo ya no existe.');
  });
});

describe('Líder de un equipo nuevo', () => {
  const said = (id: string): TeamMessage => ({ id, role: 'assistant', content: id, status: 'done', error: null, createdAt: 1, plan: null, planError: null });
  const scroller = () => byLabel('Conversación con el Líder') as Mounted;
  const arrive = (count: number) => act(async () => useBots.setState((s) => ({ assistant: { ...s.assistant!, messages: Array.from({ length: count }, (_, i) => said(`m${i}`)) } })));

  it('sigue el final solo si el usuario no ha subido a leer', async () => {
    useBots.setState({ assistant: { roomId: null, loaded: true, sending: null, messages: [said('m0')], live: null, appliedMessageId: null } });
    await mount(<BotRoomAssistant allBots={[]} onManual={noop} onClose={noop} />);
    const el = scroller();
    Object.assign(el, { scrollHeight: 1000, clientHeight: 300 });
    await arrive(2);
    expect(el.scrollTop).toBe(1000);

    el.scrollTop = 200;
    await act(async () => fire(el, 'onScroll'));
    el.scrollHeight = 1400;
    await arrive(3);
    expect(el.scrollTop).toBe(200);

    el.scrollTop = 1100;
    await act(async () => fire(el, 'onScroll'));
    el.scrollHeight = 1800;
    await arrive(4);
    expect(el.scrollTop).toBe(1800);

    // Al enviar un mensaje propio se vuelve al final.
    el.scrollTop = 0;
    await act(async () => fire(el, 'onScroll'));
    await act(async () => useBots.setState((s) => ({ assistant: { ...s.assistant!, sending: 'hola' } })));
    expect(el.scrollTop).toBe(1800);
  });
});
