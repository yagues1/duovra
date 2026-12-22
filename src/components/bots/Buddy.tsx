import { memo, useId, type ReactNode, type SVGProps } from 'react';
import {
  BUDDY_FEET,
  BUDDY_SHADING,
  buddyLod,
  buddyScarfPalette,
  buddyShape,
  buddyTone,
  type Avatar,
  type BuddyDetail,
  type BuddyGeometry,
  type BuddyLod,
  type BuddyScarfPalette,
  type BuddyShape,
  type BuddyTone,
} from '../../lib/bots/buddy';

export type BuddyMood = 'idle' | 'working' | 'waiting' | 'paused' | 'error' | 'walking';
export type BuddyVariant = 'full' | 'avatar';

const INK = '#15171e';
const { rimOpacity, faceRimOpacity, outlineOpacity, strokeWidth } = BUDDY_SHADING;

function normalizeMood(value?: BuddyMood | 'needs'): BuddyMood {
  if (value === 'needs') return 'waiting';
  return value ?? 'idle';
}

function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}

/** Pintura de una instancia: tono y rellenos con sus IDs únicos. */
interface Paint { tone: BuddyTone; body: string; face: string }

/** Contorno común de las piezas del cuerpo. */
const outline = (tone: BuddyTone): SVGProps<SVGPathElement> => ({ stroke: tone.deep, strokeOpacity: outlineOpacity, strokeWidth, strokeLinejoin: 'round' });
const Skin = ({ d, paint, fill = paint.body }: { d: string; paint: Paint; fill?: string }) => <path d={d} fill={fill} {...outline(paint.tone)} />;
const Rim = ({ d, paint }: { d: string; paint: Paint }) => (
  <path d={d} fill="none" stroke={paint.tone.rim} strokeOpacity={rimOpacity} strokeWidth="1.25" strokeLinecap="round" />
);
const Face = ({ cy, rx, ry, paint }: { cy: number; rx: number; ry: number; paint: Paint }) => (
  <ellipse cx="32" cy={cy} rx={rx} ry={ry} fill={paint.face} stroke={paint.tone.shadow} strokeOpacity={faceRimOpacity} strokeWidth="0.7" />
);
const Belly = ({ geo, paint }: { geo: BuddyGeometry; paint: Paint }) => geo.belly
  ? <ellipse data-belly="" cx="32" cy={geo.belly.cy} rx={geo.belly.rx} ry={geo.belly.ry} fill={paint.face} opacity="0.92" />
  : null;
/** Bracitos en reposo; al esperar, el derecho se levanta (ver `PropLayer`). */
const Arms = ({ left, right, mood, paint, fill }: { left: string; right: string; mood: BuddyMood; paint: Paint; fill?: string }) => (
  <>
    <Skin d={left} paint={paint} fill={fill} />
    {mood !== 'waiting' && <Skin d={right} paint={paint} fill={fill} />}
  </>
);

/**
 * Orejitas detrás de la cabeza/silueta para que nazcan de forma orgánica sin cortar la frente
 * ni crear dobles contornos sobre Capucha, Trébol, Mochi, Espíritu o Duende.
 */
function BackDetailLayer({ detail, shape, geo, paint }: { detail: BuddyDetail; shape: BuddyShape; geo: BuddyGeometry; paint: Paint }) {
  // En Osito (`capsule`) y Gatito (`arch`) las orejas ya nacen integradas en su propia cabeza (evita 4 orejas).
  if (detail !== 'ears' || shape === 'capsule' || shape === 'arch') return null;
  return (
    <g data-part="detail" className="buddy-detail buddy-detail-back">
      {[-1, 1].map((side) => (
        <g key={side}>
          <circle cx={fmt(32 + side * geo.earOffsetX)} cy={fmt(geo.earY)} r="4.4" fill={paint.body} stroke={paint.tone.deep} strokeOpacity={outlineOpacity} strokeWidth={strokeWidth} />
          <circle cx={fmt(32 + side * (geo.earOffsetX - 0.3))} cy={fmt(geo.earY + 0.2)} r="2.1" fill={paint.tone.shadow} opacity="0.4" />
        </g>
      ))}
    </g>
  );
}

