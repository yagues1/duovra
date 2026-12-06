import { readFileSync, writeFileSync, existsSync, rmSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { reconcileSessionRelease } from './cleanup-contract.mjs';
import { publishRustArtifact, publishRustIndex } from '../rust-artifact.mjs';

const [evidence,samplePath]=process.argv.slice(2);
const qa=resolve(dirname(fileURLToPath(import.meta.url)),'../../../output/qa');
assert(evidence===resolve(evidence)&&samplePath===evidence+'.job.json','QA: evidencia no autorizada');
assert((['native-isolated','managed'].some(dir=>dirname(evidence)===resolve(qa,dir))&&/^preflight-\d{8}-\d{6}-\d{3}-session\.json$/.test(basename(evidence)))||
  (dirname(dirname(evidence))===resolve(qa,'visual-stage-c')&&/^run-\d{8}-\d{6}-\d{3}$/.test(basename(dirname(evidence)))&&basename(evidence)==='session.json'),'QA: ruta de sesión no autorizada');
const read=path=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const result=existsSync(evidence)?read(evidence):{status:'starting',cleanup:[]};
const sample=read(samplePath);
reconcileSessionRelease(result,sample,()=>{
    const scratch=evidence+'.scratch';
    if(existsSync(scratch)){
      if(lstatSync(scratch).isSymbolicLink()||dirname(realpathSync(scratch))!==realpathSync(dirname(scratch)))throw Error('QA: scratch redirigido');
      try{
        if(result.task==='rust-compile'&&result.provisionalStatus==='rust-compile-passed'&&sample.childExitCode===0&&result.cleanup.every(x=>x.ok===true)){
          result.rustArtifact=publishRustArtifact(resolve(qa,'../..'),scratch,result.rustCandidate,basename(evidence));
        }
      }catch(error){
        result.rustPublicationError=String(error);
      }finally{
        rmSync(scratch,{recursive:true,maxRetries:5,retryDelay:200});
      }
    }
    if(existsSync(scratch))throw Error('QA: scratch sigue presente');
});
if(result.rustPublicationError&&result.status!=='cleanup-failed')result.status='failed';
if(result.status==='awaiting-supervisor'||result.status==='starting')result.status='failed';
const success=['build-passed','native-smoke-passed','audit-finished','page-closed','browser-closed','closed-by-user','task-passed','rust-compile-passed'].includes(result.status);
if(success&&sample.childExitCode!==0)result.status='failed';
if(result.mode==='build'&&result.status==='build-passed'){
  // Publish provenance only after process accounting and scratch cleanup succeed.
  if(!result.buildCandidate)result.status='failed';
  else writeFileSync(resolve(dirname(evidence),'build-proof.json'),JSON.stringify({...result.buildCandidate,session:basename(evidence)},null,2));
}
delete result.provisionalStatus;
result.endedAt=new Date().toISOString();
writeFileSync(evidence,JSON.stringify(result,null,2));
if(result.status==='rust-compile-passed'){
  try{
    if(!result.rustArtifact)throw Error('Rust: falta artefacto acreditado');
    publishRustIndex(resolve(dirname(evidence),'rust-proof.json'),result.rustArtifact);
  }catch(error){
    result.status='failed';
    result.error=String(error);
    writeFileSync(evidence,JSON.stringify(result,null,2));
  }
}
console.log(result.status,evidence);
process.exitCode=result.status==='cleanup-failed'?1:success&&result.status!=='failed'?0:sample.childExitCode===2?2:1;
