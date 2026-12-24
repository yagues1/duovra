/** Las 8 siluetas de `<Buddy>`: qué lleva cada una detrás, en el torso y en la cabeza. */
import type { ReactNode } from 'react';
import type { BuddyDetail, BuddyGeometry, BuddyShape } from '../../lib/bots/buddy';
import type { BuddyMood } from './Buddy';
import { Form, INK, Limb, Mirror, fmt, type Paint } from './buddyPaint';

interface PartProps { shape: BuddyShape; detail: BuddyDetail; geo: BuddyGeometry; paint: Paint; mood: BuddyMood; bust: boolean; /** Giro de la cara y de lo que va en el pecho, en la vista de tres cuartos. */ turn?: string; /** Cuánto adelanta, dentro de la cara girada, el eje de ojos y boca: la nariz y el centro de la máscara van con él. */ lead?: number; /** Grados que cae la cola del Gatito desde su base. */ droop?: number }

/** Lo que va en la cara delantera del personaje: en tres cuartos se corre hacia donde mira. */
const Turned = ({ by, children }: { by?: string; children: ReactNode }) => (by ? <g transform={by}>{children}</g> : children);

/** Nariz, pico u hocico: en tres cuartos, sobre el mismo eje que los ojos y la boca. */
const Nose = ({ lead, children }: { lead?: number; children: ReactNode }) => (lead === undefined ? children : <g data-nose="" transform={`translate(${fmt(lead, 2)} 0)`}>{children}</g>);

/** Lleva el centro de una máscara a ese eje: el adelanto es entero en x = 32 y se apaga hacia los bordes, que no se salen de la cabeza. */
const leadPlate = (d: string, lead?: number) => {
  if (lead === undefined) return d;
  const pair = /(-?[\d.]+) (-?[\d.]+)/g;
  const half = Math.max(...[...d.matchAll(pair)].map(([, x]) => Math.abs(Number(x) - 32)));
  return d.replace(pair, (_, x: string, y: string) => `${fmt(Number(x) + lead * (1 - ((Number(x) - 32) / half) ** 2), 2)} ${y}`);
};

const PLUSH = '#F9D3C6';
export const BEAK = '#F5AE3D';

/** Lámina clara del rostro, algo hundida respecto a la capucha. */
const Plate = ({ paint, cy, rx, ry, d }: { paint: Paint; cy?: number; rx?: number; ry?: number; d?: string }) => {
  const line = { fill: paint.face, stroke: paint.tone.deep, strokeOpacity: 0.34, strokeWidth: 0.9 };
  return d ? <path d={d} {...line} strokeLinejoin="round" /> : <ellipse cx="32" cy={cy} rx={rx} ry={ry} {...line} />;
};

/** Reflejo de la coronilla: mancha suave y trazo corto. */
const Shine = ({ geo, paint }: { geo: BuddyGeometry; paint: Paint }) => paint.lod === 'micro' ? null : (
  <path data-shine="" d={geo.rim} fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.5" strokeLinecap="round" />
);

/** Oreja de peluche con el interior claro; `x`, `y` y `rot` la apoyan en la silueta. */
const Plush = ({ x, y, rot = 0, k = 1, paint }: { x: number; y: number; rot?: number; k?: number; paint: Paint }) => (
  <g transform={`translate(${fmt(x)} ${fmt(y)}) rotate(${rot}) scale(${k})`}>
    <Form paint={paint} flat d="M-5 3.6 C-6.2 -2 -3.8 -6 0 -6 C3.8 -6 6.2 -2 5 3.6 Z" />
    <path d="M-2.8 3 C-3.6 -1.4 -2.2 -3.8 0 -3.8 C2.2 -3.8 3.6 -1.4 2.8 3 Z" fill={PLUSH} />
  </g>
);

