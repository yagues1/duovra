/** Lo que viste cada estancia: paredes, barra y rincones. Son dibujos quietos; lo único que se mueve es el vapor de la cafetera. */
import type { CSSProperties, ReactNode } from 'react';
import { at, path, project, type Vec3 } from '../../../lib/bots/office/iso';
import type { Item } from '../../../lib/bots/office/plan';
import { CLAY_POT, GRAPHITE, LEAVES, LINEN, METAL, OAK, PALE_OAK, WALNUT, mix, tint } from './materials';
import { Trailing } from './props';
import { Block, Disc, Drum, Halo, Line, Pane, Plane, Sheet, type Solid } from './solids';

/* ── Estudio ── */

/** Paño de listones de roble con una balda fina: libros, un cuenco y una planta que cuelga. */
export function Slats({ item }: { item: Item }) {
  const { h, z = 0, face } = item, side = face === 'x' ? 'x' : 'y', len = side === 'x' ? item.d : item.w;
  /** Del paño, a lo largo (`u`), hacia fuera (`out`) y hacia arriba, a la planta. */
  const p = (u: number, out: number, up: number): Vec3 => (side === 'x' ? [out, u, up] : [u, out, up]);
  const part = (u: number, out: number, up: number, l: number, deep: number, high: number, m: Solid['m']): Solid => (side === 'x' ? { x: out, y: u, z: up, w: deep, d: l, h: high, m } : { x: u, y: out, z: up, w: l, d: deep, h: high, m });
  const count = Math.round(len / 0.115), step = len / count, shelf = 1.28;
  const slat = (i: number) => { const a = i * step + 0.012, b = (i + 1) * step - 0.03; return path([p(a, 0.05, z), p(b, 0.05, z), p(b, 0.05, z + h), p(a, 0.05, z + h)]); };
  const tones = side === 'x' ? ['#6d4d37', '#76543c'] : ['#7f5b41', '#8a6448'];
  const books = ['#a5674c', '#cfc6b6', '#5b6d78', '#b0894a', '#6f7f6a', '#7a4f3d'];
  const pot = p(len - 0.36, 0.13, shelf + 0.04);
  return (
    <>
      <Pane axis={side} at={0.01} from={0} z={z} len={len} h={h} fill="#2a1c14" />
      {tones.map((tone, k) => <path key={tone} d={Array.from({ length: count }, (_, i) => (i % 3 === k || (k && i % 3 === 2) ? slat(i) : '')).join('')} fill={tone} />)}
      <path d={Array.from({ length: count }, (_, i) => `M${at(...p(i * step + 0.012, 0.05, z))}L${at(...p(i * step + 0.012, 0.05, z + h))}`).join('')} stroke="#b08a68" strokeWidth=".6" strokeOpacity=".45" />
      <Block {...part(0, 0, z + h, len, 0.07, 0.04, WALNUT)} />
      <path d={path([p(0.1, 0.051, shelf), p(len - 0.1, 0.051, shelf), p(len - 0.1, 0.051, shelf - 0.34), p(0.1, 0.051, shelf - 0.34)])} fill="#160d08" opacity=".28" />
      <Block {...part(0.1, 0.05, shelf, len - 0.2, 0.18, 0.04, PALE_OAK)} />
      {books.map((c, i) => <Block key={i} {...part(0.26 + i * 0.085, 0.07, shelf + 0.04, 0.072, 0.13, 0.2 + ((i * 5) % 4) * 0.025, tint(mix(c, '#3a322d', 0.18)))} />)}
      <Block {...part(0.9, 0.07, shelf + 0.04, 0.26, 0.13, 0.045, tint('#5b6d78'))} /><Block {...part(0.92, 0.075, shelf + 0.085, 0.22, 0.12, 0.04, tint('#cfc6b6'))} />
      <Trailing x={pot[0]} y={pot[1]} z={pot[2]} />
    </>
  );
}

/* ── Paredes ── */

