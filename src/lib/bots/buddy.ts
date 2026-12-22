/**
 * Mascotas modulares de los bots: 8 siluetas propias en lienzo 64 × 64
 * (capas `shadow`, `feet`, `body`, `head`, `eyes`, `detail`), 10 colores vivos
 * con paradas hue-shifted (`light`, `base`, `shadow`, `deep`, `rim`, sin lima)
 * y 6 detalles opcionales = 480 combinaciones.
 *
 * Los IDs de `BUDDY_SHAPES`, `BUDDY_COLORS` y `BUDDY_DETAILS` se mantienen
 * estables por compatibilidad total con SQLite y `src-tauri/src/bots/commands.rs`:
 * NO se renombran aunque el dibujo haya cambiado. Lo que pinta cada ID guardado
 * (y su etiqueta en `BuddyPicker`) es:
 *
 *   Forma      Dibujo      |  Detalle    Dibujo
 *   circle     Capucha     |  none       Sin detalle
 *   capsule    Osito       |  antenna    Antena de metal con bolita de cristal
 *   arch       Gatito      |  ears       Orejitas (Osito, Gatito y Duende realzan las suyas)
 *   pebble     Mochi       |  tuft       Brote de dos hojas, no un mechón
 *   egg        Búho        |  freckles   Halo dorado, no pecas
 *   clover     Trébol      |  cheeks     Bufanda, no mofletes
 *   triangle   Duende      |
 *   wave       Espíritu    |
 */
export const BUDDY_SHAPES = ['circle', 'capsule', 'arch', 'pebble', 'egg', 'clover', 'triangle', 'wave'] as const;
export const BUDDY_DETAILS = ['none', 'antenna', 'ears', 'tuft', 'freckles', 'cheeks'] as const;

/** La lima no está: queda reservada como acento principal de Duovra. */
export const BUDDY_COLORS = {
  bone: '#E6D3B3',    // Crema
  slate: '#4A6696',   // Pizarra
  pink: '#EB5B8A',    // Rosa
  coral: '#EB5738',   // Coral
  mustard: '#EB9E1C', // Ámbar
  olive: '#2EA86F',   // Salvia
  jade: '#1AA3AB',    // Menta
  lagoon: '#2682EB',  // Cielo
  indigo: '#595CEB',  // Índigo
  plum: '#964CEB',    // Violeta
} as const;

export type BuddyShape = (typeof BUDDY_SHAPES)[number];
export type BuddyDetail = (typeof BUDDY_DETAILS)[number];
export type BuddyColor = keyof typeof BUDDY_COLORS;
export interface Avatar { v?: 1; shape: BuddyShape; color: BuddyColor; detail: BuddyDetail }

/** Paleta viva con desplazamiento de tono (hue-shifting), sin velos blancos. */
export interface BuddyTone {
  light: string;
  base: string;
  shadow: string;
  deep: string;
  rim: string;
}

export const BUDDY_TONES: Record<BuddyColor, BuddyTone> = {
  bone: {
    light: '#F6EBD8', base: '#E6D3B3', shadow: '#C2A67E', deep: '#7A6244', rim: '#F6EBD8',
  },
  slate: {
    light: '#6E89B8', base: '#4A6696', shadow: '#2E436E', deep: '#1A2847', rim: '#6E89B8',
  },
  pink: {
    light: '#FF8FB1', base: '#EB5B8A', shadow: '#B53162', deep: '#6E163B', rim: '#FF8FB1',
  },
  coral: {
    light: '#FF8566', base: '#EB5738', shadow: '#B52F1B', deep: '#6E160B', rim: '#FF8566',
  },
  mustard: {
    light: '#FFCA47', base: '#EB9E1C', shadow: '#B36B08', deep: '#6B3B00', rim: '#FFCA47',
  },
  olive: {
    light: '#5FD49A', base: '#2EA86F', shadow: '#1A754E', deep: '#0C4530', rim: '#5FD49A',
  },
  jade: {
    light: '#47D4D4', base: '#1AA3AB', shadow: '#0D6E7A', deep: '#063E4A', rim: '#47D4D4',
  },
  lagoon: {
    light: '#5EB5FF', base: '#2682EB', shadow: '#1454B3', deep: '#0A2E6E', rim: '#5EB5FF',
  },
  indigo: {
    light: '#8A8EFF', base: '#595CEB', shadow: '#3635B3', deep: '#1D1B6E', rim: '#8A8EFF',
  },
  plum: {
    light: '#C482FF', base: '#964CEB', shadow: '#6627B3', deep: '#39106E', rim: '#C482FF',
  },
};

