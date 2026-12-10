import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { delta, fmtDelta, fmtNum, fmtPct, fmtSeconds, fmtTokensCompact, fmtUsd } from './statsFormat';
import { dailySeries, kpiCards, modelRows, projectRanking, providerSplit, valueOf, type StatsOverview, type TokenRow } from './statsOverview';

/** Ninguna cifra visible con más de 2 decimales (separador «,» o «.»). */
const maxDecimals = (text: string) => Math.max(0, ...[...text.matchAll(/\d[.,](\d+)/g)].map((m) => (m[1].length === 3 && /\d[.,]\d{3}\b/.test(m[0]) ? 0 : m[1].length)));

afterEach(() => setLocale('es'));

describe('formateo de Estadísticas', () => {
  const samples = [0, 0.004, 0.005, 0.0149, 1 / 3, 2 / 3, 12.3456, 99.999, 1234.5678, 98_765.4321];

  it.each(['es', 'en'] as const)('nunca muestra más de 2 decimales (%s)', (locale) => {
    setLocale(locale);
    for (const n of samples) {
      for (const text of [fmtNum(n), fmtPct(n), fmtUsd(n), fmtSeconds(n), fmtSeconds(n * 100), fmtTokensCompact(n * 1_000_000), fmtDelta(n)]) {
        expect(maxDecimals(text), `${text} (${n})`).toBeLessThanOrEqual(2);
      }
    }
  });

  it('importes positivos menores de 0,01 se muestran como «< 0,01 $» / «< $0.01»', () => {
    setLocale('es');
    expect(fmtUsd(0.004).replace(/\s/g, ' ')).toBe('< 0,01 $');
    expect(fmtUsd(0)).not.toContain('<');
    setLocale('en');
    expect(fmtUsd(0.004)).toBe('< $0.01');
    expect(fmtUsd(12.345)).toBe('$12.35');
  });

  it('porcentajes, variaciones y tiempos', () => {
    setLocale('en');
    expect(fmtPct(200 / 3)).toBe('66.67%');
    expect(fmtDelta(delta(150, 100))).toBe('+50%');
    expect(fmtDelta(delta(75, 100))).toBe('−25%');
    expect(delta(5, 0)).toBeNull();
    expect(fmtDelta(null)).toBe('—');
    expect(fmtSeconds(4.567)).toBe('4.57 s');
    expect(fmtSeconds(150)).toBe('2.5 min');
    expect(fmtTokensCompact(1_234_567)).toBe('1.23 M');
    expect(fmtTokensCompact(950)).toBe('950');
    expect(fmtNum(null)).toBe('—');
  });
});

const row = (agent: TokenRow['agent'], model: string, turns: number, fresh: number, cacheRead: number, output: number): TokenRow =>
  ({ agent, model, turns, fresh, freshCount: turns, cacheRead, cacheWrite: 0, output, outputCount: turns, partial: 0, legacy: 0 });

function overview(): StatsOverview {
  const haiku = row('claude', 'haiku', 4, 1_000_000, 4_000_000, 100_000);
  const luna = row('codex', 'gpt-6-luna', 2, 500_000, 0, 50_000);
  const orchestrator = row('google', 'modelo-sin-tarifa', 1, 10, 0, 10);
  const model = (r: TokenRow, successRate: number, avgSeconds: number) => ({ ...r, completed: r.turns, finished: r.turns, durationMs: 0, durationCount: 0, successRate, avgSeconds });
  const day = 86_400_000;
  return {
    range: { since: day * 10, until: day * 12 + 5, previousSince: day * 8, previousUntil: day * 10 + 5 },
    kpis: { turns: 7, completed: 6, finished: 7, failed: 1, quota: 0, sessions: 3, turnsPerSession: 7 / 3, reliability: 600 / 7, top: { agent: 'claude', model: 'haiku', turns: 4 } },
    previousKpis: { turns: 4, completed: 4, finished: 4, failed: 0, quota: 0, sessions: 2, turnsPerSession: 2, reliability: 100, top: null },
    models: [model(haiku, 75, 12.3456), model(luna, 100, 3), model(orchestrator, 100, 1)],
    previousModels: [model(row('claude', 'haiku', 4, 500_000, 0, 50_000), 100, 2)],
    daily: [{ ...haiku, day: day * 11 }, { ...luna, day: day * 12 }],
    projects: [{ projectId: 'a', project: 'Alfa', path: 'C:/a', turns: 4, sessions: 2 }, { projectId: 'b', project: 'Beta', path: 'C:/b', turns: 3, sessions: 1 }],
    projectModels: [{ ...haiku, projectId: 'a' }, { ...luna, projectId: 'b' }],
    tools: [{ category: 'terminal', count: 5 }],
  };
}

