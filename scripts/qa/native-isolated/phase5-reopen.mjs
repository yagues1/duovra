import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import images from '../daily-images.json' with {type:'json'};

export async function phase5Reopen({step,invoke,until,restart,result}) {
  const prefs={agent:'claude',model:'haiku',effort:'medium',fallback:null,providers:{codex:{model:'gpt-6-luna',effort:'high',fallback:null}}};
  const snapshot=[];
  for(const agent of ['claude','codex']) await step('DX-04 · imagen durable antes de interrumpir '+agent,async()=>{
    const c=await invoke('create_conversation',{projectId:'qa-project',title:'Interrupción '+agent,worktreeId:null});
    await invoke('submit_message',{id:randomUUID(),accountId:null,request:{conversationId:c.id,agent,model:agent==='claude'?'haiku':'gpt-6-luna',effort:agent==='claude'?'medium':'high',text:'[QA:IMAGE-HOLD-1017]',attachments:[],permissions:agent==='claude'?{mode:'manual'}:{sandbox:'read-only',approval:'never'}}});
    const message=await until(async()=>{const messages=(await invoke('list_messages',{conversationId:c.id,includeSessions:false})).messages;return messages.find(m=>m.role==='assistant'&&m.status==='running'&&m.items.some(i=>i.artifacts?.length));},'BLOB y referencia durables',15000);
    const ref=message.items.flatMap(i=>i.artifacts??[])[0];
    snapshot.push({conversationId:c.id,messageId:message.id,id:ref.id,agent});
  });
  await invoke('set_setting',{key:'duo.architect',value:prefs});
  await step('DX-04/DX-03 · interrupción y recuperación en el mismo perfil QA',async()=>{
    const identity=await restart(true); assert.notEqual(identity.previousPid,identity.pid); assert.equal(identity.root,result.root); assert.equal(identity.personalFallback,false);
    const boot=await invoke('bootstrap'); assert.deepEqual(boot.settings['duo.architect'],prefs);
    for(const own of snapshot){
      const message=(await invoke('list_messages',{conversationId:own.conversationId,includeSessions:false})).messages.find(m=>m.id===own.messageId);
      assert.equal(message.status,'interrupted'); assert.equal(message.items.flatMap(i=>i.artifacts??[])[0].id,own.id);
      const read=await invoke('tool_artifact_read',{...own,space:'qa-project',thumbnail:false});
      const exact=own.agent==='claude'?`data:image/png;base64,${images.png}`:`data:image/jpeg;base64,${images.jpeg}`;
      assert.equal(read.dataUrl,exact); own.sha256=createHash('sha256').update(exact).digest('hex');
    }
    result.phase5Reopen={interruption:identity,images:snapshot,duoPreferences:true};
  });
  await step('Fase 5 · cierre normal y nueva apertura del mismo perfil',async()=>{
    const identity=await restart(false); assert.equal(identity.root,result.root); assert.notEqual(identity.previousPid,identity.pid);
    const boot=await invoke('bootstrap'); assert.deepEqual(boot.settings['duo.architect'],prefs);
    for(const own of snapshot){const read=await invoke('tool_artifact_read',{...own,space:'qa-project'});assert.equal(createHash('sha256').update(read.dataUrl).digest('hex'),own.sha256);}
    result.phase5Reopen.normalClose=identity;
  });
}
