import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,lstatSync,realpathSync,mkdirSync,copyFileSync,renameSync,rmSync,existsSync} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {assertSupervisedRelease} from './native-isolated/cleanup-contract.mjs';

export const RUST_TEST_EXE='duovra_lib-tests.exe';
const names=[RUST_TEST_EXE,'WebView2Loader.dll'];
// La procedencia cubre solo lo que entra en la compilación Rust: src-tauri (sin target) y el runner.
const RUST_SCOPE='src-tauri';
const RUNNER='scripts/qa/rust-cached-tests.ps1';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function regular(path){
  assert(lstatSync(path).isFile(),'Rust: archivo no regular');
  assert.equal(realpathSync(path),join(realpathSync(dirname(path)),basename(path)),'Rust: archivo redirigido');
  return readFileSync(path);
}
export function sourceProof(root){
  const git=args=>execFileSync('git',args,{cwd:root,windowsHide:true,maxBuffer:32*1024**2});
  const head=git(['rev-parse','HEAD']).toString().trim();
  const branch=git(['branch','--show-current']).toString().trim();
  const paths=git(['ls-files','-z','--cached','--others','--exclude-standard']).toString().split('\0').filter(Boolean);
  const hash=createHash('sha256');
  for(const name of [...new Set(paths)].sort()){
    if(!name.startsWith(RUST_SCOPE+'/')||name.startsWith(RUST_SCOPE+'/target/'))continue;
    const path=resolve(root,name);
    assert(path.startsWith(resolve(root)+requireSeparator(root)),'Rust: fuente fuera del recinto');
    let bytes;
    try{bytes=regular(path);}catch(e){if(e.code==='ENOENT'){hash.update(JSON.stringify([name,null]));continue;}throw e;}
    hash.update(JSON.stringify([name,digest(bytes)]));
  }
  const invocation=digest(regular(join(root,...RUNNER.split('/'))));
  return {head,branch,sourceHash:hash.digest('hex'),invocation,configuration:'cargo-test-no-run-single-job-v2'};
}
function requireSeparator(root){return resolve(root).includes('\\')?'\\':'/';}
function fileProof(dir){return Object.fromEntries(names.filter(name=>name===RUST_TEST_EXE||existsSync(join(dir,name))).map(name=>[name,digest(regular(join(dir,name)))]));}
export function makeRustCandidate(root,scratch,before){
  assert.deepEqual(sourceProof(root),before,'Rust: fuentes cambiaron durante compilación');
  return {schema:1,proof:before,files:fileProof(scratch)};
}
export function verifyRustCandidate(root,dir,manifest,current=sourceProof(root)){
  assert.equal(manifest.schema,1);
  assert.deepEqual(manifest.proof,current,'Rust: artefacto obsoleto');
  assert.deepEqual(manifest.files,fileProof(dir),'Rust: artefacto alterado');
  return manifest;
}
export function publishRustArtifact(root,scratch,manifest,session){
  verifyRustCandidate(root,scratch,manifest);
  assert(/^preflight-\d{8}-\d{6}-\d{3}-session\.json$/.test(session));
  const base=join(root,'output','qa','managed');
  const dir=join(base,session+'.rust');
  const staging=dir+'.partial';
  mkdirSync(staging);
  try{
    for(const name of Object.keys(manifest.files))copyFileSync(join(scratch,name),join(staging,name));
    const published={...manifest,session};
    verifyRustCandidate(root,staging,published);
    writeFileSync(join(staging,'manifest.json'),JSON.stringify(published,null,2),{flag:'wx'});
    renameSync(staging,dir);
    return published;
  }catch(e){rmSync(staging,{recursive:true,force:true});throw e;}
}
export function readRustArtifact(root){
  const base=join(root,'output','qa','managed');
  const index=JSON.parse(regular(join(base,'rust-proof.json')));
  assert(/^preflight-\d{8}-\d{6}-\d{3}-session\.json$/.test(index.session));
  const evidence=JSON.parse(regular(join(base,index.session)));
  assertCompileEvidence(evidence);
  const dir=join(base,index.session+'.rust');
  assert.equal(realpathSync(dir),join(realpathSync(base),basename(dir)));
  const manifest=JSON.parse(regular(join(dir,'manifest.json')));
  assert.deepEqual(manifest,index);
  assert.deepEqual(evidence.rustArtifact,manifest);
  verifyRustCandidate(root,dir,manifest);
  return {dir,manifest};
}
export function assertCompileEvidence(evidence){
  assert.equal(evidence.mode,'managed');
  assert.equal(evidence.task,'rust-compile');
  assert.equal(evidence.status,'rust-compile-passed','Rust: compilación no acreditada');
  assert.equal(evidence.exitCode,0);
  assert(Array.isArray(evidence.cleanup)&&evidence.cleanup.every(x=>x.ok===true),'Rust: limpieza no acreditada');
  for(const name of ['child','monitor','job-object','session-scratch']){
    assert.equal(evidence.cleanup.filter(x=>x.name===name).length,1,'Rust: limpieza obligatoria '+name);
  }
  const accounting=evidence.cleanup.find(x=>x.name==='job-object').accounting;
  assertSupervisedRelease(accounting,evidence.supervisedPid);
  assert.equal(accounting.childExitCode,0);
}
export function publishRustIndex(path,manifest,{write=writeFileSync,rename=renameSync}={}){
  const temporary=path+'.'+randomUUID()+'.tmp';
  try{
    write(temporary,JSON.stringify(manifest,null,2),{flag:'wx',flush:true});
    rename(temporary,path);
  }finally{
    rmSync(temporary,{force:true});
  }
}
