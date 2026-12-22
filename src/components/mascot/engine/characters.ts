/**
 * Mascotas 2.0 · Living Entities (propuesta C elegida en el laboratorio de 1.0.7; redibujadas en 1.0.36).
 *  · Aura (Claude Code): gota cálida de contorno vivo, luz interior que sigue la mirada, una chispa
 *    suelta que flota sobre la cabeza y motas que orbitan solo con actividad real.
 *  · Flujo (Codex): superelipse de vidrio frío que se cuadra al trabajar, con un anillo que la ciñe por
 *    debajo de la cara, ondas de señal y una banda de lectura.
 *  · Nexo (Google): hexágono de cantos muy suaves con dos nodos satélite por orejas, el planificador y
 *    el ejecutor, que comparten órbita (redibujado en 1.0.37; antes era una gema apuntada).
 * El contorno se recalcula por fotograma (Catmull-Rom), sin filtros SVG. El lienzo es siempre 120 × 120;
 * por debajo de 44 px se retiran los detalles finos (`m2-detail`) y el dibujo crece dentro de él, y hasta
 * 24 px se retira también lo secundario (`m2-fine`).
 */
import type { AgentId } from '../../../lib/types';
import { Brain, type Frame } from './brain';
import { AGENT_COLORS, type MascotState } from './states';
import { createFace, createSnooze, el, set, f, smoothClosed, smoothOpen, gradient, toneOf, toneToken, toneMixer, Follow, nextId, lodOf, SNAP, type Lod } from './kit';

export interface Character {
  svg: SVGSVGElement;
  /** `still`: pose fija; muelles y color saltan a su destino en este mismo pintado. */
  render(p: Frame, still?: boolean): void;
  setLOD(px: number): void;
  /** Centro y radio relativos al SVG, para medir el acercamiento del puntero. */
  center: readonly [number, number];
  radius: number;
}

const N = 32;
type Pt = [number, number];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Encuadre del dibujo por nivel: escala y centro vertical que llenan el lienzo sin cortar halo ni anillo. */
const FRAMING: Record<Lod, [scale: number, cy: number]> = { hero: [1, 60], mid: [1, 60], small: [1.24, 63], micro: [1.48, 69] };
const HALO_WIDTH: Record<Lod, number> = { hero: 2, mid: 2.4, small: 3.2, micro: 4.4 };

/** Partes comunes: lienzo, encuadre, reloj entre pintados, color de señal y fuerza del halo. */
function stage(agent: AgentId) {
  const svg = root(agent);
  const defs = el('defs', {}, svg);
  const art = el('g', {}, svg);
  const mix = toneMixer(AGENT_COLORS[agent].main);
  const halo = new Follow(0, 60, 14);
  const S = {
    svg, defs, art, lod: 'hero' as Lod,
    begin(p: Frame, last: number, still: boolean) {
      const dt = still ? SNAP : clamp(p.t - last, .001, .05);
      const live = mix(toneOf(p.state, agent), dt);
      const alert = p.state === 'permission' ? (still ? .9 : .62 + p.alertPulse * .38) : p.state === 'error' ? .8 : 0;
      return { dt, tone: still ? toneToken(p.state, agent) : live, alert: clamp(halo.to(alert, dt), 0, 1) };
    },
    setLOD(px: number) {
      const lod = S.lod = lodOf(px);
      const [k, cy] = FRAMING[lod];
      art.setAttribute('transform', `translate(60 60) scale(${k}) translate(-60 ${-cy})`);
      svg.classList.toggle('m2-small', px < 44);
      svg.classList.toggle('m2-micro', lod === 'micro');
    },
  };
  return S;
}

/** El halo solo existe como señal (permiso pendiente o error) y se ve a cualquier tamaño, también fijo. */
const haloPath = (art: Element) => el('path', { 'data-halo': '', fill: 'none', 'stroke-linejoin': 'round', opacity: 0 }, art);
const setHalo = (halo: Element, d: string, tone: string, alert: number, lod: Lod) =>
  set(halo, { d, stroke: tone, fill: tone, 'fill-opacity': .1, 'stroke-width': HALO_WIDTH[lod], opacity: f(alert) });
const groundShadow = (art: Element) => {
  el('ellipse', { cx: 60, cy: 109, rx: 30, ry: 4.4, fill: '#000', opacity: .22, class: 'm2-detail' }, art);
  return el('ellipse', { cx: 60, cy: 109, rx: 22, ry: 2.8, fill: '#000', opacity: .42, class: 'm2-detail' }, art);
};

