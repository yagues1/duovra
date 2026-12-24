/**
 * Plano de la Oficina. Se genera a partir de cuántos bots y qué salas hay: no hay un mapa fijo.
 *
 *   ┌ salas de equipo, una por sala real (saltan de fila si son muchas) ┬ cafetería, si cabe ┐
 *   ├──────────────────────── pasillo ──────────────────────────────────┴────────────────────┤
 *   │ estudio: islas de escritorios, uno por bot │ paso │ cafetería, si no cupo arriba        │
 *   └────────────────────────────────────────────┴──────┴ sala de juegos ─────────────────────┘
 *
 * Cada estancia tiene su puerta y cada sitio trae el camino hasta el pasillo pasando por ella, para que un
 * bot vaya de una a otra sin cruzar muros ni muebles. Es una función pura: los mismos datos dan siempre el
 * mismo plano.
 */
import type { BuddyColor } from '../buddy';
import { isBack, type Facing } from './facing';
import { botBox, project, type Box, type Point, type Vec3 } from './iso';
import { LAPTOP, SEAT, SEAT_FROM, laptopAt } from './tabletop';

export type RoomKind = 'briefing' | 'strategy' | 'atelier';
export const ROOM_KINDS: readonly RoomKind[] = ['briefing', 'strategy', 'atelier'];
/** Toques de color de las salas: pigmentos apagados que conviven con el roble y el grafito. */
export const ROOM_ACCENTS = ['clay', 'sage', 'dusk', 'ochre', 'plum', 'teal'] as const;
export type RoomAccent = (typeof ROOM_ACCENTS)[number];

export type ItemKind =
  | 'desk' | 'chair' | 'backrest' | 'laptop' | 'table' | 'stool' | 'pouf' | 'sofa' | 'armchair' | 'coffee' | 'bar' | 'barback'
  | 'plant' | 'planter' | 'lamp' | 'pendant' | 'shelf' | 'screen' | 'board' | 'credenza'
  | 'arcade' | 'pingpong' | 'console' | 'boardgame' | 'gameshelf' | 'bench'
  | 'slats' | 'art' | 'clock' | 'menu'
  | 'glass' | 'rail' | 'wall' | 'door';

export interface Item extends Box {
  id: string;
  kind: ItemKind;
  /** Color de la sala a la que pertenece. */
  accent?: RoomAccent;
  /** Color del bot dueño del escritorio. */
  tone?: BuddyColor;
  /** Bot dueño del escritorio: su monitor se enciende con él. */
  botId?: string;
  roomId?: string;
  /** Juego al que pertenece: se anima mientras alguien juega. */
  station?: string;
  variant?: number;
  /** Hacia dónde mira: `y` hacia abajo a la izquierda (por defecto), `x` hacia abajo a la derecha. */
  face?: 'x' | 'y';
  /** Portátil: hacia dónde mira quien lo usa. */
  look?: Facing;
  /** Portátil: dónde se sienta, desde su propia esquina. */
  sit?: Vec3;
}

export interface Spot extends Point {
  z: number;
  /** Camino desde el sitio hasta el pasillo principal. */
  exit: Point[];
  /** Hacia dónde mira quien lo ocupa: siempre a lo que usa o a quien tiene enfrente. */
  face: Facing;
  /** Portátil que abre sobre la mesa al sentarse aquí. */
  laptop?: string;
  /** Centro del teclado que usa aquí: ahí caen sus manos al teclear. */
  keys?: Vec3;
  /** El nombre va sobre la cabeza: a sus pies está la mesa, con los portátiles de los demás. */
  tagUp?: boolean;
}

/**
 * Lo que ocupa alguien en ese sitio al ordenar los muebles. Si usa un portátil de espaldas a la cámara, también el tramo hasta
 * él: su cuerpo solo no llega a tocarlo, y sin esa relación otro mueble podía dejar el portátil por encima de sus brazos.
 */
export function bodyBoxes(spot: Spot): Box[] {
  const body = botBox(spot.x, spot.y, spot.z);
  if (!spot.laptop || !spot.keys || !isBack(spot.face)) return [body];
  const x = spot.keys[0] + LAPTOP.deep / 2, y = spot.keys[1] + LAPTOP.deep / 2, arms = { ...body, z: TABLE_H, h: 0.6 };
  return [body, spot.face === 'nw' ? { ...arms, x, w: body.x - x } : { ...arms, y, d: body.y - y }];
}

export type Activity = 'pingpong' | 'arcade' | 'console' | 'board' | 'coffee' | 'read' | 'chat';
export type CommonZone = 'games' | 'cafe';

/** Sitio de la Sala de Juegos o de la Cafetería. */
export interface RestSpot extends Spot {
  id: string;
  zone: CommonZone;
  activity: Activity;
  /** Juego o mueble que se comparte. */
  station: string;
  /** Hace falta otro en el mismo juego. */
  duo?: boolean;
}

export interface RoomPlan {
  id: string;
  kind: RoomKind;
  accent: RoomAccent;
  x: number;
  y: number;
  w: number;
  d: number;
  /** Un sitio por miembro, en el orden de la sala. */
  seats: Spot[];
  /** Cabecera de la mesa, para el Líder. */
  lead: Spot;
  /** Junto a la pantalla o la pizarra: lo ocupa quien lleva el turno. */
  focus: Spot;
}

export interface CommonPlan { zone: CommonZone; x: number; y: number; w: number; d: number }
export interface Rug { x: number; y: number; w: number; d: number; r: number; tone: RoomAccent | 'wool' | 'stone' | 'mat' }
export interface Glow { x: number; y: number; r: number; k: number }

export interface OfficePlan {
  w: number;
  d: number;
  wall: number;
  rooms: RoomPlan[];
  commons: CommonPlan[];
  desks: Record<string, Spot>;
  /** Sitios de descanso por orden de preferencia: alterna juegos y cafetería. Siempre hay al menos uno por bot. */
  rest: RestSpot[];
  items: Item[];
  rugs: Rug[];
  glows: Glow[];
  /** Ventanas de las dos paredes exteriores: inicio y largo a lo largo de la pared. */
  windows: { side: 'x' | 'y'; from: number; len: number }[];
}

