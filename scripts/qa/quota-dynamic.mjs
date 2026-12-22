#!/usr/bin/env node
// QA visual de las cuotas dinámicas con datos SIMULADOS (no verifica a ningún proveedor): Codex gratuito
// (30 días), Codex con `rateLimitsByLimitId`, Claude con ventanas por modelo y servicio, y Google.
// Uso: QA_URL=http://localhost:5215 node scripts/qa/quota-dynamic.mjs [carpeta]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const [outDir = 'output/qa/quota-dynamic'] = process.argv.slice(2);
const base = process.env.QA_URL ?? 'http://localhost:5215';
mkdirSync(outDir, { recursive: true });
const now = Date.now();
const at = (hours) => Math.floor(now / 1000) + hours * 3600;
const w = (usedPercent, hours, extra) => ({ usedPercent, resetsAt: at(hours), ...extra });
const claude = { default: { accountId: null, accountLabel: null, receivedAt: now, status: 'allowed', windows: { five_hour: w(38, 3), seven_day: w(61, 60) } } };
const claudeExtra = { default: { ...claude.default, windows: { ...claude.default.windows, seven_day_fable: w(100, 60, { label: 'Fable' }), seven_day_haiku: w(12, 60),
  seven_day_oauth_apps: w(74, 60), seven_day_cowork: w(5, 60), seven_day_model_x: w(33, 60) } } };
const month = (used) => ({ limitId: 'codex', limitName: null, planType: 'free', primary: { usedPercent: used, windowDurationMins: 43200, resetsAt: at(400) }, secondary: null });
const codex = (main, own = {}, allowed = true) => ({ accountId: 'qa', ordinaryUsageAllowed: allowed, rateLimits: main, rateLimitsByLimitId: { codex: main, ...own } });
const paid = { limitId: 'codex', planType: 'plus', primary: w(34, 2, { windowDurationMins: 300 }), secondary: w(12, 90, { windowDurationMins: 10080 }) };
const spark = { codex_spark: { limitId: 'codex_spark', limitName: 'GPT-5.3-Codex-Spark', primary: w(100, 2, { windowDurationMins: 300 }), secondary: w(47, 90, { windowDurationMins: 10080 }) } };
const google = { receivedAt: now, groups: [
  { name: 'Gemini Models', general: true, windows: [{ id: 'gemini-5h', windowDurationMins: 300, remainingPercent: 41, resetsAt: at(3) }, { id: 'gemini-weekly', windowDurationMins: 10080, remainingPercent: 73, resetsAt: at(120) }] },
  { name: 'Claude and GPT models', general: false, windows: [{ id: '3p-5h', windowDurationMins: 300, remainingPercent: 100, resetsAt: null }, { id: '3p-weekly', windowDurationMins: 10080, remainingPercent: 79, resetsAt: at(120) }] }] };
const scenes = {
  'codex-gratuito': { agent: 'codex', rows: 1, data: { claude, google, codex: codex(month(3)) } },
  'codex-gratuito-agotado': { agent: 'codex', rows: 1, data: { claude, google, codex: codex(month(100), {}, false) } },
  'codex-por-modelo': { agent: 'codex', rows: 4, data: { claude, google, codex: codex(paid, spark) } },
  'claude-ventanas': { agent: 'claude', rows: 7, data: { claude: claudeExtra, google, codex: codex(paid) } },
  google: { agent: 'google', rows: 4, data: { claude, google, codex: codex(paid) } },
};

const problems = [];
let passed = 0;
const check = (ok, name) => { if (ok) passed += 1; else problems.push(name); };

/** Contraste real de cada texto con el fondo compuesto de sus ancestros. */
const inspect = (root) => {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const rgba = (color) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const texts = [];
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const chain = []; for (let e = el; e; e = e.parentElement) chain.unshift(rgba(getComputedStyle(e).backgroundColor));
    const bg = chain.reduce((under, top) => over(top, under), [12, 13, 14]);
    const [a, b] = [lum(over(rgba(getComputedStyle(el).color), bg)), lum(bg)];
    texts.push({ text: el.textContent.trim(), ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) });
  }
  const box = root.getBoundingClientRect();
  return { texts, titles: root.querySelectorAll('[title]').length + Number(root.hasAttribute('title')), overflowX: root.scrollWidth > root.clientWidth + 1,
    inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1 };
};

const browser = await chromium.launch({ channel: 'msedge', args: ['--force-color-profile=srgb'] });
async function run(name, lang, width) {
  const scene = scenes[name];
  const id = `${name}-${lang}-${width}`;
  const p = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
  p.on('pageerror', (e) => problems.push(`${id}: ${e.message}`));
  await p.addInitScript((q) => { window.__DUOVRA_QA_QUOTA__ = q; }, scene.data);
  await p.goto(`${base}/?lang=${lang}`);
  const orb = p.locator(`.halo-orb[data-agent="${scene.agent}"]`);
  await orb.waitFor({ timeout: 30_000 });
  await p.locator('.studio-intro').waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
  await p.waitForFunction((a) => document.querySelector(`.halo-orb[data-agent="${a}"]`)?.dataset.state === 'fresh', scene.agent, { timeout: 15_000 }).catch(() => problems.push(`${id}: el orbe no llega a «fresh»`));
  const notice = p.locator('.chat-quota-notice');
  if (await notice.count()) {
    const n = await notice.evaluate(inspect);
    check(n.texts.every((t) => t.ratio >= 4.5) && !n.titles && !n.overflowX, `${id}: aviso ${JSON.stringify(n)}`);
    console.log(`${id}: aviso «${(await notice.innerText()).replace(/\s+/g, ' ')}»`);
  }
  await orb.click();
  const panel = p.locator('.halo-panel').last();
  await panel.locator('.halo-row').first().waitFor({ timeout: 5000 });
  await p.waitForTimeout(900);
  const rows = await panel.locator('.halo-row').count();
  check(rows === scene.rows, `${id}: ${rows} filas (esperadas ${scene.rows})`);
  const r = await panel.evaluate(inspect);
  for (const t of r.texts) check(t.ratio >= 4.5, `${id}: contraste ${t.ratio.toFixed(2)} en «${t.text}»`);
  check(!r.titles, `${id}: atributos title`);
  check(!r.overflowX && r.inside, `${id}: la tarjeta se sale (${JSON.stringify({ x: r.overflowX, inside: r.inside })})`);
  const text = `${await panel.innerText()} ${await orb.getAttribute('aria-label')}`;
  check(!/[a-z]_[a-z]|[→←↗»›]/.test(text), `${id}: clave cruda o flecha en «${text}»`);
  if (lang === 'en') check(!/Ventana|restante|Límite|Apps OAuth|Claude y GPT|renueva/.test(text), `${id}: texto sin traducir`);
  await p.screenshot({ path: `${outDir}/${id}.png` });
  await p.close();
}
const jobs = Object.keys(scenes).flatMap((name) => ['es', 'en'].flatMap((lang) => [1440, 980, 760].map((width) => [name, lang, width])));
await Promise.all(Array.from({ length: 4 }, async () => { for (let job; (job = jobs.shift());) await run(...job).catch((e) => problems.push(`${job.join('-')}: ${e.message}`)); }));
await browser.close();
console.log(`${passed} comprobaciones correctas, ${problems.length} problemas`);
for (const problem of problems) console.log(`- ${problem}`);
process.exit(problems.length ? 1 : 0);
