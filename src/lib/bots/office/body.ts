/** Del plano al dibujo de una mascota y al revés: así sus manos caen justo sobre lo que usa. */
import { AHEAD, isLeft, type Facing } from './facing';
import { project, type Vec3 } from './iso';

export type XY = readonly [x: number, y: number];

/** Lado del `<Buddy>` a escala 1. Sentado asoma por encima de la mesa sin tapar su monitor. */
export const BUDDY_SIZE = 70;
/** Dónde apoya los pies dentro de su lienzo de 64. */
export const FEET = 57 / 64;
const K = BUDDY_SIZE / 64;

/** Punto del dibujo de una mascota (en su lienzo de 64) llevado a la escena, si está en `seat` mirando a `face`. */
export function bodyPoint(seat: Vec3, face: Facing, [x, y]: XY): [number, number] {
  const p = project(...seat);
  return [p.x + (isLeft(face) ? 32 - x : x - 32) * K, p.y + (y - FEET * 64) * K];
}
/** El camino contrario: un punto de la escena, en el lienzo de quien está en `seat`. Las vistas a la izquierda son reflejo. */
export function toCanvas(seat: Vec3, face: Facing, at: { x: number; y: number }): XY {
  const p = project(...seat), x = (at.x - p.x) / K;
  return [32 + (isLeft(face) ? -x : x), (at.y - p.y) / K + FEET * 64];
}
export const toBody = (seat: Vec3, face: Facing, point: Vec3): XY => toCanvas(seat, face, project(...point));
/** Lleva a la escena lo dibujado en ese lienzo. */
export function canvasAt(seat: Vec3, face: Facing): string {
  const [x, y] = bodyPoint(seat, face, [0, 0]);
  return `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${isLeft(face) ? -K : K} ${K})`;
}

/** Media separación entre las dos manos sobre un teclado, y lo que la cercana queda más cerca del cuerpo. */
const APART = 0.1;

export interface Hands<T> { near: T; far: T }

/** Las dos manos sobre un teclado centrado en `keys`. La cercana es la del lado de la cámara: más abajo en pantalla. */
export function handsOn(keys: Vec3, face: Facing): Hands<Vec3> {
  const f = AHEAD[face], [x, y, z] = keys;
  const side = (s: number): Vec3 => [x + Math.abs(f.y) * s, y + Math.abs(f.x) * s, z];
  return { near: side(APART), far: side(-APART) };
}
