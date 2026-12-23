import { memo, useId } from 'react';
import { buddyLod, buddyShape, buddyTone, type Avatar, type BuddyDetail, type BuddyLod } from '../../lib/bots/buddy';
import { Arms, BehindLayer, FeetLayer, HeadLayer, TorsoLayer } from './buddyBody';
import { BackDetail, DetailDefs, FrontDetail, NeckDetail, PropLayer, SignLayer } from './buddyDetails';
import { EyesLayer } from './buddyFace';
import { fmt, type Paint } from './buddyPaint';

export type BuddyMood = 'idle' | 'working' | 'waiting' | 'paused' | 'error' | 'walking';
export type BuddyVariant = 'full' | 'avatar';

function normalizeMood(value?: BuddyMood | 'needs'): BuddyMood {
  if (value === 'needs') return 'waiting';
  return value ?? 'idle';
}

/** Postura de cada estado: inclina o asienta el cuerpo entero sobre los pies. */
const POSTURE: Partial<Record<BuddyMood, string>> = {
  working: 'translate(0 0.6)',
  waiting: 'rotate(-3 32 54)',
  walking: 'translate(1.4 0) rotate(6 32 54)',
  paused: 'translate(0 1)',
  error: 'translate(0 0.8) rotate(-4 32 54)',
};

/** En el busto se gira sobre la cabeza, para que orejas y gorro no salgan del recorte. */
const BUST_POSTURE: Partial<Record<BuddyMood, string>> = {
  working: 'translate(0 0.6)',
  waiting: 'rotate(-3 32 28)',
  walking: 'translate(0.6 0) rotate(5 32 28)',
  paused: 'translate(0 1)',
  error: 'translate(0 0.8) rotate(-4 32 28)',
};

/**
 * Lienzo del busto (recorte circular) y del cuerpo entero según el tamaño. El centro queda por encima de la cara
 * para que quepan orejas, antena, brote y halo: el punto más alejado de cualquier combinación está a 24,1 (medido),
 * así que siempre queda aire hasta el borde y solo se recorta el torso.
 */
const BUST_CY = 25.2;
const bustBox = (r: number) => ({ box: `${32 - r} ${fmt(BUST_CY - r)} ${2 * r} ${2 * r}`, r });
const BUST: Record<BuddyLod, { box: string; r: number }> = { large: bustBox(27), small: bustBox(27), micro: bustBox(26) };
const FULL: Record<BuddyLod, string> = { large: '0 0 64 64', small: '3 1.4 58 58', micro: '4 2.4 56.6 56.6' };

/** Pintura de una instancia: tono y `url(#…)` de sus degradados. */
export function buddyPaint(avatar: Avatar, lod: BuddyLod, pid: string): Paint {
  const url = (name: string) => `url(#${pid}-${name})`;
  return { tone: buddyTone(avatar.color), lod, body: url('body'), edge: url('edge'), shade: url('shade'), face: url('face'), metal: url('metal'), extra: url('extra') };
}

