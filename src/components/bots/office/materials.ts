/** Paleta de la Oficina: roble ahumado, yeso carbón, metal negro mate, lana y verde salvia. */
import type { RoomAccent } from '../../../lib/bots/office/plan';

/** Caras de un volumen: la de arriba recibe la luz, la izquierda queda en medio tono y la derecha en sombra. */
export interface Material { t: string; l: string; r: string; e?: string }

const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
/** Mezcla dos colores `#rrggbb`. */
export const mix = (a: string, b: string, k: number): string =>
  `#${[0, 1, 2].map((i) => Math.round(channel(a, i) * (1 - k) + channel(b, i) * k).toString(16).padStart(2, '0')).join('')}`;
/** Material a partir de su color a la luz. */
export const tint = (base: string, edge = 0.16): Material => ({ t: base, l: mix(base, '#0e0b0a', 0.3), r: mix(base, '#0c0b0d', 0.5), e: mix(base, '#fff0da', edge) });

export const OAK = tint('#a67c55', 0.3);
export const WALNUT = tint('#76543c', 0.28);
export const PALE_OAK = tint('#c09a6c', 0.32);
export const METAL: Material = { t: '#2b2d31', l: '#1b1c1f', r: '#121315', e: '#4a4d53' };
export const GRAPHITE: Material = { t: '#3d4046', l: '#2a2c31', r: '#1d1f22', e: '#5b5f66' };
export const WOOL = tint('#8d857a', 0.2);
export const WOOL_DARK = tint('#5d5a58', 0.2);
export const LINEN = tint('#cfc6b6', 0.4);
export const CLAY_POT = tint('#8c6550', 0.24);
export const STONE_POT = tint('#6b6a68', 0.24);

/** Suelo de roble ahumado: tonos de tabla muy próximos entre sí. */
export const PLANKS = ['#4b392c', '#503d2f', '#463528', '#544132', '#4d3a2d'];
export const LEAVES = ['#5c7159', '#6f866a', '#4a5e4a', '#839a7a'];

export const ACCENT: Record<RoomAccent, string> = {
  clay: '#b0694c', sage: '#7d9474', dusk: '#6883a3', ochre: '#bd9048', plum: '#926a88', teal: '#4f8c8b',
};
/** El mismo color sobre la moqueta, casi absorbido por el roble. */
export const rugTone = (accent: RoomAccent): string => mix(ACCENT[accent], '#2f2723', 0.56);
