/** Muebles de la Oficina. Cada uno se dibuja en coordenadas propias, con el origen en su esquina del fondo. */
import { memo, type ReactNode } from 'react';
import { BUDDY_COLORS } from '../../../lib/bots/buddy';
import { at, path, project, type Vec3 } from '../../../lib/bots/office/iso';
import { ROOM_KINDS, type Item, type ItemKind } from '../../../lib/bots/office/plan';
import type { Power } from '../../../lib/bots/office/pose';
import { WORK_AREA, deskDecor, seatsAlong, tableDecor, type DecorKind } from '../../../lib/bots/office/tabletop';
import { Art, Bench, Clock, Espresso, GameShelf, Menu, Monstera, Pastries, Slats } from './Decor';
import { Arcade, BoardGame, GameConsole, Laptop, Monitor, PingPong, readCrew, type Crew } from './Gear';
import { ACCENT, CLAY_POT, GRAPHITE, LINEN, METAL, OAK, PALE_OAK, STONE_POT, WALNUT, mix, tint, type Material } from './materials';
import { Block, Disc, Drum, Halo, Line, Pane, Sheet, Slab, type Solid } from './solids';
import { Binders, Books, Leaves, Mug, Sprig, Trailing } from './props';

const accentOf = (item: Item) => ACCENT[item.accent ?? 'clay'];
const fabric = (item: Item) => tint(mix(accentOf(item), '#5b5450', 0.38), 0.2);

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

/** Madera, patas y objetos de cada puesto: dos vecinos nunca son iguales. */
const DESKS: { wood: Material; drawers: Material; twin?: boolean }[] = [
  { wood: OAK, drawers: WALNUT },
  { wood: PALE_OAK, drawers: GRAPHITE },
  { wood: WALNUT, drawers: WALNUT, twin: true },
  { wood: PALE_OAK, drawers: OAK },
  { wood: OAK, drawers: GRAPHITE, twin: true },
  { wood: WALNUT, drawers: PALE_OAK },
];

/** Flexo de brazo articulado, con su charco de luz. */
function DeskLamp({ x, y, z, lit }: { x: number; y: number; z: number; lit: boolean }) {
  return (
    <>
      {lit && <Halo x={x - 0.3} y={y + 0.12} z={z} r={0.42} opacity={0.8} />}
      <Drum x={x} y={y} z={z} r={0.08} h={0.03} m={METAL} />
      <Line from={[x, y, z + 0.03]} to={[x + 0.08, y, z + 0.34]} stroke="#4a4d53" width={1.5} />
      <Line from={[x + 0.08, y, z + 0.34]} to={[x - 0.24, y + 0.08, z + 0.52]} stroke="#4a4d53" width={1.5} />
      <Drum x={x - 0.28} y={y + 0.1} z={z + 0.42} r={0.1} r2={0.05} h={0.1} m={lit ? tint('#e8c88f', 0.4) : GRAPHITE} />
    </>
  );
}

