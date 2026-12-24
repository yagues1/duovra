/**
 * Quién hace qué gesto y cuándo. Un único temporizador para toda la Oficina, puesto siempre en lo siguiente que toca: ni
 * intervalos ni un reloj por bot. Aquí no se decide el estado de nadie: un gesto solo se representa encima de él y cae en
 * cuanto hay una señal, el bot deja de trabajar o la ventana pasa a segundo plano.
 */
import type { BuddyMood } from '../../../components/bots/Buddy';
import { TOWARD_VIEWER, facingTo, type Facing } from './facing';
import type { Point } from './iso';
import { hash, type Spot } from './plan';
import type { Pose } from './pose';

export type ActKind =
  /** Al acabar un comando. */
  | 'cheer' | 'oops'
  /** En el puesto, cada cierto rato. */
  | 'sip' | 'stretch' | 'peek'
  /** Al tocarlo, al pasarle un café y al tocar un mueble cercano. */
  | 'hello' | 'treat' | 'look'
  /** Relevo con un compañero. */
  | 'nod'
  /** Recados, y el camino de vuelta. */
  | 'note' | 'coffee' | 'back'
  /** La cafetera. */
  | 'brew';

export interface Act {
  kind: ActKind;
  /** Número de orden: distingue dos gestos iguales seguidos. */
  n: number;
  until: number;
  face?: Facing;
  /** Fuera de su puesto, dónde. */
  to?: Spot;
  /** Lo que tarda en llegar. */
  walk?: number;
  /** El recado que sigue en pie por debajo. */
  under?: Act;
}

interface Look { pose: Pose; facing: Facing; mood: BuddyMood; ack: boolean }
/** Lo que dura cada gesto y cómo se ve. En los recados, `ms` es lo que se queda allí. */
export const ACTS: Record<ActKind, { ms: number; pose?: Pose; mood?: BuddyMood; ack?: boolean }> = {
  cheer: { ms: 1200, pose: 'cheer', mood: 'idle', ack: true },
  oops: { ms: 1300, pose: 'oops', mood: 'error' },
  sip: { ms: 2600, pose: 'sip', mood: 'idle' },
  stretch: { ms: 1800, pose: 'stretch', mood: 'idle', ack: true },
  peek: { ms: 1600, pose: 'peek', mood: 'idle' },
  hello: { ms: 1500, pose: 'hello', mood: 'idle' },
  treat: { ms: 3000, pose: 'sip', mood: 'idle' },
  look: { ms: 1300, pose: 'peek', mood: 'idle' },
  nod: { ms: 1900, pose: 'nod', mood: 'idle' },
  note: { ms: 3400, pose: 'present', mood: 'idle' },
  coffee: { ms: 3600, pose: 'cup', mood: 'idle' },
  back: { ms: 150 },
  brew: { ms: 3200 },
};

/** Cómo se ve un bot con ese gesto encima. */
export function cueOf(act: Act | undefined, base: Look): Look {
  if (!act) return base;
  const { pose = base.pose, mood = base.mood, ack = false } = ACTS[act.kind];
  const here = act.face ?? act.to?.face ?? base.facing;
  return { pose, mood, ack, facing: act.kind === 'hello' ? TOWARD_VIEWER[here] : here };
}

export interface Actor {
  id: string;
  /** Su puesto, sin contar recados. */
  spot: Spot;
  /** Sin señal ni pausa: puede gesticular. */
  free: boolean;
  /** Con un turno en marcha. */
  working: boolean;
  walking: boolean;
  block: string | null;
}
export interface Errand { kind: 'note' | 'coffee'; to: Spot; walk: number }
export interface Stage {
  /** Un recado posible ahora mismo, o ninguno. Solo se pregunta cuando toca. */
  errand: (id: string) => Errand | null;
}

/** Entre un gesto y el siguiente de un mismo bot. */
export const GESTURE_MS = [20_000, 35_000] as const;
/** Trabajo seguido hasta el primer recado, y entre recados: un mínimo más una parte que depende del bot. */
const ERRAND_FIRST = [90_000, 60_000] as const, ERRAND_NEXT = [150_000, 90_000] as const;
/** Lo que se busca que haya entre dos gestos de bots distintos. */
const APART = 700;
const STEP = 500;
/** Un relevo espera a que los dos estén en su sitio, pero no para siempre. */
const RELAY_FROM = 250, RELAY_UNTIL = 6000;
/** Quien está a esta distancia, en baldosas, es un vecino. */
const NEAR = 3.4;

