/**
 * Estadísticas: periodo, serie temporal e intervalos vacíos.
 *
 * Los datos vienen de `insights_timeline` (por intervalo y agente). Aquí solo se agrupan y se
 * rellenan los intervalos sin actividad con ceros: nunca se inventan valores. Cada medida guarda
 * cuántos turnos la registraron, para distinguir «0» de «sin dato».
 */
import type { AgentId } from './types';
import type { InsightUsageRow } from './insights';
import { apiCost, rateFor } from './pricing';
import { PROVIDER_IDS, isProviderId, perProvider } from './providers';
import { fmt, tr } from '../i18n';

export type Period = '24h' | '7d' | '30d' | 'all';
export const PERIODS: { id: Period; label: string }[] = [
  { id: '24h', get label() { return tr('24 h'); } },
  { id: '7d', get label() { return tr('7 días'); } },
  { id: '30d', get label() { return tr('30 días'); } },
  { id: 'all', get label() { return tr('Todo'); } },
];

const HOUR = 3_600_000;
const DAY = 86_400_000;

export interface TimelineRow {
  bucket: number;
  agent: AgentId;
  runs: number;
  completed: number;
  failed: number;
  durationMs: number | null; durationCount: number;
  inputTokens: number | null; inputCount: number;
  freshInputTokens: number | null; freshCount: number;
  cachedInputTokens: number | null; cacheReadCount: number;
  cacheWriteInputTokens: number | null; cacheWriteCount: number;
  outputTokens: number | null; outputCount: number;
  reportedUsd: number | null; reportedCount: number;
  estimatedUsd: number | null; estimatedCount: number;
}

export interface Measure { value: number; count: number }
export interface Agg {
  runs: number;
  completed: number;
  failed: number;
  duration: Measure;
  input: Measure;
  fresh: Measure;
  cacheRead: Measure;
  cacheWrite: Measure;
  output: Measure;
  reported: Measure;
  estimated: Measure;
}

export const emptyAgg = (): Agg => ({
  runs: 0, completed: 0, failed: 0,
  duration: { value: 0, count: 0 }, input: { value: 0, count: 0 }, fresh: { value: 0, count: 0 },
  cacheRead: { value: 0, count: 0 }, cacheWrite: { value: 0, count: 0 }, output: { value: 0, count: 0 },
  reported: { value: 0, count: 0 }, estimated: { value: 0, count: 0 },
});

const add = (m: Measure, value: number | null, count: number) => {
  if (value != null) m.value += value;
  m.count += count;
};

export function addRow(agg: Agg, row: TimelineRow) {
  agg.runs += row.runs;
  agg.completed += row.completed;
  agg.failed += row.failed;
  add(agg.duration, row.durationMs, row.durationCount);
  add(agg.input, row.inputTokens, row.inputCount);
  add(agg.fresh, row.freshInputTokens, row.freshCount);
  add(agg.cacheRead, row.cachedInputTokens, row.cacheReadCount);
  add(agg.cacheWrite, row.cacheWriteInputTokens, row.cacheWriteCount);
  add(agg.output, row.outputTokens, row.outputCount);
  add(agg.reported, row.reportedUsd, row.reportedCount);
  add(agg.estimated, row.estimatedUsd, row.estimatedCount);
}

export function mergeAgg(into: Agg, from: Agg) {
  into.runs += from.runs;
  into.completed += from.completed;
  into.failed += from.failed;
  for (const key of ['duration', 'input', 'fresh', 'cacheRead', 'cacheWrite', 'output', 'reported', 'estimated'] as const) {
    into[key].value += from[key].value;
    into[key].count += from[key].count;
  }
}

/** Desplazamiento de la hora local respecto a UTC (ms), para alinear días y horas locales. */
export const localOffset = (at: number) => -new Date(at).getTimezoneOffset() * 60_000;

const floorTo = (t: number, size: number, offset: number) => Math.floor((t + offset) / size) * size - offset;

/**
 * Consulta para el backend (DUO-AUD-0061): intervalos UTC de 15 minutos, que la interfaz agrupa
 * después en horas, días, semanas o meses locales con el desplazamiento horario de cada instante.
 * Así un turno anterior a un cambio de horario cae en su día local real, y los husos con
 * desplazamientos de media hora o tres cuartos no mezclan dos días en un intervalo. El inicio del
 * periodo se calcula en hora local, no restando días de 24 horas.
 */