export const buddyTone = (color: BuddyColor): BuddyTone => BUDDY_TONES[color] ?? BUDDY_TONES.olive;

/** Lana de la bufanda (`detail === 'cheeks'`): ámbar sobre bots fríos y azul noche sobre los cálidos o claros. */
export interface BuddyScarfPalette { top: string; bottom: string; fold: string; stripe: string; light: string }
const AMBER_WOOL: BuddyScarfPalette = { top: '#FFCB78', bottom: '#D98A2B', fold: '#8A4B0C', stripe: '#FFF1D6', light: '#FFE9BF' };
const NIGHT_WOOL: BuddyScarfPalette = { top: '#6478A8', bottom: '#33426B', fold: '#161E38', stripe: '#F3E7D2', light: '#A9B9E0' };
const WARM: readonly BuddyColor[] = ['bone', 'pink', 'coral', 'mustard'];
export const buddyScarfPalette = (color: BuddyColor): BuddyScarfPalette => (WARM.includes(color) ? NIGHT_WOOL : AMBER_WOOL);

/** Punto de apoyo de un accesorio: posición, giro y escala propios de cada silueta. */
export interface BuddyAnchor { x: number; y: number; rot?: number; k?: number }

export interface BuddyGeometry {
  /** Silueta de la cabeza (en Mochi, el rizo; en Búho y Espíritu, su rostro: son de una sola pieza). */
  head: string;
  /** Silueta del torso, o de todo el personaje si es de una sola pieza. */
  body: string;
  /** Reflejo corto sobre la coronilla, a la izquierda. */
  rim: string;
  /** Altura de la coronilla. */
  topY: number;
  faceCy: number;
  /** Separación de cada ojo respecto a x = 32. */
  eyeSpread: number;
  /** Baja la boca cuando hay hocico o pico. */
  mouthDy?: number;
  /** Donde nacen la antena y el brote. */
  crown: BuddyAnchor;
  halo: BuddyAnchor;
  /** Orejitas de peluche (la derecha es simétrica). Osito, Gatito y Duende realzan las suyas. */
  ears?: BuddyAnchor;
  /** Cuello: altura, y semiancho hasta el borde de la silueta. */
  scarf: { y: number; half: number };
  /** Hombro izquierdo (el derecho es simétrico). */
  shoulder: { x: number; y: number };
  /** Separación de cada pie respecto a x = 32; Espíritu flota y no tiene. */
  feet?: number;
  belly?: { cy: number; rx: number; ry: number };
}

