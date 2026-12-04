import { afterEach, expect, it, vi } from 'vitest';
const native = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke: native }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
import { invoke } from './tauriTransport';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); native.mockReset(); });

it('el transporte normal ignora la instrumentación QA y conserva la respuesta nativa', async () => {
  const delay = vi.fn();
  vi.stubGlobal('window', { __DUOVRA_NATIVE_QA_IPC__: { events: [], delay } });
  const value = { native: true }; native.mockResolvedValue(value);
  expect(await invoke('bootstrap')).toBe(value);
  expect(delay).not.toHaveBeenCalled();
  expect(native).toHaveBeenCalledExactlyOnceWith('bootstrap', undefined);
});

it('QA registra solo metadatos y un observador no puede cambiar la llamada ni su respuesta', async () => {
  const qa = { events: [] as unknown[], delay: (_c: string, a: Record<string, unknown>) => { a.path = 'otra'; return 0; } };
  vi.stubGlobal('window', { __DUOVRA_ISOLATED_QA__: true, __DUOVRA_NATIVE_QA_IPC__: qa });
  const value = { native: true }; native.mockResolvedValue(value);
  const args = { path: 'real.txt', text: 'private-test-text' };
  expect(await invoke('workspace_read', args)).toBe(value);
  expect(native).toHaveBeenCalledExactlyOnceWith('workspace_read', args);
  expect(args.path).toBe('real.txt');
  expect(JSON.stringify(qa.events)).not.toContain('private-test-text');
  expect(qa.events).toHaveLength(2);
});

it('la demora QA está acotada a 2 s y entrega exactamente el resultado real', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { __DUOVRA_ISOLATED_QA__: true, __DUOVRA_NATIVE_QA_IPC__: { events: [], delay: () => 6000 } });
  const value = { native: true }; native.mockResolvedValue(value);
  let settled = false;
  const promise = invoke('workspace_read').then(result => { settled = true; return result; });
  await vi.advanceTimersByTimeAsync(1999); expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1); expect(await promise).toBe(value);
  expect(native).toHaveBeenCalledTimes(1);
});

it('un rechazo nativo conserva su identidad y queda registrado en QA', async () => {
  const qa = { events: [] as unknown[] };
  vi.stubGlobal('window', { __DUOVRA_ISOLATED_QA__: true, __DUOVRA_NATIVE_QA_IPC__: qa });
  const error = new Error('native-denied'); native.mockRejectedValue(error);
  await expect(invoke('workspace_read')).rejects.toBe(error);
  expect(qa.events).toContainEqual(expect.objectContaining({ phase: 'settled', status: 'rejected', error: 'Error: native-denied' }));
});
