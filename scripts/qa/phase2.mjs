// Fixtures locales, sin proveedores. Chromium no acredita WebView2 nativo.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { resolve, relative, dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd(), out = resolve(root, 'output/qa/phase2');
mkdirSync(out, { recursive: true });
// Los snapshots se tomaron ANTES de editar el código de Fase 2; no se modifican al repetir QA.
for (const [name, dir] of [['DiffParts', 'panel'], ['Messages', 'chat']]) {
  const source = readFileSync(join(out, 'before-' + name + '.tsx'), 'utf8');
  writeFileSync(join(out, 'baseline-' + name + '.tsx'), source.replace(/from '(\.\.?\/[^']+)'/g,
    (_m, path) => "from '/" + relative(root, resolve(root, 'src/components', dir, path)).replaceAll('\\', '/') + "'"));
}
// WorkspaceViews no tenía cambios locales al comenzar Fase 2; HEAD es su snapshot exacto.
const beforeWorkspace = execFileSync('git', ['show', 'HEAD:src/components/panel/WorkspaceViews.tsx'], { cwd: root, encoding: 'utf8', windowsHide: true });
writeFileSync(join(out, 'baseline-WorkspaceViews.tsx'), beforeWorkspace.replace(/from '(\.\.?\/[^']+)'/g,
  (_m, path) => "from '/" + relative(root, resolve(root, 'src/components/panel', path)).replaceAll('\\', '/') + "'"));
// Los dos hooks exactos se miden en el mismo contenedor, sin editar el código de producción.
for (const mode of ['before', 'after']) {
  const source = mode === 'before' ? execFileSync('git', ['show', 'HEAD:src/components/panel/RightPanel.tsx'], { cwd: root, encoding: 'utf8', windowsHide: true }) : readFileSync(join(root, 'src/components/panel/RightPanel.tsx'), 'utf8');
  const hook = source.slice(source.indexOf('function useGitStatus('), source.indexOf('function WorkspacePane('));
  writeFileSync(join(out, 'probe-' + mode + '.tsx'), `import {useEffect,useMemo,useRef,useState} from 'react';\nimport {useStore} from '/src/state/store';\nimport {api} from '/src/lib/ipc';\nimport {spaceOf} from '/src/lib/worktrees';\nimport {useWorkspaceQuery} from '${mode === 'before' ? './baseline-WorkspaceViews' : '/src/components/panel/WorkspaceViews'}';\nexport ${hook}`);
}
writeFileSync(join(out, 'fixture.tsx'), `
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {useEffect,useState} from 'react';
import {DiffRows,InlineChanges} from '/src/components/panel/DiffParts';
import {DiffRows as BeforeRows} from './baseline-DiffParts';
import {ChangesSummary} from '/src/components/chat/Messages';
import {ChangesSummary as BeforeSummary} from './baseline-Messages';
import {WorkspaceGit} from '/src/components/panel/WorkspaceViews';
import {WorkspaceGit as BeforeGit} from './baseline-WorkspaceViews';
import {useGitStatus as useBeforeStatus} from './probe-before';
import {useGitStatus as useAfterStatus} from './probe-after';
import {TurnActivity} from '/src/components/chat/TurnActivity';
import {Markdown} from '/src/components/chat/Markdown';
import {parseUnified} from '/src/lib/diff';
let host,root;
function BaselineGit(){const [data,setData]=useState();useEffect(()=>{const timer=setTimeout(()=>setData({repository:true,branch:'fixture',initial:false,limited:false,entries:Array.from({length:1000},(_,i)=>({path:(i<4?'tracked':'new')+(i<4?i:i-4),index:'.',worktree:i<4?'M':'?'}))}),4000);return()=>clearTimeout(timer);},[]);return <BeforeGit projectId="fixture" result={{data,pending:!data}} refresh={()=>{}}/>;}
function BeforeProbe(){const git=useBeforeStatus('probe-before',true);return <BeforeGit projectId="probe-before" result={git.result} refresh={git.refresh}/>;}
function AfterProbe(){const git=useAfterStatus('probe-after',true);return <WorkspaceGit projectId="probe-after" result={git.result} refresh={git.refresh}/>;}
export function clear(){root?.unmount();host?.remove();root=host=undefined;}
export function mount(kind,props){
 if(!host){host=document.createElement('section');host.id='phase2';host.style.cssText='position:fixed;inset:30px auto auto 30px;width:700px;max-height:680px;overflow:auto;z-index:9999;background:#10182b;padding:12px;border:1px solid #53627d';document.body.appendChild(host);root=createRoot(host);}
 const started=performance.now();
 flushSync(()=>root.render(kind==='probeBefore'?<BeforeProbe/>:kind==='probeAfter'?<AfterProbe/>:kind==='rows'?<DiffRows lines={parseUnified(props.diff)}/>:kind==='beforeRows'?<BeforeRows lines={parseUnified(props.diff)}/>:kind==='summary'?<ChangesSummary key={props.turn??'turn'} items={props.items}/>:kind==='beforeSummary'?<BeforeSummary items={props.items}/>:kind==='inline'?<InlineChanges changes={props.changes}/>:kind==='git'?<WorkspaceGit projectId="fixture" result={props.result} refresh={()=>{}}/>:kind==='baselineGit'?<BaselineGit/>:kind==='activity'?<TurnActivity items={props.items} messageId="fixture" run={props.run} turnLive={!!props.run}/>:<Markdown text={props.text}/>));
 const layout=host.getBoundingClientRect();return {ms:performance.now()-started,height:layout.height,contentHeight:host.querySelector('.changes')?.getBoundingClientRect().height,rows:host.querySelectorAll('.diff-line').length};
}
`);

