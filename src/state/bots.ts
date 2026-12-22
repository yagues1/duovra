/**
 * Estado de la sección Bots. Va aparte del store del Chat a propósito: sus conversaciones, turnos y
 * avisos llegan por `bot-event` y nunca tocan los listados, los recientes ni las métricas del Chat.
 */
import { create } from 'zustand';
import { listen } from '../lib/tauriTransport';
import {
  botsApi,
  DEFAULT_BOT_GLOBAL_SETTINGS,
  type BotGlobalSettings,
  type BotLive,
  type BotModel,
  type BotRoom,
  type BotRoomThread,
  type BotSummary,
  type BotThread,
  type TeamAssistantState,
  type TeamLive,
} from '../lib/bots/api';
import { botMoment, replyRequestsContinue, shouldNotifyBot, shouldNotifyRoom } from '../lib/bots/present';
import { errorText } from '../lib/ipc';
import { capLiveOutput } from '../lib/liveOutput';
import { mergeTimelineItem, sanitizeMessage, sanitizeTimelineItem } from '../lib/sanitizeItems';
import type { Message, TimelineItem } from '../lib/types';
import { getLocale } from '../i18n';
import { useStore, type RunEvent } from './store';

export type BotEvent =
  | { type: 'botChanged'; botId: string }
  | { type: 'roomChanged'; roomId: string }
  | { type: 'globalPauseChanged'; paused: boolean }
  | { type: 'notificationsChanged'; enabled: boolean }
  | { type: 'settingsChanged'; settings: BotGlobalSettings }
  | { type: 'team_run_turn_started'; roomId: string; runId: string; turnIndex: number; botId: string; fromBotId?: string | null; handoffCount: number }
  | { type: 'team_run_handoff'; roomId: string; runId: string; fromBotId: string; toBotId: string; handoffCount: number }
  | { type: 'team_run_paused'; roomId: string; runId: string; reason: string; detail?: string | null }
  | { type: 'team_run_finished'; roomId: string; runId: string; state: string }
  | { type: 'delegation_proposed'; delegationId: string; fromBotId: string; toBotId: string; roomId?: string | null }
  | { type: 'delegation_started'; delegationId: string; fromBotId: string; toBotId: string; parentTaskId: string; childTaskId?: string | null; roomId?: string | null; depth: number }
  | { type: 'delegation_finished'; delegationId: string; fromBotId: string; toBotId: string; parentTaskId: string; childTaskId?: string | null; roomId?: string | null; status: string; resultSummary?: string | null; askedUser?: boolean; returnToMe?: boolean }
  | { type: 'assistantStarted'; roomId: string | null; runId: string; messageId: string }
  | { type: 'assistantChanged' }
  | (Extract<RunEvent, { type: 'started' }> & { botId: string; taskId: string; roomId?: string | null })
  | Exclude<RunEvent, { type: 'started' }>;

export interface BotSending {
  text: string;
  files: string[];
  at: number;
}

/** Conversación abierta con el asistente de equipos. `roomId: null`: la de una sala que aún no existe. */
export interface TeamAssistant extends TeamAssistantState {
  roomId: string | null;
  loaded: boolean;
  /** Mensaje en vuelo: ya se enseña, aunque el turno no haya empezado. */
  sending: string | null;
}

export interface RoomDraft {
  text: string;
  files: string[];
  recipientBotId: string | null;
}