/** Escritorio contra el fondo: el monitor da la pantalla a la escena y a quien se sienta delante. */
function Desk({ item, power }: { item: Item; power: Power }) {
  const { w, d } = item;
  const tone = BUDDY_COLORS[item.tone ?? 'bone'], lit = power !== 'off';
  const top = 0.6;
  const { wood, drawers, twin } = DESKS[(item.variant ?? 0) % DESKS.length];
  return (
    <>
      <Sheet x={0.1} y={0.1} w={w - 0.15} d={d - 0.12} fill="#0d0a09" opacity={0.4} />
      {[[0.06, 0.05], [w - 0.12, 0.05], [0.06, d - 0.11]].map(([x, y]) => <Block key={`${x}${y}`} x={x} y={y} w={0.06} d={0.06} h={0.54} m={METAL} />)}
      <Block x={w - 0.62} y={0.12} z={0.07} w={0.5} d={d - 0.2} h={0.47} m={drawers} />
      {[0.22, 0.38].map((z) => <Line key={z} from={[w - 0.6, d - 0.08, z]} to={[w - 0.14, d - 0.08, z]} stroke="#1c130d" width={0.9} opacity={0.8} />)}
      <Block x={w - 0.12} y={d - 0.11} w={0.06} d={0.06} h={0.54} m={METAL} />
      <Block z={0.54} w={w} d={d} h={0.06} m={wood} />
      <Line from={[0.1, 0.32, top]} to={[w - 0.2, 0.32, top]} stroke={wood.l} width={0.6} opacity={0.5} />
      <Line from={[0.4, 0.66, top]} to={[w - 0.05, 0.66, top]} stroke={wood.l} width={0.6} opacity={0.4} />
      {/* Encendido, la mesa recibe luz cálida del puesto y el reflejo frío de la pantalla. */}
      {lit && <><Halo x={0.98} y={0.52} z={top} r={0.62} opacity={0.75} /><Halo x={0.92} y={0.34} z={top} r={0.46} tone="cool" opacity={0.7} /></>}
      <Monitor x={0.84} y={0.13} z={top} w={0.94} h={0.54} power={power} />
      {twin && <Monitor x={1.62} y={0.16} z={top} w={0.56} h={0.36} power={power === 'ask' || power === 'fail' ? 'think' : power} chart />}
      <Sheet {...WORK_AREA} z={top + 0.005} r={0.05} fill={mix(tone, '#26211f', 0.62)} />
      <Block x={0.66} y={0.56} z={top + 0.01} w={0.58} d={0.2} h={0.025} m={GRAPHITE} />
      <Line from={[0.7, 0.63, top + 0.037]} to={[1.2, 0.63, top + 0.037]} stroke="#6b6f77" width={0.9} opacity={0.8} />
      <Line from={[0.7, 0.7, top + 0.037]} to={[1.2, 0.7, top + 0.037]} stroke="#6b6f77" width={0.9} opacity={0.8} />
      <Disc x={1.36} y={0.66} z={top + 0.02} r={0.045} fill="#8b8d90" />
      {deskDecor(item.variant ?? 0).map(({ kind, x, y, w: dw, d: dd }) => {
        const cx = x + dw / 2, cy = y + dd / 2;
        const draw: Partial<Record<DecorKind, ReactNode>> = {
          lamp: <DeskLamp x={cx} y={cy} z={top} lit={lit} />,
          mug: <Mug x={cx} y={cy} z={top} color={mix(tone, '#d6cdbd', 0.4)} />,
          sprig: <Sprig x={cx} y={cy} z={top} />,
          books: <Books x={x} y={y} z={top} colors={['#7a4f3d', '#4f6470', mix(tone, '#4b4541', 0.45)]} />,
          paper: <><Block x={x} y={y} z={top} w={dw} d={dd} h={0.018} m={tint(mix(tone, '#d9d1c2', 0.6), 0.3)} /><Line from={[x + 0.05, y + 0.02, top + 0.02]} to={[x + 0.05, y + dd - 0.02, top + 0.02]} stroke="#3a322d" width={0.8} opacity={0.6} /></>,
        };
        return <g key={kind} data-decor={kind}>{draw[kind]}</g>;
      })}
    </>
  );
}

/** Tapicería de la silla de un puesto: clara, con un punto del color de su dueño. */
const upholstery = (item: Item) => tint(mix(BUDDY_COLORS[item.tone ?? 'bone'], '#978d80', 0.64), 0.34);
const shellOf = (m: Material) => tint(mix(m.t, '#2b2d31', 0.45), 0.24);

/** Asiento y pie de la silla de un puesto. El respaldo es otra pieza: queda entre quien se sienta y la cámara. */
function DeskChair({ item }: { item: Item }) {
  const m = upholstery(item);
  return (
    <>
      <Drum x={0.3} y={0.3} r={0.2} r2={0.05} h={0.05} m={METAL} />
      <Block x={0.27} y={0.27} z={0.04} w={0.06} d={0.06} h={0.16} m={METAL} />
      <Block x={0.03} y={0.04} z={0.18} w={0.54} d={0.5} h={0.08} m={m} soft={2.4} />
      {[0.01, 0.55].map((x) => <Block key={x} x={x} y={0.12} z={0.36} w={0.05} d={0.34} h={0.04} m={METAL} />)}
    </>
  );
}

function Backrest({ item }: { item: Item }) {
  const { w, d, h } = item, z = item.z ?? 0.34, m = upholstery(item);
  return (
    <>
      <Block x={w / 2 - 0.03} y={0} z={z - 0.12} w={0.06} d={0.05} h={0.16} m={METAL} />
      <Block x={0} y={0} z={z} w={w} d={d} h={h} m={shellOf(m)} soft={3} />
      <Pane axis="y" at={d + 0.004} from={0.06} z={z + 0.06} len={w - 0.12} h={h - 0.12} fill={m.l} opacity={0.6} />
    </>
  );
}

function Chair({ item }: { item: Item }) {
  if (!item.variant) return <DeskChair item={item} />;
  const m = fabric(item), shell = shellOf(m);
  return (
    <>
      <Drum x={0.3} y={0.42} r={0.2} r2={0.05} h={0.05} m={METAL} />
      <Block x={0.27} y={0.39} z={0.04} w={0.06} d={0.06} h={0.16} m={METAL} />
      <Block x={0.04} y={0.14} z={0.18} w={0.52} d={0.54} h={0.08} m={m} soft={2.4} />
      <Block x={0.27} y={0.06} z={0.24} w={0.06} d={0.05} h={0.2} m={METAL} />
      <Block x={0.05} y={0} z={0.4} w={0.5} d={0.05} h={0.52} m={shell} soft={2.4} />
      <Block x={0.07} y={0.06} z={0.42} w={0.46} d={0.06} h={0.46} m={m} soft={3} />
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
      {tall && <Drum x={w / 2} y={0.36} z={0.16} r={0.12} h={0.02} m={GRAPHITE} />}
      <Drum x={w / 2} y={0.36} z={h - 0.08} r={0.26} h={0.08} m={tall ? OAK : item.variant === 4 ? tint('#a98a5b', 0.3) : item.variant === 2 ? tint(accentOf(item)) : fabric(item)} />
    </>
  );
}

