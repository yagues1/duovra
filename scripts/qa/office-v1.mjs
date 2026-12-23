#!/usr/bin/env node
// Oficina de Bots dentro de la aplicación real con el IPC simulado (?mock): estudio pequeño, estudio grande y detalle con
// zoom y ficha abierta, a 1440, 980 y 760 px en ES y EN, más el icono de Bots en la barra lateral y el Dock.
// Comprueba cámara, fichas, permisos, teclado, contraste, recortes y `title`. Datos sintéticos: no invoca proveedores.
// node scripts/qa/office-v1.mjs [carpeta] [--ancho=1440] [--idioma=es] [--solo=grande] [--sin-build] [--headed]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { launchBrowser, own, workers } from './_browser.mjs';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/office-v1');
mkdirSync(out, { recursive: true });
const port = 14746, origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-office-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();
const T = {
  es: { office: 'Oficina', approve: 'Aprobar', deny: 'Denegar', chat: 'Abrir chat', stop: 'Detener', room: 'Abrir sala', center: 'Centrar', zoomIn: 'Acercar', needs: '1 te necesita' },
  en: { office: 'Office', approve: 'Approve', deny: 'Deny', chat: 'Open chat', stop: 'Stop', room: 'Open room', center: 'Center', zoomIn: 'Zoom in', needs: '1 needs you' },
};

/** Globos nativos, textos recortados, contraste por debajo de 4,5:1 y controles de la Oficina fuera de su panel. */
const audit = (page, label) => page.evaluate(() => {
  const bad = [];
  if (document.documentElement.scrollWidth > innerWidth) bad.push('la ventana desborda');
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const seen = new Map();
  const read = (c) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = c; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const rgba = (c) => seen.get(c) ?? (seen.set(c, read(c)), seen.get(c));
  const mix = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const lum = (c) => c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const area = document.querySelector('.office')?.getBoundingClientRect();
  for (const el of document.querySelectorAll(':is(.bots, .popover, .popover *, .bots *):not(svg *)')) {
    if (el.hasAttribute('title')) bad.push('title en ' + el.className);
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest('.sr-only, svg, [inert]')) continue;
    const css = getComputedStyle(el), box = el.getBoundingClientRect();
    if (area && el.matches('.office-pill, .office-zoom') && (box.left < area.left || box.right > area.right || box.bottom > area.bottom)) bad.push('se sale ' + el.className);
    const text = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim()).map((n) => n.data.trim()).join(' ');
    if (!text || el.closest(':disabled')) continue;
    if (el.scrollWidth > el.clientWidth + 1 && css.display !== 'inline' && css.textOverflow !== 'ellipsis' && !css.webkitLineClamp.match(/\d/)) bad.push(`recortado: ${text}`);
    let back = [21, 23, 26];
    const chain = [];
    for (let n = el; n; n = n.parentElement) chain.push(rgba(getComputedStyle(n).backgroundColor));
    for (const c of chain.reverse()) back = mix(c, back);
    const [a, b] = [lum(mix(rgba(css.color), back)), lum(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) bad.push(`contraste ${ratio.toFixed(2)}: ${text}`);
  }
  return [...new Set(bad)];
}).then((bad) => { if (bad.length) throw new Error(`${label}\n  ${bad.join('\n  ')}`); });

const scale = (page) => page.locator('.office-world').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);

