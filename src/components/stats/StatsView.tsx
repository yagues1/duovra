/**
 * Estadísticas a pantalla completa (1.0.20, rediseño 1.0.21). Vista principal propia, a todo el ancho
 * (la lista de proyectos y conversaciones se oculta). El importe principal es siempre el coste real
 * con caché aplicado; la eficiencia de la caché es un dato secundario.
 *
 * - Fila superior: coste real (con sparkline), turnos completados, fiabilidad y eficiencia de caché.
 * - Fila central (2fr / 1fr): barras diarias por proveedor con guías, eje en $, leyenda interactiva y
 *   tooltip por día; donut de distribución por proveedor.
 * - Fila inferior (1fr / 1fr): comparativa por modelo; consumo por proyecto y herramientas.
 *
 * Todos los números pasan por `statsFormat` (máx. 2 decimales).
 */
import { ArrowDown, ArrowUp, ChartNoAxesCombined, RefreshCw, RotateCcw } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { fmt, tr, useTr } from '../../i18n';
import { api, errorText } from '../../lib/ipc';
import { AGENT_NAME } from '../../lib/format';
import { PROVIDER_IDS } from '../../lib/providers';
import { localOffset } from '../../lib/stats';
import { fmtDelta, fmtNum, fmtPct, fmtSeconds, fmtUsd } from '../../lib/statsFormat';
import {
  DEFAULT_FILTER, cacheEfficiency, dailySeries, kpiCards, modelRows, projectRanking, providerSplit, valueOf,
  type DayPoint, type KpiCard, type ModelSort, type StatsFilter, type StatsOverview, type StatsRange, type ToolCategory,
} from '../../lib/statsOverview';
import type { AgentId } from '../../lib/types';
import { useStore } from '../../state/store';
import { Segmented, Select } from '../ui/Controls';

const RANGES: { value: StatsRange; label: () => string }[] = [
  { value: 'today', label: () => tr('Hoy') },
  { value: '7d', label: () => tr('7 días') },
  { value: '30d', label: () => tr('30 días') },
  { value: 'all', label: () => tr('Todo') },
];

const TOOL_LABEL: Record<ToolCategory, () => string> = {
  terminal: () => tr('Terminal'),
  edit: () => tr('Edición de archivos'),
  read: () => tr('Lectura'),
  search: () => tr('Búsqueda'),
  web: () => tr('Web'),
  plan: () => tr('Plan y tareas'),
  subagent: () => tr('Subagentes'),
  orchestrator: () => tr('Orchestrator'),
  other: () => tr('Otras herramientas'),
};

