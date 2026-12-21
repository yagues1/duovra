import { ArrowDown, ArrowUp, ChevronLeft, Clock, Ellipsis, Paperclip, Pencil, RotateCcw, Square, Trash2, X } from 'lucide-react';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { botsApi, type BotLive, type BotSummary } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { botMoment, botMood, extractMentionedBots, findMentionQuery, headerStatusLine, isBusy, queueCountLabel, threadEntries, withoutReply } from '../../lib/bots/present';
import { layoutTurn } from '../../lib/turnActivity';
import { basename, fmtTime } from '../../lib/format';
import { api } from '../../lib/ipc';
import type { Message } from '../../lib/types';
import { draftAfterSend, draftOf, useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { Markdown } from '../chat/Markdown';
import { confirmDialog } from '../ui/Dialog';
import { MenuItem, MenuSeparator, Popover } from '../ui/Popover';
import { Buddy, type BuddyMood } from './Buddy';
import { DelegationCard } from './DelegationCard';
import { filterMentionOptions, MentionAutocomplete, type MentionOption } from './MentionAutocomplete';
import { WorkCard } from './WorkCard';

/** Distancia mínima (px) hacia arriba para mostrar el botón flotante «Último mensaje». */
export const JUMP_BOTTOM_THRESHOLD = 160;

/** Calcula si debe mostrarse «Último mensaje»: solo si hay scroll real hacia arriba suficiente. */
export function shouldShowJumpBottom(el: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>): boolean {
  const overflow = el.scrollHeight - el.clientHeight;
  if (overflow <= JUMP_BOTTOM_THRESHOLD) return false;
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  return distanceFromBottom >= JUMP_BOTTOM_THRESHOLD;
}

/** Recuerda los bots que mostraron saludo inicial en esta sesión para no borrarlo al responder. */
const welcomedBots = new Set<string>();

export function moodOf(summary: BotSummary, live?: BotLive): BuddyMood {
  return botMood(summary, live);
}

export function welcomeGreeting(name: string, hasSoul: boolean): string {
  if (hasSoul) {
    return tr('Hola, soy {name}. ¿En qué nos ponemos hoy?', { name });
  }
  return tr('Hola, soy {name}. Cuéntame un poco en qué quieres que te ayude y cómo prefieres trabajar conmigo — así voy afinando mi forma de ayudarte desde el principio.', { name });
}

export function BotThread({
  summary,
  live,
  inspector,
  onInspector,
  onOpenSoul,
  onOpenArtifact,
  onOpenBotArtifact,
  onJumpToBot,
  onBack,
  onEdit,
  onDelete,
}: {
  summary: BotSummary;
  live?: BotLive;
  inspector: boolean;
  onInspector: () => void;
  onOpenSoul: () => void;
  onOpenArtifact: (path: string) => void;
  onOpenBotArtifact?: (botId: string, path: string) => void;
  onJumpToBot?: (botId: string) => void;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  useTr();
  const { bot } = summary;
  const directLive = live?.roomId ? undefined : live;
  const thread = useBots((s) => s.thread);
  const allBots = useBots((s) => s.bots);
  const sending = useBots((s) => s.sending[bot.id]);
  const lastAckAt = useBots((s) => s.lastAckAt[bot.id]);
  const globalPaused = useBots((s) => s.globalPaused);
  const act = useBots((s) => s.act);
  const loadOlder = useBots((s) => s.loadOlder);
  const entries = useMemo(() => (thread ? threadEntries(thread) : []), [thread]);
  const orphanDelegations = useMemo(() => {
    if (!thread?.delegations?.length) return [];
    const shownTaskIds = new Set(entries.filter((e) => e.kind === 'task').map((e) => e.task.id));
    return thread.delegations
      .filter((d) => d.fromBotId === bot.id && !d.roomId && !shownTaskIds.has(d.parentTaskId))
      .slice()
      .reverse();
  }, [thread?.delegations, entries, bot.id]);
  const working = isBusy(summary, live);
  const moment = botMoment(summary, directLive);
  const mood = moodOf(summary, directLive);
  const statusLine = globalPaused && !working ? tr('Autonomía en pausa') : headerStatusLine(summary, directLive);
  const hasSoul = !!bot.instructions.trim();
  const scroller = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stuck = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const [ack, setAck] = useState(false);
  const before = useRef<{ first?: string; height: number }>({ height: 0 });
  const first = thread?.messages[0]?.id;

  // Breve acento de confirmación en la mascota al terminar un turno con éxito.
  useEffect(() => {
    if (!lastAckAt || Date.now() - lastAckAt > 2_000) return;
    setAck(true);
    const id = window.setTimeout(() => setAck(false), 680);
    return () => window.clearTimeout(id);
  }, [lastAckAt]);

  if (thread && !entries.length) {
    welcomedBots.add(bot.id);
  }
  const showWelcome = !!thread && !thread.hasMore && (!entries.length || welcomedBots.has(bot.id));

  // Sigue el final solo si el usuario ya estaba cerca del fondo; al cargar mensajes anteriores conserva la posición.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (stuck.current) {
      el.scrollTop = el.scrollHeight;
      setShowJump(false);
    } else if (before.current.first && first !== before.current.first) {
      el.scrollTop += el.scrollHeight - before.current.height;
    }
    before.current = { first, height: el.scrollHeight };
    if (!stuck.current) {
      const next = shouldShowJumpBottom(el);
      setShowJump((prev) => (prev === next ? prev : next));
    }
  }, [entries, live, sending, first, summary.task?.state, summary.task?.waitReason]);

  // Cuando la actividad o las preguntas cambian de altura, mantiene visible el final si el usuario seguía abajo.
  useEffect(() => {
    const list = listRef.current;
    const el = scroller.current;
    if (!list || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stuck.current) {
        el.scrollTop = el.scrollHeight;
        setShowJump(false);
      } else {
        const next = shouldShowJumpBottom(el);
        setShowJump((prev) => (prev === next ? prev : next));
      }
    });
    ro.observe(list);
    return () => ro.disconnect();
  }, []);

  const scrollToBottom = () => {
    const el = scroller.current;
    if (!el) return;
    stuck.current = true;
    setShowJump(false);
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  };

  const reset = async () => {
    const ok = await confirmDialog({
      title: tr('¿Empezar de cero con {name}?', { name: bot.name }),
      body: tr('Deja de tener en cuenta la conversación anterior, pero conserva su perfil, su memoria y sus archivos. Los mensajes siguen a la vista.'),
      confirmLabel: tr('Empezar de cero'),
    });
    if (ok) void act(() => botsApi.resetContext(bot.id));
  };

  const hasQueue = (thread?.tasks.some((t) => t.state === 'queued' && !t.source?.startsWith('room:')) ?? false);
  // Evita duplicar la burbuja optimista si el mensaje ya llegó en `thread.messages`.
  const showSendingBubble = !!sending && !live && !(
    thread?.messages.at(-1)?.role === 'user'
    && thread.messages.at(-1)?.content.trim() === sending.text.trim()
  );

  return (
    <section
      className="bt surface-panel"
      aria-label={tr('Conversación con {name}', { name: bot.name })}
      style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
    >
      <header className="bt-head" data-moment={moment} data-mood={mood}>
        <div className="bt-head-left">
          <button type="button" className="btn-icon bt-back" aria-label={tr('Volver a bots')} onClick={onBack}>
            <ChevronLeft size={17} aria-hidden />
          </button>
        </div>

        <button
          type="button"
          className="bt-identity"
          aria-expanded={inspector}
          aria-label={tr('Abrir ficha de {name}', { name: bot.name })}
          onClick={onInspector}
        >
          <span className="bt-identity-avatar">
            <Buddy avatar={bot.avatar} variant="avatar" size={44} mood={mood} ack={ack} />
          </span>
          <span className="bt-identity-meta">
            <span className="bt-identity-pill">
              <span className="bt-identity-dot" aria-hidden />
              <h1>{bot.name}</h1>
            </span>
            {statusLine && <span className="bt-identity-status">{statusLine}</span>}
          </span>
        </button>

        <div className="bt-head-right">
          {working && (
            <button type="button" className="btn bt-stop-btn" onClick={() => void act(() => botsApi.stop(bot.id))}>
              <Square size={11} aria-hidden /> {tr('Detener')}
            </button>
          )}
          <Menu busy={working} onEdit={onEdit} onDelete={onDelete} onReset={() => void reset()} />
        </div>
      </header>

      <div
        ref={scroller}
        className="bt-scroll"
        role="log"
        aria-live="off"
        tabIndex={0}
        aria-label={tr('Mensajes')}
        onScroll={(event) => {
          const el = event.currentTarget;
          const near = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
          stuck.current = near;
          const next = shouldShowJumpBottom(el);
          setShowJump((prev) => (prev === next ? prev : next));
        }}
      >
        <div ref={listRef} className="bt-list" data-has-queue={hasQueue || undefined}>
          {thread?.hasMore && (
            <button type="button" className="btn bt-older" onClick={() => void loadOlder()}>
              {tr('Ver mensajes anteriores')}
            </button>
          )}

          {showWelcome && (
            <article className="bt-msg bt-welcome selectable" data-role="bot">
              <p>{welcomeGreeting(bot.name, hasSoul)}</p>
            </article>
          )}

          {thread && entries.map((entry, idx) => {
            if (entry.kind === 'task') {
              return (
                <WorkCard
                  key={entry.key}
                  task={entry.task}
                  runs={entry.runs}
                  summary={summary}
                  thread={thread}
                  live={directLive}
                  onOpenSoul={onOpenSoul}
                  onOpenArtifact={onOpenArtifact}
                  onOpenBotArtifact={onOpenBotArtifact}
                  onJumpToBot={onJumpToBot}
                />
              );
            }
            const turnBreak = idx > 0 && entry.kind === 'user';
            return (
              <Bubble
                key={entry.key}
                message={entry.message}
                turnBreak={turnBreak}
                live={directLive?.messageId === entry.message.id ? directLive : undefined}
                workDir={summary.workDir}
              />
            );
          })}

          {orphanDelegations.map((del) => (
            <DelegationCard
              key={del.id}
              delegation={del}
              bots={allBots.map((b) => b.bot)}
              onJumpToBot={onJumpToBot}
              onOpenArtifact={onOpenBotArtifact ?? ((_bid, path) => onOpenArtifact(path))}
            />
          ))}

          {showSendingBubble && (
            <>
              <article className="bt-msg bt-sending" data-role="user" data-turn aria-label={tr('Tú')}>
                {sending.text && <p className="selectable">{sending.text}</p>}
                {sending.files.length > 0 && (
                  <ul className="bubble-files">
                    {sending.files.map((path) => (
                      <li key={path}><Paperclip size={11} aria-hidden /> {basename(path)}</li>
                    ))}
                  </ul>
                )}
              </article>
              <div className="work-flow">
                <div className="work-inline" role="status">
                  <span className="work-pulse" aria-hidden />
                  <span className="work-inline-text">{tr('Pensando…')}</span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <BotComposer
        summary={summary}
        hasSoul={hasSoul}
        globalPaused={globalPaused}
        inputRef={inputRef}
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

const Bubble = memo(function Bubble({ message, turnBreak, live, workDir }: {
  message: Message; turnBreak: boolean; live?: BotLive; workDir: string;
}) {
  useTr();
  if (message.role === 'user') {
    return (
      <article className="bt-msg" data-role="user" data-turn={turnBreak || undefined} aria-label={tr('Tú')}>
        {message.content && <p className="selectable">{message.content}</p>}
        {!!message.attachments?.length && (
          <ul className="bubble-files">
            {message.attachments.map((a) => (
              <li key={a.path}><Paperclip size={11} aria-hidden /> {a.name}</li>
            ))}
          </ul>
        )}
        <time>{fmtTime(message.createdAt)}</time>
      </article>
    );
  }
  const items = live?.items ?? message.items;
  const answer = items?.length ? layoutTurn(items, !!live).answer?.text : null;
  const text = withoutReply(answer ?? (live ? '' : message.content), !!live);
  if (!text.trim()) return null;
  return (
    <article className="bt-msg selectable" data-role="bot">
      <Markdown text={text} streaming={!!live} basePath={workDir} />
      {!live && <time>{fmtTime(message.completedAt ?? message.createdAt)}</time>}
    </article>
  );
});

function Menu({ busy, onEdit, onReset, onDelete }: { busy: boolean; onEdit: () => void; onReset: () => void; onDelete: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const pick = (action: () => void) => () => { setOpen(false); action(); };
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="btn-icon bt-quiet-btn"
        aria-label={tr('Más acciones')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={15} aria-hidden />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref.current} placement="bottom-end" width={220} menuId={id} ariaLabel={tr('Más acciones')}>
        <MenuItem icon={<Pencil size={14} />} label={tr('Configuración del bot')} onSelect={pick(onEdit)} />
        <MenuItem icon={<RotateCcw size={14} />} label={tr('Empezar de cero')} disabled={busy} onSelect={pick(onReset)} />
        <MenuSeparator />
        <MenuItem icon={<Trash2 size={14} />} label={tr('Eliminar bot')} danger disabled={busy} onSelect={pick(onDelete)} />
      </Popover>
    </>
  );
}

function BotComposer({
  summary,
  hasSoul,
  globalPaused,
  inputRef,
  showJumpBottom,
  onJumpBottom,
  onSent,
}: {
  summary: BotSummary;
  hasSoul: boolean;
  globalPaused: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  showJumpBottom: boolean;
  onJumpBottom: () => void;
  onSent: () => void;
}) {
  const { bot, task } = summary;
  const { text, files } = useBots((s) => draftOf(s, bot.id));
  const allBots = useBots((s) => s.bots);
  const setDraft = useBots((s) => s.setDraft);
  const setSending = useBots((s) => s.setSending);
  const act = useBots((s) => s.act);
  const tasks = useBots((s) => s.thread?.tasks);
  const queued = tasks?.filter((t) => t.state === 'queued' && !t.source?.startsWith('room:')) ?? [];
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [routeToMention, setRouteToMention] = useState(true);

  const otherBots = useMemo(
    () => allBots.map((b) => b.bot).filter((b) => b.id !== bot.id),
    [allBots, bot.id],
  );
  const mentionMatch = useMemo(() => findMentionQuery(text, cursor), [text, cursor]);
  const mentionOptions = useMemo(
    () => (mentionMatch ? filterMentionOptions(otherBots, mentionMatch.query, false) : []),
    [otherBots, mentionMatch],
  );
  useEffect(() => { setMentionIdx(0); }, [mentionMatch?.query]);

  const mentionedOther = useMemo(
    () => extractMentionedBots(text, otherBots).bots[0] ?? null,
    [text, otherBots],
  );
  useEffect(() => {
    if (!mentionedOther) setRouteToMention(true);
  }, [mentionedOther?.id]);

  const insertMention = (option: MentionOption) => {
    if (!mentionMatch) return;
    const next = text.slice(0, mentionMatch.start) + option.insert + text.slice(mentionMatch.end);
    const nextCursor = mentionMatch.start + option.insert.length;
    setDraft(bot.id, { text: next });
    setCursor(nextCursor);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const ready = !busy && (!!text.trim() || files.length > 0);
  // Tras un error, escribir cierra esa tarea y empieza con el mensaje; por cuota o respaldo, espera su turno.
  const parked = task?.state === 'waiting' && task.waitReason !== 'permission' && task.waitReason !== 'retry';
  const send = async () => {
    if (!ready) return;
    const trimmed = text.trim();
    const attached = files.slice();
    const clearSent = () => {
      const left = draftAfterSend(draftOf(useBots.getState(), bot.id), { text, files: attached });
      setDraft(bot.id, left);
      if (!left.text) setCursor(0);
    };
    setBusy(true);
    if (mentionedOther && routeToMention) {
      onSent();
      const ok = await act(async () => {
        await botsApi.sendMention(bot.id, mentionedOther.id, trimmed, attached);
        await useBots.getState().loadThread();
      });
      if (ok) clearSent();
      setBusy(false);
      return;
    }
    if (!globalPaused && !parked) {
      setSending(bot.id, { text: trimmed, files: attached, at: Date.now() });
    }
    onSent();
    const ok = await act(() => botsApi.send(bot.id, trimmed, attached));
    if (ok) {
      clearSent();
    } else {
      setSending(bot.id, null);
    }
    setBusy(false);
  };
  const attach = () => void act(async () => {
    const picked = await api.pickAttachments(tr('Adjuntar archivos'));
    if (picked.length) setDraft(bot.id, { files: [...new Set([...files, ...picked])] });
  });
  const placeholder = !hasSoul
    ? tr('Cuéntale a {name} en qué te puede ayudar…', { name: bot.name })
    : tr('Escribe a {name}…', { name: bot.name });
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
        {queued.length > 0 && (
          <section className="bt-queue-box" aria-label={tr('Cola pendiente')}>
            <header className="bt-queue-head">
              <Clock size={12} aria-hidden />
              <span>{queueCountLabel(queued.length)}</span>
            </header>
            <ul className="bt-queue" aria-label={tr('En cola')}>
              {queued.map((t, index) => (
                <li key={t.id}>
                  <span className="bt-queue-pos">#{index + 1}</span>
                  <p>{t.prompt || tr('{n} archivos', { n: t.attachments.length })}</p>
                  <button
                    type="button"
                    className="btn-link bt-queue-cancel"
                    aria-label={tr('Quitar de la cola: {text}', { text: t.prompt || tr('{n} archivos', { n: t.attachments.length }) })}
                    onClick={() => void act(() => botsApi.closeTask(t.id))}
                  >
                    <X size={12} aria-hidden /> {tr('Cancelar')}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {globalPaused
          ? <p className="bt-note">{tr('Pausa global activa. Lo que encargues quedará en cola hasta que la reanudes.')}</p>
          : parked && <p className="bt-note">{tr('Lo siguiente empezará cuando continúes o cierres la tarea actual.')}</p>}
        {mentionedOther && (
          <div className="bt-mention-route" role="status">
            <span>
              {routeToMention
                ? tr('Se encargará directamente a @{name}', { name: mentionedOther.name })
                : tr('Se enviará solo a {name}', { name: bot.name })}
            </span>
            <button
              type="button"
              className="btn-link"
              onClick={() => setRouteToMention((v) => !v)}
            >
              {routeToMention
                ? tr('Solo para {name}', { name: bot.name })
                : tr('Encargar a @{name}', { name: mentionedOther.name })}
            </button>
          </div>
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
                    <button type="button" aria-label={tr('Quitar {path}', { path: basename(path) })} onClick={() => setDraft(bot.id, { files: files.filter((f) => f !== path) })}>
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
              aria-label={tr('Mensaje para {name}', { name: bot.name })}
              placeholder={placeholder}
              onChange={(event) => {
                setDraft(bot.id, { text: event.target.value });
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
              <button type="button" className="btn-icon composer-attach" aria-label={tr('Adjuntar archivos')} onClick={attach}>
                <Paperclip size={16} aria-hidden />
              </button>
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
