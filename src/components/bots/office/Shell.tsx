/** Lo que no se mueve ni tapa a nadie: suelo de roble, paredes, ventanas, alfombras, sombras y luz. */
import { memo } from 'react';
import { SLAB } from '../../../lib/bots/office/camera';
import { at, path, project, roundedRect, type Vec3 } from '../../../lib/bots/office/iso';
import { hash, type Item, type ItemKind, type OfficePlan } from '../../../lib/bots/office/plan';
import { ACCENT, PLANKS, rugTone } from './materials';
import { Halo, Line, Pane, Sheet } from './solids';

/** Degradados compartidos por toda la escena. Sin filtros: las sombras y halos son relleno normal. */
export const OfficeDefs = memo(function OfficeDefs() {
  const stops = (list: [number, string, number][]) => list.map(([offset, color, opacity]) => <stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />);
  return (
    <svg className="of-defs" width="0" height="0" aria-hidden="true">
      <defs>
        <radialGradient id="of-warm">{stops([[0, '#ffc684', 0.5], [0.35, '#ffb873', 0.26], [0.7, '#ffae66', 0.08], [1, '#ffae66', 0]])}</radialGradient>
        <radialGradient id="of-cool">{stops([[0, '#a9e4ec', 0.5], [0.45, '#8fd3de', 0.2], [1, '#8fd3de', 0]])}</radialGradient>
        <linearGradient id="of-down" x1="0" y1="0" x2="0" y2="1">{stops([[0, '#ffd59b', 0.6], [0.5, '#ffc684', 0.18], [1, '#ffc684', 0]])}</linearGradient>
        <linearGradient id="of-display" x1="0" y1="0" x2="1" y2="1">{stops([[0, '#2c5a68', 1], [1, '#16303b', 1]])}</linearGradient>
        <linearGradient id="of-board" x1="0" y1="0" x2="1" y2="1">{stops([[0, '#e2dbcd', 1], [1, '#b9b1a2', 1]])}</linearGradient>
        <linearGradient id="of-shade" x1="0" y1="0" x2="1" y2="0">{stops([[0, '#e9b97c', 1], [0.42, '#ffe3b4', 1], [1, '#c98f55', 1]])}</linearGradient>
        <linearGradient id="of-metal" x1="0" y1="0" x2="1" y2="0">{stops([[0, '#24262a', 1], [0.35, '#3d4046', 1], [1, '#121315', 1]])}</linearGradient>
        <linearGradient id="of-glass-y" x1="0" y1="0" x2="1" y2="1">{stops([[0, '#d7e6ea', 0.2], [0.5, '#b9cdd4', 0.07], [1, '#a9bfc6', 0.1]])}</linearGradient>
        <linearGradient id="of-glass-x" x1="1" y1="0" x2="0" y2="1">{stops([[0, '#b9ccd2', 0.16], [0.5, '#a3b8c0', 0.05], [1, '#8fa5ad', 0.08]])}</linearGradient>
        <linearGradient id="of-wall-y" x1="0" y1="0" x2="0" y2="1">{stops([[0, '#34353a', 1], [0.6, '#3e3c3d', 1], [1, '#474140', 1]])}</linearGradient>
        <linearGradient id="of-wall-x" x1="0" y1="0" x2="0" y2="1">{stops([[0, '#45464a', 1], [0.6, '#504d4c', 1], [1, '#5a5250', 1]])}</linearGradient>
        <linearGradient id="of-dusk" x1="0" y1="0" x2="0" y2="1">{stops([[0, '#26374c', 1], [0.55, '#4b5b6d', 1], [0.82, '#a48268', 1], [1, '#c79a6c', 1]])}</linearGradient>
        <linearGradient id="of-slab" x1="0" y1="0" x2="0" y2="1">{stops([[0, '#3a3633', 1], [1, '#1c1a19', 1]])}</linearGradient>
        <linearGradient id="of-slab-x" x1="0" y1="0" x2="0" y2="1">{stops([[0, '#282523', 1], [1, '#131211', 1]])}</linearGradient>
      </defs>
    </svg>
  );
});

const PLANK = 0.5;
const area = ({ x, y, w, d }: { x: number; y: number; w: number; d: number }, inset = 0): Vec3[] => rect(x + inset, y + inset, w - inset * 2, d - inset * 2);
const rect = (x: number, y: number, w: number, d: number): Vec3[] => [[x, y, 0], [x + w, y, 0], [x + w, y + d, 0], [x, y + d, 0]];

