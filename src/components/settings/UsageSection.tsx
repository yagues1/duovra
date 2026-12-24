import { ChartNoAxesCombined } from 'lucide-react';
import { useEffect } from 'react';
import { useClaudeQuota } from '../../hooks/useClaudeQuota';
import { tr } from '../../i18n';
import { codexPlan, relabelWindow, summarize } from '../../lib/quota';
import { useQuota } from '../../state/quota';
import { forceQuotaRefresh } from '../../state/quotaAuto';
import { useStore } from '../../state/store';
import { QuotaCard } from '../quota/QuotaCard';
import { useGoogleQuota } from '../shell/HaloQuota';
import { Card } from '../ui/Controls';
import { Row } from './parts';
import { setting } from './settingsIndex';

export function UsageSection() {
  const setView = useStore((s) => s.setView);
  return (
    <>
      <Card name="quota" title={setting('quota').label} description={setting('quota').hint}>
        <ClaudeQuota />
        <CodexQuota />
        <GoogleQuota />
      </Card>
      <Card title={tr('Coste de uso')}>
        <Row id="statistics">
          <button type="button" className="btn" onClick={() => setView('stats')}><ChartNoAxesCombined size={13} aria-hidden /> {tr('Abrir estadísticas')}</button>
        </Row>
      </Card>
    </>
  );
}

function GoogleQuota() {
  const q = useGoogleQuota();
  const summary = summarize(q.summary.windows, { now: Date.now(), loading: q.refreshing && !q.summary.windows.length, error: !!q.error });
  return (
    <div className="settings-provider-quota">
      <QuotaCard agent="google" summary={summary} refreshing={q.refreshing} onRefresh={q.refresh} error={q.error} note={q.note} />
    </div>
  );
}

function CodexQuota() {
  const active = useStore(s => (s.settings['accounts.active.codex'] as string | null | undefined) || null);
  const switching = useStore(s => !!s.accountChanges.codex);
  const quota = useQuota((s) => s.codex);
  const refresh = useQuota((s) => s.refreshCodex);
  useEffect(() => {
    const current = useQuota.getState().codex;
    if (!switching && !(current.accountId === active && (current.data || current.loading || current.error))) void refresh(active);
  }, [active, switching, refresh]);
  // Durante un cambio de cuenta no se reutiliza una lectura perteneciente a otra identidad.
  const data = quota.accountId === active && !switching ? quota.data : null;
  const windows = quota.accountId === active && !switching ? quota.windows.map(relabelWindow) : [];
  const plan = codexPlan(data);
  const summary = summarize(windows, { now: Date.now(), loading: switching || quota.loading, error: quota.accountId === active && !!quota.error });
  return (
    <div className="settings-provider-quota">
      <QuotaCard agent="codex" summary={summary} refreshing={quota.loading} refreshDisabled={switching} onRefresh={() => void forceQuotaRefresh('codex')}
        error={quota.accountId === active ? quota.error : null}
        note={!windows.length && data ? tr('Codex no informa ventanas de uso para esta cuenta.') : null}>
        {plan.credits && <p className="halo-note">
          {tr('créditos {value}', { value: plan.credits.hasCredits ? (plan.credits.balance ?? tr('sí')) : tr('no') })}
        </p>}
      </QuotaCard>
    </div>
  );
}

/** Última instantánea oficial de la cuenta activa; se actualiza sola y a demanda, sin enviar mensajes. */
function ClaudeQuota() {
  const { snapshot, stored, active: activeId, windows, summary, loading, note } = useClaudeQuota();
  const others = Object.entries(stored ?? {}).filter(([key]) => key !== (activeId ?? 'default'));
  return (
    <div className="settings-provider-quota">
      <QuotaCard agent="claude" summary={summary} refreshing={loading} onRefresh={() => void forceQuotaRefresh('claude')} note={note}>
        {!snapshot && <p className="halo-note">
          {tr('Claude Code comunica el uso de la suscripción al terminar cada respuesta. Aparecerá aquí después del primer turno con esta cuenta. Con una API key o un proveedor en la nube puede no comunicarse.')}
        </p>}
        {!!snapshot && !windows.length && <p className="halo-note">{tr('El último evento no incluía porcentajes de uso (estado: {status}).', { status: snapshot.status ?? tr('desconocido') })}</p>}
        {!windows.length && others.length > 0 && <p className="halo-note">{others.length === 1 ? tr('También hay datos de otra cuenta; se muestran al activarla.') : tr('También hay datos de {n} otras cuentas; se muestran al activarlas.', { n: others.length })}</p>}
      </QuotaCard>
    </div>
  );
}
