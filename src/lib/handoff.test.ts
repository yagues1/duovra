import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './ipc';
import { buildHandoffSummary, executeHandoff } from './handoff';
import { draftOf, useStore } from '../state/store';
import type { Conversation, Message, Project } from './types';

const originalStore = useStore.getState();

function makeProject(): Project {
  return {
    id: 'p1',
    name: 'Duovra',
    path: 'C:/repo/duovra',
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeConversation(over: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    projectId: 'p1',
    worktreeId: null,
    title: 'Corregir relevo',
    createdAt: 1,
    updatedAt: 1,
    lastAgent: 'codex',
    lastModel: 'gpt-6-luna',
    lastEffort: 'high',
    draft: '',
    started: true,
    ...over,
  };
}

function makeMessage(over: Partial<Message>): Message {
  return {
    id: 'm1',
    conversationId: 'c1',
    seq: 1,
    role: 'user',
    agent: null,
    model: null,
    effort: null,
    content: 'Implementa la corrección del relevo',
    items: null,
    status: 'done',
    error: null,
    usage: null,
    contextNote: null,
    attachments: null,
    createdAt: 1,
    completedAt: 1,
    ...over,
  };
}

/** Replica exactamente el efecto `composerInject` de `Composer.tsx` para detectar duplicados. */
function simulateComposerMountAndInject(convId: string): string {
  const state = useStore.getState();
  const conv = state.conversations.find((c) => c.id === convId)!;
  let text = draftOf(conv);
  const inject = state.composerInject?.conversationId === convId ? state.composerInject : null;
  if (inject) {
    useStore.setState({ composerInject: null });
    const current = draftOf(useStore.getState().conversations.find((c) => c.id === convId) ?? conv);
    text = !current.trim()
      ? inject.text + (inject.inline ? ' ' : '')
      : inject.inline
        ? `${current.replace(/[ \t]+$/, '')}${/\n$/.test(current.replace(/[ \t]+$/, '')) ? '' : ' '}${inject.text} `
        : `${current.trimEnd()}\n\n${inject.text}`;
    useStore.getState().saveDraft(convId, text);
  }
  return text;
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count += 1;
    pos += needle.length;
  }
  return count;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useStore.setState(originalStore, true);
  vi.restoreAllMocks();
});

