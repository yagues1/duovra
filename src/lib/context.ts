/**
 * Context Engine 2.0 (1.0.11, fase 2): tipos y reglas puras del frontend.
 *
 * - La memoria compartida vive en SQLite (backend). Aquí solo hay tipos, etiquetas y validación.
 * - Las propuestas de un agente (resumen o reorganización) son **datos**: se buscan en un bloque
 *   ```duovra-memory``` de su respuesta, se validan y el usuario decide qué conservar. Ningún texto
 *   generado por un modelo se interpreta como una orden para Duovra.
 * - Nada de este módulo invoca al proveedor.
 */
import type { AgentId } from './types';
import { tr } from '../i18n';

export type MemoryCategory = 'instruction' | 'goal' | 'decision' | 'constraint' | 'status' | 'task' | 'file' | 'result' | 'issue' | 'note';
export type TransferMode = 'auto' | 'economy' | 'full' | 'custom' | 'off';
export type MemoryPurpose = 'memorySummary' | 'memoryCompact';

export const CATEGORIES: MemoryCategory[] = ['instruction', 'goal', 'decision', 'constraint', 'status', 'task', 'file', 'result', 'issue', 'note'];
export const MODES: TransferMode[] = ['auto', 'economy', 'full', 'custom', 'off'];
export const MAX_MEMORY_CHARS = 4000;
const MAX_PROPOSED = 40;

/** Prioridad reservada al objetivo de la conversación (1.0.11, fase 5). */
export const GOAL_PRIORITY = 2;

export function isConversationGoal(m: Pick<Memory, 'category' | 'priority' | 'author'>): boolean {
  return m.category === 'goal' && m.priority >= GOAL_PRIORITY && m.author === 'user';
}

