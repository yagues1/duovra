/** Lo que se enciende o se mueve cuando alguien lo usa: pantallas de trabajo, portátiles y juegos. */
import { useId, type CSSProperties, type ReactNode } from 'react';
import { BUDDY_TONES, buddyShape, type Avatar, type BuddyColor, type BuddyShape } from '../../../lib/bots/buddy';
import { canvasAt, handsOn, toBody, toCanvas, bodyPoint } from '../../../lib/bots/office/body';
import { AHEAD, isBack, type Facing } from '../../../lib/bots/office/facing';
import { project, type Point, type Vec3 } from '../../../lib/bots/office/iso';
import type { Item } from '../../../lib/bots/office/plan';
import type { Power } from '../../../lib/bots/office/pose';
import { BuddyDefs, buddyPaint } from '../Buddy';
import type { Paint } from '../buddyPaint';
import { Limb, type Reach } from './buddyLimb';
import { farReach, typingReach } from './buddyPose';
import { METAL, PALE_OAK, WALNUT, mix, tint } from './materials';
import { Block, Disc, Drum, Halo, Line, Pane, Plane, Sheet } from './solids';

/** Lo que un mueble necesita saber de quien lo usa. Viaja como texto para no redibujar el mueble en cada cambio. */
export type Crew = { color: BuddyColor; shape: BuddyShape };
export const crewKey = ({ color, shape }: Avatar) => `${color}:${shape}`;
export const readCrew = (key: string): Crew[] => (key ? key.split(',').map((one) => { const [color, shape] = one.split(':'); return { color, shape } as Crew; }) : []);

/** `crew`: quienes lo están usando, por orden de sitio. */
export interface GearProps { item: Item; power: Power; crew: readonly Crew[] }

/** La parte de los brazos que pasa por encima de un mueble: el mismo brazo (o ala) y la misma pintura que la mascota. */
function Reaching({ who, children }: { who: Crew; children: (paint: Paint) => ReactNode }) {
  const pid = 'og' + useId().replace(/\W/g, ''), paint = buddyPaint({ v: 1, detail: 'none', ...who }, 'large', pid);
  return <><defs><BuddyDefs pid={pid} paint={paint} detail="none" color={who.color} metal={false} grounded={false} /></defs>{children(paint)}</>;
}
/** Un brazo en el lienzo de quien está en `seat`, colocado en la escena. */
const Arm = ({ who, seat, face, reach, paint, joined }: { who: Crew; seat: Vec3; face: Facing; reach: Reach; paint: Paint; joined?: boolean }) =>
  <g transform={canvasAt(seat, face)}><Limb shape={who.shape} reach={reach} paint={paint} joined={joined} out /></g>;
const px = (value: number) => `${value.toFixed(2)}px`;
const nth = (i: number) => ({ '--i': i }) as CSSProperties;

/* ── Pantallas de trabajo ── */

const CODE: [x: number, y: number, w: number, color: string][] = [
  [9, 12, 34, '#ffe2b4'], [9, 26, 62, '#bfe3e6'], [18, 40, 46, '#d9efe9'], [18, 54, 66, '#bfe3e6'], [18, 68, 30, '#ffc79a'], [9, 82, 44, '#bfe3e6'],
];

