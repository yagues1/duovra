/**
 * Plano de la Oficina. Se genera a partir de cuántos bots y qué salas hay: no hay un mapa fijo.
 *
 *   ┌ salas de equipo (una por sala real; saltan de fila si son muchas) ┬ barra de café, si cabe ┐
 *   ├──────────────────────────── pasillo ───────────────────────────────────────────────────────┤
 *   └ estudio: islas de escritorios, uno por bot ───────────────────────┴ zona común ────────────┘
 *
 * Cada sitio trae el camino hasta el pasillo, para que un bot vaya de una zona a otra sin cruzar muebles.
 * Es una función pura: los mismos datos dan siempre el mismo plano.
 */
import type { BuddyColor } from '../buddy';
import type { Box, Point } from './iso';

export type RoomKind = 'briefing' | 'strategy' | 'atelier';
export const ROOM_KINDS: readonly RoomKind[] = ['briefing', 'strategy', 'atelier'];
/** Toques de color de las salas: pigmentos apagados que conviven con el roble y el grafito. */
export const ROOM_ACCENTS = ['clay', 'sage', 'dusk', 'ochre', 'plum', 'teal'] as const;
export type RoomAccent = (typeof ROOM_ACCENTS)[number];

export type ItemKind =
  | 'desk' | 'chair' | 'table' | 'stool' | 'pouf' | 'sofa' | 'armchair' | 'coffee' | 'bar' | 'barback'
  | 'plant' | 'planter' | 'lamp' | 'pendant' | 'shelf' | 'glass' | 'rail' | 'screen' | 'board' | 'credenza';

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
  variant?: number;
  /** Hacia dónde mira: `y` hacia abajo a la izquierda (por defecto), `x` hacia abajo a la derecha. */
  face?: 'x' | 'y';
}

export interface Spot extends Point {
  z: number;
  /** Camino desde el sitio hasta el pasillo principal. */
  exit: Point[];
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

export interface Rug { x: number; y: number; w: number; d: number; r: number; tone: RoomAccent | 'wool' | 'stone' }
export interface Glow { x: number; y: number; r: number; k: number }

export interface OfficePlan {
  w: number;
  d: number;
  wall: number;
  rooms: RoomPlan[];
  desks: Record<string, Spot>;
  lounge: Record<string, Spot>;
  items: Item[];
  rugs: Rug[];
  glows: Glow[];
  /** Ventanas de las dos paredes exteriores: inicio y largo a lo largo de la pared. */
  windows: { side: 'x' | 'y'; from: number; len: number }[];
}

export interface PlanBot { id: string; color: BuddyColor }
export interface PlanRoom { id: string; members: number; accent?: RoomAccent }

const WALL = 2.5;
const PASSAGE = 1.7;
const DESK_W = 2.55;
const DESK_D = 2.5;
const AISLE = 0.95;
const SEAT = 1.28;
const PER_ROW = 6;
const CLUSTER_W = 6.2;
const CLUSTER_D = 5;
const CLUSTER_SEATS = 7;
const BAR_W = 4.6;
const BAR_D = 2.5;
const LANE = 1.5;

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
  const table = back * SEAT + 0.3;
  return { back, front, table, w: table + 3.5, d: 4.7 + front * 1.05 };
}

