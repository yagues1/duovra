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

function normalizeMood(value?: BuddyMood | 'needs'): BuddyMood {
  if (value === 'needs') return 'waiting';
  return value ?? 'idle';
}

function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}

/**
 * Orejitas detrás de la cabeza/silueta para que nazcan de forma orgánica sin cortar la frente
 * ni crear dobles contornos sobre Capucha, Trébol, Mochi, Espíritu o Duende.
 */
function BackDetailLayer({
  detail,
  shape,
  geo,
  tone,
  bodyGradId,
}: {
  detail: BuddyDetail;
  shape: BuddyShape;
  geo: BuddyGeometry;
  tone: BuddyTone;
  bodyGradId: string;
}) {
  if (detail !== 'ears') return null;
  // En Osito (`capsule`) y Gatito (`arch`) las orejas ya nacen integradas en su propia cabeza (evita 4 orejas).
  if (shape === 'capsule' || shape === 'arch') return null;
  const lx = fmt(32 - geo.earOffsetX);
  const rx = fmt(32 + geo.earOffsetX);
  const ey = fmt(geo.earY);
  const { outlineOpacity, strokeWidth } = BUDDY_SHADING;
  return (
    <g data-part="detail" className="buddy-detail buddy-detail-back">
      <circle cx={lx} cy={ey} r="4.2" fill={`url(#${bodyGradId})`} stroke={tone.deep} strokeOpacity={outlineOpacity} strokeWidth={strokeWidth} />
      <circle cx={fmt(32 - geo.earOffsetX + 0.3)} cy={fmt(geo.earY + 0.2)} r="2.0" fill={tone.shadow} opacity="0.34" />
      <circle cx={rx} cy={ey} r="4.2" fill={`url(#${bodyGradId})`} stroke={tone.deep} strokeOpacity={outlineOpacity} strokeWidth={strokeWidth} />
      <circle cx={fmt(32 + geo.earOffsetX - 0.3)} cy={fmt(geo.earY + 0.2)} r="2.0" fill={tone.shadow} opacity="0.34" />
    </g>
  );
}