function root(agent: AgentId) {
  return el('svg', { viewBox: '0 0 120 120', class: 'm2', 'data-agent': agent, overflow: 'visible', 'aria-hidden': 'true', focusable: 'false' });
}

function createAura(): Character {
  const c = AGENT_COLORS.claude, id = nextId('m2a'), S = stage('claude'), { art, defs } = S;
  gradient(defs, 'radialGradient', id + 'b', [[0, '#ffe2cb'], [.32, c.light], [.72, c.main], [1, c.deep]], { cx: .38, cy: .3, r: .8 });
  gradient(defs, 'radialGradient', id + 'c', [[0, '#fff3e6', .75], [1, '#fff3e6', 0]], {});
  gradient(defs, 'radialGradient', id + 's', [[0, '#ffffff', .75], [1, '#ffffff', 0]], {});
  gradient(defs, 'linearGradient', id + 'd', [[.5, '#7c3420', 0], [1, '#4a1c10', .5]], { x1: .42, y1: 0, x2: .58, y2: 1 });
  gradient(defs, 'radialGradient', id + 'r', [[0, '#ffc9a3', .55], [1, '#ffc9a3', 0]], { cx: .64, cy: 1.02, r: .42 });
  const U = (n: string) => `url(#${id}${n})`;

  const shadow = groundShadow(art);
  const ring = haloPath(art);
  const body = el('path', { fill: U('b') }, art);
  const shade = el('path', { fill: U('d') }, art);
  const bounce = el('path', { fill: U('r'), class: 'm2-detail' }, art);
  const core = el('ellipse', { rx: 15, ry: 12, fill: U('c'), class: 'm2-fine' }, art);
  const spec = el('ellipse', { rx: 10, ry: 5.5, fill: U('s'), opacity: .6, class: 'm2-detail' }, art);
  const rim = el('path', { fill: 'none', stroke: '#fff6ee', 'stroke-width': 1.9, 'stroke-linecap': 'round', opacity: .7, class: 'm2-detail' }, art);
  const face = createFace(art, { ink: '#2e1a17', blush: '#e2603f', w: 9.2, h: 8.3, spread: 10.6, mouthY: 12.4, mouthW: 4.6, brow: 'soft', glint: 'round' });
  const motes = [0, 1, 2].map(() => el('circle', { r: 2, class: 'm2-detail' }, art));
  const spark = el('path', {}, art), sparkCore = el('circle', { fill: '#fff8f0', class: 'm2-fine' }, art);
  const snooze = createSnooze(art, c.light);
  const front = new WeakMap<Element, boolean>();

  const F = { lean: new Follow(0, 50, 7), amp: new Follow(1, 20, 8), mote: new Follow(0, 20, 8), sx: new Follow(0, 38, 7.5), sy: new Follow(0, 38, 7.5), size: new Follow(4.4, 60, 12), op: new Follow(.95, 60, 14) };
  let first = true, lastT = 0;

  function render(p: Frame, still = false) {
    const { dt, tone, alert } = S.begin(p, lastT, still); lastT = p.t;
    const { state: st, t, work } = p, { lod } = S;
    const amp = F.amp.to(p.sleeping ? .5 : 1 + work * .35 + (st === 'error' ? .3 : 0), dt);
    const lean = F.lean.to(p.x * .9 + p.near * p.gx * 4, dt);
    const cx = 60 + p.x * .6, cy = 70 + p.y, R = 31;
    const sx = 1 + p.sx, sy = 1 + p.sy;
    const rot = (p.rot + p.tilt * .35) * Math.PI / 180;
    const pts: Pt[] = [], mem: Pt[] = [];
    const gap = lod === 'micro' ? 6.2 : lod === 'small' ? 5.4 : 4.6;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const wob = Math.sin(a * 2 + t * .9) * .022 + Math.sin(a * 3 - t * 1.3 + 1) * .018 * amp + Math.sin(a * 5 + t * 2.1) * .005 * amp;
      const r = R * (1 + wob);
      let x = Math.cos(a) * r * sx, y = Math.sin(a) * r * sy;
      if (y < 0) {
        // Gota: hombros algo más estrechos y una punta blanda que se vence con la inercia.
        const up = Math.max(0, -Math.sin(a)), tip = up ** 12 * (p.sleeping ? 1.5 : 4.2);
        x = x * (1 - up * up * .06) + lean * (-y / R) * .45 + tip * lean * .12;
        y = y * 1.02 - tip;
      } else { x *= 1 + (y / R) * .08; y = Math.min(y, 106 - cy); }
      const xr = x * Math.cos(rot) - y * Math.sin(rot), yr = x * Math.sin(rot) + y * Math.cos(rot);
      pts.push([cx + xr, cy + yr]);
      const od = Math.hypot(xr, yr) || 1, off = gap + Math.sin(a * 4 - t * 1.6) * .5;
      mem.push([cx + xr + xr / od * off, cy + yr + yr / od * off]);
    }
    const d = smoothClosed(pts);
    for (const n of [body, shade, bounce]) n.setAttribute('d', d);
    setHalo(ring, smoothClosed(mem), tone, alert, lod);
    // Brillo de contorno: sigue la silueta por dentro, arriba a la izquierda.
    rim.setAttribute('d', smoothOpen(pts.slice(17, 22).map(([x, y]): Pt => [x + (cx - x) * .1, y + (cy - y) * .1])));
    shadow.setAttribute('rx', f(23 * sx - p.y * .4));

    // Chispa suelta sobre la cabeza, con inercia propia. En miniatura se recoge en la esquina.
    const top = pts[(N * 3) / 4];
    let gx = top[0] + p.gx * 5, gy = top[1] - 12 - p.glow * 2 + Math.sin(t * 1.6) * 1.6, size = 4.7, op = .95;
    if (st === 'thinking' || st === 'preparing') { gx += Math.cos(t * 1.9) * 11; gy += Math.sin(t * 1.9) * 3 - 2; }
    else if (st === 'reading' || st === 'command' || st === 'editing' || st === 'streaming') { gx += 17; gy += 6 + Math.sin(t * 3.2) * 1.2; }
    else if (st === 'permission') { gy -= 5; size = 5.2 + p.alertPulse * 1.6; }
    else if (st === 'done') { gy -= Math.sin(Math.min(1, p.lt / 1.1) * Math.PI) * 9; size = 5.6; }
    else if (st === 'error' || st === 'cancelled') { gx += 21; gy = top[1] + 3; size = 3.6; op = .6; }
    if (p.sleeping) { gx = top[0]; gy = top[1] - 3.4; size = 3.2; op = .55; }
    if (lod === 'micro') { gx = cx + 28; gy = cy - 29; size = p.sleeping || st === 'cancelled' ? 5.4 : 7.6; }
    else if (lod === 'small') size *= 1.45;
    if (first) { first = false; F.sx.v = gx; F.sy.v = gy; }
    const kx = F.sx.to(gx, dt), ky = F.sy.to(gy, dt);
    const k = Math.max(0, F.size.to(size, dt)), q = k * (lod === 'micro' ? .34 : .24), o = clamp(F.op.to(op, dt), 0, 1);
    set(spark, {
      d: `M0 ${f(-k * 1.12)}Q${f(q)} ${f(-q)} ${f(k)} 0Q${f(q)} ${f(q)} 0 ${f(k * 1.12)}Q${f(-q)} ${f(q)} ${f(-k)} 0Q${f(-q)} ${f(-q)} 0 ${f(-k * 1.12)}Z`,
      transform: `translate(${f(kx)} ${f(ky)}) rotate(${f(still ? 0 : Math.sin(t * .8) * 12 + clamp(F.sx.vel * .6, -40, 40))})`, fill: tone, opacity: f(o),
    });
    set(sparkCore, { cx: f(kx), cy: f(ky), r: f(k * .3), opacity: f(o * .9) });

    set(core, { cx: f(cx + lean * .35 + p.gx * 8), cy: f(cy - 6 + p.gy * 6), opacity: f(.2 + p.glow * .5) });
    set(spec, { cx: f(cx - 12 + lean * .6), cy: f(cy - 20), transform: `rotate(-32 ${f(cx - 12)} ${f(cy - 20)})` });

    const eyX = cx + lean * .45 + p.gx * 7, eyY = cy - 6 + p.gy * 5;
    face(p, eyX, eyY, lod);
    snooze(p.sleeping, cx + 24, cy - 27, t, dt, still);

    // Motas: solo con actividad real; pasan por delante a la altura del vientre, nunca sobre la cara.
    const on = F.mote.to(st === 'thinking' || st === 'preparing' ? 1 : st === 'permission' ? 0 : work > .3 ? .7 : st === 'done' ? .9 : 0, dt);
    motes.forEach((m, i) => {
      const a = t * (st === 'command' ? 2.4 : st === 'thinking' ? .9 : 1.4) + i * 2.094;
      const isFront = Math.sin(a) > 0;
      set(m, {
        cx: f(cx + Math.cos(a) * (40 + i * 3) * (st === 'done' ? 1 + Math.min(1.6, p.lt) * .3 : 1)),
        cy: f(cy + 14 + Math.sin(a) * (8 + i * 1.5) - (st === 'thinking' && !isFront ? 10 : 0)),
        r: f(isFront ? 2.3 : 1.5), fill: tone,
        opacity: f(clamp(on, 0, 1) * (isFront ? .95 : .4) * (st === 'done' ? Math.max(0, 1 - p.lt / 1.6) : 1)),
      });
      if (front.get(m) !== isFront) { front.set(m, isFront); art.insertBefore(m, isFront ? spark : ring); }
    });
  }

  return { svg: S.svg, render, setLOD: S.setLOD, center: [.5, .58], radius: .34 };
}