interface BotsState {
  loaded: boolean;
  error: string | null;
  bots: BotSummary[];
  rooms: BotRoom[];
  maxConcurrent: number;
  globalPaused: boolean;
  notificationsEnabled: boolean;
  globalSettings: BotGlobalSettings;
  selected: string | null;
  selectedRoom: string | null;
  thread: BotThread | null;
  roomThread: BotRoomThread | null;
  /** Por qué no se pudo leer la sala abierta, si no hay nada suyo que enseñar. */
  roomThreadError: string | null;
  /** Turno en vivo del Líder de la sala abierta, seguido letra a letra. */
  leaderLive: TeamLive | null;
  /** Turno en curso de cada bot. */
  live: Record<string, BotLive>;
  /** Envío en vuelo (sending) antes de que llegue `started`. */
  sending: Record<string, BotSending>;
  roomSending: Record<string, BotSending>;
  /** Instante del último turno completado con éxito por bot (acento breve de la mascota). */
  lastAckAt: Record<string, number>;
  drafts: Record<string, { text: string; files: string[] }>;
  roomDrafts: Record<string, RoomDraft>;
  /** Ocupa el panel central mientras está abierto. Elegir un bot o una sala lo cierra. */
  assistant: TeamAssistant | null;
  openAssistant: (roomId: string | null) => void;
  closeAssistant: () => void;
  loadAssistant: () => Promise<void>;
  askAssistant: (text: string, model: BotModel) => Promise<boolean>;
  resetAssistant: () => Promise<boolean>;
  /** Aplica la propuesta de un mensaje y abre la sala resultante. */
  applyTeam: (messageId: string, model: BotModel) => Promise<boolean>;
  load: () => Promise<void>;
  select: (botId: string | null) => void;
  selectRoom: (roomId: string | null) => void;
  loadThread: () => Promise<void>;
  loadRoomThread: () => Promise<void>;
  loadOlder: () => Promise<void>;
  setDraft: (botId: string, patch: Partial<{ text: string; files: string[] }>) => void;
  setRoomDraft: (roomId: string, patch: Partial<RoomDraft>) => void;
  setSending: (botId: string, payload: BotSending | null) => void;
  setRoomSending: (roomId: string, payload: BotSending | null) => void;
  handle: (events: BotEvent[]) => void;
  /** Ejecuta una acción, muestra su error y devuelve si salió bien. */
  act: (action: () => Promise<unknown>) => Promise<boolean>;
  setMaxConcurrent: (n: number) => void;
  setGlobalPaused: (paused: boolean) => Promise<boolean>;
  setNotificationsEnabled: (enabled: boolean) => Promise<boolean>;
  saveGlobalSettings: (settings: BotGlobalSettings) => Promise<boolean>;
}

const EMPTY = { text: '', files: [] };
const EMPTY_ROOM_DRAFT: RoomDraft = { text: '', files: [], recipientBotId: null };
const LONG_TASK_MS = 20_000;
export const draftOf = (s: BotsState, id: string) => s.drafts[id] ?? EMPTY;
export const roomDraftOf = (s: BotsState, id: string) => s.roomDrafts[id] ?? EMPTY_ROOM_DRAFT;
/**
 * Qué queda del borrador al confirmarse un envío: solo se vacía lo enviado; lo escrito o adjuntado mientras
 * tanto se conserva (igual que `draftStillIs` en el chat).
 */
export function draftAfterSend(draft: { text: string; files: string[] }, sent: { text: string; files: string[] }) {
  return { text: draft.text === sent.text ? '' : draft.text, files: draft.files.filter((path) => !sent.files.includes(path)) };
}
let listRead = 0;
let threadRead = 0;
let roomThreadRead = 0;
let assistantRead = 0;
/** Se llama cada vez que una lectura de la lista llega a aplicarse. */
let listApplied: (() => void) | null = null;

/** Estado del asistente que llega del backend, sin perder lo que ya se ha seguido letra a letra. */
function withAssistant(known: TeamAssistant, fresh: TeamAssistantState): TeamAssistant {
  const followed = known.live?.runId === fresh.live?.runId ? known.live?.items : undefined;
  return {
    ...known,
    ...fresh,
    loaded: true,
    sending: null,
    live: fresh.live && { ...fresh.live, items: followed?.length ? followed : fresh.live.items.map(sanitizeTimelineItem) },
  };
}

function withItem(items: TimelineItem[], raw: TimelineItem): TimelineItem[] {
  const item = sanitizeTimelineItem(raw);
  const i = items.findIndex((x) => x.id === item.id);
  return i < 0 ? [...items, item] : items.with(i, mergeTimelineItem(items[i], item));
}

function withDelta(items: TimelineItem[], ev: Extract<RunEvent, { type: 'delta' | 'output' }>): TimelineItem[] {
  const i = items.findIndex((x) => x.id === ev.itemId);
  if (i < 0) return ev.type === 'delta' ? [...items, sanitizeTimelineItem({ id: ev.itemId, kind: ev.kind, status: 'running', text: ev.delta })] : items;
  return items.with(i, ev.type === 'delta'
    ? { ...items[i], text: (items[i].text ?? '') + ev.delta }
    : { ...items[i], output: capLiveOutput((items[i].output ?? '') + ev.delta) });
}

function mergeById(previous: Message[], next: Message[]): Message[] {
  const all = new Map(previous.map((m) => [m.id, m]));
  for (const m of next) all.set(m.id, sanitizeMessage(m));
  return [...all.values()].sort((a, b) => a.seq - b.seq);
}

type Reducible = Pick<BotsState, 'assistant' | 'leaderLive' | 'live' | 'sending' | 'roomSending' | 'lastAckAt' | 'thread' | 'selected' | 'selectedRoom' | 'bots' | 'globalPaused' | 'notificationsEnabled' | 'globalSettings'>;

