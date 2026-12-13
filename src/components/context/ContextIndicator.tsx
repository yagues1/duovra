import { memo, useEffect, useId, useRef, useState } from 'react';
import { ArrowRightLeft, Shrink, TriangleAlert } from 'lucide-react';
import type { AgentId, Conversation } from '../../lib/types';
import { Popover } from '../ui/Popover';
import { confirmDialog } from '../ui/Dialog';
import { useStore } from '../../state/store';
import { useContextStore } from '../../state/context';
import { contextNearlyFull, liveContext, ringArc } from '../../lib/context';
import { AGENT_NAME, fmtTokens } from '../../lib/format';
import { PROVIDERS } from '../../lib/providers';
import { executeHandoff, handoffTargets } from '../../lib/handoff';
import { Mascot } from '../mascot/Mascot';
import { tr, useTr } from '../../i18n';

const R = 7;
const BIG = 22;

/**
 * Indicador de contexto del compositor (1.0.11). Solo lo útil: agente, ocupación de la ventana nativa
 * cuando el proveedor la comunica y la acción de compactar. Sin datos del proveedor, estado neutral.
 * Todo lo demás (transferencia, memoria, presupuesto) lo gestiona el motor de forma automática.
 */
/** `openSignal`: cada cambio abre la tarjeta (comandos `/context` y `/compact`, fase 5). La acción de
 * compactar recibe el foco y conserva su confirmación. */
export const ContextIndicator = memo(function ContextIndicator({ conv, agent, busy, openSignal = 0 }: { conv: Conversation; agent: AgentId; busy: boolean; openSignal?: number }) {
  useTr();
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const status = useContextStore((s) => s.status[`${conv.id}:${agent}`]);
  const version = useContextStore((s) => s.version[conv.id] ?? 0);
  const compaction = useContextStore((s) => s.compaction[conv.id]);
  const refresh = useContextStore((s) => s.refreshStatus);
  const compacting = isCompacting(compaction?.state);
  const live = useLiveContext(conv.id, agent, status?.native);
  useEffect(() => { if (openSignal) setOpen(true); }, [openSignal]);

  useEffect(() => {
    if (busy) return;
    void refresh(conv.id, agent);
  }, [conv.id, agent, version, busy, refresh]);

  // 1.0.14: durante el turno, la ocupación que comunica el proveedor en cada petición.
  const percent = live?.percent ?? status?.native.percent ?? null;
  const estimate = live ? live.estimate : status?.native.estimate ?? null;
  const arc = ringArc(percent, R);
  const label = compacting
    ? tr('Compactando el contexto…')
    : percent != null
      ? estimate
        ? tr('Contexto de {agent}: al menos {percent} % ocupado', { agent: AGENT_NAME[agent], percent: fmtPercent(percent) })
        : tr('Contexto de {agent}: {percent} % ocupado', { agent: AGENT_NAME[agent], percent: fmtPercent(percent) })
      : tr('Contexto de {agent}', { agent: AGENT_NAME[agent] });

  return (
    <>
      {contextNearlyFull(percent) && !compacting && <ContextAlert conv={conv} agent={agent} busy={busy} percent={percent!} estimate={!!estimate} />}
      <button
        ref={btn}
        type="button"
        className="ctx-btn composer-picker"
        data-tone={arc?.tone}
        data-known={arc ? true : undefined}
        data-busy={compacting || undefined}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Ring percent={percent} r={R} size={18} spinning={compacting} />
      </button>
      <Popover composerMotion open={open} onClose={() => setOpen(false)} anchor={btn.current} placement="top-end" width={256}
        menuId={menuId} role="dialog" ariaLabel={tr('Contexto')} className="composer-popup ctx-pop">
        {open && <ContextCard conv={conv} agent={agent} busy={busy} close={() => setOpen(false)} />}
      </Popover>
    </>
  );
});

/** Ocupación en vivo del turno en curso de este agente en la conversación (ver `liveContext`). */
function useLiveContext(conversationId: string, agent: AgentId, known: { contextWindow: number | null; model: string | null } | undefined) {
  const usage = useStore((s) => {
    const run = s.runs[conversationId];
    return run && run.agent === agent && !run.persistencePending ? run.usage : null;
  });
  const model = useStore((s) => {
    const run = s.runs[conversationId];
    return run && run.agent === agent ? run.resolvedModel ?? run.model : null;
  });
  return liveContext(usage, model, known);
}

function isCompacting(state: string | undefined) {
  return !!state && !['completed', 'failed', 'unknown'].includes(state);
}

function fmtPercent(n: number) {
  return n < 10 ? n.toFixed(1) : Math.round(n).toString();
}

