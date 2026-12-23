#!/usr/bin/env node
// QA de los orbes Halo (1.0.15) con cuotas REALES, sin llamadas a modelos:
//  - Claude: una instantánea `quota.claude` que el backend ya guardó a partir de un `rate_limit_event`
//    real (perfil de QA anterior, leído en solo lectura).
//  - Codex: una respuesta real de `account/rateLimits/read` (consulta de cuenta de Codex App Server).
// Ambas se inyectan en la interfaz de desarrollo (IPC simulado) y se comprueba lo que muestra el Dock.
// Uso: QA_URL=http://localhost:5215 node scripts/qa/quota-real.mjs <claude-snapshot.json> <codex.json> [carpeta]
import { launchBrowser } from './_browser.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [claudeFile, codexFile, outDir = 'output/qa/quota-real-1.0.15'] = process.argv.slice(2);
if (!claudeFile || !codexFile) throw new Error('Uso: quota-real.mjs <claude-snapshot.json> <codex.json> [carpeta]');
const base = process.env.QA_URL ?? 'http://localhost:5215';
mkdirSync(outDir, { recursive: true });
const claude = JSON.parse(readFileSync(claudeFile, 'utf8'));
const codexRaw = JSON.parse(readFileSync(codexFile, 'utf8'));
// Solo lo que Duovra usa: la respuesta completa incluye identificadores de cuenta que no se guardan.
const codex = { rateLimits: codexRaw.rateLimits };

const now = Date.now();
const snap = claude.default ?? Object.values(claude)[0];
const cWins = Object.values(snap.windows).map((w) => ({ remaining: 100 - w.usedPercent, stale: w.resetsAt != null && w.resetsAt * 1000 < now }));
const xWins = ['primary', 'secondary'].map((k) => codex.rateLimits[k]).filter(Boolean)
  .map((w) => ({ remaining: 100 - w.usedPercent, stale: w.resetsAt != null && w.resetsAt * 1000 < now }));
const tone = (r) => (r <= 10 ? 'low' : r <= 30 ? 'warn' : 'ok');
const expect = {
  claude: { state: cWins.some((w) => w.stale) ? 'stale' : 'fresh', remaining: Math.min(...cWins.map((w) => w.remaining)) },
  codex: { state: xWins.some((w) => w.stale) ? 'stale' : 'fresh', remaining: Math.min(...xWins.map((w) => w.remaining)) },
};
for (const a of Object.values(expect)) a.tone = tone(a.remaining);

const problems = [];
const passed = [];
const check = (ok, name) => (ok ? passed : problems).push(name);
const browser = await launchBrowser({ args: ['--force-color-profile=srgb'] });
const result = { expect, observed: {} };
try {
  for (const lang of ['es', 'en']) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    await p.addInitScript((q) => { window.__DUOVRA_QA_QUOTA__ = q; }, { claude, codex });
    await p.goto(`${base}/?lang=${lang}`);
    await p.locator('.dock .halo-orb').first().waitFor({ timeout: 15_000 });
    await p.locator('.studio-intro').waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
    await p.waitForFunction(() => [...document.querySelectorAll('.halo-orb')].every((o) => o.dataset.state !== 'loading'), null, { timeout: 10_000 });
    for (const agent of ['claude', 'codex']) {
      const orb = p.locator(`.halo-orb[data-agent="${agent}"]`);
      const o = await orb.evaluate((el) => ({ state: el.dataset.state, tone: el.dataset.tone ?? null, label: el.getAttribute('aria-label'), flag: !!el.querySelector('.halo-flag') || !!el.parentElement.querySelector('.halo-flag') }));
      const e = expect[agent];
      check(o.state === e.state, `${lang}/${agent}: estado ${o.state} (esperado ${e.state})`);
      check(o.state !== 'stale' || o.flag, `${lang}/${agent}: marca de lectura antigua`);
      check(o.tone === e.tone, `${lang}/${agent}: tono ${o.tone} (esperado ${e.tone})`);
      check(o.label.includes(String(Math.round(e.remaining))), `${lang}/${agent}: etiqueta con ${e.remaining} % («${o.label}»)`);
      if (lang === 'en') check(!/Ventana|restante|Desactualizado/.test(o.label), `en/${agent}: etiqueta sin textos en español`);
      await orb.click();
      const panel = p.locator('.halo-panel-body').last();
      await panel.waitFor({ timeout: 5000 });
      const rows = await panel.locator('.halo-row').allInnerTexts();
      const texts = await panel.innerText();
      check(rows.length === (agent === 'claude' ? cWins.length : xWins.length), `${lang}/${agent}: ${rows.length} ventanas en el panel`);
      if (agent === 'codex') check(/plus/i.test(texts), `${lang}/codex: plan informado`);
      await p.screenshot({ path: join(outDir, `${lang}-${agent}.png`) });
      result.observed[`${lang}/${agent}`] = { ...o, rows };
      await p.keyboard.press('Escape');
      await p.waitForTimeout(250);
    }
    await p.close();
  }
} finally {
  await browser.close();
}
result.passed = passed;
result.problems = problems;
writeFileSync(join(outDir, 'quota-real.json'), JSON.stringify(result, null, 2));
for (const x of passed) console.log('OK  ', x);
for (const x of problems) console.log('FAIL', x);
process.exit(problems.length ? 1 : 0);