/** Orejas, cola y todo lo que nace detrás de la cabeza o del torso. */
export function BehindLayer({ shape, detail, geo, paint, mood, bust, droop }: PartProps) {
  const { tone } = paint;
  const big = detail === 'ears';
  const part = (name: string, children: ReactNode) => <g data-part={big ? 'detail' : name}>{children}</g>;
  const pair = (ear: ReactNode) => <>{ear}<Mirror>{ear}</Mirror></>;

  if (shape === 'capsule') {
    // Con el detalle `ears`, las orejas propias crecen y enseñan el interior claro.
    const r = big ? 6.4 : 5.2;
    return part('head', pair(
      <>
        <circle cx={big ? 18.4 : 18.6} cy={big ? 14.8 : 15.6} r={r} fill={paint.body} stroke={paint.edge} strokeWidth="0.9" />
        <circle cx={big ? 18.8 : 19} cy={big ? 15.3 : 16} r={r * 0.56} fill={big ? PLUSH : tone.shadow} opacity={big ? 1 : 0.6} />
      </>,
    ));
  }
  if (shape === 'arch') {
    return (
      <>
        {/* En el busto el recorte la dejaría en una esquirla; al levantar la mano pasa al otro lado. */}
        {!bust && <g data-part="tail" fill="none" strokeLinecap="round" transform={[mood === 'waiting' && 'translate(64 0) scale(-1 1)', droop && `rotate(${droop} 40.6 52.6)`].filter(Boolean).join(' ') || undefined}>
          <path d="M40.6 52.6 C47.4 53.8 51 49.6 49.6 45.4 C48.8 43 50.4 41.2 52.6 41.6" stroke={tone.deep} strokeWidth="5.4" strokeOpacity="0.7" />
          <path d="M40.6 52.6 C47.4 53.8 51 49.6 49.6 45.4 C48.8 43 50.4 41.2 52.6 41.6" stroke={tone.base} strokeWidth="4.2" />
          <path d="M50.6 41.9 C51.2 41.6 51.9 41.5 52.6 41.6" stroke={tone.light} strokeWidth="4.2" />
        </g>}
        {part('head', pair(
          <>
            <Form paint={paint} flat d={big ? 'M14.8 25 C13 17.4 14 9.4 16.6 7.2 C18.8 5.8 25.4 10.8 29.6 15.4 Z' : 'M15.4 24.4 C13.8 17.4 14 11 16 9.4 C17.8 8.2 24.2 11.8 28.4 15.4 Z'} />
            <path d={big ? 'M17.2 20.6 C16.2 15.6 16.6 12 18 10.8 C19.4 10.2 22.6 12.8 24.8 15.4 Z' : 'M17.5 20.6 C16.5 16.4 16.6 13.4 17.6 12.6 C18.8 12.2 21.6 14 23.8 15.8 Z'} fill={big ? PLUSH : tone.shadow} opacity={big ? 1 : 0.62} />
          </>,
        ))}
      </>
    );
  }
  if (shape === 'triangle') {
    return part('head', pair(
      <>
        <Form paint={paint} flat d={big ? 'M19.4 28.4 C15.8 26 12 22 9.6 17.8 C7.4 25 10.2 35.2 19.4 37.6 Z' : 'M18.8 29.8 C15 28.6 11.6 26 9.4 23.4 C8.8 29 12.4 35.4 18.8 36.6 Z'} />
        <path d={big ? 'M18 30.4 C15 28.2 12.6 25.6 10.9 22.6 C10.4 27.6 12.8 33.2 18 35.4 Z' : 'M17.6 31.4 C15 30.4 12.8 28.8 11.2 27 C11.6 30.6 14 33.8 17.6 34.8 Z'} fill={big ? PLUSH : tone.shadow} opacity={big ? 1 : 0.55} />
      </>,
    ));
  }
  if (big && geo.ears) {
    const { x, y, rot, k } = geo.ears;
    return part('head', pair(<Plush x={x} y={y} rot={rot} k={k} paint={paint} />));
  }
  if (shape === 'egg') {
    // Penachos que siguen la línea de las cejas.
    return part('head', pair(<Form paint={paint} flat d="M28.6 13.6 C24.2 13.4 19.4 11.6 16 8.8 C14.4 13.6 14.6 20.4 17.6 25 Z" />));
  }
  return null;
}

