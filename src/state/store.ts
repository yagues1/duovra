import { effortKey, habitualPermission, permissionChoice, permissionCounts, permissionKey, rememberedEffort } from '../lib/habitualPreferences';
// Estado global de la interfaz (Zustand). El backend es la fuente de verdad: este almacén
// refleja la base de datos y los eventos de ejecución en curso.
import { create } from 'zustand';
import { invalidateToolImages } from '../lib/toolImageReads';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { api, errorText, type SendResult } from '../lib/ipc';
import { normalizeCatalog } from '../lib/catalog';
import type { VisualSource } from '../lib/visual/types';
import type { ActivityFinish } from '../lib/activity';
import type { WidgetView } from '../lib/widgets/view';
import { confirmBackgroundNavigation } from './backgroundNavigation';
import { restoreNoticeText } from '../lib/backups';
import { approvalNoticeKey, finishedKind, isConversationInView, runNoticeKey, type NativeNotice } from '../lib/nativeNotices';
import { playChime, shouldChime, type ChimeKind } from '../lib/chime';
import type { BackgroundSelection } from '../lib/background';
import { permissionsFor, type Permissions } from '../lib/permissions';
import type { Answer, Interaction, PlanAction, PlanInteraction, QuestionInteraction, WorkMode } from '../lib/interactions';
import { rootOf, type Worktree, type WorktreeStatus } from '../lib/worktrees';
import type {
  Account,
  AgentDetection,
  AgentId,
  Approval,
  CliUpdateInfo,
  CliUpdateResult,
  Conversation,
  Message,
  ModelCatalog,
  AgentCapabilities,
  ModelInfo,
  Project,
  QueueAction,
  QueueView,
  SendRequest,
  RunView,
  Settings,
  TimelineItem,
  Usage,
} from '../lib/types';
import { mergeTimelineItem, reconcileFinishedMessage, sanitizeMessage, sanitizeTimelineItem } from '../lib/sanitizeItems';
import { mergeClaudeSnapshots } from '../lib/quota';
import { getLocale, tr } from '../i18n';
import { displayTitle } from '../lib/format';
import { useActivityCenter } from './activityCenter';
import { useQuota } from './quota';
import { forceQuotaRefresh, scheduleTurnRefresh } from './quotaAuto';
import { capLiveOutput } from '../lib/liveOutput';
import { PROVIDERS, RUNNABLE_IDS } from '../lib/providers';

/** Vista principal. Ajustes ya no es una vista: se superpone a la actual (`settingsOpen`). */
export type View = 'chat' | 'projects' | 'news' | 'stats' | 'bots';
/** Secciones de Ajustes en 0.6.0 (de nueve a siete, ordenadas por utilidad). */
/** Selectores y paneles del compositor que un comando o un error pueden abrir (fase 5). */
export type ComposerRequestKind = 'agent' | 'model' | 'effort' | 'perm' | 'fast' | 'mode' | 'context' | 'goal' | 'review' | 'compact' | 'help';

/** Envíos especiales del compositor (fase 5). */
export interface SendOptions {
  /** Interrumpir la ejecución activa y enviar este mensaje a continuación. */
  interrupt?: boolean;
  continuation?: { messageId: string; blockedUntil: number; accountId: string | null; providerAccountId: string };
  /** Revisión nativa de Codex. */
  review?: import('../lib/types').ReviewTarget;
  /** Comando de Claude Code elegido en el menú «/». */
  providerCommand?: boolean;
}

/** Bloques temáticos cortos de Ajustes, en el orden del índice. */
export type SettingsSection =
  | 'general' | 'providers' | 'models' | 'agents' | 'bots' | 'permissions'
  | 'preview' | 'usage' | 'shortcuts' | 'data';
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  'general', 'providers', 'models', 'agents', 'bots', 'permissions', 'preview', 'usage', 'shortcuts', 'data',
];
/** Secciones anteriores (0.5.1 – 1.0.20): los enlaces antiguos llevan a su nuevo bloque. */
const LEGACY_SECTION: Record<string, SettingsSection> = {
  appearance: 'general', background: 'general', experimental: 'general',
  updates: 'data', accounts: 'providers', duo: 'agents',
  conversations: 'agents', workflow: 'agents', context: 'models',
};

/**
 * Fusiona un evento `usage` con el uso en vivo del turno (mismas reglas que `merge_live_usage` en Rust).
 *
 * - Dentro de una misma época, la ocupación (`contextTokens`) no retrocede ni se borra con eventos
 *   parciales (`0`, `null`).
 * - 1.0.30: una compactación nativa del turno sube `compactionEpoch`; la primera lectura de la época
 *   nueva sustituye a la anterior aunque sea menor (o la deja desconocida). Antes la interfaz esperaba
 *   una marca `compacted` que el backend nunca enviaba y el medidor quedaba en el valor previo.
 */
export function mergeRunUsage(
  prev: Usage | null | undefined,
  next: Usage | null | undefined,
): Usage | null {
  if (!next || typeof next !== 'object') return prev ?? null;
  if (!prev || typeof prev !== 'object') return next;
  type Live = Usage & { maxOutputTokens?: number | null; sessionId?: string | null; compacted?: boolean };
  const prevRec = prev as Live;
  const nextRec = next as Live;
  const merged: Live = { ...prevRec, ...nextRec };
  const epochOf = (u: Live) => (typeof u.compactionEpoch === 'number' && u.compactionEpoch > 0 ? u.compactionEpoch : 0);
  const prevEpoch = epochOf(prevRec);
  // Marca heredada: equivale a una época posterior.
  const nextEpoch = nextRec.compacted === true ? Math.max(epochOf(nextRec), prevEpoch + 1) : epochOf(nextRec);
  if (nextEpoch < prevEpoch) merged.compactionEpoch = prevEpoch;
  else if (nextEpoch > epochOf(nextRec)) merged.compactionEpoch = nextEpoch;
  const positive = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);
  const prevCtx = positive(prevRec.contextTokens);
  const nextCtx = positive(nextRec.contextTokens);
  if (nextEpoch <= prevEpoch) {
    if (prevCtx !== null && (nextCtx === null || nextCtx < prevCtx)) {
      merged.contextTokens = prevCtx;
      // La lectura que se conserva mantiene su propia naturaleza (exacta o estimada).
      merged.contextEstimate = prevRec.contextEstimate ?? null;
    }
  } else if (nextCtx === null) {
    merged.contextTokens = null;
  }
  if (!(typeof nextRec.contextWindow === 'number' && nextRec.contextWindow > 0) && typeof prevRec.contextWindow === 'number' && prevRec.contextWindow > 0) {
    merged.contextWindow = prevRec.contextWindow;
  }
  if (!(typeof nextRec.maxOutputTokens === 'number' && nextRec.maxOutputTokens > 0) && typeof prevRec.maxOutputTokens === 'number' && prevRec.maxOutputTokens > 0) {
    merged.maxOutputTokens = prevRec.maxOutputTokens;
  }
  if (!nextRec.sessionId && prevRec.sessionId) {
    merged.sessionId = prevRec.sessionId;
  }
  return merged;
}

export function asSection(v: unknown): SettingsSection {
  if (typeof v !== 'string') return 'general';
  if ((SETTINGS_SECTIONS as readonly string[]).includes(v)) return v as SettingsSection;
  return LEGACY_SECTION[v] ?? 'general';
}

export type PanelTab = { id: string; title: string } & (
  | { kind: 'file' | 'diff' | 'terminal' | 'details' | 'gitDiff'; payload: Record<string, unknown> }
  | { kind: 'visual'; payload: { source: VisualSource; conversationId: string | null; returnTo: string | null } }
  | { kind: 'widget'; payload: { view: WidgetView; conversationId: string; returnTo: string | null } }
);

export interface ComposerPrefs {
  agent: AgentId;
  model: string;
  effort: string | null;
}

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error';
}

function closeConversationWidgets(panel: State['panel']): State['panel'] {
  const active = panel.tabs.find((tab) => tab.id === panel.active);
  const tabs = panel.tabs.filter((tab) => tab.kind !== 'widget');
  if (tabs.length === panel.tabs.length) return panel;
  if (active?.kind !== 'widget') return { ...panel, tabs };
  const previous = active.payload.returnTo;
  return { ...panel, tabs, active: previous === null || previous === 'git' || previous === 'outputs' || previous === 'preview' || tabs.some((tab) => tab.id === previous) ? previous : 'files' };
}

type CatalogState = ModelCatalog | { error: string } | 'loading';
export type CapabilityState = AgentCapabilities | { error: string } | 'loading';

interface State {
  ready: boolean;
  bootError: string | null;
  appVersion: string;
  qaMode?: 'native' | 'fixture' | null;
  projects: Project[];
  conversations: Conversation[];
  accounts: Account[];
  settings: Settings;
  accountChanges: Partial<Record<AgentId, boolean>>;
  savedPulse: number;
  activeProjectId: string | null;
  /** Worktree activo del proyecto (1.0.9). `null`: directorio principal. */
  activeWorktreeId: string | null;
  worktrees: Worktree[];
  /** Proyectos dentro de un repositorio Git: solo ellos ofrecen worktrees. */
  gitProjects: string[];
  /** Estado de Git de cada worktree, leído bajo demanda. */
  worktreeStatus: Record<string, WorktreeStatus>;
  /** Texto preparado para el compositor de una conversación (p. ej. la integración de un worktree). */
  composerInject: { conversationId: string; text: string; nonce: number; inline?: boolean } | null;
  /** `inline`: se añade en la misma línea (menciones `@ruta`), sin párrafo nuevo. */
  injectDraft: (conversationId: string, text: string, inline?: boolean) => void;
  /** Petición a la interfaz del compositor (fase 5): abrir un selector o un panel desde un comando o un error. */
  composerRequest: { conversationId: string; kind: ComposerRequestKind; nonce: number } | null;
  requestComposer: (conversationId: string, kind: ComposerRequestKind) => void;
  activeConversationId: string | null;
  view: View;
  /** Ajustes abiertos como diálogo sobre la vista actual, que sigue montada detrás. */
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  /**
   * Fondo en edición: se pinta ya en la conversación real, detrás de Ajustes, y nunca se guarda
   * hasta pulsar Aplicar (null: se ve el fondo guardado).
   */
  backgroundDraft: BackgroundSelection | null;
  /** Cuándo cambió por última vez el borrador: el fondo de detrás se anima unos segundos para mostrarlo. */
  backgroundChangedAt: number;
  /** «Mirar el fondo» pulsado: el diálogo se aparta y el fondo se anima. */
  settingsPeek: boolean;
  messages: Record<string, Message[]>;
  /** Conversaciones cuyo historial no se pudo leer, con el motivo. */
  historyErrors: Record<string, string>;
  runs: Record<string, RunView>;
  /** Planes y preguntas de cada conversación cargada (1.0.11, fase 4). */
  interactions: Record<string, Interaction[]>;
  /** Conversaciones con un plan o una pregunta que espera al usuario (todas, no solo las cargadas). */
  pendingInteractions: Record<string, number>;
  /** «Solicitar cambios» activo: el próximo envío del compositor es la petición de cambios del plan. */
  planReply: { conversationId: string; interactionId: string; version: number } | null;
  activityFinish: ActivityFinish | undefined;
  queues: Record<string, QueueView>;
  catalogs: Partial<Record<AgentId, CatalogState>>;
  /** Registro de capacidades (1.0.11): solo se consulta cuando una vista lo necesita. */
  capabilities: Partial<Record<AgentId, CapabilityState>>;
  detection: AgentDetection[] | null;
  cliUpdates: Partial<Record<AgentId, CliUpdateInfo>>;
  cliUpdating: Partial<Record<AgentId, boolean>>;
  cliUpdateErrors: Partial<Record<AgentId, { message: string; manualCommand: string | null }>>;
  prefs: Record<string, ComposerPrefs>;
  chatFind: { conversationId: string; query: string; request: number; messageId?: string } | null;
  focusConversationId: string | null;
  openChatFind: (query?: string, messageId?: string) => void;
  closeChatFind: () => void;
  panel: { open: boolean; tabs: PanelTab[]; active: string | null };
  /** Barra lateral como cajón superpuesto en ventanas estrechas (AUD-002). */
  navDrawer: boolean;
  toasts: Toast[];

