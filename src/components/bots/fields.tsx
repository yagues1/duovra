import { Minus, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { BotCapabilities, BotGlobalSettings, BotInput, BotLimits, BotModel, DelegationMode, PermissionLevel } from '../../lib/bots/api';
import { BOT_AGENTS, DEFAULT_CAPABILITIES } from '../../lib/bots/api';
import { isolationLines, LEVELS, levelName } from '../../lib/bots/present';
import { AGENT_NAME, effortLabel } from '../../lib/format';
import type { ModelInfo } from '../../lib/types';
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
          <small>{tr('Reserva parte de la cuota del proveedor para ti.')}</small>
        </span>
        <button type="button" role="switch" aria-checked={on} aria-label={tr('Parar antes de agotar la cuota')} className="bot-switch" data-checked={on || undefined} onClick={() => set(on ? 0 : 85)}>
          <span className="bot-switch-thumb" aria-hidden />
        </button>
      </div>
      {on && <Stepper label={tr('Parar con la cuota al (%)')} value={limits.quotaStopPercent} min={10} max={100} step={5} onChange={set} />}
    </div>
  );
}

const models = (catalog: unknown): ModelInfo[] => (catalog && typeof catalog === 'object' && 'models' in catalog ? (catalog as { models: ModelInfo[] }).models : []);