/** Lo que se ve en un monitor o portátil según el turno. Va dentro de un `Plane`. */
export function Work({ power }: { power: Power }) {
  if (power === 'off') return <><rect width="100" height="100" fill="#17191d" /><path d="M5 5H42L20 95H5Z" fill="#fff" opacity=".035" /></>;
  if (power === 'ask') return (
    <>
      <rect width="100" height="100" fill="#2b2620" />
      <rect x="20" y="22" width="60" height="56" rx="7" fill="#3a3126" stroke="#e8bf7f" strokeWidth="3" />
      <rect x="29" y="34" width="42" height="6" rx="3" fill="#e8bf7f" /><rect x="29" y="47" width="28" height="5" rx="2.5" fill="#a98d63" />
      <rect className="of-cursor" x="29" y="60" width="19" height="10" rx="4" fill="#e8bf7f" /><rect x="52" y="60" width="19" height="10" rx="4" fill="#5b4c38" />
    </>
  );
  if (power === 'fail') return (
    <>
      <rect width="100" height="100" fill="#2e1d20" />
      <path d="M50 18L78 72H22Z" fill="none" stroke="#f39ca7" strokeWidth="6" strokeLinejoin="round" /><path d="M50 37V54M50 62V63" stroke="#f39ca7" strokeWidth="6.5" strokeLinecap="round" />
      <rect x="22" y="83" width="56" height="5" rx="2.5" fill="#8d5a62" />
    </>
  );
  const thinking = power === 'think';
  return (
    <>
      <rect width="100" height="100" fill="url(#of-display)" />
      <g className={thinking ? undefined : 'of-code'}>
        {(thinking ? CODE.slice(0, 3) : CODE).map(([x, y, w, color], i) => <rect key={i} x={x} y={y} width={w} height="6" rx="3" fill={color} opacity={thinking ? 0.5 : 0.95} style={nth(i)} />)}
      </g>
      {thinking
        ? <g className="of-dots">{[0, 1, 2].map((i) => <rect key={i} x={18 + i * 15} y="58" width="8" height="10" rx="4" fill="#ffe2b4" style={nth(i)} />)}</g>
        : <rect className="of-cursor" x="58" y="80" width="5" height="10" fill="#ffe2b4" />}
    </>
  );
}

/** Color que echa la pantalla sobre la mesa. */
const cast = (power: Power) => (power === 'ask' || power === 'fail' ? 'warm' : 'cool');

/** Monitor sobre su peana, dando la pantalla a `+y`. `x`, `y` es el centro del pie. */
export function Monitor({ x, y, z, w, h, power, chart }: { x: number; y: number; z: number; w: number; h: number; power: Power; chart?: boolean }) {
  const lift = 0.15, x0 = x - w / 2, face = y + 0.055, foot = z + lift;
  return (
    <>
      {power !== 'off' && <Halo x={x} y={y - 0.02} z={foot + h / 2} r={w * 0.86} flat={false} tone={cast(power)} opacity={0.4} />}
      <Drum x={x} y={y} z={z} r={0.12} h={0.02} m={METAL} />
      <Block x={x - 0.03} y={y - 0.03} z={z} w={0.06} d={0.05} h={lift + 0.06} m={METAL} />
      <Block x={x0} y={y} z={foot} w={w} d={0.05} h={h} m={METAL} />
      <Plane o={[x0 + 0.035, face, foot + h - 0.035]} u={[x0 + w - 0.035, face, foot + h - 0.035]} v={[x0 + 0.035, face, foot + 0.04]}>
        {chart && power !== 'off' ? (
          <>
            <rect width="100" height="100" fill="url(#of-display)" />
            {[36, 58, 46, 74, 62].map((v, i) => <rect key={i} x={12 + i * 16} y={88 - v} width="10" height={v} fill={i === 3 ? '#ffd092' : '#9fd0d6'} opacity=".9" />)}
          </>
        ) : <Work power={power} />}
      </Plane>
    </>
  );
}

/* ── Portátil ── */

/**
 * Portátil de quien se sienta ahí, orientado hacia su dueño. La tapa gira sobre la bisagra del fondo: en esta
 * proyección, cerrarla equivale a inclinar y aplastar su propio plano (`--fold`), así que basta con `transform`.
 */
