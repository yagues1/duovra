/** Lo que un bot tiene entre manos mientras descansa. Se dibuja en el lienzo de 64 del `<Buddy>`, sobre él. */
import type { ReactNode } from 'react';
import type { Activity } from '../../../lib/bots/office/plan';

const PROPS: Partial<Record<Activity, ReactNode>> = {
  pingpong: (
    <g data-pastime="paddle">
      <path d="M50.4 45.6l-3.2 4.6" stroke="#c09a6c" strokeWidth="2.6" strokeLinecap="round" />
      <ellipse cx="53.4" cy="41" rx="4.9" ry="5.6" transform="rotate(32 53.4 41)" fill="#b4503f" stroke="#7d3227" strokeWidth=".8" />
    </g>
  ),
  console: (
    <g data-pastime="pad">
      <path d="M24.6 45.4c-2.6 0-4 5.4-3.2 7 .8 1.5 2.8.6 4-1.4h13.2c1.2 2 3.2 2.9 4 1.4.8-1.6-.6-7-3.2-7z" fill="#e6e0d3" stroke="#8d867a" strokeWidth=".8" strokeLinejoin="round" />
      <circle cx="37.6" cy="48" r="1.1" fill="#b0694c" /><circle cx="40" cy="49.6" r="1.1" fill="#4f8c8b" />
      <path d="M25 48.8h3.4M26.7 47.1v3.4" stroke="#57534c" strokeWidth="1.1" strokeLinecap="round" />
    </g>
  ),
  coffee: (
    <g data-pastime="cup">
      <path d="M50.8 43.6h2a2.4 2.4 0 0 1 0 4.8h-2" fill="none" stroke="#e8dfce" strokeWidth="1.4" />
      <path d="M43.4 41.8h7.8v5.4a3.4 3.4 0 0 1-3.4 3.4h-1a3.4 3.4 0 0 1-3.4-3.4z" fill="#e8dfce" stroke="#a2988a" strokeWidth=".7" />
      <ellipse cx="47.3" cy="41.9" rx="3.9" ry="1.2" fill="#4a2f20" />
      <path data-pastime="steam" d="M46.2 39.4c-1-1.4 1-2 0-3.6M48.8 39c-.9-1.2.9-1.8 0-3.2" fill="none" stroke="#fff4de" strokeWidth=".9" strokeLinecap="round" opacity=".55" />
    </g>
  ),
  read: (
    <g data-pastime="book">
      <path d="M32 46.4c-3-2-7-2.4-10.4-1.6v9c3.4-.8 7.4-.4 10.4 1.6 3-2 7-2.4 10.4-1.6v-9c-3.4-.8-7.4-.4-10.4 1.6z" fill="#7a4f3d" stroke="#4d3126" strokeWidth=".8" strokeLinejoin="round" />
      <path d="M32 45.4c-2.8-1.7-6.2-2-9.2-1.4v8.2c3-.6 6.4-.3 9.2 1.4 2.8-1.7 6.2-2 9.2-1.4V44c-3-.6-6.4-.3-9.2 1.4z" fill="#efe6d4" />
      <path d="M32 45.4v8.2" stroke="#a2988a" strokeWidth=".7" />
    </g>
  ),
};

export function Pastime({ activity }: { activity: Activity }) {
  const prop = PROPS[activity];
  return prop ? <svg className="of-pastime" viewBox="0 0 64 64" aria-hidden="true">{prop}</svg> : null;
}