function Ring({ percent, r, size, spinning }: { percent: number | null; r: number; size: number; spinning?: boolean }) {
  const arc = ringArc(percent, r);
  const c = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="ctx-ring" data-tone={arc?.tone} data-known={arc ? true : undefined}>
      <circle cx={c} cy={c} r={r} className="ctx-ring-track" />
      {arc && <circle cx={c} cy={c} r={r} className="ctx-ring-fill" strokeDasharray={arc.dash} transform={`rotate(-90 ${c} ${c})`} />}
      {spinning && <circle cx={c} cy={c} r={r} className="ctx-ring-spin" strokeDasharray={`${r * 1.4} ${r * 5}`} style={{ transformOrigin: `${c}px ${c}px` }} />}
    </svg>
  );
}

/**
 * Motivo por el que ahora no se puede compactar (o `null`). Lo comparten la tarjeta de contexto y el
 * aviso preventivo, para que ambos apliquen exactamente la misma regla.
 */
function useCompactBlocker(conv: Conversation, agent: AgentId, busy: boolean): { reason: string | null; permanent: boolean } {
  const status = useContextStore((s) => s.status[`${conv.id}:${agent}`]);
  const compaction = useContextStore((s) => s.compaction[conv.id]);
  const capability = useStore((s) => s.capabilities[agent]);
  const queueBusy = useStore((s) => !!s.queues[conv.id]?.entries.some((e) => e.state === 'running'));
  const native = status?.native;
  const compacting = isCompacting(compaction?.state);
  const report = capability && capability !== 'loading' && 'capabilities' in capability ? capability : null;
  const cap = report?.capabilities.find((c) => c.id === 'compact');
  const supported = cap?.status === 'supported' || cap?.status === 'experimental';
  // 1.0.30: la CLI puede admitirla (Antigravity: `agy conversations compact`) sin que Duovra la
  // integre todavía. Antes el botón se habilitaba y la acción fallaba siempre en Google.
  const integrated = cap?.integrated !== 'no';
  if (report && (!supported || !integrated)) {
    return {
      reason: !supported
        ? tr('{agent} no admite la compactación en esta instalación.', { agent: AGENT_NAME[agent] })
        : tr('Duovra todavía no puede compactar el contexto de {agent}. Si se llena, continúa en una conversación nueva.', { agent: AGENT_NAME[agent] }),
      permanent: true,
    };
  }
  const reason = !report ? tr('Comprobando si {agent} admite la compactación…', { agent: AGENT_NAME[agent] })
    : !native?.hasSession ? tr('Todavía no hay contexto que compactar.')
      : busy || queueBusy ? tr('Disponible cuando termine la ejecución.')
        : compacting ? tr('Compactando…') : null;
  return { reason, permanent: false };
}

/**
 * Aviso preventivo (1.0.26): con la ventana de contexto al 80 % o más, un indicador discreto junto al
 * medidor con la acción de compactar en un clic. Usa el mecanismo nativo del proveedor activo
 * (`/compact` en Claude Code, `thread/compact/start` en Codex) a través del mismo flujo que la tarjeta.
 */
function ContextAlert({ conv, agent, busy, percent, estimate }: { conv: Conversation; agent: AgentId; busy: boolean; percent: number; estimate: boolean }) {
  const compact = useContextStore((s) => s.compact);
  const capability = useStore((s) => s.capabilities[agent]);
  const refreshCapabilities = useStore((s) => s.refreshCapabilities);
  const { reason, permanent } = useCompactBlocker(conv, agent, busy);
  useEffect(() => {
    if (capability === undefined) void refreshCapabilities(agent);
  }, [capability, agent, refreshCapabilities]);
  const value = fmtPercent(percent);
  return (
    <span className="ctx-alert" data-tone={percent >= 90 ? 'danger' : 'warn'} role="status"
      aria-label={[estimate
        ? tr('Contexto casi lleno: al menos {percent} % ocupado', { percent: value })
        : tr('Contexto casi lleno: {percent} % ocupado', { percent: value }), permanent ? reason : null].filter(Boolean).join('. ')}>
      <TriangleAlert size={12} aria-hidden />
      <span className="ctx-alert-pct" aria-hidden>{estimate ? '≥ ' : ''}{value} %</span>
      {/* Sin compactación integrada no se ofrece un botón que nunca funcionaría: la tarjeta explica qué hacer. */}
      {!permanent && (
        <button type="button" className="ctx-alert-action" disabled={!!reason}
          aria-label={tr('Compactar el contexto de {agent}', { agent: AGENT_NAME[agent] })}
          onClick={() => void compact(conv.id, agent)}>
          <Shrink size={12} aria-hidden />{tr('Compactar')}
        </button>
      )}
      <button
        type="button"
        className="ctx-alert-handoff"
        disabled={busy}
        aria-label={tr('Relevar tarea a {agent}', { agent: PROVIDERS[handoffTargets(agent)[0]].name })}
        onClick={() => void executeHandoff(conv.id, handoffTargets(agent)[0])}
      >
        <ArrowRightLeft size={12} aria-hidden />{tr('Relevo')}
      </button>
    </span>
  );
}