function BodyAndHeadLayers({ shape, detail, geo, paint, mood }: { shape: BuddyShape; detail: BuddyDetail; geo: BuddyGeometry; paint: Paint; mood: BuddyMood }) {
  const { tone } = paint;
  const body = <Skin d={geo.body} paint={paint} />;
  const rim = <Rim d={geo.rim} paint={paint} />;
  const belly = <Belly geo={geo} paint={paint} />;

  switch (shape) {
    case 'capsule': {
      // 2. Osito — figura rechoncha de vinilo con orejas redondas integradas.
      const earR = detail === 'ears' ? 4.9 : 4.2;
      return (
        <>
          <g data-part="head">
            {[[21, 21.2], [43, 42.8]].map(([x, inner]) => (
              <g key={x}>
                <circle cx={x} cy="16.8" r={earR} fill={paint.body} stroke={tone.deep} strokeOpacity={outlineOpacity} strokeWidth={strokeWidth} />
                <circle cx={inner} cy="17.0" r={earR * 0.46} fill={tone.shadow} opacity="0.4" />
              </g>
            ))}
          </g>
          <g data-part="body">
            <Arms mood={mood} paint={paint} left="M18.6 35.6 C14.8 38.6 14.7 44.6 17.4 46.0 C19.2 47.0 21.0 44.6 21.2 41.8 Z" right="M45.4 35.6 C49.2 38.6 49.3 44.6 46.6 46.0 C44.8 47.0 43.0 44.6 42.8 41.8 Z" />
            {body}{rim}{belly}
          </g>
          <g data-part="head">
            <rect x="21.2" y="19.4" width="21.6" height="16.6" rx="8.3" fill={paint.face} stroke={tone.shadow} strokeOpacity={faceRimOpacity} strokeWidth="0.7" />
          </g>
        </>
      );
    }

    case 'arch': {
      // 3. Gatito — orejas triangulares suaves detrás de la silueta y patitas recogidas.
      // Si lleva el detalle `ears`, realzamos sus propias orejas en lugar de duplicarlas.
      const tall = detail === 'ears';
      return (
        <>
          <g data-part="head">
            <Skin paint={paint} d={tall ? 'M18.2 23.2 C17.4 17.4 18.6 11.4 21.0 10.6 C23.0 9.9 25.8 12.6 28.0 16.0 C24.2 17.0 20.4 19.6 18.2 23.2 Z' : geo.head} />
            <path d={tall ? 'M20.2 19.8 C19.9 16.4 20.6 13.4 21.9 13.0 C23.1 12.7 24.6 14.4 25.6 16.4 Z' : 'M20.6 19.8 C20.4 17.4 21.0 15.2 22.0 14.8 C23.0 14.6 24.4 15.6 25.4 17.0 Z'} fill={tone.shadow} opacity="0.4" />
            <Skin paint={paint} d={tall ? 'M45.8 23.2 C46.6 17.4 45.4 11.4 43.0 10.6 C41.0 9.9 38.2 12.6 36.0 16.0 C39.8 17.0 43.6 19.6 45.8 23.2 Z' : 'M45.4 23.0 C45.8 18.6 45.0 14.0 43.0 13.0 C41.4 12.2 39.0 13.8 36.4 16.2 C40.0 17.2 43.4 19.6 45.4 23.0 Z'} />
            <path d={tall ? 'M43.8 19.8 C44.1 16.4 43.4 13.4 42.1 13.0 C40.9 12.7 39.4 14.4 38.4 16.4 Z' : 'M43.4 19.8 C43.6 17.4 43.0 15.2 42.0 14.8 C41.0 14.6 39.6 15.6 38.6 17.0 Z'} fill={tone.shadow} opacity="0.4" />
          </g>
          <g data-part="body">
            {body}{rim}
            <ellipse cx="24.2" cy="43.2" rx="3.2" ry="2.3" fill={tone.light} stroke={tone.deep} strokeOpacity="0.32" strokeWidth="0.7" />
            {mood !== 'waiting' && <ellipse cx="39.8" cy="43.2" rx="3.2" ry="2.3" fill={tone.light} stroke={tone.deep} strokeOpacity="0.32" strokeWidth="0.7" />}
          </g>
          <g data-part="head"><Face cy={28.4} rx={11.1} ry={8.7} paint={paint} /></g>
        </>
      );
    }

    case 'pebble':
      // 4. Mochi — silueta pera blanda con copete rizado (cede el sitio al brote y a la antena).
      return (
        <>
          <g data-part="body">
            <Arms mood={mood} paint={paint} left="M18.2 37.0 C14.6 39.2 14.9 44.2 17.5 45.4 C19.4 46.2 20.6 43.8 20.8 41.2 Z" right="M45.8 37.0 C49.4 39.2 49.1 44.2 46.5 45.4 C44.6 46.2 43.4 43.8 43.2 41.2 Z" />
            {detail !== 'tuft' && detail !== 'antenna' && (
              <g data-crest="">
                <Skin d={geo.head} paint={paint} fill={tone.light} />
                <path d="M30.6 14.2 C31.0 11.4 32.6 9.4 35.0 9.2" fill="none" stroke={tone.shadow} strokeWidth="1.1" strokeLinecap="round" opacity="0.55" />
              </g>
            )}
            {body}{rim}{belly}
          </g>
          <g data-part="head"><Face cy={28.8} rx={11} ry={8.4} paint={paint} /></g>
        </>
      );

    case 'egg':
      // 5. Búho — ovalado, con alitas recogidas y plumas en la barriga.
      // Si lleva `ears`, los penachos laterales dejan sitio limpio a las orejitas redondas.
      return (
        <>
          {detail !== 'ears' && (
            <g data-part="head">
              <Skin paint={paint} d="M19.8 20.0 C19.0 16.8 19.8 13.8 21.8 13.8 C23.2 13.8 24.8 14.8 26.2 16.2 C23.6 17.0 21.4 18.4 19.8 20.0 Z" />
              <Skin paint={paint} d="M44.2 20.0 C45.0 16.8 44.2 13.8 42.2 13.8 C40.8 13.8 39.2 14.8 37.8 16.2 C40.4 17.0 42.6 18.4 44.2 20.0 Z" />
            </g>
          )}
          <g data-part="body">
            <Arms mood={mood} paint={paint} fill={tone.shadow} left="M18.2 33.8 C15.2 37.4 15.6 44.6 18.4 46.2 C20.2 47.0 21.2 43.8 21.0 39.8 Z" right="M45.8 33.8 C48.8 37.4 48.4 44.6 45.6 46.2 C43.8 47.0 42.8 43.8 43.0 39.8 Z" />
            {body}{rim}{belly}
            <path d="M27.4 42.6 Q29.0 44.2 30.6 42.6 M33.4 42.6 Q35.0 44.2 36.6 42.6 M30.4 45.8 Q32 47.4 33.6 45.8" fill="none" stroke={tone.shadow} strokeWidth="1.05" strokeLinecap="round" opacity="0.42" />
          </g>
          <g data-part="head">
            <path d={geo.head} fill={paint.face} stroke={tone.shadow} strokeOpacity={faceRimOpacity} strokeWidth="0.7" strokeLinejoin="round" />
          </g>
        </>
      );

    case 'clover':
      // 6. Trébol — capucha esponjosa de tres lóbulos armoniosos.
      return (
        <>
          <g data-part="body">
            <Arms mood={mood} paint={paint} left="M18.6 36.8 C15.0 39.2 15.0 44.2 17.5 45.5 C19.2 46.4 20.8 44.2 21.0 41.6 Z" right="M45.4 36.8 C49.0 39.2 49.0 44.2 46.5 45.5 C44.8 46.4 43.2 44.2 43.0 41.6 Z" />
            {body}{belly}
          </g>
          <g data-part="head">
            <Skin d={geo.head} paint={paint} />
            {rim}
            <Face cy={27.8} rx={10.5} ry={8.4} paint={paint} />
          </g>
        </>
      );

    case 'triangle':
      // 7. Duende — gorro redondeado con punta suave curvada.
      return (
        <>
          <g data-part="body">
            <Arms mood={mood} paint={paint} left="M19.2 37.8 C15.6 40.2 15.8 45.0 18.0 46.2 C19.8 47.0 21.2 44.8 21.4 42.4 Z" right="M44.8 37.8 C48.4 40.2 48.2 45.0 46.0 46.2 C44.2 47.0 42.8 44.8 42.6 42.4 Z" />
            {body}{belly}
          </g>
          <g data-part="head">
            <Skin d={geo.head} paint={paint} />
            {rim}
            <Face cy={31.2} rx={10.4} ry={7.8} paint={paint} />
          </g>
        </>
      );

    case 'wave':
      // 8. Espíritu — capa fluida con bajo festoneado suave y patitas visibles.
      return (
        <>
          <g data-part="body">{body}{rim}{belly}</g>
          <g data-part="head"><Face cy={27} rx={10.8} ry={8.7} paint={paint} /></g>
        </>
      );

    default:
      // 1. Capucha — capucha redondeada, cuerpo suave y barriga crema.
      // Con bufanda (`cheeks`) se omite el pliegue de poncho para que no choquen en el cuello.
      return (
        <>
          <g data-part="body">
            <Arms mood={mood} paint={paint} left="M19.2 37.2 C15.2 39.4 14.8 44.6 17.4 46.0 C19.2 47.0 20.8 44.8 21.2 42.0 Z" right="M44.8 37.2 C48.8 39.4 49.2 44.6 46.6 46.0 C44.8 47.0 43.2 44.8 42.8 42.0 Z" />
            {body}{belly}
            {detail !== 'cheeks' && <Skin paint={paint} d="M17.8 35.2 C21.2 39.2 42.8 39.2 46.2 35.2 C46.8 38.0 43.8 40.4 32 40.6 C20.2 40.4 17.2 38.0 17.8 35.2 Z" />}
          </g>
          <g data-part="head">
            <Skin d={geo.head} paint={paint} />
            {rim}
            <Face cy={27.3} rx={10.9} ry={9} paint={paint} />
          </g>
        </>
      );
  }
}

