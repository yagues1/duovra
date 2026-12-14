import { useEffect, useId, useRef, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ChartColumn, ChevronLeft, Clock, ExternalLink, EyeOff, ListPlus, ShieldCheck } from 'lucide-react';
import { getLocale, tr, type Locale } from '../../i18n';
import {
  completeTelemetryNotice, dismissTelemetryNoticeForSession, setTelemetryConsent, setTelemetryExcluded, setTelemetryObjection,
  telemetryNoticeKind, telemetryStateLabel, useTelemetryNoticeVisible, useTelemetryStatus, type TelemetryMetric, type TelemetryStatus,
} from '../../lib/telemetry';
import { Card } from '../ui/Controls';
import { platform } from '../../lib/platform';

/**
 * Política completa publicada en la web oficial, en el idioma de la interfaz (fuente: docs/privacy.md).
 * La versión resumida va dentro de la aplicación.
 */
export const PRIVACY_POLICY_URL: Record<Locale, string> = {
  es: 'https://duovra.pages.dev/privacidad',
  en: 'https://duovra.pages.dev/en/privacy',
};
const openPolicy = () => void openUrl(PRIVACY_POLICY_URL[getLocale()]).catch(() => {});

export type TelemetryNoticeKind = 'consent' | 'informative';

const metricLabel = (metric: TelemetryMetric) => ({
  opens: tr('Aperturas'),
  new_installations: tr('Instalaciones nuevas'),
  active_installations: tr('Instalaciones activas'),
  messages: tr('Mensajes'),
  provider_outcomes: tr('Desenlace por proveedor'),
  turn_duration_ms: tr('Duración de turno'),
  session_seconds: tr('Duración de las sesiones'),
  startup_ms: tr('Tiempo de arranque'),
  unexpected_closes: tr('Cierres inesperados'),
  models: tr('Familias de modelos'),
  features: tr('Funciones utilizadas'),
  activation: tr('Hitos de activación'),
  install_age_bucket: tr('Antigüedad local por tramo'),
  cli_combo: tr('Combinación de CLIs'),
  multi_agent: tr('Uso multi-agente'),
  updater: tr('Salud del actualizador'),
  language: tr('Idioma'),
  errors: tr('Códigos de error'),
  failed_operations: tr('Operaciones fallidas'),
  ram_mib: tr('Memoria RAM'),
  cpu_percent: tr('Uso de CPU'),
})[metric];
/**
 * 1.0.26: la memoria y la CPU del proceso solo se miden en Windows (el muestreo no existe en macOS ni
 * Linux). Fuera de Windows no se anuncian como datos recogidos: se muestra un estado explícito aparte.
 */
const SYSTEM_METRICS: ReadonlySet<TelemetryMetric> = new Set(['ram_mib', 'cpu_percent']);
export const systemMetricsMeasured = () => platform() === 'windows';
export const visibleMetrics = (metrics: TelemetryMetric[]) =>
  systemMetricsMeasured() ? metrics : metrics.filter((metric) => !SYSTEM_METRICS.has(metric));
const metricList = (metrics: TelemetryMetric[]) => visibleMetrics(metrics).map(metricLabel).join(', ');
const unmeasuredSystemMetrics = (metrics: TelemetryMetric[]) =>
  !systemMetricsMeasured() && metrics.some((metric) => SYSTEM_METRICS.has(metric));
function SystemMetricsUnavailable({ metrics }: { metrics: TelemetryMetric[] }) {
  if (!unmeasuredSystemMetrics(metrics)) return null;
  return <p className="telemetry-control-list telemetry-unavailable" data-testid="system-metrics-unavailable">
    {tr('Memoria RAM y uso de CPU: no disponibles en este sistema. Duovra solo las mide en Windows, así que aquí no se recogen ni se envían.')}
  </p>;
}

