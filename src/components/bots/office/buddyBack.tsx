/** Las 8 siluetas de `<Buddy>` vistas por detrás, en tres cuartos y mirando arriba a la derecha. */
import type { ReactNode } from 'react';
import { buddyScarfPalette, type Avatar, type BuddyGeometry, type BuddyShape } from '../../../lib/bots/buddy';
import { scarfWrap } from '../buddyDetails';
import { Form, fmt, type Paint } from '../buddyPaint';

interface ViewProps { avatar: Avatar; geo: BuddyGeometry; paint: Paint }

/** Semiancho de cada cabeza a la altura de la cara: por ahí asoma la mejilla. */
const HALF: Record<BuddyShape, number> = { circle: 17.5, capsule: 18.5, arch: 17.2, pebble: 17.4, egg: 17.5, clover: 18.4, triangle: 13.6, wave: 16.9 };
const both = (node: ReactNode) => <>{node}<g transform="translate(64 0) scale(-1 1)">{node}</g></>;

/** Un filo de mejilla al otro lado de la cabeza: dice hacia dónde mira sin enseñar la cara. */
export function Cheek({ avatar, geo, paint }: ViewProps) {
  const x = 32 + HALF[avatar.shape] - 2.7;
  return (
    <g data-part="cheek">
      <ellipse cx={fmt(x)} cy={fmt(geo.faceCy + 1.6)} rx="4.2" ry="6.4" fill={paint.face} stroke={paint.tone.deep} strokeOpacity="0.34" strokeWidth="0.9" />
      <ellipse cx={fmt(x + 2.8)} cy={fmt(geo.faceCy + 4)} rx="1.3" ry="1.5" fill="#F0857F" opacity="0.45" />
    </g>
  );
}

/** Orejas por fuera: desde atrás no se ve el interior claro. */
export function BackEars({ avatar: { shape, detail }, geo, paint }: ViewProps) {
  const big = detail === 'ears';
  if (shape === 'capsule') return both(<circle cx={big ? 18.4 : 18.6} cy={big ? 14.8 : 15.6} r={big ? 6.4 : 5.2} fill={paint.body} stroke={paint.edge} strokeWidth="0.9" />);
  if (shape === 'arch') return both(<Form paint={paint} flat d={big ? 'M14.8 25 C13 17.4 14 9.4 16.6 7.2 C18.8 5.8 25.4 10.8 29.6 15.4 Z' : 'M15.4 24.4 C13.8 17.4 14 11 16 9.4 C17.8 8.2 24.2 11.8 28.4 15.4 Z'} />);
  if (shape === 'triangle') return both(<Form paint={paint} flat d={big ? 'M19.4 28.4 C15.8 26 12 22 9.6 17.8 C7.4 25 10.2 35.2 19.4 37.6 Z' : 'M18.8 29.8 C15 28.6 11.6 26 9.4 23.4 C8.8 29 12.4 35.4 18.8 36.6 Z'} />);
  if (big && geo.ears) {
    const { x, y, rot = 0, k = 1 } = geo.ears;
    return both(<g transform={`translate(${fmt(x)} ${fmt(y)}) rotate(${rot}) scale(${k})`}><Form paint={paint} flat d="M-5 3.6 C-6.2 -2 -3.8 -6 0 -6 C3.8 -6 6.2 -2 5 3.6 Z" /></g>);
  }
  return shape === 'egg' ? both(<Form paint={paint} flat d="M28.6 13.6 C24.2 13.4 19.4 11.6 16 8.8 C14.4 13.6 14.6 20.4 17.6 25 Z" />) : null;
}

/** Espíritu por detrás: la misma caída, con el bajo en tres ondas suaves. */
const VEIL = 'M32 11.6 C42.6 11.6 48.8 18.8 48.8 29 C48.8 37 49.4 42 51.4 46.4 C52.8 49.6 50.6 52 47.4 51.6 C44.6 51.3 43.6 52.2 42 53.4 C40 54.8 37.8 54.6 36 53.4 C33.4 51.8 30.6 51.8 28 53.4 C26.2 54.6 24 54.8 22 53.4 C20.4 52.2 19.4 51.3 16.6 51.6 C13.4 52 11.2 49.6 12.6 46.4 C14.6 42 15.2 37 15.2 29 C15.2 18.8 21.4 11.6 32 11.6 Z';

