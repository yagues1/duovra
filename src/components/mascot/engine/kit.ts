/** Utilidades vectoriales de las mascotas 2.0. Sin dependencias. */
import type { AgentId } from '../../../lib/types';
import { AGENT_COLORS, STATES, TONES, TONE_TOKENS, type MascotState, type Pose } from './states';

const NS = 'http://www.w3.org/2000/svg';
let uid = 0;
export const nextId = (p: string) => `${p}${++uid}`;

type Attrs = Record<string, string | number>;
export function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, parent?: Element): SVGElementTagNameMap[K] {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, String(attrs[k]));
  parent?.appendChild(n);
  return n;
}

export const f = (n: number) => String(Math.round(n * 100) / 100);
export const set = (n: Element, attrs: Attrs) => { for (const k in attrs) n.setAttribute(k, String(attrs[k])); };

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Ojo: apertura, sonrisa (párpado inferior) y concentración (superior). Al cerrarse no desaparece:
 * por debajo del 30 % de apertura los dos párpados se funden en un arco (‿) que dibuja el trazo.
 */
export function eyePath(cx: number, cy: number, w: number, h: number, open: number, smile = 0, squint = 0, skew = 0) {
  const o = Math.max(0, open);
  const ht = h * o * (1 - squint * .5);
  const hb = h * o * (1 - smile * 1.55) - squint * h * .08;
  const k = 1.33;
  const shut = clamp01(1 - o / .3) * (1 - clamp01(smile));
  const mix = (a: number, b: number) => a + (b - a) * shut;
  const l = cx - w / 2 - shut * w * .1, r = cx + w / 2 + shut * w * .1;
  const sag = cy + h * .42;
  const ends = mix(cy + smile * h * .35, cy - h * .06);
  const top = cy - ht * k, bottom = mix(cy + hb * k, sag);
  return `M${f(l)} ${f(ends)}C${f(l)} ${f(mix(top + skew, sag))} ${f(r)} ${f(mix(top - skew, sag))} ${f(r)} ${f(ends)}C${f(r)} ${f(bottom)} ${f(l)} ${f(bottom)} ${f(l)} ${f(ends)}Z`;
}

/** Boca: curva (-1 triste … 1 sonrisa) y apertura (habla; estrecha y abierta, una «o»). */
export function mouthPath(cx: number, cy: number, w: number, curve: number, open = 0) {
  const l = cx - w / 2, r = cx + w / 2;
  const c = curve * w * .45;
  const o = open * w * .75;
  const ends = f(cy - c * .25);
  return `M${f(l)} ${ends}Q${f(cx)} ${f(cy + c - o * .3 * (1 - clamp01(curve)))} ${f(r)} ${ends}C${f(r - w * .08)} ${f(cy + c + o)} ${f(l + w * .08)} ${f(cy + c + o)} ${f(l)} ${ends}Z`;
}

/** Nivel de detalle según el tamaño real en pantalla. */
export type Lod = 'hero' | 'mid' | 'small' | 'micro';
export const lodOf = (px: number): Lod => (px <= 20 ? 'micro' : px < 44 ? 'small' : px < 80 ? 'mid' : 'hero');

/** Trazos de la cara por nivel: cuanto más pequeña, menos trazos y más gruesos. */
const FACE: Record<Lod, { w: number; h: number; spread: number; lid: number; mouth: number; mouthMin: number; mouthY: number; gaze: number }> = {
  hero: { w: 1, h: 1, spread: 1, lid: 1.8, mouth: 1.9, mouthMin: 0, mouthY: 0, gaze: 1 },
  mid: { w: 1.1, h: 1.04, spread: 1.02, lid: 2.2, mouth: 2.3, mouthMin: 6, mouthY: .5, gaze: 1 },
  small: { w: 1.24, h: 1, spread: 1.08, lid: 3, mouth: 3, mouthMin: 8, mouthY: 1.2, gaze: .95 },
  micro: { w: 1.42, h: .94, spread: 1.16, lid: 3.8, mouth: 3.9, mouthMin: 9.5, mouthY: 2.2, gaze: .8 },
};

export interface FaceStyle { ink: string; w: number; h: number; spread: number; mouthY: number; mouthW: number; brow: 'soft' | 'straight'; glint: 'round' | 'bar' }

