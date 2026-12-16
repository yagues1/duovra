/**
 * Mascotas modulares de los bots: personajes minimalistas de acabado mate/suave sobre un
 * lienzo unificado de 64 × 64 (sombra de suelo + patitas discretas + cuerpo + silueta de cabeza +
 * ojos mínimos + detalle opcional), preparados para encuadre avatar circular y futura sala.
 * 8 formas reconocibles × 10 colores curados (sin lima) × 6 detalles = 480 combinaciones.
 * Siluetas e identidad 100 % propias bajo licencia MIT, distintas de Aura, Flujo y Nexo.
 */
export const BUDDY_SHAPES = ['circle', 'capsule', 'arch', 'pebble', 'egg', 'clover', 'triangle', 'wave'] as const;
export const BUDDY_DETAILS = ['none', 'antenna', 'ears', 'tuft', 'freckles', 'cheeks'] as const;

/** La lima no está: queda reservada como acento principal de Duovra. */
export const BUDDY_COLORS = {
  bone: '#E9E4D8',
  slate: '#8E9AAF',
  pink: '#F0A8C0',
  coral: '#F07F6A',
  mustard: '#D9A93F',
  olive: '#9DB35B',
  jade: '#4FB592',
  lagoon: '#4A9FD8',
  indigo: '#6F7FF0',
  plum: '#B072D6',
} as const;

export type BuddyShape = (typeof BUDDY_SHAPES)[number];
export type BuddyDetail = (typeof BUDDY_DETAILS)[number];
export type BuddyColor = keyof typeof BUDDY_COLORS;
export interface Avatar { v?: 1; shape: BuddyShape; color: BuddyColor; detail: BuddyDetail }

/** Paleta mate coherente con Duovra oscuro: caída tonal suave sin brillos plásticos. */
export interface BuddyTone {
  base: string;
  top: string;
  shade: string;
  foot: string;
  rim: string;
  accent: string;
}

export const BUDDY_TONES: Record<BuddyColor, BuddyTone> = {
  bone: {
    base: '#E9E4D8', top: '#F0ECE2', shade: '#CEC6B6', foot: '#B2A897', rim: '#FBF9F4', accent: '#C6B9A4',
  },
  slate: {
    base: '#8E9AAF', top: '#9EAAC0', shade: '#6F7B91', foot: '#58647A', rim: '#C4CFE0', accent: '#B3C0D4',
  },
  pink: {
    base: '#F0A8C0', top: '#F5B8CC', shade: '#CF7E9A', foot: '#B0617D', rim: '#FAD4E1', accent: '#E07C9E',
  },
  coral: {
    base: '#F07F6A', top: '#F4917E', shade: '#CC5D4A', foot: '#A84738', rim: '#FAB8AC', accent: '#D85F4B',
  },
  mustard: {
    base: '#D9A93F', top: '#E3B856', shade: '#B68623', foot: '#916818', rim: '#F1D48A', accent: '#C48D28',
  },
  olive: {
    base: '#9DB35B', top: '#ACC16D', shade: '#7E943F', foot: '#62762C', rim: '#CBD99E', accent: '#839844',
  },
  jade: {
    base: '#4FB592', top: '#63C3A2', shade: '#359373', foot: '#26755A', rim: '#9EDCC6', accent: '#3CA380',
  },
  lagoon: {
    base: '#4A9FD8', top: '#62B0E3', shade: '#317FB7', foot: '#236394', rim: '#9ED1F2', accent: '#3B8DC7',
  },
  indigo: {
    base: '#6F7FF0', top: '#8492F5', shade: '#5261CE', foot: '#3E4BA8', rim: '#B4BEFA', accent: '#5D6CDC',
  },
  plum: {
    base: '#B072D6', top: '#BF87E0', shade: '#8E50B5', foot: '#703B94', rim: '#D9B6EE', accent: '#9B5CC2',
  },
};

export const buddyTone = (color: BuddyColor): BuddyTone => BUDDY_TONES[color] ?? BUDDY_TONES.bone;

