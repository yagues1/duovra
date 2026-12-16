import { useId } from 'react';
import { buddyShape, buddyTone, type Avatar, type BuddyDetail, type BuddyGeometry, type BuddyTone } from '../../lib/bots/buddy';

export type BuddyMood = 'idle' | 'working' | 'waiting' | 'paused' | 'error';
export type BuddyVariant = 'full' | 'avatar';

const INK = '#13151B';

function normalizeMood(value?: BuddyMood | 'needs'): BuddyMood {
  if (value === 'needs') return 'waiting';
  return value ?? 'idle';
}

function DetailLayer({
  detail,
  shape,
  tone,
}: {
  detail: BuddyDetail;
  shape: BuddyGeometry;
  tone: BuddyTone;
}) {
  const { top, eyeSpread, ear, earY, cheekY } = shape;
  return (
    <g data-part="detail" className="buddy-detail">
      {detail === 'ears' && [-ear, ear].map((dx) => (
        <g key={dx}>
          <circle cx={32 + dx} cy={earY} r="4.8" fill={tone.base} />
          <circle cx={32 + dx * 0.96} cy={earY + 0.35} r="2.2" fill={tone.foot} opacity=".45" />
        </g>
      ))}
      {detail === 'antenna' && (
        <>
          <path
            d={`M32 ${top + 1.4}V${top - 4.8}`}
            stroke={tone.shade}
            strokeWidth="2.1"
            strokeLinecap="round"
            fill="none"
          />
          <g className="buddy-bulb">
            <circle cx="32" cy={top - 6.2} r="2.7" fill={tone.top} />
            <circle cx="32" cy={top - 6.2} r="2.7" fill="none" stroke={tone.rim} strokeOpacity=".35" strokeWidth=".75" />
          </g>
        </>
      )}
      {detail === 'tuft' && (
        <g>
          <path
            d={`M31.6 ${top + 1.4}C30.4 ${top - 2.6} 27.6 ${top - 3.8} 26.4 ${top - 2.2}C27.5 ${top - 0.6} 29.6 ${top + 0.4} 31.4 ${top + 1.6}Z`}
            fill={tone.shade}
          />
          <path
            d={`M31.4 ${top + 1.5}C31.2 ${top - 3.4} 33.4 ${top - 6.4} 35.8 ${top - 5.4}C36.1 ${top - 2.6} 34.4 ${top - 0.1} 32.6 ${top + 1.6}Z`}
            fill={tone.top}
          />
        </g>
      )}
      {detail === 'freckles' && [
        { dx: -(eyeSpread + 2.6), dy: -0.4 },
        { dx: -(eyeSpread + 4.3), dy: 0.7 },
        { dx: -(eyeSpread + 1.8), dy: 1.4 },
        { dx: eyeSpread + 2.6, dy: -0.4 },
        { dx: eyeSpread + 4.3, dy: 0.7 },
        { dx: eyeSpread + 1.8, dy: 1.4 },
      ].map(({ dx, dy }, i) => (
        <circle key={i} cx={32 + dx} cy={cheekY + dy} r="0.8" fill={INK} opacity=".34" />
      ))}
      {detail === 'cheeks' && [-(eyeSpread + 2.6), eyeSpread + 2.6].map((dx) => (
        <ellipse key={dx} cx={32 + dx} cy={cheekY + 0.2} rx="2.5" ry="1.35" fill={tone.foot} opacity=".34" />
      ))}
    </g>
  );
}

function EyesLayer({
  mood,
  eyes,
  spread,
}: {
  mood: BuddyMood;
  eyes: number;
  spread: number;
}) {
  const left = 32 - spread;
  const right = 32 + spread;

  if (mood === 'paused') {
    return (
      <g data-part="eyes" className="buddy-eyes buddy-eyes-closed">
        <path
          d={`M${left - 2.3} ${eyes + 0.3}Q${left} ${eyes + 2.4} ${left + 2.3} ${eyes + 0.3}M${right - 2.3} ${eyes + 0.3}Q${right} ${eyes + 2.4} ${right + 2.3} ${eyes + 0.3}`}
          stroke={INK}
          strokeWidth="1.9"
          strokeLinecap="round"
          fill="none"
          opacity=".85"
        />
      </g>
    );
  }

  if (mood === 'error') {
    return (
      <g data-part="eyes" className="buddy-eyes buddy-eyes-error">
        <path
          d={`M${left - 1.9} ${eyes - 1.7}L${left + 1.9} ${eyes + 1.7}M${left + 1.9} ${eyes - 1.7}L${left - 1.9} ${eyes + 1.7}M${right - 1.9} ${eyes - 1.7}L${right + 1.9} ${eyes + 1.7}M${right + 1.9} ${eyes - 1.7}L${right - 1.9} ${eyes + 1.7}`}
          stroke={INK}
          strokeWidth="1.8"
          strokeLinecap="round"
          fill="none"
          opacity=".9"
        />
      </g>
    );
  }

  if (mood === 'working') {
    // Ojos mínimos ligeramente concentrados mirando al frente-derecha.
    return (
      <g data-part="eyes" className="buddy-eyes">
        <rect x={left - 1.6} y={eyes - 2.1} width="3.8" height="4.2" rx="1.9" fill={INK} />
        <rect x={right - 1.4} y={eyes - 2.1} width="3.8" height="4.2" rx="1.9" fill={INK} />
      </g>
    );
  }

  if (mood === 'waiting') {
    // Mirada atenta limpia y ligeramente alzada.
    return (
      <g data-part="eyes" className="buddy-eyes">
        <circle cx={left} cy={eyes - 0.7} r="2.25" fill={INK} />
        <circle cx={right} cy={eyes - 0.7} r="2.25" fill={INK} />
      </g>
    );
  }

  return (
    <g data-part="eyes" className="buddy-eyes">
      <circle cx={left} cy={eyes} r="2.15" fill={INK} />
      <circle cx={right} cy={eyes} r="2.15" fill={INK} />
    </g>
  );
}

