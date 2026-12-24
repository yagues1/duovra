#!/usr/bin/env node
// Bloque D de la 1.0.38: Ajustes en la aplicación real con el IPC simulado (?mock&escena=ajustes). Todas las
// secciones, buscador, proveedores y desplegables a 1440, 980 y 760 px en ES y EN, con auditoría de contraste,
// desbordes, recortes y `title`. Datos sintéticos: no invoca proveedores.
// node scripts/qa/block-d-1038.mjs [carpeta] [--solo=general,busqueda] [--ancho=760] [--idioma=es] [--sin-build] [--headed]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, own, workers } from './_browser.mjs';
import { build, preview } from 'vite';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/1038-bloque-d');
mkdirSync(out, { recursive: true });
const port = 14754, origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-block-d-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();
const SECTIONS = ['general', 'appearance', 'shortcuts', 'providers', 'permissions', 'context', 'agents', 'bots', 'usage', 'data', 'about'];

/** Contraste real de cada texto visible sobre el fondo opaco más próximo (aproximación: compone alfas, no imágenes). */
const contrast = (root) => { const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), seen = new Map(); return [...document.querySelectorAll(`${root} *`)].flatMap((el) => {
  const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  if (!own || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('.sr-only, :disabled, svg')) return [];
  const rgba = (value) => { if (seen.has(value)) return seen.get(value); probe.clearRect(0, 0, 1, 1); probe.fillStyle = value; probe.fillRect(0, 0, 1, 1); const d = probe.getImageData(0, 0, 1, 1).data; const c = [d[0], d[1], d[2], d[3] / 255]; seen.set(value, c); return c; };
  const layers = [];
  for (let p = el; p; p = p.parentElement) { const c = rgba(getComputedStyle(p).backgroundColor); if (c[3]) layers.push(c); if (c[3] === 1) break; }
  const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const bg = layers.reverse().reduce((under, top) => over(top, under), [14, 15, 17]);
  const fg = over(rgba(getComputedStyle(el).color), bg);
  const lum = (c) => c.map((v) => v / 255).map((v) => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  const ratio = (a + .05) / (b + .05);
  return ratio < 4.5 ? [`${ratio.toFixed(2)} ${el.tagName.toLowerCase()}.${el.className} «${el.textContent.trim().slice(0, 24)}»`] : [];
}); };

/** Sin `title`, sin scroll horizontal y con los controles de cada fila dentro de su tarjeta y sin pisar el texto. */
const layout = () => {
  const box = document.querySelector('.settings-scroll');
  const found = [...document.querySelectorAll('#root [title], dialog [title]')].filter((el) => el.tagName !== 'IFRAME').map((el) => `title en ${el.className}`);
  if (document.documentElement.scrollWidth > innerWidth) found.push('la ventana desborda');
  if (box.scrollWidth > box.clientWidth) found.push(`la sección desborda ${box.scrollWidth - box.clientWidth} px`);
  for (const el of box.querySelectorAll('.settings-card, .setting-row, .setting-control, .segmented, .provider-head, .settings-fold-body, .bg-row, .settings-hit')) {
    if (el.checkVisibility() && el.scrollWidth > el.clientWidth + 1) found.push(`${el.className} desborda ${el.scrollWidth - el.clientWidth} px «${el.textContent.trim().slice(0, 30)}»`);
  }
  for (const row of box.querySelectorAll('.setting-row')) {
    if (!row.checkVisibility()) continue;
    const text = row.querySelector('.setting-text').getBoundingClientRect(), control = row.querySelector('.setting-control').getBoundingClientRect();
    if (control.width && text.right > control.left + 1 && text.bottom > control.top + 1 && text.top < control.bottom - 1) found.push(`texto y control se pisan en «${row.textContent.trim().slice(0, 30)}»`);
    if (text.width < 90) found.push(`texto estrujado (${Math.round(text.width)} px) en «${row.textContent.trim().slice(0, 30)}»`);
  }
  for (const el of box.querySelectorAll('.btn, .segmented-opt, .badge, .gselect')) if (el.checkVisibility() && el.getBoundingClientRect().height > 32) found.push(`${el.className} parte línea «${el.textContent.trim()}»`);
  return found;
};

