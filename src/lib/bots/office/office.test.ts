// 1.0.38 · Oficina: el plano sale de los bots y salas que haya, cada bot va donde dice su estado y nadie se pinta
// delante de lo que lo tapa.
import { describe, expect, it } from 'vitest';
import type { BotLive, BotRoom, BotSummary, BotTask } from '../api';
import type { BuddyColor } from '../buddy';
import { MAX_ZOOM, centerOn, clampCamera, fitCamera, planBounds, zoomAt } from './camera';
import { behind, botBox, botLayer, depthSort, itemLayer, overlaps, project, type Box, type Point } from './iso';
import { officeState, route, spotFor, type RoomRun } from './placement';
import { ROOM_KINDS, planOffice, type Item, type OfficePlan, type Spot } from './plan';

const people = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `b${i}`, color: 'lagoon' as BuddyColor }));
const teams = (...sizes: number[]) => sizes.map((members, i) => ({ id: `sala-${i}`, members }));
const OFFICES: [string, OfficePlan][] = [
  ['vacía', planOffice([], [])],
  ['un bot', planOffice(people(1), [])],
  ['3 bots y 1 sala', planOffice(people(3), teams(2))],
  ['16 bots y 3 salas', planOffice(people(16), teams(4, 3, 5))],
  ['24 bots y 7 salas', planOffice(people(24), teams(2, 8, 3, 14, 4, 2, 6))],
];
/** Muebles que ocupan suelo; un taburete o una silla comparte sitio con quien se sienta. */
const SOLID = new Set<Item['kind']>(['desk', 'table', 'sofa', 'armchair', 'coffee', 'bar', 'shelf', 'credenza', 'planter', 'plant', 'lamp']);
const solid = (plan: OfficePlan) => plan.items.filter((i) => SOLID.has(i.kind));
const collide = (a: Box, b: Box) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.d - 1e-6 && b.y < a.y + a.d - 1e-6;

describe('plano', () => {
  it.each(OFFICES)('%s: todo cabe en la planta y ningún mueble pisa a otro', (_, plan) => {
    expect(plan.w).toBeGreaterThan(4);
    expect(plan.d).toBeGreaterThan(4);
    for (const item of plan.items) {
      expect(item.x, item.id).toBeGreaterThanOrEqual(-0.1);
      expect(item.y, item.id).toBeGreaterThanOrEqual(-0.1);
      expect(item.x + item.w, item.id).toBeLessThanOrEqual(plan.w + 0.1);
      expect(item.y + item.d, item.id).toBeLessThanOrEqual(plan.d + 0.1);
    }
    const all = solid(plan);
    const clashes = all.flatMap((a, i) => all.slice(i + 1).filter((b) => collide(a, b)).map((b) => `${a.id} × ${b.id}`));
    expect(clashes).toEqual([]);
    expect(new Set(plan.items.map((i) => i.id)).size).toBe(plan.items.length);
  });

  it.each(OFFICES)('%s: las salas no se solapan entre sí', (_, plan) => {
    const boxes = plan.rooms.map((r) => ({ x: r.x, y: r.y, w: r.w, d: r.d, h: 1 }));
    expect(boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => collide(a, b)))).toEqual([]);
  });

  it.each(OFFICES)('%s: hay un escritorio y un sitio de descanso por bot, sin apiñarse', (_, plan) => {
    const spots = [...Object.values(plan.desks), ...Object.values(plan.lounge), ...plan.rooms.flatMap((r) => [...r.seats, r.lead, r.focus])];
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) expect(Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y)).toBeGreaterThan(0.8);
    }
  });

  it('sin bots ni salas queda la zona común, sin escritorios', () => {
    const plan = OFFICES[0][1];
    expect([plan.desks, plan.lounge, plan.rooms]).toEqual([{}, {}, []]);
    expect(plan.items.some((i) => i.kind === 'desk')).toBe(false);
    expect(plan.items.some((i) => i.kind === 'sofa')).toBe(true);
    expect(plan.items.some((i) => i.kind === 'bar')).toBe(true);
  });

  it('con 3 bots la planta es recogida y con 16 crece a lo ancho y a lo largo', () => {
    const [small, large] = [OFFICES[2][1], OFFICES[3][1]];
    expect(Object.keys(small.desks)).toEqual(['b0', 'b1', 'b2']);
    expect(small.w * small.d).toBeLessThan(large.w * large.d * 0.6);
    for (const { w, d } of [small, large]) expect(Math.max(w / d, d / w)).toBeLessThan(1.8);
  });

  it('tres salas son tres salas distintas, con un asiento por miembro y siempre las mismas', () => {
    const plan = OFFICES[3][1];
    expect(new Set(plan.rooms.map((r) => r.kind))).toEqual(new Set(ROOM_KINDS));
    expect(new Set(plan.rooms.map((r) => r.accent)).size).toBe(3);
    expect(plan.rooms.map((r) => r.id)).toEqual(['sala-0', 'sala-1', 'sala-2']);
    plan.rooms.forEach((room, i) => expect(room.seats.length).toBeGreaterThanOrEqual([4, 3, 5][i]));
    const has = (kind: Item['kind'], room: string) => plan.items.some((i) => i.kind === kind && i.roomId === room);
    for (const room of plan.rooms) expect(has({ briefing: 'screen', strategy: 'board', atelier: 'shelf' }[room.kind] as Item['kind'], room.id)).toBe(true);
    expect(planOffice(people(16), teams(4, 3, 5))).toEqual(plan);
  });
});

