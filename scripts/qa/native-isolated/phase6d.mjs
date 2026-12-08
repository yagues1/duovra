import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { phase6dChecks } from '../phase6d-checks.mjs';
import { startWorkbenchCapture, stopWorkbenchCapture } from '../workbench-geometry.mjs';

const require = createRequire(import.meta.url);
const fixturePath = '/scripts/qa/native-isolated/phase6d.html';

// El puente recibe una funcion serializada. Se compone en Node para conservar el CSP de Tauri.
function evaluateInPage(...args) {
  return new Function('arg', args.join('\n'));
}

function nativePage(page, until, size) {
  const waitForFunction = (fn, arg) => until(() => page.evaluate(fn, arg), fn.toString().slice(0, 130), 8000);
  const locator = (selector, label) => {
    const find = 'const elements = [...document.querySelectorAll(arg.selector)].filter(el => !arg.label || el.textContent.trim() === arg.label || el.getAttribute("aria-label") === arg.label);';
    const read = fn => page.evaluate(evaluateInPage(find, 'return (' + fn.toString() + ')(elements);'), {selector, label});
    const present = async () => {
      const exists = await read(els => els.length > 0);
      assert(exists, selector);
    };
    const focus = async () => assert(await read(([el]) => { if (!el) return false; el.focus(); return document.activeElement === el; }), selector);
    const click = async () => assert(await read(([el]) => { if (!el) return false; el.click(); return true; }), selector);
    return {
      async waitFor({state = 'visible'} = {}) {
        return until(async () => state === 'detached' ? await read(els => !els.length)
          : await read(([el]) => !!el?.checkVisibility({visibilityProperty:true})), selector + ' ' + state, 8000);
      },
      focus, click,
      async press(key) { await focus(); await page.keyboard.press(key); },
      async check() { await present(); if (!await this.isChecked()) await click(); assert(await this.isChecked()); },
      isChecked: () => read(([el]) => !!el?.checked),
      isVisible: () => read(([el]) => !!el?.checkVisibility({visibilityProperty:true})),
      count: () => read(els => els.length),
      evaluate: fn => read(evaluateInPage('return (' + fn.toString() + ')(arg[0]);')),
      evaluateAll: read,
    };
  };
  return {
    ...page, locator, waitForFunction, setViewportSize: size, waitForTimeout: delay,
    getByRole(role, {name}) {
      if (role === 'checkbox') return locator('.chat-quota-notice input[type=checkbox]');
      assert.equal(role, 'button');
      return locator('#workbench button', name);
    },
    getByText: text => locator('.chat-quota-notice, .chat-quota-notice *', text),
    emulateMedia: ({reducedMotion}) => page.emulateReducedMotion(reducedMotion),
    clock: {
      async install({time}) {
        // Usa el mismo reloj de Playwright fijado por package-lock que el recorrido previo.
        const bundle = readFileSync(join(require.resolve('playwright-core/package.json'), '../lib/coreBundle.js'), 'utf8');
        const literal = bundle.match(/src\/generated\/clockSource\.ts"\(\) \{\r?\n    "use strict";\r?\n    source = (.+);/)?.[1];
        assert(literal, 'Playwright clock source');
        const source = runInNewContext(literal);
        await page.evaluate(evaluateInPage('const module = {};', source,
          'globalThis.__pwClock = module.exports.inject()(globalThis, "chromium");',
          'globalThis.__pwClock.controller.install(arg);'), +time);
      },
      fastForward: ms => page.evaluate(ms => window.__pwClock.controller.fastForward(ms), ms),
    },
  };
}

async function readingAndMascots({page, fixture, update, size, save, until}) {
  await size({width:1366,height:768});
  const anchor = '.chat-scroll .activity-head';
  const traces = {};
  for (const agent of ['codex', 'claude']) {
    await fixture((f, agent) => f.geometryHistory(agent), agent);
    await until(() => page.evaluate(selector => !!document.querySelectorAll(selector)[2], anchor), 'ancla de operaciones');
    await page.evaluate(selector => {
      const group = document.querySelectorAll(selector)[2];
      group.dispatchEvent(new WheelEvent('wheel', {bubbles:true}));
      group.scrollIntoView({block:'center', behavior:'instant'});
    }, anchor);
    await until(() => page.evaluate(selector => {
      const box = document.querySelector('.chat-scroll');
      const group = document.querySelectorAll(selector)[2];
      const y = group?.getBoundingClientRect().top;
      const view = box.getBoundingClientRect();
      return y > view.top && y < view.bottom && box.scrollHeight - box.clientHeight - box.scrollTop > 80;
    }, anchor), 'ancla visible fuera del seguimiento al final');
    await page.evaluate(selector => document.querySelectorAll(selector)[2].focus({preventScroll:true}), anchor);
    await page.keyboard.press('Enter');
    await fixture((f, agent) => {
      const state = f.useStore.getState();
      const c = 'qa-7';
      const last = state.messages[c].at(-1);
      const run = { runId: 'qa-stream', conversationId: c };
      f.useStore.setState({ runs: { [c]: { ...run, messageId:last.id, agent, model:'fixture', items:[], usage:null,
        approvals:[], ready:true, startedAt:Date.now() } } });
      state.handleRunEvent({...run,type:'item',item:{id:'qa-text',kind:'text',status:'running',text:'Respuesta en curso'}});
    }, agent);
    await delay(350);
    const sampleAnchor = () => page.evaluate(s => document.querySelectorAll(s)[2].getBoundingClientRect().top, anchor);
    const startY = await sampleAnchor();
    assert(await page.evaluate(y => {
      const bounds = document.querySelector('.chat-scroll').getBoundingClientRect();
      return y > bounds.top && y < bounds.bottom;
    }, startY), 'El ancla inicial debe seguir visible');
    await page.evaluate(startWorkbenchCapture, anchor);
    const offsets = [];
    let trace;
    try {
      for (const open of [true, false, true]) {
        await update({open, active:null});
        await fixture(f => f.useStore.getState().handleRunEvent({
          runId:'qa-stream', conversationId:'qa-7', type:'delta', itemId:'qa-text', kind:'text',
          delta:'\nRespuesta sintetica durante el cambio de Workbench. '.repeat(5),
        }));
        await delay(460);
        offsets.push(await sampleAnchor());
      }
    } finally { trace = await page.evaluate(stopWorkbenchCapture); }
    traces[agent] = {startY, offsets, trace};
    await update({open:false});
    await fixture(f => f.useStore.setState({runs:{}}));
    await delay(440);
  }
  save('reading-mascots', traces);
  for (const [agent, {startY, offsets, trace}] of Object.entries(traces)) {
    assert(offsets.every(y => Math.abs(y - startY) <= 2), JSON.stringify({agent, startY, offsets}));
    const key = agent === 'claude' ? 'aura' : 'flujo';
    const samples = trace.samples;
    const final = samples.at(-1);
    assert(samples.every(f => f.geometry[key] && f.geometry[key].y > f.geometry.chat.y), agent);
    assert(new Set(samples.map(f => f.geometry[key].x)).size > 2, key);
    assert(final.geometry.workbench?.width >= 341 && final.geometry[key].x < samples[0].geometry[key].x, key);
    assert(Math.abs(final.geometry[key].x - samples.at(-2).geometry[key].x) <= 1, key);
  }
}

function windowSizer(pid, here) {
  const proc = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-File',join(here,'window.ps1'),
    '-TargetPid',String(pid),'-Action','SizeStream'], {stdio:['pipe','pipe','pipe'],windowsHide:true});
  const reader = createInterface({input:proc.stdout});
  const records = reader[Symbol.asyncIterator]();
  let stderr = '';
  proc.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  proc.stdin.on('error', () => {});
  const stopped = new Promise(resolve => {
    proc.once('error', error => { stderr += String(error); reader.close(); resolve(false); });
    proc.once('close', code => resolve(code === 0));
  });
  const timed = (promise, ms, message) => Promise.race([
    promise, delay(ms, undefined, {ref:false}).then(() => { throw Error(message); }),
  ]);
  return {
    async resize(size) {
      proc.stdin.write(JSON.stringify(size) + '\n');
      const record = await timed(records.next(), 15000, 'Tiempo de espera del redimensionado nativo');
      if (record.done) throw Error('Redimensionado nativo cerrado: ' + stderr);
      return JSON.parse(record.value);
    },
    async close() {
      proc.stdin.end();
      const ok = await timed(stopped, 10000, 'Tiempo de espera del proceso de redimensionado');
      if (!ok) throw Error('Proceso de redimensionado: ' + stderr);
    },
  };
}

