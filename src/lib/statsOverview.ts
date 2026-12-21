/**
 * Estadísticas a pantalla completa (1.0.20): tipos del comando `stats_overview` y cálculos de
 * presentación. El backend filtra y agrupa (SQLite v2, solo lectura); aquí se aplica la tarifa API
 * de `pricing.ts`. Desde 1.0.21 el importe principal es siempre el coste real con caché aplicado
 * (`sin caché − ahorro por caché`); la eficiencia de la caché queda como dato secundario.
 */
import type { AgentId } from './types';
import { rateFor } from './pricing';
import { isProviderId } from './providers';
import { delta } from './statsFormat';

export type StatsRange = 'today' | '7d' | '30d' | 'all';
export type StatsProvider = 'all' | AgentId;
export type StatsScope = 'chat' | 'bots' | 'all';

export interface StatsFilter {
  range: StatsRange;
  provider: StatsProvider;
  projectId: string | null;
}

export const DEFAULT_FILTER: StatsFilter = { range: '7d', provider: 'all', projectId: null };

export interface BotStatsKpis {
  turns: number;
  completed: number;
  failed: number;
  stopped: number;
  finished: number;
  durationMs: number;
  durationCount: number;
  avgSeconds: number | null;
  reliability: number | null;
  activeBots: number;
  tasks: number;
  tasksCompleted: number;
  tasksFailed: number;
  tasksStopped: number;
  messages: number;
  artifacts: number;
}

export interface BotStatRow {
  botId: string;
  name: string;
  avatar: import('./bots/buddy').Avatar | null;
  turns: number;
  completed: number;
  failed: number;
  stopped: number;
  durationMs: number;
  avgSeconds: number | null;
  artifacts: number;
  lastUsedAt: number | null;
}

export interface TeamRunActivityStats {
  total: number;
  completed: number;
  stopped: number;
  failed: number;
  running: number;
}

export interface BotsStatsActivity {
  activeRooms: number;
  roomMessages: number;
  teamRuns?: TeamRunActivityStats;
  /** Alias heredado del backend por compatibilidad con instantáneas y pruebas previas. */
  workflows?: TeamRunActivityStats;
  delegations: { total: number; completed: number; failed: number; cancelled: number; pending: number };
  routines: { enabled: number; runs: number };
}

const EMPTY_TEAM_RUNS: TeamRunActivityStats = { total: 0, completed: 0, stopped: 0, failed: 0, running: 0 };

/** Lectura compatible de encargos de equipo (`teamRuns`, con respaldo en `workflows`). */
export function teamRunsOf(activity: BotsStatsActivity): TeamRunActivityStats {
  return activity.teamRuns ?? activity.workflows ?? EMPTY_TEAM_RUNS;
}

export interface BotsStatsOverview {
  range: { since: number; until: number; previousSince: number | null; previousUntil: number | null };
  kpis: BotStatsKpis;
  previousKpis: BotStatsKpis | null;
  models: ModelRow[];
  previousModels: ModelRow[] | null;
  daily: (TokenRow & { day: number })[];
  bots: BotStatRow[];
  hasTokenMetrics: boolean;
  activity: BotsStatsActivity;
}

/** Tokens por tipo y turnos con dato, tal como los devuelve el backend. */
export interface TokenRow {
  agent: AgentId;
  model: string;
  turns: number;
  fresh: number; freshCount: number;
  cacheRead: number; cacheWrite: number;
  output: number; outputCount: number;
  partial: number; legacy: number;
}

export interface ModelRow extends TokenRow {
  completed: number;
  finished: number;
  durationMs: number;
  durationCount: number;
  successRate: number | null;
  avgSeconds: number | null;
}

export interface Kpis {
  turns: number;
  completed: number;
  finished: number;
  failed: number;
  quota: number;
  sessions: number;
  turnsPerSession: number | null;
  reliability: number | null;
  top: { agent: AgentId; model: string; turns: number } | null;
}

export interface StatsOverview {
  range: { since: number; until: number; previousSince: number | null; previousUntil: number | null };
  kpis: Kpis;
  previousKpis: Kpis | null;
  models: ModelRow[];
  previousModels: ModelRow[] | null;
  daily: (TokenRow & { day: number })[];
  projects: { projectId: string; project: string; path: string; turns: number; sessions: number }[];
  projectModels: (TokenRow & { projectId: string })[];
  tools: { category: ToolCategory; count: number }[];
}

export type ToolCategory = 'terminal' | 'edit' | 'read' | 'search' | 'web' | 'plan' | 'subagent' | 'orchestrator' | 'other';

