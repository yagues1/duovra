/** Muebles de la Oficina. Cada uno se dibuja en coordenadas propias, con el origen en su esquina del fondo. */
import { memo, type ReactNode } from 'react';
import { BUDDY_COLORS } from '../../../lib/bots/buddy';
import { at, path, project, type Vec3 } from '../../../lib/bots/office/iso';
import type { Item, ItemKind } from '../../../lib/bots/office/plan';
import { ACCENT, CLAY_POT, GRAPHITE, LEAVES, LINEN, METAL, OAK, PALE_OAK, STONE_POT, WALNUT, WOOL, WOOL_DARK, mix, tint } from './materials';
import { Block, Disc, Drum, Halo, Line, Pane, Sheet, Slab, type Solid } from './solids';

const accentOf = (item: Item) => ACCENT[item.accent ?? 'clay'];
const fabric = (item: Item) => tint(mix(accentOf(item), '#5b5450', 0.38), 0.2);

function Mug({ x, y, z, color = '#d6cdbd' }: { x: number; y: number; z: number; color?: string }) {
  return <><Drum x={x} y={y} z={z} r={0.055} h={0.12} m={tint(color)} /><Disc x={x} y={y} z={z + 0.12} r={0.04} fill="#3a2418" /></>;
}

function Books({ x, y, z, colors }: { x: number; y: number; z: number; colors: string[] }) {
  return <>{colors.map((c, i) => <Block key={i} x={x + (i % 2) * 0.03} y={y} z={z + i * 0.055} w={0.34 - i * 0.02} d={0.24} h={0.05} m={tint(c)} />)}</>;
}

/** Pantalla encendida: fondo en degradado y unas líneas de trabajo, nítidas a cualquier zoom. */
function Display({ axis, pos, from, z, len, h, lit, chart }: { axis: 'x' | 'y'; pos: number; from: number; z: number; len: number; h: number; lit: boolean; chart?: boolean }) {
  const p = (u: number, v: number): Vec3 => (axis === 'y' ? [from + u * len, pos, z + v * h] : [pos, from + (1 - u) * len, z + v * h]);
  const stroke = (a: [number, number], b: [number, number], color: string, width = 1.1) => <Line key={`${a}${b}`} from={p(...a)} to={p(...b)} stroke={color} width={width} />;
  return (
    <>
      <Pane axis={axis} at={pos} from={from} z={z} len={len} h={h} fill={lit ? 'url(#of-display)' : '#17191d'} />
      {!lit && <path d={path([p(0.05, 0.95), p(0.4, 0.95), p(0.16, 0.05), p(0.05, 0.05)])} fill="#fff" opacity=".035" />}
      {lit && !chart && [[0.14, 0.8, 0.52, '#ffe2b4'], [0.14, 0.64, 0.8, '#bfe3e6'], [0.24, 0.48, 0.66, '#d9efe9'], [0.24, 0.32, 0.86, '#bfe3e6'], [0.14, 0.16, 0.42, '#ffe2b4']]
        .map(([u, v, end, color]) => stroke([u as number, v as number], [end as number, v as number], color as string))}
      {lit && chart && <>
        {stroke([0.07, 0.86], [0.34, 0.86], '#ffe2b4', 1.6)}
        {[0.24, 0.42, 0.34, 0.58, 0.5].map((v, i) => <path key={i} d={path([p(0.08 + i * 0.075, 0.12), p(0.125 + i * 0.075, 0.12), p(0.125 + i * 0.075, 0.12 + v), p(0.08 + i * 0.075, 0.12 + v)])} fill={i === 3 ? '#ffd092' : '#9fd0d6'} opacity=".9" />)}
        <path d={`M${[[0.55, 0.24], [0.64, 0.42], [0.73, 0.36], [0.82, 0.62], [0.93, 0.74]].map(([u, v]) => at(...p(u, v))).join('L')}`} fill="none" stroke="#e9f6f3" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
        {stroke([0.55, 0.12], [0.93, 0.12], '#9fd0d6', 0.9)}
      </>}
    </>
  );
}

