/**
 * Duo Mode (1.0.13): tipos, resolución de modelos y textos compartidos por el compositor, la
 * conversación, Activity Center y Ajustes.
 *
 * La fuente de verdad es el backend (máquina de estados en SQLite). Esta capa solo interpreta lo que
 * llega y prepara la configuración de una ejecución nueva a partir de los catálogos reales.
 */
import { tr } from '../i18n';
import type { ModelInfo, Settings } from './types';
import type { Permissions } from './permissions';

export type DuoModality = 'quick' | 'verified' | 'autonomous';
export type DuoRole = 'architect' | 'builder' | 'reviewer';
export type DuoPhaseKind = 'plan' | 'build' | 'review' | 'fix';
export type DuoState =
  | 'created' | 'planning' | 'awaitingApproval' | 'preparingHandoff' | 'building' | 'validating' | 'reviewing' | 'fixing'
  | 'awaitingIntervention' | 'paused' | 'cancelling' | 'cancelled' | 'completed' | 'completedWithNotes' | 'incomplete' | 'failed';

export const DUO_MODALITIES: DuoModality[] = ['quick', 'verified', 'autonomous'];
export const DUO_TERMINAL: DuoState[] = ['cancelled', 'completed', 'completedWithNotes', 'incomplete', 'failed'];
export const DUO_RUNNING: DuoState[] = ['planning', 'building', 'reviewing', 'fixing'];

export interface RoleConfig { agent?: 'claude' | 'codex'; model: string; effort: string | null }
interface RolePreference extends RoleConfig {
  fallback?: RoleConfig | null;
  providers?: Partial<Record<'claude' | 'codex', { model: string; effort: string | null; fallback: RoleConfig | null }>>;
}

export function roleFallback(role: DuoRole, settings: Settings): RoleConfig | null {
  const raw = settings[DUO_KEYS[role]] as RolePreference | undefined;
  return raw && 'fallback' in raw ? raw.fallback ?? null : ((settings[DUO_KEYS.fallback] ?? {}) as Partial<Record<DuoRole, RoleConfig>>)[role] ?? null;
}

export function editRolePreference(role: DuoRole, settings: Settings, patch: Partial<RoleConfig> & { fallback?: RoleConfig | null }): RolePreference {
  const agent = roleAgent(role, settings);
  const raw = (settings[DUO_KEYS[role]] ?? { model: '', effort: null }) as RolePreference;
  return { ...raw, agent, fallback: roleFallback(role, settings), ...patch };
}

/** Migra al escribir: una preferencia durable conserva las elecciones de ambos proveedores. */
export function switchRoleProvider(role: DuoRole, settings: Settings): RolePreference {
  const raw = editRolePreference(role, settings, {});
  const agent = raw.agent!, next = agent === 'claude' ? 'codex' : 'claude';
  const providers = { ...raw.providers, [agent]: { model: raw.model, effort: raw.effort, fallback: raw.fallback ?? null } };
  return { agent: next, providers, ...(providers[next] ?? { model: '', effort: null, fallback: null }) };
}

export interface DuoConfig {
  architect: RoleConfig;
  builder: RoleConfig;
  reviewer: RoleConfig;
  approval: 'manual' | 'auto';
  maxCycles: number;
  /** 1.0.14: `null` = sin duración máxima (predeterminado). */
  maxMinutes: number | null;
  maxRetries: number;
  tokenBudget: number | null;
  builderPermissions?: Permissions;
  claudePermissions?: Permissions;
}

