/**
 * Estadísticas a pantalla completa: de un vistazo, cifras clave, una gráfica protagonista y rankings. Tres ámbitos:
 *
 * - Todo (`CombinedStats`): total del periodo y reparto entre Chat y Bots.
 * - Chat (`ChatStats`): sesiones con los agentes, sin nada de Bots.
 * - Bots (`BotsStats`): miembros y Líder, encargos de equipo y desglose por bot y sala.
 *
 * Periodo, proyecto, proveedor y modelo filtran en el backend; la medida (coste, tokens o turnos) se aplica
 * igual a la gráfica, el reparto y los rankings. El detalle fino vive en los flotantes de `Tip`.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tr, useTr } from '../../i18n';
import { DEFAULT_LEADER_AVATAR } from '../../lib/bots/buddy';
import { api, errorText } from '../../lib/ipc';
import {
  DEFAULT_FILTER, DEFAULT_MEASURE, hasBotActivity, modelOptions, statsQuery,
  type BotsStatsOverview, type StatsFilter, type StatsMeasure, type StatsOverview, type StatsScope,
} from '../../lib/statsOverview';
import { useBots } from '../../state/bots';
import { useStore } from '../../state/store';
import { Buddy } from '../bots/Buddy';
import { Mascot } from '../mascot/Mascot';
import { BotsStats } from './BotsStats';
import { ChatStats } from './ChatStats';
import { CombinedStats } from './CombinedStats';
import { StatsFilters } from './StatsFilters';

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
  const refresh = () => setRevision((n) => n + 1);
  const loading = state?.key !== key;
  const models = modelOptions([scope === 'bots' ? undefined : state?.chat?.availableModels, scope === 'chat' ? undefined : state?.bots?.availableModels], filter.model);

  return (
    <section className="sv" aria-labelledby="sv-title">
      <StatsFilters heading={heading} scope={scope} filter={filter} by={by} projects={projects} models={models} loading={loading}
        onScope={setScope} onFilter={change} onMeasure={setBy} onRefresh={refresh} />
      <div className="sv-body" aria-busy={loading || undefined}>
        <StatsContent scope={scope} state={state} loading={loading} filter={filter} by={by} onChange={change} onRetry={refresh} />
      </div>
    </section>
  );
}

/** Contenido del ámbito: carga, error, vacío o datos. Mientras se recarga se conserva lo anterior, atenuado. */
export function StatsContent({ scope, state, loading, filter, by, onChange, onRetry }: {
  scope: StatsScope; state: StatsState | undefined; loading: boolean; filter: StatsFilter; by: StatsMeasure;
  onChange: (patch: Partial<StatsFilter>) => void; onRetry: () => void;
}) {
  if (state?.error && !loading) {
    return (
      <div className="sv-empty" role="alert">
        <Mascot agent="codex" state="error" size={84} />
        <strong>{tr('No se pudieron leer las estadísticas')}</strong>
        <p className="selectable">{state.error}</p>
        <button type="button" className="btn" onClick={onRetry}>{tr('Reintentar')}</button>
      </div>
    );
  }
  const { chat, bots } = state ?? {};
  if ((scope !== 'bots' && !chat) || (scope !== 'chat' && !bots)) return <Skeleton />;
  const empty = !(scope !== 'bots' && chat!.kpis.turns > 0) && !(scope !== 'chat' && hasBotActivity(bots!));
  if (empty) {
    return (
      <div className="sv-empty" role="status">
        {scope === 'bots' ? <Buddy avatar={DEFAULT_LEADER_AVATAR} size={92} mood="idle" /> : <Mascot agent="codex" state="idle" size={84} />}
        <strong>{scope === 'bots' ? tr('Sin actividad de Bots con estos filtros') : tr('Sin actividad con estos filtros')}</strong>
      </div>
    );
  }
  const props = { filter, by, onChange };
  if (scope === 'chat') return <ChatStats data={chat!} {...props} />;
  if (scope === 'bots') return <BotsStats data={bots!} {...props} />;
  return <CombinedStats chat={chat!} bots={bots!} {...props} />;
}

const BARS = [38, 62, 45, 80, 56, 92, 70];

/** Silueta de la vista mientras llega la primera lectura. */
function Skeleton() {
  return (
    <>
      <span className="sr-only" role="status">{tr('Cargando estadísticas…')}</span>
      <div className="sv-skeleton" aria-hidden>
        <div className="sv-hero"><div className="sv-stats">{[0, 1, 2, 3].map((i) => <div key={i} className="sv-stat"><i style={{ width: 52 }} /><i style={{ width: 104, height: 26 }} /></div>)}</div></div>
        <div className="sv-main">
          <div className="sv-panel sv-skeleton-bars">{BARS.map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
          <div className="sv-panel" />
        </div>
        <div className="sv-grid">{[0, 1].map((p) => <div key={p} className="sv-panel">{[92, 70, 48].map((w) => <i key={w} style={{ width: `${w}%`, height: 34 }} />)}</div>)}</div>
      </div>
    </>
  );
}