export async function phase6dNative({step,page,invoke,until,result,out,evidence,here,ensureRunning,geometryOnly}) {
  const save = (name, data) => writeFileSync(join(out, basename(evidence, '.json') + '-phase6d-' + name + '.json'), JSON.stringify(data,null,2));
  await step('Fase 6D - sondeo de Claude limitado a versiones verificadas', async () => {
    // 1.0.19: la sonda vuelve a estar activa solo para Claude Code 2.1.309/2.1.325; la CLI simulada del
    // arnés no lo es, así que degrada a `incompatible` sin abrir ninguna cuenta real.
    assert.equal((await invoke('claude_quota_refresh')).status, 'incompatible');
  });
  const sizer = windowSizer(result.pid, here);
  try {
    const size = async ({width,height}) => {
      const window = await sizer.resize({width,height});
      await until(() => page.evaluate(([w,h]) => innerWidth === w && innerHeight === h, [width,height]),
        'viewport ' + width + 'x' + height, 6000);
      return {windowDpi:window.windowDpi, monitorDpi:window.monitorDpi};
    };
    await page.evaluate(path => { location.href = path; }, fixturePath);
    await until(() => page.evaluate(() => !!window.phase6dFixture && !!document.querySelector('.composer-input')),
      'fixture empaquetada en WebView2', 25000);
    const fixture = (fn,arg) => page.evaluate(evaluateInPage('return (' + fn.toString() + ')(window.phase6dFixture, arg);'), arg);
    await fixture(f => { f.setLocale('es'); f.seedHistory(); });
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.emulateReducedMotion('no-preference');
    const update = patch => fixture((f,p) => f.useStore.setState(s => ({panel:{...s.panel,...p}})), patch);
    const dpi = await size({width:1366,height:768});
    const runtime = await page.evaluate(() => ({userAgent:navigator.userAgent,dpr:devicePixelRatio}));
    result.phase6d = {dpi,runtime,transport:'fixture',sample:'DOM geometry via CDP'};
    let readingError;
    try {
      if (!geometryOnly) await step('Fase 6D - ancla de lectura, Aura y Flujo', () => readingAndMascots({page,fixture,update,size,save,until}));
    } catch (error) {
      ensureRunning();
      readingError = error;
      save('reading-error', {error:String(error)});
    }
    const checks = await phase6dChecks({
      page:nativePage(page,until,size), fixture, update, baseline:false, startWorkbenchCapture, stopWorkbenchCapture,
      crossingWidths:[1190,1140,1200,1140], ensureRunning, geometryOnly,
      save: (name,data) => save(name.replace(/\.json$/, ''), {...result.phase6d,...data}),
    });
    for (const {name} of checks.checks) await step(name, () => {});
    assert.deepEqual(checks.failures, []);
    if (readingError) throw readingError;
  } finally {
    await sizer.close();
  }
}
