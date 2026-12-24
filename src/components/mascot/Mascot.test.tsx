import { createRef } from 'react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Mascot } from './Mascot';
import { cornerSpot, HERO_SIZE, MascotHost } from './MascotHost';
import { Brain } from './engine/brain';
import { createCharacter } from './engine/characters';
import { AGENT_COLORS, fromActivity, STATES, type MascotState } from './engine/states';
import { ACTIVITIES } from '../../lib/activity';
import type { ActivityView } from '../../hooks/useActivity';
import type { AgentId } from '../../lib/types';
import { agentFieldTint } from '../shell/Background';

describe('estados del personaje', () => {
  it('traduce cada actividad real de 1.0.6 a un estado del personaje', () => {
    const seen = ACTIVITIES.map((a) => fromActivity(a));
    expect(seen).toEqual(['idle', 'thinking', 'streaming', 'reading', 'editing', 'command', 'permission', 'done', 'error']);
    expect(fromActivity('thinking', { phase: 'starting' })).toBe('preparing');
    expect(fromActivity('tools', { stopping: true })).toBe('cancelled');
  });

  it('el permiso y el error mandan sobre cualquier reacción decorativa', () => {
    const decorative = Object.entries(STATES).filter(([, s]) => s.play > .5).map(([k]) => k as MascotState);
    for (const k of decorative) {
      expect(STATES.permission.priority).toBeGreaterThan(STATES[k].priority);
      expect(STATES.error.priority).toBeGreaterThan(STATES[k].priority);
    }
    expect(STATES.permission.play).toBe(0);
    expect(STATES.error.play).toBe(0);
  });
});

describe('cerebro', () => {
  const run = (b: Brain, seconds: number) => { let f = b.update(0); for (let t = 0; t < seconds; t += 1 / 60) f = b.update(1 / 60); return f; };

  it('con un permiso pendiente el clic solo reconoce, no juega', () => {
    const b = new Brain('claude', { autoSleep: false });
    b.setState('permission');
    run(b, 1);
    const before = run(b, 0).y;
    b.click();
    const after = run(b, .15);
    // El rebote del clic desplaza más de 1 unidad; el reconocimiento apenas mueve el cuerpo.
    expect(Math.abs(after.y - before)).toBeLessThan(1);
  });

  it('se duerme tras la inactividad solo en reposo y despierta con una señal real', () => {
    const b = new Brain('codex', { sleepAfter: 1 });
    run(b, 1.5);
    expect(b.state).toBe('sleep');
    b.setState('thinking');
    expect(b.state).toBe('thinking');
    run(b, 3);
    expect(b.state).toBe('thinking');
  });

  it('con movimiento reducido no hay bucles ambientales ni parpadeos', () => {
    const b = new Brain('claude', { reduced: true, autoSleep: false });
    const a = run(b, 2);
    const c = run(b, 1.3);
    expect(c.y).toBeCloseTo(a.y, 5);
    expect(c.blink).toBe(0);
  });
});

describe('componente', () => {
  it('expone el estado y es fijo por debajo de 40 px', () => {
    const small = renderToStaticMarkup(<Mascot agent="codex" state="idle" size={24} />);
    expect(small).toContain('data-s="idle"');
    expect(small).toContain('data-static');
    expect(small).toContain('aria-hidden="true"');
    const big = renderToStaticMarkup(<Mascot agent="claude" state="waiting" size={62} />);
    expect(big).toContain('data-s="permission"');
    expect(big).not.toContain('data-static');
  });

  it('acepta un estado decidido por el contenedor y una etiqueta accesible', () => {
    const html = renderToStaticMarkup(<Mascot agent="claude" state="idle" override="typing" size={150} label="Aura" />);
    expect(html).toContain('data-s="typing"');
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Aura"');
  });
});

/** DOM SVG mínimo: el entorno de tests es node y el motor solo crea elementos y fija atributos. */
interface FakeEl { tag: string; attrs: Map<string, string>; children: FakeEl[]; classes: Set<string> }
function fakeDocument() {
  const make = (tag: string): FakeEl & Record<string, unknown> => {
    const n: FakeEl & Record<string, unknown> = { tag, attrs: new Map(), children: [], classes: new Set() };
    n.setAttribute = (k: string, v: string) => { n.attrs.set(k, String(v)); if (k === 'class') String(v).split(/\s+/).forEach((c) => n.classes.add(c)); };
    n.getAttribute = (k: string) => n.attrs.get(k) ?? null;
    n.appendChild = (c: FakeEl) => { n.children.push(c); return c; };
    n.insertBefore = (c: FakeEl, ref: FakeEl) => { n.children.splice(Math.max(0, n.children.indexOf(ref)), 0, c); return c; };
    n.classList = { toggle: (c: string, on: boolean) => (on ? n.classes.add(c) : n.classes.delete(c)), contains: (c: string) => n.classes.has(c) };
    return n;
  };
  return { createElementNS: (_: string, tag: string) => make(tag) };
}
const walk = (n: FakeEl): FakeEl[] => [n, ...n.children.flatMap(walk)];

