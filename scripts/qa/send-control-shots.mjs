#!/usr/bin/env node
// Capturas y medidas del control de envío (1.0.37) con el IPC simulado: reposo, turno sin texto, turno con
// texto (menú cerrado y abierto) y turno de un proveedor que no admite redirigir, a 1440, 980 y 760 px.
// Requiere un servidor con VITE_DUOVRA_QA=1 en QA_URL. Uso: node scripts/qa/send-control-shots.mjs <carpeta> <es|en>
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchBrowser } from './_browser.mjs';

const [outDir = 'output/qa/send-control', lang = 'es'] = process.argv.slice(2);
const base = process.env.QA_URL ?? 'http://localhost:1437';
const t = lang === 'en'
  ? { field: 'Message', stop: 'Stop the run', more: 'Change how it is sent', redirect: 'Redirect', queue: 'Queue', send: 'Send message', draft: 'First check the edge cases with negative numbers' }
  : { field: 'Mensaje', stop: 'Detener la ejecución', more: 'Cambiar cómo se envía', redirect: 'Redirigir', queue: 'Encolar', send: 'Enviar mensaje', draft: 'Comprueba antes los casos límite con números negativos' };
mkdirSync(outDir, { recursive: true });
const browser = await launchBrowser({ args: ['--force-color-profile=srgb'] });
const problems = [];

/** Nada se sale de la barra, se solapa ni queda sin contraste; ningún `title`. */
const audit = () => {
  const found = [];
  const bar = document.querySelector('.composer-bar');
  const box = bar.getBoundingClientRect();
  const controls = [...bar.querySelectorAll('button')].filter((el) => el.offsetParent && el.offsetWidth).map((el) => ({ el, r: el.getBoundingClientRect() }));
  const name = (el) => el.getAttribute('aria-label') ?? el.textContent;
  const middle = (r) => r.top + r.height / 2;
  controls.forEach(({ el, r }, i) => {
    if (r.left < box.left - 1 || r.right > box.right + 1) found.push(`fuera de la barra: ${name(el)}`);
    if (r.width < 21 || r.height < 24) found.push(`demasiado pequeño: ${name(el)} ${r.width}×${r.height}`);
    if (Math.abs(middle(r) - middle(controls[0].r)) > 1) found.push(`desalineado: ${name(el)}`);
    const next = controls[i + 1];
    if (next && next.r.left < r.right - 0.6) found.push(`solapado: ${name(el)} / ${name(next.el)}`);
  });
  const model = bar.querySelector('.model-btn .truncate');
  if (model && model.clientWidth < 34) found.push(`modelo aplastado: ${model.clientWidth}px`);
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (color) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const lum = (c) => c.slice(0, 3).map((v) => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3])).concat(1);
  const backdrop = (el) => { const layers = []; for (let at = el; at; at = at.parentElement) { const c = rgba(getComputedStyle(at).backgroundColor); layers.push(c); if (c[3] === 1) break; } return layers.reverse().reduce((under, c) => over(c, under), [8, 9, 10, 1]); };
  let lowest = 99;
  for (const el of document.querySelectorAll('.send-split-main:enabled, .send-split-more:enabled, .send-option-title, .send-option-note, .send-option .kbd')) {
    if (!el.offsetParent && !el.closest('.popover')) continue;
    const bg = backdrop(el); const fg = over(rgba(getComputedStyle(el).color), bg);
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    const ratio = (hi + .05) / (lo + .05);
    lowest = Math.min(lowest, ratio);
    if (ratio < 4.5) found.push(`contraste ${ratio.toFixed(2)}: ${el.className} «${el.textContent}»`);
  }
  const titles = document.querySelectorAll('.composer-wrap [title], .popover [title]').length;
  if (titles) found.push(`${titles} atributos title`);
  return { found, lowest: lowest === 99 ? null : +lowest.toFixed(2), bar: Math.round(box.width), model: model?.clientWidth };
};

