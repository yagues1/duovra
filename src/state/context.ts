/**
 * Estado del Context Engine 2.0 en la interfaz (1.0.11, fase 2).
 *
 * Separado del store principal: el estado del contexto se consulta bajo demanda (al montar el
 * indicador, al cambiar de agente y al terminar un turno), nunca mientras el usuario escribe. Los
 * eventos llegan por el mismo canal `run-event` que el resto de la ejecución.
 */
import { create } from 'zustand';
import { api, errorText } from '../lib/ipc';
import type { AgentId } from '../lib/types';
import { contextAlertTransition, liveContext, type Compaction, type ContextLevel, type ContextPrefs, type ContextStatus, type Memory, type MemoryDraft, type ProposedMemory } from '../lib/context';
import { useStore, type RunEvent } from './store';
import { tr } from '../i18n';
import { AGENT_NAME, displayTitle, fmtTokens } from '../lib/format';

/** Única superficie contextual: el gestor de memoria de una conversación (opcionalmente editando). */
export type ContextDialog = { kind: 'memory'; conversationId: string; edit?: MemoryDraft };

type CompactionEvent = { type: 'compaction'; conversationId: string; agent: AgentId; generation?: string; state: Compaction['state']; error?: string | null; detail?: Compaction };

interface ContextState {
  status: Record<string, ContextStatus | undefined>;
  /** Versión de los datos de cada conversación: sube al terminar un turno o cambiar la memoria. */
  version: Record<string, number>;
  compaction: Record<string, { agent: AgentId; generation?: string; state: Compaction['state']; error?: string | null } | undefined>;
  memories: Record<string, Memory[] | undefined>;
  memoriesComplete: Record<string, boolean | undefined>;
  memoryLoadState: Record<string, 'loading' | 'ready' | 'error' | undefined>;
  dialog: ContextDialog | null;
  refreshStatus(conversationId: string, agent: AgentId, includeBlock?: boolean): Promise<ContextStatus | null>;
  loadMemories(conversationId: string): Promise<Memory[]>;
  saveMemory(conversationId: string, draft: MemoryDraft): Promise<Memory | null>;
  archiveMemory(memory: Memory, archived: boolean): Promise<void>;
  deleteMemory(memory: Memory): Promise<void>;
  /** Define o edita el objetivo de la conversación (fase 5). Nunca inicia una ejecución. */
  setGoal(conversationId: string, content: string): Promise<Memory | null>;
  importMemories(conversationId: string, sourceMessageId: string, items: ProposedMemory[], archive: string[]): Promise<boolean>;
  /** `mode: null` vuelve a usar el ajuste global; recuerdos y mensajes elegidos se conservan. */
  setPrefs(conversationId: string, prefs: Partial<Omit<ContextPrefs, 'mode'>> & { mode: ContextPrefs['mode'] | null }): Promise<void>;
  compact(conversationId: string, agent: AgentId): Promise<void>;
  open(dialog: ContextDialog): void;
  close(): void;
  onRunEvent(ev: RunEvent | CompactionEvent): void;
}

const key = (conversationId: string, agent: AgentId) => `${conversationId}:${agent}`;
/** 1.0.30: último nivel de ocupación avisado por conversación y agente (ver `noteContextUsage`). */
const alerted = new Map<string, ContextLevel>();
const bump = (version: Record<string, number>, id: string) => ({ ...version, [id]: (version[id] ?? 0) + 1 });
const statusReads = new Map<string, symbol>();
const memoryReads = new Map<string, Promise<Memory[]>>();

