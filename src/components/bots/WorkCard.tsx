import {
  CalendarClock,
  Check,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Pencil,
  ShieldAlert,
  Sparkles,
  Undo2,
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
  isPreviewableArtifact,
  liveLine,
  routineScheduleLabel,
  taskLine,
} from '../../lib/bots/present';
import type { Memory } from '../../lib/context';
import { activityOperations } from '../../lib/turnActivity';
import { AGENT_NAME, displayCommand } from '../../lib/format';
import { api } from '../../lib/ipc';
import type { ApprovalDecision, ApprovalInfo } from '../../lib/types';
import { useBots } from '../../state/bots';
import { trBackend } from '../../i18n/backend';
import { fmt, tr } from '../../i18n';
import { DelegationCard } from './DelegationCard';
import { IntervalInput } from './fields';
import { TaskPause } from './TaskPause';
import { WorkSteps } from './WorkSteps';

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
  const { bot } = summary;
  const mine = new Set(runs.map((r) => r.messageId).filter((id): id is string => !!id));
  const turn = live && mine.has(live.messageId) ? live : undefined;
  const taskMessages = thread.messages.filter((m) => mine.has(m.id));
  const items = taskMessages.flatMap((m) => (turn?.messageId === m.id ? turn.items : m.items ?? []));
  const { operations } = activityOperations(items);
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
  const proceed = canContinue(task, turn);
  const finished = task.state === 'done' || task.state === 'cancelled' || task.state === 'failed';
  const stopped = task.state === 'cancelled' && !error && runs.length > 0;
  const waitingNotice = stopped || (!running && !approvals.length && !finished && task.waitReason !== null);
  const hasDetails = operations.length > 0 || touched.length > 0;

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
          {hasDetails && <WorkSteps botId={bot.id} items={items} workDir={summary.workDir} onOpenArtifact={onOpenArtifact} />}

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

      {proceed ? <TaskPause task={task} bot={bot} /> : (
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
            <IntervalInput className="input work-proposal-time" value={interval} onChange={setInterval} />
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

const DECISION: Record<ApprovalDecision, () => string> = {
  accept: () => tr('Aprobar'), acceptForSession: () => tr('Aprobar en esta sesión'), decline: () => tr('Rechazar'), cancel: () => tr('Cancelar'),
};

/** Solicitud de permiso. El contenido completo queda a la vista: nunca se aprueba algo plegado. En una sala la firma el bot.
 * Con `brief` (Oficina) solo se ofrecen Aprobar y Denegar; aprobar para toda la sesión se decide en el hilo. */
export function Approval({ id, info, botName, brief }: { id: string; info: ApprovalInfo; botName?: string; brief?: boolean }) {
  const act = useBots((s) => s.act);
  const [busy, setBusy] = useState(false);
  const who = botName ?? AGENT_NAME[info.agent];
  const quick = brief ? info.options.filter((option) => option === 'accept' || option === 'decline') : [];
  const options = quick.length ? quick : info.options;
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
      <div className="approval-btns">{options.map((option) => (
        <button
          key={option}
          type="button"
          disabled={busy}
          className={option === 'accept' ? 'btn approval-primary' : option === 'decline' ? 'btn btn-danger' : 'btn'}
          onClick={() => { setBusy(true); void act(() => api.respondApproval(id, option)).finally(() => setBusy(false)); }}
        >
          {brief && option === 'decline' ? tr('Denegar') : DECISION[option]?.() ?? option}
        </button>
      ))}</div>
    </div>
  );
}
