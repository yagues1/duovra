#!/usr/bin/env node
// Menús de Bots y Salas dentro de la aplicación real con el IPC simulado (?mock): lista y sus menús, creador, edición,
// asistente de equipos, ficha de bot, las tres pestañas de sala y Ajustes → Bots, a 1440, 980 y 760 px en ES y EN.
// Comprueba desbordes, textos recortados, contraste, `title` y teclado. Datos sintéticos: no invoca proveedores.
// node scripts/qa/bots-menus.mjs [carpeta] [--ancho=760] [--idioma=es] [--headed]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, own, workers } from './_browser.mjs';
import { build, preview } from 'vite';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/bots-menus');
mkdirSync(out, { recursive: true });
const port = 14744, origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-bots-qa');
await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();
const T = {
  es: { newBot: 'Nuevo bot', newTeam: 'Nuevo equipo', edit: 'Editar', manage: 'Gestionar', settings: 'Ajustes', stop: 'Detener' },
  en: { newBot: 'New bot', newTeam: 'New team', edit: 'Edit', manage: 'Manage', settings: 'Settings', stop: 'Stop' },
};

/** Desbordes, textos recortados sin elipsis, contraste de texto por debajo de 4,5:1 y globos nativos. */
const audit = (page, label) => page.evaluate(() => {
  const bad = [];
  if (document.documentElement.scrollWidth > innerWidth) bad.push('la ventana desborda');
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = c; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const mix = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const lum = (c) => c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  // Con un diálogo abierto, lo de detrás está atenuado a propósito.
  const roots = document.querySelector('dialog[open]') ? document.querySelectorAll('dialog[open]') : document.querySelectorAll('.bots, .popover');
  for (const root of roots) for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.hasAttribute('title')) bad.push('title en ' + el.className);
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest('.sr-only, svg, [inert]')) continue;
    const css = getComputedStyle(el);
    if (el.matches('.bi-body, .team-list, .bot-create-body, .bot-dialog-body, .bt-scroll') && el.scrollWidth > el.clientWidth + 1) bad.push('desborda ' + el.className);
    const text = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim()).map((n) => n.data.trim()).join(' ');
    if (!text) continue;
    if (el.scrollWidth > el.clientWidth + 1 && css.display !== 'inline' && css.textOverflow !== 'ellipsis' && !css.webkitLineClamp.match(/\d/)) bad.push(`recortado: ${text}`);
    if (el.closest(':disabled, .bt-scroll')) continue;
    let back = [21, 23, 26];
    const chain = [];
    let image = false;
    for (let n = el; n; n = n.parentElement) { const s = getComputedStyle(n); chain.push(rgba(s.backgroundColor)); if (n.matches('.bi-tile')) image = true; }
    if (image) continue; // Mosaicos con degradado propio: blanco sobre granate o azul oscuro.
    for (const c of chain.reverse()) back = mix(c, back);
    const [a, b] = [lum(mix(rgba(css.color), back)), lum(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) bad.push(`contraste ${ratio.toFixed(2)}: ${text}`);
  }
  return [...new Set(bad)];
}).then((bad) => { if (bad.length) throw new Error(`${label}\n  ${bad.join('\n  ')}`); });

