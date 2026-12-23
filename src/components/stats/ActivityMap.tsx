/** Mapa de actividad: qué días y a qué horas se trabaja, con la racha de días seguidos. */
import { Fragment, useCallback, useMemo, useState, type PointerEvent } from 'react';
import { fmt, tr } from '../../i18n';
import { fmtNum } from '../../lib/statsFormat';
import { SLOTS, activeStreak, activityGrid, type TimedRow } from '../../lib/statsOverview';
import { FloatingTip, useCloseOnScroll, type TipData } from './Tip';

/** El 1 de enero de 2024 fue lunes. */
const weekday = (day: number, style: 'narrow' | 'long') => fmt.date(new Date(2024, 0, 1 + day).getTime(), { weekday: style });
const HOURS = 24 / SLOTS;
const slotLabel = (slot: number) => `${slot * HOURS}–${(slot + 1) * HOURS} h`;
const turns = (n: number) => (n === 1 ? tr('1 turno') : tr('{n} turnos', { n: fmtNum(n, 0) }));

export function ActivityMap({ rows, bounds }: { rows: readonly TimedRow[]; bounds: { since: number; until: number } }) {
  const grid = useMemo(() => activityGrid(rows), [rows]);
  const streak = useMemo(() => activeStreak(rows, bounds), [rows, bounds]);
  const [tip, setTip] = useState<{ rect: DOMRect; data: TipData } | null>(null);
  const close = useCallback(() => setTip(null), []);
  useCloseOnScroll(tip != null, close);
  const cells = grid.flatMap((slots, day) => slots.map((count, slot) => ({ day, slot, count })));
  const top = cells.reduce((a, b) => (b.count > a.count ? b : a));
  const name = (day: number, slot: number) => `${weekday(day, 'long')}, ${slotLabel(slot)}`;
  const over = (event: PointerEvent) => {
    const cell = (event.target as Element).closest<HTMLElement>('[data-cell]');
    if (!cell) return close();
    const [day, slot] = cell.dataset.cell!.split('-').map(Number);
    setTip({ rect: cell.getBoundingClientRect(), data: { title: name(day, slot), notes: [turns(grid[day][slot])] } });
  };
  const days = `${fmtNum(streak.days, 0)}${streak.open ? '+' : ''}`;
  return (
    <section className="sv-panel" aria-labelledby="sv-activity-title">
      <header className="sv-panel-head">
        <h2 id="sv-activity-title">{tr('Actividad')}</h2>
        {streak.days > 1 && <span className="sv-streak">{tr('{n} días seguidos', { n: days })}</span>}
      </header>
      <div className="sv-map" role="img" onPointerOver={over} onPointerLeave={close}
        aria-label={tr('Momento con más actividad: {when} ({turns}).', { when: name(top.day, top.slot), turns: turns(top.count) })}>
        <span />
        {Array.from({ length: SLOTS }, (_, slot) => <span key={slot} className="sv-map-hour">{slot % 3 === 0 ? `${slot * HOURS} h` : ''}</span>)}
        {grid.map((slots, day) => (
          <Fragment key={day}>
            <span className="sv-map-day">{weekday(day, 'narrow')}</span>
            {slots.map((count, slot) => <i key={slot} data-cell={`${day}-${slot}`} data-level={count ? Math.ceil((count / top.count) * 4) : undefined} />)}
          </Fragment>
        ))}
      </div>
      {tip && <FloatingTip anchor={tip.rect} tip={tip.data} />}
    </section>
  );
}