  init: () => Promise<void>;
  setView: (v: View | 'settings', section?: SettingsSection | string) => void;
  /** Cierra Ajustes (con la confirmación de un fondo sin aplicar). Devuelve si se cerró. */
  closeSettings: () => Promise<boolean>;
  setBackgroundDraft: (draft: BackgroundSelection | null) => void;
  setSettingsPeek: (peek: boolean) => void;
  toast: (text: string, tone?: Toast['tone']) => void;
  setSetting: (key: string, value: unknown, requirePersistence?: boolean) => Promise<void>;
  selectProject: (id: string) => Promise<void>;
  selectConversation: (id: string, focusHeading?: boolean) => Promise<void>;
  addProject: () => Promise<void>;
  renameProject: (id: string, name: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  /**
   * Abre un chat provisional. Sin `worktreeId` usa el espacio activo si el proyecto es el activo;
   * con `null` explícito, el directorio principal.
   */
  newConversation: (projectId?: string, worktreeId?: string | null) => Promise<void>;
  /** Cambia al directorio principal (`null`) o a un worktree del proyecto. */
  selectSpace: (projectId: string, worktreeId: string | null) => Promise<void>;
  upsertWorktree: (worktree: Worktree) => void;
  /** Quita un worktree retirado de la vista (sus conversaciones conservan el historial). */
  retireWorktreeLocal: (id: string, keepRecord: boolean) => void;
  refreshWorktreeStatus: (id: string) => Promise<void>;
  renameConversation: (id: string, title: string) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
  refreshCatalog: (agent: AgentId, refresh?: boolean) => Promise<void>;
  refreshCapabilities: (agent: AgentId, refresh?: boolean) => Promise<void>;
  refreshDetection: (forceUpdates?: boolean) => Promise<void>;
  checkCliUpdates: (force?: boolean) => Promise<void>;
  updateCli: (agent: AgentId) => Promise<CliUpdateResult | null>;
  clearCliUpdateError: (agent: AgentId) => void;
  setPrefs: (conversationId: string, patch: Partial<ComposerPrefs>, expected?: ComposerPrefs) => void;
  /** Permisos de la conversación para un agente (1.0.9). Se aplican desde el próximo mensaje. */
  setPermissions: (conversationId: string, agent: AgentId, permissions: Permissions) => void;
  saveDraft: (conversationId: string, draft: string) => void;
  saveDraftAttachments: (conversationId: string, update: (paths: string[]) => string[]) => void;
  refreshQueue: (conversationId: string) => Promise<void>;
  enqueue: (conversationId: string, text: string, attachments: string[], defer: boolean) => Promise<boolean>;
  editQueued: (id: string, request: SendRequest, replaceTarget: boolean, accountId: string | null) => Promise<boolean>;
  updateQueue: (conversationId: string, action: QueueAction) => Promise<boolean>;
  /** Escribe ya los borradores pendientes (antes de cerrar para actualizar). */
  flushDrafts: () => Promise<void>;
  send: (conversationId: string, text: string, attachments: string[], options?: SendOptions) => Promise<boolean>;
  /** Editar y reenviar (1.0.23): descarta el mensaje del usuario y lo posterior, y envía el texto corregido. */
  editAndResend: (conversationId: string, messageId: string, text: string) => Promise<boolean>;
  steer: (runId: string, text: string, attachments: string[]) => Promise<boolean>;
  /** Envía ya un encargo de la cola: si hay un turno activo, lo detiene antes. No sale de la cola hasta que empieza. */
  redirectQueued: (conversationId: string, id: string) => Promise<boolean>;
  cancel: (conversationId: string) => Promise<void>;
  respondApproval: (conversationId: string, approvalId: string, decision: Approval['info']['options'][number]) => Promise<void>;
  /** Modo de trabajo del compositor para un agente de la conversación (fase 4). */
  setWorkMode: (conversationId: string, agent: AgentId, mode: WorkMode) => void;
  loadInteractions: (conversationId: string) => Promise<void>;
  answerQuestion: (question: QuestionInteraction, answers: Answer[]) => Promise<boolean>;
  dismissQuestion: (question: QuestionInteraction) => Promise<boolean>;
  /** Decisión explícita sobre un plan. `agent` elige quién lo implementa (por defecto, quien lo propuso). */
  decidePlan: (plan: PlanInteraction, action: PlanAction, options?: { feedback?: string; agent?: AgentId }) => Promise<boolean>;
  setPlanReply: (reply: State['planReply']) => void;
  openTab: (tab: PanelTab) => void;
  openPanel: (view?: 'files' | 'git' | 'preview') => void;
  closeTab: (id: string) => void;
  setActiveTab: (id: string | null) => void;
  closePanel: () => void;
  togglePanel: () => void;
  setAccounts: (a: Account[]) => void;
  setNavDrawer: (open: boolean) => void;
  handleRunEvent: (ev: RunEvent) => void;
  /** Aplica un lote de eventos `delta`/`output` en un único commit de estado (máx. 1 por frame). */
  handleRunEventBatch: (events: readonly Extract<RunEvent, { type: 'delta' | 'output' }>[]) => void;
}

export type RunEvent =
  | ({ type: 'started'; conversationId: string } & SendResult)
  | { type: 'queueChanged'; conversationId: string }
  | { type: 'runReady'; runId: string; conversationId: string; steerable: boolean }
  | { type: 'historyMessage'; conversationId: string; message: Message }
  | { type: 'queueError'; conversationId: string; message: string }
  | { type: 'item'; runId: string; conversationId: string; item: TimelineItem }
  | { type: 'delta'; runId: string; conversationId: string; itemId: string; kind: 'text' | 'reasoning'; delta: string }
  | { type: 'output'; runId: string; conversationId: string; itemId: string; delta: string }
  | { type: 'usage'; runId: string; conversationId: string; usage: RunView['usage'] }
  | { type: 'session'; runId: string; sessionId: string }
  | { type: 'model'; runId: string; model: string }
  | { type: 'approval'; runId: string; conversationId: string; approvalId: string; approval: Approval['info'] }
  | { type: 'approvalResolved'; runId: string; approvalId: string; decision: string }
  | { type: 'interaction'; conversationId: string; interaction: Interaction }
  | { type: 'pendingInteractions'; data: Array<{ conversationId: string; count: number }> }
  | { type: 'contextNote'; messageId: string; note: Message['contextNote'] }
  | { type: 'finished'; runId: string; conversationId: string; status: string; message: Message | null }
  | { type: 'persistencePending'; runId: string; conversationId: string; items: TimelineItem[] }
  | { type: 'rateLimits'; agent: AgentId; data: unknown; accountId?: string | null }
  | { type: 'artifactVisibility'; conversationId: string; messageId: string; itemId: string }
  /** El registro confirmó datos nuevos de un agente (catálogo o capacidades). */
  | { type: 'capabilitiesChanged'; agent: AgentId; checkedAt: number }
  /** Compactación nativa (1.0.11): la atiende el store de contexto. */
  | { type: 'compaction'; conversationId: string; agent: AgentId; generation?: string; state: import('../lib/context').Compaction['state']; error?: string | null; detail?: import('../lib/context').Compaction };

let toastSeq = 0;
let initStarted = false;
const draftTimers = new Map<string, number>();
/** Último texto tecleado de cada conversación aún no sincronizado con el estado (ver saveDraft). */
const pendingDrafts = new Map<string, string>();
const catalogReads = new Map<AgentId, symbol>();
const capabilityReads = new Map<AgentId, symbol>();
const accountWrites = new Set<string>();
export function accountSelectionPending(agent: AgentId): boolean {
  return accountWrites.has('accounts.active.' + agent);
}
function selectedAccountId(settings: Record<string, unknown>, agent: AgentId): string | null {
  const value = settings['accounts.active.' + agent];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new Error(tr('La selección de cuenta no es válida.'));
  return value;
}
const preferenceWrites = new Map<string, Promise<unknown>>();
const draftWrites = new Map<string, Promise<unknown>>();
const queueReads = new Map<string, symbol>();
const historyReads = new Map<string, symbol>();
const interactionReads = new Map<string, symbol>();
/** Generación de catálogo más reciente anunciada por agente (DUO-AUD-0067). */
const capabilityGenerations = new Map<string, number>();
/**
 * Interacciones recibidas por evento mientras una lectura del historial está en curso
 * (DUO-AUD-0032). El evento es posterior a la instantánea, así que esa lectura no las sustituye.
 */
const interactionsTouched = new Map<string, Set<string>>();
const draftAttachmentWrites = new Map<string, Promise<unknown>>();
const pendingDraftAttachments = new Map<string, string[]>();
const pendingSends = new Map<string, { events: RunEvent[]; renamedManually: boolean }>();

/** Creación en curso de un chat provisional: varias pulsaciones de «Nueva conversación» comparten una. */
let creatingConversation: Promise<void> | null = null;

/**
 * Chat provisional (1.0.9): «Nueva conversación» crea una fila sin mensajes que solo sirve para
 * guardar el borrador, los adjuntos y la selección. No aparece en la lista mientras esté vacío, se
 * reutiliza en lugar de crear otro y se descarta al abandonarlo. Pasa a definitivo al enviar.
 */
export function isProvisional(conv: Conversation): boolean {
  return conv.started === false;
}

/** Se muestra en la lista: tiene mensajes o conserva un borrador o adjuntos sin enviar. */
export function isListed(conv: Conversation): boolean {
  if (conv.archivedAt) return false;
  return !isProvisional(conv) || !!conv.draft.trim() || !!conv.draftAttachments?.length;
}

/** Provisional y sin nada que conservar: ni texto, ni adjuntos, ni ejecución, cola o envío en curso. */
function isAbandonable(conv: Conversation, s: State): boolean {
  return isProvisional(conv) && !draftOf(conv).trim() && !conv.draftAttachments?.length && !s.runs[conv.id]
    && !s.queues[conv.id]?.entries.length && !pendingSends.has(conv.id);
}

function withoutKeys<T>(record: Record<string, T>, ids: Set<string>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => !ids.has(id)));
}

function purgeConversations(s: State, ids: Set<string>): Partial<State> {
  for (const id of ids) {
    const timer = draftTimers.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    draftTimers.delete(id);
    pendingDrafts.delete(id);
    pendingDraftAttachments.delete(id);
    queueReads.delete(id);
    historyReads.delete(id);
    interactionReads.delete(id);
    pendingSends.delete(id);
  }
  const tabs = s.panel.tabs.filter((tab) =>
    (tab.kind !== 'visual' && tab.kind !== 'widget') || !tab.payload.conversationId || !ids.has(tab.payload.conversationId));
  return {
    conversations: s.conversations.filter((c) => !ids.has(c.id)),
    messages: withoutKeys(s.messages, ids), historyErrors: withoutKeys(s.historyErrors, ids), prefs: withoutKeys(s.prefs, ids),
    queues: withoutKeys(s.queues, ids), runs: withoutKeys(s.runs, ids),
    interactions: withoutKeys(s.interactions, ids), pendingInteractions: withoutKeys(s.pendingInteractions, ids),
    planReply: s.planReply && ids.has(s.planReply.conversationId) ? null : s.planReply,
    composerInject: s.composerInject && ids.has(s.composerInject.conversationId) ? null : s.composerInject,
    composerRequest: s.composerRequest && ids.has(s.composerRequest.conversationId) ? null : s.composerRequest,
    chatFind: s.chatFind && ids.has(s.chatFind.conversationId) ? null : s.chatFind,
    focusConversationId: s.focusConversationId && ids.has(s.focusConversationId) ? null : s.focusConversationId,
    activityFinish: s.activityFinish && ids.has(s.activityFinish.conversationId) ? undefined : s.activityFinish,
    panel: { ...s.panel, tabs, active: s.panel.active && s.panel.tabs.some((t) => t.id === s.panel.active) && !tabs.some((t) => t.id === s.panel.active) ? null : s.panel.active },
  };
}

/** Descarta un chat provisional que se abandona vacío. El backend vuelve a comprobarlo antes de borrar. */
async function discardIfEmpty(id: string | null) {
  if (!id) return;
  const ready = (s: State) => {
    const conv = s.conversations.find((c) => c.id === id);
    return !!conv && s.activeConversationId !== id && isAbandonable(conv, s);
  };
  if (!ready(useStore.getState())) return;
  // Las escrituras pendientes de borrador y adjuntos van antes: si dejan contenido, no se borra.
  await Promise.all([draftWrites.get(id), draftAttachmentWrites.get(id), preferenceWrites.get(id)].map((w) => w?.catch(() => undefined)));
  if (!ready(useStore.getState())) return;
  let removed = false;
  try {
    removed = await api.discardEmptyConversation(id);
  } catch {
    return;
  }
  if (!removed) return;
  useStore.setState((s) => purgeConversations(s, new Set([id])));
}

