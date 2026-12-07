/**
 * Configuración Duo compartida por el compositor y Ajustes (rediseño 1.0.18). Tres bloques:
 *
 * 1. Modo de trabajo: los modos reales con una línea sobre cómo funcionan.
 * 2. Equipo: una fila por fase presente (planificación, construcción, revisión) con proveedor,
 *    modelo y esfuerzo visibles a la vez, sin menús anidados.
 * 3. Configuración avanzada, plegada: modelos alternativos, aprobación del plan, permisos del
 *    constructor y límites de ciclos.
 *
 * Ámbitos (sin cambios): en la conversación (`conv`) la modalidad y los permisos son de esa
 * conversación; en Ajustes la modalidad es la predeterminada y los permisos no se muestran. Los
 * papeles (proveedor, modelo, esfuerzo, alternativo) son preferencias globales que recuerdan la
 * elección de cada proveedor. Los modelos salen de los catálogos reales; nunca se sustituye en
 * silencio un modelo no disponible.
 */
import { useId, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, RotateCcw, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Select as BaseSelect, Switch } from '../ui/Controls';
import { GeminiLogoDefs, GeminiLogoShape, PROVIDER_LOGO_PATH } from '../ui/ProviderLogo';
import { tr, useTr } from '../../i18n';
import { catalogModels, useStore } from '../../state/store';
import { useDuo } from '../../state/duo';
import { useAgentCatalog } from '../../hooks/useAgentCatalog';
import { normalizeCatalog } from '../../lib/catalog';
import { effortLabel } from '../../lib/format';
import { segmentedTarget } from '../ui/Controls';
import { claudeModes, codexApprovals, codexSandboxes, permissionsFor, type PermissionOption, type Permissions } from '../../lib/permissions';
import {
  DUO_KEYS, DUO_MODALITIES, FAMILY_LABEL, ROLE_AGENT, roleAgent, duoLimits, duoModality, modalityLabel, resolveRole, switchRoleProvider, editRolePreference, roleFallback,
  type DuoModality, type DuoRole, type RoleConfig,
} from '../../lib/duo';
import type { AgentId, Conversation } from '../../lib/types';

const ROLES: DuoRole[] = ['architect', 'builder', 'reviewer'];
const SPRING = { type: 'spring', bounce: 0, duration: 0.3 } as const;
type Agent = 'claude' | 'codex';
const AGENT_NAME: Record<Agent, string> = { claude: 'Claude Code', codex: 'Codex' };

/** Desplegable compacto: menú de altura limitada que no tapa el panel. */
const Select = (props: ComponentProps<typeof BaseSelect>) => <BaseSelect menuClassName="gselect-content-compact" align="start" {...props} />;

export function phaseName(role: DuoRole): string {
  return role === 'architect' ? tr('Planificación') : role === 'builder' ? tr('Construcción') : tr('Revisión');
}

/** Fases que intervienen en cada modo: Rápido no tiene revisión. */
export function modalityRoles(modality: DuoModality): DuoRole[] {
  return modality === 'quick' ? ['architect', 'builder'] : ROLES;
}

/** Cómo funciona cada modo, en una línea y sin nombrar proveedores (las fases son configurables). */
export function modalitySummary(m: DuoModality): string {
  return m === 'quick' ? tr('Planifica y construye, sin revisión.')
    : m === 'verified' ? tr('Planifica, construye y revisa. Tú decides las correcciones.')
      : tr('Revisa y corrige solo hasta cumplir el objetivo.');
}

export function ProviderMark({ agent, size = 14 }: { agent: AgentId; size?: number }) {
  const id = useId();
  return (
    <svg className="duo-provider-mark" data-agent={agent} viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      {agent === 'google' ? (
        <>
          <defs><GeminiLogoDefs id={id} /></defs>
          <GeminiLogoShape id={id} />
        </>
      ) : (
        <path d={PROVIDER_LOGO_PATH[agent]} fill="currentColor" />
      )}
    </svg>
  );
}

