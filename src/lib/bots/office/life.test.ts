// 1.0.39 · Vida de la Oficina: la fase real decide la postura, los gestos van desfasados con un solo temporizador y nada
// pasa por encima de un permiso, de «Sin cuota» ni de una ventana en segundo plano.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimelineItem } from '../../types';
import type { BotLive } from '../api';
import { ACTS, createDirector, cueOf, GESTURE_MS, type Actor, type Errand, type Stage } from './director';
import { facingTo } from './facing';
import { blockOf, outcomeOf, phaseOf, stepLine } from './phase';
import { clearTag, ERRAND_REACH, errandFor, handoffOf, lengthOf, route, type Place, type RoomRun } from './placement';
import { planOffice, type Spot } from './plan';
import { poseOf, powerOf } from './pose';

const item = (kind: string, extra: Partial<TimelineItem> = {}): TimelineItem => ({ id: kind, kind, status: 'running', ...extra }) as TimelineItem;
const tool = (name: string, extra: Partial<TimelineItem> = {}) => item('tool', { id: name, tool: name, ...extra });
const live = (...items: TimelineItem[]): BotLive => ({ runId: 'r', messageId: 'm', items, approvals: {} });
const place = (extra: Partial<Place> = {}): Place => ({ botId: 'a', zone: 'desk', roomId: null, focus: false, active: true, phase: 'edit', mood: 'working', signal: null, ...extra });

describe('fase real del turno', () => {
  it.each([
    ['sin nada aún', [], 'think'],
    ['razonando', [item('reasoning')], 'think'],
    ['ordenando el plan', [item('plan')], 'think'],
    ['Read', [tool('Read')], 'read'],
    ['Grep', [tool('Grep')], 'read'],
    ['Glob', [tool('Glob')], 'read'],
    ['búsqueda web', [item('web_search')], 'read'],
    ['editando', [item('file_change')], 'edit'],
    ['Write', [tool('Write')], 'edit'],
    ['escribiendo la respuesta', [item('text')], 'edit'],
    ['comando', [item('command')], 'run'],
    ['Bash', [tool('Bash')], 'run'],
    ['un subagente', [tool('Task')], 'run'],
  ] as const)('%s', (_, items, phase) => expect(phaseOf(live(...items))).toBe(phase));

  it('manda lo que está en marcha; un comando ya terminado deja paso a pensar', () => {
    expect(phaseOf(live(item('command'), item('reasoning', { status: 'completed' })))).toBe('run');
    expect(phaseOf(live(item('command', { status: 'completed', exitCode: 0 })))).toBe('think');
    expect(phaseOf(undefined)).toBe('think');
  });

  it('cada fase tiene su postura y su pantalla, sentado o de pie ante la pizarra', () => {
    const poses = (['think', 'read', 'edit', 'run'] as const).map((phase) => poseOf(place({ phase })));
    expect(poses).toEqual(['think', 'scan', 'type', 'await']);
    expect((['think', 'read', 'edit', 'run'] as const).map((phase) => powerOf(place({ phase })))).toEqual(['think', 'read', 'on', 'run']);
    const standing = (['think', 'read', 'edit', 'run'] as const).map((phase) => poseOf(place({ phase, zone: 'room', roomId: 's', focus: true })));
    expect(standing).toEqual(['think', 'present', 'present', 'await']);
  });

  it('una señal manda sobre la fase: permiso, fallo y «Sin cuota» no se confunden con trabajo', () => {
    expect([poseOf(place({ signal: 'permission' })), poseOf(place({ signal: 'error' })), poseOf(place({ signal: 'quota', active: false, phase: null }))]).toEqual(['ask', 'fail', 'rest']);
    expect(powerOf(place({ signal: 'quota', active: false, phase: null }))).toBe('off');
  });

  it('el paso que se lee es el que está en marcha', () => {
    expect(stepLine(live(tool('Read', { status: 'completed', input: { file_path: 'docs/a.md' } }), item('reasoning')))).toBe('Pensando…');
    expect(stepLine(live(tool('Read', { input: { file_path: 'docs/a.md' } })))).toContain('a.md');
    expect(stepLine(live(item('command', { command: 'npm test' }), item('reasoning', { status: 'completed' })))).toBe('Ejecutando npm test');
    expect(stepLine(live(item('text', { text: 'Hola' })))).toBe('Escribiendo…');
  });

  it('un comando que termina se celebra o se lamenta una vez; una lectura, no', () => {
    const during = live(item('command'));
    expect(outcomeOf(during, live(item('command', { status: 'completed', exitCode: 0 })))).toBe('cheer');
    expect(outcomeOf(during, live(item('command', { status: 'completed', exitCode: 1 })))).toBe('oops');
    expect(outcomeOf(during, live(item('command', { status: 'failed' })))).toBe('oops');
    expect(outcomeOf(live(tool('Bash')), live(tool('Bash', { status: 'completed' })))).toBe('cheer');
    for (const status of ['declined', 'interrupted'] as const) expect(outcomeOf(during, live(item('command', { status })))).toBeNull();
    expect(outcomeOf(live(tool('Read')), live(tool('Read', { status: 'completed' })))).toBeNull();
    const done = live(item('command', { status: 'completed' }));
    expect([outcomeOf(undefined, done), outcomeOf(done, done), outcomeOf(during, undefined), outcomeOf(during, { ...done, runId: 'otro' })]).toEqual([null, null, null, null]);
  });

  it('cambia de bloque al tachar una tarea del plan', () => {
    const at = (text: string) => blockOf(live(item('plan', { text }), item('command')));
    expect(at('- [x] A\n- [ ] B')).not.toBe(at('- [x] A\n- [x] B'));
    expect(at('- [x] A\n- [~] B')).toBe(at('- [x] A\n- [ ] B'));
    expect(blockOf(live(item('command')))).toBeNull();
  });
});