function focusComposer() {
  if (typeof document === 'undefined') return;
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer-input')?.focus({ preventScroll: true }));
}

/**
 * Directorio del espacio activo: el worktree elegido o el directorio principal del proyecto.
 * Workbench, las rutas del chat y las menciones de archivos leen siempre de aquí.
 */
export function activeRoot(s: Pick<State, 'activeProjectId' | 'activeWorktreeId' | 'projects' | 'worktrees'>): string | undefined {
  return rootOf(s.activeWorktreeId ?? s.activeProjectId, s.projects, s.worktrees);
}

/** Espacio activo para Workbench (id del worktree o del proyecto). */
export function activeSpace(s: Pick<State, 'activeProjectId' | 'activeWorktreeId'>): string | null {
  return s.activeWorktreeId ?? s.activeProjectId;
}

/** Borrador vigente de una conversación: el tecleado más reciente o el guardado. */
export function draftOf(conv: Conversation): string {
  return pendingDrafts.get(conv.id) ?? conv.draft;
}

/**
 * El borrador vigente de la conversación sigue siendo exactamente `sent` (DUO-AUD-0069). Tras una
 * confirmación asíncrona solo se vacía lo enviado; lo escrito mientras tanto se conserva.
 */
export function draftStillIs(conversationId: string, sent: string): boolean {
  const conv = useStore.getState().conversations.find((c) => c.id === conversationId);
  return !!conv && draftOf(conv) === sent;
}

export function catalogModels(c: CatalogState | undefined): ModelInfo[] {
  return c && c !== 'loading' && 'models' in c && Array.isArray(c.models) ? c.models : [];
}

export function ensureCatalog(agent: AgentId) {
  const state = useStore.getState();
  if (!state.catalogs[agent]) void state.refreshCatalog(agent);
}

function mergeMessages(previous: Message[], incoming: Message[]): Message[] {
  const unique = new Map(previous.map((message) => [message.id, sanitizeMessage(message)]));
  for (const message of incoming) unique.set(message.id, sanitizeMessage(message));
  return [...unique.values()].sort((a, b) => a.seq - b.seq);
}

function upsertItem(items: TimelineItem[], item: TimelineItem): TimelineItem[] {
  const clean = sanitizeTimelineItem(item);
  const i = items.findIndex((x) => x.id === clean.id);
  if (i === -1) return [...items, clean];
  if ((clean.changeSequence ?? 0) < (items[i].changeSequence ?? 0)) return items;
  const next = items.slice();
  next[i] = mergeTimelineItem(items[i], clean);
  return next;
}

function runOf(state: State, runId: string): RunView | undefined {
  for (const r of Object.values(state.runs)) if (r.runId === runId) return r;
  return undefined;
}

// También ordena el IPC de envío, que registra la combinación enviada en SQLite.
function writeInOrder<T>(writes: Map<string, Promise<unknown>>, id: string, write: () => Promise<T>) {
  const pending = (writes.get(id) ?? Promise.resolve()).catch(() => undefined).then(write).finally(() => {
    if (writes.get(id) === pending) writes.delete(id);
  });
  writes.set(id, pending);
  return pending;
}

function writeDraft(id: string, draft: string) {
  return writeInOrder(draftWrites, id, async () => {
    try {
      await api.setDraft(id, draft);
    } catch {
      throw new Error(tr('No se pudo guardar el borrador. Comprueba el acceso a los datos e inténtalo de nuevo.'));
    }
    if (pendingDrafts.get(id) === draft) pendingDrafts.delete(id);
  });
}

function writeDraftAttachments(id: string, paths: string[]) {
  return writeInOrder(draftAttachmentWrites, id, async () => {
    try {
      await api.setDraftAttachments(id, paths);
    } catch {
      throw new Error(tr('No se pudieron guardar los adjuntos del borrador. Comprueba el acceso a los datos e inténtalo de nuevo.'));
    }
    if (pendingDraftAttachments.get(id) === paths) pendingDraftAttachments.delete(id);
  });
}

const DEFAULT_PREF_KEY = /^defaults\.(agent|model\.\w+|effort\.\w+)$/;

/**
 * 1.0.20: un cambio de agente, modelo o razonamiento predeterminado en Ajustes se refleja al instante
 * en el selector rápido de la conversación abierta si todavía no ha empezado y su elección sigue
 * siendo la que daban los valores predeterminados anteriores. Una elección propia nunca se pisa.
 */
function syncDefaultPrefs(key: string, before: State, after: State) {
  if (!DEFAULT_PREF_KEY.test(key)) return;
  const id = after.activeConversationId;
  const conv = id ? after.conversations.find((c) => c.id === id) : undefined;
  const current = id ? after.prefs[id] : undefined;
  if (!id || !conv || !current || conv.started || after.runs[id]) return;
  const fresh: Conversation = { ...conv, lastAgent: null, lastModel: null, lastEffort: null, agentPrefs: undefined };
  const old = resolvePrefs(fresh, before);
  if (old.agent !== current.agent || old.model !== current.model || old.effort !== current.effort) return;
  const next = resolvePrefs(fresh, after);
  if (next.agent === current.agent && next.model === current.model && next.effort === current.effort) return;
  after.setPrefs(id, next, current);
}

function rememberPrefs(conv: Conversation, prefs: ComposerPrefs, saveModel: boolean): Conversation {
  const saved = saveModel ? { model: prefs.model, effort: prefs.effort } : conv.agentPrefs?.[prefs.agent];
  const previous = conv.lastAgent === prefs.agent;
  return {
    ...conv,
    lastAgent: prefs.agent,
    lastModel: saved?.model ?? (previous ? conv.lastModel : null),
    lastEffort: saved ? saved.effort : previous ? conv.lastEffort : null,
    agentPrefs: saveModel && saved ? { ...conv.agentPrefs, [prefs.agent]: saved } : conv.agentPrefs,
  };
}

/**
 * Velocidad del próximo mensaje: el modo rápido solo se pide si el modelo lo publica. Cuando el
 * modelo ofrece niveles, «estándar» se envía explícitamente para no heredar otro nivel del hilo.
 */
export function speedFor(prefs: ComposerPrefs, catalog: CatalogState | undefined, settings: Settings): string | null {
  const fast = catalogModels(catalog).find((entry) => entry.id === prefs.model)?.fast;
  if (!fast) return null;
  return settings['composer.fast'] === true ? fast.id : 'default';
}

export function canDispatch(prefs: ComposerPrefs, catalog: CatalogState | undefined): boolean {
  const model = catalogModels(catalog).find((entry) => entry.id === prefs.model);
  return !!model && (prefs.effort === null || model.efforts.includes(prefs.effort));
}