/** Cuánto crecen ojos y trazos de la cara al encoger la mascota. */
const FACE_SCALE: Record<BuddyLod, number> = { large: 1, small: 1.2, micro: 1.42 };

interface Look { cls: string; rx: number; ry: number; dx: number; dy: number; mouth: (x: number, y: number, k: number) => ReactNode; brows?: [outer: number, inner: number, lift: number] }
const curve = (w: number, depth: number, dy = 2.4) => (x: number, y: number, k: number) => (
  <path data-mouth="" d={`M${fmt(x - w * k)} ${fmt(y + dy * k)} Q${fmt(x)} ${fmt(y + (dy + depth) * k)} ${fmt(x + w * k)} ${fmt(y + dy * k)}`} fill="none" stroke={INK} strokeWidth={fmt(1.35 * k, 2)} strokeLinecap="round" />
);

/** Cada estado abierto tiene su mirada: se entiende quieto y sin color. */
const LOOKS: Record<'idle' | 'working' | 'waiting' | 'walking' | 'error', Look> = {
  idle: { cls: 'idle', rx: 1.9, ry: 2.1, dx: 0, dy: 0, mouth: curve(1.9, 1.6) },
  // Baja la vista a lo que tiene entre manos, con el ceño concentrado.
  working: { cls: 'working', rx: 1.85, ry: 1.6, dx: 0, dy: 1, brows: [0.1, 0.35, 3], mouth: curve(1.4, 0.5, 3.2) },
  // Te mira: ojos muy abiertos, cejas arriba y boca en «o».
  waiting: { cls: 'waiting', rx: 2.1, ry: 2.6, dx: 0, dy: -0.4, brows: [0.3, -0.3, 4], mouth: (x, y, k) => <ellipse data-mouth="" cx={fmt(x)} cy={fmt(y + 3.3 * k)} rx={fmt(1.05 * k, 2)} ry={fmt(1.25 * k, 2)} fill={INK} /> },
  // Mira hacia donde va.
  walking: { cls: 'walking', rx: 1.9, ry: 2.1, dx: 1.7, dy: -0.1, mouth: curve(1.7, 1.9, 2.3) },
  error: { cls: 'error', rx: 1.8, ry: 1.95, dx: 0, dy: 0.3, brows: [0.9, -0.7, 2.9], mouth: curve(1.8, -1.5, 3.7) },
};

