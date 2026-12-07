import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildSeries, totals, type TimelineRow } from '../../lib/stats';
import { insightCost, type InsightUsageRow } from '../../lib/insights';
import { StatsBody } from './UsageDashboard';

describe('UsageDashboard con Google (1.0.19)', () => {
  it('muestra barras de consumo de Google sin caché y su equivalente en tarifa API', () => {
    const now = Date.UTC(2026, 11, 7, 15, 0);
    const rows: TimelineRow[] = [
      {
        bucket: now,
        agent: 'google',
        runs: 2,
        completed: 2,
        failed: 0,
        durationMs: 4000,
        durationCount: 2,
        inputTokens: 1_500_000,
        inputCount: 2,
        freshInputTokens: 500_000,
        freshCount: 2,
        cachedInputTokens: 1_000_000,
        cacheReadCount: 2,
        cacheWriteInputTokens: 0,
        cacheWriteCount: 2,
        outputTokens: 100_000,
        outputCount: 2,
        reportedUsd: null,
        reportedCount: 0,
        estimatedUsd: null,
        estimatedCount: 0,
      },
    ];
    const models: InsightUsageRow[] = [
      {
        agent: 'google',
        model: 'gemini-4-neon-high',
        projectId: 'p1',
        project: 'Proyecto',
        conversationId: 'c1',
        conversation: 'Conversación',
        runs: 2,
        completed: 2,
        failed: 0,
        cancelled: 0,
        interrupted: 0,
        running: 0,
        legacy: 0,
        partial: 0,
        durationMs: 4000,
        durationCount: 2,
        inputTokens: 1_500_000,
        inputCount: 2,
        freshInputTokens: 500_000,
        freshCount: 2,
        cachedInputTokens: 1_000_000,
        cacheReadCount: 2,
        cacheWriteInputTokens: 0,
        cacheWriteCount: 2,
        outputTokens: 100_000,
        outputCount: 2,
        reportedUsd: null,
        reportedCount: 0,
        estimatedUsd: null,
        estimatedCount: 0,
      },
    ];
    const series = buildSeries(rows, '24h', now);
    const sums = totals(series.buckets);
    const html = renderToStaticMarkup(
      <StatsBody period="24h" buckets={series.buckets} grain={series.grain} sums={sums} models={models} />,
    );
    expect(html).toContain('data-series="google"');
    expect(html).toContain('Google');
    // Total sin caché: 500k frescos + 100k salida = 600k (no 1.6M).
    expect(html).toContain('600 k');
    // Caché informada aparte
    expect(html).toContain('1.0 M de lectura');
    // Tarifa API Gemini 4 Neon: 0.5M * 3 + 1M * 0.15 + 0.1M * 15 = 1.50 + 0.15 + 1.50 = 3.15 USD
    expect(html).toContain(insightCost(3.15));
  });
});