/** Tablas a rompejuntas, agrupadas por tono: miles de baldosas en un puñado de trazados. */
function floorboards(w: number, d: number) {
  const shades: string[] = PLANKS.map(() => '');
  let seams = '', grain = '';
  for (let row = 0; row * PLANK < d - 1e-6; row++) {
    const y = row * PLANK, depth = Math.min(PLANK, d - y);
    seams += `M${at(0, y)}L${at(w, y)}`;
    for (let x = -(hash(`r${row}`) % 100) / 45, i = 0; x < w; i++) {
      const h = hash(`${row}:${i}`), len = 1.9 + (h % 90) / 55;
      const x0 = Math.max(0, x), x1 = Math.min(w, x + len);
      if (x1 > x0 + 1e-6) {
        shades[h % PLANKS.length] += path(rect(x0, y, x1 - x0, depth));
        if (x0 > 0) seams += `M${at(x0, y)}L${at(x0, y + depth)}`;
        if (x1 - x0 > 0.9 && depth === PLANK) {
          const v = 0.12 + ((h >>> 7) % 26) / 100, a = x0 + 0.12, b = x1 - 0.12, bend = (((h >>> 12) % 10) - 5) / 90;
          grain += `M${at(a, y + v)}Q${at((a + b) / 2, y + v + bend)} ${at(b, y + v)}`;
          if (h % 3 === 0) grain += `M${at(a + 0.2, y + v + 0.09)}Q${at((a + b) / 2, y + v + 0.09 + bend * 1.6)} ${at(b - 0.35, y + v + 0.08)}`;
        }
      }
      x += len;
    }
  }
  return { shades, seams, grain };
}

/** Huella real de cada mueble (la de su caja sirve para ordenar y a veces es solo el respaldo). */
const FOOT: Partial<Record<ItemKind, (i: Item) => [number, number, number, number, number]>> = {
  desk: (i) => [0, 0, i.w, i.d, 0.05],
  chair: () => [0.02, 0.05, 0.56, 0.62, 0.24],
  stool: (i) => [i.w / 2 - 0.2, 0.16, 0.4, 0.4, 0.2],
  pouf: (i) => [0, 0.08, i.w, i.w, 0.33],
  sofa: (i) => [0, 0, i.w, 1.04, 0.14],
  armchair: (i) => [0, 0, i.w, 1.04, 0.14],
  table: (i) => [0, 0, i.w, i.d, 0.3],
  coffee: (i) => [0, 0, i.w, i.d, 0.36],
  plant: (i) => [0.08, 0.08, i.w - 0.16, i.d - 0.16, 0.3],
  bar: (i) => [0, 0, i.w, i.d, 0.04],
  shelf: (i) => [0, 0, i.w, i.d, 0.04],
  credenza: (i) => [0, 0, i.w, i.d, 0.04],
  planter: (i) => [0, 0, i.w, i.d, 0.04],
  lamp: (i) => [0.04, 0.04, i.w - 0.08, i.d - 0.08, 0.2],
  arcade: (i) => [0, 0, i.w, i.d, 0.04],
  pingpong: (i) => [0.05, 0.05, i.w - 0.1, i.d - 0.1, 0.05],
  console: (i) => [0, 0, i.w, i.d, 0.04],
  gameshelf: (i) => [0, 0, i.w, i.d, 0.04],
  bench: (i) => [0, 0, i.w, i.d, 0.06],
  boardgame: (i) => [0.02, 0.02, i.w - 0.04, i.d - 0.04, 0.48],
};

/** Sombra blanda de contacto: tres huellas cada vez mayores, desplazadas en contra de la luz. */
function shadows(items: readonly Item[]) {
  const rings = ['', '', ''];
  for (const item of items) {
    const foot = FOOT[item.kind]?.(item);
    if (!foot) continue;
    const [x, y, w, d, r] = foot, lift = Math.min(0.3, item.h * 0.26);
    rings.forEach((_, i) => {
      const grow = -0.02 + i * 0.09;
      rings[i] += path(roundedRect(item.x + x - grow + lift * 0.8, item.y + y - grow + lift * 0.35, w + grow * 2, d + grow * 2, r + 0.05 + i * 0.09, 3).map(([px, py]): Vec3 => [px, py, 0]));
    });
  }
  return rings;
}

/** Baldosa a tresbolillo de la Cafetería: un solo trazado sobre el tono base. */
function Tiles({ x, y, w, d }: { x: number; y: number; w: number; d: number }) {
  const size = 0.62;
  let light = '', joints = '';
  for (let r = 0; r * size < d; r++) {
    const y0 = y + r * size, y1 = Math.min(y + d, y0 + size);
    joints += `M${at(x, y0)}L${at(x + w, y0)}`;
    for (let c = 0; c * size < w; c++) {
      const x0 = x + c * size, x1 = Math.min(x + w, x0 + size);
      if (r === 0) joints += `M${at(x0, y)}L${at(x0, y + d)}`;
      if ((r + c) % 2) light += path([[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]]);
    }
  }
  return <><path d={path(area({ x, y, w, d }))} fill="#4b4642" /><path d={light} fill="#57514b" /><path d={joints} fill="none" stroke="#322e2b" strokeWidth=".8" strokeOpacity=".8" /></>;
}

