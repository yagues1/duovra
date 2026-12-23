import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  activeStreak, activityGrid, buildSeries, byProvider, cacheShare, cacheEfficiency, comparedMeasure, coverageOf, fmtMeasure, layersOf, measureOf, mergeModels, modelOptions, modelRows, projectRanking,
  providerSplit, rankGroups, sourceSplit, statsQuery, tokensOf, valueOf, DEFAULT_FILTER, type ModelRow, type StatsMeasure, type TimedRow, type TokenKind, type TokenRow,
} from './statsOverview';

const COST: StatsMeasure = { metric: 'cost', tokens: 'total' };
const TURNS: StatsMeasure = { metric: 'turns', tokens: 'total' };
const tokens = (kind: TokenKind): StatsMeasure => ({ metric: 'tokens', tokens: kind });

const row = (agent: TokenRow['agent'], model: string, turns: number, fresh: number, cacheRead: number, output: number, measured = turns): TokenRow =>
  ({ agent, model, turns, fresh, freshCount: measured, cacheRead, cacheWrite: 0, output, outputCount: measured, partial: 0, legacy: 0 });
const model = (r: TokenRow, over: Partial<ModelRow> = {}): ModelRow => ({ ...r, completed: r.turns, finished: r.turns, durationMs: r.turns * 1000, durationCount: r.turns, successRate: 100, avgSeconds: 1, ...over });

const haiku = row('claude', 'haiku', 4, 1_000_000, 4_000_000, 100_000);
const luna = row('codex', 'gpt-6-luna', 2, 500_000, 0, 50_000);
const unpriced = row('google', 'modelo-sin-tarifa', 1, 10, 0, 10);
/** Fila de la serie temporal: un segundo por turno. */
const timed = (r: TokenRow, at: number): TimedRow => ({ ...r, at, durationMs: r.turns * 1000 });
const old = row('codex', 'gpt-6-luna', 9, 0, 0, 0, 0);

afterEach(() => vi.unstubAllEnvs());

