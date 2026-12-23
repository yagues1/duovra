/** Las 8 siluetas de `<Buddy>` vistas por detrás, en tres cuartos y mirando arriba a la derecha. */
import type { ReactNode } from 'react';
import { buddyScarfPalette, type Avatar, type BuddyGeometry, type BuddyShape } from '../../../lib/bots/buddy';
import { scarfWrap } from '../buddyDetails';
import { Form, fmt, type Paint } from '../buddyPaint';

interface ViewProps { avatar: Avatar; geo: BuddyGeometry; paint: Paint }

/** Semiancho de cada cabeza a la altura de la cara: por ahí asoma la mejilla. */
const HALF: Record<BuddyShape, number> = { circle: 17.5, capsule: 18.5, arch: 17.2, pebble: 17.4, egg: 17.5, clover: 18.4, triangle: 16.5, wave: 16.9 };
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

/** Espalda: torso, cola y lo que lleva puesto. En Mochi, Búho y Espíritu es el personaje entero. */
export function BackTorso({ avatar: { shape, detail }, geo, paint }: ViewProps) {
  const { tone } = paint;
  const soft = { fill: 'none', stroke: tone.deep, strokeLinecap: 'round' as const, strokeOpacity: 0.36, strokeWidth: 1.1 };
  return (
    <g data-part="body">
      {shape === 'pebble' && detail !== 'tuft' && detail !== 'antenna' && <Form d={geo.head} paint={paint} flat />}
      <Form d={geo.body} paint={paint} />
      {(shape === 'pebble' || shape === 'egg' || shape === 'wave') && <path data-shine="" d={geo.rim} fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.5" strokeLinecap="round" />}
      {shape === 'capsule' && <circle data-tail="" cx="27.4" cy="50" r="3.7" fill={paint.body} stroke={paint.edge} strokeWidth="0.9" />}
      {shape === 'pebble' && <><path d="M34.6 20.4 C36.6 29 36.8 40 35 50.4" {...soft} /><circle data-tail="" cx="28" cy="50.4" r="2.9" fill={paint.body} stroke={paint.edge} strokeWidth="0.9" /></>}
      {shape === 'wave' && <path d="M27 24 C25.8 32 25.6 39 23.2 45.4 M37.4 24 C38.2 32 38.6 39.4 40.4 46" {...soft} />}
      {shape === 'egg' && (
        <>
          {/* Alas plegadas sobre la espalda y plumas de la cola. */}
          <Form paint={paint} flat fill={tone.shadow} d="M29 50.6 C27.8 53.6 27.4 56 28.2 57.8 C29.8 57.4 30.8 56.6 31.6 55.2 C32.4 56.8 33.6 57.6 35.2 57.8 C36 55.8 35.6 53.4 34.4 50.6 Z" />
          <Form paint={paint} flat fill={tone.shadow} d="M17.6 31 C14.8 38.6 17.4 48 26.4 51.4 C30.4 46.2 30 37.4 26 31.6 C23.6 28.6 19 28 17.6 31 Z" />
          <path d="M20.4 38 Q22.2 40 24 38 M22.2 42.6 Q24 44.6 25.8 42.6" {...soft} strokeOpacity="0.6" />
          <path d="M31 21.4 Q32.7 23.2 34.4 21.4 M35.6 25.4 Q37.3 27.2 39 25.4 M31.4 29.4 Q33.1 31.2 34.8 29.4" fill="none" stroke={tone.light} strokeOpacity="0.55" strokeWidth="1.1" strokeLinecap="round" />
        </>
      )}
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

/** Nuca de las siluetas con cabeza propia: costura de la capucha, rayas, hojas o gorro. */
export function BackHead({ avatar: { shape }, geo, paint }: ViewProps) {
  const { tone } = paint;
  if (shape === 'pebble' || shape === 'egg' || shape === 'wave') return null;
  const line = { fill: 'none', stroke: tone.deep, strokeLinecap: 'round' as const, strokeOpacity: 0.42, strokeWidth: 1.2 };
  return (
    <g data-part="head">
      <Form d={geo.head} paint={paint} />
      <path data-shine="" d={geo.rim} fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.5" strokeLinecap="round" />
      {shape === 'circle' && <><path d="M38.4 12.4 C35.8 20 35 31 36.6 40.4" {...line} /><path d="M45.2 17.8 C47.4 24 47 33.4 43.2 38" fill="none" stroke={tone.light} strokeOpacity="0.6" strokeWidth="1.3" strokeLinecap="round" /></>}
      {shape === 'arch' && <path d="M35 15.6 V21 M30.6 16.4 L31 20.4 M39.4 16.4 L39 20.4 M17.6 28 H21.4 M18 31.4 H21" {...line} />}
      {shape === 'clover' && <path d="M35 25.8 C34.2 21 32.8 17 31.2 14.4 M35 25.8 C39.6 24.4 44 22.8 47.2 21.6 M35 25.8 C29.4 26 23 25 17.4 23.6 M35 25.8 C35.4 30.6 35.2 35 34.4 38.6" {...line} />}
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

/** La bufanda por detrás: la vuelta y una punta que cae por la espalda, sin nudo. */
export function BackScarf({ avatar, geo, id }: { avatar: Avatar; geo: BuddyGeometry; id: string }) {
  if (avatar.detail !== 'cheeks') return null;
  const wool = buddyScarfPalette(avatar.color), h = geo.scarf.half;
  const cloth = { fill: `url(#${id}-scarf)`, stroke: wool.fold, strokeOpacity: 0.7, strokeWidth: 0.8, strokeLinejoin: 'round' as const };
  return (
    <g data-part="detail" transform={`translate(32 ${fmt(geo.scarf.y)})`}>
      <path d="M-6.8 3.6 C-7.6 7 -7.6 10 -7 12.8 L-1.4 12.8 C-1.8 9.8 -1.8 7 -1.2 4 Z" {...cloth} />
      <path d="M-7.3 9.2 L-1.7 9.2 M-7.1 11.2 L-1.6 11.2" stroke={wool.stripe} strokeWidth="1.1" strokeOpacity="0.9" />
      <path d={scarfWrap(h)} {...cloth} />
      <path d={`M${fmt(-h + 1)} 0.4 C${fmt(-h * 0.4)} 3 ${fmt(h * 0.4)} 3 ${fmt(h - 1)} 0.4`} fill="none" stroke={wool.light} strokeWidth="0.9" strokeOpacity="0.75" strokeLinecap="round" />
    </g>
  );
}
