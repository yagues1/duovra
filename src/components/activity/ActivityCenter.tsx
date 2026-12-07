import { CircleStop, ListChecks } from 'lucide-react';
import { useDuo } from '../../state/duo';
import { isTerminal, phaseLabel, stateLabel, type DuoView } from '../../lib/duo';
import { DuoGlyph } from '../duo/DuoGlyph';
import { fmtTokens } from '../../lib/format';
import { freshInput } from '../../lib/stats';
import { memo, useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { activityLabel, deriveActivity } from '../../lib/activity';
import { activityCountLabel, centerRows, centerSummary, isActive, subagentSummary, taskProgress, type CenterRow, type CenterStatus, type QueueOverview } from '../../lib/activityCenter';
import { AGENT_NAME, displayTitle } from '../../lib/format';
import type { RunInsights } from '../../lib/insights';
import { api } from '../../lib/ipc';
import { invoke, listen } from '../../lib/tauriTransport';
import { useActivityCenter } from '../../state/activityCenter';
import { useStore } from '../../state/store';
import { Popover } from '../ui/Popover';
import { Mascot } from '../mascot/Mascot';
import { tr, useTr } from '../../i18n';
import { ResponseOrder } from '../../lib/requestEpoch';

const statusLabel = (s: CenterStatus) => ({
  working: tr('Trabajando'), approval: tr('Esperando aprobación'), answer: tr('Esperando respuesta'), stopping: tr('Interrumpiendo'),
  queued: tr('En cola'), done: tr('Completado'), error: tr('Error'), cancelled: tr('Detenido'),
})[s];

/** Ejecuciones activas (y esperas) de todos los proyectos: alimenta el número del acceso lateral. */
export function useActiveCount(): number {
  // Duo Mode: una ejecución que espera al usuario entre fases también está activa (una por conversación).
  const duo = useDuo((s) => s.recent.filter((v) => !isTerminal(v.run.state)).map((v) => v.run.conversationId).join(' '));
  useEffect(() => { void useDuo.getState().loadRecent(); }, []);
  return useStore((s) => {
    const ids = new Set(Object.keys(s.runs));
    for (const [id, n] of Object.entries(s.pendingInteractions)) if (n > 0) ids.add(id);
    for (const id of duo ? duo.split(' ') : []) ids.add(id);
    return ids.size;
  });
}

/**
 * Acceso discreto en la barra lateral: un icono con el número de ejecuciones activas cuando las hay.
 * Abre el Activity Center como superficie flotante (no es un panel permanente).
 */
/** Punto de apertura a la derecha de un botón del Dock: los paneles no tapan la propia barra. */
export function besideDock(anchor: HTMLElement | null, align: 'top' | 'bottom' = 'top') {
  if (!anchor) return undefined;
  const r = anchor.getBoundingClientRect();
  return { x: r.right + 12, y: align === 'top' ? r.top : r.bottom };
}

/** La paleta conserva el acceso al centro global de actividad. */
export function ActivityCenterHost() {
  const tr = useTr();
  const open = useActivityCenter((s) => s.open);
  const setOpen = useActivityCenter((s) => s.setOpen);
  const anchor = open ? document.getElementById('conversation-nav-toggle') : null;
  const point = useMemo(() => besideDock(anchor), [anchor]);
  return <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} point={point} role="dialog" width={372}
    ariaLabel={tr('Activity Center')} className="activity-center">
    {open && <ActivityCenterBody close={() => setOpen(false)} />}
  </Popover>;
}

