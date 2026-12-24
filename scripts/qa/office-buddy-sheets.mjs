#!/usr/bin/env node
// Hojas de contacto del <Buddy> de la Oficina, pintadas con los componentes reales y sin arrancar la aplicación:
//   hoja-1-vistas.png  8 especies × 4 orientaciones × (6 accesorios + 5 expresiones), con el <Buddy> frontal de referencia.
//   hoja-2-poses.png   8 especies × 4 orientaciones × 14 posturas, con lo que llevan en la mano.
//   hoja-3-gestos.png  8 especies × 4 orientaciones × fases del turno y gestos de un momento.
// Cada celda lleva su propio prefijo de IDs: sin él, todos los SVG de la página usarían los degradados del primero.
// node scripts/qa/office-buddy-sheets.mjs [carpeta] [--lupa=egg,wave] [--guias]
//   --lupa: además, esas especies en grande, y `lupa-<especie>.png` con la cara de cerca en cada expresión.
//   --guias: `lupa-<especie>-guias.png`, la misma lupa con el eje de los ojos trazado y el desvío medido de nariz y boca.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { launchBrowser } from './_browser.mjs';

const args = process.argv.slice(2);
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/1038-bloque-b3');
const zoomed = args.find((a) => a.startsWith('--lupa='))?.slice(7).split(',') ?? [];
const guides = args.includes('--guias');
const tmp = resolve('output/office-sheets');
mkdirSync(out, { recursive: true });
mkdirSync(tmp, { recursive: true });
process.env.NODE_ENV = 'production';
writeFileSync(resolve(tmp, 'entry.ts'), `
export { createElement } from 'react';
export { renderToStaticMarkup } from 'react-dom/server';
export { Buddy } from '../../src/components/bots/Buddy';
export { OfficeBuddy } from '../../src/components/bots/office/OfficeBuddy';
export * from '../../src/lib/bots/buddy';
`);
await build({ configFile: false, root: process.cwd(), logLevel: 'error', publicDir: false, build: { ssr: resolve(tmp, 'entry.ts'), outDir: resolve(tmp, 'out'), emptyOutDir: true, minify: false, rollupOptions: { output: { entryFileNames: 'entry.mjs' } } } });
const { createElement, renderToStaticMarkup, Buddy, OfficeBuddy, BUDDY_SHAPES, BUDDY_DETAILS } = await import(pathToFileURL(resolve(tmp, 'out/entry.mjs')).href);

const VIEWS = ['se', 'sw', 'nw', 'ne'];
const POSES = ['rest', 'walk', 'type', 'think', 'ask', 'fail', 'present', 'joystick', 'pad', 'paddle', 'board', 'cup', 'book', 'chat'];
const GESTURES = ['think', 'scan', 'await', 'cheer', 'oops', 'sip', 'stretch', 'peek', 'hello', 'nod'];
const COLOR = { circle: 'lagoon', capsule: 'bone', arch: 'coral', pebble: 'mustard', egg: 'jade', clover: 'plum', triangle: 'olive', wave: 'indigo' };
/** En la hoja de poses, cada especie con un accesorio distinto: la bufanda, en las tres que más lo ponen a prueba. */
const WEARS = { circle: 'cheeks', capsule: 'none', arch: 'antenna', pebble: 'tuft', egg: 'none', clover: 'cheeks', triangle: 'none', wave: 'cheeks' };
/** Expresión y la postura con la que se ve en la Oficina. */
const MOODS = [['working', 'type'], ['waiting', 'ask'], ['error', 'fail'], ['walking', 'walk'], ['paused', 'rest']];

let cells = 0;
const draw = (type, props) => renderToStaticMarkup(createElement(type, props), { identifierPrefix: `c${cells++}x` });
const look = (shape, detail) => ({ v: 1, shape, color: COLOR[shape], detail });
const cell = (html, cap = '') => `<figure>${html}<figcaption>${cap}</figcaption></figure>`;

