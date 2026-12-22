import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { mockBotsStats, mockChatStats } from '../../dev/mockStats';
import { setLocale } from '../../i18n';
import { DEFAULT_FILTER, DEFAULT_MEASURE, statsQuery, type StatsFilter, type StatsMeasure, type StatsScope } from '../../lib/statsOverview';
import { closeRate } from './BotsStats';
import { niceScale } from './parts';
import { StatsContent, type StatsState } from './StatsView';

const NOW = new Date(2026, 11, 20, 16).getTime();
const TOKENS: StatsMeasure = { metric: 'tokens', tokens: 'total' };

function render(scope: StatsScope, by: StatsMeasure = DEFAULT_MEASURE, patch: Partial<StatsFilter> = {}, mode: string | null = null, over: { state?: StatsState; loading?: boolean } = {}) {
  const filter = { ...DEFAULT_FILTER, range: '30d' as const, ...patch };
  const query = statsQuery(filter, NOW);
  const state = 'state' in over ? over.state : { key: '', chat: scope === 'bots' ? undefined : mockChatStats(query, mode), bots: scope === 'chat' ? undefined : mockBotsStats(query, mode) };
  const html = renderToStaticMarkup(<StatsContent scope={scope} state={state} loading={over.loading ?? false} filter={filter} by={by} onProject={() => {}} onRetry={() => {}} />);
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

  it('Tokens distingue entrada, salida y caché en los tres ámbitos', () => {
    for (const scope of ['chat', 'bots', 'all'] as const) {
      expect(render(scope, TOKENS).html).toContain('Tokens (entrada + salida)');
      expect(render(scope, TOKENS).html).toMatch(/Entrada [\d,]+ \w \([\d,]+ \w de caché\) · Salida [\d,]+ \w/);
      expect(render(scope, { metric: 'tokens', tokens: 'cache' }).html).toContain('Entrada desde la caché');
    }
  });

  it('Bots muestra encargos, delegaciones, devoluciones, menciones y desglose por bot y sala', () => {
    const { html, state } = render('bots', TOKENS);
    for (const text of ['Encargos de equipo', 'Tasa de cierre', 'Delegaciones del Líder', 'Devoluciones', 'Menciones directas', 'Lía', 'Líder', 'Coordina las salas', 'Lanzamiento', 'Chats individuales', 'Salas eliminadas', 'Modelos que sostienen el trabajo']) expect(html).toContain(text);
    expect(state.bots!.teamRuns.total).toBeGreaterThan(0);
  });

  it('la tasa de cierre no cuenta los encargos abiertos', () => {
    const runs = { total: 10, completed: 6, stopped: 1, failed: 1, paused: 1, running: 1, dispatches: 0, returns: 0 };
    expect(closeRate(runs)).toBe(75);
    expect(closeRate({ ...runs, completed: 0, stopped: 0, failed: 0 })).toBeNull();
  });

  it('Combinado enfrenta Chat y Bots; con un proyecto avisa de que solo cuenta el Chat', () => {
    const { html } = render('all', TOKENS);
    for (const text of ['Reparto entre Chat y Bots', 'data-agent="chat"', 'data-agent="bots"', 'Proveedores y modelos', 'Tiempo activo', 'Actividad por bot']) expect(html).toContain(text);
    const project = render('all', TOKENS, { projectId: 'p1' }).html;
    expect(project).toContain('Los bots no pertenecen a ningún proyecto');
    expect(project).not.toContain('Actividad por bot');
  });

  it('registros antiguos sin tokens ni encargos: lo dice en vez de enseñar ceros', () => {
    const tokens = render('bots', TOKENS, {}, 'antiguas').html;
    expect(tokens).toContain('Ningún turno de este periodo registró tokens');
    expect(tokens).toContain('Sin tokens registrados');
    expect(tokens).toMatch(/Tokens registrados en 0 de \d+ turnos/);
    expect(tokens).toContain('Sin encargos de equipo en este periodo');
    expect(render('bots', { metric: 'turns', tokens: 'total' }, {}, 'antiguas').html).not.toContain('Ningún turno de este periodo');
    expect(render('all', DEFAULT_MEASURE, {}, 'antiguas').html).toContain('Ningún turno de este periodo tiene tokens y tarifa conocidos');
  });

  it('ni atributos `title` ni textos en español en inglés', () => {
    setLocale('en');
    for (const scope of ['chat', 'bots', 'all'] as const) {
      const { html } = render(scope, TOKENS);
      expect(html).not.toMatch(/\stitle=|<title/);
      expect(html).not.toMatch(/Encargos|Turnos|Entrada|Salida|Caché|Sala|Peso|Reparto/);
    }
    expect(render('all').html).toContain('Chat and Bots split');
  });

  it('el eje usa divisiones enteras al contar turnos y cubre siempre el máximo', () => {
    expect(niceScale(3, true).ticks).toEqual([0, 1, 2, 3, 4]);
    for (const max of [0.07, 3, 96, 1_234_567]) expect(niceScale(max).top).toBeGreaterThanOrEqual(max);
  });
});