async function tours(lang, width, failures) {
  const t = (es, en) => (lang === 'en' ? en : es);
  /** Una sola página por combinación (Chrome no pinta las que quedan detrás de otra); se recarga si una escena falla. */
  let shared = null;
  const open = async (section) => {
    if (shared) {
      await go(shared, section === 'general' ? 'about' : 'general');
      if (section) await go(shared, section);
      return shared;
    }
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    context.setDefaultTimeout(8000);
    const page = await context.newPage();
    page.on('pageerror', (e) => failures.push(new Error(`${lang} ${width} ${section}: ${e.message}`)));
    await page.goto(`${origin}/?mock&lang=${lang}&escena=ajustes&intensity=reduced`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('.studio-intro').waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator('.composer').first().waitFor({ timeout: 20000 });
    await page.keyboard.press('Control+,');
    await page.locator('.settings-dialog').waitFor();
    if (section) await go(page, section);
    shared = page;
    return page;
  };
  /** Con la lista lateral o, en ventana estrecha, con el selector de sección. */
  const go = async (page, section) => {
    const index = SECTIONS.indexOf(section);
    const tab = page.locator('.settings-nav').nth(index);
    if (await tab.isVisible()) await tab.click();
    else {
      await page.locator('.settings-section-select').click();
      await page.locator('.gselect-item').nth(index).click();
      await page.locator('.gselect-content').waitFor({ state: 'detached' }); // al cerrarse devuelve el foco
    }
    await page.locator(`.settings-dialog[data-section=${section}]`).waitFor();
  };
  const shot = async (page, name) => {
    await page.mouse.move(2, 2);
    await page.waitForTimeout(140); // transiciones de foco y de color
    const audit = [...await page.evaluate(layout), ...await page.evaluate(contrast, '.settings-dialog')];
    if (audit.length) failures.push(new Error(`${lang} ${width} ${name}:\n  ${[...new Set(audit)].join('\n  ')}`));
    await page.screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
  };
  /** La sección desde arriba y, si no cabe, también hasta el final. */
  const whole = async (page, name) => {
    await shot(page, name);
    const box = page.locator('.settings-scroll');
    for (let part = 2; part < 7 && await box.evaluate((el) => { const top = el.scrollTop; el.scrollTop += el.clientHeight - 60; return el.scrollTop - top > 24; }); part++) await shot(page, `${name}-${part}`);
  };

  const scenes = Object.fromEntries(SECTIONS.map((section) => [section, async () => {
    const page = await open(section);
    await page.waitForTimeout(250);
    await whole(page, section);
  }]));

  /** Proveedores con todo desplegado: cuentas, catálogo y avanzado. */
  scenes['proveedores-desplegado'] = async () => {
    const page = await open('providers');
    await page.waitForTimeout(250);
    await page.evaluate(() => document.querySelectorAll('.provider-card[data-agent=claude] details').forEach((el) => { el.open = true; }));
    await whole(page, 'providers-desplegado');
  };
  scenes.capacidades = async () => {
    const page = await open('permissions');
    await page.locator('.settings-fold[data-setting=capabilities] > summary').click();
    await page.locator('.caps-row').first().waitFor();
    await whole(page, 'permissions-capacidades');
  };
  scenes['datos-desplegado'] = async () => {
    const page = await open('data');
    await page.evaluate(() => document.querySelectorAll('.settings-content details').forEach((el) => { el.open = true; }));
    await whole(page, 'data-desplegado');
    await go(page, 'about');
    await page.locator('.settings-fold > summary').first().click();
    await whole(page, 'about-desplegado');
    await go(page, 'bots');
    await page.locator('.bot-advanced').first().waitFor();
    await page.evaluate(() => document.querySelectorAll('.settings-content details').forEach((el) => { el.open = true; }));
    await whole(page, 'bots-desplegado');
  };
  scenes.fondo = async () => {
    const page = await open('appearance');
    await page.locator('.bg-categories .btn').nth(1).click();
    await page.locator('.background-preset').nth(2).click();
    await page.locator('.bg-head-actions .btn-primary').waitFor();
    await page.locator('.bg-head').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await shot(page, 'fondo-borrador');
    await page.locator('.bg-preset-management > summary').click();
    await page.locator('.background-management-actions .btn').first().click();
    await page.locator('.background-preset-form').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot(page, 'fondo-guardar');
    // Buscar no descarta el borrador.
    await page.locator('.settings-search input').fill('zoom');
    await page.locator('.settings-search input').press('Escape');
    assert.ok(await page.locator('.settings-dialog').isVisible(), 'Escape solo limpia la búsqueda');
    assert.ok(await page.locator('.bg-head-actions .btn-primary').count(), 'el borrador sigue ahí');
  };
  scenes.snippet = async () => {
    const page = await open('agents');
    await page.locator('.snippet-row .btn-icon').first().click();
    await page.locator('.snippet-form').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot(page, 'snippet-edicion');
  };
  /** Búsqueda en vivo, teclado, salto a una fila plegada, sin resultados y aviso de guardado. */
  scenes.busqueda = async () => {
    const page = await open();
    const input = page.locator('.settings-search input');
    await page.keyboard.press('Control+f');
    assert.ok(await input.evaluate((el) => el === document.activeElement), 'Ctrl+F enfoca el buscador');
    await page.keyboard.type(t('permisos', 'permissions'));
    await page.locator('.settings-hit').first().waitFor();
    await page.keyboard.press('ArrowDown');
    await shot(page, 'busqueda');
    await input.fill('xyzzy');
    await page.locator('.settings-empty').waitFor();
    await shot(page, 'busqueda-vacia');
    await input.fill(t('ejecutable de codex', 'codex executable'));
    await page.keyboard.press('Enter');
    const row = page.locator('.settings-dialog[data-section=providers] [data-setting=pathCodex]');
    await row.waitFor();
    await page.waitForFunction(() => document.querySelector('[data-setting=pathCodex]').open && document.querySelector('[data-setting=pathCodex]').contains(document.activeElement));
    await page.locator('[data-found]').waitFor();
    await shot(page, 'busqueda-salto');
    await input.fill(t('restaurar la ultima', 'restore the last'));
    await page.locator('.settings-hit').first().click();
    await page.locator('.settings-dialog[data-section=general]').waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'switch');
    await page.keyboard.press('Space');
    await page.locator('.settings-saved[data-visible]').waitFor();
    await shot(page, 'guardado');
  };

  const { fondo, ...rest } = scenes; // El borrador del fondo pide confirmación al salir de la sección: va el último.
  return Object.entries({ ...rest, fondo }).filter(([name]) => !opt('solo') || opt('solo').split(',').includes(name)).map(([name, view]) => async () => {
    await view().catch(async (e) => {
      failures.push(new Error(`${lang} ${width} ${name}: ${e.message.split('\n').slice(0, 14).join('\n')}`));
      await shared?.context().close();
      shared = null;
    });
  });
}

try {
  const failures = [], started = Date.now();
  const langs = opt('idioma') ? [opt('idioma')] : ['es', 'en'], widths = opt('ancho') ? [Number(opt('ancho'))] : [1440, 980, 760];
  const queues = await Promise.all(langs.flatMap((lang) => widths.map((w) => tours(lang, w, failures))));
  const total = queues.flat().length;
  await Promise.all(workers(6).map(async () => { while (queues.length) for (const scene of queues.shift()) await scene(); }));
  for (const f of failures) console.error('FAIL', f.message);
  if (failures.length) process.exitCode = 1;
  console.log(`${total} escenas en ${Math.round((Date.now() - started) / 1000)} s, ${failures.length} avisos. Capturas en ${out}`);
} finally {
  await browser.close();
  await server.close();
}
