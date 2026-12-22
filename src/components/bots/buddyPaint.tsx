/** Pintura común de `<Buddy>`: tono, rellenos con IDs propios de la instancia y piezas base. */
import type { ReactNode } from 'react';
import type { BuddyLod, BuddyTone } from '../../lib/bots/buddy';

/** Tinta cálida de ojos y trazos: grafito, no negro. */
export const INK = '#221d28';
export const fmt = (n: number, digits = 1) => String(Number(n.toFixed(digits)));

export interface Paint {
  tone: BuddyTone;
  lod: BuddyLod;
  /** `url(#…)` de cada degradado de la instancia. */
  body: string;
  /** Canto: luz de contorno arriba y tono profundo abajo. */
  edge: string;
  /** Sombra propia en la base de cada pieza. */
  shade: string;
  face: string;
  /** Degradados que solo usan los accesorios y el portátil. */
  metal: string;
  extra: string;
}

/** Pieza del cuerpo con volumen: relleno, canto y, en grande, sombra en la base. */
export const Form = ({ d, paint, fill = paint.body, flat, width = 0.9 }: { d: string; paint: Paint; fill?: string; flat?: boolean; width?: number }) => (
  <>
    <path d={d} fill={fill} stroke={paint.edge} strokeWidth={width} strokeLinejoin="round" />
    {!flat && paint.lod !== 'micro' && <path d={d} fill={paint.shade} />}
  </>
);

/** Simétrica respecto al eje del personaje. */
export const Mirror = ({ children }: { children: ReactNode }) => <g transform="translate(64 0) scale(-1 1)">{children}</g>;

const LIMB = 'M-2.4 -0.4 C-3 3 -3.4 6 -3 8.4 C-2.4 11.3 2.4 11.3 3 8.4 C3.4 6 3 3 2.4 -0.4 C1.5 -2 -1.5 -2 -2.4 -0.4 Z';
/** Brazo: la misma pieza en todos, girada desde el hombro. */
export const Limb = ({ x, y, rot, paint, k = 1 }: { x: number; y: number; rot: number; paint: Paint; k?: number }) => (
  <g transform={`translate(${fmt(x)} ${fmt(y)}) rotate(${fmt(rot)}) scale(${k})`}><Form d={LIMB} paint={paint} /></g>
);