/** Aplica un evento al turno en curso y al hilo abierto. Los que no son de un turno conocido se ignoran. */
function reduce(s: Reducible, ev: BotEvent): Partial<BotsState> {
  if (ev.type === 'globalPauseChanged') {
    return { globalPaused: ev.paused };
  }
  if (ev.type === 'notificationsChanged') {
    return { notificationsEnabled: ev.enabled, globalSettings: { ...s.globalSettings, notificationsEnabled: ev.enabled } };
  }
  if (ev.type === 'settingsChanged') {
    return { globalSettings: ev.settings, notificationsEnabled: ev.settings.notificationsEnabled };
  }
  if (ev.type === 'started') {
    const live: BotLive = { runId: ev.runId, messageId: ev.assistantMessage.id, taskId: ev.taskId, roomId: ev.roomId ?? null, items: [], approvals: {} };
    const { [ev.botId]: _, ...sending } = s.sending;
    const roomSending = ev.roomId ? (() => { const { [ev.roomId]: __, ...rest } = s.roomSending; return rest; })() : s.roomSending;
    const thread = !ev.roomId && s.thread && s.selected === ev.botId
      ? { ...s.thread, messages: mergeById(s.thread.messages, [ev.userMessage, ev.assistantMessage]) }
      : s.thread;
    return { live: { ...s.live, [ev.botId]: live }, sending, roomSending, thread };
  }
  if (ev.type === 'interaction') {
    if (!s.thread || s.thread.summary.bot.conversationId !== ev.conversationId) return {};
    return { thread: { ...s.thread, interactions: [...s.thread.interactions.filter((i) => i.id !== ev.interaction.id), ev.interaction] } };
  }
  if (ev.type === 'assistantStarted') {
    // El Líder de la sala abierta: su turno se sigue en el hilo de la sala.
    if (ev.roomId && ev.roomId === s.selectedRoom) {
      return s.leaderLive?.runId === ev.runId ? {} : { leaderLive: { runId: ev.runId, messageId: ev.messageId, items: [] } };
    }
    if (s.assistant?.roomId !== ev.roomId || s.assistant.live?.runId === ev.runId) return {};
    return { assistant: { ...s.assistant, live: { runId: ev.runId, messageId: ev.messageId, items: [] } } };
  }
  if (!('runId' in ev)) return {};
  if (s.leaderLive?.runId === ev.runId) {
    const leaderLive = s.leaderLive;
    if (ev.type === 'item') return { leaderLive: { ...leaderLive, items: withItem(leaderLive.items, ev.item) } };
    if (ev.type === 'delta' || ev.type === 'output') return { leaderLive: { ...leaderLive, items: withDelta(leaderLive.items, ev) } };
    // Al terminar, lo escrito sigue a la vista hasta que llega el hilo guardado.
    return {};
  }
  if (s.assistant?.live?.runId === ev.runId) {
    const { assistant } = s;
    const put = (items: TimelineItem[]) => ({ assistant: { ...assistant, live: { ...assistant.live!, items } } });
    if (ev.type === 'item') return put(withItem(assistant.live!.items, ev.item));
    if (ev.type === 'delta' || ev.type === 'output') return put(withDelta(assistant.live!.items, ev));
    // Al terminar, el texto sigue a la vista hasta que llega la conversación guardada con su propuesta.
    return {};
  }
  const found = Object.entries(s.live).find(([, live]) => live.runId === ev.runId);
  if (!found) return {};
  const [botId, live] = found;
  const put = (patch: Partial<BotLive>) => ({ live: { ...s.live, [botId]: { ...live, ...patch } } });
  switch (ev.type) {
    case 'item': return put({ items: withItem(live.items, ev.item) });
    case 'delta': case 'output': return put({ items: withDelta(live.items, ev) });
    case 'approval': return put({ approvals: { ...live.approvals, [ev.approvalId]: ev.approval } });
    case 'approvalResolved': {
      const { [ev.approvalId]: _, ...approvals } = live.approvals;
      return put({ approvals });
    }
    case 'finished': {
      const { [botId]: _, ...rest } = s.live;
      const { [botId]: __, ...sending } = s.sending;
      const now = Date.now();
      const continues = ev.status === 'done' && ev.message?.content ? replyRequestsContinue(ev.message.content) : false;
      const outcome = ev.status === 'done' ? 'done' : ev.status === 'cancelled' ? 'cancelled' : 'failed';
      let thread = s.thread;
      if (!live.roomId && thread && s.selected === botId) {
        const messages = ev.message ? mergeById(thread.messages, [ev.message]) : thread.messages;
        const msgId = ev.message?.id ?? live.messageId;
        const runs = thread.runs.map((r) => (r.messageId === msgId ? { ...r, outcome: outcome as typeof r.outcome, finishedAt: r.finishedAt ?? now } : r));
        const runForMsg = runs.find((r) => r.messageId === msgId);
        // Cierra visualmente el indicador «Pensando…» en el instante exacto en que llega la respuesta final.
        const tasks = !continues && runForMsg
          ? thread.tasks.map((t) => (t.id === runForMsg.taskId && t.state === 'running'
            ? { ...t, state: (ev.status === 'done' ? 'done' : 'review') as typeof t.state, finishedAt: ev.status === 'done' ? now : t.finishedAt }
            : t))
          : thread.tasks;
        const summary = !continues && thread.summary.task && thread.summary.task.state === 'running' && (!runForMsg || thread.summary.task.id === runForMsg.taskId)
          ? { ...thread.summary, task: ev.status === 'done' ? null : { ...thread.summary.task, state: 'review' as const } }
          : thread.summary;
        thread = { ...thread, messages, runs, tasks, summary, live: null };
      }
      const bots = !continues
        ? s.bots.map((b) => (b.bot.id === botId && b.task?.state === 'running'
          ? { ...b, task: ev.status === 'done' ? null : { ...b.task, state: 'review' as const } }
          : b))
        : s.bots;
      const lastAckAt = ev.status === 'done' && !continues ? { ...s.lastAckAt, [botId]: now } : s.lastAckAt;
      return { live: rest, sending, thread, bots, lastAckAt };
    }
    default: return {};
  }
}

