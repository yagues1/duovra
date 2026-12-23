import { CircleHelp, ShieldAlert, TriangleAlert } from 'lucide-react';
import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { BUDDY_COLORS, type Avatar } from '../../../lib/bots/buddy';
import { botLayer, project, type Box, type Point } from '../../../lib/bots/office/iso';
import { midway, route, type Signal } from '../../../lib/bots/office/placement';
import type { Activity, Spot } from '../../../lib/bots/office/plan';
import { Buddy, type BuddyMood } from '../Buddy';
import { Pastime } from './Pastime';

/** Lado del `<Buddy>` a escala 1. Sentado asoma por encima de la mesa sin tapar su monitor. */
export const BUDDY_SIZE = 70;
/** Dónde apoya los pies dentro de su lienzo de 64. */
const FEET = 57 / 64;
/** Baldosas por segundo, y lo máximo que dura un paseo por larga que sea la oficina. */
const SPEED = 4.2;
const LONGEST_MS = 2600;

const SIGN: Record<Signal, typeof ShieldAlert> = { permission: ShieldAlert, attention: CircleHelp, error: TriangleAlert };

const length = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/** Punto del recorrido al cabo de `distance`, en qué tramo cae y hacia qué lado de la pantalla va. */
export function along(points: readonly Point[], distance: number): Point & { left: boolean; leg: number } {
  for (let i = 1, rest = distance; i < points.length; i++) {
    const a = points[i - 1], b = points[i], step = length(a, b);
    if (rest <= step || i === points.length - 1) {
      const k = step ? Math.min(1, rest / step) : 1;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, left: b.x - b.y < a.x - a.y, leg: i - 1 };
    }
    rest -= step;
  }
  return { ...points[0], left: false, leg: 0 };
}

export interface OfficeBotProps {
  id: string;
  name: string;
  label: string;
  avatar: Avatar;
  mood: BuddyMood;
  signal: Signal | null;
  ack: boolean;
  spot: Spot;
  /** A qué se dedica mientras descansa. */
  activity?: Activity | null;
  /** Muebles en orden de pintado, para saber delante de cuál queda. */
  sorted: readonly Box[];
  /** Sin paseos: cambia de sitio en el acto. */
  still: boolean;
  open: boolean;
  onPick: (id: string, anchor: HTMLButtonElement) => void;
}

export const OfficeBot = memo(function OfficeBot({ id, name, label, avatar, mood, signal, ack, spot, activity = null, sorted, still, open, onPick }: OfficeBotProps) {
  const ref = useRef<HTMLDivElement>(null);
  const over = useRef<HTMLDivElement>(null);
  const [walking, setWalking] = useState(false);
  /** Dónde está y, si va de camino, lo que necesita para cambiar de rumbo sin atravesar nada. */
  const last = useRef<{ spot: Spot; sorted: readonly Box[]; walk?: { to: Spot; points: Point[]; leg: number; here: Point } } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const put = (x: number, y: number, z: number) => {
      const p = project(x, y, z);
      const move = `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px)`;
      el.style.transform = move;
      if (over.current) over.current.style.transform = move;
      el.style.zIndex = String(botLayer(sorted, x, y, z));
    };
    const arrive = () => {
      last.current = { spot, sorted };
      put(spot.x, spot.y, spot.z);
      el.toggleAttribute('data-left', !!spot.left);
      el.toggleAttribute('data-seated', spot.z > 0);
      setWalking(false);
    };
    const prev = last.current;
    const moved = prev && (prev.walk || prev.spot.x !== spot.x || prev.spot.y !== spot.y);
    // Con la ventana en segundo plano nadie ve el paseo: al volver, ya está en su sitio. Si cambia el plano entero, también.
    if (!prev || !moved || prev.sorted !== sorted || still || document.documentElement.hasAttribute('data-away')) { arrive(); return; }
    const origin = prev.walk ? midway(prev.spot, prev.walk.to, prev.walk.points, prev.walk.leg, prev.walk.here) : prev.spot;
    const points = route(origin, spot);
    const total = points.reduce((sum, p, i) => (i ? sum + length(points[i - 1], p) : 0), 0);
    const duration = Math.min(LONGEST_MS, Math.max(380, (total / SPEED) * 1000));
    const from = origin.z;
    setWalking(true);
    el.removeAttribute('data-seated');
    let frame = 0, start = 0;
    const step = (time: number) => {
      start ||= time;
      const t = Math.min(1, (time - start) / duration);
      if (t >= 1 || document.documentElement.hasAttribute('data-away')) { arrive(); return; }
      const eased = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
      const here = along(points, eased * total);
      // Baja del asiento al salir y se sube al llegar.
      const z = t < 0.12 ? from * (1 - t / 0.12) : t > 0.88 ? spot.z * ((t - 0.88) / 0.12) : 0;
      last.current = { spot: origin, sorted, walk: { to: spot, points, leg: here.leg, here: { x: here.x, y: here.y } } };
      el.toggleAttribute('data-left', here.left);
      put(here.x, here.y, z);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [spot, sorted, still]);

  const Sign = signal && SIGN[signal];
  const pastime = walking ? null : activity;
  return <>
    <div ref={ref} className="of-bot" data-signal={signal ?? undefined} data-open={open || undefined} style={{ '--bot': BUDDY_COLORS[avatar.color] } as CSSProperties}>
      <span className="of-halo" aria-hidden />
      <button type="button" className="of-bot-btn" data-spot data-bot={id} aria-label={label} aria-haspopup="dialog" aria-expanded={open}
        style={{ width: BUDDY_SIZE, height: BUDDY_SIZE, left: -BUDDY_SIZE / 2, top: -BUDDY_SIZE * FEET }}
        onClick={(event) => onPick(id, event.currentTarget)}>
        <span className="of-figure" data-activity={pastime ?? undefined}>
          <Buddy avatar={avatar} size={BUDDY_SIZE} mood={walking ? 'walking' : mood} ack={ack && !walking} />
          {pastime && <Pastime activity={pastime} />}
        </span>
      </button>
    </div>
    {/* Nombre y señal, por encima de los muebles: se leen aunque una mesa tape al bot. */}
    <div ref={over} className="of-over" data-label data-signal={signal ?? undefined} style={{ '--bot': BUDDY_COLORS[avatar.color] } as CSSProperties} aria-hidden>
      {Sign && <span className="of-sign"><span><Sign size={12} strokeWidth={2.2} /></span></span>}
      <span className="of-tag"><span>{name}</span></span>
    </div>
  </>;
});