function ContextCard({ conv, agent, busy, close }: { conv: Conversation; agent: AgentId; busy: boolean; close: () => void }) {
  const status = useContextStore((s) => s.status[`${conv.id}:${agent}`]);
  const refresh = useContextStore((s) => s.refreshStatus);
  const compact = useContextStore((s) => s.compact);
  const compaction = useContextStore((s) => s.compaction[conv.id]);
  const capability = useStore((s) => s.capabilities[agent]);
  const refreshCapabilities = useStore((s) => s.refreshCapabilities);
  const { reason } = useCompactBlocker(conv, agent, busy);

  useEffect(() => {
    void refresh(conv.id, agent);
    if (capability === undefined) void refreshCapabilities(agent);
  }, []);

  const usage = useStore((s) => {
    const run = s.runs[conv.id];
    return run && run.agent === agent && !run.persistencePending ? run.usage : null;
  });
  const native = status?.native;
  const live = useLiveContext(conv.id, agent, native);
  const percent = live?.percent ?? native?.percent ?? null;
  const estimate = live ? live.estimate : native?.estimate ?? null;
  const compacting = isCompacting(compaction?.state);

  const doCompact = async () => {
    close();
    const ok = await confirmDialog({
      title: tr('¿Compactar el contexto de {agent}?', { agent: AGENT_NAME[agent] }),
      body: tr('{agent} resumirá su propia sesión con su mecanismo nativo y consumirá uso de tu cuenta. No afecta al otro agente, al historial de Duovra ni a tus archivos.', { agent: AGENT_NAME[agent] }),
      confirmLabel: tr('Compactar'),
    });
    if (ok) void compact(conv.id, agent);
  };

  return (
    <div className="ctx-card">
      <div className="ctx-card-head">
        <Mascot agent={agent} state="idle" size={20} animated={false} />
        <span className="ctx-card-agent">{AGENT_NAME[agent]}</span>
      </div>
      <div className="ctx-card-body">
        <div className="ctx-card-ring">
          <Ring percent={percent} r={BIG} size={56} spinning={compacting} />
          <span className="ctx-card-pct">{percent != null ? `${estimate ? '≥ ' : ''}${fmtPercent(percent)} %` : '—'}</span>
        </div>
        <div className="ctx-card-text">
          {percent != null && (live || native) ? (
            <>
              <span className="ctx-card-main">{estimate ? tr('Al menos {percent} % ocupado', { percent: fmtPercent(percent) }) : tr('{percent} % ocupado', { percent: fmtPercent(percent) })}</span>
              <span className="ctx-card-sub">{tr('{used} de {total} tokens', { used: fmtTokens(live?.tokens ?? native?.contextTokens), total: fmtTokens(live?.window ?? native?.contextWindow) })}</span>
              {estimate && <span className="ctx-card-sub">{tr('Estimación mínima: {agent} solo informó del consumo total del turno.', { agent: AGENT_NAME[agent] })}</span>}
              {live && <span className="ctx-card-sub">{tr('Actualizado durante la respuesta')}</span>}
            </>
          ) : (
            <span className="ctx-card-sub">
              {!status && usage?.contextTokens == null ? tr('Cargando…') : (usage?.contextTokens ?? native?.contextTokens) != null
                ? tr('{used} tokens en uso', { used: fmtTokens(usage?.contextTokens ?? native?.contextTokens) })
                : tr('{agent} todavía no ha informado de la ocupación.', { agent: AGENT_NAME[agent] })}
            </span>
          )}
          {compacting && <span className="ctx-card-sub" role="status">{tr('Compactando…')}</span>}
          {compaction?.state === 'failed' && <span className="ctx-card-sub" data-tone="warn" role="status">{tr('La última compactación falló.')}</span>}
        </div>
      </div>
      <button type="button" className="btn ctx-card-action" disabled={!!reason} onClick={() => void doCompact()} data-popover-focus>
        <Shrink size={14} aria-hidden />{tr('Compactar contexto')}
      </button>
      {reason && !compacting && <p className="ctx-card-reason">{reason}</p>}
      <div className="ctx-handoff">
        <span className="ctx-handoff-label">
          <ArrowRightLeft size={12} aria-hidden />
          {tr('Relevo en este worktree')}
        </span>
        <div className="ctx-handoff-targets">
          {handoffTargets(agent).map((target) => (
            <button
              key={target}
              type="button"
              className="btn ctx-handoff-btn"
              disabled={busy}
              aria-label={tr('Transferir tarea a {agent}', { agent: PROVIDERS[target].name })}
              onClick={() => {
                close();
                void executeHandoff(conv.id, target);
              }}
            >
              <Mascot agent={target} state="idle" size={16} animated={false} />
              <span>{PROVIDERS[target].short}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
