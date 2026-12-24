/** Textos y lecturas de la sección Bots: qué hace cada bot, qué necesita y qué puede tocar. Sin React. */
import { tr, fmt } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { operationTarget } from '../operationTarget';
import { AGENT_NAME, basename, fmtTime } from '../format';
import { layoutTurn, operationKind } from '../turnActivity';
import type { TimelineItem } from '../types';
import type { BuddyMood } from '../../components/bots/Buddy';
import { DEFAULT_MAX_HANDOFFS, MAX_MAX_HANDOFFS, MIN_MAX_HANDOFFS, type Bot, type BotAgent, type BotDelegation, type BotLimits, type BotLive, type BotRoom, type BotRoomConfigInput, type BotRoomMessage, type BotRoomTeamRun, type BotRoomThread, type BotRoomTurn, type BotRoutine, type BotRun, type BotSummary, type BotTask, type BotThread, type PermissionLevel, type RoutineKind, type TeamMessage } from './api';

const FENCE = '```duovra-bot';
const TEAM_FENCE = '```duovra-team';
const LEADER_FENCE = '```duovra-leader';

/** Quita el bloque con el que el bot cierra el turno, también mientras se está escribiendo. */
export const withoutReply = (text: string, streaming = false): string => withoutBlock(text, FENCE, streaming);

/**
 * Lo que el Líder lleva escrito: su decisión no se enseña en crudo y una propuesta de equipo sale como tarjeta
 * al acabar. `drafting`: está escribiendo una propuesta.
 */
export function assistantDraft(items: readonly TimelineItem[]): { text: string; drafting: boolean } {
  const raw = layoutTurn(items, true).answer?.text ?? '';
  const decision = raw.lastIndexOf(LEADER_FENCE);
  const drafting = raw.includes(TEAM_FENCE) || (decision >= 0 && raw.slice(decision).includes('propose'));
  return { text: withoutBlock(withoutBlock(raw, LEADER_FENCE, true), TEAM_FENCE, true), drafting };
}

