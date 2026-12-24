/** Mirada, cejas, rubor y boca de `<Buddy>`: cada estado se entiende quieto y sin color. */
import type { ReactNode } from 'react';
import type { BuddyGeometry, BuddyLod } from '../../lib/bots/buddy';
import type { BuddyMood } from './Buddy';
import { INK, fmt } from './buddyPaint';

/** Cuánto crecen los ojos al encoger la mascota, para que el brillo siga ocupando un píxel. */
const SCALE: Record<BuddyLod, number> = { large: 1, small: 1.18, micro: 1.42 };

type Mouth = (x: number, y: number, k: number) => ReactNode;
interface Look { rx: number; ry: number; dx: number; dy: number; mouth: Mouth; brows?: [outer: number, inner: number, lift: number] }

const line = { fill: 'none', stroke: INK, strokeLinecap: 'round' as const };
const curve = (w: number, depth: number, dy = 3.6): Mouth => (x, y, k) => (
  <path data-mouth="" d={`M${fmt(x - w)} ${fmt(y + dy)} Q${fmt(x)} ${fmt(y + dy + depth * 1.5)} ${fmt(x + w)} ${fmt(y + dy)}`} {...line} strokeWidth={fmt(1.2 * k, 2)} />
);

const LOOKS: Record<Exclude<BuddyMood, 'paused'>, Look> = {
  idle: { rx: 2.2, ry: 2.65, dx: 0, dy: 0, mouth: curve(1.9, 1.1) },
  // Baja la vista a lo que tiene entre manos, con el ceño concentrado.
  working: { rx: 2.15, ry: 2, dx: 0, dy: 1.1, brows: [0.1, 0.7, 3.7], mouth: curve(1.3, 0.3, 4.4) },
  // Te mira: ojos muy abiertos, cejas arriba y boca en «o».
  waiting: { rx: 2.4, ry: 3.05, dx: 0, dy: -0.2, brows: [0.5, -0.3, 5], mouth: (x, y, k) => <ellipse data-mouth="" cx={fmt(x)} cy={fmt(y + 4.6)} rx={fmt(1.05 * k, 2)} ry={fmt(1.25 * k, 2)} fill="#7A3440" stroke={INK} strokeWidth="0.6" /> },
  // Mira hacia donde va, con media sonrisa abierta.
  walking: {
    rx: 2.2, ry: 2.6, dx: 1.8, dy: -0.1,
    mouth: (x, y, k) => <path data-mouth="" d={`M${fmt(x - 1.9 * k)} ${fmt(y + 3.5)} H${fmt(x + 1.9 * k)} C${fmt(x + 1.6 * k)} ${fmt(y + 3.5 + 2.6 * k)} ${fmt(x - 1.6 * k)} ${fmt(y + 3.5 + 2.6 * k)} ${fmt(x - 1.9 * k)} ${fmt(y + 3.5)} Z`} fill="#8C3A48" stroke={INK} strokeWidth="0.8" strokeLinejoin="round" />,
  },
  error: { rx: 2.1, ry: 2.35, dx: 0, dy: 0.4, brows: [1.2, -0.9, 3.9], mouth: curve(1.8, -1.1, 5) },
};

/** Cuánto se corren a los lados los ojos y la boca en cada expresión. */
export const gazeOf = (mood: BuddyMood): number => (mood === 'paused' ? 0 : LOOKS[mood].dx);

export function EyesLayer({ mood, ack, geo, lod }: { mood: BuddyMood; ack?: boolean; geo: BuddyGeometry; lod: BuddyLod }) {
  const k = SCALE[lod];
  const micro = lod === 'micro';
  const cy = geo.faceCy + (micro ? 1.4 : 0);
  const gap = geo.eyeSpread + (k - 1) * 1.6;
  const my = geo.faceCy + (geo.mouthDy ?? 0);
  const sides = [-1, 1];
  const blush = (strength: number) => sides.map((s) => (
    <ellipse key={'b' + s} cx={fmt(32 + s * (gap + 2.9))} cy={fmt(cy + 3.5)} rx={fmt(1.9 * k)} ry={fmt(1.1 * k)} fill="#F0857F" opacity={strength} />
  ));

  if (mood === 'paused' || (ack && mood === 'idle')) {
    // Párpados: hacia abajo si duerme, hacia arriba al celebrar un turno terminado.
    const [cls, ends, mid] = mood === 'paused' ? ['closed', 0, 2.6] : ['ack', 0.9, -2.7];
    return (
      <g data-part="eyes" className={`buddy-eyes buddy-eyes-${cls}`}>
        {blush(0.42)}
        {sides.map((s) => {
          const x = 32 + s * gap, w = 2.2 * Math.min(k, 1.25);
          return <path key={s} data-eye="" d={`M${fmt(x - w)} ${fmt(cy + ends)} Q${fmt(x)} ${fmt(cy + mid * k)} ${fmt(x + w)} ${fmt(cy + ends)}`} {...line} strokeWidth={fmt(1.5 * k, 2)} />;
        })}
        {!micro && (mood === 'paused' ? curve(1.2, 0.6, 4)(32, my, k) : curve(2.1, 1.4)(32, my, k))}
      </g>
    );
  }

  const look = LOOKS[mood];
  const x = 32 + look.dx, y = cy + look.dy;
  const rx = look.rx * k, ry = look.ry * k;
  return (
    <g data-part="eyes" className={`buddy-eyes buddy-eyes-${mood}`}>
      {blush(mood === 'error' ? 0.16 : 0.34)}
      <g data-part="lids">
        {sides.map((s) => {
          const ex = x + s * gap;
          return (
            <g key={s}>
              <ellipse data-eye="" cx={fmt(ex)} cy={fmt(y)} rx={fmt(rx, 2)} ry={fmt(ry, 2)} fill={INK} />
              <circle data-glint="" cx={fmt(ex - rx * 0.3, 2)} cy={fmt(y - ry * 0.36, 2)} r={fmt(rx * 0.38, 2)} fill="#fff" />
              {!micro && <circle cx={fmt(ex + rx * 0.36, 2)} cy={fmt(y + ry * 0.42, 2)} r={fmt(rx * 0.19, 2)} fill="#fff" opacity="0.6" />}
            </g>
          );
        })}
      </g>
      {!micro && look.brows && sides.map((s) => {
        const [outer, inner, lift] = look.brows!;
        const by = cy - lift * (0.6 + k * 0.4);
        return <path key={s} data-brow="" d={`M${fmt(x + s * (gap + 1.9))} ${fmt(by + outer)} Q${fmt(x + s * gap)} ${fmt(by + (outer + inner) / 2 - 0.7)} ${fmt(x + s * (gap - 1.8))} ${fmt(by + inner)}`} {...line} strokeWidth={fmt(1.1 * k, 2)} />;
      })}
      {!micro && look.mouth(x, my, k)}
    </g>
  );
}