export interface PlanBot { id: string; color: BuddyColor }
export interface PlanRoom { id: string; members: number; accent?: RoomAccent }

const WALL = 2.6;
const PASSAGE = 1.6;
/** Paso entre el estudio y las estancias de su derecha. */
const SPINE = 1.3;
const DESK_W = 2.35;
const DESK_D = 2.3;
const AISLE = 0.95;
/** Dónde se sienta cada uno, desde la esquina del fondo de su escritorio. */
export const DESK_SEAT: Point = { x: 0.72, y: 1.25 };
/** Centro del teclado de un escritorio, desde esa misma esquina. */
export const DESK_KEYS: Vec3 = [0.95, 0.66, 0.635];
/** Tablero de una mesa de sala. */
const TABLE_H = 0.58;
/** Lámparas de una sala: tan altas que, en pantalla, quedan por encima de los nombres de la fila del fondo. */
const LAMP_Z = 3.9;
/** Si la pantalla de una lámpara deja a la vista un tramo de la pared del fondo (de `a` a `b`, entre dos alturas). */
function clearOfLamp(lamp: Box, a: number, b: number, low: number, high: number): boolean {
  const at = project(lamp.x + lamp.w / 2, lamp.y + lamp.d / 2, lamp.z ?? 0), wide = 12 + lamp.w * 14;
  return project(b, 0).x < at.x - wide || project(a, 0).x > at.x + wide || project(b, 0, low).y < at.y - 26 || project(a, 0, high).y > at.y + wide * 0.44;
}
const PER_ROW = 6;
const LANE = 1.4;
/** Hueco de una puerta. */
const DOOR = 1.25;
const GLASS = 1.7;
/** Ancho de la Cafetería y de la Sala de Juegos cuando van una sobre otra. */
const COMMON_W = 6.7;
const CAFE_D = 5.2;
const CAFE_EXTRA = 2.7;
const GAMES_D = [3.4, 6.2, 8.7] as const;
/** Largo del paño macizo del fondo de la Sala de Juegos, tras las recreativas: después, el vidrio deja ver la Cafetería. */
const GAMES_WALL = 2.56;
/** Sitios de cada módulo. */
const CAFE_SEATS = 7;
const EXTRA_SEATS = 4;
const GAME_SEATS = [4, 8, 12] as const;

export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** El preferido según el identificador o, si ya está más repetido que otros, el siguiente libre. */
function spread<T>(options: readonly T[], wanted: number, used: readonly T[]): T {
  const count = (option: T) => used.filter((u) => u === option).length;
  const least = Math.min(...options.map(count));
  for (let i = 0; ; i++) {
    const option = options[(wanted + i) % options.length];
    if (count(option) === least) return option;
  }
}

/** Medidas de una sala según cuántos se sientan a su mesa: los del fondo, las dos cabeceras y, si no caben, filas delante. */
function roomSize(members: number) {
  const beyond = Math.max(0, members - 1);
  const back = Math.min(PER_ROW, Math.max(2, beyond));
  const front = Math.ceil(Math.max(0, beyond - PER_ROW) / PER_ROW);
  // Un hueco al final de la fila del fondo, para que quien ocupa la cabecera no tape al último.
  const table = back * SEAT + 0.7;
  return { back, front, table, w: table + 4, d: 4.9 + front * 1.05 };
}

/** Tabique con una puerta: los dos paños y el marco. `axis` es la dirección en la que corre. */
function doorway(id: string, axis: 'x' | 'y', at: number, from: number, to: number, door: number, kind: 'glass' | 'rail', extra: Partial<Item> = {}): Item[] {
  const h = kind === 'rail' ? 0.46 : GLASS;
  const run = (name: string, a: number, b: number, k: ItemKind, height: number): Item => axis === 'y'
    ? { ...extra, id: `${id}:${name}`, kind: k, face: 'y', x: a, y: at, w: b - a, d: 0.05, h: height }
    : { ...extra, id: `${id}:${name}`, kind: k, face: 'x', x: at, y: a, w: 0.05, d: b - a, h: height };
  const a = door - DOOR / 2, b = door + DOOR / 2;
  return [
    ...(a - from > 0.08 ? [run('a', from, a, kind, h)] : []),
    run('door', a, b, 'door', 1.85),
    ...(to - b > 0.08 ? [run('b', b, to, kind, h)] : []),
  ];
}

