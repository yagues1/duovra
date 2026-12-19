import { useId } from 'react';
import {
  BUDDY_FEET,
  BUDDY_SHADING,
  buddyScarfPalette,
  buddyShape,
  buddyTone,
  type Avatar,
  type BuddyDetail,
  type BuddyGeometry,
  type BuddyScarfPalette,
  type BuddyShape,
  type BuddyTone,
} from '../../lib/bots/buddy';

export type BuddyMood = 'idle' | 'working' | 'waiting' | 'paused' | 'error' | 'walking';
export type BuddyVariant = 'full' | 'avatar';

const INK = '#15171e';

/** Anclaje vertical del cuello por silueta para que la bufanda abrace bajo el rostro sin tapar la barbilla. */
const SCARF_Y: Record<BuddyShape, number> = {
  circle: 36.2,
  capsule: 35.0,
  arch: 35.6,
  pebble: 35.6,
  egg: 34.4,
  clover: 35.4,
  triangle: 37.4,
  wave: 34.8,
};

function normalizeMood(value?: BuddyMood | 'needs'): BuddyMood {
  if (value === 'needs') return 'waiting';
  return value ?? 'idle';
}

function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}

function BodyAndHeadLayers({
  shape,
  geo,
  tone,
  bodyGradId,
  faceGradId,
}: {
  shape: BuddyShape;
  geo: BuddyGeometry;
  tone: BuddyTone;
  bodyGradId: string;
  faceGradId: string;
}) {
  const bodyFill = `url(#${bodyGradId})`;
  const faceFill = `url(#${faceGradId})`;
  const { rimOpacity, aoOpacity, outlineOpacity } = BUDDY_SHADING;

  if (shape === 'circle') {
    // 1. Capucha — capucha redondeada, cuello poncho y barriga crema.
    return (
      <>
        <g data-part="body">
          <path
            d="M18.4 36.8 C14.5 39.2 14.3 44.6 17.0 46.2 C19.0 47.4 20.6 45.0 21.0 42.2 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d="M45.6 36.8 C49.5 39.2 49.7 44.6 47.0 46.2 C45.0 47.4 43.4 45.0 43.0 42.2 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <ellipse cx="32" cy="45.2" rx="8.0" ry="6.2" fill={faceFill} opacity="0.92" />
          <ellipse cx="32" cy="39.4" rx="12.2" ry="2.2" fill={tone.shadow} opacity={aoOpacity} />
          <path
            d="M16.2 33.8 C19.6 39.4 44.4 39.4 47.8 33.8 C49.0 37.8 45.4 41.4 32 41.6 C18.6 41.4 15.0 37.8 16.2 33.8 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
        </g>
        <g data-part="head">
          <path
            d={geo.head}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <ellipse cx="32" cy="27.5" rx="11.5" ry="9.5" fill={tone.shadow} opacity={aoOpacity} />
          <ellipse cx="32" cy="27.3" rx="10.9" ry="9.0" fill={faceFill} />
        </g>
      </>
    );
  }

  if (shape === 'capsule') {
    // 2. Osito — figura rechoncha de vinilo con orejas redondas y barriga crema.
    return (
      <>
        <g data-part="body">
          <path
            d="M18.6 35.4 C14.6 38.6 14.5 44.6 17.2 46.2 C19.2 47.3 21.0 44.8 21.2 41.8 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d="M45.4 35.4 C49.4 38.6 49.5 44.6 46.8 46.2 C44.8 47.3 43.0 44.8 42.8 41.8 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <ellipse cx="32" cy="44.2" rx="8.6" ry="6.6" fill={faceFill} opacity="0.92" />
        </g>
        <g data-part="head">
          <circle cx="21.2" cy="17.0" r="4.3" fill={bodyFill} stroke={tone.deep} strokeOpacity={outlineOpacity} strokeWidth="0.8" />
          <circle cx="21.4" cy="17.2" r="2.0" fill={tone.shadow} opacity="0.34" />
          <circle cx="42.8" cy="17.0" r="4.3" fill={bodyFill} stroke={tone.deep} strokeOpacity={outlineOpacity} strokeWidth="0.8" />
          <circle cx="42.6" cy="17.2" r="2.0" fill={tone.shadow} opacity="0.34" />
          <rect x="20.6" y="19.0" width="22.8" height="17.6" rx="8.8" fill={tone.shadow} opacity={aoOpacity} />
          <rect x="21.2" y="19.5" width="21.6" height="16.6" rx="8.3" fill={faceFill} />
        </g>
      </>
    );
  }

  if (shape === 'arch') {
    // 3. Gatito — capucha con orejas triangulares suaves y patitas recogidas.
    return (
      <>
        <g data-part="body">
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <ellipse cx="24.2" cy="42.2" rx="3.4" ry="2.5" fill={tone.light} stroke={tone.deep} strokeOpacity="0.45" strokeWidth="0.65" />
          <ellipse cx="39.8" cy="42.2" rx="3.4" ry="2.5" fill={tone.light} stroke={tone.deep} strokeOpacity="0.45" strokeWidth="0.65" />
        </g>
        <g data-part="head">
          <path
            d={geo.head}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
            strokeLinejoin="round"
          />
          <path d="M20.6 19.8 C20.4 17.4 21.0 15.2 22.0 14.8 C23.0 14.6 24.4 15.6 25.4 17.0 Z" fill={tone.shadow} opacity="0.34" />
          <path
            d="M45.4 23.0 C45.8 18.6 45.0 14.0 43.0 13.0 C41.4 12.2 39.0 13.8 36.4 16.2 C40.0 17.2 43.4 19.6 45.4 23.0 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
            strokeLinejoin="round"
          />
          <path d="M43.4 19.8 C43.6 17.4 43.0 15.2 42.0 14.8 C41.0 14.6 39.6 15.6 38.6 17.0 Z" fill={tone.shadow} opacity="0.34" />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <ellipse cx="32" cy="28.6" rx="11.6" ry="9.1" fill={tone.shadow} opacity={aoOpacity} />
          <ellipse cx="32" cy="28.4" rx="11.1" ry="8.7" fill={faceFill} />
        </g>
      </>
    );
  }

  if (shape === 'pebble') {
    // 4. Mochi — silueta pera blanda con copete limpio en la corona.
    return (
      <>
        <g data-part="body">
          <path
            d="M18.0 37.0 C14.5 39.2 14.8 44.2 17.5 45.4 C19.4 46.2 20.6 43.8 20.8 41.2 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d="M46.0 37.0 C49.5 39.2 49.2 44.2 46.5 45.4 C44.6 46.2 43.4 43.8 43.2 41.2 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </g>
        <g data-part="head">
          <path
            d={geo.head}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.7"
            strokeLinejoin="round"
          />
          <ellipse cx="32" cy="29.0" rx="11.5" ry="8.8" fill={tone.shadow} opacity={aoOpacity} />
          <ellipse cx="32" cy="28.8" rx="11.0" ry="8.4" fill={faceFill} />
        </g>
      </>
    );
  }

  if (shape === 'egg') {
    // 5. Búho — compañero ovalado con alitas recogidas y plumas en la barriga.
    return (
      <>
        <g data-part="body">
          <path
            d="M18.2 33.8 C15.2 37.4 15.6 44.6 18.4 46.2 C20.2 47.0 21.2 43.8 21.0 39.8 Z"
            fill={tone.shadow}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d="M45.8 33.8 C48.8 37.4 48.4 44.6 45.6 46.2 C43.8 47.0 42.8 43.8 43.0 39.8 Z"
            fill={tone.shadow}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <ellipse cx="32" cy="43.8" rx="9.0" ry="6.8" fill={faceFill} opacity="0.92" />
          <path
            d="M27.4 42.6 Q29.0 44.2 30.6 42.6 M33.4 42.6 Q35.0 44.2 36.6 42.6 M30.4 45.8 Q32 47.4 33.6 45.8"
            fill="none"
            stroke={tone.shadow}
            strokeWidth="1.1"
            strokeLinecap="round"
            opacity="0.45"
          />
        </g>
        <g data-part="head">
          <path
            d="M19.6 20.0 C18.8 16.8 19.6 13.8 21.6 13.8 C23.0 13.8 24.6 14.8 26.2 16.2 C23.6 17.0 21.2 18.4 19.6 20.0 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.75"
            strokeLinejoin="round"
          />
          <path
            d="M44.4 20.0 C45.2 16.8 44.4 13.8 42.4 13.8 C41.0 13.8 39.4 14.8 37.8 16.2 C40.4 17.0 42.8 18.4 44.4 20.0 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.75"
            strokeLinejoin="round"
          />
          <path
            d="M20.5 27.0 C20.5 21.3 25.4 18.9 32 20.6 C38.6 18.9 43.5 21.3 43.5 27.0 C43.5 32.9 38.6 35.8 32 35.8 C25.4 35.8 20.5 32.9 20.5 27.0 Z"
            fill={tone.shadow}
            opacity={aoOpacity}
          />
          <path d={geo.head} fill={faceFill} />
        </g>
      </>
    );
  }

  if (shape === 'clover') {
    // 6. Trébol — capucha esponjosa de tres lóbulos armoniosos.
    return (
      <>
        <g data-part="body">
          <path
            d="M18.4 36.6 C14.8 39.2 14.8 44.2 17.4 45.6 C19.2 46.5 20.8 44.2 21.0 41.6 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d="M45.6 36.6 C49.2 39.2 49.2 44.2 46.6 45.6 C44.8 46.5 43.2 44.2 43.0 41.6 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <ellipse cx="32" cy="36.2" rx="11.2" ry="2.0" fill={tone.shadow} opacity={aoOpacity} />
        </g>
        <g data-part="head">
          <path
            d={geo.head}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <ellipse cx="32" cy="28.0" rx="11.0" ry="8.8" fill={tone.shadow} opacity={aoOpacity} />
          <ellipse cx="32" cy="27.8" rx="10.5" ry="8.4" fill={faceFill} />
        </g>
      </>
    );
  }

  if (shape === 'triangle') {
    // 7. Duende — gorro redondeado con punta suave curvada.
    return (
      <>
        <g data-part="body">
          <path
            d="M19.0 37.8 C15.4 40.2 15.6 45.0 18.0 46.2 C19.8 47.0 21.2 44.8 21.4 42.4 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d="M45.0 37.8 C48.6 40.2 48.4 45.0 46.0 46.2 C44.2 47.0 42.8 44.8 42.6 42.4 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.8"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <ellipse cx="32" cy="45.2" rx="7.6" ry="5.8" fill={faceFill} opacity="0.9" />
        </g>
        <g data-part="head">
          <path
            d={geo.head}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth="0.85"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <ellipse cx="32" cy="31.4" rx="10.9" ry="8.1" fill={tone.shadow} opacity={aoOpacity} />
          <ellipse cx="32" cy="31.2" rx="10.4" ry="7.8" fill={faceFill} />
        </g>
      </>
    );
  }

  // 8. Espíritu (`wave`) — capa fluida con bajo festoneado suave y patitas visibles.
  return (
    <>
      <g data-part="body">
        <path
          d={geo.body}
          fill={bodyFill}
          stroke={tone.deep}
          strokeOpacity={outlineOpacity}
          strokeWidth="0.85"
        />
        <path
          d={geo.rim}
          fill="none"
          stroke={tone.rim}
          strokeOpacity={rimOpacity}
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </g>
      <g data-part="head">
        <ellipse cx="32" cy="27.2" rx="11.3" ry="9.1" fill={tone.shadow} opacity={aoOpacity} />
        <ellipse cx="32" cy="27.0" rx="10.8" ry="8.7" fill={faceFill} />
      </g>
    </>
  );
}

