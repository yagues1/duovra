import { ChevronRight, FileCode2, FileText, Play, Repeat, ShieldAlert, Sparkles, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { botsApi, type BotLive, type BotRun, type BotSummary, type BotTask, type BotThread } from '../../lib/bots/api';
import { canContinue, changedFiles, errorLine, liveLine, taskLine } from '../../lib/bots/present';
import type { Memory } from '../../lib/context';
import { activityOperations, operationFailed } from '../../lib/turnActivity';
import { activityRow } from '../../lib/activityTimeline';
import { AGENT_NAME, basename, displayCommand, fmtDuration } from '../../lib/format';
import { api } from '../../lib/ipc';
import type { ApprovalDecision, ApprovalInfo, TimelineItem } from '../../lib/types';
import { useBots } from '../../state/bots';
import { trBackend } from '../../i18n/backend';
import { tr } from '../../i18n';
import { QuestionCard } from '../chat/Interactions';

/** Salida que se enseña de cada operación: basta para entenderla sin cargar el hilo. */
const MAX_OUTPUT = 4_000;
const MAX_FILE_CHIPS = 4;

const isWorkRelative = (path: string) => !/^[a-zA-Z]:[\\/]|^\//.test(path) && !path.includes('..');

function stepsLabel(count: number, filesCount: number): string {
  if (count > 0) return count === 1 ? tr('1 paso') : tr('{n} pasos', { n: count });
  return filesCount === 1 ? tr('1 archivo') : tr('{n} archivos', { n: filesCount });
}

/**
 * Actividad discreta e inline de una tarea del bot:
 * - Mientras trabaja: pulso suave + texto natural (sin barras de progreso ni turnos).
 * - Si realizó pasos reales: pill plegable discreto («3 pasos ›»).
 * - Permisos, preguntas, errores, memoria aprendida y «Continuar» (al pausar por límite) siempre claros.
 */
export function WorkCard({ task, runs, summary, thread, live }: { task: BotTask; runs: BotRun[]; summary: BotSummary; thread: BotThread; live?: BotLive }) {
  const act = useBots((s) => s.act);
  const [busy, setBusy] = useState(false);
  const { bot } = summary;
  const mine = new Set(runs.map((r) => r.messageId));
  const turn = live && mine.has(live.messageId) ? live : undefined;
  const items = thread.messages.filter((m) => mine.has(m.id)).flatMap((m) => (turn?.messageId === m.id ? turn.items : m.items ?? []));
  const { operations } = activityOperations(items);
  const touched = changedFiles(items, summary.workDir);
  const learned = thread.memories.filter((m) => m.author === 'agent' && !m.archived && m.sourceMessages.some((id) => mine.has(id)));
  const questions = thread.interactions.flatMap((i) => (i.kind === 'question' && mine.has(i.messageId) ? [i] : []));
  const denied = runs.reduce((n, r) => n + r.autoDenied, 0);
  const error = errorLine(task);
  const running = task.state === 'running' || !!turn;
  const approvals = turn ? Object.entries(turn.approvals) : [];
  const next = bot.models[task.modelPosition + 1];
  const proceed = canContinue(task, turn);
  const finished = task.state === 'done' || task.state === 'cancelled' || task.state === 'failed';
  const offer = task.waitReason === 'fallback' && next;
  const waitingNotice = !running && !approvals.length && !questions.length && !finished && task.waitReason !== 'question' && task.waitReason !== null;
  const hasDetails = operations.length > 0 || touched.length > 0;

  const run = (action: () => Promise<void>) => {
    setBusy(true);
    void act(action).finally(() => setBusy(false));
  };

  if (
    !running
    && !approvals.length
    && !questions.length
    && !error
    && !denied
    && !hasDetails
    && !proceed
    && !learned.length
    && !waitingNotice
  ) {
    return null;
  }

  return (
    <div className="work-flow" aria-label={tr('Actividad de {name}', { name: bot.name })}>
      {running && !approvals.length && (
        <div className="work-inline" role="status">
          <span className="work-pulse" aria-hidden />
          <span className="work-inline-text">{turn ? liveLine(turn.items) : tr('Pensando…')}</span>
        </div>
      )}

      {approvals.map(([id, info]) => <Approval key={id} id={id} info={info} />)}

      {questions.map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          onAnswer={(answers) => act(async () => {
            try { await api.answerQuestion(q.id, answers); }
            catch (e) { void useBots.getState().loadThread(); throw e; }
          })}
          onDismiss={() => act(() => api.dismissQuestion(q.id))}
        />
      ))}

      {error && <p className="work-error selectable" role={finished ? undefined : 'alert'}>{error}</p>}

      {denied > 0 && (
        <p className="work-note">
          <ShieldAlert size={13} aria-hidden /> {denied === 1
            ? tr('Duovra rechazó 1 acción que el nivel «Autónomo» no permite.')
            : tr('Duovra rechazó {n} acciones que el nivel «Autónomo» no permite.', { n: denied })}
        </p>
      )}

      {hasDetails && (
        <details className="work-steps">
          <summary className="work-steps-pill">
            <span>{stepsLabel(operations.length, touched.length)}</span>
            <ChevronRight size={12} aria-hidden />
          </summary>
          <div className="work-steps-body">
            {touched.length > 0 && (
              <div className="work-files" aria-label={tr('Archivos tocados')}>
                {touched.slice(0, MAX_FILE_CHIPS).map((file) => (
                  isWorkRelative(file)
                    ? (
                      <button key={file} type="button" className="work-file-chip" onClick={() => void act(() => botsApi.reveal(bot.id, file))}>
                        <FileCode2 size={11} aria-hidden />
                        <span>{file}</span>
                      </button>
                    )
                    : (
                      <span key={file} className="work-file-chip">
                        <FileCode2 size={11} aria-hidden />
                        <span>{basename(file)}</span>
                      </span>
                    )
                ))}
                {touched.length > MAX_FILE_CHIPS && (
                  <span className="work-file-more">{tr('+{n} más', { n: touched.length - MAX_FILE_CHIPS })}</span>
                )}
              </div>
            )}
            {operations.length > 0 && (
              <ul className="work-ops">{operations.map((item) => <Operation key={item.id} item={item} />)}</ul>
            )}
          </div>
        </details>
      )}

      {proceed && (
        <div className="work-pause" role="status">
          <p className="work-pause-note">{taskLine(task, bot)}</p>
          <div className="work-actions">
            {offer && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => botsApi.switchModel(bot.id))}>
                <Repeat size={13} aria-hidden /> {tr('Pasar a {model}', { model: `${AGENT_NAME[next.agent]} · ${next.model}` })}
              </button>
            )}
            <button type="button" className={offer ? 'btn' : 'btn btn-primary'} disabled={busy} onClick={() => run(() => botsApi.proceed(bot.id))}>
              <Play size={13} aria-hidden /> {tr('Continuar')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => run(() => botsApi.closeTask(task.id))}>
              {tr('Cerrar tarea')}
            </button>
          </div>
        </div>
      )}

      {!proceed && waitingNotice && (
        <p className="work-note" role="status">{taskLine(task, bot)}</p>
      )}

      {learned.length > 0 && <Learned botId={bot.id} memories={learned} />}
    </div>
  );
}

function Learned({ botId, memories }: { botId: string; memories: Memory[] }) {
  const act = useBots((s) => s.act);
  return (
    <div className="work-learned">
      <span className="work-learned-head"><Sparkles size={11} aria-hidden /> {tr('Ha aprendido')}</span>
      <ul>
        {memories.map((m) => (
          <li key={m.id}>
            <span className="selectable">{m.content}</span>
            <button
              type="button"
              className="btn-link"
              aria-label={tr('Olvidar: {text}', { text: m.content })}
              onClick={() => void act(() => botsApi.deleteMemory(botId, m.id))}
            >
              <Undo2 size={12} aria-hidden /> {tr('Deshacer')}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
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
        <button
          key={option}
          type="button"
          disabled={busy}
          className={option === 'accept' ? 'btn approval-primary' : option === 'decline' ? 'btn btn-danger' : 'btn'}
          onClick={() => { setBusy(true); void act(() => api.respondApproval(id, option)).finally(() => setBusy(false)); }}
        >
          {DECISION[option]?.() ?? option}
        </button>
      ))}</div>
    </div>
  );
}
