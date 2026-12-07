// IPC, Git y WebView2 reales; solo los proveedores son fixtures locales.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {writeFileSync,mkdirSync,linkSync,symlinkSync,readFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import images from '../daily-images.json' with {type:'json'};

export async function phase3Steps({step,page,invoke,until,result,out,evidence,here}) {
  const v=result.phase3={};
  const project=join(result.root,'project');
  const shot=name=>page.screenshot({path:join(out,basename(evidence,'.json')+'-phase3-'+name+'.png')});
  const click=(selector,text)=>page.evaluate(([s,t])=>{const e=[...document.querySelectorAll(s)].find(e=>e.getClientRects().length>0&&e.textContent.includes(t));if(!e)return false;e.click();return true;},[selector,text]);
  const open=async(cid,marker)=>{
    await invoke('set_setting',{key:'ui.lastConversationId',value:cid});
    await page.evaluate(()=>location.reload());
    await until(()=>page.evaluate(m=>document.querySelector('.chat-scroll')?.textContent.includes(m),marker),'conversación nativa '+marker,20000);
  };
  const send=async(agent,tag)=>{
    const c=await invoke('create_conversation',{projectId:'qa-project',title:tag,worktreeId:null});
    await invoke('submit_message',{id:crypto.randomUUID(),accountId:null,request:{conversationId:c.id,agent,model:agent==='claude'?'haiku':'gpt-6-luna',effort:agent==='claude'?'medium':'high',text:'[QA:'+tag+']',attachments:[],permissions:agent==='claude'?{mode:'manual'}:{sandbox:'read-only',approval:'never'}}});
    await until(async()=>((await invoke('list_messages',{conversationId:c.id,includeSessions:false})).messages.some(m=>m.role==='assistant'&&m.status==='done')),'fixture '+tag,25000);
    await open(c.id,tag);return c;
  };
  await invoke('set_setting',{key:'ui.language',value:'es'});
  const initial=await invoke('create_conversation',{projectId:'qa-project',title:'Workbench QA',worktreeId:null});
  await invoke('set_setting',{key:'ui.lastConversationId',value:initial.id});
  await page.evaluate(()=>location.reload());
  await until(()=>page.evaluate(()=>document.documentElement.lang==='es'&&!!document.querySelector('.composer-input')),'perfil Workbench preparado',20000);
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',join(here,'window.ps1'),'-TargetPid',String(result.pid),'-Action','Size','-Width','760','-Height','520'],{windowsHide:true,timeout:20000});
  await step('Fase 3 · Datos y diagnóstico y selector Duo en ventana pequeña',async()=>{
    assert.equal(await page.evaluate(()=>!!document.querySelector('.duo-btn')),false,'Modo Duo debe iniciar oculto por defecto');
    await page.keyboard.press('Control+Comma');
    await until(()=>click('.settings-nav-list button','Datos y diagnóstico'),'Datos',8000);
    await until(()=>page.evaluate(()=>document.querySelector('.settings-scroll')?.textContent.includes('Copias de seguridad')),'contenido de Datos tras la transición',5000);
    const data=await page.evaluate(()=>({text:document.querySelector('.settings-dialog').textContent,overflow:document.querySelector('.settings-dialog').scrollWidth-document.querySelector('.settings-dialog').clientWidth}));
    assert(data.text.includes('Copias de seguridad')&&data.text.includes('Diagnóstico'));assert(data.overflow<=2);
    await until(()=>click('.settings-nav-list button','Funciones experimentales'),'Funciones experimentales',8000);
    await until(()=>page.evaluate(()=>{const s=document.querySelector('.settings-dialog [role="switch"][aria-label="Habilitar Modo Duo"]');if(!s)return false;if(s.getAttribute('aria-checked')!=='true')s.click();return s.getAttribute('aria-checked')==='true';}),'Modo Duo experimental habilitado',5000);
    assert.equal((await invoke('bootstrap')).settings['experimental.duo'],true,'persistencia de experimental.duo');
    await page.keyboard.press('Escape');
    await until(()=>page.evaluate(()=>{if(document.querySelector('.duo-menu'))return true;const b=document.querySelector('.duo-btn');if(!b)return false;b.click();return false;}),'selector Duo',8000);
    const selector=await page.evaluate(()=>({roles:document.querySelectorAll('.duo-menu .duo-phase').length,text:document.querySelector('.duo-menu').textContent}));
    assert.equal(selector.roles,3);v.settings={data,selector};await shot('datos-selector');
    await page.keyboard.press('Escape');
  });
  await step('Fase 3 · responsables alternativos Codex → Claude → Codex sin proveedor real',async()=>{
    const c=await invoke('create_conversation',{projectId:'qa-project',title:'Duo alternativo',worktreeId:null});
    const started=await invoke('duo_start',{request:{conversationId:c.id,text:'[QA:DUO-ALT] Crea hola.txt',modality:'verified',config:{architect:{agent:'codex',model:'gpt-6-luna',effort:'high'},builder:{agent:'claude',model:'haiku',effort:'medium'},reviewer:{agent:'codex',model:'gpt-6-luna',effort:'high'},approval:'auto'}}});
    const state=await until(async()=>{const r=(await invoke('duo_list',{conversationId:c.id}))[0];if(r&&['completed','completedWithNotes','incomplete','failed','awaitingIntervention'].includes(r.run.state))return r;return null;},'Duo alternativo',30000);
    assert.equal(state.run.state,'completed',JSON.stringify(state));
    const logs=readFileSync(join(result.root,'provider.ndjson'),'utf8').trim().split('\n').map(s=>JSON.parse(s)).filter(r=>r.tag==='DUO-ALT');
    assert(logs.some(r=>r.agent==='claude'&&r.type==='start'));assert(logs.some(r=>r.agent==='codex'&&r.type==='start'));
    v.alternateDuo={id:started.run?.id??null,state:state.run.state,starts:logs.filter(r=>r.type==='start')};
  });
  await step('Fase 3 · enlaces Markdown, JSON e imágenes sobre workspace_read real',async()=>{
    mkdirSync(join(project,'docs'),{recursive:true});
    writeFileSync(join(project,'docs','readme.md'),'# Origen\n\n[`Padre`](../native.json#L1)\n\n[![Miniatura](../native.png)](../native.json#L1)\n');
    writeFileSync(join(project,'native.md'),'# Documento nativo\n\nContenido local.\n\n[Directorio](docs/readme.md)\n\n```js\nconst qa = 17;\n```\n\n![externa](https://duovra-qa.invalid/image.png)\n<script>window.__unsafe=true</script>\n');
    writeFileSync(join(project,'native.json'),'{"native":17}\n');
    writeFileSync(join(project,'native.png'),Buffer.from(images.png,'base64'));
    await send('claude','LINKS-1017');
    assert(await click('.turn-body button','Documento'));
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('.workspace-markdown')].some(e=>e.getClientRects().length>0&&e.textContent.includes('Documento nativo'))),'Markdown real',10000);
    const before=await page.evaluate(()=>document.querySelectorAll('#workbench [role="tab"]').length);
    await click('.turn-body button','Mismo documento');
    assert.equal(await page.evaluate(()=>document.querySelectorAll('#workbench [role="tab"]').length),before);
    assert.equal(await page.evaluate(()=>!!window.__unsafe),false);
    // El enlace #L2 anterior abre el original. Volver al Markdown renderizado
    // antes de comprobar los enlaces relativos de su contenido.
    assert(await page.evaluate(()=>{
      const button=[...document.querySelectorAll('.turn-body button')].find(e=>e.textContent==='Documento');
      if(!button)return false;button.click();return true;
    }));
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('.workspace-markdown')].some(e=>e.getClientRects().length>0&&e.textContent.includes('Directorio'))),'volver al Markdown renderizado',8000);
    assert(await click('.workspace-markdown button','Directorio'));
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('.workspace-markdown')].some(e=>e.getClientRects().length>0&&e.textContent.includes('Padre'))),'Markdown de origen anidado',8000);
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.workspace-markdown button button')].filter(e=>e.getClientRects().length>0).length),0);
    assert(await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('.workspace-markdown button')].filter(e => e.getClientRects().length > 0 && e.textContent.trim() === 'Miniatura');
      if (buttons.length !== 1 || buttons[0].querySelector('button,a')) return false;
      buttons[0].focus();
      return document.activeElement === buttons[0];
    }));
    await page.keyboard.press('Enter');
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('#workbench .code-view')].some(e=>e.getClientRects().length>0&&e.textContent.includes('native'))),'ruta padre normalizada y autorizada',8000);
    await click('.turn-body button','Código');
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('#workbench .code-view')].some(e=>e.getClientRects().length>0&&e.textContent.includes('native'))),'JSON real',8000);
    await click('.turn-body button','Imagen');
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('#workbench .visual-image img')].some(e=>e.getClientRects().length>0)),'PNG real',8000);
    // Demora únicamente la entrega de una respuesta real; no sustituye datos ni autorización.
    await page.evaluate(()=>{
      const qa=window.__DUOVRA_NATIVE_QA_IPC__;qa.events=[];window.__fileRace={requested:false};
      qa.delay=(c,a)=>{
        const hold=c==='workspace_read'&&a.path==='native.md'&&!window.__fileRace.requested;
        if(hold)window.__fileRace.requested=true;
        return hold?1200:0;
      };
    });
    await click('.turn-body button','Documento');
    await until(()=>page.evaluate(()=>window.__fileRace.requested),'lectura antigua iniciada',5000);
    await click('.turn-body button','Código');
    await until(()=>page.evaluate(()=>window.__DUOVRA_NATIVE_QA_IPC__.events.some(e=>e.command==='workspace_read'&&e.args.path==='native.md'&&e.phase==='settled')&&[...document.querySelectorAll('#workbench .code-view')].some(e=>e.getClientRects().length>0&&e.textContent.includes('native'))),'respuesta obsoleta descartada',8000);
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('#workbench .workspace-toolbar strong')].find(e=>e.getClientRects().length>0)?.textContent),'native.json');
    await shot('enlaces');
    const outside=join(result.root,'outside.txt');writeFileSync(outside,'fuera del proyecto sintético');
    linkSync(outside,join(project,'hardlink.txt'));
    const externalDir=join(result.root,'external');mkdirSync(externalDir);writeFileSync(join(externalDir,'secret.txt'),'externo');
    symlinkSync(externalDir,join(project,'junction'),'junction');
    for(const path of ['../outside.txt',outside,'hardlink.txt','junction/secret.txt','.git/config','native.txt:stream','missing.txt'])
      await assert.rejects(invoke('workspace_read',{projectId:'qa-project',path,revision:null}));
    await assert.rejects(invoke('workspace_read',{projectId:'other-project',path:'native.md',revision:null}));
    v.fileSecurity={rejected:8,markdown:true,json:true,png:true,reusedTab:true,staleResponseDiscarded:true,controlledDeliveryDelayMs:1200};
    await page.evaluate(()=>document.querySelector('[aria-label="Cerrar Workbench"]')?.click());
  });
  await step('Fase 3 · arrastre OLE y autorización efectiva del adjunto',async()=>{
    const path=join(project,'attachment.txt');writeFileSync(path,'adjunto QA 1.0.17');
    const outcome=execFileSync('powershell.exe',['-NoProfile','-STA','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(here,'drop-files.ps1'),'-TargetPid',String(result.pid),'-Paths',path],{encoding:'utf8',timeout:60000,windowsHide:true}).trim();
    await until(()=>page.evaluate(()=>document.querySelector('.attach-chip')?.textContent.includes('attachment.txt')),'adjunto OLE',15000);
    const conv=await until(async()=>(await invoke('bootstrap')).conversations.find(c=>c.draftAttachments?.some(p=>p.toLowerCase()===path.toLowerCase())),'borrador autorizado',10000);
    const inspect=await invoke('inspect_attachments',{conversationId:conv.id,paths:[path,join(project,'native.json')]});
    assert.equal(inspect[0].exists,true);assert.equal(inspect[1].unavailable,true);
    await assert.rejects(invoke('set_draft_attachments',{conversationId:conv.id,paths:[path,join(project,'native.json')]}));
    v.attachment={outcome,authorized:true,unselectedDenied:true};await shot('adjunto');
    await page.evaluate(()=>document.querySelector('.attach-chip button')?.click());
  });
  await step('Fase 3 · resumen de 26 archivos y operaciones contraídas en WebView2',async()=>{
    await send('codex','PHASE3-1017');
    await until(()=>page.evaluate(()=>!!document.querySelector('.changes')),'resumen',10000);
    const initial=await page.evaluate(()=>({files:document.querySelectorAll('.changes .file-line').length,text:document.querySelector('.changes').textContent,height:document.querySelector('.changes').getBoundingClientRect().height}));
    assert.equal(initial.files,5);assert(initial.text.includes('26'));
    assert(await click('.changes button','Mostrar los'));
    assert.equal(await page.evaluate(()=>document.querySelector('.changes button[aria-expanded]')?.getAttribute('aria-expanded')),'true');
    await click('.changes button','Mostrar menos');
    const operation=await page.evaluate(()=>{const e=document.querySelector('.activity');return e?{text:e.textContent,expanded:e.querySelector('.activity-head')?.getAttribute('aria-expanded'),details:e.querySelectorAll('.activity-list').length}:null;});
    assert(operation,'grupo de operaciones');assert.equal(operation.expanded,'false');assert.equal(operation.details,0);
    await page.evaluate(()=>document.querySelector('.activity-head').click());
    await until(()=>page.evaluate(()=>document.querySelectorAll('.activity-list .find-step').length>=3),'operaciones desplegadas',5000);
    await page.evaluate(()=>document.querySelector('.activity-head').click());
    v.summary={...initial,operation};await shot('resumen');
  });
  await step('Fase 3 · diff de 8.000 líneas, virtualización y scroll en WebView2',async()=>{
    await page.evaluate(()=>document.querySelector('#workbench-toggle').click());
    await until(()=>click('#workbench [role="tab"]','Cambios'),'Cambios',8000);
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('.wb-change')].some(e=>e.getClientRects().length>0)),'archivos del agente',10000);
    assert.equal(await page.evaluate(()=>document.querySelectorAll('.wb-diff .diff-line').length),0);
    const samples=[];
    for(let i=0;i<5;i++) {
      await click('.wb-change','agent-01.txt');
      await until(()=>page.evaluate(()=>document.querySelector('.wb-diff')?.getAttribute('aria-label')?.includes('agent-01')),'diff pequeño',8000);
      samples.push(await page.evaluate(async()=>{
        const start=performance.now();[...document.querySelectorAll('.wb-change')].find(e=>e.getClientRects().length>0&&e.textContent.includes('agent-00.txt')).click();
        while(!document.querySelector('.wb-diff')?.getAttribute('aria-label')?.includes('agent-00'))await new Promise(requestAnimationFrame);
        document.querySelector('.wb-diff').scrollIntoView({block:'start',behavior:'instant'});
        await new Promise(requestAnimationFrame);
        return {ms:performance.now()-start,rows:document.querySelectorAll('.wb-diff .diff-line').length,visibleRows:[...document.querySelectorAll('.wb-diff .diff-line')].filter(e=>{const r=e.getBoundingClientRect();return r.top>=140&&r.bottom<=innerHeight-8;}).length};
      }));
    }
    assert(samples.every(s=>s.rows>0&&s.rows<60&&s.visibleRows>0));
    const focusedRegion=await page.evaluate(()=>{const e=document.querySelector('.wb-diff .windowed-list');e.focus();return e.scrollTop;});
    await page.keyboard.press('Tab');
    assert(await page.evaluate(()=>!document.querySelector('.wb-diff .windowed-list').contains(document.activeElement)));
    assert.equal(await page.evaluate(()=>document.querySelector('.wb-diff .windowed-list').scrollTop),focusedRegion);
    await page.evaluate(()=>document.querySelector('.wb-diff .windowed-list').focus());await page.keyboard.press('Shift+Tab');
    assert(await page.evaluate(()=>!document.querySelector('.wb-diff .windowed-list').contains(document.activeElement)));
    assert.equal(await page.evaluate(()=>document.querySelector('.wb-diff .windowed-list').scrollTop),focusedRegion);
    const frames=await page.evaluate(async()=>{
      const e=document.querySelector('.wb-diff .windowed-list');const frames=[];
      for(let i=0;i<12;i++){const t=performance.now();e.scrollTop=(e.scrollHeight-e.clientHeight)*i/11;await new Promise(requestAnimationFrame);e.querySelector('[data-diff-row="'+Math.floor(e.scrollTop/20)+'"]')?.scrollIntoView({block:'nearest'});frames.push(performance.now()-t);}return frames;
    });
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('.wb-diff .diff-line')].some(e=>e.textContent.includes('new 3999'))),'última línea',8000);
    const last=await page.evaluate(()=>{const e=[...document.querySelectorAll('.wb-diff .diff-line')].find(e=>e.textContent.includes('new 3999'));e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{top:r.top,bottom:r.bottom,viewportHeight:innerHeight};});
    assert(last.top>=0&&last.bottom<=last.viewportHeight);
    await shot('diff-8000-ultima-visible');
    await click('.wb-diff button','Seleccionar texto completo');
    const full=await page.evaluate(()=>document.querySelector('.wb-diff textarea')?.value);
    assert(full.includes('new 3999')&&full.includes('old 0'));
    await page.evaluate(()=>document.querySelector('.wb-diff').scrollIntoView({block:'start'}));
    v.diff={samples,frames,lastVisibleRow:last,completeTextLines:full.split('\n').length,tabExit:true,shiftTabExit:true};await shot('diff-8000');
    await page.evaluate(()=>document.querySelector('[aria-label="Cerrar Workbench"]').click());
    assert(await click('.changes-all','Ver diff disponible'));
    await until(()=>page.evaluate(()=>[...document.querySelectorAll('#workbench .diff-view')].some(e=>e.getClientRects().length>0)),'visor completo canónico',8000);
    await until(()=>page.evaluate(()=>document.querySelector('#workbench [role="tab"][aria-selected="true"]')?.textContent.includes('Diff disponible del turno')),'pestaña de diff con cobertura parcial',8000);
    await click('#workbench button','Seleccionar texto completo');
    const combined=await page.evaluate(()=>[...document.querySelectorAll('#workbench textarea')].find(e=>e.getClientRects().length>0)?.value);
    assert(combined.includes('agent-00.txt')&&combined.includes('agent-25.txt')&&combined.includes('new 3999'));
    assert(!combined.includes('+mid'));
    const copied = await page.evaluate(async () => {
      const button = [...document.querySelectorAll('#workbench button[aria-label="Copiar resumen de cambios"]')].find(e => e.getClientRects().length > 0);
      if (!button) return null;
      let text;
      const write = navigator.clipboard.writeText;
      navigator.clipboard.writeText = async (value) => { text = value; };
      try { button.click(); return text; }
      finally { navigator.clipboard.writeText = write; }
    });
    assert(copied.includes('+new 3999') && !copied.includes('+mid'));
    assert.equal(full.split('\n').length, 8001);
    v.copiedSummaryLines = copied.split('\n').length;
    v.diff.canonicalFull={knownFiles:26,containsLastFile:true,lines:combined.split('\n').length};
    await click('#workbench [role="tab"]','Cambios');
  });
  await step('Fase 3 · Git separado, 4 modificados/996 nuevos y consultas de diff reales',async()=>{
    const git=args=>execFileSync('git',['-c','core.hooksPath=.git/disabled','-c','commit.gpgsign=false',...args],{cwd:project,encoding:'utf8',windowsHide:true});
    git(['init','-b','qa']);
    writeFileSync(join(project,'.gitignore'),'junction/\nhardlink.txt\n');
    for(let i=0;i<4;i++)writeFileSync(join(project,'tracked'+i+'.txt'),'before\n');
    git(['add','.']);git(['-c','user.name=QA','-c','user.email=qa@example.test','commit','-m','Fixture sintética']);
    for(let i=0;i<4;i++)writeFileSync(join(project,'tracked'+i+'.txt'),'after '+i+'\n');
    mkdirSync(join(project,'new'));
    for(let i=0;i<996;i++)writeFileSync(join(project,'new',String(i).padStart(4,'0')+'.txt'),'new\n');
    await page.evaluate(()=>{
      window.__DUOVRA_NATIVE_QA_IPC__.events=[];delete window.__DUOVRA_NATIVE_QA_IPC__.delay;
      document.querySelector('[aria-label="Actualizar Git"]').click();
    });
    await until(()=>page.evaluate(()=>document.querySelector('.git-section:not([data-untracked]) .git-count')?.textContent?.trim()==='4'&&document.querySelector('.git-section[data-untracked] .git-count')?.textContent?.trim()==='996'),'recuento separado 4/996',15000);
    const collapsed=await page.evaluate(()=>document.querySelectorAll('.git-section[data-untracked] .workspace-row').length);
    assert.equal(collapsed,0,'Sin seguimiento debe iniciar plegado en 1.0.18');
    await page.evaluate(()=>document.querySelector('.git-section-toggle')?.click());
    await until(()=>page.evaluate(()=>document.querySelectorAll('.git-section[data-untracked] .workspace-row').length>0),'filas sin seguimiento al desplegar',8000);
    const measure=await page.evaluate(()=>({text:[...document.querySelectorAll('.workspace-view')].find(e=>e.getClientRects().length>0).textContent,rows:document.querySelectorAll('.git-section[data-untracked] .workspace-row').length,calls:window.__DUOVRA_NATIVE_QA_IPC__.events.filter(e=>e.phase==='settled'&&e.command.startsWith('workspace_'))}));
    assert(measure.text.includes('Cambios en Git')&&measure.text.includes('Sin seguimiento'));
    assert(measure.rows>0&&measure.rows<50);
    assert(measure.calls.some(c=>c.command==='workspace_git_status'&&!c.args.untracked));
    assert(measure.calls.some(c=>c.command==='workspace_git_status'&&c.args.untracked));
    const tracked=await invoke('workspace_git_status',{projectId:'qa-project',untracked:false});
    const untracked=await invoke('workspace_git_status',{projectId:'qa-project',untracked:true});
    assert.equal(tracked.entries.length,4);assert.equal(untracked.entries.length,996);
    await page.evaluate(()=>{
      const qa=window.__DUOVRA_NATIVE_QA_IPC__;qa.events=[];window.__gitRace={requested:false};
      qa.delay=(c,a)=>{
        const hold=c==='workspace_git_diff'&&a.path==='tracked0.txt'&&!window.__gitRace.requested;
        if(hold)window.__gitRace.requested=true;
        return hold?1200:0;
      };
      document.querySelector('.workspace-row button[title="tracked0.txt"]').click();
    });
    await until(()=>page.evaluate(()=>window.__gitRace.requested),'diff antiguo iniciado',5000);
    await click('#workbench [role="tab"]','Cambios');
    await until(()=>page.evaluate(()=>!!document.querySelector('.workspace-row button[title="tracked1.txt"]')),'lista Git',5000);
    await page.evaluate(()=>document.querySelector('.workspace-row button[title="tracked1.txt"]').click());
    await until(()=>page.evaluate(()=>window.__DUOVRA_NATIVE_QA_IPC__.events.some(e=>e.command==='workspace_git_diff'&&e.args.path==='tracked0.txt'&&e.phase==='settled')&&[...document.querySelectorAll('#workbench .diff-view')].some(e=>e.getClientRects().length>0&&e.textContent.includes('after 1'))),'diff obsoleto descartado',8000);
    assert(!await page.evaluate(()=>[...document.querySelectorAll('#workbench .diff-view')].some(e=>e.getClientRects().length>0&&e.textContent.includes('after 0'))));
    measure.staleResponseDiscarded=true;
    assert(!(await invoke('workspace_git_diff',{projectId:'qa-project',path:'tracked1.txt',scope:'unstaged'})).diff.includes('new 3999'));
    git(['add','tracked1.txt']);
    assert.equal((await invoke('workspace_git_diff',{projectId:'qa-project',path:'tracked1.txt',scope:'unstaged'})).diff,'');
    assert((await invoke('workspace_git_diff',{projectId:'qa-project',path:'tracked1.txt',scope:'staged'})).diff.includes('after 1'));
    await click('#workbench [role="tab"]','Cambios');
    await page.evaluate(()=>document.querySelector('[aria-label="Actualizar Git"]').click());
    await until(()=>page.evaluate(()=>document.querySelector('.git-section:not([data-untracked]) .git-count')?.textContent?.trim()==='4'&&document.querySelector('.workspace-group[aria-label="Preparados (staged)"] h5')?.textContent.includes('1')),'Git actualizado tras preparar el archivo',15000);
    git(['add','new/0000.txt']);
    await page.evaluate(()=>document.querySelector('[aria-label="Actualizar Git"]').click());
    await until(()=>page.evaluate(()=>document.querySelector('.git-section:not([data-untracked]) .git-count')?.textContent?.trim()==='5'&&document.querySelector('.git-section[data-untracked] .git-count')?.textContent?.trim()==='995'),'DX-16 transición 5/995',15000);
    const focused = await invoke('workspace_git_status', {projectId:'qa-project',untracked:null,statusPaths:['new/0000.txt','new/0001.txt']});
    assert.deepEqual(focused.entries.map(({path,index,worktree})=>[path,index,worktree]), [['new/0000.txt','A','.'],['new/0001.txt','.','?']]);
    measure.afterStagingNew={tracked:5,untracked:995,unique:1000,focused:focused.entries};
    await page.evaluate(()=>document.querySelector('.git-section:not([data-untracked])')?.scrollIntoView({block:'start'}));
    v.git=measure;await shot('git-4-996');
  });
}
