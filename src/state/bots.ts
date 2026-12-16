/**
 * Estado de la sección Bots. Va aparte del store del Chat a propósito: sus conversaciones, turnos y
 * avisos llegan por `bot-event` y nunca tocan los listados, los recientes ni las métricas del Chat.
 */
import { create } from 'zustand';
import { listen } from '../lib/tauriTransport';
import { botsApi, type BotLive, type BotSummary, type BotThread } from '../lib/bots/api';
import { botMoment, replyRequestsContinue, shouldNotifyBot } from '../lib/bots/present';
import { errorText } from '../lib/ipc';
import { capLiveOutput } from '../lib/liveOutput';
import { mergeTimelineItem, sanitizeMessage, sanitizeTimelineItem } from '../lib/sanitizeItems';
import type { Message, TimelineItem } from '../lib/types';
import { getLocale } from '../i18n';
import { useStore, type RunEvent } from './store';

export type BotEvent =
  | { type: 'botChanged'; botId: string }
  | { type: 'globalPauseChanged'; paused: boolean }
  | { type: 'notificationsChanged'; enabled: boolean }
  | (Extract<RunEvent, { type: 'started' }> & { botId: string; taskId: string })
  | Exclude<RunEvent, { type: 'started' }>;

export interface BotSending {
  text: string;
  files: string[];
  at: number;
}

interface BotsState {
  loaded: boolean;
  error: string | null;
  bots: BotSummary[];
  maxConcurrent: number;
  globalPaused: boolean;
  notificationsEnabled: boolean;
  selected: string | null;
  thread: BotThread | null;
  /** Turno en curso de cada bot. */
  live: Record<string, BotLive>;
  /** Envío en vuelo (sending) antes de que llegue `started`. */
  sending: Record<string, BotSending>;
  /** Instante del último turno completado con éxito por bot (acento breve de la mascota). */
  lastAckAt: Record<string, number>;
  drafts: Record<string, { text: string; files: string[] }>;
  load: () => Promise<void>;
  select: (botId: string | null) => void;
  loadThread: () => Promise<void>;
  loadOlder: () => Promise<void>;
  setDraft: (botId: string, patch: Partial<{ text: string; files: string[] }>) => void;
  setSending: (botId: string, payload: BotSending | null) => void;
  handle: (events: BotEvent[]) => void;
  /** Ejecuta una acción, muestra su error y devuelve si salió bien. */
  act: (action: () => Promise<unknown>) => Promise<boolean>;
  setMaxConcurrent: (n: number) => void;
  setGlobalPaused: (paused: boolean) => Promise<boolean>;
  setNotificationsEnabled: (enabled: boolean) => Promise<boolean>;
}

const EMPTY = { text: '', files: [] };
const LONG_TASK_MS = 20_000;
export const draftOf = (s: BotsState, id: string) => s.drafts[id] ?? EMPTY;
let listRead = 0;
let threadRead = 0;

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

type Reducible = Pick<BotsState, 'live' | 'sending' | 'lastAckAt' | 'thread' | 'selected' | 'bots' | 'globalPaused' | 'notificationsEnabled'>;

