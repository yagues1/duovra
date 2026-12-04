/**
 * Configuración compartida por el compositor y Ajustes. La vista básica elige modalidad y responsables;
 * Avanzado conserva modelos, esfuerzos, aprobación, permisos del constructor y límites.
 *
 * - En la conversación (`conv`), la modalidad y los permisos son los de esa conversación.
 * - En Ajustes (sin `conv`), la modalidad es la predeterminada y los permisos no se muestran: son de
 *   cada conversación.
 *
 * Los modelos salen de los catálogos reales de cada CLI. Si el elegido no existe en la cuenta se indica
 * y solo se usa un alternativo que el usuario autorice aquí (nunca una sustitución silenciosa). Los
 * permisos que reducen protecciones piden confirmación en el propio panel, como en el compositor.
 */
import { useId, useMemo, useState, type ComponentProps } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, ClipboardCheck, RotateCcw, ShieldCheck, TriangleAlert, } from 'lucide-react';
import { Select as BaseSelect, Switch } from '../ui/Controls';
import { PROVIDER_LOGO_PATH } from '../ui/ProviderLogo';
import { AgentGlyph } from '../ui/AgentGlyph';
import { tr, useTr } from '../../i18n';
import { catalogModels, useStore } from '../../state/store';
import { useDuo } from '../../state/duo';
import { useAgentCatalog } from '../../hooks/useAgentCatalog';
import { normalizeCatalog } from '../../lib/catalog';
import { effortLabel } from '../../lib/format';
import { claudeModes, codexApprovals, codexSandboxes, permissionsFor, type PermissionOption, type Permissions } from '../../lib/permissions';
import {
  DUO_KEYS, DUO_MODALITIES, FAMILY_LABEL, ROLE_AGENT, roleAgent, duoLimits, duoModality, modalityLabel, resolveRole,
  type DuoModality, type DuoRole, type RoleConfig,
} from '../../lib/duo';
import type { Conversation } from '../../lib/types';

const ROLES: DuoRole[] = ['architect', 'builder', 'reviewer'];
const SPRING = { type: 'spring', bounce: 0, duration: 0.3 } as const;

/** Desplegable compacto: menú de altura limitada que no tapa el panel. */
const Select = (props: ComponentProps<typeof BaseSelect>) => <BaseSelect menuClassName="gselect-content-compact" align="start" {...props} />;

function roleName(role: DuoRole): string {
  return role === 'architect' ? tr('Planifica') : role === 'builder' ? tr('Construye') : tr('Revisa');
}

export function DuoConfigPanel({ conv }: { conv?: Conversation }) {
  useTr();
  const id = useId();
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const chosen = useDuo((s) => (conv ? s.modality[conv.id] : undefined));
  const setModality = useDuo((s) => s.setModality);
  const modality = chosen ?? duoModality(settings);
  const limits = duoLimits(settings);
  const [advanced, setAdvanced] = useState(false);
  const pickModality = (m: DuoModality) => (conv ? setModality(conv.id, m) : void setSetting(DUO_KEYS.modality, m));

  return (
    <div className="duo-config">
      <div className="duo-basic-head">
        <Select label={tr('Modalidad')} value={modality} onChange={(v) => pickModality(v as DuoModality)} options={DUO_MODALITIES.map((m) => ({ value: m, label: modalityLabel(m) }))} />
        <button type="button" className="duo-link" aria-expanded={advanced} aria-controls={`${id}-adv`} onClick={() => setAdvanced(!advanced)}>{tr('Avanzado')} <ChevronDown size={12} aria-hidden /></button>
      </div>
      <div className="duo-role-capsule" role="group" aria-label={tr('Responsables de las fases')}>
        {ROLES.filter((role) => role !== 'reviewer' || modality !== 'quick').map((role, index) => {
          const agent = roleAgent(role, settings);
          const next = agent === 'claude' ? 'codex' : 'claude';
          return <div key={role} className="duo-role-slot">{index > 0 && <span className="duo-role-arrow" aria-hidden>→</span>}
            <button type="button" aria-label={tr('{agent}: {role}. Cambiar a {next}', { agent: agent === 'claude' ? 'Claude' : 'Codex', role: roleName(role), next: next === 'claude' ? 'Claude' : 'Codex' })} onClick={() => {
              void setSetting(DUO_KEYS[role], { agent: next, model: '', effort: null });
              const fallback = { ...((settings[DUO_KEYS.fallback] ?? {}) as Record<string, unknown>) }; delete fallback[role];
              void setSetting(DUO_KEYS.fallback, fallback);
              setAdvanced(true);
            }}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden><path d={PROVIDER_LOGO_PATH[agent]} fill="currentColor" /></svg><span>{roleName(role)}</span></button>
          </div>;
        })}
      </div>
      {advanced && <div id={`${id}-adv`} className="duo-config-expanded">
      <section className="duo-config-sec" aria-labelledby={`${id}-agents`}>
        <h3 id={`${id}-agents`} className="duo-config-title">{tr('Agentes y modelos')}</h3>
        <div className="duo-agents">
          {ROLES.map((role) => <RoleRow key={role} role={role} idle={role === 'reviewer' && modality === 'quick'} />)}
        </div>
      </section>

      <section className="duo-config-sec duo-config-rows">
        <div className="duo-config-row">
          <ClipboardCheck size={14} strokeWidth={1.8} aria-hidden className="duo-config-ic" />
          <span className="duo-config-label">{tr('Revisar el plan antes de construir')}</span>
          <Switch checked={limits.approval === 'manual'} label={tr('Revisar el plan antes de construir')}
            onChange={(on) => void setSetting(DUO_KEYS.approval, on ? 'manual' : 'auto')} />
        </div>
        {limits.approval === 'auto' && (
          <p className="duo-config-warn duo-config-indent" role="note"><TriangleAlert size={12} aria-hidden />
            <span>{tr('{agent} empieza en cuanto el plan es válido. Se detiene si hay decisiones pendientes u operaciones que no pediste.', { agent: roleAgent('builder', settings) === 'claude' ? 'Claude Code' : 'Codex' })}</span></p>
        )}
        {conv ? <BuilderPermissions key={roleAgent('builder', settings)} conv={conv} />
          : <p className="duo-config-hint duo-config-indent">{tr('Los permisos del constructor son de cada conversación: se cambian desde el botón Duo del compositor.')}</p>}
      </section>

      <section className="duo-config-sec"><Limits /></section>
      </div>}

    </div>
  );
}

