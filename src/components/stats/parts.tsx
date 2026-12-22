/** Piezas comunes de Estadísticas: tarjetas, serie temporal, reparto por proveedor y tablas. */
import { ChevronDown } from 'lucide-react';
import { useId, useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { tr } from '../../i18n';
import { AGENT_NAME } from '../../lib/format';
import { fmtAvg, fmtDelta, fmtDuration, fmtNum, fmtPct, fmtTokensCompact, fmtUsd } from '../../lib/statsFormat';
import {
  cacheEfficiency, comparedMeasure, coverageOf, fmtMeasure, measureOf, modelRows, pointLabel, providerSplit, tokensOf, turnsOf, valueOf,
  type Compared, type ModelRow, type ModelSort, type Series, type StatsMeasure, type TokenKind, type TokenRow,
} from '../../lib/statsOverview';

export const TOKEN_LABEL: Record<TokenKind, () => string> = {
  total: () => tr('Total'),
  input: () => tr('Entrada'),
  output: () => tr('Salida'),
  cache: () => tr('De caché'),
};

/** Nombre completo de la medida elegida, para títulos y ejes. */
export function measureLabel(by: StatsMeasure): string {
  if (by.metric === 'cost') return tr('Coste real con caché');
  if (by.metric === 'turns') return tr('Turnos');
  return {
    total: tr('Tokens (entrada + salida)'),
    input: tr('Tokens de entrada'),
    output: tr('Tokens de salida'),
    cache: tr('Entrada desde la caché'),
  }[by.tokens];
}

export function tokensLine(rows: readonly TokenRow[]): string {
  const t = tokensOf(rows);
  if (!t.measured) return tr('Sin tokens registrados');
  return tr('Entrada {input} ({cache} de caché) · Salida {output}', {
    input: fmtTokensCompact(t.input), output: fmtTokensCompact(t.output), cache: fmtTokensCompact(t.cache),
  });
}

export function Panel({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="sv-panel" aria-labelledby={id}>
      <header className="sv-panel-head">
        <h2 id={id}>{title}</h2>
        {note && <span className="sv-panel-note">{note}</span>}
      </header>
      {children}
    </section>
  );
}

export function Kpi({ label, text, sub, data, compare, good = 'up', points = false, primary = false, children }: {
  label: string; text: string; sub?: string;
  data?: Compared; compare: boolean;
  /** Qué variación es una buena noticia. `none`: gastar más tokens no es ni bueno ni malo. */
  good?: 'up' | 'down' | 'none';
  /** El valor ya es un porcentaje: su variación se expresa en puntos («+3 pts»), no en %. */
  points?: boolean;
  primary?: boolean; children?: ReactNode;
}) {
  const diff = data?.value != null && data.previous != null ? data.value - data.previous : null;
  const change = points
    ? (diff != null ? `${diff >= 0 ? '+' : '−'}${fmtNum(Math.abs(diff))} ${tr('pts')}` : null)
    : data?.delta != null ? fmtDelta(data.delta) : null;
  const trend = !diff || good === 'none' ? 'flat' : (diff > 0) === (good === 'up') ? 'good' : 'bad';
  return (
    <div className="sv-kpi" data-primary={primary || undefined}>
      <span className="sv-kpi-label">{label}</span>
      <div className="sv-kpi-main">
        <strong className="sv-kpi-value">{text}</strong>
        {children}
      </div>
      {sub && <span className="sv-kpi-sub">{sub}</span>}
      {compare && data && (
        <span className="sv-kpi-delta" data-trend={trend}>
          {change ? <><b>{change}</b> <span className="sv-kpi-vs">{tr('vs. periodo anterior')}</span></> : <span className="sv-kpi-vs">{tr('Sin periodo anterior comparable')}</span>}
        </span>
      )}
    </div>
  );
}

/** Tarjeta de la medida elegida, con su desglose y su evolución. */
export function MeasureKpi({ models, previous, by, compare, primary, spark, turnsSub }: {
  models: readonly ModelRow[]; previous: readonly ModelRow[] | null; by: StatsMeasure; compare: boolean; primary?: boolean;
  spark?: number[]; turnsSub: string;
}) {
  const data = comparedMeasure(models, previous, by);
  const sub = by.metric === 'cost' ? tr('Sin caché: {value}', { value: fmtUsd(data.value == null ? null : valueOf(models).noCache) })
    : by.metric === 'tokens' ? tokensLine(models) : turnsSub;
  return (
    <Kpi label={measureLabel(by)} text={fmtMeasure(data.value, by)} sub={sub} data={data} compare={compare} primary={primary}
      good={by.metric === 'cost' ? 'down' : by.metric === 'turns' ? 'up' : 'none'}>
      {spark && <Sparkline values={spark} />}
    </Kpi>
  );
}

/** Mini serie de la medida; decorativa (el valor y la gráfica principal la describen). */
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

export function Meter({ value, tone }: { value: number | null; tone?: 'ok' | 'warn' | 'bad' }) {
  if (value == null) return null;
  return <span className="sv-meter" data-tone={tone} aria-hidden><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></span>;
}

export const toneOf = (rate: number | null) => (rate == null ? undefined : rate >= 90 ? 'ok' : rate >= 70 ? 'warn' : 'bad');

export function ReliabilityKpi({ data, completed, finished, compare }: { data: Compared; completed: number; finished: number; compare: boolean }) {
  return (
    <Kpi label={tr('Fiabilidad')} text={fmtPct(data.value)} data={data} compare={compare} points
      sub={tr('{completed} completados de {finished} terminados', { completed: fmtNum(completed, 0), finished: fmtNum(finished, 0) })}>
      <Meter value={data.value} tone={toneOf(data.value)} />
    </Kpi>
  );
}

/** Qué parte de los turnos respalda las cifras: sin esto, un hueco parecería un cero. */
export function CoverageNote({ models, by }: { models: readonly TokenRow[]; by: StatsMeasure }) {
  const c = coverageOf(models);
  const t = tokensOf(models);
  return (
    <>
      {by.metric !== 'turns' && c.measured < c.turns && <span>{tr('Tokens registrados en {n} de {total} turnos.', { n: fmtNum(c.measured, 0), total: fmtNum(c.turns, 0) })}</span>}
      {c.unpriced.length > 0 && <span>{tr('Sin tarifa conocida, fuera del coste: {models}.', { models: c.unpriced.join(', ') })}</span>}
      {by.metric === 'cost' && <span>{tr('Coste equivalente a tarifa API con caché: orientativo, no es un cargo.')}</span>}
      {by.metric === 'tokens' && t.input > 0 && <span>{tr('La entrada incluye la caché: {fresh} nueva, {write} de creación y {read} de lectura de caché.', {
        fresh: fmtTokensCompact(t.fresh), write: fmtTokensCompact(t.cacheWrite), read: fmtTokensCompact(t.cacheRead),
      })}</span>}
    </>
  );
}

/** Aviso cuando la medida elegida no tiene datos pero sí hay turnos. */
export function NoMeasure({ by }: { by: StatsMeasure }) {
  return (
    <p className="sv-note sv-nodata">
      {by.metric === 'cost'
        ? tr('Ningún turno de este periodo tiene tokens y tarifa conocidos. Elige Turnos para ver la actividad.')
        : tr('Ningún turno de este periodo registró tokens. Elige Turnos para ver la actividad.')}
    </p>
  );
}

/** Máximo «redondo» del eje Y y sus divisiones (4 tramos; enteros si se cuentan turnos). */
export function niceScale(max: number, whole = false): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * (1 - 1e-9)) ?? raw;
  const size = whole ? Math.ceil(nice) : nice;
  return { top: size * 4, ticks: [0, 1, 2, 3, 4].map((i) => i * size) };
}

