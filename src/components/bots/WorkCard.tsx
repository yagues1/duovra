import { Check, ChevronRight, CircleAlert, FileText, Play, Repeat, ShieldAlert, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { botsApi, type BotLive, type BotRun, type BotSummary, type BotTask, type BotThread } from '../../lib/bots/api';
import { canContinue, errorLine, liveLine, taskLine, turnsIn } from '../../lib/bots/present';
import type { Memory } from '../../lib/context';
import { activityOperations, operationFailed, summarizeActivity, summaryHeadline } from '../../lib/turnActivity';
import { activityRow } from '../../lib/activityTimeline';
import { AGENT_NAME, displayCommand, fmtDuration } from '../../lib/format';
import { api } from '../../lib/ipc';
import type { ApprovalDecision, ApprovalInfo, TimelineItem } from '../../lib/types';
import { useBots } from '../../state/bots';
import { trBackend } from '../../i18n/backend';
import { tr } from '../../i18n';
import { QuestionCard } from '../chat/Interactions';

/** Salida que se enseña de cada operación: basta para entenderla sin cargar el hilo. */
const MAX_OUTPUT = 4_000;

/** Una tarea del bot: qué hace ahora, qué necesita y qué ha hecho, siempre en una sola tarjeta. */
export function WorkCard({ task, runs, summary, thread, live }: { task: BotTask; runs: BotRun[]; summary: BotSummary; thread: BotThread; live?: BotLive }) {
  const act = useBots((s) => s.act);
  const [busy, setBusy] = useState(false);
  const { bot } = summary;
  const mine = new Set(runs.map((r) => r.messageId));
  const turn = live && mine.has(live.messageId) ? live : undefined;
  const items = thread.messages.filter((m) => mine.has(m.id)).flatMap((m) => (turn?.messageId === m.id ? turn.items : m.items ?? []));
  const { operations } = activityOperations(items);
  const learned = thread.memories.filter((m) => m.author === 'agent' && !m.archived && m.sourceMessages.some((id) => mine.has(id)));
  const questions = thread.interactions.flatMap((i) => (i.kind === 'question' && mine.has(i.messageId) ? [i] : []));
  const denied = runs.reduce((n, r) => n + r.autoDenied, 0);
  const error = errorLine(task);
  const running = task.state === 'running' || !!turn;
  const approvals = turn ? Object.entries(turn.approvals) : [];
  const next = bot.models[task.modelPosition + 1];
  const proceed = canContinue(task, turn);
  const finished = task.state === 'done' || task.state === 'cancelled' || task.state === 'failed';
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    void act(action).finally(() => setBusy(false));
  };
  // Una tarea hecha sin operaciones ni nada que contar ya lo dice todo en su respuesta.
  if (task.state === 'done' && !operations.length && !learned.length && !denied && !questions.length) return null;
  const offer = task.waitReason === 'fallback' && next;

  return (
    <section className="work" data-state={approvals.length ? 'needs' : running ? 'running' : finished ? task.state : 'needs'} aria-label={tr('Tarea de {name}', { name: bot.name })}>
      <header className="work-head">
        <span className="work-mark" aria-hidden>{running ? <span className="activity-pulse" /> : task.state === 'done' ? <Check size={13} /> : <CircleAlert size={13} />}</span>
        <strong role="status">{approvals.length ? tr('Pide permiso') : running ? tr('Trabajando') : taskLine(task, bot)}</strong>
        {running && <span className="work-meta">{tr('turno {n} de {max}', { n: Math.max(1, turnsIn(task, runs)), max: bot.limits.maxTurnsPerTask })}</span>}
        {running && task.startedAt && <Elapsed since={task.startedAt} />}
      </header>
      {turn && !approvals.length && <p className="work-live">{liveLine(turn.items)}</p>}

      {approvals.map(([id, info]) => <Approval key={id} id={id} info={info} />)}
      {questions.map((q) => (
        <QuestionCard key={q.id} question={q}
          onAnswer={(answers) => act(async () => {
            try { await api.answerQuestion(q.id, answers); }
            catch (e) { void useBots.getState().loadThread(); throw e; }
          })}
          onDismiss={() => act(() => api.dismissQuestion(q.id))} />
      ))}
      {error && <p className="work-error selectable" role={finished ? undefined : 'alert'}>{error}</p>}
      {denied > 0 && <p className="work-note"><ShieldAlert size={13} aria-hidden /> {denied === 1
        ? tr('Duovra rechazó 1 acción que el nivel «Autónomo» no permite.')
        : tr('Duovra rechazó {n} acciones que el nivel «Autónomo» no permite.', { n: denied })}</p>}

      {operations.length > 0 && (
        <details className="work-detail">
          <summary><ChevronRight size={13} aria-hidden /> {summaryHeadline(summarizeActivity(items))}</summary>
          <ul>{operations.map((item) => <Operation key={item.id} item={item} />)}</ul>
        </details>
      )}

      {proceed && (
        <div className="work-actions">
          {offer && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => botsApi.switchModel(bot.id))}>
              <Repeat size={13} aria-hidden /> {tr('Pasar a {model}', { model: `${AGENT_NAME[next.agent]} · ${next.model}` })}
            </button>
          )}
          <button type="button" className={offer ? 'btn' : 'btn btn-primary'} disabled={busy} onClick={() => run(() => botsApi.proceed(bot.id))}>
            <Play size={13} aria-hidden /> {tr('Continuar')}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => run(() => botsApi.closeTask(task.id))}>{tr('Cerrar tarea')}</button>
          {task.waitReason === 'limit' && <span className="work-meta">{tr('Le das otros {turns} turnos o {minutes} min', { turns: bot.limits.maxTurnsPerTask, minutes: bot.limits.maxTaskMinutes })}</span>}
        </div>
      )}
      {learned.length > 0 && <Learned botId={bot.id} memories={learned} />}
    </section>
  );
}