/** Resumen de la política. Distingue lo automático (si existe) de lo opcional, sin afirmar anonimato total. */
function PolicyDetails({ kind, status }: { kind: TelemetryNoticeKind; status?: TelemetryStatus | null }) {
  const automatic = status?.automaticMetrics ?? [];
  const optional = status?.consentMetrics ?? [];
  return <>
    <p>{tr('Duovra calcula en tu equipo totales diarios de uso, rendimiento y estabilidad para mejorar la aplicación. No utiliza publicidad ni vende datos.')}</p>
    {kind === 'informative' && automatic.length > 0 && <p>{tr('Automáticas, tras este aviso: {list}.', { list: metricList(automatic) })}</p>}
    {optional.length > 0 && <p>{tr('Opcionales, solo si las aceptas: {list}.', { list: metricList(optional) })}</p>}
    <SystemMetricsUnavailable metrics={[...automatic, ...optional]} />
    <p>{tr('Los envíos no llevan ningún identificador de instalación, usuario ni equipo, ni la hora: solo totales por día, la versión y la plataforma de Duovra, y un código aleatorio propio de cada envío para no contarlo dos veces.')}</p>
    <p>{tr('Nunca se envían conversaciones, prompts, respuestas, código, archivos, rutas, proyectos, credenciales, identidad, ubicación ni comandos.')}</p>
    <p>{tr('Los datos se reciben en Cloudflare (Workers y D1). Tu dirección IP interviene en la conexión y se usa brevemente para frenar abusos, pero no se guarda ni forma parte de las estadísticas.')}</p>
    <p>{tr('Los totales se conservan un máximo de 90 días. Puedes cambiar tu decisión en cualquier momento desde Ajustes, sin que se limite ninguna función.')}</p>
  </>;
}

const points = () => [
  { icon: ChartColumn, title: tr('Solo totales diarios'), detail: tr('Calculados en tu equipo, sin identificadores de instalación ni de usuario.') },
  { icon: EyeOff, title: tr('Sin recopilar tus conversaciones ni archivos'), detail: tr('Ni prompts, código, rutas, proyectos ni credenciales.') },
  { icon: ShieldCheck, title: tr('Tú decides'), detail: tr('Rechazar no limita ninguna función. Puedes cambiarlo en Ajustes.') },
];

/** Qué cambia en la política 2.4 para quien ya había aceptado una versión anterior (docs/privacy.md §3). */
const changes = () => [
  { icon: ListPlus, title: tr('Más contadores'), detail: tr('Primeros pasos, antigüedad por tramos, resultado y duración de los turnos por proveedor, CLIs instaladas, actualizador, plataforma y canal.') },
  { icon: Clock, title: tr('Total parcial de hoy'), detail: tr('Antes solo se enviaban días terminados. Ahora también el día en curso, como máximo cada tres horas.') },
  { icon: ChartColumn, title: tr('Cifras exactas'), detail: tr('El panel privado ya no oculta las cifras con menos de 3 aportaciones. Ninguna lleva un identificador.') },
  { icon: ShieldCheck, title: tr('Lo que no cambia'), detail: tr('Nunca se envían prompts, código, rutas ni proyectos. Rechazar no limita ninguna función.') },
];

export interface TelemetryNoticeViewProps {
  /** `consent`: solo estadísticas opcionales. `informative`: aviso de las automáticas y elección sobre las opcionales. */
  kind?: TelemetryNoticeKind;
  status?: TelemetryStatus | null;
  busy?: boolean;
  failed?: boolean;
  /** Elección explícita sobre las estadísticas opcionales: `true` acepta, `false` rechaza. */
  onChoice: (optional: boolean) => void;
  /** Escape: oculta el aviso en esta sesión sin decidir ni recopilar. */
  onDismiss: () => void;
}

/**
 * Aviso de Analytics (presentación). Reglas que no dependen del estilo:
 * - Aceptar y rechazar tienen el mismo tamaño, estilo y número de pasos; ninguna opción está preseleccionada
 *   y el foco inicial va al propio panel, así que pulsar Intro al aparecer no decide nada.
 * - No hay un «Continuar» genérico: en el modo informativo las dos opciones registran que el aviso se ha
 *   mostrado y, por separado, la decisión sobre las opcionales. Mostrar el aviso nunca es consentimiento.
 * - Escape solo lo oculta en esta sesión, sin decidir ni empezar ninguna recopilación.
 * - La política resumida se consulta dentro del aviso, sin conexión.
 */
