// Historial de Live Preview por conversación (1.0.24). La vista nativa es una por espacio, pero lo que
// el usuario visitó desde un chat (atrás/adelante, autocompletado y última dirección) no aparece en
// otro: cada conversación lleva su propia pila de entradas.
import { create } from 'zustand';
import { useStore } from './store';

export interface ConversationNav {
  /** Pila de navegación; `index` apunta a la entrada actual. */
  entries: string[];
  index: number;
  /** Direcciones recientes para el autocompletado (la más reciente primero). */
  recent: string[];
  /** Última actividad, para podar conversaciones antiguas. */
  at: number;
}

const SETTING = 'ui.livePreview.conversations';
const MAX_ENTRIES = 30;
const MAX_RECENT = 12;
const MAX_CONVERSATIONS = 200;
const EMPTY: ConversationNav = { entries: [], index: -1, recent: [], at: 0 };

interface HistoryState {
  byConversation: Record<string, ConversationNav>;
  /** Traslado atrás/adelante en curso: la próxima visita a `url` mueve el índice en vez de apilar. */
  traversal: Record<string, { url: string; index: number } | undefined>;
  get: (conversationId: string) => ConversationNav;
  /** Una página cargada en la conversación: apila la entrada (o completa un atrás/adelante). */
  visit: (conversationId: string, url: string) => void;
  /** Dirección elegida en la barra: entra en el autocompletado de esa conversación. */
  remember: (conversationId: string, url: string) => void;
  /** Destino de atrás (`-1`) o adelante (`1`), o `undefined` si no hay. Lo registra como traslado. */
  step: (conversationId: string, delta: -1 | 1) => string | undefined;
  clearRecent: (conversationId: string) => void;
}

let loadedOnce = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function sanitize(raw: unknown): Record<string, ConversationNav> {
  if (!raw || typeof raw !== 'object') return {};
  const strings = (v: unknown, max: number) => Array.isArray(v) ? v.filter((u): u is string => typeof u === 'string' && !!u).slice(-max) : [];
  const out: Record<string, ConversationNav> = {};
  for (const [id, value] of Object.entries(raw as Record<string, Partial<ConversationNav>>)) {
    if (!value || typeof value !== 'object') continue;
    const entries = strings(value.entries, MAX_ENTRIES);
    const index = typeof value.index === 'number' ? Math.min(Math.max(-1, Math.trunc(value.index)), entries.length - 1) : entries.length - 1;
    out[id] = { entries, index, recent: strings(value.recent, MAX_RECENT), at: typeof value.at === 'number' ? value.at : 0 };
  }
  return out;
}

function persist(map: Record<string, ConversationNav>) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const kept = Object.entries(map).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_CONVERSATIONS);
    void useStore.getState().setSetting(SETTING, Object.fromEntries(kept));
  }, 400);
}

export const useLivePreviewHistory = create<HistoryState>((set, get) => {
  const all = () => {
    if (!loadedOnce) {
      loadedOnce = true;
      const stored = sanitize(useStore.getState().settings[SETTING]);
      if (Object.keys(stored).length) set((s) => ({ byConversation: { ...stored, ...s.byConversation } }));
    }
    return get().byConversation;
  };
  const write = (conversationId: string, next: ConversationNav) => {
    const map = { ...all(), [conversationId]: { ...next, at: Date.now() } };
    set({ byConversation: map });
    persist(map);
  };
  return {
    byConversation: {},
    traversal: {},
    get(conversationId) {
      return all()[conversationId] ?? EMPTY;
    },
    visit(conversationId, url) {
      if (!/^https?:\/\//i.test(url)) return;
      const nav = get().get(conversationId);
      const pending = get().traversal[conversationId];
      if (pending && pending.url === url && nav.entries[pending.index] === url) {
        set((s) => ({ traversal: { ...s.traversal, [conversationId]: undefined } }));
        if (nav.index !== pending.index) write(conversationId, { ...nav, index: pending.index });
        return;
      }
      if (pending) set((s) => ({ traversal: { ...s.traversal, [conversationId]: undefined } }));
      if (nav.entries[nav.index] === url) return;
      const entries = [...nav.entries.slice(0, nav.index + 1), url].slice(-MAX_ENTRIES);
      write(conversationId, { ...nav, entries, index: entries.length - 1 });
    },
    remember(conversationId, url) {
      const nav = get().get(conversationId);
      write(conversationId, { ...nav, recent: [url, ...nav.recent.filter((u) => u !== url)].slice(0, MAX_RECENT) });
    },
    step(conversationId, delta) {
      const nav = get().get(conversationId);
      const index = nav.index + delta;
      const url = nav.entries[index];
      if (index < 0 || !url) return undefined;
      set((s) => ({ traversal: { ...s.traversal, [conversationId]: { url, index } } }));
      return url;
    },
    clearRecent(conversationId) {
      write(conversationId, { ...get().get(conversationId), recent: [] });
    },
  };
});

/** Estado de navegación de la conversación (reactivo). */
export function useConversationNav(conversationId: string | null | undefined): ConversationNav {
  const nav = useLivePreviewHistory((s) => (conversationId ? s.byConversation[conversationId] : undefined));
  // Sin escrituras durante el render: antes de la primera carga se lee directamente de los ajustes.
  const stored = useStore((s) => (!nav && conversationId ? s.settings[SETTING] : undefined));
  return nav ?? (conversationId && stored ? sanitize(stored)[conversationId] : undefined) ?? EMPTY;
}

/** Solo para pruebas. */
export function resetLivePreviewHistoryForTests() {
  loadedOnce = false;
  useLivePreviewHistory.setState({ byConversation: {}, traversal: {} });
}