/** Cara común de la familia: ojos, brillos, cejas y boca. Cada personaje aporta tinta y proporciones. */
export function createFace(parent: Element, s: FaceStyle) {
  const line = { fill: 'none', stroke: s.ink, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  const eyes = [-1, 1].map((side) => el('path', { ...line, fill: s.ink, 'data-eye': side < 0 ? 'left' : 'right' }, parent));
  const glints = [0, 1].map(() => el('ellipse', { fill: '#fff', class: 'm2-detail' }, parent));
  const sparks = [0, 1].map(() => el('ellipse', { fill: '#fff', class: 'm2-detail' }, parent));
  const brows = [0, 1].map(() => el('path', { ...line, class: 'm2-fine', opacity: 0 }, parent));
  const mouth = el('path', { ...line, fill: s.ink, 'data-mouth': '' }, parent);

  return (p: Pose, x: number, y: number, lod: Lod) => {
    const L = FACE[lod];
    const w = s.w * L.w, h = s.h * L.h, spread = s.spread * L.spread;
    const level = p.tilt * .075;
    const strength = clamp01((Math.abs(p.brow) + Math.abs(p.browIn) * 1.2 - .33) * 6);
    const lit = p.open > .5 && p.smile < .5 ? .9 : 0;
    [-1, 1].forEach((side, i) => {
      const ex = x + side * spread, ey = y - side * level;
      set(eyes[i], { d: eyePath(ex, ey, w - L.lid, h - L.lid / 2, p.open, p.smile, p.squint, -side * p.browIn * 2.6), 'stroke-width': L.lid });
      const g = s.glint === 'round' ? { rx: w * .2, ry: w * .2 } : { rx: w * .13, ry: w * .25 };
      set(glints[i], { cx: f(ex - w * .16), cy: f(ey - h * .42 * Math.min(1, p.open)), rx: f(g.rx), ry: f(g.ry), opacity: lit });
      set(sparks[i], { cx: f(ex + w * .16), cy: f(ey + h * .42 * Math.min(1, p.open)), rx: f(w * .09), ry: f(w * .09), opacity: f(lit * .6 * clamp01(1 - p.smile * 3)) });
      // Cejas: solo cuando dicen algo. Hacia dentro, concentración; caídas por fuera, preocupación.
      const by = ey - h * Math.max(.55, p.open) * (1 - p.squint * .4) - 3.4 - Math.max(0, p.brow) * 1.6 - side * p.tilt * .12;
      const inner = p.browIn * 4.4 + Math.min(0, p.brow) * 3.2, outer = -Math.min(0, p.brow) * 1.8 - p.browIn * .8;
      const x1 = ex + side * w * .58, x2 = ex - side * w * .5, y1 = by + outer, y2 = by + inner;
      const bend = s.brow === 'soft' ? -1.7 : -.3;
      set(brows[i], { d: `M${f(x1)} ${f(y1)}Q${f((x1 + x2) / 2)} ${f((y1 + y2) / 2 + bend)} ${f(x2)} ${f(y2)}`, 'stroke-width': L.lid, opacity: f(strength) });
    });
    const mw = Math.max(L.mouthMin, s.mouthW + p.mouthW * 6);
    set(mouth, { d: mouthPath(x - p.gx * 2.6, y + s.mouthY + L.mouthY, mw, p.mouth, p.mouthOpen), 'stroke-width': L.mouth });
  };
}

/** Respiración del sueño: dos «z» que suben y se apagan. Solo en la mascota grande. */
export function createSnooze(parent: Element, color: string) {
  const zs = [0, 1].map(() => el('path', { d: 'M-3 -3.4H3L-3 3.4H3', fill: 'none', stroke: color, 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0, class: 'm2-detail' }, parent));
  const shown = new Follow(0, 14, 7.5);
  return (asleep: boolean, x: number, y: number, t: number, dt: number, still: boolean) => {
    const on = clamp01(shown.to(asleep ? 1 : 0, dt));
    zs.forEach((z, i) => {
      if (on < .01) return void z.setAttribute('opacity', '0');
      const k = still ? .3 + i * .4 : (t / 4.2 + i * .5) % 1;
      set(z, { transform: `translate(${f(x + k * 9 + Math.sin(k * 6) * 1.2)} ${f(y - k * 21)}) rotate(${f(-8 + k * 14)}) scale(${f(.62 + k * .5)})`, opacity: f(on * Math.sin(k * Math.PI) * .8) });
    });
  };
}

/** Contorno cerrado suave (Catmull-Rom → Bézier). */
export function smoothClosed(pts: readonly (readonly [number, number])[]) {
  const n = pts.length;
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + 'Z';
}

/** Trazo abierto suave por los puntos dados (brillos de contorno). */
export function smoothOpen(pts: readonly (readonly [number, number])[]) {
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

type Stop = [offset: number, color: string, opacity?: number];
export function gradient(defs: Element, kind: 'linearGradient' | 'radialGradient', id: string, stops: Stop[], attrs: Attrs) {
  const g = el(kind, { id, ...attrs }, defs);
  for (const [o, c, op = 1] of stops) el('stop', { offset: o, 'stop-color': c, 'stop-opacity': op }, g);
}

/** Color de señal del estado: el cuerpo conserva siempre el color del agente. */
export function toneOf(state: MascotState, agent: AgentId) {
  const tone = STATES[state].tone;
  return tone === 'agent' ? AGENT_COLORS[agent].main : TONES[tone];
}

/** Mismo color como token del tema, para las poses fijas (no hay transición que interpolar). */
export function toneToken(state: MascotState, agent: AgentId) {
  const tone = STATES[state].tone;
  return tone === 'agent' ? AGENT_COLORS[agent].main : `var(${TONE_TOKENS[tone]}, ${TONES[tone]})`;
}

/** Paso de tiempo de una pose fija: los muelles y el color llegan a su destino en un solo pintado. */
export const SNAP = 1;

const rgb = (h: string) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
/** Transición de color con suavizado exponencial (el tono nunca cambia de golpe). */
export function toneMixer(initial: string) {
  let cur = rgb(initial);
  return (target: string, dt: number, speed = 7) => {
    const t = rgb(target), a = dt >= SNAP ? 1 : 1 - Math.exp(-speed * dt);
    cur = cur.map((v, i) => v + (t[i] - v) * a);
    return `rgb(${cur.map((v) => Math.round(v)).join(' ')})`;
  };
}

/** Muelle escalar para movimiento secundario dentro del personaje. */
export class Follow {
  v: number; vel = 0;
  constructor(v = 0, private k = 90, private c = 9) { this.v = v; }
  to(target: number, dt: number) {
    if (dt >= SNAP) { this.v = target; this.vel = 0; return target; }
    const n = Math.ceil(dt / (1 / 120)), h = dt / n;
    for (let i = 0; i < n; i++) { this.vel += (-this.k * (this.v - target) - this.c * this.vel) * h; this.v += this.vel * h; }
    return this.v;
  }
}