const server = await createServer({ root, envDir: false, cacheDir: resolve(out, 'vite-cache'), server: { host: '127.0.0.1', port: 14738, strictPort: true, hmr: false, open: false, fs: { allow: [root, realpathSync(resolve(root, 'node_modules'))] } } });
const results = [], measurements = {};
const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
let browser;
const check = async (name, fn) => { if (only && !only.split(',').some((part) => name.toLowerCase().includes(part.toLowerCase()))) return; const data = await fn(); results.push({ name, data }); console.log('PASS ' + name); };
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--disable-background-networking', '--disable-sync', '--disable-component-update', '--no-first-run'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const external = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === 'http://127.0.0.1:14738' || ['data:', 'blob:', 'about:'].includes(url.protocol)) return route.continue();
    external.push(url.href); return route.abort();
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:14738/?mock&lang=es'); await page.locator('.composer-input').waitFor();
  page.setDefaultTimeout(10000);
  assert((await page.title()).includes('Duovra'));
  const state = (fn, arg) => page.evaluate(async ({ source, arg }) => {
    const { useStore } = await import('/src/state/store.ts'); const { api } = await import('/src/lib/ipc.ts');
    return new Function('s', 'api', 'arg', `return (${source})(s,api,arg)`)(useStore, api, arg);
  }, { source: fn.toString(), arg });
  const mount = (kind, props) => page.evaluate(async ({ kind, props }) => (await import('/output/qa/phase2/fixture.tsx')).mount(kind, props), { kind, props });
  const clear = () => page.evaluate(async () => (await import('/output/qa/phase2/fixture.tsx')).clear());
  const patch = (n) => `@@ -0,0 +1,${n} @@\n` + Array.from({ length: n }, (_, i) => '+line-' + i).join('\n') + '\n';
  const items = (n) => [{ id: 'files', kind: 'file_change', status: 'completed', changes: Array.from({ length: n }, (_, i) => ({ path: `src/file${i}.ts`, kind: 'update', diff: patch(1) })) }];

  await check('Benchmark Git: hooks exactos, mismo contenedor y consulta lenta', async () => {
    await state((s, api) => { api.gitStatus = async (project, untracked) => {
      await new Promise((r) => setTimeout(r, project === 'probe-before' ? 4000 : untracked ? 1000 : 3000));
      const entries = project === 'probe-before' ? [...Array.from({ length: 4 }, (_, i) => ({ path: 'tracked' + i, index: '.', worktree: 'M' })), ...Array.from({ length: 996 }, (_, i) => ({ path: 'new' + i, index: '.', worktree: '?' }))] : Array.from({ length: untracked ? 996 : 4 }, (_, i) => ({ path: (untracked ? 'new' : 'tracked') + i, index: '.', worktree: untracked ? '?' : 'M' }));
      return { repository: true, branch: project, initial: false, limited: false, entries };
    }; });
    for (const kind of ['probeBefore', 'probeAfter']) {
      await clear(); const started = await page.evaluate(() => performance.now()); const tab = await mount(kind, {});
      await page.locator('#phase2').getByText('tracked0', { exact: true }).waitFor();
      const trackedMs = await page.evaluate((start) => performance.now() - start, started);
      await page.locator('#phase2').getByText('new0', { exact: true }).waitFor();
      measurements[kind] = { tabMs: tab.ms, trackedMs, newMs: await page.evaluate((start) => performance.now() - start, started), rows: await page.locator('#phase2 .workspace-row').count() };
    }
    await clear();
  });

  await check('C03: 10 y 8000 líneas, mismo viewport y fixtures antes/después', async () => {
    await mount('rows', { diff: patch(10) }); await mount('beforeRows', { diff: patch(10) }); await clear(); // calentamiento
    for (const n of [10, 8000]) {
      const before = [], after = [];
      for (let i = 0; i < 5; i++) {
        await clear(); before.push(await mount('beforeRows', { diff: patch(n) }));
        if (n === 8000 && i === 4) measurements.beforeScrollFrameMs = await page.locator('#phase2').evaluate(async (el) => {
          const delays=[];for(let i=0;i<12;i++){const start=performance.now();el.scrollTop=i*12000;await new Promise(r=>requestAnimationFrame(r));delays.push(performance.now()-start);}return delays;
        });
        await clear(); after.push(await mount('rows', { diff: patch(n) }));
      }
      measurements['diff' + n] = { before, after };
      assert(after.every((x) => x.rows <= 50));
      if (n === 8000) {
        const scroll = page.locator('#phase2 .windowed-list');
        const timing = await scroll.evaluate(async (el) => {
          const delays = [];
          for (let i = 0; i < 12; i++) { const start = performance.now(); el.scrollTop = i * 12000; await new Promise((r) => requestAnimationFrame(r)); delays.push(performance.now() - start); }
          return delays;
        });
        measurements.scrollFrameMs = timing;
        await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight; }); await page.locator('#phase2 [data-diff-row="8000"]').waitFor();
        assert(await page.locator('#phase2 .diff-line').count() <= 50);
        await page.getByRole('button', { name: 'Seleccionar texto completo', exact: true }).click();
        const raw = page.getByRole('textbox', { name: 'Texto completo del diff' });
        assert((await raw.inputValue()).includes('line-7999'));
        await raw.focus(); await page.keyboard.press('Control+A'); await page.keyboard.press('Control+C');
        assert((await page.evaluate(() => navigator.clipboard.readText())).includes('line-7999'));
        await page.screenshot({ path: join(out, 'c03-texto-completo.png') });
      }
    }
  });
  await check('C06: expansión, actualización, otro turno y altura de 26 archivos', async () => {
    for (const n of [1, 5, 6, 26, 2000]) {
      await clear(); await mount('summary', { items: items(n) });
      assert.equal(await page.locator('#phase2 .file-line').count(), Math.min(n, 5));
      assert((await page.locator('#phase2 .changes-head').innerText()).includes('+' + n));
      if (n > 5) {
        await page.getByRole('button', { name: `Mostrar los ${n - 5} archivos restantes`, exact: true }).click();
        await page.getByRole('button', { name: 'Mostrar menos', exact: true }).waitFor();
        assert.equal(await page.locator('#phase2 .file-line').count(), Math.min(n, 27));
        await mount('summary', { items: items(n + 1) });
        assert.equal(await page.getByRole('button', { name: 'Mostrar menos', exact: true }).count(), 1);
        await page.getByRole('button', { name: 'Mostrar menos', exact: true }).click(); assert.equal(await page.locator('#phase2 .file-line').count(), 5);
        await mount('summary', { items: items(6), turn: 'other' });
        assert.equal(await page.locator('#phase2 .file-line').count(), 5);
      }
    }
    await clear(); const before = await mount('beforeSummary', { items: items(26) });
    await clear(); const after = await mount('summary', { items: items(26) });
    measurements.summary26 = { before, after };
    assert(before.contentHeight > after.contentHeight);
    await page.screenshot({ path: join(out, 'c06-resumen-compacto.png') });
    await page.locator('#phase2').getByRole('button', { name: 'Ver diff completo', exact: true }).click();
    assert.equal(await state((s) => s.getState().panel.tabs.at(-1).kind), 'diff'); await state((s) => s.getState().closePanel());
  });
  await check('C05: correctos, fallidos, mixtos, fallo contraído, ejecución y recuperación', async () => {
    for (const statuses of [['completed'], ['failed'], ['completed', 'failed', 'running']]) {
      const ops = statuses.map((status, i) => ({ id: 'op' + i, kind: 'command', command: 'command-' + i, status, exitCode: status === 'failed' ? 1 : 0, output: 'output-' + i }));
      const run = statuses.includes('running') ? { runId: 'live', conversationId: 'fixture', messageId: 'fixture', agent: 'codex', model: 'fixture', items: ops, approvals: [], startedAt: Date.now() } : undefined;
      await clear(); await mount('activity', { items: ops, run });
      assert.equal(await page.locator('#phase2 .step').count(), 0);
      await page.locator('#phase2 .activity-head').click(); assert.equal(await page.locator('#phase2 .step').count(), ops.length);
      assert.deepEqual(await page.locator('#phase2 .step-title').allTextContents(), ops.map((op) => op.command));
      await page.locator('#phase2 .activity-head').click();
      const next = [...ops, { id: 'late', kind: 'command', command: 'late-failure', status: 'failed', exitCode: 2 }];
      await mount('activity', { items: next, run: run ? { ...run, items: next } : undefined });
      assert.equal(await page.locator('#phase2 .step').count(), 0);
    }
    await page.screenshot({ path: join(out, 'c05-plegado.png') });
  });
  await check('C02: Codex complementario y Claude con ediciones separadas en chat/Workbench', async () => {
    const full = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n';
    const codex = [{ id: 'file', kind: 'file_change', status: 'completed', changes: [{ path: 'src/a.ts', kind: 'update' }] }, { id: 'diff', kind: 'diff', status: 'completed', diff: full }];
    await clear(); await mount('summary', { items: codex });
    assert((await page.locator('#phase2 .file-line').innerText()).includes('+1'));
    const resolved = await page.evaluate(async (ops) => (await import('/src/lib/changes.ts')).resolveTurnChanges(ops).changes, codex);
    await clear(); await mount('inline', { changes: resolved });
    assert.equal(await page.locator('#phase2 .diff-line').count(), 0);
    await page.locator('#phase2 .wb-change').click(); await page.locator('#phase2 .diff-line[data-type="add"]').filter({ hasText: 'new' }).waitFor();
    const claude = [{ id: 'c', kind: 'file_change', status: 'completed', changes: [{ path: 'a', kind: 'update', oldText: 'a', newText: 'b' }, { path: 'a', kind: 'update', oldText: 'b', newText: 'c' }] }];
    const edits = await page.evaluate(async (ops) => (await import('/src/lib/changes.ts')).resolveTurnChanges(ops).changes, claude);
    await clear(); await mount('inline', { changes: edits }); await page.locator('#phase2 .wb-change').click();
    assert((await page.locator('#phase2 .wb-diff-body').innerText()).includes('# 2'));
    await page.screenshot({ path: join(out, 'c02-ediciones-separadas.png') });
  });

  await clear();
  await check('C01/C03: Git lento, prioridad de seguidos y 996 nuevos independientes', async () => {
    const beforeStarted = await page.evaluate(() => performance.now());
    await mount('baselineGit', {}); await page.locator('#phase2').getByText('Consultando Git…', { exact: true }).waitFor();
    const tabMs = await page.evaluate((start) => performance.now() - start, beforeStarted);
    await page.locator('#phase2').getByText('tracked0', { exact: true }).waitFor();
    measurements.beforeGitSlow = { tabMs, trackedMs: await page.evaluate((start) => performance.now() - start, beforeStarted), rows: await page.locator('#phase2 .workspace-row').count(), delay: '3000 ms tracked + 1000 ms untracked in one query (fixture)' };
    await clear();
    await state((s, api) => {
      window.phase2Calls = [];
      api.gitStatus = async (project, untracked) => {
        window.phase2Calls.push({ project, untracked, at: performance.now() });
        await new Promise((r) => setTimeout(r, untracked ? 1000 : 3000));
        return { repository: true, branch: 'fixture', initial: false, limited: false, entries: Array.from({ length: untracked ? 996 : 4 }, (_, i) => ({ path: (untracked ? 'new' : 'tracked') + i, index: '.', worktree: untracked ? '?' : 'M' })) };
      };
      window.phase2Opened = performance.now(); s.getState().openPanel('git');
    });
    await page.getByText('Consultando Git…', { exact: true }).waitFor();
    measurements.gitSlowTabMs = await page.evaluate(() => performance.now() - window.phase2Opened);
    await page.getByText('Consultando archivos nuevos…', { exact: false }).waitFor();
    measurements.gitTrackedMs = await page.evaluate(() => performance.now() - window.phase2Opened);
    assert(await page.getByText('tracked0', { exact: true }).isVisible());
    await page.getByText('1000 rutas afectadas', { exact: true }).waitFor();
    measurements.gitNewMs = await page.evaluate(() => performance.now() - window.phase2Opened);
    measurements.gitRows = await page.locator('.workspace-group .workspace-row').count();
    assert(measurements.gitRows < 60);
    await page.screenshot({ path: join(out, 'c01-git-categorias.png') });
    await state((s) => s.getState().closePanel());
  });
  await check('C02/C03: Git preparado/commit, selección rápida y respuesta tardía de otro proyecto', async () => {
    await state((s, api) => {
      api.gitStatus = async () => ({ repository: true, branch: 'fixture', initial: false, limited: false, entries: [{ path: 'a', index: 'M', worktree: '.' }, { path: 'slow', index: '.', worktree: 'M' }, { path: 'fast', index: '.', worktree: 'M' }] });
      api.gitDiff = async (project, path) => { await new Promise((r) => setTimeout(r, path === 'slow' ? 500 : 10)); return { diff: '@@ -0,0 +1 @@\n+' + project + '-' + path + '\n', limited: false }; };
      s.getState().openTab({ id: 'git-a', kind: 'gitDiff', title: 'a', payload: { projectId: 'old', path: 'a', scope: 'unstaged' } });
    });
    await page.getByText(/El archivo ya no presenta cambios en este ámbito/).waitFor();
    const open = (project, path, scope = 'unstaged') => state((s, api, args) => s.getState().openTab({ id: 'selection', kind: 'gitDiff', title: args.path, payload: { ...args } }), { projectId: project, path, scope });
    await open('old', 'slow'); await page.waitForTimeout(70); await open('new', 'fast');
    await page.locator('.diff-line[data-type="add"]').filter({ hasText: 'new-fast' }).waitFor(); await page.waitForTimeout(650);
    assert.equal(await page.locator('.diff-line').filter({ hasText: 'old-slow' }).count(), 0);
    await state((s, api) => { api.gitStatus = async () => ({ repository: true, branch: 'fixture', initial: false, limited: false, entries: [] }); });
    await page.getByRole('button', { name: 'Recargar diff Git', exact: true }).click();
    await page.getByText(/El archivo ya no presenta cambios en este ámbito/).waitFor();
    await state((s) => s.getState().closePanel());
    const projects = await state((s, api) => {
      const current = s.getState(); window.phase2Context = { activeProjectId: current.activeProjectId, activeWorktreeId: current.activeWorktreeId, activeConversationId: current.activeConversationId, panel: { ...current.panel, open: false } };
      const ids = current.projects.slice(0, 2).map((p) => p.id); window.phase2SlowProject = ids[0];
      api.gitStatus = async (project, untracked) => {
        await new Promise((r) => setTimeout(r, project === window.phase2SlowProject ? 400 : 10));
        return { repository: true, branch: project, initial: false, limited: false, entries: untracked ? [] : [{ path: 'from-' + project, index: '.', worktree: 'M' }] };
      };
      s.setState({ activeProjectId: ids[0], activeWorktreeId: null, activeConversationId: null, panel: { open: true, active: 'git', tabs: [] } }); return ids;
    });
    await page.waitForTimeout(70);
    await state((s, api, project) => s.setState({ activeProjectId: project }), projects[1]);
    await page.getByText('from-' + projects[1], { exact: true }).waitFor(); await page.waitForTimeout(500);
    assert.equal(await page.getByText('from-' + projects[0], { exact: true }).count(), 0);
    await state((s) => s.setState(window.phase2Context));
  });
  await check('C04: enlaces Claude/Codex, Markdown/original, copia, tipos y pestañas reutilizadas', async () => {
    await state((s, api) => {
      api.workspaceRead = async (project, path) => {
        if (path.includes('outside') || path.includes('missing')) throw Error('Archivo no accesible dentro del proyecto autorizado');
        const content = /\.md$/i.test(path) ? '# Documento local\n\nTexto **legible** y copiable.\n\n![Externa](https://external.invalid/pixel.png)' : /\.json$/i.test(path) ? '{"ok":true}' : 'const fixture = true;';
        return { path: 'C:/fixture/' + path, relative: path, revision: '1', size: content.length, truncated: false, binary: /\.png$/.test(path), content, image: /\.png$/.test(path) ? 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==' : null };
      };
    });
    for (const agent of ['claude', 'codex']) {
      await mount('markdown', { text: `[${agent} documento](docs/mi%20archivo.md)` });
      await page.getByRole('button', { name: `${agent} documento`, exact: true }).click(); await clear();
      await page.getByRole('heading', { name: 'Documento local', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Copiar contenido', exact: true }).click();
      assert((await page.evaluate(() => navigator.clipboard.readText())).includes('# Documento local'));
      await page.getByRole('button', { name: 'Ver original', exact: true }).click(); await page.locator('.code-view').waitFor();
      await page.getByRole('button', { name: 'Vista renderizada', exact: true }).click();
    }
    assert.equal(await state((s) => s.getState().panel.tabs.filter((t) => t.kind === 'file' && t.payload.path === 'docs/mi archivo.md').length), 1);
    await mount('markdown', { text: '[Línea](docs/mi%20archivo.md:3)' });
    await page.getByRole('button', { name: 'Línea', exact: true }).click(); await clear(); await page.locator('.code-view').waitFor();
    await page.getByRole('button', { name: 'Vista renderizada', exact: true }).click();
    await page.getByRole('heading', { name: 'Documento local', exact: true }).waitFor();
    await page.locator('.workspace-markdown p').first().evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); });
    await page.keyboard.press('Control+C'); assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Texto legible y copiable.');
    await page.screenshot({ path: join(out, 'c04-markdown.png') });
    for (const path of ['src/code.ts', 'data/a.json', 'notes.txt', 'img/a.png', 'missing.md', 'C:/outside/private.txt']) {
      await mount('markdown', { text: `[Archivo](<${path}>)` });
      await page.getByRole('button', { name: 'Archivo', exact: true }).click(); await clear();
      if (path.includes('outside') || path.includes('missing')) await page.getByText('Archivo no accesible dentro del proyecto autorizado', { exact: true }).waitFor();
      else if (path.endsWith('.png')) { await page.locator('.visual-canvas img').waitFor(); await page.waitForFunction(() => document.querySelector('.visual-canvas img')?.naturalWidth > 0); }
      else { await page.locator('.code-view').waitFor(); assert(await page.getByRole('button', { name: 'Mostrar en el Explorador', exact: true }).isEnabled()); }
    }
    assert(!external.some((url) => url.includes('external.invalid')));
    await state((s) => s.getState().closePanel());
  });
  await check('ES/EN y teclado de expansión', async () => {
    await page.evaluate(async () => (await import('/src/i18n/index.ts')).setLocale('en'));
    await mount('summary', { items: items(26), turn: 'english' });
    const button = page.getByRole('button', { name: 'Show the remaining 21 files', exact: true });
    await button.focus(); await page.keyboard.press('Enter'); await page.getByRole('button', { name: 'Show less', exact: true }).waitFor();
    await page.screenshot({ path: join(out, 'c06-expanded-en.png') }); await clear();
    await page.setViewportSize({ width: 760, height: 520 });
    await mount('summary', { items: items(26), turn: 'small' });
    assert((await page.locator('#phase2 .changes').boundingBox()).height < 300);
    await page.screenshot({ path: join(out, 'c06-760.png') });
  });
  assert.deepEqual(errors, []); assert.equal(await page.locator('vite-error-overlay').count(), 0);
  writeFileSync(join(out, only ? 'frontend-' + only + '-results.json' : 'frontend-results.json'), JSON.stringify({ status: 'passed', environment: 'Chromium headless; Browser plugin not available; fixtures without providers', viewport: [1440, 900], results, measurements, errors }, null, 2));
} catch (error) {
  writeFileSync(join(out, only ? 'frontend-' + only + '-results.json' : 'frontend-results.json'), JSON.stringify({ status: 'failed', error: String(error), results, measurements }, null, 2)); throw error;
} finally { await browser?.close(); await server.close(); }
if (only) process.exit(0);

