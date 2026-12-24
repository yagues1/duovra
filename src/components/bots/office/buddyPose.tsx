/** Posturas de `<OfficeBuddy>`: dónde nace cada brazo, adónde llega y qué sujeta. Se dibuja mirando a la derecha; la izquierda es su reflejo. */
import type { CSSProperties, ReactNode } from 'react';
import type { Avatar, BuddyGeometry, BuddyShape } from '../../../lib/bots/buddy';
import type { Hands, XY } from '../../../lib/bots/office/body';
import type { Pose } from '../../../lib/bots/office/pose';
import { fmt, type Paint } from '../buddyPaint';
import { Limb, Mitten, type Reach } from './buddyLimb';

/* ── Lo que llevan en la mano. El origen es el centro del objeto, salvo en la pala y el rotulador: su empuñadura. ── */

const Cup = (
  <g data-prop="cup">
    <path d="M3.6 -3.2 h1.2 a2 2 0 0 1 0 4 h-1.2" fill="none" stroke="#e8dfce" strokeWidth="1.4" />
    <path d="M-3.6 -5 h7.2 v4.8 a3 3 0 0 1 -3 3 h-1.2 a3 3 0 0 1 -3 -3 z" fill="#e8dfce" stroke="#a2988a" strokeWidth=".7" />
    <ellipse cy="-4.9" rx="3.6" ry="1.1" fill="#4a2f20" />
    <path data-prop="steam" d="M-1 -7.2 c-1 -1.4 1 -2 0 -3.6 M1.6 -7.6 c-.9 -1.2 .9 -1.8 0 -3.2" fill="none" stroke="#fff4de" strokeWidth=".9" strokeLinecap="round" opacity=".55" />
  </g>
);
/** El mango cruza la mano: asoma por debajo y sigue hasta la goma. */
const Paddle = (
  <g data-prop="paddle">
    <path d="M-1.9 3.4 L3 -5" stroke="#8a6a44" strokeWidth="3.2" strokeLinecap="round" /><path d="M-1.9 3.4 L3 -5" stroke="#c09a6c" strokeWidth="2.2" strokeLinecap="round" />
    <ellipse cx="5.2" cy="-8.8" rx="4.7" ry="5.5" transform="rotate(30 5.2 -8.8)" fill="#b4503f" stroke="#7d3227" strokeWidth=".8" />
    <path d="M2.4 -11.8 A4.7 5.5 30 0 1 6.6 -13.3" fill="none" stroke="#e0897a" strokeWidth=".9" strokeLinecap="round" />
  </g>
);
const Pad = (
  <g data-prop="pad">
    <path d="M-5.8 -3 C-7.6 -3 -8.4 1.6 -7.7 3 C-7 4.2 -5.4 3.5 -4.4 1.9 H4.4 C5.4 3.5 7 4.2 7.7 3 C8.4 1.6 7.6 -3 5.8 -3 Z" fill="#b4bfce" stroke="#38404e" strokeWidth=".9" strokeLinejoin="round" />
    <path d="M-5.2 -2.2 H5.2" stroke="#eef3f9" strokeWidth=".8" strokeLinecap="round" />
    <circle cx="4" cy="-.7" r="1.05" fill="#c4553f" /><circle cx="5.8" cy=".7" r="1.05" fill="#2f7f86" />
    <path d="M-5.6 -.4 h3 M-4.1 -1.9 v3" stroke="#38404e" strokeWidth="1" strokeLinecap="round" />
  </g>
);
/** Rotulador en la prolongación del brazo: `angle` es la dirección del antebrazo. */
const Marker = (angle: number) => <g data-prop="marker" transform={`rotate(${fmt(angle)})`}><path d="M-3.6 0 H7.4" stroke="#8b8375" strokeWidth="3.2" strokeLinecap="round" /><path d="M-3.6 0 H7.4" stroke="#e8dfce" strokeWidth="2.3" strokeLinecap="round" /><path d="M8.2 0 H10" stroke="#b0694c" strokeWidth="1.8" strokeLinecap="round" /></g>;
/** Libro abierto. Quien lee ve las páginas; quien lo tiene delante, las tapas. */
const Book = (
  <g data-prop="book">
    <path d="M0 -4 C-2.6 -6.1 -6 -6.6 -8.3 -5.8 V2.6 C-5.7 1.9 -2.4 2.4 0 4.3 C2.4 2.4 5.7 1.9 8.3 2.6 V-5.8 C6 -6.6 2.6 -6.1 0 -4 Z" fill="#efe6d4" />
    <path data-prop="page" d="M0 -4.2 C2.2 -6.1 4.8 -6.6 7.1 -6.1 V-4.3 L0 -2.2 Z" fill="#fffaf0" />
    <path d="M0 -2.8 C-2.6 -4.9 -6 -5.4 -8.3 -4.5 V3.8 C-5.7 3.1 -2.4 3.6 0 5.5 C2.4 3.6 5.7 3.1 8.3 3.8 V-4.5 C6 -5.4 2.6 -4.9 0 -2.8 Z" fill="#7a4f3d" stroke="#4d3126" strokeWidth=".8" strokeLinejoin="round" />
    <path d="M0 -2.6 V5.2" stroke="#4d3126" strokeWidth=".8" /><path d="M-6 -1.4 H-3 M-6 .4 H-4" stroke="#d9a75c" strokeWidth=".9" strokeLinecap="round" />
  </g>
);
const OpenBook = (
  <g data-prop="book">
    <path d="M0 -2.4 C-2.6 -4.5 -6.2 -5 -8.8 -4.1 V4.6 C-5.9 3.8 -2.4 4.3 0 6.2 C2.4 4.3 5.9 3.8 8.8 4.6 V-4.1 C6.2 -5 2.6 -4.5 0 -2.4 Z" fill="#7a4f3d" stroke="#4d3126" strokeWidth=".8" strokeLinejoin="round" />
    <path d="M0 -3.2 C-2.6 -5.2 -5.8 -5.7 -8 -4.9 V3.2 C-5.6 2.5 -2.4 3 0 4.8 C2.4 3 5.6 2.5 8 3.2 V-4.9 C5.8 -5.7 2.6 -5.2 0 -3.2 Z" fill="#f6eedf" stroke="#b9a98e" strokeWidth=".6" strokeLinejoin="round" />
    <path data-prop="page" d="M0 -3.2 C2.2 -5 4.8 -5.6 7 -5 V2.7 C4.8 2.3 2.2 2.9 0 4.8 Z" fill="#fffaf0" />
    <path d="M0 -3 V4.6" stroke="#b9a98e" strokeWidth=".7" /><path d="M2 -2.4 C3.4 -3.3 4.8 -3.6 6.2 -3.4 M2 -.2 C3.4 -1.1 4.8 -1.4 6.2 -1.2 M2 2 C3.4 1.1 4.4 .8 5.4 .9" fill="none" stroke="#a5957b" strokeWidth=".7" strokeLinecap="round" />
  </g>
);

