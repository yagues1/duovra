// Smoke local exclusivamente sintético. No usa perfiles, cuentas o red externos.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { parseRange, earliestDay } from '../contract.mjs';

const type = {
  html: 'text/html', mjs: 'text/javascript', js: 'text/javascript',
  css: 'text/css', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json',
};
const allowed = new Set(['index.html', 'styles.css', 'app.mjs', 'model.mjs', 'i18n.mjs', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'sw.js']);
let authorized = true;

function buildSyntheticStats(range) {
  const metrics = [
    { metric: 'opens', key: 'total', value: 48 },
    { metric: 'new_installations', key: 'total', value: 6 },
    { metric: 'active_installations', key: 'day', value: 4 },
    { metric: 'messages', key: 'total', value: 120 },
    { metric: 'messages', key: 'completed', value: 108 },
    { metric: 'messages', key: 'failed', value: 8 },
    { metric: 'messages', key: 'cancelled', value: 4 },
    { metric: 'models', key: 'claude_sonnet', value: 48 },
    { metric: 'models', key: 'codex_gpt6', value: 42 },
    { metric: 'models', key: 'google_neon', value: 18 },
    { metric: 'models', key: 'google_orchestrator', value: 12 },
    { metric: 'features', key: 'chat', value: 32 },
    { metric: 'features', key: 'workbench', value: 24 },
    { metric: 'features', key: 'live_preview', value: 14 },
    { metric: 'features', key: 'worktrees', value: 11 },
    { metric: 'features', key: 'news', value: 9 },
    { metric: 'features', key: 'auto_compact', value: 7 },
    { metric: 'features', key: 'google_orchestrator', value: 6 },
    { metric: 'startup_ms', key: 'total', value: null, samples: 24, counts: [4, 12, 5, 2, 1, 0, 0, 0, 0] },
    { metric: 'session_seconds', key: 'total', value: null, samples: 24, counts: [2, 6, 8, 5, 2, 1, 0, 0, 0] },
    { metric: 'unexpected_closes', key: 'unclean', value: 2 },
    { metric: 'errors', key: 'provider', value: 4 },
    { metric: 'failed_operations', key: 'send', value: 3 },
    { metric: 'language', key: 'es', value: 14 },
    { metric: 'language', key: 'en', value: 6 },
    { metric: 'ram_mib', key: 'backend', value: null, samples: 20, counts: [0, 4, 10, 5, 1, 0, 0, 0, 0] },
    { metric: 'cpu_percent', key: 'backend', value: null, samples: 20, counts: [16, 3, 1, 0, 0, 0, 0, 0, 0] },
  ];
  const days = [range.from, range.to].filter((d, i, a) => a.indexOf(d) === i);
  const series = metrics.flatMap(row => days.map(day => ({ day, ...row })));
  return {
    range,
    metrics,
    series,
    activeInstallations: 4,
    activeSeries: days.map(day => ({ day, value: 4 })),
    activeMonths: [],
    threshold: 3,
    versions: ['1.0.19', '1.0.18', '1.0.12'],
    versionBreakdown: [
      { version: '1.0.19', activeDays: 22, opens: 34 },
      { version: '1.0.18', activeDays: 10, opens: 14 },
      { version: '1.0.12', activeDays: null, opens: null, suppressed: true },
    ],
    githubDownloads: 340,
    githubObservedAt: '2026-12-07T18:00:00Z',
    retention: { liveDays: 82, earliestDay: earliestDay() },
  };
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/auth/logout') {
    authorized = false;
    res.writeHead(200, { 'Content-Type': 'text/html', 'Clear-Site-Data': '"cache", "cookies", "storage"' });
    res.end('<h1 id="signed-out">Signed out</h1>');
    return;
  }
  if (url.pathname === '/api/v1/stats') {
    if (!authorized) { res.writeHead(403); res.end(); return; }
    const range = parseRange(url);
    if (!range) { res.writeHead(400); res.end(); return; }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(buildSyntheticStats(range)));
    return;
  }
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!allowed.has(name)) { res.writeHead(404); res.end(); return; }
  try {
    res.setHeader('Content-Type', type[name.split('.').pop()]);
    res.end(await readFile(new URL('dist/' + name, import.meta.url)));
  } catch {
    res.writeHead(500);
    res.end();
  }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.DUOVRA_QA_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--disable-extensions', '--renderer-process-limit=1'],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'allow' });
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.goto(origin);
  await page.locator('#dashboard').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#tab-overview').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('.tabs').evaluate(el => getComputedStyle(el).position), 'fixed');
  assert.match(await page.locator('#highlights').textContent(), /Completados/);

  // Recorremos las 5 pestañas verificando contenido y cero desbordamiento horizontal en iPhone (390x844).
  for (const [id, pattern] of [
    ['tab-overview', /Completados/],
    ['tab-adoption', /1\.0\.19/],
    ['tab-providers', /Orchestrator/],
    ['tab-performance', /p95/],
    ['tab-health', /Muestra parcial opcional/],
  ]) {
    await page.locator('#' + id).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `overflow en ${id}`);
    assert.match(await page.locator('#content').textContent(), pattern, id);
  }

  // En adopción verificamos separación de GitHub.
  await page.locator('#tab-adoption').click();
  assert.match(await page.locator('#cards').textContent(), /Fuente: GitHub/);

  // Sin filtro horario, filtros diarios y comparación funcionan.
  assert.equal(await page.locator('#period option[value="24h"]').count(), 0, 'sin filtro horario');
  await page.locator('#tab-overview').click();
  await page.locator('#period').selectOption('7');
  await page.locator('#filters button').click();
  await page.locator('#dashboard').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#chart-rows tr').count(), 7);
  await page.locator('#compare').selectOption('previous');
  await page.locator('#filters button').click();
  await page.locator('#dashboard').waitFor({ state: 'visible' });
  assert.match(await page.locator('#cards').textContent(), /0\s*%/);

  // Cambio ES/EN y ausencia de CacheStorage.
  await page.locator('#language').selectOption('en');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.equal(await page.evaluate(async () => ('caches' in self ? (await caches.keys()).length : 0)), 0);

  // Cierre de sesión y bloqueo posterior con 403.
  await page.locator('#logout').click();
  await page.locator('#signed-out').waitFor({ state: 'visible' });
  assert.equal(new URL(page.url()).pathname, '/auth/logout');
  await page.goto(origin);
  await page.locator('#auth').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#cards').textContent(), '');
  assert.equal(await page.locator('#dashboard').isVisible(), false);
  assert.equal(await page.evaluate(async () => ('caches' in self ? (await caches.keys()).length : 0)), 0);
  assert.deepEqual(errors, []);
  await context.close();
  console.log('Dashboard smoke: 5 sections, mobile PWA, daily filters, comparison, percentiles, ES/EN, no cache and logout passed (synthetic).');
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