function ActivityCenterBody({ close }: { close: () => void }) {
  const tr = useTr();
  const { runs, pending } = useStore(useShallow((s) => ({ runs: s.runs, pending: s.pendingInteractions })));
  const recent = useActivityCenter((s) => s.recent);
  const clearRecent = useActivityCenter((s) => s.clearRecent);
  const [queues, setQueues] = useState<QueueOverview[]>([]);
  // Cola de todas las conversaciones: se lee al abrir y cuando cambia (sin sondeo).
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const order = new ResponseOrder();
    const read = () => {
      const ticket = order.next();
      void invoke<QueueOverview[]>('queue_overview').then((q) => { if (alive && order.accept(ticket)) setQueues(q); }, () => undefined);
    };
    read();
    const off = listen<{ type?: string }>('run-event', ({ payload }) => {
      if (payload?.type !== 'queueChanged' && payload?.type !== 'finished' && payload?.type !== 'started') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 250);
    });
    return () => { alive = false; window.clearTimeout(timer); void off.then((u) => u(), () => undefined); };
  }, []);
  const duoViews = useDuo((s) => s.recent);
  useEffect(() => { void useDuo.getState().loadRecent(); }, []);
  const duos = useMemo(() => duoViews.filter((v) => !isTerminal(v.run.state)).map((v) => ({ conversationId: v.run.conversationId, state: v.run.state })), [duoViews]);
  const rows = useMemo(() => centerRows(runs, pending, queues, recent, duos), [runs, pending, queues, recent, duos]);
  const insights = useRunInsights(rows.map((r) => r.run?.messageId).filter((id): id is string => !!id));
  const active = rows.filter((r) => isActive(r.status));
  const queued = rows.filter((r) => r.status === 'queued');
  const summary = centerSummary(rows);
  const finished = rows.filter((r) => !isActive(r.status) && r.status !== 'queued');
  return (
    <div className="ac-body" data-popover-focus tabIndex={-1}>
      <header className="ac-head">
        <strong>{tr('Actividad')}</strong>
        <span role="status">{[
          summary.running ? activityCountLabel('running', summary.running) : '',
          summary.attention ? activityCountLabel('attention', summary.attention) : '',
          summary.queued ? activityCountLabel('queued', summary.queued) : '',
        ].filter(Boolean).join(' · ') || tr('Sin ejecuciones activas')}</span>
      </header>
      {!rows.length && <p className="ac-empty">{tr('Cuando un agente trabaje en cualquier proyecto, lo verás aquí.')}</p>}
      {active.length > 0 && <ul className="ac-list">{active.map((r) => <Row key={r.conversationId} row={r} insights={r.run ? insights[r.run.messageId] : undefined} close={close} />)}</ul>}
      {queued.length > 0 && <section className="ac-queued" aria-label={tr('Conversaciones en cola')}>
        <div className="ac-sub"><span>{tr('Conversaciones en cola')}</span></div>
        <ul className="ac-list">{queued.map((r) => <Row key={r.conversationId} row={r} close={close} />)}</ul>
      </section>}
      {finished.length > 0 && (
        <section className="ac-recent" aria-label={tr('Terminadas en esta sesión')}>
          <div className="ac-sub">
            <span>{tr('Terminadas en esta sesión')}</span>
            <button type="button" className="notice-link" onClick={clearRecent}>{tr('Limpiar')}</button>
          </div>
          <ul className="ac-list">{finished.map((r) => <Row key={r.conversationId} row={r} close={close} />)}</ul>
        </section>
      )}
    </div>
  );
}

/** Insights de las ejecuciones visibles: lectura inicial y relectura agrupada al cambiar (100 ms). */
function useRunInsights(ids: string[]) {
  const key = ids.join(',');
  const [data, setData] = useState<Record<string, RunInsights | null>>({});
  useEffect(() => {
    if (!ids.length) return;
    let alive = true;
    const dirty = new Set<string>();
    let timer: number | undefined;
    const orders = new Map<string, ResponseOrder>();
    const read = (list: string[]) => {
      for (const id of list) {
        const order = orders.get(id) ?? orders.set(id, new ResponseOrder()).get(id)!;
        const ticket = order.next();
        void api.runInsights(id).then((v) => { if (alive && order.accept(ticket)) setData((d) => ({ ...d, [id]: v })); }, () => undefined);
      }
    };
    read(ids);
    const off = listen<string>('agent-insights', ({ payload }) => {
      if (!ids.includes(payload)) return;
      dirty.add(payload);
      if (timer !== undefined) return;
      timer = window.setTimeout(() => { timer = undefined; const list = [...dirty]; dirty.clear(); read(list); }, 100);
    });
    return () => { alive = false; window.clearTimeout(timer); void off.then((u) => u(), () => undefined); };
  }, [key]);
  return data;
}

