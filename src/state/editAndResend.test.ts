import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/ipc';
import type { Message } from '../lib/types';
import { useStore } from './store';

const original = useStore.getState();

function message(id: string, seq: number, role: Message['role'], extra: Partial<Message> = {}): Message {
  return {
    id, conversationId: 'c1', seq, role, agent: role === 'assistant' ? 'codex' : null, model: null, effort: null,
    content: id, items: null, status: 'done', error: null, usage: null, contextNote: null, attachments: null, createdAt: seq, completedAt: seq, ...extra,
  };
}

function setup() {
  const send = vi.fn(async () => true);
  vi.spyOn(api, 'messageQueue').mockResolvedValue({ entries: [], pauseReason: null } as never);
  useStore.setState({
    messages: {
      c1: [
        message('u1', 1, 'user'), message('a1', 2, 'assistant'),
        message('u2', 3, 'user', { attachments: [{ path: 'C:\\captura.png', name: 'captura.png', image: true }, { path: 'C:\\p\\src\\a.ts', name: 'a.ts', image: false, projectReference: true }] }),
        message('a2', 4, 'assistant'),
      ],
    },
    runs: {}, queues: {}, interactions: {},
    prefs: { c1: { agent: 'codex', model: 'gpt-6-luna', effort: 'high' } },
    catalogs: { codex: { models: [{ id: 'gpt-6-luna', label: 'Luna', efforts: ['high'], defaultEffort: 'high', isDefault: true }] } } as never,
    send,
  });
  return send;
}

afterEach(() => {
  useStore.setState(original);
  vi.restoreAllMocks();
});

describe('Editar y reenviar', () => {
  it('trunca desde el mensaje editado y reenvía el texto corregido con sus adjuntos elegidos', async () => {
    const send = setup();
    const truncate = vi.spyOn(api, 'truncateConversation').mockResolvedValue(2);
    expect(await useStore.getState().editAndResend('c1', 'u2', 'corregido')).toBe(true);
    expect(truncate).toHaveBeenCalledWith('c1', 'u2');
    expect(useStore.getState().messages.c1.map((m) => m.id)).toEqual(['u1', 'a1']);
    // Las menciones @ruta se vuelven a resolver desde el texto: solo viajan los adjuntos elegidos.
    expect(send).toHaveBeenCalledWith('c1', 'corregido', ['C:\\captura.png']);
  });

  it('no trunca con un turno activo ni edita respuestas del agente', async () => {
    const send = setup();
    const truncate = vi.spyOn(api, 'truncateConversation').mockResolvedValue(0);
    expect(await useStore.getState().editAndResend('c1', 'a1', 'x')).toBe(false);
    useStore.setState({ runs: { c1: { runId: 'r' } as never } });
    expect(await useStore.getState().editAndResend('c1', 'u1', 'x')).toBe(false);
    expect(truncate).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('si el backend rechaza el truncado conserva el historial', async () => {
    setup();
    vi.spyOn(api, 'truncateConversation').mockRejectedValue('Detén la ejecución activa antes de editar un mensaje.');
    expect(await useStore.getState().editAndResend('c1', 'u1', 'x')).toBe(false);
    expect(useStore.getState().messages.c1).toHaveLength(4);
  });

  it('si el reenvío falla, el texto corregido queda en el compositor', async () => {
    const send = setup();
    send.mockResolvedValue(false);
    vi.spyOn(api, 'truncateConversation').mockResolvedValue(2);
    expect(await useStore.getState().editAndResend('c1', 'u2', 'corregido')).toBe(false);
    expect(useStore.getState().composerInject).toMatchObject({ conversationId: 'c1', text: 'corregido' });
  });
});