export const useBots = create<BotsState>((set, get) => ({
  loaded: false,
  error: null,
  bots: [],
  rooms: [],
  maxConcurrent: 2,
  globalPaused: false,
  notificationsEnabled: true,
  globalSettings: { ...DEFAULT_BOT_GLOBAL_SETTINGS },
  selected: null,
  selectedRoom: null,
  thread: null,
  roomThread: null,
  roomThreadError: null,
  leaderLive: null,
  live: {},
  sending: {},
  roomSending: {},
  lastAckAt: {},
  drafts: {},
  roomDrafts: {},
  assistant: null,

  openAssistant(roomId) {
    if (get().assistant?.roomId !== roomId) set({ assistant: { roomId, loaded: false, sending: null, messages: [], live: null, appliedMessageId: null } });
    void get().loadAssistant();
  },

  closeAssistant() {
    assistantRead++;
    set({ assistant: null });
  },

  async loadAssistant() {
    const open = get().assistant;
    if (!open) return;
    const read = ++assistantRead;
    try {
      const fresh = await botsApi.assistant(open.roomId);
      if (read === assistantRead) set((s) => (s.assistant ? { assistant: withAssistant(s.assistant, fresh) } : {}));
    } catch (e) {
      if (read !== assistantRead) return;
      set((s) => (s.assistant ? { assistant: { ...s.assistant, loaded: true, live: null } } : {}));
      useStore.getState().toast(errorText(e), 'error');
    }
  },

  async askAssistant(text, model) {
    const open = get().assistant;
    if (!open || open.sending) return false;
    const read = ++assistantRead;
    set({ assistant: { ...open, sending: text } });
    const ok = await get().act(async () => {
      const fresh = await botsApi.askAssistant(open.roomId, text, model);
      // Si el turno ya ha terminado, su recarga es más reciente que esta respuesta.
      if (read === assistantRead) set((s) => (s.assistant ? { assistant: withAssistant(s.assistant, fresh) } : {}));
    });
    if (!ok && read === assistantRead) set((s) => (s.assistant ? { assistant: { ...s.assistant, sending: null } } : {}));
    return ok;
  },

  async resetAssistant() {
    const open = get().assistant;
    if (!open) return false;
    const ok = await get().act(() => botsApi.resetAssistant(open.roomId));
    await get().loadAssistant();
    return ok;
  },

  async applyTeam(messageId, model) {
    const open = get().assistant;
    if (!open) return false;
    return get().act(async () => {
      const roomId = await botsApi.applyTeam(open.roomId, messageId, model);
      await get().load();
      const here = get().selectedRoom === roomId && get().selected === null;
      get().selectRoom(roomId);
      if (here) await get().loadRoomThread();
    });
  },

  async load() {
    const read = ++listRead;
    try {
      const { bots, rooms, maxConcurrent, globalPaused, notificationsEnabled, globalSettings } = await botsApi.list();
      if (read !== listRead) return;
      const ids = new Set(bots.map((b) => b.bot.id));
      const nextRooms = rooms ?? get().rooms;
      const roomIds = new Set(nextRooms.map((r) => r.id));
      set((s) => ({
        loaded: true,
        error: null,
        bots,
        rooms: nextRooms,
        maxConcurrent,
        globalPaused: globalPaused ?? s.globalPaused,
        notificationsEnabled: notificationsEnabled ?? globalSettings?.notificationsEnabled ?? s.notificationsEnabled,
        globalSettings: globalSettings ?? s.globalSettings,
        live: Object.fromEntries(Object.entries(s.live).filter(([id]) => ids.has(id))),
        sending: Object.fromEntries(Object.entries(s.sending).filter(([id]) => ids.has(id))),
        roomSending: Object.fromEntries(Object.entries(s.roomSending).filter(([id]) => roomIds.has(id))),
        ...(s.selected && !ids.has(s.selected) ? { selected: null, thread: null } : {}),
        ...(s.selectedRoom && !roomIds.has(s.selectedRoom) ? { selectedRoom: null, roomThread: null, leaderLive: null } : {}),
        ...(s.assistant?.roomId && !roomIds.has(s.assistant.roomId) ? { assistant: null } : {}),
      }));
      listApplied?.();
    } catch (e) {
      if (read === listRead) set({ loaded: true, error: errorText(e) });
    }
  },

  select(botId) {
    if (get().assistant) get().closeAssistant();
    if (botId === get().selected && get().selectedRoom === null) return;
    threadRead++;
    roomThreadRead++;
    set({ selected: botId, selectedRoom: null, thread: null, roomThread: null, roomThreadError: null, leaderLive: null });
    if (botId) void get().loadThread();
  },

  selectRoom(roomId) {
    if (get().assistant) get().closeAssistant();
    if (roomId === get().selectedRoom && get().selected === null) return;
    threadRead++;
    roomThreadRead++;
    set({ selected: null, selectedRoom: roomId, thread: null, roomThread: null, roomThreadError: null, leaderLive: null });
    if (roomId) void get().loadRoomThread();
  },

  async loadThread() {
    const botId = get().selected;
    if (!botId) return;
    const read = ++threadRead;
    try {
      const fresh = await botsApi.thread(botId);
      if (read !== threadRead) return;
      set((s) => {
        const first = fresh.messages[0]?.seq ?? 0;
        const older = s.thread ? s.thread.messages.filter((m) => m.seq < first) : [];
        const runs = new Map([...(older.length ? s.thread!.runs : []), ...fresh.runs].map((r) => [r.id, r]));
        const known = s.live[botId];
        const live = { ...s.live };
        // La instantánea solo sustituye al turno que se sigue en directo si es otro: si no, va por detrás.
        if (!fresh.live) {
          if (!known?.roomId) delete live[botId];
        } else if (known?.runId !== fresh.live.runId) {
          live[botId] = { ...fresh.live, roomId: null, items: fresh.live.items.map(sanitizeTimelineItem) };
        }
        const { [botId]: _, ...sending } = s.sending;
        return {
          live,
          sending: fresh.live || fresh.messages.length !== (s.thread?.messages.length ?? -1) ? sending : s.sending,
          thread: { ...fresh, messages: [...older, ...fresh.messages.map(sanitizeMessage)], runs: [...runs.values()], hasMore: older.length ? s.thread!.hasMore : fresh.hasMore },
        };
      });
    } catch (e) {
      if (read === threadRead) useStore.getState().toast(errorText(e), 'error');
    }
  },

  async loadRoomThread() {
    const roomId = get().selectedRoom;
    if (!roomId) return;
    const read = ++roomThreadRead;
    // Turnos que ya se seguían al pedir la sala: si la respuesta no los trae, han acabado.
    const followed = new Set(Object.values(get().live).filter((l) => l.roomId === roomId).map((l) => l.runId));
    try {
      const fresh = await botsApi.roomThread(roomId);
      if (read !== roomThreadRead) return;
      set((s) => {
        const current = fresh.live ?? {};
        const live = Object.fromEntries(Object.entries(s.live)
          .filter(([botId, l]) => !followed.has(l.runId) || current[botId]?.runId === l.runId));
        for (const [botId, l] of Object.entries(current)) {
          if (live[botId]?.runId !== l.runId) {
            live[botId] = { ...l, roomId, items: l.items.map(sanitizeTimelineItem) };
          }
        }
        const { [roomId]: _, ...roomSending } = s.roomSending;
        const fresher = fresh.leader?.live ?? null;
        const leaderItems = fresher && s.leaderLive?.runId === fresher.runId ? s.leaderLive.items : null;
        return {
          live,
          leaderLive: fresher && { ...fresher, items: leaderItems?.length ? leaderItems : fresher.items.map(sanitizeTimelineItem) },
          roomSending: fresh.messages.length !== (s.roomThread?.messages.length ?? -1) ? roomSending : s.roomSending,
          roomThread: fresh,
          roomThreadError: null,
        };
      });
    } catch (e) {
      if (read !== roomThreadRead) return;
      if (get().roomThread) useStore.getState().toast(errorText(e), 'error');
      else set({ roomThreadError: errorText(e) });
    }
  },

  async loadOlder() {
    const { selected, thread } = get();
    const before = thread?.messages[0]?.seq;
    if (!selected || before == null || !thread?.hasMore) return;
    await get().act(async () => {
      const page = await botsApi.thread(selected, before);
      set((s) => {
        if (!s.thread || s.selected !== selected) return {};
        const runs = new Map([...page.runs, ...s.thread.runs].map((r) => [r.id, r]));
        return { thread: { ...s.thread, hasMore: page.hasMore, messages: mergeById(page.messages.map(sanitizeMessage), s.thread.messages), runs: [...runs.values()] } };
      });
    });
  },

  setDraft(botId, patch) {
    set((s) => ({ drafts: { ...s.drafts, [botId]: { ...draftOf(s, botId), ...patch } } }));
  },

  setRoomDraft(roomId, patch) {
    set((s) => ({ roomDrafts: { ...s.roomDrafts, [roomId]: { ...roomDraftOf(s, roomId), ...patch } } }));
  },

  setSending(botId, payload) {
    set((s) => {
      if (!payload) {
        const { [botId]: _, ...sending } = s.sending;
        return { sending };
      }
      return { sending: { ...s.sending, [botId]: payload } };
    });
  },

  setRoomSending(roomId, payload) {
    set((s) => {
      if (!payload) {
        const { [roomId]: _, ...roomSending } = s.roomSending;
        return { roomSending };
      }
      return { roomSending: { ...s.roomSending, [roomId]: payload } };
    });
  },

  handle(events) {
    set((s) => {
      let next: Reducible = {
        assistant: s.assistant,
        leaderLive: s.leaderLive,
        live: s.live,
        sending: s.sending,
        roomSending: s.roomSending,
        lastAckAt: s.lastAckAt,
        thread: s.thread,
        selected: s.selected,
        selectedRoom: s.selectedRoom,
        bots: s.bots,
        globalPaused: s.globalPaused,
        notificationsEnabled: s.notificationsEnabled,
        globalSettings: s.globalSettings,
      };
      for (const ev of events) next = { ...next, ...reduce(next, ev) };
      return next;
    });
  },

  async act(action) {
    try {
      await action();
      return true;
    } catch (e) {
      useStore.getState().toast(errorText(e), 'error');
      return false;
    }
  },

  setMaxConcurrent(n) {
    set({ maxConcurrent: n });
    void useStore.getState().setSetting('bots.maxConcurrent', n);
  },

  async setGlobalPaused(paused) {
    const ok = await get().act(() => botsApi.setGlobalPause(paused));
    if (ok) {
      set({ globalPaused: paused });
      void get().load();
    }
    return ok;
  },

  async setNotificationsEnabled(enabled) {
    const ok = await get().act(() => botsApi.setNotifications(enabled));
    if (ok) {
      set((s) => ({
        notificationsEnabled: enabled,
        globalSettings: { ...s.globalSettings, notificationsEnabled: enabled },
      }));
    }
    return ok;
  },

  async saveGlobalSettings(settings) {
    let saved: BotGlobalSettings | null = null;
    const ok = await get().act(async () => {
      saved = await botsApi.setSettings(settings);
    });
    if (ok && saved) {
      const next = saved as BotGlobalSettings;
      set({ globalSettings: next, notificationsEnabled: next.notificationsEnabled });
    }
    return ok;
  },
}));

