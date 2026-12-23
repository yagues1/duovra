/** Dónde está cada bot en la Oficina y qué señal lleva, a partir del estado real de la sección Bots. */
import type { BuddyMood } from '../../../components/bots/Buddy';
import type { BotLive, BotRoom, BotRoomTeamRun, BotSummary, BotTask } from '../api';
import { LEADER_ID, botMoment, botMood, isRoomTask, roomNeeds } from '../present';
import type { Point } from './iso';
import type { OfficePlan, Spot } from './plan';

/** Lo que se sabe del encargo de una sala sin tenerla abierta. */
export interface RoomRun {
  teamRun: BotRoomTeamRun | null;
  /** El Líder tiene un turno en marcha, aunque no haya encargo (conversa o prepara el equipo). */
  leaderBusy: boolean;
  /** Estado del Líder según la sala, sin contar los permisos que esperen. */
  leaderMood: BuddyMood;
}

export type Zone = 'desk' | 'room' | 'lounge';
/** `permission`: hay que aprobar algo. `attention`: espera otra cosa del usuario. `error`: se ha parado. */
export type Signal = 'permission' | 'attention' | 'error';

export interface Place {
  botId: string;
  zone: Zone;
  roomId: string | null;
  /** Lleva el turno de su sala: ocupa el puesto junto a la pantalla. */
  focus: boolean;
  /** Tiene trabajo entre manos: su monitor está encendido. */
  active: boolean;
  mood: BuddyMood;
  signal: Signal | null;
}

export type RoomTone = 'idle' | 'working' | 'waiting' | 'error';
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
    const signal: Signal | null = mood === 'error' ? 'error'
      : moment !== 'needs' ? null
        : (turn && Object.keys(turn.approvals).length) || summary.task?.waitReason === 'permission' ? 'permission' : 'attention';
    return { botId: summary.bot.id, moment, mood, signal, roomId: roomId && known.has(roomId) ? roomId : null, busy: moment !== 'free' || mood === 'error' };
  });

  const status = rooms.map((room): RoomStatus => {
    const here = own.filter((o) => o.busy && o.roomId === room.id);
    const run = runs[room.id];
    const needs = roomNeeds(room, bots, live);
    const state = run?.teamRun?.state;
    const tone: RoomTone = needs || state === 'paused' || here.some((o) => o.signal === 'permission' || o.signal === 'attention') ? 'waiting'
      : run?.leaderMood === 'error' || here.some((o) => o.signal === 'error') ? 'error'
        : here.length || run?.leaderBusy || state === 'running' ? 'working' : 'idle';
    return { id: room.id, tone, needs, leaderMood: needs ? 'waiting' : run?.leaderMood ?? (tone === 'working' ? 'working' : 'idle') };
  });
  // Un fallo ya parado no convoca a nadie; un encargo en marcha o a la espera, sí.
  const gathered = status.filter((s) => s.tone === 'working' || s.tone === 'waiting').map((s) => rooms.find((r) => r.id === s.id)!);

  const places = own.map((o): Place => {
    const base = { botId: o.botId, mood: o.mood, signal: o.signal, active: o.moment === 'working' || o.signal === 'permission' };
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
      needsYou: own.filter((o) => o.signal).length,
      teams: status.filter((s) => s.tone === 'working' || s.tone === 'waiting').length,
      resting: places.filter((p) => p.zone === 'lounge').length,
    },
  };
}

/** Sitio concreto de un bot en el plano. */
export function spotFor(plan: OfficePlan, place: Place, rooms: readonly BotRoom[]): Spot {
  if (place.zone === 'room') {
    const room = plan.rooms.find((r) => r.id === place.roomId);
    const seat = rooms.find((r) => r.id === place.roomId)?.memberIds.indexOf(place.botId) ?? -1;
    if (room && place.focus) return room.focus;
    if (room?.seats[seat]) return room.seats[seat];
    // Le ayuda alguien de fuera del equipo: trabaja en su escritorio.
    return plan.desks[place.botId];
  }
  return place.zone === 'desk' ? plan.desks[place.botId] : plan.lounge[place.botId];
}

const near = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 0.01;

/** Paseo de un sitio a otro por los pasillos. `here` es donde está ahora, por si cambia de idea a medio camino. */
export function route(from: Spot, to: Spot, here: Point = from): Point[] {
  const settled = near(from, here);
  const start = settled ? [here, ...from.exit] : [here];
  const main = to.exit.at(-1) ?? to;
  if (!settled) start.push({ x: here.x, y: main.y });
  const points = [...start, ...to.exit.toReversed(), { x: to.x, y: to.y }];
  // Tramo común de ida y vuelta (misma sala o misma zona): se salta para no ir hasta el pasillo y volver.
  for (let i = 0; settled && i < from.exit.length; i++) {
    const j = to.exit.findIndex((p) => near(p, from.exit[i]));
    if (j >= 0) return [here, ...from.exit.slice(0, i + 1), ...to.exit.slice(0, j).toReversed(), { x: to.x, y: to.y }].filter((p, k, all) => !k || !near(p, all[k - 1]));
  }
  return points.filter((p, k) => !k || !near(p, points[k - 1]));
}