/** Ángulo de cada brazo según lo que hace; `null`, lo dibuja el gesto (mano levantada). */
const ARMS: Record<BuddyMood, [left: number, right: number | null]> = {
  idle: [18, -18], working: [-24, 24], waiting: [14, null], walking: [30, 14], paused: [8, -8], error: [6, -6],
};

export function Arms({ geo, paint, mood, shape }: PartProps) {
  const { x, y } = geo.shoulder;
  const [left, right] = ARMS[mood];
  if (shape === 'egg') {
    // Alas plegadas: se abren un poco al caminar y se recogen con el resto de gestos.
    const wing = <Form paint={paint} fill={paint.tone.shadow} d="M-0.6 -5 C-5.4 0.2 -6.2 9.6 -2.2 15 C1.8 13 4.4 4.2 2.8 -3 C2.2 -5 0.4 -5.8 -0.6 -5 Z" />;
    return (
      <>
        <g transform={`translate(${x} ${y}) rotate(${left * 0.4})`}>{wing}</g>
        {right !== null && <g transform={`translate(${64 - x} ${y}) rotate(${right * 0.4}) scale(-1 1)`}>{wing}</g>}
      </>
    );
  }
  const k = shape === 'wave' || shape === 'pebble' ? 0.86 : 1;
  return (
    <>
      <Limb x={x} y={y} rot={left} paint={paint} k={k} />
      {right !== null && <Limb x={64 - x} y={y} rot={right} paint={paint} k={k} />}
    </>
  );
}

const Belly = ({ geo, paint }: { geo: BuddyGeometry; paint: Paint }) => geo.belly
  ? <ellipse data-belly="" cx="32" cy={geo.belly.cy} rx={geo.belly.rx} ry={geo.belly.ry} fill={paint.face} opacity="0.94" />
  : null;

/** Torso y lo que lleva puesto. */
export function TorsoLayer({ shape, detail, geo, paint, mood, turn }: PartProps) {
  const { tone, lod } = paint;
  const fine = lod !== 'micro';
  const stroke = { fill: 'none', stroke: tone.deep, strokeLinecap: 'round' as const };
  return (
    <g data-part="body">
      {shape === 'pebble' && detail !== 'tuft' && detail !== 'antenna' && (
        <g data-crest="">
          <Form d={geo.head} paint={paint} flat />
          {fine && <path d="M30.6 14.6 C30.8 11.8 32.4 9.6 35 9.4" {...stroke} strokeOpacity="0.4" strokeWidth="1.1" />}
        </g>
      )}
      <Form d={geo.body} paint={paint} />
      {(shape === 'pebble' || shape === 'egg' || shape === 'wave') && <Shine geo={geo} paint={paint} />}
      <Turned by={turn}>
        <Belly geo={geo} paint={paint} />
        {shape === 'circle' && fine && (
          <>
            <path d="M26.8 47 H37.2 C38.4 48.6 39.4 50.4 39.8 52 C37.6 52.9 34.8 53.2 32 53.2 C29.2 53.2 26.4 52.9 24.2 52 C24.6 50.4 25.6 48.6 26.8 47 Z" fill={tone.shadow} fillOpacity="0.55" stroke={tone.light} strokeOpacity="0.4" strokeWidth="0.7" strokeLinejoin="round" />
            {detail !== 'cheeks' && <path d="M29 41 L28.6 45 M35 41 L35.4 46" fill="none" stroke="#FBF1E1" strokeWidth="1.1" strokeLinecap="round" />}
          </>
        )}
        {shape === 'egg' && fine && (
          <path d="M27 45.6 Q28.7 47.4 30.4 45.6 M33.6 45.6 Q35.3 47.4 37 45.6 M30.3 49 Q32 50.8 33.7 49" fill="none" stroke={tone.base} strokeWidth="1.1" strokeLinecap="round" opacity="0.7" />
        )}
        {shape === 'clover' && detail !== 'cheeks' && (
          <>
            <Form paint={paint} flat fill={tone.light} d="M32 40.4 C28.6 45.4 23.4 45.8 20.4 43.2 C22.4 40.4 26 38.6 32 38.8 Z" />
            <Form paint={paint} flat fill={tone.light} d="M32 40.4 C35.4 45.4 40.6 45.8 43.6 43.2 C41.6 40.4 38 38.6 32 38.8 Z" />
          </>
        )}
        {shape === 'triangle' && (
          <>
            <path d="M20.2 46.6 C24 48.4 40 48.4 43.8 46.6 L44.6 49 C40 51 24 51 19.4 49 Z" fill={tone.deep} fillOpacity="0.8" />
            <rect x="29.8" y="46.9" width="4.4" height="4" rx="1.1" fill="#FFD36B" stroke="#8A5A0E" strokeWidth="0.6" />
          </>
        )}
      </Turned>
      {fine && geo.shoulder.x > 20 && mood !== 'working' && detail !== 'cheeks' && <ellipse cx="32" cy="41" rx="9" ry="2" fill={tone.deep} opacity="0.22" />}
    </g>
  );
}