/** Bots que esperan al usuario, para el indicador del Dock. */
export const botsNeedingYou = (s: Pick<BotsState, 'bots' | 'live'>): number =>
  s.bots.filter((b) => botMoment(b, s.live[b.bot.id]) === 'needs').length;

function maybeNotifyBot(
  botId: string,
  botName: string,
  kind: 'finished' | 'scheduled_finished' | 'permission' | 'question' | 'attention' | 'delegation_confirm' | 'delegation_finished',
  key: string,
  room?: { id: string; name: string },
) {
  const botsState = useBots.getState();
  const view = useStore.getState().view;
  const hidden = typeof document !== 'undefined' ? document.hidden : false;
  const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : true;
  const allow = room
    ? shouldNotifyRoom({
        notificationsEnabled: botsState.notificationsEnabled,
        view,
        selectedRoomId: botsState.selectedRoom,
        roomId: room.id,
        documentHidden: hidden,
        windowFocused: focused,
      })
    : shouldNotifyBot({
        notificationsEnabled: botsState.notificationsEnabled,
        view,
        selectedBotId: botsState.selected,
        botId,
        documentHidden: hidden,
        windowFocused: focused,
      });
  if (!allow) return;
  void botsApi.notifyNative({
    kind,
    key,
    botId,
    botName,
    roomId: room?.id,
    roomName: room?.name,
    locale: getLocale(),
  }).catch(() => undefined);
}

