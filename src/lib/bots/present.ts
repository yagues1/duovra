/** Textos y lecturas de la sección Bots: qué hace cada bot, qué necesita y qué puede tocar. Sin React. */
import { tr } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { operationTarget } from '../activityTimeline';
import { AGENT_NAME, fmtTime } from '../format';
import { operationKind } from '../turnActivity';
import type { TimelineItem } from '../types';
import type { BotAgent, BotLimits, BotLive, BotRun, BotSummary, BotTask, BotThread, PermissionLevel } from './api';

const FENCE = '```duovra-bot';

/** Quita el bloque con el que el bot cierra el turno, también mientras se está escribiendo. */
export function withoutReply(text: string, streaming = false): string {
  const at = text.lastIndexOf(FENCE);
  if (at >= 0 && (at === 0 || text[at - 1] === '\n')) {
    const close = text.indexOf('\n```', at + FENCE.length);
    const rest = close < 0 ? '' : text.slice(close + 4).trim();
    return [text.slice(0, at).trimEnd(), rest].filter(Boolean).join('\n\n');
  }
  // Un cierre a medio llegar («```duov») no debe parpadear como código, sin cortar cierres de bloques normales.
  const cut = text.lastIndexOf('\n') + 1;
  const head = text.slice(0, cut);
  const tail = text.slice(cut);
  const openFence = ((head.match(/^```/gm)?.length ?? 0) % 2) === 1;
  if (!openFence && tail && FENCE.startsWith(tail) && (streaming || tail.length > 3)) {
    return head.trimEnd();
  }
  return text;
}

export const LEVELS: PermissionLevel[] = ['ask', 'workspace', 'autonomous'];
export function levelName(level: PermissionLevel): string {
  return level === 'ask' ? tr('Preguntar') : level === 'workspace' ? tr('Su espacio') : tr('Autónomo');
}

/**
 * Qué protege de verdad cada proveedor en cada nivel. Claude Code no trae sandbox en Windows: manda el
 * permiso. Codex sí limita la escritura, pero no la lectura. Medido en `docs/bots-architecture.md` §6.
 */
export function isolationLine(agent: BotAgent, level: PermissionLevel): string {
  if (agent === 'claude') {
    return level === 'ask' ? tr('Pide permiso para escribir, ejecutar o salir de sus carpetas. Sin sandbox del sistema.')
      : level === 'workspace' ? tr('Edita en sus carpetas y pregunta por lo demás. Sin sandbox del sistema.')
        : tr('Edita solo en sus carpetas y no ejecuta programas. Para ejecutar comandos, usa «Su espacio» o un bot con Codex.');
  }
  return level === 'ask' ? tr('Pide permiso antes de casi todos los comandos. El sandbox bloquea escribir fuera de sus carpetas, pero puede leer el resto del equipo.')
    : level === 'workspace' ? tr('Ejecuta y edita en sus carpetas, y pregunta para salir. El sandbox bloquea escribir fuera, pero puede leer el resto del equipo.')
      : tr('Trabaja sin preguntar. El sandbox bloquea escribir fuera de sus carpetas, pero puede leer el resto del equipo.');
}

/** La línea del modelo principal y, si un respaldo es de otro proveedor, también la suya. */
export function isolationLines(agents: readonly BotAgent[], level: PermissionLevel): string[] {
  const [main, ...rest] = [...new Set(agents)];
  if (!main) return [];
  return [isolationLine(main, level), ...rest.map((agent) => tr('Con el respaldo de {agent}: {text}', { agent: AGENT_NAME[agent], text: isolationLine(agent, level) }))];
}

/** `needs`: espera al usuario. `waiting`: seguirá solo. */
export type BotMoment = 'needs' | 'working' | 'waiting' | 'paused' | 'free';

export function botMoment({ bot, task }: BotSummary, live?: BotLive): BotMoment {
  if (live && Object.keys(live.approvals).length) return 'needs';
  if (live || task?.state === 'running') return 'working';
  if (bot.state === 'paused') return 'paused';
  if (task?.state === 'waiting') {
    return task.waitReason === 'retry' || (task.waitReason === 'quota' && task.resumeAt != null) || task.waitReason === 'day' ? 'waiting' : 'needs';
  }
  return task?.state === 'review' ? 'needs' : 'free';
}

/** Última operación del turno en pocas palabras. */
export function liveLine(items: readonly TimelineItem[]): string {
  const item = items.findLast((i) => operationKind(i) !== null || (i.kind === 'text' && i.status === 'running' && !!i.text));
  if (!item) return tr('Pensando…');
  if (item.kind === 'text') return tr('Escribe su respuesta');
  const target = operationTarget(item).split('\n')[0];
  switch (operationKind(item)) {
    case 'command': return tr('Ejecuta {target}', { target });
    case 'read': return tr('Lee {target}', { target });
    case 'search': return tr('Busca {target}', { target });
    case 'edit': return tr('Edita {target}', { target });
    case 'web': return tr('Consulta la web');
    case 'plan': return tr('Organiza el trabajo');
    default: return tr('Usa {target}', { target });
  }
}

/** Por qué está parada una tarea y qué pasa después. */
export function taskLine(task: BotTask, bot: { limits: BotLimits; state: string }): string {
  if (task.state === 'queued') return tr('En cola');
  if (task.state === 'running') return tr('Trabajando');
  if (task.state === 'done') return tr('Hecho');
  if (task.state === 'failed') return tr('No se pudo completar');
  if (task.state === 'cancelled') return tr('Cerrada sin terminar');
  if (task.state === 'review') return task.error ? tr('Se ha detenido por un error') : tr('Detenida');
  switch (task.waitReason) {
    case 'permission': return tr('Pide permiso');
    case 'question': return task.error ? tr('No puede seguir así') : tr('Espera tu respuesta');
    case 'fallback': return tr('Su modelo no está disponible');
    case 'quota': return task.resumeAt ? tr('Sin cuota. Sigue a las {time}', { time: fmtTime(task.resumeAt) }) : tr('Se ha quedado sin cuota');
    case 'limit': return tr('Ha llegado al límite de la tarea');
    case 'day': return tr('Ha usado sus {n} turnos de hoy. Sigue mañana', { n: bot.limits.maxTurnsPerDay });
    case 'retry': return tr('Ha fallado la conexión. Lo intenta otra vez en unos segundos');
    default: return tr('En espera');
  }
}

export function botLine(summary: BotSummary, live?: BotLive): string {
  const moment = botMoment(summary, live);
  if (live && moment === 'needs') return tr('Pide permiso');
  if (moment === 'working') return live ? liveLine(live.items) : tr('Empieza a trabajar');
  if (moment === 'paused') return tr('En pausa');
  if (summary.task) return taskLine(summary.task, summary.bot);
  return summary.bot.role || (summary.last?.summary ?? tr('Libre'));
}

export const errorLine = (task: BotTask): string | null => (task.error ? trBackend(task.error) : null);

export const turnsIn = (task: BotTask, runs: readonly BotRun[]): number =>
  Math.max(0, ...runs.filter((r) => r.taskId === task.id).map((r) => r.turn)) - task.grantTurn;

/** Se puede pulsar «Continuar»: parada, sin turno vivo y sin nada que vaya a seguir por su cuenta enseguida. */
export const canContinue = (task: BotTask, live?: BotLive): boolean =>
  !live && (task.state === 'review' || (task.state === 'waiting' && task.waitReason !== 'permission' && task.waitReason !== 'retry'));

export type ThreadEntry =
  | { kind: 'user' | 'bot'; key: string; message: BotThread['messages'][number]; run?: BotRun }
  | { kind: 'task'; key: string; task: BotTask; runs: BotRun[] };

/**
 * Hilo de mensajería: lo que escribió el usuario, lo que respondió el bot y, tras lo último de cada
 * tarea, su tarjeta. Los avisos internos que abren los turnos siguientes no los escribió nadie.
 */
export function threadEntries(thread: BotThread): ThreadEntry[] {
  const byMessage = new Map(thread.runs.flatMap((r) => (r.messageId ? [[r.messageId, r] as const] : [])));
  const out: ThreadEntry[] = [];
  const end = new Map<string, number>();
  thread.messages.forEach((message, i) => {
    // El turno se apunta en la respuesta; el mensaje que la abrió va justo antes.
    const run = byMessage.get(message.role === 'assistant' ? message.id : thread.messages[i + 1]?.id ?? '');
    if (message.role === 'user' && run && run.reason !== 'start' && run.reason !== 'answer') return;
    out.push({ kind: message.role === 'user' ? 'user' : 'bot', key: message.id, message, run });
    if (run) end.set(run.taskId, out.length);
  });
  const cards = thread.tasks
    .filter((task) => task.state !== 'queued' && (end.has(task.id) || ['running', 'waiting', 'review'].includes(task.state)))
    .map((task) => ({ at: end.get(task.id) ?? out.length, entry: { kind: 'task' as const, key: 'task:' + task.id, task, runs: thread.runs.filter((r) => r.taskId === task.id) } }))
    .sort((a, b) => b.at - a.at);
  for (const { at, entry } of cards) out.splice(at, 0, entry);
  return out;
}