/** Cabeza y rostro. Mochi, Búho y Espíritu solo aportan aquí la lámina de la cara. */
export function HeadLayer({ shape, geo, paint, turn, lead }: PartProps) {
  const { tone, lod } = paint;
  const fine = lod !== 'micro';
  const single = shape === 'pebble' || shape === 'egg' || shape === 'wave';
  const face = () => {
    switch (shape) {
      case 'capsule':
        return (
          <>
            <Plate paint={paint} d={leadPlate('M18.4 26.8 C18.4 20.8 23.6 18.8 28 20.4 C30.6 21.4 33.4 21.4 36 20.4 C40.4 18.8 45.6 20.8 45.6 26.8 C45.6 34 40 38.2 32 38.2 C24 38.2 18.4 34 18.4 26.8 Z', lead)} />
            <Nose lead={lead}>
              {fine && <ellipse cx="32" cy="32.8" rx="5.6" ry="4.2" fill="#fff" opacity="0.7" />}
              {fine && <path d="M29.9 29.9 C29.9 28.9 34.1 28.9 34.1 29.9 C34.1 31 32.9 31.9 32 31.9 C31.1 31.9 29.9 31 29.9 29.9 Z" fill={INK} />}
            </Nose>
          </>
        );
      case 'arch':
        return (
          <>
            {fine && <path d="M32 15.4 V18.6 M28.4 16 L29 18.6 M35.6 16 L35 18.6" fill="none" stroke={tone.deep} strokeOpacity="0.5" strokeWidth="1.3" strokeLinecap="round" />}
            <Plate paint={paint} d={leadPlate('M19.4 28.6 C19.4 22.6 24.6 19.8 28.4 20.8 C30.2 21.3 31.2 22.6 32 24.2 C32.8 22.6 33.8 21.3 35.6 20.8 C39.4 19.8 44.6 22.6 44.6 28.6 C44.6 34.8 39.4 38.2 32 38.2 C24.6 38.2 19.4 34.8 19.4 28.6 Z', lead)} />
            <Nose lead={lead}>{fine && <path d="M30.6 30.6 H33.4 L32 32.2 Z" fill="#E88791" stroke="#E88791" strokeWidth="0.8" strokeLinejoin="round" />}</Nose>
          </>
        );
      case 'pebble': return <Plate paint={paint} cy={30.4} rx={12.8} ry={9.2} />;
      case 'egg':
        return (
          <>
            <Plate paint={paint} d={leadPlate(geo.head, lead)} />
            <Nose lead={lead}><path d="M32 28.8 C33.6 28.8 34.6 29.7 34.2 30.8 C33.8 32 32.7 33 32 33.6 C31.3 33 30.2 32 29.8 30.8 C29.4 29.7 30.4 28.8 32 28.8 Z" fill={BEAK} stroke="#A8620F" strokeOpacity="0.6" strokeWidth="0.6" /></Nose>
          </>
        );
      case 'clover':
        return (
          <>
            {fine && <path d="M22.6 17.8 C23.2 19 24.2 20 25.4 20.6 M41.4 17.8 C40.8 19 39.8 20 38.6 20.6" fill="none" stroke={tone.deep} strokeOpacity="0.45" strokeWidth="1.1" strokeLinecap="round" />}
            <Plate paint={paint} cy={29} rx={11.4} ry={8.8} />
          </>
        );
      case 'triangle':
        return (
          <>
            <Turned by={turn}><Plate paint={paint} cy={32} rx={11.8} ry={7.6} /></Turned>
            {/* Vuelta de lana del gorro, por delante de la frente, y borla en la punta. */}
            <Form paint={paint} fill="#FBF1E1" flat d="M14.6 27.4 C14.2 25.4 14.8 23.8 16.4 22.8 C21 20 26.4 18.8 32 18.8 C37.6 18.8 43 20 47.6 22.8 C49.2 23.8 49.8 25.4 49.4 27.4 C49 28.8 47.4 28.8 46 27.8 C41.8 25.2 37 24.2 32 24.2 C27 24.2 22.2 25.2 18 27.8 C16.6 28.8 15 28.8 14.6 27.4 Z" />
            <circle cx="46" cy="17.2" r="3.1" fill="#FBF1E1" stroke={tone.deep} strokeOpacity="0.4" strokeWidth="0.8" />
          </>
        );
      case 'wave': return <Plate paint={paint} d={geo.head} />;
      default:
        return (
          <>
            {/* Vuelta de la capucha: el hueco queda en sombra detrás del rostro. */}
            <ellipse cx="32" cy="28.4" rx="13.4" ry="11" fill={tone.shadow} stroke={tone.light} strokeOpacity="0.45" strokeWidth="0.8" />
            <Plate paint={paint} cy={29.2} rx={12} ry={9.4} />
          </>
        );
    }
  };
  return (
    <g data-part="head">
      {!single && <Form d={geo.head} paint={paint} />}
      {!single && <Shine geo={geo} paint={paint} />}
      {shape === 'triangle' ? face() : <Turned by={turn}>{face()}</Turned>}
    </g>
  );
}