const spot = (x: number, y: number): Spot => ({ x, y, z: 0, face: 'ne', exit: [] });
const actor = (id: string, extra: Partial<Actor> = {}): Actor => ({ id, spot: spot(id.charCodeAt(0) * 10, 0), free: true, working: true, walking: false, block: null, ...extra });
const quiet: Stage = { errand: () => null };

describe('director de gestos', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
  afterEach(() => { vi.useRealTimers(); });
  const start = (actors: Actor[], stage: Stage = quiet) => {
    const director = createDirector();
    director.run(true);
    director.sync(actors, stage);
    return director;
  };
  /** Avanza el reloj y apunta cuándo empieza cada gesto. */
  const watch = (director: ReturnType<typeof createDirector>, ms: number) => {
    const seen: { id: string; kind: string; at: number }[] = [], known = new Set<number>();
    const off = director.subscribe(() => { for (const [id, act] of Object.entries(director.acts())) if (!known.has(act.n)) { known.add(act.n); seen.push({ id, kind: act.kind, at: Date.now() }); } });
    vi.advanceTimersByTime(ms);
    off();
    return seen;
  };

  it('cada bot gesticula cada 20–35 s, a su ritmo y nunca dos a la vez', () => {
    const ids = [...'abcdefghijklmn'];
    const seen = watch(start(ids.map((id) => actor(id))), 200_000);
    for (const id of ids) {
      const mine = seen.filter((s) => s.id === id).map((s) => s.at);
      expect(mine.length, id).toBeGreaterThanOrEqual(5);
      [1_000_000, ...mine].slice(1).forEach((at, i, all) => {
        const gap = at - (i ? all[i - 1] : 1_000_000);
        expect(gap, id).toBeGreaterThanOrEqual(GESTURE_MS[0]);
        expect(gap, id).toBeLessThanOrEqual(GESTURE_MS[1]);
      });
    }
    const starts = seen.map((s) => s.at).sort((a, b) => a - b);
    expect(starts.slice(1).every((at, i) => at - starts[i] >= 300)).toBe(true);
    expect(new Set(seen.map((s) => s.kind))).toEqual(new Set(['sip', 'stretch']));
  });

  it('con catorce bots y todo en marcha hay un solo temporizador', () => {
    const director = start([...'abcdefghijklmn'].map((id) => actor(id)));
    director.play('a', 'hello'); director.play('b', 'cheer'); director.play('item:bar', 'brew'); director.relay('c', 'd');
    expect(vi.getTimerCount()).toBe(1);
  });

  it('con un compañero cerca, a veces lo mira', () => {
    const near = [actor('a', { spot: spot(0, 0) }), actor('b', { spot: spot(2, 0) })];
    const seen = watch(start(near), 200_000);
    expect(seen.some((s) => s.kind === 'peek')).toBe(true);
  });

  it('quien no trabaja no hace gestos de trabajo, y sin nadie trabajando no queda ningún temporizador', () => {
    const director = start([actor('a', { working: false })]);
    expect(vi.getTimerCount()).toBe(0);
    expect(watch(director, 120_000)).toEqual([]);
  });

  it('con la ventana detrás o movimiento reducido no corre nada; al volver no se acumulan gestos', () => {
    const director = start([...'abcdef'].map((id) => actor(id)));
    director.play('a', 'hello');
    director.run(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(director.acts()).toEqual({});
    expect(director.play('a', 'treat')).toBe(false);
    director.sync([...'abcdef'].map((id) => actor(id)), quiet);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(600_000);
    director.run(true);
    expect(director.acts()).toEqual({});
    expect(watch(director, GESTURE_MS[0] - 1)).toEqual([]);
    expect(watch(director, 16_000).length).toBeGreaterThan(0);
  });

  it('un clic dura un instante y deja al bot como estaba', () => {
    const director = start([actor('a')]);
    expect(director.play('a', 'hello')).toBe(true);
    expect(director.acts().a.kind).toBe('hello');
    vi.advanceTimersByTime(ACTS.hello.ms + 20);
    expect(director.acts()).toEqual({});
  });

  it('con una señal no hay gesto que valga, y si llega a mitad, se corta', () => {
    const director = start([actor('a'), actor('b', { free: false })]);
    expect(director.play('b', 'hello')).toBe(false);
    director.play('a', 'treat');
    director.sync([actor('a', { free: false })], quiet);
    expect(director.acts()).toEqual({});
  });

  it('en un relevo los dos se miran y asienten, cuando ya están en su sitio', () => {
    const [a, b] = [actor('a', { spot: spot(0, 0) }), actor('b', { spot: spot(0, 4), walking: true })];
    const director = start([a, b]);
    director.relay('a', 'b');
    vi.advanceTimersByTime(1500);
    expect(director.acts()).toEqual({});
    director.sync([a, { ...b, walking: false }], quiet);
    expect(director.acts()).toMatchObject({ a: { kind: 'nod', face: facingTo(a.spot, b.spot) }, b: { kind: 'nod', face: facingTo(b.spot, a.spot) } });
    expect(director.acts().a.face).not.toBe(director.acts().b.face);
  });

  it('un relevo que no llega a verse se olvida', () => {
    const [a, b] = [actor('a'), actor('b', { walking: true })];
    const director = start([a, b]);
    director.relay('a', 'b');
    vi.advanceTimersByTime(10_000);
    director.sync([a, { ...b, walking: false }], quiet);
    expect(director.acts()).toEqual({});
  });

  it('al tocar un mueble lo miran los de al lado que estén libres, sin interrumpir otro gesto', () => {
    const director = start([actor('a', { spot: spot(0, 0) }), actor('b', { spot: spot(1, 0), free: false }), actor('c', { spot: spot(0, 1) }), actor('z', { spot: spot(30, 30) })]);
    director.play('c', 'sip');
    director.glance({ x: 0, y: -2 });
    expect(Object.entries(director.acts()).map(([id, act]) => `${id} ${act.kind}`).sort()).toEqual(['a look', 'c sip']);
    expect(director.acts().a.face).toBe('ne');
  });

  describe('recados', () => {
    const to = spot(5, 5), trip: Errand = { kind: 'coffee', to, walk: 1000 };
    const errand = { errand: () => trip } satisfies Stage;
    it('solo tras un buen rato trabajando; va, se queda unos segundos y vuelve', () => {
      const director = start([actor('a')], errand);
      const seen = watch(director, 240_000);
      const first = seen.find((s) => s.kind === 'coffee')!;
      expect(first.at - 1_000_000).toBeGreaterThanOrEqual(90_000);
      const [leaves, returns] = [first, seen.find((s) => s.kind === 'back')!];
      expect(returns.at - leaves.at).toBeGreaterThanOrEqual(trip.walk + 2000);
      expect(returns.at - leaves.at).toBeLessThan(trip.walk + 5000);
    });
    it('de uno en uno', () => {
      const director = start([...'abcdef'].map((id) => actor(id)), errand);
      let most = 0;
      director.subscribe(() => { most = Math.max(most, Object.values(director.acts()).filter((act) => act.to).length); });
      vi.advanceTimersByTime(600_000);
      expect(most).toBe(1);
    });
    it('cambiar de bloque lo adelanta', () => {
      const director = start([actor('a', { block: '1' })], errand);
      vi.advanceTimersByTime(5000);
      director.sync([actor('a', { block: '2' })], errand);
      expect(watch(director, GESTURE_MS[1]).map((s) => s.kind)).toContain('coffee');
    });
    const away = () => {
      const home = actor('a', { block: '1' }), director = start([home], errand);
      director.sync([{ ...home, block: '2' }], errand);
      for (let i = 0; i < 60 && !director.acts().a?.to; i++) vi.advanceTimersByTime(600);
      expect(director.acts().a.to).toBe(to);
      return { director, home };
    };
    it('un permiso, el final del turno o perder el sitio lo cancelan al momento', () => {
      for (const change of [{ free: false }, { working: false }, { spot: spot(9, 9) }]) {
        const { director, home } = away();
        director.sync([{ ...home, block: '2', ...change }], errand);
        expect(director.acts(), JSON.stringify(change)).toEqual({});
      }
      const { director, home } = away();
      director.sync([{ ...home, block: '2' }, actor('b', { spot: to })], errand);
      expect(director.acts().a).toBeUndefined();
    });
    it('un clic a medio recado saluda sin mandarlo de vuelta', () => {
      const { director } = away();
      director.play('a', 'hello');
      expect(director.acts().a).toMatchObject({ kind: 'hello', to });
      vi.advanceTimersByTime(ACTS.hello.ms + 20);
      expect(director.acts().a).toMatchObject({ kind: 'coffee', to });
    });
  });

  it('cada gesto dice cómo se ve sin cambiar el estado del bot', () => {
    const base = { pose: 'type', facing: 'ne', mood: 'working', ack: false } as const;
    const cue = (kind: keyof typeof ACTS, face?: 'sw') => cueOf({ kind, n: 1, until: 0, face }, base);
    expect(cue('hello')).toMatchObject({ pose: 'hello', facing: 'se' });
    expect(cue('nod', 'sw')).toMatchObject({ pose: 'nod', facing: 'sw' });
    expect(cue('cheer')).toMatchObject({ pose: 'cheer', facing: 'ne', ack: true });
    expect(cue('treat')).toMatchObject({ pose: 'sip' });
    expect(cueOf(undefined, base)).toEqual(base);
  });
});