function EyesLayer({ mood, ack, cy, spread, lod }: { mood: BuddyMood; ack?: boolean; cy: number; spread: number; lod: BuddyLod }) {
  const k = FACE_SCALE[lod];
  const cx = 32;
  const gap = spread + (k - 1) * 0.9;
  const sides = [-1, 1];
  const line = { fill: 'none', stroke: INK, strokeLinecap: 'round' as const };

  if (mood === 'paused' || (ack && mood === 'idle')) {
    // Párpados: hacia abajo si duerme, hacia arriba al celebrar un turno terminado.
    const [cls, ends, mid] = mood === 'paused' ? ['closed', -0.3, 2.2] : ['ack', 0.6, -1.9];
    return (
      <g data-part="eyes" className={`buddy-eyes buddy-eyes-${cls}`}>
        {sides.map((s) => {
          const x = cx + s * gap, w = 1.9 * Math.min(k, 1.25);
          return <path key={s} data-eye="" d={`M${fmt(x - w)} ${fmt(cy + ends * k)} Q${fmt(x)} ${fmt(cy + mid * k)} ${fmt(x + w)} ${fmt(cy + ends * k)}`} {...line} strokeWidth={fmt(1.55 * k, 2)} />;
        })}
        {mood === 'paused' ? curve(1.2, 0.8, 2.9)(cx, cy, k) : curve(1.9, 1.7)(cx, cy, k)}
      </g>
    );
  }

  const look = LOOKS[mood];
  const x = cx + look.dx, y = cy + look.dy;
  return (
    <g data-part="eyes" className={`buddy-eyes buddy-eyes-${look.cls}`}>
      {lod === 'large' && sides.map((s) => <ellipse key={s} cx={fmt(cx + s * (gap + 2.7))} cy={fmt(cy + 3.1)} rx="1.5" ry="0.95" fill="#EE8F86" opacity="0.32" />)}
      {sides.map((s) => (
        <g key={s}>
          <ellipse data-eye="" cx={fmt(x + s * gap)} cy={fmt(y)} rx={fmt(look.rx * k, 2)} ry={fmt(look.ry * k, 2)} fill={INK} />
          {lod !== 'micro' && <circle cx={fmt(x + s * gap - 0.55, 2)} cy={fmt(y - look.ry * 0.32, 2)} r="0.68" fill="#ffffff" opacity="0.94" />}
          {look.brows && (
            <path
              data-brow=""
              d={`M${fmt(x + s * (gap + 1.8))} ${fmt(cy - (look.brows[2] - look.brows[0]) * (0.7 + k * 0.3))} L${fmt(x + s * (gap - 1.7))} ${fmt(cy - (look.brows[2] - look.brows[1]) * (0.7 + k * 0.3))}`}
              {...line}
              strokeWidth={fmt(1.2 * Math.min(k, 1.25), 2)}
            />
          )}
        </g>
      ))}
      {look.mouth(x, cy, k)}
    </g>
  );
}

