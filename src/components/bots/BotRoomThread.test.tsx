// Las entregas de una sala se abren desde la carpeta en la que están, aunque ya haya otro encargo en marcha.
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { all, fire, installMiniDom, mountPoint } from '../../test/miniDom';

vi.mock('../../lib/tauriTransport', () => ({ invoke: vi.fn(async () => null), listen: vi.fn(async () => () => undefined) }));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { BotRoomThread } = await import('./BotRoomThread');

it('un aviso antiguo abre la carpeta de su encargo; una entrega propia, la del bot', async () => {
  const room = { id: 'sala', name: 'Producto', memberIds: ['lia'], mode: 'team', createdAt: 1, updatedAt: 1, lastMessage: null } as never;
  const message = (id: string, artifact: object) => ({
    id, roomId: 'sala', senderKind: 'system', botId: null, taskId: null, content: 'Aviso', mentions: [], createdAt: 1,
    artifacts: [{ botId: 'lia', size: 1, modifiedAt: 1, ...artifact }],
  });
  const thread = {
    room, delegations: [], live: {},
    messages: [message('m1', { path: 'entregas/viejo.md', runId: 'primero' }), message('m2', { path: 'entregas/suyo.md' })],
    teamRun: { id: 'segundo', roomId: 'sala', prompt: 'Otro', state: 'running', currentBotId: 'lia', runDir: 'C:/runs/segundo', turns: [], botAttempts: {}, handoffCount: 0, maxHandoffs: 6 },
  } as never;
  const open = vi.fn(), noop = () => undefined;
  const container = mountPoint();
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(
    <BotRoomThread room={room} roomThread={thread} allBots={[]} liveMap={{}} inspector={false} onInspector={noop} onJumpToBot={noop} onOpenArtifact={open} onBack={noop} />,
  ));
  for (const name of ['viejo.md', 'suyo.md']) {
    const chip = all(container).find((el) => el.tagName === 'BUTTON' && el.textContent.trim() === name)!;
    await act(async () => fire(chip, 'onClick'));
  }
  expect(open.mock.calls).toEqual([
    ['lia', 'entregas/viejo.md', { roomId: 'sala', runId: 'primero' }],
    ['lia', 'entregas/suyo.md', undefined],
  ]);
  await act(async () => root.unmount());
});