// Repositorio real aislado: distribución 4/996, ignorados, MM, nuevo preparado y límite.
const fixture = join(out, 'git-' + Date.now()); mkdirSync(fixture);
const git = (args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=.git/disabled', '-c', 'commit.gpgsign=false', ...args], { cwd: fixture, encoding: 'utf8', windowsHide: true });
git(['init', '-b', 'qa']);
writeFileSync(join(fixture, '.gitignore'), 'ignored*\n');
for (let i = 0; i < 4; i++) writeFileSync(join(fixture, 'tracked' + i), 'before\n');
git(['add', '.']); git(['-c', 'user.name=QA', '-c', 'user.email=qa@example.test', 'commit', '-m', 'Fixture']);
assert.equal(git(['status', '--porcelain', '-uno']), '');
for (let i = 0; i < 4; i++) writeFileSync(join(fixture, 'tracked' + i), 'after\n');
git(['add', 'tracked0']); writeFileSync(join(fixture, 'tracked0'), 'after stage\n');
for (let i = 0; i < 996; i++) writeFileSync(join(fixture, 'new' + i), 'new\n');
writeFileSync(join(fixture, 'ignored.txt'), 'ignored\n');
const timed = (args) => { const start = performance.now(); const output = git(args); return { ms: performance.now() - start, paths: output.split('\0').filter(Boolean).length, output }; };
const statusArgs = ['status', '--porcelain=v2', '-z', '--branch', '--no-renames', '--ignore-submodules=all'];
const all = timed([...statusArgs, '--untracked-files=all', '--', '.']);
const tracked = timed([...statusArgs, '--untracked-files=no', '--', '.']);
const untracked = timed(['ls-files', '--others', '--exclude-standard', '-z', '--', '.']);
assert.equal(all.output.split('\0').filter((s) => s.startsWith('1 ')).length, 4);
assert.equal(untracked.paths, 996); assert(!untracked.output.includes('ignored'));
assert(tracked.output.includes('1 MM '));
git(['add', 'new0']); assert.equal(git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean).length, 995);
git(['add', 'tracked1']); assert.equal(git(['diff', '--', 'tracked1']), '');
git(['add', '.']); git(['-c', 'user.name=QA', '-c', 'user.email=qa@example.test', 'commit', '-m', 'After']); assert.equal(git(['diff', '--cached', '--', 'tracked0']), '');
writeFileSync(join(out, 'git-results.json'), JSON.stringify({ status: 'passed', fixture, all: { ms: all.ms }, tracked: { ms: tracked.ms, paths: 4 }, untracked: { ms: untracked.ms, paths: untracked.paths }, note: 'Git real; no sustituye pruebas de Workspace Rust. Límite backend cubierto por regresión Rust pendiente.' }, null, 2));
console.log('PASS Git real aislado');