export function StatsView() {
  useTr();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const projects = useStore((s) => s.projects);
  const activeRuns = useStore((s) => Object.keys(s.runs).length);
  const [filter, setFilter] = useState<StatsFilter>(DEFAULT_FILTER);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; data?: StatsOverview; error?: string }>();
  const key = JSON.stringify(filter) + revision;

  useEffect(() => {
    let alive = true;
    const now = Date.now();
    void api.statsOverview({
      range: filter.range, provider: filter.provider, projectId: filter.projectId, now, offsetMs: localOffset(now),
    }).then(
      (data) => { if (alive) setState({ key, data }); },
      (error) => { if (alive) setState({ key, error: errorText(error) }); },
    );
    return () => { alive = false; };
    // Al terminar una ejecución cambian los datos: se vuelve a leer.
  }, [key, activeRuns, filter]);

  const dirty = filter.range !== DEFAULT_FILTER.range || filter.provider !== DEFAULT_FILTER.provider || filter.projectId !== DEFAULT_FILTER.projectId;
  const data = state?.data;
  const loading = state?.key !== key;

  return (
    <section className="sv" aria-labelledby="sv-title">
      <header className="sv-head">
        <div className="sv-title">
          <ChartNoAxesCombined size={20} strokeWidth={1.6} aria-hidden />
          <h1 id="sv-title" ref={heading} tabIndex={-1}>{tr('Estadísticas')}</h1>
        </div>
        <div className="sv-filters" role="group" aria-label={tr('Filtros de estadísticas')}>
          <Segmented id="sv-range" label={tr('Periodo')} value={filter.range}
            onChange={(range) => setFilter((f) => ({ ...f, range }))}
            options={RANGES.map((r) => ({ value: r.value, label: r.label() }))} />
          <Select label={tr('Proyecto')} value={filter.projectId ?? ''} align="start"
            onChange={(v) => setFilter((f) => ({ ...f, projectId: v || null }))}
            options={[{ value: '', label: tr('Todos los proyectos') }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
          <Select label={tr('Proveedor')} value={filter.provider} align="start"
            onChange={(v) => setFilter((f) => ({ ...f, provider: v as StatsFilter['provider'] }))}
            options={[{ value: 'all', label: tr('Todos los proveedores') }, ...PROVIDER_IDS.map((id) => ({ value: id, label: AGENT_NAME[id] }))]} />
          <button type="button" className="btn btn-ghost sv-reset" disabled={!dirty} onClick={() => setFilter(DEFAULT_FILTER)}>
            <RotateCcw size={14} aria-hidden /> {tr('Restablecer filtros')}
          </button>
          <button type="button" className="btn-icon" aria-label={tr('Actualizar estadísticas')} data-tip={tr('Actualizar')} onClick={() => setRevision((n) => n + 1)}>
            <RefreshCw size={15} aria-hidden className={loading ? 'sv-spin' : undefined} />
          </button>
        </div>
      </header>

      <div className="sv-body" aria-busy={loading || undefined}>
        {state?.error && !loading ? (
          <p className="sv-note" role="alert">{state.error}</p>
        ) : !data ? (
          <p className="sv-note" role="status">{tr('Cargando estadísticas…')}</p>
        ) : data.kpis.turns === 0 ? (
          <div className="sv-empty" role="status">
            <strong>{tr('Sin actividad con estos filtros')}</strong>
            <p>{tr('Cambia el periodo, el proyecto o el proveedor para ver datos.')}</p>
          </div>
        ) : (
          <Dashboard data={data} filter={filter} onProject={(projectId) => setFilter((f) => ({ ...f, projectId }))} />
        )}
      </div>
    </section>
  );
}

function Dashboard({ data, filter, onProject }: { data: StatsOverview; filter: StatsFilter; onProject: (id: string) => void }) {
  const cards = useMemo(() => kpiCards(data), [data]);
  const days = useMemo(() => dailySeries(data, localOffset(Date.now())), [data]);
  const projects = useMemo(() => projectRanking(data), [data]);
  const split = useMemo(() => providerSplit(data), [data]);
  const total = useMemo(() => valueOf(data.models), [data]);
  const spark = useMemo(() => days.map((d) => PROVIDER_IDS.reduce((n, a) => n + d.values[a], 0)), [days]);
  const top = data.kpis.top;
  const compare = filter.range !== 'all';
  const [value, turns, reliability, cache] = cards;
  return (
    <>
      <div className="sv-kpis">
        <Kpi card={value} compare={compare} label={tr('Coste real con caché')} text={fmtUsd(value.value)}
          sub={tr('Sin caché: {value}', { value: fmtUsd(total.noCache) })}>
          <Sparkline values={spark} />
        </Kpi>
        <Kpi card={turns} compare={compare} label={tr('Turnos completados')} text={fmtNum(turns.value, 0)}
          sub={tr('{avg} turnos por sesión · {sessions} sesiones', { avg: fmtNum(data.kpis.turnsPerSession), sessions: fmtNum(data.kpis.sessions, 0) })} />
        <Kpi card={reliability} compare={compare} label={tr('Fiabilidad')} text={fmtPct(reliability.value)}
          sub={tr('{failed} fallidos de {finished}', { failed: fmtNum(data.kpis.failed, 0), finished: fmtNum(data.kpis.finished, 0) })}>
          <Meter value={reliability.value} tone={reliability.value == null ? undefined : reliability.value >= 90 ? 'ok' : reliability.value >= 70 ? 'warn' : 'bad'} />
        </Kpi>
        <Kpi card={cache} compare={compare} label={tr('Eficiencia de caché')} text={fmtPct(cache.value)}
          sub={tr('Ahorro: {value}', { value: fmtUsd(total.saved) })}>
          <Meter value={cache.value} />
        </Kpi>
      </div>
      <p className="sv-meta">
        {top && <>{tr('Principal: {agent} · {model}', { agent: AGENT_NAME[top.agent] ?? top.agent, model: top.model || '—' })}</>}
        {top && data.kpis.quota > 0 && ' · '}
        {data.kpis.quota > 0 && <>{tr('{n} con cuota agotada', { n: fmtNum(data.kpis.quota, 0) })}</>}
        <span className="sv-meta-note">{top || data.kpis.quota > 0 ? ' · ' : ''}{tr('Coste equivalente a tarifa API con caché: orientativo, no es un cargo.')}</span>
      </p>
      <div className="sv-grid sv-grid-main">
        <section className="sv-panel" aria-labelledby="sv-daily">
          <h2 id="sv-daily">{tr('Evolución diaria por proveedor')}</h2>
          <DailyChart days={days} />
        </section>
        <section className="sv-panel" aria-labelledby="sv-split">
          <h2 id="sv-split">{tr('Distribución por proveedor')}</h2>
          <Donut split={split} />
        </section>
      </div>
      <div className="sv-grid">
        <section className="sv-panel" aria-labelledby="sv-models">
          <h2 id="sv-models">{tr('Comparativa por modelo')}</h2>
          <ModelTable data={data} />
        </section>
        <div className="sv-stack">
          <section className="sv-panel" aria-labelledby="sv-projects">
            <h2 id="sv-projects">{tr('Consumo por proyecto')}</h2>
            <ProjectList projects={projects} active={filter.projectId} onProject={onProject} />
          </section>
          <section className="sv-panel" aria-labelledby="sv-tools">
            <h2 id="sv-tools">{tr('Herramientas más ejecutadas')}</h2>
            {data.tools.length === 0 ? <p className="sv-note">{tr('Sin herramientas registradas en este periodo.')}</p> : (
              <ul className="sv-tools">
                {data.tools.slice(0, 8).map((t) => (
                  <li key={t.category}>
                    <span className="sv-tools-name">{TOOL_LABEL[t.category]?.() ?? t.category}</span>
                    <span className="sv-bar" aria-hidden><span style={{ width: `${(t.count / data.tools[0].count) * 100}%` }} /></span>
                    <span className="sv-num">{fmtNum(t.count, 0)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

function Kpi({ card, compare, label, text, sub, children }: {
  card: KpiCard; compare: boolean; label: string; text: string; sub?: string; children?: ReactNode;
}) {
  // Fiabilidad y eficiencia ya son porcentajes: su variación se expresa en puntos («+3 pts»), no en %.
  const points = card.id === 'reliability' || card.id === 'cache';
  const diff = card.value != null && card.previous != null ? card.value - card.previous : null;
  const deltaText = points
    ? (diff != null ? `${diff >= 0 ? '+' : '−'}${fmtNum(Math.abs(diff))} ${tr('pts')}` : '—')
    : fmtDelta(card.delta);
  const up = points ? diff ?? 0 : card.delta ?? 0;
  // Más coste es una mala noticia: la tendencia se colorea por su efecto, no por su signo.
  const good = card.id === 'value' ? up < 0 : up > 0;
  return (
    <div className="sv-kpi" data-kpi={card.id}>
      <span className="sv-kpi-label">{label}</span>
      <div className="sv-kpi-main">
        <strong className="sv-kpi-value">{text}</strong>
        {children}
      </div>
      {sub && <span className="sv-kpi-sub">{sub}</span>}
      {compare && (
        <span className="sv-kpi-delta" data-trend={up === 0 ? 'flat' : good ? 'good' : 'bad'} data-tip={tr('Respecto al periodo anterior equivalente')}>
          {up > 0 ? <ArrowUp size={12} aria-hidden /> : up < 0 ? <ArrowDown size={12} aria-hidden /> : null}
          {deltaText} <span className="sv-kpi-vs">{tr('vs. periodo anterior')}</span>
        </span>
      )}
    </div>
  );
}

/** Mini serie del coste diario con caché; decorativa (el valor y la gráfica principal la describen). */
function Sparkline({ values }: { values: number[] }) {
  const id = useId();
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const max = Math.max(...values);
  const W = 96, H = 30;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 2 - (v / max) * (H - 4)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg className="sv-spark" viewBox={`0 0 ${W} ${H}`} aria-hidden focusable="false" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity=".28" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${W} ${H} L0 ${H} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Meter({ value, tone }: { value: number | null; tone?: 'ok' | 'warn' | 'bad' }) {
  if (value == null) return null;
  return <span className="sv-meter" data-tone={tone} aria-hidden><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></span>;
}

/** Máximo «redondo» del eje Y y sus divisiones (4 tramos). */
function niceScale(max: number): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 1, ticks: [0, 0.25, 0.5, 0.75, 1] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = step * 4;
  return { top, ticks: [0, 1, 2, 3, 4].map((i) => i * step) };
}

const dayLabel = (t: number) => fmt.date(t, { day: 'numeric', month: 'short' });

function DailyChart({ days }: { days: DayPoint[] }) {
  const [hidden, setHidden] = useState<ReadonlySet<AgentId>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const shown = PROVIDER_IDS.filter((a) => !hidden.has(a));
  const byValue = days.some((d) => PROVIDER_IDS.some((a) => d.values[a] > 0));
  // Sin valor tarifado (modelos sin tarifa), la serie se dibuja por turnos para no quedar vacía.
  const series = (d: DayPoint, a: AgentId) => (byValue ? d.values[a] : d.turns[a]);
  const totals = days.map((d) => shown.reduce((n, a) => n + series(d, a), 0));
  const { top, ticks } = niceScale(Math.max(0, ...totals));
  const axis = (v: number) => (byValue ? fmtUsd(v) : fmtNum(v, 0));
  const n = days.length;
  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const toggle = (a: AgentId) => setHidden((h) => {
    const next = new Set(h);
    if (next.has(a)) next.delete(a);
    else if (PROVIDER_IDS.length - next.size > 1) next.add(a);
    return next;
  });
  const onKey = (event: ReactKeyboardEvent) => {
    const at = hover ?? (event.key === 'ArrowLeft' || event.key === 'End' ? n : -1);
    const next = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 : null;
    if (next == null) return;
    event.preventDefault();
    setHover(Math.max(0, Math.min(n - 1, next)));
  };
  const day = hover != null ? days[hover] : null;
  const dayNoCache = day ? shown.reduce((x, a) => x + day.noCache[a], 0) : 0;
  const dayTotal = hover != null ? totals[hover] : 0;
  return (
    <figure className="sv-chart">
      <div className="sv-legend" role="group" aria-label={tr('Proveedores visibles')}>
        {PROVIDER_IDS.map((a) => (
          <button key={a} type="button" className="sv-legend-item" aria-pressed={!hidden.has(a)} onClick={() => toggle(a)}>
            <i data-agent={a} aria-hidden />{AGENT_NAME[a]}
          </button>
        ))}
        <span className="sv-legend-unit">{byValue ? tr('Coste real con caché (USD)') : tr('Turnos')}</span>
      </div>
      <div className="sv-plot">
        <div className="sv-yaxis" aria-hidden>
          {[...ticks].reverse().map((t) => <span key={t}>{axis(t)}</span>)}
        </div>
        <div className="sv-plot-area">
          <div className="sv-gridlines" aria-hidden>{ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }} />)}</div>
          <div className="sv-bars" role="img" tabIndex={0} data-dense={n > 31 || undefined} data-sparse={n <= 10 || undefined}
            aria-label={tr('Evolución diaria por proveedor. Usa las flechas para recorrer los días.')}
            style={{ gridTemplateColumns: `repeat(${Math.max(n, 1)}, minmax(0, 1fr))` }}
            onKeyDown={onKey} onBlur={() => setHover(null)} onPointerLeave={() => setHover(null)}>
            {days.map((d, i) => (
              <div key={d.day} className="sv-col" data-on={hover === i || undefined} onPointerEnter={() => setHover(i)}>
                <div className="sv-stackbar" style={{ height: `${(totals[i] / top) * 100}%` }}>
                  {shown.map((a) => {
                    const v = series(d, a);
                    // Proporción normalizada: con flex-grow < 1 en total, la barra no se llenaría.
                    return v > 0 ? <span key={a} data-agent={a} style={{ flexGrow: v / totals[i] }} /> : null;
                  })}
                </div>
              </div>
            ))}
          </div>
          {day && hover != null && (
            <div className="sv-tip" role="status" data-side={hover < n / 2 ? 'start' : 'end'}
              // Junto a la columna, sin taparla: a su derecha en la primera mitad y a su izquierda en la segunda.
              style={{ [hover < n / 2 ? 'left' : 'right']: `${((hover < n / 2 ? hover + 1 : n - hover) / n) * 100}%` }}>
              <strong>{fmt.date(day.day, { weekday: 'short', day: 'numeric', month: 'short' })}</strong>
              {shown.map((a) => (
                <span key={a} className="sv-tip-row"><i data-agent={a} aria-hidden />{AGENT_NAME[a]}<b>{byValue ? fmtUsd(day.values[a]) : fmtNum(day.turns[a], 0)}</b></span>
              ))}
              <span className="sv-tip-row sv-tip-total">{tr('Total')}<b>{axis(dayTotal)}</b></span>
              {byValue && dayNoCache > 0 && (
                <span className="sv-tip-foot">{tr('Ahorro por caché: {pct} · {turns} turnos', {
                  pct: fmtPct(((dayNoCache - dayTotal) / dayNoCache) * 100),
                  turns: fmtNum(shown.reduce((x, a) => x + day.turns[a], 0), 0),
                })}</span>
              )}
            </div>
          )}
        </div>
        <span aria-hidden />
        <div className="sv-xaxis" aria-hidden style={{ gridTemplateColumns: `repeat(${Math.max(n, 1)}, minmax(0, 1fr))` }} data-dense={n > 31 || undefined} data-sparse={n <= 10 || undefined}>
          {days.map((d, i) => <span key={d.day}>{i % labelEvery === 0 || i === n - 1 ? dayLabel(d.day) : ''}</span>)}
        </div>
      </div>
    </figure>
  );
}

const R = 44;
const C = 2 * Math.PI * R;

function Donut({ split }: { split: ReturnType<typeof providerSplit> }) {
  const total = split.reduce((n, p) => n + p.value, 0);
  const turns = split.reduce((n, p) => n + p.turns, 0);
  // Sin coste tarifado, el reparto se hace por turnos (mismo criterio que la gráfica diaria).
  const byValue = total > 0;
  const parts = split.map((p) => ({ ...p, pct: byValue ? p.share : turns > 0 ? (p.turns / turns) * 100 : 0 })).filter((p) => p.pct > 0);
  const gap = parts.length > 1 ? 2.2 : 0;
  let offset = 0;
  const noCache = split.reduce((n, p) => n + p.noCache, 0);
  return (
    <div className="sv-donut">
      <div className="sv-donut-ring">
        <svg viewBox="0 0 120 120" role="img" aria-label={tr('Distribución por proveedor')} focusable="false">
          <circle cx="60" cy="60" r={R} className="sv-donut-track" />
          {parts.map((p) => {
            const len = Math.max(0, (p.pct / 100) * C - gap);
            const el = (
              <circle key={p.agent} cx="60" cy="60" r={R} data-agent={p.agent} className="sv-donut-seg"
                strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset} transform="rotate(-90 60 60)">
                <title>{`${AGENT_NAME[p.agent]}: ${byValue ? fmtUsd(p.value) : tr('{n} turnos', { n: fmtNum(p.turns, 0) })} (${fmtPct(p.pct)})`}</title>
              </circle>
            );
            offset += (p.pct / 100) * C;
            return el;
          })}
        </svg>
        <div className="sv-donut-center">
          <strong>{byValue ? fmtUsd(total) : fmtNum(turns, 0)}</strong>
          <span>{byValue ? tr('con caché') : tr('turnos')}</span>
        </div>
      </div>
      <ul className="sv-donut-legend">
        {split.map((p) => {
          const pct = byValue ? p.share : turns > 0 ? (p.turns / turns) * 100 : 0;
          return (
            <li key={p.agent}>
              <i data-agent={p.agent} aria-hidden />
              <span className="sv-donut-name">{AGENT_NAME[p.agent]}</span>
              <span className="sv-num sv-strong">{byValue ? fmtUsd(p.value) : fmtNum(p.turns, 0)}</span>
              <span className="sv-num sv-faint">{fmtPct(pct)}</span>
            </li>
          );
        })}
      </ul>
      {byValue && noCache > 0 && (
        <p className="sv-donut-foot">{tr('La caché redujo el coste un {pct} respecto a {value} sin caché.', { pct: fmtPct(cacheEfficiency({ noCache, withCache: total, saved: Math.max(0, noCache - total), priced: 1 })), value: fmtUsd(noCache) })}</p>
      )}
    </div>
  );
}

const SORTS: { id: Exclude<ModelSort, 'duration'>; label: () => string }[] = [
  { id: 'turns', label: () => tr('Turnos') },
  { id: 'value', label: () => tr('Coste real') },
  { id: 'success', label: () => tr('Éxito') },
];

function ModelTable({ data }: { data: StatsOverview }) {
  const [sort, setSort] = useState<{ by: ModelSort; dir: 'asc' | 'desc' }>({ by: 'turns', dir: 'desc' });
  const rows = useMemo(() => modelRows(data, sort.by, sort.dir), [data, sort]);
  const toggle = (by: ModelSort) => setSort((s) => ({ by, dir: s.by === by && s.dir === 'desc' ? 'asc' : 'desc' }));
  const maxValue = Math.max(0, ...rows.map((r) => r.value ?? 0));
  const maxTurns = Math.max(1, ...rows.map((r) => r.turns));
  const header = (s: (typeof SORTS)[number]) => (
    <th key={s.id} scope="col" aria-sort={sort.by === s.id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => toggle(s.id)}>
        {s.label()}
        {sort.by === s.id && (sort.dir === 'asc' ? <ArrowUp size={11} aria-hidden /> : <ArrowDown size={11} aria-hidden />)}
      </button>
    </th>
  );
  return (
    <div className="sv-table-wrap">
      <table className="sv-table">
        <thead>
          <tr>
            <th scope="col">{tr('Modelo')}</th>
            {header(SORTS[0])}
            {header(SORTS[1])}
            <th scope="col" className="sv-share-col"><span className="sr-only">{tr('Proporción')}</span></th>
            {header(SORTS[2])}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const share = maxValue > 0 ? (r.value ?? 0) / maxValue : r.turns / maxTurns;
            const tone = r.successRate == null ? undefined : r.successRate >= 90 ? 'ok' : r.successRate >= 70 ? 'warn' : 'bad';
            return (
              <tr key={r.agent + r.model}>
                <th scope="row"><span className="sv-model-cell"><i className="sv-dot" data-agent={r.agent} aria-hidden /><span className="sv-model" data-tip={r.model} data-tip-truncated>{r.model || '—'}</span></span></th>
                <td>{fmtNum(r.turns, 0)}</td>
                <td data-tip={r.value == null ? tr('Modelo sin tarifa API publicada o sin desglose de tokens')
                  : (r.estimated ? tr('Tarifa híbrida estimada (Neon/Carbon + Hydrogen)') + ' · ' : '') + tr('Ahorro por caché: {pct} · Duración media: {time}', { pct: fmtPct(r.cache), time: fmtSeconds(r.avgSeconds) })}>
                  {r.value == null ? <span className="faint">—</span> : (r.estimated ? '≈ ' : '') + fmtUsd(r.value)}
                </td>
                <td className="sv-share-col"><span className="sv-share" aria-hidden><span data-agent={r.agent} style={{ width: `${share * 100}%` }} /></span></td>
                <td><span className="sv-badge" data-tone={tone}>{fmtPct(r.successRate, 0)}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ProjectList({ projects, active, onProject }: { projects: ReturnType<typeof projectRanking>; active: string | null; onProject: (id: string) => void }) {
  if (!projects.length) return <p className="sv-note">{tr('Sin proyectos con actividad en este periodo.')}</p>;
  const maxValue = Math.max(0, ...projects.map((p) => p.value));
  const maxTurns = Math.max(1, ...projects.map((p) => p.turns));
  return (
    <ol className="sv-rank">
      {projects.slice(0, 8).map((p) => (
        <li key={p.projectId}>
          <button type="button" className="sv-rank-row" data-on={active === p.projectId || undefined}
            aria-label={tr('Filtrar por {project}', { project: p.project })} onClick={() => onProject(p.projectId)}>
            <span className="sv-rank-name" data-tip={p.path} data-tip-truncated>{p.project}</span>
            <span className="sv-num sv-faint">{tr('{n} turnos', { n: fmtNum(p.turns, 0) })}</span>
            <span className="sv-num sv-strong">{fmtUsd(p.value)}</span>
            <span className="sv-bar sv-rank-bar" aria-hidden><span style={{ width: `${(maxValue > 0 ? p.value / maxValue : p.turns / maxTurns) * 100}%` }} /></span>
          </button>
        </li>
      ))}
    </ol>
  );
}
