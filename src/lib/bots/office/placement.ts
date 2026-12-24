/** Dónde está cada bot en la Oficina y qué señal lleva, a partir del estado real de la sección Bots. */
import type { BuddyMood } from '../../../components/bots/Buddy';
import type { BotLive, BotRoom, BotRoomTeamRun, BotSummary, BotTask } from '../api';
import { LEADER_ID, botMoment, botMood, isRoomTask, roomNeeds } from '../present';
import { project, type Point } from './iso';
import type { Errand } from './director';
import type { OfficePlan, RestSpot, Spot } from './plan';
import { phaseOf, type Phase } from './phase';

/** Lo que se sabe del encargo de una sala sin tenerla abierta. */
export interface RoomRun {
  teamRun: BotRoomTeamRun | null;
  /** El Líder tiene un turno en marcha, aunque no haya encargo (conversa o prepara el equipo). */
  leaderBusy: boolean;
  /** Estado del Líder según la sala, sin contar los permisos que esperen. */
  leaderMood: BuddyMood;
}

/** El encargo de una sala ha cambiado de manos: quién entrega y quién recibe. `null`, sigue como estaba. */
export function handoffOf(prev: RoomRun | undefined, next: RoomRun | undefined): [from: string, to: string] | null {
  const run = next?.teamRun, before = prev?.teamRun;
  // Lo que ya estaba en marcha al entrar en la Oficina no es un relevo.
  if (!prev || !run || run === before) return null;
  // Un encargo recién empezado sale de manos del Líder.
  const from = before?.id === run.id ? before.currentBotId : run.state === 'running' ? LEADER_ID : null;
  return from && run.currentBotId && from !== run.currentBotId ? [from, run.currentBotId] : null;
}

export type Zone = 'desk' | 'room' | 'lounge';
/** `permission`: hay que aprobar algo. `attention`: espera otra cosa del usuario. `error`: se ha parado. `quota`: pausa por cuota. */
export type Signal = 'permission' | 'attention' | 'error' | 'quota';

/** Señal que realmente requiere intervención del usuario (excluye pausas por cuota). */
export const isAttentionSignal = (signal: Signal | null): boolean => signal !== null && signal !== 'quota';

export interface Place {
  botId: string;
  zone: Zone;
  roomId: string | null;
  /** Lleva el turno de su sala: ocupa el puesto junto a la pantalla. */
  focus: boolean;
  /** Tiene trabajo entre manos: su monitor está encendido. */
  active: boolean;
  /** Con un turno en marcha y sin nada que lo frene, en qué anda. */
  phase: Phase | null;
  mood: BuddyMood;
  signal: Signal | null;
}

/** `quota`: encargo en pausa hasta que haya cuota; no espera nada del usuario. */
export type RoomTone = 'idle' | 'working' | 'waiting' | 'quota' | 'error';
/** El equipo sigue reunido: trabaja o tiene algo a medias. */
export const isGathered = (tone: RoomTone): boolean => tone === 'working' || tone === 'waiting' || tone === 'quota';
export interface RoomStatus { id: string; tone: RoomTone; leaderMood: BuddyMood; needs: string | null }

export interface OfficeState {
  places: Place[];
  rooms: RoomStatus[];
  counts: { working: number; needsYou: number; teams: number; resting: number };
}

const roomOfTask = (task: BotTask | null): string | null => (isRoomTask(task) ? task!.source!.split(':')[1] : null);

