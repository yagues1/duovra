import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
import { createRoot } from 'react-dom/client';
import App from '../../src/App';
import '../../src/styles/globals.css';
import { useStore } from '../../src/state/store';
import { installFixtureTransport } from '../../src/lib/tauriTransport';
import type { Conversation, Message, TimelineItem } from '../../src/lib/types';

mockWindows('main');
mockIPC(() => undefined, { shouldMockEvents: true });
installFixtureTransport(async (command) => {
  if (command === 'live_preview_state') return { space: 'qa', alive: false };
  if (command === 'codex_rate_limits') return { primary: { usedPercent: 62, windowDurationMins: 300 }, secondary: { usedPercent: 28, windowDurationMins: 10080 } };
  if (command === 'workspace_git_status') return { repository: false, entries: [], limited: false };
});
const conversations = Array.from({ length: 8 }, (_, i) => ({
  id: 'qa-' + i, projectId: 'qa', title: 'Conversacion QA ' + i, started: true, draft: 'Borrador de control',
  updatedAt: i, pinnedAt: i === 1 ? 1 : null,
})) as Conversation[];
const items = [10, 48, 120].map((n, i) => ({
  id: 'command-' + i, kind: 'command', command: 'echo QA ' + i, status: i === 1 ? 'failed' : 'completed',
  output: Array.from({ length: n }, (_, line) => `Salida simulada ${line}`).join('\n'),
})) as TimelineItem[];
const messages = Array.from({ length: 24 }, (_, i) => ({
  id: 'message-' + i, conversationId: 'qa-7', role: 'assistant', agent: 'codex', status: 'done',
  text: 'Texto de control ' + i, content: 'Texto de control ' + i, items: i % 4 === 3 ? items : [], createdAt: i,
})) as Message[];
useStore.setState({
  ready: true, qaMode: 'fixture', init: async () => {},
  conversations, activeConversationId: 'qa-7', messages: { 'qa-7': messages },
  projects: [{ id: 'qa', name: 'Proyecto QA', path: 'C:/fixture' } as never], activeProjectId: 'qa',
});
createRoot(document.querySelector('#root')!).render(<App />);
export { useStore };
