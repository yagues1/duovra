// Comprobación frontend focal, transporte en memoria y navegador temporal; no QA nativa.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, realpathSync, existsSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { launchBrowser, own } from './_browser.mjs';
const root = process.cwd();
const out = resolve(root, 'output/qa/clarity-refinement');
mkdirSync(out, { recursive: true });
const origin = 'http://127.0.0.1:14736';
const server = own(await createServer({ root, envDir: false, cacheDir: resolve(out, 'vite-cache'), server: { host: '127.0.0.1', port: 14736, strictPort: true, hmr: false, open: false, fs: { allow: [root, realpathSync(resolve(root, 'node_modules'))] } }, plugins: [{ name: 'phase3-fixture', configureServer(server) { server.middlewares.use('/__phase3.html', async (_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(await server.transformIndexHtml('/__phase3.html', '<!doctype html><html lang="es"><body><div id="root"></div><script type="module" src="/scripts/qa/clarity-refinement.fixture.tsx"></script></body></html>')); }); } }] }));
const results = [];
const startedAt = new Date().toISOString();
const persist = (status) => writeFileSync(resolve(out, 'results.json'), JSON.stringify({ mode: 'frontend-mock-only', status, startedAt, results }, null, 2));
persist('running');
let browser;
let page;
const check = async (name, fn) => {
  const result = await fn();
  results.push({ name, result });
  persist('running');
  console.log('PASS ' + name);
};
try {
  await server.listen();
  browser = await launchBrowser({ args: ['--disable-background-networking', '--disable-sync', '--disable-component-update', '--no-first-run'] });
  const context = await browser.newContext({ viewport: { width: 760, height: 520 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return ['data:', 'blob:', 'about:'].includes(url.protocol) || url.origin === origin ? route.continue() : route.abort();
  });
  page = await context.newPage();
  page.on('pageerror', error => console.error('PAGEERROR ' + error.message));
  await page.goto(origin + '/__phase3.html?duo=approval');
  await page.locator('.report-dialog[open]').waitFor();
  await check('U36 pie visible a 760x520 y autorización contextual', async () => {
    const measure = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
      return { dialog: rect('.report-dialog'), header: rect('.studio-dialog-header'), footer: rect('.report-footer'), scroll: rect('.report-scroll'), send: rect('.report-footer > button:last-child') };
    });
    assert.ok(measure.send.y >= 0 && measure.send.y + measure.send.height <= 520, JSON.stringify(measure));
    assert.ok(measure.footer.y + measure.footer.height <= measure.dialog.y + measure.dialog.height + 1);
    await page.getByRole('button', { name: 'Ir a autorización', exact: true }).click();
    assert.equal(await page.locator('input[type=checkbox]').evaluate(e => document.activeElement === e), true);
    await page.waitForFunction(() => !Array.from(document.querySelectorAll('.report-locate')).some(e => e.textContent === 'Ir a autorización'));
    await page.screenshot({ path: resolve(out, 'report-760x520.png') });
    return measure;
  });
  await check('U36/X05 validación saneada 120→129 y localización de error', async () => {
    await page.locator('input[id$="-title"]').fill('x'.repeat(113) + ' a@b.co');
    await page.locator('textarea[id$="-description"]').fill('Descripción de prueba');
    await page.locator('textarea[id$="-steps"]').fill('Abrir el formulario');
    await page.locator('input[type=checkbox]').check();
    const title = page.locator('input[id$="-title"]');
    assert.equal(await title.getAttribute('aria-invalid'), 'true');
    assert.match(await page.locator('.report-status').innerText(), /129.*120/);
    assert.equal(await page.locator('.report-footer > button:last-child').isDisabled(), true);
    await page.getByRole('button', { name: 'Revisar Título del problema', exact: true }).click();
    assert.equal(await title.evaluate(e => document.activeElement === e), true);
    assert.ok(await title.getAttribute('aria-describedby'));
    await page.screenshot({ path: resolve(out, 'report-validation.png') });
    return { input: 120, effective: 129, invalid: true, located: true };
  });
  await check('U36 captura opcional, consentimiento, envío simulado y borrador recuperable', async () => {
    await page.locator('input[id$="-title"]').fill('Error reproducible');
    assert.equal(await page.locator('input[type=checkbox]').isChecked(), false);
    await page.getByRole('button', { name: 'Ir a autorización', exact: true }).click();
    await page.locator('input[type=checkbox]').check();
    const image = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8; return canvas.toDataURL('image/png').split(',')[1]; });
    await page.locator('input[type=file]').setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
    await page.getByText('Captura preparada', { exact: true }).waitFor();
    assert.equal(await page.locator('input[type=checkbox]').isChecked(), false);
    await page.locator('input[type=checkbox]').check();
    await page.getByRole('button', { name: 'Quitar la captura', exact: true }).click();
    assert.equal(await page.locator('input[type=checkbox]').isChecked(), false);
    await page.locator('input[type=checkbox]').check();
    await page.getByRole('button', { name: 'Enviar reporte', exact: true }).click();
    await page.getByRole('button', { name: 'Enviando…', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Cancelar', exact: true }).isDisabled(), true);
    await page.evaluate(() => window.phase3.rejectReport());
    await page.getByRole('button', { name: 'Reintentar', exact: true }).waitFor();
    assert.match(await page.locator('.report-alert').innerText(), /Tu texto se conserva/);
    assert.equal(await page.locator('input[id$="-title"]').inputValue(), 'Error reproducible');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.locator('#report-origin').click();
    assert.equal(await page.locator('input[id$="-title"]').inputValue(), 'Error reproducible');
    assert.equal(await page.locator('input[type=checkbox]').isChecked(), false);
    return { captureOptIn: true, invalidated: true, busy: true, recovered: true, mockSubmissions: await page.evaluate(() => window.phase3.calls.filter(c => c.command === 'submit_report_mock').length) };
  });
  if (!process.argv.includes('--report-only')) {
    const { focusScenarios } = await import('./clarity-focus-scenarios.mjs');
    await focusScenarios(page, check);
    const { identityScenarios } = await import('./clarity-identity-scenarios.mjs');
    await identityScenarios(page, check);
    const { settingsScenarios } = await import('./clarity-settings-scenarios.mjs');
    await settingsScenarios(page, check);
    // Activa la rama de estados nativos con IPC de memoria; no crea ni prueba una WebView real.
    await page.addInitScript(() => { window.__TAURI_INTERNALS__ = {}; });
    await page.goto(origin + '/__phase3.html');
    await page.waitForFunction(() => !!window.phase3);
    await check('U19 puerto disponible y navegación fallida son estados independientes', async () => {
      await page.evaluate(() => {
        const space = 'phase3-server';
        window.phase3.useLP.setState({ open: {}, expanded: false, configs: { [space]: { ...window.phase3.useLP.getState().config(space), url: 'http://localhost:5173/' } }, live: { [space]: { space, alive: false, server: { running: true, urls: ['http://localhost:5173/'], exitCode: null, command: 'fixture', lineCount: 1 } } } });
        window.phase3.mount('preview', { space });
      });
      await page.getByText('Puerto disponible. La carga de la página se comprueba al abrirla.', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Abrir vista previa', exact: true }).click();
      await page.getByText('No se pudo abrir la página.', { exact: false }).waitFor();
      assert.match(await page.locator('.lp-error').innerText(), /Fallo de navegación simulado/);
      assert.equal(await page.getByRole('button', { name: 'Abrir vista previa', exact: true }).isEnabled(), true);
      const portCalls = await page.evaluate(() => window.phase3.calls.filter(c => c.command === 'live_preview_port_open').length);
      assert.equal(portCalls, 1);
      await page.evaluate(() => {
        const space = 'phase3-server';
        const old = window.phase3.useLP.getState().live[space];
        window.phase3.useLP.setState({ open: { [space]: true }, live: { [space]: { ...old, alive: true, nav: { url: 'http://localhost:5173/', loading: false, canGoBack: false, canGoForward: false, error: 'net::ERR_CONNECTION_RESET' } } } });
      });
      await page.getByRole('heading', { name: 'No se pudo cargar la página', exact: true }).waitFor();
      await page.getByText('Hay un proceso escuchando en el puerto 5173.', { exact: true }).waitFor();
      await page.screenshot({ path: resolve(out, 'preview-port-and-load-error.png') });
      return { mockPortAvailable: true, openRejected: true, realNavigationErrorPresented: true, portCallsBeforeLoadError: portCalls, realProviderCalls: 0 };
    });
    await check('U36 estado normal inglés y servicio no disponible', async () => {
      await page.evaluate(() => { window.phase3.setLocale('en'); window.phase3.store.setState({ settings: {} }); window.phase3.mount('report', { unavailable: true }); });
      await page.getByText('This build cannot send reports. Your draft is saved on this computer.', { exact: true }).first().waitFor();
      assert.equal(await page.getByRole('button', { name: 'Send report', exact: true }).isDisabled(), true);
      const send = await page.getByRole('button', { name: 'Send report', exact: true }).boundingBox();
      assert.ok(send.y >= 0 && send.y + send.height <= 768);
      return { unavailableExplained: true, sendDisabled: true, sendVisible: true };
    });
  }
  persist('passed');
  for (const file of ['failure.txt', 'failure.png']) if (existsSync(resolve(out, file))) unlinkSync(resolve(out, file));
  console.log(JSON.stringify({ passed: results.length, output: out }));
} catch (error) {
  persist('failed');
  if (page) await page.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {});
  writeFileSync(resolve(out, 'failure.txt'), error.stack ?? String(error));
  throw error;
} finally { await browser?.close(); await server.close(); }
