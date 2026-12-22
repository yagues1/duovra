import {
  Check,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  botsApi,
  DEFAULT_MAX_HANDOFFS,
  MAX_MAX_HANDOFFS,
  MIN_MAX_HANDOFFS,
  type Bot,
  type BotFolder,
  type BotRoom,
  type BotRoomConfigInput,
  type BotRoomFile,
  type BotRoomThread,
  type RoomMode,
} from '../../lib/bots/api';
import { BUDDY_COLORS, leaderAvatar, type Avatar } from '../../lib/bots/buddy';
import {
  isPreviewableArtifact,
  leaderDisplayName,
  leaderMood,
  roomConfig,
  roomInspectorStatus,
} from '../../lib/bots/present';
import { fmtTime } from '../../lib/format';
import { errorText } from '../../lib/ipc';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { Segmented } from '../ui/Controls';
import { confirmDialog } from '../ui/Dialog';
import { LoadError } from '../ui/LoadState';
import { IconSegmented } from './BotInspector';
import { AvatarStack } from './BotRoomThread';
import { Buddy } from './Buddy';
import { BuddyLookRows } from './BuddyPicker';
import { defaultModelFromSettings, ProviderModelField, useBotModels } from './fields';

export type RoomInspectorTab = 'team' | 'settings' | 'files';
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';
type TextFieldKey = 'name' | 'leaderName' | 'description' | 'dynamics' | 'maxHandoffs';

export interface SyncedDraftState {
  roomId: string;
  confirmed: string;
  draft: string;
  dirty: boolean;
}

export function initDraftState(roomId: string, serverValue: string): SyncedDraftState {
  return { roomId, confirmed: serverValue, draft: serverValue, dirty: false };
}

/**
 * Reconcilia el borrador local ante cambios de `roomId` o del valor persistido en servidor.
 * Un cambio externo de `room.updatedAt` (con el mismo `serverValue`) deja el borrador intacto;
 * si `serverValue` cambia mientras el usuario tiene cambios sin guardar (`dirty`), conserva el borrador.
 */
export function reconcileDraftState(
  prev: SyncedDraftState,
  roomId: string,
  serverValue: string,
): SyncedDraftState {
  if (prev.roomId !== roomId) {
    return initDraftState(roomId, serverValue);
  }
  if (serverValue === prev.confirmed) {
    return prev;
  }
  return prev.dirty
    ? { ...prev, confirmed: serverValue }
    : { roomId, confirmed: serverValue, draft: serverValue, dirty: false };
}

export function editDraftState(prev: SyncedDraftState, nextDraft: string): SyncedDraftState {
  return { ...prev, draft: nextDraft, dirty: nextDraft !== prev.confirmed };
}

export function commitDraftState(prev: SyncedDraftState, savedValue: string): SyncedDraftState {
  return { roomId: prev.roomId, confirmed: savedValue, draft: savedValue, dirty: false };
}

/**
 * Sincroniza un borrador de texto únicamente al cambiar de sala (`roomId`) o cuando el valor
 * persistido en servidor cambia respecto al último valor confirmado y no hay cambios locales sin guardar.
 * Nunca se reinicia por cambios ajenos como `room.updatedAt`.
 */
function useSyncedDraft(roomId: string, serverValue: string) {
  const [state, setState] = useState<SyncedDraftState>(() => initDraftState(roomId, serverValue));
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    setState((prev) => reconcileDraftState(prev, roomId, serverValue));
  }, [roomId, serverValue]);

  const setDraft = useCallback((next: string) => {
    setState((prev) => editDraftState(prev, next));
  }, []);

  const markSaved = useCallback((savedValue: string) => {
    setState((prev) => commitDraftState(prev, savedValue));
  }, []);

  const reset = useCallback(() => {
    setState((prev) => commitDraftState(prev, prev.confirmed));
  }, []);

  return {
    draft: state.draft,
    dirty: state.dirty,
    setDraft,
    markSaved,
    reset,
    confirmed: () => stateRef.current.confirmed,
  };
}

function fileIcon(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'csv' || ext === 'tsv') return <FileSpreadsheet size={13} aria-hidden />;
  if (['json', 'jsonl', 'html', 'htm', 'ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'css', 'sql', 'yaml', 'yml', 'toml'].includes(ext)) {
    return <FileCode2 size={13} aria-hidden />;
  }
  return <FileText size={13} aria-hidden />;
}

