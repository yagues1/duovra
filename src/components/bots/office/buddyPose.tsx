/** Brazos de `<OfficeBuddy>` y lo que llevan en la mano. Se dibuja mirando a la derecha; la izquierda es su reflejo. */
import type { ReactNode } from 'react';
import type { BuddyGeometry } from '../../../lib/bots/buddy';
import type { Pose } from '../../../lib/bots/office/pose';
import { fmt, type Paint } from '../buddyPaint';

type XY = readonly [x: number, y: number];
interface Hold { at: XY; /** Codo: cuánto cuelga el brazo. */ sag?: number; prop?: ReactNode; /** Por delante de la cabeza. */ over?: boolean }
/** `near` es el brazo del lado de la cámara; `far`, el que queda detrás del cuerpo. */
interface Arms { near: Hold; far?: Hold }

const Cup = (
  <g data-prop="cup">
    <path d="M3.6 -3.4 h1.4 a2.1 2.1 0 0 1 0 4.2 h-1.4" fill="none" stroke="#e8dfce" strokeWidth="1.4" />
    <path d="M-3.4 -5.2 h7.2 v4.8 a3 3 0 0 1 -3 3 h-1.2 a3 3 0 0 1 -3 -3 z" fill="#e8dfce" stroke="#a2988a" strokeWidth=".7" />
    <ellipse cx=".2" cy="-5.1" rx="3.6" ry="1.1" fill="#4a2f20" />
    <path data-prop="steam" d="M-.8 -7.4 c-1 -1.4 1 -2 0 -3.6 M1.8 -7.8 c-.9 -1.2 .9 -1.8 0 -3.2" fill="none" stroke="#fff4de" strokeWidth=".9" strokeLinecap="round" opacity=".55" />
  </g>
);
const Paddle = (
  <g data-prop="paddle">
    <path d="M0 0 L3.2 -5" stroke="#c09a6c" strokeWidth="2.6" strokeLinecap="round" />
    <ellipse cx="6" cy="-9.4" rx="4.9" ry="5.8" transform="rotate(30 6 -9.4)" fill="#b4503f" stroke="#7d3227" strokeWidth=".8" />
    <path d="M3 -12.6 A4.9 5.8 30 0 1 7.4 -14.2" fill="none" stroke="#e0897a" strokeWidth=".9" strokeLinecap="round" />
  </g>
);
/** Mando visto de canto, inclinado hacia la pantalla. */
const Pad = (
  <g data-prop="pad" transform="rotate(-24)">
    <path d="M-6.6 -3.4 C-8.6 -3.4 -9.6 1.8 -8.8 3.4 C-8 4.8 -6.2 4 -5 2.2 H5 C6.2 4 8 4.8 8.8 3.4 C9.6 1.8 8.6 -3.4 6.6 -3.4 Z" fill="#e6e0d3" stroke="#8d867a" strokeWidth=".8" strokeLinejoin="round" />
    <circle cx="4.6" cy="-1" r="1.2" fill="#b0694c" /><circle cx="6.6" cy=".6" r="1.2" fill="#4f8c8b" />
    <path d="M-6.4 -.4 h3.4 M-4.7 -2.1 v3.4" stroke="#57534c" strokeWidth="1.1" strokeLinecap="round" />
  </g>
);
const Marker = <g data-prop="marker"><path d="M0 0 L4.4 -5.4" stroke="#e8dfce" strokeWidth="2.6" strokeLinecap="round" /><path d="M4.2 -5.2 L5.6 -6.9" stroke="#b0694c" strokeWidth="1.9" strokeLinecap="round" /></g>;
/** Libro abierto: quien lee ve las páginas; la escena, la tapa y el filo de las hojas. */
const Book = (
  <g data-prop="book">
    <path d="M0 -4.6 C-3 -7 -7 -7.6 -9.6 -6.6 V3 C-6.6 2.2 -2.8 2.8 0 5 C2.8 2.8 6.6 2.2 9.6 3 V-6.6 C7 -7.6 3 -7 0 -4.6 Z" fill="#efe6d4" />
    <path data-prop="page" d="M0 -4.8 C2.6 -7 5.6 -7.6 8.2 -7 V-5 L0 -2.6 Z" fill="#fffaf0" />
    <path d="M0 -3.2 C-3 -5.6 -7 -6.2 -9.6 -5.2 V4.4 C-6.6 3.6 -2.8 4.2 0 6.4 C2.8 4.2 6.6 3.6 9.6 4.4 V-5.2 C7 -6.2 3 -5.6 0 -3.2 Z" fill="#7a4f3d" stroke="#4d3126" strokeWidth=".8" strokeLinejoin="round" />
    <path d="M0 -3 V6" stroke="#4d3126" strokeWidth=".8" /><path d="M-7 -1.6 H-3.4 M-7 .4 H-4.6" stroke="#d9a75c" strokeWidth=".9" strokeLinecap="round" />
  </g>
);

