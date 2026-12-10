import { describe, expect, it } from 'vitest';
import type { InsightUsageRow } from './insights';
import { apiCost, PRICING_AS_OF, PRICING_SOURCES, rateFor } from './pricing';

const usage = (patch: Partial<InsightUsageRow>): InsightUsageRow => ({
  agent: 'claude', model: 'claude-haiku-5-5', projectId: 'p', project: 'p', conversationId: 'c', conversation: 'c',
  runs: 1, completed: 1, failed: 0, cancelled: 0, interrupted: 0, running: 0, legacy: 0, partial: 0,
  durationMs: 1, durationCount: 1, inputTokens: 0, inputCount: 1, freshInputTokens: 0, freshCount: 1,
  cachedInputTokens: 0, cacheReadCount: 1, cacheWriteInputTokens: 0, cacheWriteCount: 1, outputTokens: 0, outputCount: 1,
  ...patch,
} as InsightUsageRow);

describe('tarifas de referencia', () => {
  it('está fechada y cada proveedor enlaza a su página oficial', () => {
    expect(PRICING_AS_OF).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const url of Object.values(PRICING_SOURCES)) expect(url).toMatch(/^https:\/\//);
  });
  it('resuelve alias y versiones, y no inventa tarifa para modelos desconocidos', () => {
    expect(rateFor('claude', 'haiku')?.label).toBe('Claude Haiku 5.5');
    expect(rateFor('claude', 'claude-opus-5-5')?.output).toBe(20);
    expect(rateFor('codex', 'gpt-6-luna')?.cachedInput).toBe(0.01);
    expect(rateFor('google', 'gemini-4-hydrogen-medium')?.input).toBe(1.5);
    // Revalidadas en la Fase 3 · Bloque B (aistudio.google.com/docs/pricing, 07/12/2026).
    expect(rateFor('google', 'gemini-4-hydrogen-high')).toMatchObject({ input: 1.5, cachedInput: 0.075, output: 7.5 });
    expect(rateFor('google', 'gemini-4-neon-xhigh')).toMatchObject({ input: 3, cachedInput: 0.15, output: 15 });
    expect(rateFor('google', 'gemini-4-carbon-low')).toMatchObject({ input: 4, cachedInput: 0.2, output: 20 });
    expect(rateFor('google', 'gemini-4-argon')).toMatchObject({ input: 4, cachedInput: 0.2, output: 20 });
    // 1.0.24: tarifas confirmadas (USD por 1M, estándar) y variantes `-cyber`.
    expect(rateFor('google', 'gemini-4-neon-cyber')).toMatchObject({ input: 3, cachedInput: 0.15, output: 15 });
    expect(rateFor('google', 'gemini-4-carbon-cyber-permissive')).toMatchObject({ input: 4, cachedInput: 0.2, output: 20 });
    expect(rateFor('google', 'gemini-4-argon-cyber-permissive')).toMatchObject({ label: 'Gemini 4 Argon', input: 4, output: 20 });
    for (const flash of ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash']) {
      expect(rateFor('google', flash)).toMatchObject({ input: 0.75, cachedInput: 0.075, output: 3.75 });
    }
    expect(rateFor('google', 'gemini-3.5-flash-lite')).toMatchObject({ input: 0.3, cachedInput: 0.03, output: 2.5 });
    expect(rateFor('google', 'gemini-3.8-flash-lite')).toBeNull();
    // Orchestrator agregado: tarifa híbrida estimada (planificador + Hydrogen a partes iguales).
    for (const [id, input, cached, output] of [['gemini-pro-orchestrator-neon', 2.25, 0.1125, 11.25], ['gemini-pro-orchestrator', 2.75, 0.1375, 13.75]] as const) {
      const rate = rateFor('google', id)!;
      expect(rate.estimate).toBe(true);
      expect(rate.input).toBeCloseTo(input, 9); expect(rate.cachedInput).toBeCloseTo(cached, 9); expect(rate.output).toBeCloseTo(output, 9);
    }
    expect(rateFor('google', 'gemini-4-neon')?.estimate).toBeUndefined();
    expect(rateFor('google', 'gpt-oss-120b')).toBeNull();
    expect(rateFor('claude', 'claude-opus-4-1')).toBeNull();
    expect(rateFor('codex', null)).toBeNull();
    expect(rateFor('google', 'claude-haiku-5-5')).toBeNull(); // el proveedor también cuenta
  });
});

describe('coste equivalente en tarifa API', () => {
  it('aplica tarifas distintas a entrada, caché y salida', () => {
    // Haiku 5.5: 1 M frescos (0,10) + 10 M leídos (0,01) + 1 M escritos (0,125) + 1 M de salida (0,50).
    const cost = apiCost([usage({ freshInputTokens: 1e6, cachedInputTokens: 10e6, cacheWriteInputTokens: 1e6, outputTokens: 1e6 })]);
    expect(cost.usd).toBeCloseTo(0.10 + 0.10 + 0.125 + 0.50, 6);
    expect(cost.priced).toBe(1);
    expect(cost.byAgent.claude).toBeCloseTo(0.825, 6);
  });
  it('Codex no factura escritura de caché y Google usa su tarifa', () => {
    const codex = apiCost([usage({ agent: 'codex', model: 'gpt-6-luna', freshInputTokens: 2e6, cachedInputTokens: 1e6, cacheWriteInputTokens: null, outputTokens: 1e6 })]);
    expect(codex.usd).toBeCloseTo(0.2 + 0.01 + 0.5, 6);
    const google = apiCost([usage({ agent: 'google', model: 'gemini-4-neon-high', freshInputTokens: 1e6, cachedInputTokens: 0, outputTokens: 1e6 })]);
    expect(google.usd).toBeCloseTo(3 + 15, 6);
  });
  it('excluye y cuenta aparte lo que no puede calcular', () => {
    const cost = apiCost([
      usage({ model: 'modelo-raro', freshInputTokens: 1e6, outputTokens: 1e6 }),
      usage({ freshInputTokens: null, freshCount: 0, outputTokens: 5 }),
      usage({ runs: 3, legacy: 1, partial: 1, freshInputTokens: 1e6, outputTokens: 0 }),
    ]);
    expect(cost.priced).toBe(1);
    expect(cost.excluded).toBe(1 + 1 + 2);
    expect(cost.usd).toBeCloseTo(0.10, 6);
  });
});