function layRoom(room: PlanRoom, x: number, y: number, w: number, kind: RoomKind, accent: RoomAccent, corridor: number, via: Point[], outer: boolean) {
  const { back, front, table, d } = roomSize(room.members);
  const items: Item[] = [];
  const id = (name: string) => `${room.id}:${name}`;
  const add = (kind_: ItemKind, name: string, box: Box, extra: Partial<Item> = {}) => items.push({ ...box, id: id(name), kind: kind_, accent, roomId: room.id, ...extra });
  // La mesa queda centrada, con aire hasta el cristal por los dos lados.
  const tx = x + (w - table) / 2 - 0.1, ty = y + 2.2, td = kind === 'strategy' ? 1.3 : 1.15;
  const door = x + w / 2, sill = y + d - 0.42;
  const leave = (sx: number, sy: number): Point[] => {
    const side = sx < door ? tx - 1.15 : tx + table + 1.25;
    const edge = ty + td + 0.32;
    // Se rodea la mesa por el lado más cercano y se cruza junto a su canto, sin llegar a las plantas de las esquinas.
    const around = sy < ty + td ? [{ x: side, y: sy }, { x: side, y: edge }, { x: door, y: edge }] : [{ x: sx, y: sill }];
    return [...around, { x: door, y: sill }, { x: door, y: corridor }, ...via];
  };
  const spot = (sx: number, sy: number, face: Facing, z = 0): Spot => ({ x: sx, y: sy, z, face, exit: leave(sx, sy) });

  const seats: Spot[] = [];
  const low = kind === 'strategy';
  for (let i = 0; i < back; i++) {
    const sx = tx + SEAT_FROM + SEAT * (i + 0.5);
    seats.push(spot(sx, ty - 0.3, 'sw', 0.2));
    if (low) add('stool', `seat${i}`, { x: sx - 0.28, y: ty - 0.66, w: 0.56, d: 0.2, h: 0.3 }, { variant: 1 });
    else add('chair', `seat${i}`, { x: sx - 0.3, y: ty - 0.8, w: 0.6, d: 0.32, h: 0.95 }, { variant: 1 });
  }
  // Cabecera derecha: la segunda en ocuparse, para que tres personas no queden en fila.
  const end = spot(tx + table + 0.48, ty + td / 2 - 0.12, 'nw', 0.2);
  add('stool', 'end', { x: end.x - 0.28, y: end.y - 0.36, w: 0.56, d: 0.2, h: 0.3 }, { variant: 1 });
  seats.splice(Math.min(2, seats.length), 0, end);
  for (let row = 0; row < front; row++) {
    for (let i = 0; i < PER_ROW; i++) {
      // Los de la primera fila, en taburete: a la altura de su portátil. Detrás se sigue la sesión de pie.
      const seat = spot(tx + SEAT_FROM + SEAT * (i + 0.5), ty + td + 0.52 + row * 1.05, 'ne', row ? 0 : 0.2);
      if (!row) add('stool', `front${i}`, { x: seat.x - 0.28, y: seat.y - 0.36, w: 0.56, d: 0.2, h: 0.3 }, { variant: 1 });
      seats.push(seat);
    }
  }
  // Tan cerca de la mesa como los del fondo: así llega al teclado sin cruzar el brazo por toda la barriga.
  const lead = spot(tx - 0.3, ty + td / 2, 'se', 0.2);
  add('stool', 'lead', { x: lead.x - 0.28, y: lead.y - 0.36, w: 0.56, d: 0.2, h: 0.3 }, { variant: 2 });
  add('table', 'table', { x: tx, y: ty, w: table, d: td, h: TABLE_H }, { variant: ROOM_KINDS.indexOf(kind) });
  // Un portátil por sitio con mesa delante, junto al canto y mirando a su dueño.
  [...seats, lead].forEach((seat, i) => {
    if (seat.y > ty + td + 1) return;
    const on = laptopAt(table, td, seat.face, seat.face === 'sw' || seat.face === 'ne' ? seat.x - tx : seat.y - ty);
    const box = { ...on, x: tx + on.x, y: ty + on.y };
    const name = seat === lead ? 'laptop:lead' : `laptop:${i}`;
    seat.laptop = id(name);
    seat.keys = [box.x + box.w / 2, box.y + box.d / 2, TABLE_H + 0.03];
    // De cara a la escena, la mesa queda a sus pies.
    seat.tagUp = seat.face === 'sw' || seat.face === 'se';
    add('laptop', name, { ...box, z: TABLE_H, h: LAPTOP.high }, { look: seat.face, sit: [seat.x - box.x, seat.y - box.y, seat.z] });
  });

  // Pared del fondo: lo que da carácter a cada sala. El sitio de quien lleva el turno queda a su derecha.
  const wide = Math.min(2.7, table);
  const bx = Math.max(x + 1.5, x + w - 2.6 - wide);
  if (kind === 'briefing') {
    add('screen', 'screen', { x: bx, y: y + 0.06, w: wide, d: 0.1, z: 0.92, h: 1.15 });
    add('credenza', 'credenza', { x: bx + 0.1, y: y + 0.1, w: wide - 0.2, d: 0.42, h: 0.42 });
    add('plant', 'plant', { x: x + 0.35, y: y + 0.35, w: 0.6, d: 0.6, h: 1.25 }, { variant: 0 });
  } else if (kind === 'strategy') {
    add('board', 'board', { x: bx - 0.2, y: y + 0.06, w: wide + 0.3, d: 0.1, z: 0.92, h: 1.4 });
    add('pouf', 'pouf', { x: x + 0.4, y: y + d - 0.95, w: 0.66, d: 0.66, h: 0.34 });
    add('plant', 'plant', { x: x + 0.35, y: y + 0.35, w: 0.6, d: 0.6, h: 1.25 }, { variant: 1 });
  } else {
    // Estantería y, junto a quien lleva el turno, una pantalla.
    add('shelf', 'shelf', { x: bx - 0.3, y: y + 0.08, w: wide * 0.44, d: 0.4, h: 1.75 }, { variant: 1 });
    add('screen', 'screen', { x: bx + wide * 0.44 - 0.1, y: y + 0.06, w: wide * 0.56 + 0.1, d: 0.1, z: 0.92, h: 1.05 });
    add('plant', 'plant', { x: x + 0.35, y: y + d - 0.85, w: 0.6, d: 0.6, h: 1.25 }, { variant: 2 });
    // Hacia la izquierda de la mesa: a la derecha taparían la estantería.
    (table > 5 ? [0.16, 0.43, 0.7] : [0.2, 0.5]).forEach((k, i) => add('pendant', `pendant${i}`, { x: tx + table * k - 0.2, y: ty + td / 2 - 0.2, w: 0.4, d: 0.4, z: LAMP_Z, h: 0.6 }));
  }
  if (kind !== 'atelier') add('pendant', 'pendant', { x: tx + table / 2 - 0.05, y: ty + td / 2 - 0.3, w: 0.6, d: 0.6, z: LAMP_Z, h: 0.6 }, { variant: 1 });
  // En la pared de obra, a la derecha de la pantalla: por encima de quien lleva el turno y del vidrio, si lo hay delante.
  if (y < 0.5) {
    const z = y < 0.1 ? 1.5 : 1.86;
    if (kind === 'briefing') for (const i of [0, 1]) add('art', `art${i}`, { x: x + w - 2.2 + i * 0.62, y: 0.01, w: 0.48, d: 0.04, z, h: 0.62 }, { variant: i });
    else add('clock', 'clock', { x: x + w - 1.85, y: 0.01, w: 0.5, d: 0.05, z, h: 0.5 });
    // En una sala grande queda pared de sobra al otro lado: donde ninguna lámpara tape los cuadros, o en ninguna parte.
    const lamps = items.filter((i) => i.kind === 'pendant');
    const from = bx - x > 3.6 ? [1.5, 1.2, 1.8, 2.1, 2.4].find((k) => k + 1.4 < bx - x && lamps.every((lamp) => clearOfLamp(lamp, x + k, x + k + 1.1, z, z + 0.62))) : undefined;
    if (from !== undefined) for (const i of [0, 1]) add('art', `side${i}`, { x: x + from + i * 0.62, y: 0.01, w: 0.48, d: 0.04, z, h: 0.62 }, { variant: 2 - i });
  }
  // A la derecha de la pantalla o la pizarra y vuelto hacia ella, con la mesa al otro lado: no le da la espalda a nadie.
  const focus = spot(x + w - 1.85, y + 0.86, 'nw');

  // Cristalera con machón de obra junto a la pared; delante baja a murete para no tapar a nadie.
  if (outer) add('glass', 'back', { x, y: y - 0.05, w, d: 0.05, h: GLASS }, { face: 'y' });
  if (x > 0.1) add('glass', 'left', { x: x - 0.05, y, w: 0.05, d, h: GLASS }, { face: 'x', variant: 1 });
  items.push(...doorway(id('front'), 'y', y + d, x, x + w, door, 'rail', { accent, roomId: room.id }));

  const plan: RoomPlan = { id: room.id, kind, accent, x, y, w, d, seats, lead, focus };
  const rug: Rug = kind === 'strategy'
    ? { x: tx - 1.05, y: ty - 1, w: table + 2.15, d: td + 1.8, r: 1.5, tone: accent }
    : { x: tx - 1.05, y: ty - 0.95, w: table + 2.15, d: td + 1.65, r: kind === 'briefing' ? 0.12 : 0.5, tone: accent };
  return { plan, items, rug, glow: { x: tx + table / 2, y: ty + td / 2, r: table * 0.62 + 1.4, k: 1 } satisfies Glow };
}

