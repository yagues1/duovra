// Duovra 1.0.18 · Comparación de experiencia (Chromium, interfaz con fixtures).
// Ejecuta la misma fixture y el mismo procedimiento sobre las fuentes de cualquier versión:
//   node scripts/qa/experience-1018.mjs --root=../Duovra-1.0.16 --label=1.0.16
// No acredita WebView2 nativo, IPC real ni proveedores. Red exterior bloqueada.
import assert from 'node:assert/strict';
import { build, preview } from 'vite';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { anchorOffset, measureTab, measureTransition, readAnchor, TAB_OPERATIONAL, TAB_READY } from './experience-1018-page.mjs';

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const harness = process.cwd();
const root = resolve(arg('root', harness));
const label = arg('label', 'actual');
const only = arg('only', '');
const port = Number(arg('port', 14818));
const cycles = Number(arg('cycles', 8));
const out = resolve(harness, 'output/qa/experience-1018', label);
mkdirSync(out, { recursive: true });

// El transporte de fixtures existe desde 1.0.15 con la misma forma. Se envuelve para responder Git y
// archivos con una fixture común y contar/demorar consultas, sin tocar el código fuente de la versión.
const transport = {
  name: 'qa-1018-transport',
  enforce: 'pre',
  transform(code, id) {
    const file = id.replace(/\\/g, '/');
    if (file.endsWith('/src/state/store.ts')) return code + '\n;globalThis.__qaStore = useStore;';
    if (file.endsWith('/src/state/livePreview.ts')) return code + '\n;globalThis.__qaLive = useLivePreview;';
    if (!file.endsWith('/src/lib/tauriTransport.ts')) return;
    assert(code.includes('fixtures = invoke;'), 'Transporte sin el punto de instalación esperado');
    return code.replace('fixtures = invoke;', 'fixtures = (c, a) => { const q = (globalThis).__qa1018; if (q) { q.calls.push({ c, a: a && { untracked: a.untracked, path: a.path, n: a.statusPaths?.length }, t: performance.now() }); const r = q.handle?.(c, a); if (r !== undefined) return r; } return invoke(c, a); };');
  },
};

// Build de producción con el mock QA incluido (mismo mecanismo `VITE_DUOVRA_QA` en las tres versiones):
// React de producción, sin StrictMode doble ni coste de desarrollo que distorsione los tiempos.
const dist = resolve(out, 'dist');
if (!process.argv.includes('--reuse-build')) {
  await build({ root, configFile: resolve(root, 'vite.config.ts'), envDir: false, cacheDir: resolve(out, 'vite-cache'), plugins: [transport], logLevel: 'warn', mode: 'production',
    define: { 'import.meta.env.VITE_DUOVRA_QA': JSON.stringify('1') }, build: { outDir: dist, emptyOutDir: true, sourcemap: false, reportCompressedSize: false } });
}
const server = await preview({ root, configFile: false, build: { outDir: dist }, preview: { host: '127.0.0.1', port, strictPort: true, open: false }, logLevel: 'warn' });

// Reparto equivalente al checkout real observado: 2 seguidos modificados, 1.001 sin seguimiento
// (incluidas nueve entradas de repositorios anidados, que Git devuelve como «carpeta/»).
const TRACKED = [{ path: '.claude/launch.json', index: '.', worktree: 'M' }, { path: '.gitignore', index: '.', worktree: 'M' }];
const groups = [['Duovra-Analytics-Worker/src', 590], ['Duovra-Analytics-runs/r6', 257], ['docs/auditoria-producto-v2', 90], ['duovra-web-2.0-lab/app', 40], ['duovra-1.0.7-mascot-lab', 15]];
const UNTRACKED = groups.flatMap(([dir, n]) => Array.from({ length: n }, (_, i) => ({ path: `${dir}/f${i}.ts`, index: '.', worktree: '?' })))
  .concat(['Duovra-1.0.14/', 'Duovra-1.0.15/', 'Duovra-1.0.16/', 'Duovra-1.0.17/', 'Duovra-1.0.18/', 'Duovra-Analytics/', 'Duovra-Analytics-Worker-1.0.15/', 'Duovra-Analytics-Worker-1.0.16/', 'duovra-1.0.7-mascot-lab/extra.md'].map((path) => ({ path, index: '.', worktree: '?' })));
