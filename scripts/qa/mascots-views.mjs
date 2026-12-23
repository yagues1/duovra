#!/usr/bin/env node
// Mascotas dentro de la aplicación real, con el IPC simulado (?mock): Chat, barra lateral, compositor,
// selector de agente, Bots, creador, sala y Estadísticas a 1440, 980 y 760 px, en ES y EN. No invoca proveedores ni toca datos.
// node scripts/qa/mascots-views.mjs [carpeta] [--ancho=760] [--idioma=es]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, own, workers } from './_browser.mjs';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/mascots-views');
mkdirSync(out, { recursive: true });
const port = 14742, origin = `http://127.0.0.1:${port}`;
const server = own(await createServer({ root: process.cwd(), envDir: false, cacheDir: resolve('output/vite-cache-views'), logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, hmr: false, open: false } }));
const browser = await launchBrowser();
const T = { es: { stats: 'Estadísticas', bots: 'Bots', nav: 'Mostrar conversaciones', bot: 'Nuevo bot' }, en: { stats: 'Statistics', bots: 'Bots', nav: 'Show conversations', bot: 'New bot' } };

/** Mascotas visibles: con dibujo, sin recortar por la ventana, sin IDs repetidos ni referencias rotas. */
const audit = (page, label, within) => page.evaluate((scope) => {
  const ids = [...document.querySelectorAll('svg.m2 [id], svg.buddy [id]')].map((n) => n.id);
  const bad = [];
  let seen = 0;
  for (const svg of document.querySelectorAll('svg.m2, svg.buddy')) {
    if (!svg.closest(scope)) continue;
    const r = svg.getBoundingClientRect();
    if (!r.width || !svg.checkVisibility({ visibilityProperty: true })) continue;
    seen++;
    if (!svg.querySelector('path, use')) bad.push('vacía');
    if (Math.abs(r.width - r.height) > 1) bad.push(`deformada ${r.width}×${r.height}`);
    for (const n of svg.querySelectorAll('*')) for (const a of n.attributes) {
      const id = /url\(#([^)]+)\)/.exec(a.value)?.[1] ?? (a.name === 'href' ? a.value.slice(1) : null);
      if (id && !document.getElementById(id)) bad.push('referencia ' + id);
    }
  }
  return { seen, bad, repeated: ids.length - new Set(ids).size, overflow: document.documentElement.scrollWidth > innerWidth };
}, within).then((r) => {
  assert(r.seen > 0, `${label}: sin mascotas visibles`);
  assert.deepEqual({ bad: r.bad, repeated: r.repeated, overflow: r.overflow }, { bad: [], repeated: 0, overflow: false }, label);
  return r.seen;
});

async function tour(lang, width) {
  const errors = [];
  const context = await browser.newContext({ viewport: { width, height: 860 } });
  const load = async (query) => {
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${origin}/?mock&backdrop=dots&step=450&lang=${lang}&${query}`);
    await page.locator('.composer').waitFor({ timeout: 20000 }).catch((e) => { throw new Error(errors.join('\n') || e.message); });
    await page.waitForTimeout(900);
    return page;
  };
  const VIEW = { chat: '.composer, .mascot-host', vacia: '.mascot-host', turno: '.mascot-host, .app-body', bots: '.bots', sala: '.bots', selector: '[role=menu]', creador: '.bot-create-canvas', estadisticas: '.sv-bot-avatar' };
  const shot = async (page, name) => {
    await page.waitForTimeout(350);
    const seen = await audit(page, `${lang} ${width} ${name}`, VIEW[name]);
    await page.screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
    console.log(`PASS ${lang} ${width} ${name}: ${seen} mascotas`);
  };
  const dock = (page, name) => page.locator('.dock').getByRole('button', { name, exact: true }).click();

  await Promise.all([
    (async () => {
      const page = await load('');
      await shot(page, 'chat');
      // Las tres mascotas juntas, a tamaño de icono y sobre la superficie del menú.
      await page.locator('.agent-btn').click();
      await page.locator('[role=menu] .mascot').first().waitFor();
      await shot(page, 'selector');
      await page.keyboard.press('Escape');
      // Conversación vacía (mascota grande) y un turno simulado hasta el permiso (barra lateral y halo).
      const row = page.getByText('Conversación vacía', { exact: true }).first();
      if (!await row.isVisible()) await page.locator('#conversation-nav-toggle').click();
      await row.click();
      await page.locator('.mascot-host[data-empty]').waitFor();
      await shot(page, 'vacia');
      await page.locator('.composer-input').fill('Arregla el botón de enviar y añade un test');
      await page.locator('.composer-input').press('Enter');
      await page.locator('.mascot-host [data-s="permission"]').waitFor({ timeout: 20000 });
      await page.waitForTimeout(700);
      await shot(page, 'turno');
      await dock(page, T[lang].stats);
      // Ámbito Bots: es donde las estadísticas enseñan mascotas. Se espera a la suya, no a la del chat que se va.
      await page.locator('.sv-scope').getByRole('radio', { name: 'Bots', exact: true }).click();
      await page.locator('.sv-bot-avatar svg.buddy').first().waitFor({ timeout: 10000 });
      await page.locator('.sv-bot-avatar').first().scrollIntoViewIfNeeded();
      await shot(page, 'estadisticas');
      await page.close();
    })(),
    (async () => {
      const page = await load('bots=sala');
      await dock(page, T[lang].bots);
      await page.locator('.office').waitFor();
      if (width < 860) await page.locator('.office-back').click();
      await page.locator('.team-item').first().waitFor({ state: 'attached' });
      await shot(page, 'bots');
      const room = page.locator('.room-item button').first();
      if (!await room.isVisible()) await page.locator('#conversation-nav-toggle').click();
      await room.click();
      await shot(page, 'sala');
      await page.close();
    })(),
    (async () => {
      const page = await load('bots=sala');
      await dock(page, T[lang].bots);
      await page.locator('.office').waitFor();
      if (width < 860) await page.locator('.office-back').click();
      await page.locator('.team-item').first().waitFor({ state: 'attached' });
      const add = page.locator('.team-new');
      if (!await add.isVisible()) await page.locator('#conversation-nav-toggle').click();
      await add.click();
      await page.getByRole('menuitem', { name: T[lang].bot }).click();
      await page.locator('.bot-look-stage svg.buddy').waitFor();
      await shot(page, 'creador');
      await page.close();
    })(),
  ]);
  await context.close();
  assert.deepEqual(errors, [], `${lang} ${width}`);
}

try {
  await server.listen();
  const jobs = (opt('idioma') ? [opt('idioma')] : ['es', 'en']).flatMap((lang) => (opt('ancho') ? [Number(opt('ancho'))] : [1440, 980, 760]).map((w) => () => tour(lang, w)));
  // Calienta Vite: en frío descubre dependencias y recarga la página a mitad.
  const warm = await browser.newPage();
  for (let i = 0; i < 4 && !(await warm.locator('.composer').isVisible()); i++) {
    await warm.goto(origin + '/?mock').catch(() => {});
    await warm.locator('.composer').waitFor({ timeout: 12000 }).catch(() => {});
  }
  await warm.close();
  await Promise.all(workers(2).map(async () => { while (jobs.length) await jobs.shift()(); }));
  console.log('PASS vistas en', out);
} finally {
  await browser.close();
  await server.close();
}