const SKY = '#d8cdb9';
/** Láminas sobrias, en un lienzo de 100 × 100: paisaje, arcos, rama; y para los juegos, invasor, pala y peón. */
const PRINTS: ReactNode[] = [
  <><rect width="100" height="100" fill={SKY} /><circle cx="66" cy="34" r="13" fill="#c98a5f" /><path d="M0 66L26 44L48 64L70 48L100 70V100H0Z" fill="#7d8f86" /><path d="M0 82L34 66L64 82L100 72V100H0Z" fill="#4c6059" /></>,
  <><rect width="100" height="100" fill="#cfc3ae" /><path d="M20 88V54a30 30 0 0 1 60 0V88H66V54a16 16 0 0 0-32 0V88Z" fill="#a5674c" /><path d="M42 88V56a8 8 0 0 1 16 0V88Z" fill="#4f6470" /></>,
  <><rect width="100" height="100" fill="#ded5c4" /><path d="M50 90C48 66 52 40 50 14" fill="none" stroke="#55684f" strokeWidth="3" /><path d="M50 72C30 70 24 58 24 50C40 50 50 58 50 72ZM50 58C70 56 76 44 76 36C60 36 50 44 50 58ZM50 44C34 42 29 32 29 25C42 25 50 32 50 44Z" fill="#6f866a" /></>,
  <><rect width="100" height="100" fill="#2f3f49" /><path d="M36 28h8v8h12v-8h8v8h8v12h8v20h-8v-10h-6v14h-10v-8h-12v8H34V58h-6v10h-8V48h8V36h8Z" fill="#c9b48e" /><path d="M36 46h8v8h-8ZM56 46h8v8h-8Z" fill="#2f3f49" /></>,
  <><rect width="100" height="100" fill="#d8cdb9" /><circle cx="44" cy="42" r="24" fill="#a5533f" /><path d="M58 60L74 80" stroke="#8a6a44" strokeWidth="10" strokeLinecap="round" /><circle cx="76" cy="28" r="7" fill="#f3ead9" stroke="#a2988a" strokeWidth="1.5" /></>,
  <><rect width="100" height="100" fill="#6b5a4b" /><path d="M0 0H50V50H0ZM50 50H100V100H50Z" fill="#7d6a58" /><path d="M50 22a11 11 0 0 1 7 19c0 12 4 20 11 30H32c7-10 11-18 11-30a11 11 0 0 1 7-19ZM28 76H72V84H28Z" fill="#e2d6c0" /></>,
];

/** Cuadro con marco de roble y paspartú. Los de la Sala de Juegos llevan un aplique de luz cálida encima. */
export function Art({ item }: { item: Item }) {
  const { w, d, h, z = 1, variant = 0 } = item, lit = variant > 2, inner = d + 0.002, edge = 0.05;
  return (
    <>
      <Pane axis="y" at={0} from={0.03} z={z - 0.05} len={w + 0.02} h={h} fill="#0d0a09" opacity={0.3} />
      <Block z={z} w={w} d={d} h={h} m={variant % 2 ? METAL : OAK} />
      <Plane o={[edge, inner, z + h - edge]} u={[w - edge, inner, z + h - edge]} v={[edge, inner, z + edge]}><rect width="100" height="100" fill="#e9e1d2" /><g transform="translate(9 9) scale(.82)">{PRINTS[variant % PRINTS.length]}</g></Plane>
      {lit && (
        <>
          <Halo x={w / 2} y={d} z={z + h * 0.72} r={0.5} flat={false} opacity={0.55} />
          <Line from={[w / 2, 0, z + h + 0.1]} to={[w / 2, 0.12, z + h + 0.1]} stroke="#8a6a44" width={1.4} />
          <Line from={[w * 0.24, 0.12, z + h + 0.09]} to={[w * 0.76, 0.12, z + h + 0.09]} stroke="#b08a58" width={3} /><Line from={[w * 0.27, 0.13, z + h + 0.065]} to={[w * 0.73, 0.13, z + h + 0.065]} stroke="#ffe3b4" width={1.2} />
        </>
      )}
    </>
  );
}