export function Laptop({ item, power, crew, hands }: GearProps & { /** Su dueño teclea: sin eso, sus brazos los pone la mascota. */ hands: boolean }) {
  const { w, d, look = 'sw' } = item, z = item.z ?? 0.58, f = AHEAD[look];
  const away = isBack(look), open = power !== 'off';
  const deep = f.x ? w : d, across = f.x ? d : w, cx = w / 2, cy = d / 2;
  /** `t` avanza hacia donde mira su dueño, desde el canto de su lado; `s` va de izquierda a derecha en pantalla. */
  const p = (s: number, t: number, up = 0): Vec3 => {
    const along = (t - 0.5) * deep, side = (s - 0.5) * across;
    return f.x ? [cx + f.x * along, cy - side, z + up] : [cx + side, cy + f.y * along, z + up];
  };
  const quad = (pts: Vec3[]) => pts.map((v) => { const q = project(...v); return `${q.x.toFixed(2)},${q.y.toFixed(2)}`; }).join(' ');
  const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
  const base = 0.025, height = 0.3;
  const hinge = project(...p(0, 1, base)), u = minus(project(...p(1, 1, base)), hinge);
  const up = minus(project(...p(0, 1.24, base + height)), hinge), shut = minus(project(...p(0, 0, base)), hinge);
  // Tapa cerrada en función de la abierta: `shut = a·u + b·up`.
  const det = u.x * up.y - u.y * up.x, a = (shut.x * up.y - shut.y * up.x) / det, b = (u.x * shut.y - u.y * shut.x) / det;
  const fold = { '--fold': `skewX(${((Math.atan(a / b) * 180) / Math.PI).toFixed(2)}deg) scaleY(${b.toFixed(4)})` } as CSSProperties;
  const who = crew[0], tone = BUDDY_TONES[who?.color ?? 'bone'];
  /** De frente a la escena, los brazos de su dueño: del hombro al teclado, de una pieza. */
  const seat = item.sit;
  const arms = () => {
    const on = handsOn([cx, cy, z + 0.03], look);
    return typingReach(who.shape, buddyShape(who.shape), { near: toBody(seat!, look, on.near), far: toBody(seat!, look, on.far) });
  };
  return (
    <g className="of-laptop" data-open={open || undefined}>
      {open && <Halo x={cx + f.x * 0.02} y={cy + f.y * 0.02} z={z} r={0.42} tone={cast(power)} opacity={0.7} />}
      <polygon points={quad([p(-0.04, -0.04), p(1.04, -0.04), p(1.04, 1.04), p(-0.04, 1.04)])} fill="#0d0a09" opacity=".35" />
      <polygon points={quad([p(0, 0, base), p(1, 0, base), p(1, 1, base), p(0, 1, base)])} fill="#8f959d" stroke="#c9ced5" strokeWidth=".8" strokeLinejoin="round" />
      <polygon points={quad([p(0.1, 0.42, base), p(0.9, 0.42, base), p(0.9, 0.9, base), p(0.1, 0.9, base)])} fill="#2a2d33" />
      <polygon points={quad([p(0.34, 0.1, base), p(0.66, 0.1, base), p(0.66, 0.34, base), p(0.34, 0.34, base)])} fill="#7b8189" />
      {/* Por encima de la mesa y por detrás de la tapa. De espaldas los pone la propia mascota. */}
      {open && hands && !away && who && seat && <Reaching who={who}>{(paint) => { const reach = arms(); return (['far', 'near'] as const).map((side, i) => <g key={side} className="of-key" data-hand={side} style={nth(i)}><Arm who={who} seat={seat} face={look} reach={reach[side]} paint={paint} joined={side === 'far'} /></g>); }}</Reaching>}
      <g transform={`matrix(${[u.x, u.y, up.x, up.y, hinge.x, hinge.y].map((n) => n.toFixed(4)).join(' ')})`}>
        <g className="of-lid" style={fold}>
          <rect width="1" height="1" rx=".07" fill="#7d838c" />
          {away
            // La pantalla, boca arriba en este plano: se le da la vuelta para leerla.
            ? <><rect x=".03" y=".04" width=".94" height=".92" fill="#101216" /><g transform="translate(.06 .92) scale(.0088 -.0084)"><Work power={open ? power : 'off'} /></g></>
            : <><rect x=".02" y=".02" width=".96" height=".96" rx=".06" fill="#a3a9b1" /><rect x=".02" y=".9" width=".96" height=".07" rx=".03" fill={open ? '#d9f1f5' : '#a3a9b1'} /><ellipse cx=".5" cy=".52" rx=".09" ry=".13" fill={open ? tone.light : '#8a9099'} /></>}
        </g>
      </g>
    </g>
  );
}

