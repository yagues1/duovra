import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
import { createRoot } from 'react-dom/client';
import App from '../../src/App';
import '../../src/styles/globals.css';
import { setLocale } from '../../src/i18n';
import { useQuota } from '../../src/state/quota';
import { useStore } from '../../src/state/store';
import { installFixtureTransport } from '../../src/lib/tauriTransport';
import type { Conversation, Message, TimelineItem } from '../../src/lib/types';

if (!('__TAURI_INTERNALS__' in window)) {
  mockWindows('main');
  mockIPC(() => undefined, { shouldMockEvents: true });
}
const submitted: Record<string, unknown>[] = [];
let fixtureQuota: Record<string, unknown> | null = null;
let releaseRefresh: (() => void) | null = null;
let holdRefresh = false;
let cycle = 0;
let recoverable = true;
let reads = 0;
let remainingFailures = 0;
installFixtureTransport(async (command, args = {}) => {
  if (command === 'live_preview_state') return { space: 'qa', alive: false };
  if (command === 'claude_quota_refresh') return { status: 'validationRequired' };
  if (command === 'queue_overview') return [];
  if (command === 'run_insights') return { details: { usageLimitExceeded: true, accountId: 'qa-codex', sessionId: recoverable ? 'qa-session' : null, quotaIdentity: 'synthetic' } };
  if (command === 'submit_message') {
    submitted.push(args);
    throw new Error('Envío interceptado en el transporte QA');
  }
  if (command === 'codex_rate_limits') {
    reads++;
    if (holdRefresh) await new Promise<void>(resolve => { releaseRefresh = resolve; });
    if (remainingFailures > 0) { remainingFailures--; throw new Error('Lectura QA fallida'); }
    return fixtureQuota ?? { primary: { usedPercent: 62, windowDurationMins: 300 }, secondary: { usedPercent: 28, windowDurationMins: 10080 } };
  }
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
  conversations, activeConversationId: 'qa-7', messages: { 'qa-7': [] },
  projects: [{ id: 'qa', name: 'Proyecto QA', path: 'C:/fixture' } as never], activeProjectId: 'qa',
});
createRoot(document.querySelector('#root')!).render(<App />);
let scenarioReset: number | undefined;
export function setQuota(kind: string, marker = 'fixture', publish = true) {
  const reset = scenarioReset ?? Math.floor(Date.now() / 1000) + 3600 + cycle * 7200;
  fixtureQuota = {
    accountId: marker,
    ...(kind === 'unknown' ? {} : { ordinaryUsageAllowed: kind !== 'blocked' }),
    primary: { windowDurationMins: 300, usedPercent: kind === 'blocked' ? 100 : 62, resetsAt: kind === 'blocked' ? reset : reset + 3600 },
    secondary: { windowDurationMins: 10080, usedPercent: kind === 'weekly' ? 100 : 28, resetsAt: reset + 604800 },
  };
  if (publish) useQuota.getState().publishCodex('qa-codex', fixtureQuota);
}
export function armScenario(id: string, reset?: number) {
  cycle++;
  scenarioReset = reset;
  if (reset) useQuota.getState().publishCodex('qa-codex', { accountId: id });
  recoverable = id !== 'no-session';
  submitted.length = 0;
  const message = { ...messages.at(-1)!, id, status: 'failed' } as Message;
  useStore.setState(s => ({
    activeConversationId: 'qa-7',
    messages: { 'qa-7': [...messages.slice(0, -1), message] },
    catalogs: { codex: { source: 'fixture', models: [{ id: 'gpt-6-luna', label: 'Luna QA', efforts: ['high'] }] } as never },
    prefs: { 'qa-7': { model: 'gpt-6-luna', agent: 'codex', effort: 'high' } },
    settings: { ...s.settings, 'accounts.active.codex': 'qa-codex' },
  }));
  setQuota('blocked', reset ? id : 'fixture');
}
export function refreshGate(hold: boolean) {
  holdRefresh = hold;
  if (!hold) { releaseRefresh?.(); releaseRefresh = null; }
}
export function seedHistory() { useStore.setState({ messages: { 'qa-7': messages } }); }
export function setReadFailures(count: number) { reads = 0; remainingFailures = count; }
export function readCount() { return reads; }
export function partialQuota(kind: string) {
  useStore.getState().handleRunEvent({
    type: 'rateLimits', agent: 'codex', accountId: 'qa-codex',
    data: { rateLimits: { primary: {
      windowDurationMins: 300, usedPercent: 30,
      resetsAt: (scenarioReset ?? Math.floor(Date.now() / 1000) + 3600 + cycle * 7200) + (kind === 'future' ? 3600 : 0),
    } } },
  });
}
export function geometryHistory(agent: 'codex' | 'claude') {
  useStore.setState(s => ({
    prefs: { ...s.prefs, 'qa-7': { model: '', agent, effort: null } },
    messages: { 'qa-7': messages.map(m => ({
      ...m, agent, content: m.content + ' · Texto sintético para medir el reflujo.'.repeat(5),
    })) },
  }));
}
export { useStore, useQuota, submitted, setLocale };