describe('profundidad', () => {
  it.each(OFFICES)('%s: cada mueble se pinta después de los que tapa', (_, plan) => {
    const sorted = depthSort(plan.items);
    expect(sorted).toHaveLength(plan.items.length);
    const wrong: string[] = [];
    sorted.forEach((a, i) => sorted.slice(i + 1).forEach((b) => { if (overlaps(a, b) && behind(b, a) && !behind(a, b)) wrong.push(`${b.id} detrás de ${a.id}`); }));
    expect(wrong).toEqual([]);
  });

  it('un bot en su silla queda delante del respaldo y detrás de la mesa', () => {
    const plan = OFFICES[3][1], sorted = depthSort(plan.items);
    for (const [id, spot] of Object.entries(plan.desks)) {
      const layer = botLayer(sorted, spot.x, spot.y, spot.z);
      const of = (item: string) => itemLayer(sorted.findIndex((i) => i.id === item));
      expect(layer, id).toBeGreaterThan(of(`chair:${id}`));
      expect(layer, id).toBeLessThan(of(`desk:${id}`));
    }
  });

  it('nadie queda escondido tras el respaldo del sofá en el que se sienta', () => {
    const plan = OFFICES[3][1], sorted = depthSort(plan.items);
    for (const spot of Object.values(plan.lounge)) {
      const layer = botLayer(sorted, spot.x, spot.y, spot.z);
      sorted.forEach((item, i) => {
        if ((item.kind === 'sofa' || item.kind === 'armchair') && overlaps(botBox(spot.x, spot.y, spot.z), item) && behind(item, botBox(spot.x, spot.y, spot.z))) expect(layer, item.id).toBeGreaterThan(itemLayer(i));
      });
    }
  });

  it('de dos bots en el mismo hueco, el más cercano tapa al otro', () => {
    expect(botLayer([], 3, 3.4)).toBeGreaterThan(botLayer([], 3, 3));
  });
});

const summary = (id: string, task: Partial<BotTask> | null = null, extra: Partial<BotSummary> = {}) =>
  ({ bot: { id, name: id }, task: task && { id: `t-${id}`, botId: id, source: 'user', state: 'running', ...task }, last: null, queued: 0, turnsToday: 0, workDir: '', ...extra }) as BotSummary;
