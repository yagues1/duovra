// Estado de Live Preview por espacio (proyecto o worktree). Nada se mezcla entre espacios: URL,
// servidor, tamaños, elementos, capturas y avisos van siempre bajo su id de espacio.
import { create } from 'zustand';
import { useStore } from './store';
import { spaceOf } from '../lib/worktrees';
import { DEFAULT_VIEWPORT, type Capture, type ElementInfo, type LpSummary, type PreviewRef, type Viewport } from '../lib/livePreview';
import { tr } from '../i18n';
import { sanitizeElementInfo } from '../lib/livePreviewSanitize';
import { useLivePreviewHistory } from './livePreviewHistory';

export interface SpaceConfig {
  url: string;
  /** Comando de desarrollo (opcional). Solo se ejecuta al pulsar «Iniciar». */
  command: string;
  viewport: Viewport;
  recent: string[];
  /** 1.0.22: recargar la página cuando un agente termina de editar archivos de este espacio. */
  autoReload: boolean;
}

/** Omit sobre cada variante de la unión (Omit directo la aplanaría). */
export type NewPreviewRef = PreviewRef extends infer R ? R extends PreviewRef ? Omit<R, 'id'> : never : never;

export type Drawer = 'console' | 'network' | 'server' | 'element' | 'captures' | null;
interface SelectionIdentity { conversationId: string; space: string; instance: string; document: number; generation: number }
export interface NoteDraft { selectionId: number; text: string; include: boolean; capture: Capture | null; confirmed: boolean; invalidated?: boolean }

const SETTING = 'ui.livePreview';
const EMPTY: SpaceConfig = { url: '', command: '', viewport: DEFAULT_VIEWPORT, recent: [], autoReload: false };

interface LpState {
  configs: Record<string, SpaceConfig>;
  live: Record<string, LpSummary>;
  retired: Record<string, string[]>;
  /** La vista nativa existe (o se está creando) para el espacio. */
  open: Record<string, boolean>;
  element: Record<string, (SelectionIdentity & { node: number; info: ElementInfo }) | null>;
  captures: Record<string, Capture[]>;
  pointing: SelectionIdentity | null;
  selection: (SelectionIdentity & { info: ElementInfo; id: number }) | null;
  notes: Record<string, NoteDraft>;
  recoveredNotes: Record<string, string[]>;
  updateNote: (conversationId: string, selectionId: number, patch: Partial<NoteDraft>) => void;
  prepareNote: (space: string, instance: string, document: number, info: ElementInfo, generation?: number) => void;
  cancelNote: () => void;
  drawer: Record<string, Drawer>;
  expanded: boolean;
  /** Dirección que el usuario pidió abrir desde la conversación (se abre al mostrar la vista). */
  pending: Record<string, string | undefined>;
  /** Referencias pendientes de enviar, por conversación. */
  refs: Record<string, PreviewRef[]>;
  config: (space: string) => SpaceConfig;
  setConfig: (space: string, patch: Partial<SpaceConfig>) => void;
  remember: (space: string, url: string) => void;
  setLive: (summary: LpSummary) => boolean;
  setOpen: (space: string, open: boolean) => void;
  setElement: (space: string, element: { node: number; info: ElementInfo; instance: string; document: number; generation: number } | null) => boolean;
  addCapture: (space: string, capture: Capture) => void;
  setDrawer: (space: string, drawer: Drawer) => void;
  setExpanded: (expanded: boolean) => void;
  addRef: (ref: NewPreviewRef) => boolean;
  removeRef: (conversationId: string, id: string) => void;
  takeRefs: (conversationId: string) => PreviewRef[];
  requestOpen: (space: string, url: string) => void;
  consumePending: (space: string) => string | undefined;
}

let saveTimer = 0;
function persist(configs: Record<string, SpaceConfig>) {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void useStore.getState().setSetting(SETTING, configs), 400);
}

function loaded(): Record<string, SpaceConfig> {
  const raw = useStore.getState().settings[SETTING];
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, SpaceConfig> = {};
  for (const [space, value] of Object.entries(raw as Record<string, Partial<SpaceConfig>>)) {
    out[space] = {
      url: typeof value.url === 'string' ? value.url : '',
      command: typeof value.command === 'string' ? value.command : '',
      viewport: { ...DEFAULT_VIEWPORT, ...(value.viewport ?? {}) },
      recent: Array.isArray(value.recent) ? value.recent.filter((u): u is string => typeof u === 'string').slice(0, 12) : [],
      autoReload: value.autoReload === true,
    };
  }
  return out;
}

/** Conversación activa si pertenece a este espacio (proyecto o worktree), o `null`. */
export function activeConversationIn(space: string, state: ReturnType<typeof useStore.getState> = useStore.getState()): string | null {
  const conv = state.conversations.find((c) => c.id === state.activeConversationId);
  return conv && spaceOf(conv) === space ? conv.id : null;
}