function createFlujo(): Character {
  const c = AGENT_COLORS.codex, id = nextId('m2f'), S = stage('codex'), { art, defs } = S;
  gradient(defs, 'radialGradient', id + 'b', [[0, '#e2fafb'], [.3, c.light], [.7, c.main], [1, '#2f7f92']], { cx: .36, cy: .28, r: .85 });
  gradient(defs, 'linearGradient', id + 'd', [[.5, '#0b4350', 0], [1, '#062a33', .5]], { x1: .42, y1: 0, x2: .58, y2: 1 });
  gradient(defs, 'radialGradient', id + 'c', [[0, '#f2feff', .8], [1, '#f2feff', 0]], {});
  gradient(defs, 'linearGradient', id + 'g', [[0, '#ffffff', .75], [.4, '#ffffff', .1], [.75, '#ffffff', 0], [1, '#bdf6ff', .4]], { x1: .2, y1: 0, x2: .7, y2: 1 });
  const U = (n: string) => `url(#${id}${n})`;

  const shadow = groundShadow(art);
  const halo = haloPath(art);
  const ringBack = el('path', { fill: 'none', 'stroke-linecap': 'round', opacity: .5 }, art);
  const nodeBack = el('circle', { class: 'm2-fine' }, art);
  const body = el('path', { fill: U('b') }, art);
  const shade = el('path', { fill: U('d') }, art);
  const core = el('ellipse', { rx: 14, ry: 10, fill: U('c'), class: 'm2-fine' }, art);
  const ripple = el('path', { fill: 'none', 'stroke-width': 1, opacity: 0, class: 'm2-detail' }, art);
  // Canto de vidrio: el mismo contorno, encogido, con luz arriba y un reflejo frío abajo.
  const bevel = el('path', { fill: 'none', stroke: U('g'), 'stroke-width': 1.5, class: 'm2-detail' }, art);
  const clip = el('path', {}, el('clipPath', { id: id + 'k' }, defs));
  const scan = el('rect', { x: 20, width: 80, height: 5, rx: 2.5, fill: '#f2feff', opacity: 0, 'clip-path': U('k'), class: 'm2-detail' }, art);
  const spec = el('path', { fill: 'none', stroke: '#fff', 'stroke-width': 2.6, 'stroke-linecap': 'round', opacity: .6, class: 'm2-detail' }, art);
  const face = createFace(art, { ink: '#12303b', blush: '#f2808c', w: 8.4, h: 8.4, spread: 10.4, mouthY: 12.4, mouthW: 4.2, brow: 'straight', glint: 'bar' });
  const ringShade = el('path', { fill: 'none', stroke: '#06303b', 'stroke-linecap': 'round', opacity: .4 }, art);
  const ringFront = el('path', { 'data-ring': '', fill: 'none', 'stroke-linecap': 'round' }, art);
  const ringLight = el('path', { fill: 'none', stroke: '#f2feff', 'stroke-width': .9, 'stroke-linecap': 'round', opacity: .75, class: 'm2-detail' }, art);
  const node = el('circle', { class: 'm2-fine' }, art), nodeCore = el('circle', { fill: '#f6ffff', class: 'm2-detail' }, art);
  const snooze = createSnooze(art, c.light);

  const F = { n: new Follow(3, 40, 10), ring: new Follow(0, 30, 9), wave: new Follow(0, 30, 9), scan: new Follow(0, 60, 14) };
  let lastT = 0, ringA = 0;

  function render(p: Frame, still = false) {
    const { dt, tone, alert } = S.begin(p, lastT, still); lastT = p.t;
    const { state: st, t, work } = p, { lod } = S;
    // Exactitud: más cuadrada al trabajar, más redonda al celebrar o dormir.
    const n = F.n.to(p.sleeping ? 2.5 : st === 'done' ? 2.6 : st === 'error' ? 2.8 : 3.1 + work * .8, dt);
    const wave = F.wave.to(work > .3 ? 1 : st === 'permission' ? .5 : 0, dt);
    const cx = 60 + p.x * .5, cy = 70 + p.y;
    const A = 31 * (1 + p.sx), B = 28.5 * (1 + p.sy);
    const rot = (p.rot + p.tilt * .3) * Math.PI / 180;
    const pts: Pt[] = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      let x = A * Math.sign(ca) * Math.abs(ca) ** (2 / n);
      let y = B * Math.sign(sa) * Math.abs(sa) ** (2 / n);
      const w = Math.sin(a * 4 - t * (st === 'command' ? 9 : 5)) * .011 * wave + Math.sin(a * 2 + t * 1.1) * .01;
      x *= 1 + w; y = Math.min(y * (1 + w), 106 - cy);
      pts.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]);
    }
    const d = smoothClosed(pts);
    const about = (k: number) => `translate(${f(cx)} ${f(cy)}) scale(${f(k)}) translate(${f(-cx)} ${f(-cy)})`;
    for (const q of [body, shade, clip]) q.setAttribute('d', d);
    set(bevel, { d, transform: about(.93) });
    shadow.setAttribute('rx', f(23 * (1 + p.sx) - p.y * .4));
    const ph = still ? .4 : (t * 1.2) % 1;
    set(ripple, { d, stroke: tone, opacity: f(clamp(wave, 0, 1) * .3 * (1 - ph)), transform: about(.72 + ph * .2) });
    const line = still ? .5 : (t * .9) % 1;
    set(scan, { y: f(cy - B + line * B * 2 - 2.5), opacity: f(clamp(F.scan.to(st === 'reading' ? .4 : 0, dt), 0, 1) * Math.sin(line * Math.PI)) });
    const grow = lod === 'micro' ? 1.2 : lod === 'small' ? 1.18 : 1.15;
    setHalo(halo, smoothClosed(pts.map(([x, y]): Pt => [cx + (x - cx) * grow, cy + (y - cy) * grow])), tone, alert, lod);
    set(core, { cx: f(cx + p.gx * 8), cy: f(cy - 5 + p.gy * 5), opacity: f(.2 + p.glow * .45) });
    spec.setAttribute('d', `M${f(cx - A * .7)} ${f(cy - B * .3)}Q${f(cx - A * .66)} ${f(cy - B * .7)} ${f(cx - A * .32)} ${f(cy - B * .76)}`);

    const eyX = cx + p.gx * 7, eyY = cy - 7.5 + p.gy * 3.6;
    face(p, eyX, eyY, lod);

    // Anillo: ciñe el cuerpo por debajo de la boca en todos los estados. Gira más rápido en comandos y
    // se nivela, quieto, mientras espera permiso.
    if (!still) ringA += dt * (p.sleeping ? .15 : st === 'command' ? 3.2 : work > .3 ? 1.6 : st === 'permission' ? 0 : .5);
    const up = F.ring.to(st === 'permission' || p.sleeping ? 1 : 0, dt);
    const rx = lod === 'micro' ? 37 : 43, ry = 8.8, ringY = cy + 13.2;
    const at = (a: number, dy = 0): Pt => [cx + Math.cos(a) * rx, ringY + Math.sin(a) * ry + dy];
    const arc = (from: number, dy = 0) => {
      const [x1, y1] = at(from, dy), [x2, y2] = at(from + Math.PI, dy);
      return `M${f(x1)} ${f(y1)}A${rx} ${ry} 0 0 1 ${f(x2)} ${f(y2)}`;
    };
    const tilt = `rotate(${f(-11 + p.tilt * .25 + up * 7)} ${f(cx)} ${f(ringY)})`;
    const thick = lod === 'micro' ? 4.4 : lod === 'small' ? 3.2 : 2.5;
    set(ringBack, { d: arc(Math.PI), transform: tilt, stroke: tone, 'stroke-width': thick * .8 });
    set(ringShade, { d: arc(0, 1.7), transform: tilt, 'stroke-width': thick + .8 });
    set(ringFront, { d: arc(0), transform: tilt, stroke: tone, 'stroke-width': thick });
    set(ringLight, { d: arc(0, -.5), transform: tilt });
    const na = .9 + ringA * 2.4, [nx, ny] = at(na), near = Math.sin(na) > 0, nr = lod === 'small' ? 4 : 3.1;
    set(node, { cx: f(nx), cy: f(ny), r: nr, transform: tilt, fill: tone, opacity: near ? 1 : 0 });
    set(nodeCore, { cx: f(nx - .5), cy: f(ny - .6), r: 1.4, transform: tilt, opacity: near ? .95 : 0 });
    set(nodeBack, { cx: f(nx), cy: f(ny), r: nr * .8, transform: tilt, fill: tone, opacity: near ? 0 : .6 });
    snooze(p.sleeping, cx + 25, cy - 25, t, dt, still);
  }

  return { svg: S.svg, render, setLOD: S.setLOD, center: [.5, .58], radius: .34 };
}

