/** Accesorios y objetos de estado de `<Buddy>`. Cada uno se apoya en el anclaje de su silueta. */
import { buddyScarfPalette, type BuddyAnchor, type BuddyColor, type BuddyDetail, type BuddyGeometry, type BuddyLod } from '../../lib/bots/buddy';
import type { BuddyMood } from './Buddy';
import { INK, fmt, type Paint } from './buddyPaint';

const place = ({ x, y, rot = 0, k = 1 }: BuddyAnchor) => `translate(${fmt(x)} ${fmt(y)}) rotate(${rot}) scale(${k})`;
const HALO = { rx: 8.8, ry: 2.7 };

/** Degradados que solo necesita el accesorio elegido. */
export function DetailDefs({ detail, color, paint, id }: { detail: BuddyDetail; color: BuddyColor; paint: Paint; id: string }) {
  if (detail === 'antenna') {
    return (
      <radialGradient id={`${id}-extra`} cx="36%" cy="30%" r="76%">
        <stop offset="0%" stopColor="#ffffff" /><stop offset="38%" stopColor={paint.tone.light} /><stop offset="100%" stopColor={paint.tone.base} />
      </radialGradient>
    );
  }
  if (detail === 'tuft') {
    return (
      <linearGradient id={`${id}-extra`} x1="0%" y1="0%" x2="40%" y2="100%">
        <stop offset="0%" stopColor="#A6F0B4" /><stop offset="100%" stopColor="#35A869" />
      </linearGradient>
    );
  }
  if (detail === 'freckles') {
    return (
      <linearGradient id={`${id}-extra`} x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#FFE9A8" /><stop offset="45%" stopColor="#FFCA47" /><stop offset="100%" stopColor="#E79A1F" />
      </linearGradient>
    );
  }
  if (detail === 'cheeks') {
    const wool = buddyScarfPalette(color);
    return (
      <linearGradient id={`${id}-scarf`} x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor={wool.top} /><stop offset="100%" stopColor={wool.bottom} />
      </linearGradient>
    );
  }
  return null;
}

/** Vuelta de la bufanda alrededor del cuello, de semiancho `h`. */
export const scarfWrap = (h: number) => `M${fmt(-h)} -2.2 C${fmt(-h - 1.9)} 0 ${fmt(-h - 1.5)} 3 ${fmt(-h + 1.6)} 4 C${fmt(-h * 0.45)} 6.5 ${fmt(h * 0.45)} 6.5 ${fmt(h - 1.6)} 4 C${fmt(h + 1.5)} 3 ${fmt(h + 1.9)} 0 ${fmt(h)} -2.2 C${fmt(h * 0.5)} 1 ${fmt(-h * 0.5)} 1 ${fmt(-h)} -2.2 Z`;

