/** Dibujo de Aura, Flujo y Nexo: 16 estados, halos fijos, sueño, anillo, órbita de Nexo y tamaños de icono (1.0.37). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Brain } from './engine/brain';
import { createCharacter, fixedCharacter } from './engine/characters';
import { eyePath, lodOf } from './engine/kit';
import { STATES, TONES, TONE_TOKENS, type MascotState } from './engine/states';
import type { AgentId } from '../../lib/types';
// @ts-expect-error El proyecto no incluye @types/node; Vitest corre en Node.
import * as fs from 'node:fs';

const css: string = fs.readFileSync('src/styles/tokens.css', 'utf8');

/** DOM SVG mínimo (el entorno es node): solo lo que el motor usa para dibujar. */
class El {
  attrs = new Map<string, string>(); kids: El[] = []; parent: El | null = null; style: Record<string, string> = {};
  constructor(readonly tag: string) {}
  get childNodes() { return [...this.kids]; }
  get classes() { return (this.attrs.get('class') ?? '').split(/\s+/).filter(Boolean); }
  classList = {
    toggle: (c: string, on: boolean) => { const rest = this.classes.filter((x) => x !== c); this.attrs.set('class', (on ? [...rest, c] : rest).join(' ')); return on; },
    contains: (c: string) => this.classes.includes(c),
  };
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  removeAttribute(k: string) { this.attrs.delete(k); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((n) => n !== this); this.parent = null; }
  insertBefore(n: El, ref: El | null) { n.remove(); const i = ref ? this.kids.indexOf(ref) : -1; this.kids.splice(i < 0 ? this.kids.length : i, 0, n); n.parent = this; return n; }
  appendChild(n: El) { return this.insertBefore(n, null); }
  append(...list: El[]) { list.forEach((n) => this.appendChild(n)); }
  all(): El[] { return [this, ...this.kids.flatMap((n) => n.all())]; }
  querySelectorAll(selector: string) { const wanted = selector.split(',').map((s) => s.trim().slice(1)); return this.all().filter((n) => wanted.some((c) => n.classes.includes(c))); }
}
const body = new El('body');
beforeAll(() => { (globalThis as Record<string, unknown>).document = { body, createElementNS: (_: string, tag: string) => new El(tag) }; });
afterAll(() => { delete (globalThis as Record<string, unknown>).document; });

const AGENTS: AgentId[] = ['claude', 'codex', 'google'];
const ALL = Object.keys(STATES) as MascotState[];
const has = (n: El, attr: string) => n.attrs.has(attr);

/** Dibujo compartido al que apunta el `<use>` de una pose fija. */
function fixed(agent: AgentId, state: MascotState, size: number) {
  const svg = fixedCharacter(agent, state, size) as unknown as El;
  const id = svg.kids[0].attrs.get('href')!.slice(1);
  const pose = body.all().find((n) => n.attrs.get('id') === id);
  expect(pose, `${agent}/${state}/${size}: el <use> tiene destino`).toBeDefined();
  return pose!.all();
}
function live(agent: AgentId, state: MascotState, each?: (nodes: El[]) => void) {
  const char = createCharacter(agent);
  const brain = new Brain(agent, { autoSleep: false });
  brain.setState(state);
  const nodes = (char.svg as unknown as El).all();
  for (let i = 0; i < 120; i++) { char.render(brain.update(1 / 60)); each?.(nodes); }
  return nodes;
}

