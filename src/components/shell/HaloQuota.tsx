import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, accountSelectionPending } from '../../state/store';
import { useClaudeQuota as useSharedClaudeQuota } from '../../hooks/useClaudeQuota';
import { useQuota } from '../../state/quota';
import { codexWindows, quotaBarLabel, summarize, quotaTone, quotaReadingLabel, windowLabel, formatQuotaPercent, type QuotaSummary, type QuotaWindowView } from '../../lib/quota';
import type { AgentId } from '../../lib/types';
import { AGENT_NAME, fmtRelative } from '../../lib/format';
import { besideDock } from '../activity/ActivityCenter';
import { Popover } from '../ui/Popover';
import { PROVIDER_LOGO_PATH } from '../ui/ProviderLogo';
import { fmt, tr, useLocale, useTr } from '../../i18n';

/**
 * Orbes Halo del Dock (1.0.15): uno por proveedor, con su logotipo en el centro y dos anillos
 * concéntricos. El exterior (4 u en un SVG de 56 × 56) es la ventana más corta y el interior, más
 * fino, la siguiente. Cada anillo se llena con el porcentaje RESTANTE real y toma verde, ámbar o rojo.
 * Sin datos, los anillos quedan punteados; desactualizados, en gris. Nada se anima de forma continua.
 */
export function QuotaOrbs() {
  useTr();
  const claude = useClaudeQuota();
  const codex = useCodexQuota();
  return (
    <div className="dock-quota" role="group" aria-label={tr('Cuota restante')}>
      <HaloOrb agent="claude" summary={claude.summary} detail={claude} />
      <HaloOrb agent="codex" summary={codex.summary} detail={codex} />
    </div>
  );
}

interface Detail {
  summary: QuotaSummary;
  error?: string | null;
  note?: string | null;
  refresh?: () => void;
  refreshing?: boolean;
}

function useClaudeQuota(): Detail {
  const q = useSharedClaudeQuota(true);
  return { summary: q.summary, note: q.note,
    refresh: () => void q.refresh(), refreshing: q.loading };
}

function useCodexQuota(): Detail {
  const active = useStore((s) => (s.settings['accounts.active.codex'] as string | null | undefined) || null);
  const switching = useStore((s) => !!s.accountChanges.codex);
  const ready = useStore((s) => s.ready);
  const codex = useQuota((s) => s.codex);
  const refreshCodex = useQuota((s) => s.refreshCodex);
  // Una lectura al iniciar y otra al cambiar de cuenta; después llegan las notificaciones de Codex.
  useEffect(() => {
    if (!ready || switching) return;
    const current = useQuota.getState().codex;
    if (current.accountId === active && (current.data || current.loading)) return;
    void refreshCodex(active);
  }, [ready, active, switching, refreshCodex]);
  const locale = useLocale();
  return useMemo(() => {
    // La identidad activa puede cambiar antes de que su lectura llegue al store compartido.
    const currentAccount = codex.accountId === active && !switching;
    const data = currentAccount ? codex.data : null;
    const windows = currentAccount ? codex.windows.length ? codex.windows.map(w => ({ ...w, label: windowLabel(w.windowDurationMins) })) : codexWindows(data) : [];
    return {
      summary: summarize(windows, { loading: switching || (codex.loading && !data), error: currentAccount && !!codex.error, now: Date.now() }),
      error: currentAccount ? codex.error : null,
      note: data && !windows.length ? tr('Codex no informa ventanas de uso para esta cuenta.') : null,
      refresh: () => { if (!accountSelectionPending('codex')) void refreshCodex(active); },
      refreshing: codex.loading,
    };
  }, [codex, active, switching, refreshCodex, locale]);
}

const fmtPct = formatQuotaPercent;

