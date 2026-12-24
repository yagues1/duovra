#!/usr/bin/env node
// Escenario del chat en la aplicación real con el IPC simulado (?mock), en Chrome headless, a 1440, 980 y 760 px en ES y EN:
//   chat: barra lateral abierta y cerrada, en reposo y en un turno. Mide la luz de la trama del fondo, el contraste del texto
//   sobre ella y el aire entre compositor y mascota, que no puede pisar nada.
//   sala: el Líder pensando, con una sola cabecera.
// Datos sintéticos: no invoca proveedores.
// node scripts/qa/chat-stage.mjs [carpeta] [--solo=sala,chat] [--ancho=760] [--idioma=es] [--sin-build] [--puerto=14761]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { launchBrowser, own, workers } from './_browser.mjs';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1].split(',');
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/chat-stage');
mkdirSync(out, { recursive: true });
const port = Number(opt('puerto')?.[0] ?? 14761), origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-chat-stage-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();
const failures = [];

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