function layRoom(room: PlanRoom, x: number, y: number, kind: RoomKind, accent: RoomAccent, corridor: number, via: Point[], outer: boolean) {
  const { back, front, table, w, d } = roomSize(room.members);
  const items: Item[] = [];
  const id = (name: string) => `${room.id}:${name}`;
  const add = (kind_: ItemKind, name: string, box: Box, extra: Partial<Item> = {}) => items.push({ ...box, id: id(name), kind: kind_, accent, roomId: room.id, ...extra });
  const tx = x + 1.45, ty = y + 2.1, td = kind === 'strategy' ? 1.3 : 1.15;
  const door = x + w / 2, sill = y + d - 0.42;
  const leave = (sx: number, sy: number): Point[] => {
    const side = sx < door ? x + 0.5 : x + w - 0.5;
    const edge = ty + td + 0.3;
    // Se rodea la mesa por el lado más cercano y se cruza junto a su canto, sin llegar a las plantas de las esquinas.
    const around = sy < ty + td ? [{ x: side, y: sy }, { x: side, y: edge }, { x: door, y: edge }] : [{ x: sx, y: sill }];
    return [...around, { x: door, y: sill }, { x: door, y: corridor }, ...via];
  };
  const spot = (sx: number, sy: number, z = 0): Spot => ({ x: sx, y: sy, z, exit: leave(sx, sy) });

  const seats: Spot[] = [];
  const low = kind === 'strategy';
  const seatZ = low ? 0.26 : 0.24;
  for (let i = 0; i < back; i++) {
    const sx = tx + 0.15 + SEAT * (i + 0.5);
    seats.push(spot(sx, ty - 0.3, seatZ));
    if (low) add('stool', `seat${i}`, { x: sx - 0.25, y: ty - 0.66, w: 0.5, d: 0.2, h: 0.26 }, { variant: 1 });
    else add('chair', `seat${i}`, { x: sx - 0.3, y: ty - 0.8, w: 0.6, d: 0.32, h: 0.95 }, { variant: 1 });
  }
  // Cabecera derecha: la segunda en ocuparse, para que tres personas no queden en fila.
  const end = spot(tx + table + 0.75, ty + 0.3, seatZ);
  add('stool', 'end', { x: end.x - 0.25, y: end.y - 0.36, w: 0.5, d: 0.2, h: 0.26 }, { variant: 1 });
  seats.splice(Math.min(2, seats.length), 0, end);
  for (let row = 0; row < front; row++) {
    for (let i = 0; i < PER_ROW; i++) seats.push(spot(tx + 0.15 + SEAT * (i + 0.5), ty + td + 0.62 + row * 1.05));
  }
  const lead = spot(tx - 0.5, ty + td / 2 - 0.05, seatZ);
  add('stool', 'lead', { x: lead.x - 0.25, y: lead.y - 0.36, w: 0.5, d: 0.2, h: 0.26 }, { variant: 2 });
  add('table', 'table', { x: tx, y: ty, w: table, d: td, h: 0.58 }, { variant: ROOM_KINDS.indexOf(kind) });

  // Pared del fondo: lo que da carácter a cada sala. El sitio de quien lleva el turno queda a su derecha.
  const wide = Math.min(2.7, table);
  const bx = Math.max(x + 1.5, x + w - 3.4 - wide);
  if (kind === 'briefing') {
    add('screen', 'screen', { x: bx, y: y + 0.06, w: wide, d: 0.1, z: 0.92, h: 1.15 });
    add('credenza', 'credenza', { x: bx + 0.1, y: y + 0.1, w: wide - 0.2, d: 0.42, h: 0.42 });
    add('plant', 'plant', { x: x + 0.3, y: y + 0.3, w: 0.6, d: 0.6, h: 1.25 }, { variant: 0 });
  } else if (kind === 'strategy') {
    add('board', 'board', { x: bx - 0.2, y: y + 0.06, w: wide + 0.3, d: 0.1, z: 0.62, h: 1.4 });
    add('pouf', 'pouf', { x: x + 0.42, y: y + d - 0.95, w: 0.72, d: 0.72, h: 0.34 });
    add('plant', 'plant', { x: x + w - 0.95, y: y + d - 0.85, w: 0.6, d: 0.6, h: 1.05 }, { variant: 1 });
  } else {
    add('shelf', 'shelf', { x: bx - 0.3, y: y + 0.08, w: wide + 0.4, d: 0.4, h: 1.75 }, { variant: 1 });
    add('plant', 'plant', { x: x + 0.3, y: y + d - 0.85, w: 0.6, d: 0.6, h: 1.25 }, { variant: 2 });
    for (let i = 0, n = table > 3.4 ? 3 : 2; i < n; i++) {
      add('pendant', `pendant${i}`, { x: tx + (table * (i + 0.5)) / n - 0.2, y: ty + td / 2 - 0.2, w: 0.4, d: 0.4, z: 2.05, h: 0.8 });
    }
  }
  if (kind !== 'atelier') add('pendant', 'pendant', { x: tx + table / 2 - 0.05, y: ty + td / 2 - 0.3, w: 0.6, d: 0.6, z: 2.7, h: 0.6 }, { variant: 1 });
  const focus = spot(x + w - 1.3, y + 0.95);

  // Cristalera: entera al fondo y a los lados, y baja delante para no tapar a nadie.
  if (outer) add('glass', 'back', { x, y: y - 0.05, w, d: 0.05, h: 1.7 }, { face: 'y' });
  if (x > 0.1) add('glass', 'left', { x: x - 0.05, y, w: 0.05, d, h: 1.7 }, { face: 'x' });
  add('rail', 'front-a', { x, y: y + d, w: w / 2 - 0.75, d: 0.05, h: 0.5 }, { face: 'y' });
  add('rail', 'front-b', { x: door + 0.75, y: y + d, w: w / 2 - 0.75, d: 0.05, h: 0.5 }, { face: 'y' });

  const plan: RoomPlan = { id: room.id, kind, accent, x, y, w, d, seats, lead, focus };
  const rug: Rug = kind === 'strategy'
    ? { x: tx - 1, y: ty - 1, w: table + 2, d: td + 1.9, r: 1.5, tone: accent }
    : { x: tx - 0.95, y: ty - 0.95, w: table + 1.9, d: td + 1.75, r: kind === 'briefing' ? 0.12 : 0.5, tone: accent };
  return { plan, items, rug, glow: { x: tx + table / 2, y: ty + td / 2, r: table * 0.62 + 1.4, k: 1 } satisfies Glow };
}