export const useContextStore = create<ContextState>((set, get) => ({
  status: {},
  version: {},
  compaction: {},
  memories: {},
  memoriesComplete: {},
  memoryLoadState: {},
  dialog: null,

  async refreshStatus(conversationId, agent, includeBlock = false) {
    const k = key(conversationId, agent);
    const token = Symbol();
    statusReads.set(k, token);
    try {
      const status = await api.contextStatus(conversationId, agent, includeBlock);
      if (statusReads.get(k) !== token) return status;
      set((s) => ({
        status: { ...s.status, [k]: status },
        compaction: status.activeCompaction
          ? { ...s.compaction, [conversationId]: { agent: status.activeCompaction.agent, state: status.activeCompaction.state, generation: status.activeCompaction.generation } }
          : s.compaction,
      }));
      return status;
    } catch {
      return null;
    } finally {
      if (statusReads.get(k) === token) statusReads.delete(k);
    }
  },

  async loadMemories(conversationId) {
    const existing = memoryReads.get(conversationId);
    if (existing) return existing;
    const request: Promise<Memory[]> = Promise.resolve().then(async () => {
    if (memoryReads.get(conversationId) !== request) return get().memories[conversationId] ?? [];
    try {
      let list: Memory[];
      try {
        list = await api.memoryList(conversationId, true);
      } catch (error) {
        if (memoryReads.get(conversationId) !== request) return get().memories[conversationId] ?? [];
        list = await api.memoryList(conversationId, true);
      }
      if (memoryReads.get(conversationId) !== request) return get().memories[conversationId] ?? [];
      set((s) => ({ memories: { ...s.memories, [conversationId]: list }, memoriesComplete: { ...s.memoriesComplete, [conversationId]: true }, memoryLoadState: { ...s.memoryLoadState, [conversationId]: 'ready' } }));
      return list;
    } catch (error) {
      if (memoryReads.get(conversationId) !== request) return get().memories[conversationId] ?? [];
      set((s) => ({ memoryLoadState: { ...s.memoryLoadState, [conversationId]: 'error' } }));
      throw error;
    } finally {
      if (memoryReads.get(conversationId) === request) memoryReads.delete(conversationId);
    }
    });
    memoryReads.set(conversationId, request);
    set((s) => ({ memoryLoadState: { ...s.memoryLoadState, [conversationId]: 'loading' } }));
    return request;
  },

  async saveMemory(conversationId, draft) {
    try {
      const saved = await api.memorySave({
        id: draft.id, conversationId, content: draft.content, category: draft.category, priority: draft.priority,
        origin: draft.id ? undefined : draft.origin ?? 'manual', sourceMessages: draft.id ? undefined : draft.sourceMessages ?? [],
      });
      memoryReads.delete(conversationId);
      set((s) => ({
        memories: { ...s.memories, [conversationId]: upsert(s.memories[conversationId] ?? [], saved) },
        version: bump(s.version, conversationId),
      }));
      await get().loadMemories(conversationId).catch(() => undefined);
      return saved;
    } catch (e) {
      useStore.getState().toast(errorText(e), 'error');
      return null;
    }
  },

  async setGoal(conversationId, content) {
    try {
      const saved = await api.goalSet(conversationId, content);
      memoryReads.delete(conversationId);
      set((s) => ({
        memories: { ...s.memories, [conversationId]: upsert(s.memories[conversationId] ?? [], saved) },
        version: bump(s.version, conversationId),
      }));
      await get().loadMemories(conversationId).catch(() => undefined);
      return saved;
    } catch (e) {
      useStore.getState().toast(errorText(e), 'error');
      return null;
    }
  },

  async archiveMemory(memory, archived) {
    try {
      const saved = await api.memoryArchive(memory.id, archived);
      memoryReads.delete(memory.conversationId);
      set((s) => ({
        memories: { ...s.memories, [memory.conversationId]: upsert(s.memories[memory.conversationId] ?? [], saved) },
        version: bump(s.version, memory.conversationId),
      }));
      await get().loadMemories(memory.conversationId).catch(() => undefined);
    } catch (e) {
      useStore.getState().toast(errorText(e), 'error');
    }
  },

  async deleteMemory(memory) {
    try {
      await api.memoryDelete(memory.id);
      memoryReads.delete(memory.conversationId);
      set((s) => ({
        memories: { ...s.memories, [memory.conversationId]: (s.memories[memory.conversationId] ?? []).filter((m) => m.id !== memory.id) },
        version: bump(s.version, memory.conversationId),
      }));
      await get().loadMemories(memory.conversationId).catch(() => undefined);
    } catch (e) {
      useStore.getState().toast(errorText(e), 'error');
    }
  },

  async importMemories(conversationId, sourceMessageId, items, archive) {
    try {
      const imported = await api.memoryImport(conversationId, sourceMessageId, items, archive);
      memoryReads.delete(conversationId);
      const archived = new Set(archive);
      set((s) => ({
        memories: { ...s.memories, [conversationId]: imported.reduce((list, memory) => upsert(list, memory), (s.memories[conversationId] ?? []).map((memory) => archived.has(memory.id) ? { ...memory, archived: true } : memory)) },
        memoriesComplete: { ...s.memoriesComplete, [conversationId]: false },
        version: bump(s.version, conversationId),
      }));
      await get().loadMemories(conversationId).catch(() => undefined);
      return true;
    } catch (e) {
      useStore.getState().toast(errorText(e), 'error');
      return false;
    }
  },

  async setPrefs(conversationId, prefs) {
    try {
      const saved = await api.setContextPrefs(conversationId, prefs);
      useStore.setState((s) => ({ conversations: s.conversations.map((c) => (c.id === conversationId ? { ...c, contextPrefs: saved } : c)) }));
      set((s) => ({ version: bump(s.version, conversationId) }));
    } catch (e) {
      useStore.getState().toast(errorText(e), 'error');
    }
  },

  async compact(conversationId, agent) {
    try {
      await api.compactNative(conversationId, agent);
    } catch (e) {
      // El backend ya emitió el fallo; se informa por si el evento no llegó a esta vista.
      useStore.getState().toast(errorText(e), 'error');
    }
  },


  open(dialog) {
    set({ dialog });
  },
  close() {
    set({ dialog: null });
  },

  onRunEvent(ev) {
    if (ev.type === 'compaction') {
      const current = get().compaction[ev.conversationId];
      const inFlight = !!current && !['completed', 'failed', 'unknown'].includes(current.state);
      // Una compactación del proveedor dentro del turno llega sin `generation`: solo cede ante una
      // compactación manual todavía en curso; un evento de otra generación siempre es antiguo.
      if (ev.generation ? ev.state !== 'requested' && current?.generation && ev.generation !== current.generation : inFlight) return;
      if (current?.generation === ev.generation && current?.state === ev.state && ev.generation) return;
      // Una lectura iniciada antes de este evento no puede restaurar su estado antiguo.
      for (const agent of ['codex', 'claude', 'google'] as AgentId[]) statusReads.delete(key(ev.conversationId, agent));
      const terminal = ev.state === 'completed' || ev.state === 'failed' || ev.state === 'unknown';
      // Tras compactar, el aviso de umbral se rearma: si vuelve a llenarse, se avisa de nuevo.
      if (ev.state === 'completed') alerted.delete(key(ev.conversationId, ev.agent));
      set((s) => ({
        compaction: { ...s.compaction, [ev.conversationId]: { agent: ev.agent, generation: ev.generation, state: ev.state, error: ev.error } },
        version: terminal ? bump(s.version, ev.conversationId) : s.version,
      }));
      if (terminal) {
        const toast = useStore.getState().toast;
        const detail = ev.detail;
        const auto = detail?.trigger === 'auto' || detail?.trigger === 'automatic';
        if (ev.state === 'completed' && auto) {
          // 1.0.30: compactación automática del proveedor durante un turno (antes no se avisaba).
          toast(detail?.preTokens && detail?.postTokens
            ? tr('{agent} compactó automáticamente su contexto: de {before} a {after} tokens.', { agent: AGENT_NAME[ev.agent], before: fmtTokens(detail.preTokens), after: fmtTokens(detail.postTokens) })
            : tr('{agent} compactó automáticamente su contexto nativo.', { agent: AGENT_NAME[ev.agent] }));
        } else if (ev.state === 'completed') toast(tr('{agent} compactó su contexto nativo.', { agent: AGENT_NAME[ev.agent] }));
        else if (ev.state === 'failed') toast(ev.error ? errorText(ev.error) : tr('No se pudo compactar el contexto de {agent}.', { agent: AGENT_NAME[ev.agent] }), 'error');
        else toast(tr('{agent} no confirmó el final de la compactación.', { agent: AGENT_NAME[ev.agent] }), 'error');
      }
      return;
    }
    if (ev.type === 'finished') {
      set((s) => {
        const nextVersion = bump(s.version, ev.conversationId);
        const msg = ev.message;
        const agent = msg?.agent;
        if (!msg || !agent || !msg.usage) return { version: nextVersion };
        const k = key(ev.conversationId, agent);
        const existing = s.status[k];
        if (!existing) return { version: nextVersion };
        const live = liveContext(msg.usage, msg.model, existing.native);
        if (!live) return { version: nextVersion };
        return {
          version: nextVersion,
          status: {
            ...s.status,
            [k]: {
              ...existing,
              native: {
                ...existing.native,
                hasSession: true,
                model: msg.model ?? existing.native.model,
                contextTokens: live.tokens,
                contextWindow: live.window,
                percent: live.percent,
                source: 'provider',
                estimate: live.estimate,
                updatedAt: msg.completedAt ?? Date.now(),
              },
            },
          },
        };
      });
    }
  },
}));