const live = (extra: Partial<BotLive> = {}): BotLive => ({ runId: 'r', messageId: 'm', items: [], approvals: {}, ...extra }) as BotLive;
const room = (id: string, memberIds: string[]): BotRoom => ({ id, name: id, memberIds, mode: 'team', createdAt: 1, updatedAt: 1, lastMessage: null }) as BotRoom;
const running = (currentBotId: string): RoomRun => ({ teamRun: { state: 'running', currentBotId } as RoomRun['teamRun'], leaderBusy: false, leaderMood: 'working' });

describe('del estado al sitio', () => {
  it('sin nada que hacer se descansa en la zona común', () => {
    const { places, counts } = officeState({ bots: [summary('a')], rooms: [room('s', ['a'])], live: {} });
    expect(places[0]).toMatchObject({ zone: 'lounge', active: false, signal: null });
    expect(counts).toEqual({ working: 0, needsYou: 0, teams: 0, resting: 1 });
  });

  it('un encargo propio lo lleva a su escritorio, con el monitor encendido', () => {
    const { places, counts } = officeState({ bots: [summary('a', {})], rooms: [], live: { a: live() } });
    expect(places[0]).toMatchObject({ zone: 'desk', active: true, mood: 'working' });
    expect(counts.working).toBe(1);
  });

  it('un encargo de equipo reúne a la sala y levanta a la pantalla a quien lleva el turno', () => {
    const rooms = [room('s', ['a', 'b'])];
    const bots = [summary('a', { source: 'room:s:team:r:turn:1' }), summary('b'), summary('c')];
    const state = officeState({ bots, rooms, live: { a: live({ roomId: 's' }) }, runs: { s: running('a') } });
    expect(state.places.map((p) => [p.zone, p.roomId, p.focus])).toEqual([['room', 's', true], ['room', 's', false], ['lounge', null, false]]);
    expect(state.rooms[0].tone).toBe('working');
    expect(state.counts.teams).toBe(1);
    const plan = planOffice(people(3).map((b, i) => ({ ...b, id: 'abc'[i] })), [{ id: 's', members: 2 }]);
    expect(spotFor(plan, state.places[0], rooms)).toBe(plan.rooms[0].focus);
    expect(spotFor(plan, state.places[1], rooms)).toBe(plan.rooms[0].seats[1]);
    expect(spotFor(plan, state.places[2], rooms)).toBe(plan.lounge.c);
  });

  it('un permiso, una pregunta y un error se distinguen y cuentan como «te necesita»', () => {
    const bots = [
      summary('a', { state: 'waiting', waitReason: 'permission' }),
      summary('b', { state: 'waiting', waitReason: 'fallback' }),
      summary('c', { state: 'review', error: 'x' }),
    ];
    const { places, counts } = officeState({ bots, rooms: [], live: { a: live({ approvals: { p: {} as never } }) } });
    expect(places.map((p) => p.signal)).toEqual(['permission', 'attention', 'error']);
    expect(places.every((p) => p.zone === 'desk')).toBe(true);
    expect(counts.needsYou).toBe(3);
  });

  it('con todo en pausa, quien no tiene encargo duerme en la zona común', () => {
    expect(officeState({ bots: [summary('a')], rooms: [], live: {}, globalPaused: true }).places[0]).toMatchObject({ zone: 'lounge', mood: 'paused' });
  });

  it('una sala borrada no deja a nadie sin sitio', () => {
    const { places } = officeState({ bots: [summary('a', { source: 'room:otra' })], rooms: [], live: {} });
    expect(places[0].zone).toBe('desk');
  });
});

