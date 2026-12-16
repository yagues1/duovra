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
  /** Trazo fino de luz de contorno superior (iluminación mate muy sutil). */
  rim: string;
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
  'M23.4 52.3C23.4 51.5 28.9 51.5 28.9 52.3V54.7C28.9 56.3 27.65 57.5 26.15 57.5C24.65 57.5 23.4 56.3 23.4 54.7Z',
  'M35.1 52.3C35.1 51.5 40.6 51.5 40.6 52.3V54.7C40.6 56.3 39.35 57.5 37.85 57.5C36.35 57.5 35.1 56.3 35.1 54.7Z',
];

const NARROW_FEET: readonly [string, string] = [
  'M24.6 52.3C24.6 51.5 29.4 51.5 29.4 52.3V54.7C29.4 56.3 28.3 57.5 27 57.5C25.7 57.5 24.6 56.3 24.6 54.7Z',
  'M34.6 52.3C34.6 51.5 39.4 51.5 39.4 52.3V54.7C39.4 56.3 38.3 57.5 37 57.5C35.7 57.5 34.6 56.3 34.6 54.7Z',
];

const WIDE_FEET: readonly [string, string] = [
  'M21.8 52.3C21.8 51.5 27.4 51.5 27.4 52.3V54.7C27.4 56.3 26.15 57.5 24.6 57.5C23.05 57.5 21.8 56.3 21.8 54.7Z',
  'M36.6 52.3C36.6 51.5 42.2 51.5 42.2 52.3V54.7C42.2 56.3 40.95 57.5 39.4 57.5C37.85 57.5 36.6 56.3 36.6 54.7Z',
];

