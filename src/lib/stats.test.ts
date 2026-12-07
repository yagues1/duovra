import { describe, expect, it, vi } from 'vitest';
import type { InsightUsageRow } from './insights';
import {
  apiCostSummary, bucketApiCosts, buildSeries, cacheTokens, formatPricingDate, freshInput,
  modelBreakdown, providerBreakdown, QUERY_BUCKET, timelineQuery, topProvider, totals, usedTokens,
  type TimelineRow,
} from './stats';

const row = (bucket: number, agent: 'claude' | 'codex' | 'google', patch: Partial<TimelineRow> = {}): TimelineRow => ({
  bucket, agent, runs: 1, completed: 1, failed: 0,
  durationMs: 1000, durationCount: 1, inputTokens: 100, inputCount: 1, freshInputTokens: 40, freshCount: 1,
  cachedInputTokens: 60, cacheReadCount: 1, cacheWriteInputTokens: null, cacheWriteCount: 0,
  outputTokens: 10, outputCount: 1, reportedUsd: null, reportedCount: 0, estimatedUsd: 0.01, estimatedCount: 1, ...patch,
});

describe('estadísticas', () => {
  const now = new Date(2026, 10, 20, 15, 30).getTime();

  it('rellena con ceros los días sin actividad de los últimos 7 días', () => {
    const { since } = timelineQuery('7d', now);
    const series = buildSeries([row(since, 'claude'), row(since + 3 * 86_400_000, 'codex')], '7d', now);
    expect(series.grain).toBe('day');
    expect(series.buckets).toHaveLength(7);
    expect(series.buckets.map((b) => b.agents.claude.runs + b.agents.codex.runs)).toEqual([1, 0, 0, 1, 0, 0, 0]);
  });

  it('usa horas en 24 horas y semanas en un historial largo', () => {
    expect(buildSeries([], '24h', now).buckets).toHaveLength(24);
    const old = now - 200 * 86_400_000;
    const all = buildSeries([row(old, 'claude'), row(now, 'codex')], 'all', now);
    expect(all.grain).toBe('week');
    expect(totals(all.buckets).all.runs).toBe(2);
  });

  it('no cuenta la caché: entrada fresca más salida, y distingue medidas sin dato', () => {
    const t = totals(buildSeries([row(now, 'claude'), row(now, 'codex', { inputTokens: null, inputCount: 0 })], '24h', now).buckets);
    // 2 turnos × (40 frescos + 10 de salida); los 60 de caché de cada uno quedan fuera.
    expect(usedTokens(t.all)).toEqual({ value: 100, count: 2 });
    expect(cacheTokens(t.all)).toEqual({ value: 120, count: 2 });
    expect(t.all.cacheWrite).toEqual({ value: 0, count: 0 });
    expect(t.all.estimated.count).toBe(2);
    expect(t.all.reported.count).toBe(0);
  });
});

describe('estadísticas con cambio de horario (DUO-AUD-0061)', () => {
  const inMadrid = (fn: () => void) => {
    vi.stubEnv('TZ', 'Europe/Madrid');
    try { fn(); } finally { vi.unstubAllEnvs(); }
  };
  // Agregación del backend con intervalos UTC de 15 minutos (insights.rs, offset 0).
  const sqlBucket = (t: number) => Math.floor(t / QUERY_BUCKET) * QUERY_BUCKET;

  it('un turno del sábado anterior al cambio de primavera queda en su día', () => inMadrid(() => {
    const now = new Date(2026, 2, 30, 12, 0).getTime(); // lunes 30/03, CEST
    const run = new Date(2026, 2, 28, 23, 30).getTime(); // sábado 28/03 23:30, CET
    const q = timelineQuery('7d', now);
    expect(q).toMatchObject({ bucketMs: QUERY_BUCKET, offsetMs: 0 });
    expect(q.since).toBe(new Date(2026, 2, 24).getTime());
    const series = buildSeries([row(sqlBucket(run), 'claude')], '7d', now);
    const day = series.buckets.find((b) => b.agents.claude.runs);
    expect(new Date(day!.start).getDate()).toBe(28);
    expect(totals(series.buckets).all.runs).toBe(1);
  }));

  it('también en otoño y en la hora repetida', () => inMadrid(() => {
    const now = new Date(2026, 9, 27, 12, 0).getTime();
    const late = new Date(2026, 9, 24, 23, 50).getTime();
    const repeated = Date.UTC(2026, 9, 25, 1, 30); // 02:30 CET, segunda pasada de la hora repetida
    const series = buildSeries([row(sqlBucket(late), 'codex'), row(sqlBucket(repeated), 'codex')], '7d', now);
    const days = series.buckets.filter((b) => b.agents.codex.runs).map((b) => new Date(b.start).getDate());
    expect(days).toEqual([24, 25]);
  }));

  it('admite un historial con muchos intervalos sin desbordar argumentos', () => {
    const now = Date.UTC(2026, 10, 20);
    const rows = Array.from({ length: 150_000 }, (_, i) => row(now - i * QUERY_BUCKET, 'claude'));
    expect(() => buildSeries(rows, 'all', now)).not.toThrow();
  });
});