/** Aplica un evento al turno en curso y al hilo abierto. Los que no son de un turno conocido se ignoran. */
function reduce(s: Reducible, ev: BotEvent): Partial<BotsState> {
  if (ev.type === 'globalPauseChanged') {
    return { globalPaused: ev.paused };
  }
  if (ev.type === 'notificationsChanged') {
    return { notificationsEnabled: ev.enabled };
  }
  if (ev.type === 'started') {
    const live = { runId: ev.runId, messageId: ev.assistantMessage.id, items: [], approvals: {} };
    const { [ev.botId]: _, ...sending } = s.sending;
    const thread = s.thread && s.selected === ev.botId ? { ...s.thread, messages: mergeById(s.thread.messages, [ev.userMessage, ev.assistantMessage]) } : s.thread;
    return { live: { ...s.live, [ev.botId]: live }, sending, thread };
  }
  if (ev.type === 'interaction') {
    if (!s.thread || s.thread.summary.bot.conversationId !== ev.conversationId) return {};
    return { thread: { ...s.thread, interactions: [...s.thread.interactions.filter((i) => i.id !== ev.interaction.id), ev.interaction] } };
  }
  if (!('runId' in ev)) return {};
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
      if (thread && s.selected === botId) {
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
  maxConcurrent: 2,
  globalPaused: false,
  notificationsEnabled: true,
  selected: null,
  thread: null,
  live: {},
  sending: {},
  lastAckAt: {},
  drafts: {},

  async load() {
    const read = ++listRead;
    try {
      const { bots, maxConcurrent, globalPaused, notificationsEnabled } = await botsApi.list();
      if (read !== listRead) return;
      const ids = new Set(bots.map((b) => b.bot.id));
      set((s) => ({
        loaded: true,
        error: null,
        bots,
        maxConcurrent,
        globalPaused: globalPaused ?? s.globalPaused,
        notificationsEnabled: notificationsEnabled ?? s.notificationsEnabled,
        live: Object.fromEntries(Object.entries(s.live).filter(([id]) => ids.has(id))),
        sending: Object.fromEntries(Object.entries(s.sending).filter(([id]) => ids.has(id))),
        ...(s.selected && !ids.has(s.selected) ? { selected: null, thread: null } : {}),
      }));
    } catch (e) {
      if (read === listRead) set({ loaded: true, error: errorText(e) });
    }
  },

  select(botId) {
    if (botId === get().selected) return;
    threadRead++;
    set({ selected: botId, thread: null });
    if (botId) void get().loadThread();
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
        if (!fresh.live) delete live[botId];
        else if (known?.runId !== fresh.live.runId) live[botId] = { ...fresh.live, items: fresh.live.items.map(sanitizeTimelineItem) };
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

  setSending(botId, payload) {
    set((s) => {
      if (!payload) {
        const { [botId]: _, ...sending } = s.sending;
        return { sending };
      }
      return { sending: { ...s.sending, [botId]: payload } };
    });
  },

  handle(events) {
    set((s) => {
      let next: Reducible = {
        live: s.live,
        sending: s.sending,
        lastAckAt: s.lastAckAt,
        thread: s.thread,
        selected: s.selected,
        bots: s.bots,
        globalPaused: s.globalPaused,
        notificationsEnabled: s.notificationsEnabled,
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
    if (ok) set({ notificationsEnabled: enabled });
    return ok;
  },
}));

/** Bots que esperan al usuario, para el indicador del Dock. */
export const botsNeedingYou = (s: Pick<BotsState, 'bots' | 'live'>): number =>
  s.bots.filter((b) => botMoment(b, s.live[b.bot.id]) === 'needs').length;

function maybeNotifyBot(
  botId: string,
  botName: string,
  kind: 'finished' | 'scheduled_finished' | 'permission' | 'question' | 'attention',
  key: string,
) {
  const botsState = useBots.getState();
  const view = useStore.getState().view;
  const hidden = typeof document !== 'undefined' ? document.hidden : false;
  const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : true;
  if (!shouldNotifyBot({
    notificationsEnabled: botsState.notificationsEnabled,
    view,
    selectedBotId: botsState.selected,
    botId,
    documentHidden: hidden,
    windowFocused: focused,
  })) {
    return;
  }
  void botsApi.notifyNative({
    kind,
    key,
    botId,
    botName,
    locale: getLocale(),
  }).catch(() => undefined);
}

/** Escucha `bot-event` desde el arranque: el Dock avisa aunque la sección esté cerrada. */
export async function subscribeBotEvents(): Promise<() => void> {
  let queue: BotEvent[] = [];
  let frame = 0;
  let timer = 0;
  const changed = new Set<string>();
  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    const batch = queue;
    queue = [];
    if (batch.length) useBots.getState().handle(batch);
  };
  const refresh = async () => {
    timer = 0;
    const prevBots = new Map(useBots.getState().bots.map((b) => [b.bot.id, b]));
    const { selected, load, loadThread } = useBots.getState();
    const touched = new Set(changed);
    changed.clear();
    await load();
    if (selected && touched.has(selected)) void loadThread();

    // Evalúa cambios de estado para emitir notificaciones nativas solo cuando procede.
    const nextBots = useBots.getState().bots;
    for (const next of nextBots) {
      if (!touched.has(next.bot.id)) continue;
      const prev = prevBots.get(next.bot.id);
      if (!prev) continue;
      const task = next.task;
      if (task && task.state === 'waiting') {
        const prevWait = prev.task?.id === task.id ? prev.task.waitReason : null;
        if (task.waitReason === 'question' && prevWait !== 'question') {
          maybeNotifyBot(next.bot.id, next.bot.name, 'question', `bot:question:${task.id}:${task.waitReason}`);
        } else if (task.waitReason && ['limit', 'quota', 'fallback'].includes(task.waitReason) && prevWait !== task.waitReason) {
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
        } else if (durationMs >= LONG_TASK_MS) {
          maybeNotifyBot(next.bot.id, next.bot.name, 'finished', `bot:done:${next.last.id}`);
        }
      }
    }
  };
  const unlisten = await listen<BotEvent>('bot-event', ({ payload }) => {
    if (payload.type === 'botChanged') {
      flush();
      changed.add(payload.botId);
      timer ||= window.setTimeout(() => void refresh(), 40);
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
        const [botId] = found;
        const botName = state.bots.find((b) => b.bot.id === botId)?.bot.name ?? 'Bot';
        maybeNotifyBot(botId, botName, 'permission', `bot:approval:${payload.approvalId}`);
      }
    }
    queue.push(payload);
    // Los textos llegan muy seguidos: un solo cambio por fotograma.
    if (payload.type === 'delta' || payload.type === 'output') frame ||= requestAnimationFrame(flush);
    else flush();
  });
  void useBots.getState().load();
  return () => {
    unlisten();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}