async function tours(lang, width, failures) {
  const t = T[lang];
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(8000);
  const open = async (scene, before, motion = 'reduce') => {
    const page = await context.newPage();
    if (motion !== 'reduce') await page.emulateMedia({ reducedMotion: motion });
    page.on('pageerror', (e) => failures.push(new Error(`${lang} ${width}: ${e.message}`)));
    page.on('console', (m) => { if (m.type() === 'error') failures.push(new Error(`${lang} ${width} consola: ${m.text().slice(0, 300)}`)); });
    await page.goto(`${origin}/?mock${motion === 'reduce' ? '&intensity=reduced' : ''}&lang=${lang}&bots=${scene}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const bots = page.locator('.dock').getByRole('button', { name: 'Bots', exact: true });
    await bots.waitFor({ timeout: 20000 });
    await before?.(page);
    await bots.click();
    await page.locator('.office').waitFor();
    // Los turnos en marcha llegan por eventos poco después de cargar.
    await page.waitForTimeout(700);
    return page;
  };
  const shot = async (page, name) => {
    await page.waitForTimeout(150);
    await page.screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
    await audit(page, `${lang} ${width} ${name}`).catch((e) => failures.push(e));
  };
  const card = (page) => page.locator('.popover.of-pop');

  const pequeno = async () => {
    // El icono en el Dock, con la barra de conversaciones a la vista y sin ella.
    const page = await open('oficina', async (p) => {
      const nav = p.locator('#conversation-nav-toggle');
      for (let i = 0; i < 2; i++) {
        await p.waitForTimeout(400);
        const shown = await nav.getAttribute('aria-pressed') === 'true';
        await p.screenshot({ path: resolve(out, `icono-barra-${shown ? 'expandida' : 'colapsada'}-${width}-${lang}.png`), clip: { x: 0, y: 0, width: Math.min(width, 440), height: 440 } });
        await nav.dispatchEvent('click');
      }
    });
    assert.equal(await page.locator('.of-bot').count(), 4, '3 bots y el Líder de la sala');
    await shot(page, 'estudio-pequeno');
    await page.close();
  };
  const grande = async () => {
    const page = await open('oficina-grande');
    assert.equal(await page.locator('.of-bot').count(), 16, '14 bots y 2 Líderes');
    assert.equal(await page.locator('.of-room').count(), 3);
    assert.equal(await page.locator('.of-bot[data-signal=permission]').count(), 1);
    await shot(page, 'estudio-grande');
    // Encuadre: toda la planta cabe al abrir.
    const fits = await page.evaluate(() => {
      const v = document.querySelector('.office').getBoundingClientRect(), s = document.querySelector('.of-shell').getBBox(), m = document.querySelector('.of-shell').getScreenCTM();
      return s.x * m.a + m.e >= v.left - 24 && (s.x + s.width) * m.a + m.e <= v.right + 24;
    });
    assert.ok(fits, 'la planta cabe a lo ancho al abrir');
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: t.zoomIn, exact: true }).click();
    await shot(page, 'detalle-zoom');
    // El icono de Bots en la cabecera de la sección, en la barra desplegada y en el Dock.
    if (width < 860) { await page.locator('.office-back').click(); await page.locator('.team-office').waitFor(); await shot(page, 'icono-seccion'); }
    else await page.locator('.team-head').screenshot({ path: resolve(out, `icono-seccion-${width}-${lang}.png`) });
    await page.locator('.dock').screenshot({ path: resolve(out, `icono-dock-${width}-${lang}.png`) });
    if (width < 860) await page.getByRole('button', { name: t.office, exact: true }).click();
    await page.getByRole('button', { name: t.center, exact: true }).click();
    await detalle(page);
    await page.close();
  };
  const detalle = async (page) => {
    const start = await scale(page);
    await page.getByRole('button', { name: t.needs, exact: true }).click();
    assert.ok(await scale(page) > start, 'la píldora acerca la cámara a quien espera');
    await page.locator('.of-bot[data-signal=permission] .of-bot-btn').click();
    await card(page).getByRole('button', { name: t.deny, exact: true }).waitFor();
    await shot(page, 'detalle-permiso');
    await card(page).getByRole('button', { name: t.approve, exact: true }).click();
    await page.locator('.of-bot[data-signal=permission]').waitFor({ state: 'detached' });
    assert.equal(await card(page).getByRole('button', { name: t.stop, exact: true }).count(), 1, 'trabajando: se puede detener');
    await page.keyboard.press('Escape');
    // Arrastrar mueve el plano y no abre ninguna ficha.
    const at = () => page.locator('.office-world').evaluate((el) => el.style.transform);
    const box = await page.locator('.office').boundingBox(), before = await at();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 40, { steps: 5 });
    await page.mouse.up();
    assert.notEqual(await at(), before, 'arrastrar mueve el plano');
    assert.equal(await card(page).count(), 0, 'arrastrar no abre fichas');
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(80);
    await page.getByRole('button', { name: t.center, exact: true }).click();
    assert.ok(Math.abs(await scale(page) - start) < 0.001, 'Centrar vuelve al encuadre inicial');
    await page.locator('.office-view').focus();
    await page.keyboard.press('+');
    assert.ok(await scale(page) > start, 'el teclado acerca');
    await page.keyboard.press('0');
    await page.locator('.of-room-btn').first().click();
    await card(page).getByRole('button', { name: t.room, exact: true }).waitFor();
    await shot(page, 'detalle-sala');
    await card(page).getByRole('button', { name: t.room, exact: true }).click();
    await page.locator('.bt-room').waitFor();
    if (width < 860) await page.locator('.bt-back').click();
    await page.getByRole('button', { name: t.office, exact: true }).click();
    await page.locator('.office').waitFor();
  };
  // Con movimiento: quien termina se levanta y camina a la zona común; sin foco, la escena se detiene.
  const vida = async () => {
    const page = await open('oficina-grande', undefined, 'no-preference');
    const mara = page.locator('.of-bot').filter({ has: page.locator('[data-bot=mara]') });
    const where = () => mara.evaluate((el) => el.style.transform);
    const desk = await where();
    await mara.locator('.of-bot-btn').click();
    await card(page).getByRole('button', { name: t.stop, exact: true }).click();
    await page.keyboard.press('Escape');
    await mara.locator('.buddy[data-mood=walking]').waitFor();
    await page.waitForTimeout(700);
    const halfway = await where();
    await page.screenshot({ path: resolve(out, `vida-paseo-${width}-${lang}.png`) });
    await mara.locator('.buddy:not([data-mood=walking])').waitFor();
    const lounge = await where();
    assert.equal(new Set([desk, halfway, lounge]).size, 3, 'sale del escritorio, pasa por el pasillo y llega a otro sitio');
    // Fluidez del arrastre con toda la plantilla animada.
    const box = await page.locator('.office').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.evaluate(() => { const f = window.__frames = []; let last = performance.now(); const tick = (now) => { f.push(now - last); last = now; window.__raf = requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 0; i < 60; i++) await page.mouse.move(cx + Math.sin(i / 8) * 160, cy + Math.cos(i / 8) * 90);
    await page.mouse.up();
    const frames = await page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__frames.slice(2).sort((a, b) => a - b); });
    console.log(`     arrastre con 16 bots: mediana ${frames[Math.floor(frames.length / 2)].toFixed(1)} ms por cuadro, p95 ${frames[Math.floor(frames.length * 0.95)].toFixed(1)} ms (${frames.length} cuadros, headless)`);
    const moving = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.office')).length);
    assert.ok(await moving() > 0, 'los bots respiran');
    await page.evaluate(() => document.documentElement.setAttribute('data-away', ''));
    assert.equal(await moving(), 0, 'sin foco no queda ninguna animación en marcha');
    await page.close();
  };
  return [...(width === 1440 && lang === 'es' ? [vida] : []), grande, pequeno].filter((view) => !opt('solo') || opt('solo').split(',').includes(view.name)).map((view) => ({ name: view.name, run: async () => {
    const before = failures.length;
    await view().catch((e) => failures.push(new Error(`${lang} ${width} ${view.name}: ${e.message.split('\n').slice(0, 6).join('\n')}`)));
    console.log(`${failures.length === before ? 'PASS' : 'FAIL'} ${lang} ${width} ${view.name}`);
  } }));
}

try {
  const failures = [];
  const langs = opt('idioma') ? [opt('idioma')] : ['es', 'en'], widths = opt('ancho') ? [Number(opt('ancho'))] : [1440, 980, 760];
  // La fluidez se mide sin nada más en marcha.
  const alone = (job) => job.name === 'vida';
  const jobs = (await Promise.all(langs.flatMap((lang) => widths.map((w) => tours(lang, w, failures))))).flat();
  for (const job of jobs.filter(alone)) { jobs.splice(jobs.indexOf(job), 1); await job.run(); }
  await Promise.all(workers(5).map(async () => { while (jobs.length) await jobs.shift().run(); }));
  for (const f of failures) console.error('FAIL', f.message);
  if (failures.length) process.exitCode = 1;
  console.log('Capturas en', out);
} finally {
  await browser.close();
  await server.close();
}