/** Suelo propio de cada estancia: se lee dónde empieza y acaba aun sin mirar los tabiques. */
function ZoneFloors({ plan }: { plan: OfficePlan }) {
  return (
    <>
      {plan.commons.map((zone) => (zone.zone === 'cafe'
        ? <Tiles key="cafe" {...zone} />
        : <g key="games"><path d={path(area(zone))} fill="#2b2f38" /><path d={path(area(zone, 0.18))} fill="none" stroke="#6a7688" strokeWidth="1" strokeOpacity=".35" /></g>))}
      {plan.rooms.map((room) => <path key={room.id} d={path(area(room))} fill={ACCENT[room.accent]} opacity=".09" />)}
    </>
  );
}

function Window({ side, from, len, wall }: { side: 'x' | 'y'; from: number; len: number; wall: number }) {
  const z = 0.55, h = wall - 0.95;
  // La pared izquierda es el plano `x = 0`, así que se recorre a lo largo de `y`, y al revés.
  const axis = side;
  const p = (u: number, v: number): Vec3 => (axis === 'y' ? [from + u * len, 0, z + v * h] : [0, from + u * len, z + v * h]);
  return (
    <g>
      <Pane axis={axis} at={0} from={from - 0.06} z={z - 0.06} len={len + 0.12} h={h + 0.12} fill="#111214" />
      <Pane axis={axis} at={0} from={from} z={z} len={len} h={h} fill="url(#of-dusk)" />
      <path d={path([p(0.1, 1), p(0.3, 1), p(0.12, 0), p(0, 0), p(0, 0.45)])} fill="#fff" opacity=".07" />
      <g stroke="#111214" strokeWidth="1.8">
        {[1 / 3, 2 / 3].map((u) => <path key={u} d={`M${at(...p(u, 0))}L${at(...p(u, 1))}`} />)}
        <path d={`M${at(...p(0, 0.68))}L${at(...p(1, 0.68))}`} />
      </g>
      <Pane axis={axis} at={0} from={from - 0.1} z={z - 0.1} len={len + 0.2} h={0.05} fill="#5e5047" />
    </g>
  );
}

/** Sol bajo que entra por una ventana: tres paños en diagonal, los de sus hojas, que se apagan al alejarse de la pared. */
function Beam({ side, from, len, id }: { side: 'x' | 'y'; from: number; len: number; id: string }) {
  const reach = 3.3, drift = 1.5;
  const p = (u: number, out: number): Vec3 => { const v = from + u * len + drift * (out / reach); return side === 'x' ? [out, v, 0] : [v, out, 0]; };
  // El degradado avanza en perpendicular a la pared, en pantalla.
  const a = project(...p(0.5, 0.1)), run = 92, dir = side === 'x' ? 1 : -1;
  return (
    <>
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={a.x} y1={a.y} x2={a.x + dir * run * 0.447} y2={a.y + run * 0.894}>
        <stop offset="0" stopColor="#ffd2a0" stopOpacity=".2" /><stop offset=".5" stopColor="#f3c6a0" stopOpacity=".1" /><stop offset="1" stopColor="#d9bfae" stopOpacity="0" />
      </linearGradient>
      <path d={[0, 1, 2].map((i) => path([p(i / 3 + 0.02, 0.1), p((i + 1) / 3 - 0.02, 0.1), p((i + 1) / 3 - 0.02, reach), p(i / 3 + 0.02, reach)])).join('')} fill={`url(#${id})`} />
    </>
  );
}