interface Common { items: Item[]; rugs: Rug[]; glows: Glow[]; rest: RestSpot[] }

/** De la puerta al pasillo. `lane` es la franja despejada de la estancia que da a la puerta. */
type Way = { lane: number; out: Point[] };

/**
 * Cafetería: barra con taburetes contra la pared y, delante, un sofá y una butaca de lectura.
 * Cada tramo adicional suma otro sofá y otra butaca.
 */
function layCafe(x: number, y: number, w: number, d: number, extras: number, walled: boolean, { lane, out }: Way): Common {
  const items: Item[] = [], rugs: Rug[] = [], glows: Glow[] = [], rest: RestSpot[] = [];
  const add = (kind: ItemKind, name: string, box: Box, extra: Partial<Item> = {}) => items.push({ ...box, id: `cafe:${name}`, kind, ...extra });
  const seat = (name: string, activity: Activity, station: string, p: Point & { z: number; face: Facing }, way: Point[]) =>
    rest.push({ ...p, id: `cafe:${name}`, zone: 'cafe', activity, station, exit: [...way, ...out] });
  const gap = x + 0.8;

  const bw = 3.9, bx = x + 0.45;
  add('barback', 'bar:back', { x: bx, y: y + 0.06, w: bw - 0.95, d: 0.32, z: walled ? 1 : 0.95, h: walled ? 0.95 : 0.6 }, { variant: walled ? 0 : 1 });
  add('bar', 'bar', { x: bx, y: y + 0.45, w: bw, d: 0.66, h: 0.78 });
  for (const i of [0, 1, 2]) {
    const sx = bx + (bw * (i + 0.5)) / 3;
    add('stool', `bar:stool${i}`, { x: sx - 0.28, y: y + 1.2, w: 0.56, d: 0.2, h: 0.42 }, { variant: 3 });
    add('pendant', `bar:pendant${i}`, { x: sx - 0.16, y: y + 0.62, w: 0.32, d: 0.32, z: 1.72, h: 0.8 });
    seat(`bar${i}`, 'coffee', 'bar', { x: sx, y: y + 1.6, z: 0.28, face: 'ne' }, [{ x: sx, y: lane }]);
  }
  glows.push({ x: bx + bw / 2, y: y + 1.2, r: 2.6, k: 0.9 });
  // Donde acaban las baldas, la carta: queda libre de lámparas y por encima de quien está en la barra.
  add('menu', 'menu', { x: bx + bw - 0.78, y: y + 0.01, w: 0.68, d: 0.05, z: walled ? 1.08 : 0.86, h: walled ? 0.84 : 0.66 });
  // Rincón de lectura junto a la barra y, en la esquina que no pisa nadie, una planta alta.
  add('shelf', 'shelf', { x: bx + bw + 0.3, y: y + 0.08, w: Math.min(2.8, w - 5.72), d: 0.4, h: walled ? 1.75 : 1.32 }, { variant: 2 });

  add('plant', 'plant', { x: x + w - 0.84, y: y + 0.14, w: 0.68, d: 0.68, h: 1.7 }, { variant: 3 });

  const slack = Math.max(0, d - CAFE_D - extras * CAFE_EXTRA) / (extras + 1);
  for (let n = 0; n <= extras; n++) {
    const top = y + 2.75 + n * CAFE_EXTRA + slack * (n + 0.5);
    const front = top + 1.32, sx = x + 1.35;
    const back = [{ x: gap, y: front }, { x: gap, y: lane }];
    add('sofa', `sofa${n}`, { x: sx, y: top, w: 3, d: 0.42, h: 0.82 }, { variant: n });
    add('coffee', `table${n}`, { x: sx + 0.75, y: top + 1.55, w: 1.5, d: 0.7, h: 0.32 }, { variant: n });
    const ax = x + 4.95 + Math.min(0.8, (w - COMMON_W) / 3);
    add('armchair', `armchair${n}`, { x: ax, y: top + 0.12, w: 1.12, d: 0.4, h: 0.82 }, { variant: n + 1 });
    add('lamp', `lamp${n}`, { x: ax + 1.18, y: top - 0.08, w: 0.4, d: 0.4, h: 1.75 });
    // Se sientan en el borde: el cuerpo descansa en el asiento y los pies cuelgan por delante.
    // El primero se vuelve hacia quien tiene al lado; los demás miran a la mesita.
    for (const [i, u] of [0.78, 2.22, 1.5].entries()) seat(`sofa${n}:${i}`, i === 2 ? 'chat' : 'coffee', `sofa${n}`, { x: sx + u, y: top + 0.9, z: 0.12, face: i ? 'sw' : 'se' }, [{ x: sx + u, y: front }, ...back]);
    seat(`armchair${n}`, 'read', `armchair${n}`, { x: ax + 0.56, y: top + 1.02, z: 0.12, face: 'sw' }, [{ x: ax + 0.56, y: front }, ...back]);
    rugs.push({ x: sx - 0.25, y: top + 0.4, w: ax + 1.25 - sx + 0.25, d: 2, r: 0.3, tone: 'wool' });
    glows.push({ x: sx + 2.6, y: top + 1.2, r: 2.9, k: 0.95 });
  }
  return { items, rugs, glows, rest };
}

