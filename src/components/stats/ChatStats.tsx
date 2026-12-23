/** Estadísticas del Chat: cifras clave, evolución y rankings de modelos, proyectos y herramientas. */
import { Bot, FileText, Folder, Globe, ListChecks, PencilLine, Search, Terminal, Workflow, Wrench, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { tr } from '../../i18n';
import { fmtNum, fmtPct } from '../../lib/statsFormat';
import { buildSeries, byProvider, compared, fmtMeasure, projectRanking, type StatsFilter, type StatsMeasure, type StatsOverview, type TimedRow, type ToolCategory } from '../../lib/statsOverview';
import { ActivityMap } from './ActivityMap';
import { Change, ModelRank, Panel, ProviderSplit, RankList, Ring, Stat, UsageStats, toneOf, usageRows, type RankItem } from './parts';
import { SeriesChart } from './SeriesChart';

const TOOL: Record<ToolCategory, { label: () => string; icon: LucideIcon }> = {
  terminal: { label: () => tr('Terminal'), icon: Terminal },
  edit: { label: () => tr('Edición'), icon: PencilLine },
  read: { label: () => tr('Lectura'), icon: FileText },
  search: { label: () => tr('Búsqueda'), icon: Search },
  web: { label: () => tr('Web'), icon: Globe },
  plan: { label: () => tr('Plan y tareas'), icon: ListChecks },
  subagent: { label: () => tr('Subagentes'), icon: Bot },
  orchestrator: { label: () => tr('Orchestrator'), icon: Workflow },
  other: { label: () => tr('Otras'), icon: Wrench },
};

export interface ScopeProps { filter: StatsFilter; by: StatsMeasure; onChange: (patch: Partial<StatsFilter>) => void }

export function ChatStats({ data, filter, by, onChange }: ScopeProps & { data: StatsOverview }) {
  const series = useMemo(() => buildSeries<string>(byProvider(data.daily) as Record<string, TimedRow[]>, filter.range, data.range), [data, filter.range]);
  const { kpis: k, previousKpis: prev } = data;
  const reliability = compared(k.reliability, prev?.reliability ?? null);
  const tools = data.tools.reduce((n, t) => n + t.count, 0);
  return (
    <>
      <div className="sv-hero">
        <div className="sv-stats">
          <UsageStats models={data.models} previous={data.previousModels} by={by}
            turns={[{ label: tr('Sesiones'), value: fmtNum(k.sessions, 0) }, { label: tr('Turnos por sesión'), value: fmtNum(k.turnsPerSession, 1) }]} />
          <Stat label={tr('Fiabilidad')} value={fmtPct(k.reliability, 0)} clue={<Change data={reliability} good="up" points />}
            figure={k.reliability != null && <span className="sv-stat-ring" data-tone={toneOf(k.reliability)}><Ring parts={[{ key: 'rate', value: k.reliability }]} total={100} width={14} /></span>}
            tip={{ rows: [
              { label: tr('Completados'), value: fmtNum(k.completed, 0) }, { label: tr('Terminados'), value: fmtNum(k.finished, 0) }, { label: tr('Fallidos'), value: fmtNum(k.failed, 0) },
              ...(k.quota > 0 ? [{ label: tr('Cuota agotada'), value: fmtNum(k.quota, 0) }] : []),
            ] }} />
        </div>
        <ProviderSplit models={data.models} by={by} />
      </div>
      <div className="sv-main">
        <SeriesChart series={series} by={by} />
        <ActivityMap rows={data.daily} bounds={data.range} />
      </div>
      <div className="sv-grid" data-columns="3">
        <Panel id="sv-models" title={tr('Modelos')}><ModelRank models={data.models} by={by} active={filter.model} onModel={(model) => onChange({ model })} /></Panel>
        <Panel id="sv-projects" title={tr('Proyectos')}><RankList items={projectItems(data, by, filter.projectId, onChange)} empty={tr('Sin proyectos en este periodo.')} /></Panel>
        <Panel id="sv-tools" title={tr('Herramientas')}>
          <RankList empty={tr('Sin herramientas en este periodo.')} items={data.tools.map((t): RankItem => {
            const { label, icon: Icon } = TOOL[t.category] ?? TOOL.other;
            return { id: t.category, name: label(), icon: <Icon size={15} />, value: fmtNum(t.count, 0), size: t.count, tip: { title: label(), rows: [{ label: tr('Peso'), value: fmtPct((t.count * 100) / tools, 1) }] } };
          })} />
        </Panel>
      </div>
    </>
  );
}

/** Proyectos por la medida elegida; al pulsar uno se filtra por él. */
export function projectItems(data: StatsOverview, by: StatsMeasure, active: string | null, onChange: ScopeProps['onChange']): RankItem[] {
  return projectRanking(data, by).map((p) => ({
    id: p.projectId, name: p.project, icon: <Folder size={15} />, value: fmtMeasure(p.measure, by), size: p.measure,
    active: active === p.projectId, onSelect: () => onChange({ projectId: active === p.projectId ? null : p.projectId }),
    tip: {
      title: p.project,
      rows: [{ label: tr('Turnos'), value: fmtNum(p.turns, 0) }, { label: tr('Sesiones'), value: fmtNum(p.sessions, 0) }],
      more: usageRows(data.projectModels.filter((m) => m.projectId === p.projectId)),
    },
  }));
}
