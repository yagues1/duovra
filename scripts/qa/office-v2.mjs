#!/usr/bin/env node
// Oficina de Bots dentro de la aplicación real con el IPC simulado (?mock): estudio de 5 bots y 1 sala, estudio de 14 y 3
// salas, Sala de Juegos en marcha, permiso con su ficha y puntero sobre un bot y una sala, a 1440, 980 y 760 px en ES y EN.
// Planos cercanos a escala 3 de juegos, escritorios, sala activa y un paseo, con la orientación de cada bot comprobada.
// Comprueba cámara, que las fichas no pisen los controles, permisos, teclado, contraste, recortes, `title` y animaciones.
// Datos sintéticos: no invoca proveedores.
// node scripts/qa/office-v2.mjs [carpeta] [--ancho=1440] [--idioma=es] [--solo=grande,juegos] [--puerto=14746] [--sin-build] [--headed]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { launchBrowser, own, workers } from './_browser.mjs';

const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'output/qa/1038-bloque-b2');
mkdirSync(out, { recursive: true });
const port = Number(opt('puerto') ?? 14746), origin = `http://127.0.0.1:${port}`;
process.env.NODE_ENV = 'development';
const dist = resolve('output/vite-office-qa');
if (!args.includes('--sin-build')) await build({ root: process.cwd(), mode: 'development', envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true, minify: false } });
const server = own(await preview({ root: process.cwd(), envDir: false, logLevel: 'error', build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false } }));
const browser = await launchBrowser();
const T = {
  es: { office: 'Oficina', approve: 'Aprobar', deny: 'Denegar', chat: 'Abrir chat', stop: 'Detener', room: 'Abrir sala', center: 'Centrar', zoomIn: 'Acercar', needs: '1 te necesita', games: 'Sala de juegos', cafe: 'Cafetería', playing: 'Jugando al ping-pong' },
  en: { office: 'Office', approve: 'Approve', deny: 'Deny', chat: 'Open chat', stop: 'Stop', room: 'Open room', center: 'Center', zoomIn: 'Zoom in', needs: '1 needs you', games: 'Game room', cafe: 'Café', playing: 'Playing ping-pong' },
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
  const open = async (scene, before, motion = 'reduce', from = context) => {
    const page = await from.newPage();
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
  /** Rótulos de sala y de zona: enteros dentro del plano y sin montarse unos sobre otros. */
  const labels = async (page) => {
    const bad = await page.evaluate(() => {
      const v = document.querySelector('.office').getBoundingClientRect();
      const tags = [...document.querySelectorAll('[data-stick]:not([data-off]) > *')].map((el) => ({ name: el.textContent.trim(), b: el.getBoundingClientRect() }));
      return tags.flatMap(({ name, b }, i) => [
        ...(b.left < v.left || b.right > v.right || b.top < v.top || b.bottom > v.bottom ? [`${name} se corta`] : []),
        ...['.office-zoom', '.office-pill'].filter((q) => { const c = document.querySelector(q).getBoundingClientRect(); return b.left < c.right && c.left < b.right && b.top < c.bottom && c.top < b.bottom; }).map((q) => `${name} pisa ${q}`),
        ...tags.slice(i + 1).filter(({ b: c }) => b.left < c.right && c.left < b.right && b.top < c.bottom && c.top < b.bottom).map((o) => `${name} pisa a ${o.name}`),
      ]);
    });
    assert.deepEqual(bad, []);
  };
  const shot = async (page, name) => {
    await page.waitForTimeout(150);
    await page.screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
    await audit(page, `${lang} ${width} ${name}`).catch((e) => failures.push(e));
    if (await page.locator('.office').count()) await labels(page).catch((e) => failures.push(new Error(`${lang} ${width} ${name}: ${e.message.slice(0, 300)}`)));
  };
  const card = (page) => page.locator('.popover.of-pop');

  /** La ficha queda entera dentro del plano y ni ella ni su borde pisan la barra de estado o el zoom. */
  const clear = async (page, label) => {
    const bad = await page.evaluate(() => {
      const box = (q) => document.querySelector(q)?.getBoundingClientRect();
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const card = box('.popover.of-pop[data-state=open]'), area = box('.office');
      if (!card) return ['no hay ficha'];
      return [
        ...['.office-zoom', '.office-pill', '.office-back'].filter((q) => box(q)?.width && hit(card, box(q))).map((q) => `la ficha pisa ${q}`),
        ...(card.left < area.left || card.right > area.right || card.top < area.top || card.bottom > area.bottom ? ['la ficha se sale del plano'] : []),
      ];
    });
    assert.deepEqual(bad, [], label);
  };
  /** Parte de la ventana que ocupa la planta. */
  const filled = (page) => page.evaluate(() => {
    const v = document.querySelector('.office').getBoundingClientRect(), m = new DOMMatrix(getComputedStyle(document.querySelector('.office-world')).transform);
    // Un punto cuenta como escena si cae sobre el rombo del suelo o sobre sus paredes.
    const floor = [...document.querySelectorAll('.of-shell path')].filter((p) => p.getAttribute('fill') !== '#000' && p.getAttribute('fill') !== 'none');
    let on = 0, all = 0;
    for (let x = v.left + 10; x < v.right; x += 24) for (let y = v.top + 10; y < v.bottom; y += 24, all++) {
      const at = new DOMPoint((x - v.left - m.e) / m.a, (y - v.top - m.f) / m.a);
      if (floor.some((p) => p.isPointInFill(at))) on++;
    }
    return on / all;
  });
  const pequeno = async () => {
    const page = await open('oficina');
    assert.equal(await page.locator('.of-bot').count(), 6, '5 bots y el Líder de la sala');
    assert.deepEqual(await page.locator('.of-zone').allInnerTexts().then((a) => a.map((v) => v.trim()).sort()), [t.cafe, t.games].sort());
    await shot(page, 'estudio-pequeno');
    console.log(`     ${lang} ${width} 5 bots: la planta ocupa el ${(await filled(page) * 100).toFixed(0)} % del panel`);
    await page.close();
  };
  // Todos libres: la Sala de Juegos llena, con quien juega diciendo a qué.
  const juegos = async () => {
    const page = await open('oficina-descanso', undefined, 'no-preference');
    assert.equal(await page.locator('.of-figure [data-pose=paddle]').count(), 2);
    assert.ok(await page.locator(`[data-bot][aria-label$="${t.playing}"]`).count() === 2);
    await page.evaluate(() => document.querySelector('.office-view').focus({ preventScroll: true }));
    await page.screenshot({ path: resolve(out, `descanso-${width}-${lang}.png`) });
    const area = await page.locator('.office').boundingBox();
    // Se acerca a cada estancia por el mueble que tiene en medio.
    for (const [name, kind] of [['sala-juegos', 'pingpong'], ['cafeteria', 'sofa']]) {
      const middle = async () => { const b = await page.locator(`.of-item[data-kind=${kind}] > path`).first().boundingBox(); return { x: b.x, y: b.y }; };
      await page.keyboard.press('0');
      await page.waitForTimeout(500);
      for (let i = 0; i < (width < 860 ? 3 : 2); i++) await page.getByRole('button', { name: t.zoomIn, exact: true }).click();
      await page.waitForTimeout(600);
      const at = await middle(), to = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
      await page.locator('.office-view').focus();
      for (let i = 0; i < Math.round(Math.abs(at.x - to.x) / 90); i++) await page.keyboard.press(at.x > to.x ? 'ArrowRight' : 'ArrowLeft');
      for (let i = 0; i < Math.round(Math.abs(at.y - to.y) / 90); i++) await page.keyboard.press(at.y > to.y ? 'ArrowDown' : 'ArrowUp');
      await page.waitForTimeout(600);
      await page.screenshot({ path: resolve(out, `${name}-${width}-${lang}.png`) });
      await labels(page);
    }
    await audit(page, `${lang} ${width} juegos`).catch((e) => failures.push(e));
    await page.close();
  };
  const puntero = async () => {
    const page = await open('oficina');
    await page.locator('[data-bot=otto]').hover();
    await page.waitForTimeout(250);
    const at = await page.locator('[data-bot=otto]').boundingBox();
    const look = await page.locator('[data-bot=otto]').evaluate((el) => { const c = getComputedStyle(el), h = getComputedStyle(el.parentElement.querySelector('.of-halo')); return { box: [c.backgroundColor, c.borderTopWidth, c.outlineStyle, c.boxShadow], halo: h.opacity }; });
    assert.deepEqual(look, { box: ['rgba(0, 0, 0, 0)', '0px', 'none', 'none'], halo: '1' }, 'halo en el suelo y ningún recuadro');
    const clip = (b, w, h) => ({ x: Math.max(0, Math.min(width - w, b.x + b.width / 2 - w / 2)), y: Math.max(0, Math.min(900 - h, b.y + b.height / 2 - h / 2)), width: w, height: h });
    await page.screenshot({ path: resolve(out, `puntero-bot-${width}-${lang}.png`), clip: clip(at, 460, 340) });
    // Un trozo de suelo libre de la sala, buscado entre los puntos que la reciben.
    const floor = await page.evaluate(() => {
      const el = document.querySelector('.of-floor'), b = el.getBoundingClientRect();
      for (let y = b.top + b.height * 0.55; y < b.bottom; y += 6) for (let x = b.left + b.width * 0.3; x < b.right; x += 8) if (document.elementFromPoint(x, y) === el) return { x, y };
      return null;
    });
    assert.ok(floor, 'queda suelo de la sala donde pulsar');
    await page.mouse.move(floor.x, floor.y);
    await page.waitForTimeout(250);
    assert.ok(await page.locator('.of-floor').evaluate((el) => Number(getComputedStyle(el).strokeOpacity)) > 0.5, 'la sala se perfila');
    await page.screenshot({ path: resolve(out, `puntero-sala-${width}-${lang}.png`), clip: clip({ ...floor, width: 0, height: 0 }, Math.min(width, 620), 440) });
    await page.close();
  };
  const grande = async () => {
    const page = await open('oficina-grande');
    assert.equal(await page.locator('.of-bot').count(), 16, '14 bots y 2 Líderes');
    assert.equal(await page.locator('.of-room').count(), 3);
    assert.equal(await page.locator('.of-bot[data-signal=permission]').count(), 1);
    await shot(page, 'estudio-grande');
    const people = await page.evaluate(() => { const v = document.querySelector('.office').getBoundingClientRect(); return [...document.querySelectorAll('[data-bot]')].filter((el) => { const b = el.getBoundingClientRect(); return b.left < v.left || b.right > v.right || b.top < v.top || b.bottom > v.bottom; }).length; });
    assert.equal(people, 0, 'al abrir se ve a todo el equipo');
    console.log(`     ${lang} ${width} 14 bots: la planta ocupa el ${(await filled(page) * 100).toFixed(0)} % del panel`);
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: t.zoomIn, exact: true }).click();
    await shot(page, 'detalle-zoom');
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
    await clear(page, 'permiso');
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
    await clear(page, 'sala');
    // Y con todos los demás, estén donde estén.
    await page.keyboard.press('Escape');
    for (const id of await page.locator('[data-bot]').evaluateAll((all) => all.map((el) => el.dataset.bot).filter((v) => !v.startsWith('lead')))) {
      await page.locator(`[data-bot=${id}]`).dispatchEvent('click');
      await card(page).waitFor();
      await clear(page, `ficha de ${id}`);
      await page.keyboard.press('Escape');
      await card(page).waitFor({ state: 'detached' });
    }
    await page.locator('.of-room-btn').first().click();
    await card(page).getByRole('button', { name: t.room, exact: true }).click();
    await page.locator('.bt-room').waitFor();
    if (width < 860) await page.locator('.bt-back').click();
    await page.getByRole('button', { name: t.office, exact: true }).click();
    await page.locator('.office').waitFor();
  };
  /** Lo que hace y hacia dónde mira cada bot: `{ hugo: 'ne type' }`. */
  const gestures = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-bot]')].map((el) => { const b = el.querySelector('.buddy').dataset; return [el.dataset.bot, `${b.facing} ${b.pose}`]; })));
  /** Recorte que abarca lo que se le pida, con algo de aire. */
  const closeUp = async (page, name, selector, pad = 44) => {
    const clip = await page.evaluate(([selector, pad]) => {
      const v = document.querySelector('.office').getBoundingClientRect();
      // Los muebles se dibujan fuera de su propio `<svg>`: cuentan sus trazos.
      const b = [...document.querySelectorAll(selector)].flatMap((el) => (el.matches('svg') ? [...el.children] : [el])).map((el) => el.getBoundingClientRect()).filter((r) => r.width);
      const x = Math.max(v.left, Math.min(...b.map((r) => r.left)) - pad), y = Math.max(v.top, Math.min(...b.map((r) => r.top)) - pad);
      return { x, y, width: Math.min(v.right, Math.max(...b.map((r) => r.right)) + pad) - x, height: Math.min(v.bottom, Math.max(...b.map((r) => r.bottom)) + pad) - y };
    }, [selector, pad]);
    await page.screenshot({ path: resolve(out, `${name}.png`), clip });
  };
  const near = () => browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 3, reducedMotion: 'no-preference' });
  // Planos cercanos: cada cual de cara a lo que usa.
  const cercaJuegos = async () => {
    const ctx = await near();
    try {
      const page = await open('oficina-descanso', undefined, 'no-preference', ctx);
      const who = await gestures(page);
      const by = (pose) => Object.values(who).filter((v) => v.endsWith(` ${pose}`)).map((v) => v.split(' ')[0]).sort();
      assert.deepEqual({ paddle: by('paddle'), board: by('board'), joystick: by('joystick'), pad: by('pad') }, { paddle: ['nw', 'se'], board: ['nw', 'se'], joystick: ['nw', 'nw'], pad: ['nw', 'nw'] });
      await closeUp(page, 'cerca-1-sala-juegos', ':is(.of-item[data-kind=pingpong], .of-item[data-kind=arcade], .of-item[data-kind=console], .of-item[data-kind=boardgame])');
      await closeUp(page, 'cerca-1-ping-pong', '.of-item[data-kind=pingpong], .of-bot-btn:has([data-pose=paddle])', 24);
      await closeUp(page, 'cerca-1-recreativas-y-tele', '.of-item[data-kind=arcade], .of-item[data-kind=console], .of-bot-btn:has(:is([data-pose=joystick], [data-pose=pad]))', 24);
      await closeUp(page, 'cerca-1-ajedrez', '.of-item[data-kind=boardgame], .of-bot-btn:has([data-pose=board])', 24);
      await closeUp(page, 'cerca-1-cafeteria', '.of-item[data-kind=bar], .of-item[data-kind=sofa], .of-item[data-kind=armchair]');
    } finally { await ctx.close(); }
  };
  const cercaTrabajo = async () => {
    const ctx = await near();
    try {
      const page = await open('oficina-grande', undefined, 'no-preference', ctx);
      const who = await gestures(page);
      for (const id of ['hugo', 'alba', 'mara']) assert.equal(who[id], 'ne type', `${id} teclea de cara a su monitor`);
      assert.equal(who.noa, 'se ask', 'quien pide permiso levanta la mano hacia el usuario');
      assert.equal(who.uma, 'nw present', 'quien lleva el turno se vuelve a la pizarra');
      assert.equal(who.bruno, 'nw present');
      // Producto: Lía, Nilo, Sara y el Líder. Lanzamiento: Vera, Leo y el Líder. Uma y Bruno están de pie.
      assert.equal(await page.locator('.of-laptop[data-open]').count(), 7, 'un portátil abierto por persona sentada a la mesa');
      await page.waitForTimeout(700);
      await closeUp(page, 'cerca-2-escritorios', ['hugo', 'alba', 'mara'].map((id) => `[data-bot=${id}]`).join(), 70);
      await closeUp(page, 'cerca-2-permiso', '[data-bot=noa]', 80);
      await closeUp(page, 'cerca-3-sala-pizarra', ['lead:room-producto', 'uma', 'nilo'].map((id) => `[data-bot="${id}"]`).join(), 80);
      await closeUp(page, 'cerca-3-sala-pantalla', ['lead:room-lanzamiento', 'bruno', 'leo'].map((id) => `[data-bot="${id}"]`).join(), 80);
    } finally { await ctx.close(); }
  };
  // Un paseo entero, cuadro a cuadro: la figura mira siempre hacia donde se desplaza.
  const cercaPaseo = async () => {
    const ctx = await near();
    try {
      const page = await open('oficina-grande', undefined, 'no-preference', ctx);
      const figure = (id) => page.locator('.of-bot').filter({ has: page.locator(`[data-bot=${id}]`) });
      const release = async (id) => {
        await figure(id).locator('.of-bot-btn').click();
        await card(page).getByRole('button', { name: t.stop, exact: true }).click();
        await page.keyboard.press('Escape');
        await figure(id).locator('.buddy[data-pose=walk]').waitFor();
      };
      const mara = figure('mara');
      await mara.evaluate((el) => {
        const seen = window.__walk = [];
        const at = () => { const m = new DOMMatrix(el.style.transform), b = el.querySelector('.buddy').dataset; seen.push({ x: m.e, y: m.f, face: b.facing, pose: b.pose }); window.__track = requestAnimationFrame(at); };
        at();
      });
      await release('mara');
      await mara.locator('.buddy:not([data-pose=walk])').waitFor();
      const seen = await page.evaluate(() => { cancelAnimationFrame(window.__track); return window.__walk; });
      // En el suelo, cada tramo va en línea recta: `+x` baja a la derecha e `+y`, a la izquierda.
      const steps = seen.slice(1).map((b, i) => ({ dx: b.x - seen[i].x, dy: b.y - seen[i].y, b, a: seen[i] })).filter(({ dx, dy, a, b }) => a.pose === 'walk' && b.pose === 'walk' && a.face === b.face && Math.hypot(dx, dy) > 0.5 && Math.abs(Math.abs(dx) - 2 * Math.abs(dy)) < 0.4);
      const wrong = steps.filter(({ dx, dy, b }) => b.face !== (dy > 0 ? 's' : 'n') + (dx > 0 ? 'e' : 'w'));
      assert.ok(steps.length > 20, `cuadros de marcha medidos: ${steps.length}`);
      assert.deepEqual(wrong.map(({ dx, dy, b }) => `${b.face} con ${dx.toFixed(1)},${dy.toFixed(1)}`), []);
      console.log(`     paseo: ${steps.length} cuadros, mirando a ${[...new Set(steps.map((s) => s.b.face))].join(', ')}; ninguno de espaldas a la marcha`);
      // Las capturas van con otro paseo: hacerlas mientras se mide se comería cuadros.
      await release('hugo');
      for (const i of [1, 2, 3]) {
        await page.waitForTimeout(200);
        if (await figure('hugo').locator('.buddy[data-pose=walk]').count()) await closeUp(page, `cerca-4-paseo-${i}`, '[data-bot=hugo]', 90);
      }
    } finally { await ctx.close(); }
  };
  // Sin movimiento, las posturas quedan bien puestas y los portátiles, abiertos.
  const quieto = async () => {
    const page = await open('oficina-grande');
    assert.equal(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.office')).length), 0, 'con movimiento reducido no se anima nada');
    const lids = await page.locator('.of-laptop[data-open] .of-lid').evaluateAll((all) => all.map((el) => { const m = new DOMMatrix(getComputedStyle(el).transform); return [m.a, m.b, m.c, m.d].join(); }));
    assert.deepEqual([...new Set(lids)], ['1,0,0,1'], 'las tapas están levantadas');
    assert.equal((await gestures(page)).hugo, 'ne type');
    await page.close();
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
  return [...(width === 1440 && lang === 'es' ? [vida, cercaJuegos, cercaTrabajo, cercaPaseo, quieto] : []), grande, pequeno, juegos, puntero].filter((view) => !opt('solo') || opt('solo').split(',').includes(view.name)).map((view) => ({ name: view.name, run: async () => {
    // Las vistas corren a la vez: cada una cuenta solo los fallos de su idioma y su ancho.
    const mine = () => failures.filter((f) => f.message.startsWith(`${lang} ${width}`)).length, before = mine();
    await view().catch((e) => failures.push(new Error(`${lang} ${width} ${view.name}: ${e.message.split('\n').slice(0, 6).join('\n')}`)));
    console.log(`${mine() === before ? 'PASS' : 'FAIL'} ${lang} ${width} ${view.name}`);
  } }));
}

try {
  const failures = [];
  const langs = opt('idioma') ? [opt('idioma')] : ['es', 'en'], widths = opt('ancho') ? [Number(opt('ancho'))] : [1440, 980, 760];
  // La fluidez y el paseo se miden sin nada más en marcha.
  const alone = (job) => job.name === 'vida' || job.name === 'cercaPaseo';
  const jobs = (await Promise.all(langs.flatMap((lang) => widths.map((w) => tours(lang, w, failures))))).flat();
  for (const job of jobs.filter(alone)) { jobs.splice(jobs.indexOf(job), 1); await job.run(); }
  await Promise.all(workers(8).map(async () => { while (jobs.length) await jobs.shift().run(); }));
  for (const f of failures) console.error('FAIL', f.message);
  if (failures.length) process.exitCode = 1;
  console.log('Capturas en', out);
} finally {
  await browser.close();
  await server.close();
}