/**
 * Mascota minimalista mate de un bot: personaje de cuerpo entero (`variant="full"`)
 * o busto centrado listo para recorte circular (`variant="avatar"`).
 * Es decorativa: el estado siempre va escrito en texto al lado.
 * Solo anima a partir de 32 px y respeta siempre `prefers-reduced-motion`.
 */
export function Buddy({
  avatar,
  size = 40,
  variant = 'full',
  mood,
  state,
  still,
  className,
}: {
  avatar: Avatar;
  size?: number;
  variant?: BuddyVariant;
  mood?: BuddyMood | 'needs';
  state?: BuddyMood | 'needs';
  still?: boolean;
  className?: string;
}) {
  const uid = 'bd' + useId().replace(/\W/g, '');
  const shape = buddyShape(avatar.shape);
  const tone = buddyTone(avatar.color);
  const detail = avatar.detail ?? 'none';
  const current = normalizeMood(state ?? mood);
  // Encuadre de busto centrado que deja aire superior para antena/mechón y recorta limpio en círculo.
  const viewBox = variant === 'avatar' ? '7 3 50 50' : '0 0 64 64';
  const behindHead = detail === 'ears';
  const cls = className ? `buddy ${className}` : 'buddy';

  const matteGradId = `${uid}m`;
  const bodyGradId = `${uid}b`;
  const shadowGradId = `${uid}s`;

  return (
    <svg
      className={cls}
      width={size}
      height={size}
      viewBox={viewBox}
      aria-hidden="true"
      data-variant={variant}
      data-mood={current}
      data-state={current}
      data-still={still || size < 32 || undefined}
    >
      <defs>
        <linearGradient id={matteGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone.top} />
          <stop offset="58%" stopColor={tone.base} />
          <stop offset="100%" stopColor={tone.shade} />
        </linearGradient>
        <linearGradient id={bodyGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone.base} />
          <stop offset="100%" stopColor={tone.shade} />
        </linearGradient>
        <radialGradient id={shadowGradId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#040508" stopOpacity=".42" />
          <stop offset="70%" stopColor="#040508" stopOpacity=".16" />
          <stop offset="100%" stopColor="#040508" stopOpacity="0" />
        </radialGradient>
      </defs>

      {variant === 'full' && (
        <g data-part="shadow" className="buddy-shadow">
          <ellipse cx="32" cy="58.6" rx={shape.shadowRx} ry="2.7" fill={`url(#${shadowGradId})`} />
        </g>
      )}

      <g className="buddy-rig">
        <g data-part="feet" className="buddy-feet">
          {shape.feet.map((d, i) => (
            <path key={i} data-foot={i === 0 ? 'left' : 'right'} d={d} fill={tone.foot} />
          ))}
        </g>

        <g data-part="body" className="buddy-torso">
          <path d={shape.body} fill={`url(#${bodyGradId})`} />
          {shape.seamY != null && (
            <line
              x1="20.4"
              y1={shape.seamY + 0.6}
              x2="43.6"
              y2={shape.seamY + 0.6}
              stroke={tone.foot}
              strokeOpacity=".28"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          )}
        </g>

        <g className="buddy-upper">
          {behindHead && <DetailLayer detail={detail} shape={shape} tone={tone} />}
          <g data-part="head" className="buddy-head">
            <path d={shape.head} fill={`url(#${matteGradId})`} />
          </g>
          <EyesLayer mood={current} eyes={shape.eyes} spread={shape.eyeSpread} />
          {!behindHead && <DetailLayer detail={detail} shape={shape} tone={tone} />}
        </g>
      </g>
    </svg>
  );
}
