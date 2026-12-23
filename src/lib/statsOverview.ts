/**
 * Estadísticas a pantalla completa: tipos de `stats_overview` (Chat) y `bots_stats_overview` (Bots) y
 * cálculos de presentación. El backend filtra y agrupa (SQLite, solo lectura); aquí se aplica la tarifa
 * API de `pricing.ts` y se mide todo con la métrica elegida (coste, tokens o turnos).
 *
 * Tokens (1.0.38): la entrada se parte en dos, con el mismo sentido en los tres proveedores.
 * - «Nueva»: lo que el modelo procesó por primera vez. Es `fresh + cacheWrite`.
 * - «Caché leída»: lo que ya había procesado y volvió a leer (`cacheRead`).
 * Anthropic reparte la nueva en dos contadores: `cache_creation_input_tokens`, lo que además guarda en caché
 * (casi todo, con Claude Code), e `input_tokens`, los 2–4 tokens de cada petición que quedan detrás del último
 * punto de caché. Codex y Google no informan escrituras: su `fresh` ya es toda la nueva. El coste sigue usando
 * cada contador con su tarifa. «Total» suma la salida.
 */
import type { Avatar } from './bots/buddy';
import type { AgentId } from './types';
import { modelName } from './modelNames';
import { rateFor, tokenCost } from './pricing';
import { PROVIDER_IDS, isProviderId } from './providers';
import { align, bucketLabel, grainFor, localOffset, step, type Grain } from './stats';
import { delta, fmtNum, fmtTokensCompact, fmtUsd } from './statsFormat';
import { fmt } from '../i18n';

export type StatsRange = 'today' | '7d' | '30d' | 'all';
export type StatsProvider = 'all' | AgentId;
export type StatsScope = 'chat' | 'bots' | 'all';
export type StatsMetric = 'cost' | 'tokens' | 'turns';
/** `input` = `fresh` (entrada nueva) + `cache` (caché leída); `total` le suma `output`. */
export type TokenKind = 'total' | 'input' | 'fresh' | 'cache' | 'output';

export interface StatsFilter {
  range: StatsRange;
  provider: StatsProvider;
  projectId: string | null;
  /** `proveedor/modelo`, o `null` para todos. */
  model: string | null;
}

/** Qué mide la vista: la métrica y, si son tokens, cuáles. */
export interface StatsMeasure { metric: StatsMetric; tokens: TokenKind }

export const DEFAULT_FILTER: StatsFilter = { range: '7d', provider: 'all', projectId: null, model: null };
export const DEFAULT_MEASURE: StatsMeasure = { metric: 'cost', tokens: 'total' };

export interface StatsQuery {
  range: string; provider: string; projectId: string | null; model: string | null;
  now: number; offsetMs: number; since: number | null; previousSince: number | null;
}

/** Filtro para el backend. Los inicios se calculan por fecha local, no restando días de 24 horas. */
export function statsQuery(filter: StatsFilter, now: number): StatsQuery {
  const days = { today: 1, '7d': 7, '30d': 30, all: 0 }[filter.range];
  const d = new Date(now);
  const back = (n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - n).getTime();
  return {
    ...filter, now, offsetMs: localOffset(now),
    since: days ? back(days - 1) : null,
    previousSince: days ? back(2 * days - 1) : null,
  };
}

/* ── Contratos del backend ── */

export interface ModelRef { agent: AgentId; model: string }
export const modelKey = (m: ModelRef) => `${m.agent}/${m.model}`;

/** Tokens por tipo y turnos con dato, tal como los devuelve el backend: aquí `fresh` no incluye lo guardado en caché (`cacheWrite`). */
export interface TokenRow extends ModelRef {
  turns: number;
  fresh: number; freshCount: number;
  cacheRead: number; cacheWrite: number;
  /** Parte de `cacheWrite` que Claude Code guardó a 5 min. El resto, y los turnos que no lo detallan, a 1 h. */
  cacheWrite5m?: number;
  output: number; outputCount: number;
  partial: number; legacy: number;
}