const SHAPE: Record<BuddyShape, BuddyGeometry> = {
  // 1. Redondo suave: mochi esférico generoso, equilibrado y amigable.
  circle: {
    path: 'M32 13.4C43.2 13.4 50.8 20.6 50.8 31.6C50.8 42.4 43.2 48.2 32 48.2C20.8 48.2 13.2 42.4 13.2 31.6C13.2 20.6 20.8 13.4 32 13.4Z',
    head: 'M32 13.4C43.2 13.4 50.8 20.6 50.8 31.6C50.8 42.4 43.2 48.2 32 48.2C20.8 48.2 13.2 42.4 13.2 31.6C13.2 20.6 20.8 13.4 32 13.4Z',
    rim: 'M20.2 19.6C23.3 16.4 27.4 14.9 32 14.9C36.6 14.9 40.7 16.4 43.8 19.6',
    body: 'M18.6 36.8H45.4C46.2 46.8 41.4 53.8 32 53.8C22.6 53.8 17.8 46.8 18.6 36.8Z',
    feet: COMPACT_FEET,
    shadowRx: 14.2, top: 13.4, eyes: 30.6, eyeSpread: 6.3, cheekY: 34.5, ear: 14.2, earY: 18.4,
  },

  // 2. Cápsula: píldora vertical esbelta, claramente más alta y estrecha que el círculo.
  capsule: {
    path: 'M32 10.6C39.2 10.6 44 15.6 44 22.8V37.6C44 41.8 39.4 44.2 32 44.2C24.6 44.2 20 41.8 20 37.6V22.8C20 15.6 24.8 10.6 32 10.6Z',
    head: 'M32 10.6C39.2 10.6 44 15.6 44 22.8V37.6C44 41.8 39.4 44.2 32 44.2C24.6 44.2 20 41.8 20 37.6V22.8C20 15.6 24.8 10.6 32 10.6Z',
    rim: 'M23.4 16.2C25.5 13.4 28.5 12.1 32 12.1C35.5 12.1 38.5 13.4 40.6 16.2',
    body: 'M20 34.4H44V43.8C44 50.1 39.2 53.8 32 53.8C24.8 53.8 20 50.1 20 43.8Z',
    feet: NARROW_FEET,
    shadowRx: 11.6, top: 10.6, eyes: 26.8, eyeSpread: 5.2, cheekY: 30.6, ear: 10.6, earY: 16.2,
  },

  // 3. Boina / seta: cúpula amplia con alero definido sobre cuerpo estrecho.
  arch: {
    path: 'M10.8 28.4C10.8 18.2 19.8 11.8 32 11.8C44.2 11.8 53.2 18.2 53.2 28.4C53.2 32.3 49.4 34.3 45 34.3H19C14.6 34.3 10.8 32.3 10.8 28.4Z',
    head: 'M10.8 28.4C10.8 18.2 19.8 11.8 32 11.8C44.2 11.8 53.2 18.2 53.2 28.4C53.2 32.3 49.4 34.3 45 34.3H19C14.6 34.3 10.8 32.3 10.8 28.4Z',
    rim: 'M17.2 19.4C20.8 15.2 26 13.3 32 13.3C38 13.3 43.2 15.2 46.8 19.4',
    body: 'M20.4 31.6H43.6V44.4C43.6 50.4 39 53.8 32 53.8C25 53.8 20.4 50.4 20.4 44.4Z',
    feet: NARROW_FEET,
    shadowRx: 13.2, top: 11.8, eyes: 39.4, eyeSpread: 5.1, cheekY: 42.8, ear: 15.6, earY: 18.4, seamY: 34.3,
  },

  // 4. Cubo redondeado: squircle arquitectónico con lados rectos y esquinas suaves.
  pebble: {
    path: 'M20.8 14.4H43.2C47.8 14.4 50 16.6 50 21.2V36C50 40.6 47.8 43 43.2 43H20.8C16.2 43 14 40.6 14 36V21.2C14 16.6 16.2 14.4 20.8 14.4Z',
    head: 'M20.8 14.4H43.2C47.8 14.4 50 16.6 50 21.2V36C50 40.6 47.8 43 43.2 43H20.8C16.2 43 14 40.6 14 36V21.2C14 16.6 16.2 14.4 20.8 14.4Z',
    rim: 'M19.8 16H44.2',
    body: 'M16.2 35.6H47.8V45.8C47.8 50.8 44.8 53.6 39.6 53.6H24.4C19.2 53.6 16.2 50.8 16.2 45.8Z',
    feet: WIDE_FEET,
    shadowRx: 15.2, top: 14.4, eyes: 28.4, eyeSpread: 6.5, cheekY: 32.3, ear: 14.6, earY: 17.2,
  },

  // 5. Búho: silueta ovoidal con dos penachos cortos inconfundibles en la corona.
  egg: {
    path: 'M16.2 11.6C18.6 10.2 22.8 13.8 26.8 15.8C29.8 17 34.2 17 37.2 15.8C41.2 13.8 45.4 10.2 47.8 11.6C49.6 12.8 48.6 21.2 48.6 29.8C48.6 38.6 42.6 43.8 32 43.8C21.4 43.8 15.4 38.6 15.4 29.8C15.4 21.2 14.4 12.8 16.2 11.6Z',
    head: 'M16.2 11.6C18.6 10.2 22.8 13.8 26.8 15.8C29.8 17 34.2 17 37.2 15.8C41.2 13.8 45.4 10.2 47.8 11.6C49.6 12.8 48.6 21.2 48.6 29.8C48.6 38.6 42.6 43.8 32 43.8C21.4 43.8 15.4 38.6 15.4 29.8C15.4 21.2 14.4 12.8 16.2 11.6Z',
    rim: 'M18 13.4C21.2 15.4 25.4 17.6 32 17.6C38.6 17.6 42.8 15.4 46 13.4',
    body: 'M16.2 32.6H47.8C47.6 45.2 42.6 53.8 32 53.8C21.4 53.8 16.4 45.2 16.2 32.6Z',
    feet: COMPACT_FEET,
    shadowRx: 13.8, top: 16.4, eyes: 29.8, eyeSpread: 6.2, cheekY: 33.7, ear: 13.8, earY: 20.6,
  },

  // 6. Nube: silueta esponjosa de cinco lóbulos bien dibujados.
  clover: {
    path: 'M21.4 19.8C22.8 13.8 27 11.4 32 11.4C37 11.4 41.2 13.8 42.6 19.8C48.4 19.4 52.8 23.6 52.8 29C52.8 34.4 48.9 38.4 43.6 39C41 42.8 36.9 44.6 32 44.6C27.1 44.6 23 42.8 20.4 39C15.1 38.4 11.2 34.4 11.2 29C11.2 23.6 15.6 19.4 21.4 19.8Z',
    head: 'M21.4 19.8C22.8 13.8 27 11.4 32 11.4C37 11.4 41.2 13.8 42.6 19.8C48.4 19.4 52.8 23.6 52.8 29C52.8 34.4 48.9 38.4 43.6 39C41 42.8 36.9 44.6 32 44.6C27.1 44.6 23 42.8 20.4 39C15.1 38.4 11.2 34.4 11.2 29C11.2 23.6 15.6 19.4 21.4 19.8Z',
    rim: 'M24.8 15.4C26.7 13.7 29.2 12.9 32 12.9C34.8 12.9 37.3 13.7 39.2 15.4',
    body: 'M18.8 36H45.2C45.6 46.6 41.1 53.6 32 53.6C22.9 53.6 18.4 46.6 18.8 36Z',
    feet: COMPACT_FEET,
    shadowRx: 14.2, top: 11.4, eyes: 29.6, eyeSpread: 5.9, cheekY: 33.4, ear: 13.6, earY: 18.4,
  },

  // 7. Capucha / cono suave: triángulo blando de perfil piramidal inconfundible.
  triangle: {
    path: 'M28.4 12.4C30 9.6 34 9.6 35.6 12.4L49.4 37C51 40 48.8 43.4 45.2 43.4H18.8C15.2 43.4 13 40 14.6 37Z',
    head: 'M28.4 12.4C30 9.6 34 9.6 35.6 12.4L49.4 37C51 40 48.8 43.4 45.2 43.4H18.8C15.2 43.4 13 40 14.6 37Z',
    rim: 'M26.6 18.8L30.2 12.6C31 11.4 33 11.4 33.8 12.6L37.4 18.8',
    body: 'M16.8 38.2H47.2L48.6 45C49.4 50 45.6 53.8 39.8 53.8H24.2C18.4 53.8 14.6 50 15.4 45Z',
    feet: WIDE_FEET,
    shadowRx: 15.4, top: 10.3, eyes: 33.4, eyeSpread: 5.6, cheekY: 37.1, ear: 10.6, earY: 19.8,
  },

  // 8. Capa / fantasmita: domo fluido con faldón de tres ondas muy nítidas.
  wave: {
    path: 'M32 12.2C42.2 12.2 48.2 19.2 48.2 29.4V38.2H15.8V29.4C15.8 19.2 21.8 12.2 32 12.2Z',
    head: 'M32 12.2C42.2 12.2 48.2 19.2 48.2 29.4V38.2H15.8V29.4C15.8 19.2 21.8 12.2 32 12.2Z',
    rim: 'M20.6 19.4C23.5 15.6 27.4 13.7 32 13.7C36.6 13.7 40.5 15.6 43.4 19.4',
    body: 'M15.8 33.2H48.2V49.2C48.2 52.4 44.6 54 41.8 51.6C39.6 49.7 37.2 49.7 35 51.8C33.2 53.5 30.8 53.5 29 51.8C26.8 49.7 24.4 49.7 22.2 51.6C19.4 54 15.8 52.4 15.8 49.2Z',
    feet: NARROW_FEET,
    shadowRx: 13.6, top: 12.2, eyes: 28.6, eyeSpread: 5.9, cheekY: 32.5, ear: 13, earY: 17.6,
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