/** Radio de un hexágono de techo plano y cantos suaves con apotema 1; `p` alto, cantos más firmes. */
const hexRadius = (a: number, p: number) => {
  let sum = 0;
  for (let i = 0; i < 3; i++) sum += Math.abs(Math.cos(a - Math.PI / 2 - i * Math.PI / 3)) ** p;
  return sum ** (-1 / p);
};
const HEX = 36, RAD = Math.PI / 180;

/** Apertura de las orejas de Nexo desde la vertical, en grados: alzadas al atender, caídas al fallar o dormir. */
const EARS: Partial<Record<MascotState, number>> = {
  sleep: 64, selected: 43, typing: 53, queued: 54, sent: 42, preparing: 37, thinking: 29,
  permission: 44, done: 41, error: 66, cancelled: 62,
};

/**
 * Nexo (Google, 1.0.37): hexágono de techo plano, simétrico y satinado, con dos nodos satélite a modo de
 * orejas. Los dos viven en la misma órbita que rodea al cuerpo: en reposo descansan sobre los hombros, al
 * pensar se acercan, al trabajar se enciende el arco que los une y un pulso va de uno a otro, y con un
 * permiso o un error la órbita entera se cierra como halo, con los dos nodos engarzados en ella.
 */
function createNexo(): Character {
  const c = AGENT_COLORS.google, id = nextId('m2n'), S = stage('google'), { art, defs } = S;
  gradient(defs, 'radialGradient', id + 'b', [[0, '#f0eeff'], [.32, c.light], [.72, c.main], [1, c.deep]], { cx: .38, cy: .28, r: .84 });
  gradient(defs, 'radialGradient', id + 'c', [[0, '#f7f5ff', .75], [1, '#f7f5ff', 0]], {});
  gradient(defs, 'radialGradient', id + 's', [[0, '#ffffff', .8], [1, '#ffffff', 0]], {});
  gradient(defs, 'linearGradient', id + 'd', [[.5, '#2a1f7a', 0], [1, '#150d4a', .5]], { x1: .42, y1: 0, x2: .58, y2: 1 });
  gradient(defs, 'linearGradient', id + 'v', [[0, '#ffffff', .34], [.6, '#ffffff', .06], [1, '#ffffff', 0]], { x1: .3, y1: 0, x2: .6, y2: 1 });
  gradient(defs, 'radialGradient', id + 'n', [[0, '#ffffff', .62], [.42, '#ffffff', .08], [.6, '#1d1650', 0], [1, '#1d1650', .5]], { cx: .36, cy: .3, r: .78 });
  const U = (n: string) => `url(#${id}${n})`;

  const shadow = groundShadow(art);
  const halo = haloPath(art);
  const link = el('path', { 'data-link': '', fill: 'none', 'stroke-linecap': 'round', opacity: 0 }, art);
  const body = el('path', { fill: U('b') }, art);
  const shade = el('path', { fill: U('d') }, art);
  // Frente: un plano algo más claro bajo la luz, lo justo para que la cara se lea como un visor.
  const visor = el('path', { fill: U('v'), class: 'm2-detail' }, art);
  const core = el('ellipse', { rx: 15, ry: 11, fill: U('c'), class: 'm2-fine' }, art);
  const spec = el('ellipse', { rx: 9.5, ry: 4.6, fill: U('s'), opacity: .6, class: 'm2-detail' }, art);
  const rim = el('path', { fill: 'none', stroke: '#fbfaff', 'stroke-width': 1.9, 'stroke-linecap': 'round', opacity: .7, class: 'm2-detail' }, art);
  const nodes = (['planner', 'executor'] as const).map((role) => ({
    ball: el('circle', { 'data-core': role }, art),
    shade: el('circle', { fill: U('n'), class: 'm2-fine' }, art),
    seal: el('path', { fill: '#ffffff', class: 'm2-fine' }, art),
  }));
  const pulse = el('circle', { fill: '#ffffff', opacity: 0, class: 'm2-fine' }, art);
  const face = createFace(art, { ink: '#221c48', blush: '#f07fc0', w: 8.9, h: 8.3, spread: 10.6, mouthY: 12.2, mouthW: 4.6, brow: 'soft', glint: 'round' });
  const snooze = createSnooze(art, c.light);

  const F = {
    ear: new Follow(50, 70, 9), turn: new Follow(0, 40, 9), link: new Follow(0, 40, 11), firm: new Follow(12, 30, 9),
    pos: [new Follow(0, 95, 11), new Follow(0, 95, 11), new Follow(0, 95, 11), new Follow(0, 95, 11)],
  };
  let lastT = 0, first = true;

  function render(p: Frame, still = false) {
    const { dt, tone, alert } = S.begin(p, lastT, still); lastT = p.t;
    const { state: st, t, work } = p, { lod } = S, icon = lod === 'micro';
    const working = st === 'reading' || st === 'editing' || st === 'command' || st === 'streaming';
    const joined = working || st === 'thinking' || st === 'preparing';
    const cx = 60 + p.x * .55, cy = 71 + p.y;
    // Cantos más firmes al trabajar y más blandos al celebrar o dormir.
    const firm = F.firm.to(p.sleeping ? 8 : st === 'done' ? 10 : 12 + work * 4, dt);
    const A = icon ? 28 : 28.6, off = icon ? 8.4 : 9.6;
    const rot = (p.rot + p.tilt * .35) * RAD, cos = Math.cos(rot), sin = Math.sin(rot);
    /** Punto del contorno (`extra` = 0) o de la órbita, con `a` medido desde el eje horizontal. */
    const at = (a: number, extra = 0, k = 1, r = A * hexRadius(a, firm)): Pt => {
      const x = Math.cos(a) * (r * (1 + p.sx) * k * 1.03 + extra), y = Math.sin(a) * (r * (1 + p.sy) * k + extra);
      return [cx + x * cos - y * sin, cy + x * sin + y * cos];
    };
    // El contorno se calcula una vez por fotograma; cuerpo, frente, brillo y halo parten de él.
    const radii = Array.from({ length: HEX }, (_, i) => A * hexRadius((i / HEX) * Math.PI * 2, firm));
    const ringOf = (extra: number, k = 1) => radii.map((r, i) => at((i / HEX) * Math.PI * 2, extra, k, r));
    const pts = ringOf(0).map(([x, y]): Pt => [x, Math.min(y, 106)]);
    const d = smoothClosed(pts);
    for (const n of [body, shade]) n.setAttribute('d', d);
    visor.setAttribute('d', smoothClosed(ringOf(0, .84)));
    rim.setAttribute('d', smoothOpen(ringOf(-3.1).slice(20, 26)));
    shadow.setAttribute('rx', f(23 * (1 + p.sx) - p.y * .4));
    setHalo(halo, smoothClosed(ringOf(off)), tone, alert, lod);

    // Orejas: ángulo por estado, algo de deriva al pensar y rebote alterno al trabajar.
    const ear = F.ear.to((EARS[st] ?? 50) - p.near * 5 - p.spread * 6, dt);
    const turn = F.turn.to(st === 'thinking' && !still ? Math.sin(p.lt * 1.1) * 13 : 0, dt) + p.gx * 1.5;
    const beat = still ? 0 : working ? Math.sin(t * (st === 'command' ? 9 : 6)) : Math.sin(t * 1.5) * .45;
    const angles = [-90 - ear + turn, -90 + ear + turn];
    const r = icon ? 7.4 : lod === 'small' ? 7.2 : 6.8;
    nodes.forEach((node, i) => {
      const side = i ? 1 : -1;
      const [tx, ty] = at(angles[i] * RAD, off + side * beat * (working ? 1.1 : .5));
      const [fx, fy] = [F.pos[i * 2], F.pos[i * 2 + 1]];
      if (first) { fx.v = tx; fy.v = ty; }
      const x = fx.to(tx, dt), y = fy.to(ty, dt);
      const dim = p.sleeping ? .82 : 1;
      set(node.ball, { cx: f(x), cy: f(y), r: f(r), fill: tone, opacity: dim });
      set(node.shade, { cx: f(x), cy: f(y), r: f(r) });
      // Sello: rombo el planificador, punto el ejecutor.
      const k = i ? 1.9 : 2.7;
      set(node.seal, {
        d: i ? `M${f(x - k)} ${f(y)}a${k} ${k} 0 1 0 ${2 * k} 0a${k} ${k} 0 1 0 ${-2 * k} 0Z` : `M${f(x)} ${f(y - k)}L${f(x + k)} ${f(y)}L${f(x)} ${f(y + k)}L${f(x - k)} ${f(y)}Z`,
        opacity: f(p.sleeping ? .25 : .55 + clamp(p.glow, 0, 1) * .45),
      });
    });
    first = false;

    // Enlace: el tramo de órbita entre los dos nodos. En reposo apenas se insinúa.
    const lit = clamp(F.link.to(joined ? 1 : st === 'queued' ? .45 : 0, dt), 0, 1);
    const along = (k: number) => at((angles[0] + (angles[1] - angles[0]) * k) * RAD, off);
    set(link, {
      d: smoothOpen(Array.from({ length: 9 }, (_, i) => along(i / 8))), stroke: tone,
      'stroke-width': icon ? 3.4 : lod === 'small' ? 2.8 : 2,
      opacity: f(Math.max(lit * .92, icon || lod === 'small' || p.sleeping ? 0 : .3) * (1 - alert)),
    });
    const beatK = still ? .5 : (1 - Math.cos(t * (st === 'command' ? 4.6 : st === 'thinking' ? 2.2 : 3.2))) / 2;
    const [px, py] = along(.12 + beatK * .76);
    set(pulse, { cx: f(px), cy: f(py), r: lod === 'small' ? 3 : 2.4, opacity: f(lit * (joined ? 1 : 0)) });

    set(core, { cx: f(cx + p.gx * 8), cy: f(cy - 5 + p.gy * 5), opacity: f(.16 + p.glow * .42) });
    set(spec, { cx: f(cx - 11.5), cy: f(cy - 20), transform: `rotate(-18 ${f(cx - 11.5)} ${f(cy - 20)})` });
    face(p, cx + p.gx * 6.5, cy - 5.5 + p.gy * 4, lod);
    snooze(p.sleeping, cx + 17, cy - 37, t, dt, still);
  }

  return { svg: S.svg, render, setLOD: S.setLOD, center: [.5, .58], radius: .34 };
}