export interface Value {
  /** Valor equivalente a tarifa API facturando toda la entrada como fresca (sin caché). */
  noCache: number;
  /** Valor con las tarifas de caché. */
  withCache: number;
  /** Ahorro estimado por caché (`noCache − withCache`, nunca negativo). */
  saved: number;
  /** Turnos con tarifa y desglose conocidos. */
  priced: number;
}

const zero = (): Value => ({ noCache: 0, withCache: 0, saved: 0, priced: 0 });

/** Valor equivalente de un conjunto de filas. Las filas sin tarifa o sin desglose no se estiman. */
export function valueOf(rows: readonly TokenRow[]): Value {
  const out = zero();
  for (const row of rows) {
    if (!isProviderId(row.agent)) continue;
    const rate = rateFor(row.agent, row.model);
    if (!rate || (row.freshCount === 0 && row.outputCount === 0)) continue;
    const input = row.fresh + row.cacheRead + row.cacheWrite;
    out.noCache += (input * rate.input + row.output * rate.output) / 1_000_000;
    out.withCache += (row.fresh * rate.input + row.cacheRead * rate.cachedInput + row.cacheWrite * rate.cacheWrite + row.output * rate.output) / 1_000_000;
    out.priced += row.turns;
  }
  out.saved = Math.max(0, out.noCache - out.withCache);
  return out;
}

/** Porcentaje del valor sin caché que ahorró la caché (0–100), o `null` sin valor tarifado. */
export function cacheEfficiency(v: Value): number | null {
  return v.noCache > 0 ? (v.saved / v.noCache) * 100 : null;
}

export interface KpiCard {
  id: 'value' | 'turns' | 'reliability' | 'cache';
  value: number | null;
  previous: number | null;
  delta: number | null;
}

/**
 * Las cuatro tarjetas superiores con su variación respecto al periodo anterior: coste real con
 * caché, turnos completados, fiabilidad y eficiencia de la caché.
 */
export function kpiCards(o: StatsOverview): KpiCard[] {
  const now = valueOf(o.models);
  const before = o.previousModels ? valueOf(o.previousModels) : null;
  const card = (id: KpiCard['id'], value: number | null, previous: number | null): KpiCard =>
    ({ id, value, previous, delta: o.previousKpis ? delta(value, previous) : null });
  return [
    card('value', now.withCache, before?.withCache ?? null),
    card('turns', o.kpis.completed, o.previousKpis?.completed ?? null),
    card('reliability', o.kpis.reliability, o.previousKpis?.reliability ?? null),
    card('cache', cacheEfficiency(now), before ? cacheEfficiency(before) : null),
  ];
}

export interface DayPoint {
  day: number;
  /** Coste real con caché por proveedor. */
  values: Record<AgentId, number>;
  /** Valor sin caché por proveedor (base para la eficiencia de la caché del tooltip). */
  noCache: Record<AgentId, number>;
  turns: Record<AgentId, number>;
}

/**
 * Serie diaria continua (días sin actividad a cero) con el coste real con caché por proveedor.
 * El historial completo se limita a sus últimos 90 días para que la gráfica siga siendo legible.
 */
export function dailySeries(o: StatsOverview, offsetMs: number, maxDays = 90): DayPoint[] {
  const DAY = 86_400_000;
  const dayOf = (t: number) => Math.floor((t + offsetMs) / DAY) * DAY - offsetMs;
  const end = dayOf(o.range.until - 1);
  const firstData = o.daily.reduce<number | null>((min, d) => (min == null || d.day < min ? d.day : min), null);
  let start = o.range.since > 0 ? dayOf(o.range.since) : firstData ?? end;
  start = Math.max(start, end - (maxDays - 1) * DAY);
  const points: DayPoint[] = [];
  const index = new Map<number, DayPoint>();
  for (let t = start; t <= end; t += DAY) {
    const p: DayPoint = { day: t, values: { claude: 0, codex: 0, google: 0 }, noCache: { claude: 0, codex: 0, google: 0 }, turns: { claude: 0, codex: 0, google: 0 } };
    points.push(p);
    index.set(t, p);
  }
  for (const row of o.daily) {
    const p = index.get(row.day);
    if (!p || !isProviderId(row.agent)) continue;
    const v = valueOf([row]);
    p.values[row.agent] += v.withCache;
    p.noCache[row.agent] += v.noCache;
    p.turns[row.agent] += row.turns;
  }
  return points;
}

export interface ProjectStat { projectId: string; project: string; path: string; turns: number; sessions: number; value: number }

