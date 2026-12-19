import {
  CalendarClock,
  Check,
  ChevronRight,
  FileCode2,
  FilePenLine,
  FileSpreadsheet,
  FileText,
  FolderSearch,
  Globe,
  ListChecks,
  Pencil,
  Play,
  Repeat,
  RotateCw,
  ShieldAlert,
  Sparkles,
  Terminal,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import { useState } from 'react';
import {
  botsApi,
  type BotLive,
  type BotRoutineInput,
  type BotRoutineProposal,
  type BotRun,
  type BotSummary,
  type BotTask,
  type BotThread,
} from '../../lib/bots/api';
import {
  canContinue,
  changedFiles,
  humanError,
  humanizeSteps,
  isPreviewableArtifact,
  liveLine,
  routineScheduleLabel,
  taskLine,
  type HumanStepKind,
} from '../../lib/bots/present';
import type { Memory } from '../../lib/context';
import { activityOperations, operationFailed } from '../../lib/turnActivity';
import { activityRow } from '../../lib/activityTimeline';
import { AGENT_NAME, basename, displayCommand, fmtDuration } from '../../lib/format';
import { api } from '../../lib/ipc';
import type { ApprovalDecision, ApprovalInfo, TimelineItem } from '../../lib/types';
import { useBots } from '../../state/bots';
import { trBackend } from '../../i18n/backend';
import { fmt, tr } from '../../i18n';
import { DelegationCard } from './DelegationCard';

/** Salida que se enseña de cada operación: basta para entenderla sin cargar el hilo. */
const MAX_OUTPUT = 4_000;
const MAX_FILE_CHIPS = 4;

const isWorkRelative = (path: string) => !/^[a-zA-Z]:[\\/]|^\//.test(path) && !path.includes('..');

function stepsLabel(count: number, filesCount: number): string {
  if (count > 0) return count === 1 ? tr('1 paso') : tr('{n} pasos', { n: count });
  return filesCount === 1 ? tr('1 archivo') : tr('{n} archivos', { n: filesCount });
}

function artifactSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const mega = bytes >= 1024 ** 2;
  return `${fmt.number(bytes / (mega ? 1024 ** 2 : 1024), { maximumFractionDigits: mega ? 1 : 0 })} ${mega ? 'MB' : 'KB'}`;
}

function artifactIcon(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'csv' || ext === 'tsv') return <FileSpreadsheet size={13} aria-hidden />;
  if (['json', 'jsonl', 'html', 'htm', 'ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'css', 'sql', 'yaml', 'yml', 'toml', 'sh', 'ps1'].includes(ext)) {
    return <FileCode2 size={13} aria-hidden />;
  }
  return <FileText size={13} aria-hidden />;
}

/**
 * Pie limpio e inline de una tarea del bot:
 * - Mientras trabaja: pulso suave + texto natural (desaparece al instante al llegar la respuesta final).
 * - Si realizó pasos técnicos: pie minimalista plegado («3 pasos ›»), sin barras ni cajas ruidosas.
 * - Artefactos creados en `work/`: tarjetas compactas que abren el visor integrado.
 * - Actualizaciones de SOUL y MEMORIA: chips mínimos al pie (con «Ver SOUL» y «Deshacer»).
 * - Propuestas de rutina: tarjeta de confirmación en 1 clic (nunca activas solas).
 * - Permisos, errores y esperas por cuota o respaldo: notas humanas claras y accionables.
 * Las preguntas del bot son texto normal: no llevan tarjeta.
 */
function stepIcon(kind: HumanStepKind) {
  switch (kind) {
    case 'web': return <Globe size={12} aria-hidden />;
    case 'explore': return <FolderSearch size={12} aria-hidden />;
    case 'read': return <FileText size={12} aria-hidden />;
    case 'edit': return <FilePenLine size={12} aria-hidden />;
    case 'command': return <Terminal size={12} aria-hidden />;
    case 'plan': return <ListChecks size={12} aria-hidden />;
    default: return <Wrench size={12} aria-hidden />;
  }
}

