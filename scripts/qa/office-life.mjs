#!/usr/bin/env node
// La Oficina viva (fases, gestos, relevos e interacción) en la aplicación real con el IPC simulado (?mock), en Chrome headless:
//   fases: quien piensa, lee, edita y espera un comando a la vez, cada uno con su icono; sin cuota y con permiso, sin él. ES y EN.
//   tarjeta: el detalle al pasar el ratón por un bot. ES y EN.
//   clic: saludo, ficha, café y doble clic al chat y a la sala. ES y EN.
//   muebles: lámpara de pie y colgante, cafetera y pizarra, tocadas con el ratón de verdad. ES y EN.
//   vida: comando que acaba bien y mal, gestos del puesto, recado y relevo, con el reloj de la página adelantado.
//   quieto: con la ventana detrás o movimiento reducido no corre ninguna animación.
//   consumo: trabajo del hilo principal en reposo, frente a otra compilación si se da `--base=carpeta`.
// Datos sintéticos: no invoca proveedores.
// node scripts/qa/office-life.mjs [carpeta] [--solo=fases,tarjeta,…] [--solo-build] [--sin-build] [--base=output/vite-base] [--puerto=14781]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { launchBrowser, own, workers } from './_browser.mjs';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1].split(',');
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/office-life');
mkdirSync(out, { recursive: true });
const port = Number(opt('puerto')?.[0] ?? 14781);
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-office-life-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
if (args.includes('--solo-build')) process.exit(0);
const serve = async (outDir, at) => { own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port: at, strictPort: true, open: false } })); return `http://127.0.0.1:${at}`; };
const origin = await serve(dist, port);
const browser = await launchBrowser();
const failures = [];