export const useStore = create<State>((set, get) => ({
  ready: false,
  bootError: null,
  appVersion: '',
  projects: [],
  conversations: [],
  accounts: [],
  settings: {},
  accountChanges: {},
  savedPulse: 0,
  activeProjectId: null,
  activeWorktreeId: null,
  worktrees: [],
  gitProjects: [],
  worktreeStatus: {},
  composerInject: null,
  injectDraft(conversationId, text, inline) {
    set((s) => ({ composerInject: { conversationId, text, inline, nonce: (s.composerInject?.nonce ?? 0) + 1 } }));
  },
  composerRequest: null,
  requestComposer(conversationId, kind) {
    set((s) => ({ composerRequest: { conversationId, kind, nonce: (s.composerRequest?.nonce ?? 0) + 1 } }));
  },
  activeConversationId: null,
  view: 'chat',
  settingsOpen: false,
  settingsSection: 'general',
  backgroundDraft: null,
  backgroundChangedAt: 0,
  settingsPeek: false,
  messages: {},
  historyErrors: {},
  runs: {},
  interactions: {},
  pendingInteractions: {},
  planReply: null,
  activityFinish: undefined,
  queues: {},
  catalogs: {},
  capabilities: {},
  detection: null,
  cliUpdates: {},
  cliUpdating: {},
  cliUpdateErrors: {},
  prefs: {},
  chatFind: null,
  focusConversationId: null,
  panel: { open: false, tabs: [], active: null },
  navDrawer: false,
  toasts: [],

  async init() {
    if (initStarted) return;
    initStarted = true;
    try {
      const b = await api.bootstrap();
      if (b.restoreNotice) {
        const notice = restoreNoticeText(b.restoreNotice);
        get().toast(notice.text, notice.tone);
      }
      set({
        projects: b.projects,
        conversations: b.conversations,
        worktrees: b.worktrees ?? [],
        gitProjects: b.gitProjects ?? [],
        accounts: b.accounts,
        settings: b.settings,
        appVersion: b.appVersion,
        qaMode: b.qaMode,
        bootError: null,
        ready: true,
      });
      const s = b.settings;
      // Inicio: «last» (predeterminado) restaura proyecto y conversación; «projects» abre la vista
      // de proyectos. Con la restauración desactivada solo se elige el último proyecto.
      const restore = s['startup.restoreConversation'] !== false;
      if (s['startup.view'] === 'projects') set({ view: 'projects' });
      const lastProject = b.projects.find((p) => p.id === s['ui.lastProjectId']) ?? b.projects[0];
      if (lastProject) {
        // Último espacio (directorio principal o worktree) del proyecto: se restaura aunque no tenga conversación.
        const lastWorktree = (b.worktrees ?? []).find((w) => w.id === s['ui.lastWorktreeId'] && w.projectId === lastProject.id && !w.retired);
        set({ activeProjectId: lastProject.id, activeWorktreeId: restore ? lastWorktree?.id ?? null : null });
        const space = restore ? lastWorktree?.id ?? null : null;
        const lastConv =
          b.conversations.find((c) => c.id === s['ui.lastConversationId'] && c.projectId === lastProject.id && (c.worktreeId ?? null) === space) ??
          b.conversations.filter((c) => c.projectId === lastProject.id && (c.worktreeId ?? null) === space).sort((x, y) => y.updatedAt - x.updatedAt)[0];
        if (lastConv && restore) {
          const view = get().view;
          const history = get().selectConversation(lastConv.id);
          if (view === 'projects') set({ view });
          else {
            const agent = get().prefs[lastConv.id]?.agent;
            if (agent) ensureCatalog(agent);
          }
          void history;
        }
      }
      void api.pendingInteractions().then(
        (rows) => set({ pendingInteractions: Object.fromEntries(rows.map((r) => [r.conversationId, r.count])) }),
        () => undefined,
      );
      const detect = () => { void get().refreshDetection(); };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(detect, { timeout: 1500 });
      else setTimeout(detect, 0);
    } catch (e) {
      initStarted = false; // «Reintentar» vuelve a llamar a `init`.
      set({ bootError: errorText(e), ready: true });
    }
  },

  setView(view, section) {
    // 1.0.20: Estadísticas es una vista principal; los accesos antiguos a la sección de Ajustes la abren.
    if (view === 'settings' && section === 'statistics') return get().setView('stats');
    const rawSection = section ? asSection(section) : get().settingsSection;
    const nextSection = rawSection;
    if (view === 'settings') {
      // Abrir Ajustes no toca la vista: la conversación y su desplazamiento siguen detrás.
      const navigate = () => set({ settingsOpen: true, settingsSection: nextSection, navDrawer: false });
      const leaving = get().settingsOpen && nextSection !== 'general' && confirmBackgroundNavigation();
      if (leaving) void leaving.then((accepted) => { if (accepted) navigate(); });
      else navigate();
      return;
    }
    const navigate = () => set({ view, settingsOpen: false, navDrawer: false });
    const leaving = confirmBackgroundNavigation();
    if (leaving) void leaving.then((accepted) => { if (accepted) navigate(); });
    else navigate();
  },

  async closeSettings() {
    if (!get().settingsOpen) return true;
    const leaving = confirmBackgroundNavigation(tr('Cerrar Ajustes'));
    if (leaving && !(await leaving)) return false;
    set({ settingsOpen: false, backgroundDraft: null, settingsPeek: false });
    return true;
  },

  setBackgroundDraft(backgroundDraft) {
    set({ backgroundDraft, backgroundChangedAt: Date.now() });
  },

  setSettingsPeek(settingsPeek) {
    set({ settingsPeek });
  },

  toast(text, tone = 'info') {
    const id = ++toastSeq;
    // Un aviso idéntico sustituye al visible en lugar de apilarse (p. ej. varios envíos a la cola).
    set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text || t.tone !== tone), { id, text, tone }] }));
    globalThis.setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), tone === 'error' ? 6500 : 3200);
  },

  async setSetting(key, value, requirePersistence = false) {
    const accountSetting = key === 'accounts.active.codex' || key === 'accounts.active.claude';
    const accountAgent = key === 'accounts.active.codex' ? 'codex' : 'claude';
    if (accountSetting) {
      if (accountWrites.has(key)) throw new Error(tr('Espera a que termine el cambio de cuenta.'));
      accountWrites.add(key);
      if (accountAgent === 'codex') useQuota.getState().resetCodex((get().settings[key] as string | null) || null);
      set((s) => ({ accountChanges: { ...s.accountChanges, [accountAgent]: true } }));
      requirePersistence = true;
    }
    const remember = () => {
      const before = get();
      set((s) => ({ settings: { ...s.settings, [key]: value } }));
      syncDefaultPrefs(key, before, get());
    };
    if (!requirePersistence) remember();
    try {
      await api.setSetting(key, value);
      if (accountSetting) {
        if (accountAgent === 'codex') useQuota.getState().resetCodex((value as string | null) || null);
        catalogReads.delete(accountAgent);
        capabilityReads.delete(accountAgent);
        set((s) => ({
          settings: { ...s.settings, [key]: value },
          catalogs: { ...s.catalogs, [accountAgent]: 'loading' },
          capabilities: { ...s.capabilities, [accountAgent]: undefined },
        }));
        void get().refreshCatalog(accountAgent, true);
      } else if (requirePersistence) remember();
      if (!key.startsWith('ui.')) set((s) => ({ savedPulse: s.savedPulse + 1 }));
    } catch (e) {
      if (requirePersistence) throw e;
      get().toast(tr('No se pudo guardar el ajuste: {error}', { error: errorText(e) }), 'error');
    } finally {
      if (accountSetting) {
        accountWrites.delete(key);
        set((s) => ({ accountChanges: { ...s.accountChanges, [accountAgent]: false } }));
      }
    }
  },

  async selectProject(id) {
    const leaving = confirmBackgroundNavigation();
    if (leaving && !(await leaving)) return;
    const previous = get().activeConversationId;
    set((s) => ({
      activeProjectId: id, activeWorktreeId: null, view: 'chat', settingsOpen: false, chatFind: null,
      ...(s.activeProjectId !== id || s.activeWorktreeId ? { activeConversationId: null, activityFinish: undefined, panel: { ...s.panel, tabs: [], active: null } } : {}),
    }));
    void api.setSetting('ui.lastProjectId', id);
    void api.setSetting('ui.lastWorktreeId', null);
    // Elegir un proyecto lleva a su directorio principal; los worktrees se eligen como espacio.
    const conv = get()
      .conversations.filter((c) => c.projectId === id && !c.worktreeId && isListed(c))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (conv) await get().selectConversation(conv.id);
    else set((s) => ({ activeConversationId: null, activityFinish: undefined, panel: closeConversationWidgets(s.panel) }));
    if (previous !== get().activeConversationId) void discardIfEmpty(previous);
  },

  async selectConversation(id, focusHeading) {
    const conv = get().conversations.find((c) => c.id === id);
    if (!conv) return;
    const leaving = confirmBackgroundNavigation();
    if (leaving && !(await leaving)) return;
    const previous = get().activeConversationId;
    const space = conv.worktreeId ?? null;
    set((s) => ({
      activeConversationId: id, activeProjectId: conv.projectId, activeWorktreeId: space, view: 'chat', settingsOpen: false, navDrawer: false, chatFind: null,
      focusConversationId: focusHeading ? id : null,
      activityFinish: s.activeConversationId === id ? s.activityFinish : undefined,
      prefs: s.prefs[id] && !(conv.started === false && !conv.lastModel && !conv.agentPrefs)
        ? s.prefs
        : { ...s.prefs, [id]: resolvePrefs(conv, s) },
      // Workbench nunca mezcla espacios: al cambiar de proyecto o de worktree se cierran sus pestañas.
      ...(s.activeProjectId !== conv.projectId || s.activeWorktreeId !== space ? { panel: { ...s.panel, tabs: [], active: null } }
        : s.activeConversationId !== id ? { panel: closeConversationWidgets(s.panel) } : {}),
    }));
    void api.setSetting('ui.lastConversationId', id);
    void api.setSetting('ui.lastProjectId', conv.projectId);
    void api.setSetting('ui.lastWorktreeId', space);
    if (previous !== id) void discardIfEmpty(previous);
    const snapshot = get().messages[id];
    // Lo que falló al cargar sigue incompleto aunque después hayan llegado mensajes de un turno.
    const incomplete = snapshot === undefined || id in get().historyErrors;
    if (id in get().historyErrors) set((s) => ({ historyErrors: withoutKeys(s.historyErrors, new Set([id])) }));
    const read = Symbol();
    historyReads.set(id, read);
    const queue = get().refreshQueue(id);
    void get().loadInteractions(id);
    try {
      const { messages } = await api.listMessages(id);
      if (historyReads.get(id) !== read || !get().conversations.some((c) => c.id === id)) return;
      const cleanMessages = messages.map(sanitizeMessage);
      set((s) => ({
        messages: {
          ...s.messages,
          [id]: s.messages[id] === snapshot ? cleanMessages : mergeMessages(cleanMessages, s.messages[id] ?? []),
        },
      }));
    } catch (e) {
      if (historyReads.get(id) === read) {
        if (incomplete) set((s) => ({ historyErrors: { ...s.historyErrors, [id]: errorText(e) } }));
        else get().toast(tr('No se pudo cargar la conversación: {error}', { error: errorText(e) }), 'error');
      }
    } finally {
      if (historyReads.get(id) === read) historyReads.delete(id);
    }
    await queue;
  },

  async addProject() {
    const path = await openDialog({ directory: true, multiple: false, title: tr('Elige la carpeta del proyecto') });
    if (!path || Array.isArray(path)) return;
    try {
      const project = await api.createProject('', path);
      set((s) => ({ projects: [...s.projects, project] }));
      await get().selectProject(project.id);
      await get().newConversation(project.id);
    } catch (e) {
      get().toast(errorText(e), 'error');
    }
  },

  async renameProject(id, name) {
    try {
      await api.renameProject(id, name);
      set((s) => ({ projects: s.projects.map((p) => (p.id === id ? { ...p, name } : p)) }));
    } catch (e) {
      get().toast(errorText(e), 'error');
    }
  },

  async deleteProject(id) {
    try {
      await api.deleteProject(id);
      const { activeProjectId } = get();
      set((s) => {
        const ids = new Set(s.conversations.filter((c) => c.projectId === id).map((c) => c.id));
        const spaces = new Set(s.worktrees.filter((w) => w.projectId === id).map((w) => w.id));
        return {
          ...purgeConversations(s, ids),
          projects: s.projects.filter((p) => p.id !== id),
          worktrees: s.worktrees.filter((w) => w.projectId !== id),
          worktreeStatus: withoutKeys(s.worktreeStatus, spaces),
          gitProjects: s.gitProjects.filter((p) => p !== id),
        };
      });
      if (activeProjectId === id) {
        const next = get().projects[0];
        if (next) await get().selectProject(next.id);
        else set((s) => ({ activeProjectId: null, activeWorktreeId: null, activeConversationId: null, activityFinish: undefined, panel: { ...s.panel, tabs: [], active: null } }));
      }
    } catch (e) {
      get().toast(errorText(e), 'error');
    }
  },

  async newConversation(projectId, worktreeId) {
    const pid = projectId ?? get().activeProjectId;
    if (!pid) return;
    const wid = worktreeId !== undefined ? worktreeId
      : pid === get().activeProjectId ? get().activeWorktreeId : null;
    // Pulsaciones repetidas (botón, Ctrl+N, paleta…) esperan a la creación en curso.
    if (creatingConversation) return creatingConversation;
    const create = async () => {
      const state = get();
      // Un chat provisional vacío del proyecto se reutiliza: nunca se acumulan chats vacíos.
      const reusable = [state.conversations.find((c) => c.id === state.activeConversationId), ...state.conversations]
        .find((c): c is Conversation => c?.projectId === pid && (c.worktreeId ?? null) === wid && isAbandonable(c, state));
      if (reusable) {
        if (reusable.started === false) {
          if (!reusable.lastModel && !reusable.agentPrefs) {
            const resolved = resolvePrefs(reusable, get());
            set((s) => ({ prefs: { ...s.prefs, [reusable.id]: resolved } }));
          }
          for (const agent of RUNNABLE_IDS) {
            if (reusable.permissionPrefs?.[agent]) continue;
            const habitual = habitualPermission(get().settings, agent);
            if (!habitual) continue;
            // Las opciones que requieren confirmación se proponen en el compositor.
            if (habitual.mode === 'bypassPermissions' || habitual.mode === 'auto' && agent === 'google' || habitual.sandbox === 'danger-full-access' || habitual.approval === 'never') continue;
            try {
              await api.setConversationPermissions(reusable.id, agent, habitual);
              set((s) => ({ conversations: s.conversations.map((c) => c.id === reusable.id
                ? { ...c, permissionPrefs: { ...c.permissionPrefs, [agent]: habitual } } : c) }));
            } catch (error) {
              get().toast(errorText(error), 'error');
            }
          }
        }
        if (reusable.id !== state.activeConversationId || state.view !== 'chat' || state.settingsOpen) await get().selectConversation(reusable.id);
        focusComposer();
        return;
      }
      const conv = await api.createConversation(pid, undefined, wid);
      set((s) => ({ conversations: [{ ...conv, started: conv.started ?? false, worktreeId: conv.worktreeId ?? wid }, ...s.conversations], messages: { ...s.messages, [conv.id]: [] } }));
      for (const agent of RUNNABLE_IDS) {
        const habitual = habitualPermission(get().settings, agent);
        if (!habitual) continue;
        // Las opciones que requieren confirmación se proponen en el compositor.
        if (habitual.mode === 'bypassPermissions' || habitual.mode === 'auto' && agent === 'google' || habitual.sandbox === 'danger-full-access' || habitual.approval === 'never') continue;
        try {
          await api.setConversationPermissions(conv.id, agent, habitual);
        } catch (error) {
          get().toast(errorText(error), 'error');
          continue;
        }
        set((s) => ({ conversations: s.conversations.map((c) => c.id === conv.id
          ? { ...c, permissionPrefs: { ...c.permissionPrefs, [agent]: habitual } } : c) }));
      }
      await get().selectConversation(conv.id);
    };
    creatingConversation = create()
      .catch((e) => get().toast(errorText(e), 'error'))
      .finally(() => { creatingConversation = null; });
    return creatingConversation;
  },

  async selectSpace(projectId, worktreeId) {
    const leaving = confirmBackgroundNavigation();
    if (leaving && !(await leaving)) return;
    const previous = get().activeConversationId;
    const conv = get().conversations
      .filter((c) => c.projectId === projectId && (c.worktreeId ?? null) === worktreeId && isListed(c))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (conv) {
      await get().selectConversation(conv.id);
    } else {
      set((s) => ({
        activeProjectId: projectId, activeWorktreeId: worktreeId, activeConversationId: null, activityFinish: undefined,
        view: 'chat', settingsOpen: false, navDrawer: false, chatFind: null,
        panel: { ...s.panel, tabs: [], active: null },
      }));
      void api.setSetting('ui.lastProjectId', projectId);
      void api.setSetting('ui.lastWorktreeId', worktreeId);
    }
    if (worktreeId) void get().refreshWorktreeStatus(worktreeId);
    if (previous !== get().activeConversationId) void discardIfEmpty(previous);
  },

  upsertWorktree(worktree) {
    set((s) => ({
      worktrees: s.worktrees.some((w) => w.id === worktree.id)
        ? s.worktrees.map((w) => (w.id === worktree.id ? worktree : w))
        : [...s.worktrees, worktree],
      gitProjects: s.gitProjects.includes(worktree.projectId) ? s.gitProjects : [...s.gitProjects, worktree.projectId],
    }));
  },

  retireWorktreeLocal(id, keepRecord) {
    const state = get();
    const worktree = state.worktrees.find((w) => w.id === id);
    set((s) => ({
      worktrees: keepRecord ? s.worktrees.map((w) => (w.id === id ? { ...w, retired: true } : w)) : s.worktrees.filter((w) => w.id !== id),
    }));
    if (worktree && state.activeWorktreeId === id) void get().selectSpace(worktree.projectId, null);
  },

  async refreshWorktreeStatus(id) {
    try {
      const status = await api.worktreeStatus(id);
      set((s) => ({ worktreeStatus: { ...s.worktreeStatus, [id]: status } }));
    } catch {
      // Estado de Git no disponible (carpeta movida o Git ausente): la barra lateral lo muestra por `exists`.
    }
  },

  async renameConversation(id, title) {
    try {
      await api.renameConversation(id, title);
      const pending = pendingSends.get(id);
      if (pending) pending.renamedManually = true;
      set((s) => ({ conversations: s.conversations.map((c) => (c.id === id ? { ...c, title: title.trim() } : c)) }));
    } catch (e) {
      get().toast(errorText(e), 'error');
    }
  },

  async deleteConversation(id) {
    try {
      await api.deleteConversation(id);
      const wasActive = get().activeConversationId === id;
      const conv = get().conversations.find((c) => c.id === id);
      set((s) => purgeConversations(s, new Set([id])));
      if (wasActive) {
        const next = get().conversations.find((c) => c.projectId === conv?.projectId && (c.worktreeId ?? null) === (conv?.worktreeId ?? null) && isListed(c));
        if (next) await get().selectConversation(next.id);
        else set((s) => ({ activeConversationId: null, activityFinish: undefined, panel: closeConversationWidgets(s.panel) }));
      }
    } catch (e) {
      get().toast(errorText(e), 'error');
    }
  },

  async refreshCatalog(agent, refresh = false) {
    const selected = get().settings['accounts.active.' + agent];
    const token = Symbol();
    catalogReads.set(agent, token);
    set((s) => ({ catalogs: { ...s.catalogs, [agent]: 'loading' } }));
    let result: CatalogState;
    try {
      result = normalizeCatalog(await api.agentModels(agent, refresh, selectedAccountId(get().settings, agent)));
    } catch (e) {
      result = { error: errorText(e) };
    }
    if (catalogReads.get(agent) !== token || get().settings['accounts.active.' + agent] !== selected) return;
    catalogReads.delete(agent);
    set((s) => {
      const catalogs = { ...s.catalogs, [agent]: result };
      if (!catalogModels(result).length) return { catalogs };
      const source = { settings: s.settings, catalogs };
      const prefs = { ...s.prefs };
      for (const conv of s.conversations) {
        const selected = prefs[conv.id];
        // Rellena solo una selección pendiente. Enviar y Encolar validan la elección vigente.
        if (selected?.agent === agent && !selected.model) prefs[conv.id] = resolvePrefs(conv, source, agent);
      }
      return { catalogs, prefs };
    });
  },

  async refreshCapabilities(agent, refresh = false) {
    const selected = get().settings['accounts.active.' + agent];
    const token = Symbol();
    capabilityReads.set(agent, token);
    set((s) => ({ capabilities: { ...s.capabilities, [agent]: 'loading' } }));
    let result: CapabilityState;
    try {
      result = await api.agentCapabilities(agent, refresh, selectedAccountId(get().settings, agent));
    } catch (e) {
      result = { error: errorText(e) };
    }
    if (capabilityReads.get(agent) !== token || get().settings['accounts.active.' + agent] !== selected) return;
    capabilityReads.delete(agent);
    // DUO-AUD-0067: un informe de una generación anterior a la anunciada mientras cargaba no se
    // presenta como vigente; queda sin cargar para releerse desde la caché nueva.
    const newer = capabilityGenerations.get(agent) ?? 0;
    const outdated = !!result && typeof result === 'object' && 'checkedAt' in result && typeof result.checkedAt === 'number' && result.checkedAt < newer;
    set((s) => ({ capabilities: { ...s.capabilities, [agent]: outdated ? undefined : result } }));
  },

  async refreshDetection(forceUpdates = false) {
    try {
      const detection = await api.detectAgents();
      set({ detection });
      if (detection.some((d) => d.installed)) {
        void get().checkCliUpdates(forceUpdates);
      }
    } catch (e) {
      get().toast(errorText(e), 'error');
    }
  },

  async checkCliUpdates(force = false) {
    if (get().settings['updates.cliCheck'] === false) {
      set({ cliUpdates: {} });
      return;
    }
    try {
      const list = await api.checkCliUpdates(force);
      const next: Partial<Record<AgentId, CliUpdateInfo>> = {};
      for (const info of list) next[info.agent] = info;
      set({ cliUpdates: next });
    } catch {
      // Fallo silencioso de red o rate-limit: se conserva la detección local sin mostrar errores ruidosos.
    }
  },

  async updateCli(agent) {
    if (get().cliUpdating[agent]) return null;
    const hasActiveRun = Object.values(get().runs).some((r) => r.agent === agent);
    if (hasActiveRun) {
      const msg = tr('Hay una ejecución activa de {agent}. Espera a que termine antes de actualizar.', {
        agent: PROVIDERS[agent].name,
      });
      set((s) => ({
        cliUpdateErrors: {
          ...s.cliUpdateErrors,
          [agent]: { message: msg, manualCommand: s.cliUpdates[agent]?.manualCommand ?? null },
        },
      }));
      get().toast(msg, 'error');
      return null;
    }
    set((s) => {
      const nextErrors = { ...s.cliUpdateErrors };
      delete nextErrors[agent];
      return {
        cliUpdating: { ...s.cliUpdating, [agent]: true },
        cliUpdateErrors: nextErrors,
      };
    });
    try {
      const res = await api.updateCli(agent);
      if (res.ok) {
        set((s) => {
          const nextErrors = { ...s.cliUpdateErrors };
          delete nextErrors[agent];
          const detection = s.detection
            ? s.detection.map((d) => (d.agent === agent ? { ...d, version: res.version ?? d.version, working: true } : d))
            : s.detection;
          const prevInfo = s.cliUpdates[agent];
          const updatedInfo: CliUpdateInfo = {
            agent,
            installedVersion: res.version ?? prevInfo?.installedVersion ?? null,
            latestVersion: res.latestVersion ?? prevInfo?.latestVersion ?? null,
            updateAvailable: res.updateAvailable,
            installSource: res.installSource ?? prevInfo?.installSource ?? null,
            manualCommand: res.manualCommand ?? prevInfo?.manualCommand ?? null,
          };
          return {
            detection,
            cliUpdates: { ...s.cliUpdates, [agent]: updatedInfo },
            cliUpdateErrors: nextErrors,
          };
        });
        get().toast(
          res.version
            ? tr('{agent} actualizado a {version}.', { agent: PROVIDERS[agent].name, version: res.version })
            : tr('{agent} actualizado.', { agent: PROVIDERS[agent].name }),
        );
        void get().refreshDetection(false);
        void get().refreshCatalog(agent, true);
      } else {
        const message = res.blockedByActiveRun
          ? tr('Hay una ejecución activa de {agent}. Espera a que termine antes de actualizar.', {
              agent: PROVIDERS[agent].name,
            })
          : res.error || tr('No se pudo actualizar {agent}.', { agent: PROVIDERS[agent].name });
        set((s) => ({
          cliUpdateErrors: {
            ...s.cliUpdateErrors,
            [agent]: { message, manualCommand: res.manualCommand ?? s.cliUpdates[agent]?.manualCommand ?? null },
          },
        }));
        if (res.blockedByActiveRun) get().toast(message, 'error');
      }
      return res;
    } catch (e) {
      const message = errorText(e);
      set((s) => ({
        cliUpdateErrors: {
          ...s.cliUpdateErrors,
          [agent]: { message, manualCommand: s.cliUpdates[agent]?.manualCommand ?? null },
        },
      }));
      return null;
    } finally {
      set((s) => ({ cliUpdating: { ...s.cliUpdating, [agent]: false } }));
    }
  },

  clearCliUpdateError(agent) {
    set((s) => {
      if (!s.cliUpdateErrors[agent]) return {};
      const next = { ...s.cliUpdateErrors };
      delete next[agent];
      return { cliUpdateErrors: next };
    });
  },

  setPrefs(conversationId, patch, expected) {
    const state = get();
    const conv = state.conversations.find((c) => c.id === conversationId);
    const cur = state.prefs[conversationId];
    if (!conv || (expected && expected !== cur)) return;
    const next = { ...(cur ?? resolvePrefs(conv, state)), ...patch };
    const saveModel = canDispatch(next, state.catalogs[next.agent]);
    if (!saveModel && !patch.agent) return;
    if (saveModel && !patch.model && !patch.agent && 'effort' in patch) void get().setSetting(effortKey(next.agent, next.model), next.effort);
    set((s) => ({
      prefs: { ...s.prefs, [conversationId]: next },
      conversations: s.conversations.map((c) => c.id === conversationId ? rememberPrefs(c, next, saveModel) : c),
    }));
    void writeInOrder(preferenceWrites, conversationId, () => api.setConversationPrefs(
      conversationId, next.agent, saveModel ? next.model : '', saveModel ? next.effort : null,
    )).catch((err) => get().toast(errorText(err), 'error'));
    if ((patch.agent && patch.agent !== cur?.agent) || (patch.model && patch.model !== cur?.model)) {
      void useQuota.getState().refreshForAgent(next.agent, { force: false });
    }
  },

  setPermissions(conversationId, agent, permissions) {
    if (!get().conversations.some((c) => c.id === conversationId)) return;
    set((s) => ({ conversations: s.conversations.map((c) => c.id === conversationId
      ? { ...c, permissionPrefs: { ...c.permissionPrefs, [agent]: permissions } } : c) }));
    void writeInOrder(preferenceWrites, conversationId, () => api.setConversationPermissions(conversationId, agent, permissions))
      .then(() => {
        const choice = permissionChoice(agent, permissions);
        if (!choice) return;
        const counts = permissionCounts(get().settings, agent);
        return get().setSetting(permissionKey(agent), { ...counts, [choice]: (counts[choice] ?? 0) + 1 });
      })
      .catch((err) => get().toast(errorText(err), 'error'));
  },

  saveDraft(conversationId, draft) {
    // Rendimiento: el texto tecleado no se copia al estado global en cada pulsación (eso
    // re-renderizaba la barra lateral, el chat y todos los suscriptores de `conversations`).
    // Se guarda en `pendingDrafts` y el estado se sincroniza al pausar la escritura; solo se
    // actualiza al instante cuando el borrador pasa de vacío a no vacío (o al revés), que es lo
    // único que muestra el resto de la interfaz («borrador guardado»).
    pendingDrafts.set(conversationId, draft);
    const syncState = () =>
      set((s) => ({ conversations: s.conversations.map((c) => (c.id === conversationId && c.draft !== draft ? { ...c, draft } : c)) }));
    const current = get().conversations.find((c) => c.id === conversationId)?.draft ?? '';
    if (!current !== !draft) syncState();
    const t = draftTimers.get(conversationId);
    if (t) window.clearTimeout(t);
    draftTimers.set(
      conversationId,
      window.setTimeout(() => {
        draftTimers.delete(conversationId);
        syncState();
        void writeDraft(conversationId, draft).catch((err) => get().toast(errorText(err), 'error'));
      }, 350),
    );
  },

  saveDraftAttachments(conversationId, update) {
    const conv = get().conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const paths = [...update(conv.draftAttachments ?? [])];
    pendingDraftAttachments.set(conversationId, paths);
    set((s) => ({ conversations: s.conversations.map((c) => c.id === conversationId ? { ...c, draftAttachments: paths } : c) }));
    void writeDraftAttachments(conversationId, paths).catch((err) => get().toast(errorText(err), 'error'));
  },

  async refreshQueue(conversationId) {
    const token = Symbol();
    queueReads.set(conversationId, token);
    try {
      const queue = await api.messageQueue(conversationId);
      if (queueReads.get(conversationId) === token && get().conversations.some((c) => c.id === conversationId)) {
        set((s) => ({ queues: { ...s.queues, [conversationId]: queue } }));
      }
    } catch (err) {
      if (queueReads.get(conversationId) === token) get().toast(errorText(err), 'error');
    } finally {
      if (queueReads.get(conversationId) === token) queueReads.delete(conversationId);
    }
  },

  async enqueue(conversationId, text, attachments, defer) {
    const { prefs, settings, catalogs } = get();
    const config = prefs[conversationId];
    if (!config || !canDispatch(config, catalogs[config.agent])) return false;
    if (accountSelectionPending(config.agent)) {
      get().toast(tr('Espera a que termine el cambio de cuenta.'), 'error');
      return false;
    }
    const conv = get().conversations.find((c) => c.id === conversationId);
    try {
      const account = selectedAccountId(settings, config.agent);
      await api.enqueueMessage(crypto.randomUUID(), {
        conversationId, text, attachments, agent: config.agent, model: config.model, effort: config.effort,
        permissions: permissionsFor(conv, config.agent, settings), workMode: workModeFor(conv, config.agent),
      }, account, defer);
      await get().refreshQueue(conversationId);
      get().toast(tr('Mensaje encolado'));
      return true;
    } catch (err) {
      get().toast(errorText(err), 'error');
      return false;
    }
  },

  async editQueued(id, request, replaceTarget, accountId) {
    try {
      await api.editQueuedMessage(id, request, replaceTarget, accountId);
      await get().refreshQueue(request.conversationId);
      get().toast(tr('Encargo actualizado'));
      return true;
    } catch (err) {
      get().toast(errorText(err), 'error');
      return false;
    }
  },

  async updateQueue(conversationId, action) {
    try {
      await api.updateMessageQueue(conversationId, action);
      await get().refreshQueue(conversationId);
      return true;
    } catch (err) {
      get().toast(errorText(err), 'error');
      return false;
    }
  },

  async flushDrafts() {
    // If the user edits during a write, flush the newest snapshot before allowing close.
    do {
      for (const timer of draftTimers.values()) window.clearTimeout(timer);
      draftTimers.clear();
      if (pendingDrafts.size) {
        set((s) => ({ conversations: s.conversations.map((conv) => {
          const draft = pendingDrafts.get(conv.id);
          return draft === undefined || draft === conv.draft ? conv : { ...conv, draft };
        }) }));
      }
      const drafts = [...pendingDrafts];
      const attachments = [...pendingDraftAttachments];
      const writingDraftIds = new Set(drafts.map(([id]) => id));
      const writingAttachmentIds = new Set(attachments.map(([id]) => id));
      await Promise.all([
        ...[...draftWrites].filter(([id]) => !writingDraftIds.has(id)).map(([,write]) => write),
        ...[...draftAttachmentWrites].filter(([id]) => !writingAttachmentIds.has(id)).map(([,write]) => write),
        ...[...preferenceWrites.values()].map((write) => write.catch(() => undefined)),
        ...drafts.map(([id, draft]) => writeDraft(id, draft)),
        ...attachments.map(([id, paths]) => writeDraftAttachments(id, paths)),
      ]);
    } while (pendingDrafts.size || pendingDraftAttachments.size);
    if (Object.values(get().runs).some((run) => run.persistencePending)) {
      throw new Error(tr('Hay resultados pendientes de guardar. Espera a que se recuperen antes de cerrar.'));
    }
  },

  async send(conversationId, text, attachments, options = {}) {
    const { prefs: byConversation, catalogs, settings } = get();
    const prefs = byConversation[conversationId];
    if (!prefs || !canDispatch(prefs, catalogs[prefs.agent])) return false;
    if (accountSelectionPending(prefs.agent)) {
      get().toast(tr('Espera a que termine el cambio de cuenta.'), 'error');
      return false;
    }
    const continuation = options.continuation;
    if (continuation && (
      text !== 'Contin\u00faa' || attachments.length || prefs.agent !== 'codex'
      || get().activeConversationId !== conversationId || get().runs[conversationId] || pendingSends.has(conversationId)
      || selectedAccountId(settings, 'codex') !== continuation.accountId
      || get().messages[conversationId]?.at(-1)?.id !== continuation.messageId
    )) return false;
    const interruptRun = options.interrupt ? get().runs[conversationId] : undefined;
    if (options.interrupt && !interruptRun) return get().send(conversationId, text, attachments, { ...options, interrupt: false });
    if (interruptRun) {
      set((s) => ({ runs: { ...s.runs, [conversationId]: { ...interruptRun, stopping: true } } }));
    }
    // Un envío anterior sin respuesta sigue siendo el dueño del búfer de eventos.
    const owner = !pendingSends.has(conversationId);
    const pending = pendingSends.get(conversationId) ?? { events: [] as RunEvent[], renamedManually: false };
    if (owner) pendingSends.set(conversationId, pending);
    // Permisos explícitos y fijos para este mensaje: un encargo no hereda luego otros más amplios.
    const permissions = permissionsFor(get().conversations.find((c) => c.id === conversationId), prefs.agent, settings);
    try {
      const account = selectedAccountId(settings, prefs.agent);
      // El backend decide bajo su bloqueo de ciclo de vida: inicia el turno o lo encola.
      const request: SendRequest = {
        conversationId,
        agent: prefs.agent,
        model: prefs.model,
        effort: prefs.effort,
        text,
        attachments,
        speed: speedFor(prefs, catalogs[prefs.agent], settings),
        permissions,
        workMode: options.review || options.providerCommand ? undefined : workModeFor(get().conversations.find((c) => c.id === conversationId), prefs.agent),
        ...(options.review ? { review: options.review } : {}),
        ...(options.providerCommand ? { providerCommand: true } : {}),
      };
      // Interrumpir y continuar: el backend detiene la ejecución, espera su cierre y envía este mensaje.
      const result = interruptRun
        ? await writeInOrder(preferenceWrites, conversationId, () => api.interruptAndSubmit(interruptRun.runId, request, account))
        : await writeInOrder(preferenceWrites, conversationId, () => {
          if (continuation && (get().activeConversationId !== conversationId || get().prefs[conversationId] !== prefs
            || accountSelectionPending('codex') || selectedAccountId(get().settings, 'codex') !== account)) {
            throw new Error(tr('La solicitud de continuación ya no está disponible.'));
          }
          return api.submitMessage(crypto.randomUUID(), request, account, continuation ? [continuation.messageId, continuation.blockedUntil, continuation.providerAccountId] : undefined);
        });
      const rememberedEffortKey = effortKey(prefs.agent, prefs.model);
      if (get().settings[rememberedEffortKey] !== prefs.effort) {
        void get().setSetting(rememberedEffortKey, prefs.effort);
      }
      if (result.mode === 'queued') {
        set((s) => ({
          queues: { ...s.queues, [conversationId]: result.queue },
          conversations: s.conversations.map((c) => (c.id === conversationId && isProvisional(c) ? { ...c, started: true } : c)),
        }));
        get().toast(tr('Mensaje añadido a la cola'));
        if (owner) {
          pendingSends.delete(conversationId);
          for (const event of pending.events) get().handleRunEvent(event);
        }
        return true;
      }
      const r = result.started;
      set((s) => ({
        activityFinish: s.activityFinish?.conversationId === conversationId ? undefined : s.activityFinish,
        messages: {
          ...s.messages,
          [conversationId]: [
            ...(s.messages[conversationId] ?? []).filter((m) => m.id !== r.userMessage.id && m.id !== r.assistantMessage.id),
            r.userMessage, r.assistantMessage,
          ],
        },
        runs: {
          ...s.runs,
          [conversationId]: {
            runId: r.runId,
            conversationId,
            messageId: r.assistantMessage.id,
            agent: prefs.agent,
            model: prefs.model,
            items: [],
            usage: null,
            approvals: [],
            ready: false,
            startedAt: Date.now(),
          },
        },
        conversations: s.conversations.map((c) =>
          c.id === conversationId
            ? {
                ...(s.prefs[conversationId] === prefs ? rememberPrefs(c, prefs, true) : c),
                updatedAt: Date.now(),
                started: true,
                title: pending.renamedManually ? c.title : r.renamedTitle ?? c.title,
              }
            : c,
        ),
      }));
      if (owner) {
        pendingSends.delete(conversationId);
        for (const event of pending.events) get().handleRunEvent(event);
      }
      return true;
    } catch (e) {
      if (interruptRun) {
        // La interrupción no se confirmó: el mensaje sigue en el compositor y el estado real se conserva.
        const current = get().runs[conversationId];
        if (current?.runId === interruptRun.runId) {
          // Detener sigue disponible: repetirlo es inocuo si la cancelación ya estaba pedida.
          set((s) => ({ runs: { ...s.runs, [conversationId]: { ...current, stopping: false } } }));
        }
      }
      get().toast(errorText(e), 'error');
      return false;
    } finally {
      if (owner) pendingSends.delete(conversationId);
    }
  },

  async editAndResend(conversationId, messageId, text) {
    const s = get();
    const list = s.messages[conversationId] ?? [];
    const index = list.findIndex((m) => m.id === messageId);
    const original = list[index];
    if (!original || original.role !== 'user' || !text.trim()) return false;
    if (s.runs[conversationId] || pendingSends.has(conversationId) || s.queues[conversationId]?.entries.length) {
      get().toast(tr('Espera a que termine la ejecución de esta conversación antes de editar un mensaje.'), 'error');
      return false;
    }
    const prefs = s.prefs[conversationId];
    if (!prefs || !canDispatch(prefs, s.catalogs[prefs.agent])) {
      get().toast(tr('Elige un agente y un modelo disponibles antes de reenviar el mensaje.'), 'error');
      return false;
    }
    // Las menciones `@ruta` se vuelven a resolver desde el texto; solo se conservan los adjuntos elegidos.
    const attachments = (original.attachments ?? []).filter((a) => !a.projectReference).map((a) => a.path);
    try {
      await api.truncateConversation(conversationId, messageId);
    } catch (e) {
      get().toast(errorText(e), 'error');
      return false;
    }
    const kept = new Set(list.slice(0, index).map((m) => m.id));
    set((state) => ({
      messages: { ...state.messages, [conversationId]: (state.messages[conversationId] ?? []).filter((m) => kept.has(m.id)) },
      interactions: { ...state.interactions, [conversationId]: (state.interactions[conversationId] ?? []).filter((i) => kept.has(i.messageId)) },
    }));
    void get().refreshQueue(conversationId);
    const ok = await get().send(conversationId, text, attachments);
    // Si el envío no sale, el texto corregido no se pierde: queda en el compositor.
    if (!ok) get().injectDraft(conversationId, text);
    return ok;
  },

  async steer(runId, text, attachments) {
    try {
      const status = await api.steerRun(runId, text, attachments);
      if (status === 'uncertain') {
        // Queda en el historial como no confirmada: no se vuelve a enviar sola ni se repite desde el borrador.
        get().toast(tr('Codex no confirmó la intervención. Queda registrada como no confirmada: revisa el turno antes de repetirla.'), 'error');
      } else {
        get().toast(tr('Codex aceptó la intervención'));
      }
      return true;
    } catch (err) {
      get().toast(errorText(err), 'error');
      return false;
    }
  },

  async redirectQueued(conversationId, id) {
    const run = get().runs[conversationId];
    if (run) set((s) => ({ runs: { ...s.runs, [conversationId]: { ...run, stopping: true } } }));
    try {
      const result = await api.redirectQueued(conversationId, id);
      // El backend también lo anuncia como evento: el que llegue segundo no cambia nada.
      if (result.mode === 'started') get().handleRunEvent({ type: 'started', conversationId, ...result.started });
      await get().refreshQueue(conversationId);
      return true;
    } catch (err) {
      const current = get().runs[conversationId];
      if (run && current?.runId === run.runId) {
        set((s) => ({ runs: { ...s.runs, [conversationId]: { ...current, stopping: false } } }));
      }
      await get().refreshQueue(conversationId);
      get().toast(errorText(err), 'error');
      return false;
    }
  },

  async cancel(conversationId) {
    const run = get().runs[conversationId];
    if (!run) return;
    set((s) => ({ runs: { ...s.runs, [conversationId]: { ...run, stopping: true } } }));
    try {
      await api.cancelRun(run.runId);
    } catch (e) {
      const current = get().runs[conversationId];
      if (current?.runId === run.runId) {
        set((s) => ({ runs: { ...s.runs, [conversationId]: { ...current, stopping: false } } }));
      }
      get().toast(errorText(e), 'error');
    }
  },

  async respondApproval(conversationId, approvalId, decision) {
    try {
      await api.respondApproval(approvalId, decision);
    } catch (e) {
      get().toast(errorText(e), 'error');
      return;
    }
    set((s) => {
      const run = s.runs[conversationId];
      if (!run) return {};
      return { runs: { ...s.runs, [conversationId]: { ...run, approvals: run.approvals.filter((a) => a.approvalId !== approvalId) } } };
    });
  },

  setWorkMode(conversationId, agent, mode) {
    if (!get().conversations.some((c) => c.id === conversationId)) return;
    set((s) => ({ conversations: s.conversations.map((c) => c.id === conversationId
      ? { ...c, workModes: { ...c.workModes, [agent]: mode } } : c) }));
    void writeInOrder(preferenceWrites, conversationId, () => api.setConversationWorkMode(conversationId, agent, mode))
      .catch((err) => get().toast(errorText(err), 'error'));
  },

  async loadInteractions(conversationId) {
    const token = Symbol();
    interactionReads.set(conversationId, token);
    const touched = new Set<string>();
    interactionsTouched.set(conversationId, touched);
    try {
      const list = await api.listInteractions(conversationId);
      if (interactionReads.get(conversationId) !== token || !get().conversations.some((c) => c.id === conversationId)) return;
      const fresh = list.filter((i) => !touched.has(i.id));
      set((s) => ({ interactions: { ...s.interactions, [conversationId]: mergeInteractions(s.interactions[conversationId] ?? [], fresh) } }));
    } catch {
      // Sin historial de planes no se bloquea la conversación: las tarjetas muestran el texto del elemento.
    } finally {
      if (interactionReads.get(conversationId) === token) {
        interactionReads.delete(conversationId);
        interactionsTouched.delete(conversationId);
      }
    }
  },

  async answerQuestion(question, answers) {
    try {
      await api.answerQuestion(question.id, answers);
      return true;
    } catch (e) {
      get().toast(errorText(e), 'error');
      void get().loadInteractions(question.conversationId);
      return false;
    }
  },

  async dismissQuestion(question) {
    try {
      await api.dismissQuestion(question.id);
      return true;
    } catch (e) {
      get().toast(errorText(e), 'error');
      return false;
    }
  },

  async decidePlan(plan, action, options = {}) {
    const state = get();
    const conv = state.conversations.find((c) => c.id === plan.conversationId);
    if (!conv) return false;
    const live = plan.native && plan.status === 'pending' && state.runs[plan.conversationId]?.runId === plan.runId;
    const target = options.agent ?? plan.agent;
    let request: SendRequest | null = null;
    if (action === 'approve' && !(live && target === plan.agent && plan.agent === 'claude')) {
      request = planRequest(conv, target, tr('Implementa el plan aprobado (versión {version}).', { version: plan.version }), 'build');
      if (!request) return false;
    } else if (action === 'changes' && !live) {
      request = planRequest(conv, plan.agent, options.feedback ?? '', 'plan');
      if (!request) return false;
    }
    if (request && accountSelectionPending(request.agent)) {
      get().toast(tr('Espera a que termine el cambio de cuenta.'), 'error');
      return false;
    }
    const cid = plan.conversationId;
    const owner = !!request && !pendingSends.has(cid);
    const pending = pendingSends.get(cid) ?? { events: [] as RunEvent[], renamedManually: false };
    if (owner) pendingSends.set(cid, pending);
    try {
      const result = await api.decidePlan(plan.id, action, options.feedback ?? null, request, request ? { accountId: selectedAccountId(state.settings, request.agent) } : null);
      if (result.mode === 'started' && result.started) {
        if (owner) pendingSends.delete(cid);
        get().handleRunEvent({ type: 'started', conversationId: cid, ...result.started });
        for (const event of pending.events) get().handleRunEvent(event);
      }
      if (get().planReply?.interactionId === plan.id) set({ planReply: null });
      return true;
    } catch (e) {
      get().toast(errorText(e), 'error');
      void get().loadInteractions(cid);
      return false;
    } finally {
      if (owner) pendingSends.delete(cid);
    }
  },

  setPlanReply(planReply) {
    set({ planReply });
  },

  openChatFind(query = '', messageId) {
    const s = get();
    if (!s.activeConversationId) return;
    const chatFind = { conversationId: s.activeConversationId, query, messageId, request: (s.chatFind?.request ?? 0) + 1 };
    const navigate = () => set({ view: 'chat', settingsOpen: false, chatFind });
    const leaving = confirmBackgroundNavigation();
    if (leaving) void leaving.then((accepted) => { if (accepted) navigate(); });
    else navigate();
  },
  closeChatFind() {
    set({ chatFind: null });
  },
  openPanel(view) {
    set((s) => ({ panel: { ...s.panel, open: true, active: view ?? s.panel.active } }));
  },
  openTab(tab) {
    set((s) => {
      const exists = s.panel.tabs.some((t) => t.id === tab.id);
      const limited = s.panel.tabs.filter((t) => tab.kind === 'widget' ? t.kind === 'widget' : t.kind !== 'visual' && t.kind !== 'widget');
      const evict = !exists && tab.kind !== 'visual' && limited.length >= 8 ? limited[0].id : undefined;
      const tabs = exists ? s.panel.tabs.map((t) => (t.id === tab.id ? tab : t)) : [...s.panel.tabs.filter((t) => t.id !== evict), tab];
      return { panel: { open: true, tabs, active: tab.id } };
    });
  },
  closeTab(id) {
    set((s) => {
      const tabs = s.panel.tabs.filter((t) => t.id !== id);
      const closed = s.panel.tabs.find((tab) => tab.id === id);
      const previous = closed?.kind === 'visual' || closed?.kind === 'widget' ? closed.payload.returnTo : undefined;
      const canReturn = previous === null || previous === 'files' || previous === 'git' || previous === 'preview' || previous === 'outputs' || tabs.some((tab) => tab.id === previous);
      const active = s.panel.active === id ? canReturn ? previous ?? null : tabs.at(-1)?.id ?? null : s.panel.active;
      return { panel: { open: s.panel.open, tabs, active } };
    });
  },
  setActiveTab(id) {
    set((s) => ({ panel: { ...s.panel, active: id } }));
  },
  closePanel() {
    set((s) => ({ panel: { ...s.panel, open: false } }));
  },
  togglePanel() {
    set((s) => ({ panel: { ...s.panel, open: !s.panel.open } }));
  },
  setAccounts(accounts) {
    set({ accounts });
  },
  setNavDrawer(navDrawer) {
    set({ navDrawer });
  },

  handleRunEventBatch(events) {
    if (!events.length) return;
    const state = get();
    const convIds = new Set(state.conversations.map((c) => c.id));
    let nextRuns: Record<string, RunView> | null = null;
    for (const ev of events) {
      if (!convIds.has(ev.conversationId)) continue;
      const runsMap = nextRuns ?? state.runs;
      const run = runsMap[ev.conversationId];
      if (!run) {
        const pending = pendingSends.get(ev.conversationId);
        if (pending) pending.events.push(ev);
        continue;
      }
      if (run.runId !== ev.runId || run.persistencePending) continue;
      let items = run.items;
      const i = items.findIndex((x) => x.id === ev.itemId);
      const chunk = typeof ev.delta === 'string' ? ev.delta : '';
      if (ev.type === 'delta') {
        if (i === -1) items = [...items, sanitizeTimelineItem({ id: ev.itemId, kind: ev.kind, status: 'running', text: chunk })];
        else {
          items = items.slice();
          items[i] = { ...items[i], text: (typeof items[i].text === 'string' ? items[i].text : '') + chunk };
        }
      } else if (i !== -1) {
        items = items.slice();
        items[i] = { ...items[i], output: capLiveOutput((typeof items[i].output === 'string' ? items[i].output : '') + chunk) };
      } else {
        continue;
      }
      if (!nextRuns) nextRuns = { ...state.runs };
      nextRuns[ev.conversationId] = { ...run, items };
    }
    if (nextRuns) set({ runs: nextRuns });
  },

  handleRunEvent(ev) {
    if ('conversationId' in ev && !get().conversations.some((c) => c.id === ev.conversationId)) return;
    if (ev.type === 'capabilitiesChanged') {
      // Otra vista refrescó el registro: el catálogo cargado se relee de la caché (sin consultar la CLI).
      const { catalogs, capabilities } = get();
      const loaded = catalogs[ev.agent];
      if (loaded && loaded !== 'loading' && 'models' in loaded && (loaded.checkedAt ?? 0) < ev.checkedAt) void get().refreshCatalog(ev.agent);
      const report = capabilities[ev.agent];
      capabilityGenerations.set(ev.agent, Math.max(capabilityGenerations.get(ev.agent) ?? 0, ev.checkedAt));
      if (report && report !== 'loading' && 'capabilities' in report && report.checkedAt < ev.checkedAt) {
        set((s) => ({ capabilities: { ...s.capabilities, [ev.agent]: undefined } }));
      }
      return;
    }
    if (ev.type === 'queueChanged') {
      void get().refreshQueue(ev.conversationId);
      return;
    }
    if (ev.type === 'queueError') {
      get().toast(errorText(ev.message), 'error');
      return;
    }
    if (ev.type === 'interaction') {
      const cid = ev.conversationId;
      interactionsTouched.get(cid)?.add(ev.interaction.id);
      set((s) => {
        const reply = s.planReply?.interactionId === ev.interaction.id && ev.interaction.status !== 'pending' && ev.interaction.status !== 'interrupted';
        return {
          interactions: { ...s.interactions, [cid]: mergeInteractions(s.interactions[cid] ?? [], [ev.interaction]) },
          ...(reply ? { planReply: null } : {}),
        };
      });
      return;
    }
    if (ev.type === 'pendingInteractions') {
      set({ pendingInteractions: Object.fromEntries(ev.data.filter((r) => get().conversations.some((c) => c.id === r.conversationId)).map((r) => [r.conversationId, r.count])) });
      return;
    }
    if (ev.type === 'historyMessage') {
      const cid = ev.conversationId;
      set((state) => ({ messages: { ...state.messages, [cid]: mergeMessages(state.messages[cid] ?? [], [ev.message]) } }));
      return;
    }
    const state = get();
    if ('conversationId' in ev && ev.type !== 'artifactVisibility' && !state.runs[ev.conversationId]) {
      const pending = pendingSends.get(ev.conversationId);
      if (pending) {
        pending.events.push(ev);
        return;
      }
      if (ev.type !== 'started') return;
    }
    switch (ev.type) {
      case 'persistencePending': {
        const run = state.runs[ev.conversationId];
        if (run?.runId !== ev.runId) return;
        const cleanItems = Array.isArray(ev.items) ? ev.items.map(sanitizeTimelineItem) : [];
        set({ runs: { ...state.runs, [ev.conversationId]: {
          ...run, items: cleanItems, persistencePending: true, steerable: false, stopping: false, approvals: [],
        } } });
        return;
      }
      case 'started': {
        const cid = ev.conversationId;
        if (state.runs[cid] || state.messages[cid]?.some((m) => m.id === ev.assistantMessage.id && m.status !== 'running')) return;
        const { agent, model, id } = ev.assistantMessage;
        if (!agent || !model) return;
        set({
          messages: { ...state.messages, [cid]: mergeMessages(state.messages[cid] ?? [], [sanitizeMessage(ev.userMessage), sanitizeMessage(ev.assistantMessage)]) },
          activityFinish: state.activityFinish?.conversationId === cid ? undefined : state.activityFinish,
          runs: { ...state.runs, [cid]: {
            runId: ev.runId, conversationId: cid, messageId: id, agent, model,
            items: [], usage: null, approvals: [], ready: false, startedAt: Date.now(),
          } },
          conversations: state.conversations.map((c) => c.id === cid
            ? { ...c, updatedAt: Date.now(), title: ev.renamedTitle && c.title === 'Nueva conversación' ? ev.renamedTitle : c.title }
            : c),
        });
        return;
      }
      case 'runReady': {
        const run = state.runs[ev.conversationId];
        if (run?.runId === ev.runId && !run.persistencePending) {
          set({ runs: { ...state.runs, [ev.conversationId]: { ...run, ready: true, steerable: ev.steerable } } });
        }
        return;
      }
      case 'item':
      case 'delta':
      case 'output': {
        const run = state.runs[ev.conversationId];
        if (!run || run.runId !== ev.runId || run.persistencePending) return;
        let items = run.items;
        if (ev.type === 'item') items = upsertItem(items, ev.item);
        else {
          const i = items.findIndex((x) => x.id === ev.itemId);
          const chunk = typeof ev.delta === 'string' ? ev.delta : '';
          if (ev.type === 'delta') {
            if (i === -1) items = [...items, sanitizeTimelineItem({ id: ev.itemId, kind: ev.kind, status: 'running', text: chunk })];
            else {
              items = items.slice();
              items[i] = { ...items[i], text: (typeof items[i].text === 'string' ? items[i].text : '') + chunk };
            }
          } else if (i !== -1) {
            items = items.slice();
            items[i] = { ...items[i], output: capLiveOutput((typeof items[i].output === 'string' ? items[i].output : '') + chunk) };
          }
        }
        set({ runs: { ...state.runs, [ev.conversationId]: { ...run, items } } });
        return;
      }
      case 'usage': {
        const run = state.runs[ev.conversationId];
        if (run && run.runId === ev.runId) {
          set({ runs: { ...state.runs, [ev.conversationId]: { ...run, usage: mergeRunUsage(run.usage, ev.usage) } } });
        }
        return;
      }
      case 'model': {
        const run = runOf(state, ev.runId);
        if (run) set({ runs: { ...state.runs, [run.conversationId]: { ...run, resolvedModel: ev.model } } });
        return;
      }
      case 'approval': {
        const run = state.runs[ev.conversationId];
        if (!run || run.runId !== ev.runId || run.persistencePending) return;
        set({
          runs: {
            ...state.runs,
            [ev.conversationId]: { ...run, approvals: [...run.approvals, { approvalId: ev.approvalId, info: ev.approval }] },
          },
        });
        if (!isViewing(state, ev.conversationId)) {
          notifyNativeOutOfView(state, { kind: 'approval', key: approvalNoticeKey(ev.approvalId), conversationId: ev.conversationId, agent: run.agent });
        }
        chimeInBackground(state, 'approval', approvalNoticeKey(ev.approvalId));
        return;
      }
      case 'approvalResolved': {
        const run = runOf(state, ev.runId);
        if (run)
          set({
            runs: {
              ...state.runs,
              [run.conversationId]: { ...run, approvals: run.approvals.filter((a) => a.approvalId !== ev.approvalId) },
            },
          });
        return;
      }
      case 'rateLimits': {
        // Última instantánea de cuota que entregó la CLI (Claude Code: rate_limit_event).
        if (ev.agent === 'claude') set((st) => ({ settings: { ...st.settings, 'quota.claude': mergeClaudeSnapshots(st.settings['quota.claude'], ev.data) } }));
        // Codex (account/rateLimits/updated): actualiza el orbe del Dock si es la cuenta activa.
        else if (ev.agent === 'codex' && !accountSelectionPending('codex') && ev.accountId === selectedAccountId(state.settings, 'codex'))
          useQuota.getState().applyCodexEvent(ev.accountId, ev.data);
        // Google (agy usage --json): la lectura ya normalizada por el backend.
        else if (ev.agent === 'google') {
          useQuota.getState().publishGoogle(ev.data);
          if (ev.data && typeof ev.data === 'object') {
            set((st) => ({ settings: { ...st.settings, 'quota.google': ev.data } }));
          }
        }
        return;
      }
      case 'artifactVisibility': {
        const cid = ev.conversationId;
        const message = state.messages[cid]?.find((m) => m.id === ev.messageId);
        const run = state.runs[cid];
        const ids = new Set([...(message?.items ?? []), ...(run?.messageId === ev.messageId ? run.items : [])]
          .filter((item) => item.id === ev.itemId).flatMap((item) => (item.artifacts ?? []).map((ref) => ref.id)));
        invalidateToolImages((owner) => owner.conversationId === cid && owner.messageId === ev.messageId && (owner.itemId === ev.itemId || ids.has(owner.id)));
        const strip = (items: TimelineItem[]) => items.map((item) => item.id === ev.itemId ? { ...item, artifacts: [] } : item);
        set((st) => ({ messages: { ...st.messages, [cid]: (st.messages[cid] ?? []).map((m) => m.id === ev.messageId ? { ...m, items: strip(m.items ?? []) } : m) },
          runs: st.runs[cid]?.messageId === ev.messageId ? { ...st.runs, [cid]: { ...st.runs[cid], items: strip(st.runs[cid].items) } } : st.runs }));
        return;
      }
      case 'contextNote': {
        const next: Record<string, Message[]> = {};
        for (const [cid, list] of Object.entries(state.messages)) {
          if (list.some((m) => m.id === ev.messageId))
            next[cid] = list.map((m) => (m.id === ev.messageId ? { ...m, contextNote: ev.note } : m));
        }
        set({ messages: { ...state.messages, ...next } });
        return;
      }
      case 'finished': {
        const run = state.runs[ev.conversationId];
        if (!run || run.runId !== ev.runId) return;
        // El agente pudo cambiar archivos del worktree: se relee su estado de Git una sola vez.
        const worktreeId = state.conversations.find((c) => c.id === ev.conversationId)?.worktreeId;
        if (worktreeId) void get().refreshWorktreeStatus(worktreeId);
        notifyFinished(state, ev.conversationId, ev.status, ev.runId, run.agent);
        useActivityCenter.getState().record({
          conversationId: ev.conversationId, messageId: run.messageId, agent: run.agent,
          model: run.resolvedModel ?? run.model, status: ev.status, endedAt: Date.now(),
        });
        const runs = { ...state.runs };
        delete runs[ev.conversationId];
        const list = state.messages[ev.conversationId] ?? [];
        const msg = reconcileFinishedMessage(run, ev.message, mergeRunUsage);
        const errMsg = msg?.error ?? '';
        const isQuotaErr = /quota|rate.?limit|usage.?limit|429|limit exceeded|l[ií]mite de uso/i.test(errMsg);
        // El consumo cambia al terminar o abortar un turno: refresco con debounce; un error de cuota, inmediato.
        if (isQuotaErr) void forceQuotaRefresh(run.agent);
        else scheduleTurnRefresh(run.agent);
        set({
          runs,
          activityFinish: state.activeConversationId !== ev.conversationId ? state.activityFinish
            : ev.status === 'done' || ev.status === 'failed'
              ? { conversationId: ev.conversationId, runId: run.runId, agent: run.agent, status: ev.status, endedAt: Date.now() }
              : undefined,
          messages: msg
            ? { ...state.messages, [ev.conversationId]: list.map((m) => (m.id === msg.id ? msg : m)) }
            : state.messages,
          conversations: state.conversations.map((c) =>
            c.id === ev.conversationId ? { ...c, updatedAt: Date.now() } : c,
          ),
        });
        return;
      }
      default:
        return;
    }
  },
}));

