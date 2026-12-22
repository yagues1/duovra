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
 *   capsule    Osito       |  antenna    Antena con bolita
 *   arch       Gatito      |  ears       Orejitas (en Osito y Gatito realza las suyas)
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

/** Calibración limpia y satinada: colores vivos, trazos uniformes y cero oclusiones sucias. */
export const BUDDY_SHADING = {
  gradMidStop: '56%',
  rimOpacity: '0.46',
  faceRimOpacity: '0.26',
  outlineOpacity: '0.32',
  strokeWidth: '0.85',
} as const;

export const buddyTone = (color: BuddyColor): BuddyTone => BUDDY_TONES[color] ?? BUDDY_TONES.olive;

/** Paleta textil de la bufanda (`detail === 'cheeks'`): crema cálido con acento del bot, o pizarra suave sobre `bone`. */
export interface BuddyScarfPalette {
  top: string;
  bottom: string;
  tailTop: string;
  tailBottom: string;
  accent: string;
  stroke: string;
  strokeOpacity: string;
  highlight: string;
  highlightOpacity: string;
}

export function buddyScarfPalette(color: BuddyColor): BuddyScarfPalette {
  if (color === 'bone') {
    return {
      top: '#4E5869',
      bottom: '#373F4D',
      tailTop: '#455166',
      tailBottom: '#2B3442',
      accent: '#F0E4D0',
      stroke: '#1B222E',
      strokeOpacity: '0.38',
      highlight: '#CBD6E8',
      highlightOpacity: '0.30',
    };
  }
  const tone = buddyTone(color);
  return {
    top: '#F4EFE6',
    bottom: '#DDD5C8',
    tailTop: '#EBE4D8',
    tailBottom: '#D3C9BA',
    accent: tone.base,
    stroke: tone.deep,
    strokeOpacity: '0.32',
    highlight: '#FFFFFF',
    highlightOpacity: '0.62',
  };
}

export interface BuddyFootSpec {
  side: 'left' | 'right';
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
  aoCx: number;
  aoCy: number;
}

export const BUDDY_FEET: readonly [BuddyFootSpec, BuddyFootSpec] = [
  { side: 'left', x: 23.0, y: 51.0, width: 6.4, height: 6.4, rx: 3.2, aoCx: 26.2, aoCy: 52.3 },
  { side: 'right', x: 34.6, y: 51.0, width: 6.4, height: 6.4, rx: 3.2, aoCx: 37.8, aoCy: 52.3 },
];

export interface BuddyGeometry {
  /** Silueta principal de cabeza / rostro de la forma. */
  head: string;
  /** Silueta principal del cuerpo / capa. */
  body: string;
  /** Trazo de luz de contorno superior (rim). */
  rim: string;
  /** Anclaje superior central Y para antena, brote y halo. */
  topY: number;
  /** Altura Y del centro de los ojos. */
  faceCy: number;
  /** Separación horizontal de cada ojo respecto a x=32. */
  eyeSpread: number;
  /** Anclaje limpio de las orejitas detrás de la silueta (distancia horizontal desde x=32 y centro Y). */
  earOffsetX: number;
  earY: number;
  /** Altura Y del cuello donde abraza la bufanda sin tapar la barbilla. */
  scarfY: number;
  /** Media anchura de la bufanda: llega justo al borde de la silueta a esa altura. */
  scarfHalf: number;
  /** Barriga clara (centro Y y radios). El Gatito no la lleva: enseña las patitas. */
  belly?: { cy: number; rx: number; ry: number };
}

