// Menús simplificados de Bots y Salas: qué se ve de entrada, qué queda plegado y que cada atajo hace solo lo suyo.
import { act, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, byLabel, fire, hasLabel, installMiniDom, mountPoint, type } from '../../test/miniDom';

const transport = vi.hoisted(() => ({ invoke: vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null) }));
vi.mock('../../lib/tauriTransport', () => ({ invoke: transport.invoke, listen: vi.fn(async () => () => undefined) }));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => undefined }) }));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { useStore } = await import('../../state/store');
const { useBots } = await import('../../state/bots');
const { botsApi, DEFAULT_BOT_GLOBAL_SETTINGS, DEFAULT_CAPABILITIES } = await import('../../lib/bots/api');
const { DialogHost, useDialog } = await import('../ui/Dialog');
const { BotCreator } = await import('./BotCreator');
const { BotInspector } = await import('./BotInspector');
const { BotMenuItems, openRowMenu, RoomMenuItems } = await import('./BotMenus');
const { BotRoomInspector, groupRoomFiles } = await import('./BotRoomInspector');
const { TeamPlanCard } = await import('./BotRoomAssistant');
const { BotThread } = await import('./BotThread');
const { BuddyPicker } = await import('./BuddyPicker');
const { BotsSettingsForm } = await import('../settings/BotsSettings');

type Bot = import('../../lib/bots/api').Bot;
type BotRoom = import('../../lib/bots/api').BotRoom;
type BotRoomFile = import('../../lib/bots/api').BotRoomFile;
type BotSummary = import('../../lib/bots/api').BotSummary;
type BotTask = import('../../lib/bots/api').BotTask;
type TeamPlan = import('../../lib/bots/api').TeamPlan;
type Avatar = import('../../lib/bots/buddy').Avatar;

const noop = () => undefined;
const storeAtStart = useStore.getState();
const botsAtStart = useBots.getState();
let unmount: (() => void) | null = null;

async function mount(ui: ReactElement) {
  const root = createRoot(mountPoint() as unknown as Element);
  unmount = () => root.unmount();
  await act(async () => root.render(ui));
}
const elements = () => all(document.body as never);
const body = () => document.body.textContent ?? '';
const click = (label: string) => act(async () => fire(byLabel(label), 'onClick'));
const radio = (text: string) => elements().find((el) => el.attributes.role === 'radio' && (el.attributes['aria-label'] ?? el.textContent) === text)!;
const menu = () => elements().filter((el) => el.attributes.role === 'menuitem' || el.attributes.role === 'separator')
  .map((el) => (el.attributes.role === 'separator' ? '—' : el.textContent));
const pick = (text: string) => act(async () => fire(elements().find((el) => el.attributes.role === 'menuitem' && el.textContent === text)!, 'onClick'));
const submit = () => act(async () => fire(elements().find((el) => el.tagName === 'FORM')!, 'onSubmit'));
/** Bloques plegables con su nombre y si están abiertos. */
const folds = () => elements().filter((el) => el.tagName === 'DETAILS' && el.attributes.class?.includes('bot-advanced'))
  .map((el) => [all(el).find((x) => x.attributes.class === 'bot-advanced-label')!.textContent, el.hasAttribute('open')]);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(noop);
  transport.invoke.mockReset().mockImplementation(async (command) => (/files|quota|pending/.test(command) ? [] : null));
  useStore.setState({ catalogs: { claude: { models: [
    { id: 'haiku', label: 'Haiku 5.5', description: '', isDefault: true, efforts: ['low', 'medium'], defaultEffort: 'medium' },
  ] }, codex: { models: [] } } as never });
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
const task = (patch: Partial<BotTask>) => ({ id: 't', botId: 'lia', state: 'running', source: 'user', prompt: 'x', createdAt: 1, startedAt: 1, finishedAt: null, ...patch }) as BotTask;
const summary = (patch: Partial<BotSummary> = {}): BotSummary => ({ bot: BOT, task: null, last: null, queued: 0, turnsToday: 0, workDir: 'C:/bots', ...patch });
const ROOM: BotRoom = { id: 'sala', name: 'Sala', memberIds: ['lia', 'noa'], blindIds: ['noa'], mode: 'team', maxHandoffs: 6, leaderName: 'Capi', createdAt: 1, updatedAt: 1, lastMessage: null };