function sheet(kind, shapes, size) {
  const block = (shape) => {
    const rows = VIEWS.map((facing, i) => {
      const bot = (detail, mood, pose, cap) => cell(draw(OfficeBuddy, { avatar: look(shape, detail), size, mood, facing, pose }), i ? '' : cap);
      const line = kind === 'vistas'
        ? [cell(i ? '' : draw(Buddy, { avatar: look(shape, 'none'), size }), i ? '' : 'frontal'), ...BUDDY_DETAILS.map((d) => bot(d, 'idle', 'rest', d)), ...MOODS.map(([mood, pose]) => bot(WEARS[shape], mood, pose, mood))]
        : (kind === 'gestos' ? GESTURES : POSES).map((pose) => bot(WEARS[shape], { type: 'working', think: 'working', scan: 'working', await: 'working', oops: 'error', ask: 'waiting', fail: 'error', walk: 'walking' }[pose] ?? 'idle', pose, pose));
      return `<div class="row"><b>${facing}</b>${line.join('')}</div>`;
    });
    return `<section><h2>${shape}</h2>${rows.join('')}</section>`;
  };
  return `<!doctype html><style>
    body{margin:0;padding:10px;background:#4b3c30;color:#eadfce;font:10px system-ui;display:inline-grid;grid-template-columns:repeat(${shapes.length > 1 ? 2 : 1},auto);gap:10px 22px}
    h2{margin:0;font-size:12px}.row{display:flex;align-items:center}.row b{width:18px}
    figure{margin:0;width:${size * 1.14}px;height:${size * 1.14 + 10}px;display:grid;justify-items:center;align-content:end}figcaption{height:10px;opacity:.7}
    .buddy{overflow:visible;display:block}</style>${shapes.map(block).join('')}`;
}

/** La cara de cerca: el <Buddy> frontal en cada expresión y, debajo, sus dos vistas de tres cuartos. */
function faces(shape, size) {
  const moods = [['idle', 'rest'], ...MOODS];
  const avatar = look(shape, 'none');
  const row = (label, bot) => `<div class="row"><b>${label}</b>${moods.map(([mood, pose]) => cell(bot(mood, pose), mood === 'idle' ? 'none' : mood)).join('')}</div>`;
  return `<!doctype html><style>
    body{margin:0;padding:10px;background:#4b3c30;color:#eadfce;font:13px system-ui;display:inline-block}
    .row{display:flex;align-items:center}.row b{width:52px}
    figure{margin:0 6px 8px;display:grid;justify-items:center}figcaption{height:18px;opacity:.8}
    .buddy{display:block}</style>${row('frontal', (mood) => draw(Buddy, { avatar, size, mood }))}${['se', 'sw'].map((facing) => row(facing, (mood, pose) => draw(OfficeBuddy, { avatar, size, mood, facing, pose }))).join('')}`;
}

/** Traza el eje de los ojos en cada figura y escribe cuánto se apartan de él la nariz y la boca, en unidades del lienzo de 64. */
function trace() {
  const worst = { nariz: 0, boca: 0 };
  for (const svg of document.querySelectorAll('svg.buddy')) {
    const space = svg.querySelector('[data-part="eyes"]');
    const inverse = space.getScreenCTM().inverse();
    const mid = (nodes) => {
      const xs = nodes.map((el) => { const b = el.getBBox(); return new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(inverse.multiply(el.getScreenCTM())).x; });
      return xs.reduce((a, b) => a + b, 0) / xs.length;
    };
    const axis = mid([...svg.querySelectorAll('[data-eye]')]);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.setAttribute('d', `M${axis} 8 V48`);
    line.setAttribute('style', 'stroke:#00e5ff;stroke-width:.3;fill:none');
    space.append(line);
    const nose = [...svg.querySelectorAll('[data-nose] > *')];
    if (!nose.length) continue;
    const off = { nariz: mid(nose) - axis, boca: mid([...svg.querySelectorAll('[data-mouth]')]) - axis };
    for (const key in off) worst[key] = Math.max(worst[key], Math.abs(off[key]));
    svg.nextElementSibling.textContent += ` · nariz ${off.nariz.toFixed(2)} · boca ${off.boca.toFixed(2)}`;
  }
  return worst;
}

const browser = await launchBrowser();
try {
  const jobs = [['vistas', BUDDY_SHAPES, 72, 'hoja-1-vistas'], ['poses', BUDDY_SHAPES, 72, 'hoja-2-poses'], ['gestos', BUDDY_SHAPES, 72, 'hoja-3-gestos'], ...zoomed.flatMap((shape) => [['vistas', [shape], 120, `lupa-vistas-${shape}`], ['poses', [shape], 120, `lupa-poses-${shape}`], ['cara', [shape], 220, `lupa-${shape}`], ...(guides ? [['cara', [shape], 220, `lupa-${shape}-guias`]] : [])])];
  await Promise.all(jobs.map(async ([kind, shapes, size, name]) => {
    const page = await browser.newPage({ deviceScaleFactor: shapes.length > 1 ? 1.5 : 1 });
    await page.setContent(kind === 'cara' ? faces(shapes[0], size) : sheet(kind, shapes, size));
    if (name.endsWith('-guias')) console.log(name, 'desvío máximo', JSON.stringify(await page.evaluate(trace)));
    const box = await page.locator('body').boundingBox();
    await page.setViewportSize({ width: Math.ceil(box.width), height: Math.ceil(box.height) });
    await page.screenshot({ path: resolve(out, `${name}.png`) });
    await page.close();
    console.log(`${name}.png`);
  }));
  console.log(`${cells} figuras en ${out}`);
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
