import { ChevronRight, Minus, Plus } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { BotAgent, BotCapabilities, BotGlobalSettings, BotInput, BotLimits, BotModel, DelegationMode, PermissionLevel } from '../../lib/bots/api';
import { BOT_AGENTS, DEFAULT_CAPABILITIES } from '../../lib/bots/api';
import { isolationLines, LEVELS, levelName } from '../../lib/bots/present';
import { AGENT_NAME, effortLabel } from '../../lib/format';
import type { AgentDetection, ModelInfo } from '../../lib/types';
import { useStore } from '../../state/store';
import { tr } from '../../i18n';
import { Segmented, Select } from '../ui/Controls';

/** Traduce etiquetas genéricas en inglés que devuelven las CLIs (p. ej. Claude Code). */
export function formatModelName(id: string, label?: string | null): string {
  const raw = (label ?? id).trim();
  if (/^default\s*\(recommended\)$/i.test(raw)) return tr('Predeterminado (recomendado)');
  if (/^default$/i.test(raw)) return tr('Predeterminado');
  return raw;
}

/**
 * Bloque plegado con lo menos frecuente. `note` resume en una línea cómo está sin tener que abrirlo.
 * Con `name`, abrir uno cierra los demás del mismo grupo.
 */
export function Advanced({ label = tr('Avanzado'), note, name, defaultOpen = false, onOpen, className = '', children }: {
  label?: ReactNode; note?: ReactNode; name?: string; defaultOpen?: boolean; onOpen?: () => void; className?: string; children: ReactNode;
}) {
  return (
    <details className={`bot-advanced ${className}`.trim()} name={name} open={defaultOpen || undefined}
      onToggle={(event) => { if (event.currentTarget.open) onOpen?.(); }}>
      <summary>
        <ChevronRight size={13} aria-hidden />
        <span className="bot-advanced-label">{label}</span>
        {note && <span className="bot-advanced-note">{note}</span>}
      </summary>
      <div className="bot-advanced-body">{children}</div>
    </details>
  );
}

/** Interruptor compacto de Bots. */
export function BotSwitch({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="bot-switch" data-checked={checked || undefined}
      disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="bot-switch-thumb" aria-hidden />
    </button>
  );
}

/** Nivel de permisos con lo que protege de verdad el proveedor elegido. */
export function PermissionField({ id, level, agents, onChange }: { id: string; level: PermissionLevel; agents: BotModel['agent'][]; onChange: (level: PermissionLevel) => void }) {
  return (
    <div className="bot-field">
      <span className="bot-label">{tr('Permisos')}</span>
      <Segmented id={id} label={tr('Permisos')} className="bot-segmented" value={level} onChange={onChange}
        options={LEVELS.map((value) => ({ value, label: levelName(value) }))} />
      <div className="bot-hint" aria-live="polite">{isolationLines(agents, level).map((line) => <p key={line}>{line}</p>)}</div>
    </div>
  );
}

/** Número con botones. Se puede escribir; al salir se ajusta al rango y se guarda. */
export function Stepper({ label, hint, value, min, max, step = 1, onChange }: {
  label: string; hint?: string; value: number; min: number; max: number; step?: number; onChange: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const commit = (n: number) => {
    const next = Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : value;
    setText(String(next));
    if (next !== value) onChange(next);
  };
  return (
    <div className="bot-stepper">
      <span className="bot-stepper-text">{label}{hint && <small>{hint}</small>}</span>
      <button type="button" className="btn-icon" aria-label={tr('Bajar: {label}', { label })} disabled={value <= min} onClick={() => commit(value - step)}><Minus size={13} aria-hidden /></button>
      <input className="input" inputMode="numeric" aria-label={label} value={text} onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
        onBlur={() => commit(text ? Number(text) : NaN)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(text ? Number(text) : NaN); } }} />
      <button type="button" className="btn-icon" aria-label={tr('Subir: {label}', { label })} disabled={value >= max} onClick={() => commit(value + step)}><Plus size={13} aria-hidden /></button>
    </div>
  );
}

/** Minutos entre ejecuciones. Se escribe con libertad (`4`, `45`); quien lo usa recibe siempre un valor válido. */
export function IntervalInput({ value, onChange, className }: { value: number; onChange: (minutes: number) => void; className: string }) {
  const [text, setText] = useState(String(value));
  return (
    <input className={className} type="number" min={15} max={10080} aria-label={tr('Cada cuántos minutos')} value={text}
      onChange={(e) => { setText(e.target.value); onChange(Math.max(15, Number(e.target.value) || 15)); }}
      onBlur={() => setText(String(value))} />
  );
}