describe('16 estados × 3 personajes', () => {
  it.each(AGENTS)('%s: dibuja vivo y fijo sin valores rotos ni referencias colgantes, con ojos y boca', (agent) => {
    expect(ALL).toHaveLength(16);
    for (const state of ALL) {
      for (const nodes of [live(agent, state), ...[176, 32, 16].map((size) => fixed(agent, state, size))]) {
        const ids = new Set(nodes.map((n) => n.attrs.get('id')).filter(Boolean));
        const bad: string[] = [];
        for (const n of nodes) for (const [k, v] of n.attrs) {
          const ref = /url\(#([^)]+)\)/.exec(v)?.[1];
          if (/NaN|undefined|Infinity/.test(v) || k === 'title' || (ref && !ids.has(ref))) bad.push(`${state} ${n.tag}.${k}=${v}`);
        }
        expect(bad).toEqual([]);
        expect(nodes.filter((n) => has(n, 'data-eye'))).toHaveLength(2);
        expect(nodes.filter((n) => has(n, 'data-mouth'))).toHaveLength(1);
        expect(nodes.some((n) => n.tag === 'filter')).toBe(false);
      }
    }
  });

  it('no repite IDs entre personajes ni poses que conviven en pantalla', () => {
    for (const agent of AGENTS) for (const size of [16, 24, 176]) fixed(agent, 'idle', size);
    const ids = [...body.all(), ...AGENTS.flatMap((a) => (createCharacter(a).svg as unknown as El).all())].map((n) => n.attrs.get('id')).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('una pose fija da siempre el mismo dibujo y se reutiliza', () => {
    const svg = () => (fixedCharacter('claude', 'reading', 18) as unknown as El).kids[0].attrs.get('href');
    expect(svg()).toBe(svg());
  });
});

describe('dormidas', () => {
  /** Alto visible del trazo del ojo: extremos frente al punto más bajo de los controles. */
  const lid = (d: string) => { const n = d.match(/-?\d+(\.\d+)?/g)!.map(Number); return { width: n[6] - n[0], ends: n[1], upper: n[3], lower: n[9] }; };

  it('cierra los ojos con un arco visible en los tres personajes y a todos los tamaños', () => {
    for (const agent of AGENTS) for (const size of [176, 32, 18, 16]) {
      const eyes = fixed(agent, 'sleep', size).filter((n) => has(n, 'data-eye'));
      expect(eyes).toHaveLength(2);
      for (const eye of eyes) {
        const { width, ends, upper, lower } = lid(eye.attrs.get('d')!);
        expect(width).toBeGreaterThan(4);
        expect(lower - ends).toBeGreaterThan(2); // curva hacia abajo (‿)
        expect(Math.abs(upper - lower)).toBeLessThan(.6); // los párpados se tocan
        expect(Number(eye.attrs.get('stroke-width'))).toBeGreaterThanOrEqual(1.8);
        expect(eye.attrs.get('stroke')).toMatch(/^#/);
      }
    }
  });

  it('un ojo abierto no se convierte en arco', () => {
    const { upper, lower } = lid(eyePath(0, 0, 8, 8, 1));
    expect(lower - upper).toBeGreaterThan(15);
  });
});

describe('halo de aviso', () => {
  it('en versión fija es ámbar con permiso y rojo con error, desde los tokens del tema, a cualquier tamaño', () => {
    for (const agent of AGENTS) for (const size of [176, 36, 24, 18, 16]) for (const [state, tone] of [['permission', 'warn'], ['error', 'danger']] as const) {
      const halo = fixed(agent, state, size).find((n) => has(n, 'data-halo'));
      expect(halo?.attrs.get('stroke')).toBe(`var(${TONE_TOKENS[tone]}, ${TONES[tone]})`);
      expect(Number(halo?.attrs.get('opacity'))).toBeGreaterThan(.7);
    }
    for (const agent of AGENTS) expect(Number(fixed(agent, 'idle', 18).find((n) => has(n, 'data-halo'))?.attrs.get('opacity'))).toBe(0);
  });

  it('el valor de reserva coincide con el token real', () => {
    for (const tone of ['warn', 'danger', 'success', 'muted'] as const) expect(css).toContain(`${TONE_TOKENS[tone]}: ${TONES[tone]};`);
  });
});

describe('Flujo y Nexo', () => {
  it('el anillo de Flujo nunca cruza la boca, en ningún estado ni fotograma', () => {
    const num = (d: string) => d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const gapOf = (nodes: El[]) => {
      const mouth = nodes.find((n) => has(n, 'data-mouth'))!, ring = nodes.find((n) => has(n, 'data-ring'))!;
      const m = num(mouth.attrs.get('d')!), xs = m.filter((_, i) => i % 2 === 0), ys = m.filter((_, i) => i % 2 === 1);
      // Los puntos de control acotan la curva: es una cota pesimista del borde inferior de la boca.
      const bottom = Math.max(...ys) + Number(mouth.attrs.get('stroke-width')) / 2;
      const [x1, y1, rx, ry] = num(ring.attrs.get('d')!), [deg, px, py] = num(ring.attrs.get('transform')!);
      const a = deg * Math.PI / 180, cx = x1 - rx;
      let gap = Infinity;
      for (let i = 0; i <= 60; i++) {
        const t = Math.PI * i / 60, x = cx + Math.cos(t) * rx - px, y = y1 + Math.sin(t) * ry - py;
        const X = px + x * Math.cos(a) - y * Math.sin(a), Y = py + x * Math.sin(a) + y * Math.cos(a);
        if (X > Math.min(...xs) - 2 && X < Math.max(...xs) + 2) gap = Math.min(gap, Y - Number(ring.attrs.get('stroke-width')) / 2 - bottom);
      }
      return gap;
    };
    for (const state of ALL) {
      let min = Infinity;
      live('codex', state, (nodes) => { min = Math.min(min, gapOf(nodes)); });
      for (const size of [176, 32]) min = Math.min(min, gapOf(fixed('codex', state, size))); // En icono no hay boca.
      expect(min, state).toBeGreaterThan(0);
    }
  });

  it('Nexo enseña sus dos núcleos en reposo con el color del agente', () => {
    const cores = fixed('google', 'idle', 176).filter((n) => has(n, 'data-core'));
    expect(cores.map((n) => n.attrs.get('data-core')).sort()).toEqual(['executor', 'planner']);
    for (const n of cores) { expect(n.attrs.get('fill')).toBe('#a79ff6'); expect(Number(n.attrs.get('opacity'))).toBeGreaterThan(.8); }
  });

  it('las orejas de Nexo son simétricas en reposo y se acercan al pensar', () => {
    const ears = (state: MascotState, size: number) => fixed('google', state, size).filter((n) => has(n, 'data-core')).map((n) => [Number(n.attrs.get('cx')), Number(n.attrs.get('cy'))]);
    for (const size of [176, 32, 16]) {
      const [[lx, ly], [rx, ry]] = ears('idle', size);
      expect(lx + rx).toBeCloseTo(120, 0);
      expect(ly).toBeCloseTo(ry, 0);
      const near = ears('thinking', size), low = ears('error', size);
      expect(near[1][0] - near[0][0]).toBeLessThan((rx - lx) * .8);
      expect((low[0][1] + low[1][1]) / 2).toBeGreaterThan(ly + 5);
    }
  });

  it('el enlace entre los dos nodos de Nexo se enciende al trabajar o pensar, también en un icono', () => {
    const link = (state: MascotState, size: number) => Number(fixed('google', state, size).find((n) => has(n, 'data-link'))!.attrs.get('opacity'));
    for (const size of [176, 32, 18]) {
      for (const state of ['thinking', 'preparing', 'reading', 'editing', 'command', 'streaming'] as const) expect(link(state, size), state).toBeGreaterThan(.9);
      expect(link('idle', size)).toBeLessThan(.35);
      expect(link('permission', size)).toBeLessThan(.1); // La órbita entera pasa a ser el halo.
    }
  });

  it('cada personaje pone caras distintas en los estados que hay que reconocer', () => {
    for (const agent of AGENTS) for (const size of [176, 16]) {
      const faces = (['idle', 'sleep', 'permission', 'done', 'error', 'cancelled'] as const)
        .map((s) => fixed(agent, s, size).filter((n) => has(n, 'data-eye') || has(n, 'data-mouth')).map((n) => n.attrs.get('d')).join('|'));
      expect(new Set(faces).size).toBe(faces.length);
    }
  });
});

describe('tamaño pequeño', () => {
  it('un icono no lleva boca y sus dos ojos tienen un brillo que ocupa al menos un píxel a 18 px', () => {
    for (const agent of AGENTS) for (const size of [16, 18, 20, 22, 24]) {
      for (const state of ALL) expect(fixed(agent, state, size).find((n) => has(n, 'data-mouth'))!.attrs.get('opacity'), state).toBe('0');
      const glints = fixed(agent, 'idle', size).filter((n) => has(n, 'data-glint'));
      expect(glints).toHaveLength(2);
      for (const g of glints) {
        expect(Number(g.attrs.get('opacity'))).toBeGreaterThan(.9);
        expect(Math.sqrt(Number(g.attrs.get('rx')) * Number(g.attrs.get('ry'))) * 2 * 1.48 * 18 / 120).toBeGreaterThan(1);
      }
    }
    for (const agent of AGENTS) expect(fixed(agent, 'idle', 32).find((n) => has(n, 'data-mouth'))!.attrs.get('opacity')).toBe('1');
  });

  it('hasta 24 px quita sombra y adornos, engorda los trazos y llena el lienzo', () => {
    expect([16, 18, 20, 22, 24, 25, 43, 44, 80].map(lodOf)).toEqual(['micro', 'micro', 'micro', 'micro', 'micro', 'small', 'small', 'mid', 'hero']);
    for (const agent of AGENTS) {
      const big = fixed(agent, 'idle', 176), tiny = fixed(agent, 'idle', 16);
      expect(big.some((n) => n.tag === 'ellipse' && n.attrs.get('cy') === '109')).toBe(true);
      expect(tiny.some((n) => n.tag === 'ellipse' && n.attrs.get('cy') === '109')).toBe(false);
      expect(tiny.some((n) => n.classes.includes('m2-detail') || n.classes.includes('m2-fine'))).toBe(false);
      expect(tiny.length).toBeLessThan(big.length * .7);
      const lid = (list: El[]) => Number(list.find((n) => has(n, 'data-eye'))!.attrs.get('stroke-width'));
      expect(lid(tiny)).toBeGreaterThan(lid(big) * 1.8);
      expect(tiny.some((n) => /scale\(1\.48\)/.test(n.attrs.get('transform') ?? ''))).toBe(true);
    }
  });
});
