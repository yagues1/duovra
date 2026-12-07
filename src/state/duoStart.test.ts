import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/ipc';
import type { Conversation } from '../lib/types';
import { isListed, useStore } from './store';
import { useDuo } from './duo';

const original = useStore.getState();
const originalDuo = useDuo.getState();

function conv(id: string, extra: Partial<Conversation> = {}): Conversation {
  return {
    id, projectId: 'p1', title: 'Nueva conversación', createdAt: 1, updatedAt: 1, lastAgent: null, lastModel: null,
    lastEffort: null, draft: '', draftAttachments: [], started: false, ...extra,
  };
}

const model = (id: string, label: string, extra = {}) => ({ id, label, efforts: ['medium', 'high'], defaultEffort: 'high', ...extra });

afterEach(() => {
  useStore.setState(original);
  useDuo.setState(originalDuo);
  vi.restoreAllMocks();
});

describe('Inicio de Duo en un chat provisional', () => {
  // QA nativa (30-11-2026): un chat iniciado con Duo seguía «provisional»: no aparecía en la lista y
  // «Nueva conversación» lo reutilizaba como vacío en lugar de abrir otro.
  it('lo marca como iniciado, como un envío normal', async () => {
    useStore.setState({
      projects: [{ id: 'p1', name: 'Demo', path: 'C:\\demo', createdAt: 1, updatedAt: 1 }],
      conversations: [conv('c1')], activeProjectId: 'p1', activeConversationId: 'c1', view: 'chat', settingsOpen: false,
      messages: {}, runs: {}, queues: {}, prefs: {}, settings: { 'experimental.duo': true },
      catalogs: {
        claude: { models: [model('opus', 'Opus 5.5')] } as never,
        codex: { models: [model('gpt-6.2-sol', 'GPT-6.2-Sol', { isDefault: true })] } as never,
      },
    });
    const view = { run: { id: 'd1', conversationId: 'c1', revision: 1, state: 'planning' }, phases: [] };
    const duoStart = vi.spyOn(api, 'duoStart').mockResolvedValue(view as never);
    expect(isListed(useStore.getState().conversations[0])).toBe(false);

    expect(await useDuo.getState().start('c1', 'Crea hola.txt', [])).toBe(true);

    expect(duoStart).toHaveBeenCalledOnce();
    expect(duoStart.mock.calls[0][0].config.architect.model).toBe('opus');
    expect(duoStart.mock.calls[0][0].config.builder.model).toBe('gpt-6.2-sol');
    const c = useStore.getState().conversations[0];
    expect(c.started).toBe(true);
    expect(isListed(c)).toBe(true);
  });

  it('si el backend rechaza el inicio, el chat sigue provisional', async () => {
    useStore.setState({
      conversations: [conv('c1')], activeConversationId: 'c1', settings: { 'experimental.duo': true },
      catalogs: {
        claude: { models: [model('opus', 'Opus 5.5')] } as never,
        codex: { models: [model('gpt-6.2-sol', 'GPT-6.2-Sol', { isDefault: true })] } as never,
      },
    });
    vi.spyOn(api, 'duoStart').mockRejectedValue(new Error('no'));
    vi.spyOn(useStore.getState(), 'toast').mockImplementation(() => undefined);
    expect(await useDuo.getState().start('c1', 'x', [])).toBe(false);
    expect(useStore.getState().conversations[0].started).toBe(false);
  });

  it('con Duo experimental desactivado no inicia ejecuciones y conserva el chat provisional', async () => {
    useStore.setState({
      projects: [{ id: 'p1', name: 'Demo', path: 'C:\\demo', createdAt: 1, updatedAt: 1 }],
      conversations: [conv('c1')], activeProjectId: 'p1', activeConversationId: 'c1',
      settings: {},
      catalogs: {
        claude: { models: [model('opus', 'Opus 5.5')] } as never,
        codex: { models: [model('gpt-6.2-sol', 'GPT-6.2-Sol', { isDefault: true })] } as never,
      },
    });
    const duoStart = vi.spyOn(api, 'duoStart');
    const toast = vi.spyOn(useStore.getState(), 'toast').mockImplementation(() => undefined);

    expect(await useDuo.getState().start('c1', 'Crea hola.txt', [])).toBe(false);
    expect(duoStart).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledOnce();
    expect(useStore.getState().conversations[0].started).toBe(false);
  });
});
