import { fmt, tr } from '../../i18n';
import { fmtRelative } from '../../lib/format';
import { quotaBarLabel, quotaPercentLabels, quotaTone, type QuotaWindowView } from '../../lib/quota';

export function QuotaBar({ w, stale, readingNote, blocked }: { w: QuotaWindowView; stale?: boolean; readingNote?: string; blocked?: boolean }) {
  const exhausted = blocked || w.remaining === 0;
  const remaining = exhausted ? 0 : w.remaining;
  const percentages = quotaPercentLabels(remaining);
  const measured = w.usedPercent == null ? null : quotaPercentLabels(100 - w.usedPercent);
  const tone = exhausted ? 'var(--quota-exhausted)' : stale ? 'var(--text-tertiary)' : { low: 'var(--danger)', warn: 'var(--warning)', ok: 'var(--success)' }[quotaTone(w.remaining)];
  const resetText = w.resetsAt == null ? ''
    : w.resetsAt * 1000 < Date.now()
      ? tr('Se renovó {date}', { date: fmtRelative(w.resetsAt * 1000) })
      : tr('Se renueva {date}', { date: fmt.dateTime(w.resetsAt * 1000, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) });
  const meta = [
    w.receivedAt ? tr('Última lectura: {date}', { date: fmtRelative(w.receivedAt) }) : '',
    measured ? tr('{pct} usado', { pct: measured.used }) : '',
    exhausted ? tr('Límite alcanzado') : '',
    readingNote ?? '',
    resetText,
  ].filter(Boolean).join(' · ');
  return (
    <div className="settings-quota-row">
      <div className="settings-quota-heading">
        <span>{w.label}</span>
        <strong className="tabular-nums" style={{ color: tone }}>{tr('{pct} restante', { pct: percentages.remaining })}</strong>
      </div>
      <div className="quota-track mt-1.5" tabIndex={0} data-tip={quotaBarLabel(w, readingNote, exhausted)} data-blocked={exhausted || undefined} role="meter" aria-label={w.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={remaining} aria-valuetext={quotaBarLabel(w, readingNote, exhausted)}>
        <div className="quota-fill" style={{ background: tone, transform: `scaleX(${remaining / 100})` }} />
      </div>
      {meta && <div className="mt-1 text-[12px] faint">{meta}</div>}
    </div>
  );
}

