#!/usr/bin/env node
// Estadísticas dentro de la aplicación real con el IPC simulado (?mock): ámbitos Todo, Chat y Bots en coste y tokens,
// detalle de la gráfica, filtros, chips, carga, vacío y error, a 1440, 980 y 760 px en ES y EN. Datos sintéticos.
// Comprueba desbordes, textos recortados, contraste y `title`. No invoca proveedores.
// node scripts/qa/stats-redesign.mjs [carpeta] [--ancho=760] [--idioma=es]   (los dos idiomas pueden ejecutarse a la vez)
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/stats-redesign');
mkdirSync(out, { recursive: true });
const port = opt('idioma') === 'en' ? 14744 : 14743, origin = `http://127.0.0.1:${port}`;
// Un paquete de desarrollo (conserva `?mock`) servido en estático: cada página carga al instante, sin cientos de módulos sueltos.
process.env.NODE_ENV = 'development';
const dist = resolve(`output/vite-stats-qa-${port}`);
await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } });
const browser = await chromium.launch({ channel: 'msedge' });
const T = {
  es: { stats: 'Estadísticas', scope: { all: 'Todo', chat: 'Chat', bots: 'Bots' }, cost: 'Coste', tokens: 'Tokens', turns: 'Turnos', month: '30d', filters: 'Filtros', cache: 'Caché', provider: 'Proveedor' },
  en: { stats: 'Statistics', scope: { all: 'All', chat: 'Chat', bots: 'Bots' }, cost: 'Cost', tokens: 'Tokens', turns: 'Turns', month: '30d', filters: 'Filters', cache: 'Cache', provider: 'Provider' },
};

/** Desbordes, textos recortados sin elipsis, contraste de texto por debajo de 4,5:1 y globos nativos. */
const audit = (page, label) => page.evaluate(() => {
  const bad = [];
  if (document.documentElement.scrollWidth > innerWidth) bad.push('la ventana desborda');
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = c; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const mix = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const lum = (c) => c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const roots = [...document.querySelectorAll('.sv, .sv-tip, .sv-filters')];
  for (const root of roots) for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.hasAttribute('title')) bad.push('title en ' + el.className);
    if (!el.checkVisibility({ visibilityProperty: true }) || el.closest('.sr-only, svg')) continue;
    const text = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim()).map((n) => n.data.trim()).join(' ');
    if (!text) continue;
    const css = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 && css.display !== 'inline' && css.textOverflow !== 'ellipsis' && !el.closest('.sv-xaxis')) bad.push(`recortado: ${text}`);
    if (el.closest(':disabled')) continue;
    let back = [21, 23, 26];
    const chain = [];
    for (let n = el; n; n = n.parentElement) chain.push(rgba(getComputedStyle(n).backgroundColor));
    for (const c of chain.reverse()) back = mix(c, back);
    const [a, b] = [lum(mix(rgba(css.color), back)), lum(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) bad.push(`contraste ${ratio.toFixed(2)}: ${text}`);
  }
  return [...new Set(bad)];
}).then((bad) => assert.deepEqual(bad, [], label));

async function tour(lang, width) {
  const errors = [];
  const t = T[lang];
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  const open = async (query = '') => {
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${origin}/?mock&intensity=reduced&lang=${lang}${query}`);
    await page.locator('.dock').getByRole('button', { name: t.stats, exact: true }).click({ timeout: 20000 });
    await page.locator(query.endsWith('carga') ? '.sv-skeleton' : '.sv-body:not([aria-busy])').waitFor();
    return page;
  };
  const scope = (page, id) => page.locator('.sv-scope').getByRole('radio', { name: t.scope[id], exact: true }).click();
  const control = (page, name) => page.locator('.sv-controls').getByRole('radio', { name, exact: true }).click();
  const shot = async (page, name, full = false) => {
    if (name !== 'carga') await page.locator('.sv-body:not([aria-busy])').waitFor();
    await page.waitForTimeout(150);
    await audit(page, `${lang} ${width} ${name}`);
    if (full) await page.setViewportSize({ width, height: await page.evaluate(() => Math.ceil(innerHeight + document.querySelector('.sv-body').scrollHeight - document.querySelector('.sv-body').clientHeight)) });
    if (full) await page.waitForTimeout(120);
    await page.screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
    if (full) await page.setViewportSize({ width, height: 900 });
  };

  const views = async (id) => {
    const page = await open();
    await scope(page, id);
    await control(page, t.month);
    await shot(page, `${id}-coste`, true);
    await control(page, t.tokens);
    await shot(page, `${id}-tokens`, true);
    if (id === 'all') {
      // Detalle de la gráfica, con ratón y con teclado.
      await page.locator('.sv-col').nth(20).hover();
      await page.locator('.sv-tip').waitFor();
      await shot(page, 'tooltip-grafica');
      await page.mouse.move(5, 5);
      await page.locator('.sv-bars').focus();
      await page.keyboard.press('Home');
      assert.equal(await page.locator('.sv-tip').count(), 1, 'las flechas abren el detalle');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.sv-tip').count(), 0, 'Escape lo cierra');
      await page.locator('.sv-stat').nth(1).hover();
      await shot(page, 'tooltip-cifra');
      await page.mouse.move(5, 5);
    }
    if (id === 'chat') {
      await page.getByRole('button', { name: t.filters }).click();
      await page.locator('.sv-filters').waitFor();
      await page.locator('.sv-filters').getByRole('radio', { name: t.cache, exact: true }).click();
      await shot(page, 'filtros');
      await page.keyboard.press('Escape');
      // Un proyecto en Todo solo cuenta el Chat.
      await page.locator('[aria-labelledby=sv-projects] .sv-rank-row').first().click();
      await scope(page, 'all');
      await page.locator('.sv-only').hover();
      await shot(page, 'chips-solo-chat');
      assert.equal(await page.locator('.sv-chip').count(), 2);
      for (let i = 0; i < 2; i++) await page.locator('.sv-chip').first().click();
      assert.equal(await page.locator('.sv-chips').count(), 0, 'los chips se quitan');
      await scope(page, 'chat');
      await control(page, '7d');
      await control(page, t.cost);
      await shot(page, 'chat-7d');
      await control(page, t.turns);
      await shot(page, 'chat-turnos');
    }
    await page.close();
  };
  const states = async () => {
    for (const [mode, name] of [['vacias', 'vacio'], ['error', 'error'], ['antiguas', 'sin-tokens'], ['carga', 'carga']]) {
      const page = await open(`&estadisticas=${mode}`);
      if (mode === 'vacias') await scope(page, 'bots');
      await page.waitForTimeout(250);
      await shot(page, name);
      await page.close();
    }
  };
  await Promise.all([views('all'), views('chat'), views('bots'), states()]);
  await context.close();
  assert.deepEqual(errors, [], `${lang} ${width}`);
  console.log(`PASS ${lang} ${width}`);
}

try {
  const jobs = (opt('idioma') ? [opt('idioma')] : ['es', 'en']).flatMap((lang) => (opt('ancho') ? [Number(opt('ancho'))] : [1440, 980, 760]).map((w) => () => tour(lang, w)));
  const failures = [];
  await Promise.all([0, 1, 2, 3].map(async () => { while (jobs.length) await jobs.shift()().catch((e) => failures.push(e)); }));
  for (const f of failures) console.error('FAIL', f.message);
  if (failures.length) process.exitCode = 1;
  console.log('Capturas en', out);
} finally {
  await browser.close();
  await server.close();
}