export interface DuoPhase {
  id: string;
  duoId: string;
  seq: number;
  kind: DuoPhaseKind;
  cycle: number;
  attempt: number;
  agent: 'claude' | 'codex';
  model: string;
  effort: string | null;
  status: 'starting' | 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';
  runId: string | null;
  userMessageId: string | null;
  messageId: string | null;
  contract: unknown;
  problems: { path: string; message: string }[] | null;
  warnings: string[] | null;
  evidence: DuoEvidence | null;
  instructions: unknown[] | null;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

export interface DuoEvidence {
  before?: string | null;
  after?: string | null;
  readOnlyViolation?: boolean;
  changes?: { git: boolean; changed?: { code: string; path: string }[]; stat?: string; truncated?: boolean; hidden?: string[] };
  commands?: { command: string; exitCode: number | null; status: string }[];
  tests?: { command: string; declared: string; level: EvidenceLevel; exitCode: number | null }[];
  files?: { path: string; declared: string | null; level: EvidenceLevel }[];
  reportValid?: boolean;
  preExistingChanges?: number;
}

export type EvidenceLevel = 'declared' | 'observed' | 'verified' | 'contradicted' | 'pending';

export interface DuoInstruction { id: string; text: string; at: number; deliveredTo: string | null }

export interface DuoPlan {
  contract: string;
  objective: string;
  scope?: { in?: string[]; out?: string[] };
  functionalRequirements?: { id: string; text: string }[];
  technicalRequirements?: { id: string; text: string }[];
  constraints?: string[];
  architectureDecisions?: { decision: string; rationale?: string }[];
  relevantFiles?: { path: string; reason?: string }[];
  phases: { id: string; title: string; tasks: { id: string; title: string; detail?: string; dependsOn?: string[]; files?: string[] }[] }[];
  acceptanceCriteria: { id: string; text: string }[];
  tests?: { id: string; description: string; command?: string }[];
  risks?: { text: string; mitigation?: string }[];
  edgeCases?: string[];
  forbiddenOperations?: string[];
  pendingDecisions?: { question: string; blocking?: boolean; options?: string[] }[];
  completionConditions?: string[];
}

export interface DuoFinding {
  id: string;
  severity: 'blocking' | 'major' | 'minor' | 'suggestion' | 'disagreement';
  file?: string | null;
  line?: number | null;
  description: string;
  impact?: string;
  evidence?: string;
  fix?: string;
}

export interface DuoReview {
  contract: string;
  verdict: 'approved' | 'approved_with_notes' | 'changes_required' | 'blocked' | 'incomplete';
  scopeReviewed?: string[];
  requirements?: { id: string; status: 'met' | 'unmet' | 'partial' | 'unverified'; evidence?: string }[];
  findings?: DuoFinding[];
  testsAssessment?: string;
  notReviewed?: string[];
}

export interface DuoSummary {
  outcome: DuoState;
  objective: string;
  modality: DuoModality;
  phases: { kind: DuoPhaseKind; agent: string; model: string; status: string; cycle: number; durationMs: number | null }[];
  changes: DuoEvidence['files'] | null;
  tests: DuoEvidence['tests'] | null;
  requirements: { id: string; status: string; evidence?: string }[];
  detected: number;
  fixed: number;
  pending: { id: string; severity: string; description: string; file?: string | null; line?: number | null }[];
  cycles: number;
  durationMs: number;
  usage: { phase: DuoPhaseKind; agent: string; model: string; cycle: number; inputTokens?: number | null; outputTokens?: number | null; cachedInputTokens?: number | null }[];
  verification: 'reviewed' | 'reviewedWithNotes' | 'reviewedWithIssues' | 'observed' | 'declared' | 'unverified';
  /** 1.0.14: recuento de requisitos y estado del objetivo (ausentes en ejecuciones de 1.0.13). */
  goals?: { met: number; partial: number; unmet: number; unverified: number };
  goal?: DuoGoal;
  minor?: number;
}

const CONTRACT_FENCE = /```duo-(?:plan|report|review)[^\n]*\n[\s\S]*?(?:\n```|$)/g;