export function officeState({ bots, rooms, live, runs = {}, globalPaused = false }: {
  bots: readonly BotSummary[];
  rooms: readonly BotRoom[];
  live: Record<string, BotLive>;
  runs?: Record<string, RoomRun>;
  globalPaused?: boolean;
}): OfficeState {
  const known = new Set(rooms.map((r) => r.id));
  const own = bots.map((summary) => {
    const turn = live[summary.bot.id];
    const moment = botMoment(summary, turn);
    const mood = botMood(summary, turn);
    const roomId = turn ? turn.roomId ?? null : roomOfTask(summary.task);
    // Con un turno vivo manda lo que pasa en él: la tarea guardada puede ir un paso por detrás.
    const quotaWaiting = moment === 'waiting' && summary.task?.waitReason === 'quota';
    const signal: Signal | null = mood === 'error' ? 'error'
      : quotaWaiting ? 'quota'
        : moment !== 'needs' ? null
          : (turn && Object.keys(turn.approvals).length) || summary.task?.waitReason === 'permission' ? 'permission' : 'attention';
    return { botId: summary.bot.id, moment, mood, signal, roomId: roomId && known.has(roomId) ? roomId : null, busy: moment !== 'free' || mood === 'error' };
  });

  const status = rooms.map((room): RoomStatus => {
    const here = own.filter((o) => o.busy && o.roomId === room.id);
    const run = runs[room.id];
    const needs = roomNeeds(room, bots, live);
    const state = run?.teamRun?.state;
    const outOfQuota = state === 'paused' && run?.teamRun?.pauseReason === 'quota';
    const tone: RoomTone = needs || (state === 'paused' && !outOfQuota) || here.some((o) => o.signal === 'permission' || o.signal === 'attention') ? 'waiting'
      : run?.leaderMood === 'error' || here.some((o) => o.signal === 'error') ? 'error'
        : outOfQuota ? 'quota'
          : here.length || run?.leaderBusy || state === 'running' ? 'working' : 'idle';
    return { id: room.id, tone, needs, leaderMood: needs ? 'waiting' : run?.leaderMood ?? (tone === 'working' ? 'working' : 'idle') };
  });
  // Un fallo ya parado no convoca a nadie; un encargo en marcha o a la espera, sí.
  const gathered = status.filter((s) => isGathered(s.tone)).map((s) => rooms.find((r) => r.id === s.id)!);

  const places = own.map((o): Place => {
    const base = { botId: o.botId, mood: o.mood, signal: o.signal, active: o.moment === 'working' || o.signal === 'permission', phase: o.moment === 'working' ? phaseOf(live[o.botId]) : null };
    if (o.busy) return { ...base, zone: o.roomId ? 'room' : 'desk', roomId: o.roomId, focus: false };
    const team = gathered.find((room) => room.memberIds.includes(o.botId));
    if (team) return { ...base, zone: 'room', roomId: team.id, focus: false };
    return { ...base, zone: 'lounge', roomId: null, focus: false, mood: globalPaused ? 'paused' : o.mood };
  });
  // Quien lleva el turno se levanta a la pantalla, si hay más gente a la mesa.
  for (const room of rooms) {
    const here = places.filter((p) => p.roomId === room.id);
    const current = runs[room.id]?.teamRun?.currentBotId;
    const lead = here.find((p) => p.botId === current && current !== LEADER_ID && p.active) ?? here.find((p) => p.active);
    if (lead && here.length > 1) lead.focus = true;
  }

  return {
    places,
    rooms: status,
    counts: {
      working: own.filter((o) => o.moment === 'working').length,
      needsYou: own.filter((o) => isAttentionSignal(o.signal)).length,
      teams: status.filter((s) => isGathered(s.tone)).length,
      resting: places.filter((p) => p.zone === 'lounge').length,
    },
  };
}

/**
 * Reparte a quienes descansan entre la Sala de Juegos y la Cafetería. Cada uno conserva su sitio mientras
 * siga libre de trabajo; quien se queda sin pareja en un juego de dos busca otro plan.
 */
export function seatResting(plan: OfficePlan, resting: readonly string[], prev: Readonly<Record<string, RestSpot>> = {}): Record<string, RestSpot> {
  const spots = new Map(plan.rest.map((spot) => [spot.id, spot]));
  const taken = new Map<string, string>();
  const at = new Map<string, RestSpot>();
  const sit = (bot: string, spot: RestSpot) => { at.set(bot, spot); taken.set(spot.id, bot); };
  for (const bot of resting) {
    const spot = prev[bot] && spots.get(prev[bot].id);
    if (spot && !taken.has(spot.id)) sit(bot, spot);
  }
  const free = () => plan.rest.filter((spot) => !taken.has(spot.id));
  const alone = (spot: RestSpot) => spot.duo && plan.rest.filter((s) => s.station === spot.station && taken.has(s.id)).length === 1;
  const waiting = resting.filter((bot) => !at.has(bot));
  while (waiting.length) {
    const open = free();
    if (!open.length) break;
    // Primero, completar una partida a medias; no se abre otra si no queda con quién jugarla.
    sit(waiting.shift()!, open.find((s) => alone(s)) ?? open.find((s) => !s.duo || waiting.length > 0) ?? open[0]);
  }
  for (const [bot, spot] of at) {
    if (!alone(spot)) continue;
    const other = free().find((s) => !s.duo);
    if (other) { taken.delete(spot.id); sit(bot, other); }
  }
  return Object.fromEntries(at);
}

/** Juegos y rincones en marcha: los de dos necesitan a los dos. */
export function liveStations(rest: Readonly<Record<string, RestSpot>>): Set<string> {
  const here = Object.values(rest);
  return new Set(here.filter((s) => !s.duo || here.some((o) => o !== s && o.station === s.station)).map((s) => s.station));
}

/** Sitio concreto de un bot en el plano. */
export function spotFor(plan: OfficePlan, place: Place, rooms: readonly BotRoom[], rest: Readonly<Record<string, RestSpot>>): Spot {
  if (place.zone === 'room') {
    const room = plan.rooms.find((r) => r.id === place.roomId);
    const seat = rooms.find((r) => r.id === place.roomId)?.memberIds.indexOf(place.botId) ?? -1;
    if (room && place.focus) return room.focus;
    if (room?.seats[seat]) return room.seats[seat];
  }
  // Si le ayuda alguien de fuera del equipo, trabaja en su escritorio.
  return (place.zone === 'lounge' && rest[place.botId]) || plan.desks[place.botId];
}