function maybeNotifyRoom(
  roomId: string,
  roomName: string,
  key: string,
  kind: 'room_reply' | 'team_run_finished' | 'team_run_failed' = 'room_reply',
) {
  const botsState = useBots.getState();
  const view = useStore.getState().view;
  const hidden = typeof document !== 'undefined' ? document.hidden : false;
  const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : true;
  if (!shouldNotifyRoom({
    notificationsEnabled: botsState.notificationsEnabled,
    view,
    selectedRoomId: botsState.selectedRoom,
    roomId,
    documentHidden: hidden,
    windowFocused: focused,
  })) {
    return;
  }
  void botsApi.notifyNative({
    kind,
    key,
    botId: '',
    botName: '',
    roomId,
    roomName,
    locale: getLocale(),
  }).catch(() => undefined);
}

/** Escucha `bot-event` desde el arranque: el Dock avisa aunque la sección esté cerrada. */
export async function subscribeBotEvents(): Promise<() => void> {
  let queue: BotEvent[] = [];
  let frame = 0;
  let timer = 0;
  const changed = new Set<string>();
  const changedRooms = new Set<string>();
  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    const batch = queue;
    queue = [];
    if (batch.length) useBots.getState().handle(batch);
  };
  // Avisos nativos: cada bot y cada sala con cambios se compara con lo último que se vio de ellos en la primera
  // lectura que se aplique. Si otra lectura adelanta a la suya, siguen pendientes en vez de perderse.
  const seenBots = new Map(useBots.getState().bots.map((b) => [b.bot.id, b]));
  const seenRooms = new Map(useBots.getState().rooms.map((r) => [r.id, r]));
  const pendingBots = new Set<string>();
  const pendingRooms = new Set<string>();
  const refresh = async () => {
    timer = 0;
    const { selected, selectedRoom, load, loadThread, loadRoomThread } = useBots.getState();
    const touched = new Set(changed);
    const touchedRooms = new Set(changedRooms);
    changed.clear();
    changedRooms.clear();
    for (const id of touched) pendingBots.add(id);
    for (const id of touchedRooms) pendingRooms.add(id);
    await load();
    if (selected && touched.has(selected)) void loadThread();
    if (selectedRoom && touchedRooms.has(selectedRoom)) void loadRoomThread();
  };
  /** Evalúa cambios de estado para emitir notificaciones nativas solo cuando procede. */
  const notifyChanges = () => {
    for (const next of useBots.getState().bots) {
      const prev = seenBots.get(next.bot.id);
      const due = pendingBots.delete(next.bot.id);
      if (due || !prev) seenBots.set(next.bot.id, next);
      if (!due || !prev) continue;
      const task = next.task;
      if (task && task.state === 'waiting') {
        const prevWait = prev.task?.id === task.id ? prev.task.waitReason : null;
        if (task.waitReason && ['limit', 'quota', 'fallback'].includes(task.waitReason) && prevWait !== task.waitReason) {
          maybeNotifyBot(next.bot.id, next.bot.name, 'attention', `bot:wait:${task.id}:${task.waitReason}`);
        }
      } else if (task && task.state === 'review' && task.error && prev.task?.state !== 'review') {
        maybeNotifyBot(next.bot.id, next.bot.name, 'attention', `bot:review:${task.id}`);
      }
      if (next.last && next.last.state === 'done' && next.last.id !== prev.last?.id) {
        const scheduled = next.last.source?.startsWith('schedule:') ?? false;
        const durationMs = (next.last.finishedAt ?? 0) - (next.last.startedAt ?? next.last.createdAt);
        if (scheduled) {
          maybeNotifyBot(next.bot.id, next.bot.name, 'scheduled_finished', `bot:done:${next.last.id}`);
        } else if (durationMs >= LONG_TASK_MS && !next.last.source?.startsWith('room:')) {
          maybeNotifyBot(next.bot.id, next.bot.name, 'finished', `bot:done:${next.last.id}`);
        }
      }
    }

    for (const room of useBots.getState().rooms) {
      const prev = seenRooms.get(room.id);
      const due = pendingRooms.delete(room.id);
      if (due || !prev) seenRooms.set(room.id, room);
      if (!due) continue;
      if (
        room.lastMessage
        && (room.lastMessage.senderKind === 'bot' || room.lastMessage.senderKind === 'leader')
        && room.lastMessage.createdAt !== prev?.lastMessage?.createdAt
      ) {
        maybeNotifyRoom(room.id, room.name, `room:reply:${room.id}:${room.lastMessage.createdAt}`);
      }
    }
  };
  listApplied = notifyChanges;
  const unlisten = await listen<BotEvent>('bot-event', ({ payload }) => {
    if (payload.type === 'botChanged') {
      flush();
      changed.add(payload.botId);
      timer ||= window.setTimeout(() => void refresh(), 40);
      return;
    }
    if (payload.type === 'roomChanged') {
      flush();
      changedRooms.add(payload.roomId);
      timer ||= window.setTimeout(() => void refresh(), 40);
      return;
    }
    if (
      payload.type === 'team_run_turn_started'
      || payload.type === 'team_run_handoff'
      || payload.type === 'team_run_paused'
      || payload.type === 'team_run_finished'
    ) {
      flush();
      changedRooms.add(payload.roomId);
      if (payload.type === 'team_run_finished' && (payload.state === 'done' || payload.state === 'failed')) {
        const roomObj = useBots.getState().rooms.find((r) => r.id === payload.roomId);
        if (roomObj) {
          maybeNotifyRoom(
            roomObj.id,
            roomObj.name,
            `room:team:${payload.runId}:${payload.state}`,
            payload.state === 'done' ? 'team_run_finished' : 'team_run_failed',
          );
        }
      }
      timer ||= window.setTimeout(() => void refresh(), 40);
      return;
    }
    if (payload.type === 'settingsChanged') {
      flush();
      useBots.getState().handle([payload]);
      return;
    }
    if (payload.type === 'delegation_proposed' || payload.type === 'delegation_started' || payload.type === 'delegation_finished') {
      flush();
      changed.add(payload.fromBotId);
      changed.add(payload.toBotId);
      if (payload.roomId) changedRooms.add(payload.roomId);
      timer ||= window.setTimeout(() => void refresh(), 40);
      // Una consulta entre bots de la sala es parte del trabajo de quien pregunta: avisa su respuesta, no cada ayuda.
      if (payload.type === 'delegation_finished' && payload.roomId && payload.returnToMe) return;
      const state = useBots.getState();
      const roomObj = payload.roomId ? state.rooms.find((r) => r.id === payload.roomId) : undefined;
      const roomTarget = roomObj ? { id: roomObj.id, name: roomObj.name } : undefined;
      if (payload.type === 'delegation_proposed') {
        const fromName = state.bots.find((b) => b.bot.id === payload.fromBotId)?.bot.name ?? 'Bot';
        maybeNotifyBot(payload.fromBotId, fromName, 'delegation_confirm', `bot:del:confirm:${payload.delegationId}`, roomTarget);
      } else if (payload.type === 'delegation_finished' && payload.status === 'done') {
        const toName = state.bots.find((b) => b.bot.id === payload.toBotId)?.bot.name ?? 'Bot';
        maybeNotifyBot(payload.fromBotId, toName, payload.askedUser ? 'question' : 'delegation_finished', `bot:del:done:${payload.delegationId}`, roomTarget);
      }
      return;
    }
    if (payload.type === 'assistantChanged') {
      flush();
      void useBots.getState().loadAssistant();
      if (useBots.getState().selectedRoom) void useBots.getState().loadRoomThread();
      return;
    }
    if (payload.type === 'globalPauseChanged' || payload.type === 'notificationsChanged') {
      flush();
      useBots.getState().handle([payload]);
      return;
    }
    if (payload.type === 'approval') {
      const state = useBots.getState();
      const found = Object.entries(state.live).find(([, l]) => l.runId === payload.runId);
      if (found) {
        const [botId, live] = found;
        const botName = state.bots.find((b) => b.bot.id === botId)?.bot.name ?? 'Bot';
        const roomObj = live.roomId ? state.rooms.find((r) => r.id === live.roomId) : undefined;
        maybeNotifyBot(
          botId,
          botName,
          'permission',
          `bot:approval:${payload.approvalId}`,
          roomObj ? { id: roomObj.id, name: roomObj.name } : undefined,
        );
      }
    }
    queue.push(payload);
    // Los textos llegan muy seguidos: un solo cambio por fotograma.
    if (payload.type === 'delta' || payload.type === 'output') {
      if (!frame) {
        frame = -1;
        const id = requestAnimationFrame(flush);
        if (frame === -1) frame = id;
      }
    } else flush();
  });
  void useBots.getState().load();
  return () => {
    unlisten();
    if (listApplied === notifyChanges) listApplied = null;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}
