import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { useQuota } from '../state/quota';
import { claudeWindows, summarize, type ClaudeSnapshot } from '../lib/quota';
import { tr } from '../i18n';

export function claudeProbeNote(status: string | null): string | null {
  // `validationRequired` (sistemas sin la sonda) y `busy` no son avisos: la lectura de los turnos se conserva.
  if (status === 'incompatible') return tr('Esta cuenta, plan o versión de Claude Code no admite la consulta de cuota.');
  if (status === 'unknown') return tr('Claude Code no devolvió ventanas de cuota. El uso restante es desconocido.');
  if (status === 'failed') return tr('La consulta falló. La última cuota válida puede estar desactualizada.');
  return null;
}

export const AUTO_REFRESH_MS = 5 * 60_000;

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
    // Lectura automática independiente de los turnos (sin mensajes de chat): al abrir, al cambiar de cuenta
    // y cada AUTO_REFRESH_MS. El backend aplica backoff si falla y la omite mientras haya turnos activos.
    void useQuota.getState().refreshClaude(false);
    const clock = window.setInterval(() => setNow(Date.now()), 60_000);
    const auto = window.setInterval(() => void useQuota.getState().refreshClaude(false), AUTO_REFRESH_MS);
    return () => { window.clearInterval(clock); window.clearInterval(auto); };
  }, [poll, ready, active, switching]);
  const snapshot = switching ? undefined : stored?.[active ?? 'default'];
  const status = query.accountId === active ? query.status : null;
  const windows = claudeWindows(snapshot);
  return { snapshot, stored, active, windows, summary: summarize(windows, { now: Math.max(now, Date.now()), error: status === 'failed' || status === 'incompatible' || status === 'unknown', loading: query.accountId === active && query.loading }),
    refresh, loading: query.accountId === active && query.loading, note: claudeProbeNote(status) };
}