/* ── Juegos ── */

const CABINETS = ['#3f6f78', '#a45f45', '#6d5484', '#8c7336'];

/** Invasores: la formación baila, la nave la persigue y el disparo sube. */
const Invaders = () => (
  <>
    <g className="of-invaders">{[0, 1, 2, 3].flatMap((c) => [0, 1].map((r) => <path key={`${c}${r}`} d={`M${12 + c * 18} ${14 + r * 17}h10v5h3v5h-4v-3h-8v3h-4v-5h3z`} fill={r ? '#9fd0d6' : c % 2 ? '#e98f6f' : '#ffd092'} />))}</g>
    <g className="of-ship"><path d="M44 90h14v-6h-4v-6h-6v6h-4z" fill="#e9f6f3" /><rect className="of-shot" x="49.6" y="68" width="3" height="9" fill="#fff4de" /></g>
  </>
);
/** Bloques que caen y encajan en la pila. */
const Blocks = () => (
  <>
    <path d="M10 90V74H26V82H42V74H58V90ZM74 90V66H90V90Z" fill="#6d8fb0" /><path d="M10 74V66H18V74ZM42 74V66H50V74Z" fill="#8fae9c" />
    <path className="of-fall" d="M58 6H74V22H66V14H58Z" fill="#ffd092" /><path className="of-fall" d="M26 6H42V14H34V22H26Z" fill="#e98f6f" style={nth(1)} />
  </>
);

/** Recreativa mirando a `+x`: mueble lacado, pantalla inclinada y marquesina encendida. */
export function Arcade({ item, power }: GearProps) {
  const { d, h, variant = 0 } = item, lit = power !== 'off';
  const color = CABINETS[variant % CABINETS.length];
  const body = tint(mix(color, '#23252a', 0.42), 0.3), side = tint(mix(color, '#16171a', 0.25), 0.36);
  const screen = (u: number, v: number): Vec3 => [0.56 - v * 0.14, 0.1 + (1 - u) * (d - 0.2), 0.78 + v * 0.42];
  return (
    <>
      {lit ? <g className="of-glow"><Halo x={1.1} y={d / 2} r={0.85} tone="cool" opacity={0.8} /></g> : <Halo x={1} y={d / 2} r={0.7} tone="cool" opacity={0.34} />}
      <Block x={0} y={0} w={0.64} d={d} h={0.66} m={body} />
      <Block x={0} y={0} z={0.66} w={0.4} d={d} h={h - 0.66} m={body} />
      <Pane axis="x" at={0.645} from={0.12} z={0.1} len={d - 0.24} h={0.4} fill="#0f1012" opacity={0.55} />
      <Disc x={0.66} y={d / 2} z={0.3} r={0.03} fill="#d9a75c" />
      <Plane o={[0.42, d - 0.06, 1.24]} u={[0.42, 0.06, 1.24]} v={[0.64, d - 0.06, 0.66]}><rect width="100" height="100" fill="#0d0e10" /></Plane>
      <Plane o={screen(0, 1)} u={screen(1, 1)} v={screen(0, 0)} className="of-game">
        <rect width="100" height="100" fill={lit ? '#173c48' : '#17323c'} />
        <g opacity={lit ? 1 : 0.66}>{variant % 2 ? <Blocks /> : <Invaders />}</g>
        <path d="M0 0H36L14 100H0Z" fill="#fff" opacity=".05" />
      </Plane>
      <Block x={0.5} y={0.02} z={0.62} w={0.28} d={d - 0.04} h={0.08} m={side} />
      <g className="of-stick"><Line from={[0.66, d * 0.3, 0.7]} to={[0.66, d * 0.3, 0.86]} stroke="#c9cdd2" width={1.5} /><Disc x={0.66} y={d * 0.3} z={0.88} r={0.038} fill="#d0614a" /></g>
      {[0.62, 0.74].map((y, i) => <Disc key={y} x={0.68} y={d * y} z={0.705} r={0.036} fill={i ? '#8fae9c' : '#e0b663'} />)}
      <Block x={0} y={0} z={h - 0.26} w={0.56} d={d} h={0.26} m={side} />
      <Pane axis="x" at={0.565} from={0.06} z={h - 0.22} len={d - 0.12} h={0.18} fill={lit ? '#ffd9a0' : '#c99a62'} opacity={lit ? 1 : 0.75} />
      <Line from={[0.57, d * 0.72, h - 0.13]} to={[0.57, d * 0.28, h - 0.13]} stroke={mix(color, '#1a1b1e', 0.3)} width={2.6} />
    </>
  );
}

