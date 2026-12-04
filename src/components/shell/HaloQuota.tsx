import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, accountSelectionPending } from '../../state/store';
import { useClaudeQuota as useSharedClaudeQuota } from '../../hooks/useClaudeQuota';
import { useQuota } from '../../state/quota';
import { codexPlan, codexWindows, summarize, quotaTone, formatQuotaPercent, type QuotaSummary, type QuotaWindowView } from '../../lib/quota';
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
  receivedAt: number | null;
  source: string | null;
  error?: string | null;
  note?: string | null;
  refresh?: () => void;
  refreshing?: boolean;
}

function useNow(open: boolean) {
  // Se recalcula al abrir y al cambiar los datos; sin temporizadores permanentes.
  return useMemo(() => Date.now(), [open]);
}

function useClaudeQuota(): Detail {
  const q = useSharedClaudeQuota(true);
  return { summary: q.summary, receivedAt: q.snapshot?.receivedAt ?? null,
    source: q.snapshot?.accountLabel ?? null, note: q.note,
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
  const now = useNow(codex.receivedAt != null);
  const locale = useLocale();
  return useMemo(() => {
    // La identidad activa puede cambiar antes de que su lectura llegue al store compartido.
    const currentAccount = codex.accountId === active && !switching;
    const data = currentAccount ? codex.data : null;
    const windows = codexWindows(data);
    const plan = codexPlan(data);
    return {
      summary: summarize(windows, { loading: switching || (codex.loading && !data), error: currentAccount && !!codex.error, now }),
      receivedAt: currentAccount ? codex.receivedAt : null,
      source: plan.planType ? tr('plan {plan}', { plan: plan.planType }) : null,
      error: currentAccount ? codex.error : null,
      note: data && !windows.length ? tr('Codex no informa ventanas de uso para esta cuenta.') : null,
      refresh: () => { if (!accountSelectionPending('codex')) void refreshCodex(active); },
      refreshing: codex.loading,
    };
  }, [codex, now, active, switching, refreshCodex, locale]);
}

const fmtPct = formatQuotaPercent;

function stateText(summary: QuotaSummary) {
  if (summary.remaining == null && summary.windows.length) return tr('Cuota global desconocida');
  switch (summary.state) {
    case 'loading': return tr('Consultando…');
    case 'error': return tr('No se pudo consultar');
    case 'empty': return tr('Sin datos todavía');
    case 'stale': return tr('Desactualizado');
    default: return tr('Dato oficial');
  }
}

function orbLabel(agent: AgentId, summary: QuotaSummary) {
  const name = AGENT_NAME[agent];
  if (summary.remaining == null) return tr('Cuota de {agent}: {state}', { agent: name, state: stateText(summary).toLowerCase() });
  const windows = summary.windows.map((w) => tr('{window}: {pct} restante', { window: w.label, pct: fmtPct(w.remaining) })).join(' · ');
  return `${tr('Cuota de {agent}', { agent: name })} · ${windows}${summary.state === 'stale' ? ' · ' + tr('Desactualizado') : ''}`;
}

/* Geometría del SVG de referencia (56 × 56) */
const OUTER_R = 23;
const INNER_R = 16.5;
const OUTER_C = 2 * Math.PI * OUTER_R;
const INNER_C = 2 * Math.PI * INNER_R;

function HaloOrb({ agent, summary, detail }: { agent: AgentId; summary: QuotaSummary; detail: Detail }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const point = useMemo(() => (open ? besideDock(ref.current, 'bottom') : undefined), [open]);
  const [outer, inner] = summary.windows.filter((w) => w.scope !== 'specific');
  const label = orbLabel(agent, summary);
  const showData = summary.state === 'fresh' || summary.state === 'stale';
  return (
    <>
      <button ref={ref} type="button" className="halo-orb" data-agent={agent} data-state={summary.state}
        data-tone={showData ? summary.tone ?? undefined : undefined} aria-label={label} data-tip={label} data-tip-side="right"
        aria-haspopup="dialog" aria-expanded={open} data-active={open || undefined} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 56 56" className="halo-svg" aria-hidden focusable="false">
          <circle className="halo-bg" cx="28" cy="28" r="27" />
          <circle className="halo-track" cx="28" cy="28" r={OUTER_R} strokeWidth="4" />
          <circle className="halo-track halo-track-inner" cx="28" cy="28" r={INNER_R} strokeWidth="1.6" />
          {showData && outer && <Ring r={OUTER_R} c={OUTER_C} width={4} w={outer} main />}
          {showData && inner && <Ring r={INNER_R} c={INNER_C} width={1.6} w={inner} />}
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

function Ring({ r, c, width, w, main }: { r: number; c: number; width: number; w: QuotaWindowView; main?: boolean }) {
  const filled = (w.remaining / 100) * c;
  return (
    <circle className={main ? 'halo-ring halo-ring-main' : 'halo-ring'} data-tone={quotaTone(w.remaining)} cx="28" cy="28" r={r}
      strokeWidth={width} strokeDasharray={`${filled} ${c}`} transform="rotate(-90 28 28)" />
  );
}

function QuotaPanel({ agent, detail }: { agent: AgentId; detail: Detail }) {
  const { summary } = detail;
  const now = Date.now();
  const badge = summary.state === 'fresh' ? 'ok' : summary.state === 'stale' ? 'warn' : summary.state === 'error' ? 'danger' : 'neutral';
  return (
    <div className="halo-panel-body" data-agent={agent}>
      <div className="halo-panel-head">
        <span className="halo-panel-title">{tr('Cuota de {agent}', { agent: AGENT_NAME[agent] })}</span>
        <span className="halo-badge" data-tone={badge}>{stateText(summary)}</span>
        {detail.refresh && (
          <button type="button" className="btn-icon halo-refresh" data-popover-focus aria-label={tr('Actualizar cuota')} data-tip={tr('Actualizar cuota')}
            aria-busy={detail.refreshing || undefined} disabled={detail.refreshing} onClick={detail.refresh}>
            <RefreshCw size={14} aria-hidden className={detail.refreshing ? 'animate-spin' : undefined} />
          </button>
        )}
      </div>
      {summary.windows.map((w) => {
        const tone = quotaTone(w.remaining);
        const renewed = w.resetsAt != null && w.resetsAt * 1000 < now;
        return (
          <div key={w.key} className="halo-row">
            <div className="halo-row-top">
              <span>{w.label}</span>
              <span className="tabular-nums halo-row-pct" data-tone={summary.state === 'stale' ? undefined : tone}>{tr('{pct} restante', { pct: fmtPct(w.remaining) })}</span>
            </div>
            <div className="halo-bar"><span data-tone={summary.state === 'stale' ? undefined : tone} style={{ transform: `scaleX(${w.remaining / 100})` }} /></div>
            <div className="halo-row-sub">
              {w.receivedAt && <span>{tr('Última lectura: {date}', { date: fmtRelative(w.receivedAt) })} · </span>}
              {w.resetsAt == null ? tr('{agent} no informa la renovación', { agent: AGENT_NAME[agent] })
                : renewed ? tr('Se renovó {date}', { date: fmtRelative(w.resetsAt * 1000) })
                : tr('Se renueva {date}', { date: `${fmtRelative(w.resetsAt * 1000)} · ${fmt.dateTime(w.resetsAt * 1000, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` })}
            </div>
          </div>
        );
      })}
      {detail.error && <p className="halo-note selectable" role="alert" data-tone="danger">{detail.error}</p>}
      {detail.note && <p className="halo-note">{detail.note}</p>}
      {(detail.receivedAt || detail.source) && (
        <p className="halo-note halo-meta">
          {[detail.source, detail.receivedAt ? tr('recibido {date}', { date: fmtRelative(detail.receivedAt) }) : null].filter(Boolean).join(' · ')}
          {summary.state === 'stale' && ' · ' + (agent === 'claude' ? tr('la ventana se renovó desde entonces; se actualizará con el próximo turno') : tr('la ventana se renovó desde entonces'))}
        </p>
      )}
    </div>
  );
}