describe('medidas', () => {
  it('coste con y sin caché; lo que no tiene tarifa no se estima', () => {
    // Haiku: (1M+4M)·0,10 + 0,1M·0,50 = 0,55 sin caché y 0,19 con caché. Luna: 0,075 en ambos.
    const v = valueOf([haiku, luna, unpriced]);
    expect(v.noCache).toBeCloseTo(0.625, 10);
    expect(v.withCache).toBeCloseTo(0.265, 10);
    expect(cacheEfficiency(v)).toBeCloseTo((0.36 / 0.625) * 100, 8);
    expect(v.priced).toBe(6);
    expect(coverageOf([haiku, luna, unpriced]).unpriced).toEqual(['Modelo Sin Tarifa']);
    // Un alias sin modelo real no hereda la tarifa de una versión: coste desconocido, nunca 0.
    const alias = row('claude', 'opus', 1, 10, 0, 10);
    expect(coverageOf([haiku, alias]).unpriced).toEqual(['Opus']);
    expect(modelRows([model(alias)], COST)[0]).toMatchObject({ cost: null, estimated: false });
  });

  it('la entrada incluye la caché y conserva sus partes', () => {
    expect(tokensOf([haiku, luna])).toEqual({
      total: 5_650_000, input: 5_500_000, fresh: 1_500_000, stored: 0, output: 150_000, cache: 4_000_000, measured: 6,
    });
    expect(measureOf([haiku], tokens('total'))).toBe(5_100_000);
    expect(measureOf([haiku], tokens('cache'))).toBe(4_000_000);
    // Lo que se guarda en caché se procesa por primera vez: es entrada nueva, no leída, y paga la escritura de 1 h.
    const stored = { ...haiku, cacheWrite: 1_000_000 };
    expect(tokensOf([stored])).toMatchObject({ input: 6_000_000, fresh: 2_000_000, stored: 1_000_000, cache: 4_000_000 });
    expect(valueOf([stored]).withCache! - valueOf([haiku]).withCache!).toBeCloseTo(0.20, 10);
    // Si el turno dice qué parte se guardó a 5 min, esa parte paga su tarifa.
    expect(valueOf([{ ...stored, cacheWrite5m: 1_000_000 }]).withCache - valueOf([haiku]).withCache).toBeCloseTo(0.125, 10);
    expect(mergeModels([model({ ...stored, cacheWrite5m: 10 })], [model({ ...stored, cacheWrite5m: 5 }), model(stored)])[0].cacheWrite5m).toBe(15);
  });

  it('Claude Code con caché alta: la entrada no se reduce a los pocos tokens sin caché', () => {
    // Turno real (claude 2.1.356, tres peticiones): input_tokens 6, cache_read 108 472, cache_creation 29 035.
    const claude: TokenRow = { ...haiku, turns: 1, fresh: 6, freshCount: 1, cacheRead: 108_472, cacheWrite: 29_035, output: 322, outputCount: 1, partial: 0 };
    expect(measureOf([claude], tokens('input'))).toBe(137_513);
    expect(measureOf([claude], tokens('total'))).toBe(137_835);
    expect(measureOf([claude], tokens('cache'))).toBe(108_472);
    expect(measureOf([claude], tokens('fresh'))).toBe(29_041);
    expect(tokensOf([claude]).stored).toBe(29_035);
    expect(cacheShare(tokensOf([claude]))).toBeCloseTo(78.8813, 3);
    expect(cacheShare(tokensOf([old]))).toBeNull();
  });

  it('un turno antiguo sin tokens es «sin dato», no cero; en turnos sí cuenta', () => {
    expect(measureOf([old], tokens('total'))).toBeNull();
    expect(measureOf([old], COST)).toBeNull();
    expect(measureOf([old], TURNS)).toBe(9);
    expect(fmtMeasure(null, tokens('total'))).toBe('—');
    expect(coverageOf([old, haiku])).toEqual({ turns: 13, measured: 4, unpriced: [] });
  });

  it('variación frente al periodo anterior, y ninguna sin periodo anterior', () => {
    expect(comparedMeasure([haiku], [{ ...haiku, cacheRead: 1_450_000 }], tokens('total')).delta).toBeCloseTo(100, 8);
    expect(comparedMeasure([haiku], null, tokens('total')).delta).toBeNull();
    expect(comparedMeasure([haiku], [old], tokens('total')).delta).toBeNull();
  });
});

describe('filtro para el backend', () => {
  it('calcula los inicios por fecha local, también cuando cambia la hora', () => {
    vi.stubEnv('TZ', 'Europe/Madrid');
    // 27/10/2026, dos días después del cambio de hora: la medianoche local pasa de UTC+2 a UTC+1.
    const now = Date.UTC(2026, 9, 27, 12);
    const q = statsQuery(DEFAULT_FILTER, now);
    const start = new Date(q.since!);
    expect([start.getHours(), start.getMinutes()]).toEqual([0, 0]);
    expect(start.getDate()).toBe(new Date(now).getDate() - 6);
    expect(new Date(q.previousSince!).getHours()).toBe(0);
    expect(statsQuery({ ...DEFAULT_FILTER, range: 'all' }, now)).toMatchObject({ since: null, previousSince: null });
  });
});

