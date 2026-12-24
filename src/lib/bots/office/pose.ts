/** Qué hace cada bot con el cuerpo: sale de su estado real, del sitio que ocupa y del juego en marcha. */
import { TOWARD_VIEWER, type Facing } from './facing';
import type { Phase } from './phase';
import type { Place } from './placement';
import type { Activity, Spot } from './plan';

export type Pose =
  | 'rest' | 'walk' | 'type' | 'think' | 'scan' | 'await' | 'ask' | 'fail' | 'present'
  | 'joystick' | 'pad' | 'paddle' | 'board' | 'cup' | 'book' | 'chat'
  /** Gestos de un momento (`director.ts`). */
  | 'cheer' | 'oops' | 'sip' | 'stretch' | 'peek' | 'hello' | 'nod';
/** Lo que enseña una pantalla de trabajo. `watch`: sigue la sesión del equipo sin llevar el turno. */
export type Power = 'off' | 'on' | 'read' | 'run' | 'watch' | 'think' | 'ask' | 'fail';

/** Trabajando, el cuerpo sigue a la fase del turno. De pie ante la pantalla de la sala, lee y escribe señalando en ella. */
const SEATED: Record<Phase, Pose> = { think: 'think', read: 'scan', edit: 'type', run: 'await' };
const STANDING: Record<Phase, Pose> = { think: 'think', read: 'present', edit: 'present', run: 'await' };
const SHOWN: Record<Phase, Power> = { think: 'think', read: 'read', edit: 'on', run: 'run' };
/** Las posturas con las dos manos en el teclado. */
export const onKeys = (pose: Pose): boolean => pose === 'type' || pose === 'scan';

const PLAY: Record<Activity, Pose> = { pingpong: 'paddle', arcade: 'joystick', console: 'pad', board: 'board', coffee: 'cup', read: 'book', chat: 'chat' };

type Doing = Pick<Place, 'zone' | 'focus' | 'active' | 'signal' | 'phase'>;

export function poseOf(place: Doing, activity: Activity | null = null): Pose {
  if (place.signal === 'error') return 'fail';
  if (place.signal === 'quota') return 'rest';
  if (place.signal) return 'ask';
  if (place.zone === 'lounge') return activity ? PLAY[activity] : 'rest';
  if (place.active) return (place.focus ? STANDING : SEATED)[place.phase ?? 'think'];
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
  if (place.active) return SHOWN[place.phase ?? 'think'];
  return place.zone === 'room' ? 'watch' : 'off';
}