describe('Menú de un bot', () => {
  const show = (s: BotSummary, over: Record<string, unknown> = {}) =>
    mount(<BotMenuItems summary={s} onOpen={noop} onEdit={noop} onDelete={noop} onClose={noop} {...over} />);

  it('deja arriba lo habitual y borrar al final, separado', async () => {
    await show(summary());
    expect(menu()).toEqual(['Abrir', 'Editar', 'Empezar de cero', '—', 'Eliminar bot']);
  });

  it('mientras trabaja ofrece Detener y no deja borrar; dentro de la conversación no repite Abrir', async () => {
    const stop = vi.spyOn(botsApi, 'stop').mockResolvedValue(undefined);
    const close = vi.fn();
    await show(summary({ task: task({}) }), { onOpen: undefined, onClose: close });
    expect(menu()).toEqual(['Editar', 'Detener', 'Empezar de cero', '—', 'Eliminar bot']);
    expect(elements().find((el) => el.attributes.role === 'menuitem' && el.textContent === 'Eliminar bot')!.hasAttribute('disabled')).toBe(true);
    await pick('Detener');
    expect(close).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledExactlyOnceWith('lia');
  });

  it('una tarea parada se reanuda desde el mismo sitio', async () => {
    const proceed = vi.spyOn(botsApi, 'proceed').mockResolvedValue(undefined);
    await show(summary({ task: task({ state: 'waiting', waitReason: 'limit' }) }));
    expect(menu()).toContain('Continuar');
    await pick('Continuar');
    expect(proceed).toHaveBeenCalledExactlyOnceWith('lia');
  });

  it('empezar de cero pide confirmación', async () => {
    const reset = vi.spyOn(botsApi, 'resetContext').mockResolvedValue(undefined);
    await mount(<><BotMenuItems summary={summary()} onEdit={noop} onDelete={noop} onClose={noop} /><DialogHost /></>);
    await pick('Empezar de cero');
    expect(body()).toContain('¿Empezar de cero con Lía?');
    await click('Cancelar');
    expect(reset).not.toHaveBeenCalled();
  });

  it('el clic derecho abre el menú de la fila junto al puntero, sin el del navegador', () => {
    const anchor = {}, onMenu = vi.fn(), preventDefault = vi.fn();
    const event = { preventDefault, clientX: 40, clientY: 90, currentTarget: { querySelector: () => anchor } };
    openRowMenu(event as never, onMenu);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onMenu).toHaveBeenLastCalledWith({ anchor, point: { x: 40, y: 90 } });
    // Con la tecla de menú no hay puntero: se abre en su botón.
    openRowMenu({ ...event, clientX: 0, clientY: 0 } as never, onMenu);
    expect(onMenu).toHaveBeenLastCalledWith({ anchor, point: undefined });
  });
});

describe('Menú de una sala', () => {
  const show = (deleted = vi.fn()) => mount(<><RoomMenuItems room={ROOM} onOpen={noop} onManage={noop} onDeleted={deleted} onClose={noop} /><DialogHost /></>);

  it('sigue el mismo orden y solo enseña Detener si hay algo en marcha', async () => {
    await show();
    expect(menu()).toEqual(['Abrir', 'Gestionar', '—', 'Eliminar sala']);
    await act(async () => useBots.setState({ live: { lia: { runId: 'r', messageId: 'm', roomId: 'sala', items: [], approvals: {} } } }));
    expect(menu()).toEqual(['Abrir', 'Gestionar', 'Detener', '—', 'Eliminar sala']);
  });

  it('borrar pide confirmación; cancelar no toca nada', async () => {
    const remove = vi.spyOn(botsApi, 'deleteRoom').mockResolvedValue(undefined);
    useBots.setState({ load: async () => undefined });
    const deleted = vi.fn();
    await show(deleted);
    await pick('Eliminar sala');
    expect(body()).toContain('¿Eliminar la sala «Sala»?');
    await click('Cancelar');
    expect(remove).not.toHaveBeenCalled();
    expect(deleted).not.toHaveBeenCalled();
    await pick('Eliminar sala');
    await submit();
    expect(remove).toHaveBeenCalledExactlyOnceWith('sala');
    expect(deleted).toHaveBeenCalledOnce();
  });
});

describe('Alta de un bot', () => {
  it('basta con el nombre: lo avanzado va plegado y con valores sensatos', async () => {
    const create = vi.spyOn(botsApi, 'create').mockResolvedValue({ ...BOT, id: 'nuevo' } as never);
    useBots.setState({ load: async () => undefined });
    await mount(<BotCreator onClose={noop} />);
    expect(folds()).toEqual([['Avanzado', false]]);
    const inputs = elements().filter((el) => el.tagName === 'INPUT');
    await act(async () => type(inputs[0], 'Vera'));
    await submit();
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0][0]).toMatchObject({
      name: 'Vera', permissionLevel: DEFAULT_BOT_GLOBAL_SETTINGS.defaultPermission, folders: [],
      models: [{ agent: 'claude', model: 'haiku', effort: 'medium' }], capabilities: DEFAULT_CAPABILITIES,
    });
  });

  it('editar abre Avanzado solo si se llega desde los permisos', async () => {
    await mount(<BotCreator bot={BOT} onClose={noop} />);
    expect(folds()).toEqual([['Avanzado', false]]);
    await act(async () => unmount?.());
    await mount(<BotCreator bot={BOT} initialTab="security" onClose={noop} />);
    expect(folds()).toEqual([['Avanzado', true]]);
  });
});