/** Un sofá en L, dos pufs y una mesa baja: siete sitios. */
function layCluster(n: number, x: number, y: number, exit: (p: Point) => Point[]) {
  const items: Item[] = [];
  const add = (kind: ItemKind, name: string, box: Box, extra: Partial<Item> = {}) => items.push({ ...box, id: `lounge${n}:${name}`, kind, ...extra });
  // Se sale por delante, entre la mesa baja y el brazo corto del sofá.
  const gap = x + 1.75, front = y + 4.55;
  const spot = (sx: number, sy: number, z: number, out: Point): Spot => {
    const way = out.y < front ? [out, { x: gap, y: out.y }, { x: gap, y: front }] : [out];
    return { x: sx, y: sy, z, exit: [...way, ...exit({ x: gap, y: front })] };
  };
  const sx = x + 1.35, sy = y + 0.45;
  add('sofa', 'sofa', { x: sx, y: sy, w: 3.4, d: 0.42, h: 0.82 }, { variant: n });
  add('armchair', 'side', { x: x + 0.3, y: y + 1.35, w: 0.42, d: 2.3, h: 0.82 }, { face: 'x', variant: n });
  add('coffee', 'table', { x: x + 2.3, y: y + 2.15, w: 1.5, d: 0.9, h: 0.32 }, { variant: n });
  add('pouf', 'pouf-a', { x: x + 4.5, y: y + 2.2, w: 0.66, d: 0.3, h: 0.32 }, { variant: 1 });
  add('pouf', 'pouf-b', { x: x + 2.75, y: y + 3.65, w: 0.66, d: 0.3, h: 0.32 }, { variant: 2 });
  add('lamp', 'lamp', { x: x + 0.45, y: y + 0.4, w: 0.4, d: 0.4, h: 1.75 });
  add('plant', 'plant', { x: x + 5.1, y: y + 0.4, w: 0.66, d: 0.66, h: 1.45 }, { variant: n % 3 });
  const lane = y + 1.6;
  const seats = [
    spot(sx + 1.7, sy + 0.62, 0.36, { x: sx + 1.7, y: lane }),
    spot(x + 1.02, y + 2, 0.36, { x: gap, y: y + 2 }),
    spot(sx + 0.62, sy + 0.62, 0.36, { x: sx + 0.62, y: lane }),
    spot(x + 4.83, y + 2.7, 0.3, { x: x + 4.83, y: front }),
    spot(sx + 2.78, sy + 0.62, 0.36, { x: sx + 2.78, y: lane }),
    spot(x + 1.02, y + 3.05, 0.36, { x: gap, y: y + 3.05 }),
    spot(x + 3.08, y + 4.15, 0.3, { x: x + 3.08, y: front }),
  ];
  return { items, seats, rug: { x: x + 0.75, y: y + 1, w: 4.75, d: 3.5, r: 0.35, tone: 'wool' } satisfies Rug, glow: { x: x + 2.6, y: y + 2.2, r: 3.1, k: 1 } satisfies Glow };
}

