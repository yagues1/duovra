import { Activity, ChevronDown, RefreshCw } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { fmt, tr, useTr } from '../../i18n';
import { fmtDuration, fmtTokens } from '../../lib/format';
import { insightCost, insightNumber, type InsightUsageRow, type UsageScope } from '../../lib/insights';
import { api, errorText } from '../../lib/ipc';
import { PRICING_AS_OF, PRICING_SOURCES, RATES } from '../../lib/pricing';
import { PROVIDER_IDS, PROVIDERS } from '../../lib/providers';
import {
  apiCostSummary, bucketApiCosts, bucketLabel, buildSeries, cacheTokens, formatPricingDate,
  modelBreakdown, PERIODS, providerBreakdown, timelineQuery, topProvider, totals as sumTotals, usedTokens,
  type Agg, type ApiCostSummary, type Bucket, type Grain, type ModelStat, type Period,
  type ProviderStat, type StatsMetric, type TimelineRow,
} from '../../lib/stats';
import type { AgentId, UsageRow } from '../../lib/types';
import { useStore } from '../../state/store';
import { Segmented } from '../ui/Controls';
import { GeminiLogoDefs, GeminiLogoShape, PROVIDER_LOGO_PATH } from '../ui/ProviderLogo';

const PERIOD_DAYS: Record<Period, UsageScope['days'] | 1> = { '24h': 1, '7d': 7, '30d': 30, all: null };

const periodEmpty = (p: Period) => ({
  '24h': tr('Sin actividad en las últimas 24 horas'),
  '7d': tr('Sin actividad en los últimos 7 días'),
  '30d': tr('Sin actividad en los últimos 30 días'),
  all: tr('Sin actividad en todo el historial'),
})[p];

/**
 * Estadísticas: vista ejecutiva de consumo, ahorro por caché, evolución temporal en SVG
 * y desglose por proveedor (`Claude`, `Codex`, `Google`) y modelo. La caché nunca infla el
 * recuento principal y el equivalente en tarifa API se señala siempre como orientativo.
 */
export function UsageDashboard() {
  useTr();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const dialog = heading.current?.closest('dialog');
    if (dialog?.open) return;
    queueMicrotask(() => heading.current?.focus({ preventScroll: true }));
  }, []);

  const activeCount = useStore((s) => Object.keys(s.runs).length);
  const [period, setPeriod] = useState<Period>('7d');
  const [metric, setMetric] = useState<StatsMetric>('tokens');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ period: Period; now: number; rows: TimelineRow[]; models: InsightUsageRow[]; error?: string }>();

  useEffect(() => {
    let active = true;
    const now = Date.now();
    void Promise.all([
      api.insightsTimeline(timelineQuery(period, now)),
      api.insightsUsage({ days: PERIOD_DAYS[period] as UsageScope['days'], projectId: null, conversationId: null }),
    ]).then(
      ([rows, models]) => { if (active) setResult({ period, now, rows, models }); },
      (error) => { if (active) setResult({ period, now, rows: [], models: [], error: errorText(error) }); },
    );
    return () => { active = false; };
  }, [period, revision, activeCount]);

  const current = result?.period === period ? result : undefined;
  const series = useMemo(() => current ? buildSeries(current.rows, period, current.now) : null, [current, period]);
  const sums = useMemo(() => series ? sumTotals(series.buckets) : null, [series]);

  return (
    <>
      <header className="settings-section-head">
        <span className="settings-section-icon" aria-hidden><Activity size={20} /></span>
        <div className="min-w-0">
          <h2 ref={heading} tabIndex={-1}>{tr('Estadísticas')}</h2>
          <p>{tr('Actividad y consumo de todos los proyectos registrados en Duovra en este equipo.')}</p>
        </div>
      </header>
      <div className="stats-toolbar">
        <Segmented
          id="stats-period"
          label={tr('Periodo')}
          value={period}
          onChange={(value) => setPeriod(value as Period)}
          options={PERIODS.map((p) => ({ value: p.id, label: p.label }))}
        />
        <div className="stats-toolbar-right">
          <Segmented
            id="stats-metric"
            label={tr('Métrica principal')}
            value={metric}
            onChange={(value) => setMetric(value as StatsMetric)}
            options={[
              { value: 'tokens', label: tr('Tokens efectivos') },
              { value: 'cost', label: tr('Coste API ($)') },
            ]}
          />
          <button
            type="button"
            className="btn-icon"
            aria-label={tr('Actualizar estadísticas')}
            data-tip={tr('Actualizar')}
            onClick={() => setRevision((n) => n + 1)}
          >
            <RefreshCw size={15} aria-hidden />
          </button>
        </div>
      </div>
      {!current || !series || !sums ? (
        <p className="insight-note" role="status">{tr('Cargando estadísticas…')}</p>
      ) : current.error ? (
        <p className="insight-note" role="status">{current.error}</p>
      ) : (
        <StatsBody
          period={period}
          buckets={series.buckets}
          grain={series.grain}
          sums={sums}
          models={current.models}
          metric={metric}
        />
      )}
      <LegacyUsage />
    </>
  );
}

