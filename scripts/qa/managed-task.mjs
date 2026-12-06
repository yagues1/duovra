import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,createWriteStream,realpathSync,copyFileSync,mkdirSync,rmSync,existsSync} from 'node:fs';
import {resolve,dirname,join,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {freemem} from 'node:os';
import {validateTicket} from './visual-stage-c/isolation.mjs';
import {advanceWatchdog} from './managed-watchdog.mjs';
import {sourceProof,readRustArtifact,makeRustCandidate,verifyRustCandidate,RUST_TEST_EXE} from './rust-artifact.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../..'),out=join(root,'output','qa','managed');
const get=name=>process.argv.find(a=>a.startsWith('--'+name+'='))?.slice(name.length+3);
const task=get('task');
const phase=['distribution-clean','distribution-upgrade','distribution-portable','distribution-restore','distribution-updater-run'].includes(task)?'run':'build';
const ticket=resolve(get('preflight')??'missing'),evidence=resolve(get('session-evidence')??'missing');
assert(['rust-tests','rust-compile','rust-run','rust-check','release','release-stage','distribution-updater-build','distribution-updater-run','distribution-clean','distribution-upgrade','distribution-portable','distribution-restore'].includes(task)&&get('mode')===phase);
assert(dirname(ticket)===out&&/^preflight-\d{8}-\d{6}-\d{3}\.json$/.test(basename(ticket)));
assert(evidence===join(out,basename(ticket,'.json')+'-session.json'));
const p=JSON.parse(readFileSync(ticket,'utf8').replace(/^\uFEFF/,''));
validateTicket(p,{root,parentPid:process.ppid});assert(p.operation===phase&&p.task===task);
const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true}).trim();
assert(git(['branch','--show-current'])==='feat/duovra-1.0.17');
execFileSync('git',['merge-base','--is-ancestor','359ac7a233dba95f4d13cb9240ef10597b46f5c3','HEAD'],{cwd:root,windowsHide:true});
assert(realpathSync(git(['rev-parse','--show-toplevel']))===realpathSync(root));
assert(realpathSync(process.env.TEMP)===realpathSync(evidence+'.scratch'));
const result={mode:'managed',task,status:'starting',supervisedPid:process.pid,cleanup:[],startedAt:new Date().toISOString()};
const persist=()=>writeFileSync(evidence,JSON.stringify({...result,status:'awaiting-supervisor',provisionalStatus:result.status},null,2));
persist();
let monitor,child,reader,watchdog,pressure,lastSample=0,stopped=false,shortTemp=null;
const abort=reason=>{
  if(stopped||pressure)return;pressure=String(reason);
  if(child?.exitCode===null&&child?.signalCode===null)child.kill();
};
const resources=join(out,basename(evidence,'.json')+'-resources.jsonl');
const logfile=join(out,basename(evidence,'.json')+'.log');
const log=createWriteStream(logfile,{flags:'wx'});
const waitExit=p=>p.exitCode!==null||p.signalCode!==null?Promise.resolve(p.exitCode):new Promise((res,rej)=>{p.once('exit',res);p.once('error',rej)});
try{
  // Las instalaciones y recorridos WebView2 usan el perfil de ejecución del monitor.
  // Las compilaciones y el binario de pruebas Rust conservan el perfil de compilación.
  monitor=spawn('powershell.exe',['-NoProfile','-NonInteractive','-File',join(here,'visual-stage-c','monitor.ps1'),'-Preflight',ticket,'-Owner',String(process.pid),'-Phase',phase],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  monitor.on('error',abort);monitor.on('exit',()=>abort('monitor-exit'));
  reader=createInterface({input:monitor.stdout});
  reader.on('line',line=>{
    try{
      writeFileSync(resources,line+'\n',{flag:'a'});
      const r=JSON.parse(line.replace(/^\uFEFF/,''));
      if(r.reason||r.phase!==phase||!Number.isFinite(r.sample?.AvailableMiB))abort(r.reason??'monitor-invalid');
      else lastSample=Date.now();
    }catch(e){abort(e);}
  });
  const until=Date.now()+15000;
  while(!pressure&&!lastSample&&Date.now()<until)await delay(100);
  let watchdogState=null;
  const checkWatchdog=()=>{
    const now=Date.now(),freeMiB=freemem()/1024**2;
    watchdogState=advanceWatchdog(watchdogState,{now,lastSample,freeMiB});
    if(watchdogState.reason){result.watchdog=watchdogState;abort(watchdogState.reason);}
  };
  checkWatchdog();
  if(pressure)throw Error(pressure);
  watchdog=setInterval(checkWatchdog,1000);
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(ANTHROPIC_|OPENAI_|CLAUDE_|CODEX_|DUOVRA_|WEBVIEW2_|TAURI_SIGNING_|TAURI_CONFIG|STUDIO_REPORT_ENDPOINT|STUDIO_TELEMETRY_ENDPOINT|VITE_|NODE_OPTIONS)/i.test(k)));
  env.CARGO_BUILD_JOBS='1';env.CARGO_NET_OFFLINE='true';
  if(task==='release-stage' && process.env.GITHUB_ACTIONS!=='true')throw Error('Release stage supervisado: solo en el runner de Actions');
  if(task==='release')env.DUOVRA_MANAGED_STAGE=evidence+'.scratch';
  if(task==='rust-run'||task==='rust-tests'){
    // El scratch de sesión supera MAX_PATH junto con las rutas de las pruebas (SQLite/Git fallan con
    // «unable to open database file»). Las pruebas usan un TEMP corto propio, que se elimina siempre.
    shortTemp=join(process.env.LOCALAPPDATA,'Temp','dqa-'+basename(ticket,'.json').slice(10));
    assert(!existsSync(shortTemp),'QA: TEMP corto ya existente');
    mkdirSync(shortTemp);env.TEMP=shortTemp;env.TMP=shortTemp;result.shortTemp=shortTemp;
  }
  const scratch=evidence+'.scratch';
  const proof=task==='rust-compile'?sourceProof(root):null;
  const releaseBuild=task==='release'||task==='release-stage';
  let executable=releaseBuild?process.execPath:'powershell.exe';
  let args=releaseBuild?[join(root,'scripts','release','build-windows.mjs'),task==='release-stage'?'--stage':'--unsigned']:['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(here,'rust-cached-tests.ps1'),'-Scratch',scratch];
  if(task.startsWith('distribution-')){
    assert(process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REPOSITORY==='yagues1/duovra-review-1.0.17'&&process.env.GITHUB_ACTIONS==='true','QA: runner privado requerido');
    executable=process.execPath;
    args=task==='distribution-updater-build'?[join(here,'update-flow-build.mjs'),'--phase7']:[join(here,'upgrade','phase7-run.mjs'),task];
  }
  if(task==='rust-compile')args.push('-CompileOnly');
  if(task==='rust-check')args.push('-CheckOnly');
  if(task==='rust-run'){
    const artifact=readRustArtifact(root);
    for(const name of Object.keys(artifact.manifest.files))copyFileSync(join(artifact.dir,name),join(scratch,name));
    verifyRustCandidate(root,scratch,artifact.manifest);
    executable=join(scratch,RUST_TEST_EXE);
    args=['--test-threads=1'];
    // Mediciones (`#[ignore]`): una sola prueba exacta, con su salida, sobre el mismo artefacto acreditado.
    const filter=get('filter');
    if(filter){assert(/^[a-z0-9_:]+$/.test(filter),'QA: filtro no válido');args=['--ignored','--exact',filter,'--nocapture','--test-threads=1'];result.filter=filter;}
    // Windows expone normalmente `Path`: dos variantes hacen que Node conserve solo la primera.
    env.PATH=scratch+';'+(env.PATH??env.Path??'');delete env.Path;
    if(process.argv.includes('--phase3-retry')){
      assert(!filter,'QA: filtros incompatibles');
      const failed=JSON.parse(readFileSync(join(here,'phase3-rust-retry.json'),'utf8'));
      assert(Array.isArray(failed)&&failed.length>0&&failed.length<=42&&failed.every(n=>/^[a-z0-9_:]+$/.test(n)));
      args.push('--exact',...failed);result.selection='affected-regressions';result.referenceRuns=['47379738850','47380980632','47382774047'];result.selectedTests=failed;
    }
    env.GIT_CEILING_DIRECTORIES=shortTemp;
    result.rustArtifact=artifact.manifest;
  }
  child=spawn(executable,args,{cwd:task==='rust-run'?join(root,'src-tauri'):root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{log.write(chunk);process.stdout.write(chunk);});
  const exit=await waitExit(child);
  if(task==='rust-compile'&&exit===0&&!pressure)result.rustCandidate=makeRustCandidate(root,scratch,proof);
  result.exitCode=exit;result.status=pressure?'blocked-resource':exit===0?(task==='rust-compile'?'rust-compile-passed':'task-passed'):'failed';
}catch(error){result.error=String(error);result.status=pressure?'blocked-resource':'failed';}
finally{
  stopped=true;clearInterval(watchdog);
  if(pressure)result.reason=pressure;
  for(const [name,p] of [['child',child],['monitor',monitor]]){
    if(!p)continue;
    try{if(p.exitCode===null&&p.signalCode===null)p.kill();await waitExit(p);result.cleanup.push({name,ok:true});}
    catch(e){result.cleanup.push({name,ok:false,error:String(e)});}
  }
  if(shortTemp){
    try{rmSync(shortTemp,{recursive:true,force:true});assert(!existsSync(shortTemp));result.cleanup.push({name:'short-temp',ok:true});}
    catch(e){result.cleanup.push({name:'short-temp',ok:false,error:String(e)});}
  }
  reader?.close();
  await new Promise(r=>log.end(r));
  result.endedAt=new Date().toISOString();persist();
}
process.exitCode=['task-passed','rust-compile-passed'].includes(result.status)?0:result.status==='blocked-resource'?2:1;
// Tras una parada, cargo y rustc sobreviven al hijo directo y retienen sus tuberías: sin salida explícita
// el supervisor no cierra el Job Object y la carga sigue viva hasta que terminan por su cuenta.
process.exit(process.exitCode);
