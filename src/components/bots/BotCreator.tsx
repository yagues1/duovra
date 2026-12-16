import { ChevronRight, Dices, FolderPlus, Plus, X } from 'lucide-react';
import { useEffect, useId, useState, type CSSProperties } from 'react';
import { botsApi, DEFAULT_CAPABILITIES, type Bot, type BotInput, type FallbackMode } from '../../lib/bots/api';
import { BUDDY_COLORS, BUDDY_DETAILS, BUDDY_SHAPES, randomAvatar, type Avatar, type BuddyColor, type BuddyDetail, type BuddyShape } from '../../lib/bots/buddy';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { segmentedTarget, Segmented } from '../ui/Controls';
import { BotDialog } from './BotDialog';
import { Buddy } from './Buddy';
import { CapabilitiesField, firstModel, inputOf, LimitFields, ModelField, PermissionField, Stepper, useBotModels } from './fields';

export type BotConfigTab = 'identity' | 'security';

const SHAPE_NAME: Record<BuddyShape, () => string> = {
  circle: () => tr('Redondo'),
  capsule: () => tr('Cápsula'),
  arch: () => tr('Boina'),
  pebble: () => tr('Cubo'),
  egg: () => tr('Búho'),
  clover: () => tr('Nube'),
  triangle: () => tr('Capucha'),
  wave: () => tr('Capa'),
};
const COLOR_NAME: Record<BuddyColor, () => string> = {
  bone: () => tr('Hueso'),
  slate: () => tr('Pizarra'),
  pink: () => tr('Rosa'),
  coral: () => tr('Coral'),
  mustard: () => tr('Mostaza'),
  olive: () => tr('Oliva'),
  jade: () => tr('Jade'),
  lagoon: () => tr('Laguna'),
  indigo: () => tr('Índigo'),
  plum: () => tr('Ciruela'),
};
const DETAIL_NAME: Record<BuddyDetail, () => string> = {
  none: () => tr('Sin detalle'),
  antenna: () => tr('Antena'),
  ears: () => tr('Orejas'),
  tuft: () => tr('Mechón'),
  freckles: () => tr('Pecas'),
  cheeks: () => tr('Mejillas'),
};

const blank = (): BotInput => ({
  name: '',
  role: '',
  instructions: '',
  avatar: randomAvatar(),
  permissionLevel: 'workspace',
  models: [],
  folders: [],
  limits: { maxTurnsPerTask: 6, maxTurnsPerDay: 40, maxTaskMinutes: 30, quotaStopPercent: 85 },
  fallbackMode: 'ask',
  capabilities: { ...DEFAULT_CAPABILITIES },
});

/**
 * Creador minimalista sin scroll (aspecto, nombre y modelo principal) y editor limpio
 * con permisos, carpetas, respaldo y límites ocultos en «Ajustes avanzados».
 */
