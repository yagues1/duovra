import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
const label = process.argv[2] ?? 'candidate';
const root = process.cwd();
const out = resolve(root, 'output/qa/phase6c', label);
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, 'fixture.html'), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/scripts/qa/phase6c-fixtures.tsx"></script>');
const server = await createServer({ root, envDir: false, server: { host: '127.0.0.1', port: 14739, strictPort: true, hmr: false, fs: { allow: [root, realpathSync(resolve(root, 'node_modules'))] } } });
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--disable-background-networking', '--disable-sync', '--no-first-run'] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await page.goto('http://127.0.0.1:14739/output/qa/phase6c/' + label + '/fixture.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
  page.setDefaultTimeout(7000);
  page.on('pageerror', (error) => console.error(error.message));
  await page.locator('.composer-input').waitFor({ timeout: 90000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await page.screenshot({path: resolve(out, 'dock-chat.png')});
  const update = (patch) => page.evaluate(async (patch) => {
    const {useStore} = await import('/scripts/qa/phase6c-fixtures.tsx');
    useStore.setState((s) => ({ panel: { ...s.panel, ...patch } }));
  }, patch);
  const measure = async (patch) => {
    const frames = page.evaluate(() => new Promise(resolve => {
      const result = [];
      const sample = t => {
        const rect = selector => {
          const e = document.querySelector(selector);
          if (!e || !e.getClientRects().length) return null;
          const {x,y,width,height} = e.getBoundingClientRect();
          return {x,y,width,height};
        };
        result.push({t, chat: rect('.chat-stage'), composer: rect('.composer'), capsule: rect('.title-capsule'), panel: rect('#workbench'), pet: rect('.mascot-actor')});
        if (result.length < 65) requestAnimationFrame(sample); else resolve(result);
      };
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
  if (label !== 'baseline') {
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
      await bottom.press('Enter');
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
    writeFileSync(resolve(out,'checks.json'), JSON.stringify({sha,results},null,2));
    for (const result of results) console.log((result.ok ? 'PASS' : 'FAIL') + ' ' + result.name + ' ' + JSON.stringify(result.detail ?? result.error ?? ''));
    if (results.some(result => !result.ok)) process.exitCode = 1;
  }
} finally {
  await browser?.close();
  await server.close();
}