describe('cálculos de la vista de Estadísticas', () => {
  it('valor sin caché y ahorro por caché con tarifas de referencia; sin tarifa no se estima', () => {
    const v = valueOf(overview().models);
    // Haiku: (1M+4M)·0,10 + 0,1M·0,50 = 0,55 sin caché; con caché 0,10 + 0,04 + 0,05 = 0,19.
    // Luna: 0,5M·0,10 + 0,05M·0,50 = 0,075 (sin caché facturable: igual en ambos).
    expect(v.noCache).toBeCloseTo(0.625, 10);
    expect(v.withCache).toBeCloseTo(0.265, 10);
    expect(v.saved).toBeCloseTo(0.36, 10);
    expect(v.priced).toBe(6); // Orchestrator no tiene tarifa API publicada.
  });

  it('KPI con coste real con caché y variación respecto al periodo anterior', () => {
    const [value, turns, reliability, cache] = kpiCards(overview());
    // Periodo anterior: 0,5M·0,10 + 0,05M·0,50 = 0,075 sin caché facturable (igual con caché).
    expect(value.id).toBe('value');
    expect(value.value).toBeCloseTo(0.265, 10);
    expect(value.delta).toBeCloseTo(((0.265 - 0.075) / 0.075) * 100, 8);
    expect(cache.id).toBe('cache');
    expect(cache.value).toBeCloseTo((0.36 / 0.625) * 100, 8);
    expect(cache.previous).toBe(0);
    expect(cache.delta).toBeNull();
    expect(turns.value).toBe(6);
    expect(turns.delta).toBe(50);
    expect(reliability.value).toBeCloseTo(85.714, 2);
  });

  it('sin periodo anterior («Todo») no inventa variaciones', () => {
    const o = { ...overview(), previousKpis: null, previousModels: null };
    expect(kpiCards(o).every((c) => c.delta === null)).toBe(true);
  });

  it('serie diaria continua, ranking de proyectos y orden de modelos', () => {
    const o = overview();
    const days = dailySeries(o, 0);
    expect(days.map((d) => d.day)).toEqual([86_400_000 * 10, 86_400_000 * 11, 86_400_000 * 12]);
    expect(days[0].values.claude).toBe(0);
    expect(days[1].values.claude).toBeCloseTo(0.19, 10);
    expect(days[1].noCache.claude).toBeCloseTo(0.55, 10);
    expect(projectRanking(o).map((p) => p.project)).toEqual(['Alfa', 'Beta']);
    expect(modelRows(o, 'duration', 'desc')[0].model).toBe('haiku');
    expect(modelRows(o, 'value', 'asc')[0].value).toBeNull();
    const haiku = modelRows(o, 'turns', 'desc')[0];
    expect(haiku.value).toBeCloseTo(0.19, 10);
    expect(haiku.cache).toBeCloseTo((0.36 / 0.55) * 100, 8);
    expect(projectRanking(o)[0].value).toBeCloseTo(0.19, 10);
  });

  it('reparto por proveedor con el coste real con caché', () => {
    const split = providerSplit(overview());
    expect(split.map((p) => p.agent)).toEqual(['claude', 'codex', 'google']);
    expect(split[0].value).toBeCloseTo(0.19, 10);
    expect(split[0].share).toBeCloseTo((0.19 / 0.265) * 100, 8);
    expect(split[2]).toMatchObject({ value: 0, share: 0, turns: 1 });
    expect(split.reduce((n, p) => n + p.share, 0)).toBeCloseTo(100, 8);
  });
});
