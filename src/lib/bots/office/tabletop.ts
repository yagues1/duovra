/**
 * Lo que hay encima de una mesa de sala: los portátiles de cada puesto y los adornos. Los adornos solo ocupan los huecos
 * entre puesto y puesto, así que ningún portátil se abre encima de un papel o de una taza, se siente quien se siente.
 */
import type { Facing } from './facing';
import type { Box } from './iso';

/** Ancho de un puesto y margen hasta el primero, a lo largo de la mesa. */
export const SEAT = 1.42;
export const SEAT_FROM = 0.1;
/** Portátil: ancho, fondo, alto con la tapa abierta y distancia al canto de la mesa. */
export const LAPTOP = { across: 0.42, deep: 0.34, high: 0.3, edge: 0.06 };
/** Aire que se deja alrededor de un portátil. */
export const CLEAR = 0.06;

/** Portátil de quien mira a `look` desde el canto de una mesa de `w` × `d`; `at` es su sitio a lo largo de ese canto. */
export function laptopAt(w: number, d: number, look: Facing, at: number): Pick<Box, 'x' | 'y' | 'w' | 'd'> {
  const { across, deep, edge } = LAPTOP;
  switch (look) {
    case 'sw': return { x: at - across / 2, y: edge, w: across, d: deep };
    case 'ne': return { x: at - across / 2, y: d - edge - deep, w: across, d: deep };
    case 'se': return { x: edge, y: at - across / 2, w: deep, d: across };
    default: return { x: w - edge - deep, y: at - across / 2, w: deep, d: across };
  }
}

export type DecorKind = 'paper' | 'pad' | 'notes' | 'sheet' | 'books' | 'pot' | 'mug';
/** Un adorno y lo que ocupa sobre la mesa. */
export interface Decor extends Pick<Box, 'x' | 'y' | 'w' | 'd' | 'h'> { kind: DecorKind }

const SIZE: Record<DecorKind, [w: number, d: number, h: number]> = {
  paper: [0.42, 0.3, 0], pad: [0.42, 0.3, 0], notes: [0.41, 0.51, 0], sheet: [0.42, 0.36, 0],
  books: [0.37, 0.24, 0.17], pot: [0.14, 0.14, 0.32], mug: [0.11, 0.11, 0.12],
};
/** Cada adorno, por el centro: `[qué, a lo largo desde el centro del hueco, a lo ancho desde el centro de la mesa]`. */
type Set = [kind: DecorKind, dx: number, dy: number][];
const SETS: Record<'briefing' | 'strategy' | 'atelier', { alone: Set; spread: Set[] }> = {
  briefing: {
    alone: [['paper', -0.14, 0], ['mug', 0.3, -0.06]],
    spread: [[['paper', 0, 0]], [['pad', -0.12, 0], ['mug', 0.3, -0.06]], [['paper', 0, 0]]],
  },
  strategy: {
    alone: [['notes', -0.21, 0], ['sheet', 0.23, -0.04], ['mug', 0.26, 0.28]],
    spread: [[['notes', 0, 0]], [['mug', 0, 0]], [['sheet', -0.1, 0], ['mug', 0.3, 0.06]]],
  },
  atelier: {
    alone: [['sheet', -0.21, 0], ['books', 0.24, -0.06], ['pot', 0.2, 0.2]],
    spread: [[['books', 0, 0]], [['sheet', 0, 0]], [['pot', 0, 0]]],
  },
};

/** Adornos de una mesa con `back` puestos en su lado largo: en el primer hueco, el del medio y el último. */
export function tableDecor(kind: keyof typeof SETS, d: number, back: number): Decor[] {
  const gaps = Array.from({ length: back - 1 }, (_, i) => SEAT_FROM + SEAT * (i + 1)), { alone, spread } = SETS[kind];
  const place = (set: Set, gap: number) => set.map(([what, dx, dy]): Decor => { const [w, deep, h] = SIZE[what]; return { kind: what, x: gap + dx - w / 2, y: d / 2 + dy - deep / 2, w, d: deep, h }; });
  if (gaps.length < 2) return gaps.flatMap((gap) => place(alone, gap));
  if (gaps.length === 2) return [...place(spread[0], gaps[0]), ...place(spread[2], gaps[1])];
  return [0, Math.floor(gaps.length / 2), gaps.length - 1].flatMap((g, i) => place(spread[i], gaps[g]));
}
/** Puestos del lado largo de una mesa de ese ancho. */
export const seatsAlong = (w: number): number => Math.round((w - 0.7) / SEAT);
