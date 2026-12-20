import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, FileCode2, FileSpreadsheet, FileText, Paperclip, Play, Square, Workflow, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { botsApi, type Bot, type BotDelegation, type BotLive, type BotRoom, type BotRoomMessage, type BotRoomThread as RoomThreadData, type BotRoomWorkflowRun, type RoomWorkflowVisibility } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { extractMentionedBots, findMentionQuery, isPreviewableArtifact, liveLine, roomNeeds, withoutReply } from '../../lib/bots/present';
import { layoutTurn } from '../../lib/turnActivity';
import { basename, fmtTime } from '../../lib/format';
import { api } from '../../lib/ipc';
import { roomDraftOf, useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { Markdown } from '../chat/Markdown';
import { MenuItem, Popover } from '../ui/Popover';
import { shouldShowJumpBottom } from './BotThread';
import { Buddy } from './Buddy';
import { DelegationCard } from './DelegationCard';
import { filterMentionOptions, MentionAutocomplete, type MentionOption } from './MentionAutocomplete';
import { Approval } from './WorkCard';

function visibilityBadge(v: RoomWorkflowVisibility): string {
  switch (v) {
    case 'original_only': return tr('Solo encargo original');
    case 'previous_step': return tr('Paso anterior');
    case 'selected_steps': return tr('Pasos elegidos');
    case 'all_so_far': return tr('Todo acumulado');
  }
}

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

  // Bots trabajando ahora mismo dentro de esta sala.
  const activeLive = useMemo(() => {
    const out: Array<{ bot: Bot; live: BotLive }> = [];
    for (const m of members) {
      const l = liveMap[m.id];
      if (l && l.roomId === room.id) out.push({ bot: m, live: l });
    }
    return out;
  }, [members, liveMap, room.id]);

  const lastSpeakerId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].senderKind === 'bot' && messages[i].botId && botById.has(messages[i].botId!)) {
        return messages[i].botId!;
      }
    }
    return members[0]?.id ?? null;
  }, [messages, botById, members]);

  // Agrupa delegaciones de la sala por `parentTaskId` para renderizarlas inline tras el mensaje correspondiente.
  const delegationsByTask = useMemo(() => {
    const byTask = new Map<string, BotDelegation[]>();
    const orphan: BotDelegation[] = [];
    const taskIds = new Set(messages.map((m) => m.taskId).filter((id): id is string => !!id));
    for (const del of delegations) {
      if (taskIds.has(del.parentTaskId)) {
        const list = byTask.get(del.parentTaskId) ?? [];
        list.push(del);
        byTask.set(del.parentTaskId, list);
      } else {
        orphan.push(del);
      }
    }
    return { byTask, orphan };
  }, [delegations, messages]);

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
      ? activeWorkflow.state === 'paused'
        ? tr('Flujo en pausa · paso {step}/{total}', {
            step: Math.min(activeWorkflow.currentStepIndex + 1, activeWorkflow.steps.length),
            total: activeWorkflow.steps.length,
          })
        : tr('Flujo · paso {step}/{total}', {
            step: Math.min(activeWorkflow.currentStepIndex + 1, activeWorkflow.steps.length),
            total: activeWorkflow.steps.length,
          })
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

        <div className="bt-head-right">
          {activeWorkflow && (
            <button
              type="button"
              className="btn bt-stop-btn"
              disabled={stoppingWf}
              onClick={() => void stopWorkflow()}
            >
              <Square size={11} aria-hidden /> {tr('Detener flujo')}
            </button>
          )}
        </div>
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
            const attachedDelegations = msg.taskId ? (delegationsByTask.byTask.get(msg.taskId) ?? []) : [];
            return (
              <div key={msg.id} className="room-entry">
                <RoomBubble
                  message={msg}
                  bot={msg.botId ? botById.get(msg.botId) : undefined}
                  turnBreak={idx > 0 && msg.senderKind === 'user'}
                  onJumpToBot={onJumpToBot}
                  onOpenArtifact={(botId, path) => {
                    if (isPreviewableArtifact(path)) onOpenArtifact(botId, path);
                    else void act(() => botsApi.reveal(botId, path));
                  }}
                />
                {attachedDelegations.map((del) => (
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

          {activeWorkflow && (
            <WorkflowProgressCard
              run={activeWorkflow}
              botById={botById}
              stopping={stoppingWf}
              onStop={() => void stopWorkflow()}
            />
          )}

          {sending && !activeLive.length && (
            <div className="work-flow">
              <div className="work-inline" role="status">
                <span className="work-pulse" aria-hidden />
                <span className="work-inline-text">{tr('Enviando a la sala…')}</span>
              </div>
            </div>
          )}

          {activeLive.map(({ bot, live }) => {
            const answer = live.items.length ? layoutTurn(live.items, true).answer?.text : null;
            const text = withoutReply(answer ?? '', true);
            const approvals = Object.entries(live.approvals);
            return (
              <div
                key={bot.id}
                className="room-live-turn"
                style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
              >
                <div className="room-sender">
                  <span className="room-sender-avatar">
                    <Buddy avatar={bot.avatar} variant="avatar" size={20} mood={approvals.length ? 'waiting' : 'working'} still />
                  </span>
                  <span className="room-sender-name">{bot.name}</span>
                </div>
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
        </div>
      </div>

      <RoomComposer
        room={room}
        members={members}
        defaultBotId={lastSpeakerId}
        activeWorkflow={activeWorkflow}
        globalPaused={globalPaused}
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

function WorkflowProgressCard({
  run,
  botById,
  stopping,
  onStop,
}: {
  run: BotRoomWorkflowRun;
  botById: Map<string, Bot>;
  stopping: boolean;
  onStop: () => void;
}) {
  const pausedQuestion = run.state === 'paused' && run.pauseReason === 'question';
  const pausedPerm = run.state === 'paused' && run.pauseReason === 'permission';
  const currentStep = run.steps[run.currentStepIndex];
  const currentBot = currentStep ? botById.get(currentStep.botId) : undefined;
  return (
    <section className="room-wf-banner" data-state={run.state} aria-label={tr('Progreso del flujo')}>
      <div className="room-wf-head">
        <span className="room-wf-title">
          <Workflow size={13} aria-hidden />
          <strong>
            {pausedQuestion
              ? tr('Flujo en pausa · esperando tu respuesta')
              : pausedPerm
                ? tr('Flujo en pausa · esperando permiso')
                : tr('Flujo en marcha · paso {step} de {total}', {
                    step: Math.min(run.currentStepIndex + 1, run.steps.length),
                    total: run.steps.length,
                  })}
          </strong>
        </span>
        <button type="button" className="btn bt-stop-btn" disabled={stopping} onClick={onStop}>
          <Square size={11} aria-hidden /> {tr('Detener flujo')}
        </button>
      </div>
      <ol className="room-wf-steps">
        {run.steps.map((step, idx) => {
          const bot = botById.get(step.botId);
          const done = idx < run.stepOutputs.length;
          const active = idx === run.currentStepIndex && !done;
          return (
            <li
              key={step.id}
              className="room-wf-step"
              data-status={done ? 'done' : active ? run.state : 'pending'}
            >
              <span className="room-wf-step-num" aria-hidden>
                {done ? <Check size={10} /> : idx + 1}
              </span>
              <span className="room-wf-step-name">{bot?.name ?? tr('Bot')}</span>
              <small className="room-wf-step-vis">{visibilityBadge(step.visibility)}</small>
            </li>
          );
        })}
      </ol>
      {pausedQuestion && (
        <p className="room-wf-note">
          {tr('{name} te hizo una pregunta. Responde abajo para reanudar el flujo sin perder los pasos ya completados.', {
            name: currentBot?.name ?? tr('El bot'),
          })}
        </p>
      )}
    </section>
  );
}

function RoomBubble({
  message,
  bot,
  turnBreak,
  onJumpToBot,
  onOpenArtifact,
}: {
  message: BotRoomMessage;
  bot?: Bot;
  turnBreak: boolean;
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
      <div className="room-sender">
        {bot && (
          <button
            type="button"
            className="room-sender-btn"
            onClick={() => onJumpToBot(bot.id)}
            aria-label={tr('Ir a la conversación de {name}', { name: bot.name })}
          >
            <span className="room-sender-avatar">
              <Buddy avatar={bot.avatar} variant="avatar" size={20} mood="idle" still />
            </span>
            <span className="room-sender-name">{bot.name}</span>
          </button>
        )}
        <time className="room-sender-time">{fmtTime(message.createdAt)}</time>
      </div>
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
  showJumpBottom,
  onJumpBottom,
  onSent,
}: {
  room: BotRoom;
  members: readonly Bot[];
  defaultBotId: string | null;
  activeWorkflow: BotRoomWorkflowRun | null;
  globalPaused: boolean;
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
