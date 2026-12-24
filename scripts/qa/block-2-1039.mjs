#!/usr/bin/env node
// Bloque 2 de la 1.0.39 en la aplicación real con el IPC simulado (?mock), en Chrome headless:
//   Oficina: planos muy cercanos de la escena (con su CSS y sus muebles) de cada especie en cada sitio, mesas con puestos
//   enfrentados y cafetería. En las mesas mide además qué nombre tapa el portátil de otro puesto.
//   Sala: el Líder pensando, con una sola cabecera. Chat: barra lateral abierta y cerrada, midiendo la luz del fondo, el
//   contraste del texto y el aire entre compositor y mascota. Las dos a 1440, 980 y 760 px en ES y EN.
// Datos sintéticos: no invoca proveedores.
// node scripts/qa/block-2-1039.mjs [carpeta] [--solo=rig,mesas,ajedrez,cafe,sala,chat] [--especie=arch,egg] [--ancho=760] [--idioma=es] [--sin-build] [--puerto=14761]
// Para repartirla: una primera ejecución que construya y las demás a la vez con --sin-build y otro --puerto.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { launchBrowser, own, workers } from './_browser.mjs';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1].split(',');
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/1039-bloque-2');
mkdirSync(out, { recursive: true });
const port = Number(opt('puerto')?.[0] ?? 14761), origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-block-2-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();
const failures = [];

/** Abre la Oficina con esa plantilla, ya quieta, a la densidad pedida. */
async function office(scene, { density = 4, motion = 'reduce' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: density, reducedMotion: motion });
  const page = await context.newPage();
  page.on('pageerror', (e) => failures.push(`${scene}: ${e.message}`));
  await page.goto(`${origin}/?mock&lang=es&bots=${scene}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('.dock').getByRole('button', { name: 'Bots', exact: true }).click({ timeout: 20000 });
  await page.locator('.office').waitFor();
  await page.waitForTimeout(1200);
  return page;
}

/** Recorta lo que se pida, con `pad` píxeles de aire. */
async function closeUp(page, name, selector, pad = 14) {
  const clip = await page.evaluate(([selector, pad]) => {
    const v = document.querySelector('.office').getBoundingClientRect();
    // Los muebles se dibujan fuera de su propio `<svg>`: cuentan sus trazos.
    const b = [...document.querySelectorAll(selector)].flatMap((el) => (el.matches('svg.of-item') ? [...el.children] : [el])).map((el) => el.getBoundingClientRect()).filter((r) => r.width);
    if (!b.length) return null;
    const x = Math.max(v.left, Math.min(...b.map((r) => r.left)) - pad), y = Math.max(v.top, Math.min(...b.map((r) => r.top)) - pad);
    return { x, y, width: Math.min(v.right, Math.max(...b.map((r) => r.right)) + pad) - x, height: Math.min(v.bottom, Math.max(...b.map((r) => r.bottom)) + pad) - y };
  }, [selector, pad]);
  assert.ok(clip, `${name}: no hay nada que recortar en ${selector}`);
  await page.screenshot({ path: resolve(out, `${name}.png`), clip });
}
const seats = (page) => page.evaluate(() => [...document.querySelectorAll('[data-bot]')].map((el) => { const b = el.querySelector('.buddy').dataset; return { id: el.dataset.bot, facing: b.facing, pose: b.pose }; }));

/* ── Oficina ── */

async function rig(shape) {
  const page = await office(`oficina-grande-${shape}`);
  for (const { id, facing, pose } of await seats(page)) if (pose === 'type') await closeUp(page, `rig-${shape}-${facing}-${pose}-${id.replace(/\W/g, '-')}`, `[data-bot="${id}"]`);
  await page.context().close();
  const rest = await office(`oficina-descanso-${shape}`);
  for (const { id, facing, pose } of await seats(rest)) if (pose !== 'rest') await closeUp(rest, `rig-${shape}-${facing}-${pose}-${id}`, `[data-bot="${id}"]`);
  await rest.context().close();
}
async function mesas(kind) {
  const page = await office(`oficina-mesa-${kind}`, { density: 3 });
  await closeUp(page, `mesa-${kind}`, '.of-item[data-kind=table], .of-item[data-kind=laptop]', 40);
  // Parte de cada portátil que queda bajo el nombre de alguien.
  const hidden = await page.evaluate(() => {
    const rect = (els) => { const b = els.map((e) => e.getBoundingClientRect()).filter((r) => r.width); return { left: Math.min(...b.map((r) => r.left)), right: Math.max(...b.map((r) => r.right)), top: Math.min(...b.map((r) => r.top)), bottom: Math.max(...b.map((r) => r.bottom)) }; };
    const tags = [...document.querySelectorAll('.of-tag > span')].filter((t) => t.checkVisibility()).map((t) => [t.textContent, t.getBoundingClientRect()]);
    return [...document.querySelectorAll('.of-item[data-kind=laptop]')].map((l) => rect([...l.children].filter((c) => !c.matches('.of-key')))).flatMap((l) => tags.flatMap(([name, t]) => {
      const w = Math.min(l.right, t.right) - Math.max(l.left, t.left), h = Math.min(l.bottom, t.bottom) - Math.max(l.top, t.top);
      const part = w > 0 && h > 0 ? (w * h) / ((l.right - l.left) * (l.bottom - l.top)) : 0;
      return part > .12 ? [`${name} tapa el ${Math.round(part * 100)} % de un portátil`] : [];
    }));
  });
  assert.deepEqual(hidden, [], `mesa ${kind}`);
  await page.context().close();
}
async function cafe() {
  const page = await office('oficina', { density: 5 });
  await closeUp(page, 'cafeteria', '.of-item[data-kind=sofa], .of-item[data-kind=armchair]', 10);
  // Sin nadie sentado, para ver enteros los dos cojines.
  await page.addStyleTag({ content: '.of-bot, .of-over { visibility: hidden !important; }' });
  await closeUp(page, 'cafeteria-vacia', '.of-item[data-kind=sofa], .of-item[data-kind=armchair]', 10);
  await page.context().close();
}

/** El ajedrez a lo largo de su ciclo (12,8 s): quien mueve no puede enseñar a la vez el brazo que mueve y el de reposo. */
async function ajedrez(shape) {
  const page = await office(`oficina-descanso-${shape}`, { density: 3, motion: 'no-preference' });
  await page.waitForFunction(() => document.querySelectorAll('.office [data-pose=board]').length === 2, null, { timeout: 40000 });
  for (const at of [0, 1600, 3200, 4800, 6400, 8000, 9600, 11200]) {
    await page.evaluate((at) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = at + 128e3; } }, at);
    await closeUp(page, `ajedrez-${shape}-${String(at).padStart(5, '0')}`, '[data-bot]:has([data-pose=board])', 10);
  }
  await page.context().close();
}

/* ── Sala y chat ── */

async function app(lang, width, query, motion = 'reduce') {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: motion });
  context.setDefaultTimeout(10000);
  const page = await context.newPage();
  page.on('pageerror', (e) => failures.push(`${lang} ${width} ${query}: ${e.message}`));
  await page.goto(`${origin}/?mock&lang=${lang}&${query}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('.studio-intro').waitFor({ state: 'hidden', timeout: 20000 });
  return page;
}
/** Sin globos nativos ni desborde, en cualquier vista. */
async function audit(page, what) {
  const found = await page.evaluate(() => [
    ...(document.documentElement.scrollWidth > innerWidth ? ['la ventana desborda'] : []),
    ...[...document.querySelectorAll('#root [title], dialog [title]')].filter((el) => el.tagName !== 'IFRAME').map((el) => `title en ${el.className}`),
  ]);
  assert.deepEqual(found, [], what);
}