export function DuoConfigPanel({ conv, variant = 'chat' }: { conv?: Conversation; variant?: 'chat' | 'settings' }) {
  useTr();
  const id = useId();
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const chosen = useDuo((s) => (conv ? s.modality[conv.id] : undefined));
  const setModality = useDuo((s) => s.setModality);
  const modality = chosen ?? duoModality(settings);
  const [advanced, setAdvanced] = useState(false);
  const pickModality = (m: DuoModality) => (conv ? setModality(conv.id, m) : void setSetting(DUO_KEYS.modality, m));
  const roles = modalityRoles(modality);
  // En Ajustes se configuran las tres fases (otros modos y conversaciones las usan); en el chat
  // solo las que intervienen en el modo elegido.
  const shown = variant === 'settings' ? ROLES : roles;
  const settingsView = variant === 'settings';

  return (
    <div className="duo-config" data-variant={variant}>
      <section className="duo-block" aria-labelledby={`${id}-mode`}>
        <h3 id={`${id}-mode`} className="duo-block-title">{tr('Modo de trabajo')}</h3>
        <ModePicker value={modality} onChange={pickModality} labelledBy={`${id}-mode`} />
      </section>
      <section className="duo-block" aria-labelledby={`${id}-team`}>
        <h3 id={`${id}-team`} className="duo-block-title">{tr('Equipo')}</h3>
        <div className="duo-team" role="list">
          {shown.map((role) => <PhaseRow key={role} role={role} idle={!roles.includes(role)} />)}
        </div>
      </section>
      <section className="duo-block duo-advanced">
        <button type="button" className="duo-advanced-toggle" aria-expanded={advanced} aria-controls={`${id}-adv`} onClick={() => setAdvanced(!advanced)}>
          <span>{tr('Configuración avanzada')}</span>
          {!advanced && <small>{tr('Alternativos, aprobación, permisos y límites')}</small>}
          <ChevronDown size={13} aria-hidden className="duo-advanced-chev" />
        </button>
        {advanced && <div id={`${id}-adv`} className="duo-advanced-body">
          <Fallbacks roles={shown} />
          <PlanApproval />
          {conv ? <BuilderPermissions key={roleAgent('builder', settings)} conv={conv} />
            : <p className="duo-config-hint">{tr('Los permisos del constructor son de cada conversación: se cambian desde el botón Duo del compositor.')}</p>}
          <Limits />
          {settingsView && <p className="duo-config-hint">{tr('Los turnos que ya empezaron conservan la configuración con la que se iniciaron.')}</p>}
        </div>}
      </section>
    </div>
  );
}