describe('a dónde se va de recado', () => {
  const plan = planOffice(Array.from({ length: 14 }, (_, i) => ({ id: `b${i}`, color: 'jade' as const })), [{ id: 'sala', members: 4 }]);
  const bar = plan.rest.filter((s) => s.station === 'bar');
  it('desde un escritorio, a la barra; desde una sala, a su pizarra', () => {
    const near = Object.values(plan.desks).find((d) => bar.some((s) => lengthOf(route(d, s)) <= ERRAND_REACH))!;
    expect(errandFor(plan, place(), near, new Set())).toMatchObject({ kind: 'coffee' });
    const room = plan.rooms[0];
    expect(errandFor(plan, place({ zone: 'room', roomId: 'sala' }), room.seats[0], new Set())).toMatchObject({ kind: 'note', to: room.focus });
  });
  it('si el sitio está ocupado o queda lejos, no va', () => {
    const desk = Object.values(plan.desks)[0];
    expect(errandFor(plan, place(), desk, new Set(bar))).toBeNull();
    expect(errandFor(plan, place(), { ...desk, y: desk.y + 60 }, new Set())).toBeNull();
    const room = plan.rooms[0], trip = errandFor(plan, place({ zone: 'room', roomId: 'sala' }), room.seats[0], new Set([room.focus]));
    expect(trip?.kind).not.toBe('note');
  });
});

