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
    invalidateToolImages(['blocked']); finish({ dataUrl: 'secret' });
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