export function BotCreator({ bot, onClose }: { bot?: Bot; initialTab?: BotConfigTab; onClose: () => void }) {
  useTr();
  const id = useId();
  const list = useBotModels();
  const act = useBots((s) => s.act);
  const maxConcurrent = useBots((s) => s.maxConcurrent);
  const setMaxConcurrent = useBots((s) => s.setMaxConcurrent);
  const [draft, setDraft] = useState<BotInput>(() => (bot ? inputOf(bot) : blank()));
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<BotInput>) => setDraft((d) => ({ ...d, ...patch }));

  // El modelo principal se propone en cuanto llega algún catálogo.
  useEffect(() => {
    if (draft.models.length) return;
    const model = firstModel(list);
    if (model && (list.claude.length || !list.loading)) set({ models: [model] });
  }, [list, draft.models.length]);

  const ready = !!draft.name.trim() && draft.models.length > 0 && !busy;
  const save = async () => {
    if (!ready) return;
    setBusy(true);
    const ok = await act(async () => {
      if (bot) {
        await botsApi.update(bot.id, draft);
        await useBots.getState().load();
        return;
      }
      const created = await botsApi.create(draft);
      await useBots.getState().load();
      useBots.getState().select(created);
    });
    setBusy(false);
    if (ok) onClose();
  };

  const addFolder = () => void act(async () => {
    const path = await botsApi.pickFolder(tr('Elige una carpeta para el bot'));
    if (path) setDraft((d) => (d.folders.some((f) => f.path === path) ? d : { ...d, folders: [...d.folders, { path, access: 'read' }] }));
  });
  const setModel = (i: number, model: BotInput['models'][number] | null) =>
    set({ models: model ? draft.models.with(i, model) : draft.models.filter((_, j) => j !== i) });
  const spare = draft.models.length > 0 && draft.models.length < 4 ? firstModel(list, draft.models) : null;
  const agents = draft.models.map((m) => m.agent);

  return (
    <BotDialog
      title={bot ? tr('Configuración de {name}', { name: bot.name }) : tr('Nuevo bot')}
      width={bot ? 580 : 540}
      onClose={onClose}
      onSubmit={() => void save()}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>{tr('Cancelar')}</button>
        <button type="submit" className="btn btn-primary" disabled={!ready}>{bot ? tr('Guardar cambios') : tr('Crear bot')}</button>
      </>}
    >
      <div className={bot ? 'bot-cfg-pane bot-cfg-edit' : 'bot-cfg-pane bot-cfg-create'}>
        <div className="bot-look">
          <div className="bot-look-stage" style={{ '--bot': BUDDY_COLORS[draft.avatar.color] } as CSSProperties}>
            <Buddy avatar={draft.avatar} variant="full" size={bot ? 92 : 104} mood="idle" />
            <button
              type="button"
              className="btn-icon bot-random-btn"
              aria-label={tr('Aspecto aleatorio')}
              onClick={() => set({ avatar: randomAvatar(draft.avatar) })}
            >
              <Dices size={14} aria-hidden />
            </button>
          </div>
          <div className="bot-look-rows">
            <div className="bot-swatch-group">
              <span className="bot-label">{tr('Forma')}</span>
              <Swatches
                className="bot-swatches-shapes"
                label={tr('Forma')}
                value={draft.avatar.shape}
                options={BUDDY_SHAPES}
                name={(v) => SHAPE_NAME[v]()}
                onChange={(shape) => set({ avatar: { ...draft.avatar, shape } })}
                render={(shape) => <Buddy avatar={{ ...draft.avatar, shape, detail: 'none' }} variant="full" size={28} still />}
              />
            </div>
            <div className="bot-swatch-group">
              <span className="bot-label">{tr('Color')}</span>
              <Swatches
                className="bot-swatches-colors"
                label={tr('Color')}
                value={draft.avatar.color}
                options={Object.keys(BUDDY_COLORS) as BuddyColor[]}
                name={(v) => COLOR_NAME[v]()}
                onChange={(color) => set({ avatar: { ...draft.avatar, color } })}
                render={(color) => <span className="bot-dot" style={{ background: BUDDY_COLORS[color] }} />}
              />
            </div>
            <div className="bot-swatch-group">
              <span className="bot-label">{tr('Detalle')}</span>
              <Swatches
                className="bot-swatches-details"
                label={tr('Detalle')}
                value={draft.avatar.detail}
                options={BUDDY_DETAILS}
                name={(v) => DETAIL_NAME[v]()}
                onChange={(detail) => set({ avatar: { ...draft.avatar, detail } as Avatar })}
                render={(detail) => <Buddy avatar={{ ...draft.avatar, detail }} variant="avatar" size={26} still />}
              />
            </div>
          </div>
        </div>

        <label className="bot-field">
          <span className="bot-label">{tr('Nombre')}</span>
          <input
            className="input"
            data-autofocus
            maxLength={40}
            required
            placeholder={tr('Lía, Nilo, Tobi…')}
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>

        <div className="bot-field">
          <span className="bot-label">{tr('Modelo principal')}</span>
          {draft.models[0] ? (
            <ModelField label={tr('Modelo principal')} list={list} value={draft.models[0]} taken={draft.models} onChange={(m) => setModel(0, m)} />
          ) : (
            <p className="bot-hint" role="status">
              {list.loading ? tr('Consultando los modelos…') : tr('No hay modelos disponibles. Revisa Claude Code y Codex en Ajustes.')}
            </p>
          )}
        </div>

        {bot && (
          <>
            <div className="bot-cfg-divider" />

            <PermissionField id={`perm${id}`} level={draft.permissionLevel} agents={agents} onChange={(permissionLevel) => set({ permissionLevel })} />

            <CapabilitiesField
              value={draft.capabilities ?? DEFAULT_CAPABILITIES}
              level={draft.permissionLevel}
              agents={agents}
              onChange={(capabilities) => set({ capabilities })}
            />

            <div className="bot-field">
              <div className="bot-field-row">
                <span className="bot-label">{tr('Carpetas adicionales')}</span>
                {draft.folders.length < 8 && (
                  <button type="button" className="btn bot-compact-btn" onClick={addFolder}>
                    <FolderPlus size={13} aria-hidden /> {tr('Añadir carpeta')}
                  </button>
                )}
              </div>
              {draft.folders.length === 0 && (
                <p className="bot-hint">{tr('Usa su propia carpeta de trabajo. Añade otras solo si las necesita.')}</p>
              )}
              {draft.folders.map((folder, i) => (
                <div key={folder.path} className="bot-folder">
                  <span className="bot-folder-path">{folder.path}</span>
                  <Segmented
                    id={`folder${id}${i}`}
                    label={tr('Acceso a {path}', { path: folder.path })}
                    value={folder.access}
                    options={[{ value: 'read', label: tr('Leer') }, { value: 'write', label: tr('Leer y escribir') }]}
                    onChange={(access) => set({ folders: draft.folders.with(i, { ...folder, access }) })}
                  />
                  <button type="button" className="btn-icon" aria-label={tr('Quitar {path}', { path: folder.path })} onClick={() => set({ folders: draft.folders.filter((f) => f !== folder) })}>
                    <X size={14} aria-hidden />
                  </button>
                </div>
              ))}
            </div>

            <div className="bot-field">
              <div className="bot-field-row">
                <span className="bot-label">{tr('Modelos de respaldo')}</span>
                {spare && (
                  <button type="button" className="btn bot-compact-btn" onClick={() => set({ models: [...draft.models, spare] })}>
                    <Plus size={13} aria-hidden /> {tr('Añadir respaldo')}
                  </button>
                )}
              </div>
              {draft.models.length === 1 && (
                <p className="bot-hint">{tr('Si el principal se queda sin cuota o falla, puede continuar con otro modelo.')}</p>
              )}
              {draft.models.slice(1).map((model, i) => (
                <div key={i} className="bot-folder">
                  <ModelField label={tr('Respaldo {n}', { n: i + 1 })} list={list} value={model} taken={draft.models} onChange={(m) => setModel(i + 1, m)} />
                  <button type="button" className="btn-icon" aria-label={tr('Quitar respaldo {n}', { n: i + 1 })} onClick={() => setModel(i + 1, null)}>
                    <X size={14} aria-hidden />
                  </button>
                </div>
              ))}
              {draft.models.length > 1 && (
                <Segmented<FallbackMode>
                  id={`fallback${id}`}
                  label={tr('Cuándo usar el respaldo')}
                  className="bot-segmented"
                  value={draft.fallbackMode}
                  options={[{ value: 'ask', label: tr('Preguntar antes') }, { value: 'auto', label: tr('Cambiar solo') }, { value: 'off', label: tr('No usarlo') }]}
                  onChange={(fallbackMode) => set({ fallbackMode })}
                />
              )}
            </div>

            <details className="bot-advanced">
              <summary><ChevronRight size={13} aria-hidden /> {tr('Ajustes avanzados')}</summary>
              <div className="bot-advanced-body">
                <LimitFields limits={draft.limits} onChange={(limits) => set({ limits })} />
                <div className="bot-cfg-divider" />
                <Stepper label={tr('Bots a la vez')} value={maxConcurrent} min={1} max={4} onChange={setMaxConcurrent} />
              </div>
            </details>
          </>
        )}
      </div>
    </BotDialog>
  );
}

/** Rejilla de muestras con el patrón de grupo de radio: un punto de entrada y flechas para elegir. */
function Swatches<T extends string>({ className = '', label, value, options, name, render, onChange }: {
  className?: string; label: string; value: T; options: readonly T[]; name: (v: T) => string; render: (v: T) => React.ReactNode; onChange: (v: T) => void;
}) {
  return (
    <div className={`bot-swatches ${className}`.trim()} role="radiogroup" aria-label={label}>
      {options.map((option, i) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          aria-label={name(option)}
          tabIndex={option === value ? 0 : -1}
          onClick={() => onChange(option)}
          onKeyDown={(event) => {
            const next = segmentedTarget(event.key, i, options.length);
            if (next < 0) return;
            event.preventDefault();
            (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
            onChange(options[next]);
          }}
        >
          {render(option)}
        </button>
      ))}
    </div>
  );
}