function Desk({ item, lit }: { item: Item; lit: boolean }) {
  const { w, d } = item;
  const tone = BUDDY_COLORS[item.tone ?? 'bone'];
  const top = 0.6;
  return (
    <>
      <Sheet x={0.1} y={0.1} w={w - 0.15} d={d - 0.12} fill="#0d0a09" opacity={0.4} />
      {[[0.06, 0.05], [w - 0.12, 0.05], [0.06, d - 0.11]].map(([x, y]) => <Block key={`${x}${y}`} x={x} y={y} w={0.06} d={0.06} h={0.54} m={METAL} />)}
      <Block x={w - 0.62} y={0.12} z={0.07} w={0.5} d={d - 0.2} h={0.47} m={WALNUT} />
      {[0.22, 0.38].map((z) => <Line key={z} from={[w - 0.6, d - 0.08, z]} to={[w - 0.14, d - 0.08, z]} stroke="#1c130d" width={0.9} opacity={0.8} />)}
      <Block x={w - 0.12} y={d - 0.11} w={0.06} d={0.06} h={0.54} m={METAL} />
      <Block z={0.54} w={w} d={d} h={0.06} m={OAK} />
      <Line from={[0.1, 0.32, top]} to={[w - 0.2, 0.32, top]} stroke="#7e5b3d" width={0.6} opacity={0.5} />
      <Line from={[0.4, 0.66, top]} to={[w - 0.05, 0.66, top]} stroke="#7e5b3d" width={0.6} opacity={0.4} />
      {lit && <Halo x={0.62} y={0.46} z={top} r={0.62} tone="cool" opacity={0.85} />}
      <Sheet x={0.72} y={0.2} z={top + 0.005} w={0.98} d={0.52} r={0.05} fill={mix(tone, '#26211f', 0.62)} />
      <Block x={0.9} y={0.44} z={top + 0.01} w={0.56} d={0.19} h={0.025} m={GRAPHITE} />
      <Disc x={1.58} y={0.54} z={top + 0.02} r={0.045} fill="#8b8d90" />
      <Drum x={0.24} y={0.44} z={top} r={0.12} h={0.02} m={METAL} />
      <Block x={0.2} y={0.41} z={top} w={0.05} d={0.07} h={0.22} m={METAL} />
      <Block x={0.19} y={0.06} z={top + 0.16} w={0.055} d={0.78} h={0.54} m={METAL} />
      <Display axis="x" pos={0.247} from={0.1} z={top + 0.2} len={0.7} h={0.46} lit={lit} />
      {item.variant === 0 && <Mug x={1.84} y={0.7} z={top} color={mix(tone, '#d6cdbd', 0.4)} />}
      {item.variant === 1 && <Sprig x={1.3} y={0.81} z={top} />}
      {item.variant === 2 && <Books x={1.68} y={0.1} z={top} colors={['#7a4f3d', '#4f6470', mix(tone, '#4b4541', 0.45)]} />}
      {item.variant === 3 && <><Sheet x={1.74} y={0.24} z={top + 0.004} w={0.22} d={0.3} fill="#d9d1c2" /><Mug x={1.86} y={0.72} z={top} /></>}
    </>
  );
}

function Chair({ item }: { item: Item }) {
  const m = item.variant ? fabric(item) : WOOL_DARK;
  return (
    <>
      <Drum x={0.3} y={0.42} r={0.2} r2={0.05} h={0.05} m={METAL} />
      <Block x={0.27} y={0.39} z={0.04} w={0.06} d={0.06} h={0.16} m={METAL} />
      <Block x={0.04} y={0.14} z={0.18} w={0.52} d={0.54} h={0.08} m={m} soft={2.4} />
      <Block x={0.27} y={0.06} z={0.24} w={0.06} d={0.05} h={0.2} m={METAL} />
      <Block x={0.05} y={0.04} z={0.42} w={0.5} d={0.07} h={0.48} m={m} soft={3} />
    </>
  );
}

function Stool({ item }: { item: Item }) {
  const { w, h } = item;
  const tall = item.variant === 3;
  return (
    <>
      <Drum x={w / 2} y={0.36} r={tall ? 0.15 : 0.16} r2={0.05} h={0.04} m={METAL} />
      <Block x={w / 2 - 0.03} y={0.33} z={0.03} w={0.06} d={0.06} h={h - 0.1} m={METAL} />
      <Drum x={w / 2} y={0.36} z={h - 0.08} r={0.2} h={0.08} m={tall ? OAK : item.variant === 2 ? tint(accentOf(item)) : fabric(item)} />
    </>
  );
}