/** Lo que hay sobre la mesa. El sitio de cada adorno lo decide `tableDecor`, lejos de los portátiles. */
function TableTop({ item, lit }: { item: Item; lit: boolean }) {
  const { w, d, h: z } = item, accent = accentOf(item);
  return <>{tableDecor(ROOM_KINDS[item.variant ?? 0], d, seatsAlong(w)).map(({ kind, x, y, w: dw, d: dd }, i) => {
    const cx = x + dw / 2, cy = y + dd / 2;
    const line = (v: number, to: number) => <Line key={v} from={[x + 0.07, y + v, z + 0.01]} to={[x + to, y + v, z + 0.01]} stroke="#8b8172" width={0.8} />;
    const draw: Partial<Record<DecorKind, ReactNode>> = {
      paper: <><Sheet x={x} y={y} z={z + 0.004} w={dw} d={dd} fill="#d9d1c2" />{line(0.1, 0.3)}</>,
      pad: <><Sheet x={x} y={y} z={z + 0.004} w={dw} d={dd} fill="#2a2c31" />{lit && <Halo x={cx} y={cy} z={z} r={0.3} tone="cool" opacity={0.7} />}</>,
      notes: <>{([[0, 0, '#e0b663'], [0.24, 0.12, '#c98a70'], [0.12, 0.34, '#8fae9c']] as const).map(([dx, dy, c]) => <Sheet key={c} x={x + dx} y={y + dy} z={z + 0.004} w={0.17} d={0.17} fill={c} />)}</>,
      sheet: <><Sheet x={x} y={y} z={z + 0.004} w={dw} d={dd} fill="#d9d1c2" /><Sheet x={x + 0.05} y={y + 0.05} z={z + 0.008} w={0.18} d={0.15} fill={mix(accent, '#d9d1c2', 0.25)} />{line(0.28, 0.34)}</>,
      books: <Books x={x} y={y} z={z} colors={['#4f6470', '#b08a4a', mix(accent, '#4b4541', 0.2)]} />,
      pot: <><Drum x={cx} y={cy} z={z} r={0.07} h={0.16} m={GRAPHITE} />{[-0.04, 0.02, 0.06].map((o, k) => <Line key={o} from={[cx + o, cy, z + 0.14]} to={[cx + o * 1.8, cy, z + 0.32]} stroke={['#d9a75c', '#b0694c', '#8fae9c'][k]} width={1.5} />)}</>,
      mug: <Mug x={cx} y={cy} z={z} color={mix(accent, '#d6cdbd', 0.35)} />,
      // Jarra de agua con dos vasos sobre una bandeja.
      carafe: (
        <>
          <Slab x={x} y={y} z={z} w={dw} d={dd} h={0.015} r={0.06} m={WALNUT} />
          {([[x + 0.1, y + 0.09, 0.05, 0.03, 0.2], [x + 0.2, y + 0.06, 0.028, 0.034, 0.08], [x + 0.24, y + 0.14, 0.028, 0.034, 0.08]] as const).map(([gx, gy, r, r2, h]) => (
            <g key={gx} opacity=".82"><Drum x={gx} y={gy} z={z + 0.015} r={r} r2={r2} h={h} m={{ t: '#d5e6e8', l: '#9fbcc2', r: '#6f8b92', e: '#f0f8f8' }} /></g>
          ))}
        </>
      ),
    };
    return <g key={i} data-decor={kind}>{draw[kind]}</g>;
  })}</>;
}