/** El Líder pensando, recién enviado el mensaje: una cabecera, un «Pensando…» y nada vacío entre medias. */
async function sala(lang, width) {
  const page = await app(lang, width, 'bots=pensando');
  await page.locator('.dock').getByRole('button', { name: 'Bots', exact: true }).click();
  // En ventanas estrechas la lista del equipo queda detrás de la vista abierta.
  await page.locator('.bots').waitFor();
  if (!await page.locator('.team-new').isVisible()) await page.locator('.bots').getByRole('button', { name: /Volver|Back|Bots/ }).first().click();
  await page.locator('.team-new').click();
  await page.getByRole('menuitem', { name: lang === 'en' ? 'New team' : 'Nuevo equipo' }).click();
  await page.locator('.ba .composer-input').fill(lang === 'en' ? 'A research team with an unbiased reviewer' : 'Un equipo de investigación con un juez sin sesgo');
  await page.keyboard.press('Enter');
  await page.locator('.ba-live .work-inline').waitFor();
  await page.waitForTimeout(400);
  const seen = await page.evaluate(() => {
    const list = document.querySelector('.ba-list'), rows = [...list.children].map((el) => el.getBoundingClientRect());
    return { heads: list.querySelectorAll('.room-sender').length, times: list.querySelectorAll('.room-sender-time').length, thinking: list.querySelectorAll('.work-inline').length, rows: rows.length, gap: Math.round(rows[1].top - rows[0].bottom) };
  });
  assert.deepEqual({ ...seen, gap: seen.gap < 40 }, { heads: 1, times: 1, thinking: 1, rows: 2, gap: true }, JSON.stringify(seen));
  await audit(page, 'sala');
  await page.screenshot({ path: resolve(out, `sala-pensando-${width}-${lang}.png`) });
  await page.context().close();
}