/** De frente, mirando abajo a la derecha. */
const FRONT: Record<Pose, Arms> = {
  rest: { near: { at: [23.2, 51] }, far: { at: [45, 49.6] } },
  walk: { near: { at: [28.6, 50.6] }, far: { at: [46.4, 47.6] } },
  type: { near: { at: [37.6, 49.6], sag: 3 }, far: { at: [48.8, 47] } },
  think: { near: { at: [40, 38.6], sag: 7, over: true }, far: { at: [47.6, 48.4] } },
  ask: { near: { at: [24.4, 50.4] }, far: { at: [54.4, 27.6], sag: 4 } },
  fail: { near: { at: [19.4, 28], sag: 1, over: true }, far: { at: [45, 49.8] } },
  present: { near: { at: [27, 50] }, far: { at: [54, 36] } },
  joystick: { near: { at: [38, 47.4], sag: 3 }, far: { at: [50, 43] } },
  pad: { near: { at: [36.4, 48.4], sag: 3, prop: <g transform="translate(6 -1)">{Pad}</g> }, far: { at: [49, 46.6] } },
  paddle: { near: { at: [30.6, 50] }, far: { at: [51.4, 41], prop: Paddle } },
  board: { near: { at: [32.6, 50.6] }, far: { at: [47.6, 48] } },
  cup: { near: { at: [36.4, 46.4], sag: 4, over: true, prop: <g transform="translate(3.6 -.4)">{Cup}</g> }, far: { at: [45.6, 49.4] } },
  book: { near: { at: [32.4, 48.6], sag: 2, prop: <g transform="translate(8.6 -1.6) rotate(-6)">{Book}</g> }, far: { at: [49.4, 46.4] } },
  chat: { near: { at: [25, 50.6] }, far: { at: [51.4, 41], sag: 5 } },
};

/** De espaldas, mirando arriba a la derecha: las manos trabajan al otro lado del cuerpo y asoman por ese lado. */
const BACK: Record<Pose, Arms> = {
  rest: { near: { at: [44.6, 50.4] } },
  walk: { near: { at: [45.8, 48.4] } },
  type: { near: { at: [54.6, 39.6], sag: 4 }, far: { at: [53.2, 33.8] } },
  think: { near: { at: [49.6, 35.6], sag: 6 }, far: { at: [48, 37] } },
  ask: { near: { at: [54.6, 26.4], sag: 4 } },
  fail: { near: { at: [48.6, 24.4], sag: 3, over: true } },
  present: { near: { at: [55, 26.6], sag: 4, prop: Marker } },
  joystick: { near: { at: [55.4, 29.4], sag: 5 }, far: { at: [50.8, 23.4], sag: 0 } },
  pad: { near: { at: [50.6, 44.4], sag: 3 }, far: { at: [56, 38], prop: <g transform="translate(-2.4 2)">{Pad}</g> } },
  paddle: { near: { at: [53, 40.4], sag: 4, prop: Paddle } },
  board: { near: { at: [53.4, 45], sag: 3 } },
  cup: { near: { at: [51.4, 42.6], sag: 4, prop: <g transform="translate(3.8 -.6)">{Cup}</g> } },
  book: { near: { at: [51, 45], sag: 3 }, far: { at: [55, 40], prop: <g transform="translate(-1 2)">{Book}</g> } },
  chat: { near: { at: [53.4, 38], sag: 5 } },
};

function Arm({ name, from: [x, y], hold, paint }: { name: 'near' | 'far'; from: XY; hold: Hold; paint: Paint }) {
  const { tone } = paint;
  const [X, Y] = hold.at;
  const d = `M${fmt(x)} ${fmt(y)} Q${fmt((x + X) / 2)} ${fmt((y + Y) / 2 + (hold.sag ?? 1.6))} ${fmt(X)} ${fmt(Y)}`;
  return (
    <g data-arm={name} style={{ transformOrigin: `${fmt(x)}px ${fmt(y)}px` }}>
      <g fill="none" strokeLinecap="round">
        <path d={d} stroke={tone.deep} strokeWidth="6.2" strokeOpacity="0.75" />
        <path d={d} stroke={name === 'far' ? tone.shadow : tone.base} strokeWidth="4.8" />
      </g>
      {hold.prop && <g transform={`translate(${fmt(X)} ${fmt(Y)})`}><g data-hand="">{hold.prop}</g></g>}
      <circle cx={fmt(X)} cy={fmt(Y)} r="3.1" fill={name === 'far' ? tone.base : tone.light} stroke={tone.deep} strokeOpacity="0.6" strokeWidth="0.8" />
    </g>
  );
}

/** Los brazos de una postura, cada uno en su capa: detrás del cuerpo, delante de él y delante de la cabeza. */
export function posedArms(pose: Pose, back: boolean, geo: BuddyGeometry, paint: Paint): { behind: ReactNode; front: ReactNode; over: ReactNode } {
  const arms = (back ? BACK : FRONT)[pose], half = 32 - geo.shoulder.x, { y } = geo.shoulder;
  // En las siluetas anchas las manos se separan lo que haga falta para no perderse dentro del cuerpo.
  const wide = Math.max(0, half - 10.2) * 0.6;
  const reach = (hold: Hold, side: number): Hold => ({ ...hold, at: [hold.at[0] + side * wide, hold.at[1]] });
  const near = <Arm name="near" from={back ? [32 + half * 0.84, y + 1] : [32 - half * 0.74, y + 1]} hold={reach(arms.near, back ? 1 : arms.near.at[0] < 27 ? -0.7 : 0.4)} paint={paint} />;
  const far = arms.far && <Arm name="far" from={back ? [32 + half * 0.3, y - 1] : [32 + half * 0.88, y + 0.2]} hold={reach(arms.far, 1)} paint={paint} />;
  return { behind: far, front: arms.near.over ? null : near, over: arms.near.over ? near : null };
}