/** Mesa de ping-pong. La pelota cruza en cuatro golpes, cada uno a un punto distinto, y bota en el campo contrario. */
export function PingPong({ item, power }: GearProps) {
  const { w, d, h } = item, lit = power !== 'off';
  // Cada golpe sale de la pala: la de quien mira a `+x` queda al fondo; la de enfrente, del lado de la cámara.
  const start = project(0.1, d * 0.24, h);
  const to = (x: number, y: number) => { const q = project(x, y, h); return `translate(${px(q.x - start.x)}, ${px(q.y - start.y)})`; };
  const path = { '--b': to(w + 0.08, d * 0.96), '--c': to(0.1, d * 0.34), '--d': to(w + 0.08, d * 0.86) } as CSSProperties;
  return (
    <>
      {[[0.16, 0.12], [w - 0.22, 0.12], [0.16, d - 0.18], [w - 0.22, d - 0.18]].map(([x, y]) => <Block key={`${x}${y}`} x={x} y={y} w={0.06} d={0.06} h={h - 0.06} m={METAL} />)}
      <Block z={h - 0.06} w={w} d={d} h={0.06} m={tint('#35686a', 0.3)} />
      <Sheet x={0.04} y={0.04} z={h + 0.002} w={w - 0.08} d={d - 0.08} fill="none" stroke="#dfe8e4" opacity={0.75} />
      <Line from={[0.04, d / 2, h + 0.002]} to={[w - 0.04, d / 2, h + 0.002]} stroke="#dfe8e4" width={0.7} opacity={0.55} />
      {lit && <g className="of-ball" style={path}><ellipse className="of-ball-shade" cx={start.x} cy={start.y} rx="3" ry="1.5" fill="#0a1414" opacity=".4" /></g>}
      <Pane axis="x" at={w / 2} from={-0.06} z={h} len={d + 0.12} h={0.17} fill="#e6ece8" opacity={0.3} />
      <Line from={[w / 2, -0.06, h + 0.17]} to={[w / 2, d + 0.06, h + 0.17]} stroke="#f0f3ef" width={1.3} opacity={0.9} />
      {[-0.06, d + 0.06].map((y) => <Line key={y} from={[w / 2, y, h - 0.02]} to={[w / 2, y, h + 0.19]} stroke="#0d0e10" width={1.6} />)}
      {/* Mientras juegan, la pelota va y viene; si no, espera sobre la mesa con una pala. */}
      {lit
        ? <g className="of-ball" style={path}><circle className="of-ball-up" cx={start.x} cy={start.y - 2} r="2.7" fill="#fffaf0" stroke="#b9b2a2" strokeWidth=".5" /></g>
        : <><Sheet x={0.34} y={0.72} z={h + 0.01} w={0.24} d={0.24} r={0.12} fill="#a5493a" /><Line from={[0.58, 0.84, h + 0.02]} to={[0.72, 0.84, h + 0.02]} stroke="#c09a6c" width={2.2} /><Disc x={0.96} y={0.62} z={h + 0.03} r={0.035} fill="#fdf6e6" /></>}
    </>
  );
}