function Learned({ botId, memories }: { botId: string; memories: Memory[] }) {
  const act = useBots((s) => s.act);
  return (
    <div className="work-learned">
      <span className="bot-label">{tr('Ha aprendido')}</span>
      <ul>{memories.map((m) => (
        <li key={m.id}>
          <span className="selectable">{m.content}</span>
          <button type="button" className="btn-link" aria-label={tr('Olvidar: {text}', { text: m.content })}
            onClick={() => void act(() => botsApi.deleteMemory(botId, m.id))}><Undo2 size={12} aria-hidden /> {tr('Deshacer')}</button>
        </li>
      ))}</ul>
    </div>
  );
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  const minutes = Math.floor((now - since) / 60_000);
  return minutes > 0 ? <span className="work-meta">{tr('{n} min', { n: minutes })}</span> : null;
}

const VERB = {
  command: () => tr('Ejecutó'), read: () => tr('Leyó'), search: () => tr('Buscó'), edit: () => tr('Editó'),
  web: () => tr('Consultó'), plan: () => tr('Organizó'), tool: () => tr('Usó'),
};

function Operation({ item }: { item: TimelineItem }) {
  const row = activityRow(item);
  if (!row) return null;
  const body = (item.changes ?? []).map((c) => c.diff || c.newText || '').filter(Boolean).join('\n') || item.output || '';
  const line = <>
    <span className="work-verb">{VERB[row.kind]()}</span>
    <code>{row.target}</code>
    {item.status === 'declined' ? <em>{tr('Rechazado')}</em> : operationFailed(item) ? <em data-error>{tr('Falló')}</em> : row.durationMs ? <small>{fmtDuration(row.durationMs)}</small> : null}
  </>;
  return <li>{body
    ? <details><summary>{line}</summary><pre className="selectable">{body.length > MAX_OUTPUT ? body.slice(0, MAX_OUTPUT) + '\n…' : body}</pre></details>
    : <div>{line}</div>}</li>;
}

const DECISION: Record<ApprovalDecision, () => string> = {
  accept: () => tr('Aprobar'), acceptForSession: () => tr('Aprobar en esta sesión'), decline: () => tr('Rechazar'), cancel: () => tr('Cancelar'),
};

/** Solicitud de permiso. El contenido completo queda a la vista: nunca se aprueba algo plegado. */
function Approval({ id, info }: { id: string; info: ApprovalInfo }) {
  const act = useBots((s) => s.act);
  const [busy, setBusy] = useState(false);
  const title = info.kind === 'command' ? tr('quiere ejecutar un comando')
    : info.kind === 'file_change' ? tr('quiere modificar archivos')
      : info.kind === 'permissions' ? tr('pide permisos adicionales')
        : tr('quiere usar {tool}', { tool: info.tool ?? tr('una herramienta') });
  return (
    <div className="approval" role="region" aria-label={tr('Solicitud de permiso de {agent}', { agent: AGENT_NAME[info.agent] })}>
      <div className="approval-head"><ShieldAlert size={15} aria-hidden /><span>{AGENT_NAME[info.agent]} {title}</span></div>
      {info.command && <pre className="approval-cmd selectable">{displayCommand(info.command)}</pre>}
      {info.changes?.map((change, i) => (
        <div key={i}>
          <p className="work-file"><FileText size={12} aria-hidden /> {change.path}</p>
          {(change.diff || change.newText) && <pre className="approval-cmd work-diff selectable">{change.diff || change.newText}</pre>}
        </div>
      ))}
      {!info.command && !info.changes?.length && info.input != null && <pre className="approval-cmd work-diff selectable">{JSON.stringify(info.input, null, 2)}</pre>}
      {info.permissions != null && <pre className="approval-cmd selectable">{JSON.stringify(info.permissions, null, 2)}</pre>}
      {typeof info.reason === 'string' && <p className="approval-why">{trBackend(info.reason)}</p>}
      {info.cwd && <p className="approval-cwd">{info.cwd}</p>}
      <div className="approval-btns">{info.options.map((option) => (
        <button key={option} type="button" disabled={busy} className={option === 'accept' ? 'btn approval-primary' : option === 'decline' ? 'btn btn-danger' : 'btn'}
          onClick={() => { setBusy(true); void act(() => api.respondApproval(id, option)).finally(() => setBusy(false)); }}>
          {DECISION[option]?.() ?? option}
        </button>
      ))}</div>
    </div>
  );
}