/** Reloj de pared: esfera clara, cuatro marcas y dos agujas. Está parado a las diez y diez: es un adorno. */
export function Clock({ item }: { item: Item }) {
  const { w, d, h, z = 1.5 } = item;
  const face = (y: number, dx: number, dz: number) => ({ o: [dx, y, z + h + dz] as Vec3, u: [w + dx, y, z + h + dz] as Vec3, v: [dx, y, z + dz] as Vec3 });
  return (
    <>
      <Plane {...face(0, 0.04, -0.05)}><circle cx="50" cy="50" r="50" fill="#0d0a09" opacity=".32" /></Plane>
      <Plane {...face(0, 0, 0)}><circle cx="50" cy="50" r="50" fill="#121315" /></Plane>
      <Plane {...face(d, 0, 0)}>
        <circle cx="50" cy="50" r="50" fill="#1b1c1f" /><circle cx="50" cy="50" r="43" fill="#e2dbcd" />
        <path d="M50 12V20M50 80V88M12 50H20M80 50H88" stroke="#4a4541" strokeWidth="4" strokeLinecap="round" />
        <path d="M50 50L31 39M50 50L74 32" stroke="#1b1c1f" strokeWidth="5" strokeLinecap="round" /><circle cx="50" cy="50" r="4.5" fill="#b0694c" />
      </Plane>
    </>
  );
}

/** Carta de la Cafetería, a tiza: una taza y cuatro líneas con su precio. Sin palabras, así vale en cualquier idioma. */
export function Menu({ item }: { item: Item }) {
  const { w, d, h, z = 1 } = item, y = d + 0.002;
  return (
    <>
      <Pane axis="y" at={0} from={0.03} z={z - 0.05} len={w + 0.02} h={h} fill="#0d0a09" opacity={0.3} />
      <Block z={z} w={w} d={d} h={h} m={OAK} />
      <Plane o={[0.05, y, z + h - 0.05]} u={[w - 0.05, y, z + h - 0.05]} v={[0.05, y, z + 0.05]}>
        <rect width="100" height="100" fill="#23282a" /><path d="M0 70L100 20V44L0 94Z" fill="#fff" opacity=".03" />
        <g fill="none" stroke="#e8dfce" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M37 17H59V25a9 9 0 0 1-9 9H46a9 9 0 0 1-9-9ZM59 19h4a4.5 4.5 0 0 1 0 9h-4.5" />
          <path d="M14 50H56M14 63H48M14 76H60M14 89H42" opacity=".85" />
        </g>
        <path d="M76 50H87M76 63H87M76 76H87M76 89H87" stroke="#e0b663" strokeWidth="3.6" strokeLinecap="round" />
      </Plane>
    </>
  );
}

/* ── Cafetería ── */

