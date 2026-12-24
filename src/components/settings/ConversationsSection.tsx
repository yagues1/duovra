import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { FolderOpen } from 'lucide-react';
import { tr } from '../../i18n';
import { withMod } from '../../lib/platform';
import { PROVIDERS, RUNNABLE_IDS } from '../../lib/providers';
import type { AgentId } from '../../lib/types';
import { Card, Segmented } from '../ui/Controls';
import { Row, useSetting } from './parts';
import { setting } from './settingsIndex';
import { SnippetSettings } from './SnippetSettings';

export function ConversationsSection() {
  const [agent, setAgent] = useSetting<AgentId>('defaults.agent', 'codex');
  const [enterSends, setEnterSends] = useSetting('composer.enterToSend', true);
  const [chatWidth, setChatWidth] = useSetting<'narrow' | 'normal' | 'wide'>('ui.chatWidth', 'normal');
  const [codeScale, setCodeScale] = useSetting('ui.codeScale', 1);
  const [worktreeDir, setWorktreeDir] = useSetting<string>('worktrees.location', '');
  return (
    <>
      <Card title={setting('defaultAgent').group}>
        <Row id="defaultAgent">
          <Segmented id="def-agent" value={agent} onChange={setAgent} options={RUNNABLE_IDS.map((value) => ({ value, label: PROVIDERS[value].name }))} />
        </Row>
        <Row id="worktrees" hint={worktreeDir ? <span className="mono-path selectable">{worktreeDir}</span> : tr('Junto a cada repositorio, en «<repositorio>.worktrees».')}>
          {worktreeDir && <button type="button" className="btn" onClick={() => setWorktreeDir('')}>{tr('Junto al repositorio')}</button>}
          <button type="button" className="btn" onClick={async () => {
            const picked = await openDialog({ directory: true, multiple: false, title: tr('Carpeta para los worktrees') });
            if (picked && !Array.isArray(picked)) setWorktreeDir(picked);
          }}><FolderOpen size={13} aria-hidden /> {tr('Elegir carpeta…')}</button>
        </Row>
      </Card>
      <Card title={setting('enterSends').group}>
        <Row id="enterSends" hint={enterSends ? tr('Mayús+Enter añade una línea.') : tr('Enter añade una línea.')}>
          <Segmented id="enter-send" value={enterSends ? 'enter' : 'ctrl'} onChange={(v) => setEnterSends(v === 'enter')} options={[
            { value: 'enter', label: 'Enter' },
            { value: 'ctrl', label: withMod('Enter') },
          ]} />
        </Row>
        <Row id="chatWidth">
          <Segmented id="chat-width" value={chatWidth} onChange={setChatWidth} options={[
            { value: 'narrow', label: tr('Estrecha') },
            { value: 'normal', label: tr('Normal') },
            { value: 'wide', label: tr('Amplia') },
          ]} />
        </Row>
        <Row id="codeScale">
          <Segmented id="code-scale" value={String(codeScale)} onChange={(v) => setCodeScale(Number(v))} options={[
            { value: '0.9', label: '90 %' },
            { value: '1', label: '100 %' },
            { value: '1.12', label: '112 %' },
            { value: '1.25', label: '125 %' },
          ]} />
        </Row>
      </Card>
      <SnippetSettings />
    </>
  );
}
