import { ArrowDown, ArrowUp, ArrowUpRight, Check, FileText, FolderPlus, List, Pencil, Plus, Trash2, Users, Workflow, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type CSSProperties } from 'react';
import {
  botsApi,
  type Bot,
  type BotFolder,
  type BotRoom,
  type BotRoomThread,
  type BotRoomWorkflowStep,
  type RoomMode,
  type RoomWorkflowVisibility,
} from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { isPreviewableArtifact } from '../../lib/bots/present';
import { fmtTime } from '../../lib/format';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { Segmented, Select } from '../ui/Controls';
import { confirmDialog } from '../ui/Dialog';
import { AvatarStack } from './BotRoomThread';
import { Buddy } from './Buddy';

type RoomInspectorTab = 'members' | 'workflow' | 'activity' | 'files';

const VISIBILITY_OPTIONS: { value: RoomWorkflowVisibility; label: () => string }[] = [
  { value: 'original_only', label: () => tr('Solo tu encargo original') },
  { value: 'previous_step', label: () => tr('Tu encargo + paso anterior') },
  { value: 'selected_steps', label: () => tr('Tu encargo + pasos seleccionados') },
  { value: 'all_so_far', label: () => tr('Todo el turno acumulado hasta aquí') },
];

function makeStepId(): string {
  return `step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function BotRoomInspector({
  room,
  roomThread,
  allBots,
  onJumpToBot,
  onOpenArtifact,
  onDeleted,
  onClose,
}: {
  room: BotRoom;
  roomThread: BotRoomThread | null;
  allBots: readonly Bot[];
  onJumpToBot: (botId: string) => void;
  onOpenArtifact: (botId: string, path: string) => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  useTr();
  const uid = useId();
  const act = useBots((s) => s.act);
  const [tab, setTab] = useState<RoomInspectorTab>('members');
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(room.name);
  const [descDraft, setDescDraft] = useState(room.description ?? '');
  const [foldersDraft, setFoldersDraft] = useState<BotFolder[]>(room.folders ?? []);
  const [modeDraft, setModeDraft] = useState<RoomMode>(room.mode === 'workflow' ? 'workflow' : 'free');
  const [stepsDraft, setStepsDraft] = useState<BotRoomWorkflowStep[]>(room.workflow ?? []);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNameDraft(room.name);
    setDescDraft(room.description ?? '');
    setFoldersDraft(room.folders ?? []);
    setModeDraft(room.mode === 'workflow' ? 'workflow' : 'free');
    setStepsDraft(room.workflow ?? []);
  }, [room.id, room.updatedAt]);

  const botById = useMemo(() => new Map(allBots.map((b) => [b.id, b])), [allBots]);
  const members = useMemo(
    () => room.memberIds.map((id) => botById.get(id)).filter((b): b is Bot => !!b),
    [room.memberIds, botById],
  );
  const available = useMemo(
    () => allBots.filter((b) => !room.memberIds.includes(b.id)),
    [allBots, room.memberIds],
  );
  const sharedFiles = useMemo(() => {
    const out: Array<{ key: string; botId: string; botName: string; path: string; createdAt: number }> = [];
    const seen = new Set<string>();
    for (const msg of roomThread?.messages ?? []) {
      for (const art of msg.artifacts) {
        const key = `${art.botId}:${art.path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          key,
          botId: art.botId,
          botName: botById.get(art.botId)?.name ?? tr('Bot'),
          path: art.path,
          createdAt: msg.createdAt,
        });
      }
    }
    return out.reverse();
  }, [roomThread, botById]);

  const saveConfig = async (overrides?: {
    name?: string;
    memberIds?: string[];
    description?: string;
    folders?: BotFolder[];
    mode?: RoomMode;
    workflow?: BotRoomWorkflowStep[];
  }) => {
    if (busy) return;
    const nextMembers = overrides?.memberIds ?? room.memberIds;
    const memberSet = new Set(nextMembers);
    const nextSteps = (overrides?.workflow ?? stepsDraft).filter((s) => memberSet.has(s.botId));
    setBusy(true);
    await act(async () => {
      await botsApi.updateRoomConfig(room.id, {
        name: (overrides?.name ?? room.name).trim() || room.name,
        memberIds: nextMembers,
        description: overrides?.description ?? descDraft,
        folders: overrides?.folders ?? foldersDraft,
        mode: overrides?.mode ?? modeDraft,
        workflow: nextSteps,
      });
      await useBots.getState().load();
      await useBots.getState().loadRoomThread();
    });
    setBusy(false);
  };

  const saveName = async () => {
    const clean = nameDraft.trim();
    if (!clean || clean === room.name) {
      setRenaming(false);
      setNameDraft(room.name);
      return;
    }
    await saveConfig({ name: clean });
    setRenaming(false);
  };

  const addSharedFolder = () => void act(async () => {
    const path = await botsApi.pickFolder(tr('Elige una carpeta compartida para la sala'));
    if (!path) return;
    if (foldersDraft.some((f) => f.path === path)) return;
    const next = [...foldersDraft, { path, access: 'read' as const }];
    setFoldersDraft(next);
    await saveConfig({ folders: next });
  });

  const addStep = () => {
    if (!members.length || stepsDraft.length >= 10) return;
    const nextBot = members[stepsDraft.length % members.length];
    const nextVis: RoomWorkflowVisibility = stepsDraft.length === 0 ? 'original_only' : 'previous_step';
    setStepsDraft((prev) => [
      ...prev,
      { id: makeStepId(), botId: nextBot.id, visibility: nextVis, selectedStepIds: [], note: '' },
    ]);
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= stepsDraft.length) return;
    setStepsDraft((prev) => {
      const next = prev.slice();
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      // Limpia referencias a pasos que ya no sean anteriores tras reordenar.
      const seen = new Set<string>();
      return next.map((step) => {
        const cleaned = step.selectedStepIds.filter((id) => seen.has(id));
        seen.add(step.id);
        return { ...step, selectedStepIds: cleaned };
      });
    });
  };

  const updateStep = (index: number, patch: Partial<BotRoomWorkflowStep>) => {
    setStepsDraft((prev) => prev.with(index, { ...prev[index], ...patch }));
  };

  const removeStep = (index: number) => {
    setStepsDraft((prev) => {
      const removedId = prev[index]?.id;
      return prev
        .filter((_, i) => i !== index)
        .map((s) => ({ ...s, selectedStepIds: s.selectedStepIds.filter((id) => id !== removedId) }));
    });
  };

  const contextDirty = descDraft !== (room.description ?? '');
  const workflowDirty = modeDraft !== (room.mode === 'workflow' ? 'workflow' : 'free')
    || JSON.stringify(stepsDraft) !== JSON.stringify(room.workflow ?? []);

  const removeRoom = async () => {
    const ok = await confirmDialog({
      title: tr('¿Eliminar la sala «{name}»?', { name: room.name }),
      body: tr('Se borra el historial de esta sala. Los bots y sus conversaciones individuales se conservan intactos.'),
      confirmLabel: tr('Eliminar sala'),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    const done = await act(async () => {
      await botsApi.deleteRoom(room.id);
      await useBots.getState().load();
    });
    setBusy(false);
    if (done) onDeleted();
  };

  return (
    <aside className="bi surface-panel" aria-label={tr('Ficha de la sala {name}', { name: room.name })}>
      <header className="bi-head">
        <button type="button" className="btn-icon bi-close" aria-label={tr('Cerrar ficha')} onClick={onClose}>
          <X size={15} aria-hidden />
        </button>

        <div className="room-inspector-stack">
          <AvatarStack bots={members} size={42} max={5} />
        </div>

        {renaming ? (
          <form
            className="room-rename-form"
            onSubmit={(event) => { event.preventDefault(); void saveName(); }}
          >
            <input
              className="input"
              maxLength={60}
              aria-label={tr('Nombre de la sala')}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
            />
            <button type="submit" className="btn-icon" disabled={busy} aria-label={tr('Guardar')}>
              <Check size={13} aria-hidden />
            </button>
          </form>
        ) : (
          <div className="room-inspector-title">
            <h2 className="bi-name">{room.name}</h2>
            <button
              type="button"
              className="btn-icon"
              aria-label={tr('Renombrar sala')}
              onClick={() => { setNameDraft(room.name); setRenaming(true); }}
            >
              <Pencil size={12} aria-hidden />
            </button>
          </div>
        )}
        <span className="bi-status" data-tone="online">
          {room.mode === 'workflow' && (room.workflow?.length ?? 0) > 0
            ? tr('Flujo de {n} pasos', { n: room.workflow!.length })
            : tr('{n} bots en la sala', { n: members.length })}
        </span>

        <div className="bi-seg" role="tablist" aria-label={tr('Secciones de la sala')}>
          {([
            { value: 'members' as const, label: tr('Miembros'), icon: <Users size={15} aria-hidden /> },
            { value: 'workflow' as const, label: tr('Flujo por pasos'), icon: <Workflow size={15} aria-hidden /> },
            { value: 'activity' as const, label: tr('Actividad'), icon: <List size={15} aria-hidden /> },
            { value: 'files' as const, label: tr('Archivos'), icon: <FileText size={15} aria-hidden /> },
          ]).map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={tab === opt.value}
              aria-label={opt.label}
              data-active={tab === opt.value || undefined}
              className="bi-seg-btn"
              onClick={() => setTab(opt.value)}
            >
              <span className="bi-seg-ico">{opt.icon}</span>
            </button>
          ))}
        </div>
      </header>

      <div className="bi-body">
        {tab === 'members' && (
          <div className="bi-stack">
            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Contexto del departamento')}</span>
              </div>
              <textarea
                className="input bot-textarea room-desc-input"
                maxLength={2000}
                rows={3}
                aria-label={tr('Objetivo y contexto del departamento')}
                placeholder={tr('Describe el objetivo de esta sala, criterios o convenciones compartidas…')}
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
              />
              {contextDirty && (
                <div className="room-card-actions">
                  <button type="button" className="btn btn-primary bot-compact-btn" disabled={busy} onClick={() => void saveConfig({ description: descDraft })}>
                    {tr('Guardar contexto')}
                  </button>
                </div>
              )}
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Carpetas compartidas')}</span>
                {foldersDraft.length < 8 && (
                  <button type="button" className="btn bot-compact-btn" disabled={busy} onClick={addSharedFolder}>
                    <FolderPlus size={12} aria-hidden /> {tr('Añadir')}
                  </button>
                )}
              </div>
              {foldersDraft.length === 0 ? (
                <p className="bot-hint">{tr('Se inyectan a todos los bots de la sala respetando sus permisos y la guarda de seguridad.')}</p>
              ) : (
                <div className="room-folder-list">
                  {foldersDraft.map((folder, i) => (
                    <div key={folder.path} className="bot-folder room-folder-row">
                      <span className="bot-folder-path">{folder.path}</span>
                      <Segmented
                        id={`rfolder-${uid}-${i}`}
                        label={tr('Acceso a {path}', { path: folder.path })}
                        value={folder.access}
                        options={[{ value: 'read', label: tr('Leer') }, { value: 'write', label: tr('Escribir') }]}
                        onChange={(access) => {
                          const next = foldersDraft.with(i, { ...folder, access });
                          setFoldersDraft(next);
                          void saveConfig({ folders: next });
                        }}
                      />
                      <button
                        type="button"
                        className="btn-icon"
                        disabled={busy}
                        aria-label={tr('Quitar {path}', { path: folder.path })}
                        onClick={() => {
                          const next = foldersDraft.filter((f) => f !== folder);
                          setFoldersDraft(next);
                          void saveConfig({ folders: next });
                        }}
                      >
                        <X size={13} aria-hidden />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Miembros ({n}/5)', { n: members.length })}</span>
              </div>
              <ul className="room-member-list">
                {members.map((bot) => (
                  <li key={bot.id} className="room-member-row" style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}>
                    <button
                      type="button"
                      className="room-member-jump"
                      onClick={() => onJumpToBot(bot.id)}
                    >
                      <span className="room-member-avatar">
                        <Buddy avatar={bot.avatar} variant="avatar" size={26} mood="idle" still />
                      </span>
                      <span className="room-member-copy">
                        <strong>{bot.name}</strong>
                        <small>{bot.role || tr('Bot')}</small>
                      </span>
                      <ArrowUpRight size={12} aria-hidden />
                    </button>
                    {members.length > 2 && (
                      <button
                        type="button"
                        className="btn-icon"
                        disabled={busy}
                        aria-label={tr('Quitar a {name} de la sala', { name: bot.name })}
                        onClick={() => void saveConfig({ memberIds: room.memberIds.filter((id) => id !== bot.id) })}
                      >
                        <X size={12} aria-hidden />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            {available.length > 0 && members.length < 5 && (
              <section className="bi-card">
                <div className="bi-card-head">
                  <span className="bi-card-kicker">{tr('Añadir bot')}</span>
                </div>
                <ul className="room-member-list">
                  {available.map((bot) => (
                    <li key={bot.id} className="room-member-row" style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}>
                      <span className="room-member-avatar">
                        <Buddy avatar={bot.avatar} variant="avatar" size={24} mood="idle" still />
                      </span>
                      <span className="room-member-copy">
                        <strong>{bot.name}</strong>
                        <small>{bot.role || tr('Bot')}</small>
                      </span>
                      <button
                        type="button"
                        className="btn-icon"
                        disabled={busy}
                        aria-label={tr('Añadir a {name} a la sala', { name: bot.name })}
                        onClick={() => void saveConfig({ memberIds: [...room.memberIds, bot.id] })}
                      >
                        <Plus size={13} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <button type="button" className="btn btn-danger bi-adjust-btn" disabled={busy} onClick={() => void removeRoom()}>
              <Trash2 size={13} aria-hidden /> {tr('Eliminar sala')}
            </button>
          </div>
        )}

        {tab === 'workflow' && (
          <div className="bi-stack">
            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Modo de trabajo')}</span>
              </div>
              <Segmented<RoomMode>
                id={`rmode-${uid}`}
                label={tr('Modo de trabajo')}
                className="bot-segmented"
                value={modeDraft}
                onChange={setModeDraft}
                options={[
                  { value: 'free', label: tr('Modo libre') },
                  { value: 'workflow', label: tr('Flujo por pasos') },
                ]}
              />
              <p className="bot-hint">
                {modeDraft === 'workflow'
                  ? tr('Cada mensaje ejecuta la cadena de pasos en orden con control de visibilidad anti-sesgo.')
                  : tr('Responden los bots que menciones con @bot o @todos. Puedes definir pasos y lanzarlos manualmente.')}
              </p>
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Pasos del flujo ({n}/10)', { n: stepsDraft.length })}</span>
                {stepsDraft.length < 10 && (
                  <button type="button" className="btn bot-compact-btn" onClick={addStep}>
                    <Plus size={12} aria-hidden /> {tr('Añadir paso')}
                  </button>
                )}
              </div>

              {stepsDraft.length === 0 ? (
                <p className="bot-hint">{tr('Añade pasos ordenados y decide qué contexto puede ver cada bot para evitar sesgos.')}</p>
              ) : (
                <ol className="room-wf-editor-list">
                  {stepsDraft.map((step, idx) => {
                    const earlier = stepsDraft.slice(0, idx);
                    return (
                      <li key={step.id} className="room-wf-editor-step">
                        <div className="room-wf-editor-top">
                          <span className="room-wf-badge">{tr('Paso {n}', { n: idx + 1 })}</span>
                          <div className="room-wf-editor-ctrls">
                            <button
                              type="button"
                              className="btn-icon"
                              disabled={idx === 0}
                              aria-label={tr('Subir paso {n}', { n: idx + 1 })}
                              onClick={() => moveStep(idx, -1)}
                            >
                              <ArrowUp size={12} aria-hidden />
                            </button>
                            <button
                              type="button"
                              className="btn-icon"
                              disabled={idx === stepsDraft.length - 1}
                              aria-label={tr('Bajar paso {n}', { n: idx + 1 })}
                              onClick={() => moveStep(idx, 1)}
                            >
                              <ArrowDown size={12} aria-hidden />
                            </button>
                            <button
                              type="button"
                              className="btn-icon"
                              aria-label={tr('Quitar paso {n}', { n: idx + 1 })}
                              onClick={() => removeStep(idx)}
                            >
                              <X size={12} aria-hidden />
                            </button>
                          </div>
                        </div>

                        <Select
                          label={tr('Bot del paso {n}', { n: idx + 1 })}
                          align="start"
                          value={step.botId}
                          onChange={(botId) => updateStep(idx, { botId })}
                          options={members.map((m) => ({ value: m.id, label: m.name }))}
                        />

                        <Select
                          label={tr('Visibilidad del paso {n}', { n: idx + 1 })}
                          align="start"
                          value={step.visibility}
                          onChange={(vis) => updateStep(idx, {
                            visibility: vis as RoomWorkflowVisibility,
                            selectedStepIds: vis === 'selected_steps' ? step.selectedStepIds : [],
                          })}
                          options={VISIBILITY_OPTIONS.map((o) => ({ value: o.value, label: o.label() }))}
                        />

                        {step.visibility === 'selected_steps' && earlier.length > 0 && (
                          <div className="room-wf-pick-steps">
                            {earlier.map((prevStep, pIdx) => {
                              const prevName = botById.get(prevStep.botId)?.name ?? tr('Bot');
                              const checked = step.selectedStepIds.includes(prevStep.id);
                              return (
                                <label key={prevStep.id} className="bot-check room-wf-check">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      const nextIds = e.target.checked
                                        ? [...step.selectedStepIds, prevStep.id]
                                        : step.selectedStepIds.filter((id) => id !== prevStep.id);
                                      updateStep(idx, { selectedStepIds: nextIds });
                                    }}
                                  />
                                  <span>{tr('Paso {n} · {name}', { n: pIdx + 1, name: prevName })}</span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}

              {workflowDirty && (
                <div className="room-card-actions">
                  <button
                    type="button"
                    className="btn btn-primary bot-compact-btn"
                    disabled={busy}
                    onClick={() => void saveConfig({ mode: modeDraft, workflow: stepsDraft })}
                  >
                    {tr('Guardar flujo')}
                  </button>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'activity' && (
          <div className="bi-stack">
            {(roomThread?.delegations.length ?? 0) === 0 ? (
              <div className="bi-empty-state">
                <span className="bi-empty-ico" aria-hidden><List size={18} /></span>
                <p>{tr('Sin relevos todavía.')}</p>
                <small>{tr('Aquí aparecerán las delegaciones entre bots de esta sala.')}</small>
              </div>
            ) : (
              <ul className="bi-act-list">
                {(roomThread?.delegations ?? []).slice().reverse().map((del) => {
                  const fromName = botById.get(del.fromBotId)?.name ?? tr('Bot');
                  const toName = botById.get(del.toBotId)?.name ?? tr('Bot');
                  return (
                    <li key={del.id} className="bi-act-row" data-state={del.status}>
                      <div className="bi-act-content">
                        <div className="bi-act-top">
                          <strong className="bi-act-title">{fromName} → {toName}</strong>
                          <time className="bi-act-time">{fmtTime(del.createdAt)}</time>
                        </div>
                        <p className="bi-act-desc">{del.resultSummary || del.brief}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {tab === 'files' && (
          <div className="bi-stack">
            {!sharedFiles.length ? (
              <div className="bi-empty-state">
                <span className="bi-empty-ico" aria-hidden><FileText size={18} /></span>
                <p>{tr('Sin archivos en la sala.')}</p>
                <small>{tr('Los entregables que generen los bots en esta sala aparecerán aquí.')}</small>
              </div>
            ) : (
              <ul className="bi-act-list">
                {sharedFiles.map((file) => {
                  const name = file.path.split('/').pop() ?? file.path;
                  return (
                    <li key={file.key}>
                      <button
                        type="button"
                        className="bi-act-row room-file-row"
                        onClick={() => (isPreviewableArtifact(file.path)
                          ? onOpenArtifact(file.botId, file.path)
                          : void act(() => botsApi.reveal(file.botId, file.path)))}
                      >
                        <span className="bi-act-ico" aria-hidden><FileText size={13} /></span>
                        <span className="bi-act-content">
                          <span className="bi-act-top">
                            <strong className="bi-act-title">{name}</strong>
                            <time className="bi-act-time">{fmtTime(file.createdAt)}</time>
                          </span>
                          <span className="bi-act-desc">{file.botName} · {file.path}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