/** Televisor sobre un mueble bajo, mirando a `+x`, con la consola debajo. Cada jugador lleva un corredor de su color. */
export function GameConsole({ item, power, crew }: GearProps) {
  const { w, d, h } = item, lit = power !== 'off', top = h - 0.03;
  return (
    <>
      <Block z={0.06} w={w} d={d} h={0.34} m={WALNUT} />
      <Pane axis="x" at={w + 0.002} from={0.5} z={0.12} len={0.7} h={0.2} fill="#17120e" />
      <Block x={w - 0.1} y={0.68} z={0.13} w={0.1} d={0.34} h={0.07} m={tint('#cfc6b6', 0.4)} />
      {lit ? <g className="of-glow"><Halo x={w + 0.5} y={d / 2} r={1.05} tone="cool" opacity={0.85} /></g> : <Halo x={w + 0.4} y={d / 2} r={0.8} tone="cool" opacity={0.3} />}
      <Block x={0.12} y={d / 2 - 0.12} z={0.4} w={0.08} d={0.24} h={0.1} m={METAL} />
      <Block x={0.12} y={0.04} z={0.48} w={0.08} d={d - 0.08} h={h - 0.45} m={METAL} />
      <Plane o={[0.205, d - 0.08, top]} u={[0.205, 0.08, top]} v={[0.205, d - 0.08, 0.52]}>
        {lit ? (
          <>
            <rect width="100" height="100" fill="#2b6376" /><rect width="100" height="46" fill="#3b7f8f" /><circle cx="80" cy="22" r="8" fill="#ffd9a0" />
            <path d="M0 62L18 38L34 60L52 34L72 62L88 44L100 58V80H0Z" fill="#24505f" />
            <rect y="78" width="100" height="22" fill="#7d9474" /><rect y="78" width="100" height="4" fill="#a9c295" />
            <g className="of-track">{[0, 1, 2, 3, 4].map((i) => <rect key={i} x={6 + i * 20} y="88" width="9" height="4" rx="2" fill="#5d7356" />)}</g>
            {[0, 1].map((i) => <g key={i} className="of-obstacle" style={nth(i)}>{i ? <rect x="91" y="68" width="6" height="10" rx="1.5" fill="#a45f45" /> : <circle cx="94" cy="46" r="4" fill="#ffca47" stroke="#8a5a0e" />}</g>)}
            {[0, 1].map((i) => { const c = BUDDY_TONES[crew[i]?.color ?? (i ? 'coral' : 'bone')]; return <g key={i} className="of-hero" style={nth(i)}><rect x={16 + i * 19} y="60" width="10" height="18" rx="4" fill={c.base} stroke="#14262c" strokeWidth="1.4" /><rect x={20 + i * 19} y="64" width="5" height="5" rx="2" fill="#fdf8f1" /></g>; })}
          </>
        ) : (
          // En espera: el menú de la consola, a media luz.
          <><rect width="100" height="100" fill="#1b3440" /><rect x="10" y="20" width="38" height="46" rx="4" fill="#33606b" /><path d="M10 58L24 42L34 54L48 44V62a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4Z" fill="#274b55" />{['#7a5a4c', '#5f7059', '#5b5470'].map((c, i) => <rect key={c} x={54 + i * 13} y="20" width="10" height="46" rx="3" fill={c} />)}<path d="M10 80H34" stroke="#8fb0b5" strokeWidth="4" strokeLinecap="round" opacity=".7" /></>
        )}
      </Plane>
      <Sprout x={0.2} y={d - 0.02} z={0.4} />
    </>
  );
}
const Sprout = ({ x, y, z }: { x: number; y: number; z: number }) => {
  const p = project(x, y, z + 0.13);
  return <><Drum x={x} y={y} z={z} r={0.07} r2={0.085} h={0.13} m={tint('#cfc6b6', 0.4)} />{[-52, -20, 4, 26, 52].map((a, i) => <ellipse key={a} cx={p.x} cy={p.y - 6.5} rx="2" ry="6.5" transform={`rotate(${a} ${p.x} ${p.y})`} fill={['#4a5e4a', '#5c7159', '#839a7a', '#6f866a', '#4a5e4a'][i]} />)}</>;
};

