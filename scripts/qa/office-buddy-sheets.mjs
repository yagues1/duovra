#!/usr/bin/env node
// Hojas de contacto del <Buddy> de la Oficina, pintadas con los componentes reales y sin arrancar la aplicación:
//   hoja-1-vistas.png  8 especies × 4 orientaciones × (6 accesorios + 5 expresiones), con el <Buddy> frontal de referencia.
//   hoja-2-poses.png   8 especies × 4 orientaciones × 14 posturas, con lo que llevan en la mano.
// Cada celda lleva su propio prefijo de IDs: sin él, todos los SVG de la página usarían los degradados del primero.
// node scripts/qa/office-buddy-sheets.mjs [carpeta] [--lupa=egg,wave]   (--lupa: además, esas especies en grande)
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { launchBrowser } from './_browser.mjs';

const args = process.argv.slice(2);
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/1038-bloque-b3');
const zoomed = args.find((a) => a.startsWith('--lupa='))?.slice(7).split(',') ?? [];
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
        : POSES.map((pose) => bot(WEARS[shape], { type: 'working', think: 'working', ask: 'waiting', fail: 'error', walk: 'walking' }[pose] ?? 'idle', pose, pose));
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

const browser = await launchBrowser();
try {
  const jobs = [['vistas', BUDDY_SHAPES, 72, 'hoja-1-vistas'], ['poses', BUDDY_SHAPES, 72, 'hoja-2-poses'], ...zoomed.flatMap((shape) => [['vistas', [shape], 120, `lupa-vistas-${shape}`], ['poses', [shape], 120, `lupa-poses-${shape}`]])];
  await Promise.all(jobs.map(async ([kind, shapes, size, name]) => {
    const page = await browser.newPage({ deviceScaleFactor: shapes.length > 1 ? 1.5 : 1 });
    await page.setContent(sheet(kind, shapes, size));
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