export const QUERY_BUCKET = 15 * 60_000;
export function timelineQuery(period: Period, now: number) {
  if (period === '24h') return { since: floorTo(now, HOUR, localOffset(now)) - 23 * HOUR, bucketMs: QUERY_BUCKET, offsetMs: 0 };
  const d = new Date(now);
  const daysBack = period === '7d' ? 6 : period === '30d' ? 29 : null;
  const since = daysBack == null ? 0 : new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysBack).getTime();
  return { since, bucketMs: QUERY_BUCKET, offsetMs: 0 };
}

export type Grain = 'hour' | 'day' | 'week' | 'month';

export interface Bucket {
  start: number;
  agents: Record<AgentId, Agg>;
}

function monthStart(t: number) {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}
function weekStart(t: number) {
  const d = new Date(t);
  const monday = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - monday).getTime();
}

/** Grano del historial completo según su duración: días, semanas o meses. */
export function grainFor(period: Period, first: number | null, now: number): Grain {
  if (period === '24h') return 'hour';
  if (period !== 'all' || first == null) return 'day';
  const span = (now - first) / DAY;
  return span <= 45 ? 'day' : span <= 400 ? 'week' : 'month';
}

/** Inicio del intervalo siguiente en hora local. */
export function step(start: number, grain: Grain): number {
  const d = new Date(start);
  if (grain === 'hour') return start + HOUR;
  if (grain === 'day') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  if (grain === 'week') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7).getTime();
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
}

