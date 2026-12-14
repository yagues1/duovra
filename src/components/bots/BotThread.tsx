import { ArrowUp, ChevronLeft, Ellipsis, PanelRight, Paperclip, Pencil, Play, RotateCcw, Square, Trash2, X } from 'lucide-react';
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { botsApi, type BotLive, type BotSummary } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { botLine, botMoment, threadEntries, withoutReply } from '../../lib/bots/present';
import { layoutTurn } from '../../lib/turnActivity';
import { basename, fmtTime } from '../../lib/format';
import { api } from '../../lib/ipc';
import type { Message } from '../../lib/types';
import { draftOf, useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { Markdown } from '../chat/Markdown';
import { confirmDialog } from '../ui/Dialog';
import { MenuItem, MenuSeparator, Popover } from '../ui/Popover';
import { Buddy, type BuddyMood } from './Buddy';
import { WorkCard } from './WorkCard';

export function moodOf(summary: BotSummary, live?: BotLive): BuddyMood {
  const moment = botMoment(summary, live);
  return moment === 'free' || moment === 'waiting' ? 'idle' : moment;
}

export function BotThread({ summary, live, inspector, onInspector, onBack, onEdit, onDelete }: {
  summary: BotSummary; live?: BotLive; inspector: boolean; onInspector: () => void; onBack: () => void; onEdit: () => void; onDelete: () => void;
}) {
  useTr();
  const { bot } = summary;
  const thread = useBots((s) => s.thread);
  const act = useBots((s) => s.act);
  const loadOlder = useBots((s) => s.loadOlder);
  const entries = useMemo(() => (thread ? threadEntries(thread) : []), [thread]);
  const working = !!live || summary.task?.state === 'running' || summary.task?.waitReason === 'retry';
  const scroller = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const before = useRef<{ first?: string; height: number }>({ height: 0 });
  const first = thread?.messages[0]?.id;

  // Sigue el final mientras el usuario esté abajo; al cargar mensajes anteriores no salta.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (stuck.current) el.scrollTop = el.scrollHeight;
    else if (before.current.first && first !== before.current.first) el.scrollTop += el.scrollHeight - before.current.height;
    before.current = { first, height: el.scrollHeight };
  }, [entries, live, first]);

  const reset = async () => {
    const ok = await confirmDialog({
      title: tr('¿Empezar de cero con {name}?', { name: bot.name }),
      body: tr('Deja de tener en cuenta la conversación anterior, pero conserva su perfil, su memoria y sus archivos. Los mensajes siguen a la vista.'),
      confirmLabel: tr('Empezar de cero'),
    });
    if (ok) void act(() => botsApi.resetContext(bot.id));
  };

  return (
    <section className="bt surface-panel" aria-label={tr('Conversación con {name}', { name: bot.name })} style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}>
      <header className="bt-head">
        <button type="button" className="btn-icon bt-back" aria-label={tr('Volver al equipo')} onClick={onBack}><ChevronLeft size={17} aria-hidden /></button>
        <Buddy avatar={bot.avatar} size={38} mood={moodOf(summary, live)} />
        <div className="bt-who">
          <h1>{bot.name}</h1>
          <p>{botLine(summary, live)}</p>
        </div>
        {working
          ? <button type="button" className="btn" onClick={() => void act(() => botsApi.stop(bot.id))}><Square size={12} aria-hidden /> {tr('Detener')}</button>
          : bot.state === 'paused' && <button type="button" className="btn btn-primary" onClick={() => void act(() => botsApi.resume(bot.id))}><Play size={13} aria-hidden /> {tr('Reanudar')}</button>}
        <button type="button" className="btn-icon" aria-label={tr('Detalles del bot')} aria-pressed={inspector} onClick={onInspector}><PanelRight size={16} aria-hidden /></button>
        <Menu busy={working} onEdit={onEdit} onDelete={onDelete} onReset={() => void reset()} />
      </header>

      <div ref={scroller} className="bt-scroll" role="log" aria-live="off" tabIndex={0} aria-label={tr('Mensajes')} onScroll={(event) => {
        const el = event.currentTarget;
        stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}>
        <div className="bt-list">
          {thread?.hasMore && <button type="button" className="btn bt-older" onClick={() => void loadOlder()}>{tr('Ver mensajes anteriores')}</button>}
          {thread && !entries.length && (
            <div className="bt-empty">
              <Buddy avatar={bot.avatar} size={96} />
              <h2>{tr('{name}, a tu disposición', { name: bot.name })}</h2>
              <p>{tr('Escríbele lo que necesitas. Trabaja por su cuenta y te avisa si le hace falta algo.')}</p>
            </div>
          )}
          {thread && entries.map((entry) => entry.kind === 'task'
            ? <WorkCard key={entry.key} task={entry.task} runs={entry.runs} summary={summary} thread={thread} live={live} />
            : <Bubble key={entry.key} message={entry.message} live={live?.messageId === entry.message.id ? live : undefined} workDir={summary.workDir} />)}
        </div>
      </div>
      <BotComposer summary={summary} answering={summary.task?.waitReason === 'question' && !live} onSent={() => { stuck.current = true; }} />
    </section>
  );
}