/** Cafetera espresso de dos grupos, con tazas a calentar encima y un hilo de vapor. */
export function Espresso({ x, y, z, busy }: { x: number; y: number; z: number; /** Preparando uno: chorro, piloto y una bocanada de vapor. */ busy?: boolean }) {
  const w = 0.82, steel = tint('#b4b0a8', 0.45), front = y + 0.4, cup = project(x + 0.26, front - 0.06, z + 0.2);
  return (
    <g className="of-use" transform={`translate(${project(x, y).x} ${project(x, y).y})`}>
      <Sheet x={-0.03} y={-0.02} z={z + 0.001} w={w + 0.1} d={0.5} fill="#0d0a09" opacity={0.35} />
      <Block z={z} w={w} d={0.42} h={0.07} m={METAL} />
      <Sheet x={0.05} y={0.2} z={z + 0.071} w={w - 0.1} d={0.19} fill="#55585e" />
      <Block z={z + 0.07} w={w} d={0.18} h={0.2} m={steel} />
      <Block z={z + 0.27} w={w} d={0.4} h={0.17} m={tint('#9a5a46', 0.35)} />
      <Pane axis="y" at={0.402} from={0.04} z={z + 0.29} len={w - 0.08} h={0.05} fill="#1b1c1f" />
      <Disc x={w * 0.5} y={0.403} z={z + 0.385} r={0.03} fill={busy ? '#ffb75c' : '#efe6d4'} />
      {[0.26, 0.58].map((gx) => (
        <g key={gx}>
          <Drum x={gx} y={0.32} z={z + 0.21} r={0.05} h={0.06} m={GRAPHITE} />
          <Line from={[gx, 0.34, z + 0.22]} to={[gx, 0.5, z + 0.21]} stroke="#3a2a20" width={2.4} />
        </g>
      ))}
      <Drum x={0.26} y={0.3} z={z + 0.071} r={0.04} r2={0.05} h={0.08} m={tint('#e2dbcd', 0.4)} /><Disc x={0.26} y={0.3} z={z + 0.151} r={0.036} fill="#3a2418" />
      <Line from={[w - 0.05, 0.36, z + 0.27]} to={[w - 0.02, 0.42, z + 0.1]} stroke="#c9cdd2" width={1.3} />
      {[0.16, 0.3, 0.44].map((cx, i) => <Drum key={cx} x={cx} y={0.14 + (i % 2) * 0.1} z={z + 0.44} r={0.045} r2={0.055} h={0.07} m={tint(['#d6cdbd', '#cfc6b6', '#5b6d78'][i], 0.4)} />)}
      <path className="of-vapor" d={`M${(cup.x - project(x, y).x).toFixed(1)} ${(cup.y - project(x, y).y).toFixed(1)}c-2.4 -3 2.4 -5 0 -8.4s1.8 -4.6 .2 -7.4m4.4 13c-1.8 -2.4 1.8 -4 0 -6.6`} fill="none" stroke="#fff4de" strokeWidth="1.1" strokeLinecap="round" opacity=".34" />
      {busy && (
        <g transform={`translate(${(cup.x - project(x, y).x).toFixed(1)} ${(cup.y - project(x, y).y).toFixed(1)})`}>
          <path className="of-pour" d="M0 -3V5" stroke="#4a2f20" strokeWidth="1.3" strokeLinecap="round" />
          {[[-7, 0], [1, 1], [8, 2]].map(([dx, i]) => <path key={i} className="of-puff" style={{ '--i': i } as CSSProperties} d={`M${dx} -12c-3 -4 3 -6 0 -10.4s2.2 -5.4 .2 -9`} fill="none" stroke="#fff4de" strokeWidth="1.7" strokeLinecap="round" opacity=".6" />)}
        </g>
      )}
    </g>
  );
}

/** Bollería bajo una campana de cristal. `x`, `y`: su centro. */
export function Pastries({ x, y, z }: { x: number; y: number; z: number }) {
  const p = project(x, y, z + 0.05), rx = 10.4, ry = 5.2, top = 14;
  const bun = (dx: number, dy: number, turn: number, c: string) => <g key={dx} transform={`translate(${p.x + dx} ${p.y + dy}) rotate(${turn})`}><path d="M-4.6 1.4C-4.4 -2.6 4.4 -2.6 4.6 1.4C2.4 .2 -2.4 .2 -4.6 1.4Z" fill={c} stroke="#7d4f27" strokeWidth=".6" strokeLinejoin="round" /><path d="M-1.6 -1.4L-1.2 .6M1.6 -1.4L1.2 .6" stroke="#7d4f27" strokeWidth=".6" /></g>;
  return (
    <>
      <Drum x={x} y={y} z={z} r={0.1} r2={0.08} h={0.03} m={PALE_OAK} /><Drum x={x} y={y} z={z + 0.03} r={0.27} h={0.02} m={PALE_OAK} />
      {bun(-3.4, -1.2, -14, '#c48b51')}{bun(3.6, -0.8, 12, '#b57a42')}{bun(0, 2, 0, '#cf9a60')}{bun(0.4, -3.2, 6, '#c48b51')}
      <path d={`M${p.x - rx} ${p.y}V${p.y - top + 7}C${p.x - rx} ${p.y - top - 3} ${p.x + rx} ${p.y - top - 3} ${p.x + rx} ${p.y - top + 7}V${p.y}A${rx} ${ry} 0 0 1 ${p.x - rx} ${p.y}Z`} fill="#dcebee" fillOpacity=".15" stroke="#e6f1f2" strokeOpacity=".6" strokeWidth=".8" />
      <path d={`M${p.x - rx + 2.6} ${p.y - 1}V${p.y - top + 7}Q${p.x - rx + 3} ${p.y - top + 2.4} ${p.x - 3.4} ${p.y - top + 1.2}`} fill="none" stroke="#fff" strokeWidth="1.1" strokeOpacity=".5" strokeLinecap="round" />
      <circle cx={p.x} cy={p.y - top - 1.6} r="1.7" fill="#c09a6c" stroke="#7d5f3c" strokeWidth=".5" />
    </>
  );
}