/** Objetivo activo de una conversación (uno como máximo). */
export function activeGoal(list: Memory[] | undefined): Memory | null {
  return list?.filter((m) => isConversationGoal(m) && !m.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
}

export interface Memory {
  id: string;
  conversationId: string;
  scope: string;
  category: MemoryCategory;
  content: string;
  /** 0 normal, 1 fijado, 2 objetivo de la conversación (fase 5). */
  priority: number;
  author: 'user' | 'agent';
  origin: 'manual' | 'message' | 'summary';
  sourceAgent: AgentId | null;
  sourceModel: string | null;
  sourceMessages: string[];
  anchorSeq: number;
  revision: number;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryDraft {
  id?: string;
  content: string;
  category: MemoryCategory;
  priority: number;
  origin?: 'manual' | 'message';
  sourceMessages?: string[];
  /** Autoría que tendrá (la decide el backend según el mensaje de origen). */
  author?: 'user' | 'agent';
}

export interface ContextPrefs {
  mode: TransferMode;
  memories: string[];
  messages: string[];
}

export interface ContextWarning {
  id: 'contextNearlyFull' | 'priorityUnselected' | 'priorityOverBudget' | 'memoriesOmitted' | 'messagesOmitted'
    | 'attachmentsMissing' | 'attachmentsOutside' | 'attachmentsSensitive' | 'transferOff' | string;
  count?: number;
  chars?: number;
  budget?: number;
}

export interface Compaction {
  state: 'requested' | 'accepted' | 'started' | 'running' | 'completed' | 'failed' | 'unknown';
  at?: number;
  error?: string | null;
  trigger?: string;
  preTokens?: number | null;
  postTokens?: number | null;
}

export interface ContextStatus {
  conversationId: string;
  agent: AgentId;
  native: {
    hasSession: boolean;
    otherAccount: boolean;
    model: string | null;
    contextTokens: number | null;
    contextWindow: number | null;
    percent: number | null;
    source: 'provider' | 'compaction' | 'none';
    /** 1.0.30: la ocupación es una cota inferior (Google con varias llamadas y sin uso por paso). */
    estimate?: 'lowerBound' | null;
    updatedAt: number | null;
    compaction: Compaction | null;
    uncertain: boolean;
  };
  activeCompaction: { agent: AgentId; state: Compaction['state']; generation?: string } | null;
  shared: {
    prefs: ContextPrefs;
    /** La conversación eligió su propio modo (si no, sigue el ajuste global). */
    override: boolean;
    memories: number;
    pinned: number;
    instructions: number;
    byCategory: Partial<Record<MemoryCategory, number>>;
    next: import('./types').ContextNote;
    block: string | null;
  };
}

export interface ProposedMemory {
  content: string;
  category: MemoryCategory;
  priority: number;
}

export interface Proposal {
  items: ProposedMemory[];
  /** Recuerdos existentes que la propuesta sustituye (solo reorganización). */
  replaces: string[];
}

export function prefsOf(value: Partial<ContextPrefs> | null | undefined): ContextPrefs {
  const mode = MODES.includes(value?.mode as TransferMode) ? (value!.mode as TransferMode) : 'auto';
  return {
    mode,
    memories: Array.isArray(value?.memories) ? value!.memories.filter((x) => typeof x === 'string') : [],
    messages: Array.isArray(value?.messages) ? value!.messages.filter((x) => typeof x === 'string') : [],
  };
}

export const isInstruction = (m: Pick<Memory, 'author' | 'category'>) => m.author === 'user' && (m.category === 'instruction' || m.category === 'constraint');

export function categoryLabel(c: MemoryCategory): string {
  return ({
    instruction: tr('Instrucción'), goal: tr('Objetivo'), decision: tr('Decisión'), constraint: tr('Restricción'),
    status: tr('Estado del trabajo'), task: tr('Tarea pendiente'), file: tr('Archivo o componente'), result: tr('Resultado'),
    issue: tr('Problema pendiente'), note: tr('Nota'),
  } as Record<MemoryCategory, string>)[c];
}

export function modeLabel(m: TransferMode): string {
  return ({ auto: tr('Automático'), economy: tr('Económico'), full: tr('Completo'), custom: tr('Personalizado'), off: tr('Desactivado') } as Record<TransferMode, string>)[m];
}

export function modeHint(m: TransferMode): string {
  return ({
    auto: tr('Recuerdos e instrucciones pendientes y los mensajes que el agente no conoce, con un presupuesto adaptable.'),
    economy: tr('Presupuesto reducido: objetivos, restricciones y decisiones.'),
    full: tr('Más historial dentro de los límites conocidos; avisa si algo queda fuera.'),
    custom: tr('Selección manual de versiones anteriores. Se conserva, pero ya no se ofrece.'),
    off: tr('No se transfiere memoria ni historial de Duovra. El agente puede desconocer el trabajo del otro.'),
  } as Record<TransferMode, string>)[m];
}


/** Arco del indicador circular. Sin porcentaje fiable no hay arco (estado neutral). */
export function ringArc(percent: number | null, radius: number): { dash: string; tone: 'ok' | 'warn' | 'danger' } | null {
  if (percent == null || !Number.isFinite(percent)) return null;
  const p = Math.min(100, Math.max(0, percent));
  const circumference = 2 * Math.PI * radius;
  const filled = (p / 100) * circumference;
  return { dash: `${filled.toFixed(2)} ${(circumference - filled).toFixed(2)}`, tone: p >= 90 ? 'danger' : p >= 70 ? 'warn' : 'ok' };
}

/** 1.0.26: a partir de esta ocupación (%) se ofrece compactar desde el propio compositor. */
export const CONTEXT_WARN_PERCENT = 80;
/** 1.0.30: segundo umbral (mismo que el tono «danger» del anillo). */
export const CONTEXT_DANGER_PERCENT = 90;

/** La ocupación conocida alcanza el umbral de aviso preventivo. Sin dato fiable, nunca avisa. */
export function contextNearlyFull(percent: number | null | undefined): boolean {
  return percent != null && Number.isFinite(percent) && percent >= CONTEXT_WARN_PERCENT;
}

export type ContextLevel = 'ok' | 'warn' | 'danger';

/** Nivel de ocupación para los avisos. Sin porcentaje fiable no hay nivel (nunca se avisa por suposición). */
export function contextLevel(percent: number | null | undefined): ContextLevel | null {
  if (percent == null || !Number.isFinite(percent)) return null;
  return percent >= CONTEXT_DANGER_PERCENT ? 'danger' : percent >= CONTEXT_WARN_PERCENT ? 'warn' : 'ok';
}

const LEVEL_RANK: Record<ContextLevel, number> = { ok: 0, warn: 1, danger: 2 };

/**
 * Aviso de umbral (1.0.30): solo cuando la ocupación **sube** a un nivel que todavía no se avisó en
 * esta conversación y agente. Una bajada (tras compactar) rearma el aviso; sin dato, nada cambia.
 * Devuelve el nivel que hay que avisar (o `null`) y el que queda registrado.
 */
export function contextAlertTransition(previous: ContextLevel | undefined, percent: number | null | undefined): { notify: ContextLevel | null; level: ContextLevel | undefined } {
  const level = contextLevel(percent);
  if (!level) return { notify: null, level: previous };
  const before = previous ? LEVEL_RANK[previous] : 0;
  return { notify: LEVEL_RANK[level] > before && level !== 'ok' ? level : null, level };
}

// ---------- Propuestas de memoria ----------

const FENCE = /```(duovra-memory|json)?[ \t]*\r?\n([\s\S]*?)```/g;

/**
 * Extrae la propuesta del último bloque válido de la respuesta. Devuelve `null` si no hay ninguno.
 * Solo acepta categorías conocidas, textos no vacíos y recortados al máximo, y sustituciones que
 * apuntan a recuerdos activos que se enviaron para reorganizar.
 */
export function parseProposal(text: string, replaceable: ReadonlySet<string> = new Set()): Proposal | null {
  let found: Proposal | null = null;
  for (const match of text.matchAll(FENCE)) {
    let data: unknown;
    try {
      data = JSON.parse(match[2]);
    } catch {
      continue;
    }
    const memories = (data as { memories?: unknown })?.memories;
    if (!Array.isArray(memories)) continue;
    const items: ProposedMemory[] = [];
    for (const raw of memories.slice(0, MAX_PROPOSED)) {
      const content = typeof raw?.content === 'string' ? raw.content.trim().slice(0, MAX_MEMORY_CHARS) : '';
      if (!content) continue;
      // Lo que propone un agente nunca es una instrucción del usuario.
      let category: MemoryCategory = CATEGORIES.includes(raw?.category) ? raw.category : 'note';
      if (category === 'instruction') category = 'constraint';
      items.push({ content, category, priority: raw?.priority === 1 ? 1 : 0 });
    }
    const replacesRaw = (data as { replaces?: unknown }).replaces;
    const replaces = Array.isArray(replacesRaw)
      ? [...new Set(replacesRaw.filter((id): id is string => typeof id === 'string' && replaceable.has(id)))]
      : [];
    found = { items, replaces };
  }
  return found;
}

const FORMAT = [
  '```duovra-memory',
  '{"memories":[{"category":"goal","content":"…","priority":0}]}',
  '```',
].join('\n');

const RULES = [
  'Categories: goal, decision, constraint, status, task, file, result, issue, note.',
  'At most 20 items. Each item must be self-contained and under 400 characters.',
  'Use priority 1 only for critical constraints or decisions; otherwise 0.',
  'Only include facts stated or verified in this conversation; mark anything uncertain as uncertain.',
  'Never include secrets, tokens, passwords or credentials.',
].join('\n');

/**
 * Texto del encargo de memoria. Es una solicitud explícita del usuario, en solo lectura; el resultado
 * es una propuesta que Duovra muestra para revisar.
 */
export function memoryRequestText(purpose: MemoryPurpose, current: Memory[]): string {
  const head = purpose === 'memorySummary'
    ? tr('Duovra · Propuesta de memoria compartida (solo lectura)')
    : tr('Duovra · Reorganización de la memoria compartida (solo lectura)');
  const common = 'Read-only task: do not run commands, edit files or use tools. Your reply is a proposal that the user will review; it is not applied automatically.';
  if (purpose === 'memorySummary') {
    return [
      head, '',
      common,
      'Summarize this conversation into structured shared memory that another coding agent could rely on: goals, decisions, constraints, work status, pending tasks, relevant files and components, known results and open problems.',
      'Reply with one short sentence and then exactly one fenced block in this format:', '', FORMAT, '', RULES,
    ].join('\n');
  }
  const list = current.filter((m) => !m.archived && !isInstruction(m))
    .map((m) => `- [${m.id}] (${m.category}${m.priority ? ', pinned' : ''}) ${m.content.replace(/\s+/g, ' ').slice(0, 600)}`);
  return [
    head, '',
    common,
    'Reorganize the shared memory below: merge duplicates, drop obsolete items and keep everything that still matters. User instructions are not listed and stay unchanged.',
    '', 'Current shared memory:', ...list, '',
    'Reply with one short sentence and then exactly one fenced block. Add "replaces" with the ids of the current items that your new items supersede:', '',
    '```duovra-memory',
    '{"memories":[{"category":"decision","content":"…","priority":0}],"replaces":["<id>"]}',
    '```', '', RULES,
  ].join('\n');
}

/**
 * Extrae `(major, minor)` tras una familia Claude (`opus`, `sonnet`, `haiku`, `fable`),
 * admitiendo `-`, `.`, `_` o espacio como separador (p. ej. `claude-haiku-5-5`, `haiku-5.5`, `haiku 5.5`).
 */
function claudeFamilyVersion(model: string, family: 'opus' | 'sonnet' | 'haiku' | 'fable'): [number, number] | null {
  const re = new RegExp(`(?:^|[^a-z0-9])${family}[-._ ](\\d{1,2})(?![0-9])(?:[-._ ](\\d{1,2})(?![0-9]))?`, 'i');
  const match = re.exec(model);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = match[2] !== undefined ? Number(match[2]) : 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return null;
  return [major, minor];
}

/**
 * Tabla estática de respaldo de ventana de contexto por modelo (1.0.31).
 * Prioriza siempre el valor dinámico del CLI cuando exista (`resolveContextWindow`):
 * - Claude Haiku 5.5 (`claude-haiku-5-5`, `haiku-5.5`, `haiku 5.5`, alias `haiku`) -> `1_000_000`.
 * - Versiones anteriores de Haiku (3 / 3.5 / 4.5) -> `200_000`.
 * - Claude Opus / Sonnet ≥ 4.6 (y alias `opus`, `sonnet`, `opusplan`) -> `1_000_000`.
 * - Claude Fable, todas las versiones (y alias `fable`) -> `1_000_000`.
 * - Gemini (`gemini-*`) y sufijos explícitos `[1m]` -> `1_000_000`.
 */
export function modelContextWindow(model: string | null | undefined): number | null {
  if (!model) return null;
  const m = model.trim().toLowerCase();
  if (!m) return null;
  if (m.includes('[1m]')) return 1_000_000;
  if (m.startsWith('gemini-')) return 1_000_000;
  if (m === 'sonnet' || m === 'opus' || m === 'opusplan' || m === 'haiku' || m === 'fable') return 1_000_000;
  if (claudeFamilyVersion(m, 'fable')) return 1_000_000;
  const haiku = claudeFamilyVersion(m, 'haiku');
  if (haiku) {
    return haiku[0] > 5 || (haiku[0] === 5 && haiku[1] >= 5) ? 1_000_000 : 200_000;
  }
  for (const family of ['opus', 'sonnet'] as const) {
    const ver = claudeFamilyVersion(m, family);
    if (ver) {
      return ver[0] > 4 || (ver[0] === 4 && ver[1] >= 6) ? 1_000_000 : 200_000;
    }
  }
  if (m.startsWith('claude-') || m.includes('haiku') || m.includes('sonnet') || m.includes('opus')) {
    return 200_000;
  }
  return null;
}

export interface ContextWindowUsage {
  contextTokens?: number | null;
  contextWindow?: number | null;
  maxContextTokens?: number | null;
  modelUsage?: Record<string, { contextWindow?: number | null; maxContextTokens?: number | null }> | null;
  contextEstimate?: 'lowerBound' | null;
}

const positiveFinite = (n: unknown): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;

/** Extrae el límite de ventana reportado dinámicamente por la CLI (`contextWindow`, `maxContextTokens` o `modelUsage`). */
export function dynamicContextWindow(
  usage: ContextWindowUsage | null | undefined,
  runModel?: string | null,
): number | null {
  if (!usage) return null;
  const direct = positiveFinite(usage.contextWindow) ?? positiveFinite(usage.maxContextTokens);
  if (direct != null) return direct;
  const modelUsage = usage.modelUsage;
  if (!modelUsage || typeof modelUsage !== 'object') return null;
  const entries = Object.entries(modelUsage);
  if (runModel) {
    const exact = modelUsage[runModel];
    const exactWin = positiveFinite(exact?.contextWindow) ?? positiveFinite(exact?.maxContextTokens);
    if (exactWin != null) return exactWin;
    for (const [key, entry] of entries) {
      if (sameModel(key, runModel)) {
        const matched = positiveFinite(entry?.contextWindow) ?? positiveFinite(entry?.maxContextTokens);
        if (matched != null) return matched;
      }
    }
  }
  if (entries.length === 1) {
    const [, only] = entries[0];
    return positiveFinite(only?.contextWindow) ?? positiveFinite(only?.maxContextTokens);
  }
  return null;
}

/** Resuelve la ventana de contexto priorizando el dato dinámico del CLI sobre el respaldo estático por modelo. */
export function resolveContextWindow(
  usage: ContextWindowUsage | null | undefined,
  runModel: string | null | undefined,
  known?: { contextWindow: number | null; model: string | null } | null,
): number | null {
  const dynamic = dynamicContextWindow(usage, runModel);
  if (dynamic != null) return dynamic;
  if (known?.contextWindow && known.contextWindow > 0 && known.model && runModel && sameModel(known.model, runModel)) {
    return known.contextWindow;
  }
  return modelContextWindow(runModel);
}

/** `total` = `fresh` (nueva) + `cacheRead`; `stored`, la parte de la nueva que además se guardó en caché. */
export interface InputBreakdown { total: number; fresh: number; stored: number; cacheRead: number }

/**
 * Entrada completa de un turno y de qué se compone (1.0.38): nueva y leída de caché. Lo que Anthropic cuenta en
 * `cache_creation_input_tokens` es entrada nueva que además guarda en caché, no caché leída (ver `statsOverview.ts`).
 */
export function inputBreakdown(
  usage: { inputTokens?: number | null; freshInputTokens?: number | null; cachedInputTokens?: number | null; cacheWriteInputTokens?: number | null } | null | undefined,
): InputBreakdown | null {
  if (!usage) return null;
  const nonNegative = (n: unknown): number | null =>
    typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
  const input = nonNegative(usage.inputTokens);
  const fresh = nonNegative(usage.freshInputTokens);
  const cacheRead = nonNegative(usage.cachedInputTokens) ?? 0;
  const cacheWrite = nonNegative(usage.cacheWriteInputTokens) ?? 0;
  if (input == null && fresh == null) return null;
  const cache = cacheRead + cacheWrite;
  // Registros antiguos: `inputTokens` podía excluir la caché. Si no la contiene, se suma.
  const total = input == null ? fresh! + cache : input >= cache ? input : input + cache;
  return { total, fresh: (fresh ?? total - cache) + cacheWrite, stored: cacheWrite, cacheRead };
}

/**
 * Ocupación del contexto durante un turno en curso (1.0.14 / 1.0.31).
 * - tokens: los de la última petición individual del turno (nunca la suma acumulada del turno).
 * - ventana: prioriza el valor dinámico de la CLI (`contextWindow` / `maxContextTokens` / `modelUsage`),
 *   luego la última conocida para el mismo modelo y por último la tabla estática de respaldo.
 * Sin tokens o sin ventana conocida devuelve `null`: el indicador no inventa porcentajes.
 */
export function liveContext(
  usage: ContextWindowUsage | null | undefined,
  runModel: string | null | undefined,
  known: { contextWindow: number | null; model: string | null } | null | undefined,
): { tokens: number; window: number; percent: number; estimate: 'lowerBound' | null } | null {
  const tokens = usage?.contextTokens;
  if (tokens == null || !Number.isFinite(tokens) || tokens <= 0) return null;
  const window = resolveContextWindow(usage, runModel, known);
  if (!window || window <= 0) return null;
  return { tokens, window, percent: Math.round((tokens / window) * 1000) / 10, estimate: usage?.contextEstimate ?? null };
}

/**
 * Mismo modelo aunque uno venga como alias resuelto (`claude-opus-5-5` frente a `claude-opus-5-5[1m]`)
 * o, en Google, con el esfuerzo en el identificador (`gemini-4-neon` frente a `gemini-4-neon-high`).
 */
export function sameModel(a: string, b: string): boolean {
  const norm = (m: string) => m.toLowerCase().replace(/\[.*\]$/, '').replace(/-(low|medium|high|xhigh|max)$/, '').trim();
  return norm(a) === norm(b);
}

// ---------- Compactación automática configurable (1.0.19) ----------

export const AUTO_COMPACT_ENABLED_KEY = 'context.autoCompact.enabled';
export const AUTO_COMPACT_THRESHOLD_KEY = 'context.autoCompact.thresholdTokens';
export const AUTO_COMPACT_MIN_TOKENS = 20_000;
export const AUTO_COMPACT_MAX_TOKENS = 1_000_000;
export const AUTO_COMPACT_DEFAULT_TOKENS = 120_000;
export const AUTO_COMPACT_PRESETS = [60_000, 100_000, 120_000, 150_000, 200_000, 400_000] as const;

export interface AutoCompactConfig {
  enabled: boolean;
  thresholdTokens: number;
}

/** Valida y acota el umbral de tokens para compactación automática dentro de límites seguros. */
export function normalizeAutoCompactThreshold(value: unknown): number {
  const n = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value.trim())
      : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return AUTO_COMPACT_DEFAULT_TOKENS;
  return Math.min(AUTO_COMPACT_MAX_TOKENS, Math.max(AUTO_COMPACT_MIN_TOKENS, Math.round(n)));
}

/** Lee la configuración global de compactación automática desde el mapa de preferencias `settings`. */
export function readAutoCompactConfig(settings: Record<string, unknown> | undefined): AutoCompactConfig {
  return {
    enabled: settings?.[AUTO_COMPACT_ENABLED_KEY] === true,
    thresholdTokens: normalizeAutoCompactThreshold(settings?.[AUTO_COMPACT_THRESHOLD_KEY]),
  };
}
