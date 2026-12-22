import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, accountSelectionPending } from '../../state/store';
import { useClaudeQuota as useSharedClaudeQuota } from '../../hooks/useClaudeQuota';
import { useQuota } from '../../state/quota';
import { forceQuotaRefresh, quotaUpdatedAt, startQuotaAutoRefresh } from '../../state/quotaAuto';
import { codexLimitWindows, codexWindows, googleWindows, summarize, quotaTone, relabelWindow, formatQuotaPercent, type QuotaSummary, type QuotaWindowView } from '../../lib/quota';
import type { AgentId } from '../../lib/types';
import { PROVIDERS } from '../../lib/providers';
import { besideDock } from '../activity/ActivityCenter';
import { QuotaCard } from '../quota/QuotaCard';
import { Popover } from '../ui/Popover';
import { GeminiLogoDefs, GeminiLogoShape, PROVIDER_LOGO_PATH } from '../ui/ProviderLogo';
import { tr, useLocale, useTr } from '../../i18n';

/**
 * Orbes Halo del Dock (1.0.15): uno por proveedor, con su logotipo en el centro y dos anillos
 * concéntricos. El exterior (4 u en un SVG de 56 × 56) es la ventana más corta y el interior, más
 * fino, la siguiente. Cada anillo se llena con el porcentaje RESTANTE real y toma verde, ámbar o rojo.
 * Un plan de Codex con una sola ventana (30 días en el gratuito) tiene un solo anillo.
 * Sin datos, los anillos quedan punteados; desactualizados, en gris. Nada se anima de forma continua.
 */
export function QuotaOrbs() {
  useTr();
  const ready = useStore((s) => s.ready);
  // Planificador único de cuotas (1.0.21): va primero para hidratar la caché antes que las lecturas.
  useEffect(() => {
    if (!ready) return;
    return startQuotaAutoRefresh();
  }, [ready]);
  const claude = useClaudeQuota();
  const codex = useCodexQuota();
  const google = useGoogleQuota();
  const detection = useStore((s) => s.detection);
  const googleInstalled = detection?.find((d) => d.agent === 'google')?.installed;
  const hasCachedGoogle = useStore((s) => {
    const cached = s.settings['quota.google'];
    return !!cached && typeof cached === 'object';
  });
  const showGoogle = detection === null || !!googleInstalled || hasCachedGoogle;
  return (
    <div className="dock-quota" role="group" aria-label={tr('Cuota restante')}>
      <HaloOrb agent="claude" summary={claude.summary} detail={claude} />
      <HaloOrb agent="codex" summary={codex.summary} detail={codex} />
      {showGoogle && <HaloOrb agent="google" summary={google.summary} detail={google} />}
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
    refresh: () => void forceQuotaRefresh('claude'), refreshing: q.loading };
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
    const windows = currentAccount ? codex.windows.length ? codex.windows.map(relabelWindow) : [...codexWindows(data), ...codexLimitWindows(data)] : [];
    return {
      summary: summarize(windows, { loading: switching || (codex.loading && !data), error: currentAccount && !!codex.error, now: Date.now() }),
      error: currentAccount ? codex.error : null,
      note: data && !windows.length ? tr('Codex no informa ventanas de uso para esta cuenta.') : null,
      refresh: () => { if (!accountSelectionPending('codex')) void forceQuotaRefresh('codex'); },
      refreshing: codex.loading,
    };
  }, [codex, active, switching, refreshCodex, locale]);
}

