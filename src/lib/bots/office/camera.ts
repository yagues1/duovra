/** Encuadre de la Oficina: cuentas puras de pan y zoom, sin DOM. */
import { HH, HW, HZ, project, type Point } from './iso';
import type { OfficePlan, Spot } from './plan';

export interface Camera { x: number; y: number; k: number }
export interface Bounds { x: number; y: number; w: number; h: number }
export interface Viewport { w: number; h: number }
/** Parte de la planta, en baldosas. */
export interface Area { x: number; y: number; w: number; d: number }

export const MAX_ZOOM = 2.6;
/** Por encima de este zoom, cada bot lleva su nombre. */
export const NEAR_ZOOM = 0.92;
const FIT_LIMIT = 1.6;
/** Aire alrededor de lo que se encuadra: arriba queda la barra de estado. */
const PAD = { x: 10, top: 50, bottom: 22 };
/** Hueco que respeta un rótulo al acompañar a su sala: la barra de arriba y los bordes. */
const TAG = { left: 90, right: 120, top: 74, bottom: 84 };
/** Un rótulo puede correrse hasta aquí, en píxeles, aunque se salga un poco de su estancia. */
const NUDGE = 100;
const WALL_TILES = 2.8;
/** Dos rótulos más cerca que esto, en píxeles, se pisan. */
const CLASH = { x: 150, y: 34 };

/** Canto del forjado. */
export const SLAB = 0.62;
/** Lo que se ve a los lados de quien está más al borde. */
const REACH = 74;
/** Parte de ese margen que se puede apurar sin cortar a nadie. */
const TRIM = 38;

/** Todos los sitios en los que puede haber alguien. */
export const spotsOf = (plan: OfficePlan): Spot[] => [...Object.values(plan.desks), ...plan.rest, ...plan.rooms.flatMap((r) => [...r.seats, r.lead, r.focus])];

/** Rectángulo que ocupa la planta en pantalla a escala 1. */
export function planBounds(plan: Pick<OfficePlan, 'w' | 'd' | 'wall'>): Bounds {
  const top = -(plan.wall + 0.1) * HZ;
  return { x: -plan.d * HW, y: top, w: (plan.w + plan.d) * HW, h: (plan.w + plan.d) * HH + SLAB * HZ - top };
}

/**
 * Lo que tiene que verse al abrir: la altura entera y, a lo ancho, hasta donde llega la gente. Las dos puntas
 * del rombo son suelo vacío, así que pueden salirse y la escena queda más cerca.
 */
export function coreBounds(plan: OfficePlan): Bounds {
  const all = planBounds(plan);
  const spots = spotsOf(plan).map((s) => project(s.x, s.y).x);
  const left = Math.max(all.x, Math.min(...spots) - REACH), right = Math.min(all.x + all.w, Math.max(...spots) + REACH);
  return { ...all, x: left, w: right - left };
}

/**
 * Encuadre inicial: centrado y sin ampliar de más un estudio pequeño. En un panel estrecho sobra altura, así que
 * se apura el margen de los lados hasta la silueta del último bot.
 */
export function fitCamera(bounds: Bounds, view: Viewport): Camera {
  const wide = view.w - PAD.x * 2, tall = (view.h - PAD.top - PAD.bottom) / bounds.h;
  const narrow = Math.max(0, Math.min(1, ((tall * bounds.w) / wide - 1.15) / 0.35));
  const k = Math.max(0.12, Math.min(FIT_LIMIT, wide / Math.max(1, bounds.w - TRIM * 2 * narrow), tall));
  return {
    k,
    x: view.w / 2 - (bounds.x + bounds.w / 2) * k,
    y: PAD.top + (view.h - PAD.top - PAD.bottom) / 2 - (bounds.y + bounds.h / 2) * k,
  };
}

/** Cambia el zoom sin que se mueva el punto que hay bajo el puntero. */
export function zoomAt(camera: Camera, point: Point, k: number, min: number): Camera {
  const next = Math.min(MAX_ZOOM, Math.max(min, k));
  const ratio = next / camera.k;
  return { k: next, x: point.x - (point.x - camera.x) * ratio, y: point.y - (point.y - camera.y) * ratio };
}

/** La planta nunca se pierde de vista: el centro de la ventana queda siempre dentro de ella. */
export function clampCamera(camera: Camera, bounds: Bounds, view: Viewport): Camera {
  const clamp = (value: number, size: number, from: number, length: number) =>
    Math.min(size / 2 - from * camera.k, Math.max(size / 2 - (from + length) * camera.k, value));
  return { k: camera.k, x: clamp(camera.x, view.w, bounds.x, bounds.w), y: clamp(camera.y, view.h, bounds.y, bounds.h) };
}

/** Lleva un punto de la planta al centro. */
export const centerOn = (point: Point, k: number, view: Viewport): Camera => ({ k, x: view.w / 2 - point.x * k, y: view.h / 2 - point.y * k });

/** ¿Cae el punto sobre el suelo de la estancia o sobre su pared del fondo? */
function within(p: Point, room: Area): boolean {
  for (let z = 0; z <= WALL_TILES; z += 0.4) {
    const u = p.x / HW, v = (p.y + z * HZ) / HH, x = (u + v) / 2, y = (v - u) / 2;
    if (x >= room.x && x <= room.x + room.w && y >= room.y && y <= room.y + room.d) return true;
  }
  return false;
}

/**
 * Cuánto hay que mover el rótulo de una estancia, en unidades del plano, para que siga a la vista al acercarse.
 * Si para eso tuviera que irse a otra parte, no se enseña: su estancia ya no está delante.
 */
export function stick(tag: Point, room: Area, camera: Camera, view: Viewport): Point & { shown: boolean } {
  const { k } = camera;
  const hold = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
  const x = hold(tag.x, (TAG.left - camera.x) / k, (view.w - TAG.right - camera.x) / k) - tag.x;
  const y = hold(tag.y, (TAG.top - camera.y) / k, (view.h - TAG.bottom - camera.y) / k) - tag.y;
  return { x, y, shown: Math.hypot(x, y) * k < NUDGE || within({ x: tag.x + x, y: tag.y + y }, room) };
}

export interface Tag { at: Point; room: Area }
/** Todos los rótulos a la vez: si dos coinciden, calla el que más se ha alejado de su sitio. */
export function stickAll(tags: readonly Tag[], camera: Camera, view: Viewport): (Point & { shown: boolean })[] {
  const moves = tags.map((tag) => stick(tag.at, tag.room, camera, view));
  moves.forEach((a, i) => moves.slice(i + 1).forEach((b, n) => {
    if (!a.shown || !b.shown) return;
    const p = tags[i].at, q = tags[i + 1 + n].at;
    if (Math.abs(p.x + a.x - q.x - b.x) * camera.k >= CLASH.x || Math.abs(p.y + a.y - q.y - b.y) * camera.k >= CLASH.y) return;
    if (Math.hypot(a.x, a.y) > Math.hypot(b.x, b.y)) a.shown = false;
    else b.shown = false;
  }));
  return moves;
}