/** La conversación está a la vista del usuario: no hace falta ningún aviso. */
function isViewing(state: State, conversationId: string): boolean {
  return isConversationInView(state, conversationId, () => (typeof document !== 'undefined' ? document.hasFocus() : false));
}

/**
 * Aviso del sistema (Windows) para una ejecución o autorización fuera de la vista. El backend
 * compone el texto (sin prompts ni respuestas), respeta el ajuste y no repite la misma clave.
 */
function notifyNativeOutOfView(state: State, notice: NativeNotice) {
  if (state.settings['notify.native'] === false) return;
  const conv = state.conversations.find((c) => c.id === notice.conversationId);
  if (!conv) return;
  void api.notifyNative({ ...notice, locale: getLocale() }).catch(() => undefined);
}

/**
 * Avisos al terminar una tarea (Ajustes → Notificaciones): un aviso dentro de la aplicación si la
 * conversación no está a la vista, un aviso del sistema si el ajuste está activo y una petición de
 * atención en la barra de tareas de Windows si la ventana está en segundo plano. Nunca se avisa de
 * una ejecución detenida por el usuario.
 */
function notifyFinished(state: State, conversationId: string, status: string, runId: string, agent: AgentId) {
  const kind = finishedKind(status);
  if (!kind) return;
  const conv = state.conversations.find((c) => c.id === conversationId);
  const visible = isViewing(state, conversationId);
  if (state.settings['notify.taskToast'] !== false && conv && !visible) {
    const failed = kind === 'failed';
    state.toast(failed ? tr('«{title}» terminó con un error.', { title: displayTitle(conv.title) }) : tr('«{title}» ha terminado.', { title: displayTitle(conv.title) }), failed ? 'error' : 'info');
  }
  if (state.settings['notify.taskAttention'] !== false && typeof document !== 'undefined' && !document.hasFocus()) {
    void import('@tauri-apps/api/window')
      .then(({ getCurrentWindow, UserAttentionType }) => getCurrentWindow().requestUserAttention(UserAttentionType.Informational))
      .catch(() => undefined);
  }
  if (!visible) notifyNativeOutOfView(state, { kind, key: runNoticeKey(runId, kind), conversationId, agent });
  chimeInBackground(state, kind, runNoticeKey(runId, kind));
}

