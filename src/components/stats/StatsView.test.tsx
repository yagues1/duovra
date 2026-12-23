import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { mockBotsStats, mockChatStats } from '../../dev/mockStats';
import { setLocale } from '../../i18n';
import { DEFAULT_FILTER, DEFAULT_MEASURE, buildSeries, statsQuery, type TimedRow, type StatsFilter, type StatsMeasure, type StatsScope } from '../../lib/statsOverview';
import { closeRate } from './BotsStats';
import { niceScale, pointTip } from './SeriesChart';
import { activeChips } from './StatsFilters';
import { StatsContent, type StatsState } from './StatsView';

const NOW = new Date(2026, 11, 20, 16).getTime();
const TOKENS: StatsMeasure = { metric: 'tokens', tokens: 'total' };

function render(scope: StatsScope, by: StatsMeasure = DEFAULT_MEASURE, patch: Partial<StatsFilter> = {}, mode: string | null = null, over: { state?: StatsState; loading?: boolean } = {}) {
  const filter = { ...DEFAULT_FILTER, range: '30d' as const, ...patch };
  const query = statsQuery(filter, NOW);
  const state = 'state' in over ? over.state : { key: '', chat: scope === 'bots' ? undefined : mockChatStats(query, mode), bots: scope === 'chat' ? undefined : mockBotsStats(query, mode) };
  const html = renderToStaticMarkup(<StatsContent scope={scope} state={state} loading={over.loading ?? false} filter={filter} by={by} onChange={() => {}} onRetry={() => {}} />);
  return { html, state: state! };
}

afterEach(() => setLocale('es'));

