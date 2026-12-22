import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Bell, BellOff, Bot as BotIcon, Pause, Play, Plus, Square, Users } from 'lucide-react';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { botsApi, type Bot, type BotRoom, type BotSummary } from '../../lib/bots/api';
import { BUDDY_COLORS, leaderAvatar } from '../../lib/bots/buddy';
import { LEADER_ID, botMoment, botMood, isBusy, leaderDisplayName, leaderMood, roomNeeds, teamSubtitle, type BotMoment } from '../../lib/bots/present';
import { fmtShortRelative } from '../../lib/format';
import { useLayout } from '../../hooks/useLayout';
import { useBots } from '../../state/bots';
import { useStore } from '../../state/store';
import { tr, useTr } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { MenuItem, Popover } from '../ui/Popover';
import { ArtifactViewer } from './ArtifactViewer';
import { BotCreator, type BotConfigTab } from './BotCreator';
import { BotDialog } from './BotDialog';
import { BotInspector, type IdentityView, type InspectorTab } from './BotInspector';
import { BotRoomAssistant } from './BotRoomAssistant';
import { BotRoomCreator } from './BotRoomCreator';
import { BotRoomInspector } from './BotRoomInspector';
import { AvatarStack, BotRoomThread } from './BotRoomThread';
import { BotThread } from './BotThread';
import { Buddy, type BuddyMood } from './Buddy';

/** Por debajo de este ancho la ficha se abre como cajón sobre la conversación. */
const INSPECTOR_INLINE = 1180;
const MOMENT_ORDER: Record<BotMoment, number> = {
  needs: 0,
  working: 1,
  waiting: 2,
  free: 3,
};

