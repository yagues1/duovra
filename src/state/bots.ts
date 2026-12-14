/**
 * Estado de la sección Bots. Va aparte del store del Chat a propósito: sus conversaciones, turnos y
 * avisos llegan por `bot-event` y nunca tocan los listados, los recientes ni las métricas del Chat.
 */
import { create } from 'zustand';
import { listen } from '../lib/tauriTransport';
import { botsApi, type BotLive, type BotSummary, type BotThread } from '../lib/bots/api';
import { botMoment } from '../lib/bots/present';
import { errorText } from '../lib/ipc';
import { capLiveOutput } from '../lib/liveOutput';
import { mergeTimelineItem, sanitizeMessage, sanitizeTimelineItem } from '../lib/sanitizeItems';
import type { Message, TimelineItem } from '../lib/types';
import { useStore, type RunEvent } from './store';

export type BotEvent =
  | { type: 'botChanged'; botId: string }
  | (Extract<RunEvent, { type: 'started' }> & { botId: string; taskId: string })
  | Exclude<RunEvent, { type: 'started' }>;

interface BotsState {
  loaded: boolean;
  error: string | null;
  bots: BotSummary[];
  maxConcurrent: number;
  selected: string | null;
  thread: BotThread | null;
  /** Turno en curso de cada bot. */
  live: Record<string, BotLive>;
  drafts: Record<string, { text: string; files: string[] }>;
  load: () => Promise<void>;
  select: (botId: string | null) => void;
  loadThread: () => Promise<void>;
  loadOlder: () => Promise<void>;
  setDraft: (botId: string, patch: Partial<{ text: string; files: string[] }>) => void;
  handle: (events: BotEvent[]) => void;
  /** Ejecuta una acción, muestra su error y devuelve si salió bien. */
  act: (action: () => Promise<unknown>) => Promise<boolean>;
  setMaxConcurrent: (n: number) => void;
}

const EMPTY = { text: '', files: [] };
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

/** Aplica un evento al turno en curso y al hilo abierto. Los que no son de un turno conocido se ignoran. */
function reduce(s: Pick<BotsState, 'live' | 'thread' | 'selected'>, ev: BotEvent): Partial<BotsState> {
  if (ev.type === 'started') {
    const live = { runId: ev.runId, messageId: ev.assistantMessage.id, items: [], approvals: {} };
    const thread = s.thread && s.selected === ev.botId ? { ...s.thread, messages: mergeById(s.thread.messages, [ev.userMessage, ev.assistantMessage]) } : s.thread;
    return { live: { ...s.live, [ev.botId]: live }, thread };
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
      return {
        live: rest,
        thread: s.thread && s.selected === botId && ev.message ? { ...s.thread, messages: mergeById(s.thread.messages, [ev.message]) } : s.thread,
      };
    }
    default: return {};
  }
}

export const useBots = create<BotsState>((set, get) => ({
  loaded: false, error: null, bots: [], maxConcurrent: 2, selected: null, thread: null, live: {}, drafts: {},

  async load() {
    const read = ++listRead;
    try {
      const { bots, maxConcurrent } = await botsApi.list();
      if (read !== listRead) return;
      const ids = new Set(bots.map((b) => b.bot.id));
      set((s) => ({
        loaded: true, error: null, bots, maxConcurrent,
        live: Object.fromEntries(Object.entries(s.live).filter(([id]) => ids.has(id))),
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
        return {
          live,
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

  handle(events) {
    set((s) => {
      let next: Pick<BotsState, 'live' | 'thread' | 'selected'> = { live: s.live, thread: s.thread, selected: s.selected };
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
}));

/** Bots que esperan al usuario, para el indicador del Dock. */
export const botsNeedingYou = (s: Pick<BotsState, 'bots' | 'live'>): number =>
  s.bots.filter((b) => botMoment(b, s.live[b.bot.id]) === 'needs').length;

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
  const refresh = () => {
    timer = 0;
    const { selected, load, loadThread } = useBots.getState();
    void load();
    if (selected && changed.has(selected)) void loadThread();
    changed.clear();
  };
  const unlisten = await listen<BotEvent>('bot-event', ({ payload }) => {
    if (payload.type === 'botChanged') {
      flush();
      changed.add(payload.botId);
      timer ||= window.setTimeout(refresh, 40);
      return;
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