/** Fila de la serie temporal: `at` es el inicio de un intervalo UTC de 15 minutos; `durationMs`, su tiempo de ejecución. */
export type TimedRow = TokenRow & { at: number; durationMs: number };

export interface ModelRow extends TokenRow {
  completed: number;
  finished: number;
  durationMs: number;
  durationCount: number;
  successRate: number | null;
  avgSeconds: number | null;
}

interface Range { since: number; until: number; previousSince: number | null; previousUntil: number | null }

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
  range: Range;
  kpis: Kpis;
  previousKpis: Kpis | null;
  models: ModelRow[];
  previousModels: ModelRow[] | null;
  availableModels: ModelRef[];
  daily: TimedRow[];
  projects: { projectId: string; project: string; path: string; turns: number; sessions: number }[];
  projectModels: (TokenRow & { projectId: string })[];
  tools: { category: ToolCategory; count: number }[];
}

export type ToolCategory = 'terminal' | 'edit' | 'read' | 'search' | 'web' | 'plan' | 'subagent' | 'orchestrator' | 'other';

/** Turnos, resultado, bloqueos de la guarda y tiempo sin esperas al usuario. */
interface BotActivity {
  turns: number;
  completed: number;
  failed: number;
  stopped: number;
  finished: number;
  denied: number;
  durationMs: number;
  durationCount: number;
  avgSeconds: number | null;
}

export interface BotStatsKpis extends BotActivity {
  leaderTurns: number;
  activeBots: number;
  activeRooms: number;
  tasks: number;
  artifacts: number;
  reliability: number | null;
}

interface BotGroup extends BotActivity { name: string; artifacts: number; lastUsedAt: number | null; successRate: number | null }
/** `botId: 'leader'` reúne los turnos del Líder de todas las salas. */
export interface BotStatRow extends BotGroup { botId: string; avatar: Avatar | null; tasks: number }
/** `roomId`: una sala, o `direct` (chats individuales), `draft` (creación de equipos) o `deleted` (salas eliminadas). */
export interface RoomStatRow extends BotGroup { roomId: string; bots: number; teamRuns: number }

export interface TeamRunStats {
  total: number;
  completed: number;
  paused: number;
  stopped: number;
  failed: number;
  running: number;
  /** Encargos que el Líder pasó a un miembro. */
  dispatches: number;
  /** Veces que el Líder volvió a encargar trabajo al mismo bot en un encargo. */
  returns: number;
}

export type WorkOrigin = 'team' | 'room' | 'chat' | 'delegation' | 'routine';

export interface BotsStatsOverview {
  range: Range;
  kpis: BotStatsKpis;
  previousKpis: BotStatsKpis | null;
  models: ModelRow[];
  previousModels: ModelRow[] | null;
  availableModels: ModelRef[];
  daily: TimedRow[];
  bots: BotStatRow[];
  botModels: (TokenRow & { botId: string })[];
  rooms: RoomStatRow[];
  roomModels: (TokenRow & { roomId: string })[];
  origins: { origin: WorkOrigin; tasks: number; turns: number; completed: number; failed: number; stopped: number }[];
  teamRuns: TeamRunStats;
  previousTeamRuns: TeamRunStats | null;
  mentions: { rooms: number; chats: number };
  delegations: { total: number; completed: number; failed: number; cancelled: number; pending: number };
}

/** ¿Hay algo que enseñar de Bots con estos filtros? */
export function hasBotActivity(b: BotsStatsOverview): boolean {
  return b.kpis.turns + b.teamRuns.total + b.delegations.total + b.mentions.rooms + b.mentions.chats > 0;
}

/* ── Medidas ── */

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

/** Turnos de la fila que registraron tokens. */
const measuredTurns = (row: TokenRow) => Math.min(row.turns, Math.max(row.freshCount, row.outputCount));