/** Google: hidrata al instante desde caché local; las lecturas las programa `quotaAuto`. */
export function useGoogleQuota(): Detail {
  const cached = useStore((s) => {
    const raw = s.settings['quota.google'];
    return raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
  });
  const google = useQuota((s) => s.google);
  const locale = useLocale();
  return useMemo(() => {
    const data = google.data ?? cached;
    const windows = googleWindows(data);
    return {
      summary: summarize(windows, { loading: google.loading && !data, error: !!google.error, now: Date.now() }),
      error: google.error,
      note: data && !windows.length ? tr('Google no informa ventanas de uso para esta sesión.') : null,
      refresh: () => void forceQuotaRefresh('google'),
      refreshing: google.loading,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google, cached, locale]);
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
  const name = PROVIDERS[agent].short;
  if (summary.remaining == null) return tr('Cuota de {agent}: {state}', { agent: name, state: stateText(summary).toLowerCase() });
  // Los límites de un modelo solo se mencionan si están agotados: el detalle está en la tarjeta.
  const windows = summary.windows.filter(w => w.scope !== 'specific' || w.remaining === 0).map(w => {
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

/** «hace 12 s», «hace 3 min»…: antigüedad compacta de la última lectura válida. */
export function quotaAge(at: number | null, now = Date.now()): string {
  if (at == null) return tr('Sin lectura todavía');
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return tr('Actualizado hace {n} s', { n: s });
  if (s < 3600) return tr('Actualizado hace {n} min', { n: Math.round(s / 60) });
  return tr('Actualizado hace {n} h', { n: Math.round(s / 3600) });
}

/**
 * Sin tooltip al pasar el puntero (1.0.28): ni `data-tip` ni `title`, para que nada tape ni corte la
 * tarjeta de cuota que abre el clic. El nombre accesible completo va en `aria-label`.
 */
function HaloOrb({ agent, summary, detail }: { agent: AgentId; summary: QuotaSummary; detail: Detail }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const point = useMemo(() => (open ? besideDock(ref.current, 'bottom') : undefined), [open]);
  const general = summary.windows.filter((w) => w.scope !== 'specific');
  const weekly = general.find((w) => w.windowDurationMins === 10080);
  // Codex informa de todas las ventanas del plan; en Claude y Google, la que falta es un dato pendiente.
  const single = agent === 'codex' && general.length === 1;
  const outer = single ? general[0] : general.find((w) => w !== weekly);
  const inner = single ? undefined : weekly ?? general[1];
  const label = `${orbLabel(agent, summary)} · ${quotaAge(quotaUpdatedAt(agent))}`;
  const showData = summary.windows.length > 0;
  const outerExhausted = !!(showData && outer && windowBlocked(outer, summary));
  const innerExhausted = !!(showData && inner && windowBlocked(inner, summary));
  const outerDashed = !showData || !outer || outerExhausted;
  const innerDashed = !showData || !inner || innerExhausted;
  const geminiId = `halo-gemini-${agent}`;
  return (
    <>
      <button ref={ref} type="button" className="halo-orb" data-agent={agent} data-state={summary.state} data-blocked={summary.weeklyBlocked || undefined}
        data-tone={showData ? summary.tone ?? undefined : undefined} aria-label={label}
        aria-haspopup="dialog" aria-expanded={open} data-active={open || undefined}
        onClick={() => {
          // El clic es también una lectura forzada: inmediata, sin debounce ni espera al sondeo.
          if (!open) void forceQuotaRefresh(agent);
          setOpen((o) => !o);
        }}>
        <svg viewBox="0 0 56 56" className="halo-svg" aria-hidden focusable="false">
          {agent === 'google' && (
            <defs>
              <GeminiLogoDefs id={geminiId} />
            </defs>
          )}
          <circle className="halo-bg" cx="28" cy="28" r="27" />
          <circle className="halo-track" cx="28" cy="28" r={OUTER_R} strokeWidth="4"
            data-exhausted={outerExhausted || undefined}
            data-dashed={outerDashed || undefined}
            strokeDasharray={outerDashed ? '2 3.2' : undefined} />
          {!single && <circle className="halo-track halo-track-inner" cx="28" cy="28" r={INNER_R} strokeWidth="1.6"
            data-exhausted={innerExhausted || undefined}
            data-dashed={innerDashed || undefined}
            strokeDasharray={innerDashed ? '2 3.2' : undefined} />}
          {showData && outer && <Ring r={OUTER_R} c={OUTER_C} width={4} w={outer} blocked={outerExhausted} main />}
          {showData && inner && <Ring r={INNER_R} c={INNER_C} width={1.6} w={inner} blocked={innerExhausted} />}
          <g className="halo-glyph" transform="translate(17.2 17.2) scale(.9)">
            {agent === 'google' ? <GeminiLogoShape id={geminiId} /> : <path d={PROVIDER_LOGO_PATH[agent]} fill="currentColor" />}
          </g>
        </svg>
        {summary.state === 'stale' && <span className="halo-flag" aria-hidden />}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref.current} point={point} placement="top-start" role="dialog" width={288}
        ariaLabel={tr('Cuota de {agent}', { agent: PROVIDERS[agent].short })} className="halo-panel">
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
  return <QuotaCard agent={agent} summary={summary} refreshing={detail.refreshing} onRefresh={detail.refresh} error={detail.error} note={detail.note} />;
}