function BodyAndHeadLayers({
  shape,
  detail,
  geo,
  tone,
  bodyGradId,
  faceGradId,
}: {
  shape: BuddyShape;
  detail: BuddyDetail;
  geo: BuddyGeometry;
  tone: BuddyTone;
  bodyGradId: string;
  faceGradId: string;
}) {
  const bodyFill = `url(#${bodyGradId})`;
  const faceFill = `url(#${faceGradId})`;
  const { rimOpacity, faceRimOpacity, outlineOpacity, strokeWidth } = BUDDY_SHADING;
  const hasScarf = detail === 'cheeks';

  if (shape === 'circle') {
    // 1. Capucha — capucha redondeada, cuerpo suave y barriga crema.
    // Si lleva bufanda (`cheeks`), omitimos el pliegue de poncho para que no choquen en el cuello.
    return (
      <>
        <g data-part="body">
          <path
            d="M19.2 37.2 C15.2 39.4 14.8 44.6 17.4 46.0 C19.2 47.0 20.8 44.8 21.2 42.0 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M44.8 37.2 C48.8 39.4 49.2 44.6 46.6 46.0 C44.8 47.0 43.2 44.8 42.8 42.0 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <ellipse cx="32" cy="45.2" rx="7.8" ry="6.0" fill={faceFill} opacity="0.92" />
          {!hasScarf && (
            <path
              d="M17.8 35.2 C21.2 39.2 42.8 39.2 46.2 35.2 C46.8 38.0 43.8 40.4 32 40.6 C20.2 40.4 17.2 38.0 17.8 35.2 Z"
              fill={bodyFill}
              stroke={tone.deep}
              strokeOpacity={outlineOpacity}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
            />
          )}
        </g>
        <g data-part="head">
          <path
            d={geo.head}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <ellipse
            cx="32"
            cy="27.3"
            rx="10.9"
            ry="9.0"
            fill={faceFill}
            stroke={tone.shadow}
            strokeOpacity={faceRimOpacity}
            strokeWidth="0.7"
          />
        </g>
      </>
    );
  }

  if (shape === 'capsule') {
    // 2. Osito — figura rechoncha de vinilo con orejas redondas integradas y barriga crema.
    const earR = detail === 'ears' ? 4.9 : 4.2;
    return (
      <>
        <g data-part="head">
          <circle cx="21.0" cy="16.8" r={earR} fill={bodyFill} stroke={tone.deep} strokeOpacity={outlineOpacity} strokeWidth={strokeWidth} />
          <circle cx="21.2" cy="17.0" r={earR * 0.46} fill={tone.shadow} opacity="0.32" />
          <circle cx="43.0" cy="16.8" r={earR} fill={bodyFill} stroke={tone.deep} strokeOpacity={outlineOpacity} strokeWidth={strokeWidth} />
          <circle cx="42.8" cy="17.0" r={earR * 0.46} fill={tone.shadow} opacity="0.32" />
        </g>
        <g data-part="body">
          <path
            d="M18.6 35.6 C14.8 38.6 14.7 44.6 17.4 46.0 C19.2 47.0 21.0 44.6 21.2 41.8 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M45.4 35.6 C49.2 38.6 49.3 44.6 46.6 46.0 C44.8 47.0 43.0 44.6 42.8 41.8 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <ellipse cx="32" cy="44.2" rx="8.4" ry="6.4" fill={faceFill} opacity="0.92" />
        </g>
        <g data-part="head">
          <rect
            x="21.2"
            y="19.4"
            width="21.6"
            height="16.6"
            rx="8.3"
            fill={faceFill}
            stroke={tone.shadow}
            strokeOpacity={faceRimOpacity}
            strokeWidth="0.7"
          />
        </g>
      </>
    );
  }

  if (shape === 'arch') {
    // 3. Gatito — capucha con orejas triangulares suaves detrás de la silueta y patitas recogidas.
    // Si lleva el detalle `ears`, realzamos sus propias orejas (más altas y expresivas) en lugar de duplicarlas.
    const tallEars = detail === 'ears';
    const leftEar = tallEars
      ? 'M18.2 23.2 C17.4 17.4 18.6 11.4 21.0 10.6 C23.0 9.9 25.8 12.6 28.0 16.0 C24.2 17.0 20.4 19.6 18.2 23.2 Z'
      : geo.head;
    const rightEar = tallEars
      ? 'M45.8 23.2 C46.6 17.4 45.4 11.4 43.0 10.6 C41.0 9.9 38.2 12.6 36.0 16.0 C39.8 17.0 43.6 19.6 45.8 23.2 Z'
      : 'M45.4 23.0 C45.8 18.6 45.0 14.0 43.0 13.0 C41.4 12.2 39.0 13.8 36.4 16.2 C40.0 17.2 43.4 19.6 45.4 23.0 Z';
    const leftInner = tallEars
      ? 'M20.2 19.8 C19.9 16.4 20.6 13.4 21.9 13.0 C23.1 12.7 24.6 14.4 25.6 16.4 Z'
      : 'M20.6 19.8 C20.4 17.4 21.0 15.2 22.0 14.8 C23.0 14.6 24.4 15.6 25.4 17.0 Z';
    const rightInner = tallEars
      ? 'M43.8 19.8 C44.1 16.4 43.4 13.4 42.1 13.0 C40.9 12.7 39.4 14.4 38.4 16.4 Z'
      : 'M43.4 19.8 C43.6 17.4 43.0 15.2 42.0 14.8 C41.0 14.6 39.6 15.6 38.6 17.0 Z';
    return (
      <>
        <g data-part="head">
          <path
            d={leftEar}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path d={leftInner} fill={tone.shadow} opacity="0.32" />
          <path
            d={rightEar}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path d={rightInner} fill={tone.shadow} opacity="0.32" />
        </g>
        <g data-part="body">
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <ellipse cx="24.2" cy="43.2" rx="3.2" ry="2.3" fill={tone.light} stroke={tone.deep} strokeOpacity="0.32" strokeWidth="0.7" />
          <ellipse cx="39.8" cy="43.2" rx="3.2" ry="2.3" fill={tone.light} stroke={tone.deep} strokeOpacity="0.32" strokeWidth="0.7" />
        </g>
        <g data-part="head">
          <ellipse
            cx="32"
            cy="28.4"
            rx="11.1"
            ry="8.7"
            fill={faceFill}
            stroke={tone.shadow}
            strokeOpacity={faceRimOpacity}
            strokeWidth="0.7"
          />
        </g>
      </>
    );
  }

  if (shape === 'pebble') {
    // 4. Mochi — silueta pera blanda con copete limpio (se omite el copete si lleva brote o antena).
    const hideCrest = detail === 'tuft' || detail === 'antenna';
    return (
      <>
        <g data-part="body">
          <path
            d="M18.2 37.0 C14.6 39.2 14.9 44.2 17.5 45.4 C19.4 46.2 20.6 43.8 20.8 41.2 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M45.8 37.0 C49.4 39.2 49.1 44.2 46.5 45.4 C44.6 46.2 43.4 43.8 43.2 41.2 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          {!hideCrest && (
            <path
              d={geo.head}
              fill={bodyFill}
              stroke={tone.deep}
              strokeOpacity={outlineOpacity}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
            />
          )}
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </g>
        <g data-part="head">
          <ellipse
            cx="32"
            cy="28.8"
            rx="11.0"
            ry="8.4"
            fill={faceFill}
            stroke={tone.shadow}
            strokeOpacity={faceRimOpacity}
            strokeWidth="0.7"
          />
        </g>
      </>
    );
  }

  if (shape === 'egg') {
    // 5. Búho — compañero ovalado con alitas recogidas y plumas en la barriga.
    // Si lleva `ears`, los penachos laterales dejan sitio limpio a las orejitas redondas.
    return (
      <>
        {detail !== 'ears' && (
          <g data-part="head">
            <path
              d="M19.8 20.0 C19.0 16.8 19.8 13.8 21.8 13.8 C23.2 13.8 24.8 14.8 26.2 16.2 C23.6 17.0 21.4 18.4 19.8 20.0 Z"
              fill={bodyFill}
              stroke={tone.deep}
              strokeOpacity={outlineOpacity}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
            />
            <path
              d="M44.2 20.0 C45.0 16.8 44.2 13.8 42.2 13.8 C40.8 13.8 39.2 14.8 37.8 16.2 C40.4 17.0 42.6 18.4 44.2 20.0 Z"
              fill={bodyFill}
              stroke={tone.deep}
              strokeOpacity={outlineOpacity}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
            />
          </g>
        )}
        <g data-part="body">
          <path
            d="M18.2 33.8 C15.2 37.4 15.6 44.6 18.4 46.2 C20.2 47.0 21.2 43.8 21.0 39.8 Z"
            fill={tone.shadow}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M45.8 33.8 C48.8 37.4 48.4 44.6 45.6 46.2 C43.8 47.0 42.8 43.8 43.0 39.8 Z"
            fill={tone.shadow}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <ellipse cx="32" cy="43.8" rx="8.8" ry="6.6" fill={faceFill} opacity="0.92" />
          <path
            d="M27.4 42.6 Q29.0 44.2 30.6 42.6 M33.4 42.6 Q35.0 44.2 36.6 42.6 M30.4 45.8 Q32 47.4 33.6 45.8"
            fill="none"
            stroke={tone.shadow}
            strokeWidth="1.05"
            strokeLinecap="round"
            opacity="0.42"
          />
        </g>
        <g data-part="head">
          <path
            d={geo.head}
            fill={faceFill}
            stroke={tone.shadow}
            strokeOpacity={faceRimOpacity}
            strokeWidth="0.7"
            strokeLinejoin="round"
          />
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
            d="M18.6 36.8 C15.0 39.2 15.0 44.2 17.5 45.5 C19.2 46.4 20.8 44.2 21.0 41.6 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M45.4 36.8 C49.0 39.2 49.0 44.2 46.5 45.5 C44.8 46.4 43.2 44.2 43.0 41.6 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
        </g>
        <g data-part="head">
          <path
            d={geo.head}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <ellipse
            cx="32"
            cy="27.8"
            rx="10.5"
            ry="8.4"
            fill={faceFill}
            stroke={tone.shadow}
            strokeOpacity={faceRimOpacity}
            strokeWidth="0.7"
          />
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
            d="M19.2 37.8 C15.6 40.2 15.8 45.0 18.0 46.2 C19.8 47.0 21.2 44.8 21.4 42.4 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M44.8 37.8 C48.4 40.2 48.2 45.0 46.0 46.2 C44.2 47.0 42.8 44.8 42.6 42.4 Z"
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.body}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <ellipse cx="32" cy="45.2" rx="7.6" ry="5.8" fill={faceFill} opacity="0.9" />
        </g>
        <g data-part="head">
          <path
            d={geo.head}
            fill={bodyFill}
            stroke={tone.deep}
            strokeOpacity={outlineOpacity}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d={geo.rim}
            fill="none"
            stroke={tone.rim}
            strokeOpacity={rimOpacity}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <ellipse
            cx="32"
            cy="31.2"
            rx="10.4"
            ry="7.8"
            fill={faceFill}
            stroke={tone.shadow}
            strokeOpacity={faceRimOpacity}
            strokeWidth="0.7"
          />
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
          strokeWidth={strokeWidth}
          strokeLinejoin="round"
        />
        <path
          d={geo.rim}
          fill="none"
          stroke={tone.rim}
          strokeOpacity={rimOpacity}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </g>
      <g data-part="head">
        <ellipse
          cx="32"
          cy="27.0"
          rx="10.8"
          ry="8.7"
          fill={faceFill}
          stroke={tone.shadow}
          strokeOpacity={faceRimOpacity}
          strokeWidth="0.7"
        />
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

function FrontDetailLayer({
  detail,
  geo,
  tone,
  scarf,
  scarfGradId,
  scarfTailGradId,
}: {
  detail: BuddyDetail;
  geo: BuddyGeometry;
  tone: BuddyTone;
  scarf: BuddyScarfPalette | null;
  scarfGradId: string;
  scarfTailGradId: string;
}) {
  if (detail === 'none' || detail === 'ears') return null;
  const ty = geo.topY;
  const sy = geo.scarfY;
  const { outlineOpacity } = BUDDY_SHADING;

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
            strokeOpacity={scarf.strokeOpacity}
            strokeWidth="0.72"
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
            d={`M21.0 ${fmt(sy - 0.2)} C24.8 ${fmt(sy + 2.0)} 39.2 ${fmt(sy + 2.0)} 43.0 ${fmt(sy - 0.2)} C43.8 ${fmt(sy + 0.4)} 43.8 ${fmt(sy + 2.0)} 42.6 ${fmt(sy + 2.8)} C38.6 ${fmt(sy + 5.2)} 25.4 ${fmt(sy + 5.2)} 21.4 ${fmt(sy + 2.8)} C20.2 ${fmt(sy + 2.0)} 20.2 ${fmt(sy + 0.4)} 21.0 ${fmt(sy - 0.2)} Z`}
            fill={`url(#${scarfGradId})`}
            stroke={scarf.stroke}
            strokeOpacity={scarf.strokeOpacity}
            strokeWidth="0.75"
            strokeLinejoin="round"
          />
          <path
            d={`M22.8 ${fmt(sy + 2.4)} C26.6 ${fmt(sy + 4.4)} 37.4 ${fmt(sy + 4.4)} 41.2 ${fmt(sy + 2.4)}`}
            fill="none"
            stroke={scarf.accent}
            strokeWidth="0.82"
            strokeLinecap="round"
            opacity="0.8"
          />
          <path
            d={`M23.6 ${fmt(sy + 0.8)} C27.2 ${fmt(sy + 2.2)} 36.8 ${fmt(sy + 2.2)} 40.4 ${fmt(sy + 0.8)}`}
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
            strokeOpacity={scarf.strokeOpacity}
            strokeWidth="0.72"
            strokeLinejoin="round"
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
  const shadowGradId = `${pid}-shadow`;
  const clipId = `${pid}-clip`;

  const content = (
    <>
      {!isAvatar && (
        <g data-part="shadow">
          <ellipse cx="32" cy="57.6" rx="14.2" ry="3.0" fill={`url(#${shadowGradId})`} />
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
              strokeWidth={BUDDY_SHADING.strokeWidth}
            />
          </g>
        ))}
      </g>

      <BackDetailLayer
        detail={detail}
        shape={shapeId}
        geo={geo}
        tone={tone}
        bodyGradId={bodyGradId}
      />

      <BodyAndHeadLayers
        shape={shapeId}
        detail={detail}
        geo={geo}
        tone={tone}
        bodyGradId={bodyGradId}
        faceGradId={faceGradId}
      />

      <EyesLayer mood={current} ack={ack} cy={geo.faceCy} spread={geo.eyeSpread} />
      <FrontDetailLayer
        detail={detail}
        geo={geo}
        tone={tone}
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
        {!isAvatar && (
          <radialGradient id={shadowGradId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#000000" stopOpacity="0.34" />
            <stop offset="65%" stopColor="#000000" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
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