/**
 * Avisos de umbral de contexto en tiempo real (1.0.30), con la misma regla para Claude, Codex y Google.
 * Se llama con cada evento `usage` del turno: calcula la ocupación en vivo (tokens y ventana que
 * comunicó el proveedor; nunca una suposición) y avisa una vez al cruzar el 80 % y otra al cruzar el
 * 90 %. Una cota inferior (Google) solo avisa cuando ya garantiza el umbral.
 */
export function noteContextUsage(conversationId: string): ContextLevel | null {
  const main = useStore.getState();
  const run = main.runs[conversationId];
  if (!run || run.persistencePending) return null;
  const k = key(conversationId, run.agent);
  const known = useContextStore.getState().status[k]?.native;
  const live = liveContext(run.usage, run.resolvedModel ?? run.model, known);
  const { notify, level } = contextAlertTransition(alerted.get(k), live?.percent);
  if (level) alerted.set(k, level);
  if (!notify || !live) return null;
  const agent = AGENT_NAME[run.agent];
  const percent = live.percent < 10 ? live.percent.toFixed(1) : String(Math.round(live.percent));
  // Sin compactación integrada (Google) el aviso no propone una acción que fallaría.
  const report = main.capabilities[run.agent];
  const compactCap = report && report !== 'loading' && 'capabilities' in report ? report.capabilities.find((c) => c.id === 'compact') : null;
  const canCompact = !compactCap || (compactCap.integrated !== 'no' && (compactCap.status === 'supported' || compactCap.status === 'experimental'));
  const text = notify === 'danger'
    ? canCompact
      ? tr('El contexto de {agent} está casi lleno ({percent} %). Compacta o empieza una conversación nueva antes de la siguiente tarea larga.', { agent, percent })
      : tr('El contexto de {agent} está casi lleno ({percent} %). Continúa en una conversación nueva antes de la siguiente tarea larga.', { agent, percent })
    : tr('{agent} ya usa el {percent} % de su ventana de contexto.', { agent, percent });
  const conv = main.conversations.find((c) => c.id === conversationId);
  const away = main.activeConversationId !== conversationId && conv;
  main.toast(away ? tr('«{title}»: {text}', { title: displayTitle(conv.title), text }) : text, notify === 'danger' ? 'error' : 'info');
  return notify;
}

/** Solo para pruebas: olvida los avisos registrados. */
export function resetContextAlerts() {
  alerted.clear();
}

function upsert(list: Memory[], m: Memory): Memory[] {
  const i = list.findIndex((x) => x.id === m.id);
  if (i === -1) return [m, ...list];
  const next = list.slice();
  next[i] = m;
  return next;
}