function Table({ item, lit }: { item: Item; lit: boolean }) {
  const { w, d, h, variant } = item;
  const z = h;
  if (variant === 1) {
    // Estrategia: óvalo claro sobre un pie central, con notas y rotuladores.
    const note = (x: number, y: number, c: string) => <Sheet key={`${x}`} x={x} y={y} z={z + 0.004} w={0.17} d={0.17} fill={c} />;
    return (
      <>
        <Sheet x={0.2} y={0.2} w={w - 0.2} d={d - 0.2} r={0.6} fill="#0d0a09" opacity={0.42} />
        <Drum x={w / 2} y={d / 2} r={0.42} r2={0.12} h={0.08} m={METAL} />
        <Drum x={w / 2} y={d / 2} z={0.06} r={0.12} h={h - 0.12} m={METAL} />
        <Slab z={h - 0.07} w={w} d={d} h={0.07} r={0.65} m={PALE_OAK} />
        {note(w * 0.36, 0.5, '#e0b663')}{note(w * 0.36 + 0.24, 0.62, '#c98a70')}{note(w * 0.36 + 0.12, 0.84, '#8fae9c')}
        <Sheet x={w * 0.62} y={0.42} z={z + 0.004} w={0.5} d={0.36} fill="#d9d1c2" />
        <Line from={[w * 0.62 + 0.08, 0.52, z + 0.01]} to={[w * 0.62 + 0.4, 0.52, z + 0.01]} stroke="#8b8172" width={0.8} />
        <Line from={[w * 0.62 + 0.08, 0.62, z + 0.01]} to={[w * 0.62 + 0.3, 0.62, z + 0.01]} stroke="#8b8172" width={0.8} />
        <Mug x={w - 0.36} y={0.86} z={z} color={mix(accentOf(item), '#d6cdbd', 0.35)} />
      </>
    );
  }
  const atelier = variant === 2;
  const wood = atelier ? PALE_OAK : WALNUT;
  const thick = atelier ? 0.09 : 0.06;
  return (
    <>
      <Sheet x={0.15} y={0.12} w={w - 0.2} d={d - 0.15} fill="#0d0a09" opacity={0.42} />
      {[0.32, w - 0.4].map((x) => atelier
        ? <g key={x}><Line from={[x, 0.1, 0]} to={[x, d / 2, h - thick]} stroke="#1b1c1f" width={3} /><Line from={[x, d - 0.1, 0]} to={[x, d / 2, h - thick]} stroke="#26282c" width={3} /></g>
        : <Block key={x} x={x} y={0.16} w={0.08} d={d - 0.32} h={h - thick} m={METAL} />)}
      <Slab z={h - thick} w={w} d={d} h={thick} r={atelier ? 0.06 : 0.22} m={wood} />
      <Line from={[0.25, d * 0.36, z]} to={[w - 0.25, d * 0.36, z]} stroke={wood.l} width={0.6} opacity={0.55} />
      <Line from={[0.25, d * 0.68, z]} to={[w - 0.25, d * 0.68, z]} stroke={wood.l} width={0.6} opacity={0.55} />
      {atelier ? (
        <>
          <Books x={0.32} y={0.42} z={z} colors={['#4f6470', '#b08a4a', mix(accentOf(item), '#4b4541', 0.2)]} />
          <Sheet x={w * 0.42} y={0.3} z={z + 0.004} w={0.62} d={0.44} fill="#d9d1c2" />
          <Sheet x={w * 0.42 + 0.06} y={0.36} z={z + 0.008} w={0.24} d={0.18} fill={mix(accentOf(item), '#d9d1c2', 0.25)} />
          <Drum x={w - 0.4} y={0.5} z={z} r={0.07} h={0.16} m={GRAPHITE} />
          {[-0.04, 0.02, 0.06].map((o, i) => <Line key={o} from={[w - 0.4 + o, 0.5, z + 0.14]} to={[w - 0.4 + o * 1.8, 0.5, z + 0.32]} stroke={['#d9a75c', '#b0694c', '#8fae9c'][i]} width={1.5} />)}
        </>
      ) : (
        <>
          {[0.24, w / 2 - 0.2, w - 0.72].map((x, i) => (
            <g key={x}>
              <Sheet x={x} y={0.44} z={z + 0.004} w={0.42} d={0.3} fill={i === 1 ? '#2a2c31' : '#d9d1c2'} />
              {i === 1 && lit && <Halo x={x + 0.21} y={0.58} z={z} r={0.3} tone="cool" opacity={0.7} />}
              {i !== 1 && <Line from={[x + 0.07, 0.54, z + 0.01]} to={[x + 0.3, 0.54, z + 0.01]} stroke="#8b8172" width={0.8} />}
            </g>
          ))}
          <Mug x={w / 2 + 0.46} y={0.5} z={z} color={mix(accentOf(item), '#d6cdbd', 0.35)} />
        </>
      )}
    </>
  );
}

