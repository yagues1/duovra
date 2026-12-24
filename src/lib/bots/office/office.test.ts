// 1.0.38 · Oficina: el plano sale de los bots y salas que haya, cada bot va donde dice su estado y nadie se pinta
// delante de lo que lo tapa.
import { describe, expect, it } from 'vitest';
import type { BotLive, BotRoom, BotSummary, BotTask } from '../api';
import type { BuddyColor } from '../buddy';
import { MAX_ZOOM, centerOn, clampCamera, coreBounds, fitCamera, planBounds, spotsOf, stick, stickAll, zoomAt } from './camera';
import { bodyPoint, handsOn, toBody } from './body';
import { facingOf, isBack, regard, type Facing } from './facing';
import { behind, botBox, botLayer, depthSort, itemLayer, overlaps, project, type Box, type Point } from './iso';
import { liveStations, midway, officeState, route, seatResting, spotFor, type RoomRun } from './placement';
import { ROOM_KINDS, bodyBoxes, planOffice, type Item, type OfficePlan, type RestSpot, type Spot } from './plan';
import { placeCard, type Rect } from './popover';
import { effortOf, faceAt, poseOf, powerOf } from './pose';
import { CLEAR, WORK_AREA, deskDecor, seatsAlong, tableDecor } from './tabletop';

const people = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `b${i}`, color: 'lagoon' as BuddyColor }));
const teams = (...sizes: number[]) => sizes.map((members, i) => ({ id: `sala-${i}`, members }));
const OFFICES: [string, OfficePlan][] = [
  ['vacía', planOffice([], [])],
  ['un bot', planOffice(people(1), [])],
  ['3 bots y 1 sala', planOffice(people(3), teams(2))],
  ['5 bots y 1 sala', planOffice(people(5), teams(3))],
  ['14 bots y 3 salas', planOffice(people(14), teams(4, 3, 2))],
  ['16 bots y 3 salas', planOffice(people(16), teams(4, 3, 5))],
  ['24 bots y 7 salas', planOffice(people(24), teams(2, 8, 3, 14, 4, 2, 6))],
];
/** Muebles que ocupan suelo; un taburete o una silla comparte sitio con quien se sienta. */
const SOLID = new Set<Item['kind']>(['desk', 'table', 'sofa', 'armchair', 'coffee', 'bar', 'shelf', 'credenza', 'planter', 'plant', 'lamp', 'arcade', 'pingpong', 'console', 'boardgame', 'gameshelf', 'bench', 'slats']);
/** La caja de un sofá es solo su respaldo, para ordenar bien a quien se sienta; aquí cuenta entero. */
const solid = (plan: OfficePlan) => plan.items.filter((i) => SOLID.has(i.kind)).map((i) => (i.kind === 'sofa' || i.kind === 'armchair' ? { ...i, d: 1.02 } : i));
const named = (name: string) => OFFICES.find(([n]) => n === name)![1];
const layered = (plan: OfficePlan) => depthSort(plan.items, spotsOf(plan).flatMap(bodyBoxes));
const LARGE = named('16 bots y 3 salas');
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

  it.each(OFFICES)('%s: las salas y las zonas comunes no se solapan, y hay siempre juegos y cafetería', (_, plan) => {
    expect(plan.commons.map((c) => c.zone).sort()).toEqual(['cafe', 'games']);
    const boxes = [...plan.rooms, ...plan.commons].map((r) => ({ x: r.x, y: r.y, w: r.w, d: r.d, h: 1 }));
    expect(boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => collide(a, b)))).toEqual([]);
  });

  it.each(OFFICES)('%s: cada estancia se cierra con tabiques y se entra por su puerta', (_, plan) => {
    const doors = plan.items.filter((i) => i.kind === 'door');
    for (const area of [...plan.rooms, ...plan.commons]) {
      const own = doors.filter((d) => d.x + d.w / 2 >= area.x - 0.1 && d.x + d.w / 2 <= area.x + area.w + 0.1 && d.y + d.d / 2 >= area.y - 0.1 && d.y + d.d / 2 <= area.y + area.d + 0.1);
      expect(own.length).toBeGreaterThan(0);
    }
    expect(doors).toHaveLength(plan.rooms.length + plan.commons.length);
  });

  it.each(OFFICES)('%s: hay un escritorio por bot y sitio para que descansen todos, sin apiñarse', (_, plan) => {
    expect(plan.rest.length).toBeGreaterThanOrEqual(Object.keys(plan.desks).length);
    expect(new Set(plan.rest.map((s) => s.zone)).size).toBe(2);
    expect(new Set(plan.rest.map((s) => s.id)).size).toBe(plan.rest.length);
    const spots = spotsOf(plan);
    const tight: string[] = [];
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) if (Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y) <= 0.65) tight.push(`${JSON.stringify(spots[i])} ${JSON.stringify(spots[j])}`);
    }
    expect(tight).toEqual([]);
  });

  it.each(OFFICES)('%s: quien juega o se sienta tiene delante el mueble que usa', (_, plan) => {
    for (const spot of plan.rest.filter((s) => s.zone === 'games')) {
      const game = plan.items.find((i) => i.station === spot.station);
      expect(game, spot.id).toBeDefined();
      const near = Math.hypot(spot.x - Math.min(Math.max(spot.x, game!.x), game!.x + game!.w), spot.y - Math.min(Math.max(spot.y, game!.y), game!.y + game!.d));
      expect(near, spot.id).toBeLessThan(1.6);
    }
  });

  it('sin bots ni salas quedan las zonas comunes, sin escritorios', () => {
    const plan = named('vacía');
    expect([plan.desks, plan.rooms]).toEqual([{}, []]);
    for (const [kind, there] of [['desk', false], ['sofa', true], ['bar', true], ['pingpong', true], ['arcade', true]] as const) expect(plan.items.some((i) => i.kind === kind), kind).toBe(there);
  });

  it('con 5 bots la planta es recogida y con 14 crece a lo ancho y a lo largo', () => {
    const [small, large] = [named('5 bots y 1 sala'), named('14 bots y 3 salas')];
    expect(Object.keys(small.desks)).toEqual(['b0', 'b1', 'b2', 'b3', 'b4']);
    expect(small.w * small.d).toBeLessThan(large.w * large.d * 0.75);
    for (const { w, d } of [small, large]) expect(Math.max(w / d, d / w)).toBeLessThan(1.6);
  });

  it('tres salas son tres salas distintas, con un asiento por miembro y siempre las mismas', () => {
    const plan = LARGE;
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
    const sorted = layered(plan);
    expect(sorted).toHaveLength(plan.items.length);
    const wrong: string[] = [];
    sorted.forEach((a, i) => sorted.slice(i + 1).forEach((b) => { if (overlaps(a, b) && behind(b, a) && !behind(a, b)) wrong.push(`${b.id} detrás de ${a.id}`); }));
    expect(wrong).toEqual([]);
  });

  it('un bot en su silla queda delante de la mesa y del asiento, y detrás de su respaldo', () => {
    const plan = LARGE, sorted = layered(plan);
    for (const [id, spot] of Object.entries(plan.desks)) {
      const layer = botLayer(sorted, spot.x, spot.y, spot.z);
      const of = (item: string) => itemLayer(sorted.findIndex((i) => i.id === item));
      expect(layer, id).toBeGreaterThan(of(`chair:${id}`));
      expect(layer, id).toBeGreaterThan(of(`desk:${id}`));
      expect(layer, id).toBeLessThan(of(`backrest:${id}`));
    }
  });

  it.each(OFFICES)('%s: nadie queda escondido tras el mueble en el que se sienta o juega', (_, plan) => {
    const sorted = layered(plan), wrong: string[] = [];
    for (const spot of spotsOf(plan)) {
      const box = botBox(spot.x, spot.y, spot.z), layer = botLayer(sorted, spot.x, spot.y, spot.z);
      sorted.forEach((item, i) => { if (overlaps(box, item) && behind(item, box) && !behind(box, item) && layer < itemLayer(i)) wrong.push(`${item.id} tapa a ${spot.x},${spot.y}`); });
    }
    expect(wrong).toEqual([]);
  });

  it('de dos bots en el mismo hueco, el más cercano tapa al otro', () => {
    expect(botLayer([], 3, 3.4)).toBeGreaterThan(botLayer([], 3, 3));
  });
});

