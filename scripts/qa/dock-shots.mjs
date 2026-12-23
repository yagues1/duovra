#!/usr/bin/env node
// QA visual del Dock global y los orbes Halo (1.0.15). Usa el IPC simulado de desarrollo
// (`?quota=` elige el escenario de cuota): no invoca a Claude Code ni a Codex ni consume cuota.
// Uso: QA_URL=http://localhost:5215 node scripts/qa/dock-shots.mjs <carpeta>
import { launchBrowser } from './_browser.mjs';
import { mkdirSync } from 'node:fs';

const [outDir = 'output/qa/dock-1.0.15'] = process.argv.slice(2);
const base = process.env.QA_URL ?? 'http://localhost:5215';
mkdirSync(outDir, { recursive: true });
const browser = await launchBrowser({ args: ['--force-color-profile=srgb'] });
const problems = [];
const passed = [];
const check = (ok, name) => (ok ? passed : problems).push(name);

async function open(viewport, query = '', { scale = 1, reduced = false } = {}) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: scale, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await p.goto(`${base}/?${query}`);
  await p.locator('.dock').waitFor({ timeout: 15_000 });
  await p.locator('.studio-intro').waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
  await p.waitForTimeout(450);
  return p;
}

/** Geometría estricta del Dock: anchura, márgenes, centrado de cada botón y recortes. */
async function audit(p, name) {
  const r = await p.evaluate(() => {
    const out = [];
    const dock = document.querySelector('.dock');
    const d = dock.getBoundingClientRect();
    const bar = document.querySelector('.titlebar').getBoundingClientRect();
    if (Math.abs(d.width - 56) > 0.5) out.push(`anchura ${d.width}`);
    if (Math.abs(d.left - 8) > 0.5) out.push(`margen izquierdo ${d.left}`);
    if (Math.abs(innerHeight - d.bottom - 8) > 0.5) out.push(`margen inferior ${innerHeight - d.bottom}`);
    if (Math.abs(d.top - bar.bottom) > 0.5) out.push(`no arranca bajo la barra de título (${d.top} vs ${bar.bottom})`);
    const cx = d.left + d.width / 2;
    const scroll = dock.querySelector('.dock-scroll').getBoundingClientRect();
    for (const el of dock.querySelectorAll('.dock-btn, .halo-orb')) {
      const e = el.getBoundingClientRect();
      const label = el.getAttribute('aria-label');
      if (Math.abs(e.left + e.width / 2 - cx) > 0.6) out.push(`descentrado: ${label} (${(e.left + e.width / 2 - cx).toFixed(1)})`);
      if (el.closest('.dock-foot')) {
        if (e.top < d.top || e.bottom > d.bottom) out.push(`pie recortado: ${label}`);
      } else if (e.bottom > scroll.bottom + 0.5 && e.top < scroll.bottom) out.push(`parcialmente oculto (desplazable): ${label}`);
      for (const svg of el.querySelectorAll('svg')) {
        const s = svg.getBoundingClientRect();
        if (s.left < e.left - 0.5 || s.right > e.right + 0.5) out.push(`icono recortado: ${label}`);
      }
    }
    // Accesos globales duplicados fuera del Dock.
    for (const sel of ['[data-activity-center]', '[data-support-link]', '[data-update-link]', '.side-foot', '.rail-btn'])
      for (const el of document.querySelectorAll(sel)) if (!el.closest('.dock')) out.push(`duplicado fuera del Dock: ${sel}`);
    if ([...document.querySelectorAll('.titlebar button')].some((b) => /barra lateral|sidebar|conversaciones|conversations/i.test(b.getAttribute('aria-label') ?? '')))
      out.push('la barra de título conserva el conmutador de la barra lateral');
    const orbs = [...dock.querySelectorAll('.halo-orb')].map((o) => ({ agent: o.dataset.agent, state: o.dataset.state, tone: o.dataset.tone ?? null, size: o.querySelector('svg').getBoundingClientRect().width }));
    return { out, orbs, sidebar: !!document.querySelector('aside.sidebar'), scrolls: scroll.height < dock.querySelector('.dock-scroll').scrollHeight };
  });
  for (const o of r.out) problems.push(`${name}: ${o}`);
  if (!r.out.length) passed.push(`${name}: geometría y duplicados`);
  return r;
}

const shot = (p, name) => p.screenshot({ path: `${outDir}/${name}.png` });