/** Sofá mirando a `+y`, o a `+x` con las mismas piezas cambiadas de eje: la luz se recalcula sola. */
function Sofa({ item, long }: { item: Item; long: number }) {
  const turn = (b: Solid): Solid => (item.face === 'x' ? { ...b, x: b.y, y: b.x, w: b.d, d: b.w } : b);
  const m = (item.variant ?? 0) % 2 ? tint('#6f7a78', 0.2) : WOOL;
  const seat = tint(mix(m.t, '#e7dccb', 0.1), 0.2);
  const cushions = Math.round((long - 0.4) / 1.02);
  const cw = (long - 0.44) / cushions;
  const parts: Solid[] = [
    { x: 0, y: 0, z: 0.05, w: long, d: 1.02, h: 0.2, m },
    { x: 0, y: 0, z: 0.1, w: long, d: 0.26, h: 0.66, m },
    ...Array.from({ length: cushions }, (_, i) => ({ x: 0.22 + i * cw + 0.02, y: 0.28, z: 0.25, w: cw - 0.04, d: 0.74, h: 0.11, m: seat })),
    { x: 0, y: 0.04, z: 0.05, w: 0.2, d: 1, h: 0.46, m },
    { x: long - 0.2, y: 0.04, z: 0.05, w: 0.2, d: 1, h: 0.46, m },
  ];
  const pillow = turn({ x: 0.27, y: 0.26, z: 0.37, w: 0.34, d: 0.12, h: 0.28, m: tint((item.variant ?? 0) % 2 ? '#b98a4c' : '#a5674c', 0.2) });
  return <>{parts.map((b, i) => <Block key={i} {...turn(b)} soft={3} />)}<Block {...pillow} soft={3.4} /></>;
}

function Coffee({ item }: { item: Item }) {
  const { w, d, h } = item;
  return (
    <>
      <Sheet x={0.12} y={0.1} w={w - 0.12} d={d - 0.1} r={0.3} fill="#0d0a09" opacity={0.42} />
      {[[0.22, 0.2], [w - 0.28, 0.2], [0.22, d - 0.26], [w - 0.28, d - 0.26]].map(([x, y]) => <Block key={`${x}${y}`} x={x} y={y} w={0.05} d={0.05} h={h - 0.05} m={METAL} />)}
      <Slab z={h - 0.06} w={w} d={d} h={0.06} r={0.36} m={WALNUT} />
      <Books x={0.34} y={0.3} z={h} colors={['#d1c7b6', '#6883a3']} />
      <Mug x={1.04} y={0.36} z={h} /><Mug x={1.2} y={0.6} z={h} color="#8fa08a" />
    </>
  );
}

function Pouf({ item }: { item: Item }) {
  const color = item.accent ? accentOf(item) : item.variant === 1 ? '#a5674c' : '#7d9474';
  const m = tint(mix(color, '#5b5450', 0.3), 0.22);
  return <><Drum x={item.w / 2} y={0.4} r={0.3} r2={0.33} h={item.h * 0.55} m={m} /><Drum x={item.w / 2} y={0.4} z={item.h * 0.55} r={0.33} r2={0.29} h={item.h * 0.45} m={m} /></>;
}

function Bar({ item }: { item: Item }) {
  const { w, d, h } = item;
  const slats = Math.floor(w / 0.16);
  return (
    <>
      <Block x={0.06} y={0.06} w={w - 0.12} d={d - 0.12} h={h - 0.06} m={WALNUT} />
      <path d={Array.from({ length: slats }, (_, i) => { const x = 0.12 + (i * (w - 0.24)) / (slats - 1); return `M${at(x, d - 0.06, 0.06)}L${at(x, d - 0.06, h - 0.1)}`; }).join('')} stroke="#2a1c13" strokeWidth="1" strokeOpacity=".7" />
      <Line from={[0.1, d - 0.05, h - 0.09]} to={[w - 0.1, d - 0.05, h - 0.09]} stroke="#ffcf8f" width={1.6} opacity={0.85} />
      <path d={path([[0.08, d - 0.05, h - 0.1], [w - 0.08, d - 0.05, h - 0.1], [w - 0.08, d - 0.05, h - 0.42], [0.08, d - 0.05, h - 0.42]])} fill="url(#of-down)" opacity=".5" />
      <Block z={h - 0.06} w={w} d={d} h={0.06} m={GRAPHITE} />
      {/* Cafetera, campana y tazas */}
      <Block x={0.36} y={0.14} z={h} w={0.66} d={0.38} h={0.12} m={METAL} />
      <Block x={0.36} y={0.14} z={h + 0.12} w={0.66} d={0.16} h={0.2} m={tint('#a7a49e', 0.4)} />
      <Block x={0.36} y={0.14} z={h + 0.32} w={0.66} d={0.38} h={0.08} m={tint('#bdb9b2', 0.4)} />
      <Line from={[0.56, 0.42, h + 0.32]} to={[0.56, 0.42, h + 0.24]} stroke="#17181a" width={2.4} />
      <Line from={[0.82, 0.42, h + 0.32]} to={[0.82, 0.42, h + 0.24]} stroke="#17181a" width={2.4} />
      <Mug x={0.56} y={0.42} z={h + 0.12} /><Mug x={0.82} y={0.42} z={h + 0.12} color="#b0694c" />
      <Drum x={w - 1.3} y={0.34} z={h} r={0.16} h={0.03} m={PALE_OAK} />
      <Disc x={w - 1.36} y={0.32} z={h + 0.07} r={0.06} fill="#b57a42" /><Disc x={w - 1.24} y={0.38} z={h + 0.07} r={0.06} fill="#c48b51" />
      <Sprig x={w - 0.42} y={0.3} z={h} />
    </>
  );
}

