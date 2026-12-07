/**
 * Ejecución Duo dentro de la conversación (1.0.13, simplificada en 1.0.14). Una tarjeta compacta tras
 * la solicitud del usuario: una barra de fases de una línea (sin porcentajes inventados), la fase en
 * curso, las decisiones que esperan al usuario y, al terminar, el estado del objetivo con lo pendiente y
 * la opción de continuar. Los detalles (requisitos, cambios, fases y uso) se despliegan bajo demanda.
 */
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, CircleAlert, CircleDashed, CircleDot, CirclePause, CirclePlay, CircleX, Flag, PenLine, RotateCcw, Square, X } from 'lucide-react';
import { DuoGlyph } from './DuoGlyph';
import { ProviderMark } from './DuoConfigPanel';
import { AgentGlyph } from '../ui/AgentGlyph';
import { tr, useTr } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { effortLabel, fmtDuration, fmtTokens } from '../../lib/format';
import { freshInput } from '../../lib/stats';
import { useDuo } from '../../state/duo';
import { useStore } from '../../state/store';
import {
  canContinue, hasReviewer, duoReviewStatus, duoVerification, goalCounts, goalLabel, goalOf, isDuoExperimentalEnabled, isRunning, isTerminal, levelLabel, modalityLabel, phaseLabel, severityLabel, stages, stateLabel, stateTone,
  testResultLabel,
  type DuoPhase, type DuoReview, type DuoView,
} from '../../lib/duo';

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

function jumpTo(messageId: string | null | undefined) {
  if (!messageId) return;
  const el = document.getElementById(`turn-${messageId}`) ?? document.querySelector<HTMLElement>(`[data-find-id="${CSS.escape(messageId)}"]`);
  el?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  if (el instanceof HTMLElement && el.tabIndex >= -1) el.focus({ preventScroll: true });
}

function jumpToContext(duoId: string, messageId: string) {
  const state = useDuo.getState();
  if (!state.showTransfers[duoId]) state.toggleTransfers(duoId);
  requestAnimationFrame(() => {
    const root = document.querySelector<HTMLElement>(`[data-transfer-id="${CSS.escape(messageId)}"]`);
    root?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
    requestAnimationFrame(() => {
      const content = document.getElementById(`duo-sent-${messageId}`);
      content?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      content?.focus({ preventScroll: true });
    });
  });
}