/** Color de una serie: `data-agent` admite los proveedores y las fuentes `chat` y `bots`. */
export const SOURCE_NAME = { chat: () => tr('Chat'), bots: () => tr('Bots') };
export const seriesName = (key: string) => (key === 'chat' || key === 'bots' ? SOURCE_NAME[key]() : AGENT_NAME[key as keyof typeof AGENT_NAME] ?? key);

export function SeriesChart({ series, by, label }: { series: Series; by: StatsMeasure; label: string }) {
  const keys = Object.keys(series.points[0]?.rows ?? {});
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const visible = keys.filter((k) => !hidden.has(k));
  const shown = visible.length ? visible : keys;
  const cells = useMemo(() => series.points.map((p) => Object.fromEntries(Object.entries(p.rows).map(([k, rows]) => [k, measureOf(rows, by)]))), [series, by]);
  if (!cells.some((c) => keys.some((k) => c[k] != null && (by.metric !== 'turns' || c[k] > 0)))) return <NoMeasure by={by} />;

  const totals = cells.map((c) => shown.reduce((n, k) => n + (c[k] ?? 0), 0));
  const { top, ticks } = niceScale(Math.max(0, ...totals), by.metric === 'turns');
  const n = series.points.length;
  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const toggle = (key: string) => setHidden(() => {
    const next = new Set(keys.filter((k) => !shown.includes(k)));
    if (next.has(key)) next.delete(key);
    else if (shown.length > 1) next.add(key);
    return next;
  });
  const onKey = (event: KeyboardEvent) => {
    const at = hover ?? (event.key === 'ArrowLeft' ? n : -1);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: n - 1 }[event.key];
    if (next == null) return;
    event.preventDefault();
    setHover(Math.max(0, Math.min(n - 1, next)));
  };
  // Al cambiar de periodo la columna señalada puede dejar de existir.
  const active = hover != null && hover < n ? hover : null;
  const rows = active != null ? shown.flatMap((k) => series.points[active].rows[k]) : [];
  const saved = cacheEfficiency(valueOf(rows));
  const density = { 'data-dense': n > 31 || undefined, 'data-sparse': n <= 10 || undefined };
  const columns: CSSProperties = { gridTemplateColumns: `repeat(${Math.max(n, 1)}, minmax(0, 1fr))` };
  return (
    <figure className="sv-chart">
      <div className="sv-legend" role="group" aria-label={tr('Series visibles')}>
        {keys.map((k) => (
          <button key={k} type="button" className="sv-legend-item" aria-pressed={shown.includes(k)} disabled={keys.length < 2} onClick={() => toggle(k)}>
            <i data-agent={k} aria-hidden />{seriesName(k)}
          </button>
        ))}
        <span className="sv-legend-unit">{measureLabel(by)}</span>
      </div>
      <div className="sv-plot">
        <div className="sv-yaxis" aria-hidden>
          {[...ticks].reverse().map((t) => <span key={t}>{fmtMeasure(t, by)}</span>)}
        </div>
        <div className="sv-plot-area">
          <div className="sv-gridlines" aria-hidden>{ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }} />)}</div>
          <div className="sv-bars" role="group" tabIndex={0} {...density} style={columns}
            aria-label={tr('{title}. Usa las flechas para recorrer la gráfica.', { title: label })}
            onKeyDown={onKey} onBlur={() => setHover(null)} onPointerLeave={() => setHover(null)}>
            {series.points.map((p, i) => (
              <div key={p.start} className="sv-col" data-on={active === i || undefined} onPointerEnter={() => setHover(i)}>
                <div className="sv-stackbar" style={{ height: `${(totals[i] / top) * 100}%` }}>
                  {shown.map((k) => {
                    const v = cells[i][k] ?? 0;
                    // Proporción normalizada: con flex-grow < 1 en total, la barra no se llenaría.
                    return v > 0 ? <span key={k} data-agent={k} style={{ flexGrow: v / totals[i] }} /> : null;
                  })}
                </div>
              </div>
            ))}
          </div>
          {active != null && (
            <div className="sv-tip" role="status" data-side={active < n / 2 ? 'start' : 'end'}
              // Junto a la columna, sin taparla: a su derecha en la primera mitad y a su izquierda en la segunda.
              style={{ [active < n / 2 ? 'left' : 'right']: `${((active < n / 2 ? active + 1 : n - active) / n) * 100}%` }}>
              <strong>{pointLabel(series.points[active].start, series.grain, true)}</strong>
              {shown.map((k) => (
                <span key={k} className="sv-tip-row"><i data-agent={k} aria-hidden />{seriesName(k)}<b>{fmtMeasure(series.points[active].rows[k].length ? cells[active][k] : 0, by)}</b></span>
              ))}
              {shown.length > 1 && <span className="sv-tip-row sv-tip-total">{tr('Total')}<b>{fmtMeasure(totals[active], by)}</b></span>}
              {rows.length > 0 && by.metric === 'tokens' && <span className="sv-tip-foot">{tokensLine(rows)}</span>}
              {rows.length > 0 && by.metric === 'cost' && saved != null && <span className="sv-tip-foot">{tr('Ahorro por caché: {pct} · {turns} turnos', { pct: fmtPct(saved), turns: fmtNum(turnsOf(rows), 0) })}</span>}
            </div>
          )}
        </div>
        <span aria-hidden />
        <div className="sv-xaxis" aria-hidden style={columns} {...density}>
          {series.points.map((p, i) => <span key={p.start}>{i % labelEvery === 0 && n - 1 - i >= labelEvery / 2 || i === n - 1 ? pointLabel(p.start, series.grain) : ''}</span>)}
        </div>
      </div>
    </figure>
  );
}