/** Mesa redonda con la partida empezada: por turnos, cada cual lleva una ficha de una casilla a otra y luego la recoge. */
export function BoardGame({ item, power, crew }: GearProps) {
  const { w, d, h, variant = 0 } = item, lit = power !== 'off';
  const cx = w / 2, cy = d / 2, z = h + 0.03, cell = 0.105, half = cell * 3;
  const cells = Array.from({ length: 36 }, (_, i) => [i % 6, Math.floor(i / 6)]).filter(([a, b]) => (a + b) % 2);
  const at = (a: number, b: number) => project(cx + (a - 2.5) * cell, cy + (b - 2.5) * cell, z);
  const pawn = (a: number, b: number, c: string) => <Drum key={`${a}${b}`} x={cx + (a - 2.5) * cell} y={cy + (b - 2.5) * cell} z={z} r={0.038} r2={0.02} h={0.13} m={tint(c, 0.4)} />;
  const shift = (from: [number, number], to: [number, number]) => { const p = at(...from), q = at(...to); return `translate(${px(q.x - p.x)}, ${px(q.y - p.y)})`; };
  const A: [[number, number], [number, number]] = [[1, 2], [2, 3]], B: typeof A = [[4, 3], [3, 1]];
  const who = crew[0], grip = at(...A[0]), seat: Vec3 = [cx - 0.96, cy, 0.16];
  const reach = who && farReach(who.shape, buddyShape(who.shape), toCanvas(seat, 'se', { x: grip.x, y: grip.y - 7 })), sleeve = reach && bodyPoint(seat, 'se', reach.from);
  return (
    <>
      <Drum x={cx} y={cy} r={0.28} r2={0.09} h={0.06} m={METAL} />
      <Drum x={cx} y={cy} z={0.05} r={0.07} h={h - 0.1} m={METAL} />
      <Drum x={cx} y={cy} z={h - 0.06} r={0.5} h={0.06} m={variant ? WALNUT : PALE_OAK} />
      <Block x={cx - half - 0.03} y={cy - half - 0.03} z={h} w={half * 2 + 0.06} d={half * 2 + 0.06} h={0.03} m={tint(variant ? '#4d5b52' : '#d8c6a4', 0.3)} />
      <Plane o={[cx - half, cy - half, z]} u={[cx + half, cy - half, z]} v={[cx - half, cy + half, z]}><path d={cells.map(([a, b]) => `M${(a * 50) / 3} ${(b * 50) / 3}h${50 / 3}v${50 / 3}h${-50 / 3}z`).join('')} fill={variant ? '#2c352f' : '#6b4a35'} /></Plane>
      {pawn(0, 0, '#f0e6d2')}{pawn(3, 0, '#b0694c')}{pawn(5, 1, '#b0694c')}{pawn(0, 4, '#f0e6d2')}{pawn(2, 5, '#f0e6d2')}{pawn(5, 4, '#b0694c')}
      <g className={lit ? 'of-move-b' : undefined} style={{ '--to': shift(...B) } as CSSProperties}><g>{pawn(...B[0], '#b0694c')}</g></g>
      <g className={lit ? 'of-move-a' : undefined} style={{ '--to': shift(...A) } as CSSProperties}><g>{pawn(...A[0], '#f0e6d2')}</g></g>
      {/* La mano de quien se sienta al fondo llega por encima de la mesa; la del otro la pone su propia mascota. */}
      {lit && who && (
        <g className="of-reach" style={{ '--to': shift(...A), transformOrigin: `${px(sleeve[0])} ${px(sleeve[1])}` } as CSSProperties}>
          <Reaching who={who}>{(paint) => <Arm who={who} seat={seat} face="se" reach={reach} paint={paint} joined />}</Reaching>
        </g>
      )}
    </>
  );
}