export function projectRanking(o: StatsOverview): ProjectStat[] {
  return o.projects.map((p) => ({ ...p, value: valueOf(o.projectModels.filter((m) => m.projectId === p.projectId)).withCache }))
    .sort((a, b) => b.turns - a.turns || b.value - a.value || a.project.localeCompare(b.project));
}

export type ModelSort = 'turns' | 'value' | 'success' | 'duration';

export interface ModelStatRow {
  agent: AgentId; model: string; turns: number;
  /** Coste real con caché (`null`: sin tarifa o sin desglose de tokens). */
  value: number | null;
  /** Ahorro por caché sobre el valor sin caché, 0–100. */
  cache: number | null;
  successRate: number | null; avgSeconds: number | null;
  /** Tarifa híbrida estimada (Orchestrator agregado), no un precio publicado. */
  estimated?: boolean;
}

export function modelRows(o: StatsOverview, sort: ModelSort, dir: 'asc' | 'desc'): ModelStatRow[] {
  const rows = o.models.map((m) => {
    const v = valueOf([m]);
    const priced = v.priced > 0;
    const estimated = priced && isProviderId(m.agent) && !!rateFor(m.agent, m.model)?.estimate;
    return { agent: m.agent, model: m.model, turns: m.turns, value: priced ? v.withCache : null, cache: priced ? cacheEfficiency(v) : null, successRate: m.successRate, avgSeconds: m.avgSeconds, ...(estimated ? { estimated } : {}) };
  });
  const key = (r: ModelStatRow) => sort === 'turns' ? r.turns : sort === 'value' ? r.value ?? -1 : sort === 'success' ? r.successRate ?? -1 : r.avgSeconds ?? -1;
  const sign = dir === 'asc' ? 1 : -1;
  return rows.sort((a, b) => sign * (key(a) - key(b)) || b.turns - a.turns || a.model.localeCompare(b.model));
}


export interface ProviderShare { agent: AgentId; value: number; noCache: number; turns: number; share: number }

/** Reparto del coste real con caché por proveedor (donut). `share` es 0–100 sobre el total con caché. */
export function providerSplit(o: StatsOverview): ProviderShare[] {
  const out = new Map<AgentId, ProviderShare>();
  for (const m of o.models) {
    if (!isProviderId(m.agent)) continue;
    const v = valueOf([m]);
    const cur = out.get(m.agent) ?? { agent: m.agent, value: 0, noCache: 0, turns: 0, share: 0 };
    cur.value += v.withCache;
    cur.noCache += v.noCache;
    cur.turns += m.turns;
    out.set(m.agent, cur);
  }
  const rows = [...out.values()];
  const total = rows.reduce((n, r) => n + r.value, 0);
  for (const r of rows) r.share = total > 0 ? (r.value / total) * 100 : 0;
  return rows.sort((a, b) => b.value - a.value || b.turns - a.turns);
}

function mergeModelRows(a: readonly ModelRow[], b: readonly ModelRow[]): ModelRow[] {
  const map = new Map<string, ModelRow>();
  for (const row of [...a, ...b]) {
    const key = `${row.agent}|${row.model}`;
    const cur = map.get(key);
    if (!cur) {
      map.set(key, { ...row });
    } else {
      cur.turns += row.turns;
      cur.completed += row.completed;
      cur.finished += row.finished;
      cur.durationMs += row.durationMs;
      cur.durationCount += row.durationCount;
      cur.fresh += row.fresh;
      cur.freshCount += row.freshCount;
      cur.cacheRead += row.cacheRead;
      cur.cacheWrite += row.cacheWrite;
      cur.output += row.output;
      cur.outputCount += row.outputCount;
      cur.partial += row.partial;
      cur.legacy += row.legacy;
    }
  }
  return [...map.values()]
    .map((r) => ({
      ...r,
      successRate: r.finished > 0 ? (r.completed * 100) / r.finished : null,
      avgSeconds: r.durationCount > 0 ? r.durationMs / r.durationCount / 1000 : null,
    }))
    .sort((x, y) => y.turns - x.turns || x.agent.localeCompare(y.agent) || x.model.localeCompare(y.model));
}