function stateText(summary: QuotaSummary) {
  if (summary.remaining == null && summary.windows.length) return tr('Cuota global desconocida');
  switch (summary.state) {
    case 'loading': return tr('Consultando…');
    case 'error': return tr('No se pudo consultar');
    case 'empty': return tr('Sin datos todavía');
    case 'stale': return tr('Desactualizado');
    default: return summary.remaining === 0 ? tr('Límite alcanzado') : tr('Dato oficial');
  }
}

function orbLabel(agent: AgentId, summary: QuotaSummary) {
  const name = AGENT_NAME[agent];
  if (summary.remaining == null) return tr('Cuota de {agent}: {state}', { agent: name, state: stateText(summary).toLowerCase() });
  const windows = summary.windows.map(w => {
    const blocked = windowBlocked(w, summary);
    const label = tr('{window}: {pct} restante', { window: w.label, pct: fmtPct(blocked ? 0 : w.remaining) });
    return blocked ? label + ' · ' + tr('Límite alcanzado') : label;
  }).join(' · ');
  return `${tr('Cuota de {agent}', { agent: name })} · ${windows}${summary.state === 'stale' ? ' · ' + tr('Desactualizado') : ''}`;
}

/* Geometría del SVG de referencia (56 × 56) */
const OUTER_R = 23;
const INNER_R = 16.5;
const OUTER_C = 2 * Math.PI * OUTER_R;
const INNER_C = 2 * Math.PI * INNER_R;

function windowBlocked(w: QuotaWindowView, summary: QuotaSummary) {
  return w.remaining === 0 || !!summary.weeklyBlocked && w.scope !== 'specific';
}

function HaloOrb({ agent, summary, detail }: { agent: AgentId; summary: QuotaSummary; detail: Detail }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const point = useMemo(() => (open ? besideDock(ref.current, 'bottom') : undefined), [open]);
  const general = summary.windows.filter((w) => w.scope !== 'specific');
  const weekly = general.find((w) => w.windowDurationMins === 10080);
  const outer = general.find((w) => w !== weekly);
  const inner = weekly ?? general[1];
  const label = orbLabel(agent, summary);
  const showData = summary.windows.length > 0;
  return (
    <>
      <button ref={ref} type="button" className="halo-orb" data-agent={agent} data-state={summary.state} data-blocked={summary.weeklyBlocked || undefined}
        data-tone={showData ? summary.tone ?? undefined : undefined} aria-label={label} data-tip={label} data-tip-side="right"
        aria-haspopup="dialog" aria-expanded={open} data-active={open || undefined} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 56 56" className="halo-svg" aria-hidden focusable="false">
          <circle className="halo-bg" cx="28" cy="28" r="27" />
          <circle className="halo-track" cx="28" cy="28" r={OUTER_R} strokeWidth="4" data-exhausted={outer?.remaining === 0 || undefined} />
          <circle className="halo-track halo-track-inner" cx="28" cy="28" r={INNER_R} strokeWidth="1.6" data-exhausted={inner?.remaining === 0 || undefined} />
          {showData && outer && <Ring r={OUTER_R} c={OUTER_C} width={4} w={outer} blocked={windowBlocked(outer, summary)} main />}
          {showData && inner && <Ring r={INNER_R} c={INNER_C} width={1.6} w={inner} blocked={windowBlocked(inner, summary)} />}
          <g className="halo-glyph" transform="translate(17.2 17.2) scale(.9)">
            <path d={PROVIDER_LOGO_PATH[agent]} fill="currentColor" />
          </g>
        </svg>
        {summary.state === 'stale' && <span className="halo-flag" aria-hidden />}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref.current} point={point} role="dialog" width={288}
        ariaLabel={tr('Cuota de {agent}', { agent: AGENT_NAME[agent] })} className="halo-panel">
        {open && <QuotaPanel agent={agent} detail={detail} />}
      </Popover>
    </>
  );
}