/** Muebles que pisa un camino, sin contar lo que rodea al asiento de salida ni al de llegada. */
function crossed(points: Point[], items: Item[]) {
  const hits: string[] = [];
  const inset = 0.02;
  points.slice(1).forEach((b, i) => {
    const a = points[i];
    for (const item of items) {
      let from = 0, to = 1;
      for (const [p, q, lo, hi] of [[a.x, b.x, item.x, item.x + item.w], [a.y, b.y, item.y, item.y + item.d]]) {
        if (Math.abs(q - p) < 1e-9) { if (p <= lo + inset || p >= hi - inset) to = -1; continue; }
        const [t0, t1] = [(lo + inset - p) / (q - p), (hi - inset - p) / (q - p)].sort((m, n) => m - n);
        from = Math.max(from, t0);
        to = Math.min(to, t1);
      }
      if (from >= to) continue;
      const k = (from + to) / 2, x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k;
      if ([points[0], points.at(-1)!].every((p) => Math.hypot(p.x - x, p.y - y) > 0.9)) hits.push(item.id);
    }
  });
  return hits;
}

describe('paseos', () => {
  it.each(OFFICES.slice(1))('%s: de una zona a otra se va por los pasillos, sin atravesar muebles ni cristaleras', (_, plan) => {
    const walls = plan.items.filter((i) => i.kind === 'glass' || i.kind === 'rail').map((i) => ({ ...i, x: i.x - 0.03, y: i.y - 0.03, w: i.w + 0.06, d: i.d + 0.06 }));
    const items = [...solid(plan), ...walls];
    const seats: Spot[] = plan.rooms.flatMap((r) => [...r.seats, r.focus]);
    const desks = Object.values(plan.desks), lounge = Object.values(plan.lounge);
    const wrong = new Set<string>();
    desks.forEach((desk, i) => {
      for (const to of [lounge[i], ...seats]) for (const way of [route(desk, to), route(to, desk)]) for (const id of crossed(way, items)) wrong.add(id);
    });
    expect([...wrong]).toEqual([]);
  });

  it('empieza y acaba donde debe, también si cambia de idea a medio camino', () => {
    const plan = OFFICES[2][1], { b0 } = plan.desks, to = plan.lounge.b0;
    for (const here of [undefined, { x: 3, y: 5 }]) {
      const way = route(b0, to, here);
      expect(way[0]).toEqual(here ?? { ...b0 });
      expect(way.at(-1)).toEqual({ x: to.x, y: to.y });
    }
  });
});

describe('cámara', () => {
  const view = { w: 1100, h: 850 };
  it.each(OFFICES)('%s: el encuadre inicial enseña la planta entera', (_, plan) => {
    const b = planBounds(plan), c = fitCamera(b, view);
    expect(b.x * c.k + c.x).toBeGreaterThanOrEqual(0);
    expect((b.x + b.w) * c.k + c.x).toBeLessThanOrEqual(view.w);
    expect(b.y * c.k + c.y).toBeGreaterThanOrEqual(0);
    expect((b.y + b.h) * c.k + c.y).toBeLessThanOrEqual(view.h);
  });
  it('el zoom deja quieto lo que hay bajo el puntero y tiene tope', () => {
    const from = { x: 40, y: 60, k: 1 }, at = { x: 300, y: 200 };
    const to = zoomAt(from, at, 1.6, 0.2);
    expect((at.x - to.x) / to.k).toBeCloseTo((at.x - from.x) / from.k);
    expect((at.y - to.y) / to.k).toBeCloseTo((at.y - from.y) / from.k);
    expect([zoomAt(from, at, 99, 0.2).k, zoomAt(from, at, 0, 0.2).k]).toEqual([MAX_ZOOM, 0.2]);
  });
  it('la planta no se pierde de vista y un punto se puede centrar', () => {
    const b = planBounds(OFFICES[2][1]);
    const lost = clampCamera({ x: 1e6, y: -1e6, k: 1 }, b, view);
    expect(lost.x + b.x).toBeCloseTo(view.w / 2);
    expect(lost.y + b.y + b.h).toBeCloseTo(view.h / 2);
    const p = project(4, 3), c = centerOn(p, 2, view);
    expect([p.x * c.k + c.x, p.y * c.k + c.y]).toEqual([view.w / 2, view.h / 2]);
  });
});
