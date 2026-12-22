/**
 * Estadísticas a pantalla completa. Vista principal propia, a todo el ancho, con tres ámbitos:
 *
 * - Chat (`ChatStats`): sesiones con los agentes, sin nada de Bots.
 * - Bots (`BotsStats`): miembros y Líder, encargos de equipo, origen del trabajo y desglose por bot y sala.
 * - Combinado (`CombinedStats`): total del periodo y reparto entre ambos.
 *
 * Periodo, proyecto, proveedor y modelo filtran en el backend; la medida (coste, tokens o turnos) se
 * aplica igual a tarjetas, gráficas, tablas y rankings. Todos los números pasan por `statsFormat`.
 */
import { ChartNoAxesCombined, RefreshCw, RotateCcw } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tr, useTr } from '../../i18n';
import { api, errorText } from '../../lib/ipc';
import { AGENT_NAME } from '../../lib/format';
import { PROVIDER_IDS } from '../../lib/providers';
import {
  DEFAULT_FILTER, DEFAULT_MEASURE, hasBotActivity, modelOptions, statsQuery,
  type BotsStatsOverview, type StatsFilter, type StatsMeasure, type StatsMetric, type StatsOverview, type StatsRange, type StatsScope, type TokenKind,
} from '../../lib/statsOverview';
import { useBots } from '../../state/bots';
import { useStore } from '../../state/store';
import { Segmented, Select } from '../ui/Controls';
import { BotsStats } from './BotsStats';
import { ChatStats } from './ChatStats';
import { CombinedStats } from './CombinedStats';
import { TOKEN_LABEL } from './parts';

const SCOPES: { value: StatsScope; label: () => string }[] = [
  { value: 'all', label: () => tr('Combinado') },
  { value: 'chat', label: () => tr('Chat') },
  { value: 'bots', label: () => tr('Bots') },
];

const RANGES: { value: StatsRange; label: () => string }[] = [
  { value: 'today', label: () => tr('Hoy') },
  { value: '7d', label: () => tr('7 días') },
  { value: '30d', label: () => tr('30 días') },
  { value: 'all', label: () => tr('Todo') },
];

const METRICS: { value: StatsMetric; label: () => string }[] = [
  { value: 'cost', label: () => tr('Coste') },
  { value: 'tokens', label: () => tr('Tokens') },
  { value: 'turns', label: () => tr('Turnos') },
];
const TOKENS: TokenKind[] = ['total', 'input', 'output', 'cache'];

export interface StatsState { key: string; chat?: StatsOverview; bots?: BotsStatsOverview; error?: string }

