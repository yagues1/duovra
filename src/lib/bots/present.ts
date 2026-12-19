/** Textos y lecturas de la sección Bots: qué hace cada bot, qué necesita y qué puede tocar. Sin React. */
import { tr, fmt } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { operationTarget } from '../activityTimeline';
import { AGENT_NAME, basename, fmtTime } from '../format';
import { operationKind } from '../turnActivity';
import type { TimelineItem } from '../types';
import type { BuddyMood } from '../../components/bots/Buddy';
import type { Bot, BotAgent, BotLimits, BotLive, BotRoom, BotRoutine, BotRun, BotSummary, BotTask, BotThread, PermissionLevel, RoutineKind } from './api';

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

/** ¿La tarea es de una sala? Lo que pida se responde en ella, no en el hilo 1-a-1. */
export const isRoomTask = (task: Pick<BotTask, 'source'> | null | undefined, roomId?: string): boolean => {
  const source = task?.source;
  return roomId ? source === `room:${roomId}` || !!source?.startsWith(`room:${roomId}:`) : !!source?.startsWith('room:');
};

/**
 * Miembro de la sala que espera una decisión del usuario en ella. El turno vivo manda; la tarea guardada
 * cubre el arranque, cuando aún no se sigue ningún turno. Con `error`, la pregunta se atiende en su hilo.
 */
export function roomNeeds(room: Pick<BotRoom, 'id' | 'memberIds'>, summaries: readonly BotSummary[], live: Record<string, BotLive>): { botId: string; kind: 'permission' | 'question' } | null {
  for (const botId of room.memberIds) {
    const turn = live[botId];
    if (turn?.roomId === room.id && Object.keys(turn.approvals).length) return { botId, kind: 'permission' };
    const task = summaries.find((b) => b.bot.id === botId)?.task;
    if (task?.state !== 'waiting' || !isRoomTask(task, room.id)) continue;
    if (task.waitReason === 'permission' && !turn) return { botId, kind: 'permission' };
    if (task.waitReason === 'question' && !task.error) return { botId, kind: 'question' };
  }
  return null;
}

export const roomNeedsLine = (kind: 'permission' | 'question', name: string): string =>
  (kind === 'permission' ? tr('{name} pide permiso', { name }) : tr('{name} espera tu respuesta', { name }));

/** Estado visual de la mascota derivado del momento real del bot. */
export function botMood(summary: BotSummary, live?: BotLive): BuddyMood {
  const moment = botMoment(summary, live);
  if (moment === 'working') return 'working';
  if (moment === 'paused') return 'paused';
  if (moment === 'needs') {
    if (summary.task?.state === 'review' && summary.task.error) return 'error';
    if (summary.task?.waitReason === 'question' && summary.task.error) return 'error';
    return 'waiting';
  }
  if (moment === 'waiting') return 'waiting';
  if (summary.task?.state === 'failed') return 'error';
  return 'idle';
}