/** Inicio local del intervalo que contiene un instante. */
export function align(t: number, grain: Grain): number {
  if (grain === 'hour') return floorTo(t, HOUR, localOffset(t));
  if (grain === 'week') return weekStart(t);
  if (grain === 'month') return monthStart(t);
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Serie continua del periodo: cada intervalo existe aunque no haya actividad (ceros). Los datos
 * diarios del historial completo se agrupan por semana o mes cuando el historial es largo.
 */
export function buildSeries(rows: TimelineRow[], period: Period, now: number): { grain: Grain; buckets: Bucket[] } {
  // Sin `Math.min(...filas)`: un historial con muchos intervalos superaría el límite de argumentos.
  const first = rows.reduce<number | null>((min, r) => (min == null || r.bucket < min ? r.bucket : min), null);
  const grain = grainFor(period, first, now);
  const query = timelineQuery(period, now);
  const startAt = period === 'all' ? (first == null ? align(now, grain) : align(first, grain)) : align(query.since, grain);
  const end = align(now, grain);
  const buckets: Bucket[] = [];
  const index = new Map<number, Bucket>();
  for (let t = startAt; t <= end && buckets.length < 2000; t = step(t, grain)) {
    const bucket = { start: t, agents: perProvider(emptyAgg) };
    buckets.push(bucket);
    index.set(t, bucket);
  }
  for (const row of rows) {
    // Cada intervalo UTC de 15 minutos pertenece a una única hora y un único día locales.
    const bucket = index.get(align(row.bucket, grain));
    if (bucket && isProviderId(row.agent)) addRow(bucket.agents[row.agent], row);
  }
  return { grain, buckets };
}

export function totals(buckets: Bucket[]): Record<AgentId | 'all', Agg> {
  const out = { ...perProvider(emptyAgg), all: emptyAgg() };
  for (const bucket of buckets) {
    for (const agent of PROVIDER_IDS) {
      mergeAgg(out[agent], bucket.agents[agent]);
      mergeAgg(out.all, bucket.agents[agent]);
    }
  }
  return out;
}

const DATE: Record<Grain, Intl.DateTimeFormatOptions> = {
  hour: { hour: '2-digit', minute: '2-digit' },
  day: { day: 'numeric', month: 'short' },
  week: { day: 'numeric', month: 'short' },
  month: { month: 'short', year: '2-digit' },
};

export function bucketLabel(start: number, grain: Grain): string {
  const text = fmt.dateTime(start, DATE[grain]);
  return grain === 'week' ? tr('Semana del {date}', { date: text }) : text;
}

/**
 * Tokens utilizados: entrada fresca más salida. La caché (lectura y escritura) NO cuenta: se reutiliza
 * en cada turno y desproporciona el total. Los turnos sin desglose de entrada fresca no suman entrada.
 */
export function usedTokens(agg: Agg): Measure {
  return { value: agg.fresh.value + agg.output.value, count: Math.max(agg.fresh.count, agg.output.count) };
}

/** Tokens de caché (lectura + escritura): se muestran aparte, nunca dentro del total. */
export function cacheTokens(agg: Agg): Measure {
  return { value: agg.cacheRead.value + agg.cacheWrite.value, count: Math.max(agg.cacheRead.count, agg.cacheWrite.count) };
}

/** Entrada fresca de un turno cuando solo se conoce la entrada total y la parte en caché. */
export const freshInput = (input: number | null | undefined, cached: number | null | undefined) => Math.max(0, (input ?? 0) - (cached ?? 0));

export type StatsMetric = 'tokens' | 'cost';

export interface AgentCostSummary {
  usd: number;
  withoutCacheUsd: number;
  savedUsd: number;
  priced: number;
}

export interface ApiCostSummary {
  usd: number;
  withoutCacheUsd: number;
  savedUsd: number;
  priced: number;
  excluded: number;
  byAgent: Record<AgentId, AgentCostSummary>;
}

const emptyAgentCost = (): AgentCostSummary => ({ usd: 0, withoutCacheUsd: 0, savedUsd: 0, priced: 0 });

/**
 * Resumen orientativo de coste API con ahorro por caché:
 * compara el coste con tarifas de caché frente a facturar toda la entrada (fresca + caché) como entrada fresca.
 */
export function apiCostSummary(rows: readonly InsightUsageRow[]): ApiCostSummary {
  const byAgent = perProvider(emptyAgentCost);
  let usd = 0;
  let withoutCacheUsd = 0;
  let priced = 0;
  let excluded = 0;

  for (const row of rows) {
    const rate = rateFor(row.agent, row.model);
    const usable = Math.max(0, row.runs - row.partial - row.legacy);
    const measured = row.freshCount > 0 && row.outputCount > 0;
    if (!rate || !measured || !usable) {
      excluded += row.runs;
      continue;
    }
    const fresh = row.freshInputTokens ?? 0;
    const cacheRead = row.cachedInputTokens ?? 0;
    const cacheWrite = row.cacheWriteInputTokens ?? 0;
    const output = row.outputTokens ?? 0;

    const rowUsd = (fresh * rate.input + cacheRead * rate.cachedInput + cacheWrite * rate.cacheWrite + output * rate.output) / 1_000_000;
    const rowWithoutCacheUsd = ((fresh + cacheRead + cacheWrite) * rate.input + output * rate.output) / 1_000_000;

    usd += rowUsd;
    withoutCacheUsd += rowWithoutCacheUsd;
    priced += usable;
    excluded += row.runs - usable;

    const agentEntry = byAgent[row.agent];
    agentEntry.usd += rowUsd;
    agentEntry.withoutCacheUsd += rowWithoutCacheUsd;
    agentEntry.priced += usable;
  }

  for (const id of PROVIDER_IDS) {
    const entry = byAgent[id];
    entry.savedUsd = Math.max(0, entry.withoutCacheUsd - entry.usd);
  }

  return {
    usd,
    withoutCacheUsd,
    savedUsd: Math.max(0, withoutCacheUsd - usd),
    priced,
    excluded,
    byAgent,
  };
}

/**
 * Asigna el coste API de cada proveedor a cada intervalo de la serie temporal de forma proporcional
 * a los tokens efectivos (o por turnos si el proveedor no registró desglose de tokens).
 */
export function bucketApiCosts(buckets: readonly Bucket[], cost: ApiCostSummary): Record<AgentId, number>[] {
  const out = buckets.map(() => perProvider(() => 0));
  for (const agent of PROVIDER_IDS) {
    const totalUsd = cost.byAgent[agent].usd;
    if (totalUsd <= 0) continue;

    const totalTokens = buckets.reduce((sum, b) => sum + usedTokens(b.agents[agent]).value, 0);
    if (totalTokens > 0) {
      for (let i = 0; i < buckets.length; i++) {
        out[i][agent] = totalUsd * (usedTokens(buckets[i].agents[agent]).value / totalTokens);
      }
      continue;
    }

    const totalRuns = buckets.reduce((sum, b) => sum + b.agents[agent].runs, 0);
    if (totalRuns > 0) {
      for (let i = 0; i < buckets.length; i++) {
        out[i][agent] = totalUsd * (buckets[i].agents[agent].runs / totalRuns);
      }
    }
  }
  return out;
}

export interface ProviderStat {
  agent: AgentId;
  runs: number;
  completed: number;
  failed: number;
  durationMs: number;
  effectiveTokens: number;
  freshTokens: number;
  outputTokens: number;
  cacheTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  hasTokenData: boolean;
  apiCostUsd: number | null;
  savedUsd: number;
  tokenShare: number;
  costShare: number;
  runShare: number;
}

/** Desglose completo de los tres proveedores a partir de los totales del periodo y el coste API. */
export function providerBreakdown(sums: Record<AgentId | 'all', Agg>, cost: ApiCostSummary): ProviderStat[] {
  const totalEffectiveTokens = PROVIDER_IDS.reduce((sum, id) => sum + usedTokens(sums[id]).value, 0);
  const totalCostUsd = PROVIDER_IDS.reduce((sum, id) => sum + (cost.byAgent[id].priced > 0 ? cost.byAgent[id].usd : 0), 0);
  const totalRuns = PROVIDER_IDS.reduce((sum, id) => sum + sums[id].runs, 0);

  return PROVIDER_IDS.map((agent) => {
    const agg = sums[agent];
    const eff = usedTokens(agg);
    const cache = cacheTokens(agg);
    const agentCost = cost.byAgent[agent];
    const apiCostUsd = agentCost.priced > 0 ? agentCost.usd : null;
    return {
      agent,
      runs: agg.runs,
      completed: agg.completed,
      failed: agg.failed,
      durationMs: agg.duration.value,
      effectiveTokens: eff.value,
      freshTokens: agg.fresh.value,
      outputTokens: agg.output.value,
      cacheTokens: cache.value,
      cacheReadTokens: agg.cacheRead.value,
      cacheWriteTokens: agg.cacheWrite.value,
      hasTokenData: eff.count > 0 || agg.fresh.count > 0 || agg.output.count > 0,
      apiCostUsd,
      savedUsd: agentCost.savedUsd,
      tokenShare: totalEffectiveTokens > 0 ? (eff.value / totalEffectiveTokens) * 100 : 0,
      costShare: totalCostUsd > 0 && apiCostUsd != null ? (apiCostUsd / totalCostUsd) * 100 : 0,
      runShare: totalRuns > 0 ? (agg.runs / totalRuns) * 100 : 0,
    };
  });
}

/** Proveedor principal del periodo según consumo efectivo (desempate por turnos y coste API). */
export function topProvider(providers: readonly ProviderStat[]): ProviderStat | null {
  const active = providers.filter((p) => p.runs > 0);
  if (!active.length) return null;
  return [...active].sort((a, b) =>
    b.effectiveTokens - a.effectiveTokens || b.runs - a.runs || (b.apiCostUsd ?? 0) - (a.apiCostUsd ?? 0),
  )[0];
}

export interface ModelStat {
  id: string;
  agent: AgentId;
  model: string | null;
  runs: number;
  effectiveTokens: number;
  freshTokens: number;
  outputTokens: number;
  cacheTokens: number;
  hasTokenData: boolean;
  apiCostUsd: number | null;
}

/** Desglose por proveedor y modelo, ordenado descendentemente por consumo efectivo (sin caché). */
export function modelBreakdown(rows: readonly InsightUsageRow[]): ModelStat[] {
  const groups = new Map<string, InsightUsageRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.agent, row.model]);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  const out: ModelStat[] = [];
  for (const [id, items] of groups) {
    const first = items[0];
    let runs = 0;
    let freshTokens = 0;
    let outputTokens = 0;
    let cacheRead = 0;
    let cacheWrite = 0;
    let freshCount = 0;
    let outputCount = 0;

    for (const item of items) {
      runs += item.runs;
      freshTokens += item.freshInputTokens ?? 0;
      outputTokens += item.outputTokens ?? 0;
      cacheRead += item.cachedInputTokens ?? 0;
      cacheWrite += item.cacheWriteInputTokens ?? 0;
      freshCount += item.freshCount;
      outputCount += item.outputCount;
    }

    const cost = apiCost(items);
    out.push({
      id,
      agent: first.agent,
      model: first.model,
      runs,
      effectiveTokens: freshTokens + outputTokens,
      freshTokens,
      outputTokens,
      cacheTokens: cacheRead + cacheWrite,
      hasTokenData: freshCount > 0 || outputCount > 0,
      apiCostUsd: cost.priced > 0 ? cost.usd : null,
    });
  }

  return out.sort((a, b) =>
    b.effectiveTokens - a.effectiveTokens
    || b.runs - a.runs
    || (a.model ?? '').localeCompare(b.model ?? ''),
  );
}

/** Convierte una fecha ISO `YYYY-MM-DD` al formato compacto `DD/MM/YYYY`. */
export function formatPricingDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  return match ? `${match[3]}/${match[2]}/${match[1]}` : isoDate;
}
