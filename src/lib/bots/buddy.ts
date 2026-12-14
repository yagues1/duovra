/**
 * Mascotas de los bots: geometría propia sobre un lienzo de 64 × 64. Se elige forma, color y un
 * detalle; nada de esto comparte código ni siluetas con las mascotas de los proveedores.
 */
export const BUDDY_SHAPES = ['circle', 'capsule', 'arch', 'pebble', 'egg', 'clover', 'triangle', 'wave'] as const;
export const BUDDY_DETAILS = ['none', 'antenna', 'ears', 'tuft', 'freckles', 'cheeks'] as const;
/** La lima no está: es el acento de Duovra. */
export const BUDDY_COLORS = {
  bone: '#E9E4D8', slate: '#8E9AAF', pink: '#F0A8C0', coral: '#F07F6A', mustard: '#D9A93F',
  olive: '#9DB35B', jade: '#4FB592', lagoon: '#4A9FD8', indigo: '#6F7FF0', plum: '#B072D6',
} as const;

export type BuddyShape = (typeof BUDDY_SHAPES)[number];
export type BuddyDetail = (typeof BUDDY_DETAILS)[number];
export type BuddyColor = keyof typeof BUDDY_COLORS;
export interface Avatar { v?: 1; shape: BuddyShape; color: BuddyColor; detail: BuddyDetail }

interface Shape {
  path: string;
  /** Altura del borde superior en el centro y de los ojos, y separación de las orejas. */
  top: number;
  eyes: number;
  ear: number;
}

const SHAPE: Record<BuddyShape, Shape> = {
  circle: { path: 'M32 8a24 24 0 1 1 0 48a24 24 0 1 1 0-48Z', top: 8, eyes: 30, ear: 17 },
  capsule: { path: 'M32 6a18 18 0 0 1 18 18v16a18 18 0 0 1-36 0V24A18 18 0 0 1 32 6Z', top: 6, eyes: 27, ear: 13 },
  arch: { path: 'M10 32a22 22 0 0 1 44 0v19a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6Z', top: 10, eyes: 32, ear: 16 },
  pebble: { path: 'M20 17C32 9 50 14 55 28C60 43 50 55 33 55C16 56 6 48 7 36C8 27 12 22 20 17Z', top: 13, eyes: 33, ear: 14 },
  egg: { path: 'M32 6C44 6 53 24 53 37C53 49 44 58 32 58C20 58 11 49 11 37C11 24 20 6 32 6Z', top: 6, eyes: 33, ear: 11 },
  clover: {
    path: 'M32 12.2a14 14 0 1 1 19.8 19.8a14 14 0 1 1-19.8 19.8a14 14 0 1 1-19.8-19.8a14 14 0 1 1 19.8-19.8Z',
    top: 12, eyes: 30, ear: 15,
  },
  triangle: { path: 'M26 12C29 7 35 7 38 12L57 45C60 51 57 56 50 56H14C7 56 4 51 7 45Z', top: 8, eyes: 37, ear: 9 },
  wave: { path: 'M10 30a22 22 0 0 1 44 0v24c-4 5-8 5-11 0c-3-5-8-5-11 0c-3 5-8 5-11 0c-3-5-8-5-11 0Z', top: 8, eyes: 29, ear: 16 },
};

export const buddyShape = (shape: BuddyShape): Shape => SHAPE[shape] ?? SHAPE.circle;

const pick = <T,>(list: readonly T[], random: () => number): T => list[Math.min(list.length - 1, Math.floor(random() * list.length))];

/** «Sorpréndeme»: otra combinación, nunca la que ya se está viendo. */
export function randomAvatar(current?: Avatar, random: () => number = Math.random): Avatar {
  const colors = Object.keys(BUDDY_COLORS) as BuddyColor[];
  const next: Avatar = { v: 1, shape: pick(BUDDY_SHAPES, random), color: pick(colors, random), detail: pick(BUDDY_DETAILS, random) };
  if (current && next.shape === current.shape && next.color === current.color && next.detail === current.detail) {
    return { ...next, color: colors[(colors.indexOf(next.color) + 1) % colors.length] };
  }
  return next;
}