/** Hoja de monstera hacia arriba, con sus cortes; el tallo nace en el origen. */
const SPLIT = 'M0 0C-3 -1 -9 0 -11.5 -4L-6 -5.4L-13.4 -8.6C-14 -11.6 -13.6 -14 -12.6 -16L-6 -12.4L-11.4 -19.4C-9.6 -22.4 -7.4 -24.4 -5 -25.8L-3 -18L-2 -27.4C-1.2 -28.4 -.4 -29.2 0 -30C.4 -29.2 1.2 -28.4 2 -27.4L3 -18L5 -25.8C7.4 -24.4 9.6 -22.4 11.4 -19.4L6 -12.4L12.6 -16C13.6 -14 14 -11.6 13.4 -8.6L6 -5.4L11.5 -4C9 0 3 -1 0 0Z';
/** Monstera alta en su maceta: la planta de esquina de la Cafetería. */
export function Monstera({ item }: { item: Item }) {
  const { w, d, h } = item, cx = w / 2, cy = d / 2, p = project(cx, cy, 0.44), s = h / 1.7;
  const leaves: [dx: number, dy: number, turn: number, size: number, tone: number][] = [
    [-15, -30, -58, 0.62, 2], [16, -32, 56, 0.64, 2], [-9, -48, -30, 0.7, 0], [11, -50, 34, 0.7, 0], [0, -60, 2, 0.72, 1], [-17, -14, -84, 0.52, 0], [17, -15, 82, 0.54, 1], [-2, -32, -10, 0.6, 3],
  ];
  return (
    <>
      <Drum x={cx} y={cy} r={0.2} r2={0.26} h={0.44} m={CLAY_POT} /><Disc x={cx} y={cy} z={0.44} r={0.22} fill="#2a1f18" />
      <path d={leaves.map(([dx, dy]) => `M${p.x} ${p.y}Q${(p.x + dx * 0.2 * s).toFixed(1)} ${(p.y + dy * 0.7 * s).toFixed(1)} ${(p.x + dx * s).toFixed(1)} ${(p.y + dy * s).toFixed(1)}`).join('')} fill="none" stroke="#4a5e4a" strokeWidth="1.5" strokeLinecap="round" />
      {leaves.map(([dx, dy, turn, size, tone], i) => (
        <g key={i} transform={`translate(${(p.x + dx * s).toFixed(1)} ${(p.y + dy * s).toFixed(1)}) rotate(${turn}) scale(${(size * s).toFixed(3)})`}>
          <path d={SPLIT} fill={LEAVES[tone]} stroke="#35443a" strokeWidth=".9" strokeOpacity=".6" strokeLinejoin="round" /><path d="M0 -1V-26" stroke="#a9bd9f" strokeWidth=".9" strokeOpacity=".5" />
        </g>
      ))}
    </>
  );
}

/* ── Sala de Juegos ── */

