import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, FileCode2, FileSpreadsheet, FileText, Paperclip, Square, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { botsApi, type Bot, type BotDelegation, type BotLive, type BotRoom, type BotRoomMessage, type BotRoomTeamRun, type BotRoomThread as RoomThreadData } from '../../lib/bots/api';
import { BUDDY_COLORS, leaderAvatar, type Avatar } from '../../lib/bots/buddy';
import { LEADER_ID, canContinue, findMentionQuery, isPreviewableArtifact, isRoomTask, leaderDisplayName, leaderMood, levelName, liveLine, roomNeeds, roomTarget, roomTimeline, roomWork, taskLine, teamRunBar, withoutReply, type TeamRunBar } from '../../lib/bots/present';
import { layoutTurn } from '../../lib/turnActivity';
import { basename, fmtTime } from '../../lib/format';
import { api } from '../../lib/ipc';
import { draftAfterSend, roomDraftOf, useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { Markdown } from '../chat/Markdown';
import { LoadError, LoadingState } from '../ui/LoadState';
import { MenuItem, Popover } from '../ui/Popover';
import { AssistantBubble, LeaderSender } from './BotRoomAssistant';
import { shouldShowJumpBottom } from './BotThread';
import { Buddy, type BuddyMood } from './Buddy';
import { DelegationCard } from './DelegationCard';
import { defaultModelFromSettings, modelLabel, useBotModels } from './fields';
import { filterMentionOptions, MentionAutocomplete, type MentionOption } from './MentionAutocomplete';
import { RoomConsult } from './RoomConsult';
import { TaskPause } from './TaskPause';
import { Approval } from './WorkCard';
import { WorkSteps } from './WorkSteps';

function artifactIcon(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'csv' || ext === 'tsv') return <FileSpreadsheet size={12} aria-hidden />;
  if (['json', 'jsonl', 'html', 'htm', 'ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'css', 'sql', 'yaml', 'yml', 'toml'].includes(ext)) {
    return <FileCode2 size={12} aria-hidden />;
  }
  return <FileText size={12} aria-hidden />;
}

export interface LeaderBadge {
  avatar: Avatar;
  name: string;
  mood?: BuddyMood;
}

/** Ancho del borde de `.room-avatar-item`, que separa un avatar del siguiente: la mascota ocupa solo el hueco interior. */
const STACK_BORDER = 1.5;

/** Avatares circulares solapados con recorte `<clipPath>` estricto. En modo equipo, el Líder va primero. */
export function AvatarStack({
  bots,
  leader,
  size = 26,
  max = 4,
}: {
  bots: readonly Bot[];
  leader?: LeaderBadge | null;
  size?: number;
  max?: number;
}) {
  const botSlots = leader ? Math.max(1, max - 1) : max;
  const shown = bots.slice(0, botSlots);
  const extra = bots.length - shown.length;
  const totalShown = shown.length + (leader ? 1 : 0);
  const leaderTip = leader
    ? (leader.name === tr('Líder')
      ? tr('Líder del equipo')
      : tr('{name} · Líder del equipo', { name: leader.name }))
    : undefined;
  return (
    <span className="room-avatar-stack">
      {leader && (
        <span
          className="room-avatar-item room-avatar-leader"
          data-leader="true"
          aria-label={leaderTip}
          style={{
            '--bot': BUDDY_COLORS[leader.avatar.color],
            width: size,
            height: size,
            zIndex: totalShown,
          } as CSSProperties}
        >
          <Buddy avatar={leader.avatar} variant="avatar" size={size - 2 * STACK_BORDER} mood={leader.mood ?? 'idle'} still={size < 32} />
        </span>
      )}
      {shown.map((bot, idx) => (
        <span
          key={bot.id}
          className="room-avatar-item"
          aria-hidden
          style={{
            '--bot': BUDDY_COLORS[bot.avatar.color],
            width: size,
            height: size,
            zIndex: shown.length - idx,
          } as CSSProperties}
        >
          <Buddy avatar={bot.avatar} variant="avatar" size={size - 2 * STACK_BORDER} mood="idle" still />
        </span>
      ))}
      {extra > 0 && (
        <span className="room-avatar-extra" aria-hidden style={{ width: size, height: size }}>
          +{extra}
        </span>
      )}
    </span>
  );
}

export function BotRoomThread({
  room,
  roomThread,
  allBots,
  liveMap,
  inspector,
  onInspector,
  onJumpToBot,
  onOpenArtifact,
  onBack,
}: {
  room: BotRoom;
  roomThread: RoomThreadData | null;
  allBots: readonly Bot[];
  liveMap: Record<string, BotLive>;
  inspector: boolean;
  onInspector: () => void;
  onJumpToBot: (botId: string) => void;
  onOpenArtifact: (botId: string, path: string, roomRef?: { roomId: string; runId: string }) => void;
  onBack: () => void;
}) {
  useTr();
  const globalPaused = useBots((s) => s.globalPaused);
  const loadError = useBots((s) => (s.selectedRoom === room.id ? s.roomThreadError : null));
  const sending = useBots((s) => s.roomSending[room.id]);
  const act = useBots((s) => s.act);
  const summaries = useBots((s) => s.bots);
  const needs = roomNeeds(room, summaries, liveMap);
  const botById = useMemo(() => new Map(allBots.map((b) => [b.id, b])), [allBots]);
  const members = useMemo(
    () => room.memberIds.map((id) => botById.get(id)).filter((b): b is Bot => !!b),
    [room.memberIds, botById],
  );
  const principals = useMemo(() => {
    const support = new Set(room.supportIds ?? []);
    const list = members.filter((b) => !support.has(b.id));
    return list.length ? list : members;
  }, [members, room.supportIds]);
  const messages = roomThread?.messages ?? [];
  const delegations = roomThread?.delegations ?? [];
  const teamRun = roomThread?.teamRun ?? null;
  const activeRun = teamRun && (teamRun.state === 'running' || teamRun.state === 'paused') ? teamRun : null;
  const [stoppingRun, setStoppingRun] = useState(false);
  const isTeamRoom = room.mode === 'team';

  // El Líder: su identidad `<Buddy>`, lo que ha dicho, su turno en vivo y sus propuestas de cambio del equipo.
  const leader = roomThread?.leader ?? null;
  const leaderLive = useBots((s) => (s.selectedRoom === room.id ? s.leaderLive : null));
  const leaderBuddy = useMemo(() => leaderAvatar(room), [room]);
  const leaderTitle = leaderDisplayName(room);
  const currentLeaderMood = useMemo(
    () => leaderMood({ leaderLive, teamRun, messages, leaderMessages: leader?.messages ?? [], needs }),
    [leaderLive, teamRun, messages, leader?.messages, needs],
  );
  const globalSettings = useBots((s) => s.globalSettings);
  const models = useBotModels();
  const defaultModel = useMemo(() => defaultModelFromSettings(models, globalSettings), [models, globalSettings]);
  const [applying, setApplying] = useState(false);
  const applyTeam = async (messageId: string) => {
    if (applying || !defaultModel) return;
    setApplying(true);
    await act(async () => {
      await botsApi.applyTeam(room.id, messageId, defaultModel);
      await useBots.getState().load();
      await useBots.getState().loadRoomThread();
    });
    setApplying(false);
  };
  /** La sala y las respuestas visibles del Líder, en orden determinista. */
  const timeline = useMemo(
    () => roomTimeline(messages, leader?.messages ?? [], leaderLive?.messageId),
    [messages, leader?.messages, leaderLive?.messageId],
  );

  // Encargos de la sala que se pararon y esperan una decisión: se resuelven aquí mismo.
  const halted = summaries.filter(({ bot, task }) => task && room.memberIds.includes(bot.id) && isRoomTask(task, room.id) && canContinue(task, liveMap[bot.id]));
  const haltedIds = halted.map(({ task }) => task!.id).join(' ');
  const flow = useMemo(
    () => roomWork(room, { live: liveMap, delegations, messages, turns: roomThread?.turns ?? [], halted: haltedIds.split(' ') }),
    [room, liveMap, delegations, messages, roomThread?.turns, haltedIds],
  );
  const nameOf = (botId: string | null | undefined) => (botId && botById.get(botId)?.name) || tr('Bot');

  const activeBotId = teamRun?.currentBotId ?? '';
  const activeAsks = flow.waitingFor(flow.turns.find((turn) => turn.bot === activeBotId)?.taskId);
  const teamBar = teamRunBar(teamRun, {
    messages,
    live: liveMap[activeBotId],
    leaderLive,
    leaderName: leaderTitle,
    blindIds: room.blindIds,
    botById,
    summary: summaries.find((b) => b.bot.id === activeBotId),
    asks: activeAsks && { botId: activeAsks.toBotId, name: nameOf(activeAsks.toBotId), live: flow.liveOf(activeAsks.childTaskId) },
    nameOf,
  });
  // En modo Equipo, si responde una mención directa `@Bot` sin encargo activo, comparte la misma línea única de progreso.
  const directTurn = isTeamRoom && !teamBar && flow.turns.length > 0 ? flow.turns[0] : null;
  const directBot = directTurn ? botById.get(directTurn.bot) : undefined;
  const directAsks = directTurn ? flow.waitingFor(directTurn.taskId) : undefined;
  const directBar: TeamRunBar | null = directTurn && directBot ? (() => {
    if (Object.keys(directTurn.live?.approvals ?? {}).length > 0) {
      return { botId: directBot.id, actor: directBot.name, tone: 'waiting', status: tr('{name} pide permiso', { name: directBot.name }), stoppable: true };
    }
    if (directAsks) {
      const helperName = nameOf(directAsks.toBotId);
      if (Object.keys(flow.liveOf(directAsks.childTaskId)?.approvals ?? {}).length > 0) {
        return { botId: directAsks.toBotId, actor: helperName, tone: 'waiting', status: tr('{name} pide permiso', { name: helperName }), stoppable: true };
      }
      return { botId: directBot.id, actor: directBot.name, tone: 'running', status: tr('{name} consultando a {helper}…', { name: directBot.name, helper: helperName }), stoppable: true };
    }
    return { botId: directBot.id, actor: directBot.name, tone: 'running', status: tr('{name} trabajando…', { name: directBot.name }), stoppable: true };
  })() : null;
  const bar = teamBar ?? directBar;
  const barAvatar = bar
    ? (bar.botId === LEADER_ID ? leaderBuddy : (botById.get(bar.botId)?.avatar ?? leaderBuddy))
    : leaderBuddy;

  const workOf = (taskId: string | null | undefined, live?: BotLive) => [
    ...(roomThread?.turns ?? []).filter((turn) => turn.taskId === taskId && turn.messageId !== live?.messageId).flatMap((turn) => turn.items),
    ...(live?.items ?? []),
  ];
  const openArtifact = (botId: string, path: string, roomRef?: { roomId: string; runId: string }) => {
    if (isPreviewableArtifact(path)) onOpenArtifact(botId, path, roomRef);
    else void act(() => botsApi.reveal(botId, path, roomRef));
  };
  /** En qué anda el consultado: su turno, lo que consulta él o por qué aún no ha empezado. */
  const helperStatus = (del: BotDelegation): string => {
    const turn = flow.liveOf(del.childTaskId);
    if (turn) return Object.keys(turn.approvals).length ? tr('Pide permiso') : liveLine(turn.items);
    const next = flow.waitingFor(del.childTaskId);
    if (next) return tr('Esperando la respuesta de {name}…', { name: nameOf(next.toBotId) });
    const helper = summaries.find((b) => b.bot.id === del.toBotId);
    if (!helper?.task) return tr('Pensando…');
    if (helper.task.id !== del.childTaskId) return tr('En cola');
    return helper.task.state === 'running' ? tr('Pensando…') : taskLine(helper.task, helper.bot);
  };
  const consultsOf = (taskId: string | null | undefined): ReactNode[] => (taskId ? flow.consults.get(taskId) ?? [] : []).map((del) => (
    <RoomConsult
      key={del.id}
      delegation={del}
      from={botById.get(del.fromBotId)}
      to={botById.get(del.toBotId)}
      status={helperStatus(del)}
      nested={consultsOf(del.childTaskId)}
      onOpenArtifact={openArtifact}
    />
  ));
  /** Permisos que piden los consultados de una tarea, también si uno consultó a otro. */
  const helperApprovals = (taskId: string | null | undefined): ReactNode[] => {
    const del = flow.waitingFor(taskId);
    if (!del) return [];
    const own = Object.entries(flow.liveOf(del.childTaskId)?.approvals ?? {})
      .map(([id, info]) => <Approval key={id} id={id} info={info} botName={nameOf(del.toBotId)} />);
    return [...own, ...helperApprovals(del.childTaskId)];
  };
  /** Lo que hizo un bot en un encargo de la sala: sus pasos y la ayuda que pidió a otros. */
  const work = (bot: Bot, taskId: string | null | undefined, turn?: BotLive, live = !!turn) => (
    <WorkSteps
      botId={bot.id}
      items={workOf(taskId, turn)}
      workDir={summaries.find((b) => b.bot.id === bot.id)?.workDir}
      consults={consultsOf(taskId)}
      live={live}
      onOpenArtifact={(path) => openArtifact(bot.id, path)}
    />
  );

  /** Ajustar una propuesta es escribirle al Líder: destinatario listo y cursor en el compositor. */
  const askLeader = () => {
    useBots.getState().setRoomDraft(room.id, { recipientBotId: null });
    inputRef.current?.focus();
  };

  const lastSpeakerId = useMemo(() => {
    const allowed = new Set(principals.map((b) => b.id));
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].senderKind === 'bot' && messages[i].botId && allowed.has(messages[i].botId!)) {
        return messages[i].botId!;
      }
    }
    return principals[0]?.id ?? members[0]?.id ?? null;
  }, [messages, principals, members]);

  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stuck = useRef(true);
  const [showJump, setShowJump] = useState(false);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (stuck.current) {
      el.scrollTop = el.scrollHeight;
      setShowJump(false);
    } else {
      const next = shouldShowJumpBottom(el);
      setShowJump((prev) => (prev === next ? prev : next));
    }
  }, [messages.length, delegations.length, flow, sending, teamRun?.state, teamRun?.handoffCount, timeline.length, bar?.status]);

  const scrollToBottom = () => {
    const el = scroller.current;
    if (!el) return;
    stuck.current = true;
    setShowJump(false);
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  };

  const stopActive = async () => {
    if (stoppingRun) return;
    setStoppingRun(true);
    await act(async () => {
      if (teamBar) {
        await botsApi.stopRoomTeamRun(room.id);
      } else if (directBar) {
        await botsApi.stop(directBar.botId);
      }
      await useBots.getState().loadRoomThread();
      await useBots.getState().load();
    });
    setStoppingRun(false);
  };

  // Estado estable en la cabecera: nunca duplica el progreso en vivo (evita el triple indicador).
  const statusLine = globalPaused
    ? tr('Autonomía en pausa')
    : needs
      ? tr('{name} pide permiso', { name: botById.get(needs)?.name ?? tr('Bot') })
      : isTeamRoom
        ? tr('Modo equipo · {n} bots', { n: members.length })
        : tr('{n} bots', { n: members.length });

  // Evita duplicar la burbuja optimista si el mensaje ya llegó en `messages`.
  const showSendingBubble = !!sending && !(
    messages.at(-1)?.senderKind === 'user'
    && messages.at(-1)?.content.trim() === sending.text.trim()
  );

  return (
    <section className="bt bt-room surface-panel" aria-label={tr('Sala {name}', { name: room.name })}>
      <header className="bt-head" data-moment={needs ? 'needs' : flow.turns.length || activeRun || leaderLive ? 'working' : 'free'}>
        <div className="bt-head-left">
          <button type="button" className="btn-icon bt-back" aria-label={tr('Volver a bots')} onClick={onBack}>
            <ChevronLeft size={17} aria-hidden />
          </button>
        </div>

        <button
          type="button"
          className="bt-identity bt-room-identity"
          aria-expanded={inspector}
          aria-label={tr('Abrir ficha de la sala {name}', { name: room.name })}
          onClick={onInspector}
        >
          <AvatarStack
            bots={members}
            leader={isTeamRoom ? { avatar: leaderBuddy, name: leaderTitle, mood: currentLeaderMood } : null}
            size={32}
            max={4}
          />
          <span className="bt-identity-meta">
            <span className="bt-identity-pill">
              <h1>{room.name}</h1>
            </span>
            <span className="bt-identity-status">{statusLine}</span>
          </span>
        </button>

        <div className="bt-head-right" />
      </header>

      <div
        ref={scroller}
        className="bt-scroll"
        role="log"
        aria-live="off"
        tabIndex={0}
        aria-label={tr('Mensajes de la sala')}
        onScroll={(event) => {
          const el = event.currentTarget;
          const near = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
          stuck.current = near;
          const next = shouldShowJumpBottom(el);
          setShowJump((prev) => (prev === next ? prev : next));
        }}
      >
        <div className="bt-list">
          {!roomThread && (loadError !== null
            ? <LoadError title={tr('No se pudo cargar la sala')} detail={loadError} onRetry={() => useBots.getState().loadRoomThread()} />
            : <LoadingState label={tr('Cargando la sala…')} />)}

          {roomThread && !timeline.length && !sending && !leaderLive && (
            <article className="bt-msg bt-welcome selectable" data-role="bot">
              <p>
                {isTeamRoom
                  ? tr('Equipo listo con {names}. Escribe el encargo y el Líder lo reparte, o menciona a alguien con @.', {
                      names: members.map((m) => m.name).join(', '),
                    })
                  : tr('Sala lista con {names}. Menciona a alguien con @ o elige abajo quién responde.', {
                      names: members.map((m) => m.name).join(', '),
                    })}
              </p>
            </article>
          )}

          {timeline.map((entry, at) => {
            if (entry.kind === 'leader') {
              const said = entry.message;
              const failed = said.status === 'error' || (Boolean(said.error) && !said.content.trim()) || Boolean(said.planError);
              const waitingPlan = Boolean(said.plan) && leader?.appliedMessageId !== said.id;
              const roomRef = said.runId ? { roomId: room.id, runId: said.runId } : undefined;
              return (
                <div key={said.id} className="room-entry">
                  {said.role === 'assistant' ? (
                    <div
                      className="room-bot-msg room-leader-msg"
                      style={{ '--bot': BUDDY_COLORS[leaderBuddy.color] } as CSSProperties}
                    >
                      <LeaderSender
                        avatar={leaderBuddy}
                        name={leaderTitle}
                        at={said.createdAt}
                        mood={failed ? 'error' : waitingPlan ? 'waiting' : 'idle'}
                      />
                      <AssistantBubble
                        message={said}
                        existing
                        applied={leader?.appliedMessageId === said.id}
                        applying={applying}
                        busy={applying || !!leaderLive || !!activeRun}
                        hasModel={!!defaultModel}
                        modelName={defaultModel ? modelLabel(models, defaultModel) : ''}
                        defaultLevel={levelName(globalSettings.defaultPermission)}
                        onApply={() => void applyTeam(said.id)}
                        onAdjust={askLeader}
                        onFix={(reason) => useBots.getState().setRoomDraft(room.id, { text: tr('Corrige la propuesta: {reason}', { reason }), recipientBotId: null })}
                      />
                      {said.artifacts && said.artifacts.length > 0 && (
                        <div className="del-artifacts" aria-label={tr('Archivos generados')}>
                          {said.artifacts.map((art) => {
                            const name = art.path.split('/').pop() ?? art.path;
                            return (
                              <button
                                key={`${art.botId}-${art.path}`}
                                type="button"
                                className="del-artifact-chip"
                                onClick={() => openArtifact(art.botId, art.path, roomRef)}
                              >
                                {artifactIcon(art.path)}
                                <span>{name}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <AssistantBubble
                      message={said}
                      existing
                      turnBreak={at > 0}
                      applied={false}
                      applying={false}
                      busy
                      hasModel={false}
                      modelName=""
                      defaultLevel=""
                      onApply={() => undefined}
                      onFix={() => undefined}
                    />
                  )}
                </div>
              );
            }
            const idx = entry.index;
            const msg = entry.message;
            const author = msg.botId ? botById.get(msg.botId) : undefined;
            const closes = !!msg.taskId && messages.findLastIndex((m) => m.taskId === msg.taskId) === idx;
            const msgRoomRef = msg.senderKind === 'system' && teamRun?.runDir ? { roomId: room.id, runId: teamRun.id } : undefined;
            return (
              <div key={msg.id} className="room-entry">
                <RoomBubble
                  message={msg}
                  bot={author}
                  turnBreak={at > 0 && msg.senderKind === 'user'}
                  work={!isTeamRoom && author && closes ? work(author, msg.taskId) : null}
                  roomRef={msgRoomRef}
                  onJumpToBot={onJumpToBot}
                  onOpenArtifact={openArtifact}
                />
                {closes && flow.pending.get(msg.taskId!)?.map((del) => (
                  <DelegationCard
                    key={del.id}
                    delegation={del}
                    bots={allBots}
                    onJumpToBot={onJumpToBot}
                    onOpenArtifact={onOpenArtifact}
                  />
                ))}
              </div>
            );
          })}

          {!isTeamRoom && flow.orphan.map((del) => (
            <DelegationCard
              key={del.id}
              delegation={del}
              bots={allBots}
              onJumpToBot={onJumpToBot}
              onOpenArtifact={onOpenArtifact}
            />
          ))}

          {showSendingBubble && (
            <div className="room-entry">
              <article className="bt-msg bt-sending" data-role="user" data-turn={timeline.length > 0 || undefined} aria-label={tr('Tú')}>
                {sending.text && <p className="selectable">{sending.text}</p>}
                {sending.files.length > 0 && (
                  <ul className="bubble-files">
                    {sending.files.map((path) => (
                      <li key={path}><Paperclip size={11} aria-hidden /> {basename(path)}</li>
                    ))}
                  </ul>
                )}
              </article>
            </div>
          )}

          {isTeamRoom ? (
            /* Modo Equipo minimalista: en el hilo nunca se renderizan pasos internos ni respuestas intermedias;
               solo permisos pendientes (`<Approval>`) cuando requieren intervención del usuario. */
            flow.turns.map(({ bot: botId, live, taskId }) => {
              const bot = botById.get(botId);
              if (!bot) return null;
              const approvals = [
                ...Object.entries(live?.approvals ?? {}).map(([id, info]) => <Approval key={id} id={id} info={info} botName={bot.name} />),
                ...helperApprovals(taskId),
              ];
              if (!approvals.length) return null;
              return (
                <div
                  key={bot.id}
                  className="room-live-turn"
                  style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
                >
                  <RoomSender bot={bot} mood="waiting" onJumpToBot={onJumpToBot} />
                  {approvals}
                </div>
              );
            })
          ) : (
            flow.turns.map(({ bot: botId, live, taskId }) => {
              const bot = botById.get(botId);
              if (!bot) return null;
              const answer = live?.items.length ? layoutTurn(live.items, true).answer?.text : null;
              const text = withoutReply(answer ?? '', true);
              const asks = flow.waitingFor(taskId);
              const approvals = [
                ...Object.entries(live?.approvals ?? {}).map(([id, info]) => <Approval key={id} id={id} info={info} botName={bot.name} />),
                ...helperApprovals(taskId),
              ];
              return (
                <div
                  key={bot.id}
                  className="room-live-turn"
                  style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
                >
                  <RoomSender bot={bot} mood={approvals.length ? 'waiting' : 'working'} onJumpToBot={onJumpToBot} />
                  {work(bot, taskId, live, true)}
                  {text.trim() ? (
                    <article className="bt-msg selectable" data-role="bot">
                      <Markdown text={text} streaming basePath="" />
                    </article>
                  ) : !approvals.length && (
                    <div className="work-inline" role="status">
                      <span className="work-pulse" aria-hidden />
                      <span className="work-inline-text">
                        {live ? liveLine(live.items) : asks ? tr('Esperando la respuesta de {name}…', { name: nameOf(asks.toBotId) }) : tr('Pensando…')}
                      </span>
                    </div>
                  )}
                  {approvals}
                </div>
              );
            })
          )}

          {halted.map(({ bot, task }) => (
            <div
              key={task!.id}
              className="room-live-turn"
              style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
            >
              <RoomSender bot={bot} mood={task!.error ? 'error' : 'waiting'} onJumpToBot={onJumpToBot} />
              {!isTeamRoom && !messages.some((m) => m.taskId === task!.id) && work(bot, task!.id)}
              <TaskPause task={task!} bot={bot} />
            </div>
          ))}
        </div>
      </div>

      <RoomComposer
        room={room}
        inputRef={inputRef}
        members={members}
        principals={principals}
        defaultBotId={lastSpeakerId}
        leaderBuddy={leaderBuddy}
        leaderTitle={leaderTitle}
        leaderMood={currentLeaderMood}
        activeRun={activeRun}
        leaderBusy={!!leaderLive}
        globalPaused={globalPaused}
        bar={bar && <RoomProgress bar={bar} avatar={barAvatar} stopping={stoppingRun} onStop={() => void stopActive()} />}
        showJumpBottom={showJump}
        onJumpBottom={scrollToBottom}
        onSent={() => {
          stuck.current = true;
          setShowJump(false);
          requestAnimationFrame(() => {
            const el = scroller.current;
            if (el) el.scrollTop = el.scrollHeight;
          });
        }}
      />
    </section>
  );
}

/** Línea única y discreta de progreso activo (sin borde de tarjeta ni caja pesada): `<Buddy>` + estado + Detener. */
function RoomProgress({
  bar,
  avatar,
  stopping,
  onStop,
}: {
  bar: TeamRunBar;
  avatar: Avatar;
  stopping: boolean;
  onStop: () => void;
}) {
  const mood: BuddyMood = bar.tone === 'error' ? 'error' : bar.quota ? 'paused' : bar.tone === 'waiting' ? 'waiting' : 'working';
  return (
    <div
      className="room-progress"
      data-tone={bar.tone}
      style={{ '--bot': BUDDY_COLORS[avatar.color] } as CSSProperties}
      aria-label={tr('Estado del equipo')}
    >
      <span className="room-progress-avatar" aria-hidden>
        <Buddy avatar={avatar} variant="avatar" size={20} mood={mood} />
      </span>
      <span className="room-progress-text" role="status">{bar.status}</span>
      {bar.stoppable && (
        <button type="button" className="btn-link room-progress-stop" disabled={stopping} onClick={onStop}>
          <Square size={10} aria-hidden /> {tr('Detener')}
        </button>
      )}
    </div>
  );
}

/** Quién habla en la sala. Al pulsarlo se abre ese bot. */
function RoomSender({ bot, at, mood = 'idle', onJumpToBot }: { bot: Bot; at?: number; mood?: BuddyMood; onJumpToBot: (botId: string) => void }) {
  return (
    <div className="room-sender">
      <button
        type="button"
        className="room-sender-btn"
        onClick={() => onJumpToBot(bot.id)}
        aria-label={tr('Ir a la conversación de {name}', { name: bot.name })}
      >
        <span className="room-sender-avatar">
          <Buddy avatar={bot.avatar} variant="avatar" size={20} mood={mood} still />
        </span>
        <span className="room-sender-name">{bot.name}</span>
      </button>
      {at !== undefined && <time className="room-sender-time">{fmtTime(at)}</time>}
    </div>
  );
}

function RoomBubble({
  message,
  bot,
  turnBreak,
  work,
  roomRef,
  onJumpToBot,
  onOpenArtifact,
}: {
  message: BotRoomMessage;
  bot?: Bot;
  turnBreak: boolean;
  work: ReactNode;
  roomRef?: { roomId: string; runId: string };
  onJumpToBot: (botId: string) => void;
  onOpenArtifact: (botId: string, path: string, roomRef?: { roomId: string; runId: string }) => void;
}) {
  if (message.senderKind === 'user') {
    return (
      <article className="bt-msg" data-role="user" data-turn={turnBreak || undefined} aria-label={tr('Tú')}>
        <p className="selectable">{message.content}</p>
        <time>{fmtTime(message.createdAt)}</time>
      </article>
    );
  }
  if (message.senderKind === 'system') {
    return (
      <div className="room-system-entry">
        <p className="room-system-note" role="status">
          {trBackend(message.content)}
        </p>
        {message.artifacts.length > 0 && (
          <div className="del-artifacts" aria-label={tr('Archivos generados')}>
            {message.artifacts.map((art) => {
              const name = art.path.split('/').pop() ?? art.path;
              return (
                <button
                  key={`${art.botId}-${art.path}`}
                  type="button"
                  className="del-artifact-chip"
                  onClick={() => onOpenArtifact(art.botId, art.path, roomRef)}
                >
                  {artifactIcon(art.path)}
                  <span>{name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }
  const color = bot ? BUDDY_COLORS[bot.avatar.color] : 'var(--text-secondary)';
  return (
    <div className="room-bot-msg" style={{ '--bot': color } as CSSProperties}>
      {bot
        ? <RoomSender bot={bot} at={message.createdAt} onJumpToBot={onJumpToBot} />
        : <div className="room-sender"><time className="room-sender-time">{fmtTime(message.createdAt)}</time></div>}
      {work}
      <article className="bt-msg selectable" data-role="bot">
        <Markdown text={withoutReply(message.content)} streaming={false} basePath="" />
      </article>
      {message.artifacts.length > 0 && (
        <div className="del-artifacts" aria-label={tr('Archivos generados')}>
          {message.artifacts.map((art) => {
            const name = art.path.split('/').pop() ?? art.path;
            return (
              <button
                key={`${art.botId}-${art.path}`}
                type="button"
                className="del-artifact-chip"
                onClick={() => onOpenArtifact(art.botId, art.path)}
              >
                {artifactIcon(art.path)}
                <span>{name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RoomComposer({
  room,
  inputRef,
  members,
  principals,
  defaultBotId,
  leaderBuddy,
  leaderTitle,
  leaderMood,
  activeRun,
  leaderBusy,
  globalPaused,
  bar,
  showJumpBottom,
  onJumpBottom,
  onSent,
}: {
  room: BotRoom;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  members: readonly Bot[];
  principals: readonly Bot[];
  defaultBotId: string | null;
  leaderBuddy: Avatar;
  leaderTitle: string;
  leaderMood: BuddyMood;
  activeRun: BotRoomTeamRun | null;
  /** El Líder está respondiendo: no se le puede escribir hasta que acabe. */
  leaderBusy: boolean;
  globalPaused: boolean;
  bar: ReactNode;
  showJumpBottom: boolean;
  onJumpBottom: () => void;
  onSent: () => void;
}) {
  const { text, files, recipientBotId } = useBots((s) => roomDraftOf(s, room.id));
  const setRoomDraft = useBots((s) => s.setRoomDraft);
  const setRoomSending = useBots((s) => s.setRoomSending);
  const act = useBots((s) => s.act);
  const pickerRef = useRef<HTMLButtonElement>(null);
  const pickerId = useId();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [busy, setBusy] = useState(false);

  const isTeamRoom = room.mode === 'team';
  const pausedForUser = activeRun?.state === 'paused'
    && (activeRun.pauseReason === 'question'
      || activeRun.pauseReason === 'handoff_limit'
      || activeRun.pauseReason === 'invalid_target'
      || activeRun.pauseReason === 'retry_limit'
      || (activeRun.pauseReason === 'quota' && activeRun.currentBotId === LEADER_ID));
  const teamRunning = !!activeRun && !pausedForUser;

  const mentionMatch = useMemo(() => findMentionQuery(text, cursor), [text, cursor]);
  const mentionOptions = useMemo(
    () => (mentionMatch ? filterMentionOptions(members, mentionMatch.query, true) : []),
    [members, mentionMatch],
  );
  useEffect(() => { setMentionIdx(0); }, [mentionMatch?.query]);

  // En modo Equipo, sin mención ni bot elegido, responde el Líder; en modo libre, quien habló por última vez.
  const target = useMemo(
    () => roomTarget({ text, members, principals, team: isTeamRoom, chosen: recipientBotId, lastSpeaker: defaultBotId, leaderName: leaderTitle }),
    [text, members, principals, isTeamRoom, recipientBotId, defaultBotId, leaderTitle],
  );
  const hasExplicitMention = target.all || target.mentioned.length > 0;
  const { toLeader, label: targetSummary } = target;
  const pillAvatar = toLeader ? leaderBuddy : target.recipient?.avatar ?? null;

  const insertMention = (option: MentionOption) => {
    if (!mentionMatch) return;
    const next = text.slice(0, mentionMatch.start) + option.insert + text.slice(mentionMatch.end);
    const nextCursor = mentionMatch.start + option.insert.length;
    setRoomDraft(room.id, { text: next });
    setCursor(nextCursor);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const ready = !busy && !teamRunning && !(toLeader && leaderBusy) && (!!text.trim() || files.length > 0) && members.length > 0;

  const send = async () => {
    if (!ready) return;
    const trimmed = text.trim();
    const attached = files.slice();
    const clearSent = () => {
      const left = draftAfterSend(roomDraftOf(useBots.getState(), room.id), { text, files: attached });
      setRoomDraft(room.id, left);
      if (!left.text) setCursor(0);
    };
    setBusy(true);
    if (!globalPaused) {
      setRoomSending(room.id, { text: trimmed, files: attached, at: Date.now() });
    }
    onSent();
    const ok = await act(async () => {
      // Una mención en el texto manda sobre el selector: la resuelve el motor de la sala.
      await botsApi.sendRoomMessage(room.id, trimmed, attached, target.recipientId);
      await useBots.getState().loadRoomThread();
      await useBots.getState().load();
    });
    if (ok) {
      clearSent();
    } else {
      setRoomSending(room.id, null);
    }
    setBusy(false);
  };

  const attach = () => void act(async () => {
    const picked = await api.pickAttachments(tr('Adjuntar archivos'));
    if (picked.length) setRoomDraft(room.id, { files: [...new Set([...files, ...picked])] });
  });

  return (
    <footer className="bt-foot">
      <div className="bt-foot-inner">
        {showJumpBottom && (
          <button
            type="button"
            className="bt-jump-bottom"
            aria-label={tr('Ir al último mensaje')}
            onClick={onJumpBottom}
          >
            <ArrowDown size={14} aria-hidden />
            <span>{tr('Último mensaje')}</span>
          </button>
        )}
        {globalPaused && (
          <p className="bt-note">{tr('Pausa global activa. Los mensajes en sala esperarán a que la reanudes.')}</p>
        )}
        {bar}
        <div className="bt-composer-wrap">
          {mentionOptions.length > 0 && (
            <MentionAutocomplete
              options={mentionOptions}
              activeIndex={Math.min(mentionIdx, mentionOptions.length - 1)}
              onHover={setMentionIdx}
              onSelect={insertMention}
            />
          )}
          <div className="composer bt-composer">
            {files.length > 0 && (
              <ul className="bubble-files">
                {files.map((path) => (
                  <li key={path}>
                    <Paperclip size={11} aria-hidden /> {basename(path)}
                    <button
                      type="button"
                      aria-label={tr('Quitar {path}', { path: basename(path) })}
                      onClick={() => setRoomDraft(room.id, { files: files.filter((f) => f !== path) })}
                    >
                      <X size={11} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <textarea
              ref={inputRef}
              className="composer-input"
              rows={1}
              value={text}
              aria-label={tr('Mensaje para la sala {name}', { name: room.name })}
              placeholder={
                pausedForUser && toLeader
                  ? tr('Responde para continuar el encargo…')
                  : toLeader
                    ? tr('Escribe al Líder o menciona @bot…')
                    : tr('Escribe en {room} o menciona @bot / @todos…', { room: room.name })
              }
              onChange={(event) => {
                setRoomDraft(room.id, { text: event.target.value });
                setCursor(event.target.selectionStart ?? event.target.value.length);
              }}
              onClick={(event) => setCursor(event.currentTarget.selectionStart ?? 0)}
              // Escape acaba de cerrar las menciones: recolocar el cursor al soltarla las reabriría.
              onKeyUp={(event) => { if (event.key !== 'Escape') setCursor(event.currentTarget.selectionStart ?? 0); }}
              onKeyDown={(event) => {
                if (mentionOptions.length > 0) {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setMentionIdx((i) => (i + 1) % mentionOptions.length);
                    return;
                  }
                  if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setMentionIdx((i) => (i - 1 + mentionOptions.length) % mentionOptions.length);
                    return;
                  }
                  if (event.key === 'Enter' || event.key === 'Tab') {
                    event.preventDefault();
                    insertMention(mentionOptions[Math.min(mentionIdx, mentionOptions.length - 1)]);
                    return;
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setCursor(-1);
                    return;
                  }
                }
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                void send();
              }}
            />
            <div className="composer-bar bt-bar">
              <div className="bt-bar-left">
                <button type="button" className="btn-icon composer-attach" aria-label={tr('Adjuntar archivos')} onClick={attach}>
                  <Paperclip size={16} aria-hidden />
                </button>
                {hasExplicitMention ? (
                  <span className="room-target-pill" data-explicit="true">{targetSummary}</span>
                ) : targetSummary && (
                  <>
                    <button
                      ref={pickerRef}
                      type="button"
                      className="room-target-pill"
                      aria-haspopup="menu"
                      aria-expanded={pickerOpen}
                      aria-controls={pickerOpen ? pickerId : undefined}
                      onClick={() => setPickerOpen((v) => !v)}
                    >
                      {pillAvatar && (
                        <span
                          className="room-target-avatar"
                          aria-hidden
                          style={{ '--bot': BUDDY_COLORS[pillAvatar.color] } as CSSProperties}
                        >
                          <Buddy avatar={pillAvatar} variant="avatar" size={16} mood={toLeader ? leaderMood : 'idle'} still />
                        </span>
                      )}
                      <span>{targetSummary}</span>
                      <ChevronDown size={12} aria-hidden />
                    </button>
                    <Popover
                      open={pickerOpen}
                      onClose={() => setPickerOpen(false)}
                      anchor={pickerRef.current}
                      placement="top-start"
                      width={210}
                      menuId={pickerId}
                      ariaLabel={tr('Elegir bot destinatario')}
                    >
                      {isTeamRoom && (
                        <MenuItem
                          icon={<Buddy avatar={leaderBuddy} variant="avatar" size={16} mood={leaderMood} still />}
                          label={leaderTitle}
                          onSelect={() => {
                            setRoomDraft(room.id, { recipientBotId: null });
                            setPickerOpen(false);
                          }}
                        />
                      )}
                      {members.map((m) => (
                        <MenuItem
                          key={m.id}
                          icon={<Buddy avatar={m.avatar} variant="avatar" size={16} mood="idle" still />}
                          label={m.name}
                          onSelect={() => {
                            setRoomDraft(room.id, { recipientBotId: m.id });
                            setPickerOpen(false);
                          }}
                        />
                      ))}
                    </Popover>
                  </>
                )}
              </div>
              <button type="button" className="send-btn bt-send" disabled={!ready} aria-label={tr('Enviar')} onClick={() => void send()}>
                <ArrowUp size={17} aria-hidden />
              </button>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
