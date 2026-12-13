import { useState } from 'react';
import {
  Check, ChevronDown, ClipboardList, Eye, FilePen, FolderPen, Hand, HardDrive, MessageCircleQuestion, Shield, ShieldAlert, ShieldBan,
  ShieldCheck, ShieldOff, Sparkles, TriangleAlert, type LucideIcon,
} from 'lucide-react';
import type { AgentId } from '../../lib/types';
import {
  claudeModes, codexApprovals, codexSandboxes, googleModes, isRestricted, permissionsToPreset,
  presetToPermissions, riskOf, sessionPermissionPresets,
  type PermissionOption, type Permissions, type Risk, type SessionPermissionPreset,
} from '../../lib/permissions';
import { tr } from '../../i18n';
import { PROVIDERS } from '../../lib/providers';

const OPTION_ICON: Record<string, LucideIcon> = {
  manual: Hand,
  plan: ClipboardList,
  dontAsk: ShieldBan,
  acceptEdits: FilePen,
  auto: Sparkles,
  bypassPermissions: ShieldOff,
  'read-only': Eye,
  readOnly: Eye,
  'workspace-write': FolderPen,
  'danger-full-access': HardDrive,
  untrusted: ShieldCheck,
  'on-request': MessageCircleQuestion,
  never: ShieldAlert,
};

const PRESET_ICON: Record<SessionPermissionPreset, LucideIcon> = {
  ask: Hand,
  autoEdit: FilePen,
  readOnly: Eye,
};

/** Escudo del botón cerrado: refleja de un vistazo el estado activo. */
export function shieldFor(agent: AgentId, p: Permissions): { Icon: LucideIcon; risk: Risk; restricted: boolean } {
  const preset = permissionsToPreset(agent, p);
  const risk = riskOf(agent, p);
  const restricted = risk === 'safe' && isRestricted(agent, p);
  if (preset === 'readOnly') return { Icon: Eye, risk: 'safe', restricted: true };
  if (preset === 'autoEdit') return { Icon: FilePen, risk, restricted: false };
  if (preset === 'ask') return { Icon: Hand, risk: 'safe', restricted: false };
  const Icon = risk === 'danger' ? ShieldOff : risk === 'reduced' ? ShieldAlert : restricted ? ShieldCheck : Shield;
  return { Icon, risk, restricted };
}

interface Pending { key: keyof Permissions; option: PermissionOption; base: Permissions }

/**
 * Selector de permisos por sesión (1.0.31): 3 modos claros en portada (`Preguntar siempre`,
 * `Auto-editar archivos` y `Solo lectura`), más un desplegable discreto con las opciones nativas
 * avanzadas del proveedor activo.
 */
