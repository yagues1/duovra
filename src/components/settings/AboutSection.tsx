import { openUrl } from '@tauri-apps/plugin-opener';
import { Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { perfState } from '../../hooks/useAppearance';
import { tr } from '../../i18n';
import { AGENT_NAME } from '../../lib/format';
import { PROVIDER_IDS } from '../../lib/providers';
import { useStore } from '../../state/store';
import { UpdateSettings, useDistribution } from '../distribution/Distribution';
import { Badge, Card, Field } from '../ui/Controls';
import { Fold, Note, Row } from './parts';
import { setting } from './settingsIndex';

const REPO = 'https://github.com/yagues1/duovra';

export function AboutSection() {
  const { open } = useDistribution();
  const link = (label: string, url: string) => <button type="button" className="setting-link" onClick={() => void openUrl(url)}>{label}</button>;
  return (
    <>
      <UpdateSettings />
      <Card title={setting('report').group}>
        <Row id="report"><button type="button" className="btn" onClick={() => open('report')}>{tr('Crear reporte')}</button></Row>
        <Row id="documentation"><span className="setting-links">
          {link(tr('Documentación'), `${REPO}#readme`)}
          {link(tr('Historial de cambios'), `${REPO}/blob/main/CHANGELOG.md`)}
          {link(tr('Licencia MIT'), `${REPO}/blob/main/LICENSE`)}
          {link(tr('Código fuente'), REPO)}
        </span></Row>
        <Diagnostics />
      </Card>
      <Note>{tr('Claude Code, Codex y Antigravity CLI son productos de sus proveedores y tienen sus propias condiciones.')}</Note>
    </>
  );
}

function Diagnostics() {
  const { info } = useDistribution();
  const detection = useStore((s) => s.detection);
  const toast = useStore((s) => s.toast);
  const webview = /Edg\/([\d.]+)/.exec(navigator.userAgent)?.[1];
  const agents = PROVIDER_IDS.map((a) => {
    const d = detection?.find((x) => x.agent === a);
    return { agent: a, state: !detection ? tr('Comprobando') : d?.installed && d.version ? d.version : d?.installed ? tr('No responde') : tr('No encontrado'), ok: !!(d?.installed && d.version) };
  });
  const diagnostic = [
    `Duovra ${info?.version ?? '?'}`,
    `Sistema: ${info?.platform ?? '?'}`,
    `WebView2: ${webview ?? 'desconocido'}`,
    `Canal de actualización: ${info?.updaterEnabled ? 'configurado' : 'no configurado'}`,
    `Servicio de reportes: ${info?.reportingEnabled ? 'configurado' : 'no configurado'}`,
    ...agents.map((a) => `${AGENT_NAME[a.agent]}: ${a.state}`),
  ].join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(diagnostic);
      toast(tr('Diagnóstico copiado. No incluye rutas, conversaciones ni credenciales.'));
    } catch {
      toast(tr('No se pudo copiar el diagnóstico.'), 'error');
    }
  };
  return (
    <Fold name="diagnostics" title={setting('diagnostics').label} lazy>
      <Field label={tr('Versión instalada')}><span className="setting-value">{info?.version ?? '…'}</span></Field>
      <Field label={tr('Sistema')}><span className="setting-value">{info?.platform ?? '…'}</span></Field>
      <Field label="WebView2"><span className="setting-value">{webview ?? tr('Desconocido')}</span></Field>
      <Field label={tr('Servicio de reportes')} hint={info?.reportingEnabled ? undefined : tr('Esta compilación no incluye la dirección del servicio de envío.')}>
        <Badge tone={info?.reportingEnabled ? 'ok' : 'neutral'}>{info?.reportingEnabled ? tr('Configurado') : tr('No configurado')}</Badge>
      </Field>
      {agents.map((a) => (
        <Field key={a.agent} label={AGENT_NAME[a.agent]}><Badge tone={a.ok ? 'ok' : detection ? 'warn' : 'neutral'}>{a.state}</Badge></Field>
      ))}
      <Performance />
      <div className="settings-actions"><button type="button" className="btn" onClick={() => void copy()}><Copy size={13} aria-hidden /> {tr('Copiar diagnóstico')}</button></div>
    </Fold>
  );
}

function Performance() {
  const [fps, setFps] = useState(perfState.lastFps);
  useEffect(() => {
    const t = setInterval(() => setFps(perfState.lastFps), 2000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <Field label={tr('Fotogramas por segundo')} hint={tr('Muestra periódica de 2 s en esta ventana.')}>
        <span className="setting-value">{fps ? `${fps} fps` : tr('Midiendo…')}</span>
      </Field>
      <Field label={tr('Nivel automático actual')} hint={tr('Se usa con «Nivel de efectos» en Automático.')}>
        <span className="setting-value">{{ reduced: tr('Reducido'), balanced: tr('Equilibrado'), full: tr('Completo') }[perfState.autoLevel]}</span>
      </Field>
    </>
  );
}
