import assert from 'node:assert/strict';
import { win32 as path } from 'node:path';
import { randomUUID } from 'node:crypto';

export const identifier='dev.duovra.studio.qa.isolated';

/**
 * Perfil de supervisión de recursos por modo (DUO-AUD-0090). Solo «build» compila; cualquier otro
 * valor, incluido «run», recibe el perfil de la aplicación en ejecución.
 */
export function monitorPhase(mode) {
  return mode === 'build' ? 'build' : 'run';
}
/**
 * Arranque en frío de WebView2 (relevo 28/11/2026, sesión preflight-20261128-122948-684): al crear el
 * entorno, el runtime lee sus DLL y recursos desde disco (11.459 páginas/s, 0 escrituras, 1.655 MiB
 * libres). Durante los primeros 30 s tras crear el proceso, un aviso de paginación sin escrituras y con
 * margen físico y comprometido se registra sin abortar. Cualquier escritura de página, RAM < 1.024 MiB,
 * margen comprometido < 1.536 MiB, compromiso >= 90 %, contadores lentos (> 10 s), archivo de paginación
 * casi lleno, otro motivo, una muestra previa de la ventana con escrituras o una muestra fuera de la
 * ventana detienen la sesión.
 */
export const STARTUP_GRACE_MS=30000;
// El monitor devuelve solo el primer motivo de Get-StagePressure: un aviso de paginación puede ocultar
// en la misma muestra contadores bloqueados (fallo del supervisor), compromiso >= 90 % o, en
// «sustained-paging», escrituras de la muestra anterior. Por eso se vuelven a comprobar aquí todas las
// muestras de la ventana del monitor (la actual y las previas que recibe `recent`).
const quietRead=s=>!!s&&s.PageWritesSec===0&&s.AvailableMiB>=1024&&(s.CommitLimitMiB-s.CommittedMiB)>=1536&&
  Number.isFinite(s.CommitPercent)&&s.CommitPercent<90&&(s.CounterMs===undefined||s.CounterMs<=10000)&&
  (s.PageFileFreeMiB===undefined||s.PageFileFreeMiB>=256);
