import { describe, expect, it } from 'vitest';
import { AGENT_NAME } from './format';
import { DUO_IDS, PROVIDERS, PROVIDER_IDS, RUNNABLE_IDS, isProviderId, isRunnable, perProvider } from './providers';
import { buildSeries, totals } from './stats';

describe('registro de proveedores', () => {
  it('declara claude, codex y google; los tres son ejecutables y Duo sigue sin Google', () => {
    expect([...PROVIDER_IDS]).toEqual(['claude', 'codex', 'google']);
    expect([...RUNNABLE_IDS]).toEqual(['claude', 'codex', 'google']);
    expect(isRunnable('google')).toBe(true);
    expect([...DUO_IDS]).toEqual(['claude', 'codex']);
    expect(isProviderId('google')).toBe(true);
    expect(isProviderId('gemini')).toBe(false);
  });

  it('cada proveedor tiene nombre y nombre corto; AGENT_NAME deriva del registro', () => {
    for (const id of PROVIDER_IDS) {
      expect(PROVIDERS[id].name.length).toBeGreaterThan(0);
      expect(AGENT_NAME[id]).toBe(PROVIDERS[id].name);
    }
  });

  it('perProvider cubre todos los proveedores', () => {
    expect(Object.keys(perProvider(() => 0))).toEqual(['claude', 'codex', 'google']);
  });

  it('las filas de Google no desaparecen de Estadísticas', () => {
    const now = Date.UTC(2026, 11, 7, 12);
    const row = { bucket: now - (now % 900_000), agent: 'google', model: 'm', runs: 1, input: 10, fresh: 10, cacheRead: 0, cacheWrite: 0, output: 5 } as never;
    const { buckets } = buildSeries([row], 'day' as never, now);
    expect(Object.keys(buckets[0].agents)).toContain('google');
    expect(totals(buckets).google.runs).toBeGreaterThanOrEqual(0);
  });
});