/** Sala de Juegos: recreativas y ping-pong; después, consola y tablero; con mucha gente, otra ronda de máquinas. */
function layGames(x: number, y: number, w: number, d: number, strips: number, { lane, out }: Way): Common {
  const items: Item[] = [], rugs: Rug[] = [], glows: Glow[] = [], rest: RestSpot[] = [];
  const add = (kind: ItemKind, name: string, box: Box, extra: Partial<Item> = {}) => items.push({ ...box, id: `games:${name}`, kind, ...extra });
  const seat = (name: string, activity: Activity, station: string, p: { x: number; y: number; z?: number; face: Facing; duo?: boolean }, way: Point[]) =>
    rest.push({ z: 0, ...p, id: `games:${name}`, zone: 'games', activity, station: `games:${station}`, exit: [...way, ...out] });
  const aisle = x + 2.35;
  const arcades = (n: number, top: number) => {
    for (const i of [0, 1]) {
      const ay = top + i * 1.12, name = `arcade${n * 2 + i}`;
      add('arcade', name, { x: x + 0.1, y: ay, w: 0.78, d: 0.8, h: 1.5 }, { variant: n * 2 + i, station: `games:${name}`, face: 'x' });
      const p = { x: x + 1.42, y: ay + 0.42 };
      seat(name, 'arcade', name, { ...p, face: 'nw' }, [{ x: aisle, y: p.y }, { x: aisle, y: lane }]);
    }
    glows.push({ x: x + 1.2, y: top + 1, r: 1.7, k: 0.55 });
  };
  let lastBoard = y;
  const board = (n: number, cx: number, cy: number) => {
    lastBoard = cy;
    add('boardgame', `board${n}`, { x: cx - 0.5, y: cy - 0.5, w: 1, d: 1, h: 0.5 }, { variant: n, station: `games:board${n}` });
    for (const side of [-1, 1]) {
      const sx = cx + side * 0.96;
      add('stool', `board${n}:stool${side}`, { x: sx - 0.28, y: cy - 0.36, w: 0.56, d: 0.2, h: 0.3 }, { variant: 4 });
      seat(`board${n}:${side < 0 ? 'a' : 'b'}`, 'board', `board${n}`, { x: sx, y: cy, z: 0.16, face: side < 0 ? 'se' : 'nw', duo: true }, [{ x: sx, y: cy + 0.85 }, { x: aisle, y: cy + 0.85 }, { x: aisle, y: lane }]);
    }
    rugs.push({ x: cx - 1.55, y: cy - 0.95, w: 3.1, d: 1.95, r: 0.95, tone: n ? 'dusk' : 'plum' });
    glows.push({ x: cx, y: cy, r: 1.9, k: 0.75 });
  };

  arcades(0, y + 0.22);
  const px = x + w - 3.25 - Math.min(0.8, (w - COMMON_W) / 2), py = y + 0.72;
  add('pingpong', 'pingpong', { x: px, y: py, w: 2.3, d: 1.25, h: 0.56 }, { station: 'games:pingpong' });
  seat('pingpong:a', 'pingpong', 'pingpong', { x: px - 0.42, y: py + 0.62, face: 'se', duo: true }, [{ x: px - 0.42, y: lane }]);
  seat('pingpong:b', 'pingpong', 'pingpong', { x: px + 2.72, y: py + 0.62, face: 'nw', duo: true }, [{ x: px + 2.72, y: lane }]);
  glows.push({ x: px + 1.15, y: py + 0.62, r: 2.3, k: 0.85 });

  // Contra el paño macizo: juegos de mesa y mandos en una balda baja y, encima, dos cuadros con su luz.
  add('gameshelf', 'shelf', { x: x + 1.45, y: y + 0.06, w: 0.95, d: 0.32, h: 0.86 });
  for (const i of [0, 1]) add('art', `art${i}`, { x: x + 1.38 + i * 0.6, y: y + 0.01, w: 0.48, d: 0.04, z: 1.02, h: 0.56 }, { variant: 3 + i });
  // Un banco bajo cierra la sala por delante, más allá de todos los pasos.
  add('bench', 'bench', { x: x + w - 3.4, y: y + d - 0.42, w: 1.9, d: 0.34, h: 0.3 });

  const slack = Math.max(0, d - GAMES_D[strips - 1]);
  if (strips > 1) {
    const top = y + 3.6 + slack * 0.4;
    add('console', 'console', { x: x + 0.12, y: top, w: 0.42, d: 1.7, h: 1.2 }, { station: 'games:console', face: 'x' });
    for (const i of [0, 1]) {
      const p = { x: x + 1.62, y: top + 0.3 + i * 1.18 };
      add('pouf', `console:pouf${i}`, { x: p.x - 0.36, y: p.y - 0.42, w: 0.72, d: 0.3, h: 0.3 }, { variant: 1 + i });
      seat(`console${i}`, 'console', 'console', { ...p, z: 0.17, face: 'nw' }, [{ x: aisle, y: p.y }, { x: aisle, y: lane }]);
    }
    rugs.push({ x: x + 0.75, y: top - 0.25, w: 1.75, d: 2.25, r: 0.25, tone: 'teal' });
    glows.push({ x: x + 1.3, y: top + 0.85, r: 1.7, k: 0.5 });
    board(0, x + w - 2.35, top + 0.85);
  }
  if (strips > 2) {
    const top = y + 6.35 + slack * 0.8;
    arcades(1, top);
    board(1, x + w - 2.35, top + 0.95);
  }
  // En la esquina, y solo si no tapa a quien juega en el tablero de detrás.
  if ((strips === 2 || slack > 0.9) && y + d - 0.65 - lastBoard > 1.8) add('plant', 'plant', { x: x + w - 0.9, y: y + d - 0.95, w: 0.62, d: 0.62, h: 1.3 }, { variant: 1 });
  return { items, rugs, glows, rest };
}

