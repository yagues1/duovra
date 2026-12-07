import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { insightCost, type InsightUsageRow } from '../../lib/insights';
import { buildSeries, totals, type TimelineRow } from '../../lib/stats';
import { StatsBody } from './UsageDashboard';

function sampleData() {
  const now = Date.UTC(2026, 11, 7, 15, 0);
  const rows: TimelineRow[] = [
    {
      bucket: now - 3_600_000,
      agent: 'claude',
      runs: 3,
      completed: 3,
      failed: 0,
      durationMs: 9000,
      durationCount: 3,
      inputTokens: 1_200_000,
      inputCount: 3,
      freshInputTokens: 200_000,
      freshCount: 3,
      cachedInputTokens: 1_000_000,
      cacheReadCount: 3,
      cacheWriteInputTokens: 0,
      cacheWriteCount: 3,
      outputTokens: 50_000,
      outputCount: 3,
      reportedUsd: null,
      reportedCount: 0,
      estimatedUsd: 0.1,
      estimatedCount: 3,
    },
    {
      bucket: now,
      agent: 'codex',
      runs: 2,
      completed: 2,
      failed: 0,
      durationMs: 6000,
      durationCount: 2,
      inputTokens: 400_000,
      inputCount: 2,
      freshInputTokens: 150_000,
      freshCount: 2,
      cachedInputTokens: 250_000,
      cacheReadCount: 2,
      cacheWriteInputTokens: null,
      cacheWriteCount: 0,
      outputTokens: 50_000,
      outputCount: 2,
      reportedUsd: null,
      reportedCount: 0,
      estimatedUsd: null,
      estimatedCount: 0,
    },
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
      agent: 'claude',
      model: 'claude-haiku-5-5',
      projectId: 'p1',
      project: 'Proyecto',
      conversationId: 'c1',
      conversation: 'Conversación Claude',
      runs: 3,
      completed: 3,
      failed: 0,
      cancelled: 0,
      interrupted: 0,
      running: 0,
      legacy: 0,
      partial: 0,
      durationMs: 9000,
      durationCount: 3,
      inputTokens: 1_200_000,
      inputCount: 3,
      freshInputTokens: 200_000,
      freshCount: 3,
      cachedInputTokens: 1_000_000,
      cacheReadCount: 3,
      cacheWriteInputTokens: 0,
      cacheWriteCount: 3,
      outputTokens: 50_000,
      outputCount: 3,
      reportedUsd: null,
      reportedCount: 0,
      estimatedUsd: 0.1,
      estimatedCount: 3,
    },
    {
      agent: 'codex',
      model: 'gpt-6-luna',
      projectId: 'p1',
      project: 'Proyecto',
      conversationId: 'c2',
      conversation: 'Conversación Codex',
      runs: 2,
      completed: 2,
      failed: 0,
      cancelled: 0,
      interrupted: 0,
      running: 0,
      legacy: 0,
      partial: 0,
      durationMs: 6000,
      durationCount: 2,
      inputTokens: 400_000,
      inputCount: 2,
      freshInputTokens: 150_000,
      freshCount: 2,
      cachedInputTokens: 250_000,
      cacheReadCount: 2,
      cacheWriteInputTokens: null,
      cacheWriteCount: 0,
      outputTokens: 50_000,
      outputCount: 2,
      reportedUsd: null,
      reportedCount: 0,
      estimatedUsd: null,
      estimatedCount: 0,
    },
    {
      agent: 'google',
      model: 'gemini-4-neon-high',
      projectId: 'p1',
      project: 'Proyecto',
      conversationId: 'c3',
      conversation: 'Conversación Google',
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
  return { series, sums, models };
}

describe('UsageDashboard (rework 1.0.19)', () => {
  afterEach(() => {
    setLocale('es');
  });

  it('renderiza los 3 proveedores, excluye caché del total y calcula su ahorro API', () => {
    setLocale('es');
    const { series, sums, models } = sampleData();
    const html = renderToStaticMarkup(
      <StatsBody period="24h" buckets={series.buckets} grain={series.grain} sums={sums} models={models} />,
    );

    // Presencia de los 3 proveedores en barra segmentada, gráfica SVG y filas
    expect(html).toContain('data-series="claude"');
    expect(html).toContain('data-series="codex"');
    expect(html).toContain('data-series="google"');
    expect(html).toContain('Claude');
    expect(html).toContain('Codex');
    expect(html).toContain('Google');
    expect(html).toContain('stats-share-bar');
    expect(html).toContain('stats-svg');

    // Total efectivo sin caché: Claude 250k + Codex 200k + Google 600k = 1.05M -> 1.1 M
    // Google individual: 500k + 100k = 600 k (nunca 1.6 M)
    expect(html).toContain('600 k');
    expect(html).not.toContain('1.6 M');
    // Caché total aparte: 1M + 250k + 1M = 2.25M -> 2.3 M
    expect(html).toContain('2.3 M caché aparte');

    // Equivalente API total: Haiku (0.2*0.1 + 1*0.01 + 0.05*0.5 = 0.055) + Luna (0.15*0.1 + 0.25*0.01 + 0.05*0.5 = 0.0425) + Neon (3.15) = 3.2475
    expect(html).toContain(insightCost(3.2475));
    // Ahorro por caché total: Claude 0.09 + Codex 0.0225 + Google 2.85 = 2.9625
    expect(html).toContain(insightCost(2.9625));
    expect(html).toContain('Orientativo');
    expect(html).toContain('Tarifas (07/12/2026)');

    // Orden de modelos por consumo efectivo: gemini-4-neon-high (600k) -> claude-haiku-5-5 (250k) -> gpt-6-luna (200k)
    const idxGoogle = html.indexOf('gemini-4-neon-high');
    const idxClaude = html.indexOf('claude-haiku-5-5');
    const idxCodex = html.indexOf('gpt-6-luna');
    expect(idxGoogle).toBeGreaterThan(-1);
    expect(idxClaude).toBeGreaterThan(idxGoogle);
    expect(idxCodex).toBeGreaterThan(idxClaude);
  });

  it('alterna la vista entre Tokens efectivos y Coste API ($)', () => {
    setLocale('es');
    const { series, sums, models } = sampleData();
    const htmlTokens = renderToStaticMarkup(
      <StatsBody period="24h" buckets={series.buckets} grain={series.grain} sums={sums} models={models} metric="tokens" />,
    );
    const htmlCost = renderToStaticMarkup(
      <StatsBody period="24h" buckets={series.buckets} grain={series.grain} sums={sums} models={models} metric="cost" />,
    );

    expect(htmlTokens).toContain('data-metric="tokens"');
    expect(htmlTokens).toContain('Evolución de tokens efectivos');
    expect(htmlCost).toContain('data-metric="cost"');
    expect(htmlCost).toContain('Evolución de coste API ($)');
  });

  it('oculta la tabla de tarifas por defecto y la muestra al desplegarla con fecha 07/12/2026', () => {
    setLocale('es');
    const { series, sums, models } = sampleData();
    const closed = renderToStaticMarkup(
      <StatsBody period="24h" buckets={series.buckets} grain={series.grain} sums={sums} models={models} initialRatesOpen={false} />,
    );
    const opened = renderToStaticMarkup(
      <StatsBody period="24h" buckets={series.buckets} grain={series.grain} sums={sums} models={models} initialRatesOpen />,
    );

    expect(closed).not.toContain('Tarifas API de referencia (07/12/2026)');
    expect(opened).toContain('Tarifas API de referencia (07/12/2026)');
    expect(opened).toContain('Claude Haiku 5.5');
    expect(opened).toContain('GPT-6 Luna');
    expect(opened).toContain('Gemini 4 Neon');
  });

  it('traduce la vista de Estadísticas al inglés y al español', () => {
    const { series, sums, models } = sampleData();

    setLocale('en');
    const enHtml = renderToStaticMarkup(
      <StatsBody period="24h" buckets={series.buckets} grain={series.grain} sums={sums} models={models} initialRatesOpen />,
    );
    expect(enHtml).toContain('Effective tokens');
    expect(enHtml).toContain('API-rate equivalent');
    expect(enHtml).toContain('Indicative');
    expect(enHtml).toContain('Cache savings');
    expect(enHtml).toContain('Comparison by provider');
    expect(enHtml).toContain('Models used');
    expect(enHtml).toContain('Reference API rates (07/12/2026)');

    setLocale('es');
    const esHtml = renderToStaticMarkup(
      <StatsBody period="24h" buckets={series.buckets} grain={series.grain} sums={sums} models={models} />,
    );
    expect(esHtml).toContain('Tokens efectivos');
    expect(esHtml).toContain('Equivalente en tarifa API');
    expect(esHtml).toContain('Orientativo');
    expect(esHtml).toContain('Ahorro por caché');
    expect(esHtml).toContain('Comparativa por proveedor');
    expect(esHtml).toContain('Modelos utilizados');
  });

  it('muestra el estado vacío cuando no hay actividad en el periodo', () => {
    setLocale('es');
    const now = Date.UTC(2026, 11, 7, 15, 0);
    const series = buildSeries([], '7d', now);
    const sums = totals(series.buckets);
    const html = renderToStaticMarkup(
      <StatsBody period="7d" buckets={series.buckets} grain={series.grain} sums={sums} models={[]} />,
    );

    expect(html).toContain('stats-empty');
    expect(html).toContain('Sin actividad en los últimos 7 días');
  });
});