const near = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 0.01;

/** Quita repeticiones y los tramos de ida y vuelta por la misma línea (subir hasta el pasillo para volver a bajar). */
function tidy(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    out.push(p);
    while (out.length > 1) {
      const [a, b, c] = [out.at(-3), out.at(-2)!, out.at(-1)!];
      if (near(b, c)) { out.pop(); continue; }
      const back = a && ((a.x === b.x && b.x === c.x && (b.y - a.y) * (c.y - b.y) < 0) || (a.y === b.y && b.y === c.y && (b.x - a.x) * (c.x - b.x) < 0));
      if (!back) break;
      out.splice(-2, 1);
    }
  }
  return out;
}

/** Paseo de un sitio a otro por puertas y pasillos. */
export function route(from: Spot, to: Spot): Point[] {
  const start = { x: from.x, y: from.y }, end = { x: to.x, y: to.y };
  // Tramo común de ida y vuelta (misma sala o misma estancia): se salta para no ir hasta el pasillo y volver.
  for (let i = 0; i < from.exit.length; i++) {
    const j = to.exit.findIndex((p) => near(p, from.exit[i]));
    if (j >= 0) return tidy([start, ...from.exit.slice(0, i + 1), ...to.exit.slice(0, j).toReversed(), end]);
  }
  return tidy([start, ...from.exit, ...to.exit.toReversed(), end]);
}

export const lengthOf = (points: readonly Point[]): number => points.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0), 0);
/** Baldosas por segundo, y lo máximo que dura un paseo por larga que sea la oficina. */
const SPEED = 3.6;
const LONGEST_MS = 3200;
/** Lo que se tarda en recorrer esa distancia. */
export const walkMs = (length: number): number => Math.min(LONGEST_MS, Math.max(380, (length / SPEED) * 1000));

/** Más allá de estas baldosas, un recado sería una carrera. */
export const ERRAND_REACH = 26;
/** Un recado breve desde `from`: apuntar algo en la pizarra o pantalla de su sala o, si no, un café en la barra. `taken`: sitios ocupados. */
export function errandFor(plan: OfficePlan, place: Pick<Place, 'zone' | 'roomId' | 'focus'>, from: Spot, taken: ReadonlySet<Spot>): Errand | null {
  const trip = (kind: Errand['kind'], to: Spot) => ({ kind, to, length: lengthOf(route(from, to)) });
  const wall = place.zone === 'room' && !place.focus ? plan.rooms.find((r) => r.id === place.roomId)?.focus : undefined;
  const trips = wall && !taken.has(wall) ? [trip('note', wall)] : plan.rest.filter((s) => s.station === 'bar' && !taken.has(s)).map((s) => trip('coffee', s));
  const best = trips.filter((t) => t.length <= ERRAND_REACH).sort((a, b) => a.length - b.length)[0];
  return best ? { kind: best.kind, to: best.to, walk: walkMs(best.length) } : null;
}

/** Alguien que cambia de idea a medio camino: su salida es lo que le queda del recorrido hasta el pasillo. */
export function midway(from: Spot, to: Spot, points: readonly Point[], leg: number, here: Point): Spot {
  const via = (p: Point | undefined, exit: readonly Point[]) => { const i = p ? exit.findIndex((e) => near(e, p)) : -1; return i < 0 ? null : exit.slice(i); };
  const [last, next] = [points[leg], points[leg + 1]];
  return { ...here, z: 0, face: from.face, exit: via(next, from.exit) ?? via(last, to.exit) ?? via(next, to.exit) ?? (near(last, from) ? from.exit : to.exit) };
}

/** Alturas en el plano del nombre (a los pies) y del aviso (sobre la cabeza); las mismas que en `office.css`. */
const TAG_Y = 8, SIGN_Y = -64;
/** Si el aviso de alguien sentado delante cae sobre el nombre de quien está en `spot`, hacia dónde se aparta el nombre y cuánto baja el aviso de él. */
export function clearTag(spot: Spot, signs: readonly Spot[]): { to: 'up' | 'down'; under: number } | undefined {
  if (spot.tagUp) return undefined;
  const tag = project(spot.x, spot.y, spot.z);
  for (const other of signs) {
    if (other === spot || other.tagUp) continue;
    const sign = project(other.x, other.y, other.z), under = sign.y + SIGN_Y - tag.y - TAG_Y;
    if (under > -1 && under < 60 && Math.abs(sign.x - tag.x) < 90) return { to: under > 8 ? 'up' : 'down', under };
  }
  return undefined;
}