/** Valor equivalente de un conjunto de filas. Las filas sin tarifa o sin desglose no se estiman. */
export function valueOf(rows: readonly TokenRow[]): Value {
  const out: Value = { noCache: 0, withCache: 0, saved: 0, priced: 0 };
  for (const row of rows) {
    if (!isProviderId(row.agent)) continue;
    const rate = rateFor(row.agent, row.model);
    if (!rate || !measuredTurns(row)) continue;
    const input = row.fresh + row.cacheRead + row.cacheWrite;
    out.noCache += (input * rate.input + row.output * rate.output) / 1_000_000;
    out.withCache += tokenCost(rate, row);
    out.priced += measuredTurns(row);
  }
  out.saved = Math.max(0, out.noCache - out.withCache);
  return out;
}

/** Porcentaje del valor sin caché que ahorró la caché (0–100), o `null` sin valor tarifado. */
export function cacheEfficiency(v: Value): number | null {
  return v.noCache > 0 ? (v.saved / v.noCache) * 100 : null;
}

/** `stored`: parte de la entrada nueva que el proveedor guardó en caché (solo la informa Anthropic). */
export type Tokens = Record<TokenKind, number> & { stored: number; measured: number };

/** Tokens de un conjunto de filas. `measured` son los turnos con dato: 0 significa «sin registro», no «cero tokens». */
export function tokensOf(rows: readonly TokenRow[]): Tokens {
  const out: Tokens = { total: 0, input: 0, output: 0, cache: 0, fresh: 0, stored: 0, measured: 0 };
  for (const row of rows) {
    out.fresh += row.fresh + row.cacheWrite;
    out.stored += row.cacheWrite;
    out.cache += row.cacheRead;
    out.output += row.output;
    out.measured += measuredTurns(row);
  }
  out.input = out.fresh + out.cache;
  out.total = out.input + out.output;
  return out;
}

/** Qué parte de la entrada se leyó de la caché, 0–100; `null` sin entrada registrada. */
export const cacheShare = (t: Tokens): number | null => (t.input > 0 ? (t.cache / t.input) * 100 : null);

const sumBy = <T,>(rows: readonly T[], pick: (row: T) => number) => rows.reduce((n, row) => n + pick(row), 0);
export const turnsOf = (rows: readonly TokenRow[]) => sumBy(rows, (r) => r.turns);
export const durationOf = (rows: readonly { durationMs: number }[]) => sumBy(rows, (r) => r.durationMs);

/** Medida de un conjunto de filas, o `null` si ningún turno tiene el dato (nunca un cero inventado). */
export function measureOf(rows: readonly TokenRow[], by: StatsMeasure): number | null {
  if (by.metric === 'turns') return turnsOf(rows);
  if (by.metric === 'tokens') {
    const t = tokensOf(rows);
    return t.measured ? t[by.tokens] : null;
  }
  const v = valueOf(rows);
  return v.priced ? v.withCache : null;
}

export function fmtMeasure(n: number | null, by: StatsMeasure): string {
  return by.metric === 'cost' ? fmtUsd(n) : by.metric === 'tokens' ? fmtTokensCompact(n) : fmtNum(n, 0);
}

export interface Coverage {
  turns: number;
  /** Turnos que registraron tokens. */
  measured: number;
  /** Modelos con tokens registrados pero sin tarifa conocida: quedan fuera del coste. */
  unpriced: string[];
}

export function coverageOf(rows: readonly TokenRow[]): Coverage {
  const unpriced = rows.filter((r) => measuredTurns(r) && !(isProviderId(r.agent) && rateFor(r.agent, r.model))).map((r) => modelName(r.agent, r.model));
  return { turns: turnsOf(rows), measured: tokensOf(rows).measured, unpriced: [...new Set(unpriced)] };
}

/** Porcentaje 0–100 de una parte, o `null` sin total. */
export const shareOf = (part: number | null, total: number) => (part != null && total > 0 ? (part / total) * 100 : null);

