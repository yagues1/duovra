/** Volúmenes isométricos con los que se construyen los muebles. */
import type { ReactNode } from 'react';
import { HH, HW, HZ, at, path, project, roundedRect, type Vec3 } from '../../../lib/bots/office/iso';
import { mix, type Material } from './materials';

export interface Solid { x?: number; y?: number; z?: number; w: number; d: number; h: number; m: Material; /** Aristas blandas (tapicería), en píxeles. */ soft?: number }

export function Block({ x = 0, y = 0, z = 0, w, d, h, m, soft = 0 }: Solid) {
  const X = x + w, Y = y + d, Z = z + h;
  const face = (points: Vec3[], fill: string) => <path d={path(points)} fill={fill} stroke={fill} strokeWidth={soft || 0.5} strokeLinejoin="round" />;
  return (
    <>
      {face([[x, Y, z], [X, Y, z], [X, Y, Z], [x, Y, Z]], m.l)}
      {face([[X, Y, z], [X, y, z], [X, y, Z], [X, Y, Z]], m.r)}
      {face([[x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z]], m.t)}
      {m.e && <path d={`M${at(x, Y, Z)}L${at(X, Y, Z)}L${at(X, y, Z)}`} fill="none" stroke={m.e} strokeWidth={0.8} strokeOpacity={soft ? 0.45 : 0.85} strokeLinejoin="round" strokeLinecap="round" />}
    </>
  );
}

/** Prisma de planta redondeada: cada lado toma el tono que le da su orientación. */
export function Slab({ x = 0, y = 0, z = 0, w, d, h, m, r }: Omit<Solid, 'soft'> & { r: number }) {
  const plan = roundedRect(x, y, w, d, r);
  const sides: ReactNode[] = [];
  plan.forEach(([ax, ay], i) => {
    const [bx, by] = plan[(i + 1) % plan.length];
    const nx = by - ay, ny = ax - bx;
    if (nx + ny <= 1e-6) return;
    const fill = mix(m.l, m.r, Math.max(0, Math.min(1, nx <= 0 ? 0 : ny <= 0 ? 1 : nx / (nx + ny))));
    sides.push(<path key={i} d={path([[ax, ay, z], [bx, by, z], [bx, by, z + h], [ax, ay, z + h]])} fill={fill} stroke={fill} strokeWidth={0.5} />);
  });
  const top = path(plan.map(([px, py]): Vec3 => [px, py, z + h]));
  return <>{sides}<path d={top} fill={m.t} stroke={m.e} strokeWidth={0.7} strokeOpacity={0.7} /></>;
}

const RX = HW * Math.SQRT2;
const RY = HH * Math.SQRT2;

/** Cilindro o tronco de cono de eje vertical. */
export function Drum({ x, y, z = 0, r, r2 = r, h, m }: { x: number; y: number; z?: number; r: number; r2?: number; h: number; m: Material }) {
  const foot = project(x, y, z), top = project(x, y, z + h);
  const id = `of-drum-${m.t.slice(1)}`;
  return (
    <>
      <linearGradient id={id} x1="0" x2="1"><stop offset="0" stopColor={m.l} /><stop offset=".32" stopColor={mix(m.l, m.t, 0.55)} /><stop offset="1" stopColor={m.r} /></linearGradient>
      <path d={`M${top.x - r2 * RX} ${top.y}L${foot.x - r * RX} ${foot.y}A${r * RX} ${r * RY} 0 0 0 ${foot.x + r * RX} ${foot.y}L${top.x + r2 * RX} ${top.y}Z`} fill={`url(#${id})`} />
      <ellipse cx={top.x} cy={top.y} rx={r2 * RX} ry={r2 * RY} fill={m.t} stroke={m.e} strokeWidth={0.7} strokeOpacity={0.7} />
    </>
  );
}

/** Círculo tumbado sobre un plano horizontal. */
export function Disc({ x, y, z = 0, r, fill, opacity }: { x: number; y: number; z?: number; r: number; fill: string; opacity?: number }) {
  const p = project(x, y, z);
  return <ellipse cx={p.x} cy={p.y} rx={r * RX} ry={r * RY} fill={fill} opacity={opacity} />;
}

/** Rectángulo tumbado: papeles, alfombrillas, luz. */
export function Sheet({ x, y, z = 0, w, d, r = 0, fill, opacity, stroke }: { x: number; y: number; z?: number; w: number; d: number; r?: number; fill: string; opacity?: number; stroke?: string }) {
  const points: Vec3[] = r ? roundedRect(x, y, w, d, r).map(([px, py]): Vec3 => [px, py, z]) : [[x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z]];
  return <path d={path(points)} fill={fill} opacity={opacity} stroke={stroke} strokeWidth={stroke ? 0.8 : undefined} />;
}

/** Rectángulo sobre un plano vertical: `axis="y"` mira hacia abajo a la izquierda y `axis="x"`, a la derecha. */
export function Pane({ axis, at: pos, from, z, len, h, fill, opacity, stroke }: { axis: 'x' | 'y'; at: number; from: number; z: number; len: number; h: number; fill: string; opacity?: number; stroke?: string }) {
  const p = (u: number, v: number): Vec3 => (axis === 'y' ? [u, pos, v] : [pos, u, v]);
  return <path d={path([p(from, z), p(from + len, z), p(from + len, z + h), p(from, z + h)])} fill={fill} opacity={opacity} stroke={stroke} strokeWidth={stroke ? 0.8 : undefined} strokeLinejoin="round" />;
}

export function Line({ from, to, stroke, width = 1, opacity }: { from: Vec3; to: Vec3; stroke: string; width?: number; opacity?: number }) {
  return <path d={`M${at(...from)}L${at(...to)}`} stroke={stroke} strokeWidth={width} strokeOpacity={opacity} strokeLinecap="round" fill="none" />;
}

/** Halo de luz cálida, sin filtros: un degradado radial tumbado o de frente. */
export function Halo({ x, y, z = 0, r, flat = true, tone = 'warm', opacity = 1 }: { x: number; y: number; z?: number; r: number; flat?: boolean; tone?: 'warm' | 'cool'; opacity?: number }) {
  const p = project(x, y, z);
  return <ellipse cx={p.x} cy={p.y} rx={r * RX} ry={r * (flat ? RY : HZ)} fill={`url(#of-${tone})`} opacity={opacity} />;
}

/**
 * Plano inclinado con coordenadas propias de 0 a 100, con el origen arriba a la izquierda: lo que se dibuja y se
 * mueve dentro queda en perspectiva sin calcular nada más. `u` es la esquina de su derecha y `v`, la de abajo.
 */
export function Plane({ o, u, v, className, children }: { o: Vec3; u: Vec3; v: Vec3; className?: string; children: ReactNode }) {
  const a = project(...o), b = project(...u), c = project(...v);
  const n = (value: number) => Math.round(value * 1e4) / 1e4;
  return <g className={className} transform={`matrix(${n((b.x - a.x) / 100)} ${n((b.y - a.y) / 100)} ${n((c.x - a.x) / 100)} ${n((c.y - a.y) / 100)} ${n(a.x)} ${n(a.y)})`}>{children}</g>;
}