/** Texto de una fase para leer en la conversación: sin los bloques de contrato (los resume la tarjeta). */
export function duoProse(text: string): string {
  return text.replace(CONTRACT_FENCE, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Primera frase o línea con contenido, acotada: resumen de una fase contraída. */
export function duoExcerpt(text: string, max = 220): string {
  const prose = duoProse(text).replace(/^#+\s*/gm, '').replace(/[*_`>]/g, '');
  const first = prose.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
  return first.length > max ? first.slice(0, max - 1).trimEnd() + '…' : first;
}

export type DuoGoal = 'met' | 'partial' | 'blocked' | 'pending';

/** Estado del objetivo de un resumen; para ejecuciones antiguas se deduce de sus requisitos. */
export function goalOf(s: DuoSummary): DuoGoal {
  if (s.goal) return s.goal;
  const st = s.requirements.map((r) => r.status);
  if (s.outcome === 'cancelled' || s.outcome === 'failed') return 'blocked';
  if (st.some((x) => x === 'partial' || x === 'unmet')) return 'partial';
  if (!st.length || st.some((x) => x !== 'met')) return 'pending';
  return 'met';
}

export function goalLabel(g: DuoGoal): string {
  switch (g) {
    case 'met': return tr('Objetivo cumplido');
    case 'partial': return tr('Objetivo parcialmente cumplido');
    case 'blocked': return tr('Objetivo bloqueado');
    case 'pending': return tr('Objetivo pendiente de verificar');
  }
}

/** Requisitos por estado, en el orden en que se muestran. */
export function goalCounts(s: DuoSummary) {
  if (s.goals) return s.goals;
  const c = { met: 0, partial: 0, unmet: 0, unverified: 0 };
  for (const r of s.requirements) {
    if (r.status === 'met') c.met++;
    else if (r.status === 'partial') c.partial++;
    else if (r.status === 'unmet') c.unmet++;
    else c.unverified++;
  }
  return c;
}

/** Hay algo que continuar: requisitos sin cumplir del todo o hallazgos (también menores). */
export function canContinue(s: DuoSummary | null | undefined, state: DuoState): boolean {
  if (!s || (state !== 'incomplete' && state !== 'completedWithNotes')) return false;
  const c = goalCounts(s);
  return c.partial + c.unmet + c.unverified > 0 || s.pending.length > 0 || (s.minor ?? 0) > 0 || state === 'incomplete';
}

export interface DuoRun {
  id: string;
  conversationId: string;
  projectId: string;
  worktreeId: string | null;
  root: string;
  modality: DuoModality;
  state: DuoState;
  config: DuoConfig & { claudeAccount?: string | null; codexAccount?: string | null };
  request: string;
  anchorMessageId: string | null;
  plan: DuoPlan | null;
  planVersion: number;
  planWarnings: string[] | null;
  approval: { required: boolean; reasons: string[]; blocking: string[]; sensitive: string[]; decision: { by: 'user' | 'auto'; at: number; planVersion: number; changes?: string } | null } | null;
  instructions: DuoInstruction[];
  cycles: number;
  retries: number;
  currentPhase: string | null;
  resume: string | null;
  detail: string | null;
  pauseRequested: boolean;
  limitReached: 'duration' | 'cycles' | 'tokens' | null;
  baseline: unknown;
  summary: DuoSummary | null;
  revision: number;
  createdAt: number;
  updatedAt: number;
  deadline: number | null;
  finishedAt: number | null;
}

export interface DuoView { run: DuoRun; phases: DuoPhase[] }

export type DuoAction =
  | { kind: 'approve' } | { kind: 'requestChanges'; feedback: string } | { kind: 'instruct'; text: string }
  | { kind: 'cancel' } | { kind: 'pause' } | { kind: 'resume'; confirmEffects?: boolean } | { kind: 'finish' } | { kind: 'rerunReview' }
  | { kind: 'continue'; instruction?: string };

export const isTerminal = (s: DuoState) => DUO_TERMINAL.includes(s);
export const isRunning = (s: DuoState) => DUO_RUNNING.includes(s);
export const hasReviewer = (run: Pick<DuoRun, 'modality' | 'config'>) => run.modality !== 'quick' && !!run.config.reviewer.model.trim()
  && ['claude', 'codex'].includes(run.config.reviewer.agent ?? 'claude');

// ---------- Ajustes ----------

export const DUO_EXPERIMENTAL_KEY = 'experimental.duo' as const;

export function isDuoExperimentalEnabled(settings: Settings): boolean {
  return settings[DUO_EXPERIMENTAL_KEY] === true;
}

export const DUO_KEYS = {
  experimental: DUO_EXPERIMENTAL_KEY,
  modality: 'duo.modality',
  approval: 'duo.approval',
  maxCycles: 'duo.maxCycles',
  maxMinutes: 'duo.maxMinutes',
  maxRetries: 'duo.maxRetries',
  tokenBudget: 'duo.tokenBudget',
  architect: 'duo.architect',
  builder: 'duo.builder',
  reviewer: 'duo.reviewer',
  fallback: 'duo.fallback',
} as const;

export const DUO_DEFAULTS = { modality: 'verified' as DuoModality, approval: 'manual' as const, maxCycles: 3, maxMinutes: null as number | null, maxRetries: 1 };

export function duoModality(settings: Settings): DuoModality {
  const v = settings[DUO_KEYS.modality];
  return DUO_MODALITIES.includes(v as DuoModality) ? (v as DuoModality) : DUO_DEFAULTS.modality;
}

function num(v: unknown, fallback: number, min: number, max: number) {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : fallback;
}

export function duoLimits(settings: Settings) {
  const budget = settings[DUO_KEYS.tokenBudget];
  return {
    approval: settings[DUO_KEYS.approval] === 'auto' ? 'auto' as const : 'manual' as const,
    maxCycles: num(settings[DUO_KEYS.maxCycles], DUO_DEFAULTS.maxCycles, 0, 10),
    // Sin límite salvo que el usuario elija uno en las opciones avanzadas (1.0.14).
    maxMinutes: typeof settings[DUO_KEYS.maxMinutes] === 'number' ? num(settings[DUO_KEYS.maxMinutes], 60, 5, 480) : null,
    maxRetries: num(settings[DUO_KEYS.maxRetries], DUO_DEFAULTS.maxRetries, 0, 3),
    tokenBudget: typeof budget === 'number' && budget >= 10_000 ? Math.round(budget) : null,
  };
}

// ---------- Modelos preferidos ----------

/** Preferencia de cada papel: Claude Opus para pensar y revisar, Codex Sol para construir. */
const PREFERRED: Record<DuoRole, { agent: 'claude' | 'codex'; family: string; effort: string | null }> = {
  architect: { agent: 'claude', family: 'opus', effort: 'high' },
  builder: { agent: 'codex', family: 'sol', effort: null },
  reviewer: { agent: 'claude', family: 'opus', effort: 'high' },
};

export function roleAgent(role: DuoRole, settings: Settings): 'claude' | 'codex' {
  const config = settings[DUO_KEYS[role]] as RoleConfig | undefined;
  return config?.agent === 'claude' || config?.agent === 'codex' ? config.agent : ROLE_AGENT[role];
}

export const ROLE_AGENT: Record<DuoRole, 'claude' | 'codex'> = { architect: 'claude', builder: 'codex', reviewer: 'claude' };

/** El nombre de familia aparece como palabra en el identificador o la etiqueta del catálogo. */
function isFamily(m: ModelInfo, family: string): boolean {
  const words = `${m.id} ${m.label}`.toLowerCase().split(/[^a-z0-9]+/);
  return words.includes(family);
}

/**
 * Modelo preferido según el catálogo real de la cuenta. No fija versiones: elige el alias exacto
 * (`opus`) si existe; si no, el predeterminado del catálogo cuando es de la familia; si no, el
 * primero de la familia en el orden del proveedor (los catálogos listan primero los recientes).
 */
export function preferredModel(role: DuoRole, models: ModelInfo[]): ModelInfo | null {
  const { family } = PREFERRED[role];
  const exact = models.find((m) => m.id.toLowerCase() === family);
  if (exact) return exact;
  const def = models.find((m) => m.isDefault && isFamily(m, family));
  if (def) return def;
  return models.find((m) => isFamily(m, family)) ?? null;
}

export function preferredEffort(role: DuoRole, model: ModelInfo | null | undefined): string | null {
  if (!model || !model.efforts.length) return null;
  const wanted = PREFERRED[role].effort;
  if (wanted && model.efforts.includes(wanted)) return wanted;
  if (model.defaultEffort && model.efforts.includes(model.defaultEffort)) return model.defaultEffort;
  return null;
}

export const FAMILY_LABEL: Record<DuoRole, string> = { architect: 'Claude Opus', builder: 'Sol', reviewer: 'Claude Opus' };

export type RoleResolution =
  | { status: 'ok'; model: ModelInfo; effort: string | null; source: 'setting' | 'preferred' | 'fallback'; note?: string }
  | { status: 'unavailable'; reason: string; alternatives: ModelInfo[] }
  | { status: 'loading' };

function readRole(settings: Settings, key: string): RoleConfig | null {
  const v = settings[key] as Partial<RoleConfig> | undefined;
  return v && typeof v.model === 'string' && v.model ? { model: v.model, effort: typeof v.effort === 'string' ? v.effort : null } : null;
}

/**
 * Configuración efectiva de un papel. Nunca sustituye en silencio: si el modelo elegido o el preferido
 * no está en el catálogo, solo se usa el modelo alternativo que el usuario autorizó en Ajustes, y se
 * indica; sin él, el papel queda «no disponible» con su motivo y alternativas compatibles.
 */
export function resolveRole(role: DuoRole, models: ModelInfo[] | null, settings: Settings): RoleResolution {
  if (!models) return { status: 'loading' };
  const agent = roleAgent(role, settings);
  const raw = settings[DUO_KEYS[role]] as RoleConfig | undefined;
  if (agent !== ROLE_AGENT[role] && !raw?.model) return { status: 'unavailable', reason: tr('Elige un modelo para esta fase.'), alternatives: models.slice(0, 6) };
  const chosen = readRole(settings, DUO_KEYS[role]);
  const fallback = roleFallback(role, settings);
  const fit = (cfg: RoleConfig, m: ModelInfo) => (cfg.effort && m.efforts.includes(cfg.effort) ? cfg.effort : preferredEffort(role, m));
  if (chosen) {
    const m = models.find((x) => x.id === chosen.model);
    if (m && (!chosen.effort || m.efforts.includes(chosen.effort))) return { status: 'ok', model: m, effort: fit(chosen, m), source: 'setting' };
    if (m) return { status: 'unavailable', reason: tr('El esfuerzo «{effort}» ya no está disponible para «{model}».', { effort: chosen.effort, model: chosen.model }), alternatives: models.slice(0, 6) };
  } else {
    const m = preferredModel(role, models);
    if (m) return { status: 'ok', model: m, effort: preferredEffort(role, m), source: 'preferred' };
  }
  const wanted = chosen?.model ?? FAMILY_LABEL[role];
  if (fallback?.model) {
    const m = models.find((x) => x.id === fallback.model);
    if (m && (!fallback.effort || m.efforts.includes(fallback.effort))) return { status: 'ok', model: m, effort: fit(fallback, m), source: 'fallback', note: tr('«{wanted}» no está disponible en esta cuenta: se usa el modelo alternativo que autorizaste.', { wanted }) };
  }
  return {
    status: 'unavailable',
    reason: tr('«{wanted}» no figura en el catálogo de esta cuenta.', { wanted }),
    alternatives: models.slice(0, 6),
  };
}

/** Nombre corto de un modelo para la cadena del compositor («Opus → Sol → Opus»). */
export function shortModel(m: ModelInfo | null | undefined): string {
  if (!m) return '—';
  const label = (m.label || m.id).replace(/^(claude|gpt)[-\s]*/i, '');
  for (const family of ['opus', 'sonnet', 'haiku', 'fable', 'sol', 'luna', 'terra', 'astra']) {
    if (label.toLowerCase().split(/[^a-z0-9]+/).includes(family)) return family[0].toUpperCase() + family.slice(1);
  }
  return label.length > 14 ? `${label.slice(0, 13)}…` : label;
}

/** 1.0.14: nombres en lenguaje llano (los identificadores internos no cambian). */
export function modalityLabel(m: DuoModality): string {
  return m === 'quick' ? tr('Rápido') : m === 'verified' ? tr('Con revisión') : tr('Automático');
}

export function modalityHint(m: DuoModality): string {
  return m === 'quick'
    ? tr('Claude planifica y Codex lo construye. Sin revisión.')
    : m === 'verified'
      ? tr('Claude planifica, Codex construye y Claude revisa el resultado. Si hay que corregir, decides tú.')
      : tr('Como «Con revisión», pero Codex corrige solo lo que encuentre Claude hasta cumplir el objetivo.');
}

export function stateLabel(s: DuoState): string {
  switch (s) {
    case 'created': return tr('Preparando');
    case 'planning': return tr('Planificando');
    case 'awaitingApproval': return tr('Esperando aprobación');
    case 'preparingHandoff': return tr('Preparando la transferencia');
    case 'building': return tr('Construyendo');
    case 'validating': return tr('Validando');
    case 'reviewing': return tr('Revisando');
    case 'fixing': return tr('Corrigiendo');
    case 'awaitingIntervention': return tr('Necesita tu decisión');
    case 'paused': return tr('En pausa');
    case 'cancelling': return tr('Cancelando…');
    case 'cancelled': return tr('Cancelado');
    case 'completed': return tr('Completado');
    case 'completedWithNotes': return tr('Completado con observaciones');
    case 'incomplete': return tr('Incompleto');
    case 'failed': return tr('Fallido');
  }
}

export function stateTone(s: DuoState): 'active' | 'wait' | 'ok' | 'warn' | 'error' | 'muted' {
  if (isRunning(s) || s === 'created' || s === 'preparingHandoff' || s === 'validating' || s === 'cancelling') return 'active';
  if (s === 'awaitingApproval' || s === 'awaitingIntervention' || s === 'paused') return 'wait';
  if (s === 'completed') return 'ok';
  if (s === 'completedWithNotes' || s === 'incomplete') return 'warn';
  if (s === 'failed') return 'error';
  return 'muted';
}

export function phaseLabel(kind: DuoPhaseKind, cycle = 0): string {
  switch (kind) {
    case 'plan': return tr('Planificación');
    case 'build': return tr('Construcción');
    // «Revisión {n}» ya existe con el sentido de versión: aquí es la fase de revisión número n.
    case 'review': return cycle > 0 ? `${tr('Revisión')} ${cycle + 1}` : tr('Revisión');
    case 'fix': return tr('Corrección {n}', { n: cycle });
  }
}

export function roleLabel(kind: DuoPhaseKind): string {
  return kind === 'plan' ? tr('Arquitecto') : kind === 'review' ? tr('Revisor') : tr('Constructor');
}

export function verificationLabel(v: DuoSummary['verification']): string {
  switch (v) {
    case 'reviewed': return tr('Revisado dentro del alcance documentado');
    case 'reviewedWithNotes': return tr('Revisado con observaciones');
    case 'reviewedWithIssues': return tr('Revisado: quedan problemas');
    case 'observed': return tr('Cambios observados por Duovra, sin revisión independiente');
    case 'declared': return tr('Solo declarado por el agente');
    case 'unverified': return tr('Sin verificar');
  }
}

/** Presentación conservadora: terminar una fase no acredita el objetivo ni una revisión posterior. */
export function duoVerification(view: DuoView): { label: string; tone: 'muted' | 'warn' | 'ok' } {
  const { run, phases } = view;
  const s = run.summary;
  if (run.state === 'incomplete' || (s && (goalOf(s) === 'partial' || goalOf(s) === 'blocked'))) {
    return { label: tr('Objetivo incompleto'), tone: 'warn' };
  }
  const lastBuild = phases.findLastIndex((p) => p.kind === 'build' || p.kind === 'fix');
  const review = phases.slice(lastBuild + 1).findLast((p) => p.kind === 'review');
  if (!review) {
    return { label: run.modality === 'quick' ? tr('Sin revisión independiente') : tr('Revisión pendiente'), tone: 'muted' };
  }
  if (review.status === 'failed' || review.status === 'cancelled' || review.status === 'interrupted') {
    return { label: tr('Revisión incompleta'), tone: 'warn' };
  }
  if (review.status !== 'done') return { label: tr('Revisión en curso'), tone: 'muted' };
  if (!review.contract || !s) return { label: tr('Revisión sin verificar'), tone: 'muted' };
  const contract = review.contract as Partial<DuoReview>;
  if (goalOf(s) === 'met' && ['reviewed', 'reviewedWithNotes'].includes(s.verification)
    && !contract.notReviewed?.length && !s.requirements.some((r) => r.status !== 'met')) {
    return { label: tr('Objetivo verificado'), tone: 'ok' };
  }
  return { label: tr('Revisión parcial'), tone: 'warn' };
}

export function duoReviewStatus(view: DuoView): { label: string; tone: 'muted' | 'warn' | 'ok' } {
  const { run, phases } = view;
  const s = run.summary;
  const lastBuild = phases.findLastIndex((p) => p.kind === 'build' || p.kind === 'fix');
  const review = phases.slice(lastBuild + 1).findLast((p) => p.kind === 'review');
  if (!review) {
    return { label: run.modality === 'quick' ? tr('Sin revisión independiente') : tr('Revisión pendiente'), tone: 'muted' };
  }
  if (review.status === 'failed' || review.status === 'cancelled' || review.status === 'interrupted') {
    return { label: tr('Revisión incompleta'), tone: 'warn' };
  }
  if (review.status !== 'done') return { label: tr('Revisión en curso'), tone: 'muted' };
  if (!review.contract || !s) return { label: tr('Revisión sin verificar'), tone: 'muted' };
  const contract = review.contract as Partial<DuoReview>;
  if (contract.verdict === 'approved_with_notes') return { label: tr('Revisión aprobada con observaciones no bloqueantes'), tone: 'warn' };
  if (contract.verdict === 'approved') return { label: tr('Revisión aprobada'), tone: 'ok' };
  return { label: tr('Revisión: quedan problemas'), tone: 'warn' };
}

export function levelLabel(l: EvidenceLevel): string {
  switch (l) {
    case 'verified': return tr('Verificado');
    case 'observed': return tr('Observado por Duovra');
    case 'declared': return tr('Declarado por el agente');
    case 'contradicted': return tr('Contradicho por lo observado');
    case 'pending': return tr('Pendiente de comprobación');
  }
}

/** Resultado que declaró el constructor para una prueba (no implica que se haya verificado). */
export function testResultLabel(result: string): string {
  switch (result) {
    case 'passed': return tr('superada');
    case 'failed': return tr('fallida');
    case 'skipped': return tr('omitida');
    case 'not_run': return tr('no ejecutada');
    default: return result;
  }
}

export function severityLabel(s: DuoFinding['severity']): string {
  switch (s) {
    case 'blocking': return tr('Bloqueante');
    case 'major': return tr('Relevante');
    case 'minor': return tr('Menor');
    case 'suggestion': return tr('Sugerencia');
    case 'disagreement': return tr('Desacuerdo de criterio');
  }
}

/** Etapas que muestra la pista de progreso (sin porcentajes inventados). */
export function stages(view: DuoView): { key: string; kind: DuoPhaseKind; label: string; status: 'pending' | 'active' | 'done' | 'failed' | 'notRun'; phase?: DuoPhase }[] {
  const { run, phases } = view;
  const latest = (kind: DuoPhaseKind) => [...phases].reverse().find((p) => p.kind === kind);
  const status = (p?: DuoPhase): 'pending' | 'active' | 'done' | 'failed' | 'notRun' =>
    !p ? isTerminal(run.state) ? 'notRun' : 'pending' : p.status === 'done' ? 'done' : p.status === 'running' || p.status === 'starting' ? 'active' : 'failed';
  const out: ReturnType<typeof stages> = [];
  out.push({ key: 'plan', kind: 'plan', label: phaseLabel('plan'), status: status(latest('plan')), phase: latest('plan') });
  const builds = phases.filter((p) => p.kind === 'build');
  out.push({ key: 'build', kind: 'build', label: phaseLabel('build'), status: status(builds.at(-1)), phase: builds.at(-1) });
  if (run.modality !== 'quick' || latest('review') || latest('fix')) {
    out.push({ key: 'review', kind: 'review', label: phaseLabel('review'), status: status(latest('review')), phase: latest('review') });
    const fix = latest('fix');
    if (fix) {
      out.push({ key: 'fix', kind: 'fix', label: phaseLabel('fix', fix.cycle), status: status(fix), phase: fix });
    }
  }
  // Una fase de revisión posterior a una corrección cuenta como activa en su etapa.
  return out;
}

/** Fase Duo de un mensaje del historial (por su nota de contexto o el mensaje de usuario anterior). */
export function phaseOfNote(note: unknown): { duoId: string; phaseId: string; kind: DuoPhaseKind; display: string } | null {
  const duo = (note as { duo?: { duoId?: string; phaseId?: string; kind?: string; display?: string } } | null)?.duo;
  if (!duo?.duoId || !duo.phaseId || !duo.kind) return null;
  return { duoId: duo.duoId, phaseId: duo.phaseId, kind: duo.kind as DuoPhaseKind, display: duo.display ?? '' };
}
