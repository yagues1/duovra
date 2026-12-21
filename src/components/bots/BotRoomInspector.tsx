import { Check, FileText, FolderPlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type CSSProperties } from 'react';
import {
  botsApi,
  DEFAULT_MAX_HANDOFFS,
  MAX_MAX_HANDOFFS,
  MIN_MAX_HANDOFFS,
  type Bot,
  type BotFolder,
  type BotRoom,
  type BotRoomConfigInput,
  type BotRoomThread,
  type RoomMode,
} from '../../lib/bots/api';
import { BUDDY_COLORS, leaderAvatar } from '../../lib/bots/buddy';
import { isPreviewableArtifact, leaderDisplayName, leaderMood, roomConfig } from '../../lib/bots/present';
import { fmtTime } from '../../lib/format';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { Segmented } from '../ui/Controls';
import { confirmDialog } from '../ui/Dialog';
import { AvatarStack } from './BotRoomThread';
import { Buddy } from './Buddy';
import { defaultModelFromSettings, ProviderModelField, useBotModels } from './fields';

type RoomInspectorTab = 'team' | 'files';

export function BotRoomInspector({
  room,
  roomThread,
  allBots,
  onAskLeader,
  onJumpToBot,
  onOpenArtifact,
  onDeleted,
  onClose,
}: {
  room: BotRoom;
  roomThread: BotRoomThread | null;
  allBots: readonly Bot[];
  /** Atajo discreto: vuelve al hilo con el cursor en el compositor para pedirle cambios al Líder. */
  onAskLeader?: () => void;
  onJumpToBot: (botId: string) => void;
  onOpenArtifact: (botId: string, path: string) => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  useTr();
  const uid = useId();
  const act = useBots((s) => s.act);
  const globalSettings = useBots((s) => s.globalSettings);
  const models = useBotModels();
  const [tab, setTab] = useState<RoomInspectorTab>('team');
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(room.name);
  const [descDraft, setDescDraft] = useState(room.description ?? '');
  const [dynamicsDraft, setDynamicsDraft] = useState(room.dynamics ?? '');
  const [maxHandoffsDraft, setMaxHandoffsDraft] = useState(room.maxHandoffs ?? DEFAULT_MAX_HANDOFFS);
  const [foldersDraft, setFoldersDraft] = useState<BotFolder[]>(room.folders ?? []);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNameDraft(room.name);
    setDescDraft(room.description ?? '');
    setDynamicsDraft(room.dynamics ?? '');
    setMaxHandoffsDraft(room.maxHandoffs ?? DEFAULT_MAX_HANDOFFS);
    setFoldersDraft(room.folders ?? []);
  }, [room.id, room.updatedAt]);

  const botById = useMemo(() => new Map(allBots.map((b) => [b.id, b])), [allBots]);
  const members = useMemo(
    () => room.memberIds.map((id) => botById.get(id)).filter((b): b is Bot => !!b),
    [room.memberIds, botById],
  );
  const supportSet = useMemo(() => new Set(room.supportIds ?? []), [room.supportIds]);
  const blindSet = useMemo(() => new Set(room.blindIds ?? []), [room.blindIds]);
  const principals = useMemo(() => members.filter((b) => !supportSet.has(b.id)), [members, supportSet]);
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

  const currentMode: RoomMode = room.mode === 'team' ? 'team' : 'free';
  const leaderLive = useBots((s) => (s.selectedRoom === room.id ? s.leaderLive : null));
  const leaderBuddy = useMemo(() => leaderAvatar(room), [room]);
  const leaderTitle = leaderDisplayName(room);
  const currentLeaderMood = useMemo(
    () => leaderMood({
      leaderLive,
      teamRun: roomThread?.teamRun,
      messages: roomThread?.messages ?? [],
      leaderMessages: roomThread?.leader?.messages ?? [],
    }),
    [leaderLive, roomThread],
  );
  const inheritedLeader = useMemo(() => defaultModelFromSettings(models, globalSettings), [models, globalSettings]);
  const leaderModel = room.leader ?? inheritedLeader;

  const saveConfig = async (overrides?: Partial<BotRoomConfigInput>) => {
    if (busy) return;
    const next = roomConfig(room, {
      name: overrides?.name ?? room.name,
      memberIds: overrides?.memberIds ?? room.memberIds,
      supportIds: overrides?.supportIds ?? room.supportIds ?? [],
      blindIds: overrides?.blindIds ?? room.blindIds ?? [],
      description: overrides?.description ?? descDraft,
      folders: overrides?.folders ?? foldersDraft,
      mode: overrides?.mode ?? currentMode,
      leader: overrides?.leader !== undefined ? overrides.leader : (room.leader ?? null),
      dynamics: overrides?.dynamics ?? dynamicsDraft,
      maxHandoffs: overrides?.maxHandoffs ?? maxHandoffsDraft,
    });
    setBusy(true);
    await act(async () => {
      await botsApi.updateRoomConfig(room.id, next);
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

  const contextDirty = descDraft !== (room.description ?? '');
  const dynamicsDirty = dynamicsDraft !== (room.dynamics ?? '')
    || maxHandoffsDraft !== (room.maxHandoffs ?? DEFAULT_MAX_HANDOFFS);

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
          <AvatarStack
            bots={members}
            leader={currentMode === 'team' ? { avatar: leaderBuddy, name: leaderTitle, mood: currentLeaderMood } : null}
            size={42}
            max={6}
          />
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
          {currentMode === 'team'
            ? tr('Modo equipo · {n} bots', { n: members.length })
            : tr('Modo libre · {n} bots', { n: members.length })}
        </span>

        {onAskLeader && currentMode === 'team' && (
          <button type="button" className="btn-link room-ask-leader" onClick={onAskLeader}>
            <Buddy avatar={leaderBuddy} variant="avatar" size={16} mood={currentLeaderMood} still /> {tr('Pedir cambios al Líder')}
          </button>
        )}

        <div className="bi-tabs" role="tablist" aria-label={tr('Secciones de la sala')}>
          {([
            { value: 'team' as const, label: tr('Equipo') },
            { value: 'files' as const, label: tr('Archivos') },
          ]).map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={tab === opt.value}
              data-active={tab === opt.value || undefined}
              className="bi-tab"
              onClick={() => setTab(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </header>

      <div className="bi-body">
        {tab === 'team' && (
          <div className="bi-stack">
            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Modo de sala')}</span>
              </div>
              <Segmented<RoomMode>
                id={`rmode-${uid}`}
                label={tr('Modo de sala')}
                className="bot-segmented"
                value={currentMode}
                onChange={(mode) => void saveConfig({ mode })}
                options={[
                  { value: 'team', label: tr('Equipo con Líder') },
                  { value: 'free', label: tr('Libre') },
                ]}
              />
              <p className="bot-hint">
                {currentMode === 'team'
                  ? tr('El Líder conversa contigo, reparte el trabajo entre los miembros y revisa cada resultado hasta entregarte el final.')
                  : tr('Chat normal con menciones @bot o @todos.')}
              </p>
            </section>

            {currentMode === 'team' && (
              <section className="bi-card">
                <div className="bi-card-head">
                  <span className="bi-card-kicker">{tr('Líder de la sala')}</span>
                  {room.leader && (
                    <button type="button" className="btn-link" disabled={busy} onClick={() => void saveConfig({ leader: null })}>
                      {tr('Usar el predeterminado')}
                    </button>
                  )}
                </div>
                {leaderModel ? (
                  <ProviderModelField
                    id={`rleader-${uid}`}
                    value={leaderModel}
                    list={models}
                    onChange={(leader) => void saveConfig({ leader })}
                  />
                ) : (
                  <p className="bot-hint">{tr('Configura un modelo en Ajustes de Bots')}</p>
                )}
                {!room.leader && leaderModel && <p className="bot-hint">{tr('Usa el modelo predeterminado de Ajustes → Bots.')}</p>}
              </section>
            )}

            {currentMode === 'team' && (
              <section className="bi-card">
                <div className="room-team-fields">
                  <div className="room-field-block">
                    <span className="room-field-label">{tr('Dinámica del equipo')}</span>
                    <textarea
                      className="input bot-textarea room-desc-input"
                      maxLength={2000}
                      rows={3}
                      aria-label={tr('Dinámica del equipo')}
                      placeholder={tr('Quién hace cada parte, quién revisa, cuándo se corrige y qué se entrega…')}
                      value={dynamicsDraft}
                      onChange={(e) => setDynamicsDraft(e.target.value)}
                    />
                  </div>

                  <div className="room-handoff-row">
                    <label htmlFor={`rhandoffs-${uid}`} className="room-field-label">
                      {tr('Límite de delegaciones')}
                    </label>
                    <input
                      id={`rhandoffs-${uid}`}
                      type="number"
                      className="input room-handoff-input"
                      min={MIN_MAX_HANDOFFS}
                      max={MAX_MAX_HANDOFFS}
                      value={maxHandoffsDraft}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (Number.isFinite(raw)) {
                          setMaxHandoffsDraft(Math.max(MIN_MAX_HANDOFFS, Math.min(MAX_MAX_HANDOFFS, Math.round(raw))));
                        }
                      }}
                    />
                  </div>

                  {dynamicsDirty && (
                    <div className="room-card-actions">
                      <button
                        type="button"
                        className="btn btn-primary bot-compact-btn"
                        disabled={busy}
                        onClick={() => void saveConfig({ dynamics: dynamicsDraft, maxHandoffs: maxHandoffsDraft })}
                      >
                        {tr('Guardar dinámica')}
                      </button>
                    </div>
                  )}
                </div>
              </section>
            )}

            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Miembros ({n}/5)', { n: members.length })}</span>
              </div>
              <ul className="room-member-list">
                {members.map((bot) => {
                  const isSupport = supportSet.has(bot.id);
                  const isBlind = blindSet.has(bot.id);
                  const lastPrincipal = !isSupport && principals.length <= 1;
                  return (
                    <li key={bot.id} className="room-member-row room-member-card" style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}>
                      <div className="room-member-top">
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
                        </button>
                        {members.length > 2 && (
                          <button
                            type="button"
                            className="btn-icon"
                            disabled={busy || lastPrincipal}
                            aria-label={tr('Quitar a {name} de la sala', { name: bot.name })}
                            onClick={() => void saveConfig({ memberIds: room.memberIds.filter((id) => id !== bot.id) })}
                          >
                            <X size={12} aria-hidden />
                          </button>
                        )}
                      </div>
                      <div className="room-member-controls">
                        <button
                          type="button"
                          className="room-role-btn"
                          data-role={isSupport ? 'support' : 'specialist'}
                          disabled={busy || lastPrincipal}
                          aria-label={tr('Papel de {name}', { name: bot.name })}
                          onClick={() => {
                            const nextSupport = isSupport
                              ? (room.supportIds ?? []).filter((id) => id !== bot.id)
                              : [...(room.supportIds ?? []), bot.id];
                            void saveConfig({ supportIds: nextSupport });
                          }}
                        >
                          {isSupport ? tr('Apoyo') : tr('Especialista')}
                        </button>
                        <button
                          type="button"
                          className="room-blind-btn"
                          data-active={isBlind || undefined}
                          aria-pressed={isBlind}
                          disabled={busy}
                          aria-label={tr('Sin sesgo para {name}', { name: bot.name })}
                          onClick={() => {
                            const nextBlind = isBlind
                              ? (room.blindIds ?? []).filter((id) => id !== bot.id)
                              : [...(room.blindIds ?? []), bot.id];
                            void saveConfig({ blindIds: nextBlind });
                          }}
                        >
                          {tr('Sin sesgo')}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="bot-hint">{tr('«Sin sesgo» aísla al bot para que evalúe solo con tu encargo y la petición concreta, sin ver opiniones previas.')}</p>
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

            <button type="button" className="btn btn-danger bi-adjust-btn" disabled={busy} onClick={() => void removeRoom()}>
              <Trash2 size={13} aria-hidden /> {tr('Eliminar sala')}
            </button>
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
