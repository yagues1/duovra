#!/usr/bin/env node
// Bloque 3 de la 1.0.39 en la aplicación real con el IPC simulado (?mock), en Chrome headless:
//   general: la Oficina entera a 1440, 980 y 760 px en ES y EN, sin globos nativos ni desborde.
//   zonas: un plano cercano de cada estancia (Estudio, salas de los tres caracteres llenas, Cafetería y Sala de juegos). Mide
//   que ninguna lámpara colgante tape una cabeza, un nombre ni el rótulo de la sala.
//   brazos: mosaico de quienes teclean de espaldas (`ne` y `nw`), de las ocho especies, en escritorio y en mesa.
//   quieto: con la ventana en segundo plano o con movimiento reducido, el vapor de la cafetera no se mueve.
// Datos sintéticos: no invoca proveedores.
// node scripts/qa/block-3-1039.mjs [carpeta] [--solo=general,zonas,brazos,quieto] [--zona=estudio,cafe,juegos,atelier] [--sin-build] [--puerto=14771]
// Para repartirla: primero `--solo-build` y después varias a la vez con `--sin-build`, `--solo` y otro `--puerto`.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { launchBrowser, own, workers } from './_browser.mjs';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1].split(',');
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/1039-bloque-3');
mkdirSync(out, { recursive: true });
const port = Number(opt('puerto')?.[0] ?? 14771), origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-block-3-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
if (args.includes('--solo-build')) process.exit(0);
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();
const failures = [];