const Bubble = memo(function Bubble({ message, live, workDir }: { message: Message; live?: BotLive; workDir: string }) {
  useTr();
  if (message.role === 'user') {
    return (
      <article className="bubble" data-role="user" aria-label={tr('Tú')}>
        {message.content && <p className="selectable">{message.content}</p>}
        {!!message.attachments?.length && <ul className="bubble-files">{message.attachments.map((a) => <li key={a.path}><Paperclip size={11} aria-hidden /> {a.name}</li>)}</ul>}
        <time>{fmtTime(message.createdAt)}</time>
      </article>
    );
  }
  const items = live?.items ?? message.items;
  const answer = items?.length ? layoutTurn(items, !!live).answer?.text : null;
  const text = withoutReply(answer ?? (live ? '' : message.content), !!live);
  if (!text.trim()) return null;
  return (
    <article className="bubble selectable" data-role="bot">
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
  return <>
    <button ref={ref} type="button" className="btn-icon" aria-label={tr('Más acciones')} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)}><Ellipsis size={16} aria-hidden /></button>
    <Popover open={open} onClose={() => setOpen(false)} anchor={ref.current} placement="bottom-end" width={220} menuId={id} ariaLabel={tr('Más acciones')}>
      <MenuItem icon={<Pencil size={14} />} label={tr('Editar perfil')} onSelect={pick(onEdit)} />
      <MenuItem icon={<RotateCcw size={14} />} label={tr('Empezar de cero')} disabled={busy} onSelect={pick(onReset)} />
      <MenuSeparator />
      <MenuItem icon={<Trash2 size={14} />} label={tr('Eliminar bot')} danger disabled={busy} onSelect={pick(onDelete)} />
    </Popover>
  </>;
}

function BotComposer({ summary, answering, onSent }: { summary: BotSummary; answering: boolean; onSent: () => void }) {
  const { bot, task } = summary;
  const { text, files } = useBots((s) => draftOf(s, bot.id));
  const setDraft = useBots((s) => s.setDraft);
  const act = useBots((s) => s.act);
  const tasks = useBots((s) => s.thread?.tasks);
  const queued = tasks?.filter((t) => t.state === 'queued') ?? [];
  const [busy, setBusy] = useState(false);
  const ready = !busy && (!!text.trim() || files.length > 0);
  const parked = !!task && !answering && (task.state === 'review' || (task.state === 'waiting' && task.waitReason !== 'permission' && task.waitReason !== 'retry'));
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    onSent();
    if (await act(() => botsApi.send(bot.id, text.trim(), files))) setDraft(bot.id, { text: '', files: [] });
    setBusy(false);
  };
  const attach = () => void act(async () => {
    const picked = await api.pickAttachments(tr('Adjuntar archivos'));
    if (picked.length) setDraft(bot.id, { files: [...new Set([...files, ...picked])] });
  });
  return (
    <footer className="bt-foot">
      {queued.length > 0 && <ul className="bt-queue" aria-label={tr('En cola')}>{queued.map((t) => (
        <li key={t.id}>
          <span>{tr('En cola')}</span>
          <p>{t.prompt || tr('{n} archivos', { n: t.attachments.length })}</p>
          <button type="button" className="btn-icon" aria-label={tr('Quitar de la cola: {text}', { text: t.prompt })} onClick={() => void act(() => botsApi.closeTask(t.id))}><X size={13} aria-hidden /></button>
        </li>
      ))}</ul>}
      {bot.state === 'paused'
        ? <p className="bt-note">{tr('En pausa. Lo que le encargues esperará a que lo reanudes.')}</p>
        : parked && <p className="bt-note">{tr('Lo siguiente empezará cuando continúes o cierres la tarea actual.')}</p>}
      <div className="composer">
        {files.length > 0 && <ul className="bubble-files">{files.map((path) => (
          <li key={path}><Paperclip size={11} aria-hidden /> {basename(path)}
            <button type="button" aria-label={tr('Quitar {path}', { path: basename(path) })} onClick={() => setDraft(bot.id, { files: files.filter((f) => f !== path) })}><X size={11} aria-hidden /></button></li>
        ))}</ul>}
        <textarea className="composer-input" rows={1} value={text} aria-label={tr('Mensaje para {name}', { name: bot.name })}
          placeholder={answering ? tr('Responde a {name}…', { name: bot.name }) : tr('Encárgale algo a {name}…', { name: bot.name })}
          onChange={(event) => setDraft(bot.id, { text: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void send();
          }} />
        <div className="bt-bar">
          <button type="button" className="btn-icon" aria-label={tr('Adjuntar archivos')} onClick={attach}><Paperclip size={16} aria-hidden /></button>
          <button type="button" className="bt-send" disabled={!ready} aria-label={tr('Enviar')} onClick={() => void send()}><ArrowUp size={17} aria-hidden /></button>
        </div>
      </div>
    </footer>
  );
}
