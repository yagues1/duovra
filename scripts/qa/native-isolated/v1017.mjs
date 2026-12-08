// Recorridos focalizados sobre Tauri/WebView2 reales y proveedores sintéticos del arnés existente.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startWorkbenchCapture, stopWorkbenchCapture } from '../workbench-geometry.mjs';

export async function v1017Steps({ step, page, invoke, until, result, out, evidence, here }) {
  // El runner Windows está en inglés; los selectores y las expectativas de este recorrido son ES.
  await invoke('set_setting', {key:'ui.language',value:'es'});
  await page.evaluate(()=>location.reload());
  await until(()=>page.evaluate(()=>document.documentElement.lang==='es'),'idioma explícito del perfil QA',15000);
  const v = result.v1017 = { notTested: ['Cuota autenticada real: requiere autorización específica', 'Varios monitores y desconexión física'] };
  const prefix = join(out, basename(evidence, '.json') + '-1017-');
  const win = (action, extra = []) => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', join(here, 'window.ps1'), '-TargetPid', String(result.pid), '-Action', action, ...extra], { encoding: 'utf8', windowsHide: true, timeout: 20000 }).trim().split(/\r?\n/).at(-1));
  const click = (selector, pattern) => page.evaluate(([selector, pattern]) => {
    const b = [...document.querySelectorAll(selector)].find((e) => new RegExp(pattern).test(e.textContent.trim()) && !e.disabled);
    if (!b) return false; b.click(); return true;
  }, [selector, pattern]);
  const fill = (selector, text) => page.evaluate(([selector, text]) => {
    const el = document.querySelector(selector); el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text); el.dispatchEvent(new Event('input', { bubbles: true }));
  }, [selector, text]);
  const reopen = async (cid, marker) => {
    await invoke('set_setting', { key: 'ui.lastConversationId', value: cid });
    await page.evaluate(() => { location.reload(); }); await delay(500);
    await until(() => page.evaluate((marker) => !!document.querySelector('.composer-input') && document.querySelector('.chat-scroll')?.textContent.includes(marker), marker), 'conversación reabierta', 25000);
  };
  await step('1.0.17 · arranque maximizado, restauración y maximización nativas', async () => {
    const initial = win('Info'); assert.equal(initial.maximized, true);
    assert(Math.abs(initial.clientHeight - initial.work.height) <= 16, JSON.stringify(initial));
    const restored = win('Restore'); assert.equal(restored.maximized, false);
    assert(restored.x>=restored.work.x&&restored.y>=restored.work.y&&restored.x+restored.width<=restored.work.x+restored.work.width&&restored.y+restored.height<=restored.work.y+restored.work.height,JSON.stringify(restored));
    const maximized = win('Maximize'); assert.equal(maximized.maximized, true);
    v.window = { initial, restored, maximized }; win('Size', ['-Width', '760', '-Height', '520']);
  });
  await step('1.0.17 · cuota experimental: sin versión verificada degrada a incompatible sin abrir una cuenta real', async () => {
    // 1.0.19: la sonda vuelve a estar activa solo para Claude Code 2.1.309/2.1.325; la CLI simulada del
    // arnés no lo es, así que degrada a `incompatible` sin abrir ninguna cuenta real.
    assert.equal((await invoke('claude_quota_refresh')).status, 'incompatible');
  });
  const phase6c = process.env.DUOVRA_QA_PHASE6C === '1';
  let latest;
  for (const agent of ['claude', 'codex']) await step('1.0.17 · imagen de ' + agent + ': protocolo, ampliación, foco y reapertura', async () => {
    const c = await invoke('create_conversation', { projectId: 'qa-project', title: 'Imagen ' + agent, worktreeId: null });
    await invoke('submit_message', { id: crypto.randomUUID(), accountId: null, request: { conversationId: c.id, agent, model: agent === 'claude' ? 'haiku' : 'gpt-6-luna', effort: agent === 'claude' ? 'medium' : 'high', text: '[QA:IMAGE-1017]', attachments: [], permissions: agent === 'claude' ? { mode: 'manual' } : { sandbox: 'read-only', approval: 'never' } } });
    const messages = await until(async () => { const m = (await invoke('list_messages', { conversationId: c.id, includeSessions: false })).messages; return m.some((m) => m.role === 'assistant' && m.status === 'done') ? m : null; }, 'imagen persistida', 20000);
    const assistant = messages.find((m) => m.role === 'assistant'); const refs = assistant.items.flatMap((i) => i.artifacts ?? []);
    assert.equal(refs.length, 1); assert(!JSON.stringify(assistant.items).includes('base64'));
    await reopen(c.id, 'IMAGE-1017');
    await until(() => page.evaluate(() => !!document.querySelector('.activity-head') && document.querySelectorAll('.tool-image img').length === 0), 'imagen agrupada oculta al contraer', 15000);
    await page.evaluate(() => document.querySelector('.activity-head').click());
    await until(() => page.evaluate(() => document.querySelectorAll('.tool-image img').length === 1), 'imagen en el chat tras expandir', 15000);
    const original = (await invoke('tool_artifact_read', { id: refs[0].id, conversationId: c.id, messageId: assistant.id, space: 'qa-project' })).dataUrl;
    await page.evaluate(() => { const b = document.querySelector('.tool-image-open'); b.focus(); b.click(); });
    await until(() => page.evaluate(() => !!document.querySelector('.tool-image-dialog[open] img')), 'original ampliado', 5000);
    assert.equal(await page.evaluate(() => document.querySelector('.tool-image-dialog img').src), original);
    await page.keyboard.press('Escape'); await until(() => page.evaluate(() => document.activeElement?.classList.contains('tool-image-open')), 'foco restituido', 5000);
    assert.equal((await invoke('tool_artifact_read', { id: refs[0].id, conversationId: c.id, messageId: assistant.id, space: 'qa-project' })).dataUrl, original);
    await assert.rejects(invoke('tool_artifact_read', { id: refs[0].id, conversationId: 'otra', messageId: assistant.id, space: 'qa-project' }));
    await page.screenshot({ path: prefix + agent + '-imagen.png' }); latest = c.id;
  });
  if (phase6c) await step('Fase 6C · geometría WebView2, foco y selección', async () => {
    const systemReduced = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    await page.emulateReducedMotion('no-preference');
    await until(() => page.evaluate(() => document.documentElement.dataset.intensity !== 'reduced'), 'modo normal en el perfil QA', 5000);
    const metrics = v.phase6c = { systemReduced, wide: win('Size', ['-Width', '1366', '-Height', '768']) };
    const clickToggle = () => page.evaluate(() => document.querySelector('#workbench-toggle').click());
    const waitPanel = () => until(() => page.evaluate(() => !!document.querySelector('#workbench[open]')), 'Workbench visible', 8000);
    const startFrames = () => page.evaluate(() => {
      window.phase6cFrames = [];
      const measure = t => setTimeout(() => {
        const rect = selector => {
          const element = document.querySelector(selector);
          if (!element?.getClientRects().length) return null;
          const {x, y, width, height} = element.getBoundingClientRect();
          return {x, y, width, height};
        };
        window.phase6cFrames.push({ t, chat: rect('.chat-stage'), composer: rect('.composer'),
          panel: rect('#workbench'), capsule: rect('.title-capsule'), pet: rect('.mascot-actor') });
        if (window.phase6cFrames.length < 50) requestAnimationFrame(measure);
      }, 0);
      requestAnimationFrame(measure);
    });
    const readFrames = () => until(() => page.evaluate(() => window.phase6cFrames?.length === 50 ? window.phase6cFrames : null), '50 cuadros WebView2', 10000);
    await page.screenshot({path: prefix + 'phase6c-dock.png'});
    await page.evaluate(startWorkbenchCapture);
    await startFrames();
    await page.evaluate(() => document.querySelector('#workbench-toggle').focus());
    await page.keyboard.press('Enter');
    await waitPanel();
    metrics.open = await readFrames();
    metrics.openTrace = await page.evaluate(stopWorkbenchCapture);
    assert(metrics.openTrace.samples.every(f => !f.focusedControl || f.geometry.workbench?.width >= 300));
    assert(new Set(metrics.open.map(f => f.chat.width)).size > 2, 'Se espera ocupación intermedia del chat integrado');
    assert(await page.evaluate(() => !document.querySelector('#workbench').matches(':modal')));
    await page.screenshot({path: prefix + 'phase6c-workbench.png'});
    await startFrames();
    await click('#workbench [role="tab"]', '^Live Preview$');
    metrics.preview = await readFrames();
    await startFrames();
    await click('#workbench [role="tab"]', '^Actividad$');
    metrics.activity = await readFrames();
    assert(metrics.preview.at(-1).panel.width > metrics.preview[0].panel.width);
    assert(metrics.activity.at(-1).panel.width < metrics.activity[0].panel.width);

    await page.evaluate(startWorkbenchCapture);
    for (const width of [1190, 1140, 1172, 1168, 1172, 1140]) win('Size', ['-Width', String(width), '-Height', '768']);
    await delay(400);
    metrics.crossing = await page.evaluate(stopWorkbenchCapture);
    const overlay = metrics.crossing.samples.filter(f => f.mode === 'overlay' && f.viewport[0] === 1140);
    assert(overlay.length > 1, 'Muestras del cruce a 1140 px CSS');
    assert(overlay.every(f => f.geometry.slot.width < 1));
    win('Size', ['-Width', '1366', '-Height', '768']);
    await fill('.composer-input', 'Selección QA');
    await page.evaluate(() => {
      const field = document.querySelector('.composer-input');
      field.focus(); field.setSelectionRange(1, 4, 'backward');
    });
    metrics.narrow = win('Size', ['-Width', '760', '-Height', '520']);
    await until(() => page.evaluate(() => document.querySelector('#workbench')?.matches(':modal')), 'Workbench superpuesto', 5000);
    win('Size', ['-Width', '1366', '-Height', '768']);
    await until(() => page.evaluate(() => {
      const field = document.querySelector('.composer-input');
      return document.activeElement === field && field.selectionStart === 1 && field.selectionEnd === 4 && field.selectionDirection === 'backward';
    }), 'selección restaurada en el borrador', 5000);
    await startFrames(); await page.evaluate(() => document.querySelector('#workbench .panel-head button:last-child').click()); metrics.close = await readFrames();
    await clickToggle(); await waitPanel();
    await page.evaluate(() => document.querySelector('.dock-btn[aria-label="Ajustes"]').click());
    await until(() => page.evaluate(() => !!document.querySelector('.settings-dialog:modal')), 'Ajustes visible', 8000);
    win('Size', ['-Width', '760', '-Height', '520']);
    assert(await page.evaluate(() => document.activeElement?.closest('.settings-dialog') && !document.querySelector('#workbench')?.matches(':modal')));
    await page.keyboard.press('Escape');
    await until(() => page.evaluate(() => !document.querySelector('.settings-dialog:modal')), 'Escape cierra Ajustes', 5000);
    await until(() => page.evaluate(() => !!document.querySelector('#workbench:modal')), 'Workbench recupera modalidad', 5000);
    await page.keyboard.press('Escape');
    await until(() => page.evaluate(() => !document.querySelector('#workbench:modal')), 'Escape cierra Workbench', 5000);
    await page.emulateReducedMotion('reduce');
    await until(() => page.evaluate(() => document.documentElement.dataset.intensity === 'reduced'), 'modo reducido en el perfil QA', 5000);
    win('Size', ['-Width', '1366', '-Height', '768']);
    await startFrames(); await clickToggle(); await waitPanel(); metrics.reduced = await readFrames();
    assert(new Set(metrics.reduced.map(f => f.chat.width)).size <= 2);
    await clickToggle();
    await page.emulateReducedMotion('');
    win('Size', ['-Width', '760', '-Height', '520']);
    writeFileSync(prefix + 'phase6c-frames.json', JSON.stringify(metrics, null, 2));
  });
  await step('1.0.17 · Señalar en WebView2 y preparar la nota en el compositor a 760×520', async () => {
    const server = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html><style>body{margin:0;background:#17352f}button{position:absolute;left:20px;top:20px;width:140px;height:36px}</style><button class="submit">Registrarse</button></html>'));
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      await fill('.composer-input', 'Borrador previo');
      await page.evaluate(() => document.querySelector('#workbench-toggle').click());
      await until(() => click('#workbench [role="tab"]', '^Live Preview$'), 'Live Preview', 8000);
      const url = `http://127.0.0.1:${server.address().port}/`;
      await until(() => page.evaluate(() => !!document.querySelector('.lp-address input')), 'dirección', 8000); await fill('.lp-address input', url);
      await page.evaluate(() => document.querySelector('.lp-address').requestSubmit());
      await until(async () => { const s = await invoke('live_preview_state', { space: 'qa-project' }); return s.alive && !s.nav.loading && s.nav.url.startsWith(url); }, 'documento nativo', 15000);
      if (process.env.DUOVRA_QA_PHASE6B === '1') {
        const first = await invoke('live_preview_state', { space: 'qa-project' });
        await invoke('live_preview_close', { space: 'qa-project', instance: first.instance });
        assert.equal((await invoke('live_preview_state', { space: 'qa-project' })).alive, false);
        await fill('.lp-address input', url);
        await page.evaluate(() => document.querySelector('.lp-address').requestSubmit());
        const second = await until(async () => {
          const s = await invoke('live_preview_state', { space: 'qa-project' });
          return s.alive && !s.nav.loading && s.nav.url.startsWith(url) ? s : null;
        }, 'instancia nativa sustituta', 15000);
        assert.notEqual(first.instance, second.instance);
        await invoke('live_preview_close', { space: 'qa-project', instance: first.instance });
        assert.equal((await invoke('live_preview_state', { space: 'qa-project' })).instance, second.instance);
        v.previewReplacement = { staleCloseIgnored: true, instanceEpochAdvanced: second.instanceEpoch > first.instanceEpoch };
      }
      win('Capture',['-Out',prefix+'preview-native.png']);
      await until(() => click('.lp-tools button', '^Señalar$'), 'Señalar', 5000); await delay(300);
      const point = await page.evaluate(() => { const r = document.querySelector('.lp-frame').getBoundingClientRect(); return { x: Math.round((r.x + 90) * devicePixelRatio), y: Math.round((r.y + 38) * devicePixelRatio) }; });
      win('Click', ['-X', String(point.x), '-Y', String(point.y)]);
      await until(() => page.evaluate(() => !!document.querySelector('.lp-note textarea')), 'nota en el compositor', 10000);
      assert(await page.evaluate(()=>document.querySelector('.lp-note header')?.textContent.includes('Registrarse')));
      await fill('.lp-note textarea', 'Se corta en móvil');
      assert.equal(await page.evaluate(() => document.querySelector('.lp-note input').checked), false);
      await click('.lp-note button', '^Añadir al chat$');
      assert.equal(await page.evaluate(() => document.querySelector('.composer-input').value), 'Borrador previo');
      assert.equal(await page.evaluate(() => document.querySelectorAll('.lp-ref').length), 1);
      const before = (await invoke('list_messages', { conversationId: latest, includeSessions: false })).messages.length;
      await page.screenshot({ path: prefix + 'nota-760.png' });
      await page.evaluate(() => document.querySelector('.lp-ref button').click());
      assert.equal((await invoke('list_messages', { conversationId: latest, includeSessions: false })).messages.length, before);
      await page.evaluate(()=>document.querySelector('#workbench-toggle').click());
      await until(()=>page.evaluate(()=>!!document.querySelector('.lp-frame')),'reabrir Live Preview tras preparar la nota',8000);
      await invoke('live_preview_inspect',{space:'qa-project',on:false});
      await until(()=>click('.lp-tools button','^Señalar$'),'segunda selección disponible',5000);await delay(400);
      const secondPoint=await page.evaluate(()=>{const r=document.querySelector('.lp-frame').getBoundingClientRect();return{x:Math.round((r.x+90)*devicePixelRatio),y:Math.round((r.y+38)*devicePixelRatio)};});
      win('Click', ['-X', String(secondPoint.x), '-Y', String(secondPoint.y)]);
      await until(() => page.evaluate(() => !!document.querySelector('.lp-note textarea')), 'segunda selección', 10000);
      await fill('.lp-note textarea', 'Nota nativa conservada');
      await page.evaluate(() => document.querySelector('.lp-note input').click());
      await page.evaluate(()=>{
        window.__DUOVRA_NATIVE_QA_IPC__.events=[];delete window.__DUOVRA_NATIVE_QA_IPC__.delay;
      });
      await click('.lp-note button', '^Previsualizar captura$');
      await until(() => page.evaluate(() => !!document.querySelector('.lp-note-capture img')), 'captura nativa del elemento', 12000).catch(async error=>{
        result.captureErrors=await page.evaluate(()=>window.__DUOVRA_NATIVE_QA_IPC__.events.filter(e=>e.command==='live_preview_capture'));
        result.directCapture=await invoke('live_preview_capture',{space:'qa-project',kind:'element'}).then(v=>({width:v.width,height:v.height,path:v.path}),e=>({error:String(e)}));throw error;
      });
      v.capture=await page.evaluate(()=>{
        const img=document.querySelector('.lp-note-capture img');const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
        const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let light=0;for(let i=0;i<data.length;i+=4)if(data[i]>140&&data[i+1]>140&&data[i+2]>140)light++;
        return {width:canvas.width,height:canvas.height,lightFraction:light/(data.length/4)};
      });
      assert(v.capture.width>=130&&v.capture.width<=150&&v.capture.height>=30&&v.capture.height<=45&&v.capture.lightFraction>0.4,JSON.stringify(v.capture));
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('.lp-note button')].find(e=>e.textContent==='Añadir al chat').disabled), true);
      await page.evaluate(() => document.querySelector('.lp-note-capture input').click());
      const chooseConversation=async title=>{
        await page.evaluate(()=>document.querySelector('[aria-label="Mostrar conversaciones"]')?.click());
        await until(()=>page.evaluate(title=>{
          const button=[...document.querySelectorAll('.tree-conv')].find(e=>e.querySelector('[data-tip-truncated]')?.textContent===title);
          if(!button)return false;button.click();return true;
        },title),'cambio ordinario de conversación '+title,8000);
      };
      await chooseConversation('Imagen claude');
      await until(()=>page.evaluate(()=>!document.querySelector('.lp-note textarea')),'nota aislada de otra conversación',8000);
      await chooseConversation('Imagen codex');
      await until(()=>page.evaluate(()=>document.querySelector('.lp-note textarea')?.value==='Nota nativa conservada'),'nota recuperada tras desmontar',8000);
      assert(await page.evaluate(()=>document.querySelector('.lp-note-capture input')?.checked));
      assert.equal(await page.evaluate(()=>document.querySelector('.composer-input').value),'Borrador previo');
      v.noteConversationSwitch={text:true,confirmedCapture:true,generalDraft:true};
      await click('.lp-note button', '^Añadir al chat$');
      assert.equal(await page.evaluate(() => document.querySelectorAll('.lp-ref').length), 1);
      await page.screenshot({path:prefix+'nota-captura.png'});
      await page.evaluate(() => document.querySelector('.lp-ref button').click());
      await page.evaluate(()=>document.querySelector('[aria-label="Ocultar conversaciones"]')?.click());
      await page.evaluate(()=>document.querySelector('#workbench-toggle').click());
      await until(()=>page.evaluate(()=>!!document.querySelector('.lp-frame')),'visor para invalidación',8000);
      await until(()=>click('.lp-tools button','^Señalar$'),'tercera selección',5000);await delay(400);
      const thirdPoint=await page.evaluate(()=>{const r=document.querySelector('.lp-frame').getBoundingClientRect();return{x:Math.round((r.x+90)*devicePixelRatio),y:Math.round((r.y+38)*devicePixelRatio)};});
      win('Click',['-X',String(thirdPoint.x),'-Y',String(thirdPoint.y)]);
      await until(()=>page.evaluate(()=>!!document.querySelector('.lp-note textarea')),'nota antes de navegar',10000);
      await fill('.lp-note textarea','Texto recuperable tras navegar');
      const beforeDocument=(await invoke('live_preview_state',{space:'qa-project'})).document;
      await invoke('live_preview_action',{space:'qa-project',action:'reload'});
      await until(async()=>{const s=await invoke('live_preview_state',{space:'qa-project'});return s.document>beforeDocument&&!s.nav.loading;},'nuevo documento efectivo',10000);
      await until(()=>page.evaluate(()=>!document.querySelector('.lp-note textarea')),'referencia obsoleta invalidada',8000);
      assert(await page.evaluate(()=>document.querySelector('.lp-note')?.textContent.includes('Texto recuperable tras navegar')));
      await page.evaluate(()=>document.querySelector('#workbench-toggle').click());
      await until(()=>click('.lp-tools button','^Señalar$'),'inspección sin nueva selección',5000);
      assert.equal(await page.evaluate(()=>document.querySelectorAll('.lp-tools [aria-label="Elemento seleccionado"]').length),0);
      v.selectionInvalidation={documentChanged:true,textRecovered:true,staleElementUnavailable:true};
    } finally { await invoke('live_preview_close', { space: 'qa-project' }); await new Promise((ok) => server.close(ok)); }
  });
  await step('1.0.17 · objetivo parcial, revisión con notas y respuestas completas', async () => {
    const c = await invoke('create_conversation', { projectId: 'qa-project', title: 'Daily Duo', worktreeId: null });
    writeFileSync(join(result.root, 'DUO-PARTIAL-BUILD.release'), '');
    await invoke('duo_start', { request: { conversationId: c.id, text: '[QA:DUO-PARTIAL] Crea hola.txt', modality: 'verified', config: { architect: { model: 'haiku', effort: 'medium' }, builder: { model: 'gpt-6-luna', effort: 'high' }, reviewer: { model: 'haiku', effort: 'medium' }, approval: 'auto' } } });
    await until(async () => (await invoke('duo_list', { conversationId: c.id }))[0]?.run.state === 'incomplete', 'Duo parcial', 25000);
    await reopen(c.id, 'DUO-PARTIAL'); await until(() => page.evaluate(() => !!document.querySelector('.duo-card')), 'tarjeta Duo', 10000);
    const read = await page.evaluate(() => ({ card: document.querySelector('.duo-card').textContent, height: document.querySelector('.duo-card').getBoundingClientRect().height, responses: [...document.querySelectorAll('.turn')].map((e) => ({ agent: e.dataset.agent, prose: e.querySelector('.turn-body')?.textContent })) }));
    assert.equal(read.card.split('Objetivo parcialmente cumplido').length - 1, 1);
    assert(read.card.includes('Revisión aprobada con observaciones no bloqueantes'));
    assert(!/Ver respuesta completa|Contraer respuesta/.test(read.card));
    assert(read.responses.some((r) => r.agent === 'claude' && r.prose.includes('Revisión hecha')));
    assert(read.responses.some((r) => r.agent === 'codex' && r.prose.includes('Hecho.')));
    v.duo = read; await page.screenshot({ path: prefix + 'duo.png' });
  });
  await step('DX-03 · preferencias Duo por proveedor desde los controles nativos',async()=>{
    await page.evaluate(()=>document.querySelector('[aria-label="Cerrar Workbench"]')?.click());
    assert.equal(await page.evaluate(()=>!!document.querySelector('.duo-btn')),false,'Modo Duo debe iniciar oculto por defecto');
    await page.keyboard.press('Control+Comma');
    await until(()=>page.evaluate(()=>!!document.querySelector('.settings-dialog[open]')),'ajustes',8000);
    await until(()=>click('.settings-nav-list button','Funciones experimentales'),'Funciones experimentales',8000);
    await until(()=>page.evaluate(()=>{const s=document.querySelector('.settings-dialog [role="switch"][aria-label="Habilitar Modo Duo"]');if(!s)return false;if(s.getAttribute('aria-checked')!=='true')s.click();return s.getAttribute('aria-checked')==='true';}),'Modo Duo experimental habilitado',5000);
    assert.equal((await invoke('bootstrap')).settings['experimental.duo'],true,'persistencia de experimental.duo');
    await page.keyboard.press('Escape');
    await until(()=>page.evaluate(()=>!document.querySelector('.settings-dialog[open]')),'cierre de ajustes',5000);
    await until(()=>page.evaluate(()=>{const b=document.querySelector('.duo-btn');if(!b)return false;if(b.getAttribute('aria-pressed')==='false')b.click();return true;}),'botón Duo visible',8000);
    await until(()=>page.evaluate(()=>{const b=document.querySelector('.duo-btn');if(!b?.hasAttribute('data-on'))return false;b.click();return true;}),'abrir configuración Duo',8000);
    await until(()=>page.evaluate(()=>document.querySelectorAll('.duo-menu .duo-phase').length >= 2),'fases Duo',8000);
    const height=await page.evaluate(()=>document.querySelector('.duo-menu').getBoundingClientRect().height);
    assert(await page.evaluate(()=>document.querySelector('.duo-menu').scrollWidth <= document.querySelector('.duo-menu').clientWidth));
    await click('.duo-menu button','Configuración avanzada');
    const choose=async(prefix,value)=>{
      await until(()=>page.evaluate(prefix=>{const el=[...document.querySelectorAll('.duo-menu [role="combobox"]')].find(e=>e.getAttribute('aria-label')?.startsWith(prefix));if(!el)return false;el.click();return true;},prefix),'selector '+prefix,8000);
      await until(()=>click('[role="option"]',value),'opción '+value,8000);
    };
    await choose('Modelo: Planificación','Haiku');await choose('Esfuerzo: Planificación','^Medio$');
    await page.evaluate(()=>document.querySelector('.duo-phase .duo-provider button[data-agent="codex"]').click());
    await choose('Modelo: Planificación','gpt-6-luna');await choose('Esfuerzo: Planificación','^Medio$');await choose('Esfuerzo: Planificación','^Alto$');
    await page.evaluate(()=>document.querySelector('.duo-phase .duo-provider button[data-agent="claude"]').click());
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('.duo-menu [role="combobox"]')].some(e=>e.getAttribute('aria-label')?.startsWith('Modelo: Planificación')&&e.textContent.includes('Haiku'))),'modelo Claude recuperado',8000);
    assert(await page.evaluate(()=>[...document.querySelectorAll('.duo-menu [role="combobox"]')].some(e=>e.getAttribute('aria-label')?.startsWith('Esfuerzo: Planificación')&&e.textContent.includes('Medio'))));
    const prefs=(await invoke('bootstrap')).settings['duo.architect'];
    assert.equal(prefs.agent,'claude');assert.equal(prefs.model,'haiku');assert.equal(prefs.effort,'medium');
    assert.equal(prefs.providers.codex.model,'gpt-6-luna');assert.equal(prefs.providers.codex.effort,'high');
    await page.keyboard.press('Escape');
    v.duoPreferences={selected:'claude/haiku/medium',retained:'codex/gpt-6-luna/high',basicHeight:height};
  });
}