export function StatsBody({
  period,
  buckets,
  grain,
  sums,
  models,
  metric = 'tokens',
  initialRatesOpen = false,
}: {
  period: Period;
  buckets: Bucket[];
  grain: Grain;
  sums: Record<AgentId | 'all', Agg>;
  models: InsightUsageRow[];
  metric?: StatsMetric;
  initialRatesOpen?: boolean;
}) {
  useTr();
  const [ratesOpen, setRatesOpen] = useState(initialRatesOpen);
  const ratesPanelId = useId();
  const all = sums.all;
  const effective = usedTokens(all);
  const cache = cacheTokens(all);

  const cost = useMemo(() => apiCostSummary(models), [models]);
  const providers = useMemo(() => providerBreakdown(sums, cost), [sums, cost]);
  const leader = useMemo(() => topProvider(providers), [providers]);
  const modelList = useMemo(() => modelBreakdown(models), [models]);

  if (!all.runs) {
    return (
      <div className="stats-empty" role="status">
        <svg className="stats-empty-glyph" viewBox="0 0 64 36" width="64" height="36" aria-hidden>
          <rect x="6" y="20" width="9" height="12" rx="2.5" />
          <rect x="20" y="12" width="9" height="20" rx="2.5" />
          <rect x="34" y="6" width="9" height="26" rx="2.5" />
          <rect x="48" y="16" width="9" height="16" rx="2.5" />
        </svg>
        <strong>{periodEmpty(period)}</strong>
        <p>{tr('Las ejecuciones de Claude Code, Codex y Google aparecerán aquí en cuanto terminen.')}</p>
      </div>
    );
  }

  const freshPct = effective.value > 0 ? Math.round((all.fresh.value / effective.value) * 100) : 0;
  const outputPct = effective.value > 0 ? Math.max(0, 100 - freshPct) : 0;
  const successPct = all.runs ? Math.round((all.completed / all.runs) * 100) : null;
  const avgMs = all.duration.count ? all.duration.value / all.duration.count : null;
  const pricingDate = formatPricingDate(PRICING_AS_OF);

  const leaderShare = leader
    ? (metric === 'cost' && leader.costShare > 0 ? leader.costShare : leader.tokenShare > 0 ? leader.tokenShare : leader.runShare)
    : 0;

  return (
    <div className="stats-dashboard" data-metric={metric}>
      <section className="stats-kpis" aria-label={tr('Resumen del periodo')}>
        <article className="stats-kpi">
          <div className="stats-kpi-head">
            <span className="stats-kpi-label">{tr('Tokens efectivos')}</span>
          </div>
          <strong className="stats-kpi-value">{effective.count ? fmtTokens(effective.value) : '—'}</strong>
          {effective.value > 0 ? (
            <>
              <div className="stats-kpi-split" aria-hidden>
                <span data-part="fresh" style={{ width: `${freshPct}%` }} />
                <span data-part="output" style={{ width: `${outputPct}%` }} />
              </div>
              <small className="stats-kpi-sub">
                {tr('{fresh} entrada · {output} salida', {
                  fresh: fmtTokens(all.fresh.value),
                  output: fmtTokens(all.output.value),
                })}
              </small>
            </>
          ) : (
            <small className="stats-kpi-sub">{tr('Sin desglose de tokens')}</small>
          )}
        </article>

        <article className="stats-kpi">
          <div className="stats-kpi-head">
            <span className="stats-kpi-label">{tr('Equivalente en tarifa API')}</span>
            <span className="stats-pill-subtle">{tr('Orientativo')}</span>
          </div>
          <strong className="stats-kpi-value">{cost.priced ? `≈ ${insightCost(cost.usd)}` : '—'}</strong>
          <div className="stats-kpi-foot">
            <button
              type="button"
              className="stats-rates-trigger"
              aria-expanded={ratesOpen}
              aria-controls={ratesPanelId}
              onClick={() => setRatesOpen((v) => !v)}
            >
              <span>{tr('Tarifas ({date})', { date: pricingDate })}</span>
              <ChevronDown size={13} className="stats-rates-chevron" data-open={ratesOpen || undefined} aria-hidden />
            </button>
          </div>
        </article>

        <article className="stats-kpi">
          <div className="stats-kpi-head">
            <span className="stats-kpi-label">{tr('Ahorro por caché')}</span>
          </div>
          <strong className={`stats-kpi-value${cost.priced > 0 && cost.savedUsd > 0 ? ' is-savings' : ''}`}>
            {cost.priced > 0 && cache.value > 0 ? `≈ ${insightCost(cost.savedUsd)}` : '—'}
          </strong>
          <small className="stats-kpi-sub">
            {cache.value > 0
              ? tr('{total} caché aparte ({read} lectura)', {
                  total: fmtTokens(cache.value),
                  read: fmtTokens(all.cacheRead.value),
                })
              : tr('Sin tokens de caché')}
          </small>
        </article>

        <article className="stats-kpi">
          <div className="stats-kpi-head">
            <span className="stats-kpi-label">{tr('Turnos registrados')}</span>
          </div>
          <div className="stats-kpi-inline">
            <strong className="stats-kpi-value">{insightNumber(all.runs)}</strong>
            {leader && (
              <span className="stats-top-provider" data-series={leader.agent}>
                <ProviderIcon agent={leader.agent} size={13} />
                <span>{PROVIDERS[leader.agent].short}</span>
                <span className="stats-top-share">{fmtShare(leaderShare)}</span>
              </span>
            )}
          </div>
          <small className="stats-kpi-sub">
            {successPct != null ? tr('{p} % completados', { p: successPct }) : tr('Sin estado')}
            {avgMs != null ? ` · ${fmtWorkTime(avgMs)} ${tr('de media')}` : ''}
          </small>
        </article>
      </section>

      {ratesOpen && (
        <PricingReferenceDrawer
          id={ratesPanelId}
          pricingDate={pricingDate}
          excluded={cost.excluded}
        />
      )}

      <EvolutionChart
        buckets={buckets}
        grain={grain}
        metric={metric}
        cost={cost}
      />

      <ProviderComparison
        providers={providers}
        metric={metric}
      />

      <ModelUsageList models={modelList} />
    </div>
  );
}