/** Valor, periodo anterior y variación. Sin periodo anterior no hay variación. */
export interface Compared { value: number | null; previous: number | null; delta: number | null }
export function compared(value: number | null, previous: number | null): Compared {
  return { value, previous, delta: delta(value, previous) };
}
export function comparedMeasure(rows: readonly TokenRow[], previous: readonly TokenRow[] | null, by: StatsMeasure): Compared {
  return compared(measureOf(rows, by), previous ? measureOf(previous, by) : null);
}

/* ── Serie temporal ── */

export interface SeriesPoint<K extends string = string> { start: number; rows: Record<K, TimedRow[]> }
export interface Series<K extends string = string> { grain: Grain; points: SeriesPoint<K>[] }

/**
 * Serie continua por grupo (intervalos sin actividad incluidos): horas en «Hoy», días en 7 y 30 días, y
 * días, semanas o meses en «Todo» según su duración, de modo que la gráfica siempre suma lo que los KPI.
 */
export function buildSeries<K extends string>(groups: Record<K, readonly TimedRow[]>, range: StatsRange, bounds: { since: number; until: number }): Series<K> {
  const keys = Object.keys(groups) as K[];
  const now = bounds.until - 1;
  let first = now;
  for (const key of keys) for (const row of groups[key]) if (row.at < first) first = row.at;
  const grain = range === 'today' ? 'hour' : grainFor(range === 'all' ? 'all' : '7d', first, now);
  const points: SeriesPoint<K>[] = [];
  const index = new Map<number, SeriesPoint<K>>();
  for (let t = align(range === 'all' ? first : bounds.since, grain); t <= now; t = step(t, grain)) {
    const point = { start: t, rows: Object.fromEntries(keys.map((k) => [k, []])) as unknown as Record<K, TimedRow[]> };
    points.push(point);
    index.set(t, point);
  }
  for (const key of keys) for (const row of groups[key]) index.get(align(row.at, grain))?.rows[key].push(row);
  return { grain, points };
}

/** Grupos por proveedor, solo los que tienen turnos en el periodo. */
export function byProvider(rows: readonly TimedRow[]): Partial<Record<AgentId, TimedRow[]>> {
  const out: Partial<Record<AgentId, TimedRow[]>> = {};
  for (const id of PROVIDER_IDS) {
    const own = rows.filter((r) => r.agent === id);
    if (own.length) out[id] = own;
  }
  return out;
}

export function pointLabel(start: number, grain: Grain, long = false): string {
  if (grain === 'day' && long) return fmt.date(start, { weekday: 'short', day: 'numeric', month: 'short' });
  if (grain === 'week' && !long) return bucketLabel(start, 'day');
  return bucketLabel(start, grain);
}

/** Partes del total de tokens, de abajo arriba en la gráfica. */
export const TOKEN_PARTS = ['cache', 'fresh', 'output'] as const;

export interface Layer { key: string; values: (number | null)[] }

/**
 * Capas apiladas de la gráfica. El total de tokens se reparte en caché, entrada nueva y salida; cualquier otra
 * medida, por grupo (proveedor, o Chat y Bots). Las capas de un punto siempre suman su medida.
 */
export function layersOf(series: Series, by: StatsMeasure): Layer[] {
  if (by.metric === 'tokens' && by.tokens === 'total') {
    const all = series.points.map((p) => tokensOf(Object.values(p.rows).flat()));
    return TOKEN_PARTS.map((key) => ({ key, values: all.map((t) => (t.measured ? t[key] : null)) }));
  }
  return Object.keys(series.points[0]?.rows ?? {}).map((key) => ({ key, values: series.points.map((p) => measureOf(p.rows[key], by)) }));
}

/* ── Ritmo de actividad ── */

/** Tramos de 2 horas del mapa de actividad. */
export const SLOTS = 12;