/** Un papel: agente, modelo y esfuerzo en una fila; el alternativo autorizado solo si hace falta. */
function RoleRow({ role, idle }: { role: DuoRole; idle: boolean }) {
  const settings = useStore((s) => s.settings);
  const agent = roleAgent(role, settings);
  const catalog = useAgentCatalog(agent);
  const setSetting = useStore((s) => s.setSetting);
  const models = useMemo(() => (catalog && catalog !== 'loading' ? catalogModels(normalizeCatalog(catalog)) : null), [catalog]);
  const chosen = settings[DUO_KEYS[role]] as RoleConfig | null | undefined;
  const fallbacks = (settings[DUO_KEYS.fallback] ?? {}) as Partial<Record<DuoRole, RoleConfig>>;
  const resolved = resolveRole(role, models, settings);
  const current = resolved.status === 'ok' ? resolved.model : null;
  const options = models ?? [];
  const name = roleName(role);
  const agentName = agent === 'claude' ? 'Claude Code' : 'Codex';
  const setRole = (patch: Partial<RoleConfig>) => {
    const next = { agent, model: chosen?.model ?? '', effort: chosen?.effort ?? null, ...patch };
    void setSetting(DUO_KEYS[role], next);
  };
  const setFallback = (model: string) => {
    const next = { ...fallbacks };
    if (model) next[role] = { model, effort: null };
    else delete next[role];
    void setSetting(DUO_KEYS.fallback, Object.keys(next).length ? next : null);
  };
  return (
    <div className="duo-agent" data-idle={idle || undefined} data-status={resolved.status}
      data-tip={idle ? tr('La modalidad Rápido no usa revisión') : undefined}>
      <AgentGlyph agent={agent} size={22} />
      <span className="duo-agent-name">{name}<small>{agentName}</small></span>
      <Select className="duo-agent-model" label={tr('Modelo: {role} · {agent}', { role: name, agent: agentName })} value={chosen?.model ?? ''}
        onChange={(v) => setRole({ model: v, effort: null })} invalid={resolved.status === 'unavailable'}
        options={[{
          value: '',
          label: resolved.status === 'ok' && resolved.source === 'preferred'
            ? resolved.model.label || resolved.model.id
            : agent === ROLE_AGENT[role] ? tr('Preferido ({family})', { family: FAMILY_LABEL[role] }) : tr('Elegir modelo'),
        }, ...options.map((m) => ({ value: m.id, label: m.label || m.id }))]} />
      {current && current.efforts.length > 0 ? (
        <Select className="duo-agent-effort" label={tr('Esfuerzo: {role} · {agent}', { role: name, agent: agentName })}
          value={chosen?.effort ?? (resolved.status === 'ok' ? resolved.effort ?? '' : '')}
          onChange={(v) => setRole({ model: chosen?.model || current.id, effort: v || null })}
          options={[{ value: '', label: tr('Predeterminado') }, ...current.efforts.map((e) => ({ value: e, label: effortLabel(e) }))]} />
      ) : <span className="duo-agent-effort" aria-hidden />}
      {resolved.status === 'ok' && resolved.note && <p className="duo-agent-note">{resolved.note}</p>}
      {(resolved.status === 'unavailable' || fallbacks[role]) && (
        <div className="duo-agent-fallback">
          {resolved.status === 'unavailable' && <p className="duo-config-warn"><TriangleAlert size={12} aria-hidden /> <span>{resolved.reason}</span></p>}
          <Select label={tr('Modelo alternativo autorizado para el {role}', { role: name })} value={fallbacks[role]?.model ?? ''} onChange={setFallback}
            invalid={resolved.status === 'unavailable' && !fallbacks[role]}
            options={[{ value: '', label: tr('Sin alternativo (no sustituir)') }, ...options.map((m) => ({ value: m.id, label: tr('Alternativo: {model}', { model: m.label || m.id }) }))]} />
        </div>
      )}
    </div>
  );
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
    <div className="duo-perms">
      <div className="duo-config-row">
        <ShieldCheck size={14} strokeWidth={1.8} aria-hidden className="duo-config-ic" />
        <span className="duo-config-label">{agent === 'claude' ? tr('Permisos de Claude Code') : tr('Permisos de Codex')}</span>
      </div>
      <div className="duo-perms-grid duo-config-indent">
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
            <div className="duo-perm-confirm-body duo-config-indent">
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
    <div className="duo-config-indent duo-adv-body">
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
