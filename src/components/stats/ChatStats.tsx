/** Estadísticas del Chat: medida elegida, fiabilidad, evolución, modelos, proyectos y herramientas. */
import { useMemo } from 'react';
import { tr } from '../../i18n';
import { AGENT_NAME } from '../../lib/format';
import { fmtNum, fmtPct, fmtUsd } from '../../lib/statsFormat';
import {
  buildSeries, byProvider, cacheEfficiency, compared, fmtMeasure, measureOf, projectRanking, valueOf,
  type StatsFilter, type StatsMeasure, type StatsOverview, type ToolCategory,
} from '../../lib/statsOverview';
import { CoverageNote, Kpi, MeasureKpi, Meter, ModelTable, Panel, ProviderDonut, ReliabilityKpi, SeriesChart, measureLabel } from './parts';

const TOOL_LABEL: Record<ToolCategory, () => string> = {
  terminal: () => tr('Terminal'),
  edit: () => tr('Edición de archivos'),
  read: () => tr('Lectura'),
  search: () => tr('Búsqueda'),
  web: () => tr('Web'),
  plan: () => tr('Plan y tareas'),
  subagent: () => tr('Subagentes'),
  orchestrator: () => tr('Orchestrator'),
  other: () => tr('Otras herramientas'),
};
const TOP = 8;

export function ChatStats({ data, filter, by, onProject }: { data: StatsOverview; filter: StatsFilter; by: StatsMeasure; onProject: (id: string) => void }) {
  const series = useMemo(() => buildSeries(byProvider(data.daily) as Record<string, StatsOverview['daily']>, filter.range, data.range), [data, filter.range]);
  const spark = useMemo(() => series.points.map((p) => measureOf(Object.values(p.rows).flat(), by) ?? 0), [series, by]);
  const [now, before] = [valueOf(data.models), data.previousModels && valueOf(data.previousModels)];
  const compare = filter.range !== 'all';
  const { kpis: k, previousKpis: prev } = data;
  const sessions = tr('{avg} turnos por sesión · {sessions} sesiones', { avg: fmtNum(k.turnsPerSession), sessions: fmtNum(k.sessions, 0) });
  return (
    <>
      <div className="sv-kpis">
        <MeasureKpi primary models={data.models} previous={data.previousModels} by={by} compare={compare} spark={spark} turnsSub={sessions} />
        <MeasureKpi models={data.models} previous={data.previousModels} by={{ ...by, metric: by.metric === 'turns' ? 'cost' : 'turns' }} compare={compare} turnsSub={sessions} />
        <ReliabilityKpi data={compared(k.reliability, prev?.reliability ?? null)} completed={k.completed} finished={k.finished} compare={compare} />
        <Kpi label={tr('Eficiencia de caché')} text={fmtPct(cacheEfficiency(now))} data={compared(cacheEfficiency(now), before && cacheEfficiency(before))} compare={compare} points
          sub={tr('Ahorro: {value}', { value: fmtUsd(now.priced ? now.saved : null) })}>
          <Meter value={cacheEfficiency(now)} />
        </Kpi>
      </div>
      <p className="sv-meta">
        {k.top && <span>{tr('Principal: {agent} · {model}', { agent: AGENT_NAME[k.top.agent] ?? k.top.agent, model: k.top.model || '—' })}</span>}
        {k.quota > 0 && <span>{tr('{n} con cuota agotada', { n: fmtNum(k.quota, 0) })}</span>}
        <CoverageNote models={data.models} by={by} />
      </p>
      <div className="sv-grid sv-grid-main">
        <Panel id="sv-daily" title={tr('Evolución por proveedor')}><SeriesChart series={series} by={by} label={tr('Evolución por proveedor')} /></Panel>
        <Panel id="sv-split" title={tr('Distribución por proveedor')}><ProviderDonut models={data.models} by={by} /></Panel>
      </div>
      <Panel id="sv-models" title={tr('Comparativa por modelo')}><ModelTable models={data.models} by={by} /></Panel>
      <div className="sv-grid">
        <Panel id="sv-projects" title={tr('Consumo por proyecto')} note={measureLabel(by)}>
          <ProjectList data={data} by={by} active={filter.projectId} onProject={onProject} />
        </Panel>
        <Panel id="sv-tools" title={tr('Herramientas más ejecutadas')}>
          {data.tools.length === 0 ? <p className="sv-note">{tr('Sin herramientas registradas en este periodo.')}</p> : (
            <ul className="sv-tools">
              {data.tools.slice(0, TOP).map((t) => (
                <li key={t.category}>
                  <span className="sv-tools-name">{TOOL_LABEL[t.category]?.() ?? t.category}</span>
                  <span className="sv-bar" aria-hidden><span style={{ width: `${(t.count / data.tools[0].count) * 100}%` }} /></span>
                  <span className="sv-num">{fmtNum(t.count, 0)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}

export function ProjectList({ data, by, active, onProject }: { data: StatsOverview; by: StatsMeasure; active: string | null; onProject: (id: string) => void }) {
  const projects = useMemo(() => projectRanking(data, by), [data, by]);
  if (!projects.length) return <p className="sv-note">{tr('Sin proyectos con actividad en este periodo.')}</p>;
  const max = Math.max(0, ...projects.map((p) => p.measure ?? 0));
  const rest = projects.length - TOP;
  return (
    <>
      <ol className="sv-rank">
        {projects.slice(0, TOP).map((p) => (
          <li key={p.projectId}>
            <button type="button" className="sv-rank-row" data-on={active === p.projectId || undefined}
              aria-label={tr('Filtrar por {project}', { project: p.project })} onClick={() => onProject(p.projectId)}>
              <span className="sv-rank-name">{p.project}</span>
              <span className="sv-num sv-faint">{by.metric === 'turns' ? tr('Sesiones: {n}', { n: fmtNum(p.sessions, 0) }) : tr('Turnos: {n}', { n: fmtNum(p.turns, 0) })}</span>
              <span className="sv-num sv-strong">{fmtMeasure(p.measure, by)}</span>
              <span className="sv-bar sv-rank-bar" aria-hidden><span style={{ width: `${max > 0 ? ((p.measure ?? 0) / max) * 100 : 0}%` }} /></span>
            </button>
          </li>
        ))}
      </ol>
      {rest > 0 && <p className="sv-panel-note">{rest === 1 ? tr('Y 1 proyecto más.') : tr('Y {n} proyectos más.', { n: fmtNum(rest, 0) })}</p>}
    </>
  );
}
