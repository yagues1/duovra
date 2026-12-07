import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/ipc';
import { useStore } from './store';
import { useQuota } from './quota';

afterEach(() => { vi.restoreAllMocks(); });

describe('actualización de la cuota de Claude', () => {
  it('conserva el estado anterior de la misma cuenta mientras consulta (sin parpadeo)', async () => {
    let done!: (v: { status: string }) => void;
    const call = vi.spyOn(api, 'claudeQuotaRefresh').mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    useStore.setState({ settings: { 'accounts.active.claude': 'a' } });
    useQuota.setState({ claude: { accountId: 'a', loading: false, status: 'incompatible', epoch: 0 } });
    const pending = useQuota.getState().refreshClaude(false);
    await vi.waitFor(() => expect(call).toHaveBeenCalledWith(false));
    expect(useQuota.getState().claude).toMatchObject({ loading: true, status: 'incompatible' });
    done({ status: 'fresh' });
    await pending;
    expect(useQuota.getState().claude).toMatchObject({ loading: false, status: 'fresh' });
  });

  it('la lectura manual mantiene el giro al menos 600 ms aunque el backend responda al instante', async () => {
    const call = vi.spyOn(api, 'claudeQuotaRefresh').mockResolvedValue({ status: 'busy' });
    useStore.setState({ settings: { 'accounts.active.claude': 'a' } });
    useQuota.setState({ claude: { accountId: 'a', loading: false, status: null, epoch: 0 } });
    const t0 = Date.now();
    await useQuota.getState().refreshClaude(true);
    expect(call).toHaveBeenCalledWith(true);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(580);
    expect(useQuota.getState().claude).toMatchObject({ loading: false, status: 'busy' });
  });

  it('otra cuenta no hereda el estado de la anterior', async () => {
    let done!: (v: { status: string }) => void;
    vi.spyOn(api, 'claudeQuotaRefresh').mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    useStore.setState({ settings: { 'accounts.active.claude': 'b' } });
    useQuota.setState({ claude: { accountId: 'a', loading: false, status: 'failed', epoch: 0 } });
    const pending = useQuota.getState().refreshClaude(false);
    await vi.waitFor(() => expect(useQuota.getState().claude.accountId).toBe('b'));
    expect(useQuota.getState().claude.status).toBeNull();
    done({ status: 'fresh' });
    await pending;
  });
});