/** Barra de café con taburetes delante, para que se vea a quien los ocupa. */
function layBar(x: number, y: number, stools: number, walled: boolean, exit: (p: Point) => Point[]) {
  const items: Item[] = [];
  const w = BAR_W - 0.7;
  if (walled) items.push({ id: 'bar:back', kind: 'barback', x: x + 0.3, y: y + 0.06, w, d: 0.34, z: 1, h: 0.95 });
  items.push({ id: 'bar', kind: 'bar', x: x + 0.3, y: y + 0.45, w, d: 0.7, h: 0.78 });
  const seats = Array.from({ length: stools }, (_, i): Spot => {
    const sx = x + 0.3 + (w * (i + 0.5)) / stools;
    items.push({ id: `bar:stool${i}`, kind: 'stool', x: sx - 0.25, y: y + 1.26, w: 0.5, d: 0.2, h: 0.38, variant: 3 });
    const out = { x: sx, y: y + 2.1 };
    return { x: sx, y: y + 1.62, z: 0.38, exit: [out, ...exit(out)] };
  });
  for (const i of [0, 1, 2]) items.push({ id: `bar:pendant${i}`, kind: 'pendant', x: x + 0.3 + (w * (i + 0.5)) / 3 - 0.16, y: y + 0.65, w: 0.32, d: 0.32, z: 1.72, h: 0.8 });
  return { items, seats, glow: { x: x + BAR_W / 2, y: y + 1.2, r: 2.7, k: 0.9 } satisfies Glow };
}

