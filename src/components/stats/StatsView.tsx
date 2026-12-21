/**
 * Estadísticas a pantalla completa (1.0.20, rediseño 1.0.21, ámbito Bots en 1.0.35).
 * Vista principal propia, a todo el ancho, con selector de ámbito: Chat | Bots | Todo.
 *
 * - Chat: intacto (coste real con caché, turnos completados, fiabilidad, eficiencia de caché,
 *   barras diarias, donut, comparativa por modelo, proyectos y herramientas).
 * - Bots: métricas aisladas de Bots (turnos/tareas, tiempo total y medio, mensajes y entregables,
 *   coste/tokens solo si existen, desglose por bot con su mascota, proveedor/modelo y actividad
 *   de Salas, Equipos, Delegaciones y Rutinas).
 * - Todo: resumen combinado de Chat + Bots sin alterar las consultas del Chat.
 *
 * Todos los números pasan por `statsFormat` (máx. 2 decimales).
 */
import { ArrowDown, ArrowUp, ChartNoAxesCombined, RefreshCw, RotateCcw } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { fmt, tr, useTr } from '../../i18n';
import { api, errorText } from '../../lib/ipc';
import { AGENT_NAME, fmtShortRelative } from '../../lib/format';
import { PROVIDER_IDS } from '../../lib/providers';
import { localOffset } from '../../lib/stats';
import { delta, fmtDelta, fmtNum, fmtPct, fmtUsd } from '../../lib/statsFormat';
import {
  DEFAULT_FILTER, botsAsOverview, cacheEfficiency, combineStatsOverviews, dailySeries, kpiCards,
  modelRows, projectRanking, providerSplit, teamRunsOf, valueOf,
  type BotsStatsOverview, type DayPoint, type KpiCard, type ModelSort, type StatsFilter,
  type StatsOverview, type StatsRange, type StatsScope, type ToolCategory,
} from '../../lib/statsOverview';
import { BUDDY_COLORS, type Avatar } from '../../lib/bots/buddy';
import type { AgentId } from '../../lib/types';
import { useStore } from '../../state/store';
import { Buddy } from '../bots/Buddy';
import { Segmented, Select } from '../ui/Controls';

const SCOPES: { value: StatsScope; label: () => string }[] = [
  { value: 'chat', label: () => tr('Chat') },
  { value: 'bots', label: () => tr('Bots') },
  { value: 'all', label: () => tr('Todo') },
];

const RANGES: { value: StatsRange; label: () => string }[] = [
  { value: 'today', label: () => tr('Hoy') },
  { value: '7d', label: () => tr('7 días') },
  { value: '30d', label: () => tr('30 días') },
  { value: 'all', label: () => tr('Todo') },
];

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

function fmtDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec} s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs > 0 ? `${mins} min ${secs} s` : `${mins} min`;
  const hours = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hours} h ${remMin} min` : `${hours} h`;
}

function fmtAvgSeconds(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${fmtNum(seconds, seconds < 10 ? 1 : 0)} s`;
  return fmtDuration(seconds * 1000);
}

