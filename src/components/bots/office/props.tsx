/** Objetos pequeños que se repiten por toda la Oficina: tazas, libros y plantas de maceta. */
import { project } from '../../../lib/bots/office/iso';
import { LEAVES, LINEN, tint } from './materials';
import { Block, Disc, Drum } from './solids';

/** Taza vista desde arriba, con su café. */
export function Mug({ x, y, z, color = '#d6cdbd' }: { x: number; y: number; z: number; color?: string }) {
  return <><Drum x={x} y={y} z={z} r={0.055} h={0.12} m={tint(color)} /><Disc x={x} y={y} z={z + 0.12} r={0.04} fill="#3a2418" /></>;
}

export function Books({ x, y, z, colors }: { x: number; y: number; z: number; colors: string[] }) {
  return <>{colors.map((c, i) => <Block key={i} x={x + (i % 2) * 0.03} y={y} z={z + i * 0.055} w={0.34 - i * 0.02} d={0.24} h={0.05} m={tint(c)} />)}</>;
}

export const leaf = (x: number, y: number, angle: number, length: number, width: number): string => {
  const a = (angle * Math.PI) / 180, dx = Math.sin(a), dy = -Math.cos(a);
  const tip = [x + dx * length, y + dy * length], mid = [x + dx * length * 0.5, y + dy * length * 0.5];
  const f = (n: number) => n.toFixed(1);
  return `M${f(x)} ${f(y)}Q${f(mid[0] - dy * width)} ${f(mid[1] + dx * width)} ${f(tip[0])} ${f(tip[1])}Q${f(mid[0] + dy * width)} ${f(mid[1] - dx * width)} ${f(x)} ${f(y)}Z`;
};
export const Leaves = ({ list }: { list: [number, number, number, number, number, number][] }) => <>{list.map(([x, y, a, l, w, c], i) => <path key={i} d={leaf(x, y, a, l, w)} fill={LEAVES[c]} stroke="#35443a" strokeWidth=".5" strokeOpacity=".55" />)}</>;

export function Sprig({ x, y, z }: { x: number; y: number; z: number }) {
  const p = project(x, y, z + 0.13);
  return <><Drum x={x} y={y} z={z} r={0.07} r2={0.085} h={0.13} m={LINEN} /><Leaves list={[[p.x, p.y, -52, 11, 4, 2], [p.x, p.y, 50, 11, 4, 2], [p.x, p.y, -20, 14, 4, 0], [p.x, p.y, 24, 13, 4, 1], [p.x, p.y, 2, 15, 3.6, 3]]} /></>;
}

export function Trailing({ x, y, z }: { x: number; y: number; z: number }) {
  const p = project(x, y, z + 0.14);
  return <><Leaves list={[[p.x - 6, p.y + 2, 200, 16, 3.4, 2], [p.x + 5, p.y + 3, 164, 19, 3.4, 0]]} /><Drum x={x} y={y} z={z} r={0.09} r2={0.11} h={0.15} m={LINEN} /><Leaves list={[[p.x, p.y, -64, 12, 4, 1], [p.x, p.y, 62, 13, 4, 0], [p.x, p.y, -18, 12, 4, 3], [p.x, p.y, 26, 12, 4, 1], [p.x + 2, p.y + 3, 188, 15, 3.4, 1]]} /></>;
}

/** Archivadores de pie, uno junto a otro a lo largo de `x`, con su etiqueta. */
export function Binders({ x, y, z, colors }: { x: number; y: number; z: number; colors: string[] }) {
  return <>{colors.map((c, i) => (
    <g key={i}>
      <Block x={x + i * 0.1} y={y} z={z} w={0.09} d={0.22} h={0.28 - (i % 3) * 0.02} m={tint(c)} />
      <Block x={x + i * 0.1 + 0.02} y={y + 0.22} z={z + 0.13} w={0.05} d={0.002} h={0.07} m={LINEN} />
    </g>
  ))}</>;
}