function BarBack({ item }: { item: Item }) {
  const { w, d } = item;
  const jar = (x: number, z: number, c: string, h = 0.2) => <Drum key={`${x}${z}`} x={x} y={0.17} z={z} r={0.065} h={h} m={tint(c)} />;
  return (
    <>
      {[1, 1.48].map((z) => <g key={z}><Halo x={w / 2} y={0.05} z={z - 0.02} r={1.1} opacity={0.4} /><Block y={0} z={z} w={w} d={d} h={0.05} m={OAK} /></g>)}
      {['#d6cdbd', '#8c6550', '#d6cdbd', '#7d9474', '#b0894a', '#d6cdbd', '#5b6d78'].map((c, i) => jar(0.3 + (i * (w - 0.6)) / 6, 1.05, c, 0.16 + (i % 3) * 0.05))}
      {['#5b6d78', '#d6cdbd', '#a5674c', '#d6cdbd'].map((c, i) => jar(0.42 + i * 0.34, 1.53, c, 0.2))}
      <Trailing x={w - 0.6} y={0.18} z={1.53} />
    </>
  );
}

/* ── Plantas ── */

const leaf = (x: number, y: number, angle: number, length: number, width: number): string => {
  const a = (angle * Math.PI) / 180, dx = Math.sin(a), dy = -Math.cos(a);
  const tip = [x + dx * length, y + dy * length], mid = [x + dx * length * 0.5, y + dy * length * 0.5];
  const f = (n: number) => n.toFixed(1);
  return `M${f(x)} ${f(y)}Q${f(mid[0] - dy * width)} ${f(mid[1] + dx * width)} ${f(tip[0])} ${f(tip[1])}Q${f(mid[0] + dy * width)} ${f(mid[1] - dx * width)} ${f(x)} ${f(y)}Z`;
};
const Leaves = ({ list }: { list: [number, number, number, number, number, number][] }) => <>{list.map(([x, y, a, l, w, c], i) => <path key={i} d={leaf(x, y, a, l, w)} fill={LEAVES[c]} stroke="#35443a" strokeWidth=".5" strokeOpacity=".55" />)}</>;

function Sprig({ x, y, z }: { x: number; y: number; z: number }) {
  const p = project(x, y, z + 0.13);
  return <><Drum x={x} y={y} z={z} r={0.07} r2={0.085} h={0.13} m={LINEN} /><Leaves list={[[p.x, p.y, -52, 11, 4, 2], [p.x, p.y, 50, 11, 4, 2], [p.x, p.y, -20, 14, 4, 0], [p.x, p.y, 24, 13, 4, 1], [p.x, p.y, 2, 15, 3.6, 3]]} /></>;
}

function Trailing({ x, y, z }: { x: number; y: number; z: number }) {
  const p = project(x, y, z + 0.14);
  return <><Leaves list={[[p.x - 6, p.y + 2, 200, 16, 3.4, 2], [p.x + 5, p.y + 3, 164, 19, 3.4, 0]]} /><Drum x={x} y={y} z={z} r={0.09} r2={0.11} h={0.15} m={LINEN} /><Leaves list={[[p.x, p.y, -64, 12, 4, 1], [p.x, p.y, 62, 13, 4, 0], [p.x, p.y, -18, 12, 4, 3], [p.x, p.y, 26, 12, 4, 1], [p.x + 2, p.y + 3, 188, 15, 3.4, 1]]} /></>;
}