/** Abre la Oficina con esa plantilla, a la densidad pedida. */
async function office(scene, { density = 4, motion = 'reduce', lang = 'es', width = 1440 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: density, reducedMotion: motion });
  const page = await context.newPage();
  page.on('pageerror', (e) => failures.push(`${scene}: ${e.message}`));
  await page.goto(`${origin}/?mock&lang=${lang}&bots=${scene}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('.dock').getByRole('button', { name: 'Bots', exact: true }).click({ timeout: 20000 });
  await page.locator('.office').waitFor();
  await page.waitForTimeout(1200);
  return page;
}

/** Recorte de una parte de la planta (en baldosas) con su pared del fondo. */
const areaClip = ([area, high]) => {
  const v = document.querySelector('.office').getBoundingClientRect(), m = new DOMMatrix(getComputedStyle(document.querySelector('.office-world')).transform);
  const at = (x, y, z) => ({ x: v.left + ((x - y) * 32) * m.a + m.e, y: v.top + ((x + y) * 16 - z * 38) * m.a + m.f });
  const { x, y, w, d } = area, p = [at(x, y, high), at(x + w, y, high), at(x, y + d, high), at(x + w, y, 0), at(x, y + d, 0), at(x + w, y + d, 0)];
  const pad = 8, left = Math.max(v.left, Math.min(...p.map((q) => q.x)) - pad), top = Math.max(v.top, Math.min(...p.map((q) => q.y)) - pad);
  return { x: left, y: top, width: Math.min(v.right, Math.max(...p.map((q) => q.x)) + pad) - left, height: Math.min(v.bottom, Math.max(...p.map((q) => q.y)) + pad) - top };
};
/** Estancias según sus rótulos, que llevan su sitio en `data-stick`; el Estudio va desde la pared izquierda hasta la cafetería o los juegos. */
const areas = () => {
  const read = (el) => { const [x, y, w, d] = el.dataset.stick.split(' ').map(Number); return { x, y, w, d }; };
  const [cafe, games] = ['.of-zone:has(.lucide-coffee)', '.of-zone:has(.lucide-gamepad-2)'].map((s) => read(document.querySelector(s)));
  const rooms = [...document.querySelectorAll('.of-room')].map(read), top = rooms.length ? Math.max(...rooms.map((r) => r.y + r.d)) : 0;
  return { cafe, juegos: games, salas: rooms, estudio: { x: 0, y: top, w: games.x, d: games.y + games.d - top } };
};

/** Lámparas que tapan la cabeza de alguien, su nombre o el rótulo de una sala. */
const covered = () => {
  const box = (el) => el.getBoundingClientRect(), hits = [];
  const heads = [...document.querySelectorAll('.of-bot [data-head]')].map((el) => ['la cabeza de ' + el.closest('[data-bot]').dataset.bot, box(el), Number(el.closest('.of-bot').style.zIndex)]);
  const labels = [...document.querySelectorAll('.of-tag > span, .of-room-btn')].filter((el) => el.checkVisibility({ opacityProperty: true })).map((el) => [`«${el.textContent}»`, box(el), Infinity]);
  for (const lamp of document.querySelectorAll('.of-item[data-kind=pendant]')) {
    // La pantalla y la bombilla; el haz es luz y el cable, un trazo fino.
    const shade = [...lamp.children].filter((c) => c.matches('ellipse') || c.getAttribute('fill') === 'url(#of-metal)').map(box);
    for (const [what, r, layer] of [...heads, ...labels]) for (const s of shade) {
      if (layer !== Infinity && layer > Number(lamp.style.zIndex)) continue;
      const w = Math.min(s.right, r.right) - Math.max(s.left, r.left), h = Math.min(s.bottom, r.bottom) - Math.max(s.top, r.top);
      if (w > 1 && h > 1) { hits.push(`una lámpara tapa ${what}`); break; }
    }
  }
  return [...new Set(hits)];
};

const audit = (page) => page.evaluate(() => [
  ...(document.documentElement.scrollWidth > innerWidth ? ['la ventana desborda'] : []),
  ...[...document.querySelectorAll('#root [title], dialog [title], .office title')].filter((el) => el.tagName !== 'IFRAME').map((el) => `title en ${el.className}`),
]);

async function general(lang, width) {
  for (const scene of ['oficina-grande', 'oficina-descanso']) {
    const page = await office(scene, { density: 2, lang, width });
    assert.deepEqual(await audit(page), [], scene);
    await page.screenshot({ path: resolve(out, `general-${scene.slice(8)}-${width}-${lang}.png`) });
    await page.context().close();
  }
}

async function zona(name) {
  const scene = ['briefing', 'strategy', 'atelier'].includes(name) ? `oficina-mesa-${name}` : name === 'estudio' ? 'oficina-grande' : 'oficina-descanso';
  const page = await office(scene, { density: 4 });
  const all = await page.evaluate(areas), area = all[name] ?? all.salas[0];
  // Se lleva la estancia al centro con las flechas: en el encuadre inicial su esquina puede quedar fuera.
  await page.locator('.office-view').focus();
  const off = await page.evaluate(([{ x, y, w, d }]) => {
    const v = document.querySelector('.office').getBoundingClientRect(), m = new DOMMatrix(getComputedStyle(document.querySelector('.office-world')).transform), cx = x + w / 2, cy = y + d / 2;
    return { x: (cx - cy) * 32 * m.a + m.e - v.width / 2, y: ((cx + cy) * 16 - 38) * m.a + m.f - v.height / 2 };
  }, [area]);
  for (const [delta, more, less] of [[off.x, 'ArrowRight', 'ArrowLeft'], [off.y, 'ArrowDown', 'ArrowUp']]) for (let i = 0; i < Math.round(Math.abs(delta) / 90); i++) await page.keyboard.press(delta > 0 ? more : less);
  await page.waitForTimeout(500);
  const clip = await page.evaluate(areaClip, [area, area.y < 0.1 ? 2.9 : 1.9]);
  await page.screenshot({ path: resolve(out, `zona-${name}.png`), clip });
  assert.deepEqual(await page.evaluate(covered), [], name);
  // Sin nadie, para ver entera la decoración.
  await page.addStyleTag({ content: '.of-bot, .of-over { visibility: hidden !important; }' });
  await page.screenshot({ path: resolve(out, `zona-${name}-vacia.png`), clip });
  await page.context().close();
}

const SHAPES = ['circle', 'arch', 'clover', 'egg', 'capsule', 'pebble', 'triangle', 'wave'];
/** Mosaico de cada especie tecleando de espaldas: escritorio (`ne`), mesa larga (`ne`) y cabecera (`nw`). */
const cells = new Map();
async function brazos(shape) {
  for (const [scene, faces] of [[`oficina-grande-${shape}`, ['ne']], [`oficina-mesa-strategy-${shape}`, ['nw', 'ne']]]) {
    const page = await office(scene, { density: 4 });
    for (const face of faces) {
      const r = await page.locator(`[data-bot]:has([data-facing=${face}][data-pose=type])`).first().boundingBox();
      assert.ok(r, `${scene} ${face}: nadie teclea`);
      cells.set(`${shape} ${face} ${faces.length > 1 ? 'mesa' : 'escritorio'}`, (await page.screenshot({ clip: { x: r.x - r.width * .3, y: r.y - r.height * .1, width: r.width * 1.6, height: r.height * 1.2 } })).toString('base64'));
    }
    await page.context().close();
  }
}
async function mosaico() {
  const context = await browser.newContext({ viewport: { width: 1900, height: 900 } }), page = await context.newPage();
  await page.setContent(`<body style="margin:0;background:#101113;color:#ddd;font:13px sans-serif;display:grid;grid-template-columns:repeat(6,1fr);gap:6px;padding:6px">${[...cells].sort(([a], [b]) => a.localeCompare(b)).map(([name, png]) => `<figure style="margin:0"><img style="width:100%;display:block" src="data:image/png;base64,${png}"><figcaption>${name}</figcaption></figure>`).join('')}</body>`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: resolve(out, 'brazos-espaldas.png'), fullPage: true });
  await context.close();
}

/** El vapor de la cafetera: se mueve con la ventana delante, se detiene detrás y no existe como animación con movimiento reducido. */
async function quieto() {
  const states = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('.of-item[data-kind=bar]')).map((a) => a.playState));
  const page = await office('oficina', { density: 1, motion: 'no-preference' });
  await page.evaluate(() => document.documentElement.removeAttribute('data-away'));
  const front = await states(page);
  assert.ok(front.length && front.every((s) => s === 'running'), `delante: ${front}`);
  await page.evaluate(() => document.documentElement.setAttribute('data-away', ''));
  assert.ok((await states(page)).every((s) => s === 'paused'), 'detrás debería estar en pausa');
  await page.context().close();
  const calm = await office('oficina', { density: 1 });
  assert.deepEqual(await states(calm), []);
  await calm.context().close();
}

const jobs = [
  ...['estudio', 'briefing', 'strategy', 'atelier', 'cafe', 'juegos'].filter((z) => !opt('zona') || opt('zona').includes(z)).map((z) => ['zonas', z, () => zona(z)]),
  ...['es', 'en'].flatMap((lang) => [1440, 980, 760].map((width) => ['general', `${lang} ${width}`, () => general(lang, width)])),
  ...SHAPES.map((shape) => ['brazos', shape, () => brazos(shape)]),
  ['quieto', '', quieto],
].filter(([name]) => !opt('solo') || opt('solo').includes(name));

try {
  await Promise.all(workers(4).map(async () => {
    while (jobs.length) {
      const [name, what, run] = jobs.shift();
      let ok = true;
      await run().catch((e) => { ok = false; failures.push(`${name} ${what}: ${e.message.split('\n').slice(0, 12).join('\n')}`); });
      console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${what}`);
    }
  }));
  if (cells.size) await mosaico();
  if (failures.length) console.log(failures.map((f) => `FAIL ${f}`).join('\n'));
  if (failures.length) process.exitCode = 1;
  console.log('Capturas en', out);
} finally {
  await browser.close();
  await server.close();
}