/** Contraste de cada texto con lo que tiene detrás: la luz de la trama en ese sitio (percentil 95) bajo las superficies que lo cubren. */
const lowContrast = (root) => [...document.querySelectorAll(`${root} *`)].flatMap((el) => {
  if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('.sr-only, :disabled, svg')) return [];
  // Los últimos 26 px del hilo se desvanecen bajo el compositor: ahí el texto ya no se lee, se va.
  const thread = el.closest('.chat-scroll')?.getBoundingClientRect(), spot = el.getBoundingClientRect();
  if (thread && (spot.bottom > thread.bottom - 26 || spot.bottom < thread.top)) return [];
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (value) => { probe.clearRect(0, 0, 1, 1); probe.fillStyle = value; probe.fillRect(0, 0, 1, 1); const d = probe.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const layers = [];
  for (let p = el; p && !p.matches('.chat-stage'); p = p.parentElement) { const c = rgba(getComputedStyle(p).backgroundColor); if (c[3]) layers.push(c); if (c[3] === 1) break; }
  const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const { data, width, x, y, height } = window.__field, box = el.getBoundingClientRect(), behind = [];
  for (let j = Math.max(0, Math.floor(box.top - y)); j < Math.min(height, box.bottom - y); j++) for (let i = Math.max(0, Math.floor(box.left - x)); i < Math.min(width, box.right - x); i++) { const at = (j * width + i) * 4; behind.push([data[at], data[at + 1], data[at + 2]]); }
  behind.sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);
  const bg = layers.reverse().reduce((under, top) => over(top, under), behind[Math.floor(behind.length * .95)] ?? [14, 15, 17]);
  const fg = over(rgba(getComputedStyle(el).color), bg);
  const lum = (c) => c.map((v) => v / 255).map((v) => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x), ratio = (a + .05) / (b + .05);
  return ratio < 4.5 ? [`${ratio.toFixed(2)} ${el.tagName.toLowerCase()}.${el.className} «${el.textContent.trim().slice(0, 24)}»`] : [];
});
/** Aire entre compositor y mascota, y si pisa algo: el compositor, sus botones o el texto del hilo. */
const mascotSpot = () => {
  const m = document.querySelector('.mascot-actor').getBoundingClientRect(), c = document.querySelector('.composer').getBoundingClientRect(), view = document.querySelector('.chat-scroll').getBoundingClientRect();
  const hits = [...document.querySelectorAll('.composer, .composer-wrap button, .chat-scroll *')].filter((el) => {
    if (!el.checkVisibility() || (!el.matches('.composer, button, img, svg, pre, table') && ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))) return false;
    const r = el.getBoundingClientRect(), inThread = el.closest('.chat-scroll'), top = inThread ? Math.max(r.top, view.top) : r.top, bottom = inThread ? Math.min(r.bottom, view.bottom) : r.bottom;
    return r.width && bottom > top && Math.min(m.right, r.right) - Math.max(m.left, r.left) > 1 && Math.min(m.bottom, bottom) - Math.max(m.top, top) > 1;
  }).map((el) => `la mascota pisa ${el.tagName.toLowerCase()}.${el.className}`);
  if (m.right > innerWidth || m.bottom > innerHeight) hits.push('la mascota se sale de la ventana');
  return { gap: Math.round(m.left - c.right), size: Math.round(m.width), side: Math.round(innerWidth - m.right), hits };
};
/** Luz que añade la trama en la franja inferior: la misma captura con y sin ella, sin compositor ni mascota delante. */
async function fieldLight(page) {
  const clip = await page.evaluate(() => { const s = document.querySelector('.chat-stage').getBoundingClientRect(); return { x: s.left, y: s.bottom - 200, width: s.width, height: 200 }; });
  const shot = async (field) => {
    const style = await page.addStyleTag({ content: `.mascot-host, .composer-wrap, .chat-column { visibility: hidden !important; } ${field ? '' : '.background-field { visibility: hidden !important; }'}` });
    const png = (await page.screenshot({ clip })).toString('base64');
    await style.evaluate((el) => el.remove());
    return png;
  };
  return page.evaluate(async ([shots, clip]) => {
    const [on, off] = await Promise.all(shots.map(async (b) => { const img = new Image(); img.src = `data:image/png;base64,${b}`; await img.decode(); const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d'); c.drawImage(img, 0, 0); return c.getImageData(0, 0, img.width, img.height).data; }));
    window.__field = { data: on, x: clip.x, y: clip.y, width: Math.round(clip.width), height: 200 };
    const light = [];
    for (let i = 0; i < on.length; i += 4) { light.push((on[i] + on[i + 1] + on[i + 2] - off[i] - off[i + 1] - off[i + 2]) / 3);}
    light.sort((a, b) => a - b);
    return { mean: +(light.reduce((s, v) => s + v, 0) / light.length).toFixed(2), p95: Math.round(light[Math.floor(light.length * .95)]), max: Math.round(light.at(-1)) };
  }, [[await shot(true), await shot(false)], clip]);
}

/** Con el fondo animado (como se usa) y con movimiento reducido: la trama no brilla igual en los dos. */
async function chat(lang, width, motion) {
  const page = await app(lang, width, 'escena=revision&step=2500', motion);
  await page.locator('.activity').first().waitFor();
  await page.locator('.background-field[data-ready=true]').waitFor({ state: 'attached' });
  const nav = page.locator('#conversation-nav-toggle'), end = () => page.locator('.chat-scroll').evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
  const spots = {};
  const look = async (name) => {
    await end();
    await page.mouse.move(width / 2, 2);
    await page.waitForTimeout(900);
    spots[name] = await page.evaluate(mascotSpot);
    assert.deepEqual(spots[name].hits, [], name);
    assert.ok(spots[name].gap >= 4 && spots[name].gap <= 14, `${name}: ${spots[name].gap} px entre compositor y mascota`);
    await audit(page, name);
    await page.screenshot({ path: resolve(out, `chat-${name}-${width}-${lang}${motion === 'reduce' ? '-reducido' : ''}.png`) });
  };
  /** Luz de la trama y contraste del texto. El hilo pasa por delante al desplazarse: se mide en varias posiciones. */
  const readable = async (when) => {
    const light = await fieldLight(page);
    assert.ok(light.mean >= 1.2, `${when}, trama casi invisible: ${JSON.stringify(light)}`);
    for (const up of [0, 60, 130, 420]) {
      await page.locator('.chat-scroll').evaluate((el, up) => el.scrollTo({ top: el.scrollHeight - el.clientHeight - up, behavior: 'instant' }), up);
      assert.deepEqual(await page.evaluate(lowContrast, '.chat-stage'), [], `${when}, contraste a ${up} px del final`);
    }
    return light;
  };
  if (width >= 840) {
    await look('barra-abierta');
    await nav.click();
    await look('barra-cerrada');
  } else await look('barra-cerrada');
  const light = [await readable('en reposo')];
  await page.locator('.composer-input').fill(lang === 'en' ? 'Add the tests' : 'Añade las pruebas');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  await look('turno');
  light.push(await readable('en un turno'));
  console.log(`  ${lang} ${width} ${motion} luz ${JSON.stringify(light)} mascota ${JSON.stringify(Object.fromEntries(Object.entries(spots).map(([k, v]) => [k, [v.gap, v.size, v.side]])))}`);
  await page.context().close();
}

const views = (opt('idioma') ?? ['es', 'en']).flatMap((lang) => (opt('ancho')?.map(Number) ?? [1440, 980, 760]).map((width) => [lang, width]));
const jobs = [
  ...(opt('especie') ?? ['arch', 'egg', 'capsule']).map((shape) => ['rig', shape, () => rig(shape)]),
  ...['briefing', 'strategy', 'atelier'].map((kind) => ['mesas', kind, () => mesas(kind)]),
  ...(opt('especie') ?? ['arch', 'egg', 'capsule']).map((shape) => ['ajedrez', shape, () => ajedrez(shape)]),
  ['cafe', '', cafe],
  ...views.map(([lang, width]) => ['sala', `${lang} ${width}`, () => sala(lang, width)]),
  ...views.flatMap(([lang, width]) => ['no-preference', 'reduce'].map((motion) => ['chat', `${lang} ${width} ${motion}`, () => chat(lang, width, motion)])),
].filter(([name]) => !opt('solo') || opt('solo').includes(name));

try {
  await Promise.all(workers(4).map(async () => {
    while (jobs.length) {
      const [name, what, run] = jobs.shift(), before = failures.length;
      await run().catch((e) => failures.push(`${name} ${what}: ${e.message.split('\n').slice(0, 12).join('\n')}`));
      console.log(`${failures.length === before ? 'PASS' : 'FAIL'} ${name} ${what}`);
    }
  }));
  for (const f of failures) console.error('FAIL', f);
  if (failures.length) process.exitCode = 1;
  console.log('Capturas en', out);
} finally {
  await browser.close();
  await server.close();
}