/* ── Medidas de cada silueta, desde el eje del personaje ── */

interface Build {
  /** Hombro: a qué distancia y altura queda. */
  half: number;
  y: number;
  /** Semiancho del torso a la altura de las manos. */
  hip: number;
  /** Semiancho máximo de la cabeza, con orejas y mofletes: por fuera de ahí se levanta una mano sin pisar nada. */
  head: number;
  /** Semiancho a la altura de la barbilla. */
  jaw: number;
  mouth: number;
  /** El Gatito levanta más el brazo: por debajo le pasa la cola. */
  tail: boolean;
  /** Cuánto recoge de espaldas el mando: el velo del Espíritu se abre abajo y lo alejaría del cuerpo. */
  tuck: number;
}
const WIDTH: Record<BuddyShape, [hip: number, head: number, jaw: number]> = {
  circle: [12.4, 17.8, 13.6], capsule: [13.8, 18.8, 14.6], arch: [10.4, 20.6, 15], pebble: [19.2, 18, 19],
  egg: [16, 17.8, 17], clover: [12.4, 20, 13], triangle: [13.4, 22.4, 13.6], wave: [18, 17.2, 17],
};
const buildOf = (shape: BuddyShape, geo: BuddyGeometry): Build => {
  const [hip, head, jaw] = WIDTH[shape];
  return { half: 32 - geo.shoulder.x, y: geo.shoulder.y, hip, head, jaw, mouth: geo.faceCy + (geo.mouthDy ?? 0) + 3.8, tail: shape === 'arch', tuck: shape === 'wave' ? 3 : 0 };
};

