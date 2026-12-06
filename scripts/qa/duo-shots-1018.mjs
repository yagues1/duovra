// Capturas del selector Duo del chat y de Ajustes → Duo (antes/después). Build QA de producción con
// fixtures (ver experience-1018.mjs); sin proveedores reales. Uso:
//   node scripts/qa/duo-shots-1018.mjs <dist> <carpeta-salida> [puerto]
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const [dist, outDir, port = '14830'] = process.argv.slice(2);
const out = resolve(outDir); mkdirSync(out, { recursive: true });
const server = await preview({ configFile: false, root: process.cwd(), build: { outDir: resolve(dist) }, preview: { host: '127.0.0.1', port: +port, strictPort: true }, logLevel: 'warn' });
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const shots = [];
try {
  for (const [w, h] of [[1366, 768], [760, 520]]) for (const lang of ['es', 'en']) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/?mock&duoon&lang=${lang}`); await page.locator('.composer-input').waitFor();
    await page.waitForTimeout(600);
    const tag = `${w}-${lang}`;
    const shot = async (name, sel) => { const p = resolve(out, `${name}-${tag}.png`); await (sel ? page.locator(sel).first().screenshot({ path: p }) : page.screenshot({ path: p })); shots.push(p); };
    await shot('chat-cerrado', '.composer-wrap');
    await page.locator('.duo-btn').click(); await page.waitForTimeout(400);
    await shot('chat-abierto');
    const adv = page.locator('.duo-menu button[aria-expanded]').filter({ hasText: /Avanzado|Advanced|Configuración avanzada/ });
    if (await adv.count()) { await adv.first().click(); await page.waitForTimeout(400); await shot('chat-avanzado'); }
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__qaStore.getState().setView('settings', 'duo')); await page.waitForTimeout(700);
    await shot('ajustes');
    const sadv = page.locator('.settings-content button[aria-expanded]').filter({ hasText: /Avanzado|Advanced|Configuración avanzada/ });
    if (await sadv.count()) { await sadv.first().click(); await page.waitForTimeout(400); await page.locator('.settings-content').evaluate((el) => { el.scrollTop = el.scrollHeight; }); await shot('ajustes-avanzado'); }
    const overflow = await page.evaluate(() => [...document.querySelectorAll('.settings-content, .duo-menu')].map((el) => el.scrollWidth - el.clientWidth));
    console.log(tag, 'desbordamiento horizontal', JSON.stringify(overflow), errors.length ? 'errores: ' + errors.join(' | ') : '');
    await page.close();
  }
} finally { await browser.close(); server.httpServer.close(); }
console.log(shots.length + ' capturas en ' + out);
