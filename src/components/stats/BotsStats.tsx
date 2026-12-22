/** Estadísticas de Bots: consumo, encargos de equipo, origen del trabajo y desglose por bot, sala y modelo. */
import { useMemo, type CSSProperties } from 'react';
import { tr } from '../../i18n';
import { BUDDY_COLORS, DEFAULT_LEADER_AVATAR, type Avatar } from '../../lib/bots/buddy';
import { fmtShortRelative } from '../../lib/format';
import { fmtAvg, fmtDuration, fmtNum, fmtPct } from '../../lib/statsFormat';
import {
  buildSeries, byProvider, compared, measureOf, rankGroups,
  type BotsStatsOverview, type StatsFilter, type StatsMeasure, type TeamRunStats, type WorkOrigin,
} from '../../lib/statsOverview';
import { Buddy } from '../bots/Buddy';
import { CoverageNote, Kpi, MeasureKpi, Meter, ModelTable, Panel, ProviderDonut, SeriesChart, WorkTable, toneOf } from './parts';

const ORIGIN_LABEL: Record<WorkOrigin, () => string> = {
  team: () => tr('Encargos del Líder'),
  room: () => tr('Directos en una sala'),
  chat: () => tr('Chat individual'),
  delegation: () => tr('Pasados entre bots'),
  routine: () => tr('Rutinas'),
};

/** Encargos completados sobre los que ya terminaron, 0–100. Los que siguen abiertos no cuentan. */
export function closeRate(runs: TeamRunStats | null): number | null {
  const closed = runs ? runs.completed + runs.stopped + runs.failed : 0;
  return runs && closed > 0 ? (runs.completed * 100) / closed : null;
}

const perRun = (n: number, runs: TeamRunStats) => fmtNum(runs.total > 0 ? n / runs.total : null, 1);

export function BotsStats({ data, filter, by }: { data: BotsStatsOverview; filter: StatsFilter; by: StatsMeasure }) {
  const series = useMemo(() => buildSeries(byProvider(data.daily) as Record<string, BotsStatsOverview['daily']>, filter.range, data.range), [data, filter.range]);
  const spark = useMemo(() => series.points.map((p) => measureOf(Object.values(p.rows).flat(), by) ?? 0), [series, by]);
  const compare = filter.range !== 'all';
  const { kpis: k, previousKpis: prev, teamRuns: runs } = data;
  const turnsSub = tr('Completados: {done} · Fallidos: {failed} · Detenidos: {stopped}', {
    done: fmtNum(k.completed, 0), failed: fmtNum(k.failed, 0), stopped: fmtNum(k.stopped, 0),
  });
  const rate = closeRate(runs);
  return (
    <>
      <div className="sv-kpis">
        <MeasureKpi primary models={data.models} previous={data.previousModels} by={by} compare={compare} spark={spark} turnsSub={turnsSub} />
        <MeasureKpi models={data.models} previous={data.previousModels} by={{ ...by, metric: by.metric === 'turns' ? 'cost' : 'turns' }} compare={compare} turnsSub={turnsSub} />
        <Kpi label={tr('Encargos completados')} text={runs.total ? tr('{done} de {total}', { done: fmtNum(runs.completed, 0), total: fmtNum(runs.total, 0) }) : '0'}
          sub={rate == null ? tr('Ninguno terminado en este periodo') : tr('Tasa de cierre: {pct}', { pct: fmtPct(rate, 0) })}
          data={compared(runs.completed, data.previousTeamRuns?.completed ?? null)} compare={compare}>
          <Meter value={rate} tone={toneOf(rate)} />
        </Kpi>
        <Kpi label={tr('Tiempo de ejecución')} text={fmtDuration(k.durationMs)} good="none"
          sub={tr('Media por turno: {avg}', { avg: fmtAvg(k.avgSeconds) })}
          data={compared(k.durationMs, prev?.durationMs ?? null)} compare={compare} />
      </div>
      <p className="sv-meta">
        <span>{tr('Bots activos: {bots} · Salas: {rooms}', { bots: fmtNum(k.activeBots, 0), rooms: fmtNum(k.activeRooms, 0) })}</span>
        {k.leaderTurns > 0 && <span>{tr('Turnos del Líder: {n}', { n: fmtNum(k.leaderTurns, 0) })}</span>}
        <span>{tr('Archivos entregados: {n}', { n: fmtNum(k.artifacts, 0) })}</span>
        {k.denied > 0 && <span>{tr('Acciones bloqueadas por permisos: {n}', { n: fmtNum(k.denied, 0) })}</span>}
        <CoverageNote models={data.models} by={by} />
      </p>

      <div className="sv-grid sv-grid-main">
        <Panel id="sv-bots-daily" title={tr('Evolución de Bots')}><SeriesChart series={series} by={by} label={tr('Evolución de Bots')} /></Panel>
        <Panel id="sv-bots-split" title={tr('Distribución por proveedor')}><ProviderDonut models={data.models} by={by} /></Panel>
      </div>

      <div className="sv-grid">
        <Panel id="sv-bots-teams" title={tr('Encargos de equipo')}><TeamRuns runs={runs} /></Panel>
        <Panel id="sv-bots-origins" title={tr('De dónde sale el trabajo')} note={tr('Tareas con turnos en el periodo')}><Origins data={data} /></Panel>
      </div>

      <Panel id="sv-bots-ranking" title={tr('Actividad por bot')}><BotTable data={data} by={by} /></Panel>
      <Panel id="sv-bots-rooms" title={tr('Actividad por sala')}><RoomTable data={data} by={by} /></Panel>
      <Panel id="sv-bots-models" title={tr('Modelos que sostienen el trabajo')}><ModelTable models={data.models} by={by} /></Panel>
    </>
  );
}

