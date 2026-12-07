import { describe, expect, it, vi } from 'vitest';
import { buildSeries, QUERY_BUCKET, timelineQuery, totals, usedTokens, cacheTokens, freshInput, type TimelineRow } from './stats';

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
