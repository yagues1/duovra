// Medición del código oficial 1.0.16, sin acceder a prototipos ni modificar aquel worktree.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve, relative, join } from 'node:path';
const BASE='359ac7a233dba95f4d13cb9240ef10597b46f5c3';
export function prepareBaseline(root,out) {
  const source=path=>execFileSync('git',['show',BASE+':'+path],{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:1024*1024});
  for(const name of ['DuoCard','DuoConfigPanel']) {
    const text=source('src/components/duo/'+name+'.tsx').replace(/from '(\.\.?\/[^']+)'/g,(_match,path)=>"from '/"+relative(root,resolve(root,'src/components/duo',path)).replaceAll('\\','/')+"'");
    writeFileSync(join(out,'baseline-'+name+'.tsx'),text);
  }
  writeFileSync(join(out,'baseline-duo.css'),source('src/styles/duo.css'));
  writeFileSync(join(out,'baseline.tsx'),`import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {DuoCard} from './baseline-DuoCard';
import {DuoConfigPanel} from './baseline-DuoConfigPanel';
import {useStore} from '/src/state/store';
import {useDuo} from '/src/state/duo';
import css from './baseline-duo.css?raw';
export async function measure(kind) {
 const host=document.createElement('div');host.style.cssText='position:fixed;left:8px;top:8px;z-index:9999;width:'+(kind==='config'?392:572)+'px';document.body.appendChild(host);
 const style=document.createElement('style');style.textContent=css;document.head.appendChild(style);
 const root=createRoot(host);const cid=useStore.getState().activeConversationId;const conv=useStore.getState().conversations.find(c=>c.id===cid);
 flushSync(()=>root.render(kind==='config'?<div className="duo-menu surface-popup"><header className="duo-config-head">Duo Mode</header><DuoConfigPanel conv={conv}/></div>:<DuoCard view={useDuo.getState().byConversation[cid][0]}/>));
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
 const el=host.querySelector(kind==='config'?'.duo-menu':'.duo-card');const result={height:el.getBoundingClientRect().height,scrollHeight:el.scrollHeight};root.unmount();host.remove();style.remove();return result;
}`);
}