function withoutBlock(text: string, fence: string, streaming: boolean): string {
  const at = text.lastIndexOf(fence);
  if (at >= 0 && (at === 0 || text[at - 1] === '\n')) {
    const close = text.indexOf('\n```', at + fence.length);
    const rest = close < 0 ? '' : text.slice(close + 4).trim();
    return [text.slice(0, at).trimEnd(), rest].filter(Boolean).join('\n\n');
  }
  // Un cierre a medio llegar («```duov») no debe parpadear como código, sin cortar cierres de bloques normales.
  const cut = text.lastIndexOf('\n') + 1;
  const head = text.slice(0, cut);
  const tail = text.slice(cut);
  const openFence = ((head.match(/^```/gm)?.length ?? 0) % 2) === 1;
  if (!openFence && tail && fence.startsWith(tail) && (streaming || tail.length > 3)) {
    return head.trimEnd();
  }
  return text;
}

export const LEVELS: PermissionLevel[] = ['ask', 'workspace', 'autonomous'];
export function levelName(level: PermissionLevel): string {
  return level === 'ask' ? tr('Solo consultar') : level === 'workspace' ? tr('Su espacio') : tr('Autónomo');
}

/**
 * Alcance real de cada proveedor en cada nivel (`docs/bots-architecture.md` §6):
 * - «Preguntar»: pide permiso para escribir, ejecutar comandos o salir de sus carpetas.
 * - «Su espacio»: fluido para leer, investigar en web, editar en sus carpetas y lanzar comandos seguros.
 * - «Autónomo»: independencia real con guarda mínima contra comandos catastróficos y rutas críticas.
 */
export function isolationLine(agent: BotAgent, level: PermissionLevel): string {
  if (agent === 'claude') {
    return level === 'ask' ? tr('Pide permiso para escribir, ejecutar o salir de sus carpetas.')
      : level === 'workspace' ? tr('Lee, investiga en web, edita en sus carpetas y ejecuta comandos seguros sin interrumpirte; pregunta al escribir fuera o lanzar comandos de riesgo.')
        : tr('Trabaja con autonomía real: lee, edita, busca en web y ejecuta comandos sin preguntar. Solo bloquea acciones catastróficas y credenciales críticas.');
  }
  if (agent === 'google') {
    return level === 'ask' ? tr('Antigravity restringe por categoría (escritura, comandos, MCP y acceso fuera de su carpeta), sin revisión síncrona por comando. Lo bloqueado por el perfil te pide permiso para reanudar el turno.')
      : level === 'workspace' ? tr('Edita archivos en su espacio y accede a carpetas conectadas, salvo si alguna es de solo lectura: entonces pide permiso antes. Bloquea comandos y MCP por política y te pide permiso para reanudar si los necesita. Antigravity no tiene hook síncrono por comando ni guarda por ruta.')
        : tr('Trabaja en modo automático con las capacidades activas del bot. Aviso: Antigravity CLI no ofrece hook síncrono por comando, por lo que no puede filtrar comandos peligrosos uno a uno antes de ejecutarse.');
  }
  return level === 'ask' ? tr('Pide permiso antes de casi todos los comandos. El sandbox bloquea escribir fuera de sus carpetas.')
    : level === 'workspace' ? tr('Trabaja con fluidez en sus carpetas con acceso web y comandos seguros; el sandbox contiene la escritura dentro de sus carpetas.')
      : tr('Trabaja con autonomía real y sin sandbox restrictivo: ejecuta scripts, edita proyectos y consulta recursos sin preguntar. Solo bloquea acciones catastróficas y credenciales críticas.');
}

/** La línea del modelo principal y, si un respaldo es de otro proveedor, también la suya. */
export function isolationLines(agents: readonly BotAgent[], level: PermissionLevel): string[] {
  const [main, ...rest] = [...new Set(agents)];
  if (!main) return [];
  return [isolationLine(main, level), ...rest.map((agent) => tr('Con el respaldo de {agent}: {text}', { agent: AGENT_NAME[agent], text: isolationLine(agent, level) }))];
}

/** `needs`: espera al usuario. `waiting`: seguirá solo. */
export type BotMoment = 'needs' | 'working' | 'waiting' | 'free';

export function botMoment({ task }: Pick<BotSummary, 'task'>, live?: BotLive): BotMoment {
  if (live && Object.keys(live.approvals).length) return 'needs';
  if (live || task?.state === 'running') return 'working';
  if (task?.state === 'waiting') {
    // Solo permisos pendientes, preguntas reales al usuario u ofertas explícitas de respaldo requieren atención.
    // `quota` (tenga o no `resumeAt`), `day` y pausas automáticas (`retry`, `limit`) nunca entran en `needs`.
    return task.waitReason === 'permission' || task.waitReason === 'question' || task.waitReason === 'fallback'
      ? 'needs'
      : 'waiting';
  }
  return task?.state === 'review' ? 'needs' : 'free';
}

/** Tiene un turno en marcha, aunque espere un permiso: hay algo que detener. */
export const isBusy = ({ task }: Pick<BotSummary, 'task'>, live?: BotLive): boolean =>
  !!live || task?.state === 'running' || (task?.state === 'waiting' && (task.waitReason === 'permission' || task.waitReason === 'retry'));

/** ¿La tarea es de una sala? Lo que pida se responde en ella, no en el hilo 1-a-1. */
export const isRoomTask = (task: Pick<BotTask, 'source'> | null | undefined, roomId?: string): boolean => {
  const source = task?.source;
  return roomId ? source === `room:${roomId}` || !!source?.startsWith(`room:${roomId}:`) : !!source?.startsWith('room:');
};

/**
 * Miembro de la sala que pide permiso en ella. El turno vivo manda; la tarea guardada cubre el arranque,
 * cuando aún no se sigue ningún turno.
 */
export function roomNeeds(room: Pick<BotRoom, 'id' | 'memberIds'>, summaries: readonly BotSummary[], live: Record<string, BotLive>): string | null {
  return room.memberIds.find((botId) => {
    const turn = live[botId];
    if (turn) return turn.roomId === room.id && Object.keys(turn.approvals).length > 0;
    const task = summaries.find((b) => b.bot.id === botId)?.task;
    return task?.state === 'waiting' && task.waitReason === 'permission' && isRoomTask(task, room.id);
  }) ?? null;
}

/** Configuración de la sala con unos cambios: mantiene válidos los roles, el aislamiento y el Líder. */
export function roomConfig(room: BotRoom, patch: Partial<BotRoomConfigInput> = {}): BotRoomConfigInput {
  const memberIds = patch.memberIds ?? room.memberIds;
  const supportIds = (patch.supportIds ?? room.supportIds ?? []).filter((id) => memberIds.includes(id));
  const blindIds = (patch.blindIds ?? room.blindIds ?? []).filter((id) => memberIds.includes(id));
  const mode = patch.mode ?? (room.mode === 'team' ? 'team' : 'free');
  const rawLeader = patch.leader !== undefined ? patch.leader : (room.leader ?? null);
  const leader = rawLeader?.model.trim() ? rawLeader : null;
  const leaderAppearance = patch.leaderAppearance !== undefined ? patch.leaderAppearance : (room.leaderAppearance ?? null);
  const rawLeaderName = patch.leaderName !== undefined ? patch.leaderName : (room.leaderName ?? null);
  const leaderName = rawLeaderName?.trim() ? rawLeaderName.trim() : null;
  const rawMax = patch.maxHandoffs ?? room.maxHandoffs ?? DEFAULT_MAX_HANDOFFS;
  const maxHandoffs = Math.max(MIN_MAX_HANDOFFS, Math.min(MAX_MAX_HANDOFFS, Math.round(rawMax || DEFAULT_MAX_HANDOFFS)));
  return {
    name: patch.name?.trim() || room.name,
    description: patch.description ?? room.description ?? '',
    folders: patch.folders ?? room.folders ?? [],
    mode,
    leader,
    leaderAppearance,
    leaderName,
    dynamics: patch.dynamics ?? room.dynamics ?? '',
    maxHandoffs,
    memberIds,
    supportIds,
    blindIds,
  };
}

/** Un bot con trabajo a la vista en la sala. Sin `live`, espera a quien responde su consulta. */
export interface RoomTurn {
  bot: string;
  taskId?: string;
  live?: BotLive;
}
export interface RoomWork {
  turns: RoomTurn[];
  /** Encargos a otros bots de cada tarea: se enseñan dentro del trabajo de quien los hizo. */
  consults: Map<string, BotDelegation[]>;
  /** Los que esperan confirmación, tras el mensaje que los propuso. */
  pending: Map<string, BotDelegation[]>;
  /** Sin trabajo a la vista al que unirse. */
  orphan: BotDelegation[];
  /** Turno vivo de una tarea, también si es la de un consultado. */
  liveOf: (taskId: string | null | undefined) => BotLive | undefined;
  /** Consulta cuya respuesta espera una tarea. */
  waitingFor: (taskId: string | null | undefined) => BotDelegation | undefined;
}

/**
 * Reparte lo que pasa en la sala: quién tiene turno propio y qué es ayuda dentro del trabajo de otro.
 * Una consulta (`returnToMe`) no abre turno: el paso sigue siendo de quien preguntó hasta que recibe la respuesta.
 * `halted`: tareas paradas que la sala enseña aunque no tengan turno ni mensaje.
 */
export function roomWork(
  room: Pick<BotRoom, 'id' | 'memberIds'>,
  { live, delegations, messages, turns, halted = [] }: {
    live: Record<string, BotLive>;
    delegations: readonly BotDelegation[];
    messages: readonly BotRoomMessage[];
    turns: readonly BotRoomTurn[];
    halted?: readonly string[];
  },
): RoomWork {
  const working: RoomTurn[] = room.memberIds.flatMap((bot) => {
    const l = live[bot];
    // Si la sala se abrió con el turno empezado, la tarea se sabe por la lista de turnos.
    return l?.roomId === room.id ? [{ bot, live: l, taskId: l.taskId ?? turns.find((t) => t.messageId === l.messageId)?.taskId }] : [];
  });
  const said = new Set(messages.flatMap((m) => (m.taskId ? [m.taskId] : [])));
  const liveOf: RoomWork['liveOf'] = (taskId) => (taskId ? working.find((t) => t.taskId === taskId)?.live : undefined);
  const asking = delegations.filter((d) => d.status === 'running' && d.returnToMe);
  const waitingFor: RoomWork['waitingFor'] = (taskId) => (taskId ? asking.find((d) => d.parentTaskId === taskId) : undefined);
  const helping = new Set(asking.map((d) => d.childTaskId));
  const shown: RoomTurn[] = working.filter((t) => !helping.has(t.taskId ?? null));
  for (const d of asking) {
    if (!helping.has(d.parentTaskId) && !said.has(d.parentTaskId) && !shown.some((t) => t.taskId === d.parentTaskId)) shown.push({ bot: d.fromBotId, taskId: d.parentTaskId });
  }

  const visible = new Set<string | null | undefined>([...said, ...halted, ...shown.map((t) => t.taskId)]);
  const consults: RoomWork['consults'] = new Map();
  const pending: RoomWork['pending'] = new Map();
  const orphan: BotDelegation[] = [];
  const add = (map: Map<string, BotDelegation[]>, d: BotDelegation) => map.set(d.parentTaskId, [...(map.get(d.parentTaskId) ?? []), d]);
  // Por profundidad: lo que pidió un consultado cuelga de la consulta que ya se ha colocado.
  for (const d of delegations.slice().sort((a, b) => a.depth - b.depth)) {
    if (d.status === 'pending_confirm' && said.has(d.parentTaskId)) add(pending, d);
    else if (d.status !== 'pending_confirm' && visible.has(d.parentTaskId)) {
      add(consults, d);
      if (d.childTaskId) visible.add(d.childTaskId);
    } else orphan.push(d);
  }
  return { turns: shown, consults, pending, orphan, liveOf, waitingFor };
}

/**
 * Respuesta de una consulta, tal como se enseña. La lista de archivos que Duovra añade al final es para el
 * bot que preguntó (`settle_delegation_if_child`): aquí salen como archivos que se pueden abrir.
 */
export const consultAnswer = (d: BotDelegation): string =>
  withoutReply((d.answer ?? d.resultSummary ?? '').split('\n\nArchivos en tu carpeta de trabajo:\n')[0]).trim();

/** Quien coordina los encargos de una sala en modo Equipo (`currentBotId` mientras decide). */
export const LEADER_ID = 'leader';

/** Nombre visible del Líder de la sala (por defecto `Líder`). */
export function leaderDisplayName(room?: Pick<BotRoom, 'leaderName'> | null): string {
  return room?.leaderName?.trim() || tr('Líder');
}

const REVIEWER_RE = /\b(juez|revisor|revisora|auditor|auditora|evaluador|evaluadora|verificador|verificadora|contraste|reviewer|judge|qa)\b/i;

function isReviewerBot(bot: Pick<Bot, 'id' | 'name' | 'role'> | undefined, blindIds?: readonly string[]): boolean {
  if (!bot) return false;
  if (blindIds?.includes(bot.id)) return true;
  return REVIEWER_RE.test(`${bot.name} ${bot.role}`);
}

/** ¿Debe aparecer este mensaje del Líder en el hilo principal de la sala? */
export function isVisibleLeaderMessage(message: TeamMessage, liveMessageId?: string | null): boolean {
  if (liveMessageId && message.id === liveMessageId) return false;
  if (message.role === 'user') return message.content.trim().length > 0;
  if (message.action === 'dispatch') return false;
  const failed = message.status === 'error' || (Boolean(message.error) && !message.content.trim());
  if (failed) return true;
  if (message.status === 'running' || message.status === 'cancelled') return false;
  return Boolean(message.content.trim() || message.plan || message.planError);
}

export type RoomTimelineEntry =
  | { kind: 'room'; key: string; at: number; index: number; message: BotRoomMessage }
  | { kind: 'leader'; key: string; at: number; message: TeamMessage };

/**
 * Fusiona `bot_room_messages` y los mensajes visibles del Líder con ordenación determinista:
 * en colisiones de milisegundo en `createdAt`, el mensaje del usuario (o de un especialista) queda
 * siempre encima de la respuesta del Líder que lo disparó, conservando el orden lógico y `seq`.
 */
export function roomTimeline(
  messages: readonly BotRoomMessage[],
  leaderMessages: readonly TeamMessage[],
  liveMessageId?: string | null,
): RoomTimelineEntry[] {
  const roomEntries: Array<Extract<RoomTimelineEntry, { kind: 'room' }>> = messages
    .map((message, index) => ({ kind: 'room' as const, key: message.id, at: message.createdAt, index, message }))
    .sort((a, b) => a.at - b.at || a.index - b.index);

  const leaderEntries: Array<Extract<RoomTimelineEntry, { kind: 'leader' }>> = leaderMessages
    .filter((m) => isVisibleLeaderMessage(m, liveMessageId))
    .map((message, index) => ({ kind: 'leader' as const, key: message.id, at: message.createdAt, message, seq: message.seq ?? index }))
    .sort((a, b) => a.at - b.at || a.seq - b.seq || a.key.localeCompare(b.key))
    .map(({ kind, key, at, message }) => ({ kind, key, at, message }));

  const out: RoomTimelineEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < roomEntries.length && j < leaderEntries.length) {
    const r = roomEntries[i];
    const l = leaderEntries[j];
    if (r.at < l.at) {
      out.push(r);
      i++;
    } else if (l.at < r.at) {
      out.push(l);
      j++;
    } else {
      // Empate de milisegundos: pre-creación del usuario primero; si el Líder responde, siempre debajo del mensaje de sala.
      const takeLeader = l.message.role === 'user' || r.message.senderKind === 'system';
      if (takeLeader) {
        out.push(l);
        j++;
      } else {
        out.push(r);
        i++;
      }
    }
  }
  while (i < roomEntries.length) out.push(roomEntries[i++]);
  while (j < leaderEntries.length) out.push(leaderEntries[j++]);
  return out;
}

/** Estado emocional real del `<Buddy>` del Líder según el estado de la sala. */
export function leaderMood({
  leaderLive,
  teamRun,
  messages = [],
  leaderMessages = [],
  needs = null,
}: {
  leaderLive?: { items: TimelineItem[] } | null;
  teamRun?: BotRoomTeamRun | null;
  messages?: readonly BotRoomMessage[];
  leaderMessages?: readonly TeamMessage[];
  needs?: string | null;
}): BuddyMood {
  if (needs) return 'waiting';
  if (leaderLive) return 'working';
  if (teamRun) {
    if (teamRun.state === 'running') return 'working';
    if (teamRun.state === 'paused') return teamRun.pauseReason === 'quota' ? 'paused' : 'waiting';
    if (teamRun.state === 'failed') {
      const dismissed = messages.some((m) => m.senderKind === 'user' && m.createdAt > (teamRun.finishedAt ?? 0));
      if (!dismissed) return 'error';
    }
  }
  const last = leaderMessages.at(-1);
  if (last && last.role === 'assistant') {
    if (last.status === 'error' || (Boolean(last.error) && !last.content.trim()) || Boolean(last.planError)) {
      return 'error';
    }
  }
  return 'idle';
}

/** Línea única y discreta de progreso activo de una sala cooperativa. */
export interface TeamRunBar {
  botId: string;
  actor: string;
  tone: 'running' | 'waiting' | 'error';
  status: string;
  stoppable: boolean;
  /** Pausa por falta de cuota: se muestra en reposo, sin gesto de «te necesita». */
  quota?: boolean;
}

function quotaResumeAt(run: BotRoomTeamRun, own: BotTask | null): number | null {
  if (own?.resumeAt) return own.resumeAt;
  if (!run.pauseDetail) return null;
  try {
    const parsed = JSON.parse(run.pauseDetail) as { resumeAt?: unknown };
    return typeof parsed?.resumeAt === 'number' && Number.isFinite(parsed.resumeAt) ? parsed.resumeAt : null;
  } catch {
    return null;
  }
}

/** `null` si no hay encargo cooperativo activo, turno del Líder en vivo ni fallo reciente que enseñar. */
export function teamRunBar(
  run: BotRoomTeamRun | null | undefined,
  { messages, live, leaderLive, leaderName, blindIds, botById, summary, asks, nameOf }: {
    messages: readonly BotRoomMessage[];
    live?: BotLive;
    /** Turno en vivo del Líder, si está preparando respuesta o propuesta. */
    leaderLive?: { items: TimelineItem[] } | null;
    leaderName?: string;
    blindIds?: readonly string[];
    botById?: ReadonlyMap<string, Bot>;
    summary?: Pick<BotSummary, 'bot' | 'task'>;
    /** A quién está consultando el bot activo, con su turno si ya ha empezado. */
    asks?: { botId?: string; name: string; live?: BotLive };
    nameOf: (botId: string | null | undefined) => string;
  },
): TeamRunBar | null {
  const leader = leaderName?.trim() || tr('Líder');
  const leaderRunning = (): TeamRunBar => {
    const drafting = leaderLive ? assistantDraft(leaderLive.items).drafting : false;
    return {
      botId: LEADER_ID,
      actor: leader,
      tone: 'running',
      status: drafting ? tr('{name} preparando el equipo…', { name: leader }) : tr('{name} preparando respuesta…', { name: leader }),
      stoppable: true,
    };
  };
  if (!run) return leaderLive ? leaderRunning() : null;
  const leads = run.currentBotId === LEADER_ID;
  const actor = leads ? leader : nameOf(run.currentBotId);
  const base = { botId: run.currentBotId, actor };
  const task = summary?.task;
  const own = !leads && task && isRoomTask(task, run.roomId) ? task : null;
  if (run.state === 'failed') {
    const dismissed = messages.some((m) => m.senderKind === 'user' && m.createdAt > (run.finishedAt ?? 0));
    if (dismissed) return leaderLive ? leaderRunning() : null;
    const status = own?.state === 'review' || !run.error ? tr('Se ha detenido por un error') : humanReason(trBackend(run.error));
    return { ...base, tone: 'error', status, stoppable: false };
  }
  if (run.state !== 'running' && run.state !== 'paused') {
    return leaderLive ? leaderRunning() : null;
  }
  const waiting = (status: string, override?: Partial<Pick<TeamRunBar, 'botId' | 'actor'>>): TeamRunBar => ({
    ...base,
    ...override,
    tone: 'waiting',
    status,
    stoppable: true,
  });
  if (run.state === 'paused') {
    if (run.pauseReason === 'quota') {
      const at = quotaResumeAt(run, own);
      const status = at
        ? tr('{name} sin cuota · sigue a las {time}', { name: actor, time: fmtTime(at) })
        : tr('{name} sin cuota', { name: actor });
      return { ...waiting(status), quota: true };
    }
    if (run.pauseReason === 'question') return waiting(tr('{name} espera tu respuesta', { name: actor }));
    if (run.pauseReason === 'permission') return waiting(tr('{name} pide permiso', { name: actor }));
    if (run.pauseReason === 'handoff_limit') return waiting(tr('Alcanzó el límite de delegaciones'));
    if (run.pauseReason === 'retry_limit') return waiting(tr('Pausado para evitar un bucle'));
    if (run.pauseReason === 'invalid_target') return waiting(tr('{name} espera tus indicaciones', { name: actor }));
    return waiting(tr('Autonomía en pausa'));
  }
  if (leads) {
    return leaderRunning();
  }
  if (live?.roomId === run.roomId && Object.keys(live.approvals).length) {
    return waiting(tr('{name} pide permiso', { name: actor }));
  }
  if (asks) {
    return asks.live && Object.keys(asks.live.approvals).length
      ? waiting(tr('{name} pide permiso', { name: asks.name }), { botId: asks.botId ?? run.currentBotId, actor: asks.name })
      : { ...base, tone: 'running', status: tr('{name} consultando a {helper}…', { name: actor, helper: asks.name }), stoppable: true };
  }
  if (task && !own) return waiting(tr('{name} en cola…', { name: actor }));
  if (own && own.state !== 'running') return waiting(`${actor} · ${taskLine(own, summary!.bot)}`);
  const currentBot = summary?.bot ?? botById?.get(run.currentBotId);
  const status = isReviewerBot(currentBot, blindIds)
    ? tr('{name} revisando…', { name: actor })
    : tr('{name} trabajando…', { name: actor });
  return { ...base, tone: 'running', status, stoppable: true };
}

/** Estado visual de la mascota derivado del momento real del bot. */
export function botMood(summary: BotSummary, live?: BotLive): BuddyMood {
  const moment = botMoment(summary, live);
  if (moment === 'working') return 'working';
  if (moment === 'needs') return summary.task?.state === 'review' && summary.task.error ? 'error' : 'waiting';
  if (moment === 'waiting') {
    return summary.task?.waitReason === 'quota' || summary.task?.waitReason === 'day' ? 'paused' : 'waiting';
  }
  if (summary.task?.state === 'failed') return 'error';
  return 'idle';
}

const RAW_PATH_RE = /%appdata%|appdata[\\/]|(?:^|\s)cd\s+["']?[a-z]:[\\/]|[a-z]:[\\/][^ \n]{6,}|[\\/]{2}[^\s]+/i;
const NOISY_TARGET_RE = /(?:\$[a-z_]\w*|\bget-childitem\b|\bforeach(?:-object)?\b|\bselect-string\b|\bget-content\b|^select:[a-z0-9_:-]+|\*\*\/|[|;<>`{}])/i;

/** En la ficha de un bot, dice dónde se decide el permiso. */
const permissionLine = (inRoom: boolean): string => (inRoom ? tr('Pide permiso en una sala') : tr('Pide permiso'));

function cleanDisplayFile(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed || trimmed.includes('*') || trimmed.includes('?') || NOISY_TARGET_RE.test(trimmed)) return '';
  const name = basename(trimmed);
  if (!name || name === '.' || name === '..' || name.length > 72) return '';
  return name;
}

function itemCommandText(item: TimelineItem): string {
  if (item.kind === 'command' && typeof item.command === 'string') return item.command;
  const input = item.input as Record<string, unknown> | undefined;
  const raw = input?.command ?? input?.CommandLine ?? input?.command_line ?? input?.cmd ?? input?.Command ?? input?.script;
  return typeof raw === 'string' ? raw : '';
}

function itemFiles(item: TimelineItem): string[] {
  const out: string[] = [];
  const add = (raw?: string) => {
    const clean = cleanDisplayFile(raw);
    if (clean && !out.includes(clean)) out.push(clean);
  };
  if (item.changes?.length) {
    for (const change of item.changes) add(change.path);
  }
  const actions = (item as { actions?: Array<{ path?: string; name?: string }> }).actions;
  if (Array.isArray(actions)) {
    for (const action of actions) add(action.path ?? action.name);
  }
  const input = item.input as Record<string, unknown> | undefined;
  if (input) {
    for (const key of ['file_path', 'path', 'TargetFile', 'AbsolutePath', 'FilePath', 'notebook_path']) {
      if (typeof input[key] === 'string') add(input[key] as string);
    }
  }
  return out;
}

function isWebToolPrep(item: TimelineItem): boolean {
  if (item.kind !== 'tool') return false;
  const tool = (item.tool ?? '').toLowerCase();
  if (tool !== 'toolsearch') return false;
  const target = operationTarget(item).toLowerCase();
  return /web|fetch|search|internet|url/.test(target);
}

/** Trabajo que el agente pasa a un subagente suyo: `Task`/`Agent` en Claude Code, agentes colaboradores en Codex. */
const SUBAGENT_TOOLS = new Set(['Task', 'Agent', 'collabAgentToolCall', 'subAgentActivity']);
const isSubagent = (item: TimelineItem): boolean => item.kind === 'tool' && !!item.tool && SUBAGENT_TOOLS.has(item.tool);

/** Última operación del turno en pocas palabras naturales, sin exponer rutas crudas ni scripts. */
export function liveLine(items: readonly TimelineItem[]): string {
  const item = items.findLast((i) => operationKind(i) !== null || (i.kind === 'text' && i.status === 'running' && !!i.text));
  if (!item) return tr('Pensando…');
  if (item.kind === 'text') return tr('Escribiendo…');
  if (isWebToolPrep(item)) return tr('Consultando la web…');
  if (isSubagent(item)) return tr('Trabajando con un subagente…');
  const target = operationTarget(item).split('\n')[0].trim();
  const safeTarget = !target || RAW_PATH_RE.test(target) || NOISY_TARGET_RE.test(target) ? '' : target;
  switch (operationKind(item)) {
    case 'command': return safeTarget ? tr('Ejecutando {target}', { target: safeTarget }) : tr('Trabajando…');
    case 'read': return safeTarget ? tr('Leyendo {target}', { target: safeTarget }) : tr('Leyendo archivos…');
    case 'search': return safeTarget ? tr('Buscando {target}', { target: safeTarget }) : tr('Explorando archivos…');
    case 'edit': return safeTarget ? tr('Editando {target}', { target: safeTarget }) : tr('Editando archivos…');
    case 'web': return tr('Consultando la web…');
    case 'plan': return tr('Organizando ideas…');
    default: return safeTarget ? tr('Usando {target}', { target: safeTarget }) : tr('Trabajando…');
  }
}

export type HumanStepKind = 'web' | 'explore' | 'read' | 'edit' | 'command' | 'plan' | 'agent' | 'tool';

export interface HumanStep {
  key: string;
  kind: HumanStepKind;
  label: string;
  count: number;
  failed: boolean;
  declined: boolean;
  durationMs: number | null;
}

type StepBucket = 'web' | 'explore' | 'search' | 'read' | 'edit' | 'test' | 'build' | 'git' | 'command' | 'plan' | 'agent' | 'tool';

interface RawStep {
  id: string;
  bucket: StepBucket;
  kind: HumanStepKind;
  /** Archivos que tocó o, en un subagente, qué se le pidió. */
  files: string[];
  internalPrep: boolean;
  failed: boolean;
  declined: boolean;
  durationMs: number | null;
}

function classifyOperation(item: TimelineItem): RawStep | null {
  const op = operationKind(item);
  if (!op) return null;
  const failed = item.status !== 'running' && (
    item.status === 'failed' || (item.kind === 'command' && item.exitCode != null && item.exitCode !== 0)
  );
  const declined = item.status === 'declined';
  const durationMs = typeof item.durationMs === 'number' && item.durationMs >= 0 ? item.durationMs : null;
  const files = itemFiles(item);

  if (isSubagent(item)) {
    const asked = (item.input as { description?: unknown } | undefined)?.description;
    const brief = typeof asked === 'string' ? asked.replace(/\s+/g, ' ').trim() : '';
    return { id: item.id, bucket: 'agent', kind: 'agent', files: brief ? [brief] : [], internalPrep: false, failed, declined, durationMs };
  }
  if (isWebToolPrep(item)) {
    return { id: item.id, bucket: 'web', kind: 'web', files: [], internalPrep: true, failed, declined, durationMs };
  }
  if (op === 'web') {
    return { id: item.id, bucket: 'web', kind: 'web', files: [], internalPrep: false, failed, declined, durationMs };
  }
  if (op === 'read') {
    return { id: item.id, bucket: 'read', kind: 'read', files, internalPrep: false, failed, declined, durationMs };
  }
  if (op === 'edit') {
    return { id: item.id, bucket: 'edit', kind: 'edit', files, internalPrep: false, failed, declined, durationMs };
  }
  if (op === 'plan') {
    return { id: item.id, bucket: 'plan', kind: 'plan', files: [], internalPrep: false, failed, declined, durationMs };
  }
  if (op === 'search') {
    const tool = (item.tool ?? '').toLowerCase();
    const isTextSearch = tool === 'grep' || tool === 'grep_search' || tool === 'search_file_content' || tool === 'codebase_search';
    if (tool === 'toolsearch') {
      return { id: item.id, bucket: 'tool', kind: 'tool', files: [], internalPrep: true, failed, declined, durationMs };
    }
    return { id: item.id, bucket: isTextSearch ? 'search' : 'explore', kind: 'explore', files, internalPrep: false, failed, declined, durationMs };
  }
  if (op === 'command') {
    const cmd = itemCommandText(item).toLowerCase();
    if (/\b(curl|invoke-webrequest|invoke-restmethod|wget|iwr)\b/.test(cmd)) {
      return { id: item.id, bucket: 'web', kind: 'web', files: [], internalPrep: false, failed, declined, durationMs };
    }
    if (/\b(npm\s+test|pnpm\s+test|vitest|jest|pytest|cargo\s+test|playwright)\b/.test(cmd)) {
      return { id: item.id, bucket: 'test', kind: 'command', files: [], internalPrep: false, failed, declined, durationMs };
    }
    if (/\b(npm\s+run\s+(?:build|typecheck|lint)|tsc\b|cargo\s+(?:build|check|clippy)|vite\s+build)\b/.test(cmd)) {
      return { id: item.id, bucket: 'build', kind: 'command', files: [], internalPrep: false, failed, declined, durationMs };
    }
    if (/(?:^|[;&|]\s*)git\s+/.test(cmd)) {
      return { id: item.id, bucket: 'git', kind: 'explore', files: [], internalPrep: false, failed, declined, durationMs };
    }
    if (/\b(select-string|rg|grep|findstr)\b/.test(cmd)) {
      return { id: item.id, bucket: 'search', kind: 'explore', files, internalPrep: false, failed, declined, durationMs };
    }
    if (/\b(get-content|cat|type|head|tail)\b/.test(cmd) && !/\b(get-childitem|gci|dir|ls|foreach)\b/.test(cmd)) {
      return { id: item.id, bucket: 'read', kind: 'read', files, internalPrep: false, failed, declined, durationMs };
    }
    if (/\b(get-childitem|gci|dir|ls|tree|find|fd|test-path|foreach(?:-object)?)\b|\$roots\b/.test(cmd)) {
      return { id: item.id, bucket: 'explore', kind: 'explore', files, internalPrep: false, failed, declined, durationMs };
    }
    return { id: item.id, bucket: 'command', kind: 'command', files: [], internalPrep: false, failed, declined, durationMs };
  }
  return { id: item.id, bucket: 'tool', kind: 'tool', files: [], internalPrep: false, failed, declined, durationMs };
}

function formatGroupLabel(bucket: StepBucket, count: number, files: readonly string[]): string {
  switch (bucket) {
    case 'web':
      return count <= 1
        ? tr('Buscó información en internet')
        : tr('Buscó información en internet ({n} consultas)', { n: count });
    case 'read':
      if (files.length === 1) return tr('Leyó {file}', { file: files[0] });
      if (files.length === 2) return tr('Leyó {a} y {b}', { a: files[0], b: files[1] });
      if (files.length > 2) return tr('Leyó {n} archivos', { n: files.length });
      return count <= 1 ? tr('Leyó un archivo del proyecto') : tr('Leyó {n} archivos del proyecto', { n: count });
    case 'edit':
      if (files.length === 1) return tr('Editó {file}', { file: files[0] });
      if (files.length === 2) return tr('Editó {a} y {b}', { a: files[0], b: files[1] });
      if (files.length > 2) return tr('Editó {n} archivos', { n: files.length });
      return count <= 1 ? tr('Editó un archivo') : tr('Editó {n} archivos', { n: count });
    case 'explore':
      if (files.length >= 2) return tr('Exploró {n} archivos del proyecto', { n: files.length });
      if (files.length === 1) return tr('Exploró {file}', { file: files[0] });
      return count <= 1 ? tr('Exploró archivos del proyecto') : tr('Exploró el proyecto ({n} pasos)', { n: count });
    case 'search':
      return count <= 1 ? tr('Buscó en los archivos del proyecto') : tr('Buscó en el proyecto ({n} consultas)', { n: count });
    case 'test':
      return count <= 1 ? tr('Ejecutó pruebas') : tr('Ejecutó pruebas ({n} veces)', { n: count });
    case 'build':
      return count <= 1 ? tr('Verificó la compilación del proyecto') : tr('Verificó el proyecto ({n} pasos)', { n: count });
    case 'git':
      return count <= 1 ? tr('Consultó el estado del repositorio') : tr('Consultó el repositorio ({n} veces)', { n: count });
    case 'command':
      return count <= 1 ? tr('Ejecutó una tarea en la terminal') : tr('Ejecutó {n} tareas en la terminal', { n: count });
    case 'plan':
      return tr('Organizó el plan de trabajo');
    case 'agent':
      if (count > 1) return tr('Trabajó con {n} subagentes', { n: count });
      return files.length ? tr('Pidió a un subagente: {task}', { task: files[0] }) : tr('Trabajó con un subagente');
    case 'tool':
      return count <= 1 ? tr('Usó una herramienta auxiliar') : tr('Usó herramientas auxiliares ({n})', { n: count });
  }
}

/**
 * Traduce y agrupa las operaciones técnicas consecutivas de un turno en pasos 100 % humanos,
 * sin comandos crudos, scripts de PowerShell, `select:WebSearch` ni patrones glob.
 */
export function humanizeSteps(operations: readonly TimelineItem[]): HumanStep[] {
  const raw = operations.map(classifyOperation).filter((s): s is RawStep => s !== null);
  const groups: Array<{
    key: string;
    bucket: StepBucket;
    kind: HumanStepKind;
    files: string[];
    realCount: number;
    totalCount: number;
    failed: boolean;
    declined: boolean;
    durationMs: number | null;
  }> = [];

  for (const step of raw) {
    const prev = groups.at(-1);
    const compatible = prev
      && prev.bucket === step.bucket
      && prev.failed === step.failed
      && prev.declined === step.declined;
    if (compatible) {
      prev.totalCount += 1;
      if (!step.internalPrep) prev.realCount += 1;
      for (const f of step.files) {
        if (!prev.files.includes(f)) prev.files.push(f);
      }
      if (step.durationMs != null) {
        prev.durationMs = (prev.durationMs ?? 0) + step.durationMs;
      }
      continue;
    }
    groups.push({
      key: step.id,
      bucket: step.bucket,
      kind: step.kind,
      files: [...step.files],
      realCount: step.internalPrep ? 0 : 1,
      totalCount: 1,
      failed: step.failed,
      declined: step.declined,
      durationMs: step.durationMs,
    });
  }

  return groups.map((g) => {
    const count = Math.max(1, g.realCount || g.totalCount);
    return {
      key: g.key,
      kind: g.kind,
      label: formatGroupLabel(g.bucket, count, g.files),
      count,
      failed: g.failed,
      declined: g.declined,
      durationMs: g.durationMs,
    };
  });
}

/** Estado breve y humano para la cabecera flotante del hilo (nunca muestra rutas crudas). */
export function headerStatusLine(summary: BotSummary, live?: BotLive): string | null {
  const moment = botMoment(summary, live);
  if (live && moment === 'needs') return permissionLine(!!live.roomId);
  if (moment === 'working') {
    if (!live) return tr('Pensando…');
    const item = live.items.findLast((i) => operationKind(i) !== null || (i.kind === 'text' && i.status === 'running' && !!i.text));
    if (!item) return tr('Pensando…');
    if (item.kind === 'text') return tr('Escribiendo…');
    switch (operationKind(item)) {
      case 'web': return tr('Consultando la web…');
      case 'plan': return tr('Organizando ideas…');
      case 'read': return tr('Leyendo archivos…');
      case 'edit': return tr('Editando archivos…');
      default: return tr('Trabajando…');
    }
  }
  if (summary.task) return taskLine(summary.task, summary.bot);
  return null;
}

/** Estado limpio de una palabra para la ficha derecha del bot. */
export function inspectorStatus(summary: BotSummary, live?: BotLive): {
  tone: 'online' | 'working' | 'waiting' | 'error';
  label: string;
} {
  const mood = botMood(summary, live);
  const moment = botMoment(summary, live);
  if (mood === 'error') return { tone: 'error', label: tr('Requiere atención') };
  if (moment === 'working') return { tone: 'working', label: tr('Trabajando') };
  if (moment === 'waiting' && summary.task?.waitReason === 'quota') return { tone: 'waiting', label: tr('Sin cuota') };
  if (moment === 'needs' || moment === 'waiting') return { tone: 'waiting', label: tr('Esperando') };
  return { tone: 'online', label: tr('Online') };
}

/** Estado real de una sala/encargo para la cabecera de `BotRoomInspector` (`bi-status`). */
export function roomInspectorStatus({
  room,
  roomThread,
  summaries = [],
  liveMap = {},
  leaderLive = null,
  globalPaused = false,
  memberCount,
}: {
  room: Pick<BotRoom, 'id' | 'mode' | 'memberIds'>;
  roomThread?: Pick<BotRoomThread, 'teamRun' | 'messages' | 'leader'> | null;
  summaries?: readonly BotSummary[];
  liveMap?: Record<string, BotLive>;
  leaderLive?: { items: TimelineItem[] } | null;
  globalPaused?: boolean;
  memberCount?: number;
}): {
  tone: 'online' | 'working' | 'waiting' | 'error';
  label: string;
} {
  const needs = roomNeeds(room, summaries, liveMap);
  const teamRun = roomThread?.teamRun ?? null;
  const messages = roomThread?.messages ?? [];
  const leaderMessages = roomThread?.leader?.messages ?? [];
  const roomBusyLive = Object.values(liveMap).some((l) => l.roomId === room.id);
  const roomTasks = summaries
    .filter(({ bot, task }) => task && room.memberIds.includes(bot.id) && isRoomTask(task, room.id))
    .map(({ task }) => task!);
  const hasErrorTask = roomTasks.some((t) => t.state === 'failed' || (t.state === 'review' && Boolean(t.error)));
  const hasWaitingTask = roomTasks.some((t) => t.state === 'waiting' || t.state === 'review');
  const hasFailedTeamRun = teamRun?.state === 'failed'
    && !messages.some((m) => m.senderKind === 'user' && m.createdAt > (teamRun.finishedAt ?? 0));
  const lastLeader = leaderMessages.at(-1);
  const hasLeaderError = Boolean(
    lastLeader
    && lastLeader.role === 'assistant'
    && (lastLeader.status === 'error' || (Boolean(lastLeader.error) && !lastLeader.content.trim()) || Boolean(lastLeader.planError)),
  );

  if (needs || teamRun?.state === 'paused') {
    return { tone: 'waiting', label: !needs && teamRun?.pauseReason === 'quota' ? tr('Sin cuota') : tr('Esperando') };
  }
  if (leaderLive || teamRun?.state === 'running' || roomBusyLive) {
    return { tone: 'working', label: tr('Trabajando') };
  }
  if (hasFailedTeamRun || hasErrorTask || hasLeaderError) {
    return { tone: 'error', label: tr('Requiere atención') };
  }
  if (hasWaitingTask) {
    return { tone: 'waiting', label: tr('Esperando') };
  }
  if (globalPaused) {
    return { tone: 'waiting', label: tr('En pausa') };
  }
  const n = memberCount ?? room.memberIds.length;
  return {
    tone: 'online',
    label: room.mode === 'team' ? tr('Modo equipo · {n} bots', { n }) : tr('Modo libre · {n} bots', { n }),
  };
}

/** Por qué está parada una tarea y qué pasa después. */
export function taskLine(task: BotTask, bot: { limits: BotLimits }): string {
  if (task.state === 'queued') return tr('En cola');
  if (task.state === 'running') return tr('Trabajando');
  if (task.state === 'done') return tr('Hecho');
  if (task.state === 'failed') return tr('No se pudo completar');
  if (task.state === 'cancelled') return task.startedAt ? tr('Detenida') : tr('Cerrada sin terminar');
  if (task.state === 'review') return tr('Se ha detenido por un error');
  switch (task.waitReason) {
    case 'permission': return permissionLine(isRoomTask(task));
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
  if (live && moment === 'needs') return permissionLine(!!live.roomId);
  if (moment === 'working') return live ? liveLine(live.items) : tr('Empieza a trabajar');
  if (summary.task) return taskLine(summary.task, summary.bot);
  return summary.bot.role || (summary.last?.summary ?? tr('Libre'));
}

/** Única línea secundaria tenue para la lista lateral de bots: estado natural o avance breve. */
export function teamSubtitle(summary: BotSummary, live?: BotLive): string {
  const moment = botMoment(summary, live);
  if (live && moment === 'needs') return permissionLine(!!live.roomId);
  if (moment === 'working') {
    return live ? liveLine(live.items) : tr('Pensando…');
  }
  if (summary.task) {
    return taskLine(summary.task, summary.bot);
  }
  if (summary.queued > 0) return queueCountLabel(summary.queued);
  if (summary.bot.role) return summary.bot.role;
  if (summary.last?.summary) return summary.last.summary;
  if (summary.last) {
    if (summary.last.state === 'failed' || summary.last.state === 'cancelled') {
      return taskLine(summary.last, summary.bot);
    }
    const prompt = summary.last.prompt.replace(/\s+/g, ' ').trim();
    return prompt || tr('Libre');
  }
  return summary.bot.instructions.trim() ? tr('Libre') : tr('Nuevo · listo para charlar');
}

export function queueCountLabel(n: number): string {
  return n === 1 ? tr('1 tarea en cola') : tr('{n} tareas en cola', { n });
}

export function fallbackModeLabel(mode: 'off' | 'ask' | 'auto'): string {
  return mode === 'auto' ? tr('Cambiar solo') : mode === 'ask' ? tr('Preguntar antes') : tr('No usarlo');
}

export const errorLine = (task: BotTask): string | null => (task.error ? trBackend(task.error) : null);

/**
 * Resume un error del backend en lenguaje humano sin volcar trazas internas, JSON crudos ni rutas.
 * Devuelve un título breve y una pista accionable.
 */
export function humanError(task: BotTask): string | null {
  const raw = errorLine(task);
  return raw ? humanReason(raw) : null;
}

export function humanReason(raw: string): string {
  const lower = raw.toLowerCase();
  if (/econnrefused|enotfound|etimedout|network|socket|fetch failed|conexi[oó]n|timeout/.test(lower)) {
    return tr('Hubo un problema temporal de conexión con el proveedor. Puedes reintentar ahora.');
  }
  if (/401|403|unauthorized|unauthenticated|auth|sesi[oó]n caducada|login|token/.test(lower)) {
    return tr('La sesión del proveedor ha caducado o no es válida. Revisa tu cuenta en Ajustes y vuelve a intentarlo.');
  }
  if (/429|rate limit|quota|credits|overloaded|usage limit|cuota/.test(lower)) {
    return tr('El proveedor está sin cuota disponible o saturado en este momento. Espera un poco o continúa con otro modelo.');
  }
  if (/enoent|not found in path|no encontrado/.test(lower)) {
    return tr('No se encontró la herramienta CLI configurada para este bot. Revísala en Ajustes.');
  }
  // Si parece una traza cruda (múltiples líneas con `at `, `Traceback`, `stack backtrace` o JSON), la resumimos.
  if (/\n\s*(at |File "|stack backtrace|Caused by:)/i.test(raw) || raw.trim().startsWith('{') || raw.length > 260) {
    const firstLine = raw.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('{') && !/^at\s/.test(l)) ?? '';
    const cleaned = firstLine.replace(RAW_PATH_RE, '').replace(/\s{2,}/g, ' ').trim();
    if (cleaned.length >= 12 && cleaned.length <= 180) return cleaned;
    return tr('No se pudo completar este turno por un error interno del proveedor. Puedes reintentar o cerrar la tarea.');
  }
  return raw;
}

/** Describe de forma humana cuándo se dispara una rutina. */
export function routineScheduleLabel(routine: {
  kind: RoutineKind;
  scheduleTime?: string | null;
  intervalMinutes?: number | null;
  watchTarget?: string | null;
}): string {
  switch (routine.kind) {
    case 'daily':
      return tr('Todos los días · {time}', { time: routine.scheduleTime ?? '09:00' });
    case 'weekdays':
      return tr('Lunes a viernes · {time}', { time: routine.scheduleTime ?? '09:00' });
    case 'interval': {
      const mins = routine.intervalMinutes ?? 60;
      if (mins >= 60 && mins % 60 === 0) {
        const h = mins / 60;
        return h === 1 ? tr('Cada hora') : tr('Cada {n} h', { n: h });
      }
      return tr('Cada {n} min', { n: mins });
    }
    case 'watch': {
      const target = routine.watchTarget;
      if (!target || target === 'inbox' || target === 'recibidos') {
        return tr('Al llegar archivos nuevos');
      }
      return tr('Vigila {folder}', { folder: basename(target) });
    }
  }
}

/** Próxima ejecución legible para una rutina activa. */
export function nextRunLabel(routine: BotRoutine, now = Date.now()): string {
  if (!routine.enabled) return tr('En pausa');
  if (routine.kind === 'watch') return tr('Comprobación local activa');
  if (!routine.nextRunAt) return tr('Pendiente de calcular');
  const diffMin = Math.round((routine.nextRunAt - now) / 60_000);
  if (diffMin <= 1) return tr('En breve');
  if (diffMin < 60) return tr('En {n} min', { n: diffMin });
  const target = new Date(routine.nextRunAt);
  const current = new Date(now);
  const sameDay = target.getFullYear() === current.getFullYear() && target.getMonth() === current.getMonth() && target.getDate() === current.getDate();
  if (sameDay) return tr('Hoy · {time}', { time: fmtTime(routine.nextRunAt) });
  return `${fmt.date(routine.nextRunAt, { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(routine.nextRunAt)}`;
}

/** Decide si debe emitirse notificación nativa para un evento de bot. */
export function shouldNotifyBot(ctx: {
  notificationsEnabled: boolean;
  view: string;
  selectedBotId: string | null;
  botId: string;
  documentHidden: boolean;
  windowFocused: boolean;
}): boolean {
  if (!ctx.notificationsEnabled) return false;
  if (ctx.documentHidden || !ctx.windowFocused) return true;
  return ctx.view !== 'bots' || ctx.selectedBotId !== ctx.botId;
}

/** Decide si debe emitirse notificación nativa para un evento de sala. */
export function shouldNotifyRoom(ctx: {
  notificationsEnabled: boolean;
  view: string;
  selectedRoomId: string | null;
  roomId: string;
  documentHidden: boolean;
  windowFocused: boolean;
}): boolean {
  if (!ctx.notificationsEnabled) return false;
  if (ctx.documentHidden || !ctx.windowFocused) return true;
  return ctx.view !== 'bots' || ctx.selectedRoomId !== ctx.roomId;
}

/** Texto para comparar nombres: sin tildes, en minúsculas y con los espacios seguidos como uno solo. */
export function foldText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
}

/** Letra, cifra, `_` o `-`: lo que continúa un nombre. Igual que en el motor de salas. */
const NAME_CHAR = /[\p{L}\p{N}_-]/u;

/** Detecta si el cursor está escribiendo una mención `@consulta` para mostrar el autocompletado ligero. */
export function findMentionQuery(text: string, cursor: number): { start: number; end: number; query: string } | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, safeCursor);
  const match = /(^|[\s([{"'])@([^\s@]{0,32})$/.exec(before);
  if (!match) return null;
  const query = match[2];
  const start = safeCursor - query.length - 1;
  return { start, end: safeCursor, query };
}

/** Extrae qué bots (y si `@todos`) se mencionan en un texto, en orden de aparición. */
export function extractMentionedBots(text: string, bots: readonly Bot[]): { all: boolean; bots: Bot[] } {
  const folded = foldText(text);
  const all = /(^|[^\p{L}\p{N}_-])@(todos|all)(?=$|[^\p{L}\p{N}_-])/u.test(folded);
  if (all) return { all: true, bots: bots.slice() };

  const ordered = bots
    .map((bot) => ({ bot, name: foldText(bot.name.trim()) }))
    .filter((x) => x.name.length > 0)
    .sort((a, b) => b.name.length - a.name.length);

  const found: Bot[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < folded.length; i++) {
    if (folded[i] !== '@') continue;
    if (i > 0 && NAME_CHAR.test(folded[i - 1])) continue;
    const after = folded.slice(i + 1);
    for (const item of ordered) {
      if (after.startsWith(item.name)) {
        const nextCh = after[item.name.length];
        if (!nextCh || !NAME_CHAR.test(nextCh)) {
          if (!seen.has(item.bot.id)) {
            seen.add(item.bot.id);
            found.push(item.bot);
          }
          break;
        }
      }
    }
  }
  return { all: false, bots: found };
}

/** A quién va un mensaje de la sala, tal como lo resolverá el motor: la mención en el texto manda. */
export interface RoomTarget {
  mentioned: Bot[];
  all: boolean;
  /** Destinatario que se envía: `null` si decide la mención o, en modo Equipo, si responde el Líder. */
  recipientId: string | null;
  /** Bot que responde sin mención (elegido o, en modo libre, quien habló por última vez). */
  recipient: Bot | null;
  toLeader: boolean;
  label: string;
}

export function roomTarget({ text, members, principals, team, chosen, lastSpeaker, leaderName }: {
  text: string;
  members: readonly Bot[];
  principals: readonly Bot[];
  team: boolean;
  chosen: string | null | undefined;
  lastSpeaker: string | null | undefined;
  leaderName?: string;
}): RoomTarget {
  const { all, bots: mentioned } = extractMentionedBots(text, members);
  const explicit = all || mentioned.length > 0;
  const find = (id: string | null | undefined) => (id ? members.find((m) => m.id === id) ?? null : null);
  const recipient = team
    ? find(chosen)
    : find(chosen) ?? find(lastSpeaker) ?? principals[0] ?? members[0] ?? null;
  const customLeader = leaderName?.trim();
  const leaderLabel = customLeader && customLeader !== tr('Líder')
    ? tr('Para: {names}', { names: customLeader })
    : tr('Para: Líder');
  const label = all
    ? tr('Para: @todos ({n})', { n: principals.length })
    : mentioned.length
      ? tr('Para: {names}', { names: mentioned.map((b) => `@${b.name}`).join(', ') })
      : recipient
        ? tr('Para: @{name}', { name: recipient.name })
        : team ? leaderLabel : '';
  return {
    mentioned,
    all,
    recipientId: explicit ? null : recipient?.id ?? null,
    recipient,
    toLeader: team && !explicit && !recipient,
    label,
  };
}

const PREVIEWABLE_EXTS = new Set([
  'md', 'markdown', 'mdx', 'txt', 'log', 'json', 'jsonl', 'csv', 'tsv', 'html', 'htm',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rs', 'go', 'java', 'kt', 'cs', 'c', 'cpp', 'h', 'hpp',
  'css', 'scss', 'sql', 'yaml', 'yml', 'toml', 'xml', 'sh', 'bash', 'ps1', 'bat', 'ini', 'svg',
]);

export function isPreviewableArtifact(path: string): boolean {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return false;
  return PREVIEWABLE_EXTS.has(path.slice(dot + 1).toLowerCase());
}

/** Comprueba si el último bloque duovra-bot pide explícitamente continuar en otro turno. */
export function replyRequestsContinue(content: string): boolean {
  const at = content.lastIndexOf(FENCE);
  if (at < 0) return false;
  const body = content.slice(at + FENCE.length);
  const inner = body.includes('\n```') ? body.slice(0, body.indexOf('\n```')) : body;
  try {
    const parsed = JSON.parse(inner.trim().replace(/`+$/, '')) as { status?: string };
    return parsed.status === 'continue';
  } catch {
    return false;
  }
}

export const turnsIn = (task: BotTask, runs: readonly BotRun[]): number =>
  Math.max(0, ...runs.filter((r) => r.taskId === task.id).map((r) => r.turn)) - task.grantTurn;

/** Se puede pulsar «Reintentar» o «Continuar»: parada, sin turno vivo y sin nada que vaya a seguir por su cuenta enseguida. */
export const canContinue = (task: BotTask, live?: BotLive): boolean =>
  !live && (task.state === 'review' || (task.state === 'waiting' && task.waitReason !== 'permission' && task.waitReason !== 'retry'));

/** Archivos creados o modificados durante una tarea, deduplicados y con ruta limpia. */
export function changedFiles(items: readonly TimelineItem[], workDir?: string): string[] {
  const normWork = workDir ? workDir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() : '';
  const clean = (raw: string): string => {
    const slash = raw.trim().replace(/\\/g, '/');
    if (normWork && slash.toLowerCase().startsWith(normWork + '/')) {
      return slash.slice(normWork.length + 1);
    }
    return slash;
  };
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    if (!raw) return;
    const p = clean(raw);
    if (!p || seen.has(p)) return;
    seen.add(p);
    out.push(p);
  };
  for (const item of items) {
    if (item.changes?.length) {
      for (const c of item.changes) add(c.path);
    } else if (operationKind(item) === 'edit') {
      const input = item.input as Record<string, unknown> | undefined;
      const path = typeof input?.file_path === 'string' ? input.file_path
        : typeof input?.path === 'string' ? input.path
          : operationTarget(item);
      add(path);
    }
  }
  return out;
}

export type ThreadEntry =
  | { kind: 'user' | 'bot'; key: string; message: BotThread['messages'][number]; run?: BotRun }
  | { kind: 'task'; key: string; task: BotTask; runs: BotRun[] };

/**
 * Hilo de mensajería: lo que escribió el usuario, lo que respondió el bot y, tras lo último de cada
 * tarea, su tarjeta. Los avisos internos que abren los turnos siguientes no los escribió nadie.
 * De las tareas de sala solo sale la que está parada: es aquí donde se reintenta o se cierra.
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
    .filter((task) => task.state !== 'queued' && (!isRoomTask(task) || canContinue(task)) && (end.has(task.id) || ['running', 'waiting', 'review'].includes(task.state)))
    .map((task) => ({ at: end.get(task.id) ?? out.length, entry: { kind: 'task' as const, key: 'task:' + task.id, task, runs: thread.runs.filter((r) => r.taskId === task.id) } }))
    .sort((a, b) => b.at - a.at);
  for (const { at, entry } of cards) out.splice(at, 0, entry);
  return out;
}