export interface BuddyGeometry {
  /** Ruta principal de la cabeza (alias compatible con versiones previas). */
  path: string;
  /** Silueta superior / cabeza distintiva de la forma. */
  head: string;
  /** Torso compacto unido limpiamente a la cabeza. */
  body: string;
  /** Par de patitas discretas redondeadas [izquierda, derecha]. */
  feet: readonly [string, string];
  /** Radio horizontal de la sombra de suelo en y=58.5. */
  shadowRx: number;
  /** Anclaje superior central Y para antena y mechón. */
  top: number;
  /** Altura Y de los ojos mínimos. */
  eyes: number;
  /** Separación horizontal de cada ojo respecto a x=32. */
  eyeSpread: number;
  /** Altura Y de pecas y mejillas. */
  cheekY: number;
  /** Separación horizontal de las orejas opcionales respecto a x=32. */
  ear: number;
  /** Altura Y de las orejas opcionales. */
  earY: number;
  /** Altura Y de la unión sutil entre cabeza y cuerpo (opcional). */
  seamY?: number;
}

const COMPACT_FEET: readonly [string, string] = [
  'M23.5 52.6C23.5 51.8 28.8 51.8 28.8 52.6V54.8C28.8 56.4 27.6 57.5 26.15 57.5C24.7 57.5 23.5 56.4 23.5 54.8Z',
  'M35.2 52.6C35.2 51.8 40.5 51.8 40.5 52.6V54.8C40.5 56.4 39.3 57.5 37.85 57.5C36.4 57.5 35.2 56.4 35.2 54.8Z',
];

const NARROW_FEET: readonly [string, string] = [
  'M24.6 52.6C24.6 51.8 29.4 51.8 29.4 52.6V54.8C29.4 56.4 28.3 57.5 27 57.5C25.7 57.5 24.6 56.4 24.6 54.8Z',
  'M34.6 52.6C34.6 51.8 39.4 51.8 39.4 52.6V54.8C39.4 56.4 38.3 57.5 37 57.5C35.7 57.5 34.6 56.4 34.6 54.8Z',
];

const WIDE_FEET: readonly [string, string] = [
  'M22.2 52.6C22.2 51.8 27.6 51.8 27.6 52.6V54.8C27.6 56.4 26.4 57.5 24.9 57.5C23.4 57.5 22.2 56.4 22.2 54.8Z',
  'M36.4 52.6C36.4 51.8 41.8 51.8 41.8 52.6V54.8C41.8 56.4 40.6 57.5 39.1 57.5C37.6 57.5 36.4 56.4 36.4 54.8Z',
];