describe('1.0.32 · Handoff sin duplicación de mensaje (vivo, persistido y recargado)', () => {
  it('crea la sesión de relevo, precarga el contexto una sola vez, lo envía una sola vez y recarga sin duplicados', async () => {
    vi.stubGlobal('window', globalThis);
    const project = makeProject();
    const sourceConv = makeConversation();
    const sourceMessages: Message[] = [
      makeMessage({ id: 'u1', seq: 1, role: 'user', content: 'Corrige el relevo entre agentes' }),
      makeMessage({
        id: 'a1',
        seq: 2,
        role: 'assistant',
        agent: 'codex',
        model: 'gpt-6-luna',
        content: 'Detectado el fallo en handoff.ts.',
      }),
    ];

    // Almacén simulado de persistencia en Rust/SQLite.
    const persistedDrafts = new Map<string, string>();
    const persistedMessages = new Map<string, Message[]>();

    const createdConv = makeConversation({
      id: 'c-handoff',
      title: 'Relevo · Corregir relevo',
      lastAgent: null,
      lastModel: null,
      lastEffort: null,
      draft: '',
      started: false,
    });

    const createConversation = vi.spyOn(api, 'createConversation').mockResolvedValue(createdConv);
    vi.spyOn(api, 'gitStatus').mockResolvedValue({
      repository: true,
      branch: 'main',
      entries: [{ path: 'src/lib/handoff.ts', index: '.', worktree: 'M' }],
    } as never);
    vi.spyOn(api, 'setSetting').mockResolvedValue(undefined as never);
    vi.spyOn(api, 'setConversationPrefs').mockResolvedValue(undefined as never);
    vi.spyOn(api, 'messageQueue').mockResolvedValue({ entries: [], pauseReason: null } as never);
    vi.spyOn(api, 'listInteractions').mockResolvedValue([] as never);
    vi.spyOn(api, 'discardEmptyConversation').mockResolvedValue(false);
    const setDraft = vi.spyOn(api, 'setDraft').mockImplementation(async (id, draft) => {
      persistedDrafts.set(id, draft);
    });
    const listMessages = vi.spyOn(api, 'listMessages').mockImplementation(async (id) => ({
      messages: persistedMessages.get(id) ?? [],
      sessions: [],
    }));
    const submitMessage = vi.spyOn(api, 'submitMessage').mockImplementation(async (_id, request) => {
      const userMessage = makeMessage({
        id: 'u-handoff-1',
        conversationId: request.conversationId,
        seq: 1,
        role: 'user',
        content: request.text,
      });
      const assistantMessage = makeMessage({
        id: 'a-handoff-1',
        conversationId: request.conversationId,
        seq: 2,
        role: 'assistant',
        agent: request.agent,
        model: request.model,
        effort: request.effort,
        content: '',
        status: 'running',
      });
      persistedMessages.set(request.conversationId, [userMessage, assistantMessage]);
      return {
        mode: 'started',
        started: {
          runId: 'run-handoff-1',
          userMessage,
          assistantMessage,
          renamedTitle: null,
        },
      };
    });

    useStore.setState({
      projects: [project],
      conversations: [sourceConv],
      activeProjectId: project.id,
      activeConversationId: sourceConv.id,
      messages: { [sourceConv.id]: sourceMessages },
      runs: {},
      queues: {},
      interactions: {},
      composerInject: null,
      prefs: { [sourceConv.id]: { agent: 'codex', model: 'gpt-6-luna', effort: 'high' } },
      catalogs: {
        codex: {
          models: [{ id: 'gpt-6-luna', label: 'Luna 6.0', efforts: ['high'], defaultEffort: 'high', isDefault: true }],
        } as never,
        claude: {
          models: [{ id: 'claude-haiku-5-5', label: 'Haiku 5.5', efforts: ['medium'], defaultEffort: 'medium', isDefault: true }],
        } as never,
      },
    });

    const expectedSummary = buildHandoffSummary({
      fromAgent: 'codex',
      toAgent: 'claude',
      title: sourceConv.title,
      messages: sourceMessages,
      gitEntries: [{ path: 'src/lib/handoff.ts', index: '.', worktree: 'M' }],
      worktreeLabel: null,
      branch: 'main',
      root: project.path,
    });

    // Dos invocaciones simultáneas (p. ej. doble clic rápido) solo deben crear una sesión.
    const [firstOk, secondOk] = await Promise.all([
      executeHandoff(sourceConv.id, 'claude'),
      executeHandoff(sourceConv.id, 'claude'),
    ]);
    expect(firstOk).toBe(true);
    expect(secondOk).toBe(false);
    expect(createConversation).toHaveBeenCalledTimes(1);

    // El compositor monta para la nueva sesión y no debe recibir una inyección redundante.
    expect(useStore.getState().activeConversationId).toBe(createdConv.id);
    expect(useStore.getState().composerInject).toBeNull();
    const composerText = simulateComposerMountAndInject(createdConv.id);
    expect(composerText).toBe(expectedSummary.prompt);
    expect(countOccurrences(composerText, '## Objetivo')).toBe(1);
    expect(countOccurrences(composerText, '## Pendientes')).toBe(1);

    // Al volcar borradores a SQLite, se persiste exactamente una copia.
    await useStore.getState().flushDrafts();
    expect(setDraft).toHaveBeenCalledWith(createdConv.id, expectedSummary.prompt);
    expect(persistedDrafts.get(createdConv.id)).toBe(expectedSummary.prompt);

    // Enviar el turno inicial de relevo: llega exactamente una vez al backend y al estado en vivo.
    const sent = await useStore.getState().send(createdConv.id, composerText, []);
    expect(sent).toBe(true);
    expect(submitMessage).toHaveBeenCalledTimes(1);
    expect(submitMessage.mock.calls[0][1].text).toBe(expectedSummary.prompt);

    const liveUsers = (useStore.getState().messages[createdConv.id] ?? []).filter((m) => m.role === 'user');
    expect(liveUsers).toHaveLength(1);
    expect(liveUsers[0].content).toBe(expectedSummary.prompt);
    expect(countOccurrences(liveUsers[0].content, '## Objetivo')).toBe(1);

    // Simular recarga desde disco (SQLite) al volver a abrir la conversación.
    useStore.setState((s) => ({
      messages: { ...s.messages, [createdConv.id]: undefined as unknown as Message[] },
    }));
    await useStore.getState().selectConversation(createdConv.id);
    expect(listMessages).toHaveBeenCalledWith(createdConv.id);

    const reloadedUsers = (useStore.getState().messages[createdConv.id] ?? []).filter((m) => m.role === 'user');
    expect(reloadedUsers).toHaveLength(1);
    expect(reloadedUsers[0].content).toBe(expectedSummary.prompt);
    expect(countOccurrences(reloadedUsers[0].content, '## Objetivo')).toBe(1);
  });
});