function Plant({ item }: { item: Item }) {
  const { w, d, h, variant = 0 } = item;
  const cx = w / 2, cy = d / 2, r = w * 0.36;
  const pot = variant === 1 ? CLAY_POT : variant === 2 ? LINEN : STONE_POT;
  const p = project(cx, cy, 0.42);
  const s = h / 1.25;
  const L = (list: [number, number, number, number, number, number][]) => <Leaves list={list.map(([dx, dy, a, l, wd, c]) => [p.x + dx * s, p.y + dy * s, a, l * s, wd * s, c])} />;
  return (
    <>
      <Drum x={cx} y={cy} r={r * 0.78} r2={r} h={0.42} m={pot} />
      <Disc x={cx} y={cy} z={0.42} r={r * 0.86} fill="#2a1f18" />
      {variant === 1
        // Sansevieria: hojas verticales con filo claro.
        ? L([[-6, 1, -20, 34, 5, 2], [7, 1, 18, 36, 5, 2], [-3, 0, -9, 46, 5.4, 0], [5, 0, 8, 44, 5.4, 1], [0, 2, -1, 40, 5.6, 3], [-8, 3, -30, 24, 4.6, 0], [9, 3, 30, 25, 4.6, 0]])
        : variant === 2
          // Olivo: tronco fino y copa abierta.
          ? <>
            <path d={`M${p.x} ${p.y}C${p.x + 2} ${p.y - 12 * s} ${p.x - 3} ${p.y - 18 * s} ${p.x + 1} ${p.y - 30 * s}M${p.x - 0.5} ${p.y - 18 * s}L${p.x - 9 * s} ${p.y - 30 * s}M${p.x} ${p.y - 20 * s}L${p.x + 10 * s} ${p.y - 32 * s}`} fill="none" stroke="#6d5644" strokeWidth="1.8" strokeLinecap="round" />
            {L([[-9, -28, -78, 15, 4, 2], [-9, -28, -36, 17, 4, 0], [-9, -29, 4, 16, 4, 1], [-7, -24, -108, 13, 4, 2], [10, -30, 74, 15, 4, 2], [10, -30, 34, 17, 4, 0], [10, -31, -8, 16, 4, 1], [8, -26, 104, 13, 4, 2], [1, -30, -24, 21, 4.4, 1], [1, -30, 22, 21, 4.4, 3], [1, -31, 0, 24, 4.4, 0], [0, -27, -60, 14, 4, 3], [2, -27, 58, 14, 4, 1]])}
          </>
          // Ficus lira: hojas anchas en espiral.
          : L([[0, 0, -72, 25, 9, 2], [0, 0, 70, 26, 9, 2], [0, -4, -44, 31, 10, 0], [0, -4, 42, 32, 10, 2], [0, -8, -18, 37, 10.5, 1], [0, -8, 20, 36, 10.5, 0], [0, -12, 1, 40, 10, 3], [0, -2, -92, 17, 7, 0], [0, -2, 92, 18, 7, 1]])}
    </>
  );
}

function Planter({ item }: { item: Item }) {
  const { w, d } = item;
  const tufts = Array.from({ length: 6 }, (_, i) => project(0.18 + (i * (w - 0.36)) / 5, d / 2, 0.44));
  return (
    <>
      <Block w={w} d={d} h={0.44} m={METAL} />
      <Sheet x={0.05} y={0.05} z={0.441} w={w - 0.1} d={d - 0.1} fill="#2a1f18" />
      {tufts.map((p, i) => <Leaves key={i} list={[[p.x, p.y, -58, 17, 5, 2], [p.x, p.y, 56, 17, 5, 2], [p.x, p.y, -30, 24 + (i % 3) * 4, 5.4, i % 2], [p.x, p.y, 28, 23 + (i % 2) * 6, 5.4, 1], [p.x, p.y, -2, 28 + ((i * 2) % 3) * 5, 5.2, i % 2 ? 3 : 0]]} />)}
    </>
  );
}

/* ── Luz ── */

function FloorLamp({ item }: { item: Item }) {
  const { w, h } = item;
  const c = w / 2, z = h - 0.42;
  const shade = project(c, c, z), top = project(c, c, h);
  return (
    <>
      <Drum x={c} y={c} r={0.16} h={0.03} m={METAL} />
      <Line from={[c, c, 0.03]} to={[c, c, z + 0.1]} stroke="#1d1f22" width={2} />
      <Halo x={c} y={c} z={z + 0.16} r={0.95} flat={false} opacity={0.75} />
      <path d={`M${shade.x - 15} ${shade.y}L${top.x - 9} ${top.y}A9 4 0 0 1 ${top.x + 9} ${top.y}L${shade.x + 15} ${shade.y}A15 6.6 0 0 1 ${shade.x - 15} ${shade.y}Z`} fill="url(#of-shade)" />
      <ellipse cx={top.x} cy={top.y} rx="9" ry="3.8" fill="#fff0d2" opacity=".75" />
    </>
  );
}

