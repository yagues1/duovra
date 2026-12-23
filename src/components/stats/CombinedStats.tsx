/** Todo: total del periodo, reparto entre Chat y Bots, evolución, modelos y lo más activo de ambos. */
import { MessageSquare } from 'lucide-react';
import { useMemo } from 'react';
import { tr } from '../../i18n';
import { fmtNum } from '../../lib/statsFormat';
import { buildSeries, mergeModels, sourceSplit, turnsOf, type BotsStatsOverview, type StatsOverview, type TimedRow } from '../../lib/statsOverview';
import { BotsIcon } from '../ui/BotsIcon';
import { ActivityMap } from './ActivityMap';
import { botItems } from './BotsStats';
import { projectItems, type ScopeProps } from './ChatStats';
import { ModelRank, Panel, ProviderSplit, RankList, Split, TimeStat, UsageStats } from './parts';
import { SeriesChart } from './SeriesChart';

export function CombinedStats({ chat, bots, filter, by, onChange }: ScopeProps & { chat: StatsOverview; bots: BotsStatsOverview }) {
  const models = useMemo(() => mergeModels(chat.models, bots.models), [chat, bots]);
  const previous = useMemo(() => (chat.previousModels && bots.previousModels ? mergeModels(chat.previousModels, bots.previousModels) : null), [chat, bots]);
  // Un proyecto nunca tiene bots: con ese filtro solo se dibuja el Chat (la cabecera lo indica).
  const byProject = filter.projectId != null;
  const series = useMemo(() => buildSeries<string>({ chat: chat.daily, ...(byProject ? {} : { bots: bots.daily }) } as Record<string, TimedRow[]>, filter.range, chat.range), [chat, bots, byProject, filter.range]);
  const split = sourceSplit(chat.models, bots.models, by.tokens).find((s) => s.id === by.metric)!;
  const daily = useMemo(() => [...chat.daily, ...bots.daily], [chat, bots]);
  const top = [...projectItems(chat, by, filter.projectId, onChange).map((p) => ({ ...p, tone: 'chat' })), ...botItems(bots, by, 'bots')]
    .sort((a, b) => (b.size ?? -1) - (a.size ?? -1));
  return (
    <>
      <div className="sv-hero">
        <div className="sv-stats">
          <UsageStats models={models} previous={previous} by={by} turns={[
            { label: tr('Chat'), value: fmtNum(turnsOf(chat.models), 0) }, { label: tr('Bots'), value: fmtNum(turnsOf(bots.models), 0) },
            { label: tr('Sesiones'), value: fmtNum(chat.kpis.sessions, 0) }, { label: tr('Encargos de equipo'), value: fmtNum(bots.teamRuns.total, 0) },
          ]} />
          <TimeStat models={models} previous={previous} />
        </div>
        {!byProject && <Split by={by} label={tr('Reparto entre Chat y Bots')} parts={[
          { key: 'chat', icon: <MessageSquare size={15} />, value: split.chat, rows: chat.models },
          { key: 'bots', icon: <BotsIcon size={16} />, value: split.bots, rows: bots.models },
        ]} />}
      </div>
      <div className="sv-main">
        <SeriesChart series={series} by={by} />
        <ActivityMap rows={daily} bounds={chat.range} />
      </div>
      <div className="sv-grid">
        <Panel id="sv-models" title={tr('Proveedores y modelos')}>
          <ProviderSplit models={models} by={by} />
          <ModelRank models={models} by={by} active={filter.model} onModel={(model) => onChange({ model })} />
        </Panel>
        {!byProject && <Panel id="sv-top" title={tr('Lo más activo')}><RankList items={top} empty={tr('Sin actividad')} /></Panel>}
      </div>
    </>
  );
}