describe('serie temporal', () => {
  const now = new Date(2026, 11, 20, 15, 30).getTime();
  const at = (days: number, hour = 10) => new Date(2026, 11, 20 - days, hour, 15).getTime();
  const total = (s: { points: { rows: Record<string, TokenRow[]> }[] }) => s.points.flatMap((p) => Object.values(p.rows).flat()).reduce((n, r) => n + r.turns, 0);

  it('es continua, por horas en «Hoy» y por días en 7 días', () => {
    const week = buildSeries({ chat: [timed(haiku, at(2))], bots: [timed(luna, at(0))] }, '7d', { since: at(6, 0) - 15 * 60_000, until: now + 1 });
    expect(week.grain).toBe('day');
    expect(week.points).toHaveLength(7);
    expect(week.points.map((p) => [p.rows.chat.length, p.rows.bots.length])).toEqual([[0, 0], [0, 0], [0, 0], [0, 0], [1, 0], [0, 0], [0, 1]]);
    const today = buildSeries({ chat: [timed(haiku, at(0))] }, 'today', { since: new Date(2026, 11, 20).getTime(), until: now + 1 });
    expect(today.grain).toBe('hour');
    expect(today.points).toHaveLength(16);
    expect(today.points[10].rows.chat).toHaveLength(1);
  });

  it('«Todo» no recorta el historial: la gráfica suma lo mismo que los KPI', () => {
    const rows: TimedRow[] = [0, 45, 120, 400].map((d) => timed(haiku, at(d)));
    const s = buildSeries({ chat: rows }, 'all', { since: 0, until: now + 1 });
    expect(total(s)).toBe(16);
    expect(s.points.length).toBeLessThan(100);
    expect(byProvider(rows)).toEqual({ claude: rows });
  });

  it('las capas de la gráfica suman la medida: partes en tokens totales, grupos en el resto', () => {
    const s = buildSeries<string>({ chat: [timed(haiku, at(1)), timed(old, at(0))], bots: [timed(luna, at(1))] }, '7d', { since: at(6, 0), until: now + 1 });
    const parts = layersOf(s, tokens('total'));
    expect(parts.map((l) => [l.key, l.values[5]])).toEqual([['cache', 4_000_000], ['fresh', 1_500_000], ['output', 150_000]]);
    expect(parts.reduce((n, l) => n + l.values[5]!, 0)).toBe(measureOf([haiku, luna], tokens('total')));
    // Un turno antiguo sin registro es un hueco, no un cero.
    expect(parts.every((l) => l.values[6] === null)).toBe(true);
    expect(layersOf(s, tokens('cache')).map((l) => [l.key, l.values[5]])).toEqual([['chat', 4_000_000], ['bots', 0]]);
    expect(layersOf(s, TURNS).map((l) => l.values[6])).toEqual([9, 0]);
  });
});

describe('ritmo de actividad', () => {
  const day = (d: number, hour = 10) => new Date(2026, 11, d, hour, 30).getTime();
  const until = day(20, 15);

  it('reparte los turnos por día de la semana y tramo de 2 horas en hora local, sin perder ninguno', () => {
    // El 20/12/2026 es domingo; el 14, lunes.
    const grid = activityGrid([timed(haiku, day(14, 0)), timed(luna, day(20, 23)), timed(luna, day(13, 22))]);
    expect(grid[0][0]).toBe(4);
    expect(grid[6][11]).toBe(4);
    expect(grid.flat().reduce((a, b) => a + b, 0)).toBe(8);
  });

  it('racha: cuenta hacia atrás desde hoy o ayer, se corta en un hueco y avisa si el periodo la recorta', () => {
    const rows = (...days: number[]) => days.map((d) => timed(luna, day(d)));
    expect(activeStreak(rows(20, 19, 18, 16), { since: day(14, 0), until })).toEqual({ days: 3, open: false });
    expect(activeStreak(rows(19, 18), { since: day(14, 0), until }).days).toBe(2);
    expect(activeStreak(rows(18), { since: day(14, 0), until })).toEqual({ days: 0, open: false });
    const since = new Date(2026, 11, 18).getTime();
    expect(activeStreak(rows(20, 19, 18), { since, until })).toEqual({ days: 3, open: true });
    expect(activeStreak(rows(20, 19, 18), { since: 0, until }).open).toBe(false);
  });

  it('la racha cruza un cambio de hora', () => {
    vi.stubEnv('TZ', 'Europe/Madrid');
    const rows = [24, 25, 26, 27].map((d) => timed(luna, new Date(2026, 9, d, 0, 15).getTime()));
    expect(activeStreak(rows, { since: 0, until: new Date(2026, 9, 27, 12).getTime() }).days).toBe(4);
  });
});