function Pendant({ item }: { item: Item }) {
  const c = item.w / 2, z = item.z ?? 1.7;
  const p = project(c, c, z);
  const wide = 10 + item.w * 14;
  return (
    <>
      <Line from={[c, c, z + 0.3]} to={[c, c, z + item.h]} stroke="#0c0d0e" width={1.1} opacity={0.9} />
      <path d={`M${p.x - wide} ${p.y}L${p.x - wide * 2} ${p.y + 40}A${wide * 2} ${wide * 0.86} 0 0 0 ${p.x + wide * 2} ${p.y + 40}L${p.x + wide} ${p.y}Z`} fill="url(#of-down)" opacity=".34" />
      <ellipse cx={p.x} cy={p.y} rx={wide} ry={wide * 0.44} fill="#ffdca6" />
      <path d={`M${p.x - wide} ${p.y}C${p.x - wide} ${p.y - 9} ${p.x - 5} ${p.y - 9} ${p.x - 3} ${p.y - 14}H${p.x + 3}C${p.x + 5} ${p.y - 9} ${p.x + wide} ${p.y - 9} ${p.x + wide} ${p.y}A${wide} ${wide * 0.44} 0 0 0 ${p.x - wide} ${p.y}Z`} fill="url(#of-metal)" />
    </>
  );
}

/* ── Paredes y almacenaje ── */

function Shelf({ item }: { item: Item }) {
  const { w, d, h } = item;
  const palette = [item.accent ? accentOf(item) : '#a5674c', '#5b6d78', '#b0894a', '#cfc6b6', '#6f7f6a', '#7a4f3d', '#47484c'];
  const boards = [0.1, 0.62, 1.14, h - 0.05];
  return (
    <>
      <Pane axis="y" at={0.02} from={0} z={0.05} len={w} h={h - 0.05} fill="#141312" opacity={0.55} />
      {[0, w - 0.05].map((x) => <Block key={x} x={x} y={0} w={0.05} d={0.05} h={h} m={METAL} />)}
      {boards.map((z, row) => (
        <g key={z}>
          <Block z={z} w={w} d={d} h={0.05} m={OAK} />
          {row < 3 && Array.from({ length: Math.floor((w - 0.5) / 0.1) }, (_, i) => {
            const pick = (i * 7 + row * 5 + (item.variant ?? 0)) % 13;
            if (pick > 9) return null;
            return <Block key={i} x={0.12 + i * 0.1} y={0.08} z={z + 0.05} w={0.085} d={0.24} h={0.26 + (pick % 4) * 0.035} m={tint(mix(palette[pick % 7], '#3a322d', 0.2))} />;
          })}
        </g>
      ))}
      <Trailing x={w - 0.4} y={0.2} z={h} />
      <Drum x={0.4} y={0.2} z={h} r={0.1} r2={0.07} h={0.22} m={CLAY_POT} />
      <Block x={w - 0.05} y={d - 0.05} w={0.05} d={0.05} h={h} m={METAL} />
      <Block x={0} y={d - 0.05} w={0.05} d={0.05} h={h} m={METAL} />
    </>
  );
}

/** Mampara de vidrio con perfilería negra. `rail` es la misma, a media altura. */
function Glass({ item }: { item: Item }) {
  const axis = item.face ?? 'y';
  const len = axis === 'y' ? item.w : item.d;
  const { h } = item;
  const p = (u: number, z: number): Vec3 => (axis === 'y' ? [u, 0.025, z] : [0.025, u, z]);
  const bays = Math.max(1, Math.round(len / 1.45));
  const tall = h > 1;
  return (
    <>
      <path d={path([p(0, 0), p(len, 0), p(len, h), p(0, h)])} fill={`url(#of-glass-${axis})`} />
      {tall && Array.from({ length: bays }, (_, i) => {
        const u = (len * i) / bays, s = len / bays;
        return i % 2 ? null : <path key={i} d={path([p(u + s * 0.62, h), p(u + s * 0.86, h), p(u + s * 0.4, 0), p(u + s * 0.16, 0)])} fill="#fff" opacity=".03" />;
      })}
      <g fill="none" stroke="#0d0e10" strokeLinecap="round" strokeLinejoin="round">
        <path d={path([p(0, 0), p(len, 0), p(len, h), p(0, h)])} strokeWidth={tall ? 2.6 : 2.2} />
        {Array.from({ length: bays - 1 }, (_, i) => <path key={i} d={`M${at(...p((len * (i + 1)) / bays, 0))}L${at(...p((len * (i + 1)) / bays, h))}`} strokeWidth="1.5" />)}
        {tall && <path d={`M${at(...p(0, 1.12))}L${at(...p(len, 1.12))}`} strokeWidth="1.3" />}
      </g>
      <path d={`M${at(...p(0, h + 0.03))}L${at(...p(len, h + 0.03))}`} stroke="#5a5d63" strokeWidth=".8" strokeOpacity=".8" />
    </>
  );
}

function Screen({ item, lit }: { item: Item; lit: boolean }) {
  const { w, h } = item, z = item.z ?? 0.9;
  return (
    <>
      {lit && <Halo x={w / 2} y={0} z={z + h / 2} r={w * 0.62} flat={false} tone="cool" opacity={0.55} />}
      <Block z={z} w={w} d={0.08} h={h} m={METAL} />
      <Display axis="y" pos={0.085} from={0.06} z={z + 0.06} len={w - 0.12} h={h - 0.12} lit={lit} chart />
    </>
  );
}