/** Tono breve opcional (1.0.26) si la ventana de Duovra no tiene el foco; una vez por evento. */
function chimeInBackground(state: State, kind: ChimeKind, key: string) {
  const focused = typeof document === 'undefined' || document.hasFocus();
  if (shouldChime(state.settings, focused, key)) playChime(kind);
}

/**
 * Preferencias efectivas del compositor para una conversación (agente, modelo y esfuerzo).
 *
 * AUD-004: cada conversación recuerda una combinación independiente por agente
 * (`conv.agentPrefs`), así que alternar Claude ↔ Codex recupera la última elección de cada uno,
 * también tras reiniciar. Orden de preferencia para el modelo: lo último usado con ese agente en
 * la conversación → el predeterminado del usuario para ese agente → el recomendado del catálogo.
 * Una elección guardada puede dejar de estar disponible. Conservamos el valor para que el
 * compositor pueda indicar el problema y el usuario decida si quiere sustituirlo.
 */
export function resolvePrefs(conv: Conversation, s: Pick<State, 'settings' | 'catalogs'>, agentOverride?: AgentId): ComposerPrefs {
  const agent: AgentId = agentOverride ?? conv.lastAgent ?? (s.settings['defaults.agent'] as AgentId) ?? 'codex';
  const models = catalogModels(s.catalogs[agent]);
  const saved = conv.agentPrefs?.[agent] ?? (agent === conv.lastAgent && conv.lastModel ? { model: conv.lastModel, effort: conv.lastEffort } : null);
  if (saved?.model) return { agent, model: saved.model, effort: saved.effort };
  const wanted = (s.settings[`defaults.model.${agent}`] as string | undefined) || '';
  const found = models.find((m) => m.id === wanted);
  const info = found ?? models.find((m) => m.isDefault) ?? models[0];
  if (!info) return { agent, model: '', effort: null };
  const wantedEffort = (s.settings[`defaults.effort.${agent}`] as string | undefined) ?? null;
  const remembered = rememberedEffort(s.settings, agent, info);
  const effort = remembered !== undefined ? remembered : wantedEffort && info.efforts.includes(wantedEffort) ? wantedEffort : info.defaultEffort ?? null;
  return { agent, model: info.id, effort };
}