const SHAPE: Record<BuddyShape, BuddyGeometry> = {
  // 1. Capucha — sudadera con capucha de pico blando, cordones y bolsillo.
  circle: {
    head: 'M14.4 28.6 C14 18.2 20.8 11.4 30.2 11 C33.8 10.8 36.2 9 39 9 C41 9 41.4 10.8 40.9 12.6 C46.2 15.6 49.8 21.2 49.6 28.6 C49.4 36.6 42.6 41.2 32 41.2 C21.4 41.2 14.6 36.6 14.4 28.6 Z',
    body: 'M22.6 36.6 C20 42 18.6 47.6 19.2 51.4 C19.8 54.4 25 55.4 32 55.4 C39 55.4 44.2 54.4 44.8 51.4 C45.4 47.6 44 42 41.4 36.6 Z',
    rim: 'M18.4 22.6 C20 18.2 23.2 15.2 27.6 14',
    topY: 11, faceCy: 28.4, eyeSpread: 5.9,
    crown: { x: 30.6, y: 11.4, rot: -4 }, halo: { x: 31.4, y: 7.6, rot: -8 }, ears: { x: 17.6, y: 15.8, rot: -34 },
    scarf: { y: 40.2, half: 11.2 }, shoulder: { x: 21.8, y: 41.6 }, feet: 5.6,
  },

  // 2. Osito — cabeza ancha, orejas redondas, hocico y tripa.
  capsule: {
    head: 'M13.4 27.4 C13.4 17.8 21.2 12 32 12 C42.8 12 50.6 17.8 50.6 27.4 C50.6 36.4 43 41 32 41 C21 41 13.4 36.4 13.4 27.4 Z',
    body: 'M22.4 37 C18.8 41.6 17.2 47.4 18.4 51 C19.6 54.6 25 55.6 32 55.6 C39 55.6 44.4 54.6 45.6 51 C46.8 47.4 45.2 41.6 41.6 37 Z',
    rim: 'M17.4 22.4 C19.2 18.4 22.8 15.8 27.2 14.8',
    topY: 12, faceCy: 26.8, eyeSpread: 6.6, mouthDy: 2.9,
    crown: { x: 32, y: 12.4 }, halo: { x: 32, y: 8.2, rot: -7 },
    scarf: { y: 40, half: 11.8 }, shoulder: { x: 21, y: 41.6 }, feet: 6.2,
    belly: { cy: 48.2, rx: 7.8, ry: 5.8 },
  },

  // 3. Gatito — orejas en punta, mofletes con pelo, cola enroscada y torso esbelto.
  arch: {
    head: 'M32 13.2 C41.6 13.2 48.6 18.4 49.4 26 C49.7 28 50.8 29.6 52.4 30.6 C51.2 31.7 50 32 48.8 32 C49 33.3 49.6 34.3 50.6 35 C48.4 36 46.4 36 44.8 35.6 C41.8 39.2 37.4 41 32 41 C26.6 41 22.2 39.2 19.2 35.6 C17.6 36 15.6 36 13.4 35 C14.4 34.3 15 33.3 15.2 32 C14 32 12.8 31.7 11.6 30.6 C13.2 29.6 14.3 28 14.6 26 C15.4 18.4 22.4 13.2 32 13.2 Z',
    body: 'M24.6 37 C21.8 42.4 20.2 48.4 21 52 C21.8 54.8 26 55.6 32 55.6 C38 55.6 42.2 54.8 43 52 C43.8 48.4 42.2 42.4 39.4 37 Z',
    rim: 'M19.2 22.4 C21 19 24.2 16.8 28 16',
    topY: 13.2, faceCy: 28, eyeSpread: 6.3, mouthDy: 1.7,
    crown: { x: 32, y: 13.6 }, halo: { x: 32, y: 8.6, rot: -8 },
    scarf: { y: 40.2, half: 10 }, shoulder: { x: 23.4, y: 42 }, feet: 4.8,
    belly: { cy: 47.4, rx: 4.9, ry: 5.2 },
  },

  // 4. Mochi — una sola masa ancha y blanda, asentada, con un rizo en la coronilla.
  pebble: {
    head: 'M26.8 17 C26.8 11.4 30.2 6.6 35.2 6.8 C39.2 7 40.2 11 37.2 12 C35.6 12.5 36.2 14.8 38.2 17 Z',
    body: 'M32 14.4 C40.2 14.4 46 20 49 28.4 C51.8 36 53.4 42.6 51.8 47.8 C50.2 53.4 43 55.8 32 55.8 C21 55.8 13.8 53.4 12.2 47.8 C10.6 42.6 12.2 36 15 28.4 C18 20 23.8 14.4 32 14.4 Z',
    rim: 'M18.6 26.8 C20.2 22.6 22.6 19.6 26 18',
    topY: 14.4, faceCy: 29.8, eyeSpread: 6.4,
    crown: { x: 32, y: 14.8 }, halo: { x: 32.4, y: 9.6, rot: -9 }, ears: { x: 20.6, y: 18.2, rot: -36 },
    scarf: { y: 39.4, half: 18.6 }, shoulder: { x: 16.4, y: 38.6 }, feet: 8.4,
    belly: { cy: 48.6, rx: 10.4, ry: 5 },
  },

  // 5. Búho — ovoide de una pieza: penachos, disco facial en corazón, pico, alas y pecho de plumas.
  egg: {
    head: 'M32 22.6 C29.8 18.6 24.6 17.4 20.9 20.2 C16.4 23.8 17.4 31.6 22.2 34.8 C25.2 36.8 29.2 36.6 32 38.4 C34.8 36.6 38.8 36.8 41.8 34.8 C46.6 31.6 47.6 23.8 43.1 20.2 C39.4 17.4 34.2 18.6 32 22.6 Z',
    body: 'M32 12.6 C43.6 12.6 49.6 20.4 49.6 32.4 C49.6 46 43 55.4 32 55.4 C21 55.4 14.4 46 14.4 32.4 C14.4 20.4 20.4 12.6 32 12.6 Z',
    rim: 'M20.6 18.6 C22.6 16.4 25.2 15.2 28.2 14.8',
    topY: 12.6, faceCy: 27.2, eyeSpread: 6.7, mouthDy: 3.4,
    crown: { x: 32, y: 13 }, halo: { x: 32, y: 8.4, rot: -8 }, ears: { x: 19, y: 15.6, rot: -34 },
    scarf: { y: 38.8, half: 16.6 }, shoulder: { x: 16.8, y: 36 }, feet: 5.8,
    belly: { cy: 47.4, rx: 9.4, ry: 6 },
  },

  // 6. Trébol — cabeza de tres hojas en corazón y cuello de hoja.
  clover: {
    head: 'M32 12 C34.2 8.4 42.4 9.2 41.6 17.4 C49.2 14.6 54.4 21.2 50.6 26.4 C53.6 31.4 48.8 36.2 43.6 35.6 C41 39.4 37 41.2 32 41.2 C27 41.2 23 39.4 20.4 35.6 C15.2 36.2 10.4 31.4 13.4 26.4 C9.6 21.2 14.8 14.6 22.4 17.4 C21.6 9.2 29.8 8.4 32 12 Z',
    body: 'M23 36.6 C20.2 42 19 47.8 19.6 51.4 C20.2 54.6 25.2 55.6 32 55.6 C38.8 55.6 43.8 54.6 44.4 51.4 C45 47.8 43.8 42 41 36.6 Z',
    rim: 'M24.8 15.8 C24.9 13.8 26.2 12.6 28 12.4',
    topY: 10, faceCy: 28.2, eyeSpread: 5.8,
    crown: { x: 32, y: 12, k: .9 }, halo: { x: 32, y: 6.8, rot: -8, k: .94 }, ears: { x: 21, y: 13.8, rot: -30, k: .92 },
    scarf: { y: 40.2, half: 11 }, shoulder: { x: 22, y: 41.6 }, feet: 5.6,
    belly: { cy: 48.4, rx: 7, ry: 5.4 },
  },

  // 7. Duende — gorro caído con borla y vuelta de lana, orejas en punta y túnica con cinturón.
  triangle: {
    head: 'M15.4 27.6 C15.8 19.4 21.8 12.2 29.8 10.8 C35.8 9.8 42.4 11 45.6 15.4 C46.6 17 45.4 18 43.6 17.6 C46.6 20.4 48.4 23.8 48.6 27.6 C48.6 36.4 42.4 41.2 32 41.2 C21.6 41.2 15.4 36.4 15.4 27.6 Z',
    body: 'M23 36.8 C20.4 42 18.4 47.6 17.6 52 C20.2 54.8 25.6 55.6 32 55.6 C38.4 55.6 43.8 54.8 46.4 52 C45.6 47.6 43.6 42 41 36.8 Z',
    rim: 'M19.6 21.4 C21.4 17.4 24.6 14.6 28.8 13.6',
    topY: 10.8, faceCy: 31.4, eyeSpread: 5.6,
    crown: { x: 29.6, y: 11.2, rot: -8, k: .92 }, halo: { x: 30.6, y: 7.6, rot: -6 },
    scarf: { y: 40.2, half: 11 }, shoulder: { x: 21.8, y: 41.8 }, feet: 5.8,
  },

  // 8. Espíritu — de una pieza, sin pies: flota y se deshace en tres ondas.
  wave: {
    head: 'M20 28 A12 9.6 0 1 0 44 28 A12 9.6 0 1 0 20 28 Z',
    body: 'M32 11.6 C42.6 11.6 48.8 18.8 48.8 29 C48.8 37 49.6 41.6 52.4 45.8 C54 48.4 51.6 50.6 48.8 49.6 C46.4 48.7 44.6 49.5 43.4 51.8 C41.6 55 37.8 55.2 35.7 52.7 C33.9 50.6 31.6 50.6 29.8 52.9 C27.4 56 23 55.6 21.6 52 C20.5 49.2 18.7 49 16.2 50.3 C13 51.8 10.4 49.2 12.2 46.2 C14.8 42 15.2 37 15.2 29 C15.2 18.8 21.4 11.6 32 11.6 Z',
    rim: 'M19.2 22.4 C20.8 18.4 23.6 15.8 27.4 14.6',
    topY: 11.6, faceCy: 27.6, eyeSpread: 6,
    crown: { x: 32, y: 12 }, halo: { x: 32, y: 7.8, rot: -9 }, ears: { x: 18.8, y: 15.6, rot: -34 },
    scarf: { y: 39, half: 16.4 }, shoulder: { x: 17.4, y: 38 },
    belly: { cy: 45.4, rx: 6.6, ry: 3.6 },
  },
};