const middle = (i: Item): Point => ({ x: i.x + i.w / 2, y: i.y + i.d / 2 });
const nearest = (plan: OfficePlan, spot: Spot, ...kinds: Item['kind'][]) =>
  plan.items.filter((i) => kinds.includes(i.kind)).sort((a, b) => Math.hypot(middle(a).x - spot.x, middle(a).y - spot.y) - Math.hypot(middle(b).x - spot.x, middle(b).y - spot.y))[0];

describe('orientación', () => {
  it('cada paso mira hacia donde avanza, y quieto conserva la mirada', () => {
    for (const [dx, dy, face] of [[1, 0, 'se'], [-1, 0, 'nw'], [0, 1, 'sw'], [0, -1, 'ne'], [2, 1, 'se'], [-1, -3, 'ne']] as [number, number, Facing][]) expect(facingOf(dx, dy)).toBe(face);
    expect(facingOf(0, 0, 'ne')).toBe('ne');
  });

  it.each(OFFICES)('%s: en el escritorio se mira de frente al monitor propio', (_, plan) => {
    for (const [id, spot] of Object.entries(plan.desks)) {
      const desk = plan.items.find((i) => i.id === `desk:${id}`)!;
      expect(regard(spot, spot.face, { x: spot.x, y: desk.y }), id).toBeGreaterThan(0.99);
      expect(isBack(spot.face), id).toBe(true);
    }
  });

  it.each(OFFICES)('%s: en una sala todos miran a la mesa y a su portátil, y quien lleva el turno a la pantalla', (_, plan) => {
    for (const room of plan.rooms) {
      const inside = plan.items.filter((i) => i.roomId === room.id), table = inside.find((i) => i.kind === 'table')!;
      for (const seat of [...room.seats, room.lead]) {
        // Lo que tiene justo delante es la mesa: ni un lateral ni la pared.
        const edge = { x: Math.min(Math.max(seat.x, table.x), table.x + table.w), y: Math.min(Math.max(seat.y, table.y), table.y + table.d) };
        expect(regard(seat, seat.face, edge), room.id).toBeGreaterThan(0.9);
        if (!seat.laptop) continue;
        const laptop = plan.items.find((i) => i.id === seat.laptop)!;
        expect(laptop).toMatchObject({ kind: 'laptop', look: seat.face });
        expect(regard(seat, seat.face, middle(laptop)), laptop.id).toBeGreaterThan(0.99);
        expect(collide(laptop, table), laptop.id).toBe(true);
      }
      for (const wall of inside.filter((i) => i.kind === 'screen' || i.kind === 'board')) expect(regard(room.focus, room.focus.face, middle(wall)), wall.id).toBeGreaterThan(0.5);
      expect(regard(room.focus, room.focus.face, middle(table)), 'tampoco da la espalda a la mesa').toBeGreaterThan(0);
    }
  });

  it.each(OFFICES)('%s: cada asiento de la mesa tiene su propio portátil', (_, plan) => {
    const laptops = plan.rooms.flatMap((r) => [...r.seats, r.lead].flatMap((s) => s.laptop ?? []));
    expect(new Set(laptops).size).toBe(laptops.length);
    expect(laptops).toHaveLength(plan.items.filter((i) => i.kind === 'laptop').length);
    for (const room of plan.rooms) expect(room.lead.laptop, room.id).toBeDefined();
  });

  it.each(OFFICES)('%s: recreativas, tele y barra se usan de frente; la charla, hacia la mesa baja', (_, plan) => {
    for (const spot of plan.rest) {
      const game = spot.zone === 'games' ? plan.items.find((i) => i.station === spot.station)! : null;
      if (spot.activity === 'arcade' || spot.activity === 'console') expect(spot.face, spot.id).toBe('nw');
      if (game) expect(regard(spot, spot.face, middle(game)), spot.id).toBeGreaterThan(0.7);
      if (spot.id.startsWith('cafe:bar')) expect(regard(spot, spot.face, { x: spot.x, y: nearest(plan, spot, 'bar').y }), spot.id).toBeGreaterThan(0.99);
      if (spot.id.startsWith('cafe:sofa')) expect(regard(spot, spot.face, middle(nearest(plan, spot, 'coffee'))), spot.id).toBeGreaterThan(0.2);
    }
  });

  it.each(OFFICES)('%s: en el ping-pong y el ajedrez los rivales se miran a la cara', (_, plan) => {
    const duos = plan.rest.filter((s) => s.duo), tables = [...new Set(duos.map((s) => s.station))];
    expect(tables.length).toBeGreaterThan(0);
    for (const station of tables) {
      const [a, b] = duos.filter((s) => s.station === station);
      expect(regard(a, a.face, b), station).toBeGreaterThan(0.99);
      expect(regard(b, b.face, a), station).toBeGreaterThan(0.99);
    }
  });

  it('en la zona común no están todos en fila mirando al mismo lado', () => {
    for (const zone of ['games', 'cafe'] as const) expect(new Set(LARGE.rest.filter((s) => s.zone === zone).map((s) => s.face)).size, zone).toBeGreaterThan(1);
  });

  it('quien necesita al usuario le enseña la cara sin dar la espalda a su pantalla', () => {
    const wants = { signal: 'permission' } as const;
    for (const [id, spot] of Object.entries(LARGE.desks)) {
      expect(isBack(faceAt(spot, wants)), id).toBe(false);
      expect(regard(spot, faceAt(spot, wants), middle(LARGE.items.find((i) => i.id === `desk:${id}`)!)), id).toBeGreaterThan(0);
    }
    for (const seat of LARGE.rooms.flatMap((r) => r.seats.filter((s) => s.laptop))) {
      expect(regard(seat, faceAt(seat, wants), middle(LARGE.items.find((i) => i.id === seat.laptop)!))).toBeGreaterThanOrEqual(-1e-9);
    }
    expect(faceAt(LARGE.desks.b0, { signal: null })).toBe('ne');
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
    const rest = seatResting(plan, ['c']);
    expect(spotFor(plan, state.places[0], rooms, rest)).toBe(plan.rooms[0].focus);
    expect(spotFor(plan, state.places[1], rooms, rest)).toBe(plan.rooms[0].seats[1]);
    expect(spotFor(plan, state.places[2], rooms, rest)).toBe(rest.c);
  });

  it('un permiso, una pregunta y un error se distinguen y cuentan como «te necesita», pero «sin cuota» queda aparte', () => {
    const bots = [
      summary('a', { state: 'waiting', waitReason: 'permission' }),
      summary('b', { state: 'waiting', waitReason: 'fallback' }),
      summary('c', { state: 'review', error: 'x' }),
      summary('d', { state: 'waiting', waitReason: 'quota', resumeAt: null }),
      summary('e', { state: 'waiting', waitReason: 'quota', resumeAt: Date.now() + 3600_000 }),
    ];
    const { places, counts } = officeState({ bots, rooms: [], live: { a: live({ approvals: { p: {} as never } }) } });
    expect(places.map((p) => p.signal)).toEqual(['permission', 'attention', 'error', 'quota', 'quota']);
    expect(places.every((p) => p.zone === 'desk')).toBe(true);
    expect(counts.needsYou).toBe(3);
  });

  it('un permiso vivo manda sobre la tarea que esperaba cuota', () => {
    const bots = [summary('a', { state: 'waiting', waitReason: 'quota', resumeAt: null })];
    const asking = officeState({ bots, rooms: [], live: { a: live({ approvals: { p: {} as never } }) } });
    expect([asking.places[0].signal, asking.counts.needsYou]).toEqual(['permission', 1]);
    const working = officeState({ bots, rooms: [], live: { a: live() } });
    expect([working.places[0].signal, working.counts.working]).toEqual([null, 1]);
  });

  it('una sala en pausa por cuota sigue reunida sin pedir nada al usuario', () => {
    const rooms = [room('s', ['a', 'b'])];
    const paused = (pauseReason: string): RoomRun => ({ teamRun: { state: 'paused', pauseReason, currentBotId: 'a' } as RoomRun['teamRun'], leaderBusy: false, leaderMood: 'paused' });
    const at = (pauseReason: string, needy = false) => officeState({
      bots: [summary('a', { source: 'room:s:team:r:turn:1', state: 'waiting', waitReason: 'quota', resumeAt: null }), summary('b')],
      rooms, live: needy ? { b: live({ roomId: 's', approvals: { p: {} as never } }) } : {}, runs: { s: paused(pauseReason) },
    });
    const quota = at('quota');
    expect([quota.rooms[0].tone, quota.counts.needsYou, quota.counts.teams]).toEqual(['quota', 0, 1]);
    expect(quota.places.map((p) => p.zone)).toEqual(['room', 'room']);
    expect(at('question').rooms[0].tone).toBe('waiting');
    expect(at('quota', true).rooms[0].tone).toBe('waiting');
  });

  it('con todo en pausa, quien no tiene encargo duerme en la zona común', () => {
    expect(officeState({ bots: [summary('a')], rooms: [], live: {}, globalPaused: true }).places[0]).toMatchObject({ zone: 'lounge', mood: 'paused' });
  });

  it('una sala borrada no deja a nadie sin sitio', () => {
    const { places } = officeState({ bots: [summary('a', { source: 'room:otra' })], rooms: [], live: {} });
    expect(places[0].zone).toBe('desk');
  });
});