/** Sustituye por id y conserva el orden de creación. */
function mergeInteractions(current: Interaction[], incoming: Interaction[]): Interaction[] {
  const byId = new Map(current.map((i) => [i.id, i]));
  for (const i of incoming) byId.set(i.id, i);
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}

/** Modo de trabajo guardado para un agente de la conversación: Construir si no hay ninguno. */
export function workModeFor(conv: Conversation | undefined, agent: AgentId): WorkMode {
  return conv?.workModes?.[agent] === 'plan' ? 'plan' : 'build';
}

/**
 * Mensaje que acompaña una decisión sobre un plan, con la selección y los permisos propios del agente
 * elegido en esta conversación (los permisos nunca se trasladan de un agente a otro).
 */
function planRequest(conv: Conversation, agent: AgentId, text: string, workMode: WorkMode): SendRequest | null {
  const state = useStore.getState();
  const current = state.prefs[conv.id];
  const prefs = current?.agent === agent ? current : resolvePrefs(conv, state, agent);
  if (!canDispatch(prefs, state.catalogs[agent])) {
    ensureCatalog(agent);
    state.toast(tr('Elige un modelo de {agent} antes de continuar.', { agent: PROVIDERS[agent].name }), 'error');
    return null;
  }
  if (!text.trim()) {
    state.toast(tr('Escribe qué cambios quieres en el plan.'), 'error');
    return null;
  }
  return {
    conversationId: conv.id, agent, model: prefs.model, effort: prefs.effort, text, attachments: [],
    speed: speedFor(prefs, state.catalogs[agent], state.settings), permissions: permissionsFor(conv, agent, state.settings), workMode,
  };
}

// Referencia al manejador original para que `events.ts` use `handleRunEventBatch` (1 commit/frame)
// en ejecución normal, respetando cualquier espía de `handleRunEvent` inyectado en tests.
export const DEFAULT_RUN_EVENT_HANDLER = useStore.getState().handleRunEvent;

// Cambiar de contexto invalida también las respuestas y miniaturas efímeras pendientes.
useStore.subscribe((state, previous) => {
  if (state.activeConversationId !== previous.activeConversationId || state.activeProjectId !== previous.activeProjectId || state.activeWorktreeId !== previous.activeWorktreeId) {
    invalidateToolImages((owner) => owner.conversationId === previous.activeConversationId);
  }
  if (state.conversations !== previous.conversations) {
    const remaining = new Set(state.conversations.map((conversation) => conversation.id));
    invalidateToolImages((owner) => !remaining.has(owner.conversationId));
  }
});
