/**
 * Geometría isométrica de la Oficina. Todo se mide en baldosas: `x` baja hacia la derecha, `y` baja
 * hacia la izquierda y `z` sube. La luz viene de arriba a la izquierda, así que la cara que mira a `+y`
 * queda en medio tono y la que mira a `+x`, en sombra.
 */
export const HW = 32;
export const HH = 16;
export const HZ = 38;

export interface Point { x: number; y: number }
export type Vec3 = readonly [x: number, y: number, z: number];

/** Volumen que ocupa algo en el plano. */
export interface Box { x: number; y: number; w: number; d: number; z?: number; h: number }

export const project = (x: number, y: number, z = 0): Point => ({ x: (x - y) * HW, y: (x + y) * HH - z * HZ });

const round = (n: number) => Math.round(n * 100) / 100;
export const at = (x: number, y: number, z = 0): string => {
  const p = project(x, y, z);
  return `${round(p.x)} ${round(p.y)}`;
};
/** Polígono cerrado a partir de puntos del plano. */
export const path = (points: readonly Vec3[]): string => `M${points.map((p) => at(...p)).join('L')}Z`;

/** Contorno de un rectángulo con las esquinas redondeadas, en el plano del suelo. */
export function roundedRect(x: number, y: number, w: number, d: number, r: number, steps = 5): [number, number][] {
  const radius = Math.min(r, w / 2, d / 2);
  const corners = [[x + w - radius, y + radius, -90], [x + w - radius, y + d - radius, 0], [x + radius, y + d - radius, 90], [x + radius, y + radius, 180]];
  return corners.flatMap(([cx, cy, from]) => Array.from({ length: steps + 1 }, (_, i): [number, number] => {
    const a = ((from + (90 * i) / steps) * Math.PI) / 180;
    return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)];
  }));
}

/* ── Profundidad ── */

const EPS = 1e-6;
const SLOPE = HZ / (2 * HH);

/** ¿Se pisan dos volúmenes en pantalla? Se comparan sus sombras en los tres ejes que la proyección conserva. */
export function overlaps(a: Box, b: Box): boolean {
  const az = a.z ?? 0, bz = b.z ?? 0;
  const cross = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 - EPS && b0 < a1 - EPS;
  return cross(a.x - a.y - a.d, a.x + a.w - a.y, b.x - b.y - b.d, b.x + b.w - b.y)
    && cross(a.x - (az + a.h) * SLOPE, a.x + a.w - az * SLOPE, b.x - (bz + b.h) * SLOPE, b.x + b.w - bz * SLOPE)
    && cross(a.y - (az + a.h) * SLOPE, a.y + a.d - az * SLOPE, b.y - (bz + b.h) * SLOPE, b.y + b.d - bz * SLOPE);
}

/** ¿`a` se pinta antes que `b`? Está detrás si termina antes en `x` o en `y`, o si queda por debajo. */
export function behind(a: Box, b: Box): boolean {
  if (a.x + a.w <= b.x + EPS || a.y + a.d <= b.y + EPS || (a.z ?? 0) + a.h <= (b.z ?? 0) + EPS) return true;
  if (b.x + b.w <= a.x + EPS || b.y + b.d <= a.y + EPS || (b.z ?? 0) + b.h <= (a.z ?? 0) + EPS) return false;
  // Se atraviesan: decide el centro.
  return a.x + a.w / 2 + a.y + a.d / 2 < b.x + b.w / 2 + b.y + b.d / 2;
}

/**
 * Orden de pintado, de atrás adelante. Una suma `x + y` no basta con muebles largos (una mampara junto a
 * una silla), así que se ordena por relaciones: cada pieza va después de todas las que tapa.
 * `people` son los sitios donde puede haber alguien: cuentan para el orden, sin salir en él. Dos muebles que no
 * se tocan pueden ir en cualquier orden, salvo si alguien sentado queda entre los dos.
 */
export function depthSort<T extends Box>(furniture: readonly T[], people: readonly Box[] = []): T[] {
  const items: readonly Box[] = [...furniture, ...people];
  const start = items.map((_, i) => i).sort((i, j) => {
    const a = items[i], b = items[j];
    return a.x + a.y - (b.x + b.y) || i - j;
  });
  const out: T[] = [];
  const seen = new Set<number>();
  const visit = (i: number) => {
    if (seen.has(i)) return;
    seen.add(i);
    for (const j of start) if (j !== i && !seen.has(j) && overlaps(items[i], items[j]) && behind(items[j], items[i])) visit(j);
    if (i < furniture.length) out.push(furniture[i]);
  };
  start.forEach(visit);
  return out;
}

/** Hueco entre capas de muebles: dentro caben los bots, ordenados entre sí. */
export const LAYER = 1000;

/** Volumen de un bot de pie o sentado en ese punto. */
export const botBox = (x: number, y: number, z = 0): Box => ({ x: x - 0.22, y: y - 0.16, w: 0.44, d: 0.32, z, h: 1.3 });

/** `z-index` de un bot entre los muebles ya ordenados: justo antes del primero que lo tapa. */
export function botLayer(sorted: readonly Box[], x: number, y: number, z = 0): number {
  const box = botBox(x, y, z);
  let layer = sorted.length;
  for (let i = 0; i < sorted.length; i++) {
    if (overlaps(box, sorted[i]) && behind(box, sorted[i])) { layer = i; break; }
  }
  return layer * LAYER + 1 + Math.min(LAYER - 2, Math.max(0, Math.round((x + y) * 10)));
}

/** `z-index` de un mueble según su puesto en el orden de pintado. */
export const itemLayer = (index: number): number => (index + 1) * LAYER;