function Table({ item, lit }: { item: Item; lit: boolean }) {
  const { w, d, h, variant } = item;
  const z = h;
  if (variant === 1) {
    // Estrategia: óvalo claro sobre un pie central, con notas y rotuladores.
    return (
      <>
        <Sheet x={0.2} y={0.2} w={w - 0.2} d={d - 0.2} r={0.6} fill="#0d0a09" opacity={0.42} />
        <Drum x={w / 2} y={d / 2} r={0.42} r2={0.12} h={0.08} m={METAL} />
        <Drum x={w / 2} y={d / 2} z={0.06} r={0.12} h={h - 0.12} m={METAL} />
        <Slab z={h - 0.07} w={w} d={d} h={0.07} r={0.65} m={PALE_OAK} />
        <TableTop item={item} lit={lit} />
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
      <TableTop item={item} lit={lit} />
    </>
  );
}

const SOFAS = ['#8d857a', '#7a8674', '#8a6f63', '#6f7a86'];

/** Fondo de un sofá o butaca, y altura de su asiento. */
const SOFA_D = 1.02;
const SEAT_TOP = 0.36;

/** Cojín mullido, apoyado en el asiento y recostado contra el respaldo, con su sombra en los dos. `x`, su lado izquierdo. */
function Pillow({ x, color, turn }: { x: number; color: string; turn: (p: Vec3) => Vec3 }) {
  const w = 0.36, back = 0.27, foot = 0.5, lean = 0.4, thick = 0.13, z = SEAT_TOP + 0.005, top = z + 0.27, m = tint(color, 0.2);
  // Con el mueble girado, la cara que se ve de frente es la que antes quedaba de lado: se cambian sus tonos.
  const turned = turn([1, 0, 0])[1] === 1, face = turned ? m.r : m.l, flank = turned ? m.l : m.r;
  const poly = (points: Vec3[], fill: string, opacity?: number) => <path d={path(points.map(turn))} fill={fill} stroke={fill} strokeWidth={opacity ? 0 : 3.6} strokeLinejoin="round" opacity={opacity} />;
  return (
    <g data-pillow="">
      {poly([[x - 0.05, back, z], [x + w + 0.07, back, z], [x + w + 0.07, foot + 0.08, z], [x - 0.05, foot + 0.08, z]], '#0d0a09', 0.26)}
      {poly([[x - 0.03, back, z], [x + w + 0.04, back, z], [x + w + 0.03, back, top - 0.06], [x + 0.01, back, top - 0.06]], '#0d0a09', 0.22)}
      {poly([[x + w, foot - thick, z], [x + w, foot, z], [x + w, lean, top], [x + w, lean - thick, top]], flank)}
      {poly([[x, foot, z], [x + w, foot, z], [x + w, lean, top], [x, lean, top]], face)}
      {poly([[x, lean - thick, top], [x + w, lean - thick, top], [x + w, lean, top], [x, lean, top]], m.t)}
      <path d={`M${at(...turn([x + 0.02, lean, top]))}L${at(...turn([x + w, lean, top]))}`} fill="none" stroke={m.e} strokeWidth=".8" strokeOpacity=".5" strokeLinecap="round" />
    </g>
  );
}

/**
 * Sofá o butaca mirando a `+y`, o a `+x` con las mismas piezas cambiadas de eje: la luz se recalcula sola. Ninguna pieza
 * atraviesa a otra y van de atrás adelante: respaldo, brazo del fondo, base, asiento, cojín y, tapándolos, el brazo de delante.
 */
function Sofa({ item, long }: { item: Item; long: number }) {
  const turned = item.face === 'x';
  const turn = (b: Solid): Solid => (turned ? { ...b, x: b.y, y: b.x, w: b.d, d: b.w } : b);
  const m = tint(SOFAS[(item.variant ?? 0) % SOFAS.length], 0.22);
  const seat = tint(mix(m.t, '#e7dccb', 0.1), 0.2);
  const cushions = Math.round((long - 0.4) / 1.02);
  const arm = 0.2, back = 0.26, foot = 0.05, cw = (long - arm * 2) / cushions;
  const single = long < 1.6;
  const armrest = (x: number): Solid => ({ x, y: back, z: foot, w: arm, d: SOFA_D - back, h: 0.46, m });
  const rear: Solid[] = [
    { x: 0, y: 0, z: foot, w: long, d: back, h: single ? 0.79 : 0.71, m },
    armrest(0),
    { x: arm, y: back, z: foot, w: long - arm * 2, d: SOFA_D - back, h: 0.2, m },
    ...Array.from({ length: cushions }, (_, i) => ({ x: arm + i * cw + 0.02, y: back + 0.01, z: foot + 0.2, w: cw - 0.04, d: SOFA_D - back - 0.01, h: SEAT_TOP - foot - 0.2, m: seat })),
  ];
  return (
    <>
      {rear.map((b, i) => <Block key={i} {...turn(b)} soft={3} />)}
      <Pillow x={arm + (single ? 0.17 : 0.1)} color={(item.variant ?? 0) % 2 ? '#b98a4c' : '#a5674c'} turn={([a, b, c]) => (turned ? [b, a, c] : [a, b, c])} />
      <Block {...turn(armrest(long - arm))} soft={3} />
    </>
  );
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

function Bar({ item, busy }: { item: Item; busy: boolean }) {
  const { w, d, h } = item;
  const slats = Math.floor(w / 0.16);
  return (
    <>
      <Block x={0.06} y={0.06} w={w - 0.12} d={d - 0.12} h={h - 0.06} m={WALNUT} />
      <path d={Array.from({ length: slats }, (_, i) => { const x = 0.12 + (i * (w - 0.24)) / (slats - 1); return `M${at(x, d - 0.06, 0.06)}L${at(x, d - 0.06, h - 0.1)}`; }).join('')} stroke="#2a1c13" strokeWidth="1" strokeOpacity=".7" />
      <Line from={[0.1, d - 0.05, h - 0.09]} to={[w - 0.1, d - 0.05, h - 0.09]} stroke="#ffcf8f" width={1.6} opacity={0.85} />
      <path d={path([[0.08, d - 0.05, h - 0.1], [w - 0.08, d - 0.05, h - 0.1], [w - 0.08, d - 0.05, h - 0.42], [0.08, d - 0.05, h - 0.42]])} fill="url(#of-down)" opacity=".5" />
      <Block z={h - 0.06} w={w} d={d} h={0.06} m={GRAPHITE} />
      <Espresso x={0.3} y={0.12} z={h} busy={busy} />
      {[0, 1, 2, 3].map((i) => <Drum key={i} x={1.36} y={0.26} z={h + i * 0.055} r={0.055} r2={0.065} h={0.06} m={tint(i % 2 ? '#cdb99b' : '#d6cdbd', 0.4)} />)}
      <Mug x={1.56} y={0.4} z={h} color="#b0694c" />
      <Pastries x={w - 1.2} y={0.33} z={h} />
      <Sprig x={w - 0.42} y={0.3} z={h} />
    </>
  );
}

function BarBack({ item }: { item: Item }) {
  const { w, d } = item;
  /** Bote de cristal con lo que lleva dentro y su tapa de madera. */
  const jar = (x: number, z: number, c: string, h: number) => (
    <g key={`${x}${z}`}><Drum x={x} y={0.17} z={z} r={0.065} h={h} m={tint(c)} /><Drum x={x} y={0.17} z={z + h} r={0.055} h={0.03} m={OAK} /></g>
  );
  return (
    <>
      {[1, 1.48].map((z) => <g key={z}><Halo x={w / 2} y={0.05} z={z - 0.02} r={1.1} opacity={0.4} /><Block y={0} z={z} w={w} d={d} h={0.05} m={OAK} /></g>)}
      {[0.28, 0.46, 0.64].map((x, i) => <Mug key={x} x={x} y={0.18} z={1.05} color={['#d6cdbd', '#b0694c', '#5b6d78'][i]} />)}
      {['#6b4a35', '#c9b48e', '#7d9474', '#b0894a', '#8c6550'].map((c, i) => jar(1.18 + i * 0.22, 1.05, c, 0.15 + (i % 3) * 0.04))}
      <Trailing x={0.34} y={0.18} z={1.53} />
      {['#5b6d78', '#d6cdbd', '#a5674c', '#d6cdbd'].map((c, i) => jar(0.92 + i * 0.24, 1.53, c, 0.17 + (i % 2) * 0.03))}
      <Trailing x={w - 0.42} y={0.18} z={1.53} />
    </>
  );
}

/* ── Plantas ── */

function Plant({ item }: { item: Item }) {
  const { w, d, h, variant = 0 } = item;
  if (variant === 3) return <Monstera item={item} />;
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

/** Las lámparas se tocan: encendida, a media luz y apagada. */
const DIM = [1, 0.4, 0] as const;
const level = (dial: number) => DIM[dial % DIM.length];

function FloorLamp({ item, dial }: { item: Item; dial: number }) {
  const { w, h } = item;
  const c = w / 2, z = h - 0.42, on = level(dial);
  const shade = project(c, c, z), top = project(c, c, h);
  return (
    <>
      <Drum x={c} y={c} r={0.16} h={0.03} m={METAL} />
      <Line from={[c, c, 0.03]} to={[c, c, z + 0.1]} stroke="#1d1f22" width={2} />
      <g className="of-light" style={{ opacity: on }}><Halo x={c} y={c} z={z + 0.16} r={0.95} flat={false} opacity={0.75} /></g>
      <g className="of-use"><path d={`M${shade.x - 15} ${shade.y}L${top.x - 9} ${top.y}A9 4 0 0 1 ${top.x + 9} ${top.y}L${shade.x + 15} ${shade.y}A15 6.6 0 0 1 ${shade.x - 15} ${shade.y}Z`} fill="url(#of-shade)" />
      <path className="of-light" style={{ opacity: (1 - on) * 0.62 }} d={`M${shade.x - 15} ${shade.y}L${top.x - 9} ${top.y}A9 4 0 0 1 ${top.x + 9} ${top.y}L${shade.x + 15} ${shade.y}A15 6.6 0 0 1 ${shade.x - 15} ${shade.y}Z`} fill="#3a332c" />
      <ellipse className="of-light" cx={top.x} cy={top.y} rx="9" ry="3.8" fill="#fff0d2" style={{ opacity: 0.12 + on * 0.63 }} /></g>
    </>
  );
}

function Pendant({ item, dial }: { item: Item; dial: number }) {
  const on = level(dial);
  const c = item.w / 2, z = item.z ?? 1.7;
  const p = project(c, c, z);
  const wide = 10 + item.w * 14;
  return (
    <>
      <Line from={[c, c, z + 0.3]} to={[c, c, z + item.h]} stroke="#0c0d0e" width={1.1} opacity={0.9} />
      <path className="of-light" d={`M${p.x - wide} ${p.y}L${p.x - wide * 2} ${p.y + 40}A${wide * 2} ${wide * 0.86} 0 0 0 ${p.x + wide * 2} ${p.y + 40}L${p.x + wide} ${p.y}Z`} fill="url(#of-down)" style={{ opacity: on * 0.34 }} />
      <g className="of-use"><ellipse cx={p.x} cy={p.y} rx={wide} ry={wide * 0.44} fill="#3b342c" /><ellipse className="of-light" cx={p.x} cy={p.y} rx={wide} ry={wide * 0.44} fill="#ffdca6" style={{ opacity: on }} />
      <path d={`M${p.x - wide} ${p.y}C${p.x - wide} ${p.y - 9} ${p.x - 5} ${p.y - 9} ${p.x - 3} ${p.y - 14}H${p.x + 3}C${p.x + 5} ${p.y - 9} ${p.x + wide} ${p.y - 9} ${p.x + wide} ${p.y}A${wide} ${wide * 0.44} 0 0 0 ${p.x - wide} ${p.y}Z`} fill="url(#of-metal)" /></g>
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
      <Drum x={0.2} y={0.2} z={h} r={0.1} r2={0.07} h={0.22} m={CLAY_POT} />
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
  // Contra la pared, machón de obra; entre dos estancias, zócalo macizo y vidrio encima.
  const pier = item.variant === 1 ? Math.min(0.9, len * 0.3) : 0, sill = item.variant === 2 ? 0.42 : 0;
  if (pier || sill) {
    const glass: Item = axis === 'y' ? { ...item, variant: 0, w: len - pier } : { ...item, variant: 0, d: len - pier };
    const shift = project(0, pier), rise = project(0, 0, sill);
    return (
      <>
        <g transform={`translate(${shift.x + rise.x} ${shift.y + rise.y})`}><Glass item={{ ...glass, h: h - sill }} /></g>
        {pier > 0 && <Wall item={{ ...item, d: pier, h: h + 0.12 }} />}
        {sill > 0 && <Wall item={{ ...item, h: sill }} />}
      </>
    );
  }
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

function Board({ item, dial }: { item: Item; dial: number }) {
  const { w, h } = item, z = item.z ?? 0.6, y = 0.085;
  const p = (u: number, v: number): Vec3 => [u * w, y, z + v * h];
  const quad = (u: number, v: number, du: number, dv: number) => path([p(u, v), p(u + du, v), p(u + du, v + dv), p(u, v + dv)]);
  const ink = (points: [number, number][], color: string, width = 1.3) => <path d={`M${points.map(([u, v]) => at(...p(u, v))).join('L')}`} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />;
  const accent = accentOf(item), dark = '#4a4f55';
  /** Nota adhesiva: su sombra, el papel, el borde pegado y dos líneas escritas. */
  const note = (u: number, v: number, c: string) => (
    <g key={`${u}${v}`}>
      <path d={quad(u + 0.006, v - 0.012, 0.09, 0.19)} fill="#0d0a09" opacity=".22" /><path d={quad(u, v, 0.09, 0.19)} fill={c} /><path d={quad(u, v + 0.155, 0.09, 0.035)} fill="#fff" opacity=".22" />
      {ink([[u + 0.018, v + 0.115], [u + 0.07, v + 0.115]], '#3b3530', 0.9)}{ink([[u + 0.018, v + 0.06], [u + 0.052, v + 0.06]], '#3b3530', 0.9)}
    </g>
  );
  const box = (u: number, v: number, c: string) => <><path d={quad(u, v, 0.12, 0.17)} fill={c} opacity=".28" />{ink([[u, v], [u + 0.12, v], [u + 0.12, v + 0.17], [u, v + 0.17], [u, v]], c, 1.5)}{ink([[u + 0.03, v + 0.085], [u + 0.09, v + 0.085]], dark, 1.1)}</>;
  /** Flecha con la punta en el último punto. `du`, `dv`: hacia dónde apunta. */
  const arrow = (points: [number, number][], du: number, dv: number) => {
    const [u, v] = points.at(-1)!;
    return <>{ink(points, dark)}<path d={path([p(u, v), p(u - du * 0.022 - dv * 0.014, v - dv * 0.05 - du * 0.028), p(u - du * 0.022 + dv * 0.014, v - dv * 0.05 + du * 0.028)])} fill={dark} stroke={dark} strokeWidth=".6" strokeLinejoin="round" /></>;
  };
  return (
    <>
      <Block z={z} w={w} d={0.08} h={h} m={METAL} />
      <path className="of-use" d={quad(0.02, 0.05, 0.96, 0.9)} fill="url(#of-board)" />
      {/* Título y, debajo, un proceso de tres pasos que vuelve a empezar */}
      {ink([[0.07, 0.86], [0.27, 0.86]], dark, 2)}{ink([[0.07, 0.79], [0.18, 0.79]], accent, 1.3)}
      {box(0.07, 0.5, accent)}{box(0.25, 0.5, '#4f7f95')}{box(0.43, 0.5, '#b58333')}
      {arrow([[0.195, 0.585], [0.24, 0.585]], 1, 0)}{arrow([[0.375, 0.585], [0.42, 0.585]], 1, 0)}
      {arrow([[0.49, 0.48], [0.49, 0.38], [0.13, 0.38], [0.13, 0.47]], 0, 1)}
      {/* Tres tareas; las dos primeras, hechas */}
      {[0.27, 0.19, 0.11].map((v, i) => <g key={v}>{i < 2 ? ink([[0.07, v], [0.08, v - 0.022], [0.1, v + 0.028]], '#5f8a63', 1.5) : <path d={quad(0.072, v - 0.022, 0.022, 0.045)} fill="none" stroke={dark} strokeWidth=".9" />}{ink([[0.125, v], [0.36 - i * 0.05, v]], '#8b8172', 1.2)}</g>)}
      {ink([[0.605, 0.1], [0.605, 0.9]], '#8b8172', 0.7)}
      {[note(0.64, 0.68, '#e0b663'), note(0.75, 0.695, '#d58d73'), note(0.86, 0.67, '#93b7a1'), note(0.64, 0.42, '#8fb0c6'), note(0.75, 0.435, '#e0b663'), note(0.86, 0.41, mix(accent, '#e7dccb', 0.35)), note(0.64, 0.16, '#93b7a1'), note(0.75, 0.175, '#c3a0bb')]}
      {/* El hueco libre: cada toque pega ahí una nota de otro color. */}
      {dial > 0 && <g key={dial} className="of-note">{note(0.86, 0.165, ['#e0b663', '#8fb0c6', '#d58d73', '#93b7a1'][dial % 4])}</g>}
      <Block x={w * 0.3} y={0.08} z={z - 0.02} w={w * 0.4} d={0.08} h={0.03} m={METAL} />
      {[['#b0694c', 0.36], ['#4f7f95', 0.42], ['#3a3d42', 0.48]].map(([c, u]) => <Line key={c} from={[w * (u as number), 0.13, z + 0.02]} to={[w * (u as number) + 0.13, 0.13, z + 0.02]} stroke={c as string} width={1.8} />)}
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
      <Binders x={0.14} y={0.12} z={h} colors={[mix(accentOf(item), '#3a322d', 0.15), '#cfc6b6', '#5b6d78', mix(accentOf(item), '#3a322d', 0.15), '#47484c'].slice(0, w > 1.6 ? 5 : 3)} />
      {/* En el Estudio, la maceta va junto a los archivadores: el otro extremo queda bajo el nombre del vecino. */}
      <Books x={item.variant === 1 ? w * 0.6 : w * 0.5} y={0.16} z={h} colors={['#7a4f3d', '#cfc6b6']} />
      <Sprig x={item.variant === 1 ? 0.84 : w - 0.24} y={d / 2} z={h} />
    </>
  );
}

/** Tabique macizo de yeso, con su remate y su rodapié. */
function Wall({ item }: { item: Item }) {
  const { w, d, h } = item;
  return (
    <>
      <Block w={w} d={d} h={h} m={{ t: '#66646a', l: '#454347', r: '#37363a', e: '#7d7a80' }} />
      <Pane axis="y" at={d} from={0} z={0} len={w} h={0.08} fill="#1b1c1f" />
      <Pane axis="x" at={w} from={0} z={0} len={d} h={0.08} fill="#151618" />
    </>
  );
}

/** Hueco de paso: marco negro, dintel y umbral. La hoja, de vidrio, queda recogida contra el marco. */
function Door({ item }: { item: Item }) {
  const { w, d, h, face } = item;
  const long = face === 'x' ? d : w, post = 0.07;
  const part = (from: number, len: number, z: number, height: number): Solid => (face === 'x' ? { x: -0.01, y: from, z, w: 0.07, d: len, h: height, m: METAL } : { x: from, y: -0.01, z, w: len, d: 0.07, h: height, m: METAL });
  return (
    <>
      <Sheet {...(face === 'x' ? { x: -0.14, y: post, w: 0.34, d: long - post * 2 } : { x: post, y: -0.14, w: long - post * 2, d: 0.34 })} fill="#d8a56c" opacity={0.16} />
      <Block {...part(0, post, 0, h)} />
      <Block {...part(long - post, post, 0, h)} />
      <Block {...part(0, long, h - 0.07, 0.07)} />
      <Pane axis={face === 'x' ? 'x' : 'y'} at={0.03} from={post} z={0.02} len={0.16} h={h - 0.1} fill="#cfe0e5" opacity={0.2} stroke="#0d0e10" />
    </>
  );
}

interface Touch { hands: boolean; dial: number; busy: boolean }
type Draw = (item: Item, power: Power, crew: readonly Crew[], touch: Touch) => ReactNode;
/** Lo que responde a un clic. La zona sensible de cada uno es su `.of-use`. */
const USABLE: ReadonlySet<ItemKind> = new Set<ItemKind>(['lamp', 'pendant', 'bar', 'board']);
const DRAW: Record<ItemKind, Draw> = {
  desk: (item, power) => <Desk item={item} power={power} />,
  backrest: (item) => <Backrest item={item} />,
  laptop: (item, power, crew, { hands }) => <Laptop item={item} power={power} crew={crew} hands={hands} />,
  chair: (item) => <Chair item={item} />,
  table: (item, power) => <Table item={item} lit={power !== 'off'} />,
  stool: (item) => <Stool item={item} />,
  pouf: (item) => <Pouf item={item} />,
  sofa: (item) => <Sofa item={item} long={item.w} />,
  armchair: (item) => <Sofa item={item} long={item.face === 'x' ? item.d : item.w} />,
  coffee: (item) => <Coffee item={item} />,
  bar: (item, _power, _crew, { busy }) => <Bar item={item} busy={busy} />,
  barback: (item) => <BarBack item={item} />,
  plant: (item) => <Plant item={item} />,
  planter: (item) => <Planter item={item} />,
  lamp: (item, _power, _crew, { dial }) => <FloorLamp item={item} dial={dial} />,
  pendant: (item, _power, _crew, { dial }) => <Pendant item={item} dial={dial} />,
  shelf: (item) => <Shelf item={item} />,
  glass: (item) => <Glass item={item} />,
  rail: (item) => <Glass item={item} />,
  screen: (item, power) => <Screen item={item} lit={power !== 'off'} />,
  board: (item, _power, _crew, { dial }) => <Board item={item} dial={dial} />,
  credenza: (item) => <Credenza item={item} />,
  arcade: (item, power, crew) => <Arcade item={item} power={power} crew={crew} />,
  pingpong: (item, power, crew) => <PingPong item={item} power={power} crew={crew} />,
  console: (item, power, crew) => <GameConsole item={item} power={power} crew={crew} />,
  boardgame: (item, power, crew) => <BoardGame item={item} power={power} crew={crew} />,
  wall: (item) => <Wall item={item} />,
  slats: (item) => <Slats item={item} />,
  art: (item) => <Art item={item} />,
  clock: (item) => <Clock item={item} />,
  menu: (item) => <Menu item={item} />,
  gameshelf: (item) => <GameShelf item={item} />,
  bench: (item) => <Bench item={item} />,
  door: (item) => <Door item={item} />,
};

interface FurnitureProps {
  item: Item;
  layer: number;
  power: Power;
  /** Quienes lo usan, como los escribe `crewKey`. */
  crew?: string;
  /** Portátil: su dueño tiene las manos en el teclado. */
  hands?: boolean;
  /** Veces que se ha tocado. */
  dial?: number;
  /** Cafetera: preparando uno. */
  busy?: boolean;
  onUse?: (item: Item) => void;
}

/** Un mueble en su sitio. Solo se vuelve a dibujar si cambia el plano, si se enciende o apaga, si lo tocan o si cambia quien lo usa. */
export const Furniture = memo(function Furniture({ item, layer, power, crew = '', hands = true, dial = 0, busy = false, onUse }: FurnitureProps) {
  const p = project(item.x, item.y), lamp = item.kind === 'lamp' || item.kind === 'pendant';
  return (
    <svg className="of-item" data-kind={item.kind} data-power={power === 'off' ? undefined : power} data-dial={(lamp ? dial % DIM.length : dial) || undefined} data-busy={busy ? '' : undefined}
      style={{ left: p.x, top: p.y, zIndex: layer }} aria-hidden="true" onClick={onUse && USABLE.has(item.kind) ? () => onUse(item) : undefined}>
      {DRAW[item.kind](item, power, readCrew(crew), { hands, dial, busy })}
    </svg>
  );
});
