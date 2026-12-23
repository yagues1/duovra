#!/usr/bin/env node
// Lámina de las mascotas: 16 estados × 3 personajes y todas las formas, detalles y estados de `<Buddy>`.
// node scripts/qa/mascots-sheet.mjs [carpeta] [--solo=claude,small,buddy-moods…] [--escala=2]
// Levanta Vite en un puerto propio y usa Chrome headless (mismo motor que WebView2). No invoca proveedores ni toca datos.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser, own, workers } from './_browser.mjs';
import { createServer } from 'vite';

const root = process.cwd();
const args = process.argv.slice(2);
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/mascots-sheet');
const only = args.find((a) => a.startsWith('--solo='))?.slice(7).split(',');
const zoom = Number(args.find((a) => a.startsWith('--escala='))?.slice(9) ?? 1);
const wanted = (name) => !only || only.includes(name);
mkdirSync(out, { recursive: true });
const port = 14741, origin = `http://127.0.0.1:${port}`;
const server = own(await createServer({
  root, envDir: false, cacheDir: resolve(root, 'output/vite-cache-sheet'),
  // Preempaqueta React antes de servir: en frío, una reoptimización a media carga duplicaría la copia.
  optimizeDeps: { entries: ['scripts/qa/mascots-sheet.fixture.tsx'], include: ['react', 'react-dom/client', 'react/jsx-dev-runtime', 'react/jsx-runtime', 'lucide-react', 'zustand', '@tauri-apps/api/core', '@tauri-apps/api/event'] },
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false, open: false, fs: { allow: [root, realpathSync(resolve(root, 'node_modules'))] } },
  plugins: [{ name: 'mascots-sheet', configureServer(s) {
    s.middlewares.use('/__sheet.html', async (req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end(await s.transformIndexHtml('/__sheet.html', '<!doctype html><html lang="es"><body style="overflow:auto"><div id="root"></div><script type="module" src="/scripts/qa/mascots-sheet.fixture.tsx"></script></body></html>'));
    });
  } }],
}));
const browser = await launchBrowser();
try {
  const errors = [];
  await server.listen();
  const open = async (query, { scale = 1, wait = 150, ...context } = {}) => {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1500 }, deviceScaleFactor: scale, ...context });
    page.on('pageerror', (e) => errors.push(`${query}: ${e.message}`));
    await page.goto(`${origin}/__sheet.html?${query}`);
    await page.locator('#sheet svg').first().waitFor({ state: 'attached', timeout: 15000 })
      .catch((e) => { throw new Error(errors.join('\n') || e.message); });
    await page.waitForTimeout(wait);
    // Ningún ID repetido y ninguna referencia `url(#…)` o `<use>` sin destino.
    const refs = await page.evaluate(() => {
      const ids = [...document.querySelectorAll('svg [id]')].map((n) => n.id);
      const known = new Set(ids);
      const broken = [];
      for (const n of document.querySelectorAll('svg *')) for (const a of n.attributes) {
        const id = /url\(#([^)]+)\)/.exec(a.value)?.[1] ?? (a.name === 'href' ? a.value.slice(1) : null);
        if (id && !known.has(id)) broken.push(id);
      }
      return { repeated: ids.length - known.size, broken, titles: document.querySelectorAll('svg title, svg[title]').length };
    });
    assert.deepEqual(refs, { repeated: 0, broken: [], titles: 0 }, query);
    return page;
  };
  const shoot = async (page, name) => { await page.locator('#sheet').screenshot({ path: resolve(out, name + '.png') }); console.log('captura:', name); };
  /** Amplía píxel a píxel: enseña lo que se ve de verdad a 16–32 px, sin suavizado. */
  const magnify = async (page, name, k) => {
    const shot = (await page.locator('#sheet').screenshot()).toString('base64');
    const lens = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await lens.setContent(`<body style="margin:0"><img style="image-rendering:pixelated" src="data:image/png;base64,${shot}">`);
    await lens.locator('img').evaluate(async (img, z) => { await img.decode(); img.style.width = img.naturalWidth * z + 'px'; }, k);
    await lens.locator('img').screenshot({ path: resolve(out, name + '.png') });
    await lens.close();
    console.log('captura:', name);
  };

  const jobs = [
    ...['claude', 'codex', 'google'].filter(wanted).flatMap((agent) => [
      async () => { const p = await open(`sheet=hero&agent=${agent}`, { wait: 1600, scale: zoom }); await shoot(p, `${agent}-176`); await p.close(); },
      async () => { const p = await open(`sheet=hero&fixed&agent=${agent}`, { reducedMotion: 'reduce', scale: zoom }); await shoot(p, `${agent}-176-fija`); await p.close(); },
    ]),
    ...[['icons', 5], ['small', 4], ['buddy-small', 3]].filter(([sheet]) => wanted(sheet)).map(([sheet, k]) => async () => { const p = await open('sheet=' + sheet); await magnify(p, sheet + '-lupa', k); await p.close(); }),
    // La misma lámina con la escala de Windows al 150 %, la habitual en portátiles.
    ...[['icons', 4]].filter(([sheet]) => wanted(sheet)).map(([sheet, k]) => async () => { const p = await open('sheet=' + sheet, { scale: 1.5 }); await magnify(p, sheet + '-lupa-150', k * 2 / 3); await p.close(); }),
    ...['buddy-moods', 'buddy-details', 'buddy-hero', 'buddy-colors'].filter(wanted).map((sheet) => async () => { const p = await open('sheet=' + sheet, { scale: zoom }); await shoot(p, sheet); await p.close(); }),
  ];
  // La primera página calienta Vite; el resto va en tandas de cuatro para no saturar el equipo.
  await jobs.shift()();
  await Promise.all(workers(4).map(async () => { while (jobs.length) await jobs.shift()(); }));
  assert.deepEqual(errors, []);
  console.log('PASS láminas en', out);
} finally {
  await browser.close();
  await server.close();
}
