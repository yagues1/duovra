import { ArrowDown, ArrowUp, ArrowUpRight, ChevronDown, ChevronLeft, FileCode2, FileSpreadsheet, FileText, Paperclip, Play, Square, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { botsApi, type Bot, type BotDelegation, type BotLive, type BotRoom, type BotRoomMessage, type BotRoomThread as RoomThreadData, type BotRoomWorkflowRun } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { canContinue, extractMentionedBots, findMentionQuery, isPreviewableArtifact, isRoomTask, liveLine, roomNeeds, withoutReply, workflowBar, type WorkflowBar } from '../../lib/bots/present';
import { layoutTurn } from '../../lib/turnActivity';
import { basename, fmtTime } from '../../lib/format';
import { api } from '../../lib/ipc';
import { roomDraftOf, useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { Markdown } from '../chat/Markdown';
import { MenuItem, Popover } from '../ui/Popover';
import { shouldShowJumpBottom } from './BotThread';
import { Buddy, type BuddyMood } from './Buddy';
import { DelegationCard } from './DelegationCard';
import { filterMentionOptions, MentionAutocomplete, type MentionOption } from './MentionAutocomplete';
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

/** Avatares circulares solapados con recorte `<clipPath>` estricto. */
export function AvatarStack({ bots, size = 26, max = 4 }: { bots: readonly Bot[]; size?: number; max?: number }) {
  const shown = bots.slice(0, max);
  const extra = bots.length - shown.length;
  return (
    <span className="room-avatar-stack" aria-hidden>
      {shown.map((bot, idx) => (
        <span
          key={bot.id}
          className="room-avatar-item"
          style={{
            '--bot': BUDDY_COLORS[bot.avatar.color],
            width: size,
            height: size,
            zIndex: shown.length - idx,
          } as CSSProperties}
        >
          <Buddy avatar={bot.avatar} variant="avatar" size={size} mood="idle" still />
        </span>
      ))}
      {extra > 0 && (
        <span className="room-avatar-extra" style={{ width: size, height: size }}>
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
  onOpenArtifact: (botId: string, path: string) => void;
  onBack: () => void;
}) {
  useTr();
  const globalPaused = useBots((s) => s.globalPaused);
  const sending = useBots((s) => s.roomSending[room.id]);
  const act = useBots((s) => s.act);
  const summaries = useBots((s) => s.bots);
  const needs = roomNeeds(room, summaries, liveMap);
  const botById = useMemo(() => new Map(allBots.map((b) => [b.id, b])), [allBots]);
  const members = useMemo(
    () => room.memberIds.map((id) => botById.get(id)).filter((b): b is Bot => !!b),
    [room.memberIds, botById],
  );
  const messages = roomThread?.messages ?? [];
  const delegations = roomThread?.delegations ?? [];
  const workflowRun = roomThread?.workflowRun ?? null;
  const activeWorkflow = workflowRun && (workflowRun.state === 'running' || workflowRun.state === 'paused') ? workflowRun : null;
  const [stoppingWf, setStoppingWf] = useState(false);
  const stepBotId = workflowRun?.steps[Math.min(workflowRun.currentStepIndex, workflowRun.steps.length - 1)]?.botId ?? '';
  const bar = workflowBar(workflowRun, { messages, live: liveMap[stepBotId], summary: summaries.find((b) => b.bot.id === stepBotId) });

  // Bots trabajando ahora mismo dentro de esta sala.
  const activeLive = useMemo(() => {
    const out: Array<{ bot: Bot; live: BotLive; taskId: string | undefined }> = [];
    for (const m of members) {
      const l = liveMap[m.id];
      if (l?.roomId !== room.id) continue;
      // Si la sala se abrió con el turno empezado, la tarea se sabe por la lista de turnos.
      out.push({ bot: m, live: l, taskId: l.taskId ?? roomThread?.turns?.find((turn) => turn.messageId === l.messageId)?.taskId });
    }
    return out;
  }, [members, liveMap, room.id, roomThread?.turns]);

  // Encargos de la sala que se pararon y esperan una decisión: se resuelven aquí mismo.
  const halted = summaries.filter(({ bot, task }) => task && room.memberIds.includes(bot.id) && isRoomTask(task, room.id) && canContinue(task, liveMap[bot.id]));

  const workOf = (taskId: string | null | undefined, live?: BotLive) => [
    ...(roomThread?.turns ?? []).filter((turn) => turn.taskId === taskId && turn.messageId !== live?.messageId).flatMap((turn) => turn.items),
    ...(live?.items ?? []),
  ];
  const openArtifact = (botId: string, path: string) => {
    if (isPreviewableArtifact(path)) onOpenArtifact(botId, path);
    else void act(() => botsApi.reveal(botId, path));
  };
  /** Lo que hizo un bot en un encargo de la sala: sus pasos y las consultas que hizo a otros. */
  const work = (bot: Bot, taskId: string | null | undefined, live?: BotLive) => (
    <WorkSteps
      botId={bot.id}
      items={workOf(taskId, live)}
      workDir={summaries.find((b) => b.bot.id === bot.id)?.workDir}
      consults={taskId ? delegationsByTask.consults.get(taskId) : undefined}
      bots={allBots}
      live={!!live}
      onOpenArtifact={(path) => openArtifact(bot.id, path)}
    />
  );

  const lastSpeakerId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].senderKind === 'bot' && messages[i].botId && botById.has(messages[i].botId!)) {
        return messages[i].botId!;
      }
    }
    return members[0]?.id ?? null;
  }, [messages, botById, members]);

  // Una consulta es un paso del bot que la hizo. Con tarjeta propia solo queda la que espera confirmación
  // y la que no tiene aún un turno al que unirse.
  const delegationsByTask = useMemo(() => {
    const consults = new Map<string, BotDelegation[]>();
    const pending = new Map<string, BotDelegation[]>();
    const orphan: BotDelegation[] = [];
    const add = (map: Map<string, BotDelegation[]>, del: BotDelegation) => map.set(del.parentTaskId, [...(map.get(del.parentTaskId) ?? []), del]);
    const said = new Set(messages.map((m) => m.taskId).filter((id): id is string => !!id));
    const working = new Set(activeLive.map(({ taskId }) => taskId).filter((id): id is string => !!id));
    for (const del of delegations) {
      if (del.status === 'pending_confirm' && said.has(del.parentTaskId)) add(pending, del);
      else if (del.status !== 'pending_confirm' && (said.has(del.parentTaskId) || working.has(del.parentTaskId))) add(consults, del);
      else orphan.push(del);
    }
    return { consults, pending, orphan };
  }, [delegations, messages, activeLive]);

  const scroller = useRef<HTMLDivElement>(null);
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
  }, [messages.length, delegations.length, activeLive, sending, workflowRun?.state, workflowRun?.currentStepIndex]);

  const scrollToBottom = () => {
    const el = scroller.current;
    if (!el) return;
    stuck.current = true;
    setShowJump(false);
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  };

  const stopWorkflow = async () => {
    if (stoppingWf) return;
    setStoppingWf(true);
    await act(async () => {
      await botsApi.stopRoomWorkflow(room.id);
      await useBots.getState().loadRoomThread();
      await useBots.getState().load();
    });
    setStoppingWf(false);
  };

  const statusLine = globalPaused
    ? tr('Autonomía en pausa')
    : needs
      ? tr('{name} pide permiso', { name: botById.get(needs)?.name ?? tr('Bot') })
      : activeWorkflow
        ? activeWorkflow.state === 'paused' ? tr('Flujo en pausa') : tr('Flujo en marcha')
        : activeLive.length > 0
          ? tr('{name} trabajando…', { name: activeLive[0].bot.name })
          : room.mode === 'workflow' && (room.workflow?.length ?? 0) > 0
            ? tr('Flujo de {n} pasos', { n: room.workflow!.length })
            : tr('{n} bots', { n: members.length });

  return (
    <section className="bt bt-room surface-panel" aria-label={tr('Sala {name}', { name: room.name })}>
      <header className="bt-head" data-moment={needs ? 'needs' : activeLive.length ? 'working' : 'free'}>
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
          <AvatarStack bots={members} size={32} max={5} />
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
          {!messages.length && !sending && (
            <article className="bt-msg bt-welcome selectable" data-role="bot">
              <p>
                {tr('Sala lista con {names}. Menciona @NombreBot o @todos, o elige quién responde abajo.', {
                  names: members.map((m) => m.name).join(', '),
                })}
              </p>
            </article>
          )}

          {messages.map((msg, idx) => {
            // Lo que hizo va con su último mensaje: un encargo publica una respuesta.
            const author = msg.botId ? botById.get(msg.botId) : undefined;
            const closes = !!msg.taskId && messages.findLastIndex((m) => m.taskId === msg.taskId) === idx;
            return (
              <div key={msg.id} className="room-entry">
                <RoomBubble
                  message={msg}
                  bot={author}
                  turnBreak={idx > 0 && msg.senderKind === 'user'}
                  work={author && closes ? work(author, msg.taskId) : null}
                  onJumpToBot={onJumpToBot}
                  onOpenArtifact={openArtifact}
                />
                {closes && delegationsByTask.pending.get(msg.taskId!)?.map((del) => (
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

          {delegationsByTask.orphan.map((del) => (
            <DelegationCard
              key={del.id}
              delegation={del}
              bots={allBots}
              onJumpToBot={onJumpToBot}
              onOpenArtifact={onOpenArtifact}
            />
          ))}

          {sending && !activeLive.length && (
            <div className="work-flow">
              <div className="work-inline" role="status">
                <span className="work-pulse" aria-hidden />
                <span className="work-inline-text">{tr('Enviando a la sala…')}</span>
              </div>
            </div>
          )}

          {activeLive.map(({ bot, live, taskId }) => {
            const answer = live.items.length ? layoutTurn(live.items, true).answer?.text : null;
            const text = withoutReply(answer ?? '', true);
            const approvals = Object.entries(live.approvals);
            return (
              <div
                key={bot.id}
                className="room-live-turn"
                style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
              >
                <RoomSender bot={bot} mood={approvals.length ? 'waiting' : 'working'} onJumpToBot={onJumpToBot} />
                {work(bot, taskId, live)}
                {text.trim() ? (
                  <article className="bt-msg selectable" data-role="bot">
                    <Markdown text={text} streaming basePath="" />
                  </article>
                ) : !approvals.length && (
                  <div className="work-inline" role="status">
                    <span className="work-pulse" aria-hidden />
                    <span className="work-inline-text">{liveLine(live.items)}</span>
                  </div>
                )}
                {approvals.map(([id, info]) => <Approval key={id} id={id} info={info} botName={bot.name} />)}
              </div>
            );
          })}

          {halted.map(({ bot, task }) => (
            <div
              key={task!.id}
              className="room-live-turn"
              style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
            >
              <RoomSender bot={bot} mood={task!.error ? 'error' : 'waiting'} onJumpToBot={onJumpToBot} />
              {!messages.some((m) => m.taskId === task!.id) && work(bot, task!.id)}
              <TaskPause task={task!} bot={bot} />
            </div>
          ))}
        </div>
      </div>

      <RoomComposer
        room={room}
        members={members}
        defaultBotId={lastSpeakerId}
        activeWorkflow={activeWorkflow}
        globalPaused={globalPaused}
        bar={bar && <WorkflowLine bar={bar} name={botById.get(bar.botId)?.name ?? tr('Bot')} stopping={stoppingWf} onStop={() => void stopWorkflow()} />}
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

/** Progreso del flujo en una línea: en qué paso va, quién lo hace, qué está pasando y cómo detenerlo. */
function WorkflowLine({ bar, name, stopping, onStop }: { bar: WorkflowBar; name: string; stopping: boolean; onStop: () => void }) {
  return (
    <section className="wf-line" data-tone={bar.tone} aria-label={tr('Progreso del flujo')}>
      <span className="wf-track" aria-hidden>
        {Array.from({ length: bar.total }, (_, i) => (
          <i key={i} data-state={i < bar.done ? 'done' : i === bar.step - 1 ? 'current' : undefined} />
        ))}
      </span>
      <strong>{tr('Paso {step}/{total} · {name}', { step: bar.step, total: bar.total, name })}</strong>
      <span className="wf-status" role="status">{bar.status}</span>
      {bar.stoppable && (
        <button type="button" className="btn-link wf-stop" disabled={stopping} onClick={onStop}>
          <Square size={10} aria-hidden /> {tr('Detener flujo')}
        </button>
      )}
    </section>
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
        <ArrowUpRight size={11} className="room-sender-open" aria-hidden />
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
  onJumpToBot,
  onOpenArtifact,
}: {
  message: BotRoomMessage;
  bot?: Bot;
  turnBreak: boolean;
  work: ReactNode;
  onJumpToBot: (botId: string) => void;
  onOpenArtifact: (botId: string, path: string) => void;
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
      <p className="room-system-note" role="status">
        {message.content}
      </p>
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
  members,
  defaultBotId,
  activeWorkflow,
  globalPaused,
  bar,
  showJumpBottom,
  onJumpBottom,
  onSent,
}: {
  room: BotRoom;
  members: readonly Bot[];
  defaultBotId: string | null;
  activeWorkflow: BotRoomWorkflowRun | null;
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
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pickerRef = useRef<HTMLButtonElement>(null);
  const pickerId = useId();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const hasWorkflowSteps = (room.workflow?.length ?? 0) > 0;
  const [workflowToggle, setWorkflowToggle] = useState<boolean>(room.mode === 'workflow' && hasWorkflowSteps);
  useEffect(() => {
    setWorkflowToggle(room.mode === 'workflow' && hasWorkflowSteps);
  }, [room.id, room.mode, hasWorkflowSteps]);

  const pausedForQuestion = activeWorkflow?.state === 'paused' && activeWorkflow.pauseReason === 'question';
  const workflowRunning = !!activeWorkflow && !pausedForQuestion;
  const useWorkflow = hasWorkflowSteps && workflowToggle && !pausedForQuestion;

  const mentionMatch = useMemo(() => findMentionQuery(text, cursor), [text, cursor]);
  const mentionOptions = useMemo(
    () => (mentionMatch ? filterMentionOptions(members, mentionMatch.query, true) : []),
    [members, mentionMatch],
  );
  useEffect(() => { setMentionIdx(0); }, [mentionMatch?.query]);

  const effectiveRecipientId = (recipientBotId && members.some((m) => m.id === recipientBotId))
    ? recipientBotId
    : (defaultBotId && members.some((m) => m.id === defaultBotId) ? defaultBotId : members[0]?.id ?? null);
  const effectiveRecipient = members.find((m) => m.id === effectiveRecipientId) ?? members[0];
  const explicitMentions = useMemo(() => extractMentionedBots(text, members), [text, members]);
  const hasExplicitMention = explicitMentions.all || explicitMentions.bots.length > 0;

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

  const ready = !busy && !workflowRunning && (!!text.trim() || files.length > 0) && members.length > 0;

  const send = async () => {
    if (!ready) return;
    const trimmed = text.trim();
    const attached = files.slice();
    setBusy(true);
    if (!globalPaused) {
      setRoomSending(room.id, { text: trimmed, files: attached, at: Date.now() });
    }
    onSent();
    const ok = await act(async () => {
      await botsApi.sendRoomMessage(
        room.id,
        trimmed,
        attached,
        effectiveRecipientId,
        pausedForQuestion ? null : useWorkflow,
      );
      await useBots.getState().loadRoomThread();
      await useBots.getState().load();
    });
    if (ok) {
      setRoomDraft(room.id, { text: '', files: [] });
      setCursor(0);
    } else {
      setRoomSending(room.id, null);
    }
    setBusy(false);
  };

  const attach = () => void act(async () => {
    const picked = await api.pickAttachments(tr('Adjuntar archivos'));
    if (picked.length) setRoomDraft(room.id, { files: [...new Set([...files, ...picked])] });
  });

  const targetSummary = explicitMentions.all
    ? tr('Para: @todos ({n})', { n: explicitMentions.bots.length })
    : explicitMentions.bots.length > 0
      ? tr('Para: {names}', { names: explicitMentions.bots.map((b) => `@${b.name}`).join(', ') })
      : effectiveRecipient
        ? tr('Para: @{name}', { name: effectiveRecipient.name })
        : '';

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
                pausedForQuestion
                  ? tr('Responde para continuar el flujo…')
                  : useWorkflow
                    ? tr('Escribe el encargo para ejecutar el flujo de {n} pasos…', { n: room.workflow?.length ?? 0 })
                    : tr('Escribe en {room} o menciona @bot / @todos…', { room: room.name })
              }
              onChange={(event) => {
                setRoomDraft(room.id, { text: event.target.value });
                setCursor(event.target.selectionStart ?? event.target.value.length);
              }}
              onClick={(event) => setCursor(event.currentTarget.selectionStart ?? 0)}
              onKeyUp={(event) => setCursor(event.currentTarget.selectionStart ?? 0)}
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
                {hasWorkflowSteps && !pausedForQuestion && (
                  <button
                    type="button"
                    className="room-target-pill"
                    data-explicit={useWorkflow ? 'true' : undefined}
                    aria-pressed={useWorkflow}
                    onClick={() => setWorkflowToggle((v) => !v)}
                  >
                    <Play size={11} aria-hidden />
                    <span>{useWorkflow ? tr('Ejecutar flujo ({n})', { n: room.workflow!.length }) : tr('Ejecutar flujo')}</span>
                  </button>
                )}
                {!useWorkflow && !pausedForQuestion && (hasExplicitMention ? (
                  <span className="room-target-pill" data-explicit="true">{targetSummary}</span>
                ) : effectiveRecipient && (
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
                ))}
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