/** Lo que hace, en un objeto o un gesto: portátil, mano levantada o líneas de paso. */
function PropLayer({ mood, paint }: { mood: BuddyMood; paint: Paint }) {
  const { tone } = paint;
  if (mood === 'working') {
    return (
      <g data-part="detail" data-prop="laptop">
        <path d="M24.0 40.8 H40.0 C41.0 40.8 41.6 41.4 41.8 42.3 L43.2 49.0 C43.4 50.2 42.8 50.9 41.7 50.9 H22.3 C21.2 50.9 20.6 50.2 20.8 49.0 L22.2 42.3 C22.4 41.4 23.0 40.8 24.0 40.8 Z" fill="#2b3038" stroke="#0c0e11" strokeWidth="0.8" strokeLinejoin="round" />
        <path d="M24.2 41.7 H39.8" stroke="#dfe7f0" strokeWidth="1" strokeLinecap="round" opacity="0.85" />
        <circle cx="32" cy="46.2" r="1.7" fill={tone.light} />
        <circle cx="22.2" cy="45.4" r="2.5" fill={paint.body} stroke={tone.deep} strokeOpacity="0.45" strokeWidth={strokeWidth} />
        <circle cx="41.8" cy="45.4" r="2.5" fill={paint.body} stroke={tone.deep} strokeOpacity="0.45" strokeWidth={strokeWidth} />
      </g>
    );
  }
  if (mood === 'waiting') {
    return (
      <g data-part="detail" data-prop="hand">
        <path d="M43.6 40.8 C46.8 38.8 48.4 34.8 48.6 30.6 C48.8 27.2 53.4 27.2 53.4 30.8 C53.2 36.8 49.6 43.0 45.2 45.0 C43.0 45.8 41.8 42.2 43.6 40.8 Z" fill={paint.body} {...outline(tone)} strokeOpacity="0.5" />
      </g>
    );
  }
  if (mood === 'walking') {
    return (
      <g data-prop="steps" fill="none" stroke={tone.light} strokeWidth="1.9" strokeLinecap="round">
        <path d="M9.6 25.6 H13.4" opacity="0.9" />
        <path d="M10.8 32.2 H14.2" opacity="0.65" />
        <path d="M12.6 38.8 H15.0" opacity="0.45" />
      </g>
    );
  }
  return null;
}