export function PermissionMenu({ agent, value, busy, open, onChange }: {
  agent: AgentId;
  value: Permissions;
  busy: boolean;
  /** El menú está abierto. Al reabrirlo se vuelve a la lista; al cerrarse conserva lo que mostraba. */
  open: boolean;
  onChange: (next: Permissions) => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && pending) setPending(null);
  }
  const activePreset = permissionsToPreset(agent, value);
  const choose = (key: keyof Permissions, option: PermissionOption) => {
    if (value[key] === option.value) return onChange(value);
    if (option.confirm) return setPending({ key, option, base: value });
    onChange({ ...value, [key]: option.value });
  };

  if (pending) {
    const base = pending.base;
    const fullAuto = agent === 'codex' && ((pending.key === 'approval' && base.sandbox === 'danger-full-access')
      || (pending.key === 'sandbox' && base.approval === 'never'));
    return (
      <div className="mp perm-menu perm-confirm" role="group" aria-label={tr('Confirmar permisos')}>
        <div className="perm-confirm-head" data-risk={pending.option.risk}>
          <TriangleAlert size={15} aria-hidden />
          <span>{tr('¿Reducir las protecciones?')}</span>
        </div>
        <p className="perm-confirm-text">
          <strong>{pending.option.label}</strong>: {pending.option.description}
          {' '}{fullAuto
            ? tr('Combinado con la otra opción, Codex actuará sin sandbox y sin pedir aprobación.')
            : tr('Solo afecta a esta conversación con {agent}, desde el próximo mensaje.', { agent: PROVIDERS[agent].name })}
        </p>
        <div className="perm-confirm-actions">
          <button type="button" role="menuitem" tabIndex={-1} className="btn" onClick={() => setPending(null)}>{tr('Cancelar')}</button>
          <button type="button" role="menuitem" tabIndex={-1} className="btn perm-confirm-go" data-risk={pending.option.risk}
            onClick={() => onChange({ ...value, [pending.key]: pending.option.value })}>
            {tr('Activar')}
          </button>
        </div>
      </div>
    );
  }

  const group = (title: string, key: keyof Permissions, options: PermissionOption[]) => (
    <div className="perm-group" role="group" aria-label={title}>
      <div className="mp-head" role="presentation">{title}</div>
      <div className="mp-list">
        {options.map((option) => {
          const selected = value[key] === option.value;
          const Icon = OPTION_ICON[option.value] ?? Shield;
          return (
            <button key={option.value} type="button" role="menuitemradio" aria-checked={selected} tabIndex={-1}
              className="mp-model perm-row" data-selected={selected || undefined} data-risk={option.risk}
              onClick={() => choose(key, option)}>
              <span className="perm-icon" aria-hidden><Icon size={15} strokeWidth={1.7} /></span>
              <span className="mp-model-text">
                <span className="mp-model-name">
                  {option.label}
                  {option.risk !== 'safe' && (
                    <span className="perm-warn" data-risk={option.risk}>
                      {option.risk === 'danger' ? tr('Sin protecciones') : tr('Menos protección')}
                    </span>
                  )}
                </span>
                <span className="perm-desc">{option.description}</span>
              </span>
              <span className="mp-check" aria-hidden>{selected && <Check size={14} />}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="mp perm-menu">
      <div className="perm-group" role="group" aria-label={tr('Permisos de la sesión')}>
        <div className="mp-head" role="presentation">{tr('Permisos de la sesión')}</div>
        <div className="mp-list">
          {sessionPermissionPresets().map((preset) => {
            const selected = activePreset === preset.id;
            const Icon = PRESET_ICON[preset.id];
            return (
              <button
                key={preset.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                tabIndex={-1}
                className="mp-model perm-row"
                data-selected={selected || undefined}
                data-risk={preset.risk}
                onClick={() => onChange(presetToPermissions(agent, preset.id))}
              >
                <span className="perm-icon" aria-hidden><Icon size={15} strokeWidth={1.7} /></span>
                <span className="mp-model-text">
                  <span className="mp-model-name">{preset.label}</span>
                  <span className="perm-desc">{preset.description}</span>
                </span>
                <span className="mp-check" aria-hidden>{selected && <Check size={14} />}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="perm-adv-wrap">
        <button
          type="button"
          className="perm-adv-toggle"
          aria-expanded={showAdvanced || activePreset === null}
          onClick={() => setShowAdvanced((v) => !v)}
        >
          <span>{tr('Opciones avanzadas de {agent}', { agent: PROVIDERS[agent].short })}</span>
          <ChevronDown size={12} aria-hidden data-open={(showAdvanced || activePreset === null) || undefined} />
        </button>
        {(showAdvanced || activePreset === null) && (
          agent === 'claude'
            ? group(tr('Permisos de Claude Code'), 'mode', claudeModes())
            : agent === 'google'
            ? group(tr('Permisos de Google'), 'mode', googleModes())
            : (
              <>
                {group(tr('Sandbox · qué puede tocar'), 'sandbox', codexSandboxes())}
                {group(tr('Aprobación · cuándo pregunta'), 'approval', codexApprovals())}
              </>
            )
        )}
      </div>

      <div className="perm-foot" role="note">
        {busy
          ? tr('La ejecución en curso conserva sus permisos. El cambio se aplica al próximo mensaje.')
          : tr('Solo para esta conversación. Las solicitudes de aprobación aparecen en el chat.')}
      </div>
    </div>
  );
}
