import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const phase6b=process.argv.includes('--phase6b');
const root=process.cwd(),out=resolve(root,phase6b?'output/qa/phase6b':'output/qa/phase5');mkdirSync(out,{recursive:true});
writeFileSync(resolve(out,'fixture.html'),'<!doctype html><html lang="es"><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>Duovra · QA Fase 5</title></head><body><script type="module" src="/scripts/qa/phase5-fixtures.tsx"></script></body></html>');
const server=await createServer({root,envDir:false,server:{host:'127.0.0.1',port:14738,strictPort:true,hmr:false,open:false,fs:{allow:[root,realpathSync(resolve(root,'node_modules'))]}}});
const results=[],errors=[];let browser;
const report={sha:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()!=='',runtime:'Chromium frontend fixtures; no Windows native claim',browserPlugin:'Browser plugin not available',results,errors};
try{
 await server.listen();browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run']});
 const page=await browser.newPage({viewport:{width:1000,height:720},reducedMotion:'reduce'});
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto('http://127.0.0.1:14738/output/qa/'+(phase6b?'phase6b':'phase5')+'/fixture.html');await page.waitForFunction(()=>!!document.querySelector('style'));
 assert.equal(await page.title(),'Duovra · QA Fase 5');
 const fixture=(fn,arg)=>page.evaluate(async({source,arg})=>{const f=await import('/scripts/qa/phase5-fixtures.tsx');return new Function('f','arg',`return (${source})(f,arg)`)(f,arg);},{source:fn.toString(),arg});
 const mount=(kind,n=8000,mode='')=>fixture((f,[kind,n,mode])=>f.mount(kind,n,mode),[kind,n,mode]);
 const check=async(name,fn)=>{const data=await fn();results.push({name,data});console.log('PASS '+name);};
 for(const n of [10,8000])await check('DX-09 · Tab/Shift+Tab diff '+n,async()=>{
  await mount('diff',n);const region=page.getByRole('region',{name:'Líneas del diff'});await region.waitFor();
  if(n===8000){await region.focus();const before=await region.evaluate(e=>e.scrollTop);await page.keyboard.press('Tab');assert.equal(await page.locator('#after').evaluate(e=>e===document.activeElement),true);assert.equal(await region.evaluate(e=>e.scrollTop),before);await region.focus();await page.keyboard.press('Shift+Tab');assert.equal(await page.getByRole('button',{name:'Seleccionar texto completo'}).evaluate(e=>e===document.activeElement),true);assert.equal(await region.evaluate(e=>e.scrollTop),before);
   const rows=await page.locator('[data-diff-row]').count();assert(rows<60);await region.evaluate(e=>e.scrollTop=e.scrollHeight);await page.locator('[data-diff-row="8000"]').waitFor();await page.getByRole('button',{name:'Seleccionar texto completo'}).click();assert.equal((await page.getByRole('textbox',{name:'Texto completo del diff'}).inputValue()).split('\n').length,8001);return{domRows:rows,lastRow:8000,accessibleTextLines:8001};}
  await page.locator('#before').focus();await page.keyboard.press('Tab');assert.equal(await page.locator('#after').evaluate(e=>e===document.activeElement),true);await page.keyboard.press('Shift+Tab');assert.equal(await page.locator('#before').evaluate(e=>e===document.activeElement),true);return{domRows:await page.locator('[data-diff-row]').count()};
 });
 if (!phase6b) {
 await check('DX-09 · controles en límites de ventana',async()=>{
  await mount('buttons');const region=page.getByRole('region',{name:'Lista QA'});await region.waitFor();let last=await region.locator('button').last().getAttribute('id');await page.locator('#'+last).focus();await page.keyboard.press('Tab');await page.waitForFunction(id=>document.activeElement?.id===id,'row-'+(Number(last.split('-')[1])+1));
  await region.evaluate(e=>e.scrollTop=79*30);await page.locator('#row-79').focus();await page.keyboard.press('Tab');assert.equal(await page.locator('#after').evaluate(e=>e===document.activeElement),true);
  const first=await region.locator('button').first().getAttribute('id');await page.locator('#'+first).focus();await page.keyboard.press('Shift+Tab');await page.waitForFunction(id=>document.activeElement?.id===id,'row-'+(Number(first.split('-')[1])-1));return{forwardFrom:last,backwardFrom:first};
 });
 await check('DX-10 · errores y reintentos por ámbito, no repo y respuestas tardías',async()=>{
  await mount('git',0,'tracked-error');await page.getByText('996 rutas afectadas',{exact:false}).waitFor();let calls=await fixture(f=>f.metrics.calls);assert(calls.some(c=>c.args.untracked));
  await fixture(f=>{f.metrics.mode='';});await page.getByRole('button',{name:'Reintentar seguidos'}).click();await page.getByText('1000 rutas afectadas',{exact:true}).waitFor();
  await mount('git',0,'new-error');await page.getByText('fallo-nuevos',{exact:false}).first().waitFor();assert((await page.locator('.workspace-scroll').textContent()).includes('Seguidos con cambios · 4'));await fixture(f=>{f.metrics.mode='';});await page.getByRole('button',{name:'Reintentar sin seguimiento'}).click();await page.getByText('1000 rutas afectadas',{exact:true}).waitFor();
  await mount('git',0,'no-repo');await page.getByText('La carpeta no pertenece a un repositorio Git.').waitFor();calls=await fixture(f=>f.metrics.calls);assert.equal(calls.length,1);
  await mount('git');await page.getByText('1000 rutas afectadas',{exact:true}).waitFor();await page.locator('#project-late').click();await page.waitForTimeout(100);await page.locator('#project-q').click();await page.getByRole('heading',{name:'q',exact:true}).waitFor();await fixture(f=>f.metrics.releases.splice(0).forEach(r=>r()));await page.waitForTimeout(100);assert.equal(await page.getByRole('heading',{name:'q',exact:true}).count(),1);return{independentRetries:true,lateProjectDiscarded:true,noRepoCalls:1};
 });
 await check('DX-05 · 20 imágenes fuera del viewport, concurrencia, originales y errores',async()=>{
  await mount('images');await page.waitForTimeout(150);assert.equal(await fixture(f=>f.metrics.calls.length),0);
  await page.locator('.tool-image').first().scrollIntoViewIfNeeded();await page.locator('.tool-image img').first().waitFor();await page.waitForTimeout(250);const m=await fixture(f=>({calls:f.metrics.calls,maximum:f.metrics.maximum}));assert(m.calls.length>0&&m.calls.length<20);assert(m.calls.every(c=>c.args.thumbnail===true));assert(m.maximum<=2);
  await page.locator('.tool-image-open').first().click();await page.locator('.tool-image-dialog img').waitFor();const expanded=await fixture(f=>f.metrics.calls.filter(c=>c.args.thumbnail===false).length);assert.equal(expanded,1);await page.keyboard.press('Escape');assert.equal(await page.locator('.tool-image-dialog').count(),0);
  await mount('images',0,'image-error');await page.locator('.tool-image').first().scrollIntoViewIfNeeded();await page.getByText('Imagen no disponible',{exact:false}).first().waitFor();await fixture(f=>{f.metrics.mode='';});await page.getByRole('button',{name:'Reintentar',exact:true}).first().click();await page.locator('.tool-image img').first().waitFor();return{offscreenIpc:0,nearbyThumbnailIpc:m.calls.length,maximum:m.maximum,originalsOnExpand:expanded,errorRetry:true};
 });
 await check('DX-02 · desmontaje de nota y recuperación visible',async()=>{
  await fixture(f=>f.select());await mount('note');await page.getByRole('textbox',{name:'Nota para el agente'}).fill('Nota conservada');await page.locator('#conv-d').click();assert.equal(await page.getByRole('textbox',{name:'Nota para el agente'}).count(),0);await page.locator('#conv-c').click();assert.equal(await page.getByRole('textbox',{name:'Nota para el agente'}).inputValue(),'Nota conservada');await fixture(f=>f.select(2,2));await page.getByText('Nota recuperada',{exact:true}).waitFor();assert((await page.locator('#fixture').textContent()).includes('Nota conservada'));return{noteRecovered:true};
 });
 await check('DX-11/12 · un control, teclado y destino normalizado',async()=>{
  await mount('links');const control=page.getByRole('button',{name:'Archivo',exact:true});assert.equal(await control.locator('button,a').count(),0);await control.focus();await page.keyboard.press('Enter');const tab=await page.evaluate(async()=>{const{useStore}=await import('/src/state/store.ts');return useStore.getState().panel.tabs.at(-1);});assert.equal(tab.payload.path,'other.md');assert.equal(tab.payload.line,7);assert.equal(await page.locator('button button,a button,button a').count(),0);return{path:tab.payload.path,line:tab.payload.line};
 });
 await check('DX-06 · SVG textual pasa exclusivamente por el saneador estático',async()=>{const svg=await fixture(f=>f.svgProbe());assert.equal(svg.count,1);assert(svg.source.includes('<rect'));assert(!/script|onload|https:|file:/.test(svg.source));return svg;});
 await check('DX-14 · pausa solicitada, recuperación, pausa efectiva y reanudación ES/EN',async()=>{
  await mount('duo');await page.getByRole('button',{name:'Pausar',exact:true}).click();await page.getByText('Se pausará al terminar esta fase',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Pausar',exact:true}).count(),0);
  await mount('duo',0,'recover');await page.getByText('Se pausará al terminar esta fase',{exact:true}).waitFor();await fixture(f=>f.locale('en'));await page.getByText('Will pause when this phase ends',{exact:true}).waitFor();await fixture(f=>{f.locale('es');f.updateDuo({state:'paused',pauseRequested:false,resume:'review',currentPhase:null});});await page.getByText('En pausa',{exact:true}).waitFor();assert.equal(await page.getByText('Se pausará al terminar esta fase',{exact:true}).count(),0);return{requested:true,recovered:true,paused:true,translations:true};
 });
 } else {
  await check('F6-06 · preparar entre consultas y reintentar un solo ámbito',async()=>{
   await mount('git',0,'f6-tracked-error');
   await page.getByText('996 rutas afectadas',{exact:false}).waitFor();
   await fixture(f=>{f.metrics.mode='f6-staged';f.metrics.staged=true;});
   await page.getByRole('button',{name:'Reintentar seguidos'}).click();
   await page.getByText('1000 rutas afectadas',{exact:true}).waitFor();
   const text=await page.locator('.workspace-view').textContent();
   assert.match(text,/Seguidos con cambios\s*·\s*5/);assert.match(text,/Sin seguimiento\s*·\s*995/);
   assert.equal((await fixture(f=>f.metrics.calls)).filter(c=>c.args.untracked===true).length,1);
   await mount('git',0,'f6-new-error');
   await page.getByRole('button',{name:'Reintentar sin seguimiento'}).waitFor();
   await fixture(f=>{f.metrics.mode='f6-staged';});
   await page.getByRole('button',{name:'Reintentar sin seguimiento'}).click();
   await page.getByText('1000 rutas afectadas',{exact:true}).waitFor();
   assert.equal((await fixture(f=>f.metrics.calls)).filter(c=>c.args.untracked===false).length,1);
   return {tracked:5,untracked:995,unique:1000,independentRetries:true};
  });
  await check('F6-06 · el otro ámbito sigue en vuelo y el conflicto se reconcilia',async()=>{
   await mount('git',0,'f6-tracked-error-hold-new');
   await page.waitForFunction(async()=> (await import('/scripts/qa/phase5-fixtures.tsx')).metrics.releases.length===1);
   await fixture(f=>{f.metrics.mode='f6-staged';f.metrics.staged=true;});
   await page.getByRole('button',{name:'Reintentar seguidos'}).click();
   await page.waitForFunction(()=>/Seguidos con cambios\s*·\s*5/.test(document.querySelector('.workspace-view')?.textContent));
   assert.equal((await fixture(f=>f.metrics.calls)).filter(c=>c.args.untracked===true).length,1);
   await fixture(f=>{f.metrics.releases.splice(0).forEach(release=>release());});
   await page.getByText('1000 rutas afectadas',{exact:true}).waitFor();
   await page.waitForFunction(()=>/Sin seguimiento\s*·\s*995/.test(document.querySelector('.workspace-view')?.textContent));
   const focused=(await fixture(f=>f.metrics.calls)).filter(c=>Array.isArray(c.args.statusPaths));
   assert.deepEqual(focused.map(c=>c.args.statusPaths),[['note.txt']]);
   return {unique:1000,focused:'note.txt',untrackedReads:1};
  });
  await check('F6-06 · respuesta tardía al cambiar de proyecto',async()=>{
   await mount('git');
   await page.getByText('1000 rutas afectadas',{exact:true}).waitFor();
   await page.locator('#project-late').click();
   await page.waitForFunction(async()=> (await import('/scripts/qa/phase5-fixtures.tsx')).metrics.releases.length===1);
   await page.locator('#project-q').click();
   const heading=page.getByRole('heading',{name:'q',exact:true});
   await heading.waitFor();
   await fixture(f=>{f.metrics.releases.splice(0).forEach(release=>release());});
   await page.waitForTimeout(100);
   assert.equal(await heading.count(),1);
   assert.equal(await page.getByRole('heading',{name:'late',exact:true}).count(),0);
   return {staleProjectDiscarded:true};
  });
  await check('F6-02 · salir y volver al viewport con IPC en vuelo',async()=>{
   await mount('images',0,'held');
   const first=page.locator('.tool-image').first();
   await first.scrollIntoViewIfNeeded();
   await page.waitForFunction(async()=> (await import('/scripts/qa/phase5-fixtures.tsx')).metrics.calls.some(c=>c.args.id==='img-0-0'));
   await page.locator('#fixture').evaluate(e=>e.scrollTop=0);
   await page.waitForTimeout(150);
   await first.scrollIntoViewIfNeeded();
   await page.waitForTimeout(150);
   await fixture(f=>{f.metrics.mode='';f.metrics.releases.splice(0).forEach(release=>release());});
   await first.locator('img').waitFor();
   const calls=await fixture(f=>f.metrics.calls.filter(c=>c.args.id==='img-0-0').length);
   assert.equal(calls,1);
   return {thumbnailReads:calls};
  });
  await check('F6-07 · miniaturas enlazadas, teclado y destino único',async()=>{
   await mount('linked-images');
   const image=page.getByRole('button',{name:'Miniatura',exact:true});
   const web=page.getByRole('link',{name:'Web',exact:true});
   await image.waitFor();
   await page.locator('#before').focus();await page.keyboard.press('Tab');
   assert(await image.evaluate(e=>document.activeElement===e));
   await page.keyboard.press('Tab');assert(await web.evaluate(e=>document.activeElement===e));
   await page.keyboard.press('Tab');assert(await page.getByRole('button',{name:'Suelta',exact:true}).evaluate(e=>document.activeElement===e));
   assert.equal(await page.getByRole('button',{name:'Denegada',exact:true}).count(),0);
   await image.focus();await page.keyboard.press('Enter');
   const tabs=await page.evaluate(async()=> (await import('/src/state/store.ts')).useStore.getState().panel.tabs);
   assert.equal(tabs.length,1);assert.equal(tabs[0].payload.path,'other.md');
   assert.equal(await page.locator('button button,a button,button a').count(),0);
   return {activations:tabs.length,destination:tabs[0].payload.path};
  });
 }
 assert.deepEqual(errors,[]);await page.screenshot({path:resolve(out,'frontend.png')});report.status='passed';
}catch(error){report.status='failed';report.error=String(error);throw error;}
finally{writeFileSync(resolve(out,'frontend-results.json'),JSON.stringify(report,null,2));await browser?.close();await server.close();}
