import { useId } from 'react';
import { BUDDY_COLORS, buddyShape, type Avatar } from '../../lib/bots/buddy';

export type BuddyMood = 'idle' | 'working' | 'needs' | 'paused';

const INK = '#16181b';

/**
 * Mascota de un bot. Es decorativa: el estado siempre va escrito al lado. Solo se mueve a partir de
 * 32 px y nunca con movimiento reducido (ver `bots.css`).
 */
export function Buddy({ avatar, size = 36, mood = 'idle' }: { avatar: Avatar; size?: number; mood?: BuddyMood }) {
  const id = 'bd' + useId().replace(/\W/g, '');
  const { path, top, eyes, ear } = buddyShape(avatar.shape);
  const color = BUDDY_COLORS[avatar.color] ?? BUDDY_COLORS.bone;
  const { detail } = avatar;
  return (
    <svg className="buddy" width={size} height={size} viewBox="0 0 64 64" aria-hidden data-mood={mood} data-still={size < 32 || undefined}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".3" />
          <stop offset=".55" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g transform="translate(4.8 8.4) scale(.85)">
        <g className="buddy-body">
          {detail === 'ears' && [-ear, ear].map((x) => <circle key={x} cx={32 + x} cy={top + 5} r="7.5" fill={color} />)}
          {detail === 'antenna' && <>
            <path d={`M32 ${top + 2}V${top - 8}`} stroke={color} strokeWidth="3" strokeLinecap="round" />
            <circle cx="32" cy={top - 10} r="4" fill={color} />
          </>}
          {detail === 'tuft' && <path d={`M32 ${top + 3}c-1-6-5-8-9-8M32 ${top + 3}c0-6 1-10 5-12M32 ${top + 3}c2-4 6-6 10-5`}
            stroke={color} strokeWidth="3.4" strokeLinecap="round" fill="none" />}
          <path d={path} fill={color} />
          <path d={path} fill={`url(#${id})`} />
          {detail === 'freckles' && [-14, -11, -17, 14, 11, 17].map((x, i) => (
            <circle key={x} cx={32 + x} cy={eyes + (i % 3 ? 9.5 : 7)} r="1.2" fill={INK} opacity=".4" />
          ))}
          {detail === 'cheeks' && [-14.5, 14.5].map((x) => <ellipse key={x} cx={32 + x} cy={eyes + 8} rx="4" ry="2.6" fill="#e0526b" opacity=".45" />)}
          {mood === 'paused'
            ? <path d={`M20.5 ${eyes}q3.5 3.4 7 0M36.5 ${eyes}q3.5 3.4 7 0`} stroke={INK} strokeWidth="2.4" strokeLinecap="round" fill="none" />
            : <g className="buddy-eyes">
              {[-8, 8].map((x) => <g key={x}>
                <ellipse cx={32 + x} cy={eyes} rx="3.4" ry={mood === 'needs' ? 5.2 : 4.4} fill={INK} />
                <circle cx={32 + x + 1.1} cy={eyes - 1.7} r="1.1" fill="#fff" opacity=".9" />
              </g>)}
            </g>}
        </g>
      </g>
    </svg>
  );
}