function PricingReferenceDrawer({ id, pricingDate, excluded }: { id: string; pricingDate: string; excluded: number }) {
  return (
    <section id={id} className="stats-section stats-rates-drawer" aria-label={tr('Tarifas API de referencia ({date})', { date: pricingDate })}>
      <div className="stats-section-head">
        <div>
          <h3>{tr('Tarifas API de referencia ({date})', { date: pricingDate })}</h3>
          <p className="stats-section-note">
            {tr('Estimación orientativa por millón de tokens (sin suscripción ni descuentos).')}
            {excluded > 0 ? ` ${tr('{n} turnos sin tarifa o desglose quedan fuera.', { n: excluded })}` : ''}
          </p>
        </div>
        <div className="stats-sources">
          {PROVIDER_IDS.map((agent) => (
            <a key={agent} className="stats-source-link" href={PRICING_SOURCES[agent]} target="_blank" rel="noreferrer">
              <ProviderIcon agent={agent} size={12} />
              <span>{PROVIDERS[agent].short}</span>
            </a>
          ))}
        </div>
      </div>
      <div className="table-scroll usage-scroll stats-rates-scroll" tabIndex={0} role="region" aria-label={tr('Tabla de tarifas API de referencia')}>
        <table className="usage-table">
          <thead>
            <tr>
              <th scope="col">{tr('Proveedor y modelo')}</th>
              <th scope="col">{tr('Entrada')}</th>
              <th scope="col">{tr('Lectura caché')}</th>
              <th scope="col">{tr('Escritura caché')}</th>
              <th scope="col">{tr('Salida')}</th>
            </tr>
          </thead>
          <tbody>
            {RATES.map((rate) => (
              <tr key={`${rate.agent}-${rate.label}`}>
                <th scope="row">
                  <span className="stats-model-cell">
                    <span className="stats-swatch" data-series={rate.agent} aria-hidden />
                    <span>{rate.label}</span>
                  </span>
                </th>
                <td>{fmtRateUsd(rate.input)}</td>
                <td>{fmtRateUsd(rate.cachedInput)}</td>
                <td>{rate.cacheWrite > 0 ? fmtRateUsd(rate.cacheWrite) : '—'}</td>
                <td>{fmtRateUsd(rate.output)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Gráfica SVG interactiva de barras apiladas por proveedor en tokens efectivos o coste API ($). */
function EvolutionChart({
  buckets,
  grain,
  metric,
  cost,
}: {
  buckets: Bucket[];
  grain: Grain;
  metric: StatsMetric;
  cost: ApiCostSummary;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const bucketCosts = useMemo(() => bucketApiCosts(buckets, cost), [buckets, cost]);

  useEffect(() => {
    setActiveIndex(null);
  }, [buckets, metric]);

  const valueOf = (index: number, agent: AgentId): number =>
    metric === 'cost' ? bucketCosts[index][agent] : usedTokens(buckets[index].agents[agent]).value;

  const totalOf = (index: number): number =>
    PROVIDER_IDS.reduce((sum, agent) => sum + valueOf(index, agent), 0);

  const maxRaw = buckets.reduce((max, _, index) => Math.max(max, totalOf(index)), 0);
  const top = metric === 'cost' ? niceMax(maxRaw, 0.01) : niceMax(maxRaw, 4);
  const hasChartData = maxRaw > 0;

  // Geometría SVG estable
  const width = 640;
  const height = 216;
  const padLeft = 48;
  const padRight = 10;
  const padTop = 12;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const baseY = padTop + plotH;

  const colW = buckets.length > 0 ? plotW / buckets.length : plotW;
  const barW = Math.max(4, Math.min(26, colW * 0.64));
  const every = Math.max(1, Math.ceil(buckets.length / (grain === 'hour' ? 8 : 9)));
  const yTicks = [1, 0.5, 0];

  const handleKeyDown = (event: KeyboardEvent<SVGGElement>, index: number) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setActiveIndex((index + 1) % buckets.length);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setActiveIndex((index - 1 + buckets.length) % buckets.length);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(buckets.length - 1);
    } else if (event.key === 'Escape') {
      setActiveIndex(null);
    }
  };

  const activeBucket = activeIndex != null ? buckets[activeIndex] : null;
  const activeRatio = activeIndex != null && buckets.length > 0 ? (activeIndex + 0.5) / buckets.length : 0.5;
  const tipAlign = activeRatio < 0.24 ? 'start' : activeRatio > 0.76 ? 'end' : 'center';

  const chartTitle = metric === 'cost' ? tr('Evolución de coste API ($)') : tr('Evolución de tokens efectivos');
  const chartAria = metric === 'cost'
    ? (grain === 'hour' ? tr('Coste API por hora') : grain === 'day' ? tr('Coste API por día') : grain === 'week' ? tr('Coste API por semana') : tr('Coste API por mes'))
    : (grain === 'hour' ? tr('Tokens efectivos por hora') : grain === 'day' ? tr('Tokens efectivos por día') : grain === 'week' ? tr('Tokens efectivos por semana') : tr('Tokens efectivos por mes'));

  return (
    <section className="stats-section" aria-labelledby="stats-evolution-title">
      <div className="stats-section-head">
        <div>
          <h3 id="stats-evolution-title">{chartTitle}</h3>
          <p className="stats-section-note">
            {metric === 'cost'
              ? tr('Reparto orientativo por periodo a tarifa API vigente.')
              : tr('Entrada fresca más salida por periodo; la caché queda excluida.')}
          </p>
        </div>
        <ul className="stats-legend" aria-label={tr('Proveedores')}>
          {PROVIDER_IDS.map((agent) => (
            <li key={agent}>
              <span className="stats-swatch" data-series={agent} aria-hidden />
              <span>{PROVIDERS[agent].short}</span>
            </li>
          ))}
        </ul>
      </div>

      {!hasChartData ? (
        <div className="stats-chart-empty" role="status">
          {metric === 'cost'
            ? tr('No hay modelos con tarifa API de referencia en este periodo.')
            : tr('Los proveedores no registraron desglose de tokens efectivos en este periodo.')}
        </div>
      ) : (
        <div className="stats-chart-wrap" onPointerLeave={() => setActiveIndex(null)}>
          <svg
            className="stats-svg"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={chartAria}
          >
            {yTicks.map((ratio) => {
              const y = padTop + plotH * (1 - ratio);
              const val = top * ratio;
              return (
                <g key={ratio}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    className={ratio === 0 ? 'stats-svg-baseline' : 'stats-svg-grid'}
                  />
                  <text x={padLeft - 8} y={y + 3.5} textAnchor="end" className="stats-svg-y">
                    {metric === 'cost' ? fmtUsdAxis(val) : fmtTokens(Math.round(val))}
                  </text>
                </g>
              );
            })}

            {buckets.map((bucket, i) => {
              const x0 = padLeft + i * colW;
              const cx = x0 + colW / 2;
              const barX = cx - barW / 2;
              const isActive = activeIndex === i;

              const segments = PROVIDER_IDS
                .map((agent) => ({ agent, value: valueOf(i, agent) }))
                .filter((s) => s.value > 0);

              let cursorY = baseY;
              const gap = 1.5;

              const totalVal = totalOf(i);
              const bucketTotalLabel = metric === 'cost'
                ? (totalVal > 0 ? `≈ ${insightCost(totalVal)}` : '—')
                : (totalVal > 0 ? fmtTokens(totalVal) : '0');

              return (
                <g
                  key={bucket.start}
                  className="stats-bar-group"
                  role="button"
                  tabIndex={0}
                  data-active={isActive || undefined}
                  aria-label={`${bucketLabel(bucket.start, grain)}: ${bucketTotalLabel}`}
                  onPointerEnter={() => setActiveIndex(i)}
                  onFocus={() => setActiveIndex(i)}
                  onBlur={() => setActiveIndex((prev) => (prev === i ? null : prev))}
                  onKeyDown={(event) => handleKeyDown(event, i)}
                >
                  <rect
                    x={x0}
                    y={padTop}
                    width={colW}
                    height={plotH}
                    rx="4"
                    className="stats-svg-hit"
                  />
                  {segments.map((seg, segIdx) => {
                    const rawH = (seg.value / top) * plotH;
                    const segH = Math.max(2.5, rawH);
                    const y = Math.max(padTop, cursorY - segH);
                    const actualH = Math.max(1.5, cursorY - y);
                    cursorY = y - (segIdx < segments.length - 1 ? gap : 0);
                    return (
                      <rect
                        key={seg.agent}
                        x={barX}
                        y={y}
                        width={barW}
                        height={actualH}
                        rx="2"
                        className="stats-svg-bar"
                        data-series={seg.agent}
                      />
                    );
                  })}
                  {(i % every === 0 || i === buckets.length - 1) && !(i !== buckets.length - 1 && (buckets.length - 1 - i) < Math.ceil(every * 0.6)) && (
                    <text x={cx} y={height - 6} textAnchor="middle" className="stats-svg-x">
                      {shortLabel(bucket.start, grain)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {activeBucket && activeIndex != null && (
            <div
              className="stats-tip surface-popup"
              role="status"
              data-align={tipAlign}
              style={{ left: `calc(${padLeft / width * 100}% + ${(activeIndex + 0.5) / buckets.length * (plotW / width * 100)}%)` }}
            >
              <div className="stats-tip-head">
                <strong>{bucketLabel(activeBucket.start, grain)}</strong>
                <span className="stats-tip-total">
                  {metric === 'cost'
                    ? (totalOf(activeIndex) > 0 ? `≈ ${insightCost(totalOf(activeIndex))}` : '—')
                    : fmtTokens(totalOf(activeIndex))}
                </span>
              </div>
              <div className="stats-tip-rows">
                {PROVIDER_IDS.filter((agent) => activeBucket.agents[agent].runs > 0 || valueOf(activeIndex, agent) > 0).map((agent) => {
                  const agg = activeBucket.agents[agent];
                  const effVal = usedTokens(agg).value;
                  const costVal = bucketCosts[activeIndex][agent];
                  return (
                    <div key={agent} className="stats-tip-row">
                      <span className="stats-tip-agent">
                        <i className="stats-swatch" data-series={agent} aria-hidden />
                        <span>{PROVIDERS[agent].short}</span>
                      </span>
                      <span className="stats-tip-val">
                        {metric === 'cost'
                          ? (costVal > 0 ? `≈ ${insightCost(costVal)}` : '—')
                          : fmtTokens(effVal)}
                      </span>
                      <span className="stats-tip-meta">
                        {agg.runs === 1 ? tr('1 turno') : tr('{n} turnos', { n: agg.runs })}
                      </span>
                    </div>
                  );
                })}
                {PROVIDER_IDS.every((agent) => activeBucket.agents[agent].runs === 0) && (
                  <span className="stats-tip-empty">{tr('Sin actividad')}</span>
                )}
              </div>
              {(() => {
                const bucketCache = PROVIDER_IDS.reduce((s, a) => s + cacheTokens(activeBucket.agents[a]).value, 0);
                const bucketTokens = PROVIDER_IDS.reduce((s, a) => s + usedTokens(activeBucket.agents[a]).value, 0);
                const bucketCost = PROVIDER_IDS.reduce((s, a) => s + bucketCosts[activeIndex][a], 0);
                return (
                  <div className="stats-tip-foot">
                    <span>
                      {metric === 'cost'
                        ? tr('Tokens efectivos: {tokens}', { tokens: fmtTokens(bucketTokens) })
                        : (bucketCost > 0 ? tr('Coste API: {cost}', { cost: `≈ ${insightCost(bucketCost)}` }) : tr('Sin tarifa API'))}
                    </span>
                    {bucketCache > 0 && (
                      <span>{tr('Caché aparte: {tokens}', { tokens: fmtTokens(bucketCache) })}</span>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      <details className="stats-table-toggle">
        <summary>{tr('Ver tabla por intervalo')}</summary>
        <div className="table-scroll usage-scroll" tabIndex={0} role="region" aria-label={tr('Actividad por intervalo')}>
          <table className="usage-table">
            <thead>
              <tr>
                <th scope="col">{tr('Intervalo')}</th>
                {PROVIDER_IDS.map((a) => <th key={a} scope="col">{PROVIDERS[a].short}</th>)}
                <th scope="col">{tr('Caché aparte')}</th>
                <th scope="col">{tr('Coste API')}</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((b, i) => {
                const activeRuns = PROVIDER_IDS.reduce((s, a) => s + b.agents[a].runs, 0);
                if (!activeRuns) return null;
                const bCache = PROVIDER_IDS.reduce((s, a) => s + cacheTokens(b.agents[a]).value, 0);
                const bCost = PROVIDER_IDS.reduce((s, a) => s + bucketCosts[i][a], 0);
                return (
                  <tr key={b.start}>
                    <th scope="row">{bucketLabel(b.start, grain)}</th>
                    {PROVIDER_IDS.map((a) => (
                      <td key={a}>{usedTokens(b.agents[a]).value > 0 ? fmtTokens(usedTokens(b.agents[a]).value) : b.agents[a].runs ? `${b.agents[a].runs} t.` : '—'}</td>
                    ))}
                    <td>{bCache > 0 ? fmtTokens(bCache) : '—'}</td>
                    <td>{bCost > 0 ? `≈ ${insightCost(bCost)}` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

/** Comparativa visual entre Claude, Codex y Google con barra segmentada global y desglose sin caché. */
function ProviderComparison({ providers, metric }: { providers: ProviderStat[]; metric: StatsMetric }) {
  const maxEffective = Math.max(1, ...providers.map((p) => p.effectiveTokens));
  const hasAnyCostShare = providers.some((p) => p.costShare > 0);
  const hasAnyTokenShare = providers.some((p) => p.tokenShare > 0);

  const shareOf = (p: ProviderStat) => {
    if (metric === 'cost' && hasAnyCostShare) return p.costShare;
    if (hasAnyTokenShare) return p.tokenShare;
    return p.runShare;
  };

  return (
    <section className="stats-section" aria-labelledby="stats-providers-title">
      <div className="stats-section-head">
        <div>
          <h3 id="stats-providers-title">{tr('Comparativa por proveedor')}</h3>
          <p className="stats-section-note">
            {metric === 'cost' && hasAnyCostShare
              ? tr('Cuota de coste API y consumo efectivo (entrada fresca + salida).')
              : tr('Reparto de tokens efectivos entre Claude, Codex y Google.')}
          </p>
        </div>
        <div className="stats-part-legend" aria-hidden>
          <span><i className="stats-part-chip" data-part="fresh" />{tr('Entrada fresca')}</span>
          <span><i className="stats-part-chip" data-part="output" />{tr('Salida')}</span>
        </div>
      </div>

      <div className="stats-share-wrap">
        <div className="stats-share-bar" role="img" aria-label={tr('Reparto global por proveedor')}>
          {providers.map((p) => {
            const share = shareOf(p);
            if (share <= 0) return null;
            return (
              <span
                key={p.agent}
                className="stats-share-seg"
                data-series={p.agent}
                style={{ width: `${share}%` }}
                title={`${PROVIDERS[p.agent].short} · ${fmtShare(share)}`}
              />
            );
          })}
        </div>
        <div className="stats-share-pills">
          {providers.map((p) => (
            <span key={p.agent} className="stats-share-pill">
              <span className="stats-swatch" data-series={p.agent} aria-hidden />
              <span>{PROVIDERS[p.agent].short}</span>
              <strong>{fmtShare(shareOf(p))}</strong>
            </span>
          ))}
        </div>
      </div>

      <ul className="stats-provider-list">
        {providers.map((p) => {
          const share = shareOf(p);
          const barWidth = p.effectiveTokens > 0 ? Math.max(2, (p.effectiveTokens / maxEffective) * 100) : 0;
          const freshFlex = p.freshTokens;
          const outputFlex = p.outputTokens;
          return (
            <li key={p.agent} className="stats-provider-row" data-empty={!p.runs || undefined}>
              <div className="stats-provider-id">
                <ProviderIcon agent={p.agent} size={16} />
                <div className="stats-provider-name-wrap">
                  <span className="stats-provider-name">{PROVIDERS[p.agent].short}</span>
                  <span className="stats-provider-runs">
                    {p.runs === 1 ? tr('1 turno') : tr('{n} turnos', { n: p.runs })}
                  </span>
                </div>
                <span className="stats-provider-pct">{fmtShare(share)}</span>
              </div>

              <div className="stats-provider-bar-col">
                <div className="stats-provider-track">
                  {barWidth > 0 && (
                    <div
                      className="stats-provider-bar"
                      data-series={p.agent}
                      style={{ width: `${barWidth}%` }}
                    >
                      {freshFlex > 0 && (
                        <span
                          data-part="fresh"
                          style={{ flexGrow: freshFlex }}
                          title={`${tr('Entrada fresca')}: ${insightNumber(p.freshTokens)}`}
                        />
                      )}
                      {outputFlex > 0 && (
                        <span
                          data-part="output"
                          style={{ flexGrow: outputFlex }}
                          title={`${tr('Salida')}: ${insightNumber(p.outputTokens)}`}
                        />
                      )}
                    </div>
                  )}
                </div>
                <div className="stats-provider-sub">
                  {p.hasTokenData
                    ? tr('{fresh} entrada · {output} salida', {
                        fresh: fmtTokens(p.freshTokens),
                        output: fmtTokens(p.outputTokens),
                      })
                    : tr('Sin desglose de tokens')}
                </div>
              </div>

              <div className="stats-provider-metrics">
                <div className="stats-provider-metric">
                  <span>{tr('Efectivos')}</span>
                  <strong>{p.hasTokenData ? fmtTokens(p.effectiveTokens) : '—'}</strong>
                </div>
                <div className="stats-provider-metric">
                  <span>{tr('Caché aparte')}</span>
                  <strong>{p.cacheTokens > 0 ? fmtTokens(p.cacheTokens) : '—'}</strong>
                </div>
                <div className="stats-provider-metric">
                  <span>{tr('Coste API')}</span>
                  <strong>{p.apiCostUsd != null ? `≈ ${insightCost(p.apiCostUsd)}` : '—'}</strong>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Desglose visual por modelos ordenado descendentemente por tokens efectivos. */
function ModelUsageList({ models }: { models: ModelStat[] }) {
  if (!models.length) return null;
  const maxTokens = Math.max(0, ...models.map((m) => m.effectiveTokens));
  const maxRuns = Math.max(1, ...models.map((m) => m.runs));

  return (
    <section className="stats-section" aria-labelledby="stats-models-title">
      <div className="stats-section-head">
        <div className="stats-models-heading">
          <h3 id="stats-models-title">{tr('Modelos utilizados')}</h3>
          <span className="stats-count-pill">{models.length}</span>
        </div>
        <span className="stats-section-note">{tr('Ordenados por consumo efectivo')}</span>
      </div>
      <ul className="stats-model-list">
        {models.map((m) => {
          const pct = maxTokens > 0
            ? (m.effectiveTokens > 0 ? Math.max(2, (m.effectiveTokens / maxTokens) * 100) : 0)
            : Math.max(2, (m.runs / maxRuns) * 100);
          return (
            <li key={m.id} className="stats-model-row">
              <div className="stats-model-name">
                <span className="stats-swatch" data-series={m.agent} aria-hidden />
                <span className="stats-model-label">{m.model ?? tr('Modelo desconocido')}</span>
              </div>
              <div className="stats-model-track">
                {pct > 0 && (
                  <span
                    className="stats-model-fill"
                    data-series={m.agent}
                    style={{ width: `${pct}%` }}
                  />
                )}
              </div>
              <div className="stats-model-stats">
                <span className="stats-model-runs">
                  {m.runs === 1 ? tr('1 turno') : tr('{n} turnos', { n: m.runs })}
                </span>
                <span className="stats-model-tokens">
                  {m.hasTokenData ? fmtTokens(m.effectiveTokens) : '—'}
                </span>
                <span className="stats-model-cost">
                  {m.apiCostUsd != null ? `≈ ${insightCost(m.apiCostUsd)}` : '—'}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ProviderIcon({ agent, size = 15 }: { agent: AgentId; size?: number }) {
  const uid = useId().replace(/:/g, '');
  const gradId = `stats-gem-${uid}`;
  return (
    <svg className="stats-provider-icon" data-agent={agent} viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      {agent === 'google' ? (
        <>
          <defs><GeminiLogoDefs id={gradId} /></defs>
          <GeminiLogoShape id={gradId} />
        </>
      ) : (
        <path d={PROVIDER_LOGO_PATH[agent]} fill="currentColor" />
      )}
    </svg>
  );
}

function LegacyUsage() {
  useTr();
  const [rows, setRows] = useState<UsageRow[]>();
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    if (!opened) return;
    let active = true;
    void api.usageSummary(0).then(
      (r) => { if (active) setRows(r.rows); },
      (e) => { if (active) setError(errorText(e)); },
    );
    return () => { active = false; };
  }, [opened]);

  return (
    <details className="usage-legacy" onToggle={(event) => setOpened(event.currentTarget.open)}>
      <summary>{tr('Registro anterior')}</summary>
      <p className="insight-note">
        {tr('Totales históricos guardados por agente y modelo. Se conservan con la cobertura original, fuera de las sumas anteriores.')}
      </p>
      {error ? (
        <p className="insight-note" role="status">{error}</p>
      ) : !rows ? (
        <p className="insight-note" role="status">{tr('Cargando registro…')}</p>
      ) : !rows.length ? (
        <p className="insight-note">{tr('El registro anterior está vacío.')}</p>
      ) : (
        <div className="table-scroll usage-scroll" tabIndex={0} role="region" aria-label={tr('Tabla del registro anterior')}>
          <table className="usage-table">
            <caption className="sr-only">{tr('Registro anterior')}</caption>
            <thead>
              <tr>
                <th scope="col">{tr('Proveedor y modelo')}</th>
                <th scope="col">{tr('Registros')}</th>
                <th scope="col">{tr('Entrada')}</th>
                <th scope="col">{tr('Lectura de caché')}</th>
                <th scope="col">{tr('Salida')}</th>
                <th scope="col">{tr('Coste est.')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={JSON.stringify([row.agent, row.model])}>
                  <th scope="row">
                    {PROVIDERS[row.agent].name}
                    <small>{row.model}</small>
                  </th>
                  <td>{insightNumber(row.runs)}</td>
                  <td>{insightNumber(row.inputTokens)}</td>
                  <td>{insightNumber(row.cachedInputTokens)}</td>
                  <td>{insightNumber(row.outputTokens)}</td>
                  <td>{insightCost(row.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}

/** Tiempo de trabajo legible: «79 h 21 min» en lugar de «4761 min 5 s». */
export function fmtWorkTime(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return fmtDuration(ms);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? tr('{h} h {m} min', { h, m }) : tr('{h} h', { h });
}

function shortLabel(start: number, grain: Grain): string {
  const d = new Date(start);
  if (grain === 'hour') return `${fmt.time(d, { hour: '2-digit' })} h`;
  if (grain === 'month') return fmt.date(d, { month: 'short' });
  return fmt.date(d, { day: 'numeric', month: grain === 'week' ? 'short' : undefined });
}

function niceMax(value: number, minStep = 4): number {
  if (value <= 0) return minStep;
  if (value < minStep && minStep >= 1) return minStep;
  const power = 10 ** Math.floor(Math.log10(value));
  const norm = value / power;
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m >= norm) ?? 10;
  return step * power;
}

function fmtUsdAxis(v: number): string {
  if (v <= 0) return '$0';
  if (v >= 100) return `$${Math.round(v)}`;
  if (v >= 1) return `$${v.toFixed(v % 1 === 0 ? 0 : 1)}`;
  if (v >= 0.01) return `$${v.toFixed(2)}`;
  return `$${v.toFixed(3)}`;
}

function fmtRateUsd(v: number): string {
  return `$${v >= 1 && Number.isInteger(v) ? v.toFixed(2) : v.toString()}`;
}

function fmtShare(pct: number): string {
  if (pct <= 0) return '0 %';
  if (pct < 1) return '<1 %';
  return `${Math.round(pct)} %`;
}