describe('Nexo (Google)', () => {
  beforeAll(() => { (globalThis as Record<string, unknown>).document = fakeDocument(); });
  afterAll(() => { delete (globalThis as Record<string, unknown>).document; });
  const nodes = (c: ReturnType<typeof createCharacter>) => walk(c.svg as unknown as FakeEl);
  const frames = (state: MascotState, seconds = 1.5) => {
    const b = new Brain('google', { autoSleep: false });
    b.setState(state);
    let f = b.update(0);
    for (let t = 0; t < seconds; t += 1 / 60) f = b.update(1 / 60);
    return f;
  };
  const drawn = (state: MascotState) => {
    const c = createCharacter('google');
    const b = new Brain('google', { autoSleep: false });
    b.setState(state);
    for (let t = 0; t < 1.5; t += 1 / 60) c.render(b.update(1 / 60));
    return c;
  };
  const link = (c: ReturnType<typeof createCharacter>) => nodes(c).find((n) => n.attrs.has('data-link'))!;
  const paths = (c: ReturnType<typeof createCharacter>) => nodes(c).filter((n) => n.tag === 'path');

  it('es un personaje propio, no reutiliza Flujo', () => {
    const c = createCharacter('google');
    expect(c.svg.getAttribute('data-agent')).toBe('google');
    const ids = nodes(c).map((n) => n.attrs.get('id') ?? '').filter(Boolean);
    expect(ids.some((id) => id.startsWith('m2n'))).toBe(true);
    expect(ids.some((id) => id.startsWith('m2f'))).toBe(false);
    expect(createCharacter('codex').svg.getAttribute('data-agent')).toBe('codex');
  });

  it('silueta de hexágono suave: simétrica, de techo plano y sin pico', () => {
    const c = createCharacter('google'), b = new Brain('google', { autoSleep: false, reduced: true, clock: 0 });
    c.render(b.update(1 / 60), true);
    const body = paths(c)[2].attrs.get('d') ?? '';
    // Extremo de cada tramo de Bézier: los 36 vértices del contorno.
    const pts = [...body.matchAll(/(-?[\d.]+) (-?[\d.]+)(?=C|Z)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const xs = pts.map((p) => p[0]), top = Math.min(...pts.map((p) => p[1]));
    expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(120, 0);
    const roof = pts.filter((p) => p[1] < top + 1.5).map((p) => p[0]);
    expect(Math.max(...roof) - Math.min(...roof)).toBeGreaterThan(18);
  });

  it('los dos nodos se enlazan al trabajar y el enlace apenas se insinúa en reposo', () => {
    expect(Number(link(drawn('idle')).attrs.get('opacity'))).toBeLessThan(.35);
    expect(Number(link(drawn('editing')).attrs.get('opacity'))).toBeGreaterThan(.85);
  });

  it('el halo solo aparece con permiso pendiente o error', () => {
    const halo = (s: MascotState) => Number(paths(drawn(s))[0].attrs.get('opacity'));
    expect(halo('idle')).toBe(0);
    expect(halo('permission')).toBeGreaterThan(.3);
    expect(halo('error')).toBeGreaterThan(.5);
  });

  it('retira los detalles por debajo de 44 px y respeta el movimiento reducido', () => {
    const c = createCharacter('google');
    c.setLOD(32);
    expect(c.svg.classList.contains('m2-small')).toBe(true);
    c.setLOD(120);
    expect(c.svg.classList.contains('m2-small')).toBe(false);
    const a = frames('idle', 2), b2 = new Brain('google', { reduced: true, autoSleep: false });
    let f = b2.update(0); for (let t = 0; t < 2; t += 1 / 60) f = b2.update(1 / 60);
    expect(f.blink).toBe(0);
    expect(a.state).toBe('idle');
  });

  it('se renderiza también en el compositor con su estado', () => {
    const html = renderToStaticMarkup(<Mascot agent="google" state="idle" size={22} animated={false} />);
    expect(html).toContain('data-s="idle"');
  });

  it('conserva su identidad violeta-azulada en todos los estados activos sin pasar a ámbar', () => {
    const activeStates: MascotState[] = ['preparing', 'thinking', 'reading', 'editing', 'command', 'streaming'];
    for (const s of activeStates) {
      expect(STATES[s].tone).toBe('agent');
      const c = drawn(s);
      const list = nodes(c);
      const stops = list.filter((n) => n.tag === 'stop').map((n) => n.attrs.get('stop-color') ?? '');
      expect(stops).toContain(AGENT_COLORS.google.main);
      expect(stops).toContain(AGENT_COLORS.google.light);
      expect(stops).toContain(AGENT_COLORS.google.deep);
      const cores = list.filter((n) => n.attrs.has('data-core'));
      expect(cores).toHaveLength(2);
      for (const n of [...cores, link(c)]) expect(n.attrs.get(n.tag === 'path' ? 'stroke' : 'fill')).toBe('rgb(167 159 246)');
    }
    const tint = agentFieldTint('google', true);
    expect(tint).not.toBeNull();
    expect(tint!.hue).toBeGreaterThanOrEqual(235);
    expect(tint!.hue).toBeLessThanOrEqual(260);
    expect(agentFieldTint('google', false)).toBeNull();
  });
});

describe('sin bocadillo: la mascota no escribe nada sobre el chat', () => {
  it('con un comando, un permiso o al terminar solo cambia su estado', () => {
    const stage = createRef<HTMLElement>(), input = createRef<HTMLTextAreaElement>();
    for (const [activity, label, state] of [['tools', 'Ejecutando comandos', 'command'], ['waiting', 'Esperando autorización', 'permission'], ['done', 'Tarea completada', 'done']] as const) {
      const view: ActivityView = { activity, agent: 'claude', label, detail: 'npm run build', runId: 'r', stopping: false };
      const html = renderToStaticMarkup(<MascotHost view={view} agent="claude" empty={false} stage={stage} input={input} />);
      expect(html).not.toContain('bubble');
      expect(html.replace(/<[^>]*>/g, '')).toBe('');
      expect(html).toContain(`data-s="${state}"`);
    }
  });
});

describe('sitio junto al compositor', () => {
  it('guarda siempre el mismo aire con su borde, con la barra lateral abierta o cerrada', () => {
    // Hueco a la derecha del compositor con la barra lateral abierta (≈190) y cerrada (≈330): antes la mascota se alejaba.
    const [open, closed] = [cornerSpot(190, 96), cornerSpot(330, 96)];
    expect(closed).toEqual(open);
    expect(open.gap).toBeLessThanOrEqual(10);
  });

  it('cabe en el hueco mínimo que le reserva el compositor y nunca es más alta que él', () => {
    for (let room = 92; room < 600; room += 7) for (const height of [64, 96, 220]) {
      const { size, gap } = cornerSpot(room, height);
      expect(gap).toBeGreaterThan(0);
      expect(gap + size).toBeLessThanOrEqual(room);
      expect(size * .905).toBeLessThanOrEqual(height + 1e-9);
    }
  });
});

describe('continuidad de estado de mascota sin remontaje', () => {
  const stageRef = createRef<HTMLElement>();
  const inputRef = createRef<HTMLTextAreaElement>();

  it('mantiene dimensiones base fijas y atributos de tono en MascotHost al pasar de reposo a turno activo', () => {
    const agents: AgentId[] = ['claude', 'codex', 'google'];
    const phases: Array<{ empty: boolean; view: ActivityView; expectedState: MascotState; expectedTone: string }> = [
      {
        empty: true,
        view: { activity: 'idle', agent: null, label: '', detail: null, runId: null, stopping: false },
        expectedState: 'idle',
        expectedTone: 'agent',
      },
      {
        empty: false,
        view: { activity: 'thinking', agent: null, label: 'Pensando…', detail: null, runId: 'r1', stopping: false },
        expectedState: 'thinking',
        expectedTone: 'agent',
      },
      {
        empty: false,
        view: { activity: 'coding', agent: null, label: 'Editando', detail: 'src/app.ts', runId: 'r1', stopping: false },
        expectedState: 'editing',
        expectedTone: 'agent',
      },
      {
        empty: false,
        view: { activity: 'done', agent: null, label: 'Listo', detail: null, runId: null, stopping: false },
        expectedState: 'done',
        expectedTone: 'success',
      },
    ];

    for (const agent of agents) {
      for (const phase of phases) {
        const view: ActivityView = phase.view.activity === 'idle' ? phase.view : { ...phase.view, agent };
        const html = renderToStaticMarkup(
          <MascotHost view={view} agent={agent} empty={phase.empty} stage={stageRef} input={inputRef} />,
        );
        expect(html).toContain(`data-agent="${agent}"`);
        expect(html).toContain(`data-tone="${phase.expectedTone}"`);
        expect(html).toContain(`data-s="${phase.expectedState}"`);
        expect(html).toContain(`width:${HERO_SIZE}px;height:${HERO_SIZE}px`);
        expect(html).not.toContain('data-static');
      }
    }
  });

  it('transiciona el cerebro continuamente de reposo a escritura, preparación, ejecución y cierre en Aura, Flujo y Nexo', () => {
    const sequence: MascotState[] = ['idle', 'typing', 'preparing', 'thinking', 'streaming', 'done', 'idle'];
    for (const agent of ['claude', 'codex', 'google'] as const) {
      const b = new Brain(agent, { autoSleep: false });
      for (const next of sequence) {
        b.setState(next);
        const frame = b.update(1 / 60);
        expect(frame.state).toBe(next);
        expect(Number.isFinite(frame.y)).toBe(true);
        expect(Number.isFinite(frame.glow)).toBe(true);
      }
    }
  });
});
