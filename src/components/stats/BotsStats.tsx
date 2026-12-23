/** Estadísticas de Bots: cifras clave, evolución, encargos de equipo y rankings de bots, salas y modelos. */
import { FileText, Users } from 'lucide-react';
import { useMemo, type CSSProperties } from 'react';
import { tr } from '../../i18n';
import { BUDDY_COLORS, DEFAULT_LEADER_AVATAR, type Avatar } from '../../lib/bots/buddy';
import { fmtShortRelative } from '../../lib/format';
import { fmtAvg, fmtDuration, fmtNum, fmtPct } from '../../lib/statsFormat';
import {
  buildSeries, byProvider, fmtMeasure, rankGroups,
  type BotStatRow, type BotsStatsOverview, type RoomStatRow, type StatsMeasure, type TeamRunStats, type TimedRow, type WorkOrigin,
} from '../../lib/statsOverview';
import { useBots } from '../../state/bots';
import { Buddy } from '../bots/Buddy';
import { ActivityMap } from './ActivityMap';
import type { ScopeProps } from './ChatStats';
import { ModelRank, Panel, ProviderSplit, RankList, Ring, TimeStat, UsageStats, usageRows, type RankItem } from './parts';
import { SeriesChart } from './SeriesChart';
import { Tipped, type TipData, type TipRow } from './Tip';

const ORIGIN_LABEL: Record<WorkOrigin, () => string> = {
  team: () => tr('Encargos del Líder'),
  room: () => tr('Directas en una sala'),
  chat: () => tr('Chat individual'),
  delegation: () => tr('Pasadas entre bots'),
  routine: () => tr('Rutinas'),
};
const FALLBACK: Avatar = { shape: 'circle', color: 'olive', detail: 'none' };

/** Encargos completados sobre los que ya terminaron, 0–100. Los que siguen abiertos no cuentan. */
export function closeRate(runs: TeamRunStats | null): number | null {
  const closed = runs ? runs.completed + runs.stopped + runs.failed : 0;
  return runs && closed > 0 ? (runs.completed * 100) / closed : null;
}

export function BotsStats({ data, filter, by, onChange }: ScopeProps & { data: BotsStatsOverview }) {
  const series = useMemo(() => buildSeries<string>(byProvider(data.daily) as Record<string, TimedRow[]>, filter.range, data.range), [data, filter.range]);
  const { kpis: k } = data;
  return (
    <>
      <div className="sv-hero">
        <div className="sv-stats">
          <UsageStats models={data.models} previous={data.previousModels} by={by} turns={[
            { label: tr('Completados'), value: fmtNum(k.completed, 0) }, { label: tr('Fallidos'), value: fmtNum(k.failed, 0) }, { label: tr('Detenidos'), value: fmtNum(k.stopped, 0) },
            { label: tr('Del Líder'), value: fmtNum(k.leaderTurns, 0) }, { label: tr('Acciones bloqueadas'), value: fmtNum(k.denied, 0) },
            { label: tr('Bots activos'), value: fmtNum(k.activeBots, 0) }, { label: tr('Salas activas'), value: fmtNum(k.activeRooms, 0) },
          ]} />
          <TimeStat models={data.models} previous={data.previousModels} />
        </div>
        <ProviderSplit models={data.models} by={by} />
      </div>
      <div className="sv-main">
        <SeriesChart series={series} by={by} />
        <ActivityMap rows={data.daily} bounds={data.range} />
      </div>
      <div className="sv-grid">
        <Panel id="sv-teams" title={tr('Encargos de equipo')}><TeamRuns data={data} /></Panel>
        <Panel id="sv-bots" title={tr('Bots')}><RankList items={botItems(data, by)} empty={tr('Sin bots en este periodo.')} /></Panel>
        <Panel id="sv-rooms" title={tr('Salas')}><Rooms data={data} by={by} /></Panel>
        <Panel id="sv-models" title={tr('Modelos')}><ModelRank models={data.models} by={by} active={filter.model} onModel={(model) => onChange({ model })} /></Panel>
      </div>
    </>
  );
}

/** Tasa de cierre en un anillo repartido por estado y, al lado, el trabajo en equipo en cifras. */
function TeamRuns({ data }: { data: BotsStatsOverview }) {
  const { teamRuns: runs, delegations, mentions } = data;
  const states = [
    { key: 'completed', value: runs.completed, label: tr('Completados') },
    { key: 'running', value: runs.running, label: tr('En marcha') },
    { key: 'paused', value: runs.paused, label: tr('En pausa') },
    { key: 'stopped', value: runs.stopped, label: tr('Detenidos') },
    { key: 'failed', value: runs.failed, label: tr('Fallidos') },
  ];
  const row = (label: string, n: number): TipRow => ({ label, value: fmtNum(n, 0) });
  // «Encargos», con mayúscula, ya se traduce como «Tasks» en la cola de ejecución.
  const requests = tr('encargos');
  const facts: { label: string; value: number; tip: TipData }[] = [
    { label: requests[0].toUpperCase() + requests.slice(1), value: runs.total, tip: { rows: states.map((s) => row(s.label, s.value)) } },
    { label: tr('Delegaciones'), value: runs.dispatches + delegations.total, tip: {
      rows: [row(tr('Del Líder'), runs.dispatches), row(tr('Entre bots'), delegations.total)],
      more: delegations.total ? [row(tr('Entre bots, completadas'), delegations.completed), row(tr('Entre bots, fallidas'), delegations.failed)] : undefined,
    } },
    { label: tr('Devoluciones'), value: runs.returns, tip: { notes: [tr('Veces que el Líder volvió a encargar trabajo al mismo bot.')] } },
    { label: tr('@menciones'), value: mentions.rooms + mentions.chats, tip: { rows: [row(tr('En salas'), mentions.rooms), row(tr('En chats'), mentions.chats)] } },
    { label: tr('Tareas'), value: data.origins.reduce((n, o) => n + o.tasks, 0), tip: { rows: data.origins.map((o) => row(ORIGIN_LABEL[o.origin]?.() ?? o.origin, o.tasks)) } },
    { label: tr('Archivos'), value: data.kpis.artifacts, tip: { notes: [tr('Archivos entregados por los bots, sin repetidos.')] } },
  ];
  return (
    <div className="sv-team">
      <Tipped className="sv-team-ring" aria-label={`${tr('Tasa de cierre')}: ${fmtPct(closeRate(runs), 0)}`} tip={{ title: tr('Tasa de cierre'), notes: [tr('Encargos completados sobre los terminados.')] }}>
        <Ring parts={states} total={runs.total} />
        <span className="sv-team-rate"><strong>{fmtPct(closeRate(runs), 0)}</strong>{tr('cierre')}</span>
      </Tipped>
      <div className="sv-facts">
        {facts.map((f) => <Tipped key={f.label} className="sv-fact" tip={f.tip} aria-label={`${f.label}: ${fmtNum(f.value, 0)}`}><strong>{fmtNum(f.value, 0)}</strong><span>{f.label}</span></Tipped>)}
      </div>
    </div>
  );
}