function mergeDailyRows(
  a: readonly (TokenRow & { day: number })[],
  b: readonly (TokenRow & { day: number })[],
): (TokenRow & { day: number })[] {
  const map = new Map<string, TokenRow & { day: number }>();
  for (const row of [...a, ...b]) {
    const key = `${row.day}|${row.agent}|${row.model}`;
    const cur = map.get(key);
    if (!cur) {
      map.set(key, { ...row });
    } else {
      cur.turns += row.turns;
      cur.fresh += row.fresh;
      cur.freshCount += row.freshCount;
      cur.cacheRead += row.cacheRead;
      cur.cacheWrite += row.cacheWrite;
      cur.output += row.output;
      cur.outputCount += row.outputCount;
      cur.partial += row.partial;
      cur.legacy += row.legacy;
    }
  }
  return [...map.values()].sort((x, y) => x.day - y.day);
}

/** Convierte `BotsStatsOverview` en el contrato base para reutilizar gráficas (DailyChart, Donut, ModelTable). */
export function botsAsOverview(bots: BotsStatsOverview): StatsOverview {
  const top = bots.models[0] ? { agent: bots.models[0].agent, model: bots.models[0].model, turns: bots.models[0].turns } : null;
  return {
    range: bots.range,
    kpis: {
      turns: bots.kpis.turns,
      completed: bots.kpis.completed,
      finished: bots.kpis.finished,
      failed: bots.kpis.failed,
      quota: 0,
      sessions: bots.kpis.activeBots,
      turnsPerSession: bots.kpis.activeBots > 0 ? bots.kpis.turns / bots.kpis.activeBots : null,
      reliability: bots.kpis.reliability,
      top,
    },
    previousKpis: bots.previousKpis
      ? {
          turns: bots.previousKpis.turns,
          completed: bots.previousKpis.completed,
          finished: bots.previousKpis.finished,
          failed: bots.previousKpis.failed,
          quota: 0,
          sessions: bots.previousKpis.activeBots,
          turnsPerSession: bots.previousKpis.activeBots > 0 ? bots.previousKpis.turns / bots.previousKpis.activeBots : null,
          reliability: bots.previousKpis.reliability,
          top: null,
        }
      : null,
    models: bots.models,
    previousModels: bots.previousModels,
    daily: bots.daily,
    projects: [],
    projectModels: [],
    tools: [],
  };
}

/** Combina Chat + Bots para la vista «Todo», manteniendo Chat intacto. */
export function combineStatsOverviews(chat: StatsOverview, bots: BotsStatsOverview): StatsOverview {
  const models = mergeModelRows(chat.models, bots.models);
  const previousModels = chat.previousModels || bots.previousModels
    ? mergeModelRows(chat.previousModels ?? [], bots.previousModels ?? [])
    : null;
  const turns = chat.kpis.turns + bots.kpis.turns;
  const completed = chat.kpis.completed + bots.kpis.completed;
  const finished = chat.kpis.finished + bots.kpis.finished;
  const failed = chat.kpis.failed + bots.kpis.failed;
  const sessions = chat.kpis.sessions + bots.kpis.activeBots;
  const prevTurns = (chat.previousKpis?.turns ?? 0) + (bots.previousKpis?.turns ?? 0);
  const prevCompleted = (chat.previousKpis?.completed ?? 0) + (bots.previousKpis?.completed ?? 0);
  const prevFinished = (chat.previousKpis?.finished ?? 0) + (bots.previousKpis?.finished ?? 0);
  const prevFailed = (chat.previousKpis?.failed ?? 0) + (bots.previousKpis?.failed ?? 0);
  const prevSessions = (chat.previousKpis?.sessions ?? 0) + (bots.previousKpis?.activeBots ?? 0);
  const hasPrev = Boolean(chat.previousKpis || bots.previousKpis);
  return {
    range: chat.range,
    kpis: {
      turns,
      completed,
      finished,
      failed,
      quota: chat.kpis.quota,
      sessions,
      turnsPerSession: sessions > 0 ? turns / sessions : null,
      reliability: finished > 0 ? (completed * 100) / finished : null,
      top: models[0] ? { agent: models[0].agent, model: models[0].model, turns: models[0].turns } : null,
    },
    previousKpis: hasPrev
      ? {
          turns: prevTurns,
          completed: prevCompleted,
          finished: prevFinished,
          failed: prevFailed,
          quota: chat.previousKpis?.quota ?? 0,
          sessions: prevSessions,
          turnsPerSession: prevSessions > 0 ? prevTurns / prevSessions : null,
          reliability: prevFinished > 0 ? (prevCompleted * 100) / prevFinished : null,
          top: null,
        }
      : null,
    models,
    previousModels,
    daily: mergeDailyRows(chat.daily, bots.daily),
    projects: chat.projects,
    projectModels: chat.projectModels,
    tools: chat.tools,
  };
}