export function TelemetryNoticeView({ kind = 'consent', status, busy = false, failed = false, onChoice, onDismiss }: TelemetryNoticeViewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const title = useId();
  const description = useId();
  const [policy, setPolicy] = useState(false);
  const informative = kind === 'informative';
  const renewal = status?.consentRenewal === true;
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (!el.open) el.showModal();
    panel.current?.focus({ preventScroll: true });
    return () => { if (el.open) el.close(); };
  }, []);
  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, [policy]);
  return <dialog ref={dialog} className="telemetry-notice" data-kind={kind} aria-labelledby={title} aria-describedby={description}
    onCancel={e => { e.preventDefault(); if (!busy) onDismiss(); }}>
    <div ref={panel} tabIndex={-1} className="telemetry-notice-panel" data-view={policy ? 'policy' : 'summary'}>
      {policy ? <>
        <header className="telemetry-notice-policy-head">
          <button type="button" className="btn-icon" onClick={() => setPolicy(false)} aria-label={tr('Volver')}><ChevronLeft size={17} aria-hidden /></button>
          <h1 id={title}>{tr('Política de privacidad')}</h1>
        </header>
        <div id={description} className="telemetry-notice-policy"><PolicyDetails kind={kind} status={status} /></div>
        <button type="button" className="telemetry-notice-link" onClick={openPolicy}>
          {tr('Política de privacidad completa')}<ExternalLink size={12} aria-hidden />
        </button>
      </> : <>
        <div className="telemetry-notice-mark" aria-hidden><ChartColumn size={22} strokeWidth={1.9} /></div>
        <h1 id={title}>{renewal ? tr('Ha cambiado la política de privacidad') : tr('Ayúdanos a mejorar Duovra')}</h1>
        <p id={description} className="telemetry-notice-lead">{informative
          ? tr('Duovra envía totales diarios de uso, sin identificadores, para mejorar la aplicación. Además, puedes compartir diagnóstico opcional de rendimiento y fallos.')
          : renewal
            ? tr('Aceptaste compartir estadísticas con una versión anterior. ¿Quieres seguir con la política {version}? Hasta que respondas no se recopila ni se envía nada.', { version: status.consentVersion })
            : tr('¿Quieres compartir estadísticas diarias de uso y rendimiento, sin identificadores, para ayudarnos a mejorar la aplicación?')}</p>
        <ul className="telemetry-notice-points">
          {(renewal ? changes() : points()).map(({ icon: Icon, title: point, detail }) => <li key={point}>
            <span className="telemetry-notice-point-icon" aria-hidden><Icon size={15} strokeWidth={2} /></span>
            <span><strong>{point}</strong><span>{detail}</span></span>
          </li>)}
        </ul>
      </>}
      {failed && <p className="telemetry-notice-error" role="alert">{tr('No se pudo guardar tu elección. Vuelve a intentarlo.')}</p>}
      <div className="telemetry-notice-actions" data-kind={kind}>
        <button type="button" className="btn telemetry-notice-choice" data-choice="decline" disabled={busy} onClick={() => onChoice(false)}>
          {informative ? tr('Continuar sin diagnóstico') : tr('Continuar sin estadísticas')}
        </button>
        <button type="button" className="btn telemetry-notice-choice" data-choice="accept" disabled={busy} onClick={() => onChoice(true)}>
          {informative ? tr('Compartir diagnóstico') : tr('Compartir estadísticas')}
        </button>
      </div>
      {!policy && <button type="button" className="telemetry-notice-link" onClick={() => setPolicy(true)}>{tr('Política de privacidad')}</button>}
    </div>
  </dialog>;
}