const SHAPE: Record<BuddyShape, BuddyGeometry> = {
  // 1. Redondo suave: mochi esférico compacto y sereno.
  circle: {
    path: 'M32 14C42.6 14 50 21.4 50 31.8C50 42.2 42.6 48.2 32 48.2C21.4 48.2 14 42.2 14 31.8C14 21.4 21.4 14 32 14Z',
    head: 'M32 14C42.6 14 50 21.4 50 31.8C50 42.2 42.6 48.2 32 48.2C21.4 48.2 14 42.2 14 31.8C14 21.4 21.4 14 32 14Z',
    body: 'M18.4 36.5H45.6C46.4 46.8 41.6 53.8 32 53.8C22.4 53.8 17.6 46.8 18.4 36.5Z',
    feet: COMPACT_FEET,
    shadowRx: 14, top: 14, eyes: 30.8, eyeSpread: 6.2, cheekY: 34.4, ear: 13.8, earY: 18.8,
  },

  // 2. Cápsula: píldora vertical estilizada y geométrica.
  capsule: {
    path: 'M32 11.5C40.1 11.5 45.2 16.8 45.2 24.4V37.6C45.2 41.8 40.2 44.2 32 44.2C23.8 44.2 18.8 41.8 18.8 37.6V24.4C18.8 16.8 23.9 11.5 32 11.5Z',
    head: 'M32 11.5C40.1 11.5 45.2 16.8 45.2 24.4V37.6C45.2 41.8 40.2 44.2 32 44.2C23.8 44.2 18.8 41.8 18.8 37.6V24.4C18.8 16.8 23.9 11.5 32 11.5Z',
    body: 'M18.8 34.5H45.2V43.6C45.2 50 40.1 53.8 32 53.8C23.9 53.8 18.8 50 18.8 43.6Z',
    feet: NARROW_FEET,
    shadowRx: 12.2, top: 11.5, eyes: 27.6, eyeSpread: 5.5, cheekY: 31.3, ear: 11.4, earY: 16.5,
  },

  // 3. Boina / seta: copa amplia en arco sobre cuerpo estrecho.
  arch: {
    path: 'M12.2 28.6C12.2 18.8 20.6 12.4 32 12.4C43.4 12.4 51.8 18.8 51.8 28.6C51.8 32.4 48.4 34.2 44.4 34.2H19.6C15.6 34.2 12.2 32.4 12.2 28.6Z',
    head: 'M12.2 28.6C12.2 18.8 20.6 12.4 32 12.4C43.4 12.4 51.8 18.8 51.8 28.6C51.8 32.4 48.4 34.2 44.4 34.2H19.6C15.6 34.2 12.2 32.4 12.2 28.6Z',
    body: 'M20.2 31.4H43.8V44.2C43.8 50.4 39.2 53.8 32 53.8C24.8 53.8 20.2 50.4 20.2 44.2Z',
    feet: NARROW_FEET,
    shadowRx: 13.4, top: 12.4, eyes: 39.2, eyeSpread: 5.2, cheekY: 42.6, ear: 14.8, earY: 18.5, seamY: 34.2,
  },

  // 4. Cubo redondeado: squircle compacto con vértices suaves.
  pebble: {
    path: 'M22.5 14.6H41.5C46.9 14.6 49.4 17.1 49.4 22.5V35.2C49.4 40.6 46.9 43.2 41.5 43.2H22.5C17.1 43.2 14.6 40.6 14.6 35.2V22.5C14.6 17.1 17.1 14.6 22.5 14.6Z',
    head: 'M22.5 14.6H41.5C46.9 14.6 49.4 17.1 49.4 22.5V35.2C49.4 40.6 46.9 43.2 41.5 43.2H22.5C17.1 43.2 14.6 40.6 14.6 35.2V22.5C14.6 17.1 17.1 14.6 22.5 14.6Z',
    body: 'M16.4 35.4H47.6V45.4C47.6 50.8 44.4 53.6 38.8 53.6H25.2C19.6 53.6 16.4 50.8 16.4 45.4Z',
    feet: WIDE_FEET,
    shadowRx: 14.8, top: 14.6, eyes: 28.4, eyeSpread: 6.4, cheekY: 32.2, ear: 14.2, earY: 17.2,
  },

  // 5. Búho: silueta ovoidal con dos penachos cortos en las esquinas superiores.
  egg: {
    path: 'M17.2 13.2C19.6 11.8 23.4 14.8 26.8 16.4C29.8 17.6 34.2 17.6 37.2 16.4C40.6 14.8 44.4 11.8 46.8 13.2C48.6 14.4 48.2 21.8 48.2 29.8C48.2 38.4 42.4 43.6 32 43.6C21.6 43.6 15.8 38.4 15.8 29.8C15.8 21.8 15.4 14.4 17.2 13.2Z',
    head: 'M17.2 13.2C19.6 11.8 23.4 14.8 26.8 16.4C29.8 17.6 34.2 17.6 37.2 16.4C40.6 14.8 44.4 11.8 46.8 13.2C48.6 14.4 48.2 21.8 48.2 29.8C48.2 38.4 42.4 43.6 32 43.6C21.6 43.6 15.8 38.4 15.8 29.8C15.8 21.8 15.4 14.4 17.2 13.2Z',
    body: 'M16.2 32.4H47.8C47.6 45.2 42.6 53.8 32 53.8C21.4 53.8 16.4 45.2 16.2 32.4Z',
    feet: COMPACT_FEET,
    shadowRx: 13.8, top: 16.8, eyes: 29.6, eyeSpread: 6.1, cheekY: 33.4, ear: 13.6, earY: 20.5,
  },

  // 6. Nube: silueta esponjosa de cinco lóbulos suaves.
  clover: {
    path: 'M22.2 19.6C23.8 14.4 27.6 12.2 32 12.2C36.4 12.2 40.2 14.4 41.8 19.6C47.2 19.4 51.6 23.4 51.6 28.8C51.6 33.8 48.1 37.6 43.4 38.4C40.8 42.2 36.8 44 32 44C27.2 44 23.2 42.2 20.6 38.4C15.9 37.6 12.4 33.8 12.4 28.8C12.4 23.4 16.8 19.4 22.2 19.6Z',
    head: 'M22.2 19.6C23.8 14.4 27.6 12.2 32 12.2C36.4 12.2 40.2 14.4 41.8 19.6C47.2 19.4 51.6 23.4 51.6 28.8C51.6 33.8 48.1 37.6 43.4 38.4C40.8 42.2 36.8 44 32 44C27.2 44 23.2 42.2 20.6 38.4C15.9 37.6 12.4 33.8 12.4 28.8C12.4 23.4 16.8 19.4 22.2 19.6Z',
    body: 'M18.6 35.4H45.4C45.8 46.4 41.2 53.6 32 53.6C22.8 53.6 18.2 46.4 18.6 35.4Z',
    feet: COMPACT_FEET,
    shadowRx: 14.2, top: 12.2, eyes: 29.4, eyeSpread: 5.9, cheekY: 33.1, ear: 13.4, earY: 18.4,
  },

  // 7. Capucha / cono suave: triángulo blando redondeado con base acogedora.
  triangle: {
    path: 'M28.6 13.4C30.2 10.6 33.8 10.6 35.4 13.4L48.4 36.4C50 39.4 47.8 43 44.2 43H19.8C16.2 43 14 39.4 15.6 36.4Z',
    head: 'M28.6 13.4C30.2 10.6 33.8 10.6 35.4 13.4L48.4 36.4C50 39.4 47.8 43 44.2 43H19.8C16.2 43 14 39.4 15.6 36.4Z',
    body: 'M17.2 38H46.8L48.2 44.8C49 49.8 45.4 53.8 39.6 53.8H24.4C18.6 53.8 15 49.8 15.8 44.8Z',
    feet: WIDE_FEET,
    shadowRx: 15.2, top: 11.3, eyes: 33.2, eyeSpread: 5.6, cheekY: 36.8, ear: 10.6, earY: 19.8,
  },

  // 8. Fantasmita / capa: cabeza en domo y faldón ondulado de tres curvas.
  wave: {
    path: 'M32 12.6C41.8 12.6 47.6 19.6 47.6 29.4V38.4H16.4V29.4C16.4 19.6 22.2 12.6 32 12.6Z',
    head: 'M32 12.6C41.8 12.6 47.6 19.6 47.6 29.4V38.4H16.4V29.4C16.4 19.6 22.2 12.6 32 12.6Z',
    body: 'M16.4 33.4H47.6V48.8C47.6 51.8 44.4 53.4 41.8 51.4C39.6 49.7 37.2 49.7 35 51.6C33.2 53.2 30.8 53.2 29 51.6C26.8 49.7 24.4 49.7 22.2 51.4C19.6 53.4 16.4 51.8 16.4 48.8Z',
    feet: NARROW_FEET,
    shadowRx: 13.6, top: 12.6, eyes: 28.8, eyeSpread: 5.8, cheekY: 32.6, ear: 12.8, earY: 17.6,
  },
};

export const buddyShape = (shape: BuddyShape): BuddyGeometry => SHAPE[shape] ?? SHAPE.circle;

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
