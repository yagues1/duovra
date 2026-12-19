import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, FileCode2, FileSpreadsheet, FileText, Paperclip, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { botsApi, type Bot, type BotDelegation, type BotLive, type BotRoom, type BotRoomMessage, type BotRoomThread as RoomThreadData } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { extractMentionedBots, findMentionQuery, isPreviewableArtifact, liveLine, roomNeeds, roomNeedsLine, withoutReply } from '../../lib/bots/present';
import { layoutTurn } from '../../lib/turnActivity';
import { basename, fmtTime } from '../../lib/format';
import { api } from '../../lib/ipc';
import { roomDraftOf, useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { QuestionCard } from '../chat/Interactions';
import { Markdown } from '../chat/Markdown';
import { MenuItem, Popover } from '../ui/Popover';
import { Buddy } from './Buddy';
import { DelegationCard } from './DelegationCard';
import { filterMentionOptions, MentionAutocomplete, type MentionOption } from './MentionAutocomplete';
import { Approval } from './WorkCard';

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
  const questions = roomThread?.interactions;
  const botById = useMemo(() => new Map(allBots.map((b) => [b.id, b])), [allBots]);
  const members = useMemo(
    () => room.memberIds.map((id) => botById.get(id)).filter((b): b is Bot => !!b),
    [room.memberIds, botById],
  );
  const messages = roomThread?.messages ?? [];
  const delegations = roomThread?.delegations ?? [];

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
  const [atBottom, setAtBottom] = useState(true);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !stuck.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, delegations.length, activeLive, questions, sending]);

  const scrollToBottom = () => {
    const el = scroller.current;
    if (!el) return;
    stuck.current = true;
    setAtBottom(true);
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  };

  const statusLine = globalPaused
    ? tr('Autonomía en pausa')
    : needs
      ? roomNeedsLine(needs.kind, botById.get(needs.botId)?.name ?? tr('Bot'))
    : activeLive.length > 0
      ? tr('{name} trabajando…', { name: activeLive[0].bot.name })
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
          setAtBottom((prev) => (prev === near ? prev : near));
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
            const asked = questions?.[bot.id] ?? [];
            return (
              <div
                key={bot.id}
                className="room-live-turn"
                style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
              >
                <div className="room-sender">
                  <span className="room-sender-avatar">
                    <Buddy avatar={bot.avatar} variant="avatar" size={20} mood={approvals.length || asked.length ? 'waiting' : 'working'} still />
                  </span>
                  <span className="room-sender-name">{bot.name}</span>
                </div>
                {text.trim() ? (
                  <article className="bt-msg selectable" data-role="bot">
                    <Markdown text={text} streaming basePath="" />
                  </article>
                ) : !approvals.length && !asked.length && (
                  <div className="work-inline" role="status">
                    <span className="work-pulse" aria-hidden />
                    <span className="work-inline-text">{liveLine(live.items)}</span>
                  </div>
                )}
                {approvals.map(([id, info]) => <Approval key={id} id={id} info={info} botName={bot.name} />)}
                {asked.map((q) => (
                  <QuestionCard
                    key={q.id}
                    question={q}
                    onAnswer={(answers) => act(async () => {
                      try { await api.answerQuestion(q.id, answers); }
                      catch (e) { void useBots.getState().loadRoomThread(); throw e; }
                    })}
                    onDismiss={() => act(() => api.dismissQuestion(q.id))}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>

      {!atBottom && (
        <button
          type="button"
          className="bt-jump-bottom"
          aria-label={tr('Ir al último mensaje')}
          onClick={scrollToBottom}
        >
          <ArrowDown size={14} aria-hidden />
          <span>{tr('Último mensaje')}</span>
        </button>
      )}

      <RoomComposer
        room={room}
        members={members}
        defaultBotId={lastSpeakerId}
        globalPaused={globalPaused}
        onSent={() => {
          stuck.current = true;
          setAtBottom(true);
          requestAnimationFrame(() => {
            const el = scroller.current;
            if (el) el.scrollTop = el.scrollHeight;
          });
        }}
      />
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
  globalPaused,
  onSent,
}: {
  room: BotRoom;
  members: readonly Bot[];
  defaultBotId: string | null;
  globalPaused: boolean;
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

  const ready = !busy && (!!text.trim() || files.length > 0) && members.length > 0;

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
      await botsApi.sendRoomMessage(room.id, trimmed, attached, effectiveRecipientId);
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
        {globalPaused && (
          <p className="bt-note">{tr('Pausa global activa. Los mensajes en sala esperarán a que la reanudes.')}</p>
        )}
        <div className="composer bt-composer bt-composer-wrap">
          {mentionOptions.length > 0 && (
            <MentionAutocomplete
              options={mentionOptions}
              activeIndex={Math.min(mentionIdx, mentionOptions.length - 1)}
              onHover={setMentionIdx}
              onSelect={insertMention}
            />
          )}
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
            placeholder={tr('Escribe en {room} o menciona @bot / @todos…', { room: room.name })}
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
          <div className="bt-bar">
            <div className="bt-bar-left">
              <button type="button" className="btn-icon" aria-label={tr('Adjuntar archivos')} onClick={attach}>
                <Paperclip size={16} aria-hidden />
              </button>
              {hasExplicitMention ? (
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
              )}
            </div>
            <button type="button" className="bt-send" disabled={!ready} aria-label={tr('Enviar')} onClick={() => void send()}>
              <ArrowUp size={17} aria-hidden />
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
