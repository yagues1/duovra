import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { tr } from '../../i18n';
import { PROVIDERS } from '../../lib/providers';
import { quotaReadingLabel, type QuotaSummary, type QuotaWindowView } from '../../lib/quota';
import type { AgentId } from '../../lib/types';
import { QuotaBar } from './QuotaBar';

interface Props {
  agent: AgentId;
  summary: QuotaSummary;
  refreshing?: boolean;
  refreshDisabled?: boolean;
  onRefresh?: () => void;
  error?: string | null;
  note?: string | null;
  /** Contenido adicional bajo las ventanas (créditos, avisos del proveedor). */
  children?: ReactNode;
}

/** Estado excepcional que merece una insignia; el estado normal no repite texto. */
export function quotaBadge(summary: QuotaSummary): { text: string; tone: 'warn' | 'danger' | 'neutral' } | null {
  if (summary.state === 'error') return { text: tr('No se pudo consultar'), tone: 'danger' };
  if (summary.state === 'stale') return { text: tr('Desactualizado'), tone: 'warn' };
  if (summary.remaining == null && summary.windows.length) return { text: tr('Cuota global desconocida'), tone: 'neutral' };
  return null;
}

/**
 * Tarjeta de cuota única para Claude, Codex y Google (Halo y Ajustes). Estable en tamaño: mientras se
 * refresca conserva las ventanas visibles y solo gira el icono; el título usa el nombre corto del
 * proveedor y no se trunca; no hay notas técnicas permanentes.
 */
export function QuotaCard({ agent, summary, refreshing, refreshDisabled, onRefresh, error, note, children }: Props) {
  const badge = quotaBadge(summary);
  const specific = summary.windows.filter((w) => w.scope === 'specific');
  const bar = (w: QuotaWindowView) => (
    <QuotaBar key={w.key} w={w} stale={!!summary.reasons?.[w.key]} readingNote={summary.reasons?.[w.key] ? quotaReadingLabel(summary, w.key) : undefined}
      blocked={!!summary.weeklyBlocked && w.scope !== 'specific'} />
  );
  return (
    <div className="halo-panel-body quota-card" data-agent={agent} data-refreshing={refreshing || undefined}>
      <div className="halo-panel-head">
        <span className="halo-panel-title">{tr('Cuota de {agent}', { agent: PROVIDERS[agent].short })}</span>
        {badge && <span className="halo-badge" data-tone={badge.tone}>{badge.text}</span>}
        {onRefresh && (
          <button type="button" className="btn-icon halo-refresh" data-popover-focus aria-label={tr('Actualizar cuota')}
            aria-busy={refreshing || undefined} aria-disabled={refreshing || refreshDisabled || undefined}
            onClick={() => { if (!refreshing && !refreshDisabled) onRefresh(); }}>
            <RefreshCw size={14} aria-hidden className="quota-refresh-icon" />
          </button>
        )}
      </div>
      {summary.windows.filter((w) => w.scope !== 'specific').map(bar)}
      {specific.length > 0 && (
        <div className="quota-specific" role="group" aria-label={tr('Límites específicos')}>
          <p className="quota-specific-title" aria-hidden>{tr('Límites específicos')}</p>
          {specific.map(bar)}
        </div>
      )}
      {error && <p className="halo-note selectable" role="alert" data-tone="danger">{error}</p>}
      {note && <p className="halo-note" role="status">{note}</p>}
      {!summary.windows.length && !note && !error && summary.state !== 'loading' && <p className="halo-note">{tr('Datos no disponibles')}</p>}
      {children}
    </div>
  );
}