/** Azar repetible: el mismo bot y la misma vez dan siempre lo mismo. */
const chance = (id: string, n: number) => hash(`${n}:${id}`) / 2 ** 32;
const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

interface Turn { n: number; at: number; errandAt: number; block: string | null }

export type Director = ReturnType<typeof createDirector>;

export function createDirector() {
  let acts: Readonly<Record<string, Act>> = {};
  let actors = new Map<string, Actor>();
  let stage: Stage = { errand: () => null };
  let running = false, timer: ReturnType<typeof setTimeout> | undefined, serial = 0, stoppedAt = 0;
  let relays: { a: string; b: string; from: number; until: number }[] = [];
  const turns = new Map<string, Turn>(), listeners = new Set<() => void>();

  const put = (next: Record<string, Act>) => { acts = next; for (const listener of listeners) listener(); };
  const drop = (gone: (id: string, act: Act) => boolean) => {
    const kept = Object.entries(acts).filter(([id, act]) => !gone(id, act));
    if (kept.length < Object.keys(acts).length) put(Object.fromEntries(kept));
  };

  /** Dentro del margen, el momento que le toca por sorteo o el primero que no coincida con otro bot. */
  const nextAt = (id: string, n: number, now: number) => {
    const [least, most] = GESTURE_MS, slots = (most - least) / STEP, others = [...turns].filter(([other]) => other !== id).map(([, turn]) => turn.at);
    const first = Math.floor(chance(id, n) * slots);
    let best = now + least, room = -1;
    for (let i = 0; i < slots; i++) {
      const at = now + least + ((first + i) % slots) * STEP, apart = Math.min(Infinity, ...others.map((o) => Math.abs(o - at)));
      if (apart >= APART) return at;
      if (apart > room) { best = at; room = apart; }
    }
    return best;
  };

  const begin = (id: string, kind: ActKind, extra: Partial<Act> = {}) => put({ ...acts, [id]: { kind, n: ++serial, until: Date.now() + ACTS[kind].ms, ...extra } });

  /** Hacia el vecino más cercano, si no lo tiene ya delante. */
  const mate = (me: Actor): Facing | null => {
    const [close] = [...actors.values()].filter((o) => o !== me && !o.walking && !acts[o.id]?.to && far(o.spot, me.spot) <= NEAR).sort((a, b) => far(a.spot, me.spot) - far(b.spot, me.spot));
    const face = close && facingTo(me.spot, close.spot);
    return face && face !== me.spot.face ? face : null;
  };

  /** Le toca a este bot: un recado, si lleva rato y hay a dónde ir, o un gesto en el sitio. */
  const gesture = (me: Actor, turn: Turn, now: number) => {
    const quiet = [...actors.values()].every((o) => !o.walking) && Object.values(acts).every((act) => !act.to && act.kind !== 'back');
    const trip = now >= turn.errandAt && quiet ? stage.errand(me.id) : null;
    if (trip) {
      turn.errandAt = now + ERRAND_NEXT[0] + chance(me.id, turn.n) * ERRAND_NEXT[1];
      begin(me.id, trip.kind, { to: trip.to, walk: trip.walk, until: now + trip.walk + ACTS[trip.kind].ms });
      return;
    }
    const kind = (['sip', 'stretch', 'peek'] as const)[(hash(me.id) + turn.n) % 3], face = kind === 'peek' ? mate(me) : null;
    if (kind === 'peek' && !face) begin(me.id, turn.n % 2 ? 'sip' : 'stretch');
    else begin(me.id, kind, face ? { face } : {});
  };

  const relay = (now: number) => {
    relays = relays.filter((pair) => {
      const a = actors.get(pair.a), b = actors.get(pair.b);
      if (now > pair.until) return false;
      if (now < pair.from || !a || !b || a.walking || b.walking) return true;
      if (a.free && b.free && !acts[a.id]?.to && !acts[b.id]?.to) {
        begin(a.id, 'nod', { face: facingTo(a.spot, b.spot) });
        begin(b.id, 'nod', { face: facingTo(b.spot, a.spot) });
      }
      return false;
    });
  };

  const arm = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!running) return;
    const now = Date.now();
    const next = Math.min(...Object.values(acts).map((act) => act.until), ...[...turns.values()].map((turn) => turn.at), ...relays.map((pair) => (pair.from > now ? pair.from : pair.until + 1)));
    if (next < Infinity) timer = setTimeout(tick, Math.max(16, next - now));
  };

  function tick() {
    const now = Date.now();
    const over = Object.entries(acts).filter(([, act]) => act.until <= now);
    if (over.length) {
      const next = { ...acts };
      for (const [id, act] of over) {
        delete next[id];
        if (act.under && act.under.until > now) next[id] = act.under;
        else if (act.to) next[id] = { kind: 'back', n: ++serial, until: now + (act.walk ?? act.under?.walk ?? 0) + ACTS.back.ms };
      }
      put(next);
    }
    for (const [id, turn] of turns) {
      if (turn.at > now) continue;
      const me = actors.get(id)!;
      turn.n++;
      turn.at = nextAt(id, turn.n, now);
      if (me.free && !me.walking && !acts[id]) gesture(me, turn, now);
    }
    relay(now);
    arm();
  }

  return {
    acts: () => acts,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },

    /** En marcha solo con la ventana delante y con movimiento permitido. Al parar, cada uno vuelve a su sitio. */
    run(on: boolean) {
      if (on === running) return;
      running = on;
      const now = Date.now();
      if (!on) {
        stoppedAt = now;
        relays = [];
        drop(() => true);
      } else {
        for (const [id, turn] of turns) {
          turn.at = nextAt(id, ++turn.n, now);
          if (stoppedAt) turn.errandAt += now - stoppedAt;
        }
      }
      arm();
    },

    /** Lo que hay ahora en la Oficina. Se puede llamar en cada render: solo avisa si algún gesto cae. */
    sync(cast: readonly Actor[], now_: Stage) {
      const before = actors, now = Date.now();
      actors = new Map(cast.map((one) => [one.id, one]));
      stage = now_;
      for (const one of cast) {
        const turn = turns.get(one.id);
        if (!one.working) turns.delete(one.id);
        else if (!turn) turns.set(one.id, { n: 0, at: nextAt(one.id, 0, now), errandAt: now + ERRAND_FIRST[0] + chance(one.id, 0) * ERRAND_FIRST[1], block: one.block });
        else if (turn.block !== one.block) {
          // Estrenar plan no es cambiar de bloque.
          if (turn.block !== null) turn.errandAt = Math.min(turn.errandAt, now);
          turn.block = one.block;
        }
      }
      for (const id of turns.keys()) if (!actors.has(id)) turns.delete(id);
      drop((id, act) => {
        const me = actors.get(id);
        if (!me) return before.has(id);
        if (!me.free) return true;
        if (!act.to) return false;
        return !me.working || before.get(id)?.spot !== me.spot || cast.some((o) => o !== me && o.spot === act.to);
      });
      relay(now);
      arm();
    },

    /** Representa un gesto ya. Quien tiene una señal o va andando no se distrae. */
    play(id: string, kind: ActKind, extra: { face?: Facing } = {}): boolean {
      if (!running) return false;
      const me = actors.get(id), now = acts[id];
      if (me && (!me.free || me.walking)) return false;
      const errand = now?.under ?? (now?.to ? now : undefined);
      // De recado se le puede saludar, pero lo que pase en su puesto no lo ve.
      if (errand && kind !== 'hello' && kind !== 'treat') return false;
      begin(id, kind, { ...extra, ...(errand ? { to: errand.to, under: errand } : {}) });
      arm();
      return true;
    },

    /** Relevo: en cuanto los dos estén en su sitio, se miran y asienten. */
    relay(a: string, b: string) {
      if (!running) return;
      const now = Date.now();
      relays.push({ a, b, from: now + RELAY_FROM, until: now + RELAY_UNTIL });
      arm();
    },

    /** Los que estén al lado de ese punto lo miran un momento, tres como mucho. */
    glance(point: Point) {
      const near = [...actors.values()].filter((one) => !acts[one.id] && far(one.spot, point) <= NEAR).sort((a, b) => far(a.spot, point) - far(b.spot, point));
      for (const one of near.filter((o) => o.free && !o.walking).slice(0, 3)) this.play(one.id, 'look', { face: facingTo(one.spot, point) });
    },
  };
}