async function office(scene, { density = 2, motion = 'no-preference', lang = 'es', clock = false, at = origin } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: density, reducedMotion: motion });
  const page = await context.newPage();
  page.on('pageerror', (e) => failures.push(`${scene}: ${e.message}`));
  if (clock) await page.clock.install();
  await page.goto(`${at}/?mock&lang=${lang}&bots=${scene}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('.dock').getByRole('button', { name: 'Bots', exact: true }).click({ timeout: 20000 });
  await page.locator('.office').waitFor();
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.documentElement.removeAttribute('data-away'));
  return page;
}
const pose = (page, id) => page.locator(`[data-bot="${id}"] [data-pose]`).getAttribute('data-pose');
const until = (page, id, wanted) => page.waitForFunction(([i, w]) => document.querySelector(`[data-bot="${i}"] [data-pose]`)?.dataset.pose === w, [id, wanted], { timeout: 8000 });
const send = (page, detail) => page.evaluate((d) => { window.dispatchEvent(new CustomEvent('duovra-qa', { detail: d })); }, detail);
const audit = async (page, where) => assert.deepEqual(await page.evaluate(() => [
  ...(document.documentElement.scrollWidth > innerWidth ? ['la ventana desborda'] : []),
  ...[...document.querySelectorAll('#root [title], dialog [title], .office title, .sv-tip[title], .popover [title]')].filter((el) => el.tagName !== 'IFRAME').map((el) => `title en ${el.className}`),
]), [], where);
/** Recorte alrededor de unos elementos. */
const around = async (page, selectors, pad = 60) => {
  const boxes = (await Promise.all(selectors.map((s) => page.locator(s).first().boundingBox()))).filter(Boolean);
  const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad), y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
  return { x, y, width: Math.min(1440 - x, Math.max(...boxes.map((b) => b.x + b.width)) + pad - x), height: Math.min(900 - y, Math.max(...boxes.map((b) => b.y + b.height)) + pad - y) };
};
/** Acerca la cámara a ese elemento, con la rueda sobre él. */
async function closer(page, selector, steps = 4) {
  const b = await page.locator(selector).first().boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  for (let i = 0; i < steps; i++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(700);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(150);
}
const bodyOf = async (page, id) => { const b = await page.locator(`[data-bot="${id}"]`).boundingBox(); return [b.x + b.width / 2, b.y + b.height * 0.45]; };

/** Iconos de fase que quedan debajo del aviso de otro bot. */
const covered = (page) => page.evaluate(() => {
  const signs = [...document.querySelectorAll('.of-sign > span')].map((el) => [el.textContent, el.getBoundingClientRect()]);
  return [...document.querySelectorAll('.of-over[data-phase] .of-tag svg')].flatMap((el) => { const a = el.getBoundingClientRect(); return signs.filter(([, b]) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1).map(([who]) => `${el.closest('.of-over').dataset.phase} bajo «${who}»`); });
});

const DESKS = ['lia', 'nilo', 'uma', 'tobi', 'otto', 'sara'];
async function fases(lang) {
  const page = await office('oficina-fases', { lang });
  assert.deepEqual(await Promise.all(DESKS.map((id) => pose(page, id))), ['think', 'scan', 'type', 'await', 'rest', 'ask']);
  const icons = () => page.evaluate(() => [...document.querySelectorAll('.of-bot:has([data-bot])')].map((el) => [el.querySelector('[data-bot]').dataset.bot, el.nextElementSibling.dataset.phase ?? null]));
  const found = Object.fromEntries(await icons());
  assert.deepEqual(DESKS.map((id) => found[id]), ['think', 'read', 'edit', 'run', null, null]);
  assert.deepEqual(await covered(page), []);
  await page.screenshot({ path: resolve(out, `fases-general-${lang}.png`) });
  await closer(page, '[data-bot="nilo"]', 5);
  // Ningún icono de fase cae sobre una cara ni sobre un portátil abierto.
  const hits = await page.evaluate(() => {
    const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
    const solid = [...document.querySelectorAll('.of-bot [data-part=eyes], .of-laptop[data-open] .of-lid')].map((el) => [el.closest('[data-bot]')?.dataset.bot ?? 'un portátil', el.getBoundingClientRect()]);
    return [...document.querySelectorAll('.of-over[data-phase] .of-tag > span')].flatMap((tag) => solid.filter(([, r]) => over(tag.getBoundingClientRect(), r)).map(([who]) => `«${tag.textContent}» tapa ${who}`));
  });
  assert.deepEqual(hits, []);
  assert.deepEqual(await covered(page), []);
  await page.screenshot({ path: resolve(out, `fases-${lang}.png`) });
  await audit(page, 'fases');
  await page.context().close();
}

async function tarjeta(lang) {
  const page = await office('oficina-fases', { lang });
  await closer(page, '[data-bot="nilo"]', 3);
  for (const [id, words] of [['tobi', ['Tobi', 'npm test']], ['nilo', ['Nilo', 'parseLegacy']]]) {
    await page.mouse.move(...await bodyOf(page, id), { steps: 4 });
    await page.locator('.sv-tip').waitFor();
    const text = await page.locator('.sv-tip').innerText();
    for (const word of words) assert.ok(text.includes(word), `${word} no está en: ${text}`);
    await page.waitForTimeout(250);
    await page.screenshot({ path: resolve(out, `tarjeta-${id}-${lang}.png`), clip: await around(page, [`[data-bot="${id}"]`, '.sv-tip']) });
  }
  await audit(page, 'tarjeta');
  await page.mouse.wheel(0, -60);
  await page.locator('.sv-tip').waitFor({ state: 'detached' });
  await page.context().close();
}

async function clic(lang) {
  const page = await office('oficina-fases', { lang });
  await closer(page, '[data-bot="uma"]', 4);
  await page.mouse.click(...await bodyOf(page, 'uma'));
  await until(page, 'uma', 'hello');
  await page.waitForTimeout(380);
  await page.screenshot({ path: resolve(out, `clic-${lang}.png`), clip: await around(page, ['[data-bot="uma"]', '.of-pop']) });
  await audit(page, 'clic');
  await page.locator('.of-card-coffee').click();
  await until(page, 'uma', 'sip');
  await page.waitForTimeout(500);
  await page.screenshot({ path: resolve(out, `cafe-${lang}.png`), clip: await around(page, ['[data-bot="uma"]'], 120) });
  await until(page, 'uma', 'type');
  // Sin cuota y con permiso, el clic abre la ficha y no cambia el gesto.
  for (const [id, keeps] of [['otto', 'rest'], ['sara', 'ask']]) {
    await page.mouse.click(...await bodyOf(page, id));
    await page.locator('.of-pop[data-state=open]').waitFor();
    assert.equal(await pose(page, id), keeps);
    assert.equal(await page.locator('.of-card-coffee').count(), 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  await page.mouse.dblclick(...await bodyOf(page, 'uma'));
  await page.locator('.office').waitFor({ state: 'detached' });
  assert.ok((await page.locator('.bots').innerText()).includes('Reescribe la guía de inicio.'));
  await page.screenshot({ path: resolve(out, `doble-clic-${lang}.png`) });
  await page.locator('.team-office').click();
  await page.locator('.office').waitFor();
  await page.waitForTimeout(900);
  await page.mouse.dblclick(...await bodyOf(page, 'bruno'));
  await page.locator('.bt-room').waitFor();
  await page.context().close();
}

/** Centro en pantalla de la parte que se toca, comprobando que el ratón llega a ella. */
const reach = (page, kind, i = 0) => page.evaluate(([k, n]) => {
  const el = document.querySelectorAll(`.of-item[data-kind=${k}]`)[n], parts = [...el.querySelectorAll('.of-use')];
  for (const part of parts) {
    const r = part.getBoundingClientRect();
    for (const v of [0.5, 0.35, 0.65, 0.2, 0.8]) for (const u of [0.5, 0.3, 0.7, 0.15, 0.85]) {
      const x = r.left + r.width * u, y = r.top + r.height * v;
      if (document.elementFromPoint(x, y)?.closest('.of-item') === el) return [x, y];
    }
  }
  return null;
}, [kind, i]);
async function muebles(lang) {
  const page = await office('oficina-fases', { lang });
  const shot = async (name, kind, pad = 110) => page.screenshot({ path: resolve(out, `${name}-${lang}.png`), clip: await around(page, [`.of-item[data-kind=${kind}] .of-use`], pad) });
  const press = async (kind) => { const at = await reach(page, kind); assert.ok(at, `no se puede tocar: ${kind}`); await page.mouse.click(...at); };
  await shot('lampara-antes', 'lamp');
  await press('lamp'); await press('lamp');
  await press('pendant'); await press('pendant');
  await page.waitForTimeout(400);
  assert.deepEqual(await page.evaluate(() => ['lamp', 'pendant'].map((k) => document.querySelector(`.of-item[data-kind=${k}]`).dataset.dial)), ['2', '2']);
  await shot('lampara-apagada', 'lamp');
  await shot('colgante-apagado', 'pendant');
  const notes = () => page.locator('.of-item[data-kind=board] .of-note').count();
  assert.equal(await notes(), 0);
  await press('board');
  await page.waitForTimeout(500);
  assert.equal(await notes(), 1);
  await shot('pizarra', 'board', 60);
  await press('bar');
  await page.waitForTimeout(900);
  assert.equal(await page.locator('.of-item[data-kind=bar][data-busy]').count(), 1);
  const looks = await page.locator('.of-bot [data-pose=peek]').count();
  await shot('cafetera', 'bar');
  await page.screenshot({ path: resolve(out, `muebles-${lang}.png`) });
  console.log(`  miran la cafetera: ${looks}`);
  await page.locator('.of-item[data-kind=bar][data-busy]').waitFor({ state: 'detached', timeout: 6000 });
  assert.equal(await page.locator('.popover[data-state=open]').count(), 0, 'tocar un mueble abrió una ficha');
  await audit(page, 'muebles');
  await page.context().close();
}

async function vida() {
  const page = await office('oficina-fases', { clock: true });
  const base = { runId: 'run-tobi', conversationId: 'conv-tobi', type: 'item' }, item = { id: 'paso-tobi', kind: 'command', command: 'npm test' };
  await closer(page, '[data-bot="tobi"]', 4);
  const shot = async (name, ids, pad = 90) => page.screenshot({ path: resolve(out, `${name}.png`), clip: await around(page, ids.map((id) => `[data-bot="${id}"]`), pad) });
  for (const [exitCode, gesture] of [[0, 'cheer'], [1, 'oops']]) {
    await send(page, { ...base, item: { ...item, id: `paso-${exitCode}`, status: 'running' } });
    await until(page, 'tobi', 'await');
    if (!exitCode) await send(page, { ...base, item: { ...item, status: 'completed', exitCode: 0 } });
    await send(page, { ...base, item: { ...item, id: `paso-${exitCode}`, status: exitCode ? 'failed' : 'completed', exitCode } });
    await until(page, 'tobi', gesture);
    await page.waitForTimeout(250);
    await shot(`comando-${exitCode ? 'mal' : 'bien'}`, ['tobi']);
    await page.waitForTimeout(1400);
  }
  await send(page, { teamTo: 'vera' });
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.locator('.office-center').click();
  await page.waitForFunction(() => document.querySelectorAll('.of-bot [data-pose=nod]').length === 2, null, { timeout: 8000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: resolve(out, 'relevo.png') });
  // Dos minutos y pico de trabajo: gestos repartidos y, al menos, un recado de ida y vuelta.
  const seen = new Set();
  let trip = null;
  for (let i = 0; i < 260 && !(trip === 'vuelta' && seen.size > 3); i++) {
    await page.clock.runFor(1000);
    const now = await page.evaluate(() => [...document.querySelectorAll('[data-bot]')].map((el) => [el.dataset.bot, el.querySelector('[data-pose]').dataset.pose]));
    const acting = now.filter(([id, p]) => ['sip', 'stretch', 'peek'].includes(p) && !id.startsWith('lead:'));
    for (const [, p] of acting) seen.add(p);
    const out_ = now.find(([id, p]) => ['uma', 'nilo', 'lia', 'tobi'].includes(id) && p === 'cup');
    if (out_ && trip === null) { trip = out_[0]; await page.screenshot({ path: resolve(out, 'recado.png') }); } else if (trip && trip !== 'vuelta' && !out_ && now.find(([id]) => id === trip)[1] !== 'walk') trip = 'vuelta';
    for (const [id, keeps] of [['otto', 'rest'], ['sara', 'ask']]) assert.equal(now.find(([x]) => x === id)[1], keeps);
    if (trip === 'vuelta') seen.add('recado');
  }
  assert.ok(seen.has('recado'), 'nadie hizo un recado');
  assert.ok(seen.size >= 3, `gestos vistos: ${[...seen]}`);
  await page.context().close();
}

async function quieto() {
  const states = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('.office') && a.effect.getTiming().iterations === Infinity).map((a) => a.playState));
  const page = await office('oficina-fases', { density: 1 });
  const front = await states(page);
  assert.ok(front.length && front.every((s) => s === 'running'), 'delante, todo debería moverse');
  await page.mouse.click(...await bodyOf(page, 'uma'));
  await until(page, 'uma', 'hello');
  await page.evaluate(() => document.documentElement.setAttribute('data-away', ''));
  await until(page, 'uma', 'type');
  assert.ok((await states(page)).every((s) => s === 'paused'), 'detrás, todo en pausa');
  await page.context().close();
  const calm = await office('oficina-fases', { density: 1, motion: 'reduce' });
  await calm.mouse.click(...await bodyOf(calm, 'uma'));
  await calm.locator('.of-pop[data-state=open]').waitFor();
  assert.equal(await pose(calm, 'uma'), 'type');
  assert.deepEqual(await states(calm), []);
  await calm.context().close();
}

async function consumo() {
  const targets = [['actual', origin]];
  if (opt('base')) targets.unshift(['base', await serve(resolve(opt('base')[0]), port + 1)]);
  for (const round of [1, 2]) for (const [name, at] of targets) {
    const page = await office('oficina-grande', { density: 1, at });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    const a = await read();
    await page.waitForTimeout(8000);
    const b = await read(), span = b.Timestamp - a.Timestamp;
    const infinite = await page.evaluate(() => document.getAnimations().filter((x) => x.effect?.target?.closest?.('.office')).length);
    console.log(`  ${name} (${round}): hilo principal ${(((b.TaskDuration - a.TaskDuration) / span) * 100).toFixed(1)} %, estilos ${(((b.RecalcStyleDuration - a.RecalcStyleDuration) / span) * 100).toFixed(1)} %, ${infinite} animaciones`);
    await page.context().close();
  }
}

const both = (name, run) => ['es', 'en'].map((lang) => [name, lang, () => run(lang)]);
const jobs = [...both('fases', fases), ...both('tarjeta', tarjeta), ...both('clic', clic), ...both('muebles', muebles), ['vida', '', vida], ['quieto', '', quieto], ['consumo', '', consumo]]
  .filter(([name]) => (opt('solo') ? opt('solo').includes(name) : name !== 'consumo'));

try {
  await Promise.all(workers(4).map(async () => {
    while (jobs.length) {
      const [name, what, run] = jobs.shift();
      let ok = true;
      await run().catch((e) => { ok = false; failures.push(`${name} ${what}: ${e.message.split('\n').slice(0, 12).join('\n')}`); });
      console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${what}`);
    }
  }));
  if (failures.length) { console.log(failures.map((f) => `FAIL ${f}`).join('\n')); process.exitCode = 1; }
  console.log('Capturas en', out);
} finally {
  await browser.close();
}
process.exit();
