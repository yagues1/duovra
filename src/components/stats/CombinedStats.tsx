/** Combinado: total del periodo, reparto entre Chat y Bots, evolución, proveedores y modelos. */
import { useMemo } from 'react';
import { tr } from '../../i18n';
import { fmtDuration, fmtNum, fmtPct } from '../../lib/statsFormat';
import {
  buildSeries, compared, durationOf, fmtMeasure, measureOf, mergeModels, sourceSplit,
  type BotsStatsOverview, type ModelRow, type SourceSplit, type StatsFilter, type StatsMeasure, type StatsOverview, type TimedRow,
} from '../../lib/statsOverview';
import { BotTable } from './BotsStats';
import { ProjectList } from './ChatStats';
import { CoverageNote, Kpi, MeasureKpi, ModelTable, Panel, ProviderDonut, SeriesChart, SOURCE_NAME, measureLabel } from './parts';

export function CombinedStats({ chat, bots, filter, by, onProject }: {
  chat: StatsOverview; bots: BotsStatsOverview; filter: StatsFilter; by: StatsMeasure; onProject: (id: string) => void;
}) {
  const models = useMemo(() => mergeModels(chat.models, bots.models), [chat, bots]);
  const previous = useMemo(() => (chat.previousModels && bots.previousModels ? mergeModels(chat.previousModels, bots.previousModels) : null), [chat, bots]);
  // Un proyecto nunca tiene bots: con ese filtro solo se dibuja el Chat.
  const byProject = filter.projectId != null;
  const series = useMemo(() => buildSeries<string>({ chat: chat.daily, ...(byProject ? {} : { bots: bots.daily }) } as Record<string, TimedRow[]>, filter.range, chat.range), [chat, bots, byProject, filter.range]);
  const spark = useMemo(() => series.points.map((p) => measureOf(Object.values(p.rows).flat(), by) ?? 0), [series, by]);
  const compare = filter.range !== 'all';
  const turnsSub = tr('Sesiones de Chat: {sessions} · Encargos de equipo: {runs}', { sessions: fmtNum(chat.kpis.sessions, 0), runs: fmtNum(bots.teamRuns.total, 0) });
  const time = durationOf(models);
  const timed = models.reduce((n, m) => n + m.durationCount, 0);
  const card = (metric: StatsMeasure['metric']) => (
    <MeasureKpi key={metric} primary={by.metric === metric} models={models} previous={previous} by={{ metric, tokens: by.tokens }} compare={compare}
      spark={by.metric === metric ? spark : undefined} turnsSub={turnsSub} />
  );
  return (
    <>
      <div className="sv-kpis">
        {card('cost')}
        {card('tokens')}
        {card('turns')}
        <Kpi label={tr('Tiempo activo')} text={fmtDuration(time)} good="none" data={compared(time, previous && durationOf(previous))} compare={compare}
          sub={tr('Media por turno: {avg}', { avg: fmtDuration(timed ? time / timed : null) })} />
      </div>
      <p className="sv-meta">
        {byProject && <span>{tr('Los bots no pertenecen a ningún proyecto: con este filtro solo se cuenta el Chat.')}</span>}
        <CoverageNote models={models} by={by} />
      </p>

      <div className="sv-grid sv-grid-main">
        <Panel id="sv-all-daily" title={tr('Evolución de Chat y Bots')}><SeriesChart series={series} by={by} label={tr('Evolución de Chat y Bots')} /></Panel>
        <Panel id="sv-all-split" title={tr('Reparto entre Chat y Bots')}><SourceBars chat={chat.models} bots={bots.models} by={by} /></Panel>
      </div>

      <Panel id="sv-all-models" title={tr('Proveedores y modelos')}>
        <ModelTable models={models} by={by} />
      </Panel>

      <div className="sv-grid">
        <Panel id="sv-all-providers" title={tr('Distribución por proveedor')}><ProviderDonut models={models} by={by} /></Panel>
        <Panel id="sv-all-projects" title={tr('Consumo del Chat por proyecto')} note={measureLabel(by)}>
          <ProjectList data={chat} by={by} active={filter.projectId} onProject={onProject} />
        </Panel>
      </div>
      {!byProject && <Panel id="sv-all-bots" title={tr('Actividad por bot')}><BotTable data={bots} by={by} /></Panel>}
    </>
  );
}

/** Una barra por medida: qué parte pone el Chat y qué parte ponen los Bots. */
export function SourceBars({ chat, bots, by }: { chat: readonly ModelRow[]; bots: readonly ModelRow[]; by: StatsMeasure }) {
  const rows = sourceSplit(chat, bots, by.tokens);
  const text = (id: SourceSplit['id'], n: number | null) => (id === 'time' ? fmtDuration(n) : fmtMeasure(n, { metric: id, tokens: by.tokens }));
  const name = (id: SourceSplit['id']) => (id === 'time' ? tr('Tiempo activo') : measureLabel({ metric: id, tokens: by.tokens }));
  return (
    <ul className="sv-sources">
      {rows.map((r) => (
        <li key={r.id} data-on={r.id === by.metric || undefined}>
          <span className="sv-sources-head"><span>{name(r.id)}</span><strong>{r.chat == null && r.bots == null ? '—' : text(r.id, r.total)}</strong></span>
          <span className="sv-sources-bar" aria-hidden>
            {(r.chat ?? 0) > 0 && <span data-agent="chat" style={{ flexGrow: (r.chat ?? 0) / r.total }} />}
            {(r.bots ?? 0) > 0 && <span data-agent="bots" style={{ flexGrow: (r.bots ?? 0) / r.total }} />}
          </span>
          <span className="sv-sources-parts">
            {(['chat', 'bots'] as const).map((side) => (
              <span key={side}>
                <i data-agent={side} aria-hidden />{SOURCE_NAME[side]()} <b>{text(r.id, r[side])}</b>
                {r.chatShare != null && r[side] != null && <span className="sv-faint"> {fmtPct(side === 'chat' ? r.chatShare : 100 - r.chatShare, 0)}</span>}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}