function Ring({ r, c, width, w, main, blocked }: { r: number; c: number; width: number; w: QuotaWindowView; main?: boolean; blocked: boolean }) {
  if (blocked) return null;
  const filled = (w.remaining / 100) * c;
  return (
    <circle className={main ? 'halo-ring halo-ring-main' : 'halo-ring'} data-tone={quotaTone(w.remaining)} cx="28" cy="28" r={r}
      strokeWidth={width} strokeDasharray={`${filled} ${c}`} transform="rotate(-90 28 28)" />
  );
}

function QuotaPanel({ agent, detail }: { agent: AgentId; detail: Detail }) {
  const summary = summarize(detail.summary.windows, { now: Date.now(), loading: detail.refreshing, error: detail.summary.state === 'error' || !!detail.error || Object.values(detail.summary.reasons ?? {}).includes('error') });
  const now = Date.now();
  const badge = summary.state === 'fresh' ? summary.remaining === 0 ? 'neutral' : 'ok' : summary.state === 'stale' ? 'warn' : summary.state === 'error' ? 'danger' : 'neutral';
  return (
    <div className="halo-panel-body" data-agent={agent}>
      <div className="halo-panel-head">
        <span className="halo-panel-title">{tr('Cuota de {agent}', { agent: AGENT_NAME[agent] })}</span>
        <span className="halo-badge" data-tone={badge}>{stateText(summary)}</span>
        {detail.refresh && (
          <button type="button" className="btn-icon halo-refresh" data-popover-focus aria-label={tr('Actualizar cuota')} data-tip={tr('Actualizar cuota')}
            aria-busy={detail.refreshing || undefined} aria-disabled={detail.refreshing || undefined} onClick={() => { if (!detail.refreshing) detail.refresh?.(); }}>
            <RefreshCw size={14} aria-hidden className="quota-refresh-icon" />
          </button>
        )}
      </div>
      {summary.windows.map((w) => {
        const blocked = windowBlocked(w, summary);
        const remaining = blocked ? 0 : w.remaining;
        const reading = quotaReadingLabel(summary, w.key);
        const tone = blocked ? 'exhausted' : quotaTone(w.remaining);
        const renewed = w.resetsAt != null && w.resetsAt * 1000 < now;
        const resetText = w.resetsAt == null ? tr('{agent} no informa la renovación', { agent: AGENT_NAME[agent] })
          : renewed ? tr('Se renovó {date}', { date: fmtRelative(w.resetsAt * 1000) })
          : tr('Se renueva {date}', { date: `${fmtRelative(w.resetsAt * 1000)} · ${fmt.dateTime(w.resetsAt * 1000, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` });
        const meta = [
          w.receivedAt ? tr('Última lectura: {date}', { date: fmtRelative(w.receivedAt) }) : '',
          resetText,
          reading,
          blocked ? tr('Límite alcanzado') : '',
        ].filter(Boolean).join(' · ');
        return (
          <div key={w.key} className="halo-row">
            <div className="halo-row-top">
              <span>{w.label}</span>
              <span className="tabular-nums halo-row-pct" data-tone={summary.reasons?.[w.key] && !blocked ? undefined : tone}>{tr('{pct} restante', { pct: fmtPct(remaining) })}</span>
            </div>
            <div className="halo-bar" tabIndex={0} role="meter" aria-valuenow={remaining} aria-valuetext={quotaBarLabel(w, reading, blocked)} aria-valuemin={0} aria-valuemax={100} aria-label={w.label} data-tip={quotaBarLabel(w, reading, blocked)} data-blocked={blocked || undefined}><span data-tone={summary.reasons?.[w.key] && !blocked ? undefined : tone} style={{ transform: `scaleX(${remaining / 100})` }} /></div>
            <div className="halo-row-sub">{meta}</div>
          </div>
        );
      })}
      {detail.error && <p className="halo-note selectable" role="alert" data-tone="danger">{detail.error}</p>}
      {detail.note && <p className="halo-note">{detail.note}</p>}
      {!summary.windows.length && !detail.note && !detail.error && summary.state !== 'loading' && <p className="halo-note">{tr('Datos no disponibles')}</p>}
    </div>
  );
}
