import { ChevronRight, Dices, FolderPlus, Plus, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { botsApi, type Bot, type BotInput, type FallbackMode } from '../../lib/bots/api';
import { BUDDY_COLORS, BUDDY_DETAILS, BUDDY_SHAPES, randomAvatar, type Avatar, type BuddyColor, type BuddyDetail, type BuddyShape } from '../../lib/bots/buddy';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { segmentedTarget, Segmented } from '../ui/Controls';
import { BotDialog } from './BotDialog';
import { Buddy } from './Buddy';
import { firstModel, inputOf, LimitFields, ModelField, PermissionField, useBotModels } from './fields';

const SHAPE_NAME: Record<BuddyShape, () => string> = {
  circle: () => tr('Círculo'), capsule: () => tr('Cápsula'), arch: () => tr('Arco'), pebble: () => tr('Guijarro'),
  egg: () => tr('Huevo'), clover: () => tr('Trébol'), triangle: () => tr('Triángulo'), wave: () => tr('Onda'),
};
const COLOR_NAME: Record<BuddyColor, () => string> = {
  bone: () => tr('Hueso'), slate: () => tr('Pizarra'), pink: () => tr('Rosa'), coral: () => tr('Coral'), mustard: () => tr('Mostaza'),
  olive: () => tr('Oliva'), jade: () => tr('Jade'), lagoon: () => tr('Laguna'), indigo: () => tr('Índigo'), plum: () => tr('Ciruela'),
};
const DETAIL_NAME: Record<BuddyDetail, () => string> = {
  none: () => tr('Sin detalle'), antenna: () => tr('Antena'), ears: () => tr('Orejas'), tuft: () => tr('Mechón'),
  freckles: () => tr('Pecas'), cheeks: () => tr('Mejillas'),
};

const blank = (): BotInput => ({
  name: '', role: '', instructions: '', avatar: randomAvatar(), permissionLevel: 'workspace', models: [], folders: [],
  limits: { maxTurnsPerTask: 6, maxTurnsPerDay: 40, maxTaskMinutes: 30, quotaStopPercent: 85 }, fallbackMode: 'ask',
});

/** Crear o editar un bot, en un solo paso. Lo avanzado va plegado con valores que ya funcionan. */
export function BotCreator({ bot, onClose }: { bot?: Bot; onClose: () => void }) {
  useTr();
  const id = useId();
  const list = useBotModels();
  const act = useBots((s) => s.act);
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
      if (bot) return botsApi.update(bot.id, draft);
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
    <BotDialog title={bot ? tr('Perfil de {name}', { name: bot.name }) : tr('Nuevo bot')} onClose={onClose} onSubmit={() => void save()}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>{tr('Cancelar')}</button>
        <button type="submit" className="btn btn-primary" disabled={!ready}>{bot ? tr('Guardar') : tr('Crear bot')}</button>
      </>}>
      <div className="bot-look">
        <div className="bot-look-stage" style={{ '--bot': BUDDY_COLORS[draft.avatar.color] } as React.CSSProperties}>
          <Buddy avatar={draft.avatar} size={112} mood="working" />
          <button type="button" className="btn" onClick={() => set({ avatar: randomAvatar(draft.avatar) })}><Dices size={14} aria-hidden /> {tr('Sorpréndeme')}</button>
        </div>
        <div className="bot-look-rows">
          <Swatches label={tr('Forma')} value={draft.avatar.shape} options={BUDDY_SHAPES} name={(v) => SHAPE_NAME[v]()}
            onChange={(shape) => set({ avatar: { ...draft.avatar, shape } })}
            render={(shape) => <Buddy avatar={{ ...draft.avatar, shape, detail: 'none' }} size={28} />} />
          <Swatches label={tr('Color')} value={draft.avatar.color} options={Object.keys(BUDDY_COLORS) as BuddyColor[]} name={(v) => COLOR_NAME[v]()}
            onChange={(color) => set({ avatar: { ...draft.avatar, color } })}
            render={(color) => <span className="bot-dot" style={{ background: BUDDY_COLORS[color] }} />} />
          <Swatches label={tr('Detalle')} value={draft.avatar.detail} options={BUDDY_DETAILS} name={(v) => DETAIL_NAME[v]()}
            onChange={(detail) => set({ avatar: { ...draft.avatar, detail } as Avatar })}
            render={(detail) => <Buddy avatar={{ ...draft.avatar, detail }} size={28} />} />
        </div>
      </div>

      <div className="bot-pair">
        <label className="bot-field"><span className="bot-label">{tr('Nombre')}</span>
          <input className="input" data-autofocus maxLength={40} required value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className="bot-field"><span className="bot-label">{tr('Especialidad')}</span>
          <input className="input" maxLength={80} placeholder={tr('Investigación, documentación…')} value={draft.role} onChange={(e) => set({ role: e.target.value })} /></label>
      </div>
      <label className="bot-field"><span className="bot-label">{tr('¿De qué se encarga?')}</span>
        <textarea className="input bot-textarea" maxLength={8000} rows={4} placeholder={tr('Qué debe hacer, cómo te gusta recibirlo y qué debe evitar.')}
          value={draft.instructions} onChange={(e) => set({ instructions: e.target.value })} /></label>

      <div className="bot-field"><span className="bot-label">{tr('Modelo')}</span>
        {draft.models[0] ? <ModelField label={tr('Modelo')} list={list} value={draft.models[0]} taken={draft.models} onChange={(m) => setModel(0, m)} />
          : <p className="bot-hint" role="status">{list.loading ? tr('Consultando los modelos…') : tr('No hay modelos disponibles. Revisa Claude Code y Codex en Ajustes.')}</p>}
      </div>

      <PermissionField id={`perm${id}`} level={draft.permissionLevel} agents={agents} onChange={(permissionLevel) => set({ permissionLevel })} />

      <details className="bot-advanced">
        <summary><ChevronRight size={14} aria-hidden /> {tr('Carpetas, respaldo y límites')}</summary>
        <div className="bot-field"><span className="bot-label">{tr('Carpetas')}</span>
          <p className="bot-hint">{tr('Tiene su propia carpeta de trabajo. Añade otras solo si las necesita.')}</p>
          {draft.folders.map((folder, i) => (
            <div key={folder.path} className="bot-folder">
              <span className="bot-folder-path">{folder.path}</span>
              <Segmented id={`folder${id}${i}`} label={tr('Acceso a {path}', { path: folder.path })} value={folder.access}
                options={[{ value: 'read', label: tr('Leer') }, { value: 'write', label: tr('Leer y escribir') }]}
                onChange={(access) => set({ folders: draft.folders.with(i, { ...folder, access }) })} />
              <button type="button" className="btn-icon" aria-label={tr('Quitar {path}', { path: folder.path })} onClick={() => set({ folders: draft.folders.filter((f) => f !== folder) })}><X size={14} aria-hidden /></button>
            </div>
          ))}
          {draft.folders.length < 8 && <button type="button" className="btn" onClick={addFolder}><FolderPlus size={14} aria-hidden /> {tr('Añadir carpeta')}</button>}
        </div>

        <div className="bot-field"><span className="bot-label">{tr('Modelos de respaldo')}</span>
          <p className="bot-hint">{tr('Si el principal se queda sin cuota o falla, sigue con el siguiente.')}</p>
          {draft.models.slice(1).map((model, i) => (
            <div key={i} className="bot-folder">
              <ModelField label={tr('Respaldo {n}', { n: i + 1 })} list={list} value={model} taken={draft.models} onChange={(m) => setModel(i + 1, m)} />
              <button type="button" className="btn-icon" aria-label={tr('Quitar respaldo {n}', { n: i + 1 })} onClick={() => setModel(i + 1, null)}><X size={14} aria-hidden /></button>
            </div>
          ))}
          {spare && <button type="button" className="btn" onClick={() => set({ models: [...draft.models, spare] })}><Plus size={14} aria-hidden /> {tr('Añadir respaldo')}</button>}
          {draft.models.length > 1 && <Segmented<FallbackMode> id={`fallback${id}`} label={tr('Cuándo usar el respaldo')} className="bot-segmented" value={draft.fallbackMode}
            options={[{ value: 'ask', label: tr('Preguntar antes') }, { value: 'auto', label: tr('Cambiar solo') }, { value: 'off', label: tr('No usarlo') }]}
            onChange={(fallbackMode) => set({ fallbackMode })} />}
        </div>

        <div className="bot-field"><span className="bot-label">{tr('Límites')}</span>
          <LimitFields limits={draft.limits} onChange={(limits) => set({ limits })} /></div>
      </details>
    </BotDialog>
  );
}

/** Fila de muestras con el patrón de grupo de radio: un punto de entrada y flechas para elegir. */
function Swatches<T extends string>({ label, value, options, name, render, onChange }: {
  label: string; value: T; options: readonly T[]; name: (v: T) => string; render: (v: T) => React.ReactNode; onChange: (v: T) => void;
}) {
  return (
    <div className="bot-swatches" role="radiogroup" aria-label={label}>
      {options.map((option, i) => (
        <button key={option} type="button" role="radio" aria-checked={option === value} aria-label={name(option)} tabIndex={option === value ? 0 : -1}
          onClick={() => onChange(option)}
          onKeyDown={(event) => {
            const next = segmentedTarget(event.key, i, options.length);
            if (next < 0) return;
            event.preventDefault();
            (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
            onChange(options[next]);
          }}>{render(option)}</button>
      ))}
    </div>
  );
}