export function WorkCard({
  task,
  runs,
  summary,
  thread,
  live,
  onOpenSoul,
  onOpenArtifact,
  onOpenBotArtifact,
  onJumpToBot,
}: {
  task: BotTask;
  runs: BotRun[];
  summary: BotSummary;
  thread: BotThread;
  live?: BotLive;
  onOpenSoul?: () => void;
  onOpenArtifact?: (path: string) => void;
  onOpenBotArtifact?: (botId: string, path: string) => void;
  onJumpToBot?: (botId: string) => void;
}) {
  const act = useBots((s) => s.act);
  const allBots = useBots((s) => s.bots);
  const [busy, setBusy] = useState(false);
  const [showTech, setShowTech] = useState(false);
  const { bot } = summary;
  const mine = new Set(runs.map((r) => r.messageId).filter((id): id is string => !!id));
  const turn = live && mine.has(live.messageId) ? live : undefined;
  const taskMessages = thread.messages.filter((m) => mine.has(m.id));
  const items = taskMessages.flatMap((m) => (turn?.messageId === m.id ? turn.items : m.items ?? []));
  const { operations } = activityOperations(items);
  const humanSteps = humanizeSteps(operations);
  const touched = changedFiles(items, summary.workDir);
  const learned = thread.memories.filter((m) => m.author === 'agent' && !m.archived && m.sourceMessages.some((id) => mine.has(id)));
  const soulUpdated = (thread.soulUpdates ?? []).some((u) => mine.has(u.messageId));
  const proposals = (thread.proposals ?? []).filter((p) => mine.has(p.messageId) && p.status === 'pending');
  const delegations = (thread.delegations ?? []).filter((d) => d.parentTaskId === task.id && d.fromBotId === bot.id && !d.roomId);
  const artifacts = (thread.artifacts ?? []).filter((a) => a.taskId === task.id);
  const denied = runs.reduce((n, r) => n + r.autoDenied, 0);
  const error = humanError(task);
  // Si el último mensaje del turno ya llegó como `done` y no hay `turn` en vivo, ocultamos `Pensando…` de inmediato.
  const latestMsg = taskMessages.at(-1);
  const latestRun = runs.at(-1);
  const settledLocally = !turn && !!latestMsg && latestMsg.status !== 'running' && latestRun?.outcome != null;
  const running = !!turn || (task.state === 'running' && !settledLocally);
  const approvals = turn ? Object.entries(turn.approvals) : [];
  const next = bot.models[task.modelPosition + 1];
  const proceed = canContinue(task, turn);
  const isRetryableError = task.state === 'review' && !!error;
  const finished = task.state === 'done' || task.state === 'cancelled' || task.state === 'failed';
  const offer = task.waitReason === 'fallback' && next;
  const stopped = task.state === 'cancelled' && !error && runs.length > 0;
  const waitingNotice = stopped || (!running && !approvals.length && !finished && task.waitReason !== null);
  const hasDetails = operations.length > 0 || touched.length > 0;

  const runAction = (action: () => Promise<void>) => {
    setBusy(true);
    void act(action).finally(() => setBusy(false));
  };

  if (
    !running
    && !approvals.length
    && !error
    && !denied
    && !hasDetails
    && !proceed
    && !learned.length
    && !soulUpdated
    && !proposals.length
    && !delegations.length
    && !artifacts.length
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

      {artifacts.length > 0 && (
        <div className="work-artifacts" aria-label={tr('Archivos generados')}>
          {artifacts.map((art) => {
            const name = art.path.split('/').pop() ?? art.path;
            const folder = art.path.includes('/') ? art.path.slice(0, art.path.lastIndexOf('/')) : null;
            const previewable = isPreviewableArtifact(art.path) && !!onOpenArtifact;
            return (
              <button
                key={art.id}
                type="button"
                className="work-artifact-card"
                onClick={() => (previewable ? onOpenArtifact(art.path) : void act(() => botsApi.reveal(bot.id, art.path)))}
              >
                <span className="work-artifact-ico">{artifactIcon(art.path)}</span>
                <span className="work-artifact-meta">
                  <strong>{name}</strong>
                  <small>{folder ? `${folder}/ · ` : ''}{artifactSize(art.size)}</small>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {proposals.map((prop) => <RoutineProposalCard key={prop.id} proposal={prop} />)}

      {delegations.map((del) => (
        <DelegationCard
          key={del.id}
          delegation={del}
          bots={allBots.map((b) => b.bot)}
          onJumpToBot={onJumpToBot}
          onOpenArtifact={onOpenBotArtifact ?? (onOpenArtifact ? (_bid, path) => onOpenArtifact(path) : undefined)}
        />
      ))}

      {denied > 0 && (
        <p className="work-note">
          <ShieldAlert size={13} aria-hidden /> {denied === 1
            ? tr('Duovra rechazó 1 acción por los permisos o capacidades del bot.')
            : tr('Duovra rechazó {n} acciones por los permisos o capacidades del bot.', { n: denied })}
        </p>
      )}

      {(hasDetails || soulUpdated) && (
        <div className="work-meta-strip">
          {hasDetails && (
            <details className="work-steps">
              <summary className="work-steps-pill">
                <span>{stepsLabel(humanSteps.length, touched.length)}</span>
                <ChevronRight size={12} aria-hidden />
              </summary>
              <div className="work-steps-body">
                {touched.length > 0 && (
                  <div className="work-files" aria-label={tr('Archivos tocados')}>
                    {touched.slice(0, MAX_FILE_CHIPS).map((file) => (
                      isWorkRelative(file)
                        ? (
                          <button
                            key={file}
                            type="button"
                            className="work-file-chip"
                            onClick={() => (isPreviewableArtifact(file) && onOpenArtifact
                              ? onOpenArtifact(file)
                              : void act(() => botsApi.reveal(bot.id, file)))}
                          >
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
                {humanSteps.length > 0 && (
                  <ul className="work-human-steps">
                    {humanSteps.map((step) => (
                      <li key={step.key} className="work-human-step">
                        <span className="work-human-ico">{stepIcon(step.kind)}</span>
                        <span className="work-human-label">{step.label}</span>
                        {step.declined
                          ? <em className="work-human-flag">{tr('Rechazado')}</em>
                          : step.failed
                            ? <em className="work-human-flag" data-error>{tr('Falló')}</em>
                            : null}
                      </li>
                    ))}
                  </ul>
                )}
                {operations.length > 0 && (
                  <div className="work-tech-foot">
                    <button
                      type="button"
                      className="btn-link work-tech-toggle"
                      aria-expanded={showTech}
                      onClick={() => setShowTech((v) => !v)}
                    >
                      {showTech ? tr('Ocultar detalle técnico') : tr('Ver detalle técnico')}
                    </button>
                    {showTech && (
                      <ul className="work-ops">{operations.map((item) => <Operation key={item.id} item={item} />)}</ul>
                    )}
                  </div>
                )}
              </div>
            </details>
          )}

          {soulUpdated && (
            <span className="work-meta-chip" role="status">
              <Sparkles size={11} aria-hidden />
              <span>{tr('Actualizó su SOUL')}</span>
              {onOpenSoul && (
                <button type="button" className="btn-link" onClick={onOpenSoul}>
                  {tr('Ver SOUL')}
                </button>
              )}
            </span>
          )}
        </div>
      )}

      {learned.length > 0 && <Learned botId={bot.id} memories={learned} />}

      {proceed ? (
        <div className="work-pause" data-tone={isRetryableError ? 'error' : 'limit'} role="status">
          <p className="work-pause-note">{error ?? taskLine(task, bot)}</p>
          <div className="work-actions">
            {offer && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => runAction(() => botsApi.switchModel(bot.id))}>
                <Repeat size={13} aria-hidden /> {tr('Pasar a {model}', { model: `${AGENT_NAME[next.agent]} · ${next.model}` })}
              </button>
            )}
            <button type="button" className={offer ? 'btn' : 'btn btn-primary'} disabled={busy} onClick={() => runAction(() => botsApi.proceed(bot.id))}>
              {isRetryableError ? <RotateCw size={13} aria-hidden /> : <Play size={13} aria-hidden />}
              {isRetryableError ? tr('Reintentar') : tr('Continuar')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => runAction(() => botsApi.closeTask(task.id))}>
              {tr('Cerrar tarea')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {error && <p className="work-error selectable" role={finished ? undefined : 'alert'}>{error}</p>}
          {waitingNotice && <p className="work-note" role="status">{taskLine(task, bot)}</p>}
        </>
      )}
    </div>
  );
}

function RoutineProposalCard({ proposal }: { proposal: BotRoutineProposal }) {
  const act = useBots((s) => s.act);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(proposal.name);
  const [time, setTime] = useState(proposal.scheduleTime ?? '09:00');
  const [interval, setInterval] = useState(proposal.intervalMinutes ?? 60);

  const accept = async () => {
    if (busy) return;
    setBusy(true);
    const overrides: BotRoutineInput | null = editing
      ? {
          name: name.trim() || proposal.name,
          prompt: proposal.prompt,
          kind: proposal.kind,
          scheduleTime: proposal.kind === 'daily' || proposal.kind === 'weekdays' ? time : null,
          intervalMinutes: proposal.kind === 'interval' ? Math.max(15, interval) : null,
          watchTarget: proposal.kind === 'watch' ? proposal.watchTarget ?? 'inbox' : null,
          enabled: true,
        }
      : null;
    await act(() => botsApi.acceptProposal(proposal.id, overrides));
    setBusy(false);
  };

  const dismiss = async () => {
    if (busy) return;
    setBusy(true);
    await act(() => botsApi.dismissProposal(proposal.id));
    setBusy(false);
  };

  const scheduleText = routineScheduleLabel({
    kind: proposal.kind,
    scheduleTime: editing ? time : proposal.scheduleTime,
    intervalMinutes: editing ? interval : proposal.intervalMinutes,
    watchTarget: proposal.watchTarget,
  });

  return (
    <div className="work-proposal" role="region" aria-label={tr('Propuesta de rutina')}>
      <div className="work-proposal-head">
        <span className="work-proposal-kicker"><CalendarClock size={12} aria-hidden /> {tr('Rutina propuesta')}</span>
        <span className="work-proposal-sched">{scheduleText}</span>
      </div>
      <strong className="work-proposal-name">{name}</strong>
      <p className="work-proposal-prompt">{proposal.prompt}</p>

      {editing && (
        <div className="work-proposal-edit">
          <input className="input" maxLength={80} aria-label={tr('Nombre de la rutina')} value={name} onChange={(e) => setName(e.target.value)} />
          {(proposal.kind === 'daily' || proposal.kind === 'weekdays') && (
            <input className="input work-proposal-time" type="time" aria-label={tr('Hora')} value={time} onChange={(e) => setTime(e.target.value)} />
          )}
          {proposal.kind === 'interval' && (
            <input
              className="input work-proposal-time"
              type="number"
              min={15}
              max={10080}
              aria-label={tr('Cada cuántos minutos')}
              value={interval}
              onChange={(e) => setInterval(Math.max(15, Number(e.target.value) || 15))}
            />
          )}
        </div>
      )}

      <div className="work-actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void accept()}>
          <Check size={12} aria-hidden /> {tr('Activar rutina')}
        </button>
        {proposal.kind !== 'watch' && (
          <button type="button" className="btn" disabled={busy} onClick={() => setEditing((v) => !v)}>
            <Pencil size={12} aria-hidden /> {editing ? tr('Listo') : tr('Ajustar')}
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => void dismiss()}>
          <X size={12} aria-hidden /> {tr('Descartar')}
        </button>
      </div>
    </div>
  );
}

function Learned({ botId, memories }: { botId: string; memories: Memory[] }) {
  const act = useBots((s) => s.act);
  return (
    <div className="work-learned-chips" aria-label={tr('Ha aprendido')}>
      {memories.map((m) => (
        <span key={m.id} className="work-meta-chip">
          <Sparkles size={11} aria-hidden />
          <span className="work-chip-label">{tr('Ha aprendido')}:</span>
          <span className="work-chip-text selectable">{m.content}</span>
          <button
            type="button"
            className="btn-link"
            aria-label={tr('Olvidar: {text}', { text: m.content })}
            onClick={() => void act(() => botsApi.deleteMemory(botId, m.id))}
          >
            <Undo2 size={11} aria-hidden /> {tr('Deshacer')}
          </button>
        </span>
      ))}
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

/** Solicitud de permiso. El contenido completo queda a la vista: nunca se aprueba algo plegado. En una sala la firma el bot. */
export function Approval({ id, info, botName }: { id: string; info: ApprovalInfo; botName?: string }) {
  const act = useBots((s) => s.act);
  const [busy, setBusy] = useState(false);
  const who = botName ?? AGENT_NAME[info.agent];
  const title = info.kind === 'command' ? tr('quiere ejecutar un comando')
    : info.kind === 'file_change' ? tr('quiere modificar archivos')
      : info.kind === 'permissions' ? tr('pide permisos adicionales')
        : tr('quiere usar {tool}', { tool: info.tool ?? tr('una herramienta') });
  return (
    <div className="approval" role="region" aria-label={tr('Solicitud de permiso de {agent}', { agent: who })}>
      <div className="approval-head"><ShieldAlert size={15} aria-hidden /><span>{who} {title}</span></div>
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
