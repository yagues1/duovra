/**
 * Mascotas 2.0 · Living Entities (propuesta C elegida en el laboratorio de 1.0.7; redibujadas en 1.0.36).
 *  · Aura (Claude Code): gota cálida de contorno vivo, luz interior que sigue la mirada, una chispa
 *    suelta que flota sobre la cabeza y motas que orbitan solo con actividad real.
 *  · Flujo (Codex): superelipse de vidrio frío que se cuadra al trabajar, con un anillo que la ciñe por
 *    debajo de la cara, ondas de señal y una banda de lectura.
 *  · Nexo (Google): gema facetada de aristas rectas con dos núcleos engastados: el planificador, en la
 *    frente, y el ejecutor, en la base.
 * El contorno se recalcula por fotograma (32 vértices, Catmull-Rom), sin filtros SVG. El lienzo es
 * siempre 120 × 120; por debajo de 44 px se retiran los detalles finos (`m2-detail`) y el dibujo crece
 * dentro de él, y hasta 20 px se retira también lo secundario (`m2-fine`).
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
const FRAMING: Record<Lod, [scale: number, cy: number]> = { hero: [1, 60], mid: [1, 60], small: [1.2, 62], micro: [1.48, 69] };
const HALO_WIDTH: Record<Lod, number> = { hero: 2, mid: 2.4, small: 3.4, micro: 4.6 };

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
  const cheeks = [0, 1].map(() => el('ellipse', { rx: 4, ry: 2.4, fill: '#e0694a', opacity: 0, class: 'm2-detail' }, art));
  const face = createFace(art, { ink: '#2a1610', w: 8.4, h: 8.4, spread: 10.2, mouthY: 12.4, mouthW: 4.6, brow: 'soft', glint: 'round' });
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
    if (lod === 'micro') { gx = cx + 24; gy = cy - 28; size = p.sleeping || st === 'cancelled' ? 5 : 7; }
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
    const blush = f(p.sleeping ? .28 : .16 + p.smile * .4);
    set(cheeks[0], { cx: f(eyX - 17), cy: f(eyY + 9), opacity: blush });
    set(cheeks[1], { cx: f(eyX + 17), cy: f(eyY + 9), opacity: blush });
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
  const face = createFace(art, { ink: '#0a2730', w: 7.2, h: 8.8, spread: 9.8, mouthY: 12.4, mouthW: 4.2, brow: 'straight', glint: 'bar' });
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

/**
 * Nexo (Google, 1.0.19): gema facetada de ocho vértices con aristas rectas (no usa Catmull-Rom, a
 * diferencia de Aura y Flujo). La arista central se desplaza al «girar», lo que da volumen sin motor
 * 3D. Lleva dos núcleos engastados —planificador en la frente y ejecutor en la base— que evocan
 * Orchestrator: el planificador sale de su engaste al pensar y trabajar, un pulso los enlaza rodeando
 * la cara, y al terminar vuelve a su sitio.
 */