describe('BuddyPicker', () => {
  it('forma, color y accesorio se cambian con un clic, sin tocar lo demás, y lo elegido se lee', async () => {
    const start: Avatar = { v: 1, shape: 'arch', color: 'jade', detail: 'freckles' };
    const change = vi.fn();
    await mount(<BuddyPicker value={start} onChange={change} />);
    expect(elements().filter((el) => el.attributes.class === 'bot-swatch-current').map((el) => el.textContent)).toEqual(['Gatito', 'Menta', 'Halo']);
    for (const [label, patch] of [['Búho', { shape: 'egg' }], ['Coral', { color: 'coral' }], ['Bufanda', { detail: 'cheeks' }], ['Sin accesorio', { detail: 'none' }]] as const) {
      await act(async () => fire(radio(label), 'onClick'));
      expect(change).toHaveBeenLastCalledWith({ ...start, ...patch });
    }
    await click('Aspecto aleatorio');
    expect(change.mock.lastCall![0]).not.toEqual(start);
    // Una sola parada de tabulador por fila.
    expect(elements().filter((el) => el.attributes.role === 'radio' && el.attributes.tabindex === '0')).toHaveLength(3);
  });
});

describe('Ficha de un bot', () => {
  const show = () => mount(<BotInspector summary={summary()} onOpenArtifact={noop} onEdit={noop} onClose={noop} />);

  it('las pestañas separan perfil, rutinas y actividad', async () => {
    await show();
    expect(folds()).toEqual([['Avanzado', false]]);
    const tab = (text: string) => elements().find((el) => el.attributes.role === 'tab' && el.textContent === text)!;
    await act(async () => fire(tab('Rutinas'), 'onClick'));
    expect(folds()).toEqual([]);
    expect(tab('Rutinas').attributes['aria-selected']).toBe('true');
    await act(async () => fire(tab('Rutinas'), 'onKeyDown', { key: 'ArrowRight' }));
    expect(body()).toContain('Sin actividad todavía.');
  });

  it('las capacidades se guardan solas, sin arrastrar el resto del bot', async () => {
    const update = vi.spyOn(botsApi, 'update').mockResolvedValue(undefined);
    useBots.setState({ load: async () => undefined });
    await show();
    await click('Estado y diffs de Git');
    expect(update).toHaveBeenCalledExactlyOnceWith('lia', { capabilities: { ...DEFAULT_CAPABILITIES, git: false } });
  });
});

describe('Ficha de una sala', () => {
  const show = (tab: 'team' | 'settings' | 'files') =>
    mount(<BotRoomInspector room={ROOM} roomThread={null} allBots={[BOT, NOA]} initialTab={tab} onAskLeader={noop} onJumpToBot={noop} onOpenArtifact={noop} onDeleted={noop} onClose={noop} />);

  it('Equipo: una tarjeta plegada por miembro; el papel se cambia dentro', async () => {
    const save = vi.spyOn(botsApi, 'updateRoomConfig').mockImplementation(async (_id, input) => ({ ...ROOM, ...input }) as never);
    await show('team');
    const members = elements().filter((el) => el.tagName === 'DETAILS');
    expect(members).toHaveLength(2);
    expect(members.some((el) => el.hasAttribute('open'))).toBe(false);
    expect(hasLabel('Sin sesgo para Noa')).toBe(false);
    await act(async () => fire(all(members[0]).find((el) => el.attributes.role === 'radio' && el.textContent === 'Apoyo')!, 'onClick'));
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][1]).toMatchObject({ supportIds: ['lia'], blindIds: ['noa'], leaderName: 'Capi', maxHandoffs: 6 });
  });

  it('Ajustes: lo técnico plegado, con su resumen a la vista', async () => {
    const save = vi.spyOn(botsApi, 'updateRoomConfig').mockImplementation(async (_id, input) => ({ ...ROOM, ...input }) as never);
    await show('settings');
    expect(folds()).toEqual([['Dinámica y límites', false], ['Sin sesgo', false], ['Carpetas compartidas', false]]);
    expect(elements().filter((el) => el.attributes.class === 'bot-advanced-note').map((el) => el.textContent)).toEqual(['Hasta 6 delegaciones', '1 de 2', 'Ninguna']);
    await click('Sin sesgo para Lía');
    expect(save.mock.calls[0][1]).toMatchObject({ blindIds: expect.arrayContaining(['lia', 'noa']) });
  });

  it('Archivos: reunidos por encargo, en el orden en que llegan', () => {
    const file = (path: string, runId: string | null, runPrompt: string | null = null) => ({ path, runId, runPrompt, botId: 'lia', botName: 'Lía', size: 1, modifiedAt: 1 }) as BotRoomFile;
    const groups = groupRoomFiles([file('a', 'r2', 'Segundo'), file('b', null), file('c', 'r1', 'Primero'), file('d', 'r2', 'Segundo')]);
    expect(groups.map((g) => [g.prompt, g.files.map((f) => f.path)])).toEqual([['Segundo', ['a', 'd']], [null, ['b']], ['Primero', ['c']]]);
    expect(groupRoomFiles([])).toEqual([]);
  });
});