const Row = memo(function Row({ row, insights, close }: { row: CenterRow; insights?: RunInsights | null; close: () => void }) {
  const tr = useTr();
  const conv = useStore((s) => s.conversations.find((c) => c.id === row.conversationId));
  const project = useStore((s) => s.projects.find((p) => p.id === conv?.projectId));
  const worktree = useStore((s) => (conv?.worktreeId ? s.worktrees.find((w) => w.id === conv.worktreeId) : undefined));
  const cancel = useStore((s) => s.cancel);
  const duo = useDuo((s) => s.recent.find((v) => v.run.conversationId === row.conversationId && (!isTerminal(v.run.state) || row.status === 'done' || row.status === 'error' || row.status === 'cancelled')));
  const duoActive = !!duo && !isTerminal(duo.run.state);
  const live = !!row.run;
  const progress = live ? taskProgress(insights?.details.plans) : null;
  const workers = subagentSummary(insights, live);
  const now = row.run ? activityLabel(row.run, deriveActivity(row.run, undefined, Date.now())).label : null;
  const agent = row.agent ?? conv?.lastAgent ?? null;
  const open = () => {
    close();
    void useStore.getState().selectConversation(row.conversationId);
  };
  if (!conv) return null;
  const where = [project?.name, worktree?.label].filter(Boolean).join(' · ');
  return (
    <li className="ac-row" data-status={row.status}>
      <button type="button" className="ac-main" onClick={open} aria-label={tr('Ir a «{title}»', { title: displayTitle(conv.title) })}>
        <span className="ac-ic" aria-hidden>{agent ? <Mascot agent={agent} state={row.status === 'error' ? 'error' : 'idle'} size={20} animated={false} /> : <ListChecks size={14} />}</span>
        <span className="ac-text">
          <span className="ac-line">
            <strong>{displayTitle(conv.title)}</strong>
            <span className="ac-status" data-status={row.status}><i aria-hidden />{row.run?.persistencePending ? tr('Guardando resultado…') : statusLabel(row.status)}{row.status === 'queued' && row.queuePaused ? ` · ${tr('en pausa')}` : ''}</span>
          </span>
          <span className="ac-meta">{[where, agent && AGENT_NAME[agent], row.model].filter(Boolean).join(' · ')}</span>
          {duo && <DuoLine view={duo} />}
          {live && <span className="ac-now">{progress?.running ?? now}</span>}
          {live && (progress
            ? <span className="ac-progress" role="progressbar" aria-label={tr('Tareas completadas')} aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}
                aria-valuetext={tr('{done} de {total} tareas completadas', { done: progress.done, total: progress.total })}>
                <span className="ac-track"><span style={{ width: `${(progress.done / progress.total) * 100}%` }} /></span>
                <small>{progress.done}/{progress.total}</small>
              </span>
            : <span className="ac-progress" data-indeterminate aria-hidden><span className="ac-track"><span /></span></span>)}
          {(workers.total > 0 || row.queued > 0) && (
            <span className="ac-meta">
              {[workers.running ? activityCountLabel('runningWorkers', workers.running) : workers.total ? activityCountLabel('workers', workers.total) : '',
                row.queued ? activityCountLabel('messages', row.queued) : '',
              ].filter(Boolean).join(' · ')}
            </span>
          )}
        </span>
      </button>
      {((row.run && !row.run.stopping && !row.run.persistencePending) || (duoActive && duo.run.state !== 'cancelling')) && (
        <button type="button" className="btn-icon ac-stop" aria-label={duoActive ? tr('Detener la ejecución Duo de «{title}»', { title: displayTitle(conv.title) }) : tr('Detener la ejecución de «{title}»', { title: displayTitle(conv.title) })}
          data-tip={tr('Detener')} onClick={() => void (duoActive ? useDuo.getState().act(duo.run.id, { kind: 'cancel' }) : cancel(row.conversationId))}>
          <CircleStop size={15} aria-hidden />
        </button>
      )}
    </li>
  );
});

/** Resumen de una ejecución Duo en su fila: estado, fase actual, ciclo y uso informado. */
function DuoLine({ view }: { view: DuoView }) {
  const tr = useTr();
  const { run, phases } = view;
  const current = phases.find((p) => p.id === run.currentPhase) ?? phases.at(-1);
  const tokens = run.summary?.usage.reduce((n, u) => n + freshInput(u.inputTokens, u.cachedInputTokens) + (u.outputTokens ?? 0), 0) ?? 0;
  const parts = [
    `${tr('Modo Duo')} · ${stateLabel(run.state)}`,
    current && !isTerminal(run.state) ? phaseLabel(current.kind, current.cycle) : '',
    run.cycles > 0 ? tr('ciclo {n}', { n: run.cycles }) : '',
    tokens > 0 ? tr('{tokens} tokens informados', { tokens: fmtTokens(tokens) }) : '',
  ].filter(Boolean);
  return <span className="ac-duo"><DuoGlyph size={11} active={!isTerminal(run.state)} /> {parts.join(' · ')}</span>;
}
