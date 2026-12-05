import { fmt, tr } from '../../i18n';
import { fmtRelative } from '../../lib/format';
import { quotaBarLabel, quotaPercentLabels, quotaTone, type QuotaWindowView } from '../../lib/quota';

export function QuotaBar({ w, stale, readingNote, blocked }: { w: QuotaWindowView; stale?: boolean; readingNote?: string; blocked?: boolean }) {
  const percentages = quotaPercentLabels(w.remaining);
  const tone = blocked || w.remaining === 0 ? 'var(--danger)' : stale ? 'var(--text-tertiary)' : { low: 'var(--danger)', warn: 'var(--warning)', ok: 'var(--success)' }[quotaTone(w.remaining)];
  return (
    <div className="settings-quota-row">
      <div className="settings-quota-heading">
        <span>{w.label}</span>
        <strong className="tabular-nums" style={{ color: tone }}>{tr('{pct} restante', { pct: percentages.remaining })}</strong>
      </div>
      <div className="quota-track mt-1.5" tabIndex={0} data-tip={quotaBarLabel(w, readingNote, blocked || w.remaining === 0)} data-blocked={blocked || w.remaining === 0 || undefined} role="meter" aria-label={w.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={w.remaining} aria-valuetext={tr('{pct} restante', { pct: percentages.remaining })}>
        <div className="quota-fill" style={{ background: tone, transform: `scaleX(${w.remaining / 100})` }} />
      </div>
      <div className="mt-1 text-[12px] faint">
        {w.receivedAt && <>{tr('Última lectura: {date}', { date: fmtRelative(w.receivedAt) })} · </>}
        {tr('{pct} usado', { pct: percentages.used })}
        {(blocked || w.remaining === 0) && <> · {tr('Límite alcanzado')}</>}
        {readingNote && <> · {readingNote}</>}
        {w.resetsAt != null && <> · {w.resetsAt * 1000 < Date.now() ? tr('Se renovó {date}', { date: fmtRelative(w.resetsAt * 1000) }) : tr('Se renueva {date}', { date: fmt.dateTime(w.resetsAt * 1000, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })}</>}
      </div>
    </div>
  );
}