export function StatsView() {
  useTr();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const projects = useStore((s) => s.projects);
  // Al empezar o terminar un turno, del Chat o de un bot, los datos se vuelven a leer.
  const activity = useStore((s) => Object.keys(s.runs).length);
  const botActivity = useBots((s) => s.bots.map((b) => `${b.turnsToday}${b.task?.state ?? ''}`).join());
  const [scope, setScope] = useState<StatsScope>('chat');
  const [filter, setFilter] = useState<StatsFilter>(DEFAULT_FILTER);
  const [by, setBy] = useState<StatsMeasure>(DEFAULT_MEASURE);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<StatsState>();
  const key = JSON.stringify({ scope, filter }) + revision;

  useEffect(() => {
    let alive = true;
    const query = statsQuery(scope === 'bots' ? { ...filter, projectId: null } : filter, Date.now());
    void Promise.all([
      scope === 'bots' ? undefined : api.statsOverview(query),
      scope === 'chat' ? undefined : api.botsStatsOverview(query),
    ]).then(
      ([chat, bots]) => { if (alive) setState({ key, chat, bots }); },
      (error) => { if (alive) setState({ key, error: errorText(error) }); },
    );
    return () => { alive = false; };
  }, [key, activity, botActivity, filter, scope]);

  const change = (patch: Partial<StatsFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const reset = () => { setFilter(DEFAULT_FILTER); setBy(DEFAULT_MEASURE); };
  const dirty = (Object.keys(DEFAULT_FILTER) as (keyof StatsFilter)[]).some((k) => filter[k] !== DEFAULT_FILTER[k] && !(k === 'projectId' && scope === 'bots'))
    || by.metric !== DEFAULT_MEASURE.metric || by.tokens !== DEFAULT_MEASURE.tokens;
  const loading = state?.key !== key;
  const models = modelOptions([scope === 'bots' ? undefined : state?.chat?.availableModels, scope === 'chat' ? undefined : state?.bots?.availableModels], filter.model);

  return (
    <section className="sv" aria-labelledby="sv-title">
      <header className="sv-head">
        <div className="sv-row">
          <div className="sv-title">
            <ChartNoAxesCombined size={20} strokeWidth={1.6} aria-hidden />
            <h1 id="sv-title" ref={heading} tabIndex={-1}>{tr('Estadísticas')}</h1>
            <Segmented id="sv-scope" className="sv-scope" label={tr('Ámbito de estadísticas')} value={scope} onChange={setScope}
              options={SCOPES.map((s) => ({ value: s.value, label: s.label() }))} />
          </div>
          <div className="sv-actions">
            <button type="button" className="btn btn-ghost sv-reset" disabled={!dirty} onClick={reset}>
              <RotateCcw size={14} aria-hidden /> {tr('Restablecer filtros')}
            </button>
            <button type="button" className="btn-icon" aria-label={tr('Actualizar estadísticas')} onClick={() => setRevision((n) => n + 1)}>
              <RefreshCw size={15} aria-hidden className={loading ? 'sv-spin' : undefined} />
            </button>
          </div>
        </div>
        <div className="sv-row">
          <div className="sv-filters" role="group" aria-label={tr('Filtros de estadísticas')}>
            <Segmented id="sv-range" label={tr('Periodo')} value={filter.range} onChange={(range) => change({ range })}
              options={RANGES.map((r) => ({ value: r.value, label: r.label() }))} />
            {scope !== 'bots' && (
              <Select label={tr('Proyecto')} value={filter.projectId ?? ''} align="start" onChange={(v) => change({ projectId: v || null })}
                options={[{ value: '', label: tr('Todos los proyectos') }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
            )}
            <Select label={tr('Proveedor')} value={filter.provider} align="start"
              // Un modelo es de un solo proveedor: al cambiar de proveedor deja de tener sentido.
              onChange={(v) => change({ provider: v as StatsFilter['provider'], model: v === 'all' || filter.model?.startsWith(`${v}/`) ? filter.model : null })}
              options={[{ value: 'all', label: tr('Todos los proveedores') }, ...PROVIDER_IDS.map((id) => ({ value: id, label: AGENT_NAME[id] }))]} />
            <Select label={tr('Modelo')} value={filter.model ?? ''} align="start" onChange={(v) => change({ model: v || null })}
              options={[{ value: '', label: tr('Todos los modelos') }, ...models.map((m) => ({ value: m, label: m.slice(m.indexOf('/') + 1) }))]} />
          </div>
          <div className="sv-filters sv-measure" role="group" aria-label={tr('Qué se mide')}>
            <Segmented id="sv-metric" label={tr('Métrica')} value={by.metric} onChange={(metric) => setBy({ metric, tokens: 'total' })}
              options={METRICS.map((m) => ({ value: m.value, label: m.label() }))} />
            {by.metric === 'tokens' && (
              <Segmented id="sv-tokens" label={tr('Tipo de tokens')} value={by.tokens} onChange={(tokens) => setBy({ metric: 'tokens', tokens })}
                options={TOKENS.map((t) => ({ value: t, label: TOKEN_LABEL[t]() }))} />
            )}
          </div>
        </div>
      </header>
      <div className="sv-body" aria-busy={loading || undefined}>
        <StatsContent scope={scope} state={state} loading={loading} filter={filter} by={by}
          onProject={(projectId) => change({ projectId })} onRetry={() => setRevision((n) => n + 1)} />
      </div>
    </section>
  );
}

/** Contenido del ámbito: carga, error, vacío o datos. Mientras se recarga se conserva lo anterior, atenuado. */
export function StatsContent({ scope, state, loading, filter, by, onProject, onRetry }: {
  scope: StatsScope; state: StatsState | undefined; loading: boolean; filter: StatsFilter; by: StatsMeasure;
  onProject: (id: string) => void; onRetry: () => void;
}) {
  if (state?.error && !loading) {
    return (
      <div className="sv-empty" role="alert">
        <strong>{tr('No se pudieron leer las estadísticas')}</strong>
        <p>{state.error}</p>
        <button type="button" className="btn" onClick={onRetry}>{tr('Reintentar')}</button>
      </div>
    );
  }
  const { chat, bots } = state ?? {};
  if ((scope !== 'bots' && !chat) || (scope !== 'chat' && !bots)) return <p className="sv-note" role="status">{tr('Cargando estadísticas…')}</p>;
  const empty = !(scope !== 'bots' && chat!.kpis.turns > 0) && !(scope !== 'chat' && hasBotActivity(bots!));
  if (empty) {
    return (
      <div className="sv-empty" role="status">
        <strong>{scope === 'bots' ? tr('Sin actividad de Bots con estos filtros') : tr('Sin actividad con estos filtros')}</strong>
        <p>{scope === 'bots' ? tr('Habla con un bot, usa una sala o amplía el periodo para ver datos aquí.') : tr('Cambia el periodo, el proyecto, el proveedor o el modelo para ver datos.')}</p>
      </div>
    );
  }
  if (scope === 'chat') return <ChatStats data={chat!} filter={filter} by={by} onProject={onProject} />;
  if (scope === 'bots') return <BotsStats data={bots!} filter={filter} by={by} />;
  return <CombinedStats chat={chat!} bots={bots!} filter={filter} by={by} onProject={onProject} />;
}