describe('el aviso de quien está delante no tapa la fase del de detrás', () => {
  const at = (x: number, y: number, extra: Partial<Spot> = {}): Spot => ({ x, y, z: 0, facing: 'se', ...extra }) as Spot;
  // 90 px más abajo en el plano: el aviso (64 px sobre el suelo) cae sobre el nombre (8 px por debajo).
  it('sube el nombre cuando el aviso le cae encima', () => {
    expect(clearTag(at(0, 0), [at(2.8, 2.8)])).toEqual({ to: 'up', under: expect.closeTo(17.6) });
  });
  it('si solo lo roza por arriba, lo baja esa pizca', () => {
    expect(clearTag(at(0, 0), [at(2.35, 2.35)])).toEqual({ to: 'down', under: expect.closeTo(3.2) });
  });
  it('lo deja en su sitio si no se tocan, si el aviso va aparte o si el nombre ya va arriba', () => {
    expect(clearTag(at(0, 0), [])).toBeUndefined();
    expect(clearTag(at(0, 0), [at(6, 6)])).toBeUndefined();
    expect(clearTag(at(0, 0), [at(5.6, 0)])).toBeUndefined();
    expect(clearTag(at(0, 0), [at(2.8, 2.8, { tagUp: true })])).toBeUndefined();
    expect(clearTag(at(0, 0, { tagUp: true }), [at(2.8, 2.8)])).toBeUndefined();
  });
});

it('un relevo es un cambio de manos visto en directo, no lo que ya estaba en marcha', () => {
  const run = (currentBotId: string, extra: object = {}): RoomRun => ({ teamRun: { id: 'r', state: 'running', currentBotId, ...extra } as RoomRun['teamRun'], leaderBusy: false, leaderMood: 'working' });
  const idle: RoomRun = { teamRun: null, leaderBusy: false, leaderMood: 'idle' };
  expect(handoffOf(undefined, run('a'))).toBeNull();
  expect(handoffOf(run('a'), run('a'))).toBeNull();
  expect(handoffOf(run('leader'), run('a'))).toEqual(['leader', 'a']);
  expect(handoffOf(run('a'), run('leader'))).toEqual(['a', 'leader']);
  expect(handoffOf(idle, run('a'))).toEqual(['leader', 'a']);
  expect(handoffOf(idle, run('leader'))).toBeNull();
  expect(handoffOf(idle, run('a', { state: 'done' }))).toBeNull();
});