describe('del estado al gesto', () => {
  const step = (kind: string, status = 'running') => ({ id: kind, kind, status }) as unknown as BotLive['items'][number];
  const at = (task: Partial<BotTask> | null, turn?: Partial<BotLive>) => officeState({ bots: [summary('a', task)], rooms: [], live: turn ? { a: live(turn) } : {} }).places[0];

  it('teclea al escribir o usar herramientas y se para a pensar cuando razona', () => {
    expect([effortOf(undefined), effortOf(live()), effortOf(live({ items: [step('reasoning')] }))]).toEqual(['thinking', 'thinking', 'thinking']);
    expect([effortOf(live({ items: [step('reasoning', 'done'), step('text')] })), effortOf(live({ items: [step('command'), step('reasoning', 'done')] }))]).toEqual(['typing', 'typing']);
    const typing = at({}, { items: [step('command')] }), thinking = at({}, { items: [step('reasoning')] });
    expect([poseOf(typing), powerOf(typing)]).toEqual(['type', 'on']);
    expect([poseOf(thinking), powerOf(thinking)]).toEqual(['think', 'think']);
  });

  it('con un permiso pendiente levanta la mano, con un fallo se le nota y sin cuota descansa sin levantar la mano', () => {
    const asks = at({ state: 'waiting', waitReason: 'permission' }, { approvals: { p: {} as never } }), fails = at({ state: 'review', error: 'x' });
    const quota = at({ state: 'waiting', waitReason: 'quota', resumeAt: null });
    expect([poseOf(asks), powerOf(asks)]).toEqual(['ask', 'ask']);
    expect([poseOf(fails), powerOf(fails)]).toEqual(['fail', 'fail']);
    expect([poseOf(quota), powerOf(quota)]).toEqual(['rest', 'off']);
    expect(faceAt(LARGE.desks.b0, quota)).toBe(LARGE.desks.b0.face);
  });

  it('en la sala, quien lleva el turno presenta y los demás siguen desde el portátil; libres, juegan', () => {
    const rooms = [room('s', ['a', 'b'])];
    const { places } = officeState({ bots: [summary('a', { source: 'room:s:team:r:turn:1' }), summary('b')], rooms, live: { a: live({ roomId: 's', items: [step('text')] }) }, runs: { s: running('a') } });
    expect(places.map((p) => poseOf(p))).toEqual(['present', 'type']);
    expect(powerOf(places[1])).toBe('watch');
    const free = at(null);
    expect(powerOf(free)).toBe('off');
    expect([null, 'pingpong', 'arcade', 'console', 'board', 'coffee', 'read', 'chat'].map((a) => poseOf(free, a as RestSpot['activity'] | null))).toEqual(['rest', 'paddle', 'joystick', 'pad', 'board', 'cup', 'book', 'chat']);
  });
});