/**
 * Encuadre por tamaño. Por debajo de 32 px desaparece la sombra y la cara crece; hasta 20 px, además,
 * se quitan adornos y boca (sería un tercer agujero bajo los ojos) y el recorte se ciñe a la silueta.
 */
export type BuddyLod = 'large' | 'small' | 'micro';
export const buddyLod = (size: number): BuddyLod => (size <= 20 ? 'micro' : size < 32 ? 'small' : 'large');

export const buddyShape = (shape: BuddyShape): BuddyGeometry => SHAPE[shape] ?? SHAPE.circle;

/** Mascota predeterminada del Líder al crear un equipo nuevo. */
export const DEFAULT_LEADER_AVATAR: Avatar = { v: 1, shape: 'egg', color: 'indigo', detail: 'antenna' };

/** Combinaciones atractivas y deterministas para salas creadas antes de persistir `appearance`. */
const LEADER_PRESETS: readonly Avatar[] = [
  { v: 1, shape: 'egg', color: 'indigo', detail: 'antenna' },
  { v: 1, shape: 'circle', color: 'lagoon', detail: 'cheeks' },
  { v: 1, shape: 'clover', color: 'plum', detail: 'tuft' },
  { v: 1, shape: 'wave', color: 'jade', detail: 'antenna' },
  { v: 1, shape: 'pebble', color: 'slate', detail: 'cheeks' },
  { v: 1, shape: 'egg', color: 'mustard', detail: 'tuft' },
];

