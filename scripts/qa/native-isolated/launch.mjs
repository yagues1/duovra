// Solo se ejecuta desde el lanzador PowerShell con preflight propio y reciente.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync, realpathSync, unlinkSync, copyFileSync } from 'node:fs';
import { resolve, dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
import { freemem, tmpdir, homedir } from 'node:os';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { validateTicket } from '../visual-stage-c/isolation.mjs';
import { launchSpec, authorizePage, activatePage, validateProof, monitorPhase, startupBurst, origin } from './contract.mjs';
import { connectBridge } from './bridge.mjs';
import { assertProviderRun } from './provider-oracle.mjs';
import { finalStatus } from './cleanup-contract.mjs';
import { advanceWatchdog } from '../managed-watchdog.mjs';
import { phase6dNative } from './phase6d.mjs';
import { v1017Steps } from './v1017.mjs';
import { phase3Steps } from './phase3.mjs';
import { v1016Steps } from './v1016.mjs';
import { phase5Reopen } from './phase5-reopen.mjs';

const here=dirname(fileURLToPath(import.meta.url)), root=resolve(here,'../../..');
// Build QA: perfil debug sobre la caché incremental del worktree (mismas dependencias que la suite
// Rust); el binario acreditado se copia a una ruta propia que ninguna otra compilación escribe.
// Sin caché propia en el worktree se reutiliza la de 1.0.12 (mismas dependencias; nunca `cargo clean`).
const out=join(root,'output','qa','native-isolated'), ownTarget=join(root,'src-tauri','target');
const sharedTarget=resolve(root,'..','Duovra-1.0.12','src-tauri','target');
const target=!existsSync(ownTarget)&&existsSync(sharedTarget)?sharedTarget:ownTarget;
const built=join(target,'debug','duovra.exe'), exe=join(out,'bin','duovra-qa.exe'), buildProof=join(out,'build-proof.json');
const get=name=>process.argv.find(a=>a.startsWith('--'+name+'='))?.slice(name.length+3);
const ticket=resolve(get('preflight')??'missing'), mode=get('mode');
assert(process.platform==='win32'&&['build','run'].includes(mode),'QA: plataforma/modo inválido');
assert(dirname(ticket)===out&&/^preflight-\d{8}-\d{6}-\d{3}\.json$/.test(basename(ticket)),'QA: ticket ajeno');
const preflight=JSON.parse(readFileSync(ticket,'utf8').replace(/^\uFEFF/,''));
validateTicket(preflight,{root,parentPid:process.ppid});
const criticalFloor=mode==='build'?384:512;
assert(preflight.profile==='standard'&&preflight.operation===mode&&freemem()>=criticalFloor*1024**2,'QA: preflight incompatible o memoria crítica');
const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true}).trim();
// 1.0.16: rama de Clarity & Refinement sobre la base acreditada (main 4d2b3f9). La procedencia del
// binario la acredita el resumen de fuentes (sourceDigest) del build propio, no un commit fijo.
assert(git(['branch','--show-current'])==='feat/duovra-1.0.18','QA: worktree no autorizado');
execFileSync('git',['merge-base','--is-ancestor','359ac7a233dba95f4d13cb9240ef10597b46f5c3','HEAD'],{cwd:root,windowsHide:true});
assert(realpathSync(git(['rev-parse','--show-toplevel']))===realpathSync(root));
const hashFile=async path=>{
  const hash=createHash('sha256');
  for await(const part of createReadStream(path))hash.update(part);
  return hash.digest('hex');
};
const phase6d = process.env.DUOVRA_QA_PHASE6D === '1';
const sourceDigest=async()=>{
  const files=git(['ls-files','-co','--exclude-standard','--','src','src-tauri','scripts/qa/native-isolated','scripts/qa/workbench-geometry.mjs',...(phase6d?['scripts/qa/phase6c-fixtures.tsx','scripts/qa/phase6d-checks.mjs']:[]),'scripts/qa/execution-queue-agent.mjs','scripts/qa/daily-images.json','scripts/qa/visual-previews-content.mjs','scripts/qa/interactive-views-content.mjs','package.json','package-lock.json','tsconfig.json','vite.config.ts','index.html','public','assets']).split(/\r?\n/).filter(Boolean);
  const hash=createHash('sha256');
  for(const f of [...new Set(files)].sort()){hash.update(f+'\0');hash.update(await hashFile(join(root,f)));}
  return hash.digest('hex');
};
const evidence=resolve(get('session-evidence')??'missing');
assert(evidence===join(out,basename(ticket,'.json')+'-session.json'),'QA: evidencia de sesión ajena');
const result={mode,preflight:basename(ticket),supervisedPid:process.pid,startedAt:new Date().toISOString(),status:'starting',checks:[],cleanup:[]};
const persist=()=>writeFileSync(evidence,JSON.stringify({...result,status:'awaiting-supervisor',provisionalStatus:result.status},null,2));
persist();
let failPage=null, spawnedAt=0, child, monitor, monitorReader, browser, watchdog, cdpPort, trustedBrowser=false, lastSample=0, pressure=null, stopped=false;
const resourceLog=join(out,basename(evidence,'.json')+'-resources.jsonl');
function killOwned(proc) {
  if(!proc?.pid||proc.killed||proc.exitCode!==null||proc.signalCode!==null)return;
  // The outer Job Object terminates and accounts for all descendants.
  if(!proc.kill())throw Error('QA: no se pudo señalizar el proceso propio');
}
function abort(reason) {
  if(pressure)return;
  pressure=String(reason);
  try{killOwned(child);}catch(e){result.cleanup.push({name:'preventive-stop',ok:false,error:String(e)});}
}
let watchdogState=null;
function safe(floor=criticalFloor) {
  if(pressure)throw Object.assign(Error(pressure),{code:'QA_RESOURCE_STOP'});
  if(mode==='build'){
    // Igual que el arnés gestionado: aborto inmediato < 256 MiB o < 384 MiB sostenido 5 s, o sin supervisión.
    watchdogState=advanceWatchdog(watchdogState,{now:Date.now(),lastSample,freeMiB:freemem()/1024**2});
    if(watchdogState.reason){result.watchdog=watchdogState;abort(watchdogState.reason);throw Object.assign(Error(pressure),{code:'QA_RESOURCE_STOP'});}
    return;
  }
  if(!lastSample||Date.now()-lastSample>15000||freemem()<floor*1024**2){
    abort('QA: recursos insuficientes o monitor sin muestra');
    throw Object.assign(Error(pressure),{code:'QA_RESOURCE_STOP'});
  }
}
async function until(fn,label,ms=15000) {
  const end=Date.now()+ms;
  while(Date.now()<end){safe();const value=await fn();if(value)return value;await delay(200);}
  throw Error('QA timeout: '+label);
}
async function exitOf(proc,ms=10000) {
  if(proc.exitCode!==null||proc.signalCode!==null)return;
  let timer;
  try{await Promise.race([new Promise(r=>proc.once('exit',r)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('QA: proceso no terminó')),ms);})]);}
  finally{clearTimeout(timer);}
}
async function step(name,fn){safe();const value=await fn();safe();result.checks.push({name,ok:true});persist();return value;}
try {
  // DUO-AUD-0090: perfil de supervisión explícito y derivado solo del modo. Run usa siempre el de
  // la aplicación; cada muestra debe declarar el perfil esperado o la sesión se detiene.
  const phase=monitorPhase(mode);
  result.monitorPhase=phase;
  monitor=spawn('powershell.exe',['-NoProfile','-NonInteractive','-File',resolve(here,'../visual-stage-c/monitor.ps1'),'-Preflight',ticket,'-Owner',String(process.pid),'-Phase',phase,...(phase==='run'?['-Continue']:[])],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  monitor.stderr.resume();
  monitorReader=createInterface({input:monitor.stdout});
  // Ventana del monitor en Run: la línea base del preflight y las muestras recientes.
  let recentSamples=[];
  monitorReader.on('line',line=>{
    if(stopped)return;
    try{const r=JSON.parse(line.replace(/^\uFEFF/,''));writeFileSync(resourceLog,JSON.stringify(r)+'\n',{flag:'a'});const previous=recentSamples.slice(-2);if(r.sample)recentSamples=[...recentSamples,r.sample].slice(-3);if(r.reason&&startupBurst(r,spawnedAt?Date.now()-spawnedAt:NaN,previous)){result.startupBursts=(result.startupBursts??0)+1;lastSample=Date.now();}else if(r.reason)abort(r.reason);else if(r.phase!==result.monitorPhase)abort('QA: perfil de supervisión inesperado');else if(Number.isFinite(r.sample?.AvailableMiB))lastSample=Date.now();else abort('QA: contador inválido');}
    catch(e){abort(e);}
  });
  monitor.on('error',abort);
  monitor.on('exit',()=>{if(!stopped)abort('QA: monitor terminó');});
  const initial=Date.now()+15000;while(!lastSample&&!pressure&&Date.now()<initial)await delay(100);
  safe();
  watchdog=setInterval(()=>{try{safe();}catch{}},1000);
  watchdog.unref();
  if(mode==='build') {
    // La prueba de procedencia anterior deja de ser válida antes de iniciar el build.
    if(existsSync(buildProof))unlinkSync(buildProof);
    const cli=join(root,'node_modules','@tauri-apps','cli','tauri.js');
    assert(existsSync(cli),'QA: dependencias compatibles no disponibles');
    const before=await sourceDigest();
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(ANTHROPIC_|OPENAI_|CLAUDE_|CODEX_|DUOVRA_|WEBVIEW2_|TAURI_SIGNING_|TAURI_CONFIG|STUDIO_REPORT_ENDPOINT|VITE_|NODE_OPTIONS)/i.test(k)));
    env.CARGO_TARGET_DIR=target;env.CARGO_BUILD_JOBS='1';env.CARGO_NET_OFFLINE='true';env.CARGO_PROFILE_DEV_DEBUG='0';
    // Mismo enlazador autocontenido que scripts/tauri.mjs para el toolchain GNU.
    env.PATH=join(homedir(),'.cargo','bin')+';'+(env.PATH??env.Path??'');delete env.Path;
    const sysroot=execFileSync('rustc',['--print','sysroot'],{env,encoding:'utf8',windowsHide:true}).trim();
    const linker=join(sysroot,'lib','rustlib','x86_64-pc-windows-gnu','bin','self-contained','x86_64-w64-mingw32-gcc.exe');
    if(existsSync(linker)){env.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=linker;env.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS='-C link-self-contained=yes';}
    if(existsSync(exe))unlinkSync(exe);
    child=spawn(process.execPath,[cli,'build','--debug','--no-bundle','--features','qa-isolation','--config',join(here,'tauri.conf.json'), ...(phase6d ? ['--config', JSON.stringify({
      build: {beforeBuildCommand: 'npm run build && node scripts/qa/native-isolated/phase6d-build.mjs'},
    })] : [])],{cwd:root,env,windowsHide:true,stdio:'inherit'});
    const exit=await new Promise((res,rej)=>{child.once('error',rej);child.once('exit',res);});
    safe();assert.equal(exit,0,'QA: build fallido');
    assert(existsSync(built)&&before===await sourceDigest(),'QA: fuente cambió durante build');
    mkdirSync(dirname(exe),{recursive:true});
    copyFileSync(built,exe);
    // Toolchain GNU: WebView2Loader.dll acompaña al ejecutable. Con MSVC (CI) el cargador va enlazado estáticamente.
    const loader=join(target,'debug','WebView2Loader.dll');if(existsSync(loader))copyFileSync(loader,join(dirname(exe),'WebView2Loader.dll'));
    result.buildCandidate={schema:1,feature:'qa-isolation',source:before,sha256:await hashFile(exe)};
    result.status='build-passed';
  } else {
    const build=JSON.parse(readFileSync(buildProof,'utf8'));
    assert(build.schema===1&&build.feature==='qa-isolation'&&build.source===await sourceDigest()&&build.sha256===await hashFile(exe),'QA: binario no acreditado por el build propio');
    assert(typeof build.session==='string'&&/^preflight-\d{8}-\d{6}-\d{3}-session\.json$/.test(build.session),'QA: build sin sesión supervisada');
    const buildSession=JSON.parse(readFileSync(join(out,build.session),'utf8'));
    assert(buildSession.status==='build-passed'&&buildSession.buildCandidate?.sha256===build.sha256&&buildSession.buildCandidate?.source===build.source&&buildSession.cleanup.some(e=>e.name==='job-object'&&e.ok===true),'QA: build sin limpieza acreditada');
    const socket=createServer();await new Promise((res,rej)=>{socket.once('error',rej);socket.listen(0,'127.0.0.1',res);});
    const port=socket.address().port;await new Promise((res,rej)=>socket.close(e=>e?rej(e):res()));
    cdpPort=port;
    const spec=launchSpec({temp:realpathSync(tmpdir()),node:realpathSync(process.execPath),port,parentEnv:process.env});
    // Solo Git para las lecturas reales de Workbench. No heredar PATH de las CLI personales.
    const gitExe=execFileSync('where.exe',['git.exe'],{encoding:'utf8',windowsHide:true}).trim().split(/\r?\n/)[0];
    assert(existsSync(gitExe)&&basename(gitExe).toLowerCase()==='git.exe');
    spec.env.PATH=dirname(realpathSync(gitExe));
    spec.env.DUOVRA_ISOLATED_QA_GIT=realpathSync(gitExe);
    assert(!existsSync(spec.root),'QA: raíz ya existente');
    safe();
    child=spawn(exe,[],{cwd:root,env:spec.env,windowsHide:true,stdio:['ignore','ignore','pipe']});
    spawnedAt=Date.now();
    child.once('error',abort);
    // Diagnóstico: código de salida temprano y últimas líneas de stderr (sin datos personales: perfil sintético).
    const appErr=[];child.stderr.on('data',d=>{appErr.push(String(d));if(appErr.length>40)appErr.shift();});
    child.once('exit',(code,signal)=>{result.appExit={code,signal,stderr:appErr.join('').slice(-4000)};});
    result.pid=child.pid;result.root=spec.root;result.nonce=spec.nonce;persist();
    const expected={...spec,pid:child.pid,executable:realpathSync(exe),node:realpathSync(process.execPath),git:realpathSync(gitExe)};
    const proofPath=join(spec.root,'attestation.json');
    await step('backend acredita antes de crear ventana',async()=>{
      const proof=await until(()=>existsSync(proofPath)?JSON.parse(readFileSync(proofPath,'utf8')):null,'attestation');
      validateProof(proof,{...expected,activated:false});
      result.attestation=proof;
    });
    // DUO-AUD-0047: puente CDP propio de la compilación QA (CallDevToolsProtocolMethod), no el puerto de
    // depuración remota, que WebView2 158 embebido no abre. Solo loopback y autenticado con el token.
    browser=await until(async()=>{if(result.appExit)throw Error('QA: la aplicación terminó antes del puente CDP');try{return await connectBridge(port,spec.activationToken,{timeout:2000});}catch{return null;}},'puente CDP propio',60000);
    result.cdpTransport='qa-bridge:CallDevToolsProtocolMethod';
    await until(async()=>{await browser.refresh();return browser.page.url().startsWith(origin+'/');},'documento QA cargado',20000);
    let page=await step('identidad nativa, bloqueo externo y activación previa a bootstrap',()=>activatePage(browser,expected,async page=>{
      trustedBrowser=true;
      await assert.rejects(page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('bootstrap')), /sesión sin acreditar/);
      await assert.rejects(page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('set_setting',{key:'ui.lastProjectId',value:'qa-project'})), /sesión sin acreditar/);
      assert(await page.evaluate(()=>window.open('about:blank')===null),'QA: ventana adicional no denegada');
      const blocked=await page.evaluate(async nonce=>{
        const url='https://duovra-qa.invalid/'+nonce;
        const violation=new Promise(resolve=>{
          const fn=e=>{if(e.effectiveDirective==='connect-src'&&new URL(e.blockedURI).origin==='https://duovra-qa.invalid'){document.removeEventListener('securitypolicyviolation',fn);resolve(true);}};
          document.addEventListener('securitypolicyviolation',fn);
          setTimeout(()=>{document.removeEventListener('securitypolicyviolation',fn);resolve(false);},2000);
        });
        let rejected=false;try{await fetch(url,{mode:'no-cors',signal:AbortSignal.timeout(1000)});}catch{rejected=true;}
        return rejected&&await violation;
      },spec.nonce);
      return blocked;
    }));
    failPage=page;
    const invoke=async(command,args={})=>{
      safe();await browser.refresh();assert.equal(await authorizePage(browser,{...expected,activated:true}),page);safe();
      return page.evaluate(([c,a])=>window.__TAURI_INTERNALS__.invoke(c,a),[command,args]);
    };
    const boot=await step('bootstrap aislado',()=>invoke('bootstrap'));
    assert(boot.qaMode==='fixture'&&boot.projects.length===1&&boot.projects[0].id==='qa-project'&&boot.accounts.length===4);
    const distribution=await invoke('distribution_info');
    assert(!distribution.reportingEnabled&&!distribution.updaterEnabled);
    const phase6b = process.env.DUOVRA_QA_PHASE6B === '1';
    const phase6c = process.env.DUOVRA_QA_PHASE6C === '1';
    const focused = (pattern) => phase6b || phase6c || phase6d ? (name, action) => pattern.test(name) ? step(name, action) : undefined : step;
    const geometryOnly = phase6d && process.env.DUOVRA_QA_PHASE6D_GEOMETRY === '1';
    if (process.argv.includes('--workbench')) {
      await phase3Steps({step:focused(/enlaces Markdown|resumen de 26|diff de 8|Git separado/),page,invoke,until,result,out,evidence,here});
    } else if (process.argv.includes('--daily')) {
      if (!geometryOnly) await v1017Steps({ step: focused(/arranque maximizado|imagen de |Señalar en WebView2|objetivo parcial|cuota experimental|Fase 6C/), page, invoke, until, result, out, evidence, here });
      if (phase6d) await phase6dNative({step,page,invoke,until,result,out,evidence,here,ensureRunning:safe,geometryOnly});
      const restart = async (abrupt) => {
        const previousPid = child.pid, previousToken = spec.activationToken;
        await browser.close(); browser=null; trustedBrowser=false;
        if (abrupt) killOwned(child);
        else {
          const output=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',join(here,'window.ps1'),'-TargetPid',String(previousPid),'-Action','Close'],{encoding:'utf8',windowsHide:true,timeout:15000});
          assert.equal(JSON.parse(output.trim()).posted,true);
        }
        await exitOf(child,20000);
        if (!abrupt) assert.equal(child.exitCode,0,'El cierre por WM_CLOSE debe terminar normalmente');
        result.cleanup.push({name:abrupt?'interrupted-app-exited':'closed-app-exited',ok:true,pid:previousPid});
        spec.activationToken=randomUUID(); spec.env.DUOVRA_ISOLATED_QA_RESUME=previousToken; spec.env.DUOVRA_ISOLATED_QA_TOKEN=spec.activationToken;
        unlinkSync(proofPath); delete result.appExit;
        safe(); child=spawn(exe,[],{cwd:root,env:spec.env,windowsHide:true,stdio:['ignore','ignore','pipe']}); spawnedAt=Date.now();
        child.once('error',abort); const tail=[]; child.stderr.on('data',d=>{tail.push(String(d));if(tail.length>20)tail.shift();});
        child.once('exit',(code,signal)=>{result.appExit={code,signal,stderr:tail.join('').slice(-2000)};});
        expected.pid=child.pid; expected.activationToken=spec.activationToken; result.pid=child.pid;
        const proof=await until(()=>existsSync(proofPath)?JSON.parse(readFileSync(proofPath,'utf8')):null,'reapertura acreditada',30000);
        validateProof(proof,{...expected,activated:false});
        browser=await until(async()=>{if(result.appExit)throw Error('QA reapertura: '+JSON.stringify(result.appExit));try{return await connectBridge(port,spec.activationToken,{timeout:2000});}catch{return null;}},'puente tras reapertura',60000);
        await until(async()=>{await browser.refresh();return browser.page.url().startsWith(origin+'/');},'documento reabierto',20000);
        page=await activatePage(browser,expected,async candidate=>{
          trustedBrowser=true;
          return candidate.evaluate(async()=>{try{await fetch('https://duovra-qa.invalid/reopen',{signal:AbortSignal.timeout(1000)});return false;}catch{return true;}});
        });
        failPage=page;
        // validateProof compara el recinto y SQLite con rutas Windows normalizadas.
        return {previousPid,pid:child.pid,root:expected.root,database:proof.database,personalFallback:proof.personalFallback};
      };
      if (!phase6b && !phase6c && !phase6d) await phase5Reopen({step,invoke,until,restart,result,getPage:()=>page,out,evidence});
    } else {
    await step('cuenta explícita y cambio persistido',async()=>{
      const a=await invoke('agent_account',{agent:'codex',accountId:'qa-codex-a'});
      await invoke('set_setting',{key:'accounts.active.codex',value:'qa-codex-b'});
      const b=await invoke('agent_account',{agent:'codex',accountId:'qa-codex-b'});
      assert(a.account?.email?.endsWith('@qa.invalid')&&b.account?.email?.endsWith('@qa.invalid')&&a.account.email!==b.account.email);
      await assert.rejects(invoke('agent_account',{agent:'codex',accountId:'missing'}));
      await assert.rejects(invoke('agent_account',{agent:'codex',accountId:'qa-claude-a'}));
      const persisted=await invoke('bootstrap');
      assert.equal(persisted.settings['accounts.active.codex'],'qa-codex-b');
    });
    await step('envío válido al fixture sin proveedor externo',async()=>{
      const c=await invoke('create_conversation',{projectId:'qa-project',title:'QA aislada',worktreeId:null});
      const id=crypto.randomUUID();
      const marker='QA-RUN-'+id;
      const r=await invoke('submit_message',{id,accountId:'qa-codex-b',request:{conversationId:c.id,agent:'codex',model:'gpt-6-luna',effort:'high',text:'[QA:ISOLATION] '+marker,attachments:[],permissions:{sandbox:'read-only',approval:'never'}}});
      assert.equal(r.mode,'started');
      await until(async()=>!(await invoke('bootstrap')).activeRuns.some(x=>x.conversationId===c.id),'turno fixture');
      const history=await invoke('list_messages',{conversationId:c.id,includeSessions:false});
      assert.equal(history.messages.filter(x=>x.role==='assistant').at(-1)?.status,'done');
      const rows=readFileSync(join(spec.root,'provider.ndjson'),'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
      result.provider=assertProviderRun(rows,{marker,agent:'codex',account:'codex-b',sandbox:'readOnly',approval:'never'});
    });
    // ---- Validaciones nativas de 1.0.12 (solo fixtures locales y procesos propios) ----
    const finished=async cid=>until(async()=>!(await invoke('bootstrap')).activeRuns.some(x=>x.conversationId===cid),'fin del turno',30000);
    // 0022/0026 y 0028/0038/0041/0045/0051 se validan con procesos reales en la suite Rust (arnés de Studio
    // y Job Object). El recinto no amplía su superficie: eliminar proyectos y lanzar servidores se deniegan.
    await step('contrato aislado: operaciones destructivas y procesos de servidor denegados',async()=>{
      const c=await invoke('create_conversation',{projectId:'qa-project',title:'QA barrera',worktreeId:null});
      const id=crypto.randomUUID();
      await invoke('submit_message',{id,accountId:'qa-codex-b',request:{conversationId:c.id,agent:'codex',model:'gpt-6-luna',effort:'high',text:'[QA:HOLD-NATIVE-BARRIER] '+id,attachments:[],permissions:{sandbox:'read-only',approval:'never'}}});
      await until(async()=>(await invoke('bootstrap')).activeRuns.some(x=>x.conversationId===c.id),'turno retenido');
      for(const [command,args] of [['delete_project',{id:'qa-project'}],['live_preview_server_start',{space:'qa-project',command:'ping -n 60 127.0.0.1'}],['create_project',{name:'x',path:'C:/qa-no-existe'}]]){
        await assert.rejects(invoke(command,args),/fuera del contrato aislado/,command);
      }
      writeFileSync(join(spec.root,'HOLD-NATIVE-BARRIER.release'),'');
      await finished(c.id);
      const history=await invoke('list_messages',{conversationId:c.id,includeSessions:false});
      assert.equal(history.messages.filter(x=>x.role==='assistant').at(-1)?.status,'done');
      assert((await invoke('bootstrap')).projects.some(p=>p.id==='qa-project'),'el proyecto sintético sigue intacto');
    });
    await step('0043/0049/0086/0037: interfaz real en WebView2',async()=>{
      safe();
      const css=await page.evaluate(()=>{
        const make=(tag,cls,parent=document.body)=>{const el=document.createElement(tag);el.className=cls;parent.appendChild(el);return el;};
        const pop=make('div','surface-popup popover fixed');
        const turn=make('span','turn-op-count');turn.textContent='3 operaciones';
        const badge=make('span','activity-count');badge.textContent='3';
        const tree=make('ul','workspace-tree');tree.setAttribute('data-stale','');
        const st=e=>getComputedStyle(e);
        const out={popMax:st(pop).maxHeight,popOverflow:st(pop).overflowY,viewport:innerHeight,turnBg:st(turn).backgroundColor,turnHeight:st(turn).height,badgeBg:st(badge).backgroundColor,stale:st(tree).opacity};
        for(const e of [pop,turn,badge,tree])e.remove();
        return out;
      });
      assert.equal(css.popMax,(css.viewport-16)+'px');assert.equal(css.popOverflow,'auto');
      assert.equal(css.turnBg,'rgba(0, 0, 0, 0)');assert.notEqual(css.turnHeight,'17px');assert.notEqual(css.badgeBg,'rgba(0, 0, 0, 0)');
      assert.equal(css.stale,'0.62');
      await page.keyboard.press('Control+Comma');
      await until(()=>page.evaluate(()=>document.querySelectorAll('[role="radiogroup"]').length>0),'grupos de radio',10000);
      const groups=await page.evaluate(()=>[...document.querySelectorAll('[role="radiogroup"]')].map(g=>{
        const by=g.getAttribute('aria-labelledby');const name=g.getAttribute('aria-label')||(by&&document.getElementById(by)?.textContent)||'';
        const radios=[...g.querySelectorAll('[role="radio"]')];
        return {name:name.trim(),radios:radios.length,tabbable:radios.filter(r=>r.tabIndex===0).length,checked:radios.findIndex(r=>r.getAttribute('aria-checked')==='true')};
      }));
      assert(groups.length>0,'sin grupos de radio');
      for(const g of groups){assert(g.name,'grupo sin nombre accesible');assert.equal(g.tabbable,1,'un único punto de entrada: '+g.name);}
      result.radioGroups=groups.map(g=>g.name);
      // Segundo grupo con una opción marcada (densidad), como en el recorrido original.
      const radioState=()=>page.evaluate(()=>{
        const g=[...document.querySelectorAll('[role="radiogroup"]')].filter(x=>x.querySelector('[role="radio"][aria-checked="true"]'))[1];
        const rs=[...g.querySelectorAll('[role="radio"]')];
        return {checked:rs.findIndex(r=>r.getAttribute('aria-checked')==='true'),focused:rs.indexOf(document.activeElement),n:rs.length};
      });
      const before=(await radioState()).checked;
      await page.evaluate(()=>[...document.querySelectorAll('[role="radiogroup"]')].filter(x=>x.querySelector('[role="radio"][aria-checked="true"]'))[1].querySelector('[role="radio"][aria-checked="true"]').focus());
      await page.keyboard.press('ArrowRight');
      const after=await until(async()=>{const v=await radioState();return v.checked!==before?v:null;},'flecha derecha',3000);
      assert.equal(after.checked,(before+1)%after.n);assert.equal(after.focused,after.checked);
      await page.keyboard.press('ArrowLeft');
      const restored=await until(async()=>{const v=await radioState();return v.checked===before?v:null;},'flecha izquierda',3000);
      assert.equal(restored.checked,before);
      await page.screenshot({path:join(out,basename(evidence,'.json')+'-settings.png')});
      safe();
    });
    // DUO-AUD-0071: contrato 1.0.9, la aserción corregida de execution-queue-webview.mjs ejecutada en el
    // recinto: una cancelación directa sin encargos pendientes no deja una pausa vacía.
    await step('0071: cancelación directa sin cola no deja pausa',async()=>{
      const c=await invoke('create_conversation',{projectId:'qa-project',title:'QA cancelación',worktreeId:null});
      const id=crypto.randomUUID();
      await invoke('submit_message',{id,accountId:'qa-codex-b',request:{conversationId:c.id,agent:'codex',model:'gpt-6-luna',effort:'high',text:'[QA:HOLD-NATIVE-CANCEL] '+id,attachments:[],permissions:{sandbox:'read-only',approval:'never'}}});
      const run=await until(async()=>(await invoke('bootstrap')).activeRuns.find(x=>x.conversationId===c.id),'turno retenido para cancelar');
      await invoke('cancel_run',{runId:run.runId});
      await finished(c.id);
      const history=await invoke('list_messages',{conversationId:c.id,includeSessions:false});
      const last=history.messages.filter(x=>x.role==='assistant').at(-1);
      assert.notEqual(last?.status,'done','el turno cancelado no puede figurar como completado');
      const queue=await invoke('message_queue',{conversationId:c.id});
      assert.equal(queue.pauseReason,null);assert.equal(queue.entries.length,0);
      const rows=readFileSync(join(spec.root,'provider.ndjson'),'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
      assert(rows.some(r=>r.type==='cancel'&&r.tag==='HOLD-NATIVE-CANCEL'),'el fixture no recibió turn/interrupt');
      result.cancel={status:last?.status??null,pauseReason:queue.pauseReason,entries:queue.entries.length};
    });
    // DUO-AUD-0081: la aserción corregida de agent-insights-webview.mjs en la interfaz real: Workbench muestra
    // solo el último turno, sin selector «Turno».
    await step('0081: Workbench sin selector de turno',async()=>{
      safe();
      await page.keyboard.press('Escape');
      await until(()=>page.evaluate(()=>!document.querySelector('.settings-dialog[open]')),'cierre de ajustes',5000);
      // Recorrido de interfaz real: la conversación se crea y se envía desde la propia UI (una creada por IPC
      // directo no existe en el estado de la interfaz, y recargar la página invalidaría la acreditación).
      // Ctrl+N puede reutilizar un chat provisional vacío (comportamiento correcto): la conversación se
      // localiza después por el marcador del mensaje enviado.
      await page.keyboard.press('Control+n');
      await until(()=>page.evaluate(()=>!!document.querySelector('.composer-input')),'compositor',8000);
      const marker='QA-UI-'+crypto.randomUUID();
      await page.evaluate(text=>{const ta=document.querySelector('.composer-input');ta.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(ta,text);ta.dispatchEvent(new Event('input',{bubbles:true}));},'[QA:ISOLATION] '+marker);
      await until(()=>page.evaluate(()=>{const b=document.querySelector('.send-btn');return !!b&&!b.disabled;}),'botón de envío disponible',5000);
      await page.evaluate(()=>document.querySelector('.send-btn').click());
      const cid=await until(async()=>(await invoke('search_conversations',{query:marker})).find(r=>r.conversationId)?.conversationId,'mensaje enviado desde la interfaz',15000);
      await until(async()=>(await invoke('list_messages',{conversationId:cid,includeSessions:false})).messages.some(m=>m.role==='assistant'),'turno iniciado desde la interfaz',15000);
      await finished(cid);
      const sent=(await invoke('list_messages',{conversationId:cid,includeSessions:false})).messages;
      assert.equal(sent.filter(x=>x.role==='assistant').at(-1)?.status,'done','el turno de la interfaz no terminó');
      assert(sent.some(m=>m.role==='user'&&m.content.includes(marker)),'el mensaje enviado no es el escrito');
      await page.evaluate(()=>document.querySelector('#workbench-toggle')?.click());
      await until(()=>page.evaluate(()=>!!document.querySelector('#workbench[open]')),'Workbench abierto',8000);
      await page.evaluate(()=>[...document.querySelectorAll('#workbench [role="tab"]')].find(t=>/Actividad|Activity/.test(t.textContent))?.click());
      const view=await until(()=>page.evaluate(()=>{
        const panel=document.querySelector('#workbench');const status=panel?.querySelector('.ap-status');
        if(!status)return null;
        const labelled=[...panel.querySelectorAll('label, [aria-label]')].filter(e=>/^(Turno|Turn)$/.test((e.getAttribute('aria-label')??e.textContent).trim()));
        return {status:status.textContent.trim(),turnPickers:labelled.length+panel.querySelectorAll('select').length};
      }),'actividad del último turno',10000);
      assert.equal(view.turnPickers,0,'Workbench conserva un selector de turno');
      result.workbench=view;
      await page.screenshot({path:join(out,basename(evidence,'.json')+'-workbench.png')});
      safe();
    });
    // ---------------- Duo Mode (1.0.13) en la aplicación compilada ----------------
    // Fixtures locales (`execution-queue-agent.mjs`, etiquetas [QA:DUO-…]); ningún proveedor real.
    const shotDuo=name=>page.screenshot({path:join(out,basename(evidence,'.json')+'-duo-'+name+'.png')});
    const duoRows=()=>readFileSync(join(spec.root,'provider.ndjson'),'utf8').trim().split(/\r?\n/).map(l=>JSON.parse(l));
    const duoRun=async cid=>(await invoke('duo_list',{conversationId:cid})).at(-1);
    const duoUntil=async(cid,states,label,ms=30000)=>until(async()=>{const v=await duoRun(cid);return v&&states.includes(v.run.state)&&!(await invoke('bootstrap')).activeRuns.some(x=>x.conversationId===cid)?v:null;},label,ms);
    const FINAL=['completed','completedWithNotes','incomplete','awaitingIntervention','awaitingApproval','failed','cancelled','paused'];
    const clickText=(selector,re)=>page.evaluate(([s,r])=>{const el=[...document.querySelectorAll(s)].find(e=>new RegExp(r).test(e.textContent.trim())&&!e.disabled);if(!el)return false;el.click();return true;},[selector,re.source]);
    const typeComposer=text=>page.evaluate(t=>{const ta=document.querySelector('.composer-input');ta.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(ta,t);ta.dispatchEvent(new Event('input',{bubbles:true}));},text);
    const sendComposer=async()=>{await until(()=>page.evaluate(()=>{const b=document.querySelector('.send-btn');return !!b&&!b.disabled;}),'envío disponible',8000);await page.evaluate(()=>document.querySelector('.send-btn').click());};
    // Chat nuevo y vacío (Ctrl+N es asíncrono) y Duo activado en ESE chat: se reintenta el clic hasta verlo encendido.
    const newDuoChat=async()=>{
      await page.keyboard.press('Escape');
      await until(async()=>{
        if(await page.evaluate(()=>!!document.querySelector('.composer-input')&&!!document.querySelector('.duo-btn')&&!document.querySelector('.msg-user')&&!document.querySelector('.duo-card')))return true;
        await clickText('button',/^(Nueva conversación|New conversation)$/);return false;
      },'chat nuevo vacío',12000);
      await until(()=>page.evaluate(()=>{const b=document.querySelector('.duo-btn');if(b.dataset.on)return true;b.click();return false;}),'Duo activado en el chat nuevo',10000);
    };
    const roles={architect:{model:'opus',effort:'high'},builder:{model:'gpt-6.2-sol',effort:'high'},reviewer:{model:'opus',effort:'high'}};
    const ipcDuo=async(tag,modality,extra={})=>{
      const c=await invoke('create_conversation',{projectId:'qa-project',title:'QA Duo '+tag,worktreeId:null});
      const v=await invoke('duo_start',{request:{conversationId:c.id,text:'[QA:'+tag+'] Crea hola.txt con un saludo',modality,config:{...roles,approval:'auto',...extra}}});
      return {cid:c.id,id:v.run.id};
    };
    result.duo={};
    // El build aislado solo permite ejecutar los fixtures (qa_isolation::Session::command): Duovra no puede
    // lanzar `git`, así que las evidencias de Git se acreditan en Rust (sim_tests) y con proveedores reales.
    await step('Duo · compositor, modelos y aprobación manual desde la interfaz',async()=>{
      // El Workbench del paso anterior es un diálogo abierto: se cierra antes de usar atajos.
      await until(async()=>{if(!await page.evaluate(()=>!!document.querySelector('#workbench[open]')))return true;
        await page.keyboard.press('Escape');await page.evaluate(()=>{if(document.querySelector('#workbench[open]'))document.querySelector('#workbench-toggle')?.click();});return false;},'cierre del Workbench',8000);
      // El runner usa el idioma de Windows (inglés): el recorrido fija el español desde Ajustes y al final
      // comprueba el cambio a inglés. Así también se ejercita el cambio de idioma en ambos sentidos.
      assert.equal(await page.evaluate(()=>!!document.querySelector('.duo-btn')),false,'Modo Duo debe iniciar oculto por defecto');
      await page.keyboard.press('Control+Comma');
      await until(()=>page.evaluate(()=>!!document.querySelector('.settings-dialog[open]')),'ajustes',8000);
      await until(()=>clickText('.settings-dialog button, .settings-dialog [role="tab"], .settings-dialog a',/^(Apariencia|Appearance)$/),'Apariencia',5000);
      await until(()=>clickText('.settings-dialog [role="radio"]',/^Español$/),'Español',5000);
      await until(()=>page.evaluate(()=>/Idioma de la interfaz/.test(document.querySelector('.settings-dialog').innerText)),'interfaz en español',5000);
      await until(()=>clickText('.settings-dialog button, .settings-dialog [role="tab"], .settings-dialog a',/^Funciones experimentales$/),'Funciones experimentales',5000);
      await until(()=>page.evaluate(()=>{const s=document.querySelector('.settings-dialog [role="switch"][aria-label="Habilitar Modo Duo"]');if(!s)return false;if(s.getAttribute('aria-checked')!=='true')s.click();return s.getAttribute('aria-checked')==='true';}),'Modo Duo experimental habilitado',5000);
      assert.equal((await invoke('bootstrap')).settings['experimental.duo'],true,'persistencia de experimental.duo');
      await page.keyboard.press('Escape');
      await until(()=>page.evaluate(()=>!document.querySelector('.settings-dialog[open]')),'cierre de ajustes',5000);
      await newDuoChat();
      const chain=await until(()=>page.evaluate(()=>{const b=document.querySelector('.duo-btn[data-on]');const t=b?.querySelector('.duo-btn-chain')?.textContent??'';return b&&t&&!t.includes('…')?t:null;}),'cadena de modelos',15000);
      assert.match(chain,/Opus.*Sol.*Opus/,'cadena: '+chain);
      await shotDuo('compositor');
      await page.evaluate(()=>document.querySelector('.duo-btn').click());
      // 1.0.15 (Simplicity): panel único con modalidad, tres papeles con modelo y esfuerzo, aprobación y permisos.
      const menu=await until(()=>page.evaluate(()=>{const m=document.querySelector('.duo-menu .duo-config');const rows=[...(m?.querySelectorAll('.duo-agent')??[])].map(r=>({text:r.textContent.trim(),status:r.dataset.status}));return rows.length===3&&rows.every(r=>r.status&&r.status!=='loading')?rows.map(r=>({...r,warn:!!document.querySelector('.duo-menu .duo-warn')})):null;}),'panel Duo',8000);
      assert(/opus/i.test(menu[0].text)&&/sol/i.test(menu[1].text)&&/opus/i.test(menu[2].text)&&menu.every(r=>r.status==='ok'&&!r.warn),'papeles: '+JSON.stringify(menu));
      const panelText=await page.evaluate(()=>document.querySelector('.duo-menu').textContent);
      assert(/Modalidad/.test(panelText)&&/Agentes y modelos/.test(panelText)&&/Revisar el plan antes de construir/.test(panelText)&&/Permisos de Codex/.test(panelText)&&/Avanzado/.test(panelText),'secciones del panel: '+panelText);
      assert(!await page.evaluate(()=>!!document.querySelector('.duo-menu [role="menu"], .duo-menu [role="menuitem"]')),'sin submenús');
      assert(await clickText('.duo-menu [role="radio"]',/^Con revisión/),'modalidad Con revisión');
      await until(()=>page.evaluate(()=>[...document.querySelectorAll('.duo-menu [role="radio"]')].find(b=>/^Con revisión/.test(b.textContent.trim()))?.getAttribute('aria-checked')==='true'),'modalidad marcada',5000);
      const manual=await page.evaluate(()=>document.querySelector('.duo-menu [role="switch"][aria-label="Revisar el plan antes de construir"]')?.getAttribute('aria-checked'));
      assert.equal(manual,'true','aprobación manual por defecto');
      await page.evaluate(()=>{if(!document.querySelector('.duo-menu'))document.querySelector('.duo-btn').click();});
      await until(()=>page.evaluate(()=>!!document.querySelector('.duo-menu')),'menú abierto para la captura',5000);
      await shotDuo('menu');
      await page.keyboard.press('Escape');
      const marker='QA-DUO-UI-'+crypto.randomUUID();
      await typeComposer('[QA:DUO-OK] Crea hola.txt con un saludo · '+marker);
      await sendComposer();
      const cid=await until(async()=>(await invoke('search_conversations',{query:marker})).find(r=>r.conversationId)?.conversationId,'conversación Duo',15000);
      // Regresión: un chat iniciado con Duo deja de ser provisional y aparece en la barra lateral.
      await until(()=>page.evaluate(()=>[...document.querySelectorAll('aside, nav, [role="navigation"]')].some(e=>e.textContent.includes('[QA:DUO-OK]'))),'chat Duo en la barra lateral',8000);
      const waiting=await duoUntil(cid,FINAL,'plan para aprobar');
      assert.equal(waiting.run.state,'awaitingApproval','sin aprobación manual: '+waiting.run.state);
      await until(()=>page.evaluate(()=>!!document.querySelector('.duo-card .duo-plan')),'plan visible en la tarjeta',8000);
      await shotDuo('plan-aprobacion');
      assert(await clickText('.duo-card button',/^Aprobar y construir$/),'botón Aprobar');
      const done=await duoUntil(cid,['completed','completedWithNotes','incomplete','awaitingIntervention','failed','cancelled'],'Duo verificado completo');
      assert.equal(done.run.state,'completed',JSON.stringify(done.run.detail));
      assert.deepEqual(done.phases.map(p=>p.kind),['plan','build','review']);
      assert.equal(done.run.summary.verification,'reviewed');
      assert.equal(done.run.approval.decision.by,'user');
      const rows=duoRows().filter(r=>r.type==='start'&&r.prompt?.includes(marker));
      assert.deepEqual(rows.map(r=>r.agent),['claude','codex','claude'],'agentes de las fases');
      assert(rows[1].prompt.includes('Fase de construcción')&&rows[1].prompt.includes('<approved_plan')&&rows[1].model==='gpt-6.2-sol','transferencia a Codex');
      assert(rows[2].prompt.includes('<duovra_observed_evidence>')&&rows[2].prompt.includes('hola.txt'),'evidencias al revisor');
      const msgs=(await invoke('list_messages',{conversationId:cid,includeSessions:false})).messages.filter(m=>m.role==='assistant');
      assert.deepEqual(msgs.map(m=>m.agent),['claude','codex','claude']);
      // 1.0.16 (U09/U10): ejecución y verificación en la región de estado; el resultado, en .duo-goal.
      await until(()=>page.evaluate(()=>{const s=document.querySelector('.duo-card .duo-status-line[role="status"]');return !!s?.querySelector('.duo-execution[data-tone]')&&/Construcción terminada/.test(s.textContent)&&/Objetivo verificado/.test(s.textContent)&&/Objetivo cumplido/.test(document.querySelector('.duo-card .duo-goal')?.textContent??'');}),'estado final en la tarjeta',8000);
      await page.evaluate(()=>document.querySelector('.duo-card .duo-expand')?.click());
      await until(()=>page.evaluate(()=>!!document.querySelector('.duo-card .duo-details')),'detalles',5000);
      await page.evaluate(()=>document.querySelector('.duo-card').scrollIntoView({block:'center'}));
      await shotDuo('completado-detalles');
      result.duo.ui={chain,roles:menu.map(r=>r.text),phases:done.phases.map(p=>p.kind+':'+p.agent+':'+p.model),verification:done.run.summary.verification};
    });
    await step('Duo · construcción retenida: streaming, instrucción, Activity Center y detención desde la interfaz',async()=>{
      await newDuoChat();
      const marker='QA-DUO-HOLD-'+crypto.randomUUID();
      await typeComposer('[QA:DUO-HOLD] Crea hola.txt · '+marker);
      await sendComposer();
      const cid=await until(async()=>(await invoke('search_conversations',{query:marker})).find(r=>r.conversationId)?.conversationId,'conversación Duo retenida',15000);
      await duoUntil(cid,['awaitingApproval'],'plan retenido');
      await until(()=>clickText('.duo-card button',/^Aprobar y construir$/),'aprobar',8000);
      await until(async()=>(await duoRun(cid))?.run.state==='building'&&(await invoke('bootstrap')).activeRuns.some(x=>x.conversationId===cid),'construcción activa',15000);
      await until(()=>page.evaluate(()=>document.body.innerText.includes('Implemento el plan aprobado')),'streaming de Codex visible',10000);
      await typeComposer('Usa minúsculas en el saludo');
      await sendComposer();
      const pending=await until(async()=>{const v=await duoRun(cid);return (v?.run.instructions??[]).length?v.run.instructions:null;},'instrucción registrada',8000);
      result.duo.instructionsRecord=pending;
      await page.keyboard.press('Control+Shift+P');
      await until(() => page.evaluate(() => {
        const entry = [...document.querySelectorAll('.command-palette button')].find(button => /^Activity Center$|^Centro de actividad$/.test(button.textContent.trim()));
        if (!entry) return false;
        entry.click(); return true;
      }), 'Centro de actividad en la paleta', 5000);
      const ac=await until(()=>page.evaluate(()=>{const t=[...document.querySelectorAll('.activity-center .ac-duo')].map(e=>e.textContent.trim());return t.length?t:null;}),'Activity Center con Duo',8000);
      assert(ac.some(t=>/Modo Duo|Duo Mode/.test(t)),'fila Duo: '+JSON.stringify(ac));
      await shotDuo('activity-center');
      await page.keyboard.press('Escape');
      await shotDuo('construyendo');
      assert(await clickText('.duo-card button',/Detener Duo/),'botón Detener');
      const stopped=await duoUntil(cid,['cancelled'],'Duo cancelado',20000);
      assert(duoRows().some(r=>r.type==='cancel'&&r.tag==='DUO-HOLD'),'el fixture no recibió turn/interrupt');
      assert(!(await invoke('bootstrap')).activeRuns.length,'sin turnos activos');
      await page.evaluate(()=>document.querySelector('.duo-card')?.scrollIntoView({block:'center'}));
      await shotDuo('cancelado');
      result.duo.hold={activityCenter:ac,instructions:pending.length,state:stopped.run.state};
    });
    await step('Duo · autónomo con un ciclo, agotamiento de ciclos, rápido, bloqueo y plan inválido',async()=>{
      const end=['completed','completedWithNotes','incomplete','awaitingIntervention','failed'];
      const cyc=await ipcDuo('DUO-CYCLE','autonomous');
      const a=await duoUntil(cyc.cid,end,'autónomo con ciclo');
      assert.equal(a.run.state,'completed');assert.deepEqual(a.phases.map(p=>p.kind),['plan','build','review','fix','review']);assert.equal(a.run.cycles,1);
      assert.equal(a.run.summary.fixed,1);
      const fix=duoRows().filter(r=>r.type==='start'&&r.agent==='codex'&&r.tag==='DUO-CYCLE').at(-1);
      assert(fix.prompt.includes('Ciclo de corrección 1 de')&&fix.prompt.includes('Falta el signo de exclamación'),'transferencia de la corrección');
      const lim=await ipcDuo('DUO-ALWAYS','autonomous',{maxCycles:1});
      const b=await duoUntil(lim.cid,end,'agotamiento');
      assert.equal(b.run.state,'incomplete');assert.equal(b.run.limitReached,'cycles');assert.equal(b.run.summary.pending.length,1);
      const q=await ipcDuo('DUO-OK','quick');
      const c=await duoUntil(q.cid,end,'rápido');
      assert.equal(c.run.state,'completed');assert.deepEqual(c.phases.map(p=>p.kind),['plan','build']);
      // Sin Git (el build aislado no lo deja ejecutar), Planificar y construir solo puede ser «declarado».
      assert.equal(c.run.summary.verification,'declared');
      const blk=await ipcDuo('DUO-BLOCK','verified');
      const d=await duoUntil(blk.cid,FINAL,'decisión bloqueante');
      assert.equal(d.run.state,'awaitingApproval','la continuación automática debe detenerse');
      const bad=await ipcDuo('DUO-BADPLAN','verified',{maxRetries:0});
      const e=await duoUntil(bad.cid,FINAL,'plan inválido');
      assert.equal(e.run.state,'awaitingIntervention');
      result.duo.ipc={autonomous:a.phases.map(p=>p.kind),exhausted:{state:b.run.state,pending:b.run.summary.pending.length},quick:c.run.summary.verification,blocking:d.run.state,badPlan:e.run.state};
    });
    await step('Duo · Ajustes y tarjeta en inglés',async()=>{
      const nav=re=>clickText('.settings-dialog button, .settings-dialog [role="tab"], .settings-dialog a',re);
      await page.keyboard.press('Control+Comma');
      await until(()=>page.evaluate(()=>!!document.querySelector('.settings-dialog[open]')),'ajustes',8000);
      await until(()=>nav(/^Duo Mode$/),'sección Duo Mode',5000);
      await until(()=>page.evaluate(()=>!!document.querySelector('.settings-dialog .duo-config')&&/Modalidad predeterminada/.test(document.querySelector('.settings-dialog').textContent)&&document.querySelectorAll('.settings-dialog .duo-agent').length===3),'Ajustes de Duo (panel unificado)',5000);
      await shotDuo('ajustes');
      await until(()=>nav(/^Apariencia$/),'Apariencia',5000);
      await until(()=>clickText('.settings-dialog [role="radio"]',/^English$/),'English',5000);
      await until(()=>nav(/^Duo Mode$/),'Duo Mode (EN)',5000);
      await until(()=>page.evaluate(()=>/Default mode/.test(document.querySelector('.settings-dialog').textContent)&&/Agents and models/.test(document.querySelector('.settings-dialog').textContent)),'Duo en inglés',5000);
      await shotDuo('ajustes-en');
      await page.keyboard.press('Escape');
      await until(()=>page.evaluate(()=>!document.querySelector('.settings-dialog[open]')),'cierre de ajustes',5000);
      await page.evaluate(()=>document.querySelector('.duo-card')?.scrollIntoView({block:'center'}));
      const label=await until(()=>page.evaluate(()=>document.querySelector('.duo-card .duo-status-line .duo-execution')?.textContent?.trim()),'tarjeta en inglés',5000);
      assert(/stop|cancel/i.test(label),'estado en inglés: '+label);
      await shotDuo('tarjeta-en');
      await page.evaluate(()=>document.querySelector('.duo-btn')?.click());
      await until(()=>page.evaluate(()=>/Review the plan before building/.test(document.querySelector('.duo-menu')?.textContent??'')&&/Codex permissions/.test(document.querySelector('.duo-menu')?.textContent??'')),'panel Duo en inglés',5000);
      await shotDuo('menu-en');
      await page.keyboard.press('Escape');
      await until(()=>page.evaluate(()=>!document.querySelector('.duo-menu')),'cierre del menú Duo en inglés',5000);
      result.duo.english=label;
    });
    // ---------------- 1.0.14 · Experience & Efficiency en la aplicación compilada ----------------
    // Simuladores locales (`execution-queue-agent.mjs`, etiquetas [QA:…-1014]); ningún proveedor real.
    result.v1014={};
    const shot14=name=>page.screenshot({path:join(out,basename(evidence,'.json')+'-1014-'+name+'.png')});
    const rows14=()=>readFileSync(join(spec.root,'provider.ndjson'),'utf8').trim().split(/\r?\n/).map(l=>JSON.parse(l));
    const closeOverlays=async()=>until(async()=>{
      if(!await page.evaluate(()=>!!document.querySelector('dialog[open], #workbench[open], .composer-popup')))return true;
      await page.keyboard.press('Escape');
      await page.evaluate(()=>{if(document.querySelector('#workbench[open]'))document.querySelector('#workbench-toggle')?.click();});
      return false;
    },'superposiciones cerradas',10000);
    const settingsNav=re=>clickText('.settings-dialog button, .settings-dialog [role="tab"], .settings-dialog a',re);
    const openSettings=async()=>{await closeOverlays();await page.keyboard.press('Control+Comma');await until(()=>page.evaluate(()=>!!document.querySelector('.settings-dialog[open]')),'ajustes',8000);};
    const closeSettings=async()=>{await page.keyboard.press('Escape');await until(()=>page.evaluate(()=>!document.querySelector('.settings-dialog[open]')),'cierre de ajustes',5000);};
    // Chat nuevo y vacío, sin Duo, con el agente pedido (desde los selectores reales del compositor).
    const newChat14=async(agent,model)=>{
      await closeOverlays();
      await until(async()=>{
        if(await page.evaluate(()=>!!document.querySelector('.composer-input')&&!document.querySelector('.msg-user')&&!document.querySelector('.duo-card')))return true;
        await clickText('button',/^(Nueva conversación|New conversation)$/);return false;
      },'chat nuevo vacío',12000);
      await until(async()=>{
        if(await page.evaluate(()=>!document.querySelector('.duo-btn[data-on]')))return true;
        if(!await page.evaluate(()=>!!document.querySelector('.duo-menu')))await page.evaluate(()=>document.querySelector('.duo-btn').click());
        await page.evaluate(()=>document.querySelector('.duo-menu .duo-config-head [role="switch"]')?.click());return false;
      },'Duo desactivado',10000);
      const name=agent==='claude'?/^Claude Code$/:/^Codex$/;
      await until(async()=>{
        const current=await page.evaluate(()=>document.querySelector('.agent-btn')?.getAttribute('aria-label')??'');
        if(new RegExp(agent==='claude'?'Claude Code':'Codex').test(current))return true;
        if(!await page.evaluate(()=>!!document.querySelector('.composer-popup')))await page.evaluate(()=>document.querySelector('.agent-btn').click());
        await clickText('.composer-popup [role="menuitemradio"]',name);return false;
      },'agente '+agent,10000);
      if(model){
        await until(async()=>{
          const current=await page.evaluate(()=>document.querySelector('.model-btn')?.getAttribute('aria-label')??'');
          if(model.test(current))return true;
          if(!await page.evaluate(()=>!!document.querySelector('.composer-popup')))await page.evaluate(()=>document.querySelector('.model-btn').click());
          await clickText('.composer-popup [role="menuitemradio"]',model);return false;
        },'modelo '+model,10000);
        await closeOverlays();
      }
    };
    const sendTagged=async(tag)=>{
      const marker='QA-1014-'+crypto.randomUUID();
      await typeComposer('[QA:'+tag+'] Prueba 1.0.14 · '+marker);
      await sendComposer();
      const cid=await until(async()=>(await invoke('search_conversations',{query:marker})).find(r=>r.conversationId)?.conversationId,'conversación '+tag,15000);
      return cid;
    };
    const running=async cid=>(await invoke('bootstrap')).activeRuns.some(x=>x.conversationId===cid);
    // Idioma: el paso anterior dejó la interfaz en inglés; el recorrido 1.0.14 es en español.
    await step('1.0.14 · interfaz en español',async()=>{
      await openSettings();
      await until(()=>settingsNav(/^(Apariencia|Appearance)$/),'Apariencia',5000);
      await until(()=>clickText('.settings-dialog [role="radio"]',/^Español$/),'Español',5000);
      await until(()=>page.evaluate(()=>/Idioma de la interfaz/.test(document.querySelector('.settings-dialog').innerText)),'interfaz en español',5000);
      await closeSettings();
    });
    await step('1.0.14 · chat: pasos contraídos, nota en color principal, error con código, contexto en vivo y pregunta de Codex respondida en el mismo turno',async()=>{
      await newChat14('codex');
      const cid=await sendTagged('ASK-1014');
      const card='.ia-card[data-kind="question"][data-status="pending"]';
      await until(()=>page.evaluate(s=>!!document.querySelector(s),card),'tarjeta de pregunta de Codex',15000);
      assert(await running(cid),'el turno que preguntó sigue activo');
      // 16: ocupación del contexto que comunica Codex durante el turno (thread/tokenUsage/updated).
      const ctx=await until(()=>page.evaluate(()=>{const b=document.querySelector('.ctx-btn');return b?.dataset.known?b.getAttribute('aria-label'):null;}),'contexto en vivo de Codex',8000);
      assert.match(ctx,/% ocupado/,'indicador: '+ctx);
      // 1 y 6: actividad contraída; la incidencia se ve sin abrirla; al abrirla, ningún paso desplegado y código 2.
      const turn=await page.evaluate(()=>{
        const msg=[...document.querySelectorAll('.activity')].at(-1);
        return {open:!!msg?.dataset.open,alert:msg?.querySelector('.activity-alert')?.textContent?.trim()??null};
      });
      assert.equal(turn.open,false,'la actividad empieza contraída');
      assert.match(turn.alert??'',/1 incidencia/,'incidencia visible: '+turn.alert);
      // 4: nota de trabajo de Codex con el color principal del tema.
      const note=await page.evaluate(()=>{
        const n=[...document.querySelectorAll('.turn-prose[data-role="note"]')].find(e=>e.textContent.includes('Reviso la configuración'));
        const probe=document.createElement('span');probe.style.color='var(--text-primary)';document.body.appendChild(probe);
        const expected=getComputedStyle(probe).color;probe.remove();
        const p=n?.querySelector('p')??n;
        return n?{color:getComputedStyle(p).color,expected}:null;
      });
      assert(note,'nota de trabajo visible');assert.equal(note.color,note.expected,'color de la nota');
      await shot14('pregunta-pendiente');
      await page.evaluate(()=>[...document.querySelectorAll('.activity-head')].at(-1).click());
      const steps=await until(()=>page.evaluate(()=>{
        const a=[...document.querySelectorAll('.activity')].at(-1);if(!a?.dataset.open)return null;
        const rows=[...a.querySelectorAll('.step-row')];if(rows.length<2)return null;
        return {rows:rows.length,expanded:rows.filter(r=>r.getAttribute('aria-expanded')==='true').length,badge:a.querySelector('.step-badge[data-tone="err"]')?.textContent?.trim()??null};
      }),'pasos del turno',5000);
      assert.equal(steps.expanded,0,'ningún paso desplegado solo');
      assert.match(steps.badge??'',/código 2/,'insignia del error: '+steps.badge);
      await shot14('pasos-contraidos');
      await page.evaluate(()=>[...document.querySelectorAll('.activity-head')].at(-1).click());
      // 2: respuesta por el protocolo de request_user_input_async: turn/steer en el MISMO turno.
      const startsBefore=rows14().filter(r=>r.type==='start'&&r.tag==='ASK-1014').length;
      assert(await clickText(card+' button, '+card+' [role="radio"], '+card+' [role="option"], '+card+' label',/^SQLite \(Recomendado\)/),'opción SQLite');
      await until(()=>page.evaluate(s=>{const b=document.querySelector(s+' .approval-primary');return !!b&&!b.disabled;},card),'respuesta completa',5000);
      await page.evaluate(s=>document.querySelector(s+' .approval-primary').click(),card);
      const steer=await until(()=>rows14().find(r=>r.type==='steer'&&r.tag==='ASK-1014'),'respuesta entregada con turn/steer',10000);
      assert.match(steer.text,/SQLite/,'texto entregado: '+steer.text);
      await finished(cid);
      assert.equal(rows14().filter(r=>r.type==='start'&&r.tag==='ASK-1014').length,startsBefore,'sin turno nuevo para la respuesta');
      const msgs=(await invoke('list_messages',{conversationId:cid,includeSessions:false})).messages;
      assert.equal(msgs.filter(m=>m.role==='assistant').length,1,'un único turno de Codex');
      assert.equal(msgs.filter(m=>m.role==='assistant').at(-1).status,'done');
      await until(()=>page.evaluate(()=>!!document.querySelector('.ia-card[data-kind="question"][data-status="answered"]')),'tarjeta respondida',8000);
      await shot14('pregunta-respondida');
      result.v1014.chat={context:ctx,alert:turn.alert,badge:steps.badge,note:note.color,steer:{turnId:steer.turnId,text:steer.text}};
    });
    await step('1.0.14 · pregunta síncrona de Codex: respuesta RPC en el mismo turno',async()=>{
      await newChat14('codex');
      const cid=await sendTagged('ASK-SYNC-1014');
      const card='.ia-card[data-kind="question"][data-status="pending"]';
      await until(()=>page.evaluate(s=>!!document.querySelector(s),card),'pregunta síncrona visible',10000);
      const starts=rows14().filter(r=>r.type==='start'&&r.tag==='ASK-SYNC-1014');
      assert.equal(starts.length,1);
      assert(await clickText(card+' button, '+card+' [role="radio"], '+card+' label',/^SQLite/),'opción síncrona SQLite');
      await until(()=>page.evaluate(s=>{const b=document.querySelector(s+' .approval-primary');return !!b&&!b.disabled;},card),'respuesta síncrona completa',5000);
      await page.evaluate(s=>document.querySelector(s+' .approval-primary').click(),card);
      await finished(cid);
      const answers=rows14().filter(r=>r.type==='sync-answer'&&r.tag==='ASK-SYNC-1014');
      assert.equal(answers.length,1,'una sola respuesta RPC');
      assert.equal(answers[0].requestId,'question-sync-'+starts[0].turnId);
      assert.deepEqual(answers[0].answers,{database:{answers:['SQLite']}});
      assert.equal(rows14().filter(r=>r.type==='start'&&r.tag==='ASK-SYNC-1014').length,1);
      assert.equal(rows14().filter(r=>r.type==='steer'&&r.tag==='ASK-SYNC-1014').length,0);
      result.v1014.syncQuestion=answers[0];
      await shot14('pregunta-sincrona-respondida');
    });
    await step('1.0.14 · streaming con revelado progresivo',async()=>{
      await newChat14('codex');
      // Los runners de Windows Server desactivan las animaciones del sistema (WebView2: prefers-reduced-motion:
      // reduce) y Duovra muestra entonces cada ráfaga tal cual, por diseño. Se emula la preferencia de un equipo
      // con animaciones para medir el revelado y se restaura al terminar.
      const systemReduced=await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
      await page.emulateReducedMotion('no-preference');
      await until(()=>page.evaluate(()=>!matchMedia('(prefers-reduced-motion: reduce)').matches),'movimiento sin reducir',3000);
      await page.evaluate(()=>{
        window.__qaStream={samples:[],stop:false};
        const tick=()=>{const p=[...document.querySelectorAll('.turn-prose[data-role="answer"], .turn-prose')].at(-1);
          const t=p?.textContent??'';if(t.includes('La persistencia'))window.__qaStream.samples.push(t.length);
          if(!window.__qaStream.stop)requestAnimationFrame(tick);};
        requestAnimationFrame(tick);
      });
      const cid=await sendTagged('STREAM-1014');
      await until(async()=>rows14().some(r=>r.type==='start'&&r.tag==='STREAM-1014'),'turno de streaming',8000);
      await delay(6500);
      writeFileSync(join(spec.root,'STREAM-1014.release'),'');
      await finished(cid);
      await delay(600);
      const stats=await page.evaluate(()=>{window.__qaStream.stop=true;const s=window.__qaStream.samples;const inc=[];for(let i=1;i<s.length;i++)if(s[i]>s[i-1])inc.push(s[i]-s[i-1]);
        const sorted=[...inc].sort((a,b)=>a-b);return {frames:s.length,increments:inc.length,max:Math.max(0,...inc),median:sorted[Math.floor(sorted.length/2)]??0,final:s.at(-1)??0};});
      assert(stats.increments>=10,'revelado progresivo: '+JSON.stringify(stats));
      assert(stats.max<80,'sin saltos del tamaño de una ráfaga: '+JSON.stringify(stats));
      await shot14('streaming');
      await page.emulateReducedMotion('');
      result.v1014.streaming={...stats,systemReduced,emulated:'no-preference'};
    });
    await step('1.0.14 · permisos: varias solicitudes de Codex a la vez',async()=>{
      await newChat14('codex');
      const cid=await sendTagged('APPROVE-1014');
      const bar=await until(()=>page.evaluate(()=>{const b=document.querySelector('.approval-batch');return b&&document.querySelectorAll('.approval').length>=3?b.textContent.trim():null;}),'barra de solicitudes',10000);
      assert.match(bar,/3 solicitudes pendientes/,'barra: '+bar);
      await shot14('permisos-agrupados');
      assert(await clickText('.approval-batch button',/^Aprobar las 3$/),'Aprobar las 3');
      await finished(cid);
      const decided=rows14().filter(r=>r.type==='codex-permission'&&/^approval-batch-/.test(r.name));
      assert.equal(decided.length,3,'una respuesta por solicitud: '+JSON.stringify(decided));
      assert(decided.every(r=>r.decision==='accept')&&new Set(decided.map(r=>r.name)).size===3,'tres aprobaciones distintas, solo para este uso');
      result.v1014.batch=decided.map(r=>r.name+':'+r.decision);
    });
    await step('1.0.14 · permisos: lo aprobado en esta sesión no se vuelve a preguntar (Claude)',async()=>{
      await newChat14('claude');
      const cid=await sendTagged('GRANT-1014');
      const first=await until(()=>page.evaluate(()=>{const a=[...document.querySelectorAll('.approval')];return a.length===1?a[0].textContent:null;}),'solicitud de Claude',10000);
      assert.match(first,/echo a > a\.txt/);
      await shot14('permiso-sesion');
      assert(await clickText('.approval button',/^Aprobar en esta sesión$/),'Aprobar en esta sesión');
      // La repetición idéntica (g2) se responde sola; la siguiente solicitud visible es la de otro comando.
      const next=await until(()=>page.evaluate(()=>{const a=[...document.querySelectorAll('.approval')];return a.length===1&&a[0].textContent.includes('echo b')?a[0].textContent:null;}),'solicitud de otro comando',10000);
      const grants=rows14().filter(r=>r.type==='grant');
      assert.equal(grants.length,2,JSON.stringify(grants));
      assert(grants.every(g=>g.behavior==='allow'&&!g.destinations.length),'aprobaciones exactas sin instalar reglas amplias: '+JSON.stringify(grants));
      assert(next.includes('echo b'));
      assert(await clickText('.approval button',/^Aprobar$/),'Aprobar');
      await finished(cid);
      const all=rows14().filter(r=>r.type==='grant');
      assert.deepEqual(all.map(g=>g.request),['g1','g2','g3']);
      // La nota queda en la actividad del turno, contraída por defecto (incidencia 1): se comprueba guardada y al desplegarla.
      const saved=(await invoke('list_messages',{conversationId:cid,includeSessions:false})).messages.filter(m=>m.role==='assistant').at(-1);
      assert((saved.items??[]).some(i=>i.kind==='notice'&&/sin volver a preguntar/.test(i.text??'')),'nota guardada de la aprobación automática');
      await page.evaluate(()=>[...document.querySelectorAll('.activity-head')].at(-1)?.click());
      await until(()=>page.evaluate(()=>document.body.innerText.includes('sin volver a preguntar')),'nota visible al desplegar la actividad',5000);
      await shot14('permiso-sesion-resuelto');
      result.v1014.grants=all.map(g=>g.request+':'+g.behavior+':'+g.destinations.join('|'));
    });
    await step('1.0.14 · contexto de Claude en vivo durante el turno',async()=>{
      await newChat14('claude',/Haiku/);
      const first=await sendTagged('INSIGHTS-CLAUDE-1014');
      await finished(first);
      const known=await until(()=>page.evaluate(()=>{const b=document.querySelector('.ctx-btn');return b?.dataset.known?b.getAttribute('aria-label'):null;}),'ventana de Claude conocida',8000);
      await typeComposer('[QA:CTX-1014] contexto en vivo');
      await sendComposer();
      await until(()=>running(first),'turno de Claude activo',8000);
      const seen=new Set();
      await until(async()=>{const l=await page.evaluate(()=>document.querySelector('.ctx-btn')?.getAttribute('aria-label')??'');if(/% ocupado/.test(l))seen.add(l);return seen.size>=2;},'el indicador cambia durante el turno',8000);
      assert(await running(first),'medido con el turno en curso');
      await shot14('contexto-claude-en-vivo');
      writeFileSync(join(spec.root,'CTX-1014.release'),'');
      await finished(first);
      result.v1014.claudeContext={before:known,live:[...seen]};
    });
    await step('1.0.14 · repetir bootstrap conserva una conversación provisional abierta',async()=>{
      const current=await invoke('create_conversation',{projectId:'qa-project',title:null,worktreeId:null});
      for(let i=0;i<3;i++)assert((await invoke('bootstrap')).conversations.some(c=>c.id===current.id),'bootstrap borró el provisional');
      await invoke('set_draft',{conversationId:current.id,draft:'borrador conservado'});
      assert.equal((await invoke('bootstrap')).conversations.find(c=>c.id===current.id)?.draft,'borrador conservado');
      await invoke('set_draft',{conversationId:current.id,draft:''});
      assert.equal(await invoke('discard_empty_conversation',{id:current.id}),true,'descarte explícito del provisional de prueba');
    });
    await step('1.0.14 · Duo: configuración, progreso compacto, objetivo parcial y Continuar',async()=>{
      // Traza acotada al perfil sintético. Tauri protege `invoke` (no writable): no se sustituye.
      await page.evaluate(()=>{
        window.__qaDuoSend=[];
        const trace=window.__qaDuoSend;
        const seen=new Set();
        new MutationObserver(()=>{for(const t of document.querySelectorAll('.toast')){const text=t.textContent.trim();if(!seen.has(text)){seen.add(text);trace.push({toast:text,tone:t.dataset.tone});}}})
          .observe(document.querySelector('.toast-stack'),{childList:true,subtree:true,characterData:true});
        document.addEventListener('click',event=>{if(event.target.closest?.('.send-btn'))trace.push({click:true,button:event.target.closest('.send-btn').outerHTML,text:document.querySelector('.composer-input')?.value});},true);
        window.addEventListener('unhandledrejection',event=>trace.push({rejection:String(event.reason)}));
        window.addEventListener('error',event=>trace.push({error:event.message}));
      });
      await closeOverlays();
      await newDuoChat();
      await page.evaluate(()=>document.querySelector('.duo-btn').click());
      const menu=await until(()=>page.evaluate(()=>document.querySelector('.duo-menu')?.textContent??null),'menú Duo',8000);
      assert(/Revisar el plan antes de construir/.test(menu)&&/Permisos de Codex/.test(menu),'menú: '+menu);
      await shot14('duo-menu');
      assert(await page.evaluate(()=>{const s=document.querySelector('.duo-menu [role="switch"][aria-label="Revisar el plan antes de construir"]');if(!s||s.getAttribute('aria-checked')!=='true')return false;s.click();return true;}),'aprobación automática visible');
      await until(async()=>(await invoke('bootstrap')).settings['duo.approval']==='auto','aprobación automática guardada',5000);
      await closeOverlays();
      const marker='QA-1014-DUO-'+crypto.randomUUID();
      await typeComposer('[QA:DUO-PARTIAL] Crea hola.txt con un saludo · '+marker);
      await sendComposer();
      const cid=await until(async()=>(await invoke('search_conversations',{query:marker})).find(r=>r.conversationId)?.conversationId,'conversación Duo parcial',15000);
      await until(async()=>(await duoRun(cid))?.run.state==='building','inicio automático de la construcción sin aprobación manual',15000);
      const progress=await until(()=>page.evaluate(()=>{const n=document.querySelector('.duo-card .duo-now');if(!n)return null;const lh=parseFloat(getComputedStyle(n).lineHeight)||16;return {text:n.textContent.trim(),lines:Math.round(n.getBoundingClientRect().height/lh)};}),'progreso de Duo',10000);
      assert.equal(progress.lines,1,'progreso compacto: '+JSON.stringify(progress));
      await shot14('duo-progreso-compacto');
      writeFileSync(join(spec.root,'DUO-PARTIAL-BUILD.release'),'');
      const partial=await duoUntil(cid,['completed','completedWithNotes','incomplete','awaitingIntervention','failed'],'resultado parcial');
      assert.equal(partial.run.state,'incomplete','objetivo parcial: '+partial.run.state);
      assert.equal(partial.run.config?.maxMinutes??null,null,'sin límite de duración por defecto');
      await until(()=>page.evaluate(()=>/parcial|pendiente|Incompleto/i.test((document.querySelector('.duo-card .duo-status-line')?.textContent??'')+(document.querySelector('.duo-card .duo-goal')?.textContent??''))),'estado parcial en la tarjeta',8000);
      const hidden=await page.evaluate(()=>[...document.querySelectorAll('.msg-user')].filter(e=>e.offsetParent&&/Fase de construcción|Fase de revisión/.test(e.textContent)).length);
      assert.equal(hidden,0,'transferencias internas ocultas por defecto');
      await page.evaluate(()=>document.querySelector('.duo-card .duo-expand')?.click());
      const order=await until(()=>page.evaluate(()=>{const d=document.querySelector('.duo-card .duo-details');return d?[...d.querySelectorAll('h4')].map(h=>h.textContent.trim()):null;}),'detalles',5000);
      // 12: jerarquía Requisitos → Fases → Evidencias → Hallazgos, solo si hay hallazgos.
      const from=order.findIndex(t=>t.startsWith('Requisitos'));
      const idx=['Fases','Evidencias'].map(h=>order.findIndex((t,i)=>i>from&&t.startsWith(h)));
      assert(from>=0&&idx.every(i=>i>from)&&idx.every((v,i,a)=>!i||v>a[i-1]),'orden de los detalles: '+JSON.stringify(order));
      const lastReview=partial.phases.filter(p=>p.kind==='review'&&p.status==='done').at(-1);
      const findings=lastReview?.contract?.findings??[];
      const findingsIndex=order.findIndex(t=>t.startsWith('Hallazgos'));
      assert.equal(findingsIndex>=0,findings.length>0,'la sección de hallazgos corresponde a la revisión');
      if(findings.length)assert(findingsIndex>idx.at(-1),'hallazgos después de evidencias');
      await page.evaluate(()=>document.querySelector('.duo-card').scrollIntoView({block:'center'}));
      await shot14('duo-parcial-detalles');
      assert(await clickText('.duo-card button',/^Continuar y resolver lo pendiente$/),'Continuar');
      await until(()=>clickText('.duo-card button',/^Continuar ahora$/),'confirmar Continuar',5000);
      await until(async()=>{const v=await duoRun(cid);return v?.run.revision>partial.run.revision&&v.phases.some(p=>p.kind==='fix');},'Continuar aceptado con nueva fase y revisión de estado',10000);
      const done=await duoUntil(cid,['completed','completedWithNotes','incomplete','awaitingIntervention','failed'],'tras Continuar',30000);
      assert.equal(done.run.state,'completed','tras continuar: '+done.run.state);
      assert.deepEqual(done.phases.map(p=>p.kind),['plan','build','review','fix','review']);
      await page.evaluate(()=>document.querySelector('.duo-card').scrollIntoView({block:'center'}));
      await shot14('duo-continuado');
      await invoke('set_setting',{key:'duo.approval',value:'manual'});
      result.v1014.duo={progress,partial:partial.run.state,detail:partial.run.detail,details:order,afterContinue:done.run.state,phases:done.phases.map(p=>p.kind)};
    });
    await step('1.0.14 · Workbench, datos y diagnóstico, cuentas y estadísticas',async()=>{
      await closeOverlays();
      await page.evaluate(()=>document.querySelector('#workbench-toggle')?.click());
      await until(()=>page.evaluate(()=>!!document.querySelector('#workbench[open]')),'Workbench abierto',8000);
      await delay(500);
      await shot14('workbench');
      await closeOverlays();
      const sections={};
      await openSettings();
      for(const [id,re] of [['data',/^Datos y diagnóstico$/],['accounts',/^Cuentas y uso$/],['statistics',/^Estadísticas$/]]){
        await until(()=>settingsNav(re),id,5000);
        await delay(400);
        sections[id]=await page.evaluate(()=>{const d=document.querySelector('.settings-dialog');const main=d.querySelector('.settings-main')??d;return main.innerText.slice(0,1500);});
        await shot14('ajustes-'+id);
      }
      await closeSettings();
      assert(/Estadísticas opcionales/.test(sections.data),'controles de privacidad visibles');
      assert(!/comunicado por el proveedor|estimado por la CLI/.test(sections.statistics+sections.accounts),'sin procedencia técnica');
      result.v1014.settings=Object.fromEntries(Object.entries(sections).map(([k,v])=>[k,v.slice(0,400)]));
    });
    // ---------------- 1.0.15 · Security & Simplicity en la aplicación compilada ----------------
    result.v1015={};
    const shot15=name=>page.screenshot({path:join(out,basename(evidence,'.json')+'-1015-'+name+'.png')});
    await step('1.0.15 · Dock global, orbes Halo y accesos sin duplicar',async()=>{
      await closeOverlays();
      const dock=await until(()=>page.evaluate(()=>{
        const d=document.querySelector('nav.dock');if(!d)return null;
        const r=d.getBoundingClientRect();
        const labels=[...d.querySelectorAll('.dock-btn, .halo-orb')].map(b=>b.getAttribute('aria-label')??'');
        const orbs=[...d.querySelectorAll('.halo-orb')].map(o=>({agent:o.dataset.agent,state:o.dataset.state}));
        const dup=['[data-activity-center]','[data-support-link]','[data-update-link]','.side-foot','.rail-btn'].filter(s=>[...document.querySelectorAll(s)].some(e=>!e.closest('.dock')));
        return orbs.every(o=>o.state&&o.state!=='loading')?{width:r.width,labels,orbs,dup}:null;
      }),'Dock con orbes resueltos',15000);
      assert(Math.abs(dock.width-56)<=0.5,'anchura del Dock: '+dock.width);
      for(const re of [/^(Ocultar|Mostrar) conversaciones$/,/^Conversación$/,/^Estadísticas$/,/^Ayuda$/,/^Ajustes$/])
        assert(dock.labels.some(l=>re.test(l)),'acceso '+re+' en '+JSON.stringify(dock.labels));
      assert(!dock.labels.some(l=>/^(Proyectos|Cuentas)/.test(l)),'Proyectos y Cuentas fuera del Dock');
      assert.deepEqual(dock.orbs.map(o=>o.agent),['claude','codex']);
      assert.deepEqual(dock.dup,[],'accesos duplicados fuera del Dock');
      await shot15('dock');
      // Cada orbe abre su panel con estado legible (los fixtures no inventan cuota: vacío o error son válidos).
      for(const agent of ['claude','codex']){
        await page.evaluate(a=>document.querySelector(`.halo-orb[data-agent="${a}"]`).click(),agent);
        const panel=await until(()=>page.evaluate(()=>document.querySelector('.halo-panel-body')?.textContent?.trim()||null),'panel de cuota '+agent,5000);
        assert(new RegExp(agent==='claude'?'Claude Code':'Codex').test(panel),'panel '+agent+': '+panel);
        await shot15('orbe-'+agent);
        await page.keyboard.press('Escape');
        await until(()=>page.evaluate(()=>!document.querySelector('.halo-panel-body')),'cierre del panel '+agent,5000);
      }
      // Ctrl+B oculta y muestra la barra de conversaciones desde el Dock.
      const shown=()=>page.evaluate(()=>!!document.querySelector('aside.sidebar, .sidebar'));
      const before=await shown();
      await page.evaluate(()=>[...document.querySelectorAll('.dock .dock-btn')].find(b=>/conversaciones$/.test(b.getAttribute('aria-label')??''))?.click());
      await until(async()=>(await shown())!==before,'conmutador de conversaciones',5000);
      await page.evaluate(()=>[...document.querySelectorAll('.dock .dock-btn')].find(b=>/conversaciones$/.test(b.getAttribute('aria-label')??''))?.click());
      await until(async()=>(await shown())===before,'conversaciones restauradas',5000);
      // Estadísticas abre su sección de Ajustes; Ajustes no reabre en ella.
      await page.evaluate(()=>document.querySelector('.dock .dock-btn[aria-label="Estadísticas"]').click());
      await until(()=>page.evaluate(()=>!!document.querySelector('.settings-dialog[open]')&&document.querySelector('.dock .dock-btn[aria-label="Estadísticas"]').getAttribute('aria-current')==='page'),'Estadísticas desde el Dock',8000);
      await shot15('estadisticas');
      await closeSettings();
      result.v1015.dock={labels:dock.labels,orbs:dock.orbs};
    });
    await step('1.0.15 · arrastre real de archivos y autorización de adjuntos (DUO-SEC-0003)',async()=>{
      await newChat14('claude');
      // Dentro del proyecto sintético: el contrato aislado no admite adjuntos de otras rutas.
      const dropDir=join(spec.root,'project','arrastre');mkdirSync(dropDir,{recursive:true});
      const dropped=join(dropDir,'arrastrado.txt'),other=join(dropDir,'no-arrastrado.txt');
      writeFileSync(dropped,'Adjunto arrastrado en la QA nativa 1.0.15\n');writeFileSync(other,'No autorizado\n');
      // Registro de avisos desde antes de soltar (un rechazo del backend aparece como toast y caduca).
      await page.evaluate(()=>{window.__qaDropToasts=[];new MutationObserver(()=>{for(const t of document.querySelectorAll('.toast')){const x=t.textContent.trim();if(!window.__qaDropToasts.includes(x))window.__qaDropToasts.push(x);}}).observe(document.querySelector('.toast-stack')??document.body,{childList:true,subtree:true,characterData:true});});
      // Arrastre OLE real desde otro proceso sobre la ventana de Duovra (WebView2 → Tauri DragDropEvent).
      const outcome=execFileSync('powershell.exe',['-NoProfile','-STA','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve(here,'drop-files.ps1'),'-TargetPid',String(result.pid),'-Paths',dropped],{encoding:'utf8',timeout:60000,windowsHide:true}).trim();
      result.v1015.dropOutcome=outcome;
      const diagnose=async()=>{
        const convs=(await invoke('bootstrap')).conversations.slice(0,4);
        result.v1015.dropDiagnosis=await Promise.all(convs.map(async c=>({id:c.id,title:c.title,draftAttachments:c.draftAttachments,inspect:await invoke('inspect_attachments',{conversationId:c.id,paths:[dropped]}).catch(e=>String(e))})));
        result.v1015.dropToasts=await page.evaluate(()=>window.__qaDropToasts);
        persist();
      };
      const chip=await until(()=>page.evaluate(()=>[...document.querySelectorAll('.attach-chip')].map(c=>c.textContent.trim()).find(t=>t.includes('arrastrado.txt'))??null),'adjunto arrastrado en el compositor ('+outcome+')',15000).catch(async error=>{
        await diagnose();throw error;
      });
      await shot15('adjunto-arrastrado');
      // El backend solo acepta el borrador si la ruta quedó autorizada por el arrastre (set_draft_attachments).
      const conv=await until(async()=>(await invoke('bootstrap')).conversations.find(x=>(x.draftAttachments??[]).some(p=>p.toLowerCase()===dropped.toLowerCase()))?.id??null,'borrador con el adjunto arrastrado aceptado por el backend',10000).catch(async error=>{await diagnose();throw error;});
      const seen=await invoke('inspect_attachments',{conversationId:conv,paths:[dropped,other]});
      assert.equal(seen[0].exists,true,'metadatos del arrastrado: '+JSON.stringify(seen));
      assert.equal(seen[1].unavailable,true,'sin metadatos de lo no arrastrado: '+JSON.stringify(seen));
      const denied=await invoke('set_draft_attachments',{conversationId:conv,paths:[dropped,other]}).then(()=>null,e=>String(e));
      assert(denied&&/Adjunto no autorizado/.test(denied),'borrador con ruta ajena rechazado: '+denied);
      result.v1015.attachments={chip,inspect:seen.map(s=>({exists:s.exists??null,unavailable:s.unavailable??null})),denied:denied.slice(0,120)};
      // Se retira el adjunto para no arrastrarlo a otros pasos.
      await page.evaluate(()=>document.querySelector('.attach-chip button, .attach-chip [aria-label^="Quitar"]')?.click());
    });
    // ---------------- 1.0.16 · Clarity & Refinement: DPI, ventana, Live Preview y visores nativos ----------------
    await v1016Steps({step,page,invoke,until,result,out,evidence,here,closeOverlays,openSettings,settingsNav,closeSettings,
      newChat14,newDuoChat,typeComposer,sendComposer,clickText});
    persist();
    }
    result.status='native-smoke-passed';
  }
} catch(error) {
  result.status=error.code==='QA_RESOURCE_STOP'||pressure?'blocked-resource':'failed';
  if(pressure)result.resourceStop=pressure;
  result.error=String(error);
  // Diagnóstico de interfaz: captura y estado del compositor y de Duo en el momento del fallo.
  if(failPage&&trustedBrowser&&!pressure){
    try{
      await failPage.screenshot({path:join(out,basename(evidence,'.json')+'-fallo.png')});
      result.failureDom=await failPage.evaluate(()=>({duoBtn:document.querySelector('.duo-btn')?.outerHTML?.slice(0,1500)??null,
        composer:document.querySelector('.composer')?.innerText?.slice(0,800)??null,cards:document.querySelectorAll('.duo-card').length,
        dialog:!!document.querySelector('dialog[open]'),send:document.querySelector('.send-btn')?.outerHTML,
        sendTrace:window.__qaDuoSend??null,toasts:[...document.querySelectorAll('[role="status"],[role="alert"]')].map(e=>e.textContent.trim()).filter(Boolean).slice(0,6)}));
    }catch(e){result.failureDom={error:String(e)};}
  }
  // Diagnóstico: si un fixture de proveedor no arranca, se reproduce con el mismo Node y el mismo entorno
  // mínimo que usa la aplicación (qa_isolation::Session::command) y se guarda su salida.
  if(/initialize/.test(result.error)&&result.root&&existsSync(join(result.root,'codex-fixture.mjs'))){
    try{
      const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,DUOVRA_QUEUE_FIXTURE:result.root,CODEX_HOME:join(result.root,'profiles','codex-default'),
        CLAUDE_CONFIG_DIR:join(result.root,'profiles','claude-default'),HOME:result.root,USERPROFILE:result.root,TMP:join(result.root,'tmp'),TEMP:join(result.root,'tmp')};
      const probe=require('node:child_process').spawnSync(realpathSync(process.execPath),[join(result.root,'codex-fixture.mjs'),'codex','app-server'],
        {cwd:join(result.root,'project'),env,input:'{"id":1,"method":"initialize","params":{}}\n',encoding:'utf8',timeout:10000,windowsHide:true});
      result.fixtureProbe={status:probe.status,signal:probe.signal,stdout:String(probe.stdout).slice(0,2000),stderr:String(probe.stderr).slice(-4000),error:probe.error?String(probe.error):null};
    }catch(e){result.fixtureProbe={error:String(e)};}
  }
} finally {
  stopped=true;
  clearInterval(watchdog);
  if(trustedBrowser&&browser){try{await browser.close();result.cleanup.push({name:'cdp',ok:true});}catch(e){result.cleanup.push({name:'cdp',ok:false,error:String(e)});}}
  for(const [name,proc] of [['child',child],['monitor',monitor]]){
    if(!proc)continue;
    try{killOwned(proc);await exitOf(proc);result.cleanup.push({name,ok:proc.exitCode!==null||proc.signalCode!==null});}
    catch(e){result.cleanup.push({name,ok:false,error:String(e)});}
  }
  monitorReader?.close();
  if(cdpPort){
    const probe=createServer();
    try{
      await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(cdpPort,'127.0.0.1',resolve);});
      await new Promise((resolve,reject)=>probe.close(e=>e?reject(e):resolve()));
      result.cleanup.push({name:'cdp-port-released',ok:true});
    }catch(e){result.cleanup.push({name:'cdp-port-released',ok:false,error:String(e)});}
  }
  result.status=finalStatus(result.status,result.cleanup);
  result.endedAt=new Date().toISOString();persist();
}
console.log('Resultado provisional pendiente del supervisor',evidence);
process.exit(['build-passed','native-smoke-passed'].includes(result.status)?0:result.status==='blocked-resource'?2:1);

