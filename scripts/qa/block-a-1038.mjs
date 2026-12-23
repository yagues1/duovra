#!/usr/bin/env node
// Bloque A de la 1.0.38 en la aplicación real con el IPC simulado (?mock): Estadísticas (nombres, entrada nueva),
// avatares y hovers de Bots y Salas, botón único del compositor, e imágenes, documentos y visor del chat.
// A 1440, 980 y 760 px en ES y EN. Datos sintéticos: no invoca proveedores.
// node scripts/qa/block-a-1038.mjs [carpeta] [--solo=stats,bots,composer,media] [--ancho=760] [--idioma=es] [--sin-build] [--headed]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, own, workers } from './_browser.mjs';
import { build, preview } from 'vite';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/1038-bloque-a');
mkdirSync(out, { recursive: true });
const port = 14751, origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-block-a-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();

/** Pasa el puntero por cada control visible de `root` y comprueba que su fondo sigue la forma de lo que lo contiene. */
async function hoverShapes(page, root, label) {
  const targets = page.locator(`${root} :is(button, summary, [role=button])`);
  const bad = new Set();
  for (let i = 0, n = await targets.count(); i < n; i++) {
    const el = targets.nth(i);
    if (!await el.isVisible() || !await el.isEnabled()) continue;
    await el.hover({ timeout: 1500 }).catch(() => {});
    const issue = await el.evaluate((node) => {
      if (!node.matches(':hover')) return null;
      const css = getComputedStyle(node), box = node.getBoundingClientRect();
      const radii = (s, b) => ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((c) => { const v = s[`border${c}Radius`].split(' ')[0]; return Math.min(v.endsWith('%') ? parseFloat(v) / 100 * b.width : parseFloat(v), b.width / 2, b.height / 2); });
      const name = `${node.tagName.toLowerCase()}.${String(node.className).split(' ').join('.')}`;
      if (/^rgba\(.*, 0\)$|^transparent$/.test(css.backgroundColor) && css.backgroundImage === 'none') return null;
      const mine = radii(css, box);
      if (Math.max(...mine) < 3) return `${name}: fondo sin radio`;
      const icon = Math.abs(box.width - box.height) < 1 && node.querySelector(':scope > .buddy');
      if (icon && Math.min(...mine) < box.width / 2 - 1) return `${name}: avatar con fondo cuadrado`;
      for (let p = node.parentElement, d = 0; p && d < 2; p = p.parentElement, d++) {
        const s = getComputedStyle(p), b = p.getBoundingClientRect();
        if (s.overflow !== 'visible' || s.display === 'contents') break;
        const outer = radii(s, b);
        const near = [[box.left - b.left, box.top - b.top], [b.right - box.right, box.top - b.top], [b.right - box.right, b.bottom - box.bottom], [box.left - b.left, b.bottom - box.bottom]];
        const at = near.findIndex(([x, y], c) => x < 1.6 && y < 1.6 && outer[c] - mine[c] > 2.5);
        if (at >= 0) return `${name}: esquina ${at} con radio ${mine[at]} dentro de ${outer[at]}`;
      }
      return null;
    });
    if (issue) bad.add(issue);
  }
  if (bad.size) throw new Error(`${label}\n  ${[...bad].join('\n  ')}`);
}

const T = {
  es: { stats: 'Estadísticas', fresh: 'Entrada nueva', stored: 'Guardada en caché', read: 'Caché leída' },
  en: { stats: 'Statistics', fresh: 'New input', stored: 'Stored in cache', read: 'Cache read' },
};