/** Corte de cuota opcional: `0` lo apaga. Los turnos no tienen límite. */
export function QuotaStopField({ limits, onChange }: { limits: BotLimits; onChange: (limits: BotLimits) => void }) {
  const on = limits.quotaStopPercent > 0;
  const set = (quotaStopPercent: number) => onChange({ ...limits, quotaStopPercent });
  return (
    <div className="bot-steppers">
      <div className="bot-stepper">
        <span className="bot-stepper-text">
          {tr('Parar antes de agotar la cuota')}
        </span>
        <BotSwitch checked={on} label={tr('Parar antes de agotar la cuota')} onChange={(next) => set(next ? 85 : 0)} />
      </div>
      {on && <Stepper label={tr('Parar con la cuota al (%)')} value={limits.quotaStopPercent} min={10} max={100} step={5} onChange={set} />}
    </div>
  );
}

const models = (catalog: unknown): ModelInfo[] => (catalog && typeof catalog === 'object' && 'models' in catalog ? (catalog as { models: ModelInfo[] }).models : []);
const isMissing = (detection: AgentDetection[] | null, agent: BotAgent) =>
  detection?.some((d) => d.agent === agent && !d.installed) ?? false;

/** Modelos de los proveedores admitidos (Claude Code, Codex y Google). Pide el catálogo la primera vez sin bloquear si alguno no está instalado. */
export function useBotModels() {
  const claude = useStore((s) => s.catalogs.claude);
  const codex = useStore((s) => s.catalogs.codex);
  const google = useStore((s) => s.catalogs.google);
  const detection = useStore((s) => s.detection);
  useEffect(() => {
    const { catalogs, detection: det, refreshCatalog } = useStore.getState();
    for (const agent of BOT_AGENTS) {
      if (!catalogs[agent] && !isMissing(det, agent)) void refreshCatalog(agent);
    }
  }, [detection]);
  const byAgent = { claude: models(claude), codex: models(codex), google: models(google) };
  const raw = { claude, codex, google };
  const anyAvailable = BOT_AGENTS.some((a) => byAgent[a].length > 0);
  const anyPending = BOT_AGENTS.some((a) => !isMissing(detection, a) && (raw[a] === 'loading' || !raw[a]));
  return { ...byAgent, loading: !anyAvailable && anyPending };
}
export type BotModels = ReturnType<typeof useBotModels>;

export const modelLabel = (list: BotModels, m: BotModel) => {
  const found = list[m.agent].find((x) => x.id === m.model);
  return formatModelName(m.model, found?.label);
};

export function firstModel(list: BotModels, skip: readonly BotModel[] = []): BotModel | null {
  const free = BOT_AGENTS.flatMap((agent) => list[agent].map((m) => ({ agent, m })))
    .filter(({ agent, m }) => !skip.some((s) => s.agent === agent && s.model === m.id));
  // Un respaldo sirve de algo si es de otro proveedor: se propone primero.
  const other = free.filter(({ agent }) => !skip.some((s) => s.agent === agent));
  const from = other.length ? other : free;
  const found = from.find(({ m }) => m.isDefault) ?? from[0];
  return found ? { agent: found.agent, model: found.m.id, effort: found.m.defaultEffort ?? null } : null;
}

export function defaultModelFromSettings(list: BotModels, settings?: BotGlobalSettings | null): BotModel | null {
  const preferredAgent = settings?.defaultAgent && BOT_AGENTS.includes(settings.defaultAgent) ? settings.defaultAgent : null;
  const preferredId = settings?.defaultModel?.trim() || '';
  const preferredEffort = settings?.defaultEffort ?? null;
  if (preferredAgent) {
    const modelsOfAgent = list[preferredAgent];
    if (modelsOfAgent.length > 0) {
      const exact = preferredId ? modelsOfAgent.find((m) => m.id === preferredId) : null;
      const picked = exact ?? modelsOfAgent.find((m) => m.isDefault) ?? modelsOfAgent[0];
      const effort = preferredEffort && picked.efforts.includes(preferredEffort)
        ? preferredEffort
        : (picked.defaultEffort ?? null);
      return { agent: preferredAgent, model: picked.id, effort };
    }
    if (preferredId && !list.loading) {
      return { agent: preferredAgent, model: preferredId, effort: preferredEffort };
    }
  }
  return firstModel(list);
}