function EyesLayer({
  mood,
  ack,
  cy,
  spread,
}: {
  mood: BuddyMood;
  ack?: boolean;
  cy: number;
  spread: number;
}) {
  const cx = 32;
  const lx = fmt(cx - spread);
  const rx = fmt(cx + spread);
  const y = fmt(cy);
  const mouthY = fmt(cy + 2.4);

  if (mood === 'paused') {
    return (
      <g data-part="eyes" className="buddy-eyes buddy-eyes-closed">
        <path
          d={`M${fmt(cx - spread - 1.8)} ${fmt(cy - 0.1)} Q${lx} ${fmt(cy + 1.8)} ${fmt(cx - spread + 1.8)} ${fmt(cy - 0.1)}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d={`M${fmt(cx + spread - 1.8)} ${fmt(cy - 0.1)} Q${rx} ${fmt(cy + 1.8)} ${fmt(cx + spread + 1.8)} ${fmt(cy - 0.1)}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d={`M${fmt(cx - 1.4)} ${fmt(cy + 2.5)} Q${cx} ${fmt(cy + 3.4)} ${fmt(cx + 1.4)} ${fmt(cy + 2.5)}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </g>
    );
  }

  if (mood === 'error') {
    return (
      <g data-part="eyes" className="buddy-eyes buddy-eyes-error">
        <ellipse cx={lx} cy={fmt(cy + 0.2)} rx="1.8" ry="1.95" fill={INK} />
        <circle cx={fmt(cx - spread - 0.5, 2)} cy={fmt(cy - 0.4, 2)} r="0.6" fill="#ffffff" opacity="0.9" />
        <ellipse cx={rx} cy={fmt(cy + 0.2)} rx="1.8" ry="1.95" fill={INK} />
        <circle cx={fmt(cx + spread - 0.5, 2)} cy={fmt(cy - 0.4, 2)} r="0.6" fill="#ffffff" opacity="0.9" />
        <path
          d={`M${fmt(cx - spread - 1.5)} ${fmt(cy - 2.4)} L${fmt(cx - spread + 1.6)} ${fmt(cy - 3.3)}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d={`M${fmt(cx + spread + 1.5)} ${fmt(cy - 2.4)} L${fmt(cx + spread - 1.6)} ${fmt(cy - 3.3)}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d={`M${fmt(cx - 1.8)} ${fmt(cy + 3.4)} Q${cx} ${fmt(cy + 2.1)} ${fmt(cx + 1.8)} ${fmt(cy + 3.4)}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </g>
    );
  }

  if (ack && mood === 'idle') {
    return (
      <g data-part="eyes" className="buddy-eyes buddy-eyes-ack">
        <path
          d={`M${fmt(cx - spread - 1.9)} ${fmt(cy + 0.6)} Q${lx} ${fmt(cy - 1.7)} ${fmt(cx - spread + 1.9)} ${fmt(cy + 0.6)}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.55"
          strokeLinecap="round"
        />
        <path
          d={`M${fmt(cx + spread - 1.9)} ${fmt(cy + 0.6)} Q${rx} ${fmt(cy - 1.7)} ${fmt(cx + spread + 1.9)} ${fmt(cy + 0.6)}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.55"
          strokeLinecap="round"
        />
        <path
          d={`M${fmt(cx - 1.9)} ${mouthY} Q${cx} ${fmt(cy + 4.1)} ${fmt(cx + 1.9)} ${mouthY}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </g>
    );
  }

  if (mood === 'working') {
    return (
      <g data-part="eyes" className="buddy-eyes buddy-eyes-working">
        <ellipse cx={lx} cy={y} rx="1.85" ry="2.05" fill={INK} />
        <circle cx={fmt(cx - spread - 0.55, 2)} cy={fmt(cy - 0.65, 2)} r="0.62" fill="#ffffff" opacity="0.92" />
        <ellipse cx={rx} cy={y} rx="1.85" ry="2.05" fill={INK} />
        <circle cx={fmt(cx + spread - 0.55, 2)} cy={fmt(cy - 0.65, 2)} r="0.62" fill="#ffffff" opacity="0.92" />
        <path
          d={`M${fmt(cx - 1.5)} ${fmt(cy + 2.7)} L${fmt(cx + 1.5)} ${fmt(cy + 2.7)}`}
          fill="none"
          stroke={INK}
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </g>
    );
  }

  if (mood === 'waiting') {
    return (
      <g data-part="eyes" className="buddy-eyes buddy-eyes-waiting">
        <ellipse cx={lx} cy={fmt(cy - 0.2)} rx="2.0" ry="2.25" fill={INK} />
        <circle cx={fmt(cx - spread - 0.55, 2)} cy={fmt(cy - 0.9, 2)} r="0.7" fill="#ffffff" opacity="0.95" />
        <ellipse cx={rx} cy={fmt(cy - 0.2)} rx="2.0" ry="2.25" fill={INK} />
        <circle cx={fmt(cx + spread - 0.55, 2)} cy={fmt(cy - 0.9, 2)} r="0.7" fill="#ffffff" opacity="0.95" />
        <circle cx={cx} cy={fmt(cy + 2.9)} r="1.05" fill={INK} />
      </g>
    );
  }

  // `idle` y `walking` — ojos ovalados limpios con punto de luz y sonrisa mínima.
  return (
    <g data-part="eyes" className="buddy-eyes buddy-eyes-idle">
      <ellipse cx={lx} cy={y} rx="1.9" ry="2.1" fill={INK} />
      <circle cx={fmt(cx - spread - 0.55, 2)} cy={fmt(cy - 0.65, 2)} r="0.65" fill="#ffffff" opacity="0.92" />
      <ellipse cx={rx} cy={y} rx="1.9" ry="2.1" fill={INK} />
      <circle cx={fmt(cx + spread - 0.55, 2)} cy={fmt(cy - 0.65, 2)} r="0.65" fill="#ffffff" opacity="0.92" />
      <path
        d={`M${fmt(cx - 1.9)} ${mouthY} Q${cx} ${fmt(cy + 4.0)} ${fmt(cx + 1.9)} ${mouthY}`}
        fill="none"
        stroke={INK}
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </g>
  );
}

function DetailLayer({
  detail,
  shape,
  topY,
  tone,
  bodyGradId,
  scarf,
  scarfGradId,
  scarfTailGradId,
}: {
  detail: BuddyDetail;
  shape: BuddyShape;
  topY: number;
  tone: BuddyTone;
  bodyGradId: string;
  scarf: BuddyScarfPalette | null;
  scarfGradId: string;
  scarfTailGradId: string;
}) {
  const ty = topY;
  const sy = SCARF_Y[shape];

  return (
    <g data-part="detail" className="buddy-detail">
      {detail === 'antenna' && (
        <>
          <path
            d={`M32 ${ty + 1.0} Q32.5 ${ty - 2.0} 33.6 ${ty - 3.9}`}
            fill="none"
            stroke={tone.light}
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <circle cx="34.0" cy={ty - 4.6} r="1.95" fill={tone.light} stroke={tone.deep} strokeOpacity={BUDDY_SHADING.outlineOpacity} strokeWidth="0.6" />
          <circle cx="33.4" cy={ty - 5.2} r="0.6" fill="#ffffff" opacity="0.88" />
        </>
      )}

      {detail === 'ears' && (
        <>
          <circle cx="20.8" cy={fmt(ty + 4.8)} r="3.8" fill={`url(#${bodyGradId})`} stroke={tone.deep} strokeOpacity={BUDDY_SHADING.outlineOpacity} strokeWidth="0.75" />
          <circle cx="21.0" cy={fmt(ty + 5.0)} r="1.8" fill={tone.shadow} opacity="0.34" />
          <circle cx="43.2" cy={fmt(ty + 4.8)} r="3.8" fill={`url(#${bodyGradId})`} stroke={tone.deep} strokeOpacity={BUDDY_SHADING.outlineOpacity} strokeWidth="0.75" />
          <circle cx="43.0" cy={fmt(ty + 5.0)} r="1.8" fill={tone.shadow} opacity="0.34" />
        </>
      )}

      {/* `tuft` → Brote redondeado y compacto (siempre dentro del círculo avatar) */}
      {detail === 'tuft' && (
        <>
          <path
            d={`M32 ${ty + 1.2} Q32 ${ty - 1.6} 32.2 ${ty - 3.2}`}
            fill="none"
            stroke="#2EA86F"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <path
            d={`M32.0 ${ty - 2.2} C29.0 ${ty - 2.4} 27.6 ${ty - 4.4} 29.0 ${ty - 5.5} C30.4 ${ty - 6.4} 32.3 ${ty - 4.6} 32.0 ${ty - 2.2} Z`}
            fill="#5FD49A"
            stroke="#0C4530"
            strokeOpacity={BUDDY_SHADING.outlineOpacity}
            strokeWidth="0.45"
            strokeLinejoin="round"
          />
          <path
            d={`M32.2 ${ty - 2.4} C35.2 ${ty - 2.6} 36.6 ${ty - 4.6} 35.2 ${ty - 5.7} C33.8 ${ty - 6.6} 31.9 ${ty - 4.8} 32.2 ${ty - 2.4} Z`}
            fill="#2EA86F"
            stroke="#0C4530"
            strokeOpacity={BUDDY_SHADING.outlineOpacity}
            strokeWidth="0.45"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* `freckles` → Halo */}
      {detail === 'freckles' && (
        <>
          <ellipse cx="32" cy={fmt(ty - 3.0)} rx="7.4" ry="2.0" fill="none" stroke="#FFCA47" strokeWidth="1.6" opacity="0.95" />
          <ellipse cx="32" cy={fmt(ty - 3.0)} rx="7.4" ry="2.0" fill="none" stroke="#FFF2C2" strokeWidth="0.6" opacity="0.75" />
        </>
      )}

      {/* `cheeks` → Bufanda (scarf) */}
      {detail === 'cheeks' && scarf && (
        <>
          {/* Sombra proyectada muy sutil bajo la vuelta y la punta */}
          <path
            d={`M21.4 ${fmt(sy + 3.2)} C25.4 ${fmt(sy + 6.1)} 38.6 ${fmt(sy + 6.1)} 42.6 ${fmt(sy + 3.2)} C41.9 ${fmt(sy + 4.7)} 37.8 ${fmt(sy + 6.7)} 32 ${fmt(sy + 6.7)} C26.2 ${fmt(sy + 6.7)} 22.1 ${fmt(sy + 4.7)} 21.4 ${fmt(sy + 3.2)} Z`}
            fill={INK}
            opacity="0.16"
          />
          <path
            d={`M36.1 ${fmt(sy + 4.1)} C36.3 ${fmt(sy + 6.4)} 36.8 ${fmt(sy + 8.4)} 37.5 ${fmt(sy + 9.9)} C38.2 ${fmt(sy + 11.1)} 40.3 ${fmt(sy + 11.1)} 41.3 ${fmt(sy + 9.8)} C41.7 ${fmt(sy + 9.0)} 41.2 ${fmt(sy + 6.7)} 39.8 ${fmt(sy + 3.8)} Z`}
            fill={INK}
            opacity="0.14"
          />

          {/* Punta única corta y redondeada, ligeramente inclinada sobre el pecho */}
          <path
            d={`M35.8 ${fmt(sy + 3.5)} C36.0 ${fmt(sy + 5.8)} 36.5 ${fmt(sy + 7.9)} 37.2 ${fmt(sy + 9.4)} C37.9 ${fmt(sy + 10.6)} 40.0 ${fmt(sy + 10.7)} 41.0 ${fmt(sy + 9.3)} C41.4 ${fmt(sy + 8.5)} 40.9 ${fmt(sy + 6.2)} 39.4 ${fmt(sy + 3.2)} Z`}
            fill={`url(#${scarfTailGradId})`}
            stroke={scarf.stroke}
            strokeOpacity={scarf.strokeOpacity}
            strokeWidth="0.64"
            strokeLinejoin="round"
          />
          {/* Franja sutil de acento en la punta */}
          <path
            d={`M37.4 ${fmt(sy + 7.7)} Q39.0 ${fmt(sy + 8.3)} 40.3 ${fmt(sy + 7.4)}`}
            fill="none"
            stroke={scarf.accent}
            strokeWidth="0.82"
            strokeLinecap="round"
            opacity="0.84"
          />

          {/* Vuelta suave en curva «U» poco profunda abrazando el cuello */}
          <path
            d={`M21.0 ${fmt(sy)} C24.6 ${fmt(sy + 2.2)} 39.4 ${fmt(sy + 2.2)} 43.0 ${fmt(sy)} C43.8 ${fmt(sy + 0.5)} 43.9 ${fmt(sy + 2.1)} 42.7 ${fmt(sy + 2.9)} C38.8 ${fmt(sy + 5.5)} 25.2 ${fmt(sy + 5.5)} 21.3 ${fmt(sy + 2.9)} C20.1 ${fmt(sy + 2.1)} 20.2 ${fmt(sy + 0.5)} 21.0 ${fmt(sy)} Z`}
            fill={`url(#${scarfGradId})`}
            stroke={scarf.stroke}
            strokeOpacity={scarf.strokeOpacity}
            strokeWidth="0.66"
            strokeLinejoin="round"
          />
          {/* Ribete sutil junto al borde inferior de la vuelta */}
          <path
            d={`M22.4 ${fmt(sy + 2.6)} C26.2 ${fmt(sy + 4.8)} 37.8 ${fmt(sy + 4.8)} 41.6 ${fmt(sy + 2.6)}`}
            fill="none"
            stroke={scarf.accent}
            strokeWidth="0.74"
            strokeLinecap="round"
            opacity="0.78"
          />
          {/* Brillo superior muy ligero */}
          <path
            d={`M23.2 ${fmt(sy + 0.9)} C27.0 ${fmt(sy + 2.4)} 37.0 ${fmt(sy + 2.4)} 40.8 ${fmt(sy + 0.9)}`}
            fill="none"
            stroke={scarf.highlight}
            strokeOpacity={scarf.highlightOpacity}
            strokeWidth="0.78"
            strokeLinecap="round"
          />

          {/* Pequeño pliegue/nudo discreto en el lado derecho del cuello */}
          <path
            d={`M34.9 ${fmt(sy + 3.8)} C35.6 ${fmt(sy + 4.9)} 37.8 ${fmt(sy + 5.2)} 39.3 ${fmt(sy + 4.5)} C38.4 ${fmt(sy + 5.5)} 35.7 ${fmt(sy + 5.5)} 34.9 ${fmt(sy + 3.8)} Z`}
            fill={INK}
            opacity="0.16"
          />
          <path
            d={`M35.5 ${fmt(sy + 2.4)} C36.5 ${fmt(sy + 1.8)} 38.4 ${fmt(sy + 1.6)} 39.4 ${fmt(sy + 2.2)} C40.1 ${fmt(sy + 2.8)} 39.9 ${fmt(sy + 4.1)} 38.8 ${fmt(sy + 4.6)} C37.5 ${fmt(sy + 5.0)} 35.9 ${fmt(sy + 4.8)} 35.2 ${fmt(sy + 4.0)} C34.8 ${fmt(sy + 3.4)} 34.9 ${fmt(sy + 2.8)} 35.5 ${fmt(sy + 2.4)} Z`}
            fill={`url(#${scarfGradId})`}
            stroke={scarf.stroke}
            strokeOpacity={scarf.strokeOpacity}
            strokeWidth="0.64"
            strokeLinejoin="round"
          />
          <path
            d={`M36.1 ${fmt(sy + 2.4)} Q37.5 ${fmt(sy + 2.0)} 38.8 ${fmt(sy + 2.4)}`}
            fill="none"
            stroke={scarf.highlight}
            strokeOpacity={scarf.highlightOpacity}
            strokeWidth="0.68"
            strokeLinecap="round"
          />
        </>
      )}
    </g>
  );
}

/**
 * Mascota SVG de un bot: personaje de cuerpo entero (`variant="full"`) o busto centrado
 * con recorte circular estricto (`variant="avatar"`).
 * Es decorativa: el estado siempre va escrito en texto al lado.
 * Solo anima a partir de 32 px y respeta siempre `prefers-reduced-motion` y `data-still`.
 */
export function Buddy({
  avatar,
  size = 40,
  variant = 'full',
  mood,
  state,
  ack,
  still,
  className,
}: {
  avatar: Avatar;
  size?: number;
  variant?: BuddyVariant;
  mood?: BuddyMood | 'needs';
  state?: BuddyMood | 'needs';
  /** Breve acento de confirmación tras completar un turno. */
  ack?: boolean;
  still?: boolean;
  className?: string;
}) {
  const pid = 'bd' + useId().replace(/\W/g, '');
  const shapeId: BuddyShape = avatar.shape ?? 'circle';
  const geo = buddyShape(shapeId);
  const tone = buddyTone(avatar.color);
  const detail: BuddyDetail = avatar.detail ?? 'none';
  const scarf = detail === 'cheeks' ? buddyScarfPalette(avatar.color) : null;
  const current = normalizeMood(state ?? mood);
  const isAvatar = variant === 'avatar';
  const viewBox = isAvatar ? '8 4 48 48' : '0 0 64 64';
  const cls = className ? `buddy ${className}` : 'buddy';

  const bodyGradId = `${pid}-body`;
  const faceGradId = `${pid}-face`;
  const scarfGradId = `${pid}-scarf`;
  const scarfTailGradId = `${pid}-scarf-tail`;
  const blurFilterId = `${pid}-blur`;
  const clipId = `${pid}-clip`;

  const content = (
    <>
      {!isAvatar && (
        <g data-part="shadow">
          <ellipse cx="32" cy="57.6" rx="13.8" ry="2.8" fill="#000000" opacity="0.32" filter={`url(#${blurFilterId})`} />
        </g>
      )}

      <g data-part="feet">
        {BUDDY_FEET.map((foot) => (
          <g key={foot.side} data-foot={foot.side}>
            <rect
              x={foot.x}
              y={foot.y}
              width={foot.width}
              height={foot.height}
              rx={foot.rx}
              fill={tone.shadow}
              stroke={tone.deep}
              strokeOpacity={BUDDY_SHADING.outlineOpacity}
              strokeWidth="0.75"
            />
            <ellipse cx={foot.aoCx} cy={foot.aoCy} rx="2.5" ry="0.9" fill={tone.shadow} opacity={BUDDY_SHADING.aoOpacity} />
          </g>
        ))}
      </g>

      <BodyAndHeadLayers
        shape={shapeId}
        geo={geo}
        tone={tone}
        bodyGradId={bodyGradId}
        faceGradId={faceGradId}
      />

      <EyesLayer mood={current} ack={ack} cy={geo.faceCy} spread={geo.eyeSpread} />
      <DetailLayer
        detail={detail}
        shape={shapeId}
        topY={geo.topY}
        tone={tone}
        bodyGradId={bodyGradId}
        scarf={scarf}
        scarfGradId={scarfGradId}
        scarfTailGradId={scarfTailGradId}
      />
    </>
  );

  return (
    <svg
      className={cls}
      width={size}
      height={size}
      viewBox={viewBox}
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
          <stop offset="0%" stopColor="#FCF6EE" />
          <stop offset="72%" stopColor="#F5ECDC" />
          <stop offset="100%" stopColor="#ECE0CC" />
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
        {!isAvatar && (
          <filter id={blurFilterId} x="-25%" y="-40%" width="150%" height="180%">
            <feGaussianBlur stdDeviation="1.4" />
          </filter>
        )}
        {isAvatar && (
          <clipPath id={clipId}>
            <circle cx="32" cy="28" r="24" />
          </clipPath>
        )}
      </defs>

      {isAvatar ? <g clipPath={`url(#${clipId})`}>{content}</g> : content}
    </svg>
  );
}