export function isValidAvatar(value: unknown): value is Avatar {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<Avatar>;
  return (
    typeof candidate.shape === 'string'
    && (BUDDY_SHAPES as readonly string[]).includes(candidate.shape)
    && typeof candidate.color === 'string'
    && Object.hasOwn(BUDDY_COLORS, candidate.color)
    && typeof candidate.detail === 'string'
    && (BUDDY_DETAILS as readonly string[]).includes(candidate.detail)
  );
}

/** Aspecto por defecto determinista para el Líder de una sala sin `appearance` persistida. */
export function defaultLeaderAvatar(roomId?: string | null): Avatar {
  if (!roomId) return DEFAULT_LEADER_AVATAR;
  let hash = 2166136261;
  for (let i = 0; i < roomId.length; i++) {
    hash ^= roomId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return LEADER_PRESETS[(hash >>> 0) % LEADER_PRESETS.length];
}

/** Mascota efectiva del Líder de una sala: la persistida si es válida, o su aspecto determinista. */
export function leaderAvatar(room?: { id?: string; leaderAppearance?: Avatar | null } | null): Avatar {
  if (room?.leaderAppearance && isValidAvatar(room.leaderAppearance)) {
    return room.leaderAppearance;
  }
  return defaultLeaderAvatar(room?.id);
}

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