const SHAPE: Record<BuddyShape, BuddyGeometry> = {
  // 1. Capucha — capucha redondeada, cuello limpio y barriga crema.
  circle: {
    head: 'M15.8 27.6 C15.8 16.2 22.8 11.2 32 11.2 C41.2 11.2 48.2 16.2 48.2 27.6 C48.2 35.8 42.2 39.4 32 39.4 C21.8 39.4 15.8 35.8 15.8 27.6 Z',
    body: 'M20.0 34.8 C18.0 41.5 19.2 53.5 32 53.8 C44.8 53.5 46.0 41.5 44.0 34.8 Z',
    rim: 'M20.4 15.6 C23.8 12.7 27.7 11.9 32 11.9 C36.3 11.9 40.2 12.7 43.6 15.6',
    topY: 11.4,
    faceCy: 27.4,
    eyeSpread: 5.8,
    earOffsetX: 12.2,
    earY: 15.2,
    scarfY: 36.6,
    scarfHalf: 12.9,
    belly: { cy: 45.2, rx: 7.8, ry: 6.0 },
  },

  // 2. Osito — figura rechoncha de vinilo con orejas redondas y barriga crema.
  capsule: {
    head: 'M20.4 27.8 C20.4 22.8 24.4 18.8 29.4 18.8 H34.6 C39.6 18.8 43.6 22.8 43.6 27.8 C43.6 32.8 39.6 36.8 34.6 36.8 H29.4 C24.4 36.8 20.4 32.8 20.4 27.8 Z',
    body: 'M18.2 27.5 C18.2 17.2 23.6 14.0 32 14.0 C40.4 14.0 45.8 17.2 45.8 27.5 C46.8 38.5 46.6 53.5 32 53.8 C17.4 53.5 17.2 38.5 18.2 27.5 Z',
    rim: 'M22.2 16.5 C25.0 14.9 28.3 14.6 32 14.6 C35.7 14.6 39.0 14.9 41.8 16.5',
    topY: 14.0,
    faceCy: 27.8,
    eyeSpread: 5.8,
    earOffsetX: 11.8,
    earY: 16.2,
    scarfY: 35.6,
    scarfHalf: 14.4,
    belly: { cy: 44.2, rx: 8.4, ry: 6.4 },
  },

  // 3. Gatito — capucha con orejas redondeadas suaves y patitas recogidas.
  arch: {
    head: 'M18.6 23.0 C18.2 18.6 19.0 14.0 21.0 13.0 C22.6 12.2 25.0 13.8 27.6 16.2 C24.0 17.2 20.6 19.6 18.6 23.0 Z',
    body: 'M18.0 29.0 C18.0 18.4 23.8 15.0 32 15.0 C40.2 15.0 46.0 18.4 46.0 29.0 C47.2 39.2 46.6 53.5 32 53.8 C17.4 53.5 16.8 39.2 18.0 29.0 Z',
    rim: 'M25.4 16.1 C27.4 15.4 29.7 15.3 32 15.3 C34.3 15.3 36.6 15.4 38.6 16.1',
    topY: 15.0,
    faceCy: 28.4,
    eyeSpread: 5.8,
    earOffsetX: 12.6,
    earY: 18.0,
    scarfY: 36.0,
    scarfHalf: 14.4,
  },

  // 4. Mochi — silueta pera blanda con copete suave en la corona.
  pebble: {
    head: 'M26.6 16.8 C27.0 11.6 29.8 7.2 34.6 6.8 C38.2 6.5 39.4 9.8 37.0 11.2 C35.8 11.9 36.4 14.2 38.0 16.8 Z',
    body: 'M32 14.2 C22.5 14.2 17.5 22.8 16.8 34.5 C16.0 46.8 21.8 53.8 32 53.8 C42.2 53.8 48.0 46.8 47.2 34.5 C46.5 22.8 41.5 14.2 32 14.2 Z',
    rim: 'M23.2 18.0 C25.8 15.7 28.8 14.9 32 14.9 C35.2 14.9 38.2 15.7 40.8 18.0',
    topY: 13.6,
    faceCy: 28.8,
    eyeSpread: 5.8,
    earOffsetX: 11.0,
    earY: 17.4,
    scarfY: 36.2,
    scarfHalf: 15.2,
    belly: { cy: 45.4, rx: 8.6, ry: 6.2 },
  },

  // 5. Búho — compañero ovalado con alitas recogidas y plumas en la barriga.
  egg: {
    head: 'M21.0 26.8 C21.0 21.6 25.6 19.3 32 21.0 C38.4 19.3 43.0 21.6 43.0 26.8 C43.0 32.4 38.4 35.4 32 35.4 C25.6 35.4 21.0 32.4 21.0 26.8 Z',
    body: 'M32 13.4 C21.2 13.4 16.8 21.8 16.8 34.2 C16.8 46.5 22.2 53.8 32 53.8 C41.8 53.8 47.2 46.5 47.2 34.2 C47.2 21.8 42.8 13.4 32 13.4 Z',
    rim: 'M22.4 17.2 C25.3 14.9 28.5 14.1 32 14.1 C35.5 14.1 38.7 14.9 41.6 17.2',
    topY: 13.4,
    faceCy: 27.2,
    eyeSpread: 5.8,
    earOffsetX: 11.4,
    earY: 16.2,
    scarfY: 34.8,
    scarfHalf: 15.2,
    belly: { cy: 43.8, rx: 8.8, ry: 6.6 },
  },

  // 6. Trébol — capucha esponjosa de tres lóbulos armoniosos.
  clover: {
    head: 'M32 11.8 C37.2 11.8 40.4 14.8 40.8 18.2 C45.4 18.6 48.6 22.4 48.2 27.2 C47.8 32.6 43.6 37.2 37.8 38.0 C35.8 38.4 34.0 38.6 32 38.6 C30.0 38.6 28.2 38.4 26.2 38.0 C20.4 37.2 16.2 32.6 15.8 27.2 C15.4 22.4 18.6 18.6 23.2 18.2 C23.6 14.8 26.8 11.8 32 11.8 Z',
    body: 'M19.4 34.2 C18.0 42.5 20.0 53.6 32 53.8 C44.0 53.6 46.0 42.5 44.6 34.2 Z',
    rim: 'M25.8 14.8 C27.5 13.1 29.6 12.5 32 12.5 C34.4 12.5 36.5 13.1 38.2 14.8',
    topY: 11.8,
    faceCy: 27.8,
    eyeSpread: 5.8,
    earOffsetX: 11.4,
    earY: 16.4,
    scarfY: 36.2,
    scarfHalf: 13.2,
    belly: { cy: 45.6, rx: 7.8, ry: 5.9 },
  },

  // 7. Duende — gorro compacto y continuo sin vértices bruscos.
  triangle: {
    head: 'M16.2 29.4 C16.6 21.6 22.8 12.2 32.0 11.6 C37.8 11.2 41.8 14.8 44.6 19.4 C46.8 23.0 47.8 26.2 47.8 29.4 C47.8 33.2 43.0 35.0 32 35.0 C21.0 35.0 16.2 33.2 16.2 29.4 Z',
    body: 'M19.8 30.8 C18.6 40.0 19.6 53.6 32 53.8 C44.4 53.6 45.4 40.0 44.2 30.8 Z',
    rim: 'M23.6 16.8 C26.4 13.7 29.4 12.5 32.2 12.4 C35.0 12.3 37.3 13.4 39.4 15.6',
    topY: 11.6,
    faceCy: 30.6,
    eyeSpread: 5.8,
    earOffsetX: 11.2,
    earY: 18.8,
    scarfY: 37.6,
    scarfHalf: 13.0,
    belly: { cy: 45.2, rx: 7.6, ry: 5.8 },
  },

  // 8. Espíritu — capa fluida con bajo festoneado suave y patitas visibles.
  wave: {
    head: 'M21.2 27.0 A10.8 8.7 0 1 0 42.8 27.0 A10.8 8.7 0 1 0 21.2 27.0 Z',
    body: 'M16.8 28.0 C16.8 16.8 23.0 12.2 32 12.2 C41.0 12.2 47.2 16.8 47.2 28.0 L48.4 47.4 C48.6 50.6 45.4 52.6 42.6 51.0 C40.2 49.6 38.2 49.8 36.2 51.6 C34.0 53.4 30.0 53.4 27.8 51.6 C25.8 49.8 23.8 49.6 21.4 51.0 C18.6 52.6 15.4 50.6 15.6 47.4 Z',
    rim: 'M21.2 16.2 C24.3 13.5 27.8 12.8 32 12.8 C36.2 12.8 39.7 13.5 42.8 16.2',
    topY: 12.2,
    faceCy: 27.0,
    eyeSpread: 5.8,
    earOffsetX: 11.6,
    earY: 16.0,
    scarfY: 35.4,
    scarfHalf: 15.4,
    belly: { cy: 43.4, rx: 8.2, ry: 5.8 },
  },
};

/**
 * Encuadre por tamaño. Por debajo de 32 px desaparece la sombra y la cara crece; hasta 20 px, además,
 * se quitan brillos y adornos y el recorte se ciñe a la silueta.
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
