import { describe, expect, it } from 'vitest';
import type { InsightUsageRow } from './insights';
import { apiCost, PRICING_AS_OF, PRICING_SOURCES, rateFor, tokenCost } from './pricing';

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
  it('no cobra un alias con la tarifa de una versión concreta: falta la tarifa hasta conocer el modelo real', () => {
    for (const alias of ['opus', 'sonnet', 'fable', 'default', 'opusplan']) expect(rateFor('claude', alias), alias).toBeNull();
    const cost = apiCost([usage({ model: 'opus', freshInputTokens: 1e6, outputTokens: 1e6 })]);
    expect(cost).toEqual({ usd: 0, priced: 0, excluded: 1, byAgent: {} });
  });
  it('tarifas de Claude verificadas el 23/12/2026, cada versión con la suya y la caché a 1 h y a 5 min', () => {
    const rates: [string, string, number, number, number, number][] = [
      ['claude-opus-5-6', 'Claude Opus 5.6', 4, 0.2, 8, 20], ['claude-opus-5-6[1m]', 'Claude Opus 5.6', 4, 0.2, 8, 20], ['claude-opus-5-5', 'Claude Opus 5.5', 4, 0.2, 8, 20],
      ['claude-opus-5', 'Claude Opus 5', 5, 0.5, 10, 25], ['claude-opus-5-20260401', 'Claude Opus 5', 5, 0.5, 10, 25],
      ['claude-opus-4-8', 'Claude Opus 4.8', 5, 0.5, 10, 25], ['claude-opus-4-7', 'Claude Opus 4.7', 5, 0.5, 10, 25], ['claude-opus-4-6', 'Claude Opus 4.6', 5, 0.5, 10, 25],
      ['claude-sonnet-5-6', 'Claude Sonnet 5.6', 2, 0.1, 4, 10], ['claude-sonnet-5-5', 'Claude Sonnet 5.5', 2, 0.1, 4, 10],
      ['claude-sonnet-5', 'Claude Sonnet 5', 2, 0.2, 4, 10], ['claude-sonnet-4-6', 'Claude Sonnet 4.6', 3, 0.3, 6, 15],
      ['claude-fable-5-2', 'Claude Fable 5.2', 8, 0.2, 16, 40], ['claude-fable-5', 'Claude Fable 5', 10, 1, 20, 50],
      ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5', 1, 0.1, 2, 5],
    ];
    for (const [id, label, input, cachedInput, cacheWrite, output] of rates) expect(rateFor('claude', id), id).toMatchObject({ label, input, cachedInput, cacheWrite, cacheWrite5m: input * 1.25, output });
    for (const id of ['claude-opus-5-7', 'claude-sonnet-6', 'claude-haiku-5', 'claude-opus-4-1', 'claude-opus-55']) expect(rateFor('claude', id), id).toBeNull();
  });
  it('Gemini Helium y los modelos Claude de Antigravity usan su tarifa publicada', () => {
    expect(rateFor('google', 'gemini-helium-xhigh')).toMatchObject({ label: 'Gemini Helium', input: 1.5, cachedInput: 0.075, output: 7.5 });
    expect(rateFor('google', 'claude-opus-5-6-high')).toMatchObject({ label: 'Claude Opus 5.6', input: 4, cachedInput: 0.2, cacheWrite: 5, output: 20 });
    expect(rateFor('google', 'claude-opus-5-5-high')).toMatchObject({ input: 4, cachedInput: 0.2, cacheWrite: 5, output: 20 });
    expect(rateFor('google', 'claude-sonnet-5-6-medium')).toMatchObject({ label: 'Claude Sonnet 5.6', input: 2, cachedInput: 0.1, cacheWrite: 2.5, output: 10 });
    expect(rateFor('google', 'claude-sonnet-5-5')).toMatchObject({ input: 2, cachedInput: 0.1, cacheWrite: 2.5, output: 10 });
    expect(rateFor('google', 'gemini-5-desconocido')).toBeNull();
  });
});

describe('coste equivalente en tarifa API', () => {
  it('aplica tarifas distintas a entrada, caché y salida', () => {
    // Haiku 5.5: 1 M frescos (0,10) + 10 M leídos (0,01) + 1 M escritos a 1 h (0,20) + 1 M de salida (0,50).
    const cost = apiCost([usage({ freshInputTokens: 1e6, cachedInputTokens: 10e6, cacheWriteInputTokens: 1e6, outputTokens: 1e6 })]);
    expect(cost.usd).toBeCloseTo(0.10 + 0.10 + 0.20 + 0.50, 6);
    expect(cost.priced).toBe(1);
    expect(cost.byAgent.claude).toBeCloseTo(0.90, 6);
  });
  it('cuadra con el coste de la CLI en turnos reales de Claude Code', () => {
    // Capturas de claude 2.1.356 con Haiku 5.5 (src-tauri/src/agents/fixtures) y su `total_cost_usd`.
    const haiku = rateFor('claude', 'claude-haiku-5-5')!;
    expect(tokenCost(haiku, { fresh: 6, cacheRead: 108_472, cacheWrite: 29_035, output: 322 })).toBeCloseTo(0.00705332, 10);
    expect(tokenCost(haiku, { fresh: 6, cacheRead: 108_670, cacheWrite: 29_963, output: 303 })).toBeCloseTo(0.0072314, 10);
  });
  it('la parte que se guardó a 5 min paga su tarifa, nunca más de lo escrito', () => {
    const opus = rateFor('claude', 'claude-opus-5-6')!;
    const cost = (cacheWrite5m?: number) => tokenCost(opus, { fresh: 0, cacheRead: 0, cacheWrite: 1e6, cacheWrite5m, output: 0 });
    expect(cost()).toBeCloseTo(8, 10);
    expect(cost(400_000)).toBeCloseTo(0.6 * 8 + 0.4 * 5, 10);
    expect(cost(1e6)).toBeCloseTo(5, 10);
    expect(cost(3e6)).toBeCloseTo(5, 10);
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
