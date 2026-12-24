#!/usr/bin/env node
// Bloque C de la 1.0.38 en la aplicación real con el IPC simulado (?mock): chat con pasos agrupados y Workbench
// como mesa de revisión (Cambios, Vista previa y Salidas). A 1440, 980 y 760 px en ES y EN.
// Datos sintéticos: no invoca proveedores ni abre archivos.
// node scripts/qa/block-c-1038.mjs [carpeta] [--solo=chat,media,desk] [--ancho=760] [--idioma=es] [--sin-build] [--headed]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, own, workers } from './_browser.mjs';
import { build, preview } from 'vite';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/1038-bloque-c');
mkdirSync(out, { recursive: true });
const port = 14753, origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-block-c-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();

const T = {
  es: { preview: 'Vista previa', outputs: 'Salidas', changes: 'Cambios', failed: /^Con error/, git: /^Cambios Git/, source: 'Ver código', discard: 'Descartar cambios de carrito.ts', keep: 'Cancelar' },
  en: { preview: 'Preview', outputs: 'Outputs', changes: 'Changes', failed: /^Failed/, git: /^Git changes/, source: 'View source', discard: 'Discard changes to carrito.ts', keep: 'Cancel' },
};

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

async function tours(lang, width, failures) {
  const t = T[lang];
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(8000);
  const open = async (scene, ready) => {
    const page = await context.newPage();
    page.on('pageerror', (e) => failures.push(new Error(`${lang} ${width}: ${e.message}`)));
    await page.goto(`${origin}/?mock&lang=${lang}&escena=${scene}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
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
      ...[...document.querySelectorAll('.desk-bar, .desk-head, .desk-file, .activity-head, .composer-bar, .msg-user')].filter((el) => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1).map((el) => `${el.className} desborda ${el.scrollWidth - el.clientWidth} px`),
    ]);
    audit.push(...await page.evaluate(contrast, area));
    if (audit.length) failures.push(new Error(`${lang} ${width} ${name}:\n  ${[...new Set(audit)].join('\n  ')}`));
    await page.screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
  };
  const scrollChat = (page, selector) => page.locator(selector).evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));

  /** Hilo: mensaje del usuario, cápsulas plegadas y desplegadas, incidencias a la vista y respuesta. */
  const chat = async () => {
    const page = await open('revision', '.activity');
    await scrollChat(page, '.msg-user >> nth=1');
    assert.equal(await page.locator('.activity-list').count(), 0, 'cápsulas plegadas');
    assert.equal(await page.locator('.activity-issue').count(), 2, 'el fallo y el rechazo se ven sin desplegar');
    assert.ok((await page.locator('.activity-issue').first().innerText()).includes('AssertionError'), 'con su causa');
    const edges = await page.evaluate(() => ['.chat-column .msg-user', '.composer'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().right)));
    assert.ok(Math.abs(edges[0] - edges[1]) <= 1, `el compositor se alinea con el hilo: ${edges}`);
    await shot(page, 'chat-plegado');
    const head = page.locator('.activity-head').nth(1);
    assert.match(await head.innerText(), /4 (pasos|steps)/);
    await head.click();
    await page.locator('.activity-list').first().waitFor();
    await page.locator('.activity-head').nth(2).click();
    await scrollChat(page, '.msg-user >> nth=1');
    await shot(page, 'chat-desplegado');
    await head.click();
    await page.locator('.activity-head').nth(2).click();
    await page.locator('.chat-scroll').evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await shot(page, 'chat-respuesta');
    await page.locator('.composer-input').fill(lang === 'en' ? 'Now add a coupon field to the form' : 'Ahora añade un campo de cupón al formulario');
    await shot(page, 'chat-compositor');
    await page.close();
  };

  const media = async () => {
    const page = await open('imagenes', '.msg-media');
    await page.waitForFunction(() => document.querySelectorAll('.msg-media .tool-image img').length >= 2);
    await scrollChat(page, '.msg-media');
    await shot(page, 'chat-galeria');
    await page.locator('.msg-media').evaluate((el) => el.scrollTo({ left: 1e4 }));
    await shot(page, 'chat-documentos');
    await page.close();
  };

  /** Chat y Workbench: insignia, las tres vistas, apertura desde el chat, descarte cancelado y teclado. */
  const desk = async () => {
    const page = await open('revision', '.activity');
    const toggle = page.locator('#workbench-toggle');
    assert.equal(await page.locator('.workbench-badge').innerText(), '4', 'la insignia cuenta los archivos del turno');
    await toggle.click();
    await page.locator('.desk .dv-body .diff-line').first().waitFor();
    assert.equal(await page.locator('.workbench-badge').count(), 0, 'y desaparece al verlos');
    assert.equal(await page.locator('.desk-list .desk-row').count(), 4);
    await shot(page, 'workbench-cambios', '.desk');
    const chatWidth = await page.locator('.chat-stage').evaluate((el) => el.clientWidth);
    if (width === 1440) assert.ok(chatWidth >= 520, `al chat le quedan ${chatWidth} px`);
    await page.locator('.desk-row').first().focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => document.activeElement?.matches('.desk-row[aria-current]'));
    await page.locator('.desk-row', { hasText: 'carrito.ts' }).first().click();
    await page.getByRole('button', { name: t.discard, exact: true }).click();
    await page.getByRole('button', { name: t.keep, exact: true }).click();
    assert.equal(await page.locator('.desk-list .desk-row').count(), 4, 'cancelar no descarta nada');
    await page.getByRole('radio', { name: t.git }).click();
    await page.locator('.desk-letter').first().waitFor();
    await shot(page, 'workbench-git', '.desk');

    const tab = (name) => page.locator('.desk-tabs').getByRole('tab', { name: new RegExp(`^${name}`) }).click();
    await tab(t.outputs);
    await page.locator('.desk-stdout').waitFor();
    await page.getByRole('radio', { name: t.failed }).click();
    await page.locator('.desk-row', { hasText: 'npm test' }).click();
    await shot(page, 'workbench-salidas', '.desk');

    // En superposición el chat queda detrás del diálogo: se cierra para pulsar el archivo citado.
    if (await page.locator('.desk[data-mode=overlay]').count()) await page.keyboard.press('Escape');
    const link = (name) => page.locator('.msg-assistant .file-ref, .turn-prose .file-ref', { hasText: name }).last();
    await link('README.md').scrollIntoViewIfNeeded();
    await link('README.md').click();
    await page.locator('.desk-markdown h1').waitFor();
    await shot(page, 'workbench-markdown', '.desk');
    await page.getByRole('button', { name: t.source, exact: true }).click();
    await page.locator('.desk .code-line').first().waitFor();
    if (await page.locator('.desk[data-mode=overlay]').count()) await page.keyboard.press('Escape');
    await link('src/moneda.ts').scrollIntoViewIfNeeded();
    await link('src/moneda.ts').click();
    await page.locator('.desk-path', { hasText: 'src/moneda.ts' }).waitFor();
    await tab(t.changes);
    await page.getByRole('radio').first().click();
    await page.locator('.desk-row', { hasText: 'carrito.ts' }).first().click();
    await page.locator('.desk-diff .desk-actions button').nth(1).click();
    await page.locator('.desk .code-line').nth(4).waitFor();
    await shot(page, 'workbench-codigo', '.desk');
    if (await page.locator('.desk[data-mode=overlay]').count()) await page.keyboard.press('Escape');
    await link('assets/taza.svg').scrollIntoViewIfNeeded();
    await link('assets/taza.svg').click();
    await page.locator('.desk .visual-viewer img').waitFor();
    await shot(page, 'workbench-svg', '.desk');
    await page.close();
  };

  /** Sin turno ni archivos: el estado vacío no ocupa más que una línea. */
  const empty = async () => {
    const page = await open('inicio', '.composer');
    await page.locator('#workbench-toggle').click();
    await page.locator('.desk-tabs').getByRole('tab', { name: t.outputs }).click();
    await shot(page, 'workbench-vacio', '.desk');
    await page.close();
  };

  return [['chat', chat], ['media', media], ['desk', desk], ['empty', empty]]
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
