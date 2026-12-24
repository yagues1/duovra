// Cierre de una sesión supervisada: sin contabilidad del Job Object acreditada no hay resultado válido.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assertJobReleased,assertSupervisedRelease,finalStatus,reconcileSessionRelease} from './cleanup-contract.mjs';
import {stopBeforeStartup} from '../visual-stage-c/isolation.mjs';

test('cleanup cannot report success with surviving descendants or missing accounting',()=>{
  assert(assertJobReleased({querySucceeded:true,activeProcesses:0,terminationSucceeded:true}));
  for(const sample of [null,{querySucceeded:false,activeProcesses:0,terminationSucceeded:true},{querySucceeded:true,activeProcesses:1,terminationSucceeded:true},{querySucceeded:true,activeProcesses:0,terminationSucceeded:false}]){
    assert.throws(()=>assertJobReleased(sample));
  }
  assert.equal(finalStatus('native-smoke-passed',[{ok:true},{ok:false}]),'cleanup-failed');
  assert.equal(finalStatus('blocked-resource',[{ok:false}]),'cleanup-failed');
});
test('job accounting must belong to the actual suspended-and-assigned launcher',()=>{
  const sample={querySucceeded:true,terminationSucceeded:true,activeProcesses:0,assigned:true,rootPid:42,totalProcesses:3};
  assert(assertSupervisedRelease(sample,42));
  for(const change of [{assigned:false},{rootPid:43},{totalProcesses:0},{error:'wait timeout'},{activeProcesses:1}]){
    assert.throws(()=>assertSupervisedRelease({...sample,...change},42));
  }
  assert.throws(()=>assertSupervisedRelease(sample,undefined));
});
test('resource decline after preflight preserves early-stop identity and cleans scratch',()=>{
  const result={supervisedPid:42,status:'starting',cleanup:[]};
  let evidence;
  const persist=()=>{evidence=structuredClone({...result,status:'awaiting-supervisor',provisionalStatus:result.status});};
  persist();
  assert.equal(stopBeforeStartup(result,persist,1024,1024),false);
  assert.equal(stopBeforeStartup(result,persist,1023,1024),true);
  assert.equal(evidence.provisionalStatus,'blocked-resource-before-start');
  assert.equal(evidence.supervisedPid,42);
  const sample={querySucceeded:true,terminationSucceeded:true,activeProcesses:0,assigned:true,rootPid:42,totalProcesses:1,childExitCode:2};
  let released=0;
  const finish=(changes={},remove=()=>{released++;})=>{
    const copy=structuredClone(evidence);
    reconcileSessionRelease(copy,{...sample,...changes},remove);
    return copy.status;
  };
  assert.equal(finish(),'blocked-resource-before-start');
  assert.equal(released,1);
  for(const bad of [{rootPid:43},{activeProcesses:1},{assigned:false},{totalProcesses:2},{childExitCode:0}])
    assert.equal(finish(bad),'cleanup-failed');
  assert.equal(released,1);
  assert.equal(finish({},()=>{throw Error('locked scratch');}),'cleanup-failed');
});
