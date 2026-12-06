// Fixtures de navegador locales: componentes efectivos y transporte sintético, sin proveedores.
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useState } from 'react';
import '../../src/styles/globals.css';
import { DiffRows } from '../../src/components/panel/DiffParts';
import { WindowedList } from '../../src/components/panel/WindowedList';
import { WorkspaceGit } from '../../src/components/panel/WorkspaceViews';
import { useGitStatus } from '../../src/components/panel/RightPanel';
import { ToolImages } from '../../src/components/chat/ToolImages';
import { PreviewNote } from '../../src/components/livepreview/PreviewNote';
import { Markdown } from '../../src/components/chat/Markdown';
import { useStore } from '../../src/state/store';
import { useLivePreview } from '../../src/state/livePreview';
import { installFixtureTransport } from '../../src/lib/tauriTransport';
import { parseUnified } from '../../src/lib/diff';
import { invalidateToolImages } from '../../src/lib/toolImageReads';
import { setLocale } from '../../src/i18n';
import { DuoCard } from '../../src/components/duo/DuoCard';
import { useDuo } from '../../src/state/duo';
import type { DuoView } from '../../src/lib/duo';
import { svgImage } from '../../src/lib/visual/svg';
import { toolVisuals } from '../../src/lib/visual/tool';
import images from './daily-images.json';
import type { Conversation, Message, TimelineItem } from '../../src/lib/types';

let root: Root | undefined;
export const metrics = { calls: [] as { command: string; args: Record<string, unknown> }[], active: 0, maximum: 0, mode: '', staged: false, releases: [] as (() => void)[] };
const entries = (untracked: boolean, n = untracked ? 996 : 4) => Array.from({ length: n }, (_, i) => ({ path: `${untracked ? 'new' : 'tracked'}${i}`, index: '.', worktree: untracked ? '?' : 'M' }));
const result = (untracked: boolean) => ({ repository: true, branch: 'qa', entries: entries(untracked), initial: false, limited: false });
const conversations = ['c','d'].map((id) => ({ id, projectId: 'p', draft: 'Borrador previo', title: id, worktreeId: null } as Conversation));
setLocale('es');
useStore.setState({ conversations, activeConversationId: 'c', projects: [{ id:'p', path:'C:/fixture', name:'QA' } as never], activeProjectId: 'p', closePanel: () => undefined });
installFixtureTransport(async (command, args = {}) => {
  if (command === 'duo_action') { updateDuo((args.action as {kind:string}).kind === 'pause' ? {pauseRequested:true} : {pauseRequested:false,state:'reviewing',resume:null}); return useDuo.getState().byConversation.c[0]; }
  if (!['workspace_git_status','tool_artifact_read'].includes(command)) return undefined;
  metrics.calls.push({ command, args });
  if (command === 'workspace_git_status') {
    if (metrics.mode.startsWith('f6-')) {
      const note = { path: 'note.txt', index: metrics.staged ? 'A' : '.', worktree: metrics.staged ? '.' : '?' };
      if (Array.isArray(args.statusPaths)) return { ...result(false), entries: [note] };
      const previous = note;
      if (metrics.mode.startsWith('f6-tracked-error') && !args.untracked) throw new Error('timeout-seguidos');
      if (metrics.mode === 'f6-new-error' && args.untracked) throw new Error('fallo-nuevos');
      if (metrics.mode.endsWith('hold-new') && args.untracked) await new Promise<void>((release) => metrics.releases.push(release));
      if (args.untracked) return { ...result(true), entries: [...entries(true, 995), ...(previous.worktree === '?' ? [previous] : [])] };
      return { ...result(false), entries: [...entries(false), ...(note.index === 'A' ? [note] : [])] };
    }
    if (args.projectId === 'late') await new Promise<void>((r) => metrics.releases.push(r));
    if (metrics.mode === 'tracked-error' && !args.untracked) throw new Error('timeout-seguidos');
    if (metrics.mode === 'new-error' && args.untracked) throw new Error('fallo-nuevos');
    if (metrics.mode === 'no-repo') return { repository: false, branch: '', entries: [], limited: false, initial: false };
    return { ...result(!!args.untracked), branch: args.projectId };
  }
  metrics.active++; metrics.maximum = Math.max(metrics.maximum, metrics.active);
  try {
    if (metrics.mode === 'held') await new Promise<void>((r) => metrics.releases.push(r));
    else await new Promise((r) => setTimeout(r, 30));
    if (metrics.mode === 'image-error') throw new Error('IPC fixture');
    return { dataUrl: `data:image/png;base64,${images.png}` };
  } finally { metrics.active--; }
});

