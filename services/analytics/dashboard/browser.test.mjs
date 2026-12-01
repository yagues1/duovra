// Smoke local exclusivamente sintético. No usa perfiles, cuentas o red externos.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {parseRange,earliestDay} from '../contract.mjs';
import {unavailableStats} from './stats.test-data.mjs';

const type={html:'text/html',mjs:'text/javascript',js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',webmanifest:'application/manifest+json'};
const allowed=new Set(['index.html','styles.css','app.mjs','model.mjs','i18n.mjs','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png','sw.js']);
let authorized=true;
let fixture='mixed';
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/auth/logout'){authorized=false;res.writeHead(200,{'Content-Type':'text/html','Clear-Site-Data':'"cache", "cookies", "storage"'});res.end('<h1 id="signed-out">Signed out</h1>');return;}
  if(url.pathname==='/api/v1/stats'){
    if(!authorized){res.writeHead(403);res.end();return;}
    const range=parseRange(url);
    if(!range){res.writeHead(400);res.end();return;}
    if(fixture!=='mixed'){
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify(unavailableStats(range,fixture==='empty')));
      return;
    }
    const metrics=[{metric:'opens',key:'total',value:null,suppressed:true},{metric:'messages',key:'total',value:23},{metric:'startup_ms',key:'total',value:null,samples:20,counts:[0,20,0,0,0,0,0,0,0]},{metric:'cpu_percent',key:'backend',value:null,samples:20,counts:[20,0,0,0,0,0,0,0,0]},{metric:'active_installations',key:'day',value:3}];
    const series=metrics.flatMap(row=>[range.from,range.to].filter((d,i,a)=>a.indexOf(d)===i).map(day=>({day,...row})));
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({range,metrics,series,activeInstallations:3,activeSeries:[{day:range.to,value:3}],activeMonths:[],threshold:3,versions:['1.0.12'],githubDownloads:null,retention:{liveDays:82,earliestDay:earliestDay()}}));return;
  }
  const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
  if(!allowed.has(name)){res.writeHead(404);res.end();return;}
  try{res.setHeader('Content-Type',type[name.split('.').pop()]);res.end(await readFile(new URL('dist/'+name,import.meta.url)));}
  catch{res.writeHead(500);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.DUOVRA_QA_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-extensions','--renderer-process-limit=1']});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'allow'});
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const page=await context.newPage();const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);await page.locator('#dashboard').waitFor({state:'visible'});
  assert.equal(await page.locator('#dashboard .number').first().textContent(),'No disponible');
  const cardValues=()=>page.locator('#cards .number').allTextContents();
  assert.ok((await cardValues()).includes('Datos insuficientes'));
  assert.ok((await cardValues()).includes('Sin datos'));
  assert.match(await page.locator('#chart-state').textContent(),/Datos insuficientes/);
  assert.equal(await page.locator('#tab-overview').getAttribute('aria-selected'),'true');
  assert.equal(await page.locator('.tabs').evaluate(el=>getComputedStyle(el).position),'fixed');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.locator('#tab-performance').click();
  assert.match(await page.locator('#breakdowns').textContent(),/P95/);
  assert.equal(await page.locator('#period option[value="24h"]').count(),0,'sin filtro horario');
  await page.locator('#period').selectOption('7');
  await page.locator('#filters button').click();await page.locator('#dashboard').waitFor({state:'visible'});
  assert.equal(await page.locator('#chart-rows tr').count(),7);
  await page.locator('#compare').selectOption('previous');
  await page.locator('#filters button').click();await page.locator('#dashboard').waitFor({state:'visible'});
  assert.match(await page.locator('#cards').textContent(),/0\s*%/);
  await page.locator('#language').selectOption('en');
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  await page.locator('#tab-overview').click();
  assert.ok((await cardValues()).includes('Insufficient data'));
  assert.ok((await cardValues()).includes('No data'));
  assert.equal(await page.evaluate(async()=>('caches' in self?(await caches.keys()).length:0)),0);
  for(const [state,text] of [['suppressed','Datos insuficientes'],['empty','Sin datos']]){
    fixture=state;
    await page.reload();await page.locator('#dashboard').waitFor({state:'visible'});
    await page.locator('#language').selectOption('es');
    const values=await cardValues();
    assert.equal(values.filter(value=>value===text).length,3);
    assert.match(await page.locator('#chart-state').textContent(),new RegExp(text));
  }
  await page.locator('#logout').click();await page.locator('#signed-out').waitFor({state:'visible'});
  assert.equal(new URL(page.url()).pathname,'/auth/logout');
  // Tras cerrar sesión, volver al panel no muestra datos: la API responde 403 y aparece el aviso.
  await page.goto(origin);await page.locator('#auth').waitFor({state:'visible'});
  assert.equal(await page.locator('#cards').textContent(),'');
  assert.equal(await page.locator('#dashboard').isVisible(),false);
  assert.equal(await page.evaluate(async()=>('caches' in self?(await caches.keys()).length:0)),0);
  assert.deepEqual(errors,[]);
  await context.close();
  console.log('Dashboard smoke: mobile, daily filters, comparison, percentiles, ES/EN, no cache and logout passed (synthetic).');
}finally{
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