/** Bufanda: punta que asoma detrás, vuelta que abraza el cuello, nudo y punta delantera. `turn` corre el nudo hacia donde mira. */
function Scarf({ geo, color, id, lod, back, turn }: { geo: BuddyGeometry; color: BuddyColor; id: string; lod: BuddyLod; back?: boolean; turn?: { by: number; piece: 'end' | 'wrap' } }) {
  const wool = buddyScarfPalette(color);
  const { y, half: h } = geo.scarf;
  const cloth = { fill: `url(#${id}-scarf)`, stroke: wool.fold, strokeOpacity: 0.7, strokeWidth: 0.8, strokeLinejoin: 'round' as const };
  const fine = lod !== 'micro';
  const at = `translate(32 ${fmt(y)})`;
  if (back) {
    return (
      <g data-part="detail" data-layer="back" transform={at}>
        <path d={`M${fmt(-h + 3)} 0 C${fmt(-h - 2)} 1.4 ${fmt(-h - 5)} 4.6 ${fmt(-h - 5.8)} 9 L${fmt(-h - 1)} 10.4 C${fmt(-h)} 7 ${fmt(-h + 2)} 5 ${fmt(-h + 5)} 4 Z`} {...cloth} />
        {fine && <path d={`M${fmt(-h - 5.1)} 6.4 L${fmt(-h - 0.3)} 7.8`} stroke={wool.stripe} strokeWidth="1.2" strokeOpacity="0.85" />}
      </g>
    );
  }
  const end = (
    <>
      <path d="M2.4 4 C1.8 7.6 2 10.8 2.6 13.8 L8.4 13 C8.2 9.8 7.8 7 6.8 4 Z" {...cloth} />
      {fine && (
        <>
          <path d="M2.3 9.4 L8 8.8 M2.5 11.7 L8.2 11" stroke={wool.stripe} strokeWidth="1.15" strokeOpacity="0.9" />
          <path d="M3.4 13.9 V15.2 M5.5 13.6 V14.9 M7.6 13.3 V14.6" stroke={wool.top} strokeWidth="1" strokeLinecap="round" />
        </>
      )}
    </>
  );
  const wrap = (
    <>
      <path d={scarfWrap(h)} {...cloth} />
      {fine && (
        <>
          <path d={`M${fmt(-h + 1)} 0.4 C${fmt(-h * 0.4)} 3 ${fmt(h * 0.4)} 3 ${fmt(h - 1)} 0.4`} fill="none" stroke={wool.light} strokeWidth="0.9" strokeOpacity="0.75" strokeLinecap="round" />
          <path d={`M${fmt(-h + 1.4)} 2.4 C${fmt(-h * 0.5)} 4.7 ${fmt(-h * 0.1)} 5 1 4.9`} fill="none" stroke={wool.fold} strokeWidth="0.8" strokeOpacity="0.45" strokeLinecap="round" />
        </>
      )}
    </>
  );
  const knot = (
    <>
      <path d="M1.6 2.4 C2.8 1.2 6.4 1 7.6 2.2 C8.6 3.4 8.4 5.4 7.2 6.2 C5.6 7 3 6.9 1.8 5.9 C0.8 5 0.8 3.2 1.6 2.4 Z" {...cloth} />
      {fine && <path d="M2.8 3 C3.8 2.4 5.2 2.3 6.2 2.6" fill="none" stroke={wool.light} strokeWidth="0.8" strokeOpacity="0.8" strokeLinecap="round" />}
    </>
  );
  if (turn) {
    // En tres cuartos va en dos capas, con los brazos entre medias: la punta cuelga por detrás de ellos y la vuelta les pisa el hombro.
    const shift = `translate(${fmt(32 + turn.by)} ${fmt(y)})`;
    return turn.piece === 'end' ? <g data-part="detail" transform={shift}>{end}</g> : <><g data-part="detail" transform={at}>{wrap}</g><g data-part="detail" transform={shift}>{knot}</g></>;
  }
  return (
    <g data-part="detail" data-layer="front" transform={at}>
      {/* Sombra que proyecta sobre el cuerpo. */}
      {fine && <path d={`M${fmt(-h + 1.4)} 3.4 C${fmt(-h * 0.4)} 8 ${fmt(h * 0.4)} 8 ${fmt(h - 1.4)} 3.4 Z M3.4 5 C3 9 3.2 12 3.8 14.8 L9.8 14 C9.6 10.6 9 8 8 5 Z`} fill="#0b0a14" opacity="0.22" />}
      {end}
      {wrap}
      {knot}
    </g>
  );
}

interface DetailProps { detail: BuddyDetail; geo: BuddyGeometry; paint: Paint; color: BuddyColor; id: string }

/** Lo que queda detrás del personaje: medio aro del halo y la punta trasera de la bufanda. */
export function BackDetail({ detail, geo, paint, color, id }: DetailProps) {
  if (detail === 'cheeks') return <Scarf geo={geo} color={color} id={id} lod={paint.lod} back />;
  if (detail !== 'freckles') return null;
  return (
    <g data-part="detail" data-layer="back" transform={place(geo.halo)} fill="none">
      <ellipse rx={HALO.rx} ry={HALO.ry} stroke="#FFCA47" strokeWidth="4.8" opacity="0.16" />
      <path d={`M${-HALO.rx} 0 A${HALO.rx} ${HALO.ry} 0 0 1 ${HALO.rx} 0`} stroke="#C58420" strokeWidth="1.8" />
    </g>
  );
}

/** Bufanda, entre el torso y la cabeza: la barbilla la pisa. */
export const NeckDetail = ({ detail, geo, paint, color, id, turn }: DetailProps & { turn?: { by: number; piece: 'end' | 'wrap' } }) => detail === 'cheeks' ? <Scarf geo={geo} color={color} id={id} lod={paint.lod} turn={turn} /> : null;

