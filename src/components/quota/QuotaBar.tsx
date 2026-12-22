import { fmt, tr } from '../../i18n';
import { fmtRelative } from '../../lib/format';
import { compactLabel, quotaPercentLabels, quotaTone, type QuotaWindowView } from '../../lib/quota';

/** Texto de renovación de una ventana: una sola línea breve («Se renueva …»). */
export function renewalText(w: QuotaWindowView, now = Date.now()): string {
  if (w.resetsAt == null) return '';
  const at = w.resetsAt * 1000;
  return at < now
    ? tr('Se renovó {date}', { date: fmtRelative(at) })
    : tr('Se renueva {date}', { date: `${fmtRelative(at)} · ${fmt.dateTime(at, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` });
}

/**
 * Fila de ventana compartida por Halo, Ajustes y cualquier proveedor. Muestra el porcentaje restante y
 * una línea de renovación; el desglose (restante, usado, lectura antigua) aparece al posar el ratón.
 */
export function QuotaBar({ w, stale, readingNote, blocked }: { w: QuotaWindowView; stale?: boolean; readingNote?: string; blocked?: boolean }) {
  const exhausted = blocked || w.remaining === 0;
  const remaining = exhausted ? 0 : w.remaining;
  const percentages = quotaPercentLabels(remaining);
  const measured = w.usedPercent == null ? null : quotaPercentLabels(100 - w.usedPercent);
  const tone = exhausted ? 'var(--quota-exhausted)' : stale ? 'var(--text-tertiary)' : { low: 'var(--danger)', warn: 'var(--warning)', ok: 'var(--success)' }[quotaTone(w.remaining)];
  const tip = [
    w.label,
    tr('{pct} restante', { pct: percentages.remaining }),
    measured ? tr('{pct} usado', { pct: measured.used }) : '',
    exhausted ? tr('Límite alcanzado') : '',
    readingNote ?? '',
  ].filter(Boolean).join(' · ');
  const renewal = renewalText(w);
  return (
    <div className="halo-row quota-row">
      <div className="halo-row-top">
        <span>{w.scope === 'specific' ? compactLabel(w) : w.label}</span>
        <span className="tabular-nums halo-row-pct" style={{ color: tone }}>{tr('{pct} restante', { pct: percentages.remaining })}</span>
      </div>
      <div className="halo-bar" tabIndex={0} data-blocked={exhausted || undefined} role="meter" aria-label={w.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={remaining} aria-valuetext={tip}>
        <span style={{ background: tone, transform: `scaleX(${remaining / 100})` }} />
      </div>
      {renewal && <div className="halo-row-sub">{renewal}</div>}
    </div>
  );
}