describe('descanso', () => {
  const plan = named('14 bots y 3 salas');
  const ids = (n: number) => people(n).map((b) => b.id);
  const alone = (rest: Record<string, RestSpot>) => Object.values(rest).filter((s) => s.duo && !Object.values(rest).some((o) => o !== s && o.station === s.station));

  it.each([2, 3, 4, 5, 8, 14])('%i ociosos se reparten entre la Sala de Juegos y la Cafetería, cada uno en su sitio', (n) => {
    const rest = seatResting(plan, ids(n));
    const spots = Object.values(rest);
    expect(Object.keys(rest)).toHaveLength(n);
    expect(new Set(spots.map((s) => s.id)).size).toBe(n);
    if (n > 2) expect(new Set(spots.map((s) => s.zone)).size).toBe(2);
    expect(alone(rest)).toEqual([]);
  });

  it('nadie empieza solo una partida de dos', () => {
    expect(Object.values(seatResting(plan, ['a']))[0].duo).toBeFalsy();
  });

  it('cada uno conserva su sitio aunque otros se vayan a trabajar', () => {
    const before = seatResting(plan, ids(6));
    const after = seatResting(plan, ids(6).filter((id) => id !== 'b2'), before);
    expect(after).toEqual(Object.fromEntries(Object.entries(before).filter(([id]) => id !== 'b2')));
  });

  it('si se va su pareja, el que queda busca otro plan', () => {
    const before = seatResting(plan, ['a', 'b']);
    expect(before.a.activity).toBe('pingpong');
    const after = seatResting(plan, ['a'], before);
    expect(after.a.duo).toBeFalsy();
    expect(seatResting(plan, ['a'], after)).toEqual(after);
  });

  it('un juego de dos solo se anima con los dos', () => {
    const { a, b } = seatResting(plan, ['a', 'b']);
    expect([...liveStations({ a, b })]).toEqual(['games:pingpong']);
    expect([...liveStations({ a })]).toEqual([]);
  });
});