export function startupBurst(record,msSinceSpawn,recent=[]){
  const s=record?.sample;
  return Number.isFinite(msSinceSpawn)&&msSinceSpawn>=0&&msSinceSpawn<STARTUP_GRACE_MS&&
    ['severe-paging','sustained-paging'].includes(record?.reason)&&record?.phase==='run'&&
    [s,...recent].every(quietRead);
}
export const origin='http://tauri.localhost';
const canonical=(value)=>path.normalize(String(value).replace(/^\\\\\?\\/, '')).toLowerCase();
const same=(actual,expected,label)=>assert(typeof actual==='string'&&canonical(actual)===canonical(expected), 'QA: '+label);
export function browserArgs(port) {
  assert(Number.isInteger(port)&&port>=1024&&port<=65535);
  // DUO-AUD-0047: sin depuración remota; el puerto es el del puente CDP propio de la compilación QA.
  return `--disable-background-networking --disable-sync --disable-component-update --proxy-server=http://127.0.0.1:1 --proxy-bypass-list=<-loopback>;127.0.0.1 --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"`;
}
export function launchSpec({temp,node,port,parentEnv={},nonce=randomUUID(),activationToken=randomUUID()}) {
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(nonce));
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(activationToken)&&activationToken!==nonce);
  assert(path.isAbsolute(temp)&&path.isAbsolute(node)&&path.basename(node).toLowerCase()==='node.exe');
  const root=path.join(temp,'duovra-isolated-'+nonce);
  const env={};
  // ProgramData: sin ella el servidor DevTools de WebView2/Edge 158 no arranca (comprobado 28/11/2026).
  for (const key of ['SystemRoot','WINDIR','ComSpec','ProgramData']) {
    const value=Object.entries(parentEnv).find(([k])=>k.toLowerCase()===key.toLowerCase())?.[1];
    if(value)env[key]=value;
  }
  Object.assign(env,{
    TEMP:temp,TMP:temp,USERPROFILE:root,HOME:root,APPDATA:path.join(root,'data'),LOCALAPPDATA:path.join(root,'data'),
    DUOVRA_ISOLATED_QA_SESSION:nonce,DUOVRA_ISOLATED_QA_ROOT:root,DUOVRA_ISOLATED_QA_NODE:node,
    DUOVRA_ISOLATED_QA_TOKEN:activationToken,
    DUOVRA_ISOLATED_QA_PORT:String(port),WEBVIEW2_USER_DATA_FOLDER:path.join(root,'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:browserArgs(port),
  });
  return {root,nonce,port,env,activationToken};
}
export function validateProof(proof,{root,nonce,pid,activated,executable,node,git}) {
  assert(proof?.schema===1&&proof.identifier===identifier&&proof.nonce===nonce&&proof.pid===pid&&Number.isInteger(pid)&&pid>0,'QA: identidad de proceso incorrecta');
  same(proof.root,root,'raíz');same(proof.database,path.join(root,'data','studio.sqlite3'),'SQLite');
  same(proof.webview,path.join(root,'webview'),'WebView');same(proof.project,path.join(root,'project'),'proyecto');
  same(proof.executable,executable,'ejecutable efectivo');same(proof.node,node,'Node efectivo');
  if(git)same(proof.executables?.git,git,'Git efectivo');
  assert(proof.providerTransport==='local-stdio-fixtures'&&proof.reportingEnabled===false&&proof.updaterEnabled===false&&proof.personalFallback===false&&proof.webviewDirectoryConfigured===true,'QA: políticas no acreditadas');
  assert(typeof proof.activated==='boolean'&&(activated===undefined||proof.activated===activated),'QA: estado de activación incorrecto');
  assert(Array.isArray(proof.accounts)&&proof.accounts.length===4,'QA: cuentas');
  for(const agent of ['claude','codex']) {
    same(proof.executables?.[agent],path.join(root,agent+'-fixture.mjs'),'ejecutable '+agent);
    same(proof.defaultProfiles?.[agent],path.join(root,'profiles',agent+'-default'),'perfil predeterminado '+agent);
    for(const suffix of ['a','b']) {
      const accounts=proof.accounts.filter(a=>a.id===`qa-${agent}-${suffix}`&&a.agent===agent);
      assert(accounts.length===1,'QA: cuenta '+agent+'-'+suffix);
      same(accounts[0].configDir,path.join(root,'profiles',agent+'-'+suffix),'perfil '+agent+'-'+suffix);
    }
  }
  return true;
}
export async function authorizePage(browser,expected) {
  const pages=browser.contexts().flatMap(c=>c.pages());
  assert(pages.length===1,'QA: número de páginas incorrecto');
  const page=pages[0];
  assert(new URL(page.url()).origin===origin,'QA: origen nativo incorrecto');
  const id=await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('plugin:app|identifier'));
  assert.equal(id,identifier,'QA: aplicación no autorizada');
  const proof=await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('qa_attestation'));
  validateProof(proof,expected);
  const current=browser.contexts().flatMap(c=>c.pages());
  assert(current.length===1&&current[0]===page&&new URL(page.url()).origin===origin,'QA: página cambió durante la acreditación');
  return page;
}

// La activación se emite solo después de acreditar la identidad y el bloqueo de red.
export async function activatePage(browser,expected,probe) {
  const page=await authorizePage(browser,{...expected,activated:false});
  assert(await probe(page),'QA: bloqueo externo no acreditado');
  assert.equal(await authorizePage(browser,{...expected,activated:false}),page);
  await page.evaluate(token=>window.__TAURI_INTERNALS__.invoke('qa_activate',{token}),expected.activationToken);
  assert.equal(await authorizePage(browser,{...expected,activated:true}),page);
  return page;
}
