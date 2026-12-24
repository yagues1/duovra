#!/usr/bin/env node
// Bloque C2 de la 1.0.38 en la aplicación real con el IPC simulado (?mock): chat sin Workbench, errores y rechazos
// dentro de la cápsula, compositor Graphite Glass y mascota en su esquina. A 1440, 980 y 760 px en ES y EN.
// Datos sintéticos: no invoca proveedores ni abre archivos.
// node scripts/qa/block-c2-1038.mjs [carpeta] [--solo=chat,media,live] [--ancho=760] [--idioma=es] [--sin-build] [--headed]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, own, workers } from './_browser.mjs';
import { build, preview } from 'vite';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/1038-bloque-c2');
mkdirSync(out, { recursive: true });
const port = 14753, origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-block-c2-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();

/** Contraste real de cada texto visible sobre el fondo opaco más próximo (aproximación: compone alfas, no imágenes). */
const contrast = (root) => [...document.querySelectorAll(`${root} *`)].flatMap((el) => {
  const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  if (!own || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('.sr-only, :disabled, svg')) return [];
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (value) => { probe.clearRect(0, 0, 1, 1); probe.fillStyle = value; probe.fillRect(0, 0, 1, 1); const d = probe.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const layers = [];
  for (let p = el; p; p = p.parentElement) { const c = rgba(getComputedStyle(p).backgroundColor); if (c[3]) layers.push(c); if (c[3] === 1) break; }
  const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const bg = layers.reverse().reduce((under, top) => over(top, under), [14, 15, 17]);
  const fg = over(rgba(getComputedStyle(el).color), bg);
  const lum = (c) => c.map((v) => v / 255).map((v) => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  const ratio = (a + .05) / (b + .05);
  return ratio < 4.5 ? [`${ratio.toFixed(2)} ${el.tagName.toLowerCase()}.${el.className} «${el.textContent.trim().slice(0, 24)}»`] : [];
});

/** La mascota no puede pisar el compositor ni nada visible del hilo, y no lleva ningún texto encima. */
const mascotOverlap = () => {
  const m = document.querySelector('.mascot-actor .m2')?.getBoundingClientRect();
  if (!m) return ['no hay mascota'];
  const hits = (r) => r.width && r.height && Math.min(m.right, r.right) - Math.max(m.left, r.left) > 1 && Math.min(m.bottom, r.bottom) - Math.max(m.top, r.top) > 1;
  const view = document.querySelector('.chat-scroll').getBoundingClientRect();
  const found = [...document.querySelectorAll('.composer, .composer-wrap button, .chat-scroll *')].filter((el) => {
    if (!el.checkVisibility() || (!el.matches('.composer, button, img, svg, pre, table') && ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))) return false;
    const r = el.getBoundingClientRect();
    return hits(el.closest('.chat-scroll') ? { left: r.left, right: r.right, width: r.width, height: r.height, top: Math.max(r.top, view.top), bottom: Math.min(r.bottom, view.bottom) } : r);
  }).map((el) => `la mascota pisa ${el.tagName.toLowerCase()}.${el.className}`);
  if (document.querySelector('.mascot-host').textContent.trim()) found.push('la mascota lleva texto');
  if (m.right > innerWidth || m.bottom > innerHeight) found.push('la mascota se sale de la ventana');
  return found;
};

async function tours(lang, width, failures) {
  const open = async (scene, ready, extra = '') => {
    // Un contexto por escena: Chrome no pinta los fotogramas de las páginas que quedan detrás de otra.
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    context.setDefaultTimeout(8000);
    const page = await context.newPage();
    page.on('pageerror', (e) => failures.push(new Error(`${lang} ${width}: ${e.message}`)));
    await page.goto(`${origin}/?mock&lang=${lang}&escena=${scene}${extra}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('.studio-intro').waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator(ready).first().waitFor({ timeout: 20000 });
    return page;
  };
  const shot = async (page, name, area = '.chat-stage') => {
    await page.mouse.move(width / 2, 2);
    await page.waitForTimeout(260);
    const audit = await page.evaluate(() => [
      ...(document.documentElement.scrollWidth > innerWidth ? ['la ventana desborda'] : []),
      ...[...document.querySelectorAll('#root [title], dialog [title]')].filter((el) => el.tagName !== 'IFRAME').map((el) => `title en ${el.className}`),
      ...[...document.querySelectorAll('.titlebar, .activity-head, .composer-bar, .msg-user')].filter((el) => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1).map((el) => `${el.className} desborda ${el.scrollWidth - el.clientWidth} px`),
    ]);
    audit.push(...await page.evaluate(contrast, area), ...await page.evaluate(mascotOverlap));
    if (audit.length) failures.push(new Error(`${lang} ${width} ${name}:\n  ${[...new Set(audit)].join('\n  ')}`));
    await page.screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
  };
  const scrollChat = (page, selector) => page.locator(selector).evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));

  const bottom = (page) => page.locator('.chat-scroll').evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));

  /** Hilo: barra superior sin Workbench, cápsulas plegadas con su fallo dentro, nombre del modelo y compositor. */
  const chat = async () => {
    const page = await open('revision', '.activity');
    assert.equal(await page.locator('#workbench-toggle, .workbench-badge, .desk').count(), 0, 'sin Workbench');
    await scrollChat(page, '.msg-user >> nth=1');
    assert.equal(await page.locator('.activity-list, .activity-issue, .activity[data-failed]').count(), 0, 'el fallo y el rechazo van dentro de la cápsula plegada');
    const thread = await page.locator('.chat-column').innerText();
    assert.ok(thread.includes('Haiku 5.5') && !thread.includes('claude-haiku-5-5'), 'nombre formal del modelo');
    assert.ok(!thread.includes('AssertionError'), 'la causa no se anuncia fuera');
    await shot(page, 'chat-plegado');
    await page.locator('.activity-head').nth(2).click();
    await page.locator('.activity-list').first().waitFor();
    await scrollChat(page, '.activity >> nth=2');
    await shot(page, 'chat-desplegado');
    await page.locator('.activity-head').nth(2).click();
    await bottom(page);
    await shot(page, 'compositor-reposo');
    await page.locator('.composer-input').focus();
    await shot(page, 'compositor-foco');
    await page.locator('.composer-input').fill(lang === 'en' ? 'Now add a coupon field to the form' : 'Ahora añade un campo de cupón al formulario');
    await shot(page, 'compositor-escribiendo');
    await page.context().close();
  };

  const media = async () => {
    const page = await open('imagenes', '.msg-media');
    await page.waitForFunction(() => document.querySelectorAll('.msg-media .tool-image img').length >= 2);
    await scrollChat(page, '.msg-media');
    await shot(page, 'galeria');
    await page.locator('.msg-media').evaluate((el) => el.scrollTo({ left: 1e4 }));
    assert.ok(await page.locator('.doc-card').count() >= 1, 'tarjetas de documentos');
    await shot(page, 'documentos');
    await page.locator('.msg-media').evaluate((el) => el.scrollTo({ left: 0 }));
    await page.locator('.msg-media .tool-image').first().click();
    await page.locator('dialog[open] img, [role=dialog] img').first().waitFor();
    await page.waitForFunction(() => { const d = document.querySelector('dialog.lightbox'); return d?.querySelector('img[data-ready]') && d.querySelector('output').textContent !== '0 %' && getComputedStyle(d, '::backdrop').opacity === '1'; });
    await page.screenshot({ path: resolve(out, `lightbox-${width}-${lang}.png`) });
    await page.keyboard.press('Escape');
    await page.locator('dialog[open] img, [role=dialog] img').first().waitFor({ state: 'hidden' });
    await page.context().close();
  };

  /** Turno en curso: la mascota trabaja sin texto y la solicitud de permiso es lo único que se despliega solo. */
  const live = async () => {
    const page = await open('revision', '.activity', '&step=900');
    await page.locator('.composer-input').fill(lang === 'en' ? 'Add the tests' : 'Añade las pruebas');
    await page.keyboard.press('Enter');
    await page.locator('.activity[data-live]').waitFor();
    await bottom(page);
    await shot(page, 'turno-en-curso');
    await page.locator('.chat-scroll .approval').waitFor({ timeout: 20000 });
    assert.equal(await page.locator('.activity-list').count(), 0, 'los pasos siguen plegados');
    await bottom(page);
    await shot(page, 'permiso-activo');
    await page.context().close();
  };

  /** Turno entero fallido: matiz en la cápsula, sin tarjeta ni despliegue. */
  const failed = async () => {
    const page = await open('revision', '.activity', '&step=120&autoapprove');
    await page.locator('.composer-input').fill(lang === 'en' ? 'Force an error' : 'Fuerza un error');
    await page.keyboard.press('Enter');
    await page.locator('.activity[data-failed]').first().waitFor({ timeout: 20000 });
    assert.equal(await page.locator('.activity-list, .turn-error').count(), 0, 'ni tarjeta ni despliegue automático');
    await bottom(page);
    await shot(page, 'turno-fallido');
    await page.locator('.activity[data-failed] .activity-head').click();
    await page.locator('.activity-failure-body button').first().waitFor();
    await bottom(page);
    await shot(page, 'turno-fallido-desplegado');
    await page.context().close();
  };

  const empty = async () => {
    const page = await open('inicio', '.composer');
    await shot(page, 'inicio');
    await page.context().close();
  };

  return [['chat', chat], ['media', media], ['live', live], ['failed', failed], ['empty', empty]]
    .filter(([name]) => !opt('solo') || opt('solo').split(',').includes(name))
    .map(([name, view]) => async () => {
      const ok = await view().then(() => true, (e) => { failures.push(new Error(`${lang} ${width} ${name}: ${e.message.split('\n').slice(0, 14).join('\n')}`)); return false; });
      console.log(`${ok ? 'PASS' : 'FAIL'} ${lang} ${width} ${name}`);
    });
}

try {
  const failures = [];
  const langs = opt('idioma') ? [opt('idioma')] : ['es', 'en'], widths = opt('ancho') ? [Number(opt('ancho'))] : [1440, 980, 760];
  const jobs = (await Promise.all(langs.flatMap((lang) => widths.map((w) => tours(lang, w, failures))))).flat();
  await Promise.all(workers(4).map(async () => { while (jobs.length) await jobs.shift()(); }));
  for (const f of failures) console.error('FAIL', f.message);
  if (failures.length) process.exitCode = 1;
  console.log('Capturas en', out);
} finally {
  await browser.close();
  await server.close();
}