export function BotsView() {
  useTr();
  const loaded = useBots((s) => s.loaded);
  const error = useBots((s) => s.error);
  const bots = useBots((s) => s.bots);
  const rooms = useBots((s) => s.rooms);
  const live = useBots((s) => s.live);
  const selected = useBots((s) => s.selected);
  const selectedRoom = useBots((s) => s.selectedRoom);
  const roomThread = useBots((s) => s.roomThread);
  const assistant = useBots((s) => s.assistant);
  const openAssistant = useBots((s) => s.openAssistant);
  const closeAssistant = useBots((s) => s.closeAssistant);
  const select = useBots((s) => s.select);
  const selectRoom = useBots((s) => s.selectRoom);
  const inline = useLayout().vw >= INSPECTOR_INLINE;
  const reduced = useReducedMotion();
  // Cerrado por defecto para que el hilo respire; se abre desde la cabecera flotante del bot o la sala.
  const [inspector, setInspector] = useState(false);
  const [inspectorTarget, setInspectorTarget] = useState<{ tab: InspectorTab; identityView?: IdentityView; seq: number }>({ tab: 'activity', seq: 0 });
  // Al cambiar de bot, la ficha vuelve a Actividad: el destino pedido («Ver SOUL») era del anterior.
  const [targetBot, setTargetBot] = useState(selected);
  if (targetBot !== selected) {
    setTargetBot(selected);
    setInspectorTarget((prev) => ({ tab: 'activity', seq: prev.seq }));
  }
  const [artifact, setArtifact] = useState<{ botId: string; path: string; workDir: string; roomRef?: { roomId: string; runId: string } } | null>(null);
  const [creating, setCreating] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [editing, setEditing] = useState<{ bot: Bot; tab: BotConfigTab } | null>(null);
  const [deleting, setDeleting] = useState<Bot | null>(null);
  const [pane, setPane] = useState<'team' | 'thread'>('team');
  const current = bots.find((b) => b.bot.id === selected);
  const currentRoom = rooms.find((r) => r.id === selectedRoom);
  const allBots = useMemo(() => bots.map((b) => b.bot), [bots]);

  useEffect(() => {
    const { load, loadThread, loadRoomThread } = useBots.getState();
    void load();
    void loadThread();
    void loadRoomThread();
  }, []);

  useEffect(() => {
    setArtifact(null);
  }, [selected, selectedRoom]);

  // Siempre hay una conversación abierta: quien te necesita, quien trabaja o el primero de la lista.
  useEffect(() => {
    if (selected || selectedRoom || !bots.length) return;
    const ordered = bots.slice().sort((a, b) => MOMENT_ORDER[botMoment(a, live[a.bot.id])] - MOMENT_ORDER[botMoment(b, live[b.bot.id])]);
    select(ordered[0].bot.id);
  }, [selected, selectedRoom, bots, live, select]);

  const openEdit = (bot: Bot, tab: BotConfigTab = 'identity') => setEditing({ bot, tab });
  const openSoul = () => {
    setInspectorTarget((prev) => ({ tab: 'identity', identityView: 'soul', seq: prev.seq + 1 }));
    setInspector(true);
  };
  const openBotArtifact = (botId: string, path: string, roomRef?: { roomId: string; runId: string }) => {
    const found = bots.find((b) => b.bot.id === botId);
    setArtifact({ botId, path, workDir: found?.workDir ?? '', roomRef });
  };
  // Estable: la reciben las filas memorizadas del equipo.
  const jumpToBot = useCallback((botId: string) => {
    setCreating(false);
    select(botId);
    setPane('thread');
  }, [select]);
  const startCreatingBot = () => {
    closeAssistant();
    setInspector(false);
    setCreating(true);
    setPane('thread');
  };
  /** Equipo nuevo: se diseña hablando con el que será su Líder. */
  const startNewTeam = () => {
    setCreating(false);
    setInspector(false);
    openAssistant(null);
    setPane('thread');
  };
  const openManualRoom = () => {
    closeAssistant();
    if (allBots.length >= 2) setCreatingRoom(true);
  };
  /** Desde la ficha: de vuelta al hilo, con el cursor listo para escribirle al Líder. */
  const askLeader = () => {
    setInspector(false);
    if (currentRoom) useBots.getState().setRoomDraft(currentRoom.id, { recipientBotId: null });
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.bt-room .composer-input')?.focus());
  };
  const editor = editing && (
    <BotCreator
      key={`${editing.bot.id}-${editing.tab}`}
      bot={editing.bot}
      initialTab={editing.tab}
      onClose={() => setEditing(null)}
    />
  );

  if (!bots.length) {
    if (creating) {
      return (
        <div className="bots" data-pane="thread">
          <BotCreator key="new" onClose={() => setCreating(false)} />
        </div>
      );
    }
    if (assistant) {
      return (
        <div className="bots" data-pane="thread">
          <BotRoomAssistant
            allBots={allBots}
            onManual={openManualRoom}
            onClose={closeAssistant}
          />
        </div>
      );
    }
    return (
      <div className="bots-none surface-panel">
        {loaded && error && <div className="bt-empty">
          <h1>{tr('No se pudieron cargar los bots')}</h1>
          <p className="selectable">{error}</p>
          <button type="button" className="btn" onClick={() => void useBots.getState().load()}>{tr('Reintentar')}</button>
        </div>}
        {loaded && !error && <div className="bt-empty">
          <div className="bots-trio" aria-hidden>
            <Buddy avatar={{ shape: 'pebble', color: 'lagoon', detail: 'freckles' }} variant="full" size={76} mood="idle" />
            <Buddy avatar={{ shape: 'arch', color: 'coral', detail: 'antenna' }} variant="full" size={102} mood="working" />
            <Buddy avatar={{ shape: 'egg', color: 'jade', detail: 'ears' }} variant="full" size={76} mood="idle" />
          </div>
          <h1>{tr('Crea tu primer bot')}</h1>
          <p>{tr('Cada bot tiene su memoria, su estilo y su carpeta de trabajo. Charla con él y déjalo avanzar a su ritmo.')}</p>
          <div className="bots-empty-actions">
            <button type="button" className="btn btn-primary" onClick={startCreatingBot}><Plus size={14} aria-hidden /> {tr('Crear bot')}</button>
            <button type="button" className="btn" onClick={() => startNewTeam()}><Users size={14} aria-hidden /> {tr('Crear equipo')}</button>
          </div>
        </div>}
        {editor}
      </div>
    );
  }

  const hasActiveView = !creating && !assistant && Boolean(current || currentRoom);

  return (
    <div className="bots" data-pane={pane}>
      <TeamColumn
        creating={creating || Boolean(assistant)}
        onCreateBot={startCreatingBot}
        onCreateRoom={() => startNewTeam()}
        onPickBot={jumpToBot}
        onPickRoom={(id) => { setCreating(false); selectRoom(id); setPane('thread'); }}
      />
      {creating ? (
        <BotCreator
          key="new"
          onBack={() => { setCreating(false); setPane('team'); }}
          onClose={() => setCreating(false)}
        />
      ) : assistant ? (
        <BotRoomAssistant
          key="new"
          allBots={allBots}
          onManual={openManualRoom}
          onBack={() => { closeAssistant(); setPane('team'); }}
          onClose={closeAssistant}
        />
      ) : (
        <>
          {current && (
            <BotThread
              key={current.bot.id}
              summary={current}
              live={live[current.bot.id]}
              inspector={inspector}
              onInspector={() => setInspector((open) => !open)}
              onOpenSoul={openSoul}
              onOpenArtifact={(path) => openBotArtifact(current.bot.id, path)}
              onOpenBotArtifact={openBotArtifact}
              onJumpToBot={jumpToBot}
              onBack={() => setPane('team')}
              onEdit={() => openEdit(current.bot, 'identity')}
              onDelete={() => setDeleting(current.bot)}
            />
          )}
          {currentRoom && (
            <BotRoomThread
              key={currentRoom.id}
              room={currentRoom}
              roomThread={roomThread?.room.id === currentRoom.id ? roomThread : null}
              allBots={allBots}
              liveMap={live}
              inspector={inspector}
              onInspector={() => setInspector((open) => !open)}
              onJumpToBot={jumpToBot}
              onOpenArtifact={openBotArtifact}
              onBack={() => setPane('team')}
            />
          )}
        </>
      )}
      <AnimatePresence initial={false}>
        {hasActiveView && inspector && !inline && (
          <motion.div
            key="bots-scrim"
            className="bots-scrim"
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.18 }}
            onClick={() => setInspector(false)}
          />
        )}
        {hasActiveView && inspector && (
          <motion.div
            key="bots-inspector-wrap"
            className="bi-shell"
            data-overlay={!inline || undefined}
            initial={reduced ? false : inline ? { width: 0, opacity: 0 } : { x: 32, opacity: 0 }}
            animate={inline ? { width: 332, opacity: 1 } : { x: 0, opacity: 1 }}
            exit={reduced ? { opacity: 0 } : inline ? { width: 0, opacity: 0 } : { x: 32, opacity: 0 }}
            transition={reduced ? { duration: 0 } : { type: 'spring', bounce: 0, duration: 0.28 }}
          >
            {current && (
              <BotInspector
                key={`${current.bot.id}-${inspectorTarget.seq}`}
                summary={current}
                live={live[current.bot.id]}
                initialTab={inspectorTarget.tab}
                initialIdentityView={inspectorTarget.identityView}
                onOpenArtifact={(path) => openBotArtifact(current.bot.id, path)}
                onEdit={(tab) => openEdit(current.bot, tab ?? 'identity')}
                onClose={() => setInspector(false)}
              />
            )}
            {currentRoom && (
              <BotRoomInspector
                key={currentRoom.id}
                room={currentRoom}
                roomThread={roomThread?.room.id === currentRoom.id ? roomThread : null}
                allBots={allBots}
                onAskLeader={askLeader}
                onJumpToBot={jumpToBot}
                onOpenArtifact={openBotArtifact}
                onDeleted={() => {
                  setInspector(false);
                  selectRoom(null);
                }}
                onClose={() => setInspector(false)}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
      {artifact && (
        <ArtifactViewer
          botId={artifact.botId}
          path={artifact.path}
          workDir={artifact.workDir}
          roomRef={artifact.roomRef}
          onClose={() => setArtifact(null)}
        />
      )}
      {editor}
      {creatingRoom && (
        <BotRoomCreator
          bots={allBots}
          onCreated={(roomId) => { setCreating(false); selectRoom(roomId); setPane('thread'); }}
          onClose={() => setCreatingRoom(false)}
        />
      )}
      {deleting && <DeleteBot bot={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}

function TeamColumn({
  creating,
  onCreateBot,
  onCreateRoom,
  onPickBot,
  onPickRoom,
}: {
  creating: boolean;
  onCreateBot: () => void;
  onCreateRoom: () => void;
  onPickBot: (id: string) => void;
  onPickRoom: (id: string) => void;
}) {
  const bots = useBots((s) => s.bots);
  const rooms = useBots((s) => s.rooms);
  const live = useBots((s) => s.live);
  const leaderLive = useBots((s) => s.leaderLive);
  const roomThread = useBots((s) => s.roomThread);
  const selected = useBots((s) => s.selected);
  const selectedRoom = useBots((s) => s.selectedRoom);
  const globalPaused = useBots((s) => s.globalPaused);
  const notificationsEnabled = useBots((s) => s.notificationsEnabled);
  const setGlobalPaused = useBots((s) => s.setGlobalPaused);
  const setNotificationsEnabled = useBots((s) => s.setNotificationsEnabled);
  const act = useBots((s) => s.act);
  const addRef = useRef<HTMLButtonElement>(null);
  const addMenuId = useId();
  const [addOpen, setAddOpen] = useState(false);
  const [pausing, setPausing] = useState(false);
  const busy = bots.some((b) => isBusy(b, live[b.bot.id]));
  const ordered = useMemo(
    () => bots.slice().sort((a, b) => MOMENT_ORDER[botMoment(a, live[a.bot.id])] - MOMENT_ORDER[botMoment(b, live[b.bot.id])]),
    [bots, live],
  );
  const botById = useMemo(() => new Map(bots.map((b) => [b.bot.id, b.bot])), [bots]);
  const canCreateRoom = true;

  const toggleGlobal = async () => {
    if (pausing) return;
    setPausing(true);
    await setGlobalPaused(!globalPaused);
    setPausing(false);
  };

  return (
    <nav className="team surface-panel" aria-label={tr('Bots')}>
      <header className="team-head">
        <h2>{tr('Bots')}</h2>
        <div className="team-head-actions">
          <button
            type="button"
            className="btn-icon team-head-btn"
            aria-pressed={notificationsEnabled}
            aria-label={notificationsEnabled ? tr('Silenciar avisos de Bots') : tr('Activar avisos de Bots')}
            onClick={() => void setNotificationsEnabled(!notificationsEnabled)}
          >
            {notificationsEnabled ? <Bell size={14} aria-hidden /> : <BellOff size={14} aria-hidden />}
          </button>
          <button
            type="button"
            className="btn-icon team-head-btn team-global-pause"
            data-paused={globalPaused || undefined}
            disabled={pausing}
            aria-pressed={globalPaused}
            aria-label={globalPaused ? tr('Reanudar todos los bots y rutinas') : tr('Pausar todos los bots y rutinas')}
            onClick={() => void toggleGlobal()}
          >
            {globalPaused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
          </button>
          <button
            ref={addRef}
            type="button"
            className="btn-icon team-new"
            aria-label={canCreateRoom ? tr('Crear bot o sala') : tr('Nuevo bot')}
            aria-haspopup={canCreateRoom ? 'menu' : undefined}
            aria-expanded={canCreateRoom ? addOpen : undefined}
            aria-controls={canCreateRoom && addOpen ? addMenuId : undefined}
            onClick={() => (canCreateRoom ? setAddOpen((v) => !v) : onCreateBot())}
          >
            <Plus size={16} aria-hidden />
          </button>
          {canCreateRoom && (
            <Popover
              open={addOpen}
              onClose={() => setAddOpen(false)}
              anchor={addRef.current}
              placement="bottom-end"
              width={184}
              menuId={addMenuId}
              ariaLabel={tr('Crear')}
            >
              <MenuItem
                icon={<BotIcon size={14} />}
                label={tr('Nuevo bot')}
                onSelect={() => { setAddOpen(false); onCreateBot(); }}
              />
              <MenuItem
                icon={<Users size={14} />}
                label={tr('Nueva sala')}
                onSelect={() => { setAddOpen(false); onCreateRoom(); }}
              />
            </Popover>
          )}
        </div>
      </header>
      {globalPaused && (
        <div className="team-pause-banner" role="status">
          <span>{tr('Autonomía en pausa')}</span>
          <button type="button" className="btn-link" disabled={pausing} onClick={() => void toggleGlobal()}>
            {tr('Reanudar')}
          </button>
        </div>
      )}
      <div className="team-list">
        <ul>
          {ordered.map((b) => (
            <li key={b.bot.id}>
              <TeamRow summary={b} current={!creating && b.bot.id === selected && !selectedRoom} onPick={onPickBot} />
            </li>
          ))}
        </ul>

        {rooms.length > 0 && (
          <section className="team-rooms" aria-label={tr('Salas')}>
            <h3 className="team-section-label">{tr('Salas')}</h3>
            <ul>
              {rooms.map((room) => {
                const needs = roomNeeds(room, bots, live);
                const openThread = roomThread?.room.id === room.id ? roomThread : null;
                const roomBusyLive = Object.values(live).some((l) => l.roomId === room.id);
                const roomLeaderMood: BuddyMood = room.mode === 'team'
                  ? leaderMood({
                      leaderLive: selectedRoom === room.id ? leaderLive : null,
                      teamRun: openThread?.teamRun,
                      messages: openThread?.messages ?? [],
                      leaderMessages: openThread?.leader?.messages ?? [],
                      needs,
                    })
                  : 'idle';
                const effectiveMood: BuddyMood = roomLeaderMood === 'idle' && roomBusyLive ? 'working' : roomLeaderMood;
                return (
                  <li key={room.id}>
                    <RoomRow
                      room={room}
                      botById={botById}
                      needs={needs}
                      leaderMood={effectiveMood}
                      current={!creating && room.id === selectedRoom}
                      onPick={onPickRoom}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
      {busy && !globalPaused && (
        <footer>
          <button type="button" className="btn" onClick={() => void act(() => botsApi.stopAll())}>
            <Square size={12} aria-hidden /> {tr('Detener todos')}
          </button>
        </footer>
      )}
    </nav>
  );
}

export function RoomRow({
  room,
  botById,
  needs,
  leaderMood: roomLeaderMood = 'idle',
  current,
  onPick,
}: {
  room: BotRoom;
  botById: Map<string, Bot>;
  needs: ReturnType<typeof roomNeeds>;
  leaderMood?: BuddyMood;
  current: boolean;
  onPick: (id: string) => void;
}) {
  const members = room.memberIds.map((id) => botById.get(id)).filter((b): b is Bot => !!b);
  const leaderTitle = leaderDisplayName(room);
  const last = room.lastMessage;
  const senderLabel = last
    ? last.senderKind === 'user'
      ? tr('Tú')
      : last.senderKind === 'leader' || last.botId === LEADER_ID
        ? leaderTitle
        : last.botId
          ? (botById.get(last.botId)?.name ?? tr('Bot'))
          : ''
    : '';
  const preview = last
    ? (last.senderKind === 'system' || last.content === 'Propuesta de equipo' ? trBackend(last.content) : last.content)
        .replace(/\s+/g, ' ')
        .trim()
    : '';
  const subtitle = needs
    ? tr('{name} pide permiso', { name: botById.get(needs)?.name ?? tr('Bot') })
    : last
      ? `${senderLabel ? `${senderLabel}: ` : ''}${preview}`
      : tr('{n} bots', { n: members.length });

  return (
    <div className="team-item room-item" data-moment={needs ? 'needs' : undefined} data-current={current || undefined}>
      <button type="button" className="team-row room-row" aria-current={current || undefined} onClick={() => onPick(room.id)}>
        <AvatarStack
          bots={members}
          leader={room.mode === 'team' ? { avatar: leaderAvatar(room), name: leaderTitle, mood: needs ? 'waiting' : roomLeaderMood } : null}
          size={24}
          max={3}
        />
        <span className="team-text">
          <span className="team-title">
            <strong>{room.name}</strong>
          </span>
          <small>{subtitle}</small>
        </span>
        {needs
          ? <span className="team-need-dot" aria-hidden />
          : last?.createdAt && <time>{fmtShortRelative(last.createdAt)}</time>}
      </button>
    </div>
  );
}

export const TeamRow = memo(function TeamRow({ summary, current, onPick }: { summary: BotSummary; current: boolean; onPick: (id: string) => void }) {
  useTr();
  const live = useBots((s) => s.live[summary.bot.id]);
  const act = useBots((s) => s.act);
  const [stopping, setStopping] = useState(false);
  const { bot, last } = summary;
  const moment = botMoment(summary, live);
  const mood = botMood(summary, live);
  const busy = isBusy(summary, live);
  const subtitle = teamSubtitle(summary, live);

  const stop = () => {
    if (stopping) return;
    setStopping(true);
    void act(() => botsApi.stop(bot.id)).finally(() => setStopping(false));
  };

  return (
    <div
      className="team-item"
      data-moment={moment}
      data-mood={mood}
      data-busy={busy || undefined}
      data-current={current || undefined}
      style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
    >
      <button type="button" className="team-row" aria-current={current || undefined} onClick={() => onPick(bot.id)}>
        <span className="team-avatar">
          <span className="team-avatar-clip">
            <Buddy avatar={bot.avatar} variant="avatar" size={36} mood={mood} />
          </span>
          <span className="team-dot" aria-hidden />
        </span>
        <span className="team-text">
          <span className="team-title">
            <strong>{bot.name}</strong>
            {summary.queued > 0 && <span className="team-badge" aria-label={tr('{n} en cola', { n: summary.queued })}>+{summary.queued}</span>}
          </span>
          <small>{subtitle}</small>
        </span>
        {moment === 'needs'
          ? <span className="team-need-dot" aria-hidden />
          : moment === 'free' && last?.finishedAt && <time>{fmtShortRelative(last.finishedAt)}</time>}
      </button>
      {busy && (
        <button type="button" className="btn-icon team-quick" disabled={stopping} aria-label={tr('Detener a {name}', { name: bot.name })} onClick={stop}>
          <Square size={11} aria-hidden />
        </button>
      )}
    </div>
  );
});

export function DeleteBot({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const act = useBots((s) => s.act);
  const [files, setFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await act(async () => {
      // `false` y no «sin respuesta»: solo se avisa si se sabe que la carpeta sigue ahí.
      if (await botsApi.remove(bot.id, files) === false) {
        useStore.getState().toast(tr('El bot se ha eliminado, pero no se pudo borrar su carpeta. Puedes borrarla a mano desde Ajustes → Bots → Abrir carpeta.'), 'error');
      }
      await useBots.getState().load();
    });
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <BotDialog title={tr('¿Eliminar a {name}?', { name: bot.name })} width={430} onClose={onClose} onSubmit={() => void remove()} footer={<>
      <button type="button" className="btn" data-autofocus onClick={onClose}>{tr('Cancelar')}</button>
      <button type="submit" className="btn btn-danger" disabled={busy}>{tr('Eliminar bot')}</button>
    </>}>
      <p className="bot-hint">{tr('Se borran su conversación, su memoria y sus tareas. No se puede deshacer.')}</p>
      <label className="bot-check"><input type="checkbox" checked={files} onChange={(event) => setFiles(event.target.checked)} /> {tr('Borrar también los archivos de su carpeta')}</label>
    </BotDialog>
  );
}