export function createCharacter(agent: AgentId): Character {
  switch (agent) {
    case 'claude': return createAura();
    case 'codex': return createFlujo();
    case 'google': return createNexo();
  }
}

export function renderStill(char: Character, brain: Brain) {
  const was = brain.reduced;
  brain.reduced = true;
  for (let i = 0; i < 30; i++) brain.update(1 / 30);
  char.render(brain.update(1 / 60), true);
  brain.reduced = was;
}

const poses = new Map<string, string>();
let definitions: SVGDefsElement | undefined;

/** Cada variante fija conserva los mismos trazos y gradientes y comparte una definición SVG. */
export function fixedCharacter(agent: AgentId, state: MascotState, size: number) {
  const lod = lodOf(size);
  const key = `${agent}:${state}:${lod}`;
  let pose = poses.get(key);
  if (!pose) {
    if (!definitions) {
      const sheet = el('svg', { width: 0, height: 0, 'aria-hidden': 'true', focusable: 'false' });
      sheet.style.position = 'absolute';
      document.body.appendChild(sheet);
      definitions = el('defs', {}, sheet);
    }
    pose = nextId('mascot-pose');
    const char = createCharacter(agent);
    const brain = new Brain(agent, { autoSleep: false, clock: 0 });
    brain.setState(state, true);
    char.setLOD(size);
    renderStill(char, brain);
    const unused = lod === 'micro' ? '.m2-detail, .m2-fine' : lod === 'small' ? '.m2-detail' : null;
    if (unused) char.svg.querySelectorAll(unused).forEach((node) => node.remove());
    const drawing = el('g', { id: pose }, definitions);
    drawing.append(...char.svg.childNodes);
    poses.set(key, pose);
  }
  const svg = root(agent);
  el('use', { href: '#' + pose }, svg);
  return svg;
}