export const DuoCard = memo(function DuoCard({ view }: { view: DuoView }) {
  useTr();
  const { run, phases } = view;
  const act = useDuo((s) => s.act);
  const duoExperimental = useStore((s) => isDuoExperimentalEnabled(s.settings));
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState<'plan' | 'result' | null>(null);
  const [changes, setChanges] = useState<string | null>(null);
  const [follow, setFollow] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const detailsId = useId();
  const objectiveRef = useRef<HTMLDivElement>(null);
  const [objectiveVisible, setObjectiveVisible] = useState(true);
  const continueButton = useRef<HTMLButtonElement>(null);
  const changesButton = useRef<HTMLButtonElement>(null);
  const active = !isTerminal(run.state);
  const now = useNow(active);
  const elapsed = (run.finishedAt ?? now) - run.createdAt;
  const tone = stateTone(run.state);
  const track = stages(view);
  const current = phases.find((p) => p.id === run.currentPhase);
  const lastOf = (kind: DuoPhase['kind']) => [...phases].reverse().find((p) => p.kind === kind);
  const needsConfirm = (run.resume === 'build' || run.resume === 'fix')
    && ['interrupted', 'failed', 'cancelled'].includes(lastOf(run.resume)?.status ?? '');
  const pending = run.instructions.filter((i) => !i.deliveredTo);
  const run_ = async (action: Parameters<typeof act>[1]) => {
    if (busy) return;
    setBusy(true);
    try {
      if (await act(run.id, action)) { setChanges(null); setFollow(null); setConfirmed(false); }
    } finally {
      setBusy(false);
    }
  };
  const built = phases.some((p) => (p.kind === 'build' || p.kind === 'fix') && p.status === 'done');
  const canRereview = (duoExperimental || active) && hasReviewer(run) && (run.state === 'incomplete' || run.state === 'completedWithNotes' || run.state === 'awaitingIntervention' || run.state === 'paused') && built;
  const continuable = duoExperimental && built && canContinue(run.summary, run.state);
  const objective = run.plan?.objective || run.summary?.objective || run.request;
  const verification = duoReviewStatus(view);
  const goal = run.summary ? (goalOf(run.summary) === 'met' && duoVerification(view).tone !== 'ok' ? 'pending' : goalOf(run.summary)) : null;
  const execution = goal ? goalLabel(goal) : stateLabel(run.state);
  const decision = run.state === 'awaitingApproval' || run.state === 'awaitingIntervention' || run.state === 'paused' || continuable;
  useEffect(() => {
    const el = objectiveRef.current;
    if (!el || !decision || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setObjectiveVisible(entry.isIntersecting && entry.intersectionRatio >= 0.99), { threshold: [0, 0.99, 1] });
    observer.observe(el);
    return () => observer.disconnect();
  }, [decision, objective]);
  const context = decision && !objectiveVisible
    ? <DecisionContext objective={objective} status="" />
    : null;
  const cancelFollow = () => { setFollow(null); requestAnimationFrame(() => continueButton.current?.focus({ preventScroll: true })); };
  const cancelChanges = () => { setChanges(null); requestAnimationFrame(() => changesButton.current?.focus({ preventScroll: true })); };

  return (
    <motion.section className="duo-card" data-tone={tone} aria-label={tr('Ejecución Duo')}
      initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', bounce: 0, duration: 0.4 }}>
      <header className="duo-head">
        <DuoGlyph size={16} active={active} />
        <span className="duo-title">{tr('Modo Duo')} <span className="duo-modality">· {modalityLabel(run.modality)}</span></span>
        <span className="duo-execution duo-head-status" data-tone={tone} role="status">{execution}</span>
        <span className="duo-time" aria-label={tr('Tiempo transcurrido')}>{fmtDuration(Math.max(0, elapsed))}</span>
      </header>

      <div className="duo-objective" ref={objectiveRef}><DecisionContext objective={objective} status="" /></div>
      <ol className="duo-steps" aria-label={tr('Fases')}>
        {track.map((st) => (
          <li key={st.key} className="duo-step" data-status={st.status} data-agent={st.phase?.agent}
            aria-current={st.phase && st.phase.id === run.currentPhase ? 'step' : undefined}
            data-tip={st.phase ? `${st.phase.agent === 'claude' ? 'Claude Code' : 'Codex'} · ${st.phase.model}` : undefined}>
            <StepIcon status={st.status} />
            {st.phase && <ProviderMark agent={st.phase.agent} size={11} />}
            <span className="duo-step-label">{st.label}</span>
            <span className="sr-only">{st.status === 'done' ? tr('terminada') : st.status === 'active' ? tr('en curso') : st.status === 'failed' ? tr('detenida') : st.status === 'notRun' ? tr('no ejecutada') : tr('pendiente')}</span>
          </li>
        ))}
      </ol>
      {current && isRunning(run.state) && (
        <p className="duo-meta duo-now" data-agent={current.agent}>
          <AgentGlyph agent={current.agent} size={20} />
          <span role="status">{run.pauseRequested ? tr('Se pausará al terminar esta fase') : phaseAction(current)}</span>
          {run.modality === 'autonomous' && run.cycles > 0 && <span className="faint">· {tr('ciclo {n}', { n: run.cycles })}</span>}
          {current.messageId && <button type="button" className="duo-link" onClick={() => jumpTo(current.messageId)}>{tr('Ver en la conversación')}</button>}
        </p>
      )}
      {built && <p className="duo-detail" data-tone={verification.tone}>{verification.label}</p>}
      {run.detail && !built && !isRunning(run.state) && (
        <p className="duo-detail" data-tone={tone}>{tone === 'warn' || tone === 'error' || tone === 'wait' ? <CircleAlert size={13} aria-hidden /> : <Check size={13} aria-hidden />}{trBackend(run.detail)}</p>
      )}
      {pending.length > 0 && active && (
        <ul className="duo-instructions" aria-label={tr('Instrucciones pendientes')}>
          {pending.map((i) => <li key={i.id}><PenLine size={11} aria-hidden /> <span>{i.text}</span> <em>{tr('pendiente para la siguiente fase')}</em></li>)}
        </ul>
      )}

      {run.state === 'awaitingApproval' && run.plan && <PlanReview view={view} />}

      {follow === null && changes === null && context}
      <div className="duo-actions">
        {run.state === 'awaitingApproval' && (
          <>
            <button type="button" className="btn approval-primary" disabled={busy} onClick={() => void run_({ kind: 'approve' })}>
              <Check size={14} aria-hidden /> {tr('Aprobar y construir')}
            </button>
            <button ref={changesButton} type="button" className="btn" disabled={busy} aria-pressed={changes !== null} onClick={() => setChanges(changes === null ? '' : null)}>
              <PenLine size={13} aria-hidden /> {tr('Pedir cambios')}
            </button>
          </>
        )}
        {(run.state === 'awaitingIntervention' || run.state === 'paused') && run.resume && (run.resume !== 'review' || hasReviewer(run)) && (
          <button type="button" className="btn approval-primary" disabled={busy || (needsConfirm && !confirmed)}
            onClick={() => void run_({ kind: 'resume', confirmEffects: needsConfirm && confirmed })}>
            <CirclePlay size={14} aria-hidden /> {resumeLabel(run.resume)}
          </button>
        )}
        {continuable && follow === null && (
          <button ref={continueButton} type="button" className="btn approval-primary" disabled={busy}
            onClick={() => setFollow('')}>
            <CirclePlay size={14} aria-hidden /> {tr('Continuar y resolver lo pendiente')}
          </button>
        )}
        {details === 'result' && canRereview && run.resume !== 'review' && (
          <button type="button" className="btn" disabled={busy} onClick={() => void run_({ kind: 'rerunReview' })}>
            <RotateCcw size={13} aria-hidden /> {tr('Repetir la revisión')}
          </button>
        )}
        {isRunning(run.state) && !run.pauseRequested && (
          <button type="button" className="btn" disabled={busy} onClick={() => void run_({ kind: 'pause' })}
            data-tip={tr('La fase en curso termina y Duo se detiene antes de la siguiente')}>
            <CirclePause size={13} aria-hidden /> {tr('Pausar')}
          </button>
        )}
        {(run.state === 'awaitingIntervention' || run.state === 'paused' || run.state === 'awaitingApproval') && (
          <button type="button" className="btn duo-end-action" disabled={busy} onClick={() => void run_({ kind: 'finish' })}
            data-tip={tr('Termina con el resultado actual, sin más fases')}>
            <Flag size={13} aria-hidden /> {tr('Terminar aquí')}
          </button>
        )}
        {active && run.state !== 'cancelling' && (
          <button type="button" className="btn duo-stop" disabled={busy} onClick={() => void run_({ kind: 'cancel' })}>
            <Square size={11} fill="currentColor" strokeWidth={0} aria-hidden /> {tr('Detener Duo')}
          </button>
        )}
        {run.plan && run.state !== 'awaitingApproval' && <button type="button" className="duo-expand" aria-expanded={details === 'plan'} aria-controls={detailsId} onClick={() => setDetails(details === 'plan' ? null : 'plan')}>{tr('Revisar plan')}</button>}
        {(run.summary || phases.length > 0) && <button type="button" className="duo-expand" aria-expanded={details === 'result'} aria-controls={detailsId} onClick={() => setDetails(details === 'result' ? null : 'result')}>{tr('Ver resultado')}</button>}

      </div>

      <AnimatePresence initial={false}>
        {follow !== null && (
          <motion.form className="duo-changes" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
            onSubmit={(e) => { e.preventDefault(); void run_({ kind: 'continue', instruction: follow.trim() || undefined }); }}>
            <label className="duo-label" htmlFor={`${detailsId}-follow`}>{run.modality === 'quick' ? tr('Se continuará el trabajo pendiente. Puedes añadir una indicación (opcional).') : tr('Se corregirá lo pendiente y se revisará de nuevo. Puedes añadir una indicación (opcional).')}</label>
            <textarea id={`${detailsId}-follow`} className="duo-textarea selectable" value={follow} rows={2} autoFocus
              placeholder={tr('Por ejemplo: prioriza los requisitos parciales…')} onChange={(e) => setFollow(e.target.value)} />
            {context}
            <div className="duo-actions">
              <button type="submit" className="btn approval-primary" disabled={busy}>{tr('Continuar ahora')}</button>
              <button type="button" className="btn" onClick={cancelFollow}><X size={13} aria-hidden /> {tr('Cancelar edición')}</button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {needsConfirm && (run.state === 'awaitingIntervention' || run.state === 'paused') && (
        <label className="duo-confirm">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          {tr('He revisado los cambios de Git del intento anterior y quiero repetir la fase.')}
        </label>
      )}

      <AnimatePresence initial={false}>
        {changes !== null && (
          <motion.form className="duo-changes" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
            onSubmit={(e) => { e.preventDefault(); if (changes.trim()) void run_({ kind: 'requestChanges', feedback: changes }); }}>
            <label className="sr-only" htmlFor={`${detailsId}-changes`}>{tr('Cambios para el plan')}</label>
            <textarea id={`${detailsId}-changes`} className="duo-textarea selectable" value={changes} rows={3} autoFocus
              placeholder={tr('Qué debe cambiar en el plan…')} onChange={(e) => setChanges(e.target.value)} />
            {context}
            <div className="duo-actions">
              <button type="submit" className="btn approval-primary" disabled={busy || !changes.trim()}>{tr('Enviar cambios al plan')}</button>
              <button type="button" className="btn" onClick={cancelChanges}><X size={13} aria-hidden /> {tr('Cancelar edición')}</button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>



      <AnimatePresence initial={false}>
        {details && (
          <motion.div id={detailsId} className="duo-details" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.32 }}>
            {details === 'plan' && run.plan ? <PlanReview view={view} /> : <>
              {run.summary && <ResultSummary view={view} />}
              {run.detail && <p className="duo-note">{trBackend(run.detail)}</p>}
              <Details view={view} />
            </>}

          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
});

/** El resumen sigue compacto; solo ofrece lectura completa cuando hay recorte real. */
function DecisionContext({ objective, status }: { objective: string; status: string }) {
  const text = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [clipped, setClipped] = useState(false);
  const [full, setFull] = useState(false);
  useLayoutEffect(() => {
    const el = text.current;
    if (!el || full) return;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [objective, full]);
  useEffect(() => { setFull(false); }, [objective]);
  const collapse = () => {
    setFull(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  return <div className="duo-decision-context">
    <strong ref={text} id={id} className={full ? 'duo-full-objective selectable' : undefined}
      tabIndex={full ? 0 : undefined} onKeyDown={(event) => {
        if (full && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); collapse(); }
      }}>{objective}</strong>
    {clipped && <button ref={trigger} type="button" className="duo-link duo-objective-toggle"
      aria-expanded={full} aria-controls={id} onClick={() => {
        if (full) collapse();
        else { setFull(true); requestAnimationFrame(() => text.current?.focus({ preventScroll: true })); }
      }}>{full ? tr('Contraer objetivo') : tr('Leer objetivo completo')}</button>}
    {status && <span>{status}</span>}
  </div>;
}

function StepIcon({ status }: { status: string }) {
  switch (status) {
    case 'done': return <Check size={12} aria-hidden className="duo-step-ic" />;
    case 'active': return <CircleDot size={12} aria-hidden className="duo-step-ic" />;
    case 'failed': return <CircleX size={12} aria-hidden className="duo-step-ic" />;
    default: return <CircleDashed size={12} aria-hidden className="duo-step-ic" />;
  }
}

function phaseAction(phase: DuoPhase): string {
  const agent = phase.agent === 'claude' ? 'Claude Code' : 'Codex';
  switch (phase.kind) {
    case 'plan': return tr('{agent} preparando el plan', { agent });
    case 'build': return tr('{agent} implementando cambios', { agent });
    case 'fix': return tr('{agent} corrigiendo lo pendiente', { agent });
    case 'review': return tr('{agent} revisando el resultado', { agent });
  }
}

function resumeLabel(step: string): string {
  switch (step) {
    case 'plan': return tr('Repetir la planificación');
    case 'build': return tr('Continuar la construcción');
    case 'fix': return tr('Continuar la corrección');
    case 'review': return tr('Continuar la revisión');
    case 'approval': return tr('Revisar el plan');
    case 'finish': return tr('Cerrar con el resultado observado');
    default: return tr('Continuar');
  }
}

function PlanReview({ view }: { view: DuoView }) {
  const { run } = view;
  const plan = run.plan!;
  const tasks = plan.phases.reduce((n, p) => n + p.tasks.length, 0);
  const reasons = run.approval?.reasons ?? [];
  return (
    <div className="duo-plan">
      <p className="duo-meta">{tr('Plan v{v} · {phases} fases · {tasks} tareas', { v: run.planVersion, phases: plan.phases.length, tasks })}</p>
      {(run.planWarnings ?? []).map((w, i) => <p key={i} className="duo-detail" data-tone="warn"><CircleAlert size={13} aria-hidden />{trBackend(w)}</p>)}
      {reasons.includes('blockingDecisions') && (
        <div className="duo-block">
          <h4>{tr('Decisiones que necesitan tu respuesta')}</h4>
          <ul>{(plan.pendingDecisions ?? []).filter((d) => d.blocking).map((d, i) => <li key={i}>{d.question}{d.options?.length ? ` (${d.options.join(' / ')})` : ''}</li>)}</ul>
          <p className="duo-note">{tr('Responde con «Pedir cambios» o añádelo como instrucción antes de aprobar.')}</p>
        </div>
      )}
      <div className="duo-columns">
        <div className="duo-block">
          <h4>{tr('Fases')}</h4>
          <ol>{plan.phases.map((p) => <li key={p.id}>{p.title} <span className="faint">· {p.tasks.length === 1 ? tr('{n} tarea', { n: 1 }) : tr('{n} tareas', { n: p.tasks.length })}</span></li>)}</ol>
        </div>
        <div className="duo-block">
          <h4>{tr('Criterios de aceptación')}</h4>
          <ul>{plan.acceptanceCriteria.map((c) => <li key={c.id}><code>{c.id}</code> {c.text}</li>)}</ul>
        </div>
        {!!plan.relevantFiles?.length && (
          <div className="duo-block">
            <h4>{tr('Archivos relevantes')}</h4>
            <ul className="duo-files">{plan.relevantFiles.slice(0, 8).map((f) => <li key={f.path}><code>{f.path}</code></li>)}</ul>
            {plan.relevantFiles.length > 8 && <p className="duo-note">{tr('y {n} más', { n: plan.relevantFiles.length - 8 })}</p>}
          </div>
        )}
        {!!plan.risks?.length && (
          <div className="duo-block">
            <h4>{tr('Riesgos')}</h4>
            <ul>{plan.risks.map((r, i) => <li key={i}>{r.text}</li>)}</ul>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Resultado (1.0.14): primero el estado del objetivo según los requisitos (cumplido, parcial, bloqueado
 * o pendiente de verificar), después lo pendiente y una línea con el nivel de verificación. Una tarea
 * no aparece como satisfactoria solo porque los agentes terminaran de responder.
 */
function ResultSummary({ view }: { view: DuoView }) {
  const s = view.run.summary!;
  const goal = goalOf(s) === 'met' && duoVerification(view).tone !== 'ok' ? 'pending' : goalOf(s);
  const c = goalCounts(s);
  const unmetReqs = s.requirements.filter((r) => r.status !== 'met');
  const parts = [
    c.met ? tr('{n} cumplidos', { n: c.met }) : null,
    c.partial ? tr('{n} parciales', { n: c.partial }) : null,
    c.unmet ? tr('{n} sin cumplir', { n: c.unmet }) : null,
    c.unverified ? tr('{n} sin verificar', { n: c.unverified }) : null,
  ].filter(Boolean);
  return (
    <div className="duo-result">
      <p className="duo-goal" data-goal={goal} role="status">
        {goal === 'met' ? <Check size={14} aria-hidden /> : goal === 'blocked' ? <CircleX size={14} aria-hidden /> : <CircleAlert size={14} aria-hidden />}

        {parts.length > 0 && <span className="duo-goal-counts">{tr('Requisitos: {list}', { list: parts.join(' · ') })}</span>}
      </p>
      {(unmetReqs.length > 0 || s.pending.length > 0) && (
        <ul className="duo-pending">
          {unmetReqs.slice(0, 6).map((r) => (
            <li key={r.id} data-status={r.status}><code>{r.id}</code> <span className="duo-req-status">{requirementLabel(r.status)}</span>{r.evidence ? ` · ${r.evidence}` : ''}</li>
          ))}
          {s.pending.slice(0, 6).map((f) => <li key={f.id}><span className="duo-sev" data-sev={f.severity}>{severityLabel(f.severity as never)}</span> {f.description}{f.file ? <code> {f.file}{f.line ? `:${f.line}` : ''}</code> : null}</li>)}
        </ul>
      )}

    </div>
  );
}

function requirementLabel(status: string): string {
  switch (status) {
    case 'met': return tr('cumplido');
    case 'partial': return tr('parcial');
    case 'unmet': return tr('sin cumplir');
    default: return tr('sin verificar');
  }
}

function Details({ view }: { view: DuoView }) {
  const { run, phases } = view;
  const reviews = phases.filter((p) => p.kind === 'review' && p.status === 'done' && p.contract);
  const lastReview = reviews.at(-1)?.contract as DuoReview | undefined;
  const lastBuild = [...phases].reverse().find((p) => (p.kind === 'build' || p.kind === 'fix') && p.status === 'done');
  const s = run.summary;
  const tokens = s?.usage.reduce((n, u) => n + freshInput(u.inputTokens, u.cachedInputTokens) + (u.outputTokens ?? 0), 0) ?? 0;
  const measured = !!s?.usage.some((u) => u.inputTokens != null || u.outputTokens != null);
  return (
    <>
      {s && s.requirements.length > 0 && (
        <div className="duo-block">
          <h4>{tr('Requisitos')}</h4>
          <ul className="duo-reqs">{s.requirements.map((r) => (
            <li key={r.id} data-status={r.status}><code>{r.id}</code> <span className="duo-req-status">{requirementLabel(r.status)}</span>{r.evidence ? <span className="faint"> · {r.evidence}</span> : null}</li>
          ))}</ul>
        </div>
      )}
      <div className="duo-block">
        <h4>{tr('Fases')}</h4>
        <ul className="duo-phase-list">
          {phases.map((p) => (
            <li key={p.id} data-status={p.status}>
              <span className="duo-phase-name">{phaseLabel(p.kind, p.cycle)}{p.attempt > 0 ? ` · ${tr('reintento de formato')}` : ''}</span>
              <span className="faint">{p.agent === 'claude' ? 'Claude Code' : 'Codex'} · {p.model}{p.effort ? ` · ${effortLabel(p.effort).toLowerCase()}` : ''}</span>
              <span className="duo-phase-status">{phaseStatus(p.status)}{p.finishedAt ? ` · ${fmtDuration(p.finishedAt - p.startedAt)}` : ''}</span>
              <span className="duo-phase-links">
                {p.userMessageId && <button type="button" className="duo-link" onClick={() => jumpToContext(run.id, p.userMessageId!)}>{tr('Contexto transferido')}</button>}
                {p.messageId && <button type="button" className="duo-link" onClick={() => jumpTo(p.messageId)}>{tr('Respuesta')}</button>}
              </span>
              {!!p.problems?.length && <span className="duo-note">{tr('No cumplió el contrato: {list}', { list: p.problems.map((x) => x.message).join('; ') })}</span>}
              {p.evidence?.readOnlyViolation && <span className="duo-note" data-tone="warn">{tr('El proyecto cambió durante esta fase de solo lectura.')}</span>}
            </li>
          ))}
        </ul>
      </div>
      {lastBuild?.evidence && (
        <div className="duo-block">
          <h4>{tr('Evidencias de la última construcción')}</h4>
          {lastBuild.evidence.changes?.git === false && <p className="duo-note">{tr('No es un repositorio Git: Duovra no pudo observar los cambios.')}</p>}
          {!!lastBuild.evidence.preExistingChanges && <p className="duo-note">{tr('El árbol ya tenía {n} archivo(s) con cambios antes de empezar.', { n: lastBuild.evidence.preExistingChanges })}</p>}
          <ul className="duo-evidence">
            {(lastBuild.evidence.files ?? []).slice(0, 20).map((f) => <li key={f.path} data-level={f.level}><code>{f.path}</code> <span>{levelLabel(f.level)}</span></li>)}
            {(lastBuild.evidence.tests ?? []).map((t, i) => <li key={`t${i}`} data-level={t.level}><code>{t.command}</code> <span>{testResultLabel(t.declared)} · {levelLabel(t.level)}</span></li>)}
          </ul>
          {lastBuild.evidence.reportValid === false && <p className="duo-note">{tr('{agent} no entregó el informe estructurado: solo cuenta lo observado.', { agent: lastBuild.agent === 'claude' ? 'Claude Code' : 'Codex' })}</p>}
        </div>
      )}
      {lastReview?.findings && lastReview.findings.length > 0 && (
        <div className="duo-block">
          <h4>{tr('Hallazgos de la última revisión')}</h4>
          <ul>{lastReview.findings.map((f) => <li key={f.id}><span className="duo-sev" data-sev={f.severity}>{severityLabel(f.severity)}</span> {f.description}{f.file ? <code> {f.file}{f.line ? `:${f.line}` : ''}</code> : null}</li>)}</ul>
        </div>
      )}
      {run.instructions.length > 0 && (
        <div className="duo-block">
          <h4>{tr('Tus instrucciones')}</h4>
          <ul>{run.instructions.map((i) => {
            const to = phases.find((p) => p.id === i.deliveredTo);
            return <li key={i.id}>{i.text} <em className="faint">{to ? tr('entregada en {phase}', { phase: phaseLabel(to.kind, to.cycle) }) : tr('pendiente')}</em></li>;
          })}</ul>
        </div>
      )}
      <p className="duo-note">
        {run.config.approval === 'auto' ? tr('Continuación automática') : tr('Aprobación manual del plan')}
        {' · '}{tr('máximo {n} ciclos', { n: run.config.maxCycles })}
        {run.config.maxMinutes ? ` · ${tr('{n} min', { n: run.config.maxMinutes })}` : ''}
        {s ? ` · ${measured ? tr('{tokens} tokens informados', { tokens: fmtTokens(tokens) }) : tr('Uso no informado por los proveedores')}` : ''}
      </p>
    </>
  );
}

function phaseStatus(s: DuoPhase['status']): string {
  switch (s) {
    case 'starting': return tr('Iniciando');
    case 'running': return tr('En curso');
    case 'done': return tr('Terminada');
    case 'failed': return tr('Falló');
    case 'cancelled': return tr('Cancelada');
    case 'interrupted': return tr('Interrumpida');
  }
}