describe('Propuesta de equipo', () => {
  it('se aplica o se piden cambios sin abrir nada', async () => {
    const apply = vi.fn(), adjust = vi.fn();
    const plan = {
      name: 'Informe', context: 'Breve', mode: 'team', dynamics: 'Vera redacta.', maxHandoffs: 8, leaving: [],
      bots: [{ id: null, name: 'Vera', specialty: 'Redacción', soul: 'Escribe claro.', support: false, blind: true, avatar: NOA.avatar, action: 'create' }],
    } satisfies TeamPlan;
    await mount(<TeamPlanCard plan={plan} existing={false} applied={false} applying={false} busy={false} hasModel modelName="Haiku 5.5" defaultLevel="workspace" onApply={apply} onAdjust={adjust} />);
    expect(body()).toContain('Vera');
    expect(elements().filter((el) => el.tagName === 'DETAILS' && el.hasAttribute('open'))).toHaveLength(0);
    await click('Pedir cambios');
    expect(adjust).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    await click('Aplicar equipo');
    expect(apply).toHaveBeenCalledOnce();
  });
});

describe('Compositor de un bot', () => {
  it('mientras trabaja, Detener ocupa el sitio de enviar; al escribir están los dos', async () => {
    const stop = vi.spyOn(botsApi, 'stop').mockResolvedValue(undefined);
    const busy = summary({ task: task({}) });
    useBots.setState({ bots: [busy], selected: 'lia', thread: { summary: busy, hasMore: false, messages: [], runs: [], tasks: [busy.task!], live: null, interactions: [], memories: [] } });
    await mount(<BotThread summary={busy} inspector={false} onInspector={noop} onOpenSoul={noop} onOpenArtifact={noop} onOpenBotArtifact={noop} onJumpToBot={noop} onBack={noop} onEdit={noop} onDelete={noop} />);
    const buttons = () => elements().filter((el) => /^(stop-btn|send-btn)\b(?!-)/.test(el.attributes.class ?? '')).length;
    expect(buttons()).toBe(1);
    await act(async () => fire(elements().find((el) => el.attributes.class?.includes('stop-btn'))!, 'onClick'));
    expect(stop).toHaveBeenCalledExactlyOnceWith('lia');
    await act(async () => type(elements().find((el) => el.tagName === 'TEXTAREA')!, 'Y añade fuentes'));
    expect(buttons()).toBe(2);
  });
});

describe('Ajustes → Bots', () => {
  it('lo técnico va plegado y cada control guarda solo su valor', async () => {
    const save = vi.fn(async () => undefined), concurrent = vi.fn();
    useBots.setState({ globalSettings: DEFAULT_BOT_GLOBAL_SETTINGS, saveGlobalSettings: save as never, setMaxConcurrent: concurrent as never, maxConcurrent: 2 });
    await mount(<BotsSettingsForm />);
    expect(folds()).toEqual([['Qué avisar', false], ['Avanzado', false]]);
    await click('Subir: Bots trabajando a la vez');
    expect(concurrent).toHaveBeenCalledExactlyOnceWith(3);
    expect(save).not.toHaveBeenCalled();
    await click('Subir: Delegaciones encadenadas');
    expect(save).toHaveBeenLastCalledWith({ ...DEFAULT_BOT_GLOBAL_SETTINGS, maxDelegationDepth: DEFAULT_BOT_GLOBAL_SETTINGS.maxDelegationDepth + 1 });
    await click('Errores');
    expect(save).toHaveBeenLastCalledWith({ ...DEFAULT_BOT_GLOBAL_SETTINGS, notifyErrors: false });
  });

  it('sin avisos no se pregunta cuáles, y sin corte de cuota no se pide el porcentaje', async () => {
    useBots.setState({ globalSettings: { ...DEFAULT_BOT_GLOBAL_SETTINGS, notificationsEnabled: false, quotaStopEnabled: false } });
    await mount(<BotsSettingsForm />);
    expect(folds()).toEqual([['Avanzado', false]]);
    expect(hasLabel('Parar con la cuota al (%)')).toBe(false);
  });
});
