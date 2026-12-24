import { tr } from '../../i18n';
import type { AgentId } from '../../lib/types';
import { Mascot } from '../mascot/Mascot';
import { Card, Segmented, Select } from '../ui/Controls';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { AgentCapabilities } from './AgentCapabilities';
import { Row, useSetting } from './parts';
import { setting, type SettingId } from './settingsIndex';

const label = (agent: AgentId, id: SettingId) => <span className="setting-agent"><Mascot agent={agent} state="idle" size={18} animated={false} />{setting(id).label}</span>;

/** Permisos de cada agente. La descripción explica la opción elegida y avisa si quita protección. */
export function PermissionsSection() {
  const [approval, setApproval] = useSetting('codex.approvalPolicy', 'on-request');
  const [sandbox, setSandbox] = useSetting('codex.sandbox', 'workspace-write');
  const [perm, setPerm] = useSetting('claude.permissionMode', 'manual');
  const [googlePerm, setGooglePerm] = useSetting('google.permissionMode', 'acceptEdits');
  const claudeHint = ({
    manual: tr('Apruebas cada herramienta desde la conversación.'),
    acceptEdits: tr('Edita archivos sin preguntar; el resto lo apruebas tú.'),
    auto: tr('Claude Code decide qué necesita tu permiso.'),
    dontAsk: tr('Deniega sin preguntar lo que no esté permitido.'),
    bypassPermissions: tr('Peligroso: ejecuta cualquier herramienta sin preguntar.'),
  } as Record<string, string>)[perm];
  const approvalHint = ({
    untrusted: tr('Pregunta por todo lo no confiable.'),
    'on-request': tr('Pregunta si el modelo lo ve necesario.'),
    never: tr('No pide permiso nunca.'),
  } as Record<string, string>)[approval];
  const sandboxHint = ({
    'read-only': tr('Codex lee archivos, pero no los cambia.'),
    'workspace-write': tr('Codex solo escribe dentro del proyecto.'),
    'danger-full-access': tr('Peligroso: acceso a todo el equipo.'),
  } as Record<string, string>)[sandbox];
  const googleHint = ({
    readOnly: tr('Lee archivos y deniega lo demás.'),
    acceptEdits: tr('Edita archivos y deniega lo demás.'),
    auto: tr('Peligroso: Antigravity CLI actúa sin restricciones.'),
  } as Record<string, string>)[googlePerm];
  return (
    <>
      <Card title={setting('claudePermission').group}>
        <Row id="claudePermission" label={label('claude', 'claudePermission')} hint={claudeHint} tone={perm === 'bypassPermissions' ? 'warn' : undefined}>
          <Select label={setting('claudePermission').label} value={perm} onChange={setPerm} options={[
            { value: 'manual', label: tr('Manual') },
            { value: 'acceptEdits', label: tr('Aceptar ediciones') },
            { value: 'auto', label: tr('Automático') },
            { value: 'dontAsk', label: tr('No preguntar') },
            { value: 'bypassPermissions', label: tr('Omitir permisos') },
          ]} />
        </Row>
        <Row id="codexApproval" label={label('codex', 'codexApproval')} hint={approvalHint} tone={approval === 'never' ? 'warn' : undefined}>
          <Segmented id="codex-approval" value={approval} onChange={setApproval} options={[
            { value: 'untrusted', label: tr('Lo no confiable') },
            { value: 'on-request', label: tr('Cuando lo pida') },
            { value: 'never', label: tr('Nunca') },
          ]} />
        </Row>
        <Row id="codexSandbox" label={label('codex', 'codexSandbox')} hint={sandboxHint} tone={sandbox === 'danger-full-access' ? 'warn' : undefined}>
          <Segmented id="codex-sandbox" value={sandbox} onChange={setSandbox} options={[
            { value: 'read-only', label: tr('Solo lectura') },
            { value: 'workspace-write', label: tr('Proyecto') },
            { value: 'danger-full-access', label: tr('Acceso completo') },
          ]} />
        </Row>
        <Row id="googlePermission" label={label('google', 'googlePermission')} hint={googleHint} tone={googlePerm === 'auto' ? 'warn' : undefined}>
          <Segmented id="google-permission" value={googlePerm} onChange={setGooglePerm} options={[
            { value: 'readOnly', label: tr('Solo lectura') },
            { value: 'acceptEdits', label: tr('Aceptar ediciones') },
            { value: 'auto', label: tr('Automático') },
          ]} />
        </Row>
      </Card>
      <ErrorBoundary area={setting('capabilities').label} compact>
        <AgentCapabilities />
      </ErrorBoundary>
    </>
  );
}