const Face = ({ avatar }: { avatar: Avatar }) => (
  <span className="sv-bot-avatar" style={{ '--bot': BUDDY_COLORS[avatar.color] ?? BUDDY_COLORS.olive } as CSSProperties}>
    <Buddy avatar={avatar} variant="avatar" size={24} mood="idle" still />
  </span>
);

const Files = ({ n }: { n: number }) => <span className="sv-files"><FileText size={12} aria-hidden />{fmtNum(n, 0)}</span>;

const workRows = (g: BotStatRow | RoomStatRow): TipRow[] => [
  { label: tr('Turnos'), value: fmtNum(g.turns, 0) },
  { label: tr('Éxito'), value: fmtPct(g.successRate, 0) },
  { label: tr('Tiempo'), value: fmtDuration(g.durationMs) },
  { label: tr('Media por turno'), value: fmtAvg(g.avgSeconds) },
  ...(g.failed > 0 ? [{ label: tr('Fallidos'), value: fmtNum(g.failed, 0) }] : []),
  ...(g.denied > 0 ? [{ label: tr('Acciones bloqueadas'), value: fmtNum(g.denied, 0) }] : []),
  { label: tr('Archivos'), value: fmtNum(g.artifacts, 0) },
];

export function botItems(data: BotsStatsOverview, by: StatsMeasure, tone?: string): RankItem[] {
  const rowsOf = (b: { botId: string }) => data.botModels.filter((m) => m.botId === b.botId);
  return rankGroups(data.bots, rowsOf, by).map((b) => {
    const leader = b.botId === 'leader';
    const name = leader ? tr('Líder') : b.name || tr('Bot sin nombre');
    const avatar = leader ? DEFAULT_LEADER_AVATAR : b.avatar ?? FALLBACK;
    return {
      id: b.botId, name, tone, color: tone ? undefined : BUDDY_COLORS[avatar.color], icon: <Face avatar={avatar} />, extra: b.artifacts > 0 && <Files n={b.artifacts} />,
      value: fmtMeasure(b.measure, by), size: b.measure,
      tip: {
        title: name,
        rows: [...(leader ? [] : [{ label: tr('Tareas'), value: fmtNum(b.tasks, 0) }]), ...workRows(b), ...(b.lastUsedAt ? [{ label: tr('Último uso'), value: fmtShortRelative(b.lastUsedAt) }] : [])],
        more: usageRows(rowsOf(b)),
      },
    };
  });
}

function Rooms({ data, by }: { data: BotsStatsOverview; by: StatsMeasure }) {
  const rooms = useBots((s) => s.rooms);
  const bots = useBots((s) => s.bots);
  const special: Record<string, string> = { direct: tr('Chats individuales'), draft: tr('Creación de equipos'), deleted: tr('Salas eliminadas') };
  const rowsOf = (r: { roomId: string }) => data.roomModels.filter((m) => m.roomId === r.roomId);
  return (
    <RankList empty={tr('Sin salas en este periodo.')} items={rankGroups(data.rooms, rowsOf, by).map((r): RankItem => {
      const name = special[r.roomId] ?? (r.name || tr('Sala sin nombre'));
      const faces = rooms.find((room) => room.id === r.roomId)?.memberIds.flatMap((id) => bots.find((s) => s.bot.id === id)?.bot.avatar ?? []).slice(0, 3) ?? [];
      return {
        id: r.roomId, name, icon: faces.length ? <span className="sv-faces">{faces.map((avatar, i) => <Face key={i} avatar={avatar} />)}</span> : <Users size={15} />, extra: r.artifacts > 0 && <Files n={r.artifacts} />,
        value: fmtMeasure(r.measure, by), size: r.measure,
        tip: {
          title: name,
          rows: [{ label: tr('Bots'), value: fmtNum(r.bots, 0) }, { label: tr('Encargos de equipo'), value: fmtNum(r.teamRuns, 0) }, ...workRows(r)],
          more: usageRows(rowsOf(r)),
          notes: r.roomId === 'deleted' ? [tr('Sus tokens se borraron con la sala.')] : undefined,
        },
      };
    })} />
  );
}