assert.equal(UNTRACKED.length, 1001);

const results = { label, root, viewport: '1366x768', dpr: 1, scenarios: {} };
let browser;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 : null; };
const p95 = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] : null; };
const summary = (xs) => ({ n: xs.length, median: median(xs) && +median(xs).toFixed(1), p95: p95(xs) && +p95(xs).toFixed(1), max: xs.length ? +Math.max(...xs).toFixed(1) : null });

async function session({ reduced = false, agent = 'codex', width = 1366, height = 768 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: reduced ? 'reduce' : 'no-preference', serviceWorkers: 'block' });
  await context.route('**/*', (route) => { const u = new URL(route.request().url()); return u.origin === `http://127.0.0.1:${port}` || ['data:', 'blob:', 'about:'].includes(u.protocol) ? route.continue() : route.abort(); });
  // Contador de commits de React (hook de DevTools, válido en las tres versiones en desarrollo).
  await context.addInitScript(({ tracked, untracked }) => {
    let commits = 0;
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, renderers: new Map(), inject() { return 1; }, onCommitFiberRoot() { commits++; }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, checkDCE() {} };
    window.__commits = () => commits;
    const q = window.__qa1018 = { calls: [], delay: { tracked: 0, untracked: 0 }, untracked, tracked,
      handle(c, a) {
        if (c === 'workspace_git_status') {
          const all = [...q.tracked, ...q.untracked];
          const pick = a?.untracked === true ? q.untracked : a?.untracked === false ? q.tracked : a?.statusPaths ? all.filter((e) => a.statusPaths.includes(e.path)) : all;
          const body = { repository: true, branch: 'feat/desktop-app', initial: false, limited: false, entries: pick };
          const ms = a?.untracked === true ? q.delay.untracked : q.delay.tracked;
          return ms ? new Promise((r) => setTimeout(() => r(structuredClone(body)), ms)) : structuredClone(body);
        }
        if (c === 'live_preview_state') return { space: a.space, alive: true, instance: 'qa-preview', document: 1, inspecting: false };
        if (c === 'live_preview_console' || c === 'live_preview_network') return [];
        if (c.startsWith('live_preview_')) return null;
        if (c === 'workspace_list') return { entries: Array.from({ length: 40 }, (_, i) => ({ path: (a.path ? a.path + '/' : '') + (i < 8 ? 'dir' + i : 'file' + i + '.ts'), name: i < 8 ? 'dir' + i : 'file' + i + '.ts', directory: i < 8 })), limited: false };
        if (c === 'workspace_git_diff') return { diff: 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n', limited: false };
        return undefined;
      } };
    window.__longs = [];
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longs.push({ t: e.startTime, d: e.duration, kind: e.entryType, block: e.blockingDuration ?? 0 }); }).observe({ type: 'long-animation-frame', buffered: true }); } catch { /* sin LoAF */ }
  }, { tracked: TRACKED, untracked: UNTRACKED });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.goto(`http://127.0.0.1:${port}/?mock&lang=es`, { timeout: 180_000, waitUntil: "domcontentloaded" });
  await page.locator('.composer-input').waitFor({ timeout: 60_000 });
  // Conversación larga (≈160 mensajes con Markdown y código) y agente del compositor elegido.
  await page.evaluate(async (agent) => {
    const useStore = window.__qaStore;
    const s = useStore.getState();
    const cid = s.activeConversationId;
    const base = s.messages[cid] ?? [];
    const sample = base.filter((m) => m.role === 'assistant').at(-1) ?? base.at(-1);
    const text = '## Resultado\n\nSe revisó **el compositor** y la geometría del chat. ' + 'Texto largo con `código en línea` y enlaces. '.repeat(14) + '\n\n```ts\nexport function suma(a: number, b: number) {\n  return a + b;\n}\n```\n\n- Punto uno\n- Punto dos\n';
    const messages = Array.from({ length: 160 }, (_, i) => ({ ...sample, id: 'long-' + i, role: i % 2 ? 'assistant' : 'user', text: i % 2 ? text : 'Petición de prueba número ' + i, content: i % 2 ? text : 'Petición de prueba número ' + i, items: i % 2 ? sample?.items ?? [] : [] }));
    useStore.setState((st) => ({ messages: { ...st.messages, [cid]: messages }, prefs: { ...st.prefs, [cid]: { ...(st.prefs[cid] ?? {}), agent } } }));
  }, agent);
  await page.waitForTimeout(800);
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  return { context, page, errors, metrics };
}