function clipPrompt(raw?: string | null): string | null {
  if (!raw) return null;
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > 90 ? `${clean.slice(0, 90)}…` : clean;
}

/** Respaldo instantáneo desde `roomThread` mientras llega `bot_room_files` (o en render estático). */
export function fallbackRoomFiles(roomThread: BotRoomThread | null, botById: ReadonlyMap<string, Bot>): BotRoomFile[] {
  if (!roomThread) return [];
  const out: BotRoomFile[] = [];
  const seen = new Set<string>();
  const runs = roomThread.teamRuns?.length
    ? roomThread.teamRuns
    : roomThread.teamRun
      ? [roomThread.teamRun]
      : [];
  for (const run of runs) {
    const prompt = clipPrompt(run.prompt);
    for (let i = run.turns.length - 1; i >= 0; i--) {
      const turn = run.turns[i];
      for (const art of turn.artifacts ?? []) {
        const key = run.runDir ? `run:${run.id}:${art.path}` : `bot:${art.botId}:${art.path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          key,
          path: art.path,
          size: art.size,
          modifiedAt: art.modifiedAt || turn.completedAt,
          botId: art.botId,
          botName: botById.get(art.botId)?.name ?? turn.botName ?? null,
          runId: run.runDir ? run.id : null,
          runPrompt: prompt,
        });
      }
    }
  }
  for (const msg of [...(roomThread.leader?.messages ?? [])].reverse()) {
    for (const art of msg.artifacts ?? []) {
      const key = msg.runId ? `run:${msg.runId}:${art.path}` : `bot:${art.botId}:${art.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        path: art.path,
        size: art.size,
        modifiedAt: art.modifiedAt || msg.createdAt,
        botId: art.botId,
        botName: botById.get(art.botId)?.name ?? null,
        runId: msg.runId ?? null,
        runPrompt: null,
      });
    }
  }
  for (const msg of [...(roomThread.messages ?? [])].reverse()) {
    for (const art of msg.artifacts ?? []) {
      const key = `bot:${art.botId}:${art.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        path: art.path,
        size: art.size,
        modifiedAt: art.modifiedAt || msg.createdAt,
        botId: art.botId,
        botName: botById.get(art.botId)?.name ?? null,
        runId: null,
        runPrompt: null,
      });
    }
  }
  return out.sort((a, b) => b.modifiedAt - a.modifiedAt || a.path.localeCompare(b.path));
}

function SaveBadge({ status }: { status: SaveStatus }) {
  if (status === 'idle') return null;
  if (status === 'saving') {
    return <span className="room-save-state" data-state="saving" role="status">{tr('Guardando…')}</span>;
  }
  if (status === 'saved') {
    return (
      <span className="room-save-state" data-state="saved" role="status">
        <Check size={11} aria-hidden /> {tr('Guardado')}
      </span>
    );
  }
  return <span className="room-save-state" data-state="error" role="alert">{tr('No se pudo guardar')}</span>;
}

export function BotRoomInspector({
  room,
  roomThread,
  allBots,
  initialTab = 'team',
  onAskLeader,
  onJumpToBot,
  onOpenArtifact,
  onDeleted,
  onClose,
}: {
  room: BotRoom;
  roomThread: BotRoomThread | null;
  allBots: readonly Bot[];
  initialTab?: RoomInspectorTab;
  /** Atajo discreto en Ajustes: vuelve al hilo con el cursor en el compositor para pedirle cambios al Líder. */
  onAskLeader?: () => void;
  onJumpToBot: (botId: string) => void;
  onOpenArtifact: (botId: string, path: string, roomRef?: { roomId: string; runId: string }) => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  useTr();
  const uid = useId();
  const act = useBots((s) => s.act);
  const globalSettings = useBots((s) => s.globalSettings);
  const globalPaused = useBots((s) => s.globalPaused);
  const summaries = useBots((s) => s.bots);
  const liveMap = useBots((s) => s.live);
  const leaderLive = useBots((s) => (s.selectedRoom === room.id ? s.leaderLive : null));
  const models = useBotModels();

  const [tab, setTab] = useState<RoomInspectorTab>(initialTab);
  const [renaming, setRenaming] = useState(false);
  const [leaderLookOpen, setLeaderLookOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const nameField = useSyncedDraft(room.id, room.name);
  const leaderNameField = useSyncedDraft(room.id, room.leaderName ?? '');
  const descField = useSyncedDraft(room.id, room.description ?? '');
  const dynamicsField = useSyncedDraft(room.id, room.dynamics ?? '');
  const maxHandoffsField = useSyncedDraft(room.id, String(room.maxHandoffs ?? DEFAULT_MAX_HANDOFFS));

  const foldersKey = JSON.stringify(room.folders ?? []);
  const [foldersDraft, setFoldersDraft] = useState<BotFolder[]>(room.folders ?? []);
  useEffect(() => {
    setFoldersDraft(room.folders ?? []);
  }, [room.id, foldersKey]);

  const leaderAvatarServer = useMemo(() => leaderAvatar(room), [room]);
  const leaderAvatarKey = JSON.stringify(room.leaderAppearance ?? null);
  const [leaderAvatarDraft, setLeaderAvatarDraft] = useState<Avatar>(leaderAvatarServer);
  useEffect(() => {
    setLeaderAvatarDraft(leaderAvatar(room));
  }, [room.id, leaderAvatarKey]);

  useEffect(() => {
    setRenaming(false);
    setLeaderLookOpen(false);
  }, [room.id]);

  // Estado discreto de guardado por campo de texto.
  const [fieldStatus, setFieldStatus] = useState<Record<TextFieldKey, SaveStatus>>({
    name: 'idle',
    leaderName: 'idle',
    description: 'idle',
    dynamics: 'idle',
    maxHandoffs: 'idle',
  });
  const statusTimersRef = useRef<Partial<Record<TextFieldKey, number>>>({});
  useEffect(() => () => {
    for (const timer of Object.values(statusTimersRef.current)) {
      if (timer !== undefined) window.clearTimeout(timer);
    }
  }, []);

  const markFieldStatus = useCallback((field: TextFieldKey, next: SaveStatus) => {
    const prevTimer = statusTimersRef.current[field];
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      delete statusTimersRef.current[field];
    }
    setFieldStatus((s) => ({ ...s, [field]: next }));
    if (next === 'saved') {
      statusTimersRef.current[field] = window.setTimeout(() => {
        delete statusTimersRef.current[field];
        setFieldStatus((s) => (s[field] === 'saved' ? { ...s, [field]: 'idle' } : s));
      }, 1800);
    }
  }, []);

  // Cola secuencial de guardado para no perder cambios cuando un blur coincide con otro control.
  const latestRoomRef = useRef(room);
  const inFlightRef = useRef(0);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (inFlightRef.current === 0) {
      latestRoomRef.current = room;
    }
  }, [room]);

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

  // Archivos reales de la sala (run_dir de bot_room_team_runs + artefactos).
  const fallbackFiles = useMemo(() => fallbackRoomFiles(roomThread, botById), [roomThread, botById]);
  const [diskFiles, setDiskFiles] = useState<{ roomId: string; items: BotRoomFile[] } | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [filesRev, setFilesRev] = useState(0);

  const filesEpoch = `${room.id}:${room.updatedAt}:${roomThread?.teamRun?.state ?? ''}:${roomThread?.teamRun?.handoffCount ?? 0}:${roomThread?.teamRuns?.length ?? 0}:${roomThread?.messages.length ?? 0}:${filesRev}`;
  useEffect(() => {
    if (tab !== 'files') return;
    let alive = true;
    setLoadingFiles(true);
    botsApi.roomFiles(room.id).then(
      (items) => {
        if (!alive) return;
        setDiskFiles({ roomId: room.id, items: Array.isArray(items) ? items : [] });
        setFilesError(null);
        setLoadingFiles(false);
      },
      (error) => {
        if (!alive) return;
        setFilesError(errorText(error));
        setLoadingFiles(false);
      },
    );
    return () => { alive = false; };
  }, [tab, room.id, filesEpoch]);

  const roomFiles = diskFiles?.roomId === room.id ? diskFiles.items : fallbackFiles;

  const currentMode: RoomMode = room.mode === 'team' ? 'team' : 'free';
  const leaderBuddy = leaderAvatarDraft;
  const effectiveLeaderName = leaderNameField.draft.trim() || leaderDisplayName(room);
  const currentLeaderMood = useMemo(
    () => leaderMood({
      leaderLive,
      teamRun: roomThread?.teamRun,
      messages: roomThread?.messages ?? [],
      leaderMessages: roomThread?.leader?.messages ?? [],
    }),
    [leaderLive, roomThread],
  );
  const status = useMemo(
    () => roomInspectorStatus({
      room,
      roomThread,
      summaries,
      liveMap,
      leaderLive,
      globalPaused,
      memberCount: members.length,
    }),
    [room, roomThread, summaries, liveMap, leaderLive, globalPaused, members.length],
  );
  const inheritedLeader = useMemo(() => defaultModelFromSettings(models, globalSettings), [models, globalSettings]);
  const leaderModel = room.leader ?? inheritedLeader;

  const saveConfig = useCallback((
    overrides: Partial<BotRoomConfigInput>,
    field?: TextFieldKey,
  ): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      const base = latestRoomRef.current;
      const next = roomConfig(base, overrides);
      inFlightRef.current += 1;
      setBusy(true);
      if (field) markFieldStatus(field, 'saving');
      let updated: BotRoom | null | undefined;
      const ok = await act(async () => {
        updated = await botsApi.updateRoomConfig(base.id, next);
        if (updated && updated.id === base.id) {
          latestRoomRef.current = updated;
        } else {
          latestRoomRef.current = {
            ...base,
            name: next.name,
            description: next.description,
            folders: next.folders,
            mode: next.mode,
            leader: next.leader,
            leaderAppearance: next.leaderAppearance ?? null,
            leaderName: next.leaderName ?? null,
            dynamics: next.dynamics,
            maxHandoffs: next.maxHandoffs,
            memberIds: next.memberIds,
            supportIds: next.supportIds,
            blindIds: next.blindIds,
          };
        }
        await useBots.getState().load();
        await useBots.getState().loadRoomThread();
      });
      inFlightRef.current = Math.max(0, inFlightRef.current - 1);
      if (inFlightRef.current === 0) setBusy(false);
      if (field) markFieldStatus(field, ok ? 'saved' : 'error');
      return ok;
    };
    const nextPromise = saveChainRef.current.then(run, run);
    saveChainRef.current = nextPromise.then(() => undefined, () => undefined);
    return nextPromise;
  }, [act, markFieldStatus]);

  const commitName = async () => {
    const clean = nameField.draft.trim();
    if (!clean || clean === nameField.confirmed()) {
      setRenaming(false);
      nameField.reset();
      return;
    }
    const ok = await saveConfig({ name: clean }, 'name');
    if (ok) {
      nameField.markSaved(clean);
      setRenaming(false);
    }
  };

  // `blur()` ejecuta `onBlur` antes de que se aplique `reset()`: sin esta marca, Escape guardaba lo descartado.
  const cancelledRef = useRef(false);
  const wasCancelled = () => {
    const cancelled = cancelledRef.current;
    cancelledRef.current = false;
    return cancelled;
  };

  const commitLeaderName = async () => {
    if (wasCancelled()) return;
    const clean = leaderNameField.draft.trim();
    const prev = leaderNameField.confirmed().trim();
    if (clean === prev) {
      if (leaderNameField.draft !== prev) leaderNameField.markSaved(prev);
      return;
    }
    const ok = await saveConfig({ leaderName: clean || null }, 'leaderName');
    if (ok) leaderNameField.markSaved(clean);
  };

  const commitDescription = async () => {
    const next = descField.draft;
    if (next === descField.confirmed()) return;
    const ok = await saveConfig({ description: next }, 'description');
    if (ok) descField.markSaved(next);
  };

  const commitDynamics = async () => {
    const next = dynamicsField.draft;
    if (next === dynamicsField.confirmed()) return;
    const ok = await saveConfig({ dynamics: next }, 'dynamics');
    if (ok) dynamicsField.markSaved(next);
  };

  const commitMaxHandoffs = async () => {
    if (wasCancelled()) return;
    const prev = Number(maxHandoffsField.confirmed()) || DEFAULT_MAX_HANDOFFS;
    const parsed = maxHandoffsField.draft.trim() ? Number(maxHandoffsField.draft) : NaN;
    const clamped = Number.isFinite(parsed)
      ? Math.max(MIN_MAX_HANDOFFS, Math.min(MAX_MAX_HANDOFFS, Math.round(parsed)))
      : prev;
    if (clamped === prev) {
      maxHandoffsField.markSaved(String(prev));
      return;
    }
    const ok = await saveConfig({ maxHandoffs: clamped }, 'maxHandoffs');
    if (ok) maxHandoffsField.markSaved(String(clamped));
  };

  const handleLeaderAvatar = (next: Avatar) => {
    setLeaderAvatarDraft(next);
    void saveConfig({ leaderAppearance: next });
  };

  const addSharedFolder = () => void act(async () => {
    const path = await botsApi.pickFolder(tr('Elige una carpeta compartida para la sala'));
    if (!path) return;
    if (foldersDraft.some((f) => f.path === path)) return;
    const next = [...foldersDraft, { path, access: 'read' as const }];
    setFoldersDraft(next);
    await saveConfig({ folders: next });
  });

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
            leader={currentMode === 'team' ? { avatar: leaderBuddy, name: effectiveLeaderName, mood: currentLeaderMood } : null}
            size={42}
            max={6}
          />
        </div>

        {renaming ? (
          <form
            className="room-rename-form"
            onSubmit={(event) => { event.preventDefault(); void commitName(); }}
          >
            <input
              className="input"
              maxLength={60}
              aria-label={tr('Nombre de la sala')}
              value={nameField.draft}
              onChange={(e) => nameField.setDraft(e.target.value)}
              onBlur={() => void commitName()}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  nameField.reset();
                  setRenaming(false);
                }
              }}
            />
            <button
              type="submit"
              className="btn-icon"
              disabled={busy}
              aria-label={tr('Guardar')}
              onMouseDown={(e) => e.preventDefault()}
            >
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
              onClick={() => { nameField.reset(); setRenaming(true); }}
            >
              <Pencil size={12} aria-hidden />
            </button>
          </div>
        )}
        <SaveBadge status={fieldStatus.name} />

        <span className="bi-status" data-tone={status.tone}>
          <span className="bi-status-dot" aria-hidden />
          {status.label}
        </span>

        <IconSegmented
          value={tab}
          onChange={setTab}
          layoutId="room-bi-seg-pill"
          label={tr('Secciones de la sala')}
          options={[
            { value: 'team', label: tr('Equipo'), icon: <Users size={15} aria-hidden /> },
            { value: 'settings', label: tr('Ajustes'), icon: <SlidersHorizontal size={15} aria-hidden /> },
            { value: 'files', label: tr('Archivos'), icon: <FileText size={15} aria-hidden /> },
          ]}
        />
      </header>

      <div className="bi-body">
        {tab === 'team' && (
          <div className="bi-stack">
            {currentMode === 'team' && (
              <section
                className="bi-card room-leader-card"
                style={{ '--bot': BUDDY_COLORS[leaderBuddy.color] } as CSSProperties}
              >
                <div className="bi-card-head">
                  <span className="bi-card-kicker">{tr('Líder de la sala')}</span>
                  {room.leader && (
                    <button type="button" className="btn-link" disabled={busy} onClick={() => void saveConfig({ leader: null })}>
                      {tr('Usar el predeterminado')}
                    </button>
                  )}
                </div>

                <div className="room-leader-head">
                  <button
                    type="button"
                    className="room-leader-avatar-btn"
                    aria-expanded={leaderLookOpen}
                    aria-label={tr('Cambiar aspecto del Líder')}
                    onClick={() => setLeaderLookOpen((open) => !open)}
                  >
                    <Buddy avatar={leaderBuddy} variant="avatar" size={40} mood={currentLeaderMood} />
                  </button>
                  <div className="room-leader-name-wrap">
                    <input
                      className="input room-leader-name-input"
                      maxLength={40}
                      aria-label={tr('Nombre del Líder')}
                      placeholder={tr('Líder')}
                      value={leaderNameField.draft}
                      onChange={(e) => leaderNameField.setDraft(e.target.value)}
                      onBlur={() => void commitLeaderName()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.blur();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          leaderNameField.reset();
                          cancelledRef.current = true;
                          e.currentTarget.blur();
                        }
                      }}
                    />
                    <div className="room-leader-subrow">
                      <button
                        type="button"
                        className="btn-link room-look-toggle"
                        aria-expanded={leaderLookOpen}
                        onClick={() => setLeaderLookOpen((open) => !open)}
                      >
                        {leaderLookOpen ? tr('Cerrar aspecto') : tr('Cambiar aspecto')}
                      </button>
                      <SaveBadge status={fieldStatus.leaderName} />
                    </div>
                  </div>
                </div>

                {leaderLookOpen && (
                  <div className="room-leader-picker">
                    <BuddyLookRows
                      value={leaderBuddy}
                      showRandom
                      onChange={handleLeaderAvatar}
                    />
                  </div>
                )}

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
                        <Segmented<'specialist' | 'support'>
                          id={`rrole-${uid}-${bot.id}`}
                          label={tr('Papel de {name}', { name: bot.name })}
                          className="bot-segmented room-role-seg"
                          disabled={busy}
                          value={isSupport ? 'support' : 'specialist'}
                          onChange={(role) => {
                            const nextSupport = role === 'support'
                              ? [...new Set([...(room.supportIds ?? []), bot.id])]
                              : (room.supportIds ?? []).filter((id) => id !== bot.id);
                            void saveConfig({ supportIds: nextSupport });
                          }}
                          options={[
                            { value: 'specialist', label: tr('Especialista') },
                            { value: 'support', label: tr('Apoyo'), disabled: lastPrincipal },
                          ]}
                        />
                        <div className="room-blind-row">
                          <span className="room-blind-label">{tr('Sin sesgo')}</span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isBlind}
                            aria-label={tr('Sin sesgo para {name}', { name: bot.name })}
                            className="bot-switch"
                            data-checked={isBlind || undefined}
                            disabled={busy}
                            onClick={() => {
                              const nextBlind = isBlind
                                ? (room.blindIds ?? []).filter((id) => id !== bot.id)
                                : [...(room.blindIds ?? []), bot.id];
                              void saveConfig({ blindIds: nextBlind });
                            }}
                          >
                            <span className="bot-switch-thumb" aria-hidden />
                          </button>
                        </div>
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
          </div>
        )}

        {tab === 'settings' && (
          <div className="bi-stack">
            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Modo de sala')}</span>
              </div>
              <Segmented<RoomMode>
                id={`rmode-${uid}`}
                label={tr('Modo de sala')}
                className="bot-segmented"
                disabled={busy}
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

            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Contexto del departamento')}</span>
                <SaveBadge status={fieldStatus.description} />
              </div>
              <textarea
                className="input bot-textarea room-desc-input"
                maxLength={2000}
                rows={3}
                aria-label={tr('Objetivo y contexto del departamento')}
                placeholder={tr('Describe el objetivo de esta sala, criterios o convenciones compartidas…')}
                value={descField.draft}
                onChange={(e) => descField.setDraft(e.target.value)}
                onBlur={() => void commitDescription()}
              />
            </section>

            {currentMode === 'team' && (
              <section className="bi-card">
                <div className="room-team-fields">
                  <div className="room-field-block">
                    <div className="bi-card-head">
                      <span className="room-field-label">{tr('Dinámica del equipo')}</span>
                      <SaveBadge status={fieldStatus.dynamics} />
                    </div>
                    <textarea
                      className="input bot-textarea room-desc-input"
                      maxLength={2000}
                      rows={3}
                      aria-label={tr('Dinámica del equipo')}
                      placeholder={tr('Quién hace cada parte, quién revisa, cuándo se corrige y qué se entrega…')}
                      value={dynamicsField.draft}
                      onChange={(e) => dynamicsField.setDraft(e.target.value)}
                      onBlur={() => void commitDynamics()}
                    />
                  </div>

                  <div className="room-handoff-row">
                    <div className="room-handoff-label">
                      <label htmlFor={`rhandoffs-${uid}`} className="room-field-label">
                        {tr('Límite de delegaciones')}
                      </label>
                      <SaveBadge status={fieldStatus.maxHandoffs} />
                    </div>
                    <input
                      id={`rhandoffs-${uid}`}
                      type="number"
                      inputMode="numeric"
                      className="input room-handoff-input"
                      min={MIN_MAX_HANDOFFS}
                      max={MAX_MAX_HANDOFFS}
                      value={maxHandoffsField.draft}
                      onChange={(e) => maxHandoffsField.setDraft(e.target.value.replace(/\D/g, ''))}
                      onBlur={() => void commitMaxHandoffs()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.blur();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          maxHandoffsField.reset();
                          cancelledRef.current = true;
                          e.currentTarget.blur();
                        }
                      }}
                    />
                  </div>
                </div>
              </section>
            )}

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
                    <div key={folder.path} className="room-folder-row">
                      <div className="room-folder-top">
                        <span className="bot-folder-path">{folder.path}</span>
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
                      <Segmented<'read' | 'write'>
                        id={`rfolder-${uid}-${i}`}
                        label={tr('Acceso a {path}', { path: folder.path })}
                        className="bot-segmented room-folder-access"
                        disabled={busy}
                        value={folder.access}
                        options={[{ value: 'read', label: tr('Leer') }, { value: 'write', label: tr('Escribir') }]}
                        onChange={(access) => {
                          const next = foldersDraft.with(i, { ...folder, access });
                          setFoldersDraft(next);
                          void saveConfig({ folders: next });
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>

            {onAskLeader && currentMode === 'team' && (
              <div className="room-leader-note">
                <p className="bot-hint">
                  {tr('Los cambios aquí se guardan directamente. Si prefieres reorganizar el equipo conversando:')}
                </p>
                <button type="button" className="btn-link room-ask-leader" onClick={onAskLeader}>
                  <Buddy avatar={leaderBuddy} variant="avatar" size={16} mood={currentLeaderMood} still /> {tr('Pedir cambios al Líder')}
                </button>
              </div>
            )}

            <button type="button" className="btn btn-danger bi-adjust-btn" disabled={busy} onClick={() => void removeRoom()}>
              <Trash2 size={13} aria-hidden /> {tr('Eliminar sala')}
            </button>
          </div>
        )}

        {tab === 'files' && (
          <div className="bi-stack">
            {roomFiles.length > 0 && (
              <div className="room-files-bar">
                <span className="bi-card-kicker">
                  {roomFiles.length === 1
                    ? tr('1 entregable')
                    : tr('{n} entregables', { n: roomFiles.length })}
                </span>
                <button
                  type="button"
                  className="btn-icon"
                  disabled={loadingFiles}
                  aria-label={tr('Actualizar archivos de la sala')}
                  onClick={() => setFilesRev((r) => r + 1)}
                >
                  <RefreshCw size={12} aria-hidden />
                </button>
              </div>
            )}

            {filesError !== null && (
              <LoadError title={tr('No se pudieron leer los archivos de la sala.')} detail={filesError} onRetry={() => setFilesRev((r) => r + 1)} />
            )}

            {!roomFiles.length ? filesError === null && (
              <div className="bi-empty-state">
                <span className="bi-empty-ico" aria-hidden><FileText size={18} /></span>
                <p>{loadingFiles ? tr('Buscando entregables…') : tr('Sin archivos en la sala.')}</p>
                <small>{tr('Los entregables que generen los bots en esta sala aparecerán aquí.')}</small>
              </div>
            ) : (
              <ul className="bi-act-list">
                {roomFiles.map((file) => {
                  const name = file.path.split('/').pop() ?? file.path;
                  const author = file.botName
                    || (file.botId ? botById.get(file.botId)?.name : null)
                    || tr('Equipo');
                  const roomRef = file.runId ? { roomId: room.id, runId: file.runId } : undefined;
                  return (
                    <li key={file.key}>
                      <button
                        type="button"
                        className="bi-act-row room-file-row"
                        onClick={() => (isPreviewableArtifact(file.path)
                          ? onOpenArtifact(file.botId ?? '', file.path, roomRef)
                          : void act(() => botsApi.reveal(file.botId ?? '', file.path, roomRef)))}
                      >
                        <span className="bi-act-ico">{fileIcon(file.path)}</span>
                        <span className="bi-act-content">
                          <span className="bi-act-top">
                            <strong className="bi-act-title">{name}</strong>
                            <time className="bi-act-time">{fmtTime(file.modifiedAt)}</time>
                          </span>
                          <span className="bi-act-desc">{author} · {file.path}</span>
                          {file.runPrompt && (
                            <span className="room-file-prompt">{file.runPrompt}</span>
                          )}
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