/** Modelos de los dos proveedores admitidos. Pide el catálogo la primera vez. */
export function useBotModels() {
  const claude = useStore((s) => s.catalogs.claude);
  const codex = useStore((s) => s.catalogs.codex);
  useEffect(() => {
    const { catalogs, refreshCatalog } = useStore.getState();
    for (const agent of BOT_AGENTS) if (!catalogs[agent]) void refreshCatalog(agent);
  }, []);
  return { claude: models(claude), codex: models(codex), loading: claude === 'loading' || codex === 'loading' || !claude || !codex };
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

/**
 * Selector explícito de Proveedor + Modelo concreto + Esfuerzo de razonamiento.
 * Reutiliza el mismo catálogo `useBotModels()` que la ficha del bot.
 */
export function ProviderModelField({
  id,
  value,
  list,
  onChange,
}: {
  id: string;
  value: BotModel;
  list: BotModels;
  onChange: (m: BotModel) => void;
}) {
  const agentModels = list[value.agent];
  const modelOptions = agentModels.map((m) => ({
    value: m.id,
    label: formatModelName(m.id, m.label),
  }));
  if (value.model && !modelOptions.some((o) => o.value === value.model)) {
    modelOptions.unshift({ value: value.model, label: formatModelName(value.model) });
  }
  const info = agentModels.find((m) => m.id === value.model);

  const changeAgent = (agent: BotModel['agent']) => {
    if (agent === value.agent) return;
    const nextList = list[agent];
    const picked = nextList.find((m) => m.isDefault) ?? nextList[0];
    onChange({
      agent,
      model: picked?.id ?? '',
      effort: picked?.defaultEffort ?? null,
    });
  };

  return (
    <div className="bot-provider-model">
      <Segmented<BotModel['agent']>
        id={id}
        label={tr('Proveedor')}
        className="bot-segmented"
        value={value.agent}
        onChange={changeAgent}
        options={BOT_AGENTS.map((a) => ({ value: a, label: AGENT_NAME[a] }))}
      />
      <div className="bot-model">
        <Select
          label={tr('Modelo')}
          align="start"
          value={value.model}
          options={modelOptions.length ? modelOptions : [{ value: '', label: tr('Sin modelos disponibles') }]}
          onChange={(model) => {
            const nextInfo = list[value.agent].find((m) => m.id === model);
            const keepEffort = value.effort && nextInfo?.efforts.includes(value.effort) ? value.effort : (nextInfo?.defaultEffort ?? null);
            onChange({ ...value, model, effort: keepEffort });
          }}
        />
        {!!info?.efforts.length && (
          <Select
            label={tr('Razonamiento')}
            value={value.effort ?? ''}
            onChange={(effort) => onChange({ ...value, effort: effort || null })}
            options={[{ value: '', label: effortLabel(null) }, ...info.efforts.map((e) => ({ value: e, label: effortLabel(e) }))]}
          />
        )}
      </div>
    </div>
  );
}

export function ModelField({ label, value, list, taken = [], onChange }: { label: string; value: BotModel; list: BotModels; taken?: readonly BotModel[]; onChange: (m: BotModel) => void }) {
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
  const info = list[value.agent].find((m) => m.id === value.model);
  return (
    <div className="bot-model">
      <Select label={label} align="start" value={current} options={options} onChange={(next) => {
        const at = next.indexOf('|');
        const agent = next.slice(0, at) as BotModel['agent'];
        const model = next.slice(at + 1);
        onChange({ agent, model, effort: list[agent].find((m) => m.id === model)?.defaultEffort ?? null });
      }} />
      {!!info?.efforts.length && <Select label={tr('Razonamiento')} value={value.effort ?? ''} onChange={(effort) => onChange({ ...value, effort: effort || null })}
        options={[{ value: '', label: effortLabel(null) }, ...info.efforts.map((e) => ({ value: e, label: effortLabel(e) }))]} />}
    </div>
  );
}

/** Interruptores de capacidades (skills) activables por bot, reflejando con honestidad el alcance de cada nivel. */
export function CapabilitiesField({
  value,
  level,
  agents,
  onChange,
}: {
  value: BotCapabilities;
  level: PermissionLevel;
  agents: BotModel['agent'][];
  onChange: (next: BotCapabilities) => void;
}) {
  const codexPrimary = agents[0] === 'codex';
  const items: Array<{
    key: 'files' | 'git' | 'commands' | 'autoMemory' | 'canDelegate';
    label: string;
    hint?: string;
  }> = [
    {
      key: 'files',
      label: tr('Trabajar con archivos de sus carpetas'),
      hint: tr('Permite leer, crear y editar archivos en su carpeta work y carpetas conectadas.'),
    },
    {
      key: 'git',
      label: tr('Consultar estado y diffs de Git'),
      hint: tr('Permite revisar ramas, cambios pendientes y diferencias en repositorios conectados.'),
    },
    {
      key: 'commands',
      label: tr('Ejecutar comandos'),
      hint: level === 'autonomous'
        ? tr('En modo Autónomo ejecuta comandos y scripts libremente, con protección frente a acciones catastróficas.')
        : codexPrimary
          ? tr('Ejecuta comandos respetando el sandbox de «Su espacio» en Codex.')
          : tr('Respeta el nivel de permiso elegido y bloquea siempre acciones catastróficas.'),
    },
    {
      key: 'autoMemory',
      label: tr('Actualizar su memoria y SOUL automáticamente'),
      hint: tr('Permite que el bot guarde preferencias aprendidas y ajuste su SOUL al conversar.'),
    },
    {
      key: 'canDelegate',
      label: tr('Delegar tareas a otros bots'),
      hint: tr('Permite proponer o pasar subtareas a otros bots del equipo respetando sus permisos.'),
    },
  ];
  const delegationMode: DelegationMode = value.delegationMode === 'auto' ? 'auto' : 'confirm';

  return (
    <div className="bot-field">
      <span className="bot-label">{tr('Capacidades')}</span>
      <ul className="bot-cap-list">
        {items.map((item) => {
          const checked = value[item.key];
          return (
            <li key={item.key} className="bot-cap-row">
              <div className="bot-cap-copy">
                <strong>{item.label}</strong>
                {item.hint && <small>{item.hint}</small>}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={item.label}
                className="bot-switch"
                data-checked={checked || undefined}
                onClick={() => onChange({ ...value, [item.key]: !checked })}
              >
                <span className="bot-switch-thumb" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
      {value.canDelegate && (
        <div className="bot-delegation-mode">
          <span className="bot-label">{tr('Modo de delegación')}</span>
          <Segmented
            id="bot-delegation-mode"
            label={tr('Modo de delegación')}
            className="bot-segmented"
            value={delegationMode}
            onChange={(next) => onChange({ ...value, delegationMode: next })}
            options={[
              { value: 'confirm', label: tr('Pedir confirmación (1 clic)') },
              { value: 'auto', label: tr('Delegación automática') },
            ]}
          />
        </div>
      )}
    </div>
  );
}

/** Lo editable de un bot, sin los campos que solo lee la interfaz. */
/** Campos de `after` que no están como en `before`. */
export const changedFields = (before: BotInput, after: BotInput): Partial<BotInput> => Object.fromEntries(
  Object.entries(after).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof BotInput])),
);

export const inputOf = ({ name, role, instructions, avatar, permissionLevel, models: list, folders, limits, fallbackMode, capabilities }: BotInput): BotInput =>
  ({ name, role, instructions, avatar, permissionLevel, models: list, folders, limits, fallbackMode, capabilities: { ...DEFAULT_CAPABILITIES, ...capabilities } });