async function tours(lang, width, failures) {
  const t = T[lang];
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(8000);
  const open = async (query = '', ready = '.dock') => {
    const page = await context.newPage();
    page.on('pageerror', (e) => failures.push(new Error(`${lang} ${width}: ${e.message}`)));
    await page.goto(`${origin}/?mock&intensity=reduced&lang=${lang}${query}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator(ready).first().waitFor({ timeout: 20000 });
    return page;
  };
  const shot = async (page, name, target) => {
    await page.waitForTimeout(150);
    const audit = await page.evaluate(() => [
      ...(document.documentElement.scrollWidth > innerWidth ? ['la ventana desborda'] : []),
      ...[...document.querySelectorAll('#root [title]')].map((el) => `title en ${el.className}`),
    ]);
    if (audit.length) failures.push(new Error(`${lang} ${width} ${name}: ${audit.join(', ')}`));
    await (target ?? page).screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
  };

  const stats = async () => {
    const page = await open();
    await page.locator('.dock').getByRole('button', { name: t.stats, exact: true }).click();
    await page.locator('.sv-hero').waitFor();
    const names = await page.locator('.sv-rank-name').allTextContents();
    assert.ok(names.includes('Opus 5.6') && names.includes('Neon 4'), `nombres formales: ${names.join(', ')}`);
    assert.ok(!names.some((n) => /claude-|gemini-|gpt-\d.*-/.test(n)), `sin identificadores: ${names.join(', ')}`);
    for (const [name, file] of [['Opus 5.6', 'claude'], ['Neon 4', 'gemini']]) {
      const row = page.locator('.sv-rank-row', { hasText: name }).first();
      await row.scrollIntoViewIfNeeded();
      await row.hover();
      await page.locator('.sv-tip').waitFor();
      const tip = await page.locator('.sv-tip').innerText();
      assert.ok(tip.includes(name) && tip.includes(t.fresh) && tip.includes(t.read), tip);
      assert.equal(tip.includes(t.stored), file === 'claude', `${name}: solo Anthropic informa lo guardado en caché`);
      await shot(page, `estadisticas-${file}`);
    }
    await page.close();
  };

  const bots = async () => {
    const page = await open('&bots=flujo');
    await page.locator('.dock').getByRole('button', { name: 'Bots', exact: true }).click();
    await page.locator('.office').waitFor();
    await hoverShapes(page, '.office', 'hover en la Oficina');
    if (width < 860) await page.locator('.office-back').click();
    await page.locator('.room-row').first().waitFor();
    const snippet = await page.locator('.room-row small').first().textContent();
    assert.ok(!/[*`#]/.test(snippet), `extracto sin Markdown: ${snippet}`);
    await page.locator('.room-row').first().hover();
    if (width < 860) await shot(page, 'salas-lista');
    await hoverShapes(page, '.team-list', 'hover en la lista');
    await page.locator('.room-row').first().click();
    await page.locator('.bt-identity').waitFor();
    await shot(page, 'sala');
    await page.locator('.bt-identity').click();
    const member = page.locator('.room-member > summary').first();
    await member.waitFor();
    await member.click();
    await member.hover();
    await shot(page, 'sala-miembro-hover');
    await hoverShapes(page, '.bi', 'hover en la ficha de sala');
    await page.close();
  };

  /** Compositor: vacío, escribiendo, menú, vaciar y Escape. El botón es siempre el mismo elemento. */
  const composer = async () => {
    const page = await open('&escena=inicio&step=9000', '.composer');
    await page.locator('.studio-intro').waitFor({ state: 'hidden' });
    const input = page.locator('.composer-input'), main = page.locator('.send-split-main'), box = page.locator('.composer-wrap');
    await input.fill('Hola');
    await page.locator('.composer .send-btn:enabled').waitFor();
    const idle = await page.locator('.composer .send-btn').boundingBox();
    await input.press('Enter');
    await page.locator('.send-split[data-mode=stop]').waitFor();
    await main.evaluate((el) => { el.dataset.same = '1'; });
    const stop = await page.locator('.send-split').boundingBox();
    assert.deepEqual([stop.width, stop.height], [idle.width, idle.height], 'Detener mide lo mismo que Enviar');
    assert.ok(Math.abs(stop.x - idle.x) < 1 && Math.abs(stop.y - idle.y) < 1, 'y ocupa su mismo sitio');
    assert.equal(await page.locator('.send-split-label').evaluate((el) => Math.round(el.getBoundingClientRect().width)), 0, 'sin texto junto al icono');
    const icon = await page.locator('.send-split-icon svg').first().boundingBox();
    assert.ok(Math.abs(icon.x + icon.width / 2 - stop.x - 16) < .6 && Math.abs(icon.y + icon.height / 2 - stop.y - 16) < .6, 'icono centrado');
    await shot(page, 'compositor-vacio', box);
    await page.locator('.send-split').hover();
    await page.waitForTimeout(420);
    assert.equal(await page.locator('.send-tip').evaluate((el) => getComputedStyle(el).opacity), '1', 'nombre propio al pasar el puntero');
    await shot(page, 'compositor-vacio-nombre', page);
    await input.fill(lang === 'en' ? 'First check the edge cases' : 'Comprueba antes los casos límite');
    await page.locator('.send-split[data-mode=redirect]').waitFor();
    assert.equal(await main.getAttribute('data-same'), '1', 'es el mismo botón');
    await shot(page, 'compositor-escribiendo', box);
    const align = await page.evaluate(() => [...document.querySelectorAll('.composer-bar button')].filter((b) => b.offsetWidth > 1 && b.checkVisibility()).map((b) => { const r = b.getBoundingClientRect(); return { y: r.top + r.height / 2, l: r.left, r: r.right }; }));
    assert.ok(Math.max(...align.map((a) => a.y)) - Math.min(...align.map((a) => a.y)) <= 1, 'controles alineados');
    align.slice(1).forEach((a, i) => assert.ok(a.l >= align[i].r - .6, 'controles sin solaparse'));
    await page.locator('.send-split-more').click();
    await page.locator('.send-menu').waitFor();
    assert.equal(await page.locator('.send-menu [role=menuitem]').count(), 1, 'el menú permite detener');
    await shot(page, 'compositor-menu');
    await page.locator('.send-menu [role=menuitemradio]').nth(1).click();
    await page.locator('.send-split[data-mode=queue]').waitFor();
    await input.fill('');
    await page.locator('.send-split[data-mode=stop]').waitFor();
    await input.fill('Otra cosa');
    await input.press('Escape');
    await page.locator('.composer .send-btn').waitFor();
    assert.equal(await input.inputValue(), 'Otra cosa', 'Escape detiene y conserva el borrador');
    await page.close();
  };

  /** Hilo con cuatro imágenes y documentos, y el visor con zoom, arrastre y flechas. */
  const media = async () => {
    const page = await open('&escena=imagenes', '.msg-media');
    await page.waitForFunction(() => document.querySelectorAll('.msg-media .tool-image img').length >= 2);
    const strip = await page.locator('.msg-media').evaluate((el) => ({ h: [...new Set([...el.children].map((c) => Math.round(c.getBoundingClientRect().height)))], top: new Set([...el.children].map((c) => Math.round(c.getBoundingClientRect().top))).size, overflow: el.scrollWidth > el.clientWidth, text: el.innerText, clipped: [...el.querySelectorAll('.doc-card')].some((c) => c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1) }));
    assert.equal(strip.h.length, 1, `misma altura para imágenes y documentos: ${strip.h}`);
    assert.equal(strip.top, 1, 'una sola fila');
    assert.ok(strip.overflow, 'se desplaza en horizontal');
    assert.ok(!strip.clipped, 'las tarjetas no recortan su contenido');
    assert.ok(!/1440 × 900|JPEG ·|Imagen abierta|Image opened/.test(await page.locator('.chat-stage').innerText()), 'sin cabecera ni pie técnico');
    await shot(page, 'hilo-imagenes');
    await page.locator('.msg-media').evaluate((el) => el.scrollTo({ left: 1e4 }));
    await page.waitForTimeout(300);
    await shot(page, 'hilo-documentos');
    await page.locator('.msg-media').evaluate((el) => el.scrollTo({ left: 0 }));
    const activity = page.locator('.activity-head').last();
    await activity.click();
    await page.locator('.activity-list .tool-image img').first().waitFor();
    await page.locator('.activity-list .tool-image').first().scrollIntoViewIfNeeded();
    await shot(page, 'hilo-imagenes-agente');
    await page.locator('.msg-media').scrollIntoViewIfNeeded();
    const first = page.locator('.msg-media .tool-image-open').first();
    await first.click();
    const img = page.locator('.lightbox-stage > img[data-ready]');
    await img.waitFor();
    assert.equal((await page.locator('.lightbox-count').innerText()).trim(), '1 / 4');
    const inside = await img.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
    assert.ok(inside, 'ajustada cabe entera');
    await shot(page, 'visor-ajustado');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.lightbox-count')?.textContent.trim() === '2 / 4' && document.querySelector('.lightbox-stage > img[data-ready]'));
    await page.locator('.lightbox-next').click();
    await page.waitForFunction(() => document.querySelector('.lightbox-count')?.textContent.trim() === '3 / 4' && document.querySelector('.lightbox-stage > img[data-ready]'));
    // Rueda sobre un punto: ese punto de la imagen no se mueve (en el eje en que aún cabe entera, sigue centrada).
    const at = { x: Math.round(width * .4), y: 450 };
    const under = () => img.evaluate((el, p) => { const r = el.getBoundingClientRect(); return [(p.x - r.left) / r.width, (p.y - r.top) / r.height]; }, at);
    await page.mouse.move(at.x, at.y);
    const before = await under();
    for (let i = 0; i < 2; i++) await page.mouse.wheel(0, -200);
    await page.waitForTimeout(260);
    const after = await under();
    assert.ok(before.every((v, i) => Math.abs(v - after[i]) < .01), `zoom sobre el puntero: ${before} → ${after}`);
    await shot(page, 'visor-zoom');
    const left = () => img.evaluate((el) => el.getBoundingClientRect().left);
    const from = await left();
    await page.mouse.down(); await page.mouse.move(at.x - 60, at.y, { steps: 4 }); await page.mouse.up();
    assert.ok(Math.abs(await left() - from + 60) < 2, 'arrastrar desplaza la imagen');
    assert.equal(await page.locator('.lightbox').count(), 1, 'soltar no cierra');
    await page.keyboard.press('0');
    await page.waitForTimeout(220);
    await page.mouse.click(width / 2, 60);
    await page.locator('.lightbox').waitFor({ state: 'detached' });
    await first.click();
    await img.waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.lightbox').waitFor({ state: 'detached' });
    await page.waitForTimeout(60);
    assert.ok(await first.evaluate((el) => el === document.activeElement), 'el foco vuelve a la miniatura');
    await page.close();
  };

  return [['stats', stats], ['bots', bots], ['composer', composer], ['media', media]]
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