describe('Estadísticas', () => {
  it('carga, error con reintento y vacío son estados distintos', () => {
    expect(render('all', TOKENS, {}, null, { state: undefined, loading: true }).html).toContain('Cargando estadísticas…');
    const error = render('all', TOKENS, {}, null, { state: { key: '', error: 'disk I/O error' } }).html;
    expect(error).toContain('role="alert"');
    expect(error).toContain('disk I/O error');
    expect(error).toContain('Reintentar');
    expect(render('bots', TOKENS, {}, 'vacias').html).toContain('Sin actividad de Bots con estos filtros');
    expect(render('all', TOKENS, {}, 'vacias').html).toContain('Sin actividad con estos filtros');
  });

  it('Tokens distingue entrada nueva, caché y salida en los tres ámbitos, a la vista y en el detalle', () => {
    for (const scope of ['chat', 'bots', 'all'] as const) {
      const { html } = render(scope, TOKENS);
      expect(html).toMatch(/\d+\s% caché/);
      for (const part of ['cache', 'fresh', 'output']) expect(html).toContain(`data-agent="${part}"`);
      expect(html).toMatch(/Entrada nueva: [\d,]+ \w\. Guardada en caché: [\d,]+ \w\. Caché leída: [\d,]+ \w\. Salida: [\d,]+ \w/);
      expect(render(scope, { metric: 'tokens', tokens: 'cache' }).html).toContain('Tokens · Caché');
    }
  });

  it('un modelo sin tarifa se muestra como «—» y se nombra en el detalle del coste', () => {
    const { html } = render('chat');
    expect(html).toContain('Filtrar por Modelo Sin Tarifa: —');
    expect(html).toContain('Sin tarifa conocida: Modelo Sin Tarifa.');
    expect(html).toContain('Equivalente a tarifa API; no es un cargo.');
  });

  it('el detalle de un punto conserva todas las cifras y un hueco no son ceros', () => {
    const at = new Date(2026, 11, 19, 10).getTime();
    const claude: TimedRow = { agent: 'claude', model: 'claude-haiku-5-5', turns: 1, fresh: 6, freshCount: 1, cacheRead: 108_472, cacheWrite: 29_035, output: 322, outputCount: 1, partial: 0, legacy: 0, at, durationMs: 65_000 };
    const series = buildSeries<string>({ chat: [claude], bots: [] }, '7d', { since: new Date(2026, 11, 14).getTime(), until: NOW });
    const values = (by: StatsMeasure) => { const tip = pointTip(series, by, 5); return Object.fromEntries([...tip.rows!, ...tip.more!].map((r) => [r.label, r.value.replace(/\u00a0/g, ' ')])); };
    expect(values(TOKENS)).toEqual({ Tokens: '137,84 k', 'Entrada nueva': '29,04 k', 'Guardada en caché': '29,04 k', 'Caché leída': '108,47 k', Salida: '322', Coste: '< 0,01 $', Turnos: '1', Tiempo: '1 min 5 s' });
    expect(values(DEFAULT_MEASURE)).toMatchObject({ Chat: '< 0,01 $', Turnos: '1', 'Caché leída': '108,47 k' });
    expect(pointTip(series, TOKENS, 6)).toMatchObject({ notes: ['Sin actividad'] });
  });

  it('los chips solo aparecen con filtros avanzados y el de proyecto no se aplica a Bots', () => {
    const chips = (scope: StatsScope, patch: Partial<StatsFilter>, by = DEFAULT_MEASURE) =>
      activeChips({ scope, filter: { ...DEFAULT_FILTER, ...patch }, by, projects: [{ id: 'p1', name: 'Demo' }], onFilter: () => {}, onMeasure: () => {} }).map((c) => c.label);
    expect(chips('all', { range: '30d' }, TOKENS)).toEqual([]);
    expect(chips('all', { provider: 'claude', model: 'claude/haiku', projectId: 'p1' }, { metric: 'tokens', tokens: 'cache' })).toEqual(['Claude Code', 'Haiku 5.5', 'Demo', 'Caché']);
    expect(chips('bots', { projectId: 'p1' })).toEqual([]);
  });

  it('Bots muestra encargos, delegaciones, devoluciones, menciones y desglose por bot y sala', () => {
    const { html, state } = render('bots', TOKENS);
    for (const text of ['Encargos de equipo', 'Tasa de cierre', 'Delegaciones', 'Del Líder: ', 'Encargos del Líder: ', 'Devoluciones', '@menciones', 'Lía', 'Líder', 'Equipo de producto', 'Chats individuales', 'Salas eliminadas', 'Sus tokens se borraron con la sala.', 'Modelos', 'sv-bot-avatar']) expect(html).toContain(text);
    expect(state.bots!.teamRuns.total).toBeGreaterThan(0);
  });

  it('la tasa de cierre no cuenta los encargos abiertos', () => {
    const runs = { total: 10, completed: 6, stopped: 1, failed: 1, paused: 1, running: 1, dispatches: 0, returns: 0 };
    expect(closeRate(runs)).toBe(75);
    expect(closeRate({ ...runs, completed: 0, stopped: 0, failed: 0 })).toBeNull();
  });

  it('Todo enfrenta Chat y Bots; con un proyecto solo dibuja el Chat', () => {
    const { html } = render('all', TOKENS);
    for (const text of ['Reparto entre Chat y Bots', 'data-agent="chat"', 'data-agent="bots"', 'Reparto por proveedor', 'Proveedores y modelos', 'Tiempo', 'Lo más activo', 'Lía']) expect(html).toContain(text);
    const project = render('all', TOKENS, { projectId: 'p1' }).html;
    for (const text of ['Reparto entre Chat y Bots', 'data-agent="bots"', 'Lía']) expect(project).not.toContain(text);
  });

  it('registros antiguos sin tokens ni encargos: lo dice en vez de enseñar ceros', () => {
    const tokens = render('bots', TOKENS, {}, 'antiguas').html;
    expect(tokens).toContain('Sin tokens registrados. Prueba con Turnos.');
    expect(tokens).toContain('Tokens: —');
    expect(tokens).toMatch(/Con datos en 0 de \d+ turnos/);
    expect(tokens).toContain('Tasa de cierre: —');
    expect(render('bots', { metric: 'turns', tokens: 'total' }, {}, 'antiguas').html).not.toContain('Prueba con Turnos');
    expect(render('all', DEFAULT_MEASURE, {}, 'antiguas').html).toContain('Sin coste conocido. Prueba con Turnos.');
  });

  it('ni atributos `title` ni textos en español en inglés', () => {
    setLocale('en');
    for (const scope of ['chat', 'bots', 'all'] as const) {
      const { html } = render(scope, TOKENS);
      expect(html).not.toMatch(/\stitle=|<title/);
      expect(html).not.toMatch(/Encargos|Turnos|Entrada|Salida|Caché|Sala|Peso|Reparto|Tiempo|Modelos|Actividad|seguidos/);
    }
    expect(render('all').html).toContain('Chat and Bots split');
  });

  it('el eje usa divisiones enteras al contar turnos y cubre siempre el máximo', () => {
    expect(niceScale(3, true).ticks).toEqual([0, 1, 2, 3, 4]);
    for (const max of [0.07, 3, 96, 1_234_567]) expect(niceScale(max).top).toBeGreaterThanOrEqual(max);
  });
});