/** Lo que va por delante o sobre la coronilla. */
export function FrontDetail({ detail, geo, paint }: DetailProps) {
  const { tone, lod } = paint;
  const fine = lod !== 'micro';
  if (detail === 'antenna') {
    return (
      <g data-part="detail" data-layer="front" transform={place(geo.crown)}>
        <path d="M0 -1 C-0.2 -3.2 0.4 -4.4 1.4 -5.4" fill="none" stroke="#2A303A" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M0 -1 C-0.2 -3.2 0.4 -4.4 1.4 -5.4" fill="none" stroke="#D3DBE6" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M-3 0.9 C-3 -1.2 -1.6 -2 0 -2 C1.6 -2 3 -1.2 3 0.9 C1.2 1.5 -1.2 1.5 -3 0.9 Z" fill={paint.metal} stroke="#171B21" strokeOpacity="0.6" strokeWidth="0.6" />
        {fine && <circle cx="2.2" cy="-7" r="4" fill={tone.light} opacity="0.2" />}
        <circle cx="2.2" cy="-7" r="2.5" fill={paint.extra} stroke={tone.deep} strokeOpacity="0.5" strokeWidth="0.6" />
        {fine && <circle cx="1.4" cy="-7.9" r="0.7" fill="#fff" />}
      </g>
    );
  }
  if (detail === 'tuft') {
    return (
      <g data-part="detail" data-layer="front" transform={place(geo.crown)}>
        {fine && <ellipse cy="0.7" rx="2.6" ry="0.9" fill={tone.deep} opacity="0.35" />}
        <path d="M0 0.8 C-0.2 -1.2 0 -2.6 0.2 -4" fill="none" stroke="#2C8C58" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M0.1 -3 C-3.4 -2.2 -6.4 -4 -7 -7.2 C-3.4 -8 -0.4 -6.4 0.1 -3 Z" fill={paint.extra} stroke="#12573A" strokeOpacity="0.7" strokeWidth="0.7" strokeLinejoin="round" />
        <path d="M0.2 -3.4 C0.2 -6.8 2.6 -9.2 6.4 -9 C6.6 -5.6 4 -3 0.2 -3.4 Z" fill={paint.extra} stroke="#12573A" strokeOpacity="0.7" strokeWidth="0.7" strokeLinejoin="round" />
        {fine && <path d="M-1.4 -4.2 C-2.8 -5.2 -4 -5.9 -5.4 -6.4 M1.4 -4.8 C2.4 -6 3.6 -7 5 -7.8" fill="none" stroke="#E6FFE6" strokeOpacity="0.75" strokeWidth="0.7" strokeLinecap="round" />}
      </g>
    );
  }
  if (detail === 'freckles') {
    const { rx, ry } = HALO;
    return (
      <g data-part="detail" data-layer="front" transform={place(geo.halo)} fill="none" strokeLinecap="round">
        <path d={`M${-rx} 0 A${rx} ${ry} 0 0 0 ${rx} 0`} stroke={paint.extra} strokeWidth="2.2" />
        {fine && <path d={`M${-rx + 0.7} 1 A${rx} ${ry} 0 0 0 1 ${ry - 0.35}`} stroke="#FFF8DF" strokeWidth="0.7" />}
      </g>
    );
  }
  return null;
}