describe('tokens sin caché (1.0.19)', () => {
  const now = Date.UTC(2026, 11, 7, 12);
  it('las filas antiguas sin desglose no suman la entrada total', () => {
    const legacy = row(now, 'claude', { freshInputTokens: null, freshCount: 0, cachedInputTokens: null, cacheReadCount: 0, inputTokens: 5000, outputTokens: 10 });
    const t = totals(buildSeries([legacy], '24h', now).buckets);
    expect(usedTokens(t.claude)).toEqual({ value: 10, count: 1 });
  });
  it('Google se cuenta igual que Claude y Codex', () => {
    const t = totals(buildSeries([row(now, 'google', { freshInputTokens: 30, outputTokens: 5, cachedInputTokens: 900 })], '24h', now).buckets);
    expect(usedTokens(t.google).value).toBe(35);
    expect(usedTokens(t.all).value).toBe(35);
  });
  it('freshInput resta la parte en caché de la entrada total (Duo)', () => {
    expect(freshInput(1000, 900)).toBe(100);
    expect(freshInput(1000, null)).toBe(1000);
    expect(freshInput(100, 900)).toBe(0);
  });
});

const usageRow = (patch: Partial<InsightUsageRow> = {}): InsightUsageRow => ({
  agent: 'claude',
  model: 'claude-haiku-5-5',
  projectId: 'p1',
  project: 'Proyecto',
  conversationId: 'c1',
  conversation: 'Conv',
  runs: 1,
  completed: 1,
  failed: 0,
  cancelled: 0,
  interrupted: 0,
  running: 0,
  legacy: 0,
  partial: 0,
  durationMs: 1000,
  durationCount: 1,
  inputTokens: 1_000_000,
  inputCount: 1,
  freshInputTokens: 200_000,
  freshCount: 1,
  cachedInputTokens: 800_000,
  cacheReadCount: 1,
  cacheWriteInputTokens: 0,
  cacheWriteCount: 1,
  outputTokens: 100_000,
  outputCount: 1,
  reportedUsd: null,
  reportedCount: 0,
  estimatedUsd: null,
  estimatedCount: 0,
  ...patch,
});

