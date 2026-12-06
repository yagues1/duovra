import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { useQuota } from '../state/quota';
import { claudeWindows, summarize, type ClaudeSnapshot } from '../lib/quota';
import { tr } from '../i18n';

export function claudeProbeNote(status: string | null): string | null {
  if (status === 'validationRequired') return tr('Refresco automático pendiente de validar con una cuenta autorizada en Windows. Se conservan las lecturas de los turnos.');
  if (status === 'incompatible') return tr('Esta cuenta, plan o versión de Claude Code no admite la consulta de cuota.');
  if (status === 'unknown') return tr('Claude Code no devolvió ventanas de cuota. El uso restante es desconocido.');
  if (status === 'failed') return tr('La consulta falló. La última cuota válida puede estar desactualizada.');
  if (status === 'busy') return tr('El refresco esperará a que no haya turnos activos.');
  return null;
}

/** Solo Halo programa el sondeo; Ajustes reutiliza exactamente el mismo estado y acción. */
export function useClaudeQuota(poll = false) {
  const stored = useStore((s) => s.settings['quota.claude']) as Record<string, ClaudeSnapshot> | undefined;
  const active = useStore((s) => (s.settings['accounts.active.claude'] as string | null) || null);
  const ready = useStore((s) => s.ready);
  const switching = useStore((s) => !!s.accountChanges.claude);
  const query = useQuota((s) => s.claude);
  const refresh = useQuota((s) => s.refreshClaude);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!poll || !ready || switching) return;
    // El sondeo experimental está desactivado hasta validarse con una cuenta real: solo se
    // actualiza el reloj local para recalcular antigüedad y fechas de renovación sin invocar CLI.
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [poll, ready, active, switching]);
  const snapshot = switching ? undefined : stored?.[active ?? 'default'];
  const status = query.accountId === active ? query.status : null;
  const windows = claudeWindows(snapshot);
  return { snapshot, stored, active, windows, summary: summarize(windows, { now: Math.max(now, Date.now()), error: status === 'failed' || status === 'incompatible' || status === 'unknown', loading: query.accountId === active && query.loading }),
    refresh, loading: query.accountId === active && query.loading, note: claudeProbeNote(status) };
}