export function TelemetryNotice() {
  const visible = useTelemetryNoticeVisible();
  const status = useTelemetryStatus();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!visible) return null;
  const choose = async (optional: boolean) => {
    setBusy(true);
    setFailed(false);
    try { await completeTelemetryNotice(optional); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return <TelemetryNoticeView kind={telemetryNoticeKind(status)} status={status} busy={busy} failed={failed}
    onChoice={optional => void choose(optional)} onDismiss={dismissTelemetryNoticeForSession} />;
}

function serviceLabel(status: TelemetryStatus | null): string {
  if (!status) return tr('Cargando…');
  if (status.excluded) return tr('Envío pausado manualmente o por configuración en este equipo.');
  if (!status.available) return tr('Esta compilación no tiene el servicio de estadísticas activado.');
  if (status.service === 'unreachable') return tr('El servicio de estadísticas no responde ahora. Los datos esperan en el equipo y Duovra funciona con normalidad.');
  return tr('Servicio de estadísticas configurado.');
}

function exclusionStateLabel(status: TelemetryStatus | null): string {
  if (!status) return tr('Cargando…');
  if (status.excludedByEnv && status.excludedBySetting) return tr('Excluido por ajuste local y variable de entorno (DUOVRA_DISABLE_TELEMETRY=1)');
  if (status.excludedByEnv) return tr('Excluido por variable de entorno (DUOVRA_DISABLE_TELEMETRY=1)');
  if (status.excludedBySetting || status.excluded) return tr('Excluido en este equipo');
  if (!status.available) return tr('Bloqueado en esta compilación (solo envían las versiones oficiales)');
  if (status.automatic === 'active' || status.decision === 'enabled') return tr('Envío activo en este equipo');
  return tr('Sin recopilación ni envío activos');
}

function includedBlocksLabel(status: TelemetryStatus | null): string {
  if (!status || !status.available || status.excluded) return tr('Ninguno');
  const blocks: string[] = [];
  if (status.automatic === 'active' && status.automaticMetrics.length > 0) {
    blocks.push(tr('Automáticas: {list}', { list: metricList(status.automaticMetrics) }));
  }
  if (status.decision === 'enabled' && status.consentMetrics.length > 0) {
    blocks.push(tr('Opcionales: {list}', { list: metricList(status.consentMetrics) }));
  }
  return blocks.length > 0 ? blocks.join(' · ') : tr('Ninguno');
}

function queueStateLabel(status: TelemetryStatus | null): string {
  if (!status) return tr('Cargando…');
  if (status.excluded) return tr('Vacía (envío excluido en este equipo)');
  if (!status.available && status.pendingAggregates === 0 && status.pendingBatches === 0) return tr('Vacía (compilación sin envío)');
  if (status.pendingAggregates === 0 && status.pendingBatches === 0) return tr('Sin paquetes pendientes');
  return tr('{aggregates} agregados ({days} días) · {batches} lotes pendientes', {
    aggregates: status.pendingAggregates,
    days: status.pendingDays,
    batches: status.pendingBatches,
  });
}

/** Ajustes → Privacidad: controles arriba, resumen esencial y la información completa plegada (1.0.14). */
export function TelemetryPrivacyCard() {
  const status = useTelemetryStatus();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setFailed(false);
    try { await action(); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  const kind = telemetryNoticeKind(status);
  const consentEnabled = status?.decision === 'enabled' && status.available;
  // Sin servicio solo se puede retirar una participación anterior; no se registra un «no» ficticio.
  const canWithdraw = !!status && (status.decision === 'enabled' || (status.available && status.decision === 'pending'));
  const automatic = status?.automaticMetrics ?? [];
  const consent = status?.consentMetrics ?? [];
  const rows: [string, string][] = [
    [tr('Estado del servicio'), serviceLabel(status)],
    ...(kind === 'informative' ? [[tr('Estadísticas automáticas'), automatic.length ? metricList(automatic) : '—'] as [string, string]] : []),
    [tr('Estadísticas opcionales'), consent.length ? tr('Solo si las aceptas: {list}.', { list: metricList(consent) }) : '—'],
    [tr('En el servidor'), tr('Totales diarios sumados al recibirlos, sin guardar cada envío por separado. Descargas públicas de GitHub.')],
    [tr('Finalidad'), tr('Mejorar la estabilidad, optimizar la aplicación y desarrollar nuevas funcionalidades. Sin publicidad ni venta de datos.')],
    [tr('Conservación'), tr('90 días como máximo, incluidas las copias de recuperación.')],
    [tr('Identificadores'), tr('Ninguno de instalación, usuario, sesión ni equipo, ni huella digital. Cada envío lleva un código aleatorio propio que solo evita contarlo dos veces y se descarta al confirmarse.')],
    [tr('Derechos'), tr('Puedes oponerte o retirar el consentimiento aquí; se borran los datos pendientes del equipo. Lo ya recibido son totales sin identificadores que no pueden asociarse a ti. Puedes reclamar ante la AEPD.')],
    [tr('Contacto'), tr('El procedimiento de contacto y ejercicio de derechos figura en la política de privacidad.')],
  ];
  // 1.0.14: primero la decisión y sus controles; después lo esencial para decidir con información
  // (qué se recoge, sin identificadores, conservación y cómo retirarlo) y la política publicada.
  // El detalle completo sigue aquí, plegado, para consultarlo sin conexión.
  return <Card title={tr('Privacidad y estadísticas')}>
    <div className="telemetry-controls">
      <div className="telemetry-control telemetry-control-exclusion">
        <div className="min-w-0">
          <p className="telemetry-control-title">{tr('Excluir este equipo de las estadísticas')}</p>
          <p className="telemetry-control-state" role="status">{exclusionStateLabel(status)}</p>
          <p className="telemetry-control-list">{tr('Detiene por completo el registro y el envío a Cloudflare desde este equipo y vacía cualquier cola pendiente.')}</p>
        </div>
        <button
          className="btn"
          type="button"
          disabled={busy || !status || status.excludedByEnv}
          onClick={() => void run(() => setTelemetryExcluded(!(status?.excludedBySetting ?? false)))}
        >
          {status?.excludedBySetting ? tr('Reactivar envío en este equipo') : tr('Excluir este equipo')}
        </button>
      </div>
      {consent.length > 0 && <div className="telemetry-control">
        <div className="min-w-0">
          <p className="telemetry-control-title">{tr('Estadísticas opcionales')}</p>
          <p className="telemetry-control-state" role="status">{telemetryStateLabel(status, 'consent')}</p>
          {/* Lo que se acepta, a la vista junto al botón (consentimiento informado). */}
          <p className="telemetry-control-list">{tr('Solo si las aceptas: {list}.', { list: metricList(consent) })}</p>
          <SystemMetricsUnavailable metrics={consent} />
        </div>
        {consentEnabled
          ? <button className="btn" type="button" disabled={busy || !canWithdraw} onClick={() => void run(() => setTelemetryConsent(false))}>{tr('Retirar consentimiento')}</button>
          : <>
            {canWithdraw && <button className="btn" type="button" disabled={busy} onClick={() => void run(() => setTelemetryConsent(false))}>{tr('Retirar consentimiento')}</button>}
            <button className="btn" type="button" disabled={busy || !status?.available || status?.excluded} onClick={() => void run(() => setTelemetryConsent(true))}>{tr('Permitir estadísticas opcionales')}</button>
          </>}
      </div>}
      {kind === 'informative' && status?.available && <div className="telemetry-control">
        <div className="min-w-0">
          <p className="telemetry-control-title">{tr('Estadísticas automáticas')}</p>
          <p className="telemetry-control-state" role="status">{telemetryStateLabel(status, 'automatic')}</p>
        </div>
        {status.automatic === 'objected'
          ? <button className="btn" type="button" disabled={busy || status.excluded} onClick={() => void run(() => setTelemetryObjection(false))}>{tr('Retirar la oposición')}</button>
          : <button className="btn" type="button" disabled={busy || status.excluded} onClick={() => void run(() => setTelemetryObjection(true))}>{tr('Oponerme a las estadísticas automáticas')}</button>}
      </div>}
      <dl className="telemetry-diagnostics" aria-label={tr('Diagnóstico de envío local')}>
        <div><dt>{tr('Envío desde este equipo')}</dt><dd>{exclusionStateLabel(status)}</dd></div>
        <div><dt>{tr('Bloques incluidos')}</dt><dd>{includedBlocksLabel(status)}</dd></div>
        <div><dt>{tr('Cola local pendiente')}</dt><dd>{queueStateLabel(status)}</dd></div>
      </dl>
      <p className="telemetry-service">{serviceLabel(status)}</p>
    </div>
    {failed && <p role="alert">{tr('No se pudo guardar la decisión. Vuelve a intentarlo.')}</p>}
    <ul className="telemetry-essentials">
      {points().map(({ icon: Icon, title, detail }) => <li key={title}>
        <Icon size={14} strokeWidth={2} aria-hidden /><span><strong>{title}.</strong> {detail}</span>
      </li>)}
      <li><ShieldCheck size={14} strokeWidth={2} aria-hidden /><span><strong>{tr('Conservación')}.</strong> {tr('90 días como máximo, incluidas las copias de recuperación.')}</span></li>
    </ul>
    <div className="telemetry-links">
      <button className="btn" type="button" onClick={openPolicy}>{tr('Política de privacidad completa')}<ExternalLink size={12} aria-hidden /></button>
    </div>
    <details className="settings-advanced telemetry-more">
      <summary>{tr('Tratamiento de datos')}</summary>
      <dl className="telemetry-privacy-facts">
        {rows.filter(([term]) => term !== tr('Estado del servicio')).map(([term, detail]) => <div key={term}><dt>{term}</dt><dd>{detail}</dd></div>)}
      </dl>
    </details>
  </Card>;
}