// 1) Tamaños, escalados e idiomas.
const sizes = [
  ['1366x800@100', { width: 1366, height: 800 }, 1],
  ['1366x768@125', { width: 1093, height: 614 }, 1.25],
  ['1920x1080@150', { width: 1280, height: 720 }, 1.5],
  ['900x600', { width: 900, height: 600 }, 1],
  ['760x520-minimo', { width: 760, height: 520 }, 1],
];
for (const lang of ['es', 'en']) {
  for (const [name, viewport, scale] of sizes) {
    const p = await open(viewport, `lang=${lang}`, { scale });
    const r = await audit(p, `${lang} ${name}`);
    check(r.orbs.length === 2 && r.orbs.every((o) => Math.abs(o.size - (viewport.height <= 620 ? 38 : 44)) < 0.5), `${lang} ${name}: dos orbes de ${viewport.height <= 620 ? 38 : 44} px`);
    await shot(p, `${lang}-${name}`);
    await p.close();
  }
}

// 2) Estados de cuota (Claude: instantánea guardada · Codex: lectura simulada).
const expected = {
  ok: ['fresh', 'ok'], warn: ['fresh', 'warn'], low: ['fresh', 'low'], stale: ['stale', null], empty: ['empty', null], error: [null, null],
};
for (const [quota, [state, tone]] of Object.entries(expected)) {
  const p = await open({ width: 1366, height: 800 }, `quota=${quota}`);
  await p.waitForTimeout(300);
  const r = await audit(p, `cuota ${quota}`);
  const claude = r.orbs.find((o) => o.agent === 'claude');
  const codex = r.orbs.find((o) => o.agent === 'codex');
  if (quota === 'error') {
    check(claude.state === 'empty' && codex.state === 'error', `cuota error: Claude sin datos y Codex con error (${claude.state}/${codex.state})`);
  } else {
    // Con `ok`, la instantánea simulada de Claude tiene la ventana de 7 días al 74,5 % (25,5 % restante): ámbar.
    const claudeTone = quota === 'ok' ? 'warn' : tone;
    check(claude.state === state && (claudeTone == null || claude.tone === claudeTone), `cuota ${quota}: orbe Claude ${claude.state}/${claude.tone}`);
    check(codex.state === state && (tone == null || codex.tone === tone), `cuota ${quota}: orbe Codex ${codex.state}/${codex.tone}`);
  }
  await p.locator('.dock').screenshot({ path: `${outDir}/orbes-${quota}.png` });
  // Panel de cada orbe.
  for (const agent of ['claude', 'codex']) {
    await p.locator(`.halo-orb[data-agent="${agent}"]`).click();
    const panel = p.locator('.halo-panel-body');
    await panel.waitFor({ timeout: 4000 });
    await p.waitForTimeout(260);
    const box = await p.evaluate(() => {
      const el = document.querySelector('.halo-panel-body').closest('[role="dialog"]') ?? document.querySelector('.halo-panel-body');
      const r = el.getBoundingClientRect();
      const d = document.querySelector('.dock').getBoundingClientRect();
      const clipped = [...el.querySelectorAll('*')].filter((x) => [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflow !== 'visible').map((x) => x.textContent.slice(0, 30));
      return { inView: r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, besideDock: r.left >= d.right, rows: el.querySelectorAll('.halo-row').length, clipped };
    });
    check(box.inView && box.besideDock, `cuota ${quota}: panel ${agent} visible junto al Dock`);
    check(!box.clipped.length, `cuota ${quota}: panel ${agent} sin textos recortados ${box.clipped.join(' | ')}`);
    if (quota === 'ok') check(box.rows === 2, `cuota ok: panel ${agent} con 2 ventanas (${box.rows})`);
    if (quota === 'ok' || quota === 'stale' || quota === 'empty' || (quota === 'error' && agent === 'codex'))
      await shot(p, `panel-${agent}-${quota}`);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
  }
  await p.close();
}

// 3) Navegación desde el Dock y barra de conversaciones independiente.
{
  const p = await open({ width: 1366, height: 800 });
  const btn = (label) => p.locator(`.dock [aria-label="${label}"]`);
  check(!(await btn('Proyectos').count()) && !(await btn('Cuentas').count()), 'Dock sin Proyectos ni Cuentas (retirados a petición)');
  for (const [label, section] of [['Estadísticas', 'statistics'], ['Ajustes', 'appearance']]) {
    await btn(label).click();
    await p.locator(`.settings-dialog[data-section="${section}"]`).waitFor({ timeout: 6000 });
    await p.waitForTimeout(350);
    check(await p.locator('.dock').isVisible(), `navegación: Dock visible con Ajustes › ${section}`);
    if (section !== 'appearance') await shot(p, `nav-${section}`);
    await p.keyboard.press('Escape');
    await p.locator('.settings-dialog[data-state="open"]').waitFor({ state: 'detached', timeout: 4000 }).catch(() => undefined);
    await p.waitForTimeout(350);
  }
  await p.locator('.dock [data-activity-center]').click();
  await p.locator('.activity-center').waitFor({ timeout: 4000 });
  await p.waitForTimeout(250);
  await shot(p, 'nav-actividad');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(200);
  await btn('Ayuda').click();
  await p.getByRole('menuitem', { name: /Paleta de comandos/ }).waitFor({ timeout: 4000 });
  check(await p.getByRole('menuitem', { name: /Reportar un error/ }).isVisible(), 'ayuda: reportar un error');
  await p.waitForTimeout(250);
  await shot(p, 'nav-ayuda');
  await p.getByRole('menuitem', { name: /Paleta de comandos/ }).click();
  await p.locator('.command-palette').waitFor({ timeout: 4000 });
  check(true, 'ayuda: abre la paleta de comandos');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(200);
  // Barra de conversaciones: se oculta sin afectar al Dock (botón y Ctrl+B).
  await p.locator('.dock button[aria-pressed]').first().click();
  await p.waitForTimeout(600);
  check(!(await p.locator('aside.sidebar').count()) && await p.locator('.dock').isVisible(), 'conversaciones: se ocultan y el Dock sigue');
  await shot(p, 'conversaciones-ocultas');
  await p.locator('.chat-stage').click({ position: { x: 40, y: 40 } }).catch(() => undefined);
  await p.keyboard.press('Control+b');
  await p.waitForTimeout(600);
  check(await p.locator('aside.sidebar').count() === 1, 'conversaciones: Ctrl+B las vuelve a mostrar');
  await p.close();
}

// 4) Ventana estrecha: cajón de conversaciones junto al Dock.
{
  const p = await open({ width: 800, height: 560 });
  await p.locator('.dock button[aria-pressed]').first().click();
  await p.locator('dialog.nav-drawer').waitFor({ timeout: 4000 });
  await p.waitForTimeout(300);
  const ok = await p.evaluate(() => document.querySelector('dialog.nav-drawer').getBoundingClientRect().left >= document.querySelector('.dock').getBoundingClientRect().right);
  check(ok, 'ventana estrecha: el cajón se abre junto al Dock');
  await shot(p, 'estrecha-cajon');
  await p.close();
}

// 5) Teclado: Tab recorre el Dock en orden y muestra el foco.
{
  const p = await open({ width: 1366, height: 800 });
  await p.locator('.dock button').first().focus();
  const order = [];
  for (let i = 0; i < 14; i++) {
    order.push(await p.evaluate(() => (document.activeElement.closest('.dock') ? document.activeElement.getAttribute('aria-label') : null)));
    await p.keyboard.press('Tab');
  }
  const inDock = order.filter(Boolean);
  check(inDock.length >= 8, `teclado: ${inDock.length} paradas en el Dock (${inDock.join(' → ')})`);
  await p.locator('.halo-orb[data-agent="codex"]').focus();
  await p.keyboard.press('Enter');
  await p.locator('.halo-panel-body').waitFor({ timeout: 4000 });
  check(true, 'teclado: Intro abre el panel de cuota');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(150);
  check(await p.evaluate(() => document.activeElement?.dataset.agent === 'codex'), 'teclado: Escape devuelve el foco al orbe');
  await p.locator('.dock [aria-label="Estadísticas"]').focus();
  await p.locator('.dock').screenshot({ path: `${outDir}/teclado-foco.png` });
  await p.close();
}

// 6) Temas (acentos), contraste alto y movimiento reducido.
for (const hue of ['domino', 'cian', 'violeta', 'ambar', 'rosa']) {
  const p = await open({ width: 1366, height: 800 }, `hue=${hue}`);
  await audit(p, `tema ${hue}`);
  await p.locator('.dock').screenshot({ path: `${outDir}/tema-${hue}.png` });
  await p.close();
}
{
  const p = await open({ width: 1366, height: 800 }, 'intensity=reduced', { reduced: true });
  const r = await p.evaluate(() => ({
    filter: getComputedStyle(document.querySelector('.halo-ring-main')).filter,
    transition: getComputedStyle(document.querySelector('.dock-btn')).transitionDuration,
    anims: document.getAnimations().filter((a) => a.effect?.target?.closest?.('.dock')).length,
  }));
  check(r.filter === 'none' && r.transition.split(',').every((t) => parseFloat(t) === 0), `movimiento reducido: sin resplandor ni transiciones (${r.filter} · ${r.transition})`);
  check(r.anims === 0, `movimiento reducido: ninguna animación activa en el Dock (${r.anims})`);
  await audit(p, 'reducido');
  await shot(p, 'movimiento-reducido');
  await p.close();
}
{
  // Sin animaciones permanentes en reposo (intensidad normal).
  const p = await open({ width: 1366, height: 800 });
  await p.waitForTimeout(800);
  const running = await p.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.dock')).length);
  check(running === 0, `reposo: ${running} animaciones en marcha en el Dock`);
  await p.close();
}

await browser.close();
console.log(`\n${passed.length} comprobaciones correctas`);
for (const x of passed) console.log(`  ✓ ${x}`);
console.log(`${problems.length} problemas`);
for (const x of problems) console.log(`  ✗ ${x}`);
process.exitCode = problems.length ? 1 : 0;
