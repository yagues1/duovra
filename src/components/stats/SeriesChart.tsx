/** Gráfica principal: barras apiladas por intervalo. Las cifras exactas viven en el detalle flotante. */
import { useCallback, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { tr } from '../../i18n';
import { fmtDuration, fmtNum } from '../../lib/statsFormat';
import { durationOf, fmtMeasure, layersOf, measureOf, pointLabel, turnsOf, type Series, type StatsMeasure } from '../../lib/statsOverview';
import { NoMeasure, measureLabel, seriesName, tokenRows, usageRows } from './parts';
import { FloatingTip, tipText, useCloseOnScroll, type TipData } from './Tip';

/** Máximo «redondo» del eje Y y sus divisiones (4 tramos; enteros si se cuentan turnos). */
export function niceScale(max: number, whole = false): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * (1 - 1e-9)) ?? raw;
  const size = whole ? Math.ceil(nice) : nice;
  return { top: size * 4, ticks: [0, 1, 2, 3, 4].map((i) => i * size) };
}

/** Todo lo que se sabe de un intervalo: reparto de la medida y, debajo, el resto de datos. */
export function pointTip(series: Series, by: StatsMeasure, index: number): TipData {
  const point = series.points[index];
  const rows = Object.values(point.rows).flat();
  const title = pointLabel(point.start, series.grain, true);
  if (!rows.length) return { title, notes: [tr('Sin actividad')] };
  const parts = by.metric === 'tokens' && by.tokens === 'total';
  const layers = parts ? [] : layersOf(series, by).filter((l) => point.rows[l.key].length).map((l) => ({ label: seriesName(l.key), value: fmtMeasure(l.values[index], by), tone: l.key }));
  const activity = [{ label: tr('Turnos'), value: fmtNum(turnsOf(rows), 0) }, { label: tr('Tiempo'), value: fmtDuration(durationOf(rows)) }];
  const [cost, ...tokens] = usageRows(rows);
  return {
    title,
    rows: [{ label: measureLabel(by), value: fmtMeasure(measureOf(rows, by), by), strong: true }, ...(parts ? tokenRows(rows) : layers)],
    more: [...(by.metric === 'cost' ? [] : [cost]), ...(parts ? [] : tokens), ...activity.slice(by.metric === 'turns' ? 1 : 0)],
  };
}

export function SeriesChart({ series, by }: { series: Series; by: StatsMeasure }) {
  const bars = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ index: number; rect: DOMRect } | null>(null);
  const close = useCallback(() => setHover(null), []);
  useCloseOnScroll(hover != null, close);
  const layers = useMemo(() => layersOf(series, by), [series, by]);
  const n = series.points.length;
  // Al cambiar de periodo la columna señalada puede dejar de existir.
  const active = hover && hover.index < n ? hover.index : null;
  const tip = useMemo(() => (active == null ? null : pointTip(series, by, active)), [series, by, active]);
  const title = measureLabel(by);
  const head = (legend: boolean) => (
    <header className="sv-panel-head">
      <h2 id="sv-chart-title">{title}</h2>
      {legend && layers.length > 1 && <ul className="sv-legend">{layers.map((l) => <li key={l.key}><i data-agent={l.key} aria-hidden />{seriesName(l.key)}</li>)}</ul>}
    </header>
  );
  if (!layers.some((l) => l.values.some((v) => v != null && (by.metric !== 'turns' || v > 0)))) return <section className="sv-panel" aria-labelledby="sv-chart-title">{head(false)}<NoMeasure by={by} /></section>;

  const totals = series.points.map((_, i) => layers.reduce((sum, l) => sum + (l.values[i] ?? 0), 0));
  const { top, ticks } = niceScale(Math.max(0, ...totals), by.metric === 'turns');
  const marks = ticks.filter((_, i) => i % 2 === 0);
  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const point = (index: number) => setHover({ index, rect: bars.current!.children[index].getBoundingClientRect() });
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') return close();
    const at = active ?? (event.key === 'ArrowLeft' ? n : -1);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: n - 1 }[event.key];
    if (next == null) return;
    event.preventDefault();
    point(Math.max(0, Math.min(n - 1, next)));
  };
  const hint = tr('{title}. Usa las flechas para recorrer la gráfica.', { title });
  const density = { 'data-dense': n > 31 || undefined, 'data-sparse': n <= 10 || undefined };
  const columns: CSSProperties = { gridTemplateColumns: `repeat(${Math.max(n, 1)}, minmax(0, 1fr))` };
  return (
    <section className="sv-panel" aria-labelledby="sv-chart-title">
      {head(true)}
      <div className="sv-plot">
        <div className="sv-yaxis" aria-hidden>{[...marks].reverse().map((t) => <span key={t}>{fmtMeasure(t, by)}</span>)}</div>
        <div className="sv-plot-area">
          <div className="sv-gridlines" aria-hidden>{marks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }} />)}</div>
          <div ref={bars} className="sv-bars" role="group" tabIndex={0} {...density} data-hover={active != null || undefined} style={columns}
            aria-label={hint}
            onKeyDown={onKey} onBlur={close} onPointerLeave={close}>
            {series.points.map((p, i) => (
              <div key={p.start} className="sv-col" data-on={active === i || undefined} onPointerEnter={() => point(i)}>
                <div className="sv-stackbar" style={{ height: `${(totals[i] / top) * 100}%` }}>
                  {/* Proporción normalizada: con flex-grow < 1 en total, la barra no se llenaría. */}
                  {layers.map((l) => ((l.values[i] ?? 0) > 0 ? <span key={l.key} data-agent={l.key} style={{ flexGrow: l.values[i]! / totals[i] }} /> : null))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <span aria-hidden />
        <div className="sv-xaxis" aria-hidden style={columns} {...density}>
          {series.points.map((p, i) => <span key={p.start}>{i % labelEvery === 0 && n - 1 - i >= labelEvery / 2 || i === n - 1 ? pointLabel(p.start, series.grain) : ''}</span>)}
        </div>
      </div>
      <span className="sr-only" role="status">{tip && tipText(tip)}</span>
      {tip && hover && <FloatingTip anchor={hover.rect} tip={tip} side="beside" />}
    </section>
  );
}