/**
 * Hombros en perspectiva: el cercano queda sobre el torso, algo más bajo; el lejano, al otro lado del contorno y más
 * alto, así que su brazo nace detrás del cuerpo. De frente el cercano está a la izquierda del dibujo; de espaldas, a la derecha.
 */
const nearRoot = ({ half, y }: Build, back: boolean): XY => [32 + (back ? 0.84 : -0.8) * half, y + 1.8];
const farRoot = ({ half, y }: Build, back: boolean): XY => [32 + (back ? -0.8 : 0.8) * half, y + 0.4];

interface Hold { by: XY; to: XY; /** Por delante de la cabeza. */ over?: boolean }
interface Arms {
  near?: Hold;
  far?: Hold;
  prop?: { node: ReactNode; at: XY; turn?: number; /** Se mueve con ese brazo; si no, está quieto en su sitio. */ with?: 'near' | 'far' };
  /** Las manos, por delante de lo que sujetan entre las dos. */
  grips?: XY[];
  /** Mano cercana al beber: de ahí sale el giro del sorbo. */
  sip?: XY;
  /** Estirados sobre un teclado. */
  out?: boolean;
}

const angle = (a: XY, b: XY) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;

/** De frente, mirando abajo a la derecha: lo que sujetan va por delante de la barriga, girado hacia donde miran. */
function front(pose: Pose, b: Build): Arms {
  const [nx, ny] = nearRoot(b, false), edge = 32 + b.hip;
  const cx = 32 + b.hip * 0.46;
  const rest: Hold = { by: [nx - 2.6, ny + 3.6], to: [nx - 1.4, 50.6] };
  const idle: Hold = { by: [edge + 1.6, b.y + 4], to: [edge + 0.4, 49.6] };
  const raised = 32 + b.head + 3.6;
  switch (pose) {
    case 'walk': return { near: { by: [nx - 1, ny + 4], to: [nx + 2.4, 50.4] }, far: { by: [edge + 1.6, b.y + 3.4], to: [edge + 2, 47.8] } };
    // Los pone enteros el portátil (`typingReach`), por encima de la mesa: aquí no se dibuja ninguno, o saldrían dobles.
    case 'type': case 'scan': return {};
    // A la espera: brazos cruzados sobre la barriga.
    case 'await': return { near: { by: [nx - 0.4, ny + 6.4], to: [cx + 1, 46.6] }, far: { by: [edge + 3, b.y + 5.4], to: [cx - 1.4, 49.4] } };
    // Una mano cruzada sobre la barriga y la otra en la barbilla, por fuera de la mejilla.
    case 'think': return { near: { by: [nx + 0.6, ny + 6.6], to: [cx, 49.4] }, far: { by: [Math.max(edge, 32 + b.jaw) + 6, b.y + 6], to: [32 + b.jaw + 2, 38.4] } };
    case 'ask': case 'hello': return { near: rest, far: { by: [raised + 0.4, 39], to: [raised, 28.6] } };
    case 'cheer': return { near: { by: [32 - b.head - 4.6, 38], to: [32 - b.head - 3.4, 25.6] }, far: { by: [raised + 1, 38], to: [raised, 25.6] } };
    case 'stretch': return { near: { by: [32 - b.head - 3, 42], to: [32 - b.head - 7, 31.4] }, far: { by: [raised, 41], to: [raised + 3.4, 31.4] } };
    case 'fail': case 'oops': return { near: b.tail ? { by: [32 - b.head - 4, 38], to: [32 - b.head - 3.4, 27.6] } : { by: [32 - b.head - 4.4, 40.4], to: [32 - b.head - 3, 30] }, far: idle };
    case 'present': { const by: XY = [edge + 4, b.y + 2], to: XY = [Math.max(edge + 8, 32 + b.head + 2), 37]; return { near: rest, far: { by, to }, prop: { node: Marker(angle(by, to)), at: to, with: 'far' } }; }
    case 'joystick': return { near: { by: [nx + 1, ny + 6], to: [cx + 1, 47] }, far: { by: [edge + 2.6, b.y + 5], to: [edge + 2.6, 43.6] } };
    case 'pad': return { near: { by: [nx, ny + 7.4], to: [cx - 6.2, 50] }, far: { by: [edge + 3.4, b.y + 4], to: [cx + 6.6, 44.6] }, prop: { node: Pad, at: [cx, 47], turn: -24 }, grips: [[cx - 6.4, 49.8], [cx + 6.8, 44.6]] };
    case 'paddle': { const to: XY = [Math.max(edge + 4.4, 32 + b.head - 2), 43]; return { near: rest, far: { by: [edge + 3.6, b.y + 8], to }, prop: { node: Paddle, at: to, with: 'far' } }; }
    case 'board': return { near: { by: [nx - 0.6, ny + 5], to: [cx - 5, 50.4] }, far: { by: [edge + 2, b.y + 4], to: [edge + 1.4, 48] } };
    case 'cup': case 'sip': { const to: XY = [cx - 1.6, 47.6]; return { near: { by: [nx + 0.6, ny + 6.4], to, over: true }, far: idle, prop: { node: Cup, at: [to[0] + 3, to[1] - 0.8], with: 'near' }, sip: [34.8, b.mouth + 9.6] }; }
    case 'book': return { near: { by: [nx, ny + 7.4], to: [cx - 6.4, 49.2] }, far: { by: [edge + 3.4, b.y + 4], to: [cx + 7.6, 45] }, prop: { node: Book, at: [cx, 45.8], turn: -13 }, grips: [[cx - 7, 49], [cx + 7.6, 45.4]] };
    case 'chat': return { near: rest, far: { by: [edge + 5, b.y + 6], to: [edge + 5.4, 40.6] } };
    default: return { near: rest, far: idle };
  }
}

