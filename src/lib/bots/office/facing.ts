/** Hacia dónde mira un bot en el plano. En pantalla, `x` baja a la derecha e `y` baja a la izquierda. */
import type { Point } from './iso';

export type Facing = 'se' | 'sw' | 'ne' | 'nw';

/** Un paso en la dirección a la que mira, en baldosas. */
export const AHEAD: Record<Facing, Point> = { se: { x: 1, y: 0 }, nw: { x: -1, y: 0 }, sw: { x: 0, y: 1 }, ne: { x: 0, y: -1 } };

/** Orientación que mejor sigue un desplazamiento. Sin desplazamiento, se queda con la que tenía. */
export function facingOf(dx: number, dy: number, still: Facing = 'sw'): Facing {
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return still;
  return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'se' : 'nw') : dy > 0 ? 'sw' : 'ne';
}

export const facingTo = (from: Point, to: Point, still?: Facing): Facing => facingOf(to.x - from.x, to.y - from.y, still);

/** Coseno entre la mirada y un punto: 1, de frente; 0, de lado; negativo, a su espalda. */
export function regard(from: Point, face: Facing, to: Point): number {
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
  return length ? (dx * AHEAD[face].x + dy * AHEAD[face].y) / length : 1;
}

/** Se le ve la espalda: mira hacia el fondo de la escena. */
export const isBack = (face: Facing): boolean => face === 'ne' || face === 'nw';
/** Las vistas a la izquierda son el reflejo de las de la derecha. */
export const isLeft = (face: Facing): boolean => face === 'sw' || face === 'nw';

/** Media vuelta de silla hacia quien mira la escena, sin dar la espalda a su pantalla: es un cuarto de giro. */
export const TOWARD_VIEWER: Record<Facing, Facing> = { ne: 'se', nw: 'sw', se: 'se', sw: 'sw' };