/** Balda baja con cajas de juegos, un cubilete de dados y dos mandos. */
export function GameShelf({ item }: { item: Item }) {
  const { w, d, h } = item, mid = 0.42;
  const box = (x: number, z: number, bw: number, bh: number, c: string, stripe = '#e2d6c0') => (
    <g key={`${x}${z}`}><Block x={x} y={0.05} z={z} w={bw} d={d - 0.09} h={bh} m={tint(mix(c, '#3a322d', 0.12), 0.24)} /><Pane axis="y" at={d - 0.038} from={x + 0.04} z={z + bh * 0.32} len={bw * 0.4} h={bh * 0.36} fill={stripe} opacity={0.75} /></g>
  );
  const pad = (x: number, c: string) => { const p = project(x, d * 0.62, h + 0.02); return <g key={x} transform={`translate(${p.x} ${p.y}) rotate(24) scale(.82)`}><path d="M-5 -2.2C-7 -2.2 -7.4 2 -6.2 2.6C-5 3 -4.2 1.6 -3.4 1.2H3.4C4.2 1.6 5 3 6.2 2.6C7.4 2 7 -2.2 5 -2.2Z" fill={c} stroke="#23262c" strokeWidth=".8" strokeLinejoin="round" /><circle cx="3.6" cy="-.4" r=".9" fill="#c4553f" /><path d="M-4.6 -.4h2M-3.6 -1.3v1.8" stroke="#23262c" strokeWidth=".8" /></g>; };
  return (
    <>
      <Block w={w} d={d} h={0.05} m={OAK} />
      <Pane axis="y" at={0.02} from={0.03} z={0.05} len={w - 0.06} h={h - 0.08} fill="#1d1410" />
      <Block w={0.05} d={d} h={h} m={OAK} />
      {box(0.09, 0.05, 0.4, 0.09, '#a5674c')}{box(0.1, 0.14, 0.37, 0.08, '#4f6470')}{box(0.12, 0.22, 0.33, 0.07, '#b0894a', '#3a322d')}
      {box(0.56, 0.05, 0.1, 0.27, '#6f7f6a')}{box(0.67, 0.05, 0.09, 0.24, '#8a6f86')}{box(0.77, 0.05, 0.1, 0.28, '#5b6d78')}
      <Block x={0.03} y={0.01} z={mid} w={w - 0.06} d={d - 0.02} h={0.04} m={OAK} />
      {box(0.09, mid + 0.04, 0.09, 0.26, '#5b6d78')}{box(0.19, mid + 0.04, 0.1, 0.29, '#b0694c')}{box(0.3, mid + 0.04, 0.08, 0.24, '#cfc6b6', '#7a4f3d')}
      {box(0.48, mid + 0.04, 0.38, 0.1, '#7a4f3d')}{box(0.5, mid + 0.14, 0.34, 0.08, '#7d9474')}
      <Block x={w - 0.05} w={0.05} d={d} h={h} m={OAK} />
      <Block z={h - 0.04} w={w} d={d} h={0.05} m={OAK} />
      {pad(0.2, '#b4bfce')}{pad(0.5, '#d8cdb9')}
      <Drum x={w - 0.16} y={0.15} z={h + 0.01} r={0.055} r2={0.065} h={0.13} m={WALNUT} /><Block x={w - 0.3} y={0.2} z={h + 0.01} w={0.05} d={0.05} h={0.05} m={LINEN} />
    </>
  );
}

/** Banco bajo de roble con su colchoneta. */
export function Bench({ item }: { item: Item }) {
  const { w, d, h } = item, seat = tint('#6b7a86', 0.24);
  return (
    <>
      {[0.12, w - 0.2].map((x) => <Block key={x} x={x} y={0.04} w={0.08} d={d - 0.08} h={h - 0.12} m={METAL} />)}
      <Block z={h - 0.13} w={w} d={d} h={0.05} m={OAK} />
      {[0, 1].map((i) => <Block key={i} x={0.04 + (i * (w - 0.08)) / 2} y={0.03} z={h - 0.08} w={(w - 0.08) / 2 - 0.02} d={d - 0.06} h={0.08} m={seat} soft={2.4} />)}
    </>
  );
}