/** Brazo tendido del hombro al teclado: el codo solo cae un poco, sin asomar más allá de la mano. */
const stretch = (from: XY, to: XY): Hold => ({ by: [from[0] + (to[0] - from[0]) * 0.56, (from[1] + to[1]) / 2 + 2.6], to });

/** De espaldas, mirando arriba a la derecha: el cuerpo tapa lo que sujetan y solo asoma el lado al que miran. */
function rear(pose: Pose, b: Build, hands?: Hands<XY>): Arms {
  const [nx, ny] = nearRoot(b, true), edge = 32 + b.hip;
  const cx = edge - 0.6;
  const rest: Hold = { by: [nx + 2.8, ny + 3.4], to: [nx + 2, 50.6] };
  const hidden: Hold = { by: [32 - b.hip - 1.6, b.y + 4], to: [32 - b.hip - 0.2, 49] };
  const raised = 32 + b.head + 3.6;
  // Un brazo que sale de un cuerpo ancho cruza más por delante de lo que lleva: lo sujeta algo más abajo.
  const low = b.half > 13 ? 2 : 0;
  const both = (near: Hold, prop?: Arms['prop']): Arms => ({ near, prop });
  switch (pose) {
    case 'walk': return { near: { by: [nx + 2, ny + 4], to: [nx + 3.6, 49.4] }, far: { by: [32 - b.hip - 2, b.y + 3.6], to: [32 - b.hip - 1.6, 47.6] } };
    // Cada mano, en su mitad del teclado de verdad. Sin teclado delante, los brazos descansan.
    case 'type': case 'scan': return hands ? { near: stretch([nx, ny], hands.near), far: { by: [hands.far[0] - 5, hands.far[1] + 4], to: hands.far }, out: true } : { near: rest, far: hidden };
    case 'think': return both({ by: [Math.max(edge, 32 + b.jaw) + 6, ny + 5], to: [32 + b.jaw + 3, 38.6] });
    // A la espera: la mano en la cadera, con el codo hacia fuera.
    case 'await': return { near: { by: [Math.max(edge, nx) + 6.4, ny + 5.4], to: [edge - 0.4, 49] }, far: hidden };
    case 'ask': case 'hello': return { near: { by: [raised + 0.4, 40], to: [raised, 28.6] }, far: hidden };
    case 'cheer': return { near: { by: [raised + 1, 39], to: [raised, 25.6] }, far: { by: [32 - b.head - 4.6, 38], to: [32 - b.head - 3.4, 25.6] } };
    case 'stretch': return { near: { by: [raised, 42], to: [raised + 3.4, 31.4] }, far: { by: [32 - b.head - 3, 41], to: [32 - b.head - 7, 31.4] } };
    case 'fail': case 'oops': return { near: { by: [32 + b.head + 4.4, 41], to: [32 + b.head + 3, 31.4] }, far: hidden };
    case 'present': { const by: XY = [edge + 6, ny - 0.6], to: XY = [Math.max(32 + b.head + 4, edge + 7), 32]; return { near: { by, to }, far: hidden, prop: { node: Marker(angle(by, to)), at: to, with: 'near' } }; }
    case 'joystick': return { near: { by: [edge + 5, ny + 3], to: [edge + 9.4, 36.4] }, far: { by: [edge, 40], to: [Math.max(edge + 7, 32 + b.head + 1), 32] } };
    case 'pad': return both({ by: [edge + 1.6 - b.tuck, ny + 9 + low], to: [cx + 8.6 - b.tuck, 49 + low - b.tuck * 0.4] }, { node: Pad, at: [cx + 3 + low * 0.5 - b.tuck * 0.8, 44.6 - low * 0.6], turn: 20 });
    case 'paddle': { const to: XY = [Math.max(edge + 4.4, 32 + b.head - 3), 45]; return { near: { by: [nx + 4, ny + 6], to }, far: hidden, prop: { node: Paddle, at: to, with: 'near' } }; }
    case 'board': return { near: { by: [edge + 2, ny + 5.4], to: [edge + 7.6, 44.8] }, far: hidden };
    case 'cup': case 'sip': { const to: XY = [edge + 4.6, 45.6]; return { near: { by: [nx + 4, ny + 5.6], to }, prop: { node: Cup, at: [to[0] - 0.8 + low * 0.2, to[1] - 2.4 - low * 0.8], with: 'near' }, sip: [32 + Math.max(b.jaw, 16) + 3.4, b.mouth + 7.6] }; }
    case 'book': return both({ by: [edge + 2.6, ny + 8 + low], to: [cx + 7.4, 48.4 + low] }, { node: OpenBook, at: [cx + 1.6, 42.6 - low * 0.6], turn: 12 });
    case 'chat': return { near: { by: [edge + 6, ny + 4], to: [edge + 7, 40] }, far: hidden };
    default: return { near: rest, far: hidden };
  }
}

