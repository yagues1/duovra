import { afterEach, describe, expect, it, vi } from 'vitest';
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('./tauriTransport', () => ({ invoke }));
import { invalidateToolImages, readToolImage } from './toolImageReads';

const owner = (id: string) => ({ id, conversationId: 'c', messageId: 'm', space: 'p' });
afterEach(() => { invalidateToolImages(); invoke.mockReset(); });
describe('DX-05 · lecturas limitadas y revocables', () => {
  it('20 referencias: concurrencia 2, deduplicación, miniaturas y original solo al ampliar', async () => {
    let active = 0, maximum = 0;
    invoke.mockImplementation(async (_command, args) => {
      active++; maximum = Math.max(maximum, active);
      await new Promise((r) => setTimeout(r, 1));
      active--; return { dataUrl: `${args.thumbnail ? 'thumbnail' : 'original'}:${args.id}` };
    });
    const reads = Array.from({ length: 20 }, (_, i) => readToolImage(owner(String(i)), true, () => true));
    reads.push(readToolImage(owner('0'), true, () => true));
    await Promise.all(reads);
    expect(maximum).toBe(2); expect(invoke).toHaveBeenCalledTimes(20);
    expect(invoke.mock.calls.every(([, args]) => args.thumbnail)).toBe(true);
    expect(await readToolImage(owner('19'), true, () => true)).toBe('thumbnail:19');
    expect(invoke).toHaveBeenCalledTimes(20);
    expect(await readToolImage(owner('19'), false, () => true)).toBe('original:19');
    expect(invoke).toHaveBeenCalledTimes(21);
    await readToolImage({ ...owner('19'), conversationId: 'other' }, true, () => true);
    expect(invoke).toHaveBeenCalledTimes(22);
    expect(invoke.mock.calls.at(-1)?.[1].conversationId).toBe('other');
  });
  it('descarta contexto obsoleto y moderación durante IPC; un error permite reintentar', async () => {
    let finish!: (data: { dataUrl: string }) => void;
    invoke.mockImplementation(() => new Promise((r) => { finish = r; }));
    const first = readToolImage(owner('blocked'), true, () => true);
    invalidateToolImages((ref) => ref.id === 'blocked'); finish({ dataUrl: 'secret' });
    await expect(first).rejects.toThrow('obsolete');
    invoke.mockRejectedValueOnce(new Error('missing'));
    await expect(readToolImage(owner('missing'), true, () => true)).rejects.toThrow('missing');
    invoke.mockResolvedValue({ dataUrl: 'retry' });
    expect(await readToolImage(owner('missing'), true, () => true)).toBe('retry');
    let current = true;
    invoke.mockImplementation(() => new Promise((r) => { finish = r; }));
    const old = readToolImage(owner('old'), false, () => current);
    current = false; finish({ dataUrl: 'old original' });
    await expect(old).rejects.toThrow('obsolete');
  });
});

describe('F6-02 · vigencia por suscriptor y propietario', () => {
  it.each([false, true])('reutiliza el IPC al reentrar, primer consumidor vigente: %s', async (firstCurrent) => {
    let finish!: (data: { dataUrl: string }) => void;
    invoke.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    let visible = true;
    const first = readToolImage(owner('image'), true, () => visible);
    visible = firstCurrent;
    const second = readToolImage(owner('image'), true, () => true);
    finish({ dataUrl: 'thumbnail' });
    if (firstCurrent) await expect(first).resolves.toBe('thumbnail');
    else await expect(first).rejects.toThrow('obsolete');
    await expect(second).resolves.toBe('thumbnail');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('moderar otro propietario no afecta al IPC ni a la caché; eliminar el actual invalida ambos', async () => {
    let finish!: (data: { dataUrl: string }) => void;
    invoke.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const alive = owner('id');
    const read = readToolImage(alive, true, () => true);
    invalidateToolImages((candidate) => candidate.conversationId === 'other');
    finish({ dataUrl: 'allowed' });
    await expect(read).resolves.toBe('allowed');
    const cached = readToolImage(alive, true, () => true);
    invalidateToolImages((candidate) => candidate.conversationId === alive.conversationId);
    await expect(cached).rejects.toThrow('obsolete');
    const removed = readToolImage(alive, true, () => true);
    invalidateToolImages((candidate) => candidate.space === alive.space && candidate.messageId === alive.messageId);
    finish({ dataUrl: 'removed' });
    await expect(removed).rejects.toThrow('obsolete');
    invoke.mockRejectedValueOnce(new Error('missing'));
    await expect(readToolImage(alive, true, () => true)).rejects.toThrow('missing');
  });

  it('una respuesta de otro proyecto no sobrescribe la lectura nueva aunque llegue después', async () => {
    const release: ((data: { dataUrl: string }) => void)[] = [];
    invoke.mockImplementation(() => new Promise((resolve) => release.push(resolve)));
    const ref = owner('image');
    const old = readToolImage(ref, true, () => true);
    invalidateToolImages((candidate) => candidate.space === ref.space);
    const fresh = readToolImage({ ...ref, space: 'other' }, true, () => true);
    release[1]({ dataUrl: 'new' });
    release[0]({ dataUrl: 'old' });
    await expect(old).rejects.toThrow('obsolete');
    await expect(fresh).resolves.toBe('new');
  });
});

it('F6-02: el evento de moderación del store revoca su operación durante IPC', async () => {
  const { useStore } = await import('../state/store');
  const previous = useStore.getState();
  const healthy = { ...owner('allowed'), itemId: 'allowed-operation' };
  const blocked = { ...owner('blocked'), itemId: 'blocked-operation' };
  const releases = new Map<string, (data: { dataUrl: string }) => void>();
  invoke.mockImplementation((_command, args) => new Promise((resolve) => releases.set(args.id, resolve)));
  try {
    useStore.setState({
      activeConversationId: 'c',
      activeProjectId: 'p',
      conversations: [{ id: 'c', projectId: 'p' } as never],
      messages: { c: [{ id: 'm', conversationId: 'c', items: [
        { id: healthy.itemId, artifacts: [{ id: healthy.id }] },
        { id: blocked.itemId, artifacts: [{ id: blocked.id }] },
      ] } as never] },
    });
    const good = readToolImage(healthy, true, () => true);
    const revoked = readToolImage(blocked, true, () => true);
    useStore.getState().handleRunEvent({ type: 'artifactVisibility', conversationId: 'c', messageId: 'm', itemId: blocked.itemId });
    releases.get(blocked.id)!({ dataUrl: 'blocked' });
    releases.get(healthy.id)!({ dataUrl: 'allowed' });
    await expect(revoked).rejects.toThrow('obsolete');
    await expect(good).resolves.toBe('allowed');
    expect(useStore.getState().messages.c[0].items?.map((item) => item.artifacts?.map((ref) => ref.id))).toEqual([['allowed'], []]);
  } finally { useStore.setState(previous); }
});