const R = 44;
const C = 2 * Math.PI * R;

export function ProviderDonut({ models, by }: { models: readonly ModelRow[]; by: StatsMeasure }) {
  const split = useMemo(() => providerSplit(models, by), [models, by]);
  const total = measureOf(models, by);
  if (total == null || total === 0) return <NoMeasure by={by} />;
  const parts = split.filter((p) => (p.share ?? 0) > 0);
  const gap = parts.length > 1 ? 2.2 : 0;
  const v = valueOf(models);
  let offset = 0;
  return (
    <div className="sv-donut">
      <div className="sv-donut-ring">
        <svg viewBox="0 0 120 120" aria-hidden focusable="false">
          <circle cx="60" cy="60" r={R} className="sv-donut-track" />
          {parts.map((p) => {
            const arc = ((p.share ?? 0) / 100) * C;
            const el = (
              <circle key={p.agent} cx="60" cy="60" r={R} data-agent={p.agent} className="sv-donut-seg"
                strokeDasharray={`${Math.max(0.5, arc - gap)} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 60 60)" />
            );
            offset += arc;
            return el;
          })}
        </svg>
        <div className="sv-donut-center">
          <strong>{fmtMeasure(total, by)}</strong>
          <span>{by.metric === 'cost' ? tr('con caché') : by.metric === 'turns' ? tr('turnos') : tr('tokens')}</span>
        </div>
      </div>
      <div className="sv-donut-side">
        <ul className="sv-donut-legend">
          {split.map((p) => (
            <li key={p.agent}>
              <i data-agent={p.agent} aria-hidden />
              <span className="sv-donut-name">{AGENT_NAME[p.agent]}</span>
              <span className="sv-num sv-strong">{fmtMeasure(p.measure, by)}</span>
              <span className="sv-num sv-faint">{fmtPct(p.share, 1)}</span>
            </li>
          ))}
        </ul>
        {by.metric === 'cost' && v.saved > 0 && (
          <p className="sv-donut-foot">{tr('La caché redujo el coste un {pct} respecto a {value} sin caché.', { pct: fmtPct(cacheEfficiency(v)), value: fmtUsd(v.noCache) })}</p>
        )}
      </div>
    </div>
  );
}

export function Weight({ share, agent }: { share: number | null; agent?: string }) {
  if (share == null) return <span className="sv-faint">—</span>;
  return (
    <span className="sv-weight">
      <span className="sv-share" aria-hidden><span data-agent={agent} style={{ width: `${share}%` }} /></span>
      <span>{fmtPct(share, 1)}</span>
    </span>
  );
}

const MODEL_COLUMNS: { id: ModelSort; label: () => string; optional?: boolean }[] = [
  { id: 'turns', label: () => tr('Turnos') },
  { id: 'input', label: () => tr('Entrada') },
  { id: 'output', label: () => tr('Salida') },
  { id: 'cache', label: () => tr('De caché') },
  { id: 'cost', label: () => tr('Coste real') },
  { id: 'measure', label: () => tr('Peso') },
  { id: 'duration', label: () => tr('Media'), optional: true },
  { id: 'success', label: () => tr('Éxito') },
];

/** Desglose por proveedor y modelo. Se ordena por la medida elegida hasta que se pulsa otra columna. */
export function ModelTable({ models, by }: { models: readonly ModelRow[]; by: StatsMeasure }) {
  const [sort, setSort] = useState<{ by: ModelSort; dir: 'asc' | 'desc' }>({ by: 'measure', dir: 'desc' });
  const rows = useMemo(() => modelRows(models, by, sort.by, sort.dir), [models, by, sort]);
  if (!rows.length) return <p className="sv-note">{tr('Sin turnos registrados en este periodo.')}</p>;
  const count = (n: number | undefined) => (n == null ? <span className="sv-faint">—</span> : fmtTokensCompact(n));
  return (
    <div className="sv-table-wrap" tabIndex={0} role="group" aria-label={tr('Comparativa por modelo')}>
      <table className="sv-table">
        <thead>
          <tr>
            <th scope="col">{tr('Modelo')}</th>
            {MODEL_COLUMNS.map((c) => (
              <th key={c.id} scope="col" data-optional={c.optional} aria-sort={sort.by === c.id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                <button type="button" onClick={() => setSort((s) => ({ by: c.id, dir: s.by === c.id && s.dir === 'desc' ? 'asc' : 'desc' }))}>
                  {c.label()}
                  <ChevronDown size={11} aria-hidden />
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.agent}/${r.model}`}>
              <th scope="row">
                <span className="sv-model-cell">
                  <i className="sv-dot" data-agent={r.agent} aria-hidden />
                  <span className="sv-cell-copy"><span className="sv-model">{r.model || '—'}</span><small>{AGENT_NAME[r.agent] ?? r.agent}</small></span>
                </span>
              </th>
              <td>{fmtNum(r.turns, 0)}</td>
              <td>{count(r.tokens?.input)}</td>
              <td>{count(r.tokens?.output)}</td>
              <td>{count(r.tokens?.cache)}</td>
              <td>{r.cost == null ? <span className="sv-faint">—</span> : (r.estimated ? '≈ ' : '') + fmtUsd(r.cost)}</td>
              <td><Weight share={r.share} agent={r.agent} /></td>
              <td data-optional>{fmtAvg(r.avgSeconds)}</td>
              <td><span className="sv-badge" data-tone={toneOf(r.successRate)}>{fmtPct(r.successRate, 0)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface WorkRow {
  id: string; name: string; sub?: string; icon?: ReactNode;
  turns: number; cost: number | null; tokens: number | null; share: number | null;
  durationMs: number; avgSeconds: number | null; failed: number; denied: number; artifacts: number;
}

/** Desglose por bot o por sala, ordenado por la medida elegida. */
export function WorkTable({ rows, by, head, label, empty }: { rows: readonly WorkRow[]; by: StatsMeasure; head: string; label: string; empty: string }) {
  if (!rows.length) return <p className="sv-note">{empty}</p>;
  const issues = (r: WorkRow) => [
    r.failed > 0 && (r.failed === 1 ? tr('1 fallo') : tr('{n} fallos', { n: fmtNum(r.failed, 0) })),
    r.denied > 0 && (r.denied === 1 ? tr('1 bloqueo') : tr('{n} bloqueos', { n: fmtNum(r.denied, 0) })),
  ].flatMap((text) => (text ? [text.replace(' ', '\u00a0')] : [])).join(' · ');
  return (
    <div className="sv-table-wrap" tabIndex={0} role="group" aria-label={label}>
      <table className="sv-table">
        <thead>
          <tr>
            <th scope="col">{head}</th>
            <th scope="col">{tr('Turnos')}</th>
            <th scope="col">{by.tokens === 'total' ? tr('Tokens') : TOKEN_LABEL[by.tokens]()}</th>
            <th scope="col">{tr('Coste real')}</th>
            <th scope="col">{tr('Peso')}</th>
            <th scope="col">{tr('Tiempo')}</th>
            <th scope="col">{tr('Incidencias')}</th>
            <th scope="col">{tr('Archivos')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">
                <span className="sv-model-cell">
                  {r.icon}
                  <span className="sv-cell-copy"><span className="sv-name">{r.name}</span>{r.sub && <small>{r.sub}</small>}</span>
                </span>
              </th>
              <td>{fmtNum(r.turns, 0)}</td>
              <td>{fmtTokensCompact(r.tokens)}</td>
              <td>{fmtUsd(r.cost)}</td>
              <td><Weight share={r.share} /></td>
              <td><span className="sv-cell-copy">{fmtDuration(r.durationMs)}<small>{tr('Media {avg}', { avg: fmtAvg(r.avgSeconds) })}</small></span></td>
              <td><span className="sv-issues">{issues(r)}</span>{!issues(r) && <span className="sv-faint">{tr('Ninguna')}</span>}</td>
              <td>{fmtNum(r.artifacts, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