/** Por dónde asoma, de frente, el brazo del otro lado: justo en el contorno del cuerpo, que tapa el resto. */
const farEdge = (b: Build): XY => [32 + b.hip - 1.4, b.y + 4.4];
/**
 * Los dos brazos de quien teclea de frente, de una pieza y en su lienzo de 64. Los dibuja el portátil, por encima de la mesa
 * y por detrás de la tapa. El cercano baja pegado al costado y pasa por debajo de la barriga; el lejano asoma por su contorno.
 */
export function typingReach(shape: BuddyShape, geo: BuddyGeometry, { near, far }: Hands<XY>): Hands<Reach> {
  const b = buildOf(shape, geo), [x, y] = nearRoot(b, false), side = farEdge(b);
  return {
    near: { from: [x, y], by: [x + 2.4, near[1] + 3], to: near },
    far: { from: side, by: [(side[0] + far[0]) / 2, Math.max(side[1], far[1]) + 0.6], to: far },
  };
}
/** De frente, el brazo del otro lado estirado hasta `hand`: el que mueve ficha en el tablero. */
export function farReach(shape: BuddyShape, geo: BuddyGeometry, hand: XY): Reach {
  const edge = farEdge(buildOf(shape, geo));
  // El brazo arranca un poco más afuera que el ala, para no pisar la tripa.
  const side: XY = shape === 'egg' ? edge : [edge[0] + 2.5, edge[1]];
  return { from: side, by: [(side[0] + hand[0]) / 2, (side[1] + hand[1]) / 2 - 1.4], to: hand };
}