/** Turnos por día de la semana (lunes primero) y tramo de 2 horas, en hora local. */
export function activityGrid(rows: readonly TimedRow[]): number[][] {
  const grid = Array.from({ length: 7 }, () => Array<number>(SLOTS).fill(0));
  for (const row of rows) {
    const d = new Date(row.at);
    grid[(d.getDay() + 6) % 7][Math.floor(d.getHours() / (24 / SLOTS))] += row.turns;
  }
  return grid;
}

/**
 * Días seguidos con actividad hasta hoy (o hasta ayer, si hoy aún no hay). `open`: la racha llega al inicio del
 * periodo consultado, así que puede ser más larga.
 */
export function activeStreak(rows: readonly TimedRow[], bounds: { since: number; until: number }): { days: number; open: boolean } {
  const active = new Set(rows.filter((r) => r.turns > 0).map((r) => align(r.at, 'day')));
  const back = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime(); };
  let day = align(bounds.until - 1, 'day');
  if (!active.has(day)) day = back(day);
  let days = 0;
  for (; active.has(day); day = back(day)) days++;
  return { days, open: days > 0 && bounds.since > 0 && day < bounds.since };
}

/* ── Rankings ── */

/** Mayor medida primero; sin dato, al final; a igualdad, más turnos. */
export const byMeasure = <T extends { measure: number | null; turns: number }>(a: T, b: T) =>
  (b.measure ?? -1) - (a.measure ?? -1) || b.turns - a.turns;

export interface ProviderShare { agent: AgentId; turns: number; measure: number | null; share: number | null }

export function providerSplit(models: readonly TokenRow[], by: StatsMeasure): ProviderShare[] {
  const total = measureOf(models, by) ?? 0;
  return PROVIDER_IDS.map((agent) => {
    const rows = models.filter((m) => m.agent === agent);
    const measure = measureOf(rows, by);
    return { agent, turns: turnsOf(rows), measure, share: shareOf(measure, total) };
  }).filter((p) => p.turns > 0).sort(byMeasure);
}

export interface ProjectStat { projectId: string; project: string; path: string; turns: number; sessions: number; measure: number | null }

export function projectRanking(o: Pick<StatsOverview, 'projects' | 'projectModels'>, by: StatsMeasure): ProjectStat[] {
  return o.projects.map((p) => ({ ...p, measure: measureOf(o.projectModels.filter((m) => m.projectId === p.projectId), by) }))
    .sort((a, b) => byMeasure(a, b) || a.project.localeCompare(b.project));
}

/** Une a cada bot o sala su consumo (coste y tokens) y su peso en la medida elegida. */
export type Ranked<T> = T & { cost: number | null; tokens: number | null; measure: number | null; share: number | null };
export function rankGroups<T extends { turns: number }>(groups: readonly T[], rowsOf: (group: T) => readonly TokenRow[], by: StatsMeasure): Ranked<T>[] {
  const out = groups.map((g) => {
    const rows = rowsOf(g);
    return {
      ...g,
      cost: measureOf(rows, { metric: 'cost', tokens: by.tokens }),
      tokens: measureOf(rows, { metric: 'tokens', tokens: by.tokens }),
      measure: measureOf(rows, by),
    };
  });
  const total = sumBy(out, (g) => g.measure ?? 0);
  return out.map((g) => ({ ...g, share: shareOf(g.measure, total) })).sort(byMeasure);
}

export type ModelSort = 'measure' | 'turns' | 'input' | 'output' | 'cache' | 'cost' | 'success' | 'duration';

export interface ModelStatRow extends ModelRef {
  turns: number;
  /** `null`: ningún turno registró tokens. */
  tokens: Tokens | null;
  /** Coste real con caché (`null`: sin tarifa o sin desglose de tokens). */
  cost: number | null;
  measure: number | null;
  /** Peso en la medida elegida, 0–100. */
  share: number | null;
  successRate: number | null; avgSeconds: number | null;
  /** Tarifa híbrida estimada (Orchestrator agregado), no un precio publicado. */
  estimated: boolean;
}

