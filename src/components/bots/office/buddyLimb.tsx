/** El brazo de `<OfficeBuddy>`: la misma pieza con volumen del `<Buddy>` frontal, pero con codo. En el Búho es su ala. */
import type { BuddyShape } from '../../../lib/bots/buddy';
import type { XY } from '../../../lib/bots/office/body';
import { Form, type Paint } from '../buddyPaint';

export type { XY };
/** Del hombro a la mano, pasando cerca del codo. */
export interface Reach { from: XY; by: XY; to: XY }

const n = (v: number) => v.toFixed(2);
const unit = (x: number, y: number): XY => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };

/** Medio grosor en el hombro, en el codo (a cada lado) y en la mano. */
interface Cut { root: number; elbow: [left: number, right: number]; hand: number }
const ARM: Cut = { root: 2.6, elbow: [2.8, 2.8], hand: 3 };
/** El ala es ancha a media altura, por el lado de las plumas, y acaba en punta roma: con ella sujeta las cosas. */
const WING = { root: 2.9, lead: 2.7, trail: 9.4, tip: 2 };
/** Sobre un teclado, estirados: más finos y con las plumas recogidas, para no tapar la barriga ni lo que usan. */
const ARM_OUT: Cut = { root: 2.5, elbow: [2.4, 2.4], hand: 2.5 };
const WING_OUT = { root: 2.7, lead: 2.5, trail: 5, tip: 2.1 };

/** Contorno de una pieza de grosor variable sobre una curva. `open` deja el arranque sin canto: ahí sigue otra pieza. */
function outline({ from, by, to }: Reach, { root, elbow, hand }: Cut, open = false): string {
  const a = unit(by[0] - from[0], by[1] - from[1]), b = unit(to[0] - by[0], to[1] - by[1]), m = unit(a[0] + b[0], a[1] + b[1]);
  const off = (p: XY, t: XY, w: number) => `${n(p[0] + t[1] * w)} ${n(p[1] - t[0] * w)}`;
  const body = `M${off(from, a, root)} Q${off(by, m, elbow[0])} ${off(to, b, hand)} A${hand} ${hand} 0 0 1 ${off(to, b, -hand)} Q${off(by, m, -elbow[1])} ${off(from, a, -root)}`;
  return open ? body : `${body} A${root} ${root} 0 0 1 ${off(from, a, root)} Z`;
}

/** Un brazo o un ala. `joined`: asoma por detrás de otra pieza, así que su arranque va sin canto. `out`: estirado sobre un teclado. */
export function Limb({ shape, reach, paint, joined, out: far }: { shape: BuddyShape; reach: Reach; paint: Paint; joined?: boolean; out?: boolean }) {
  const wing = shape === 'egg';
  const { from, by, to } = reach;
  let cut = far ? ARM_OUT : ARM;
  if (wing) {
    const span = far ? WING_OUT : WING;
    // Las plumas cuelgan del lado de abajo y de fuera.
    const out = Math.sign(from[0] - 32) || 1, along = unit(to[0] - from[0], to[1] - from[1]);
    const left = along[1] * out * 0.8 - along[0] > 0;
    cut = { root: span.root, elbow: left ? [span.trail, span.lead] : [span.lead, span.trail], hand: span.tip };
  }
  const fill = wing ? paint.tone.shadow : paint.body;
  // Los brazos nacen del cuerpo sin canto propio en el hombro: es la misma tela. El ala, de otro tono, sí se perfila entera.
  if (joined) return <><path d={outline(reach, cut)} fill={fill} /><path d={outline(reach, cut, true)} fill="none" stroke={paint.edge} strokeWidth="0.9" strokeLinejoin="round" /></>;
  return (
    <>
      {wing ? <Form d={outline(reach, cut)} paint={paint} fill={fill} /> : <><path d={outline(reach, cut)} fill={fill} /><path d={outline(reach, cut)} fill={paint.shade} /><path d={outline(reach, cut, true)} fill="none" stroke={paint.edge} strokeWidth="0.9" strokeLinejoin="round" /></>}
      {wing && <path d={`M${n((from[0] + by[0]) / 2)} ${n((from[1] + by[1]) / 2)} Q${n(by[0])} ${n(by[1])} ${n((by[0] + to[0] * 2) / 3)} ${n((by[1] + to[1] * 2) / 3)}`} fill="none" stroke={paint.tone.deep} strokeOpacity="0.4" strokeWidth="0.9" strokeLinecap="round" />}
    </>
  );
}

/** Lo que asoma de la otra mano al agarrar algo por delante: como las del portátil del `<Buddy>` frontal. */
export const Mitten = ({ shape, at: [x, y], paint }: { shape: BuddyShape; at: XY; paint: Paint }) => (shape === 'egg'
  ? <ellipse cx={n(x)} cy={n(y)} rx="1.9" ry="2.9" transform={`rotate(24 ${n(x)} ${n(y)})`} fill={paint.tone.shadow} stroke={paint.tone.deep} strokeOpacity="0.55" strokeWidth="0.8" />
  : <circle cx={n(x)} cy={n(y)} r="2.8" fill={paint.body} stroke={paint.tone.deep} strokeOpacity="0.55" strokeWidth="0.8" />);
