/** Qué hace cada bot con el cuerpo: sale de su estado real, del sitio que ocupa y del juego en marcha. */
import type { BotLive } from '../api';
import { TOWARD_VIEWER, type Facing } from './facing';
import type { Place } from './placement';
import type { Activity, Spot } from './plan';

export type Pose = 'rest' | 'walk' | 'type' | 'think' | 'ask' | 'fail' | 'present' | 'joystick' | 'pad' | 'paddle' | 'board' | 'cup' | 'book' | 'chat';
/** Ritmo del turno: `typing`, escribe o usa una herramienta; `thinking`, razona o aún no ha dicho nada. */
export type Effort = 'typing' | 'thinking';
/** Lo que enseña una pantalla de trabajo. `watch`: sigue la sesión del equipo sin llevar el turno. */
export type Power = 'off' | 'on' | 'watch' | 'think' | 'ask' | 'fail';

export function effortOf(live: Pick<BotLive, 'items'> | undefined): Effort {
  const last = live?.items.findLast((item) => item.status === 'running') ?? live?.items.at(-1);
  return !last || last.kind === 'reasoning' ? 'thinking' : 'typing';
}

const PLAY: Record<Activity, Pose> = { pingpong: 'paddle', arcade: 'joystick', console: 'pad', board: 'board', coffee: 'cup', read: 'book', chat: 'chat' };

type Doing = Pick<Place, 'zone' | 'focus' | 'active' | 'signal' | 'effort'>;

export function poseOf(place: Doing, activity: Activity | null = null): Pose {
  if (place.signal === 'error') return 'fail';
  if (place.signal === 'quota') return 'rest';
  if (place.signal) return 'ask';
  if (place.zone === 'lounge') return activity ? PLAY[activity] : 'rest';
  if (place.active) return place.focus ? 'present' : place.effort === 'thinking' ? 'think' : 'type';
  // Reunido con su equipo, sigue la sesión desde su portátil.
  return place.zone === 'room' && !place.focus ? 'type' : 'rest';
}

/** Hacia dónde mira en su sitio. Quien necesita al usuario gira la silla hacia él, sin dar la espalda a su pantalla. */
export const faceAt = (spot: Spot, place: Pick<Place, 'signal'>): Facing =>
  (place.signal && place.signal !== 'quota' ? TOWARD_VIEWER[spot.face] : spot.face);

export function powerOf(place: Doing): Power {
  if (place.signal === 'error') return 'fail';
  if (place.signal === 'quota') return 'off';
  if (place.signal) return 'ask';
  if (place.active) return place.effort === 'thinking' ? 'think' : 'on';
  return place.zone === 'room' ? 'watch' : 'off';
}
