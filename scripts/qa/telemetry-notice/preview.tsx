// Recinto visual del aviso de Analytics (QA, no forma parte del paquete). Monta la vista real con los
// estilos reales, sin backend: no hay Tauri, red, SQLite ni telemetría. Parámetros:
// ?lang=es|en&hue=<HueId>&contrast=high&failed=1&kind=informative&renewal=1
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/styles/globals.css';
import { setLocale } from '../../../src/i18n';
import { asHue, hueVars } from '../../../src/lib/hues';
import { TelemetryNoticeView } from '../../../src/components/settings/TelemetryPrivacy';
import type { TelemetryStatus } from '../../../src/lib/telemetry';

const q = new URLSearchParams(location.search);
setLocale(q.get('lang') === 'en' ? 'en' : 'es');
const root = document.documentElement;
root.lang = q.get('lang') === 'en' ? 'en' : 'es';
for (const [k, v] of Object.entries(hueVars(asHue(q.get('hue'))))) root.style.setProperty(k, v);
if (q.get('contrast') === 'high') root.dataset.contrast = 'high';
const kind = q.get('kind') === 'informative' ? 'informative' : 'consent';
const automatic = ['opens', 'new_installations', 'active_installations', 'messages', 'session_seconds', 'startup_ms', 'models', 'features'] as const;
const optional = ['unexpected_closes', 'language', 'errors', 'failed_operations', 'ram_mib', 'cpu_percent'] as const;
// Estado sintético: régimen mixto (automáticas + opcionales) o solo opcionales.
const status: TelemetryStatus = { decision: 'pending', available: true, service: 'configured', mode: kind === 'informative' ? 'hybrid' : 'consent',
  notice: 'pending', automatic: 'inactive', noticeRevision: 2, consentVersion: '2.4', consentRenewal: q.get('renewal') === '1',
  excluded: false, excludedBySetting: false, excludedByEnv: false, pendingAggregates: 0, pendingBatches: 0, pendingDays: 0,
  automaticMetrics: kind === 'informative' ? [...automatic] : [],
  consentMetrics: kind === 'informative' ? [...optional] : [...automatic, ...optional] };
const log: string[] = [];
(window as unknown as { __noticeLog: string[] }).__noticeLog = log;

function Stage() {
  const [open, setOpen] = useState(true);
  return <div style={{ height: '100vh', background: 'var(--bg-window)', color: 'var(--text-secondary)', padding: 24 }}>
    <p>Duovra</p>
    {open && <TelemetryNoticeView kind={kind} status={status} failed={q.get('failed') === '1'}
      onChoice={(choice) => { log.push(choice ? 'accept' : 'decline'); if (q.get('failed') !== '1') setOpen(false); }}
      onDismiss={() => { log.push('dismiss'); setOpen(false); }} />}
  </div>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Stage /></StrictMode>);