function Board({ item }: { item: Item }) {
  const { w, h } = item, z = item.z ?? 0.6, y = 0.085;
  const p = (u: number, v: number): Vec3 => [u * w, y, z + v * h];
  const note = (u: number, v: number, c: string) => <path key={`${u}${v}`} d={path([p(u, v), p(u + 0.075, v), p(u + 0.075, v + 0.15), p(u, v + 0.15)])} fill={c} />;
  const ink = (points: [number, number][], color: string, width = 1.3) => <path d={`M${points.map(([u, v]) => at(...p(u, v))).join('L')}`} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />;
  return (
    <>
      <Block z={z} w={w} d={0.08} h={h} m={METAL} />
      <path d={path([p(0.02, 0.05), p(0.98, 0.05), p(0.98, 0.95), p(0.02, 0.95)])} fill="url(#of-board)" />
      {ink([[0.08, 0.84], [0.3, 0.84]], '#4a4f55', 1.8)}
      {ink([[0.08, 0.62], [0.2, 0.62], [0.2, 0.44], [0.08, 0.44], [0.08, 0.62]], accentOf(item), 1.5)}
      {ink([[0.2, 0.53], [0.32, 0.53]], '#4a4f55')}
      {ink([[0.32, 0.64], [0.45, 0.64], [0.45, 0.42], [0.32, 0.42], [0.32, 0.64]], '#4a4f55', 1.5)}
      {ink([[0.385, 0.42], [0.385, 0.26], [0.2, 0.26]], '#4a4f55')}
      {ink([[0.08, 0.26], [0.18, 0.26]], accentOf(item), 1.8)}
      {[note(0.56, 0.68, '#e0b663'), note(0.67, 0.7, '#c98a70'), note(0.78, 0.67, '#8fae9c'), note(0.57, 0.44, '#8fae9c'), note(0.68, 0.46, '#e0b663'), note(0.8, 0.42, mix(accentOf(item), '#e7dccb', 0.3)), note(0.62, 0.2, '#c98a70')]}
      <Block x={w * 0.3} y={0.08} z={z - 0.02} w={w * 0.4} d={0.08} h={0.03} m={METAL} />
    </>
  );
}

function Credenza({ item }: { item: Item }) {
  const { w, d, h } = item;
  return (
    <>
      <Block x={0.08} y={0.06} w={w - 0.16} d={d - 0.12} h={0.08} m={METAL} />
      <Block z={0.08} w={w} d={d} h={h - 0.08} m={WALNUT} />
      {[1 / 3, 2 / 3].map((k) => <Line key={k} from={[w * k, d + 0.001, 0.1]} to={[w * k, d + 0.001, h - 0.02]} stroke="#24170f" width={1} />)}
      <Mug x={w - 0.3} y={0.2} z={h} color={accentOf(item)} />
    </>
  );
}

const DRAW: Record<ItemKind, (item: Item, lit: boolean) => ReactNode> = {
  desk: (item, lit) => <Desk item={item} lit={lit} />,
  chair: (item) => <Chair item={item} />,
  table: (item, lit) => <Table item={item} lit={lit} />,
  stool: (item) => <Stool item={item} />,
  pouf: (item) => <Pouf item={item} />,
  sofa: (item) => <Sofa item={item} long={item.w} />,
  armchair: (item) => <Sofa item={item} long={item.d} />,
  coffee: (item) => <Coffee item={item} />,
  bar: (item) => <Bar item={item} />,
  barback: (item) => <BarBack item={item} />,
  plant: (item) => <Plant item={item} />,
  planter: (item) => <Planter item={item} />,
  lamp: (item) => <FloorLamp item={item} />,
  pendant: (item) => <Pendant item={item} />,
  shelf: (item) => <Shelf item={item} />,
  glass: (item) => <Glass item={item} />,
  rail: (item) => <Glass item={item} />,
  screen: (item, lit) => <Screen item={item} lit={lit} />,
  board: (item) => <Board item={item} />,
  credenza: (item) => <Credenza item={item} />,
};

/** Un mueble en su sitio. Solo se vuelve a dibujar si cambia el plano o si se enciende o apaga. */
export const Furniture = memo(function Furniture({ item, layer, lit }: { item: Item; layer: number; lit: boolean }) {
  const p = project(item.x, item.y);
  return <svg className="of-item" data-kind={item.kind} data-lit={lit || undefined} style={{ left: p.x, top: p.y, zIndex: layer }} aria-hidden="true">{DRAW[item.kind](item, lit)}</svg>;
});