let nextRef = 0;
let nextSelection = 0;

const sameDocument = (identity: SelectionIdentity, summary: LpSummary) => !!summary.alive && !summary.nav?.loading && identity.instance === summary.instance && identity.document === summary.document;
function invalidateNotes(notes: Record<string, NoteDraft>, selection: LpState['selection']) {
  return selection && notes[selection.conversationId] ? { ...notes, [selection.conversationId]: { ...notes[selection.conversationId], capture: null, confirmed: false, invalidated: true } } : notes;
}

export const useLivePreview = create<LpState>((set, get) => ({
  configs: {},
  live: {},
  retired: {},
  open: {},
  element: {},
  captures: {},
  selection: null,
  pointing: null,
  notes: {},
  recoveredNotes: {},
  updateNote(conversationId, selectionId, patch) {
    set((s) => s.notes[conversationId]?.selectionId === selectionId ? { notes: { ...s.notes, [conversationId]: { ...s.notes[conversationId], ...patch, selectionId } } } : s);
  },
  cancelNote() { set((s) => ({ notes: invalidateNotes(s.notes, s.selection), element: s.selection ? { ...s.element, [s.selection.space]: null } : s.element, selection: null, pointing: null })); },
  prepareNote(space, instance, document, info, generation) {
    const app = useStore.getState();
    const conv = app.conversations.find((c) => c.id === app.activeConversationId);
    const live = get().live[space];
    const pointing = get().pointing;
    if (!pointing || pointing.space !== space || pointing.conversationId !== conv?.id || pointing.instance !== instance || pointing.document !== document || pointing.generation !== (generation ?? live?.generation ?? 0)) return;
    if (!conv || spaceOf(conv) !== space || !live?.alive || live.instance !== instance || live.document !== document) return;
    const previous = get().notes[conv.id];
    const id = ++nextSelection;
    set((s) => ({ notes: { ...invalidateNotes(s.notes, s.selection), [conv.id]: { selectionId: id, text: '', include: false, capture: null, confirmed: false } },
      recoveredNotes: previous?.text ? { ...s.recoveredNotes, [conv.id]: [...s.recoveredNotes[conv.id] ?? [], previous.text] } : s.recoveredNotes,
      selection: { ...pointing, id, info: sanitizeElementInfo(info) } }));
    get().setExpanded(false);
    app.closePanel();
  },
  drawer: {},
  expanded: false,
  pending: {},
  refs: {},
  config(space) {
    const configs = Object.keys(get().configs).length ? get().configs : loaded();
    return configs[space] ?? EMPTY;
  },
  setConfig(space, patch) {
    const configs = { ...(Object.keys(get().configs).length ? get().configs : loaded()) };
    configs[space] = { ...(configs[space] ?? EMPTY), ...patch };
    set({ configs });
    persist(configs);
  },
  remember(space, url) {
    const current = get().config(space);
    get().setConfig(space, { url, recent: [url, ...current.recent.filter((u) => u !== url)].slice(0, 12) });
  },
  setLive(summary) {
    const app = useStore.getState();
    const conv = app.conversations.find((c) => c.id === app.activeConversationId);
    const old = get().live[summary.space];
    if (summary.serverOnly) {
      set((s) => ({ live: { ...s.live, [summary.space]: { ...(old ?? { space: summary.space, alive: false }), server: summary.server } } }));
      return false;
    }
    const instance = summary.instance;
    if (!instance || get().retired[summary.space]?.includes(instance) ||
        (old?.instanceEpoch != null && (summary.instanceEpoch ?? -1) < old.instanceEpoch)) return false;
    if (!summary.alive) {
      if (summary.generation == null) return false;
      if (!old?.alive || old.instance !== instance) {
        set((s) => ({ retired: { ...s.retired, [summary.space]: [...s.retired[summary.space] ?? [], instance] } }));
        return false;
      }
    }
    if (summary.alive && old?.instance === summary.instance && old.summaryRevision != null && summary.summaryRevision != null && summary.summaryRevision <= old.summaryRevision) return false;
    if (old?.instance === summary.instance && ((summary.document ?? 0) < (old?.document ?? 0) || (summary.generation ?? 0) < (old?.generation ?? 0))) return false;
    const start = (summary.inspecting || summary.selecting) && (!(old?.inspecting || old?.selecting) || old?.generation !== summary.generation) && conv && spaceOf(conv) === summary.space && summary.instance && summary.document != null;
    set((s) => ({ live: { ...s.live, [summary.space]: summary },
      open: !summary.alive ? { ...s.open, [summary.space]: false } : s.open,
      retired: old?.instance && (!summary.alive || old.instance !== summary.instance) ? { ...s.retired, [summary.space]: [...s.retired[summary.space] ?? [], old.instance] } : s.retired,
      pointing: start ? { conversationId: conv.id, space: summary.space, instance: summary.instance!, document: summary.document!, generation: summary.generation ?? 0 } : s.pointing?.space === summary.space && (!sameDocument(s.pointing, summary) || s.pointing.generation !== (summary.generation ?? 0)) ? null : s.pointing,
      element: s.element[summary.space] && (!sameDocument(s.element[summary.space]!, summary) || s.element[summary.space]!.generation !== (summary.generation ?? 0) || start) ? { ...s.element, [summary.space]: null } : s.element,
      notes: s.selection?.space === summary.space && (!sameDocument(s.selection, summary) || s.selection.generation !== (summary.generation ?? 0) || start) ? invalidateNotes(s.notes, s.selection) : s.notes,
      selection: s.selection?.space === summary.space && (!sameDocument(s.selection, summary) || s.selection.generation !== (summary.generation ?? 0) || start) ? null : s.selection,
      refs: Object.fromEntries(Object.entries(s.refs).map(([cid, refs]) => [cid, refs.filter((ref) => ref.kind !== 'element' || ref.space !== summary.space || !ref.instance || (summary.alive && !summary.nav?.loading && ref.instance === summary.instance && ref.document === summary.document))])),
    }));
    // 1.0.24: la página cargada entra en el historial de la conversación activa de este espacio.
    const page = summary.nav?.url;
    if (summary.alive && page && !summary.nav?.loading && !summary.nav?.error && conv && spaceOf(conv) === summary.space) {
      useLivePreviewHistory.getState().visit(conv.id, page);
    }
    return true;
  },
  setOpen(space, open) {
    if (!open) { const live = get().live[space]; if (live) get().setLive({ ...live, alive: false, inspecting: false, generation: live.generation ?? 0, summaryRevision: undefined }); }
    set((s) => ({ open: { ...s.open, [space]: open } }));
  },
  setElement(space, element) {
    if (!element) { set((s) => ({ element: { ...s.element, [space]: null }, pointing: s.pointing?.space === space ? null : s.pointing })); return true; }
    const p = get().pointing, app = useStore.getState(), live = get().live[space];
    if (!p || p.space !== space || p.conversationId !== app.activeConversationId || !live || !sameDocument(p, live) || p.instance !== element.instance || p.document !== element.document || p.generation !== element.generation) return false;
    set((s) => ({ element: { ...s.element, [space]: { ...p, ...element, info: sanitizeElementInfo(element.info) } } }));
    return true;
  },
  addCapture(space, capture) {
    set((s) => ({ captures: { ...s.captures, [space]: [capture, ...(s.captures[space] ?? []).filter((c) => c.path !== capture.path)].slice(0, 6) } }));
  },
  setDrawer(space, drawer) {
    set((s) => ({ drawer: { ...s.drawer, [space]: drawer } }));
  },
  setExpanded(expanded) {
    set({ expanded });
  },
  addRef(ref) {
    const app = useStore.getState();
    const conv = app.conversations.find((c) => c.id === app.activeConversationId);
    if (!conv) {
      app.toast(tr('Abre una conversación de este espacio para adjuntar el contexto.'), 'error');
      return false;
    }
    if (spaceOf(conv) !== ref.space) {
      app.toast(tr('La conversación activa pertenece a otro espacio: no se mezcla el contexto entre worktrees.'), 'error');
      return false;
    }
    if (ref.kind === 'element') {
      const selected = get().selection;
      if (!selected || selected.conversationId !== conv.id || selected.space !== ref.space || selected.instance !== ref.instance || selected.document !== ref.document || !sameDocument(selected, get().live[ref.space] ?? { space: ref.space, alive: false }) || (ref.selectionId != null && selected.id !== ref.selectionId) || (ref.generation != null && selected.generation !== ref.generation)) return false;
    }
    const full = { ...ref, ...(ref.kind === 'element' ? { info: get().selection!.info, generation: get().selection!.generation, selectionId: get().selection!.id } : {}), id: `lp-${++nextRef}` } as PreviewRef;
    set((s) => ({ refs: { ...s.refs, [conv.id]: [...(s.refs[conv.id] ?? []), full].slice(-8) } }));
    return true;
  },
  removeRef(conversationId, id) {
    set((s) => ({ refs: { ...s.refs, [conversationId]: (s.refs[conversationId] ?? []).filter((r) => r.id !== id) } }));
  },
  requestOpen(space, url) {
    set((s) => ({ pending: { ...s.pending, [space]: url } }));
  },
  consumePending(space) {
    const url = get().pending[space];
    if (url) set((s) => ({ pending: { ...s.pending, [space]: undefined } }));
    return url;
  },
  takeRefs(conversationId) {
    const refs = get().refs[conversationId] ?? [];
    if (refs.length) set((s) => ({ refs: { ...s.refs, [conversationId]: [] } }));
    return refs;
  },
}));

useStore.subscribe((state, previous) => {
  if (state.activeConversationId !== previous.activeConversationId) useLivePreview.setState({ pointing: null });
});