export const BOOT = 'M-4.2 1.4 C-4.2 -1.6 -2.4 -3.4 0 -3.4 C2.4 -3.4 4.2 -1.6 4.2 1.4 C4.2 2.9 3.2 3.3 0 3.3 C-3.2 3.3 -4.2 2.9 -4.2 1.4 Z';
export const CLAW = 'M-3.6 2.6 C-4.6 0.4 -2.2 -2.6 0 -2.6 C2.2 -2.6 4.6 0.4 3.6 2.6 C2.8 3.8 1.8 3.2 1.5 2.2 C1.2 3.8 -1.2 3.8 -1.5 2.2 C-1.8 3.2 -2.8 3.8 -3.6 2.6 Z';
/** Zancada: el pie de atrás se levanta y el de delante se adelanta. En el busto no se mueven. */
export function FeetLayer({ shape, geo, paint, stride }: { shape: BuddyShape; geo: BuddyGeometry; paint: Paint; stride: boolean }) {
  if (!geo.feet) return null;
  return (
    <g data-part="feet">
      {([['left', -1], ['right', 1]] as const).map(([side, s]) => (
        <g key={side} data-foot={side}>
          <g transform={`translate(${fmt(32 + s * geo.feet! + (stride ? (s < 0 ? -5 : 3) : 0))} ${stride && s < 0 ? 53.6 : 55.2})${stride && s < 0 ? ' rotate(28)' : ''}`}>
            {shape === 'egg'
              ? <path d={CLAW} fill={BEAK} stroke="#A8620F" strokeOpacity="0.7" strokeWidth="0.8" strokeLinejoin="round" />
              : <Form d={BOOT} paint={paint} fill={paint.tone.shadow} flat />}
          </g>
        </g>
      ))}
    </g>
  );
}