/** Espalda: torso, cola y lo que lleva puesto, tan lisa como el frontal. En Mochi, Búho y Espíritu es el personaje entero. */
export function BackTorso({ avatar: { shape, detail }, geo, paint }: ViewProps) {
  const { tone } = paint;
  return (
    <g data-part="body">
      {shape === 'pebble' && detail !== 'tuft' && detail !== 'antenna' && <Form d={geo.head} paint={paint} flat />}
      <Form d={shape === 'wave' ? VEIL : geo.body} paint={paint} />
      {(shape === 'pebble' || shape === 'egg' || shape === 'wave') && <path data-shine="" d={geo.rim} fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.5" strokeLinecap="round" />}
      {shape === 'capsule' && <circle data-tail="" cx="27.4" cy="50" r="3.7" fill={paint.body} stroke={paint.edge} strokeWidth="0.9" />}
      {shape === 'pebble' && <circle data-tail="" cx="28" cy="50.4" r="2.9" fill={paint.body} stroke={paint.edge} strokeWidth="0.9" />}
      {shape === 'egg' && <Form paint={paint} flat fill={tone.shadow} d="M26.8 50.6 C25.6 53 25 55.4 25.8 56.4 C26.6 57.2 27.8 56.9 28.4 56 C28.8 57.6 31.4 57.6 31.8 56 C32.4 56.9 33.6 57.2 34.4 56.4 C35.2 55.4 34.6 53 33.4 50.6 C31.4 49.4 28.8 49.4 26.8 50.6 Z" />}
      {shape === 'triangle' && <path d="M20.2 46.6 C24 48.8 40 48.8 43.8 46.6 L44.6 49 C40 51.4 24 51.4 19.4 49 Z" fill={tone.deep} fillOpacity="0.8" />}
      {shape === 'clover' && detail !== 'cheeks' && <Form paint={paint} flat fill={tone.light} d="M33 39 C29.4 47.4 23.4 47.6 19.8 43.2 C22.6 40 27 38.6 33 39 Z M33 39 C36 46.8 41.4 46.8 44 43 C41.6 40 38 38.6 33 39 Z" />}
      {geo.shoulder.x > 20 && detail !== 'cheeks' && shape !== 'clover' && <ellipse cx="32" cy="41" rx="9" ry="2" fill={tone.deep} opacity="0.22" />}
    </g>
  );
}

/** La cola del Gatito cae por delante de la espalda y se enrosca. */
export function BackTail({ avatar: { shape }, paint: { tone } }: ViewProps) {
  if (shape !== 'arch') return null;
  const d = 'M28.6 51.6 C22 54.4 16.2 52.6 16.4 47.4 C16.5 44 13.8 42.6 11.8 44.4';
  return (
    <g data-tail="" fill="none" strokeLinecap="round">
      <path d={d} stroke={tone.deep} strokeWidth="5.4" strokeOpacity="0.7" /><path d={d} stroke={tone.base} strokeWidth="4.2" />
      <path d="M13.6 43.7 C12.9 43.7 12.3 43.9 11.8 44.4" stroke={tone.light} strokeWidth="4.2" />
    </g>
  );
}

/** Nuca de las siluetas con cabeza propia: lisa, con las rayas del Gatito y el gorro del Duende. */
export function BackHead({ avatar: { shape }, geo, paint }: ViewProps) {
  const { tone } = paint;
  if (shape === 'pebble' || shape === 'egg' || shape === 'wave') return null;
  const line = { fill: 'none', stroke: tone.deep, strokeLinecap: 'round' as const, strokeOpacity: 0.42, strokeWidth: 1.2 };
  return (
    <g data-part="head">
      <Form d={geo.head} paint={paint} />
      <path data-shine="" d={geo.rim} fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.5" strokeLinecap="round" />
      {shape === 'arch' && <path d="M35 15.6 V21 M30.6 16.4 L31 20.4 M39.4 16.4 L39 20.4 M17.6 28 H21.4 M18 31.4 H21" {...line} />}
      {shape === 'clover' && <path d="M22.6 17.8 C23.2 19 24.2 20 25.4 20.6 M41.4 17.8 C40.8 19 39.8 20 38.6 20.6" {...line} />}
      {shape === 'triangle' && (
        <>
          {/* Desde atrás y desde arriba, la vuelta de lana cuelga hacia la nuca. */}
          <Form paint={paint} fill="#FBF1E1" flat d="M14.6 24.6 C14.2 26.6 14.6 28.4 16 29.4 C20.6 32.6 26 34 32 34 C38 34 43.4 32.6 48 29.4 C49.4 28.4 49.8 26.6 49.4 24.6 C49 23.2 47.4 23.2 46 24.2 C41.8 27 37 28.2 32 28.2 C27 28.2 22.2 27 18 24.2 C16.6 23.2 15 23.2 14.6 24.6 Z" />
          <circle cx="46" cy="17.2" r="3.1" fill="#FBF1E1" stroke={tone.deep} strokeOpacity="0.4" strokeWidth="0.8" />
        </>
      )}
    </g>
  );
}

/** La bufanda por detrás, sin nudo: una punta que cae por la espalda y la vuelta, que le pisa el hombro al brazo. */
export function BackScarf({ avatar, geo, id, piece }: { avatar: Avatar; geo: BuddyGeometry; id: string; piece: 'end' | 'wrap' }) {
  if (avatar.detail !== 'cheeks') return null;
  const wool = buddyScarfPalette(avatar.color), h = geo.scarf.half;
  const cloth = { fill: `url(#${id}-scarf)`, stroke: wool.fold, strokeOpacity: 0.7, strokeWidth: 0.8, strokeLinejoin: 'round' as const };
  return (
    <g data-part="detail" transform={`translate(32 ${fmt(geo.scarf.y)})`}>
      {piece === 'end' ? (
        <>
          <path d="M-6.8 3.6 C-7.6 7 -7.6 10 -7 12.8 L-1.4 12.8 C-1.8 9.8 -1.8 7 -1.2 4 Z" {...cloth} />
          <path d="M-7.3 9.2 L-1.7 9.2 M-7.1 11.2 L-1.6 11.2" stroke={wool.stripe} strokeWidth="1.1" strokeOpacity="0.9" />
        </>
      ) : (
        <>
          <path d={scarfWrap(h)} {...cloth} />
          <path d={`M${fmt(-h + 1)} 0.4 C${fmt(-h * 0.4)} 3 ${fmt(h * 0.4)} 3 ${fmt(h - 1)} 0.4`} fill="none" stroke={wool.light} strokeWidth="0.9" strokeOpacity="0.75" strokeLinecap="round" />
        </>
      )}
    </g>
  );
}