describe('rankings', () => {
  const models = [model(haiku), model(luna, { avgSeconds: 9 }), model(unpriced)];

  it('proveedores, modelos y proyectos siguen la medida elegida', () => {
    expect(providerSplit(models, TURNS).map((p) => p.agent)).toEqual(['claude', 'codex', 'google']);
    const cost = providerSplit(models, COST);
    expect(cost.reduce((n, p) => n + (p.share ?? 0), 0)).toBeCloseTo(100, 8);
    expect(cost.at(-1)).toMatchObject({ agent: 'google', measure: null, share: null });
    const o = {
      projects: [{ projectId: 'a', project: 'Alfa', path: '', turns: 9, sessions: 1 }, { projectId: 'b', project: 'Beta', path: '', turns: 4, sessions: 1 }],
      projectModels: [{ ...luna, projectId: 'a' }, { ...haiku, projectId: 'b' }],
    };
    expect(projectRanking(o, tokens('total')).map((p) => p.project)).toEqual(['Beta', 'Alfa']);
    expect(projectRanking(o, COST)[0].measure).toBeCloseTo(0.19, 10);
  });

  it('una fila sin dato queda al final al ordenar en los dos sentidos', () => {
    for (const dir of ['asc', 'desc'] as const) expect(modelRows(models, COST, 'cost', dir).at(-1)!.model).toBe('modelo-sin-tarifa');
    expect(modelRows(models, COST, 'duration')[0].model).toBe('gpt-6-luna');
    expect(modelRows([model(old)], tokens('total'))[0]).toMatchObject({ tokens: null, cost: null, measure: null, share: null, turns: 9 });
    expect(modelRows(models, tokens('total'))[0]).toMatchObject({ model: 'haiku', tokens: { input: 5_000_000, fresh: 1_000_000, output: 100_000, cache: 4_000_000 } });
  });

  it('bots: ordena por tokens y mantiene los que no los registraron', () => {
    const bots = [{ botId: 'viejo', turns: 9 }, { botId: 'leader', turns: 2 }, { botId: 'lia', turns: 4 }];
    const rowsOf: Record<string, TokenRow[]> = { viejo: [old], leader: [luna], lia: [haiku] };
    const ranked = rankGroups(bots, (b) => rowsOf[b.botId], tokens('output'));
    expect(ranked.map((b) => [b.botId, b.tokens])).toEqual([['lia', 100_000], ['leader', 50_000], ['viejo', null]]);
    expect(ranked[0].share).toBeCloseTo(100 / 1.5, 8);
  });
});

describe('Combinado', () => {
  it('une el mismo modelo de Chat y Bots recalculando medias, sin tocar los originales', () => {
    const chat = [model(haiku, { completed: 4, durationMs: 4000 })];
    const bots = [model(haiku, { completed: 2, durationMs: 12_000 }), model(luna)];
    const merged = mergeModels(chat, bots);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ turns: 8, completed: 6, successRate: 75, avgSeconds: 2, fresh: 2_000_000 });
    expect(chat[0].turns).toBe(4);
  });

  it('reparto entre Chat y Bots por medida; un lado sin dato no se convierte en cero', () => {
    const split = Object.fromEntries(sourceSplit([model(haiku)], [model(luna)], 'total').map((s) => [s.id, s]));
    expect(split.tokens).toMatchObject({ chat: 5_100_000, bots: 550_000, total: 5_650_000 });
    expect(split.tokens.chatShare).toBeCloseTo((5_100 / 5_650) * 100, 8);
    expect(split.turns).toMatchObject({ chat: 4, bots: 2 });
    expect(split.time).toMatchObject({ chat: 4000, bots: 2000 });
    const legacy = sourceSplit([model(haiku)], [model(old)], 'output').find((s) => s.id === 'tokens')!;
    expect(legacy).toMatchObject({ chat: 100_000, bots: null, chatShare: 100 });
    expect(sourceSplit([], [], 'total').every((s) => s.chatShare === null)).toBe(true);
  });

  it('el selector conserva el modelo elegido aunque se quede sin datos', () => {
    expect(modelOptions([[haiku, { agent: 'codex', model: '' }], undefined], 'codex/gpt-6-luna')).toEqual(['claude/haiku', 'codex/gpt-6-luna']);
  });
});