/** Degradados de una instancia. `metal` y `grounded` solo se definen si se usan. */
export function BuddyDefs({ pid, paint, detail, color, metal, grounded }: { pid: string; paint: Paint; detail: BuddyDetail; color: Avatar['color']; metal: boolean; grounded: boolean }) {
  const { tone, lod } = paint;
  return (
    <>
      <radialGradient id={`${pid}-body`} cx="34%" cy="22%" r="84%">
        <stop offset="0%" stopColor={tone.light} />
        <stop offset="52%" stopColor={tone.base} />
        <stop offset="100%" stopColor={tone.shadow} />
      </radialGradient>
      <linearGradient id={`${pid}-edge`} x1="30%" y1="0%" x2="62%" y2="100%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.62" />
        <stop offset="38%" stopColor={tone.light} stopOpacity="0.3" />
        <stop offset="70%" stopColor={tone.deep} stopOpacity="0.45" />
        <stop offset="100%" stopColor={tone.deep} stopOpacity="0.8" />
      </linearGradient>
      <linearGradient id={`${pid}-face`} x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor="#EAD8C6" />
        <stop offset="24%" stopColor="#FDF8F1" />
        <stop offset="74%" stopColor="#F8EFE2" />
        <stop offset="100%" stopColor="#EADBC8" />
      </linearGradient>
      {lod !== 'micro' && (
        <linearGradient id={`${pid}-shade`} x1="42%" y1="0%" x2="56%" y2="100%">
          <stop offset="58%" stopColor={tone.deep} stopOpacity="0" />
          <stop offset="100%" stopColor={tone.deep} stopOpacity="0.46" />
        </linearGradient>
      )}
      {metal && (
        <linearGradient id={`${pid}-metal`} x1="0%" y1="0%" x2="30%" y2="100%">
          <stop offset="0%" stopColor="#7C8898" />
          <stop offset="100%" stopColor="#333A45" />
        </linearGradient>
      )}
      <DetailDefs detail={detail} paint={paint} color={color} id={pid} />
      {grounded && (
        <radialGradient id={`${pid}-shadow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#000000" stopOpacity="0.42" />
          <stop offset="60%" stopColor="#000000" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0" />
        </radialGradient>
      )}
    </>
  );
}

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
 *
 * Capas, de atrás adelante: sombra, pies, accesorio trasero, orejas y cola, torso, bufanda, brazos,
 * cabeza, cara, accesorio delantero, objeto del estado y señal.
 */
export const Buddy = memo(function Buddy({ avatar, size = 40, variant = 'full', mood, state, ack, still, className }: BuddyProps) {
  const pid = 'bd' + useId().replace(/\W/g, '');
  const shape = avatar.shape ?? 'circle';
  const detail = avatar.detail ?? 'none';
  const geo = buddyShape(shape);
  const current = normalizeMood(state ?? mood);
  const isAvatar = variant === 'avatar';
  const lod = buddyLod(size);
  const grounded = !isAvatar && lod === 'large';
  const bust = BUST[lod];
  const url = (name: string) => `url(#${pid}-${name})`;
  const paint = buddyPaint(avatar, lod, pid);
  const part = { shape, detail, geo, paint, mood: current, bust: isAvatar };
  const accessory = { detail, geo, paint, color: avatar.color, id: pid };

  const content = (
    <>
      {grounded && <ellipse data-part="shadow" cx="32" cy="58.4" rx={geo.feet ? 14.6 : 10.5} ry={geo.feet ? 2.7 : 1.9} fill={url('shadow')} />}
      <FeetLayer shape={shape} geo={geo} paint={paint} stride={current === 'walking' && !isAvatar} />
      {current === 'walking' && <PropLayer mood={current} paint={paint} geo={geo} />}
      <g data-part="rig">
        <g data-posture={current} transform={(isAvatar ? BUST_POSTURE : POSTURE)[current]}>
          <BackDetail {...accessory} />
          <BehindLayer {...part} />
          <TorsoLayer {...part} />
          <NeckDetail {...accessory} />
          <Arms {...part} />
          {current === 'waiting' && <PropLayer mood={current} paint={paint} geo={geo} />}
          <HeadLayer {...part} />
          <EyesLayer mood={current} ack={ack} geo={geo} lod={lod} />
          <FrontDetail {...accessory} />
          {current === 'working' && <PropLayer mood={current} paint={paint} geo={geo} />}
        </g>
      </g>
      <SignLayer mood={current} lod={lod} bust={isAvatar} />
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
      data-shape={shape}
      data-mood={current}
      data-state={current}
      data-ack={ack || undefined}
      data-still={still || size < 32 || undefined}
    >
      <defs>
        <BuddyDefs pid={pid} paint={paint} detail={detail} color={avatar.color} metal={detail === 'antenna' || current === 'working'} grounded={grounded} />
        {isAvatar && <clipPath id={`${pid}-clip`}><circle cx="32" cy={BUST_CY} r={bust.r} /></clipPath>}
      </defs>

      {isAvatar ? <g clipPath={url('clip')}>{content}</g> : content}
    </svg>
  );
}, sameBuddy);