/** Orden en el que se van llenando los sitios: primero una partida, luego alguien al sofá, y así. */
const PREFERENCE = [
  'games:pingpong:a', 'games:pingpong:b', 'cafe:sofa0:0', 'games:arcade1', 'cafe:bar1', 'games:board0:a', 'games:board0:b', 'cafe:armchair0', 'games:console0', 'games:console1',
  'cafe:sofa0:1', 'games:arcade0', 'cafe:bar0', 'cafe:bar2', 'cafe:sofa0:2',
];

export function planOffice(bots: readonly PlanBot[], rooms: readonly PlanRoom[]): OfficePlan {
  const items: Item[] = [];
  const rugs: Rug[] = [];
  const glows: Glow[] = [];
  const n = bots.length;

  // Zonas comunes: siempre cabe todo el equipo descansando a la vez, repartido entre las dos.
  let base = n > 6 ? 2 : 1, extras = 0;
  while (CAFE_SEATS + extras * EXTRA_SEATS + GAME_SEATS[base - 1] < n) {
    if (base < GAME_SEATS.length && extras >= base - 1) base++;
    else extras++;
  }
  const cafeD = CAFE_D + extras * CAFE_EXTRA;

  // Salas: carácter y color estables por identificador, sin repetir mientras queden libres.
  const kinds: RoomKind[] = [];
  const accents: RoomAccent[] = [];
  for (const room of rooms) {
    const h = hash(room.id);
    kinds.push(spread(ROOM_KINDS, h, kinds));
    accents.push(spread(ROOM_ACCENTS, room.accent ? ROOM_ACCENTS.indexOf(room.accent) : h >>> 8, accents));
  }
  const sizes = rooms.map((room) => roomSize(room.members));

  // Se prueban varias anchuras de estudio y de fila de salas, con la cafetería arriba o a la derecha, y se
  // queda la planta más recogida.
  const layout = (cols: number, perRow: number, cafeUp: boolean) => {
    const rowsOfRooms: number[][] = [];
    for (let i = 0; i < rooms.length; i += perRow) rowsOfRooms.push(rooms.slice(i, i + perRow).map((_, j) => i + j));
    const lane = rowsOfRooms.length > 1 ? LANE : 0;
    const rowW = rowsOfRooms.map((row) => row.reduce((sum, i) => sum + sizes[i].w, 0) + lane);
    const rowD = rowsOfRooms.map((row) => Math.max(...row.map((i) => sizes[i].d)));
    if (cafeUp) rowD[0] = Math.max(rowD[0], cafeD);
    const studioW = n ? cols * DESK_W + Math.ceil(cols / 2) * AISLE + 0.4 : 0;
    const deskRows = Math.ceil(n / cols);
    const w = Math.max(studioW + SPINE + COMMON_W, ...rowW, cafeUp ? rowW[0] + COMMON_W : 0);
    const studioD = deskRows * DESK_D + 0.75;
    const above = cafeUp ? 0 : cafeD;
    // Si el estudio es más hondo, la sala de juegos aprovecha el sitio con otra ronda de juegos.
    let strips = base;
    while (strips < 2 && above + GAMES_D[strips] <= studioD + 1.2) strips++;
    const lowerD = Math.max(studioD, above + GAMES_D[strips - 1]);
    const d = rowD.reduce((sum, v) => sum + v + PASSAGE, 0) + lowerD;
    return { cols, rowsOfRooms, rowW, rowD, lane, deskRows, studioW, cafeUp, strips, lowerD, w, d, score: w + d + Math.abs(w - d * 1.15) * 0.3 };
  };
  let best = layout(1, Math.max(1, rooms.length), false);
  for (let cols = 1; cols <= Math.max(1, Math.min(8, n)); cols++) {
    for (let perRow = 1; perRow <= Math.max(1, rooms.length); perRow++) {
      for (const cafeUp of rooms.length && perRow === rooms.length ? [false, true] : [false]) {
        const next = layout(cols, perRow, cafeUp);
        if (next.score < best.score - 1e-6) best = next;
      }
    }
  }
  const { cols, rowsOfRooms, rowW, rowD, lane, deskRows, studioW, cafeUp, strips, lowerD, w, d } = best;
  const lower = rowD.reduce((sum, v) => sum + v + PASSAGE, 0);
  const main = rowsOfRooms.length ? lower - PASSAGE / 2 : 0.55;

  // Salas, de la fila del fondo a la más cercana al estudio. Lo que sobra a lo ancho se reparte entre ellas.
  const plans: RoomPlan[] = [];
  let y = 0, rowEnd = 0;
  rowsOfRooms.forEach((row, r) => {
    const corridor = y + rowD[r] + PASSAGE / 2;
    let x = r > 0 ? lane : 0;
    // Las filas de atrás bajan al pasillo principal por el paso lateral.
    const via = r < rowsOfRooms.length - 1 ? [{ x: lane / 2, y: corridor }, { x: lane / 2, y: main }] : [];
    const room = w - (cafeUp ? COMMON_W : 0) - rowW[r];
    const wider = Math.min(1.5, room / row.length);
    for (const i of row) {
      const { plan, items: furniture, rug, glow } = layRoom(rooms[i], x, y + rowD[r] - sizes[i].d, sizes[i].w + wider, kinds[i], accents[i], corridor, via, r > 0 || rowD[r] > sizes[i].d + 0.1);
      plans.push(plan);
      items.push(...furniture);
      rugs.push(rug);
      glows.push(glow);
      x += plan.w;
    }
    // Cierre de la última sala de la fila, si no llega a la pared.
    if (x < w - 0.3) items.push({ id: `row${r}:end`, kind: 'glass', x: x - 0.05, y, w: 0.05, d: rowD[r], h: GLASS, face: 'x', variant: 1 });
    if (r === 0) rowEnd = x;
    y += rowD[r] + PASSAGE;
  });

  // Estudio: parejas de escritorios separadas por pasillos, detrás de un murete con un paso en cada pasillo.
  const desks: Record<string, Spot> = {};
  const islands = Math.ceil(cols / 2);
  const commonX = w - COMMON_W;
  const spine = commonX - SPINE / 2;
  const aisle = AISLE + Math.min(0.6, Math.max(0, commonX - SPINE - studioW) / islands);
  const pad = Math.max(0, commonX - SPINE - studioW - (aisle - AISLE) * islands) / 2;
  const colX = (c: number) => 0.4 + pad + c * DESK_W + Math.floor(c / 2) * aisle;
  const pairOf = (island: number) => Math.min(2, cols - island * 2);
  const aisleX = (c: number) => colX(c - (c % 2)) + pairOf(Math.floor(c / 2)) * DESK_W + aisle / 2 - 0.12;
  const studioTop = lower + (rowsOfRooms.length ? 0 : 0.7) + Math.max(0, (lowerD - (rowsOfRooms.length ? 0 : 0.7) - deskRows * DESK_D - 0.5) / 2) + 0.3;
  if (n) {
    const edge = commonX - SPINE, rail = lower + (rowsOfRooms.length ? 0 : 0.95);
    let from = 0;
    for (let i = 0; i < islands; i++) {
      const at = aisleX(i * 2);
      if (at - 0.45 - from > 0.3) items.push({ id: `studio:rail${i}`, kind: 'rail', x: from, y: rail, w: at - 0.45 - from, d: 0.05, h: 0.46, face: 'y' });
      from = at + 0.45;
    }
    if (edge - from > 0.3) items.push({ id: 'studio:rail-end', kind: 'rail', x: from, y: rail, w: edge - from, d: 0.05, h: 0.46, face: 'y' });
    items.push({ id: 'studio:side', kind: 'rail', x: edge, y: rail, w: 0.05, d: d - rail - 0.1, h: 0.46, face: 'x' });
  }
  for (let i = 0; i < islands && n; i++) {
    const wide = pairOf(i) * DESK_W;
    rugs.push({ x: colX(i * 2) - 0.08, y: studioTop + 0.22, w: wide + 0.02, d: deskRows * DESK_D - 0.1, r: 0.18, tone: i % 2 ? 'dusk' : 'stone' });
    for (let r = 0; r < deskRows; r++) glows.push({ x: colX(i * 2) + wide / 2, y: studioTop + r * DESK_D + 1, r: wide * 0.42 + 0.9, k: 0.6 });
  }
  bots.forEach((bot, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const dx = colX(c) + 0.12, top = studioTop + r * DESK_D, dy = top + 0.22;
    items.push({ id: `desk:${bot.id}`, kind: 'desk', x: dx, y: dy, w: 2.05, d: 0.92, h: 0.6, tone: bot.color, botId: bot.id, variant: spreadVariant(i, bot.id) });
    // De cara al monitor, que da la pantalla a la escena. El respaldo va aparte: queda por delante de quien se sienta.
    const seat = { x: dx + DESK_SEAT.x, y: dy + DESK_SEAT.y };
    items.push({ id: `chair:${bot.id}`, kind: 'chair', x: seat.x - 0.3, y: seat.y - 0.3, w: 0.6, d: 0.1, h: 0.3, tone: bot.color, variant: 0 });
    items.push({ id: `backrest:${bot.id}`, kind: 'backrest', x: seat.x - 0.24, y: seat.y + 0.22, w: 0.48, d: 0.07, z: 0.34, h: 0.36, tone: bot.color });
    rugs.push({ x: seat.x - 0.52, y: seat.y - 0.44, w: 1.04, d: 0.98, r: 0.22, tone: 'mat' });
    const lane_ = top + 1.98;
    desks[bot.id] = { ...seat, z: 0.22, face: 'ne', keys: [dx + DESK_KEYS[0], dy + DESK_KEYS[1], DESK_KEYS[2]], exit: [{ x: seat.x, y: lane_ }, { x: aisleX(c), y: lane_ }, { x: aisleX(c), y: main }] };
  });
  // Huecos de la última fila: verde y almacenaje en vez de escritorios vacíos.
  for (let i = n; n > 0 && i < cols * deskRows; i++) {
    const x = colX(i % cols), top = studioTop + Math.floor(i / cols) * DESK_D;
    if ((i - n) % 2) items.push({ id: `fill${i}:credenza`, kind: 'credenza', x: x + 0.35, y: top + 0.6, w: 1.7, d: 0.5, h: 0.5, variant: 1 });
    else items.push({ id: `fill${i}:planter`, kind: 'planter', x: x + 0.35, y: top + 0.6, w: 1.6, d: 0.5, h: 1.1, variant: i % 3 });
  }
  // Cafetería: en la fila del fondo, contra la pared, o a la derecha del estudio.
  const commons: CommonPlan[] = [];
  const rest: RestSpot[] = [];
  const use = (zone: CommonPlan, common: Common) => {
    commons.push(zone);
    items.push(...common.items);
    rugs.push(...common.rugs);
    glows.push(...common.glows);
    rest.push(...common.rest);
  };
  let below = lower;
  if (cafeUp) {
    const zone: CommonPlan = { zone: 'cafe', x: rowEnd, y: 0, w: w - rowEnd, d: rowD[0] };
    const door = rowEnd + 0.8;
    use(zone, layCafe(zone.x, 0, zone.w, zone.d, extras, true, { lane: 2.2, out: [{ x: door, y: 2.2 }, { x: door, y: main }] }));
    items.push(...doorway('cafe:front', 'y', rowD[0], rowEnd, w, door, 'rail'));
  } else {
    const slack = Math.max(0, lowerD - cafeD - GAMES_D[strips - 1]) / 2;
    const zone: CommonPlan = { zone: 'cafe', x: commonX, y: below, w: COMMON_W, d: cafeD + slack };
    const at = below + 2.2, walled = !rowsOfRooms.length;
    use(zone, layCafe(commonX, below, COMMON_W, zone.d, extras, walled, { lane: at, out: [{ x: commonX + 0.8, y: at }, { x: spine, y: at }, { x: spine, y: main }] }));
    if (!walled) items.push({ id: 'cafe:wall', kind: 'wall', x: commonX, y: below, w: COMMON_W, d: 0.05, h: 1.62 });
    items.push(...doorway('cafe:side', 'x', commonX - 0.05, below, below + zone.d, at, 'glass'));
    below += zone.d;
  }
  const games: CommonPlan = { zone: 'games', x: commonX, y: below, w: COMMON_W, d: d - below };
  const at = below + 2.85;
  use(games, layGames(commonX, below, COMMON_W, games.d, strips, { lane: at, out: [{ x: spine, y: at }, { x: spine, y: main }] }));
  items.push({ id: 'games:back', kind: 'glass', x: commonX + GAMES_WALL, y: below - 0.05, w: COMMON_W - GAMES_WALL, d: 0.05, h: 1.25, face: 'y', variant: 2 });
  items.push({ id: 'games:wall', kind: 'wall', x: commonX, y: below - 0.05, w: GAMES_WALL, d: 0.05, h: 1.78 });
  items.push(...doorway('games:side', 'x', commonX - 0.05, below, d, at, 'glass'));
  const rank = (spot: RestSpot) => { const i = PREFERENCE.indexOf(spot.id); return i < 0 ? PREFERENCE.length : i; };
  rest.sort((a, b) => rank(a) - rank(b));

  // Hueco de la fila de salas que no ocupa nadie: biblioteca y plantas contra la pared.
  if (rowsOfRooms.length && !cafeUp && w - rowEnd > 2) {
    const from = rowEnd + 0.4, len = Math.min(2.8, w - from - 0.6);
    items.push({ id: 'library', kind: 'shelf', x: from, y: 0.08, w: len, d: 0.4, h: 1.75, variant: 2 });
    if (w - from - len > 1.2) items.push({ id: 'library:plant', kind: 'plant', x: from + len + 0.35, y: 0.35, w: 0.66, d: 0.66, h: 1.45, variant: 0 });
  }

  const windows: OfficePlan['windows'] = [];
  const glaze = (side: 'x' | 'y', from: number, to: number) => {
    const count = Math.floor((to - from) / 2.9);
    const gap = count > 0 ? (to - from - count * 2.3) / (count + 1) : 0;
    for (let i = 0; i < count; i++) windows.push({ side, from: from + gap + i * (2.3 + gap), len: 2.3 });
  };
  if (rowsOfRooms.length) glaze('x', 0.6, rowD[0] - 0.4);
  glaze('x', rowsOfRooms.length ? rowD[0] + 0.5 : 0.4, d - 0.3);
  if (!rowsOfRooms.length) glaze('y', 0.4, commonX - 0.2);
  // Estudio: el hueco de ventana del centro de su pared (dos, si es muy larga) lleva listones de madera con una balda.
  const side = rowsOfRooms.length ? 'x' : 'y';
  const bays = n ? windows.filter((win) => win.side === side && win.from + win.len / 2 > (side === 'x' ? lower : 0)) : [];
  for (const k of bays.length > 4 ? [0.2, 0.75] : bays.length ? [0.5] : []) {
    const { from, len } = bays[Math.floor(bays.length * k)];
    windows.splice(windows.findIndex((win) => win.side === side && win.from === from), 1);
    items.push({ id: `studio:slats${from.toFixed(1)}`, kind: 'slats', face: side, z: 0.1, h: 2.3, ...(side === 'x' ? { x: 0, y: from, w: 0.24, d: len } : { x: from, y: 0, w: len, d: 0.24 }) });
  }

  return { w, d, wall: WALL, rooms: plans, commons, desks, rest, items, rugs, glows, windows };
}

/** Detalles de cada escritorio: vecinos distintos y siempre los mismos para el mismo bot. */
function spreadVariant(index: number, id: string): number {
  return (index * 3 + (hash(id) % 2)) % 6;
}