export function planOffice(bots: readonly PlanBot[], rooms: readonly PlanRoom[]): OfficePlan {
  const items: Item[] = [];
  const rugs: Rug[] = [];
  const glows: Glow[] = [];
  const n = bots.length;
  const stools = n > 8 ? 4 : 3;

  // Zona común: siempre cabe todo el equipo descansando a la vez.
  const clusters = Math.max(1, Math.ceil((n - stools) / CLUSTER_SEATS));

  // Salas: carácter y color estables por identificador, sin repetir mientras queden libres.
  const kinds: RoomKind[] = [];
  const accents: RoomAccent[] = [];
  for (const room of rooms) {
    const h = hash(room.id);
    kinds.push(spread(ROOM_KINDS, h, kinds));
    accents.push(spread(ROOM_ACCENTS, room.accent ? ROOM_ACCENTS.indexOf(room.accent) : h >>> 8, accents));
  }
  const sizes = rooms.map((room) => roomSize(room.members));

  // Se prueban varias anchuras de estudio y de fila de salas y se queda la planta más recogida.
  const layout = (cols: number, perRow: number) => {
    const rowsOfRooms: number[][] = [];
    for (let i = 0; i < rooms.length; i += perRow) rowsOfRooms.push(rooms.slice(i, i + perRow).map((_, j) => i + j));
    const lane = rowsOfRooms.length > 1 ? LANE : 0;
    const rowW = rowsOfRooms.map((row) => row.reduce((sum, i) => sum + sizes[i].w, 0) + lane);
    const rowD = rowsOfRooms.map((row) => Math.max(...row.map((i) => sizes[i].d)));
    const islands = Math.ceil(cols / 2);
    const studioW = cols * DESK_W + islands * AISLE + 0.6;
    const deskRows = Math.ceil(n / cols);
    const base = studioW + CLUSTER_W + 0.4;
    // La barra va contra la pared del fondo si la fila de salas le deja sitio (o si no hay salas).
    const spare = rowsOfRooms.length === 1 ? Math.max(base, ...rowW) - rowW[0] : 0;
    const barAbove = spare >= BAR_W;
    const loungeD = (barAbove ? 0 : BAR_D + 0.2) + clusters * CLUSTER_D;
    const lowerD = Math.max(deskRows * DESK_D + 0.7, loungeD);
    const w = Math.max(base, ...rowW);
    const d = rowD.reduce((sum, v) => sum + v + PASSAGE, 0) + (rowsOfRooms.length ? 0 : 0.5) + lowerD + 0.3;
    return { cols, rowsOfRooms, rowW, rowD, lane, deskRows, studioW, barAbove, lowerD, w, d, score: w + d + Math.abs(w - d * 1.15) * 0.35 };
  };
  let best = layout(1, Math.max(1, rooms.length));
  for (let cols = 1; cols <= Math.max(1, Math.min(8, n)); cols++) {
    for (let perRow = 1; perRow <= Math.max(1, rooms.length); perRow++) {
      const next = layout(cols, perRow);
      if (next.score < best.score - 1e-6) best = next;
    }
  }
  const { cols, rowsOfRooms, rowW, rowD, lane, deskRows, studioW, barAbove, lowerD, w, d } = best;

  // Salas, de la fila del fondo a la más cercana al estudio.
  const plans: RoomPlan[] = [];
  let y = 0;
  const lower = rowD.reduce((sum, v) => sum + v + PASSAGE, 0) + (rowsOfRooms.length ? 0 : 0.5);
  const main = rowsOfRooms.length ? lower - PASSAGE / 2 : 0.4;
  rowsOfRooms.forEach((row, r) => {
    const corridor = y + rowD[r] + PASSAGE / 2;
    let x = r > 0 ? lane : 0;
    // Las filas de atrás bajan al pasillo principal por el paso lateral.
    const via = r < rowsOfRooms.length - 1 ? [{ x: lane / 2, y: corridor }, { x: lane / 2, y: main }] : [];
    for (const i of row) {
      const { plan, items: furniture, rug, glow } = layRoom(rooms[i], x, y + rowD[r] - sizes[i].d, kinds[i], accents[i], corridor, via, r > 0 || rowD[r] > sizes[i].d + 0.1);
      plans.push(plan);
      items.push(...furniture);
      rugs.push(rug);
      glows.push(glow);
      x += sizes[i].w;
    }
    // Cierre de la última sala de la fila, si no llega a la pared.
    items.push({ id: `row${r}:end`, kind: 'glass', x, y, w: 0.05, d: rowD[r], h: 1.7, face: 'x' });
    y += rowD[r] + PASSAGE;
  });

  // Estudio: parejas de escritorios separadas por pasillos.
  const desks: Record<string, Spot> = {};
  const colX = (c: number) => 0.6 + c * DESK_W + Math.floor(c / 2) * AISLE;
  const aisleX = (c: number) => colX(c - (c % 2)) + (c % 2 || c === cols - 1 ? (c % 2 ? 2 : 1) * DESK_W + AISLE / 2 - 0.1 : -0.25);
  const studioTop = lower + Math.max(0, (lowerD - deskRows * DESK_D - 0.7) / 2) + 0.35;
  bots.forEach((bot, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const x = colX(c), top = studioTop + r * DESK_D;
    const dx = x + 0.2, dy = top + 1.25;
    items.push({ id: `desk:${bot.id}`, kind: 'desk', x: dx, y: dy, w: 2.05, d: 0.92, h: 0.6, tone: bot.color, botId: bot.id, variant: hash(bot.id) % 4 });
    items.push({ id: `chair:${bot.id}`, kind: 'chair', x: dx + 1, y: dy - 0.86, w: 0.6, d: 0.32, h: 0.98, variant: 0 });
    const lane_ = top + 0.12;
    desks[bot.id] = { x: dx + 1.3, y: dy - 0.36, z: 0.25, exit: [{ x: dx + 1.3, y: lane_ }, { x: aisleX(c), y: lane_ }, { x: aisleX(c), y: main }] };
  });
  // Huecos de la última fila: verde y luz en vez de escritorios vacíos.
  for (let i = n; n > 0 && i < cols * deskRows; i++) {
    const x = colX(i % cols), top = studioTop + Math.floor(i / cols) * DESK_D;
    items.push({ id: `fill${i}:planter`, kind: 'planter', x: x + 0.35, y: top + 1.4, w: 1.6, d: 0.5, h: 1.1, variant: i % 3 });
  }
  for (let c = 0; c < cols; c += 2) {
    const wide = Math.min(2, cols - c) * DESK_W;
    rugs.push({ x: colX(c) - 0.05, y: studioTop + 0.25, w: wide - 0.1, d: deskRows * DESK_D - 0.2, r: 0.18, tone: 'stone' });
    for (let r = 0; r < deskRows; r++) glows.push({ x: colX(c) + wide / 2, y: studioTop + r * DESK_D + 1.3, r: wide * 0.42 + 0.9, k: 0.62 });
  }

  // Zona común, a la derecha del estudio y repartida en todo el alto.
  const lx = w - CLUSTER_W + 0.1;
  const spine = Math.max(studioW - 0.15, lx - 0.25);
  const exit = (p: Point): Point[] => [{ x: spine, y: p.y }, { x: spine, y: main }];
  const loungeSeats: Spot[][] = [];
  let ly = lower + 0.1;
  const spaceForBar = barAbove ? 0 : BAR_D + 0.2;
  const bar = barAbove
    ? layBar(w - Math.min(w - rowW.at(-1)!, BAR_W + 0.6) + 0.1, 0, stools, true, (p) => [{ x: p.x, y: main }])
    : layBar(lx + 0.6, rowsOfRooms.length ? ly : 0.02, stools, rowsOfRooms.length === 0, exit);
  items.push(...bar.items);
  glows.push(bar.glow);
  ly += spaceForBar;
  const free = Math.max(0, (lowerD - spaceForBar - clusters * CLUSTER_D) / (clusters + 1));
  for (let i = 0; i < clusters; i++) {
    ly += free;
    const cluster = layCluster(i, lx, ly, exit);
    items.push(...cluster.items);
    rugs.push(cluster.rug);
    glows.push(cluster.glow);
    loungeSeats.push(cluster.seats);
    ly += CLUSTER_D;
  }
  // Reparto: primero un par en cada sofá, luego la barra, para que no se apiñen en una esquina.
  const seatOrder: Spot[] = [];
  for (let k = 0; k < CLUSTER_SEATS; k++) {
    for (const seats of loungeSeats) seatOrder.push(seats[k]);
    if (k % 2 === 1 || k === 0) seatOrder.push(...bar.seats.splice(0, 1));
  }
  seatOrder.push(...bar.seats);
  const lounge = Object.fromEntries(bots.map((bot, i) => [bot.id, seatOrder[i]]));

  // Hueco de la fila de salas que no ocupa nadie: biblioteca y plantas contra la pared.
  if (rowsOfRooms.length) {
    const from = rowW.at(-1)! + 0.4, to = barAbove ? w - BAR_W - 0.6 : w - 0.4;
    if (rowsOfRooms.length === 1 && to - from > 1.6) {
      const len = Math.min(2.8, to - from - 0.2);
      items.push({ id: 'library', kind: 'shelf', x: from, y: 0.08, w: len, d: 0.4, h: 1.75, variant: 2 });
      if (to - from > 3.8) items.push({ id: 'library:plant', kind: 'plant', x: from + len + 0.35, y: 0.35, w: 0.66, d: 0.66, h: 1.45, variant: 0 });
    }
    if (barAbove) items.push({ id: 'corner:plant', kind: 'plant', x: w - 0.95, y: rowD[0] - 1.1, w: 0.66, d: 0.66, h: 1.45, variant: 1 });
  }

  const windows: OfficePlan['windows'] = [];
  const glaze = (side: 'x' | 'y', from: number, to: number) => {
    const count = Math.floor((to - from) / 2.9);
    const gap = count ? (to - from - count * 2.3) / (count + 1) : 0;
    for (let i = 0; i < count; i++) windows.push({ side, from: from + gap + i * (2.3 + gap), len: 2.3 });
  };
  if (rowsOfRooms.length) glaze('x', 0.6, rowD[0] - 0.4);
  glaze('x', rowsOfRooms.length ? rowD[0] + 0.5 : 0.4, d - 0.3);
  if (!rowsOfRooms.length) glaze('y', 0.4, lx + 0.4);

  return { w, d, wall: WALL, rooms: plans, desks, lounge, items, rugs, glows, windows };
}