/** Muebles que pisa un camino, sin contar lo que rodea al asiento de salida ni al de llegada. */
function crossed(points: Point[], items: Item[]) {
  const hits: string[] = [];
  const inset = 0.02;
  points.slice(1).forEach((b, i) => {
    const a = points[i];
    const [x0, x1, y0, y1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
    for (const item of items) {
      if (x1 <= item.x || x0 >= item.x + item.w || y1 <= item.y || y0 >= item.y + item.d) continue;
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
  it.each(OFFICES.slice(1))('%s: de una zona a otra se va por puertas y pasillos, sin atravesar muebles ni tabiques', (_, plan) => {
    const walls = plan.items.filter((i) => i.kind === 'glass' || i.kind === 'rail' || i.kind === 'wall').map((i) => ({ ...i, x: i.x - 0.03, y: i.y - 0.03, w: i.w + 0.06, d: i.d + 0.06 }));
    const items = [...solid(plan), ...walls];
    const desks = Object.values(plan.desks), seats: Spot[] = plan.rooms.flatMap((r) => [...r.seats, r.focus]);
    const wrong = new Set<string>();
    const walk = (from: Spot, to: Spot) => { for (const way of [route(from, to), route(to, from)]) for (const id of crossed(way, items)) wrong.add(id); };
    for (const desk of desks) for (const to of [...plan.rest, ...seats]) walk(desk, to);
    for (const from of plan.rest) for (const to of [...plan.rest, ...seats]) if (to !== from) walk(from, to);
    expect([...wrong]).toEqual([]);
  });

  it('empieza y acaba donde debe y no desanda lo andado', () => {
    const plan = LARGE;
    for (const to of plan.rest) {
      const way = route(plan.desks.b0, to);
      expect([way[0], way.at(-1)]).toEqual([{ x: plan.desks.b0.x, y: plan.desks.b0.y }, { x: to.x, y: to.y }]);
      way.slice(2).forEach((c, i) => {
        const [a, b] = [way[i], way[i + 1]];
        expect((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y), to.id).toBeGreaterThanOrEqual(-1e-9);
      });
    }
  });

  it('quien cambia de idea a medio camino sigue por donde se puede pasar', () => {
    const plan = LARGE;
    const items = [...solid(plan), ...plan.items.filter((i) => i.kind === 'glass' || i.kind === 'rail' || i.kind === 'wall')];
    const wrong = new Set<string>();
    for (const from of [plan.desks.b0, plan.rest[0], plan.rooms[0].seats[0]]) for (const to of [plan.desks.b9, plan.rest[2], plan.rooms[1].seats[1]]) {
      if (from === to) continue;
      const way = route(from, to);
      way.slice(1).forEach((b, leg) => {
        const a = way[leg], here = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        for (const then of [from, plan.desks.b5, plan.rest[4], plan.rooms[2].seats[0]]) {
          const again = route(midway(from, to, way, leg, here), then);
          expect(again[0]).toEqual(here);
          for (const id of crossed(again, items)) wrong.add(`${id} (tramo ${leg})`);
        }
      });
    }
    expect([...wrong]).toEqual([]);
  });
});

describe('ficha', () => {
  const area: Rect = { left: 60, top: 60, right: 750, bottom: 890 };
  const hud: Rect[] = [{ left: 560, top: 840, right: 750, bottom: 880 }];
  const hits = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const box = (p: { left: number; top: number; maxHeight?: number }, size: { w: number; h: number }): Rect => ({ left: p.left, top: p.top, right: p.left + size.w, bottom: p.top + Math.min(size.h, p.maxHeight ?? Infinity) });

  it('con sitio de sobra se abre debajo, centrada en lo que señala', () => {
    expect(placeCard({ left: 380, top: 200, right: 440, bottom: 260 }, { w: 272, h: 300 }, area, hud)).toMatchObject({ left: 274, top: 268, side: 'bottom' });
  });

  it('nunca pisa los controles ni se sale, esté donde esté el bot', () => {
    for (const h of [180, 340, 460]) for (let x = 60; x <= 690; x += 45) for (let y = 60; y <= 830; y += 45) {
      const size = { w: 272, h }, anchor = { left: x, top: y, right: x + 60, bottom: y + 60 };
      const at = placeCard(anchor, size, area, hud), card = box(at, size);
      expect(hud.some((r) => hits(r, card)), `${x},${y},${h}`).toBe(false);
      expect(card.left >= area.left && card.right <= area.right && card.top >= area.top && card.bottom <= area.bottom, `${x},${y},${h}`).toBe(true);
      expect(hits(card, anchor), `tapa al bot en ${x},${y},${h}`).toBe(false);
    }
  });

  it('si no cabe entera, se recorta y se desplaza por dentro', () => {
    const size = { w: 272, h: 900 };
    const at = placeCard({ left: 600, top: 700, right: 660, bottom: 760 }, size, area, hud);
    expect(at.maxHeight).toBeLessThanOrEqual(area.bottom - area.top);
    expect(hits(hud[0], box(at, size))).toBe(false);
  });
});

describe('cámara', () => {
  const view = { w: 1100, h: 850 };
  it.each(OFFICES)('%s: el encuadre inicial se acerca sin dejar a nadie fuera', (_, plan) => {
    for (const size of [view, { w: 690, h: 850 }]) {
      const core = coreBounds(plan), c = fitCamera(core, size);
      const people_ = spotsOf(plan);
      for (const spot of people_) {
        const p = project(spot.x, spot.y, 0.7), x = p.x * c.k + c.x, y = p.y * c.k + c.y;
        expect(x > 0 && x < size.w && y > 40 && y < size.h, `${spot.x},${spot.y}`).toBe(true);
      }
    }
  });
  it('el rótulo de una sala la acompaña al acercarse y calla cuando la sala queda fuera', () => {
    const room = { x: 2, y: 0, w: 8, d: 5 }, tag = project(6, 0, 2.7), size = { w: 800, h: 600 };
    expect(stick(tag, room, { x: 200, y: 200, k: 1 }, size)).toEqual({ x: 0, y: 0, shown: true });
    // Acercado al centro de la sala, su pared ya no se ve: el rótulo baja hasta el borde de la vista.
    const inside = centerOn(project(6, 3), 2.4, size), held = stick(tag, room, inside, size);
    expect(held.shown).toBe(true);
    expect((tag.y + held.y) * inside.k + inside.y).toBeGreaterThan(40);
    // Mirando a otra parte, no se queda flotando sobre la sala de al lado.
    expect(stick(tag, room, centerOn(project(16, 9), 2.4, size), size).shown).toBe(false);
  });
  it('de dos rótulos que coinciden solo queda el que está más en su sitio', () => {
    const size = { w: 800, h: 600 }, rooms = [{ x: 0, y: 0, w: 6, d: 5 }, { x: 0, y: 5, w: 6, d: 5 }];
    const tags = rooms.map((room, i) => ({ at: project(3, i * 5, 1.5 + i * 0.6), room }));
    const far = stickAll(tags, { x: 400, y: 200, k: 1 }, size);
    expect(far.map((m) => m.shown)).toEqual([true, true]);
    const close = tags.map((tag, i) => ({ ...tag, at: { x: 0, y: i * 10 } }));
    expect(stickAll(close, { x: 400, y: 60, k: 1 }, size).map((m) => m.shown)).toEqual([false, true]);
  });
  it('un rótulo al borde derecho no se corta', () => {
    const zone = { x: 5, y: 2, w: 6, d: 5 }, tag = project(11, 4.5, -0.6), view_ = { w: 800, h: 600 };
    const c = { x: 800 - (tag.x + 20), y: 100, k: 1 }, moved = stick(tag, zone, c, view_);
    expect(moved.shown).toBe(true);
    expect(tag.x + moved.x + c.x).toBeLessThanOrEqual(view_.w - 118);
  });
  it('el zoom deja quieto lo que hay bajo el puntero y tiene tope', () => {
    const from = { x: 40, y: 60, k: 1 }, at = { x: 300, y: 200 };
    const to = zoomAt(from, at, 1.6, 0.2);
    expect((at.x - to.x) / to.k).toBeCloseTo((at.x - from.x) / from.k);
    expect((at.y - to.y) / to.k).toBeCloseTo((at.y - from.y) / from.k);
    expect([zoomAt(from, at, 99, 0.2).k, zoomAt(from, at, 0, 0.2).k]).toEqual([MAX_ZOOM, 0.2]);
  });
  it('la planta no se pierde de vista y un punto se puede centrar', () => {
    const b = planBounds(named('3 bots y 1 sala'));
    const lost = clampCamera({ x: 1e6, y: -1e6, k: 1 }, b, view);
    expect(lost.x + b.x).toBeCloseTo(view.w / 2);
    expect(lost.y + b.y + b.h).toBeCloseTo(view.h / 2);
    const p = project(4, 3), c = centerOn(p, 2, view);
    expect([p.x * c.k + c.x, p.y * c.k + c.y]).toEqual([view.w / 2, view.h / 2]);
  });
});

describe('puestos con portátil', () => {
  const SIZES = [2, 3, 4, 6, 7, 9, 12, 14];
  /** Una sala de cada carácter y tamaño, y la oficina entera en la que cae. */
  const TABLES = ROOM_KINDS.flatMap((kind) => SIZES.map((members) => {
    let id = 0;
    while (planOffice([], [{ id: `mesa-${id}`, members }]).rooms[0].kind !== kind) id++;
    const plan = planOffice(people(members), [{ id: `mesa-${id}`, members }]), room = plan.rooms[0];
    return { name: `${kind} de ${members}`, plan, room, table: plan.items.find((i) => i.kind === 'table')!, laptops: plan.items.filter((i) => i.kind === 'laptop') };
  }));

  it('ningún portátil se abre encima de un adorno ni lo tapa por delante', () => {
    for (const { name, room, table, laptops } of TABLES) {
      const decor = tableDecor(room.kind, table.d, seatsAlong(table.w));
      expect(decor.length, name).toBeGreaterThan(1);
      for (const o of decor) {
        const box = { ...o, x: table.x + o.x, y: table.y + o.y, z: table.h, h: Math.max(o.h, 0.01) }, where = `${name}: ${o.kind}`;
        expect(o.x > 0 && o.x + o.w < table.w && o.y > 0 && o.y + o.d < table.d, `${where} dentro de la mesa`).toBe(true);
        for (const l of laptops) {
          const gap = Math.max(l.x - (box.x + box.w), box.x - (l.x + l.w), l.y - (box.y + box.d), box.y - (l.y + l.d));
          expect(gap, `${where} y ${l.id}`).toBeGreaterThanOrEqual(CLEAR - 1e-9);
          // El portátil se pinta después que la mesa: lo que esté delante de él no puede coincidir en pantalla.
          if (overlaps(box, l)) expect(behind(box, l), `${where} delante de ${l.id}`).toBe(true);
        }
      }
    }
  });

  it('las manos caen sobre el teclado propio, en las cuatro orientaciones', () => {
    const faces = new Set<Facing>();
    for (const { name, room, laptops } of TABLES) for (const seat of [...room.seats, room.lead]) {
      if (!seat.laptop) { expect(seat.keys, name).toBeUndefined(); continue; }
      faces.add(seat.face);
      const l = laptops.find((i) => i.id === seat.laptop)!, at = [seat.x, seat.y, seat.z] as const, on = handsOn(seat.keys!, seat.face);
      for (const [x, y, z] of [on.near, on.far]) {
        expect(x > l.x && x < l.x + l.w && y > l.y && y < l.y + l.d, `${name} ${l.id}`).toBe(true);
        expect(z - l.z!, name).toBeCloseTo(0.03);
      }
      const near = toBody(at, seat.face, on.near), far = toBody(at, seat.face, on.far);
      // La mano del lado de la cámara queda más abajo, y las dos por delante del cuerpo.
      expect(near[1], name).toBeGreaterThan(far[1]);
      expect(Math.min(near[0], far[0]), name).toBeGreaterThan(42);
      // Ida y vuelta entre el plano y el dibujo.
      const p = project(...on.near), back = bodyPoint(at, seat.face, near);
      expect(back[0]).toBeCloseTo(p.x); expect(back[1]).toBeCloseTo(p.y);
    }
    expect([...faces].sort()).toEqual(['ne', 'nw', 'se', 'sw']);
    const { desks } = named('5 bots y 1 sala');
    for (const desk of Object.values(desks)) expect(desk.keys).toBeDefined();
  });

  it('de espaldas, los brazos van por encima del portátil; de frente, por debajo de su tapa', () => {
    for (const plan of [...TABLES.map((t) => t.plan), ...OFFICES.map(([, p]) => p)]) {
      const sorted = layered(plan);
      for (const seat of plan.rooms.flatMap((r) => [...r.seats, r.lead])) {
        if (!seat.laptop) continue;
        const body = botLayer(sorted, seat.x, seat.y, seat.z), laptop = itemLayer(sorted.findIndex((i) => i.id === seat.laptop));
        expect(isBack(seat.face) ? body > laptop : body < laptop, `${seat.laptop} ${seat.face}`).toBe(true);
      }
    }
  });

  it('el nombre de quien tiene la mesa delante va sobre su cabeza', () => {
    for (const { name, room } of TABLES) for (const seat of [...room.seats, room.lead]) if (seat.laptop) expect(seat.tagUp, `${name} ${seat.face}`).toBe(!isBack(seat.face));
  });
});

describe('decoración', () => {
  interface Flat { x0: number; x1: number; y0: number; y1: number }
  const touch = (a: Flat, b: Flat) => a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5;
  /** Cabeza y nombre de quien está ahí, en píxeles de la escena, con el zoom más lejano que enseña los nombres. */
  const K = 0.92;
  const headOf = (spot: Spot): Flat => { const p = project(spot.x, spot.y, spot.z); return { x0: p.x - 20, x1: p.x + 20, y0: p.y - 62, y1: p.y - 24 }; };
  const nameOf = (spot: Spot): Flat => { const p = project(spot.x, spot.y, spot.z), up = spot.tagUp; return { x0: p.x - 30 / K, x1: p.x + 30 / K, y0: p.y + (up ? -66 - 18 / K : 8), y1: p.y + (up ? -66 : 8 + 18 / K) }; };
  /** Pantalla y bombilla de una lámpara colgante. */
  const shade = (i: Item): Flat => { const p = project(i.x + i.w / 2, i.y + i.d / 2, i.z), wide = 10 + i.w * 14; return { x0: p.x - wide, x1: p.x + wide, y0: p.y - 14, y1: p.y + wide * 0.44 }; };
  const flat = (i: Item): Flat => { const z = i.z ?? 0, q = [project(i.x, i.y + i.d, z), project(i.x + i.w, i.y, z + i.h), project(i.x, i.y, z + i.h), project(i.x + i.w, i.y + i.d, z)]; return { x0: q[0].x, x1: q[1].x, y0: q[2].y, y1: q[3].y }; };
  /** Una sala llena de cada carácter y tamaño, como primera de la planta y como única. */
  const FULL = ROOM_KINDS.flatMap((kind) => [2, 3, 4, 6, 9, 12].map((members): [string, OfficePlan] => {
    let id = 0;
    while (planOffice([], [{ id: `mesa-${id}`, members }]).rooms[0].kind !== kind) id++;
    return [`${kind} de ${members}`, planOffice(people(members), [{ id: `mesa-${id}`, members }])];
  }));
  const ALL = [...OFFICES, ...FULL];

  it.each(ALL)('%s: ninguna lámpara colgante tapa una cabeza ni un nombre de su sala', (_, plan) => {
    const wrong: string[] = [];
    for (const room of plan.rooms) for (const lamp of plan.items.filter((i) => i.kind === 'pendant' && i.roomId === room.id)) {
      for (const spot of [...room.seats, room.lead, room.focus]) {
        if (touch(shade(lamp), headOf(spot))) wrong.push(`${lamp.id} tapa una cabeza en ${spot.x},${spot.y}`);
        if (touch(shade(lamp), nameOf(spot))) wrong.push(`${lamp.id} tapa un nombre en ${spot.x},${spot.y}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it.each(ALL)('%s: lo colgado en la pared no pisa ventanas ni otras piezas, y nadie de su estancia lo tapa con su nombre', (_, plan) => {
    const hung = plan.items.filter((i) => ['art', 'clock', 'menu', 'slats', 'board', 'screen', 'barback'].includes(i.kind));
    const wrong: string[] = [];
    // De pared a pared: se comparan a lo largo y en altura las piezas que comparten plano.
    const span = (i: Item) => (i.face === 'x' ? { wall: `x${i.x.toFixed(0)}`, a: i.y, b: i.y + i.d } : { wall: `y${(i.y - 0.3).toFixed(0)}`, a: i.x, b: i.x + i.w });
    hung.forEach((i, n) => {
      const p = span(i), z = i.z ?? 0;
      for (const win of plan.windows) if (win.side === (i.face ?? 'y') && (win.side === 'x' ? i.x : i.y) < 0.5 && p.a < win.from + win.len && win.from < p.b) wrong.push(`${i.id} sobre una ventana`);
      for (const o of hung.slice(n + 1)) { const q = span(o), oz = o.z ?? 0; if (p.wall === q.wall && p.a < q.b && q.a < p.b && z < oz + o.h && oz < z + i.h) wrong.push(`${i.id} × ${o.id}`); }
    });
    for (const i of hung.filter((h) => h.kind === 'art' || h.kind === 'clock' || h.kind === 'menu')) for (const spot of spotsOf(plan)) if (touch(flat(i), nameOf(spot))) wrong.push(`un nombre pisa ${i.id}`);
    expect(wrong).toEqual([]);
  });

  it.each(ALL)('%s: ni las lámparas tapan los cuadros ni la planta de juegos a quien juega al ajedrez', (_, plan) => {
    const wrong: string[] = [];
    for (const lamp of plan.items.filter((i) => i.kind === 'pendant')) for (const art of plan.items.filter((i) => i.kind === 'art' || i.kind === 'clock')) if (touch(shade(lamp), flat(art))) wrong.push(`${lamp.id} tapa ${art.id}`);
    for (const plant of plan.items.filter((i) => i.id === 'games:plant')) {
      const p = project(plant.x + plant.w / 2, plant.y + plant.d / 2, 0);
      for (const spot of plan.rest.filter((s) => s.activity === 'board')) {
        const q = project(spot.x, spot.y, spot.z);
        if (touch({ x0: p.x - 20, x1: p.x + 20, y0: p.y - 56, y1: p.y }, { x0: q.x - 14, x1: q.x + 14, y0: q.y - 62, y1: q.y })) wrong.push(`la planta tapa a ${spot.id}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('cada estancia tiene lo suyo', () => {
    const has = (plan: OfficePlan, kind: Item['kind'], id = '') => plan.items.some((i) => i.kind === kind && i.id.startsWith(id));
    for (const [name, plan] of OFFICES) {
      expect(has(plan, 'slats'), name).toBe(Object.keys(plan.desks).length > 0);
      if (Object.keys(plan.desks).length) expect(plan.windows.length, `${name}: queda luz de la calle`).toBeGreaterThan(0);
      for (const [kind, id] of [['menu', 'cafe:'], ['plant', 'cafe:'], ['gameshelf', 'games:'], ['art', 'games:'], ['bench', 'games:']] as const) expect(has(plan, kind, id), `${name}: ${id}${kind}`).toBe(true);
    }
  });

  it('los adornos de un escritorio caben en él y no entran donde se trabaja, ni se pisan', () => {
    for (let variant = 0; variant < 6; variant++) {
      const decor = deskDecor(variant);
      decor.forEach((o, i) => {
        const where = `${o.kind} en el ${variant}`;
        expect(o.x > 0 && o.x + o.w < 2.05 && o.y > 0 && o.y + o.d < 0.92, where).toBe(true);
        expect(collide({ ...o, z: 0 }, { ...WORK_AREA, h: 1 }), where).toBe(false);
        for (const other of decor.slice(i + 1)) expect(collide(o, other), `${where} y ${other.kind}`).toBe(false);
      });
    }
  });
});
