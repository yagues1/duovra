import { ChevronLeft, FolderPlus, Plus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { botsApi, DEFAULT_BOT_GLOBAL_SETTINGS, DEFAULT_CAPABILITIES, type Bot, type BotGlobalSettings, type BotInput, type FallbackMode } from '../../lib/bots/api';
import { randomAvatar } from '../../lib/bots/buddy';
import { levelName } from '../../lib/bots/present';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { Segmented } from '../ui/Controls';
import { BotDialog } from './BotDialog';
import { BuddyPicker } from './BuddyPicker';
import { Advanced, CapabilitiesField, changedFields, defaultModelFromSettings, firstModel, inputOf, ModelField, PermissionField, QuotaStopField, useBotModels } from './fields';

export type BotConfigTab = 'identity' | 'security';

const blank = (defaults: BotGlobalSettings = DEFAULT_BOT_GLOBAL_SETTINGS): BotInput => ({
  name: '',
  role: '',
  instructions: '',
  avatar: randomAvatar(),
  permissionLevel: defaults.defaultPermission ?? 'workspace',
  models: [],
  folders: [],
  limits: {
    maxTurnsPerTask: 0,
    maxTurnsPerDay: 0,
    maxTaskMinutes: 0,
    quotaStopPercent: defaults.quotaStopEnabled ? (defaults.quotaStopPercent || 85) : 0,
  },
  fallbackMode: 'ask',
  capabilities: { ...DEFAULT_CAPABILITIES },
});

/**
 * Alta en el lienzo principal y edición en un modal, con los mismos campos: a la vista, lo que hace falta
 * para empezar (aspecto, nombre, especialidad y modelo); el resto, en «Avanzado» con valores sensatos.
 * `initialTab="security"` abre directamente ese bloque.
 */
export function BotCreator({ bot, initialTab = 'identity', onBack, onClose }: { bot?: Bot; initialTab?: BotConfigTab; onBack?: () => void; onClose: () => void }) {
  useTr();
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const list = useBotModels();
  const act = useBots((s) => s.act);
  const globalSettings = useBots((s) => s.globalSettings);
  const [initial] = useState<BotInput>(() => (bot ? inputOf(bot) : blank(globalSettings)));
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<BotInput>) => setDraft((d) => ({ ...d, ...patch }));

  // El modelo principal se pre-rellena desde Ajustes → Bots en cuanto llega el catálogo.
  useEffect(() => {
    if (draft.models.length) return;
    const preferred = globalSettings.defaultAgent;
    const preferredReady = list[preferred].length > 0;
    const model = defaultModelFromSettings(list, globalSettings);
    if (model && model.model && (preferredReady || !list.loading)) {
      set({ models: [model] });
    }
  }, [list, draft.models.length, globalSettings]);

  useEffect(() => {
    if (bot) return;
    const raf = requestAnimationFrame(() => nameRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [bot]);

  const ready = !!draft.name.trim() && draft.models.length > 0 && !!draft.models[0].model.trim() && !busy;
  const save = async () => {
    if (!ready) return;
    setBusy(true);
    const ok = await act(async () => {
      if (bot) {
        // El bot puede haber aprendido algo con el editor abierto: solo se guarda lo que se ha tocado aquí.
        await botsApi.update(bot.id, changedFields(initial, draft));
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

  const extras = [
    levelName(draft.permissionLevel),
    draft.folders.length === 1 ? tr('1 carpeta') : draft.folders.length ? tr('{n} carpetas', { n: draft.folders.length }) : null,
    draft.models.length === 2 ? tr('1 respaldo') : draft.models.length > 2 ? tr('{n} respaldos', { n: draft.models.length - 1 }) : null,
  ].filter(Boolean).join(' · ');

  const fields = (
    <>
      <div className="bot-basics">
        <label className="bot-field">
          <span className="bot-label">{tr('Nombre')}</span>
          <input
            ref={nameRef}
            className="input"
            data-autofocus
            maxLength={40}
            required
            placeholder={tr('Lía, Nilo, Tobi…')}
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <label className="bot-field">
          <span className="bot-label">{tr('Especialidad')}</span>
          <input
            className="input"
            maxLength={80}
            placeholder={tr('Investigación, documentación…')}
            value={draft.role}
            onChange={(e) => set({ role: e.target.value })}
          />
        </label>
      </div>

      <div className="bot-field">
        <span className="bot-label">{tr('Modelo')}</span>
        {draft.models[0] ? (
          <ModelField label={tr('Modelo')} list={list} value={draft.models[0]} taken={draft.models} onChange={(m) => setModel(0, m)} />
        ) : (
          <p className="bot-hint" role="status">
            {list.loading ? tr('Consultando los modelos…') : tr('No hay modelos disponibles. Revisa Claude Code, Codex o Google en Ajustes.')}
          </p>
        )}
      </div>

      <Advanced note={extras} defaultOpen={initialTab === 'security'}>
        <PermissionField id={`perm${id}`} level={draft.permissionLevel} agents={agents} onChange={(permissionLevel) => set({ permissionLevel })} />

        {!bot && (
          <label className="bot-field">
            <span className="bot-label">{tr('Personalidad e instrucciones')}</span>
            <textarea className="input bot-textarea" rows={3} maxLength={8000} value={draft.instructions}
              placeholder={tr('Opcional: también podéis definirlo hablando.')}
              onChange={(e) => set({ instructions: e.target.value })} />
          </label>
        )}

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
            <p className="bot-hint">{tr('Ya tiene la suya. Añade otras solo si las necesita.')}</p>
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
            <p className="bot-hint">{tr('Para seguir si el principal falla o se queda sin cuota.')}</p>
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

        <QuotaStopField limits={draft.limits} onChange={(limits) => set({ limits })} />
      </Advanced>
    </>
  );

  if (!bot) {
    return (
      <section className="bot-create-canvas surface-panel" aria-label={tr('Nuevo bot')}>
        <form
          className="bot-create-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <header className="bot-create-head">
            {onBack && (
              <button type="button" className="btn-icon bt-back" aria-label={tr('Volver a bots')} onClick={onBack}>
                <ChevronLeft size={17} aria-hidden />
              </button>
            )}
            <h1>{tr('Nuevo bot')}</h1>
          </header>
          <div className="bot-create-body">
            <div className="bot-create-grid">
              <BuddyPicker value={draft.avatar} size={136} onChange={(avatar) => set({ avatar })} />
              <div className="bot-create-fields">{fields}</div>
            </div>
          </div>
          <footer className="bot-create-foot">
            <button type="button" className="btn" onClick={onClose}>{tr('Cancelar')}</button>
            <button type="submit" className="btn btn-primary" disabled={!ready}>{tr('Crear bot')}</button>
          </footer>
        </form>
      </section>
    );
  }

  return (
    <BotDialog
      title={tr('Editar a {name}', { name: bot.name })}
      width={580}
      onClose={onClose}
      onSubmit={() => void save()}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>{tr('Cancelar')}</button>
        <button type="submit" className="btn btn-primary" disabled={!ready}>{tr('Guardar cambios')}</button>
      </>}
    >
      <BuddyPicker value={draft.avatar} onChange={(avatar) => set({ avatar })} />
      {fields}
    </BotDialog>
  );
}