export const OfficeShell = memo(function OfficeShell({ plan }: { plan: OfficePlan }) {
  const { w, d, wall } = plan;
  const boards = floorboards(w, d);
  const rings = shadows(plan.items);
  const cap = 0.16;
  return (
    <svg className="of-shell" aria-hidden="true">
      {/* Sombra del edificio y canto del forjado */}
      {[0.1, 0.4, 0.8, 1.25, 1.75].map((s) => <path key={s} d={path(roundedRect(-s * 0.3, -s * 0.3, w + s * 1.1, d + s * 1.1, s, 4).map(([x, y]): Vec3 => [x, y, -SLAB - 0.12]))} fill="#000" opacity=".07" />)}
      <path d={path([[0, d, 0], [w, d, 0], [w, d, -SLAB], [0, d, -SLAB]])} fill="url(#of-slab)" />
      <path d={path([[w, d, 0], [w, 0, 0], [w, 0, -SLAB], [w, d, -SLAB]])} fill="url(#of-slab-x)" />
      {/* Canto de madera sobre el hormigón: da la escala del corte */}
      <path d={path([[0, d, 0], [w, d, 0], [w, d, -0.12], [0, d, -0.12]])} fill="#5b4332" />
      <path d={path([[w, d, 0], [w, 0, 0], [w, 0, -0.12], [w, d, -0.12]])} fill="#3d2d22" />
      <Line from={[0, d, -0.13]} to={[w, d, -0.13]} stroke="#0c0a09" width={0.9} opacity={0.7} />
      <Line from={[w, d, -0.13]} to={[w, 0, -0.13]} stroke="#0c0a09" width={0.9} opacity={0.7} />

      {boards.shades.map((shade, i) => <path key={i} d={shade} fill={PLANKS[i]} />)}
      <path d={boards.grain} fill="none" stroke="#2f2219" strokeWidth=".7" strokeOpacity=".5" />
      <path d={boards.seams} fill="none" stroke="#2a1e17" strokeWidth=".9" strokeOpacity=".75" />
      <ZoneFloors plan={plan} />
      <Line from={[0, d, 0]} to={[w, d, 0]} stroke="#8d6d53" width={1.2} opacity={0.8} />
      <Line from={[w, d, 0]} to={[w, 0, 0]} stroke="#6b513e" width={1.2} opacity={0.8} />

      {/* Paredes de yeso y su encuentro con el suelo */}
      <path d={path([[0, 0, 0], [w, 0, 0], [w, 0, wall], [0, 0, wall]])} fill="url(#of-wall-y)" />
      <path d={path([[0, 0, 0], [0, d, 0], [0, d, wall], [0, 0, wall]])} fill="url(#of-wall-x)" />
      <path d={path([[0, 0, wall], [w, 0, wall], [w, -cap, wall], [-cap, -cap, wall], [-cap, d, wall], [0, d, wall]])} fill="#66646a" />
      <path d={path([[w, 0, 0], [w, -cap, 0], [w, -cap, wall], [w, 0, wall]])} fill="#1d1d20" />
      <path d={path([[0, d, 0], [-cap, d, 0], [-cap, d, wall], [0, d, wall]])} fill="#2e2d30" />
      <Line from={[0, 0, 0]} to={[0, 0, wall]} stroke="#232326" width={1.2} opacity={0.8} />
      <Pane axis="y" at={0} from={0} z={0} len={w} h={0.09} fill="#17181a" />
      <Pane axis="x" at={0} from={0} z={0} len={d} h={0.09} fill="#1c1d20" />
      {[0.5, 0.26, 0.1].map((s, i) => <g key={s} fill="#0d0a09" opacity=".13"><path d={path(rect(0, 0, w, s))} /><path d={path(rect(0, 0, s * (1 - i * 0.1), d))} /></g>)}
      {plan.windows.map((win, i) => <Window key={i} {...win} wall={wall} />)}
      {plan.rugs.map((rug, i) => {
        const fill = rug.tone === 'wool' ? '#6a6159' : rug.tone === 'stone' ? '#3d3632' : rug.tone === 'mat' ? '#4b433d' : rugTone(rug.tone);
        // Tapete bajo la silla: fino y sin cenefa, solo marca el puesto.
        if (rug.tone === 'mat') return <Sheet key={i} {...rug} fill={fill} opacity={0.75} stroke="#6b6058" />;
        return (
          <g key={i}>
            <Sheet {...rug} x={rug.x + 0.04} y={rug.y + 0.05} fill="#0d0a09" opacity={0.3} />
            <Sheet {...rug} fill={fill} />
            <Sheet x={rug.x + 0.14} y={rug.y + 0.14} w={rug.w - 0.28} d={rug.d - 0.28} r={Math.max(0.05, rug.r - 0.1)} fill="none" stroke={rug.tone === 'stone' ? '#57504a' : '#efe3cf'} opacity={rug.tone === 'stone' ? 0.45 : 0.2} />
          </g>
        );
      })}
      {plan.windows.map((win, i) => <Beam key={i} {...win} id={`of-beam-${i}`} />)}
      {rings.map((ring, i) => <path key={i} d={ring} fill="#0a0706" opacity=".17" />)}
      {plan.glows.map((glow, i) => <Halo key={i} x={glow.x} y={glow.y} r={glow.r} opacity={0.62 * glow.k} />)}
    </svg>
  );
});