/** Proveedor y modelo en un solo desplegable, más el razonamiento. `inherit` añade la opción de usar el predeterminado. */
export function ModelField({ label, value, list, taken = [], inherit, onChange }: {
  label: string; value: BotModel; list: BotModels; taken?: readonly BotModel[];
  inherit?: { active: boolean; label: string; onSelect: () => void };
  onChange: (m: BotModel) => void;
}) {
  const key = (agent: string, model: string) => `${agent}|${model}`;
  const current = key(value.agent, value.model);
  const used = new Set(taken.map((m) => key(m.agent, m.model)));
  const options = BOT_AGENTS.flatMap((agent) => list[agent].map((m) => ({
    value: key(agent, m.id),
    label: `${AGENT_NAME[agent]} · ${formatModelName(m.id, m.label)}`,
  }))).filter((o) => o.value === current || !used.has(o.value));
  if (!options.some((o) => o.value === current)) {
    options.unshift({ value: current, label: `${AGENT_NAME[value.agent]} · ${formatModelName(value.model)}` });
  }
  if (inherit) options.unshift({ value: '', label: inherit.label });
  const info = list[value.agent].find((m) => m.id === value.model);
  return (
    <div className="bot-model">
      <Select label={label} align="start" value={inherit?.active ? '' : current} options={options} onChange={(next) => {
        if (!next) { inherit?.onSelect(); return; }
        const at = next.indexOf('|');
        const agent = next.slice(0, at) as BotModel['agent'];
        const model = next.slice(at + 1);
        onChange({ agent, model, effort: list[agent].find((m) => m.id === model)?.defaultEffort ?? null });
      }} />
      {!inherit?.active && !!info?.efforts.length && <Select label={tr('Razonamiento')} value={value.effort ?? ''} onChange={(effort) => onChange({ ...value, effort: effort || null })}
        options={[{ value: '', label: effortLabel(null) }, ...info.efforts.map((e) => ({ value: e, label: effortLabel(e) }))]} />}
    </div>
  );
}

/** Interruptores de lo que puede hacer un bot. Son los mismos en su ficha, en el alta y en la edición. */
export function CapabilitiesField({
  value,
  level,
  agents,
  disabled,
  onChange,
}: {
  value: BotCapabilities;
  level: PermissionLevel;
  agents: BotModel['agent'][];
  disabled?: boolean;
  onChange: (next: BotCapabilities) => void;
}) {
  const id = useId();
  const items: Array<{ key: 'files' | 'git' | 'commands' | 'autoMemory' | 'canDelegate'; label: string; hint?: string }> = [
    { key: 'files', label: tr('Archivos de sus carpetas') },
    { key: 'git', label: tr('Estado y diffs de Git') },
    {
      key: 'commands',
      label: tr('Ejecutar comandos'),
      hint: agents[0] === 'google'
        ? (level === 'autonomous'
          ? tr('Sin hook síncrono por comando en Antigravity CLI.')
          : tr('Bloqueados por categoría; si el bot los necesita, pide permiso para reanudar.'))
        : level === 'autonomous' ? tr('Sin preguntar, salvo acciones catastróficas.')
          : agents[0] === 'codex' ? tr('Dentro del sandbox de Codex.')
            : tr('Según su nivel de permisos.'),
    },
    { key: 'autoMemory', label: tr('Memoria y SOUL automáticos'), hint: tr('Guarda lo que aprende al conversar.') },
    { key: 'canDelegate', label: tr('Delegar tareas a otros bots') },
  ];
  const delegationMode: DelegationMode = value.delegationMode === 'auto' ? 'auto' : 'confirm';

  return (
    <div className="bot-field">
      <span className="bot-label">{tr('Capacidades')}</span>
      <ul className="bot-cap-list">
        {items.map((item) => (
          <li key={item.key} className="bot-cap-row">
            <div className="bot-cap-copy">
              <span>{item.label}</span>
              {item.hint && value[item.key] && <small>{item.hint}</small>}
            </div>
            <BotSwitch checked={value[item.key]} label={item.label} disabled={disabled} onChange={(next) => onChange({ ...value, [item.key]: next })} />
          </li>
        ))}
        {value.canDelegate && (
          <li className="bot-cap-row bot-cap-sub">
            <span className="bot-cap-copy">{tr('Al delegar')}</span>
            <Segmented
              id={`delegation${id}`}
              label={tr('Modo de delegación')}
              value={delegationMode}
              disabled={disabled}
              onChange={(next) => onChange({ ...value, delegationMode: next })}
              options={[
                { value: 'confirm', label: tr('Confirmar') },
                { value: 'auto', label: tr('Automática') },
              ]}
            />
          </li>
        )}
      </ul>
    </div>
  );
}

/** Campos de `after` que no están como en `before`. */
export const changedFields = (before: BotInput, after: BotInput): Partial<BotInput> => Object.fromEntries(
  Object.entries(after).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof BotInput])),
);

/** Lo editable de un bot, sin los campos que solo lee la interfaz. */
export const inputOf = ({ name, role, instructions, avatar, permissionLevel, models: list, folders, limits, fallbackMode, capabilities }: BotInput): BotInput =>
  ({ name, role, instructions, avatar, permissionLevel, models: list, folders, limits, fallbackMode, capabilities: { ...DEFAULT_CAPABILITIES, ...capabilities } });