/** Señal de estado en la esquina, dentro del recorte circular del busto. */
function SignLayer({ mood, lod }: { mood: BuddyMood; lod: BuddyLod }) {
  if (mood !== 'waiting' && mood !== 'error' && mood !== 'paused') return null;
  const micro = lod === 'micro';
  const at = micro ? 'translate(45.4 14.4) scale(1.28)' : 'translate(46.6 13.8)';
  if (mood === 'paused') {
    return (
      <g data-sign="paused" transform={at}>
        <path d="M-2.2 -2.4 H2.2 L-2.2 2.4 H2.2" fill="none" stroke="#15171a" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" opacity="0.75" />
        <path d="M-2.2 -2.4 H2.2 L-2.2 2.4 H2.2" fill="none" stroke="var(--text-secondary, #a7aca4)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    );
  }
  const color = mood === 'waiting' ? 'var(--warning, #e8bf7f)' : 'var(--danger, #f39ca7)';
  return (
    <g data-sign={mood} transform={at}>
      {mood === 'waiting'
        ? <path d="M0 -3.4 A3.4 3.4 0 1 1 -0.8 3.3 L-3.4 4.4 L-2.7 2.1 A3.4 3.4 0 0 1 0 -3.4 Z" fill={color} stroke="#15171a" strokeWidth="1.3" strokeLinejoin="round" paintOrder="stroke" />
        : <path d="M0 -3.6 L3.8 2.9 H-3.8 Z" fill={color} stroke="#15171a" strokeWidth="1.3" strokeLinejoin="round" paintOrder="stroke" />}
      {lod === 'large' && (mood === 'waiting'
        ? <path d="M-1.5 0 h0.01 M0 0 h0.01 M1.5 0 h0.01" stroke={INK} strokeWidth="1" strokeLinecap="round" />
        : <path d="M0 -1.3 V0.7 M0 2 v0.01" stroke={INK} strokeWidth="0.95" strokeLinecap="round" />)}
    </g>
  );
}

function FrontDetailLayer({ detail, geo, tone, scarf, scarfGradId, scarfTailGradId, lod }: {
  detail: BuddyDetail;
  geo: BuddyGeometry;
  tone: BuddyTone;
  scarf: BuddyScarfPalette | null;
  scarfGradId: string;
  scarfTailGradId: string;
  lod: BuddyLod;
}) {
  if (detail === 'none' || detail === 'ears') return null;
  const ty = geo.topY;
  const sy = geo.scarfY;
  /** Lleva la vuelta de la bufanda (dibujada a ±11,8) hasta el borde de la silueta. */
  const wx = (x: number) => fmt(32 + (x - 32) * geo.scarfHalf / 11.8);

  // En pequeño la bufanda clara cae sobre una barriga clara: se perfila más para que no se pierda.
  const edge = lod === 'large' ? { opacity: '0.5', width: '0.85' } : { opacity: '0.8', width: '1.3' };

  return (
    <g data-part="detail" className="buddy-detail">
      {detail === 'antenna' && (
        <>
          <path
            d={`M32 ${fmt(ty + 0.6)} Q32.5 ${fmt(ty - 2.2)} 33.7 ${fmt(ty - 4.0)}`}
            fill="none"
            stroke={tone.light}
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <circle
            cx="34.1"
            cy={fmt(ty - 4.8)}
            r="2.0"
            fill={tone.light}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.7"
          />
          <circle cx="33.5" cy={fmt(ty - 5.4)} r="0.62" fill="#ffffff" opacity="0.9" />
        </>
      )}

      {/* `tuft` → Brote limpio y compacto con hojas de contraste armónico */}
      {detail === 'tuft' && (
        <>
          <path
            d={`M32 ${fmt(ty + 0.6)} Q32 ${fmt(ty - 1.8)} 32.1 ${fmt(ty - 3.2)}`}
            fill="none"
            stroke="#2EA86F"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <path
            d={`M32.0 ${fmt(ty - 2.2)} C28.8 ${fmt(ty - 2.4)} 27.4 ${fmt(ty - 4.4)} 28.9 ${fmt(ty - 5.6)} C30.4 ${fmt(ty - 6.5)} 32.3 ${fmt(ty - 4.6)} 32.0 ${fmt(ty - 2.2)} Z`}
            fill="#5FD49A"
            stroke="#0C4530"
            strokeOpacity={outlineOpacity}
            strokeWidth="0.65"
            strokeLinejoin="round"
          />
          <path
            d={`M32.2 ${fmt(ty - 2.4)} C35.4 ${fmt(ty - 2.6)} 36.8 ${fmt(ty - 4.6)} 35.3 ${fmt(ty - 5.8)} C33.8 ${fmt(ty - 6.7)} 31.9 ${fmt(ty - 4.8)} 32.2 ${fmt(ty - 2.4)} Z`}
            fill="#2EA86F"
            stroke="#0C4530"
            strokeOpacity={outlineOpacity}
            strokeWidth="0.65"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* `freckles` → Halo dorado limpio con contraste suave */}
      {detail === 'freckles' && (
        <>
          <ellipse cx="32" cy={fmt(ty - 3.2)} rx="7.2" ry="1.9" fill="none" stroke="#EB9E1C" strokeWidth="2.1" opacity="0.32" />
          <ellipse cx="32" cy={fmt(ty - 3.2)} rx="7.2" ry="1.9" fill="none" stroke="#FFCA47" strokeWidth="1.5" opacity="0.96" />
          <ellipse cx="32" cy={fmt(ty - 3.2)} rx="7.2" ry="1.9" fill="none" stroke="#FFF4CC" strokeWidth="0.55" opacity="0.82" />
        </>
      )}

      {/* `cheeks` → Bufanda limpia (3 formas coherentes, sin sombras negras sucias ni bordes dobles) */}
      {detail === 'cheeks' && scarf && (
        <>
          {/* Punta corta redondeada cayendo sobre el pecho derecho */}
          <path
            d={`M35.6 ${fmt(sy + 2.8)} C35.8 ${fmt(sy + 5.2)} 36.3 ${fmt(sy + 7.4)} 37.0 ${fmt(sy + 8.9)} C37.8 ${fmt(sy + 10.1)} 39.8 ${fmt(sy + 10.2)} 40.8 ${fmt(sy + 8.8)} C41.2 ${fmt(sy + 7.9)} 40.6 ${fmt(sy + 5.4)} 39.2 ${fmt(sy + 2.6)} Z`}
            fill={`url(#${scarfTailGradId})`}
            stroke={scarf.stroke}
            strokeOpacity={edge.opacity}
            strokeWidth={edge.width}
            strokeLinejoin="round"
          />
          <path
            d={`M37.2 ${fmt(sy + 7.2)} Q38.8 ${fmt(sy + 7.8)} 40.1 ${fmt(sy + 6.9)}`}
            fill="none"
            stroke={scarf.accent}
            strokeWidth="0.9"
            strokeLinecap="round"
            opacity="0.85"
          />

          {/* Vuelta suave abrazando el cuello bajo el rostro */}
          <path
            d={`M${wx(21.0)} ${fmt(sy - 0.2)} C${wx(24.8)} ${fmt(sy + 2.0)} ${wx(39.2)} ${fmt(sy + 2.0)} ${wx(43.0)} ${fmt(sy - 0.2)} C${wx(43.8)} ${fmt(sy + 0.4)} ${wx(43.8)} ${fmt(sy + 2.0)} ${wx(42.6)} ${fmt(sy + 2.8)} C${wx(38.6)} ${fmt(sy + 5.2)} ${wx(25.4)} ${fmt(sy + 5.2)} ${wx(21.4)} ${fmt(sy + 2.8)} C${wx(20.2)} ${fmt(sy + 2.0)} ${wx(20.2)} ${fmt(sy + 0.4)} ${wx(21.0)} ${fmt(sy - 0.2)} Z`}
            fill={`url(#${scarfGradId})`}
            stroke={scarf.stroke}
            strokeOpacity={edge.opacity}
            strokeWidth={edge.width}
            strokeLinejoin="round"
          />
          <path
            d={`M${wx(22.8)} ${fmt(sy + 2.4)} C${wx(26.6)} ${fmt(sy + 4.4)} ${wx(37.4)} ${fmt(sy + 4.4)} ${wx(41.2)} ${fmt(sy + 2.4)}`}
            fill="none"
            stroke={scarf.accent}
            strokeWidth="0.82"
            strokeLinecap="round"
            opacity="0.8"
          />
          <path
            d={`M${wx(23.6)} ${fmt(sy + 0.8)} C${wx(27.2)} ${fmt(sy + 2.2)} ${wx(36.8)} ${fmt(sy + 2.2)} ${wx(40.4)} ${fmt(sy + 0.8)}`}
            fill="none"
            stroke={scarf.highlight}
            strokeOpacity={scarf.highlightOpacity}
            strokeWidth="0.72"
            strokeLinecap="round"
          />

          {/* Nudo discreto integrado con el mismo trazo */}
          <path
            d={`M35.5 ${fmt(sy + 2.0)} C36.5 ${fmt(sy + 1.4)} 38.4 ${fmt(sy + 1.3)} 39.3 ${fmt(sy + 1.9)} C40.0 ${fmt(sy + 2.5)} 39.8 ${fmt(sy + 3.8)} 38.7 ${fmt(sy + 4.3)} C37.4 ${fmt(sy + 4.7)} 35.8 ${fmt(sy + 4.4)} 35.2 ${fmt(sy + 3.6)} C34.8 ${fmt(sy + 3.0)} 34.9 ${fmt(sy + 2.4)} 35.5 ${fmt(sy + 2.0)} Z`}
            fill={`url(#${scarfGradId})`}
            stroke={scarf.stroke}
            strokeOpacity={edge.opacity}
            strokeWidth={edge.width}
            strokeLinejoin="round"
          />
        </>
      )}
    </g>
  );
}

/** Postura de cada estado: inclina o asienta el cuerpo entero sobre los pies. */
const POSTURE: Partial<Record<BuddyMood, string>> = {
  working: 'translate(0 0.6)',
  waiting: 'rotate(-3 32 54)',
  walking: 'translate(1.6 0) rotate(7 32 54)',
  paused: 'translate(0 1.2)',
  error: 'translate(0 0.8) rotate(-4 32 54)',
};
/** Zancada: el pie de atrás se levanta y el de delante se adelanta. */
const STRIDE = { left: { x: -2.6, y: -2.2 }, right: { x: 2.8, y: 0 } };
const REST = { x: 0, y: 0 };

/** Lienzo del busto (recorte circular) y del cuerpo entero según el tamaño. */
const BUST: Record<BuddyLod, { box: string; cy: number; r: number }> = {
  large: { box: '8 4 48 48', cy: 28, r: 24 },
  small: { box: '8 4 48 48', cy: 28, r: 24 },
  micro: { box: '9 4.6 46 46', cy: 27.6, r: 23 },
};
const FULL: Record<BuddyLod, string> = { large: '0 0 64 64', small: '4 3 56 56', micro: '5 3.4 55 55' };

interface BuddyProps {
  avatar: Avatar;
  size?: number;
  variant?: BuddyVariant;
  mood?: BuddyMood | 'needs';
  state?: BuddyMood | 'needs';
  /** Breve acento de confirmación tras completar un turno. */
  ack?: boolean;
  still?: boolean;
  className?: string;
}

/** El aspecto se compara por valor: hay vistas que crean el objeto en cada render. El resto son primitivos. */
function sameBuddy({ avatar: a, ...prev }: BuddyProps, { avatar: b, ...next }: BuddyProps): boolean {
  const keys = Object.keys({ ...prev, ...next }) as (keyof typeof prev)[];
  return a.shape === b.shape && a.color === b.color && a.detail === b.detail && keys.every((key) => prev[key] === next[key]);
}

/**
 * Mascota SVG de un bot: personaje de cuerpo entero (`variant="full"`) o busto centrado
 * con recorte circular estricto (`variant="avatar"`).
 * Es decorativa: el estado siempre va escrito en texto al lado. Aun así cada estado se distingue
 * quieto, por postura, mirada y un objeto o señal propios.
 * Solo anima a partir de 32 px y respeta siempre `prefers-reduced-motion` y `data-still`.
 */
export const Buddy = memo(function Buddy({ avatar, size = 40, variant = 'full', mood, state, ack, still, className }: BuddyProps) {
  const pid = 'bd' + useId().replace(/\W/g, '');
  const shapeId: BuddyShape = avatar.shape ?? 'circle';
  const geo = buddyShape(shapeId);
  const tone = buddyTone(avatar.color);
  const detail: BuddyDetail = avatar.detail ?? 'none';
  const scarf = detail === 'cheeks' ? buddyScarfPalette(avatar.color) : null;
  const current = normalizeMood(state ?? mood);
  const isAvatar = variant === 'avatar';
  const lod = buddyLod(size);
  const grounded = !isAvatar && lod === 'large';
  const bust = BUST[lod];

  const bodyGradId = `${pid}-body`;
  const faceGradId = `${pid}-face`;
  const scarfGradId = `${pid}-scarf`;
  const scarfTailGradId = `${pid}-scarf-tail`;
  const shadowGradId = `${pid}-shadow`;
  const clipId = `${pid}-clip`;
  const paint: Paint = { tone, body: `url(#${bodyGradId})`, face: `url(#${faceGradId})` };

  const content = (
    <>
      {grounded && (
        <g data-part="shadow">
          <ellipse cx="32" cy="57.6" rx="14.2" ry="3.0" fill={`url(#${shadowGradId})`} />
        </g>
      )}

      <g data-part="feet">
        {BUDDY_FEET.map((foot) => {
          // En el busto los pies quedan bajo el recorte: no se levantan, para que no asome una esquirla.
          const step = current === 'walking' && !isAvatar ? STRIDE[foot.side] : REST;
          return (
            <g key={foot.side} data-foot={foot.side}>
              <rect x={fmt(foot.x + step.x)} y={fmt(foot.y + step.y)} width={foot.width} height={foot.height} rx={foot.rx} fill={tone.shadow} stroke={tone.deep} strokeOpacity={outlineOpacity} strokeWidth={strokeWidth} />
            </g>
          );
        })}
      </g>

      {current === 'walking' && <PropLayer mood={current} paint={paint} />}
      <g data-posture={current} transform={POSTURE[current]}>
        <BackDetailLayer detail={detail} shape={shapeId} geo={geo} paint={paint} />
        <BodyAndHeadLayers shape={shapeId} detail={detail} geo={geo} paint={paint} mood={current} />
        <EyesLayer mood={current} ack={ack} cy={geo.faceCy} spread={geo.eyeSpread} lod={lod} />
        <FrontDetailLayer detail={detail} geo={geo} tone={tone} scarf={scarf} scarfGradId={scarfGradId} scarfTailGradId={scarfTailGradId} lod={lod} />
        {current !== 'walking' && <PropLayer mood={current} paint={paint} />}
      </g>
      <SignLayer mood={current} lod={lod} />
    </>
  );

  return (
    <svg
      className={className ? `buddy ${className}` : 'buddy'}
      width={size}
      height={size}
      viewBox={isAvatar ? bust.box : FULL[lod]}
      aria-hidden="true"
      data-variant={variant}
      data-shape={shapeId}
      data-mood={current}
      data-state={current}
      data-ack={ack || undefined}
      data-still={still || size < 32 || undefined}
    >
      <defs>
        <radialGradient id={bodyGradId} cx="34%" cy="24%" r="78%">
          <stop offset="0%" stopColor={tone.light} />
          <stop offset={BUDDY_SHADING.gradMidStop} stopColor={tone.base} />
          <stop offset="100%" stopColor={tone.shadow} />
        </radialGradient>
        <linearGradient id={faceGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FCF7F0" />
          <stop offset="72%" stopColor="#F5ECDC" />
          <stop offset="100%" stopColor="#ECE1CE" />
        </linearGradient>
        {scarf && (
          <>
            <linearGradient id={scarfGradId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor={scarf.top} />
              <stop offset="100%" stopColor={scarf.bottom} />
            </linearGradient>
            <linearGradient id={scarfTailGradId} x1="0%" y1="0%" x2="20%" y2="100%">
              <stop offset="0%" stopColor={scarf.tailTop} />
              <stop offset="100%" stopColor={scarf.tailBottom} />
            </linearGradient>
          </>
        )}
        {grounded && (
          <radialGradient id={shadowGradId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#000000" stopOpacity="0.34" />
            <stop offset="65%" stopColor="#000000" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
        )}
        {isAvatar && (
          <clipPath id={clipId}>
            <circle cx="32" cy={bust.cy} r={bust.r} />
          </clipPath>
        )}
      </defs>

      {isAvatar ? <g clipPath={`url(#${clipId})`}>{content}</g> : content}
    </svg>
  );
}, sameBuddy);