export function modelRows(models: readonly ModelRow[], by: StatsMeasure, sort: ModelSort = 'measure', dir: 'asc' | 'desc' = 'desc'): ModelStatRow[] {
  const total = measureOf(models, by) ?? 0;
  const rows = models.map((m): ModelStatRow => {
    const tokens = tokensOf([m]);
    const cost = measureOf([m], { metric: 'cost', tokens: 'total' });
    const measure = measureOf([m], by);
    return {
      agent: m.agent, model: m.model, turns: m.turns, tokens: tokens.measured ? tokens : null, cost, measure, share: shareOf(measure, total),
      successRate: m.successRate, avgSeconds: m.avgSeconds,
      estimated: cost != null && isProviderId(m.agent) && !!rateFor(m.agent, m.model)?.estimate,
    };
  });
  const key: Record<ModelSort, (r: ModelStatRow) => number | null> = {
    measure: (r) => r.measure, turns: (r) => r.turns, cost: (r) => r.cost, success: (r) => r.successRate, duration: (r) => r.avgSeconds,
    input: (r) => r.tokens?.input ?? null, output: (r) => r.tokens?.output ?? null, cache: (r) => r.tokens?.cache ?? null,
  };
  const sign = dir === 'asc' ? 1 : -1;
  // Las filas sin dato quedan al final en los dos sentidos: no son «el valor más bajo».
  return rows.sort((a, b) => {
    const [x, y] = [key[sort](a), key[sort](b)];
    if (x == null || y == null) return Number(x == null) - Number(y == null) || b.turns - a.turns;
    return sign * (x - y) || b.turns - a.turns || a.model.localeCompare(b.model);
  });
}

/* ── Combinado ── */

const SUMMED = ['turns', 'completed', 'finished', 'durationMs', 'durationCount', 'fresh', 'freshCount', 'cacheRead', 'cacheWrite', 'cacheWrite5m', 'output', 'outputCount', 'partial', 'legacy'] as const;

/** Suma las filas del mismo proveedor y modelo de Chat y Bots. */
export function mergeModels(...lists: readonly (readonly ModelRow[])[]): ModelRow[] {
  const map = new Map<string, ModelRow>();
  for (const row of lists.flat()) {
    const cur = map.get(modelKey(row));
    if (cur) for (const field of SUMMED) cur[field] = (cur[field] ?? 0) + (row[field] ?? 0);
    else map.set(modelKey(row), { ...row });
  }
  return [...map.values()].map((r) => ({
    ...r,
    successRate: r.finished > 0 ? (r.completed * 100) / r.finished : null,
    avgSeconds: r.durationCount > 0 ? r.durationMs / r.durationCount / 1000 : null,
  }));
}

export interface SourceSplit { id: StatsMetric | 'time'; chat: number | null; bots: number | null; total: number; chatShare: number | null }

/** Reparto Chat y Bots en cada medida. Un lado sin dato queda en `null`, no en cero. */
export function sourceSplit(chat: readonly ModelRow[], bots: readonly ModelRow[], tokens: TokenKind): SourceSplit[] {
  const row = (id: SourceSplit['id'], a: number | null, b: number | null): SourceSplit => {
    const total = (a ?? 0) + (b ?? 0);
    return { id, chat: a, bots: b, total, chatShare: total > 0 ? ((a ?? 0) / total) * 100 : null };
  };
  const metrics = (['cost', 'tokens', 'turns'] as const).map((metric) => row(metric, measureOf(chat, { metric, tokens }), measureOf(bots, { metric, tokens })));
  return [...metrics, row('time', durationOf(chat), durationOf(bots))];
}

/** Modelos elegibles en el selector: los del periodo más el ya elegido, aunque el nuevo filtro lo deje sin datos. */
export function modelOptions(lists: readonly (readonly ModelRef[] | undefined)[], selected: string | null): string[] {
  const keys = new Set(lists.flatMap((l) => (l ?? []).filter((m) => m.model).map(modelKey)));
  if (selected) keys.add(selected);
  return [...keys].sort((a, b) => a.localeCompare(b));
}
