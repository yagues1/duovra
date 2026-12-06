// Una pasada frontend focalizada. No acredita capacidades nativas ni proveedores reales.
import assert from 'node:assert/strict';
import { prepareBaseline } from './daily-baseline.mjs';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
const root=process.cwd(), out=resolve(root,'output/qa/daily'); mkdirSync(out,{recursive:true});
prepareBaseline(root,out);
const server=await createServer({root,envDir:false,cacheDir:resolve(out,'vite-cache'),server:{host:'127.0.0.1',port:14737,strictPort:true,hmr:false,open:false,fs:{allow:[root,realpathSync(resolve(root,'node_modules'))]}}});
const results=[]; let browser;
const filter=process.argv.find(a=>a.startsWith('--filter='))?.slice(9);
assert(!filter||/^[a-z]+$/i.test(filter));
const report=resolve(out,filter?'frontend-'+filter.toLowerCase()+'-results.json':'frontend-results.json');
const check=async(name,fn)=>{if(filter&&!name.toLowerCase().includes(filter.toLowerCase()))return;const data=await fn();results.push({name,data});console.log('PASS '+name);};
try {
  await server.listen(); browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run']});
  const context=await browser.newContext({viewport:{width:760,height:520},reducedMotion:'reduce',serviceWorkers:'block'});
  await context.route('**/*',route=>{const u=new URL(route.request().url());return u.origin==='http://127.0.0.1:14737'||['data:','blob:','about:'].includes(u.protocol)?route.continue():route.abort();});
  const page=await context.newPage(); const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:14737/?mock&duo=completed&lang=es');await page.locator('.composer-input').waitFor();
  const state=(fn,arg)=>page.evaluate(async({source,arg})=>{const{useStore}=await import('/src/state/store.ts');const{useLivePreview}=await import('/src/state/livePreview.ts');const{useDuo}=await import('/src/state/duo.ts');return new Function('s','lp','duo','arg',`return (${source})(s,lp,duo,arg)`)(useStore,useLivePreview,useDuo,arg);},{source:fn.toString(),arg});
  await check('Señalar: nota, captura opcional, retirada, cancelación y borrador',async()=>{
    await page.locator('.composer-input').fill('Borrador previo');
    const select=()=>state((s,lp)=>{
      const conv=s.getState().conversations.find(c=>c.id===s.getState().activeConversationId);
      const info={tag:'button',id:null,classes:['submit'],text:'Registrarse',selector:'button.submit',unique:true,attrs:{},styles:{},html:'<button>Registrarse</button>',rect:{x:1,y:1,width:100,height:30},viewport:{width:760,height:520,dpr:1},hasParent:false,hasChild:false,frameworks:[],component:null,source:null,url:'http://localhost:3000/'};
      const p=lp.getState();p.setLive({space:conv.projectId,alive:true,instance:'daily-preview',document:1,inspecting:false});p.setLive({space:conv.projectId,alive:true,instance:'daily-preview',document:1,inspecting:true});p.prepareNote(conv.projectId,'daily-preview',1,info);
    });
    await select();await page.locator('.lp-note textarea').fill('Se corta en móvil');assert.equal(await page.locator('.lp-note input').isChecked(),false);
    await page.getByRole('button',{name:'Añadir al chat',exact:true}).click();assert.equal(await page.locator('.composer-input').inputValue(),'Borrador previo');assert.equal(await page.locator('.lp-ref').count(),1);
    await page.locator('.lp-ref button').click();await select();await page.locator('.lp-note input').check();await page.getByRole('button',{name:'Previsualizar captura'}).click();await page.locator('.lp-note-capture img').waitFor();
    assert.equal(await page.getByRole('button',{name:'Añadir al chat',exact:true}).isEnabled(),false);await page.locator('.lp-note-capture input').check();await page.getByRole('button',{name:'Añadir al chat',exact:true}).click();assert.equal(await page.locator('.lp-ref').count(),1);
    await page.locator('.lp-ref button').click();await select();await page.getByRole('button',{name:'Cancelar selección'}).click();assert.equal(await page.locator('.lp-note').count(),0);
    await select();await state((s,lp)=>{const c=s.getState().conversations.find(c=>c.id===s.getState().activeConversationId);lp.getState().setLive({space:c.projectId,alive:true,instance:'daily-preview',document:2});});assert.equal(await page.locator('.lp-note').count(),0);
    return {draft:await page.locator('.composer-input').inputValue()};
  });
  await check('Selector Duo: altura básica, responsables, modo rápido y avanzado con teclado',async()=>{
    await state(s=>{const c=s.getState().activeConversationId;s.setState(st=>({conversations:st.conversations.map(x=>x.id===c?{...x,workModes:{...x.workModes,duo:'on'}}:x)}));});
    await page.locator('.duo-btn').click();await page.locator('.duo-role-capsule').waitFor();
    const basic=await page.locator('.duo-menu').boundingBox();const before=await page.evaluate(async()=>(await import('/output/qa/daily/baseline.tsx')).measure('config'));assert(before.height>basic.height+80,JSON.stringify({before,basic}));assert(basic.height<250,JSON.stringify(basic));assert.equal(await page.locator('.duo-role-capsule button').count(),3);
    await page.locator('.duo-role-capsule button').first().focus();await page.keyboard.press('Enter');await page.locator('.duo-config-expanded').waitFor();assert.equal(await state(s=>s.getState().settings['duo.architect'].agent),'codex');
    await page.locator('.duo-role-capsule button').nth(1).click();await page.getByRole('combobox',{name:'Permisos de Claude Code',exact:true}).waitFor();assert.equal(await state(s=>s.getState().settings['duo.builder'].agent),'claude');
    await page.getByRole('button',{name:'Avanzado',exact:true}).click();assert.equal(await page.locator('.duo-config-expanded').count(),0);
    await state((s,lp,duo)=>duo.getState().setModality(s.getState().activeConversationId,'quick'));assert.equal(await page.locator('.duo-role-capsule button').count(),2);
    await page.screenshot({path:resolve(out,'duo-selector-760.png')});await page.keyboard.press('Escape');return {basicHeight:basic.height,original:before};
  });
  await check('Duo: objetivo parcial una vez, revisión independiente y respuestas completas',async()=>{
    await state((s,lp,duo)=>{const cid=s.getState().activeConversationId;const view=structuredClone(duo.getState().byConversation[cid][0]);view.run.state='incomplete';view.run.summary.goal='partial';view.run.summary.requirements=[{id:'AC1',status:'partial'}];view.phases.at(-1).contract.verdict='approved_with_notes';duo.getState().upsert({...view,run:{...view.run,revision:view.run.revision+1}});});
    const card=page.locator('.duo-card');await card.getByText('Objetivo parcialmente cumplido',{exact:true}).waitFor();assert.equal(await card.getByText('Objetivo parcialmente cumplido',{exact:true}).count(),1);await card.getByText('Revisión aprobada con observaciones no bloqueantes',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:/Ver respuesta completa|Contraer respuesta/}).count(),0);
    assert(await page.locator('.turn[data-agent="claude"] .turn-prose').count()>0);assert(await page.locator('.turn[data-agent="codex"] .turn-prose').count()>0);
    const height=(await card.boundingBox()).height;const original=await page.evaluate(async()=>(await import('/output/qa/daily/baseline.tsx')).measure('progress'));assert(height<original.height*.75,JSON.stringify({height,original}));await page.screenshot({path:resolve(out,'duo-progreso-760.png')});return {height,original};
  });
  await check('Imágenes: tarjeta directa, mismo contenido ampliado y foco restituido',async()=>{
    await state(s=>{const cid=s.getState().activeConversationId;s.setState(st=>({messages:{...st.messages,[cid]:(st.messages[cid]??[]).map((m)=>m.id===(st.messages[cid]??[]).find(x=>x.role==='assistant')?.id?{...m,items:[{id:'image-operation',kind:'tool',status:'completed',tool:'fixture/render',artifacts:[{id:'fixture-image',mime:'image/png',width:24,height:16,provenance:'tool'}]}]}:m)}}));});
    await page.locator('.tool-image img').waitFor();const src=await page.locator('.tool-image img').getAttribute('src');await page.locator('.tool-image-open').click();assert.equal(await page.locator('.tool-image-dialog img').getAttribute('src'),src);await page.keyboard.press('Escape');assert.equal(await page.locator('.tool-image-open').evaluate(e=>e===document.activeElement),true);
    await page.screenshot({path:resolve(out,'imagen-760.png')});
  });
  await check('Streaming: las respuestas siguen visibles sin desplazar una lectura anterior',async()=>{
    await page.locator('.chat-scroll').evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll'));});
    await state(s=>{const cid=s.getState().activeConversationId;const m=s.getState().messages[cid].filter(m=>m.role==='assistant').at(-1);s.setState(st=>({runs:{...st.runs,[cid]:{runId:'stream-fixture',conversationId:cid,messageId:m.id,agent:m.agent,model:m.model,items:[{id:'stream-text',kind:'text',status:'running',text:'Respuesta visible durante la generación. '.repeat(60)}],usage:null,approvals:[],startedAt:Date.now()}}}));});
    await page.waitForTimeout(300);assert.equal(await page.locator('.chat-scroll').evaluate(e=>e.scrollTop),0);assert(await page.locator('.turn[data-status="running"] .turn-prose').isVisible());await state(s=>s.setState({runs:{}}));
  });
  await check('Actividad: barra y recuentos directos, actualizados y sin desplegable',async()=>{
    await state(s=>{const cid=s.getState().activeConversationId;const target=s.getState().messages[cid].filter(m=>m.role==='assistant').at(-1).id;s.setState(st=>({messages:{...st.messages,[cid]:st.messages[cid].map(m=>m.id===target?{...m,items:Array.from({length:10},(_,i)=>({id:'op'+i,kind:'tool',status:'completed',tool:i<4?'Read':'Grep',input:{file_path:'fixture.ts',pattern:'fixture'}}))}:m)},panel:{...st.panel,open:true,active:null}}));});
    await page.locator('.ap-composition .ap-bar').waitFor();assert.equal(await page.locator('details.ap-composition').count(),0);const legend=await page.locator('.ap-legend').innerText();assert(legend.includes('4 ')&&legend.includes('6 '),legend);
    await page.screenshot({path:resolve(out,'actividad-760.png')});await state(s=>s.getState().closePanel());
  });
  await check('Live Preview: Señalar y Diagnóstico conservan sus acciones',async()=>{
    await state((s,lp)=>{const c=s.getState().conversations.find(c=>c.id===s.getState().activeConversationId);lp.setState(st=>({open:{...st.open,[c.projectId]:true}}));s.getState().openPanel('preview');});
    await page.locator('.lp-tools').waitFor();await page.getByRole('button',{name:'Diagnóstico',exact:true}).click();assert.equal(await page.getByRole('button',{name:'Consola',exact:true}).count(),1);assert.equal(await page.getByRole('button',{name:'Red',exact:true}).count(),1);await page.getByRole('button',{name:'Consola',exact:true}).click();await page.getByText('Sin mensajes de consola.',{exact:true}).waitFor();await state(s=>s.getState().closePanel());
  });
  await check('Datos: dos superficies, reflujo, acciones y traducción en ventana pequeña',async()=>{
    await state(s=>s.getState().setView('settings','data'));await page.getByRole('heading',{name:'Datos y privacidad',exact:true}).waitFor();
    assert.equal(await page.locator('.settings-content > .settings-group').count(),2);
    await page.getByRole('button',{name:'Configurar',exact:true}).click();await page.getByRole('button',{name:'Gestionar',exact:true}).click();await page.getByRole('button',{name:'Ver registro',exact:true}).click();
    const overflow=await page.locator('.settings-content').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));assert(overflow.scroll<=overflow.width+1,JSON.stringify(overflow));
    await page.screenshot({path:resolve(out,'datos-760-es.png')});
    await page.evaluate(async()=>{(await import('/src/i18n/index.ts')).setLocale('en');});await page.getByRole('heading',{name:'Data and privacy',exact:true}).waitFor();assert(await page.getByRole('button',{name:'Create report',exact:true}).isEnabled());
    await page.screenshot({path:resolve(out,'datos-760-en.png')});await page.keyboard.press('Escape');
  });
  assert.deepEqual(errors,[]);
  assert(results.length>0,'Ningún recorrido coincide con el filtro');
  writeFileSync(report,JSON.stringify({status:'passed',mode:'frontend-fixtures',filter,results},null,2));
} catch(e) {writeFileSync(report,JSON.stringify({status:'failed',error:String(e),results},null,2));throw e;}
finally {await browser?.close();await server.close();}
