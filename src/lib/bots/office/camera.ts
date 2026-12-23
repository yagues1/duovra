/** Encuadre de la Oficina: cuentas puras de pan y zoom, sin DOM. */
import { HH, HW, HZ, type Point } from './iso';
import type { OfficePlan } from './plan';

export interface Camera { x: number; y: number; k: number }
export interface Bounds { x: number; y: number; w: number; h: number }
export interface Viewport { w: number; h: number }

export const MAX_ZOOM = 2.6;
/** Por encima de este zoom, cada bot lleva su nombre. */
export const NEAR_ZOOM = 0.92;
const FIT_LIMIT = 1.45;
/** Aire alrededor de la planta: arriba y abajo hay controles. */
const PAD = { x: 26, top: 58, bottom: 44 };

/** Rectángulo que ocupa la planta en pantalla a escala 1. */
export function planBounds(plan: Pick<OfficePlan, 'w' | 'd' | 'wall'>): Bounds {
  const top = -(plan.wall + 0.1) * HZ;
  return { x: -plan.d * HW, y: top, w: (plan.w + plan.d) * HW, h: (plan.w + plan.d) * HH + 0.34 * HZ - top };
}

/** Encuadre inicial: toda la planta a la vista y centrada, sin ampliar de más un estudio pequeño. */
export function fitCamera(bounds: Bounds, view: Viewport): Camera {
  const k = Math.max(0.12, Math.min(FIT_LIMIT, (view.w - PAD.x * 2) / bounds.w, (view.h - PAD.top - PAD.bottom) / bounds.h));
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