const RAW_PATH_RE = /%appdata%|appdata[\\/]|(?:^|\s)cd\s+["']?[a-z]:[\\/]|[a-z]:[\\/][^ \n]{6,}|[\\/]{2}[^\s]+/i;

/** En la ficha de un bot, dice dónde se decide el permiso. */
const permissionLine = (inRoom: boolean): string => (inRoom ? tr('Pide permiso en una sala') : tr('Pide permiso'));

/** Última operación del turno en pocas palabras naturales, sin exponer rutas crudas ni `cd "C:/..."`. */
export function liveLine(items: readonly TimelineItem[]): string {
  const item = items.findLast((i) => operationKind(i) !== null || (i.kind === 'text' && i.status === 'running' && !!i.text));
  if (!item) return tr('Pensando…');
  if (item.kind === 'text') return tr('Escribiendo…');
  const target = operationTarget(item).split('\n')[0].trim();
  const safeTarget = !target || RAW_PATH_RE.test(target) ? '' : target;
  switch (operationKind(item)) {
    case 'command': return safeTarget ? tr('Ejecutando {target}', { target: safeTarget }) : tr('Trabajando…');
    case 'read': return safeTarget ? tr('Leyendo {target}', { target: safeTarget }) : tr('Leyendo archivos…');
    case 'search': return safeTarget ? tr('Buscando {target}', { target: safeTarget }) : tr('Buscando archivos…');
    case 'edit': return safeTarget ? tr('Editando {target}', { target: safeTarget }) : tr('Editando archivos…');
    case 'web': return tr('Consultando la web…');
    case 'plan': return tr('Organizando ideas…');
    default: return safeTarget ? tr('Usando {target}', { target: safeTarget }) : tr('Trabajando…');
  }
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
  if (moment === 'paused') return tr('En pausa');
  if (summary.task) return taskLine(summary.task, summary.bot);
  return null;
}

/** Estado limpio de una palabra para la ficha derecha del bot. */
export function inspectorStatus(summary: BotSummary, live?: BotLive): {
  tone: 'online' | 'working' | 'waiting' | 'paused' | 'error';
  label: string;
} {
  const mood = botMood(summary, live);
  const moment = botMoment(summary, live);
  if (mood === 'error') return { tone: 'error', label: tr('Requiere atención') };
  if (moment === 'working') return { tone: 'working', label: tr('Trabajando') };
  if (moment === 'paused') return { tone: 'paused', label: tr('En pausa') };
  if (moment === 'needs' || moment === 'waiting') return { tone: 'waiting', label: tr('Esperando') };
  return { tone: 'online', label: tr('Online') };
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
    case 'permission': return permissionLine(isRoomTask(task));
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
  if (live && moment === 'needs') return permissionLine(!!live.roomId);
  if (moment === 'working') return live ? liveLine(live.items) : tr('Empieza a trabajar');
  if (moment === 'paused') return tr('En pausa');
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
  if (moment === 'paused') {
    return summary.queued > 0
      ? `${tr('En pausa')} · ${queueCountLabel(summary.queued)}`
      : tr('En pausa');
  }
  if (summary.task) {
    return taskLine(summary.task, summary.bot);
  }
  if (summary.queued > 0) return queueCountLabel(summary.queued);
  if (summary.bot.role) return summary.bot.role;
  if (summary.last?.summary) return summary.last.summary;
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
  if (!raw) return null;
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

export function foldText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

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
  const all = /(^|[^a-z0-9_-])@(todos|all)(?=$|[^a-z0-9_-])/.test(folded);
  if (all) return { all: true, bots: bots.filter((b) => b.state === 'active') };

  const ordered = bots
    .map((bot) => ({ bot, name: foldText(bot.name.trim()) }))
    .filter((x) => x.name.length > 0)
    .sort((a, b) => b.name.length - a.name.length);

  const found: Bot[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < folded.length; i++) {
    if (folded[i] !== '@') continue;
    if (i > 0 && /[a-z0-9_-]/.test(folded[i - 1])) continue;
    const after = folded.slice(i + 1);
    for (const item of ordered) {
      if (after.startsWith(item.name)) {
        const nextCh = after[item.name.length];
        if (!nextCh || !/[a-z0-9_-]/.test(nextCh)) {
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

/** Se puede pulsar «Continuar»: parada, sin turno vivo y sin nada que vaya a seguir por su cuenta enseguida. */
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
    .filter((task) => task.state !== 'queued' && !task.source?.startsWith('room:') && (end.has(task.id) || ['running', 'waiting', 'review'].includes(task.state)))
    .map((task) => ({ at: end.get(task.id) ?? out.length, entry: { kind: 'task' as const, key: 'task:' + task.id, task, runs: thread.runs.filter((r) => r.taskId === task.id) } }))
    .sort((a, b) => b.at - a.at);
  for (const { at, entry } of cards) out.splice(at, 0, entry);
  return out;
}
