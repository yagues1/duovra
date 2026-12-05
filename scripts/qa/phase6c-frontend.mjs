import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
const label = process.argv[2] ?? 'candidate';
const root = process.cwd();
const out = resolve(root, 'output/qa/phase6c', label);
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, 'fixture.html'), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/scripts/qa/phase6c-fixtures.tsx"></script>');
const base = label.startsWith('baseline') ? '9bcc751c9f1058df5a77f5f0c3c8650ebff6d101' : null;
const changed = new Set(base ? execFileSync('git', ['diff', '--name-only', base, '--', 'src'], {encoding: 'utf8'}).trim().split(/\r?\n/) : []);
const plugins = base ? [{
  name: 'phase6c-baseline',
  enforce: 'pre',
  load(id) {
    const file = relative(root, id.split('?')[0]).replaceAll('\\', '/');
    if (changed.has(file)) return execFileSync('git', ['show', base + ':' + file], {encoding: 'utf8'});
  },
}] : [];
const server = await createServer({ root, plugins, cacheDir: resolve(root, 'output/qa/phase6c/vite-cache'), envDir: false, server: { host: '127.0.0.1', port: 14739, strictPort: true, hmr: false, fs: { allow: [root, realpathSync(resolve(root, 'node_modules'))] } } });
const sha = base ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--disable-background-networking', '--disable-sync', '--no-first-run'] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await page.goto('http://127.0.0.1:14739/output/qa/phase6c/' + label + '/fixture.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
  page.setDefaultTimeout(7000);
  page.on('pageerror', (error) => console.error(error.message));
  await page.locator('.composer-input').waitFor({ timeout: 90000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
    (await import('/scripts/qa/phase6c-fixtures.tsx')).seedHistory();
  });
  await page.locator('.chat-scroll .activity-head').first().waitFor();
  await page.waitForTimeout(900);
  await page.screenshot({path: resolve(out, 'dock-chat.png')});
  const update = (patch) => page.evaluate(async (patch) => {
    const {useStore} = await import('/scripts/qa/phase6c-fixtures.tsx');
    useStore.setState((s) => ({ panel: { ...s.panel, ...patch } }));
  }, patch);
  const measure = async (patch) => {
    const frames = page.evaluate(() => new Promise(resolve => {
      const result = [];
      const sample = t => setTimeout(() => {
        const rect = selector => {
          const e = document.querySelector(selector);
          if (!e || !e.getClientRects().length) return null;
          const {x,y,width,height} = e.getBoundingClientRect();
          return {x,y,width,height};
        };
        result.push({t, chat: rect('.chat-stage'), composer: rect('.composer'), capsule: rect('.title-capsule'), panel: rect('#workbench'), pet: rect('.mascot-actor')});
        if (result.length < 65) requestAnimationFrame(sample); else resolve(result);
      }, 0);
      requestAnimationFrame(sample);
    }));
    await page.waitForTimeout(70);
    await update(patch);
    return frames;
  };
  await update({open:true,active:null});
  await page.locator('#workbench').waitFor();
  await page.waitForTimeout(400);
  const close = await measure({open:false});
  const open = await measure({open:true});
  await page.screenshot({path: resolve(out, 'workbench.png')});
  const preview = await measure({active:'preview'});
  const activity = await measure({active:null});
  await page.setViewportSize({width:760,height:520});
  await page.screenshot({path: resolve(out, 'minimum.png')});
  await page.emulateMedia({reducedMotion:'reduce'});
  const reduced = await measure({open:false});
  const sections = { close, open, preview, activity, reduced };
  writeFileSync(resolve(out, 'frames.json'), JSON.stringify({sha, browser: await browser.version(), dpr: await page.evaluate(() => devicePixelRatio), ...sections}, null, 2));
  if (!base) {
    const results = [];
    const check = async (name, action) => {
      try { results.push({ name, ok: true, detail: await action() }); }
      catch (error) { results.push({ name, ok: false, error: String(error) }); }
    };
    await check('13 · apertura, cierre y cambio de modalidad', () => {
      for (const [mode, frames] of Object.entries(sections)) {
        const sizes = new Set(frames.map(f => f.chat.width));
        if (mode === 'reduced') assert(sizes.size <= 2);
        else assert(sizes.size > 2, mode + ' quedó sin cuadros intermedios');
      }
      assert.equal(open.at(-1).panel.width, 342);
      assert.equal(preview.at(-1).panel.width, 860);
      assert.equal(activity.at(-1).panel.width, 342);
    });
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.setViewportSize({width:1366,height:768});
    await check('01/02/07/16 · Dock, prioridad fijada y vista compacta', async () => {
      assert.equal(await page.locator('.dock [data-activity-center]').count(), 0);
      assert.equal(await page.locator('.sidebar .tree-conv:not(.tree-conv-empty)').count(), 5);
      assert.match(await page.locator('.sidebar .tree-conv:not(.tree-conv-empty)').first().innerText(), /QA 1/);
      await page.getByRole('button', {name:'Mostrar más'}).click();
      assert.equal(await page.locator('.sidebar .tree-conv:not(.tree-conv-empty)').count(), 8);
      await page.getByRole('button', {name:'Mostrar menos'}).press('Enter');
      const tones = await page.locator('.dock, .sidebar').evaluateAll(elements => elements.map(e => getComputedStyle(e).backgroundColor));
      assert.equal(tones[0], tones[1]);
      return tones;
    });
    await check('13 · foco de sidebar y borrador al cruzar el breakpoint', async () => {
      const field = page.locator('.composer-input');
      await page.locator('.sidebar .tree-conv').first().focus();
      await page.setViewportSize({width:830,height:680});
      await page.waitForFunction(() => document.activeElement?.id === 'conversation-nav-toggle');
      await page.setViewportSize({width:1366,height:768});
      await update({open:true,active:null});
      await page.waitForFunction(() => !!document.querySelector('#workbench[open]:not(:modal)'));
      await field.fill('Selección de QA');
      await field.evaluate(e => { e.focus(); e.setSelectionRange(1, 5, 'backward'); });
      await page.setViewportSize({width:760,height:520});
      await page.waitForFunction(() => !!document.querySelector('#workbench:modal'));
      await page.setViewportSize({width:1366,height:768});
      await page.waitForFunction(() => {
        const e = document.querySelector('.composer-input');
        return e === document.activeElement && e.selectionStart === 1 && e.selectionEnd === 5 && e.selectionDirection === 'backward';
      });
      await update({open:false});
    });
    await check('13 · Ajustes conserva el foco, Escape y Workbench superpuesto', async () => {
      await page.setViewportSize({width:1366,height:768});
      await update({open:true,active:null});
      await page.waitForFunction(() => !!document.querySelector('#workbench[open]:not(:modal)'));
      await page.getByRole('button', {name:'Ajustes',exact:true}).click();
      await page.locator('.settings-dialog:modal').waitFor();
      await page.setViewportSize({width:760,height:520});
      assert(await page.evaluate(() => document.activeElement?.closest('.settings-dialog') && !document.querySelector('#workbench:modal')));
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.settings-dialog:modal'));
      await page.waitForFunction(() => !!document.querySelector('#workbench:modal'));
      const stageWidth = await page.locator('.chat-stage').evaluate(e => e.clientWidth);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('#workbench:modal'));
      assert.equal(await page.locator('.chat-stage').evaluate(e => e.clientWidth), stageWidth);
      await page.setViewportSize({width:1366,height:768});
      return { overlayChatWidth: stageWidth };
    });
    await check('14 · ancla de operaciones y seguimiento al final', async () => {
      const scroller = page.locator('.chat-scroll');
      const group = scroller.locator('.activity-head').nth(2);
      await group.evaluate(e => e.scrollIntoView({block:'center'}));
      const y = await group.evaluate(e => e.getBoundingClientRect().top);
      await group.press('Enter');
      const command = group.locator('..').locator('.step-row').first();
      await command.press('Enter');
      await page.waitForTimeout(360);
      const openY = await group.evaluate(e => e.getBoundingClientRect().top);
      await command.press('Enter');
      await page.waitForTimeout(360);
      await group.press('Enter');
      const closedY = await group.evaluate(e => e.getBoundingClientRect().top);
      assert(Math.abs(openY - y) <= 2 && Math.abs(closedY - y) <= 2, JSON.stringify({y,openY,closedY}));
      await scroller.evaluate(e => { e.scrollTop = e.scrollHeight; });
      const bottom = scroller.locator('.activity-head').last();
      await bottom.evaluate(e => e.click());
      await page.waitForTimeout(300);
      const gap = await scroller.evaluate(e => e.scrollHeight - e.scrollTop - e.clientHeight);
      assert(gap <= 2, String(gap));
      return {y, openY, closedY, gap};
    });
    await check('15 · mascota colocada respecto al compositor', () => {
      for (const frames of [open, close, activity, preview]) {
        assert(frames.every(f => f.pet && f.pet.y > f.chat.y));
        assert(new Set(frames.map(f => f.pet.x)).size > 2);
      }
    });
    const fixture = (fn, arg) => page.evaluate(async ({source,arg}) => {
      const fixture = await import('/scripts/qa/phase6c-fixtures.tsx');
      return new Function('fixture','arg', `return (${source})(fixture,arg)`)(fixture,arg);
    }, {source: fn.toString(),arg});
    await check('03/04/12 · lectura con teclado, pie y geometría del refresco', async () => {
      await page.locator('.halo-orb[data-agent=codex]').click();
      const panel = page.locator('.halo-panel-body[data-agent=codex]');
      const rows = panel.getByRole('meter');
      assert.equal(await rows.count(), 2);
      await rows.first().hover();
      await page.getByRole('tooltip', { name:'Ventana de 5 h · 38 % restante', exact:true }).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.halo-orb[data-agent=codex]').click();
      await panel.locator('.halo-refresh').focus();
      await page.keyboard.press('Tab');
      await page.getByRole('tooltip', { name:'Ventana de 5 h · 38 % restante', exact:true }).waitFor();
      assert.equal(await panel.locator('.halo-meta').count(), 0);
      await fixture(f => f.refreshGate(true));
      const refresh = panel.locator('.halo-refresh');
      const control = await refresh.boundingBox();
      try {
        await refresh.click();
        await refresh.evaluate(e => e.click());
        await page.waitForTimeout(120);
        const first = await refresh.locator('svg').evaluate(e => getComputedStyle(e).transform);
        await page.waitForTimeout(120);
        const second = await refresh.locator('svg').evaluate(e => getComputedStyle(e).transform);
        assert.notEqual(first, second);
        assert.deepEqual(await refresh.boundingBox(), control);
      } finally { await fixture(f => f.refreshGate(false)); }
      await page.keyboard.press('Escape');
    });
    await check('05/06 · continuación por señal explícita, duplicados y cancelación', async () => {
      const optIn = page.getByRole('checkbox', {name:/Enviar «Continúa»/});
      const sent = () => fixture(f => f.submitted);
      const quota = (kind, identity) => fixture((f, [status, identity]) => f.setQuota(status, identity), [kind,identity]);
      async function arm(id) {
        await fixture((f, id) => f.armScenario(id), id);
        await optIn.waitFor();
        assert.equal(await optIn.isChecked(), false);
        await optIn.check();
      }
      await arm('confirm');
      await quota('unknown');
      await page.waitForTimeout(150);
      assert.equal((await sent()).length, 0);
      await quota('weekly');
      await page.waitForTimeout(150);
      assert.equal((await sent()).length, 0);
      await quota('recovered');
      await page.waitForFunction(async () => (await import('/scripts/qa/phase6c-fixtures.tsx')).submitted.length === 1);
      await quota('recovered');
      assert.equal((await sent()).length, 1);
      assert.deepEqual((await sent())[0].continuation.slice(0,1), ['confirm']);
      assert.equal((await sent())[0].request.text, 'Continúa');
      assert.deepEqual((await sent())[0].request.attachments, []);
      await arm('cancel');
      await optIn.uncheck();
      await quota('recovered');
      assert.equal((await sent()).length, 0);
      await arm('account');
      await quota('recovered', 'other');
      await optIn.waitFor({state:'hidden'});
      assert.equal((await sent()).length, 0);
      await arm('navigate');
      await fixture(f => f.useStore.setState({activeConversationId:'qa-6'}));
      await optIn.waitFor({state:'hidden'});
      await quota('recovered');
      assert.equal((await sent()).length, 0);
      await fixture(f => f.armScenario('no-session'));
      await page.getByText('Continuación automática no disponible para este turno.').waitFor();
      assert.equal(await optIn.count(), 0);
      await quota('recovered');
      assert.equal((await sent()).length, 0);
      await arm('obsolete');
      await fixture(f => f.useStore.setState(s => ({prefs:{...s.prefs, 'qa-7': {...s.prefs['qa-7'], effort: null}}})));
      await page.waitForFunction(() => !document.querySelector('.chat-quota-notice input')?.checked);
      await quota('recovered');
      assert.equal((await sent()).length, 0);
      return {confirmed:1, duplicate:0, noSignal:0, weekly:0, cancelled:0, otherAccount:0, otherConversation:0, noSession:0, obsolete:0};
    });
    writeFileSync(resolve(out,'checks.json'), JSON.stringify({sha,results},null,2));
    for (const result of results) console.log((result.ok ? 'PASS' : 'FAIL') + ' ' + result.name + ' ' + JSON.stringify(result.detail ?? result.error ?? ''));
    if (results.some(result => !result.ok)) process.exitCode = 1;
  }
} finally {
  await browser?.close();
  await server.close();
}