/** Giro (y un poco de alcance) que lleva la mano de `to` a `sip` desde el hombro, sin pasarse de estirar el brazo. */
function sipFrom(root: XY, to: XY, sip: XY): string {
  const reach = (p: XY) => Math.hypot(p[0] - root[0], p[1] - root[1]);
  return `rotate(${fmt(angle(root, sip) - angle(root, to))}deg) scale(${fmt(Math.min(1.16, Math.max(0.86, reach(sip) / reach(to))), 2)})`;
}

export interface Posed { behind: ReactNode; front: ReactNode; /** Lo que sujeta entre las dos manos, por delante de la bufanda. */ held: ReactNode; over: ReactNode }

/** Los brazos de una postura y lo que sujetan, cada pieza en su capa: detrás del cuerpo, delante de él y delante de la cabeza. */
export function posedArms(pose: Pose, back: boolean, { shape, detail }: Avatar, geo: BuddyGeometry, paint: Paint, hands?: Hands<XY>): Posed {
  const build = buildOf(shape, geo), arms = back ? rear(pose, build, hands) : front(pose, build);
  const { prop } = arms, roots = { near: nearRoot(build, back), far: farRoot(build, back) };
  // Al cruzarse por delante de la bufanda, el brazo sale por debajo de ella: su hombro queda tapado.
  if (arms.near?.over && detail === 'cheeks') roots.near = [roots.near[0], roots.near[1] + 3];
  const style = (side: 'near' | 'far') => ({
    transformOrigin: roots[side].map((v) => `${fmt(v)}px`).join(' '),
    ...(side === 'near' && arms.near && arms.sip ? { '--sip': sipFrom(roots.near, arms.near.to, arms.sip) } : {}),
  }) as CSSProperties;
  const held = prop && <g transform={`translate(${fmt(prop.at[0])} ${fmt(prop.at[1])})${prop.turn ? ` rotate(${prop.turn})` : ''}`}>{prop.node}</g>;
  const arm = (side: 'near' | 'far', hold: Hold, carried?: ReactNode) => {
    const reach: Reach = { from: roots[side], by: hold.by, to: hold.to };
    return <g data-arm={side} style={style(side)}>{carried}<Limb shape={shape} reach={reach} paint={paint} out={arms.out} /></g>;
  };
  // De espaldas, lo que va con el brazo cercano queda igualmente detrás del cuerpo: se mueve a la vez, en su propia capa.
  const apart = back && prop?.with === 'near';
  const near = arms.near && arm('near', arms.near, prop?.with === 'near' && !apart ? held : null);
  const far = arms.far && arm('far', arms.far, prop?.with === 'far' ? held : null);
  const still = prop && !prop.with ? held : null;
  return {
    behind: <>{far}{apart && <g data-arm="near" style={style('near')}>{held}</g>}{back && still}</>,
    front: arms.near?.over ? null : near,
    held: <>{!back && still}{arms.grips?.map((at, i) => <Mitten key={i} shape={shape} at={at} paint={paint} />)}</>,
    over: arms.near?.over ? near : null,
  };
}