function TeamRuns({ runs }: { runs: TeamRunStats }) {
  if (!runs.total) return <p className="sv-note">{tr('Sin encargos de equipo en este periodo. Se crean al pedir algo en una sala en modo Equipo.')}</p>;
  const states = [
    { id: 'completed', n: runs.completed, label: tr('Completados') },
    { id: 'running', n: runs.running, label: tr('En marcha') },
    { id: 'paused', n: runs.paused, label: tr('En pausa') },
    { id: 'stopped', n: runs.stopped, label: tr('Detenidos') },
    { id: 'failed', n: runs.failed, label: tr('Fallidos') },
  ];
  return (
    <>
      <div className="sv-states" aria-hidden>{states.filter((s) => s.n > 0).map((s) => <span key={s.id} data-state={s.id} style={{ flexGrow: s.n }} />)}</div>
      <ul className="sv-states-legend">
        {states.map((s) => <li key={s.id}><i data-state={s.id} aria-hidden />{s.label}<b>{fmtNum(s.n, 0)}</b></li>)}
      </ul>
      <dl className="sv-facts">
        <div>
          <dt>{tr('Tasa de cierre')}</dt>
          <dd>{fmtPct(closeRate(runs), 0)}<small>{tr('de los encargos terminados')}</small></dd>
        </div>
        <div>
          <dt>{tr('Delegaciones del Líder')}</dt>
          <dd>{fmtNum(runs.dispatches, 0)}<small>{tr('{n} por encargo', { n: perRun(runs.dispatches, runs) })}</small></dd>
        </div>
        <div>
          <dt>{tr('Devoluciones')}</dt>
          <dd>{fmtNum(runs.returns, 0)}<small>{tr('{n} por encargo', { n: perRun(runs.returns, runs) })}</small></dd>
        </div>
      </dl>
    </>
  );
}