/** Lo que hace, en un objeto o un gesto: portátil, mano levantada o líneas de paso. */
export function PropLayer({ mood, paint, geo }: { mood: BuddyMood; paint: Paint; geo: BuddyGeometry }) {
  const { tone, lod } = paint;
  const fine = lod !== 'micro';
  if (mood === 'working') {
    const hand = (x: number) => <circle cx={x} cy="47.4" r="2.9" fill={paint.body} stroke={tone.deep} strokeOpacity="0.55" strokeWidth="0.8" />;
    return (
      <g data-part="detail" data-prop="laptop">
        {fine && <ellipse cx="32" cy="42.4" rx="9.4" ry="2" fill="#DDF0FF" opacity="0.34" />}
        <path d="M23 42.6 H41 C42.2 42.6 42.9 43.3 43 44.4 L43.6 51.6 H20.4 L21 44.4 C21.1 43.3 21.8 42.6 23 42.6 Z" fill={paint.metal} stroke="#12151a" strokeOpacity="0.75" strokeWidth="0.7" strokeLinejoin="round" />
        {fine && <path d="M23 43.4 H41" stroke="#F1F6FB" strokeOpacity="0.8" strokeWidth="0.8" strokeLinecap="round" />}
        <path d="M18.8 51.4 H45.2 C45.2 53 44.4 53.6 43 53.6 H21 C19.6 53.6 18.8 53 18.8 51.4 Z" fill="#1d2128" stroke="#C5CFDB" strokeOpacity="0.35" strokeWidth="0.5" />
        <circle cx="32" cy="47.2" r="3" fill={tone.light} opacity="0.22" />
        <circle cx="32" cy="47.2" r="1.7" fill={tone.light} />
        {hand(20.8)}{hand(43.2)}
      </g>
    );
  }
  if (mood === 'waiting') {
    const { x, y } = geo.shoulder;
    const from = `M${fmt(64 - x)} ${fmt(y + 1.2)} C${fmt(66.4 - x)} ${fmt(y + 1.2)} 51.6 39 52.4 32.4`;
    return (
      <g data-part="detail" data-prop="hand" fill="none" strokeLinecap="round">
        <path d={from} stroke={tone.deep} strokeWidth="6.2" strokeOpacity="0.75" />
        <circle cx="52.4" cy="30.4" r="3.9" fill={tone.deep} fillOpacity="0.75" />
        <path d={from} stroke={tone.base} strokeWidth="4.8" />
        <circle cx="52.4" cy="30.4" r="3.2" fill={tone.light} />
        {fine && <path d="M51.5 28.2 V29.6 M53.4 28.2 V29.6" stroke={tone.shadow} strokeOpacity="0.7" strokeWidth="0.8" />}
      </g>
    );
  }
  if (mood === 'walking') {
    return (
      <g data-prop="steps" fill="none" stroke={tone.light} strokeWidth="1.9" strokeLinecap="round">
        <path d="M9.6 21.4 H13.6" opacity="0.9" /><path d="M8.4 28.4 H12" opacity="0.65" /><path d="M10 35.4 H12.6" opacity="0.45" />
      </g>
    );
  }
  return null;
}

/** Señal de estado en la esquina, dentro del recorte circular del busto. */
export function SignLayer({ mood, lod, bust }: { mood: BuddyMood; lod: BuddyLod; bust: boolean }) {
  if (mood !== 'waiting' && mood !== 'error' && mood !== 'paused') return null;
  const at = lod === 'micro' ? 'translate(46 13.2) scale(1.4)' : bust ? 'translate(47.2 12.4) scale(1.12)' : 'translate(52 11) scale(1.25)';
  if (mood === 'paused') {
    const z = 'M-2.2 -2.4 H2.2 L-2.2 2.4 H2.2';
    return (
      <g data-sign="paused" transform={at} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={z} stroke="#15171a" strokeWidth="3.6" opacity="0.8" />
        <path d={z} stroke="var(--text-secondary, #a7aca4)" strokeWidth="1.5" />
      </g>
    );
  }
  const waiting = mood === 'waiting';
  return (
    <g data-sign={mood} transform={at}>
      <path
        d={waiting ? 'M0 -3.4 A3.4 3.4 0 1 1 -0.8 3.3 L-3.4 4.4 L-2.7 2.1 A3.4 3.4 0 0 1 0 -3.4 Z' : 'M-0.7 -3.3 C-0.4 -3.9 0.4 -3.9 0.7 -3.3 L3.7 2 C4 2.6 3.6 3.2 3 3.2 H-3 C-3.6 3.2 -4 2.6 -3.7 2 Z'}
        fill={waiting ? 'var(--warning, #e8bf7f)' : 'var(--danger, #f39ca7)'} stroke="#15171a" strokeWidth="1.5" strokeLinejoin="round" paintOrder="stroke"
      />
      {lod === 'large' && <path d={waiting ? 'M-1.5 0 h0.01 M0 0 h0.01 M1.5 0 h0.01' : 'M0 -1.4 V0.6 M0 1.9 v0.01'} stroke={INK} strokeWidth="1" strokeLinecap="round" />}
    </g>
  );
}