function GitFixture() {
  const [project, setProject] = useState('p');
  const git = useGitStatus(project, true);
  return <><button id="project-p" onClick={() => setProject('p')}>p</button><button id="project-late" onClick={() => setProject('late')}>late</button><button id="project-q" onClick={() => setProject('q')}>q</button>
    <WorkspaceGit projectId={project} result={git.result} refresh={git.refresh} /></>;
}
function NoteFixture() {
  const cid = useStore((s) => s.activeConversationId);
  return <><button id="conv-c" onClick={() => useStore.setState({activeConversationId:'c'})}>c</button><button id="conv-d" onClick={() => useStore.setState({activeConversationId:'d'})}>d</button><PreviewNote conv={conversations.find(c=>c.id===cid)!} /></>;
}
function DuoFixture() { const view=useDuo((s)=>s.byConversation.c[0]); return <DuoCard view={view}/>; }
export function updateDuo(patch: Record<string,unknown>) {
  const view=structuredClone(useDuo.getState().byConversation.c[0]);Object.assign(view.run,patch);view.run.revision++;
  useDuo.getState().upsert(view);
}
export function locale(value:'es'|'en') {setLocale(value);}
export function select(document = 1, generation = 1) {
  const lp=useLivePreview.getState();
  const info={tag:'button',id:null,classes:[],text:'Elemento QA',selector:'button',unique:true,attrs:{},styles:{},html:'<button>QA</button>',rect:{x:0,y:0,width:20,height:20},viewport:{width:760,height:520,dpr:1},hasParent:false,hasChild:false,frameworks:[],component:null,source:null,url:'http://localhost:3000/'};
  lp.setLive({space:'p',alive:true,instance:'qa',document,generation,inspecting:true}); lp.prepareNote('p','qa',document,info,generation);
}
export function svgProbe() {
  const text='<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="20" height="20"/><script>alert(1)</script><image href="https://example.test/a.png"/><use href="file:///C:/secret"/></svg>';
  const sources=toolVisuals({content:[{mimeType:'image/svg+xml',data:text}]});
  const image=svgImage(sources[0].text);
  return {count:sources.length,source:decodeURIComponent(image.src.split(',')[1])};
}
export function mount(kind: string, n = 8000, mode = '') {
  root?.unmount(); document.body.replaceChildren(); invalidateToolImages();
  metrics.calls=[]; metrics.maximum=0; metrics.mode=mode; metrics.releases=[]; metrics.staged=false;
  const host=document.createElement('main'); host.id='fixture'; host.style.cssText='height:100vh;overflow:auto;padding:16px;background:#111b26;color:#eee'; document.body.append(host); root=createRoot(host);
  const lines=n===8000 ? parseUnified('@@ -1,4000 +1,4000 @@\n'+Array.from({length:4000},(_,i)=>'-old '+i).join('\n')+'\n'+Array.from({length:4000},(_,i)=>'+new '+i).join('\n')) : Array.from({length:n},(_,i)=>({type:'ctx' as const,text:'line '+i,oldNo:i+1,newNo:i+1}));
  const message={id:'m',conversationId:'c'} as Message;
  if(kind==='duo' && mode!=='recover') useDuo.setState({byConversation:{c:[{run:{id:'duo',conversationId:'c',projectId:'p',root:'C:/fixture',modality:'verified',state:'building',config:{architect:{model:'haiku'},builder:{model:'gpt-6-luna'},reviewer:{model:'haiku'}},request:'Objetivo QA',plan:null,summary:null,instructions:[],cycles:0,currentPhase:'build',pauseRequested:false,revision:1,createdAt:Date.now(),finishedAt:null},phases:[{id:'plan',kind:'plan',status:'done',agent:'claude',model:'haiku'},{id:'build',kind:'build',status:'running',agent:'codex',model:'gpt-6-luna'}]} as unknown as DuoView]}});
  const items=Array.from({length:5},(_,op)=>({id:'op'+op,kind:'tool',status:'completed',artifacts:Array.from({length:4},(_,i)=>({id:`img-${op}-${i}`,mime:'image/png',width:24,height:16,provenance:'tool'}))})) as TimelineItem[];
  flushSync(()=>root!.render(<><button id="before">Antes</button>
    {kind==='diff' && <DiffRows lines={lines} />}
    {kind==='buttons' && <WindowedList items={Array.from({length:80},(_,i)=>i)} rowHeight={30} height={120} label="Lista QA" render={(i)=><button id={'row-'+i}>Fila {i}</button>} />}
    {kind==='git' && <GitFixture />}
    {kind==='images' && <><div style={{height:2200}}>Fuera del viewport</div><ToolImages items={items} message={message} /></>}
    {kind==='note' && <NoteFixture />}
    {kind==='duo' && <DuoFixture />}
    {kind==='linked-images' && <Markdown basePath="docs/readme.md" text={'[![Miniatura](./a.png)](../other.md#L7) · [![Web](./a.png)](https://example.test) · ![Suelta](./a.png) · ![Denegada](../../outside.png)'} />}
    {kind==='links' && <Markdown basePath="docs/readme.md" text={'[`Archivo`](../other.md#L7) · [`Web`](https://example.test) · `src/a.ts:12`'} />}
    <button id="after">Después</button></>));
}