/** Recorridos de un idioma y un ancho; cada uno abre su página y se pueden repartir en cualquier orden. */
async function tours(lang, width, failures) {
  const t = T[lang];
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(8000);
  const open = async (query = '') => {
    const page = await context.newPage();
    page.on('pageerror', (e) => failures.push(new Error(`${lang} ${width}: ${e.message}`)));
    await page.goto(`${origin}/?mock&intensity=reduced&lang=${lang}${query}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('.dock').getByRole('button', { name: 'Bots', exact: true }).click({ timeout: 20000 });
    // Se entra por la Oficina; en ventanas estrechas la lista está un paso atrás.
    await page.locator('.office').waitFor();
    if (width < 860) await page.locator('.office-back').click();
    await page.locator('.team-row').first().waitFor();
    return page;
  };
  const shot = async (page, name) => {
    await page.waitForTimeout(150);
    await page.screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
    await audit(page, `${lang} ${width} ${name}`).catch((e) => failures.push(e));
  };
  const item = (page, name) => page.getByRole('menuitem', { name, exact: true });
  const rowMenu = async (page, row) => { await row.hover(); await row.locator('.team-more').click(); await page.getByRole('menu').waitFor(); };
  const unfold = (page, root, i = 0) => page.locator(`${root} .bot-advanced > summary`).nth(i).click();

  const list = async () => {
    const page = await open();
    if (width < 860) await shot(page, 'lista');
    await page.locator('.team-new').click();
    await item(page, t.newBot).waitFor();
    await shot(page, 'menu-crear');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'team-new', 'Escape devuelve el foco a Crear');
    await page.locator('.team-head-btn').click();
    await shot(page, 'menu-todos');
    await page.keyboard.press('Escape');
    const busy = page.locator('.team-item[data-moment=needs]').first();
    await rowMenu(page, busy);
    await item(page, t.stop).waitFor();
    await shot(page, 'menu-bot');
    await page.keyboard.press('Escape');
    // Clic derecho: el mismo menú, junto al puntero.
    await page.locator('.room-item').first().click({ button: 'right' });
    await item(page, t.manage).waitFor();
    await shot(page, 'menu-sala');
    await item(page, t.manage).click();
    await page.locator('.bi-seg').waitFor();
    await page.close();
  };
  const creator = async () => {
    const page = await open();
    await page.locator('.team-new').click();
    await item(page, t.newBot).click();
    await page.locator('.bot-create-fields .gselect').first().waitFor();
    assert.equal(await page.locator('.bot-create-canvas .bot-advanced[open]').count(), 0, 'lo avanzado empieza plegado');
    await shot(page, 'creador');
    await page.locator('.bot-swatches-details [role=radio]').nth(4).click();
    await unfold(page, '.bot-create-canvas');
    await page.locator('.bot-create-canvas .bot-advanced').scrollIntoViewIfNeeded();
    await shot(page, 'creador-avanzado');
    await page.close();
  };
  const assistant = async () => {
    const page = await open('&bots=equipo');
    await page.locator('.team-new').click();
    await item(page, t.newTeam).click();
    await page.locator('.ba-idea:enabled').first().waitFor();
    await shot(page, 'asistente');
    await page.locator('.ba-idea').first().click();
    await page.locator('.ba-plan').waitFor();
    assert.equal(await page.locator('.ba-plan details[open]').count(), 0, 'la propuesta se enseña plegada');
    await shot(page, 'asistente-propuesta');
    await page.locator('.ba-plan-soul > summary').nth(1).click();
    await unfold(page, '.ba-plan');
    await page.locator('.ba-plan-actions .btn').first().click();
    assert.ok(await page.evaluate(() => document.activeElement.classList.contains('composer-input')), 'Pedir cambios lleva al compositor');
    await shot(page, 'asistente-detalle');
    await page.close();
  };
  const bot = async () => {
    const page = await open();
    await page.locator('.team-row').first().click();
    await page.locator('.bt-identity').waitFor();
    await shot(page, 'conversacion');
    await page.locator('.bt-identity').click();
    await page.locator('.bi-tile').first().waitFor();
    await shot(page, 'bot-perfil');
    await unfold(page, '.bi');
    await page.locator('.bi .bi-adjust-btn').scrollIntoViewIfNeeded();
    await shot(page, 'bot-avanzado');
    await page.locator('.bi-tile').first().click();
    await shot(page, 'bot-soul');
    await page.locator('.bi-back-btn').click();
    await page.locator('.bi-tile').nth(1).click();
    await shot(page, 'bot-memoria');
    await page.locator('.bi-back-btn').click();
    await page.locator('.bi-seg-btn').nth(1).click();
    await shot(page, 'bot-rutinas');
    await page.locator('.bi-seg-btn').nth(1).press('ArrowRight');
    await shot(page, 'bot-actividad');
    await page.locator('.bi-head-main .btn-icon').first().click();
    await page.locator('.bot-dialog .gselect').first().waitFor();
    await shot(page, 'editar');
    await page.keyboard.press('Escape');
    await page.locator('.bot-dialog').waitFor({ state: 'detached' });
    await page.close();
  };
  const room = async () => {
    const page = await open('&bots=flujo');
    await page.locator('.room-row').first().click();
    await page.locator('.bt-room .room-progress').waitFor();
    await shot(page, 'sala');
    await page.locator('.bt-identity').click();
    await page.locator('.room-member').first().waitFor();
    await shot(page, 'sala-equipo');
    await page.locator('.room-member > summary').nth(1).click();
    await shot(page, 'sala-miembro');
    await page.locator('.room-leader-avatar-btn').click();
    await shot(page, 'sala-lider-aspecto');
    await page.locator('.bi-seg-btn').nth(1).click();
    await shot(page, 'sala-ajustes');
    for (const i of [0, 1, 2]) await unfold(page, '.bi', i);
    await shot(page, 'sala-ajustes-abierto');
    await page.locator('.bi-seg-btn').nth(2).click();
    await page.locator('.room-file-group').first().waitFor();
    await shot(page, 'sala-archivos');
    await page.close();
  };
  const settings = async () => {
    const page = await open();
    await page.locator('.dock').getByRole('button', { name: t.settings, exact: true }).click();
    await page.getByRole('tab', { name: 'Bots', exact: true }).click();
    await page.locator('.bots-quota').waitFor();
    await page.waitForTimeout(400);
    await shot(page, 'ajustes');
    for (const i of [0, 1]) await unfold(page, 'dialog[open]', i);
    await page.locator('.bots-storage-path').scrollIntoViewIfNeeded();
    await shot(page, 'ajustes-abierto');
    await page.close();
  };
  return [bot, room, assistant, settings, list, creator].map((view) => async () => {
    const before = failures.length;
    await view().catch((e) => failures.push(new Error(`${lang} ${width} ${view.name}: ${e.message.split('\n').slice(0, 6).join('\n')}`)));
    console.log(`${failures.length === before ? 'PASS' : 'FAIL'} ${lang} ${width} ${view.name}`);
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