export function StatsView() {
  useTr();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const projects = useStore((s) => s.projects);
  const activeRuns = useStore((s) => Object.keys(s.runs).length);
  const [scope, setScope] = useState<StatsScope>('chat');
  const [filter, setFilter] = useState<StatsFilter>(DEFAULT_FILTER);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; chat?: StatsOverview; bots?: BotsStatsOverview; error?: string }>();
  const key = JSON.stringify({ scope, filter }) + revision;

  useEffect(() => {
    let alive = true;
    const now = Date.now();
    const payload = {
      range: filter.range,
      provider: filter.provider,
      projectId: scope === 'bots' ? null : filter.projectId,
      now,
      offsetMs: localOffset(now),
    };
    const work = scope === 'chat'
      ? api.statsOverview(payload).then((chat) => ({ chat }))
      : scope === 'bots'
        ? api.botsStatsOverview(payload).then((bots) => ({ bots }))
        : Promise.all([api.statsOverview(payload), api.botsStatsOverview(payload)]).then(([chat, bots]) => ({ chat, bots }));
    void work.then(
      (res) => { if (alive) setState({ key, ...res }); },
      (error) => { if (alive) setState({ key, error: errorText(error) }); },
    );
    return () => { alive = false; };
  }, [key, activeRuns, filter, scope]);

  const dirty = filter.range !== DEFAULT_FILTER.range
    || filter.provider !== DEFAULT_FILTER.provider
    || (scope !== 'bots' && filter.projectId !== DEFAULT_FILTER.projectId);
  const loading = state?.key !== key;

  const providerOptions = scope === 'bots'
    ? [
        { value: 'all', label: tr('Todos los proveedores') },
        { value: 'claude', label: AGENT_NAME.claude },
        { value: 'codex', label: AGENT_NAME.codex },
      ]
    : [{ value: 'all', label: tr('Todos los proveedores') }, ...PROVIDER_IDS.map((id) => ({ value: id, label: AGENT_NAME[id] }))];

  return (
    <section className="sv" aria-labelledby="sv-title">
      <header className="sv-head">
        <div className="sv-title">
          <ChartNoAxesCombined size={20} strokeWidth={1.6} aria-hidden />
          <h1 id="sv-title" ref={heading} tabIndex={-1}>{tr('Estadísticas')}</h1>
          <Segmented
            id="sv-scope"
            className="sv-scope"
            label={tr('Ámbito de estadísticas')}
            value={scope}
            onChange={(next) => {
              setScope(next);
              if (next === 'bots' && filter.provider === 'google') {
                setFilter((f) => ({ ...f, provider: 'all' }));
              }
            }}
            options={SCOPES.map((s) => ({ value: s.value, label: s.label() }))}
          />
        </div>
        <div className="sv-filters" role="group" aria-label={tr('Filtros de estadísticas')}>
          <Segmented id="sv-range" label={tr('Periodo')} value={filter.range}
            onChange={(range) => setFilter((f) => ({ ...f, range }))}
            options={RANGES.map((r) => ({ value: r.value, label: r.label() }))} />
          {scope !== 'bots' && (
            <Select label={tr('Proyecto')} value={filter.projectId ?? ''} align="start"
              onChange={(v) => setFilter((f) => ({ ...f, projectId: v || null }))}
              options={[{ value: '', label: tr('Todos los proyectos') }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
          )}
          <Select label={tr('Proveedor')} value={filter.provider} align="start"
            onChange={(v) => setFilter((f) => ({ ...f, provider: v as StatsFilter['provider'] }))}
            options={providerOptions} />
          <button type="button" className="btn btn-ghost sv-reset" disabled={!dirty} onClick={() => setFilter(DEFAULT_FILTER)}>
            <RotateCcw size={14} aria-hidden /> {tr('Restablecer filtros')}
          </button>
          <button type="button" className="btn-icon" aria-label={tr('Actualizar estadísticas')} onClick={() => setRevision((n) => n + 1)}>
            <RefreshCw size={15} aria-hidden className={loading ? 'sv-spin' : undefined} />
          </button>
        </div>
      </header>

      <div className="sv-body" aria-busy={loading || undefined}>
        {state?.error && !loading ? (
          <p className="sv-note" role="alert">{state.error}</p>
        ) : scope === 'chat' ? (
          !state?.chat ? (
            <p className="sv-note" role="status">{tr('Cargando estadísticas…')}</p>
          ) : state.chat.kpis.turns === 0 ? (
            <div className="sv-empty" role="status">
              <strong>{tr('Sin actividad con estos filtros')}</strong>
              <p>{tr('Cambia el periodo, el proyecto o el proveedor para ver datos.')}</p>
            </div>
          ) : (
            <Dashboard data={state.chat} filter={filter} onProject={(projectId) => setFilter((f) => ({ ...f, projectId }))} />
          )
        ) : scope === 'bots' ? (
          !state?.bots ? (
            <p className="sv-note" role="status">{tr('Cargando estadísticas…')}</p>
          ) : state.bots.kpis.turns === 0 && state.bots.activity.roomMessages === 0 && teamRunsOf(state.bots.activity).total === 0 ? (
            <div className="sv-empty" role="status">
              <strong>{tr('Sin actividad de Bots en este periodo')}</strong>
              <p>{tr('Envía encargos a tus bots, usa una sala o amplía el periodo para ver métricas aquí.')}</p>
            </div>
          ) : (
            <BotsDashboard data={state.bots} filter={filter} />
          )
        ) : !state?.chat || !state?.bots ? (
          <p className="sv-note" role="status">{tr('Cargando estadísticas…')}</p>
        ) : state.chat.kpis.turns === 0 && state.bots.kpis.turns === 0 ? (
          <div className="sv-empty" role="status">
            <strong>{tr('Sin actividad con estos filtros')}</strong>
            <p>{tr('Cambia el periodo, el proyecto o el proveedor para ver datos.')}</p>
          </div>
        ) : (
          <CombinedDashboard
            chat={state.chat}
            bots={state.bots}
            filter={filter}
            onProject={(projectId) => setFilter((f) => ({ ...f, projectId }))}
          />
        )}
      </div>
    </section>
  );
}

function Dashboard({ data, filter, onProject }: { data: StatsOverview; filter: StatsFilter; onProject: (id: string) => void }) {
  const cards = useMemo(() => kpiCards(data), [data]);
  const days = useMemo(() => dailySeries(data, localOffset(Date.now())), [data]);
  const projects = useMemo(() => projectRanking(data), [data]);
  const split = useMemo(() => providerSplit(data), [data]);
  const total = useMemo(() => valueOf(data.models), [data]);
  const spark = useMemo(() => days.map((d) => PROVIDER_IDS.reduce((n, a) => n + d.values[a], 0)), [days]);
  const top = data.kpis.top;
  const compare = filter.range !== 'all';
  const [value, turns, reliability, cache] = cards;
  return (
    <>
      <div className="sv-kpis">
        <Kpi card={value} compare={compare} label={tr('Coste real con caché')} text={fmtUsd(value.value)}
          sub={tr('Sin caché: {value}', { value: fmtUsd(total.noCache) })}>
          <Sparkline values={spark} />
        </Kpi>
        <Kpi card={turns} compare={compare} label={tr('Turnos completados')} text={fmtNum(turns.value, 0)}
          sub={tr('{avg} turnos por sesión · {sessions} sesiones', { avg: fmtNum(data.kpis.turnsPerSession), sessions: fmtNum(data.kpis.sessions, 0) })} />
        <Kpi card={reliability} compare={compare} label={tr('Fiabilidad')} text={fmtPct(reliability.value)}
          sub={tr('{failed} fallidos de {finished}', { failed: fmtNum(data.kpis.failed, 0), finished: fmtNum(data.kpis.finished, 0) })}>
          <Meter value={reliability.value} tone={reliability.value == null ? undefined : reliability.value >= 90 ? 'ok' : reliability.value >= 70 ? 'warn' : 'bad'} />
        </Kpi>
        <Kpi card={cache} compare={compare} label={tr('Eficiencia de caché')} text={fmtPct(cache.value)}
          sub={tr('Ahorro: {value}', { value: fmtUsd(total.saved) })}>
          <Meter value={cache.value} />
        </Kpi>
      </div>
      <p className="sv-meta">
        {top && <>{tr('Principal: {agent} · {model}', { agent: AGENT_NAME[top.agent] ?? top.agent, model: top.model || '—' })}</>}
        {top && data.kpis.quota > 0 && ' · '}
        {data.kpis.quota > 0 && <>{tr('{n} con cuota agotada', { n: fmtNum(data.kpis.quota, 0) })}</>}
        <span className="sv-meta-note">{top || data.kpis.quota > 0 ? ' · ' : ''}{tr('Coste equivalente a tarifa API con caché: orientativo, no es un cargo.')}</span>
      </p>
      <div className="sv-grid sv-grid-main">
        <section className="sv-panel" aria-labelledby="sv-daily">
          <h2 id="sv-daily">{tr('Evolución diaria por proveedor')}</h2>
          <DailyChart days={days} />
        </section>
        <section className="sv-panel" aria-labelledby="sv-split">
          <h2 id="sv-split">{tr('Distribución por proveedor')}</h2>
          <Donut split={split} />
        </section>
      </div>
      <div className="sv-grid">
        <section className="sv-panel" aria-labelledby="sv-models">
          <h2 id="sv-models">{tr('Comparativa por modelo')}</h2>
          <ModelTable data={data} />
        </section>
        <div className="sv-stack">
          <section className="sv-panel" aria-labelledby="sv-projects">
            <h2 id="sv-projects">{tr('Consumo por proyecto')}</h2>
            <ProjectList projects={projects} active={filter.projectId} onProject={onProject} />
          </section>
          <section className="sv-panel" aria-labelledby="sv-tools">
            <h2 id="sv-tools">{tr('Herramientas más ejecutadas')}</h2>
            {data.tools.length === 0 ? <p className="sv-note">{tr('Sin herramientas registradas en este periodo.')}</p> : (
              <ul className="sv-tools">
                {data.tools.slice(0, 8).map((t) => (
                  <li key={t.category}>
                    <span className="sv-tools-name">{TOOL_LABEL[t.category]?.() ?? t.category}</span>
                    <span className="sv-bar" aria-hidden><span style={{ width: `${(t.count / data.tools[0].count) * 100}%` }} /></span>
                    <span className="sv-num">{fmtNum(t.count, 0)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

function BotsDashboard({ data, filter }: { data: BotsStatsOverview; filter: StatsFilter }) {
  const overview = useMemo(() => botsAsOverview(data), [data]);
  const days = useMemo(() => dailySeries(overview, localOffset(Date.now())), [overview]);
  const split = useMemo(() => providerSplit(overview), [overview]);
  const totalValue = useMemo(() => valueOf(data.models), [data.models]);
  const prevValue = useMemo(() => (data.previousModels ? valueOf(data.previousModels) : null), [data.previousModels]);
  const showCostCard = data.hasTokenMetrics && totalValue.priced > 0;
  const compare = filter.range !== 'all';
  const k = data.kpis;
  const prev = data.previousKpis;

  const turnsCard: KpiCard = {
    id: 'turns',
    value: k.turns,
    previous: prev?.turns ?? null,
    delta: prev ? delta(k.turns, prev.turns) : null,
  };
  const costCard: KpiCard = {
    id: 'value',
    value: totalValue.withCache,
    previous: prevValue?.withCache ?? null,
    delta: prevValue ? delta(totalValue.withCache, prevValue.withCache) : null,
  };

  return (
    <>
      <div className="sv-kpis" data-cols={showCostCard ? '4' : '3'}>
        <Kpi
          card={turnsCard}
          compare={compare}
          label={tr('Turnos de bots')}
          text={fmtNum(k.turns, 0)}
          sub={tr('{done} completados · {failed} fallidos · {stopped} detenidos', {
            done: fmtNum(k.completed, 0),
            failed: fmtNum(k.failed, 0),
            stopped: fmtNum(k.stopped, 0),
          })}
        />
        <div className="sv-kpi">
          <span className="sv-kpi-label">{tr('Tiempo de ejecución')}</span>
          <div className="sv-kpi-main">
            <strong className="sv-kpi-value">{fmtDuration(k.durationMs)}</strong>
          </div>
          <span className="sv-kpi-sub">
            {tr('Media: {avg} por turno · {tasks} tareas', { avg: fmtAvgSeconds(k.avgSeconds), tasks: fmtNum(k.tasks, 0) })}
          </span>
        </div>
        <div className="sv-kpi">
          <span className="sv-kpi-label">{tr('Mensajes y entregables')}</span>
          <div className="sv-kpi-main">
            <strong className="sv-kpi-value">{fmtNum(k.messages, 0)}</strong>
          </div>
          <span className="sv-kpi-sub">
            {tr('{artifacts} archivos generados · {bots} bots activos', {
              artifacts: fmtNum(k.artifacts, 0),
              bots: fmtNum(k.activeBots, 0),
            })}
          </span>
        </div>
        {showCostCard && (
          <Kpi
            card={costCard}
            compare={compare}
            label={tr('Coste estimado con caché')}
            text={fmtUsd(totalValue.withCache)}
            sub={tr('Ahorro por caché: {value}', { value: fmtUsd(totalValue.saved) })}
          />
        )}
      </div>

      <div className="sv-grid sv-grid-main">
        <section className="sv-panel" aria-labelledby="sv-bots-daily">
          <h2 id="sv-bots-daily">{tr('Evolución diaria de Bots')}</h2>
          <DailyChart days={days} />
        </section>
        <section className="sv-panel" aria-labelledby="sv-bots-split">
          <h2 id="sv-bots-split">{tr('Distribución por proveedor')}</h2>
          <Donut split={split} />
        </section>
      </div>

      <div className="sv-grid">
        <section className="sv-panel" aria-labelledby="sv-bots-ranking">
          <h2 id="sv-bots-ranking">{tr('Actividad por bot')}</h2>
          <BotBreakdownList bots={data.bots} />
        </section>
        <div className="sv-stack">
          <section className="sv-panel" aria-labelledby="sv-bots-models">
            <h2 id="sv-bots-models">{tr('Comparativa por modelo')}</h2>
            {data.models.length === 0
              ? <p className="sv-note">{tr('Sin turnos registrados en este periodo.')}</p>
              : <ModelTable data={overview} />}
          </section>
          <section className="sv-panel" aria-labelledby="sv-bots-activity">
            <h2 id="sv-bots-activity">{tr('Salas, equipos, delegaciones y rutinas')}</h2>
            <BotsActivityPanel activity={data.activity} />
          </section>
        </div>
      </div>
    </>
  );
}

function CombinedDashboard({
  chat,
  bots,
  filter,
  onProject,
}: {
  chat: StatsOverview;
  bots: BotsStatsOverview;
  filter: StatsFilter;
  onProject: (id: string) => void;
}) {
  const merged = useMemo(() => combineStatsOverviews(chat, bots), [chat, bots]);
  const cards = useMemo(() => kpiCards(merged), [merged]);
  const days = useMemo(() => dailySeries(merged, localOffset(Date.now())), [merged]);
  const projects = useMemo(() => projectRanking(chat), [chat]);
  const split = useMemo(() => providerSplit(merged), [merged]);
  const total = useMemo(() => valueOf(merged.models), [merged]);
  const spark = useMemo(() => days.map((d) => PROVIDER_IDS.reduce((n, a) => n + d.values[a], 0)), [days]);
  const compare = filter.range !== 'all';
  const [value, turns, reliability, cache] = cards;

  return (
    <>
      <div className="sv-kpis">
        <Kpi card={value} compare={compare} label={tr('Coste real con caché')} text={fmtUsd(value.value)}
          sub={tr('Sin caché: {value}', { value: fmtUsd(total.noCache) })}>
          <Sparkline values={spark} />
        </Kpi>
        <Kpi card={turns} compare={compare} label={tr('Turnos completados')} text={fmtNum(turns.value, 0)}
          sub={tr('Chat: {chat} · Bots: {bots}', { chat: fmtNum(chat.kpis.turns, 0), bots: fmtNum(bots.kpis.turns, 0) })} />
        <Kpi card={reliability} compare={compare} label={tr('Fiabilidad')} text={fmtPct(reliability.value)}
          sub={tr('{failed} fallidos de {finished}', { failed: fmtNum(merged.kpis.failed, 0), finished: fmtNum(merged.kpis.finished, 0) })}>
          <Meter value={reliability.value} tone={reliability.value == null ? undefined : reliability.value >= 90 ? 'ok' : reliability.value >= 70 ? 'warn' : 'bad'} />
        </Kpi>
        <Kpi card={cache} compare={compare} label={tr('Eficiencia de caché')} text={fmtPct(cache.value)}
          sub={tr('Ahorro: {value}', { value: fmtUsd(total.saved) })}>
          <Meter value={cache.value} />
        </Kpi>
      </div>

      <section className="sv-panel" aria-labelledby="sv-all-split">
        <h2 id="sv-all-split">{tr('Resumen Chat y Bots')}</h2>
        <div className="sv-split-compare">
          <div className="sv-split-box">
            <span>{tr('Chat')}</span>
            <strong>{tr('{n} turnos', { n: fmtNum(chat.kpis.turns, 0) })}</strong>
            <small>{tr('{sessions} sesiones · {value}', { sessions: fmtNum(chat.kpis.sessions, 0), value: fmtUsd(valueOf(chat.models).withCache) })}</small>
          </div>
          <div className="sv-split-box">
            <span>{tr('Bots')}</span>
            <strong>{tr('{n} turnos', { n: fmtNum(bots.kpis.turns, 0) })}</strong>
            <small>{tr('{bots} bots · {artifacts} archivos · {time}', {
              bots: fmtNum(bots.kpis.activeBots, 0),
              artifacts: fmtNum(bots.kpis.artifacts, 0),
              time: fmtDuration(bots.kpis.durationMs),
            })}</small>
          </div>
        </div>
      </section>

      <div className="sv-grid sv-grid-main">
        <section className="sv-panel" aria-labelledby="sv-daily">
          <h2 id="sv-daily">{tr('Evolución diaria por proveedor')}</h2>
          <DailyChart days={days} />
        </section>
        <section className="sv-panel" aria-labelledby="sv-split">
          <h2 id="sv-split">{tr('Distribución por proveedor')}</h2>
          <Donut split={split} />
        </section>
      </div>

      <div className="sv-grid">
        <section className="sv-panel" aria-labelledby="sv-models">
          <h2 id="sv-models">{tr('Comparativa por modelo')}</h2>
          <ModelTable data={merged} />
        </section>
        <div className="sv-stack">
          <section className="sv-panel" aria-labelledby="sv-projects">
            <h2 id="sv-projects">{tr('Consumo por proyecto')}</h2>
            <ProjectList projects={projects} active={filter.projectId} onProject={onProject} />
          </section>
          <section className="sv-panel" aria-labelledby="sv-bots-ranking">
            <h2 id="sv-bots-ranking">{tr('Actividad por bot')}</h2>
            <BotBreakdownList bots={bots.bots} />
          </section>
        </div>
      </div>
    </>
  );
}

function BotBreakdownList({ bots }: { bots: BotsStatsOverview['bots'] }) {
  if (!bots.length) return <p className="sv-note">{tr('Sin actividad de bots en este periodo.')}</p>;
  return (
    <ul className="sv-bot-list">
      {bots.slice(0, 12).map((b) => {
        const avatar: Avatar = b.avatar ?? { shape: 'circle', color: 'olive', detail: 'none' };
        const color = BUDDY_COLORS[avatar.color] ?? BUDDY_COLORS.olive;
        return (
          <li key={b.botId} className="sv-bot-row" style={{ '--bot': color } as CSSProperties}>
            <span className="sv-bot-avatar">
              <Buddy avatar={avatar} variant="avatar" size={34} mood="idle" still />
            </span>
            <span className="sv-bot-info">
              <strong>{b.name}</strong>
              <small>
                {tr('{time} · {artifacts} archivos', { time: fmtDuration(b.durationMs), artifacts: fmtNum(b.artifacts, 0) })}
                {b.lastUsedAt ? ` · ${fmtShortRelative(b.lastUsedAt)}` : ''}
              </small>
            </span>
            <span className="sv-bot-metrics">
              <strong>{tr('{n} turnos', { n: fmtNum(b.turns, 0) })}</strong>
              <small>{tr('Media {avg}', { avg: fmtAvgSeconds(b.avgSeconds) })}</small>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function BotsActivityPanel({ activity }: { activity: BotsStatsOverview['activity'] }) {
  const teamRuns = teamRunsOf(activity);
  return (
    <div className="sv-activity-grid">
      <div className="sv-activity-tile">
        <span>{tr('Salas')}</span>
        <strong>{fmtNum(activity.roomMessages, 0)}</strong>
        <small>{tr('{n} salas con mensajes', { n: fmtNum(activity.activeRooms, 0) })}</small>
      </div>
      <div className="sv-activity-tile">
        <span>{tr('Encargos de equipo')}</span>
        <strong>{fmtNum(teamRuns.total, 0)}</strong>
        <small>{tr('{done} completados · {stopped} detenidos', {
          done: fmtNum(teamRuns.completed, 0),
          stopped: fmtNum(teamRuns.stopped + teamRuns.failed, 0),
        })}</small>
      </div>
      <div className="sv-activity-tile">
        <span>{tr('Delegaciones')}</span>
        <strong>{fmtNum(activity.delegations.total, 0)}</strong>
        <small>{tr('{done} completadas · {failed} fallidas', {
          done: fmtNum(activity.delegations.completed, 0),
          failed: fmtNum(activity.delegations.failed, 0),
        })}</small>
      </div>
      <div className="sv-activity-tile">
        <span>{tr('Rutinas')}</span>
        <strong>{fmtNum(activity.routines.runs, 0)}</strong>
        <small>{tr('{n} rutinas activas', { n: fmtNum(activity.routines.enabled, 0) })}</small>
      </div>
    </div>
  );
}

function Kpi({ card, compare, label, text, sub, children }: {
  card: KpiCard; compare: boolean; label: string; text: string; sub?: string; children?: ReactNode;
}) {
  // Fiabilidad y eficiencia ya son porcentajes: su variación se expresa en puntos («+3 pts»), no en %.
  const points = card.id === 'reliability' || card.id === 'cache';
  const diff = card.value != null && card.previous != null ? card.value - card.previous : null;
  const deltaText = points
    ? (diff != null ? `${diff >= 0 ? '+' : '−'}${fmtNum(Math.abs(diff))} ${tr('pts')}` : '—')
    : fmtDelta(card.delta);
  const up = points ? diff ?? 0 : card.delta ?? 0;
  // Más coste es una mala noticia: la tendencia se colorea por su efecto, no por su signo.
  const good = card.id === 'value' ? up < 0 : up > 0;
  return (
    <div className="sv-kpi" data-kpi={card.id}>
      <span className="sv-kpi-label">{label}</span>
      <div className="sv-kpi-main">
        <strong className="sv-kpi-value">{text}</strong>
        {children}
      </div>
      {sub && <span className="sv-kpi-sub">{sub}</span>}
      {compare && (
        <span className="sv-kpi-delta" data-trend={up === 0 ? 'flat' : good ? 'good' : 'bad'}>
          {up > 0 ? <ArrowUp size={12} aria-hidden /> : up < 0 ? <ArrowDown size={12} aria-hidden /> : null}
          {deltaText} <span className="sv-kpi-vs">{tr('vs. periodo anterior')}</span>
        </span>
      )}
    </div>
  );
}

/** Mini serie del coste diario con caché; decorativa (el valor y la gráfica principal la describen). */
function Sparkline({ values }: { values: number[] }) {
  const id = useId();
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const max = Math.max(...values);
  const W = 96, H = 30;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 2 - (v / max) * (H - 4)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg className="sv-spark" viewBox={`0 0 ${W} ${H}`} aria-hidden focusable="false" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity=".28" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${W} ${H} L0 ${H} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Meter({ value, tone }: { value: number | null; tone?: 'ok' | 'warn' | 'bad' }) {
  if (value == null) return null;
  return <span className="sv-meter" data-tone={tone} aria-hidden><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></span>;
}

/** Máximo «redondo» del eje Y y sus divisiones (4 tramos). */
function niceScale(max: number): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 1, ticks: [0, 0.25, 0.5, 0.75, 1] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = step * 4;
  return { top, ticks: [0, 1, 2, 3, 4].map((i) => i * step) };
}

const dayLabel = (t: number) => fmt.date(t, { day: 'numeric', month: 'short' });

function DailyChart({ days }: { days: DayPoint[] }) {
  const [hidden, setHidden] = useState<ReadonlySet<AgentId>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const shown = PROVIDER_IDS.filter((a) => !hidden.has(a));
  const byValue = days.some((d) => PROVIDER_IDS.some((a) => d.values[a] > 0));
  // Sin valor tarifado (modelos sin tarifa), la serie se dibuja por turnos para no quedar vacía.
  const series = (d: DayPoint, a: AgentId) => (byValue ? d.values[a] : d.turns[a]);
  const totals = days.map((d) => shown.reduce((n, a) => n + series(d, a), 0));
  const { top, ticks } = niceScale(Math.max(0, ...totals));
  const axis = (v: number) => (byValue ? fmtUsd(v) : fmtNum(v, 0));
  const n = days.length;
  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const toggle = (a: AgentId) => setHidden((h) => {
    const next = new Set(h);
    if (next.has(a)) next.delete(a);
    else if (PROVIDER_IDS.length - next.size > 1) next.add(a);
    return next;
  });
  const onKey = (event: ReactKeyboardEvent) => {
    const at = hover ?? (event.key === 'ArrowLeft' || event.key === 'End' ? n : -1);
    const next = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 : null;
    if (next == null) return;
    event.preventDefault();
    setHover(Math.max(0, Math.min(n - 1, next)));
  };
  const day = hover != null ? days[hover] : null;
  const dayNoCache = day ? shown.reduce((x, a) => x + day.noCache[a], 0) : 0;
  const dayTotal = hover != null ? totals[hover] : 0;
  return (
    <figure className="sv-chart">
      <div className="sv-legend" role="group" aria-label={tr('Proveedores visibles')}>
        {PROVIDER_IDS.map((a) => (
          <button key={a} type="button" className="sv-legend-item" aria-pressed={!hidden.has(a)} onClick={() => toggle(a)}>
            <i data-agent={a} aria-hidden />{AGENT_NAME[a]}
          </button>
        ))}
        <span className="sv-legend-unit">{byValue ? tr('Coste real con caché (USD)') : tr('Turnos')}</span>
      </div>
      <div className="sv-plot">
        <div className="sv-yaxis" aria-hidden>
          {[...ticks].reverse().map((t) => <span key={t}>{axis(t)}</span>)}
        </div>
        <div className="sv-plot-area">
          <div className="sv-gridlines" aria-hidden>{ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }} />)}</div>
          <div className="sv-bars" role="img" tabIndex={0} data-dense={n > 31 || undefined} data-sparse={n <= 10 || undefined}
            aria-label={tr('Evolución diaria por proveedor. Usa las flechas para recorrer los días.')}
            style={{ gridTemplateColumns: `repeat(${Math.max(n, 1)}, minmax(0, 1fr))` }}
            onKeyDown={onKey} onBlur={() => setHover(null)} onPointerLeave={() => setHover(null)}>
            {days.map((d, i) => (
              <div key={d.day} className="sv-col" data-on={hover === i || undefined} onPointerEnter={() => setHover(i)}>
                <div className="sv-stackbar" style={{ height: `${(totals[i] / top) * 100}%` }}>
                  {shown.map((a) => {
                    const v = series(d, a);
                    // Proporción normalizada: con flex-grow < 1 en total, la barra no se llenaría.
                    return v > 0 ? <span key={a} data-agent={a} style={{ flexGrow: v / totals[i] }} /> : null;
                  })}
                </div>
              </div>
            ))}
          </div>
          {day && hover != null && (
            <div className="sv-tip" role="status" data-side={hover < n / 2 ? 'start' : 'end'}
              // Junto a la columna, sin taparla: a su derecha en la primera mitad y a su izquierda en la segunda.
              style={{ [hover < n / 2 ? 'left' : 'right']: `${((hover < n / 2 ? hover + 1 : n - hover) / n) * 100}%` }}>
              <strong>{fmt.date(day.day, { weekday: 'short', day: 'numeric', month: 'short' })}</strong>
              {shown.map((a) => (
                <span key={a} className="sv-tip-row"><i data-agent={a} aria-hidden />{AGENT_NAME[a]}<b>{byValue ? fmtUsd(day.values[a]) : fmtNum(day.turns[a], 0)}</b></span>
              ))}
              <span className="sv-tip-row sv-tip-total">{tr('Total')}<b>{axis(dayTotal)}</b></span>
              {byValue && dayNoCache > 0 && (
                <span className="sv-tip-foot">{tr('Ahorro por caché: {pct} · {turns} turnos', {
                  pct: fmtPct(((dayNoCache - dayTotal) / dayNoCache) * 100),
                  turns: fmtNum(shown.reduce((x, a) => x + day.turns[a], 0), 0),
                })}</span>
              )}
            </div>
          )}
        </div>
        <span aria-hidden />
        <div className="sv-xaxis" aria-hidden style={{ gridTemplateColumns: `repeat(${Math.max(n, 1)}, minmax(0, 1fr))` }} data-dense={n > 31 || undefined} data-sparse={n <= 10 || undefined}>
          {days.map((d, i) => <span key={d.day}>{i % labelEvery === 0 || i === n - 1 ? dayLabel(d.day) : ''}</span>)}
        </div>
      </div>
    </figure>
  );
}

const R = 44;
const C = 2 * Math.PI * R;

function Donut({ split }: { split: ReturnType<typeof providerSplit> }) {
  const total = split.reduce((n, p) => n + p.value, 0);
  const turns = split.reduce((n, p) => n + p.turns, 0);
  // Sin coste tarifado, el reparto se hace por turnos (mismo criterio que la gráfica diaria).
  const byValue = total > 0;
  const parts = split.map((p) => ({ ...p, pct: byValue ? p.share : turns > 0 ? (p.turns / turns) * 100 : 0 })).filter((p) => p.pct > 0);
  const gap = parts.length > 1 ? 2.2 : 0;
  let offset = 0;
  const noCache = split.reduce((n, p) => n + p.noCache, 0);
  return (
    <div className="sv-donut">
      <div className="sv-donut-ring">
        <svg viewBox="0 0 120 120" role="img" aria-label={tr('Distribución por proveedor')} focusable="false">
          <circle cx="60" cy="60" r={R} className="sv-donut-track" />
          {parts.map((p) => {
            const len = Math.max(0, (p.pct / 100) * C - gap);
            const el = (
              <circle key={p.agent} cx="60" cy="60" r={R} data-agent={p.agent} className="sv-donut-seg"
                strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset} transform="rotate(-90 60 60)">
                <title>{`${AGENT_NAME[p.agent]}: ${byValue ? fmtUsd(p.value) : tr('{n} turnos', { n: fmtNum(p.turns, 0) })} (${fmtPct(p.pct)})`}</title>
              </circle>
            );
            offset += (p.pct / 100) * C;
            return el;
          })}
        </svg>
        <div className="sv-donut-center">
          <strong>{byValue ? fmtUsd(total) : fmtNum(turns, 0)}</strong>
          <span>{byValue ? tr('con caché') : tr('turnos')}</span>
        </div>
      </div>
      <ul className="sv-donut-legend">
        {split.map((p) => {
          const pct = byValue ? p.share : turns > 0 ? (p.turns / turns) * 100 : 0;
          return (
            <li key={p.agent}>
              <i data-agent={p.agent} aria-hidden />
              <span className="sv-donut-name">{AGENT_NAME[p.agent]}</span>
              <span className="sv-num sv-strong">{byValue ? fmtUsd(p.value) : fmtNum(p.turns, 0)}</span>
              <span className="sv-num sv-faint">{fmtPct(pct)}</span>
            </li>
          );
        })}
      </ul>
      {byValue && noCache > 0 && (
        <p className="sv-donut-foot">{tr('La caché redujo el coste un {pct} respecto a {value} sin caché.', { pct: fmtPct(cacheEfficiency({ noCache, withCache: total, saved: Math.max(0, noCache - total), priced: 1 })), value: fmtUsd(noCache) })}</p>
      )}
    </div>
  );
}

const SORTS: { id: Exclude<ModelSort, 'duration'>; label: () => string }[] = [
  { id: 'turns', label: () => tr('Turnos') },
  { id: 'value', label: () => tr('Coste real') },
  { id: 'success', label: () => tr('Éxito') },
];

function ModelTable({ data }: { data: StatsOverview }) {
  const [sort, setSort] = useState<{ by: ModelSort; dir: 'asc' | 'desc' }>({ by: 'turns', dir: 'desc' });
  const rows = useMemo(() => modelRows(data, sort.by, sort.dir), [data, sort]);
  const toggle = (by: ModelSort) => setSort((s) => ({ by, dir: s.by === by && s.dir === 'desc' ? 'asc' : 'desc' }));
  const maxValue = Math.max(0, ...rows.map((r) => r.value ?? 0));
  const maxTurns = Math.max(1, ...rows.map((r) => r.turns));
  const header = (s: (typeof SORTS)[number]) => (
    <th key={s.id} scope="col" aria-sort={sort.by === s.id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => toggle(s.id)}>
        {s.label()}
        {sort.by === s.id && (sort.dir === 'asc' ? <ArrowUp size={11} aria-hidden /> : <ArrowDown size={11} aria-hidden />)}
      </button>
    </th>
  );
  return (
    <div className="sv-table-wrap">
      <table className="sv-table">
        <thead>
          <tr>
            <th scope="col">{tr('Modelo')}</th>
            {header(SORTS[0])}
            {header(SORTS[1])}
            <th scope="col" className="sv-share-col"><span className="sr-only">{tr('Proporción')}</span></th>
            {header(SORTS[2])}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const share = maxValue > 0 ? (r.value ?? 0) / maxValue : r.turns / maxTurns;
            const tone = r.successRate == null ? undefined : r.successRate >= 90 ? 'ok' : r.successRate >= 70 ? 'warn' : 'bad';
            return (
              <tr key={r.agent + r.model}>
                <th scope="row"><span className="sv-model-cell"><i className="sv-dot" data-agent={r.agent} aria-hidden /><span className="sv-model">{r.model || '—'}</span></span></th>
                <td>{fmtNum(r.turns, 0)}</td>
                <td>
                  {r.value == null ? <span className="faint">—</span> : (r.estimated ? '≈ ' : '') + fmtUsd(r.value)}
                </td>
                <td className="sv-share-col"><span className="sv-share" aria-hidden><span data-agent={r.agent} style={{ width: `${share * 100}%` }} /></span></td>
                <td><span className="sv-badge" data-tone={tone}>{fmtPct(r.successRate, 0)}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ProjectList({ projects, active, onProject }: { projects: ReturnType<typeof projectRanking>; active: string | null; onProject: (id: string) => void }) {
  if (!projects.length) return <p className="sv-note">{tr('Sin proyectos con actividad en este periodo.')}</p>;
  const maxValue = Math.max(0, ...projects.map((p) => p.value));
  const maxTurns = Math.max(1, ...projects.map((p) => p.turns));
  return (
    <ol className="sv-rank">
      {projects.slice(0, 8).map((p) => (
        <li key={p.projectId}>
          <button type="button" className="sv-rank-row" data-on={active === p.projectId || undefined}
            aria-label={tr('Filtrar por {project}', { project: p.project })} onClick={() => onProject(p.projectId)}>
            <span className="sv-rank-name">{p.project}</span>
            <span className="sv-num sv-faint">{tr('{n} turnos', { n: fmtNum(p.turns, 0) })}</span>
            <span className="sv-num sv-strong">{fmtUsd(p.value)}</span>
            <span className="sv-bar sv-rank-bar" aria-hidden><span style={{ width: `${(maxValue > 0 ? p.value / maxValue : p.turns / maxTurns) * 100}%` }} /></span>
          </button>
        </li>
      ))}
    </ol>
  );
}