function Origins({ data }: { data: BotsStatsOverview }) {
  const mentions = data.mentions.rooms + data.mentions.chats;
  const max = Math.max(1, ...data.origins.map((o) => o.tasks));
  return (
    <>
      {data.origins.length === 0 ? <p className="sv-note">{tr('Sin tareas de bots en este periodo.')}</p> : (
        <ul className="sv-tools">
          {data.origins.map((o) => (
            <li key={o.origin}>
              <span className="sv-tools-name">{ORIGIN_LABEL[o.origin]?.() ?? o.origin}</span>
              <span className="sv-bar" aria-hidden><span style={{ width: `${(o.tasks / max) * 100}%` }} /></span>
              <span className="sv-num">{fmtNum(o.tasks, 0)}</span>
            </li>
          ))}
        </ul>
      )}
      <dl className="sv-facts">
        <div>
          <dt>{tr('Menciones directas')}</dt>
          <dd>{fmtNum(mentions, 0)}<small>{tr('En salas: {rooms} · En chats: {chats}', { rooms: fmtNum(data.mentions.rooms, 0), chats: fmtNum(data.mentions.chats, 0) })}</small></dd>
        </div>
        <div>
          <dt>{tr('Delegaciones entre bots')}</dt>
          <dd>{fmtNum(data.delegations.total, 0)}<small>{tr('Completadas: {done} · Fallidas: {failed}', { done: fmtNum(data.delegations.completed, 0), failed: fmtNum(data.delegations.failed, 0) })}</small></dd>
        </div>
      </dl>
    </>
  );
}

export function BotTable({ data, by }: { data: BotsStatsOverview; by: StatsMeasure }) {
  const rows = useMemo(() => rankGroups(data.bots, (b) => data.botModels.filter((m) => m.botId === b.botId), by), [data, by]);
  return (
    <WorkTable by={by} head={tr('Bot')} label={tr('Actividad por bot')} empty={tr('Sin actividad de bots en este periodo.')}
      rows={rows.map((b) => {
        const leader = b.botId === 'leader';
        const avatar: Avatar = leader ? DEFAULT_LEADER_AVATAR : b.avatar ?? { shape: 'circle', color: 'olive', detail: 'none' };
        return {
          ...b, id: b.botId, name: leader ? tr('Líder') : b.name || tr('Bot sin nombre'),
          sub: [leader ? tr('Coordina las salas') : b.tasks === 1 ? tr('1 tarea') : tr('{n} tareas', { n: fmtNum(b.tasks, 0) }), b.lastUsedAt && fmtShortRelative(b.lastUsedAt)].filter(Boolean).join(' · '),
          icon: (
            <span className="sv-bot-avatar" style={{ '--bot': BUDDY_COLORS[avatar.color] ?? BUDDY_COLORS.olive } as CSSProperties}>
              <Buddy avatar={avatar} variant="avatar" size={30} mood="idle" still />
            </span>
          ),
        };
      })} />
  );
}

function RoomTable({ data, by }: { data: BotsStatsOverview; by: StatsMeasure }) {
  const rows = useMemo(() => rankGroups(data.rooms, (r) => data.roomModels.filter((m) => m.roomId === r.roomId), by), [data, by]);
  const special: Record<string, string> = { direct: tr('Chats individuales'), draft: tr('Creación de equipos'), deleted: tr('Salas eliminadas') };
  return (
    <WorkTable by={by} head={tr('Sala')} label={tr('Actividad por sala')} empty={tr('Sin actividad en salas en este periodo.')}
      rows={rows.map((r) => ({
        ...r, id: r.roomId, name: special[r.roomId] ?? (r.name || tr('Sala sin nombre')),
        sub: [
          r.bots > 0 && (r.bots === 1 ? tr('1 bot') : tr('{n} bots', { n: fmtNum(r.bots, 0) })),
          r.teamRuns > 0 && (r.teamRuns === 1 ? tr('1 encargo') : tr('{n} encargos', { n: fmtNum(r.teamRuns, 0) })),
          r.roomId === 'deleted' && tr('Sus tokens se borraron con la sala'),
        ].filter(Boolean).join(' · '),
      }))} />
  );
}