/** Modos como grupo de radio: nombre, fases y una línea; flechas para moverse entre ellos. */
function ModePicker({ value, onChange, labelledBy }: { value: DuoModality; onChange: (m: DuoModality) => void; labelledBy: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const settings = useStore((s) => s.settings);
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = segmentedTarget(event.key, index, DUO_MODALITIES.length);
    if (next < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(DUO_MODALITIES[next]);
  };
  return <div className="duo-modes" role="radiogroup" aria-labelledby={labelledBy}>
    {DUO_MODALITIES.map((m, index) => <button key={m} ref={(el) => { refs.current[index] = el; }} type="button" role="radio" aria-checked={m === value}
      tabIndex={m === value ? 0 : -1} className="duo-mode" data-on={m === value || undefined} onClick={() => onChange(m)} onKeyDown={(event) => keyDown(event, index)}>
      <span className="duo-mode-name">{modalityLabel(m)}</span>
      <span className="duo-mode-flow" aria-hidden>{modalityRoles(m).map((role) => <ProviderMark key={role} agent={roleAgent(role, settings)} size={11} />)}{m === 'autonomous' && <RotateCcw size={10} />}</span>
      <span className="duo-mode-text">{modalitySummary(m)}</span>
    </button>)}
  </div>;
}

function useRoleModels(agent: Agent) {
  const catalog = useAgentCatalog(agent);
  return useMemo(() => (catalog && catalog !== 'loading' ? catalogModels(normalizeCatalog(catalog)) : null), [catalog]);
}

/** Una fase: proveedor, modelo y esfuerzo visibles en una fila. */
function PhaseRow({ role, idle }: { role: DuoRole; idle: boolean }) {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const agent = roleAgent(role, settings);
  const models = useRoleModels(agent);
  const chosen = settings[DUO_KEYS[role]] as RoleConfig | null | undefined;
  const resolved = resolveRole(role, models, settings);
  const current = resolved.status === 'ok' ? resolved.model : null;
  const name = phaseName(role);
  const setRole = (patch: Partial<RoleConfig>) => void setSetting(DUO_KEYS[role], editRolePreference(role, useStore.getState().settings, patch));
  const pickAgent = (next: Agent) => { if (next !== agent) void setSetting(DUO_KEYS[role], switchRoleProvider(role, useStore.getState().settings)); };
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const agents: Agent[] = ['claude', 'codex'];
  return (
    <div className="duo-phase" role="listitem" data-agent={agent} data-idle={idle || undefined} data-status={resolved.status}>
      <span className="duo-phase-name">{name}{idle && <small>{tr('No interviene en Rápido')}</small>}</span>
      <div className="duo-provider" role="radiogroup" aria-label={tr('Proveedor: {phase}', { phase: name })}>
        {agents.map((a, index) => <button key={a} ref={(el) => { refs.current[index] = el; }} type="button" role="radio" aria-checked={a === agent}
          tabIndex={a === agent ? 0 : -1} data-on={a === agent || undefined} data-agent={a} aria-label={AGENT_NAME[a]} data-tip={AGENT_NAME[a]}
          onClick={() => pickAgent(a)} onKeyDown={(event) => {
            const next = segmentedTarget(event.key, index, agents.length);
            if (next < 0) return;
            event.preventDefault();
            refs.current[next]?.focus();
            pickAgent(agents[next]);
          }}><ProviderMark agent={a} /></button>)}
      </div>
      <Select className="duo-phase-model" label={tr('Modelo: {role} · {agent}', { role: name, agent: AGENT_NAME[agent] })} value={chosen?.model ?? ''}
        onChange={(v) => setRole({ model: v, effort: null })} invalid={resolved.status === 'unavailable'}
        options={[{
          value: '',
          label: resolved.status === 'ok' && resolved.source === 'preferred'
            ? resolved.model.label || resolved.model.id
            : resolved.status === 'loading' ? tr('Cargando modelos…')
              : agent === ROLE_AGENT[role] ? tr('Preferido ({family})', { family: FAMILY_LABEL[role] }) : tr('Elegir modelo'),
        }, ...(models ?? []).map((m) => ({ value: m.id, label: m.label || m.id }))]} />
      {current && current.efforts.length > 0 ? (
        <Select className="duo-phase-effort" label={tr('Esfuerzo: {role} · {agent}', { role: name, agent: AGENT_NAME[agent] })}
          value={chosen?.effort ?? (resolved.status === 'ok' ? resolved.effort ?? '' : '')}
          onChange={(v) => setRole({ model: chosen?.model || current.id, effort: v || null })}
          options={[{ value: '', label: tr('Predeterminado') }, ...current.efforts.map((e) => ({ value: e, label: effortLabel(e) }))]} />
      ) : <span className="duo-phase-effort duo-phase-none">{resolved.status === 'ok' ? tr('Sin esfuerzo') : ''}</span>}
      {resolved.status === 'ok' && resolved.note && <p className="duo-phase-note">{resolved.note}</p>}
      {resolved.status === 'unavailable' && <p className="duo-phase-note duo-config-warn" role="status"><TriangleAlert size={12} aria-hidden />
        <span>{resolved.reason} {tr('Elige otro modelo o autoriza un alternativo en Configuración avanzada.')}</span></p>}
    </div>
  );
}

/** Modelos alternativos autorizados: solo se usan si el elegido no está disponible. */
function Fallbacks({ roles }: { roles: DuoRole[] }) {
  return <div className="duo-adv-group">
    <h4 className="duo-adv-title">{tr('Modelos alternativos')}</h4>
    <p className="duo-config-hint">{tr('Solo se usan si el modelo elegido no está disponible. Sin alternativo, la fase se detiene y te avisa.')}</p>
    {roles.map((role) => <FallbackRow key={role} role={role} />)}
  </div>;
}

function FallbackRow({ role }: { role: DuoRole }) {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const agent = roleAgent(role, settings);
  const models = useRoleModels(agent);
  const fallback = roleFallback(role, settings);
  const resolved = resolveRole(role, models, settings);
  const name = phaseName(role);
  return <label className="duo-field duo-field-row">
    <span>{name}</span>
    <Select label={tr('Modelo alternativo autorizado para el {role}', { role: name })} value={fallback?.model ?? ''}
      onChange={(model) => void setSetting(DUO_KEYS[role], editRolePreference(role, useStore.getState().settings, { fallback: model ? { model, effort: null } : null }))}
      invalid={resolved.status === 'unavailable' && !fallback}
      options={[{ value: '', label: tr('Sin alternativo (no sustituir)') }, ...(models ?? []).map((m) => ({ value: m.id, label: tr('Alternativo: {model}', { model: m.label || m.id }) }))]} />
  </label>;
}

function PlanApproval() {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const limits = duoLimits(settings);
  return <div className="duo-adv-group">
    <div className="duo-config-row">
      <span className="duo-config-label">{tr('Revisar el plan antes de construir')}</span>
      <Switch checked={limits.approval === 'manual'} label={tr('Revisar el plan antes de construir')}
        onChange={(on) => void setSetting(DUO_KEYS.approval, on ? 'manual' : 'auto')} />
    </div>
    {limits.approval === 'auto' && (
      <p className="duo-config-warn" role="note"><TriangleAlert size={12} aria-hidden />
        <span>{tr('{agent} empieza en cuanto el plan es válido. Se detiene si hay decisiones pendientes u operaciones que no pediste.', { agent: AGENT_NAME[roleAgent('builder', settings)] })}</span></p>
    )}
  </div>;
}

interface Pending { key: keyof Permissions; option: PermissionOption }

const riskSuffix = (o: PermissionOption) => (o.risk === 'danger' ? ` · ${tr('Sin protecciones')}` : o.risk === 'reduced' ? ` · ${tr('Menos protección')}` : '');

/**
 * Permisos del constructor en esta conversación: modo Claude o sandbox y aprobación Codex.
 * Una opción que reduce protecciones no se aplica hasta confirmarla aquí mismo.
 */
function BuilderPermissions({ conv }: { conv: Conversation }) {
  const settings = useStore((s) => s.settings);
  const agent = roleAgent('builder', settings);
  const setPermissions = useStore((s) => s.setPermissions);
  const value = permissionsFor(conv, agent, settings);
  const [pending, setPending] = useState<Pending | null>(null);
  const apply = (next: Permissions) => { setPending(null); setPermissions(conv.id, agent, next); };
  const choose = (key: Pending['key'], options: PermissionOption[]) => (v: string) => {
    const option = options.find((o) => o.value === v);
    if (!option || value[key] === v) return setPending(null);
    if (option.confirm) return setPending({ key, option });
    apply({ ...value, [key]: v });
  };
  const sandboxes = codexSandboxes();
  const approvals = codexApprovals();
  const fullAuto = agent === 'codex' && pending && ((pending.key === 'approval' && value.sandbox === 'danger-full-access') || (pending.key === 'sandbox' && value.approval === 'never'));
  return (
    <div className="duo-perms duo-adv-group">
      <h4 className="duo-adv-title"><ShieldCheck size={13} strokeWidth={1.8} aria-hidden /> {agent === 'claude' ? tr('Permisos de Claude Code') : tr('Permisos de Codex')}</h4>
      <div className="duo-perms-grid">
        {agent === 'claude' ? <label className="duo-field duo-field-row">
          <span>{tr('Permisos')}</span>
          <Select label={tr('Permisos de Claude Code')} value={value.mode ?? ''} onChange={choose('mode', claudeModes())}
            options={claudeModes().map((o) => ({ value: o.value, label: o.label + riskSuffix(o) }))} />
        </label> : <>
        <label className="duo-field duo-field-row">
          <span>{tr('Sandbox')}</span>
          <Select label={tr('Sandbox · qué puede tocar')} value={value.sandbox ?? ''} onChange={choose('sandbox', sandboxes)}
            options={sandboxes.map((o) => ({ value: o.value, label: o.label + riskSuffix(o) }))} />
        </label>
        <label className="duo-field duo-field-row">
          <span>{tr('Aprobación')}</span>
          <Select label={tr('Aprobación · cuándo pregunta')} value={value.approval ?? ''} onChange={choose('approval', approvals)}
            options={approvals.map((o) => ({ value: o.value, label: o.label + riskSuffix(o) }))} />
        </label>
        </>}
      </div>
      <AnimatePresence initial={false}>
        {pending && (
          <motion.div className="duo-perm-confirm" role="alertdialog" aria-label={tr('Confirmar permisos')} data-risk={pending.option.risk}
            initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={SPRING}>
            <div className="duo-perm-confirm-body">
              <p className="duo-config-warn"><TriangleAlert size={12} aria-hidden />
                <span><strong>{tr('¿Reducir las protecciones?')}</strong> {pending.option.label}: {pending.option.description}{' '}
                  {fullAuto ? tr('Combinado con la otra opción, Codex actuará sin sandbox y sin pedir aprobación.')
                    : tr('Solo afecta a esta conversación con {agent}, desde el próximo mensaje.', { agent: agent === 'claude' ? 'Claude Code' : 'Codex' })}</span>
              </p>
              <div className="duo-perm-actions">
                <button type="button" className="btn" onClick={() => setPending(null)}>{tr('Cancelar')}</button>
                <button type="button" className="btn perm-confirm-go" data-risk={pending.option.risk}
                  onClick={() => apply({ ...value, [pending.key]: pending.option.value })}>{tr('Activar')}</button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Limits() {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const limits = duoLimits(settings);
  const num = (key: string) => (v: string) => void setSetting(key, v === '' ? null : Number(v));
  const reset = () => {
    for (const key of Object.values(DUO_KEYS)) if (key !== DUO_KEYS.modality) void setSetting(key, null);
  };
  return (
    <div className="duo-adv-group">
      <h4 className="duo-adv-title">{tr('Límites')}</h4>
      <div className="duo-limits">
        <label className="duo-field" data-tip={tr('Los ciclos solo se usan en Automático. Si una fase pasa 20 minutos sin actividad, Duo se detiene y te pregunta; los avances se conservan.')}>
          <span>{tr('Ciclos de corrección')}</span>
          <Select label={tr('Máximo de ciclos de corrección')} value={String(limits.maxCycles)} onChange={num(DUO_KEYS.maxCycles)}
            options={[1, 2, 3, 5, 10].map((n) => ({ value: String(n), label: String(n) }))} />
        </label>
        <label className="duo-field">
          <span>{tr('Duración máxima')}</span>
          <Select label={tr('Duración máxima')} value={limits.maxMinutes == null ? '' : String(limits.maxMinutes)} onChange={num(DUO_KEYS.maxMinutes)}
            options={[{ value: '', label: tr('Sin límite') }, ...[30, 60, 120, 240, 480].map((n) => ({ value: String(n), label: tr('{n} min', { n }) }))]} />
        </label>
        <label className="duo-field">
          <span>{tr('Reintentos de formato')}</span>
          <Select label={tr('Reintentos de formato')} value={String(limits.maxRetries)} onChange={num(DUO_KEYS.maxRetries)}
            options={[0, 1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))} />
        </label>
        <label className="duo-field">
          <span>{tr('Presupuesto de tokens')}</span>
          <Select label={tr('Presupuesto de tokens')} value={String(limits.tokenBudget ?? '')} onChange={num(DUO_KEYS.tokenBudget)}
            options={[{ value: '', label: tr('Sin límite') }, ...[200_000, 500_000, 1_000_000, 2_000_000].map((n) => ({ value: String(n), label: n >= 1_000_000 ? `${n / 1_000_000} M` : `${n / 1000} k` }))]} />
        </label>
      </div>
      <button type="button" className="btn duo-config-reset" onClick={reset}><RotateCcw size={12} aria-hidden /> {tr('Restablecer')}</button>
    </div>
  );
}