describe('resumen de costes, ahorro por caché y desglose (rework 1.0.19)', () => {
  it('calcula el equivalente API y el ahorro por caché en Claude, Codex y Google', () => {
    const rows: InsightUsageRow[] = [
      // Claude Haiku 5.5 (in 0.10, read 0.01, write 0.125, out 0.50)
      // Con caché: 1*0.10 + 10*0.01 + 1*0.125 + 1*0.50 = 0.825
      // Sin caché: (1+10+1)*0.10 + 1*0.50 = 1.70 -> ahorro 0.875
      usageRow({
        agent: 'claude',
        model: 'claude-haiku-5-5',
        freshInputTokens: 1_000_000,
        cachedInputTokens: 10_000_000,
        cacheWriteInputTokens: 1_000_000,
        outputTokens: 1_000_000,
      }),
      // Codex GPT-6 Luna (in 0.10, read 0.01, write 0, out 0.50)
      // Con caché: 2*0.10 + 1*0.01 + 1*0.50 = 0.71
      // Sin caché: 3*0.10 + 1*0.50 = 0.80 -> ahorro 0.09
      usageRow({
        agent: 'codex',
        model: 'gpt-6-luna',
        freshInputTokens: 2_000_000,
        cachedInputTokens: 1_000_000,
        cacheWriteInputTokens: null,
        outputTokens: 1_000_000,
      }),
      // Google Gemini 4 Neon (in 3, read 0.15, out 15)
      // Con caché: 0.5*3 + 1*0.15 + 0.1*15 = 3.15
      // Sin caché: 1.5*3 + 0.1*15 = 6.00 -> ahorro 2.85
      usageRow({
        agent: 'google',
        model: 'gemini-4-neon-high',
        freshInputTokens: 500_000,
        cachedInputTokens: 1_000_000,
        cacheWriteInputTokens: 0,
        outputTokens: 100_000,
      }),
      // Excluidos: modelo sin tarifa y fila parcial
      usageRow({ agent: 'google', model: 'gemini-pro-orchestrator-neon', runs: 2 }),
      usageRow({ agent: 'claude', model: 'claude-haiku-5-5', runs: 2, partial: 2 }),
    ];

    const cost = apiCostSummary(rows);
    expect(cost.priced).toBe(3);
    expect(cost.excluded).toBe(4);
    expect(cost.byAgent.claude.usd).toBeCloseTo(0.825, 6);
    expect(cost.byAgent.claude.savedUsd).toBeCloseTo(0.875, 6);
    expect(cost.byAgent.codex.usd).toBeCloseTo(0.71, 6);
    expect(cost.byAgent.codex.savedUsd).toBeCloseTo(0.09, 6);
    expect(cost.byAgent.google.usd).toBeCloseTo(3.15, 6);
    expect(cost.byAgent.google.savedUsd).toBeCloseTo(2.85, 6);
    expect(cost.usd).toBeCloseTo(0.825 + 0.71 + 3.15, 6);
    expect(cost.savedUsd).toBeCloseTo(0.875 + 0.09 + 2.85, 6);
  });

  it('asigna el coste API por intervalo sumando exactamente el coste de cada proveedor', () => {
    const now = Date.UTC(2026, 11, 7, 15, 0);
    const dayMs = 86_400_000;
    const series = buildSeries([
      row(now - dayMs, 'google', { freshInputTokens: 250_000, outputTokens: 50_000, cachedInputTokens: 500_000 }),
      row(now, 'google', { freshInputTokens: 250_000, outputTokens: 50_000, cachedInputTokens: 500_000 }),
      row(now, 'claude', { freshInputTokens: 0, outputTokens: 0, cachedInputTokens: 0, freshCount: 0, outputCount: 0 }),
    ], '7d', now);
    const cost = apiCostSummary([
      usageRow({ agent: 'google', model: 'gemini-4-neon-high', runs: 2, freshInputTokens: 500_000, cachedInputTokens: 1_000_000, outputTokens: 100_000 }),
      usageRow({ agent: 'claude', model: 'claude-haiku-5-5', runs: 1, freshInputTokens: 100_000, outputTokens: 0 }),
    ]);

    const perBucket = bucketApiCosts(series.buckets, cost);
    const sumGoogle = perBucket.reduce((s, b) => s + b.google, 0);
    const sumClaude = perBucket.reduce((s, b) => s + b.claude, 0);
    expect(sumGoogle).toBeCloseTo(3.15, 6);
    expect(sumClaude).toBeCloseTo(cost.byAgent.claude.usd, 6);
    expect(perBucket.filter((b) => b.google > 0)).toHaveLength(2);
    expect(perBucket.every((b) => b.codex === 0)).toBe(true);
  });

  it('construye la comparativa de los 3 proveedores y el líder sin incluir caché en los efectivos', () => {
    const now = Date.UTC(2026, 11, 7, 15, 0);
    const series = buildSeries([
      row(now, 'claude', { runs: 4, freshInputTokens: 50_000, cachedInputTokens: 2_000_000, outputTokens: 10_000 }),
      row(now, 'google', { runs: 2, freshInputTokens: 500_000, cachedInputTokens: 100_000, outputTokens: 100_000 }),
    ], '24h', now);
    const sums = totals(series.buckets);
    const cost = apiCostSummary([
      usageRow({ agent: 'claude', model: 'claude-haiku-5-5', runs: 4, freshInputTokens: 50_000, cachedInputTokens: 2_000_000, outputTokens: 10_000 }),
      usageRow({ agent: 'google', model: 'gemini-4-neon-high', runs: 2, freshInputTokens: 500_000, cachedInputTokens: 100_000, outputTokens: 100_000 }),
    ]);
    const providers = providerBreakdown(sums, cost);
    expect(providers.map((p) => p.agent)).toEqual(['claude', 'codex', 'google']);
    expect(providers[0].effectiveTokens).toBe(60_000);
    expect(providers[0].cacheTokens).toBe(2_000_000);
    expect(providers[1].runs).toBe(0);
    expect(providers[2].effectiveTokens).toBe(600_000);
    // Aunque Claude tiene más caché y más turnos, Google lidera por tokens efectivos (600k vs 60k)
    expect(topProvider(providers)?.agent).toBe('google');
  });

  it('ordena los modelos por consumo efectivo y formatea la fecha de tarifas', () => {
    const list = modelBreakdown([
      usageRow({ agent: 'claude', model: 'claude-haiku-5-5', runs: 8, freshInputTokens: 10_000, cachedInputTokens: 5_000_000, outputTokens: 10_000 }),
      usageRow({ agent: 'google', model: 'gemini-4-neon-high', runs: 1, freshInputTokens: 300_000, cachedInputTokens: 0, outputTokens: 100_000 }),
      usageRow({ agent: 'codex', model: 'modelo-desconocido', runs: 2, freshInputTokens: 50_000, cachedInputTokens: 0, outputTokens: 50_000 }),
    ]);
    expect(list.map((m) => m.model)).toEqual(['gemini-4-neon-high', 'modelo-desconocido', 'claude-haiku-5-5']);
    expect(list[0].effectiveTokens).toBe(400_000);
    expect(list[1].apiCostUsd).toBeNull();
    expect(formatPricingDate('2026-12-07')).toBe('07/12/2026');
  });
});