const delta = (a, b) => ({
  layouts: b.LayoutCount - a.LayoutCount, styles: b.RecalcStyleCount - a.RecalcStyleCount,
  layoutMs: +((b.LayoutDuration - a.LayoutDuration) * 1000).toFixed(1), styleMs: +((b.RecalcStyleDuration - a.RecalcStyleDuration) * 1000).toFixed(1),
  scriptMs: +((b.ScriptDuration - a.ScriptDuration) * 1000).toFixed(1), taskMs: +((b.TaskDuration - a.TaskDuration) * 1000).toFixed(1),
});

const transition = (page, action) => page.evaluate(measureTransition, action);

async function scenario(name, fn) {
  if (only && !only.split(',').some((o) => name.toLowerCase().includes(o.toLowerCase()))) return;
  const t = Date.now();
  try { results.scenarios[name] = await fn(); console.log(`PASS ${name} (${Date.now() - t} ms)`); }
  catch (error) { results.scenarios[name] = { error: String(error?.stack ?? error) }; console.log(`FAIL ${name}: ${error}`); }
}

try {
  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    args: ['--disable-background-networking', '--disable-sync', '--disable-component-update', '--no-first-run', '--enable-precise-memory-info', ...(process.argv.includes('--gpu') ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] : [])] });
  results.gpu = await (async () => { const p = await browser.newPage(); const r = await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl'); const d = g?.getExtension('WEBGL_debug_renderer_info'); return d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : null; }); await p.close(); return r; })();
  console.log('GPU: ' + results.gpu);

  for (const [name, opts] of [['workbench-codex', { agent: 'codex' }], ['workbench-claude', { agent: 'claude' }], ['workbench-reducido', { reduced: true }]]) {
    await scenario(name, async () => {
      const { context, page, errors, metrics } = await session(opts);
      const runs = [];
      const m0 = await metrics();
      for (let i = 0; i < cycles * 2; i++) runs.push(await transition(page, 'toggle'));
      const m1 = await metrics();
      const flip = await transition(page, 'flip');
      const opens = runs.filter((r) => r.open), closes = runs.filter((r) => !r.open);
      const pick = (rs) => ({ settle: summary(rs.map((r) => r.settleMs)), firstChange: summary(rs.map((r) => r.firstChangeMs)), interactive: summary(rs.map((r) => r.interactiveMs ?? 0)),
        mainWidths: median(rs.map((r) => r.mainWidths)), composerPositions: median(rs.map((r) => r.composerPositions)), mascotPositions: median(rs.map((r) => r.mascotPositions)),
        maxFrameGap: summary(rs.map((r) => r.maxFrameGap)), commits: median(rs.map((r) => r.commits)), longFrames: rs.flatMap((r) => r.longFrames),
        syncFrames: rs.map((r) => [r.mainChangeFrame, r.composerChangeFrame, r.mascotChangeFrame]), focus: [...new Set(rs.map((r) => r.focus))], focusVisible: rs.every((r) => r.focusVisibleEveryFrame) });
      writeFileSync(resolve(out, name + '-frames.json'), JSON.stringify({ open: opens[1]?.frames, close: closes[1]?.frames, flip: flip.frames }, null, 1));
      const memory = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
      await page.screenshot({ path: resolve(out, name + '.png') });
      await context.close();
      return { open: pick(opens), close: pick(closes), flip: { open: flip.open, settle: flip.settleMs, mainWidths: flip.mainWidths }, cost: delta(m0, m1), heapMB: memory && +(memory / 2 ** 20).toFixed(1), errors };
    });
  }

  await scenario('breakpoints', async () => {
    const { context, page, errors } = await session();
    const read = () => page.evaluate(() => ({ mode: document.querySelector('.app-body')?.dataset.panel, chat: Math.round(document.querySelector('.chat-stage').getBoundingClientRect().width),
      slot: Math.round(document.querySelector('.workbench-slot')?.getBoundingClientRect().width ?? 0), modal: !!document.getElementById('workbench')?.matches(':modal'), open: !!document.getElementById('workbench')?.open }));
    await page.setViewportSize({ width: 1140, height: 768 }); await page.waitForTimeout(300);
    const closed1140 = await read();
    await transition(page, 'toggle');
    const open1140 = await read();
    const crossing = [];
    for (const width of [1190, 1140, 1200, 1140, 1366]) { await page.setViewportSize({ width, height: 768 }); await page.waitForTimeout(120); crossing.push({ width, ...(await read()) }); }
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    await context.close();
    return { closed1140, open1140, crossing, overlayCompressesChat: open1140.mode === 'overlay' && Math.abs(open1140.chat - closed1140.chat) > 1, errors };
  });

  await scenario('turno-en-ejecucion', async () => {
    const { context, page, errors, metrics } = await session();
    await page.evaluate(() => {
      const useStore = window.__qaStore; const s = useStore.getState(); const c = s.activeConversationId; const last = s.messages[c].at(-1);
      useStore.setState({ runs: { [c]: { runId: 'qa-stream', conversationId: c, messageId: last.id, agent: 'codex', model: 'fixture', items: [], usage: null, approvals: [], ready: true, startedAt: Date.now() } } });
      s.handleRunEvent({ runId: 'qa-stream', conversationId: c, type: 'item', item: { id: 'qa-text', kind: 'text', status: 'running', text: 'Respuesta en curso' } });
      window.__streamTimer = setInterval(() => useStore.getState().handleRunEvent({ runId: 'qa-stream', conversationId: c, type: 'delta', itemId: 'qa-text', kind: 'text', delta: ' Texto que llega durante el cambio de Workbench.' }), 50);
    });
    const m0 = await metrics();
    const runs = [];
    for (let i = 0; i < cycles; i++) runs.push(await transition(page, 'toggle'));
    const m1 = await metrics();
    await page.evaluate(() => clearInterval(window.__streamTimer));
    await context.close();
    const opens = runs.filter((r) => r.open), closes = runs.filter((r) => !r.open);
    const pick = (rs) => ({ settle: summary(rs.map((r) => r.settleMs)), firstChange: summary(rs.map((r) => r.firstChangeMs)), mainWidths: median(rs.map((r) => r.mainWidths)), maxFrameGap: summary(rs.map((r) => r.maxFrameGap)), longFrames: rs.flatMap((r) => r.longFrames) });
    return { open: pick(opens), close: pick(closes), cost: delta(m0, m1), errors };
  });

  await scenario('ancla-lectura', async () => {
    const { context, page, errors } = await session();
    await page.evaluate(() => { const box = document.querySelector('.chat-scroll'); box.scrollTop = box.scrollHeight / 2; box.dispatchEvent(new WheelEvent('wheel', { bubbles: true })); });
    await page.waitForTimeout(400);
    const start = await page.evaluate(readAnchor);
    const offsets = [];
    for (let i = 0; i < 4; i++) { await transition(page, 'toggle'); await page.waitForTimeout(300); offsets.push(await page.evaluate(anchorOffset)); }
    await context.close();
    return { start, offsets, maxShift: start ? Math.max(...offsets.map((o) => Math.abs(o - start.top))) : null, errors };
  });

  await scenario('redimensionado', async () => {
    const { context, page, errors, metrics } = await session();
    await page.evaluate(() => document.getElementById('workbench-toggle').click());
    await page.waitForTimeout(900);
    const widths = [...Array.from({ length: 31 }, (_, i) => 1366 - i * 20), ...Array.from({ length: 31 }, (_, i) => 766 + i * 20)];
    const m0 = await metrics();
    const longs0 = await page.evaluate(() => window.__longs.length);
    const commits0 = await page.evaluate(() => window.__commits());
    const steps = [];
    for (const w of widths) {
      const t = Date.now();
      await page.setViewportSize({ width: w, height: 768 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      steps.push(Date.now() - t);
    }
    const m1 = await metrics();
    const after = await page.evaluate((l) => ({ longs: window.__longs.slice(l).map((x) => +x.d.toFixed(0)), mode: document.getElementById('workbench')?.dataset.mode, open: !!document.getElementById('workbench')?.open }), longs0);
    const commits = await page.evaluate((c) => window.__commits() - c, commits0);
    await context.close();
    return { steps: summary(steps), cost: delta(m0, m1), commits, ...after, errors };
  });

  for (const [name, slow] of [['pestanas', 0], ['pestanas-git-lento', 1500]]) {
    await scenario(name, async () => {
      const { context, page, errors, metrics } = await session();
      await page.evaluate(async (slow) => {
        window.__qa1018.delay = { tracked: slow, untracked: slow };
        const useLivePreview = window.__qaLive;
        const useStore = window.__qaStore;
        const c = useStore.getState().conversations.find((x) => x.id === useStore.getState().activeConversationId);
        useLivePreview.setState((st) => ({ open: { ...st.open, [c.projectId]: true } }));
        document.getElementById('workbench-toggle').click();
      }, slow);
      await page.waitForTimeout(900);
      const order = ['Archivos', 'Cambios', 'Live Preview', 'Actividad'];
      const m0 = await metrics();
      const calls0 = await page.evaluate(() => window.__qa1018.calls.length);
      const samples = [];
      for (let round = 0; round < 6; round++) {
        for (const title of order) {
          samples.push(await page.evaluate(measureTab, { title, sel: TAB_READY[title], op: TAB_OPERATIONAL[title] }));
        }
      }
      const m1 = await metrics();
      const counter = await page.evaluate(() => ({ badge: document.querySelector('#workbench .panel-tab-badge')?.textContent ?? null }));
      const calls = await page.evaluate((c) => window.__qa1018.calls.slice(c).map((x) => x.c + (x.a?.untracked != null ? ':' + x.a.untracked : '')), calls0);
      await page.screenshot({ path: resolve(out, name + '.png') });
      await context.close();
      const by = Object.fromEntries(order.map((title) => {
        const rs = samples.filter((s) => s.title === title && !s.missing);
        const warm = rs.slice(1);
        return [title, { selected: summary(rs.map((r) => r.selected ?? 9999)), content: summary(rs.map((r) => r.content ?? 9999)), operational: summary(rs.map((r) => r.operational ?? 9999)),
          contentWarm: summary(warm.map((r) => r.content ?? 9999)), commits: median(rs.map((r) => r.commits)), longFrames: rs.flatMap((r) => r.long), callsPerSwitch: median(rs.map((r) => r.calls.length)) }];
      }));
      const count = (prefix) => calls.filter((c) => c.startsWith(prefix)).length;
      const gitAll = calls.filter((c) => c.startsWith('workspace_git_status')).length;
      return { by, all: { selected: summary(samples.map((s) => s.selected ?? 9999)), content: summary(samples.map((s) => s.content ?? 9999)) }, cost: delta(m0, m1),
        queries: { git: gitAll, gitTracked: count('workspace_git_status:false'), gitUntracked: count('workspace_git_status:true'), list: count('workspace_list'), total: calls.length }, counter, errors };
    });
  }

  await scenario('contador-git', async () => {
    const { context, page, errors } = await session();
    await page.evaluate(() => document.getElementById('workbench-toggle').click());
    await page.waitForTimeout(500);
    await page.evaluate(() => [...document.querySelectorAll('#workbench [role="tab"]')].find((t) => t.textContent.trim().startsWith('Cambios'))?.click());
    await page.waitForTimeout(1200);
    const read = await page.evaluate(() => ({
      badge: document.querySelector('#workbench .panel-tab-badge')?.textContent ?? null,
      notes: [...document.querySelectorAll('#workbench .workspace-note, #workbench .git-summary')].map((n) => n.textContent.trim()).filter(Boolean).slice(0, 8),
      groups: [...document.querySelectorAll('#workbench .workspace-group h4, #workbench .git-section-head')].map((n) => n.textContent.trim()),
      rows: document.querySelectorAll('#workbench .workspace-row').length,
    }));
    await page.screenshot({ path: resolve(out, 'contador-git.png') });
    await context.close();
    return { ...read, errors };
  });
} finally {
  await browser?.close();
  await new Promise((r) => server.httpServer.close(r));
  writeFileSync(resolve(out, 'results.json'), JSON.stringify(results, null, 1));
  console.log('Resultados: ' + resolve(out, 'results.json'));
}
