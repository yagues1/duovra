import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStore } from './store';
import { useQuota } from './quota';
import { api } from '../lib/ipc';
import { claudeWindows, mergeClaudeSnapshots, summarize } from '../lib/quota';

const original = useStore.getState(), quotaOriginal = useQuota.getState();
afterEach(() => { useStore.setState(original); useQuota.setState(quotaOriginal); vi.restoreAllMocks(); });

describe('Daily Experience · cuotas y responsables', () => {
  it('retiene ventanas ausentes con su antigüedad y eventos desordenados', () => {
    const old = { a: { accountId: 'a', accountLabel: null, receivedAt: 10, windows: { five_hour: { usedPercent: 70, resetsAt: null, receivedAt: 10 }, seven_day: { usedPercent: 20, resetsAt: null, receivedAt: 1 } } } };
    const merged = mergeClaudeSnapshots(old, { a: { ...old.a, receivedAt: 5, windows: { five_hour: { usedPercent: 0, resetsAt: null, receivedAt: 5 } } } });
    expect(merged.a.windows.five_hour.usedPercent).toBe(70);
    expect(merged.a.windows.seven_day.receivedAt).toBe(1);
    expect(summarize(claudeWindows(merged.a), { now: 700_000 }).state).toBe('stale');
    expect(summarize([], { now: 1 }).remaining).toBeNull();
  });
  it('no extrapola la cuota de un modelo al conjunto del plan', () => {
    const windows = claudeWindows({ accountId: null, accountLabel: null, receivedAt: Date.now(), windows: { five_hour: { usedPercent: 20, resetsAt: null }, seven_day_opus: { usedPercent: 100, resetsAt: null } } });
    expect(summarize(windows, { now: Date.now() }).remaining).toBe(80);
    expect(summarize(windows.slice(1), { now: Date.now() }).remaining).toBeNull();
  });
  it('agrupa consultas simultáneas y descarta el estado de otra cuenta', async () => {
    let done!: (value: { status: string }) => void;
    const call = vi.spyOn(api, 'claudeQuotaRefresh').mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    useStore.setState({ settings: { 'accounts.active.claude': 'a' } });
    const first = useQuota.getState().refreshClaude(); await vi.waitFor(() => expect(call).toHaveBeenCalledOnce());
    await useQuota.getState().refreshClaude(); expect(call).toHaveBeenCalledOnce();
    useStore.setState({ settings: { 'accounts.active.claude': 'b' } }); done({ status: 'failed' }); await first;
    expect(useQuota.getState().claude.loading).toBe(false); expect(useQuota.getState().claude.status).toBeNull();
  });
});