function createNexo(): Character {
  const c = AGENT_COLORS.google, id = nextId('m2n'), S = stage('google'), { art, defs } = S;
  gradient(defs, 'linearGradient', id + 'b', [[0, '#eceaff'], [.3, c.light], [.68, c.main], [1, c.deep]], { x1: .2, y1: 0, x2: .7, y2: 1 });
  // Mismo núcleo blanco de dos paradas que Aura y Flujo: sin halo de color permanente (1.0.20).
  gradient(defs, 'radialGradient', id + 'c', [[0, '#f4f2ff', .8], [1, '#f4f2ff', 0]], {});
  const U = (n: string) => `url(#${id}${n})`;
  const hair = { fill: 'none', stroke: '#f6f4ff', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

  const shadow = groundShadow(art);
  const halo = haloPath(art);
  const body = el('path', { fill: U('b'), stroke: U('b'), 'stroke-width': 4, 'stroke-linejoin': 'round' }, art);
  const lit = el('path', { fill: '#ffffff', opacity: .14 }, art);
  const dim = el('path', { fill: '#140f3a', opacity: .22 }, art);
  const crownLit = el('path', { fill: '#ffffff', opacity: .2, class: 'm2-detail' }, art);
  const baseDim = el('path', { fill: '#1b1250', opacity: .2, class: 'm2-detail' }, art);
  const girdle = el('path', { ...hair, 'stroke-width': 1, opacity: .4, class: 'm2-detail' }, art);
  const rim = el('path', { ...hair, stroke: '#ffffff', 'stroke-width': 1.7, opacity: .75, class: 'm2-detail' }, art);
  const glow = el('ellipse', { rx: 14, ry: 11, fill: U('c'), class: 'm2-fine' }, art);
  // Engastes oscuros: dan contraste a los núcleos y quedan vacíos cuando el planificador sale.
  const plannerSeat = el('path', { fill: '#1d1650', opacity: .72 }, art);
  const executorSeat = el('path', { fill: '#1d1650', opacity: .72, class: 'm2-fine' }, art);
  const link = el('path', { fill: 'none', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-dasharray': '2 3.4', opacity: 0, class: 'm2-detail' }, art);
  const executor = el('circle', { 'data-core': 'executor', class: 'm2-fine' }, art);
  const executorCore = el('circle', { fill: '#ffffff', class: 'm2-detail' }, art);
  const planner = el('path', { 'data-core': 'planner', 'stroke-linejoin': 'round', 'stroke-width': 1.2 }, art);
  const plannerCore = el('path', { fill: '#ffffff', opacity: .85 }, art);
  const face = createFace(art, { ink: '#16123a', w: 8, h: 8.2, spread: 10.4, mouthY: 11.8, mouthW: 4.6, brow: 'straight', glint: 'bar' });
  const snooze = createSnooze(art, c.light);

  const F = { spin: new Follow(0, 30, 8), split: new Follow(0, 40, 8), link: new Follow(0, 30, 8), px: new Follow(60, 45, 8), py: new Follow(40, 45, 8) };
  let lastT = 0, turn = 0, first = true;

  function render(p: Frame, still = false) {
    const { dt, tone, alert } = S.begin(p, lastT, still); lastT = p.t;
    const { state: st, t, work } = p, { lod } = S;
    const working = st === 'reading' || st === 'editing' || st === 'command' || st === 'streaming';
    // Giro de la gema: lento en reposo, más vivo al trabajar, quieto al esperar permiso o al dormir.
    if (!still) turn += dt * (p.sleeping || st === 'permission' ? 0 : st === 'command' ? 1.6 : work > .3 ? 1 : .35);
    const spin = F.spin.to(Math.sin(turn), dt);
    const cx = 60 + p.x * .55, cy = 70 + p.y;
    const W = 30.4 * (1 + p.sx), H = 32.4 * (1 + p.sy);
    const rot = (p.rot + p.tilt * .3) * Math.PI / 180;
    const R = (x: number, y: number): Pt => [cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)];
    const base = Math.min(H * .9, 105 - cy);
    const v: Pt[] = [
      R(0, -H), R(W * .72, -H * .48), R(W, H * .06), R(W * .64, base * .78),
      R(0, base), R(-W * .64, base * .78), R(-W, H * .06), R(-W * .72, -H * .48),
    ];
    const poly = (pts: Pt[]) => 'M' + pts.map((q) => `${f(q[0])} ${f(q[1])}`).join('L') + 'Z';
    const open = (pts: Pt[]) => poly(pts).slice(0, -1);
    body.setAttribute('d', poly(v));
    // Arista central desplazada por el giro: separa la cara iluminada de la sombreada.
    const rx = spin * W * .34;
    const top = v[0], bottom = v[4], mid = R(rx, H * .06), crown = R(rx * .8, -H * .48);
    set(lit, { d: poly([top, v[7], v[6], v[5], bottom, mid, crown]), opacity: f(.1 + Math.max(0, -spin) * .1) });
    set(dim, { d: poly([top, crown, mid, bottom, v[3], v[2], v[1]]), opacity: f(.14 + Math.max(0, spin) * .1) });
    crownLit.setAttribute('d', poly([top, v[7], crown]));
    baseDim.setAttribute('d', poly([v[6], R(rx, H * .5), v[2], v[3], bottom, v[5]]));
    girdle.setAttribute('d', open([v[7], crown, v[1]]));
    rim.setAttribute('d', open([v[6], v[7], top].map(([x, y]): Pt => [x + (cx - x) * .05, y + (cy - y) * .05])));
    shadow.setAttribute('rx', f(21 * (1 + p.sx) - p.y * .4));
    const grow = lod === 'micro' ? 1.24 : lod === 'small' ? 1.22 : 1.18;
    setHalo(halo, poly(v.map(([x, y]): Pt => [cx + (x - cx) * grow, cy + (y - cy) * grow])), tone, alert, lod);

    // Dos núcleos: planificador (rombo) y ejecutor (punto). Engastados en reposo; separados al trabajar.
    const split = F.split.to(lod === 'micro' || p.sleeping ? 0 : st === 'thinking' || st === 'preparing' ? 1 : working ? .75 : 0, dt);
    const lk = clamp(F.link.to(working || st === 'thinking' || st === 'preparing' ? 1 : 0, dt), 0, 1);
    const seat = R(p.gx * 1.5, -H * .73), hold = R(p.gx * 1.5, base * .7);
    const out = clamp(split * 1.6, 0, 1);
    const gx = seat[0] + (cx + p.gx * 4 + Math.cos(t * 1.4) * 9 - seat[0]) * out, gy = seat[1] + (cy - H - 10 + Math.sin(t * 2) * 1.4 - seat[1]) * out;
    if (first) { first = false; F.px.v = gx; F.py.v = gy; }
    const kx = F.px.to(gx, dt), ky = F.py.to(gy, dt);
    const unit = lod === 'micro' ? 6.2 : lod === 'small' ? 5.6 : 4.7;
    const k = unit * (1 + out * .16 + (st === 'done' && !still ? Math.sin(Math.min(1, p.lt / .9) * Math.PI) * .5 : 0));
    const gem = (x: number, y: number, r: number) => poly([[x, y - r], [x + r * .82, y], [x, y + r], [x - r * .82, y]]);
    const asleep = p.sleeping ? .5 : 1;
    plannerSeat.setAttribute('d', gem(seat[0], seat[1], unit + 2.4));
    set(planner, { d: gem(kx, ky, k), fill: tone, stroke: tone, opacity: asleep });
    set(plannerCore, { d: gem(kx - k * .06, ky - k * .1, k * .5), opacity: f(.9 * asleep) });
    const er = (lod === 'small' ? 3.8 : 3.3) + (working && !still ? (Math.sin(t * 6) + 1) * .4 : 0);
    const seatR = lod === 'small' ? 6.2 : 5.6;
    executorSeat.setAttribute('d', poly(Array.from({ length: 6 }, (_, i): Pt => [hold[0] + Math.cos(i * Math.PI / 3) * seatR * 1.1, hold[1] + Math.sin(i * Math.PI / 3) * seatR])));
    set(executor, { cx: f(hold[0]), cy: f(hold[1]), r: f(er), fill: tone, opacity: f(asleep * (.85 + lk * .15)) });
    set(executorCore, { cx: f(hold[0] - .4), cy: f(hold[1] - .5), r: f(er * .46), opacity: f(.9 * asleep) });
    // El enlace rodea la cara por la derecha; nunca cruza ojos ni boca.
    set(link, {
      d: `M${f(kx + k * .82)} ${f(ky)}C${f(cx + 37)} ${f(ky + 6)} ${f(cx + 37)} ${f(hold[1])} ${f(hold[0] + seatR * 1.2)} ${f(hold[1])}`,
      stroke: tone, opacity: f(lk * .85), 'stroke-dashoffset': f(still ? 0 : -t * 14),
    });
    set(glow, { cx: f(cx + p.gx * 7), cy: f(cy - 3 + p.gy * 5), opacity: f(.25 + p.glow * .45) });

    face(p, cx + p.gx * 6, cy - 6.5 + p.gy * 3.4, lod);
    snooze(p.sleeping, cx + 25, cy - 27, t, dt, still);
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