/** Turno de Google: no admite redirigir. La acción pasa a Encolar y el menú explica el motivo. */
async function blocked(width) {
  const page = await browser.newPage({ viewport: { width, height: 760 } });
  page.setDefaultTimeout(12_000);
  await page.goto(`${base}/?mock=1&escena=inicio&step=9000&lang=${lang}`);
  await page.locator('.composer').waitFor();
  await page.locator('.studio-intro').waitFor({ state: 'hidden' });
  await page.locator('.agent-btn').click();
  await page.getByRole('menuitemradio', { name: /Google|Antigravity/ }).click();
  const input = page.getByRole('textbox', { name: t.field, exact: true });
  await input.fill('Google');
  await page.locator('.composer .send-btn:enabled').waitFor();
  await input.press('Enter');
  await page.getByRole('button', { name: t.stop, exact: true }).waitFor();
  await input.fill(t.draft);
  await page.getByRole('button', { name: t.queue, exact: true }).waitFor();
  await page.getByRole('button', { name: t.more, exact: true }).click();
  const option = page.getByRole('menuitemradio', { name: new RegExp(`^${t.redirect}`) });
  assert.equal(await option.getAttribute('aria-disabled'), 'true');
  await page.waitForTimeout(320);
  const measured = await page.evaluate(audit);
  problems.push(...measured.found.map((text) => `${lang} ${width} 6-sin-redirigir-menu: ${text}`));
  console.log(lang, width, '6-sin-redirigir-menu', JSON.stringify({ contraste: measured.lowest }));
  const wrap = await page.locator('.composer-wrap').boundingBox();
  await page.screenshot({ path: resolve(outDir, `${lang}-${width}-6-sin-redirigir-menu.png`), clip: { x: wrap.x, y: wrap.y - 150, width: wrap.width, height: wrap.height + 150 } });
  await page.close();
}

async function scene(width) {
  const page = await browser.newPage({ viewport: { width, height: 760 } });
  page.setDefaultTimeout(12_000);
  page.on('pageerror', (error) => problems.push(`${width}: ${error}`));
  await page.goto(`${base}/?mock=1&escena=inicio&step=9000&lang=${lang}`);
  await page.locator('.composer').waitFor();
  await page.locator('.studio-intro').waitFor({ state: 'hidden' });
  const input = page.getByRole('textbox', { name: t.field, exact: true });
  const shot = async (name) => {
    await page.waitForTimeout(320);
    const measured = await page.evaluate(audit);
    problems.push(...measured.found.map((text) => `${lang} ${width} ${name}: ${text}`));
    console.log(lang, width, name, JSON.stringify({ barra: measured.bar, modelo: measured.model, contraste: measured.lowest }));
    const wrap = await page.locator('.composer-wrap').boundingBox();
    const top = Math.max(0, wrap.y - (name.includes('menu') ? 190 : 12));
    await page.screenshot({ path: resolve(outDir, `${lang}-${width}-${name}.png`), clip: { x: wrap.x, y: top, width: wrap.width, height: wrap.y + wrap.height - top } });
  };
  await shot('1-reposo');
  await input.fill(lang === 'en' ? 'Add a subtract function' : 'Añade una función resta');
  await input.press('Enter');
  const stop = page.getByRole('button', { name: t.stop, exact: true });
  await stop.waitFor();
  assert.equal(await page.locator('.composer .send-btn').count(), 0, 'sin texto solo está Detener');
  assert.equal(await page.locator('.send-split').getAttribute('data-mode'), 'stop');
  await shot('2-turno-sin-texto');
  await input.fill(t.draft);
  await page.locator('.send-split[data-mode=redirect]').waitFor();
  assert.equal(await stop.count(), 0, 'con texto, el mismo botón es la acción de envío');
  await shot('3-turno-con-texto');
  // Recorrido real con el teclado: Tab llega a la flecha, Enter abre, flechas recorren y Escape devuelve el foco.
  const more = page.getByRole('button', { name: t.more, exact: true });
  await page.getByRole('button', { name: t.redirect, exact: true }).focus();
  assert(await page.getByRole('button', { name: t.redirect, exact: true }).evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Tab');
  assert(await more.evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Enter');
  await page.locator('.send-menu').waitFor();
  await shot('4-menu');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await page.locator('.send-menu').waitFor({ state: 'detached' });
  assert(await more.evaluate((el) => el === document.activeElement), 'Escape devuelve el foco a la flecha');
  assert.equal(await page.locator('.send-split').count(), 1, 'Escape cierra el menú y no detiene el turno');
  // Elegir Encolar cambia la acción, no envía, y Enter encola de verdad.
  await more.click();
  await page.getByRole('menuitemradio', { name: new RegExp(`^${t.queue}`) }).click();
  assert.equal(await input.inputValue(), t.draft);
  assert(await input.evaluate((el) => el === document.activeElement), 'el foco vuelve al texto');
  await page.getByRole('button', { name: t.queue, exact: true }).waitFor();
  await input.press('Enter');
  await page.locator('.queue-compact-row').waitFor();
  await input.fill(t.draft);
  await shot('5-encolar-con-cola');
  await page.close();
}

try {
  for (const width of [1440, 980, 760]) { await scene(width); await blocked(width); }
} finally {
  await browser.close();
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('sin problemas');
