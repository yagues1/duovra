import { AnimatePresence, motion } from 'motion/react';
import { BookMarked, Check, ChevronDown, CircleAlert, Copy, FileText, Image as ImageIcon, Layers, ShieldAlert, Square, Files } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import type { Approval, Message, RunView, TimelineItem } from '../../lib/types';
import { AGENT_NAME, basename, displayCommand, effortLabel, fmtDuration, fmtTime, fmtTokens, relativeTo } from '../../lib/format';
import { TURN_DIFF_PATH } from '../../lib/diff';
import { changeInfo, resolveTurnChanges } from '../../lib/changes';
import { ChangeStats } from '../panel/ChangeStats';
import { WindowedList } from '../panel/WindowedList';
import { restingPose, turnPhase, TURN_LABEL } from '../../lib/activity';
import { activeRoot, useStore } from '../../state/store';
import { Mascot } from '../mascot/Mascot';
import { Markdown, openFileTab } from './Markdown';
import { openDiffTab } from './TimelineItems';
import { ToolImages } from './ToolImages';
import { Fragment } from 'react';
import { TurnActivity } from './TurnActivity';
import { layoutTurn } from '../../lib/turnActivity';
import { findId } from '../../lib/conversationFind';
import { SPRING } from '../../lib/motion';
import { visualFile } from '../../lib/visual/types';
import { tr, useTr } from '../../i18n';
import { openMessageMenu } from '../context/MessageMenu';
import { AsyncQuestionCard, DecisionSegment, OrphanInteractions } from './Interactions';
import { normalizeError, type ErrorAction } from '../../lib/agentErrors';
import { trBackend } from '../../i18n/backend';
import { openSessionDialog } from '../sessions/SessionDialogHost';
import { DuoGlyph } from '../duo/DuoGlyph';
import { phaseLabel, roleLabel } from '../../lib/duo';
import { useDuo } from '../../state/duo';

/**
 * Entrada de un mensaje nuevo: sube 8 px y aparece. Solo los mensajes recién creados se animan: al
 * abrir una conversación o cambiar de vista, el historial aparece sin reproducir la entrada.
 */
function useEnter(createdAt: number) {
  const [fresh] = useState(() => Date.now() - createdAt < 8000);
  return fresh
    ? ({ initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { type: 'spring', bounce: 0, duration: 0.5 } } as const)
    : ({ initial: false } as const);
}

// ---------- Usuario ----------

export const UserBubble = memo(function UserBubble({ m, root }: { m: Message; root: string }) {
  useTr();
  const note = m.contextNote;
  const enter = useEnter(m.createdAt);
  if (note?.duo) return <DuoTransfer m={m} root={root} />;
  return (
    <motion.div className="msg-user" {...enter} onContextMenu={(event) => openMessageMenu(event, m)}>
      <div className="bubble selectable">
        <div className="bubble-byline"><strong>{tr('Tú')}</strong> <time dateTime={new Date(m.createdAt).toISOString()}>{fmtTime(m.createdAt)}</time></div>
        <div className="whitespace-pre-wrap" data-find-id={m.id}>{m.content}</div>
        {m.attachments && m.attachments.length > 0 && (
          <div className="bubble-files">
            {m.attachments.map((a, i) => a.projectReference || (visualFile(a.path) === 'svg' && relativeTo(a.path, root) !== a.path) ? (
              <button key={i} className="bubble-file" type="button" data-tip={a.path}
                aria-label={tr('Abrir {name} en Workbench', { name: a.name })} onClick={() => openFileTab(a.path, undefined, !!visualFile(a.path))}>
                <FileText size={12} aria-hidden /> <span className="truncate">{a.name}</span>
              </button>
            ) : (
              <span key={i} className="bubble-file" data-tip={a.path}>
                {a.image ? <ImageIcon size={12} /> : <FileText size={12} />} <span className="truncate">{a.name}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="msg-user-meta">
        {note?.mode === 'shared' && !!note.messages && (
          <span className="context-note" tabIndex={0} data-tip={tr('El agente recibió estos intercambios porque su sesión no los había visto')}>
            <Layers size={11} />
            {note.messages === 1 ? tr('Contexto compartido: {n} mensaje', { n: note.messages }) : tr('Contexto compartido: {n} mensajes', { n: note.messages })}
            {note.agents && note.agents.length > 0 && ' ' + tr('de {agents}', { agents: note.agents.map((a) => AGENT_NAME[a]).join(tr(' y ')) })}
            {note.omitted ? ' ' + tr('({n} omitidos)', { n: note.omitted }) : ''}
          </span>
        )}
        {note?.purpose && <span className="context-note"><BookMarked size={11} />{tr('Encargo de memoria')}</span>}
        {note?.mode === 'shared' && !!note.memories && (
          <span className="context-note" tabIndex={0} data-tip={tr('Recuerdos e instrucciones de la memoria compartida que la sesión no tenía')}>
            <BookMarked size={11} />{note.memories === 1 ? tr('{n} recuerdo', { n: note.memories }) : tr('{n} recuerdos', { n: note.memories })}
          </span>
        )}
        {note?.rebuilt && <span className="context-note" tabIndex={0} data-tip={tr('La sesión nativa anterior no estaba disponible: se reconstruyó una nueva con el contexto compartido. No es la sesión original.')}>{tr('Sesión reconstruida')}</span>}
        {note?.mode === 'shared' && note.state === 'uncertain' && (
          <span className="context-note" data-tone="warn" tabIndex={0} data-tip={tr('No se pudo confirmar que el agente recibiera el contexto. Se reenviará avisando de posibles duplicados; el mensaje no se repite.')}>{tr('Entrega sin confirmar')}</span>
        )}
        {note?.mode === 'shared' && note.state === 'notSent' && (
          <span className="context-note" tabIndex={0} data-tip={tr('El proveedor no aceptó el turno: el contexto compartido se volverá a preparar en el próximo mensaje.')}>{tr('Contexto no entregado')}</span>
        )}
        {note?.steer && <span className="context-note">
          {note.steer === 'accepted' ? tr('Intervención aceptada por Codex') : tr('Intervención sin confirmar')}
        </span>}
        {m.agent && <span className="msg-user-to" data-agent={m.agent}>{tr('Para {agent}', { agent: AGENT_NAME[m.agent] })}</span>}
      </div>
    </motion.div>
  );
});

// ---------- Duo Mode (1.0.13) ----------

/**
 * Mensaje de una fase Duo. La solicitud original se muestra como la escribió el usuario; las
 * transferencias de Duovra se reducen a una línea. En ambos casos se puede consultar exactamente lo
 * que se envió al agente.
 */
function DuoTransfer({ m, root }: { m: Message; root: string }) {
  const duo = m.contextNote!.duo!;
  const enter = useEnter(m.createdAt);
  const [open, setOpen] = useState(false);
  const shown = useDuo((s) => !!s.showTransfers[duo.duoId]);
  const id = `duo-sent-${m.id}`;
  const original = duo.kind === 'plan' && duo.display && !duo.display.startsWith('Duovra ');
  // Las transferencias internas se consultan desde «Contexto transferido» en Ver resultado.
  // La solicitud y las respuestas de los agentes permanecen visibles.
  if (!original && !shown) return null;
  const to = m.agent === 'codex' ? 'Codex' : 'Claude Code';
  const sent = (
    <>
      <button type="button" className="duo-link" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {open ? tr('Ocultar lo enviado a {agent}', { agent: to }) : tr('Ver lo enviado a {agent}', { agent: to })}
      </button>
      {open && <pre id={id} className="duo-sent selectable" data-find-id={m.id} tabIndex={0}>{m.content}</pre>}
    </>
  );
  if (original) {
    return (
      <motion.div className="msg-user" data-transfer-id={m.id} {...enter} onContextMenu={(event) => openMessageMenu(event, m)}>
        <div className="bubble selectable">
          <div className="bubble-byline"><strong>{tr('Tú')}</strong> <time dateTime={new Date(m.createdAt).toISOString()}>{fmtTime(m.createdAt)}</time></div>
          <div className="whitespace-pre-wrap">{duo.display}</div>
        </div>
        <div className="msg-user-meta">
          <span className="context-note duo-note-chip"><DuoGlyph size={11} active />{tr('Modo Duo')}</span>
          {sent}
        </div>
      </motion.div>
    );
  }
  void root;
  return (
    <motion.div className="duo-transfer" data-transfer-id={m.id} {...enter} data-agent={m.agent ?? undefined}>
      <div className="duo-transfer-row">
        <DuoGlyph size={13} active />
        <span className="duo-transfer-text">{duoDisplay(duo.display)}</span>
        <time className="faint" dateTime={new Date(m.createdAt).toISOString()}>{fmtTime(m.createdAt)}</time>
      </div>
      {sent}
    </motion.div>
  );
}

/** Los textos de las transferencias se generan en el backend en español. */
function duoDisplay(text: string): string {
  const roleCycle = /^Duovra transfiere al constructor los hallazgos de la revisión \(ciclo (\d+)\)$/.exec(text);
  if (roleCycle) return tr('Duovra transfiere al constructor los hallazgos de la revisión (ciclo {n})', { n: roleCycle[1] });
  const cycle = /^Duovra transfiere a Codex los hallazgos de la revisión \(ciclo (\d+)\)$/.exec(text);
  if (cycle) return tr('Duovra transfiere a Codex los hallazgos de la revisión (ciclo {n})', { n: cycle[1] });
  switch (text) {
    case 'Duovra transfiere el plan al constructor': return tr('Duovra transfiere el plan al constructor');
    case 'Duovra pide al constructor completar lo pendiente': return tr('Duovra pide al constructor completar lo pendiente');
    case 'Duovra transfiere los cambios al revisor': return tr('Duovra transfiere los cambios al revisor');
    case 'Duovra transfiere al arquitecto los cambios pedidos al plan': return tr('Duovra transfiere al arquitecto los cambios pedidos al plan');
    case 'Duovra pide al arquitecto que corrija el formato del plan': return tr('Duovra pide al arquitecto que corrija el formato del plan');
    case 'Duovra pide al revisor que corrija el formato de la revisión': return tr('Duovra pide al revisor que corrija el formato de la revisión');
    case 'Duovra transfiere el plan a Codex': return tr('Duovra transfiere el plan a Codex');
    case 'Duovra pide a Codex completar lo pendiente': return tr('Duovra pide a Codex completar lo pendiente');
    case 'Duovra transfiere los cambios a Claude para revisarlos': return tr('Duovra transfiere los cambios a Claude para revisarlos');
    case 'Duovra transfiere a Claude los cambios pedidos al plan': return tr('Duovra transfiere a Claude los cambios pedidos al plan');
    case 'Duovra pide a Claude que corrija el formato del plan': return tr('Duovra pide a Claude que corrija el formato del plan');
    case 'Duovra pide a Claude que corrija el formato de la revisión': return tr('Duovra pide a Claude que corrija el formato de la revisión');
    default: return text;
  }
}

/** Papel del turno dentro de una ejecución Duo, si lo tiene. */
function useDuoPhase(m: Message) {
  return useDuo((s) => {
    for (const views of Object.values(s.byConversation)) {
      for (const v of views) {
        const p = v.phases.find((x) => x.messageId === m.id);
        if (p) return p;
      }
    }
    return undefined;
  });
}

// ---------- Agente ----------

export { collectChanges } from '../../lib/changes';

export function ChangesSummary({ items }: { items: TimelineItem[] }) {
  const root = useStore(activeRoot);
  const [expanded, setExpanded] = useState(false);
  const { changes, total, turnDiff } = useMemo(() => resolveTurnChanges(items, root), [items, root]);
  if (!changes.length) return null;
  const fileCount = changes.filter((change) => change.path !== TURN_DIFF_PATH).length;
  const visible = expanded ? changes : changes.slice(0, 5);
  return <div className="changes">
    <div className="changes-head">
      <Files size={13} className="changes-ic" aria-hidden />
      <span className="changes-title">{fileCount ? fileCount === 1 ? tr('1 archivo modificado') : tr('{n} archivos modificados', { n: fileCount }) : tr('Cambios del turno')}</span>
      <ChangeStats info={total} />
      <button type="button" className="changes-all" onClick={() => openDiffTab(turnDiff != null
        ? { path: TURN_DIFF_PATH, kind: 'update', diff: turnDiff }
        : { path: TURN_DIFF_PATH, kind: 'update', edits: changes })}>{tr('Ver diff completo')}</button>
    </div>
    <div className="changes-list">
      <WindowedList items={visible} rowHeight={30} label={tr('Archivos del turno')} render={(c) => (
        <button key={c.path} className="file-line" onClick={() => openDiffTab(c)}>
          <FileText size={12} className="faint" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left font-mono text-[12px]" data-tip={c.path === TURN_DIFF_PATH ? undefined : c.path}>{c.path === TURN_DIFF_PATH ? tr('Diff completo del turno') : relativeTo(c.path, root)}</span>
          <ChangeStats info={changeInfo(c)} />
        </button>
      )} />
    </div>
    {changes.length > 5 && <button type="button" className="changes-all changes-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
      {expanded ? tr('Mostrar menos') : tr('Mostrar los {n} archivos restantes', { n: changes.length - 5 })}
      <ChevronDown size={12} aria-hidden style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
    </button>}
  </div>;
}

const approvalLabel = (o: string) => ({ accept: tr('Aprobar'), acceptForSession: tr('Aprobar en esta sesión'), decline: tr('Rechazar'), cancel: tr('Cancelar') } as Record<string, string>)[o];

/**
 * Varias solicitudes a la vez (1.0.14): los agentes piden un permiso por comando, también cuando lanzan
 * varios en paralelo. La barra decide todas de una vez, solo para este uso (nunca «para la sesión»), y
 * cada solicitud sigue a la vista con su comando debajo. Solo se ofrece cuando todas admiten la decisión.
 */
function ApprovalBatch({ approvals, conversationId }: { approvals: Approval[]; conversationId: string }) {
  const respond = useStore((s) => s.respondApproval);
  const [busy, setBusy] = useState(false);
  const all = (decision: 'accept' | 'decline') => {
    if (busy) return;
    setBusy(true);
    void (async () => {
      try {
        for (const a of approvals) await respond(conversationId, a.approvalId, decision);
      } finally {
        setBusy(false);
      }
    })();
  };
  const acceptable = approvals.every((a) => a.info.options.includes('accept'));
  return (
    <div className="approval-batch" role="group" aria-label={tr('Solicitudes de permiso pendientes')}>
      <ShieldAlert size={14} aria-hidden />
      <span>{tr('{n} solicitudes pendientes. Revisa cada una abajo.', { n: approvals.length })}</span>
      {acceptable && (
        <button type="button" className="btn approval-primary" disabled={busy} onClick={() => all('accept')}>{tr('Aprobar las {n}', { n: approvals.length })}</button>
      )}
      <button type="button" className="btn btn-danger" disabled={busy} onClick={() => all('decline')}>{tr('Rechazar todas')}</button>
    </div>
  );
}

function ApprovalCard({ a, conversationId }: { a: Approval; conversationId: string }) {
  const respond = useStore((s) => s.respondApproval);
  const [busy, setBusy] = useState(false);
  const info = a.info;
  const title =
    info.kind === 'command'
      ? tr('quiere ejecutar un comando')
      : info.kind === 'file_change'
        ? tr('quiere modificar archivos')
        : info.kind === 'permissions'
          ? tr('pide permisos adicionales')
          : tr('quiere usar {tool}', { tool: info.tool ?? tr('una herramienta') });
  const reason = typeof info.reason === 'string' ? info.reason : info.reason ? JSON.stringify(info.reason) : null;
  return (
    <motion.div
      className="approval"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 4 }}
      transition={SPRING.enter}
      role="region"
      aria-label={tr('Solicitud de permiso de {agent}', { agent: AGENT_NAME[info.agent] })}
    >
      <div className="approval-head" role="status">
        <ShieldAlert size={15} aria-hidden />
        <span>
          {AGENT_NAME[info.agent]} {title}
        </span>
      </div>
      {info.command && <pre className="approval-cmd selectable">{displayCommand(info.command)}</pre>}
      {info.changes && info.changes.length > 0 && (
        <div className="mt-2 flex flex-col gap-1">
          {info.changes.map((c, i) => (
            <button key={i} className="file-line" onClick={() => openDiffTab(c)}>
              <FileText size={12} className="faint" />
              <span className="min-w-0 flex-1 truncate text-left font-mono text-[12px]">{c.path}</span>
            </button>
          ))}
        </div>
      )}
      {!info.command && !info.changes?.length && info.input != null && (
        <pre className="approval-cmd selectable">{JSON.stringify(info.input, null, 2)}</pre>
      )}
      {info.permissions != null && <pre className="approval-cmd selectable">{JSON.stringify(info.permissions, null, 2)}</pre>}
      {reason && <p className="approval-why">{reason}</p>}
      {info.cwd && <p className="approval-cwd">{info.cwd}</p>}
      {info.planMode && <p className="approval-why">{tr('La ejecución está en modo plan: si apruebas, esta acción sí se ejecuta.')}</p>}
      <div className="approval-btns">
        {info.options.map((o) => (
          <button
            key={o}
            disabled={busy}
            className={o === 'accept' ? 'btn approval-primary' : o === 'decline' ? 'btn btn-danger' : 'btn'}
            onClick={() => {
              setBusy(true);
              void respond(conversationId, a.approvalId, o).finally(() => setBusy(false));
            }}
          >
            {approvalLabel(o) ?? o}
          </button>
        ))}
      </div>
    </motion.div>
  );
}

const ERROR_ACTION_LABEL: Record<ErrorAction, () => string> = {
  retry: () => tr('Preparar de nuevo'),
  model: () => tr('Elegir otro modelo'),
  agent: () => tr('Cambiar de agente'),
  reauth: () => tr('Revisar la cuenta'),
  resume: () => tr('Recuperar sesión'),
  permissions: () => tr('Ver permisos'),
  limits: () => tr('Consultar límites'),
};

/** Error normalizado (fase 5): mensaje útil, acciones según el caso y el original en los detalles. */
function ErrorBody({ m }: { m: Message }) {
  const e = normalizeError(m.error ?? tr('El agente terminó con un error.'), m.agent ?? undefined);
  const act = (a: ErrorAction) => {
    const s = useStore.getState();
    const cid = m.conversationId;
    switch (a) {
      case 'retry': {
        // Nunca reenvía solo: deja el mensaje original en el compositor para revisarlo y enviarlo.
        const list = s.messages[cid] ?? [];
        const i = list.findIndex((x) => x.id === m.id);
        const user = [...list.slice(0, i)].reverse().find((x) => x.role === 'user');
        if (user?.content.trim()) s.injectDraft(cid, user.content);
        break;
      }
      case 'model': s.requestComposer(cid, 'model'); break;
      case 'agent': s.requestComposer(cid, 'agent'); break;
      case 'permissions': s.requestComposer(cid, 'perm'); break;
      case 'reauth': s.setView('settings', 'accounts'); break;
      case 'limits': s.setView('settings', 'accounts'); break;
      case 'resume': {
        const conv = s.conversations.find((c) => c.id === cid);
        const project = s.projects.find((p) => p.id === conv?.projectId);
        if (project) openSessionDialog({ kind: 'import', project });
        break;
      }
    }
  };
  return (
    <>
      <div className="whitespace-pre-wrap" data-find-id={findId(m.id, 'error')}>{trBackend(e.summary)}</div>
      {e.actions.length > 0 && (
        <div className="turn-error-actions">
          {e.actions.map((a) => <button key={a} type="button" className="btn" onClick={() => act(a)}>{ERROR_ACTION_LABEL[a]()}</button>)}
        </div>
      )}
      {e.detail && (
        <details className="turn-error-detail">
          <summary>{tr('Error original del proveedor')}</summary>
          <pre className="selectable">{e.detail}</pre>
        </details>
      )}
    </>
  );
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="tabular-nums">{fmtDuration(Math.max(0, now - since)).replace(/\.\d s$/, ' s')}</span>;
}

function UsageLine({ m }: { m: Message }) {
  const u = m.usage;
  if (!u) return null;
  const parts: string[] = [];
  if (u.outputTokens != null) parts.push(tr('{n} salida', { n: fmtTokens(u.outputTokens) }));
  if (u.costUsd != null) parts.push(tr('≈ {cost} USD (estimación de la CLI)', { cost: u.costUsd.toFixed(u.costUsd < 0.1 ? 3 : 2) }));
  return (
    <span className="turn-usage">
      {u.inputTokens != null && <span tabIndex={0} data-tip={tr('Tokens de entrada informados por la CLI para este turno. Pueden incluir lecturas de caché y varias solicitudes al modelo.')}>
        {tr('{n} entrada del turno', { n: fmtTokens(u.inputTokens) })}
      </span>}
      {parts.map((p) => (
        <span key={p}>{p}</span>
      ))}
    </span>
  );
}

/**
 * Copiar la respuesta: acción discreta bajo el texto, a la izquierda. La confirmación solo aparece si
 * el portapapeles aceptó el texto; si falla, se informa con un aviso y el icono no cambia.
 */
function AnswerCopy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(timer);
  }, [done]);
  const label = done ? tr('Respuesta copiada') : tr('Copiar respuesta');
  return (
    <>
      <button type="button" className="answer-copy" data-done={done || undefined} aria-label={label} data-tip={label}
        onClick={() => {
          navigator.clipboard.writeText(text).then(
            () => setDone(true),
            () => useStore.getState().toast(tr('No se pudo copiar al portapapeles'), 'error'),
          );
        }}>
        <Copy size={14} strokeWidth={1.8} aria-hidden className="answer-copy-ic" data-icon="copy" />
        <Check size={14} strokeWidth={2.2} aria-hidden className="answer-copy-ic" data-icon="check" />
      </button>
      <span className="sr-only" role="status">{done ? tr('Respuesta copiada') : ''}</span>
    </>
  );
}

export const AssistantMessage = memo(function AssistantMessage({ m, run }: { m: Message; run?: RunView }) {
  useTr();
  const live = !!run && !run.persistencePending;
  const items = run ? run.items : (m.items ?? []);
  const turn = useMemo(() => {
    const layout = layoutTurn(items, live);
    // Algunas CLIs repiten el error como texto de respuesta: se muestra solo en el aviso de error.
    if (m.status === 'failed' && m.error && layout.answer?.text?.trim() === m.error.trim()) {
      return { ...layout, answer: null, segments: layout.segments.filter((segment) => segment.kind !== 'answer') };
    }
    return layout;
  }, [items, live, m.status, m.error]);
  const agent = m.agent ?? 'codex';
  const requested = (m.usage as { requestedModel?: string } | null)?.requestedModel;
  const model = run?.resolvedModel ?? m.model;
  const showModel = run
    ? model && model !== m.model ? `${m.model} → ${model}` : m.model
    : requested ? `${requested} → ${m.model}` : m.model;
  const status = run?.persistencePending ? 'saving' : live ? 'running' : m.status;
  // Solo la respuesta final, con su texto original. Las conversaciones sin elementos (anteriores a la
  // actividad estructurada) solo guardan el texto del mensaje, que es su respuesta.
  const copyText = live ? null : turn.answer?.text?.trim() ? turn.answer.text! : !items.length && m.content?.trim() && m.content.trim() !== m.error?.trim() ? m.content : null;
  const enter = useEnter(m.createdAt);
  const phase = run ? turnPhase(run) : null;
  const duoPhase = useDuoPhase(m);
  return (
    <motion.article id={'turn-' + m.id} tabIndex={-1} aria-label={tr('Turno de {agent}', { agent: AGENT_NAME[agent] })}
      className="turn" data-agent={agent} data-status={status} {...enter} onContextMenu={(event) => openMessageMenu(event, m)}>
      <div className="turn-gutter" aria-hidden>
        <Mascot agent={agent} state={restingPose(m)} size={30} animated={false} />
        <span className="turn-spine" />
      </div>
      <header className="turn-head">
        <span className="turn-name">{AGENT_NAME[agent]}</span>
        {duoPhase && (
          <span className="turn-chip duo-role-chip" data-tip={tr('Fase de Duo Mode')}>
            <DuoGlyph size={11} active /> {roleLabel(duoPhase.kind)} · {phaseLabel(duoPhase.kind, duoPhase.cycle)}
          </span>
        )}
        {showModel && (
          <span className="turn-chip" data-tip={tr('Modelo exacto usado en este mensaje')}>
            {showModel}
            {m.effort && <span className="turn-chip-effort"> · {effortLabel(m.effort).toLowerCase()}</span>}
          </span>
        )}
        <span className="turn-time">
          {run?.persistencePending ? tr('Guardando resultado…') : live && run ? (
            <span className="live-text" data-phase={phase}>
              {phase ? TURN_LABEL[phase] : null} · <Elapsed since={run.startedAt} />
            </span>
          ) : (
            <>
              {fmtTime(m.createdAt)}
              {m.completedAt ? ` · ${fmtDuration(m.completedAt - m.createdAt)}` : ''}
            </>
          )}
        </span>
      </header>

      <div className="turn-body">
        {live && !turn.segments.length && (
          <TurnActivity items={[]} run={run} messageId={m.id} />
        )}
        {turn.segments.map((segment, index) => segment.kind === 'group' ? (
          <Fragment key={segment.key}><TurnActivity items={segment.items} messageId={m.id} turnLive={live}
            run={live && index === turn.segments.length - 1 ? run : undefined} /><ToolImages items={segment.items} message={m} /></Fragment>
        ) : segment.kind === 'decision' ? (
          <DecisionSegment key={segment.key} item={segment.item} message={m} live={live} />
        ) : segment.item.questions?.length ? (
          <div key={segment.key} data-find-id={findId(m.id, segment.item.id)}>
            <AsyncQuestionCard item={segment.item} message={m} />
          </div>
        ) : (
          // Notas de progreso y respuesta comparten componente: si un texto que se estaba escribiendo
          // pasa a ser nota porque llega otra operación, conserva su nodo y no parpadea.
          <div key={segment.key} data-find-id={findId(m.id, segment.item.id)} className="turn-prose" data-role={segment.kind}>
            <Markdown text={segment.item.text ?? ''} streaming={live && segment.item.status === 'running'} />
          </div>
        ))}

        {!live && !turn.segments.some((segment) => segment.kind !== 'group') && m.content && m.content.trim() !== m.error?.trim() && (
          <div className="turn-prose" data-find-id={findId(m.id, '')} data-role="answer"><Markdown text={m.content} /></div>
        )}

        <OrphanInteractions message={m} items={items} />

        {run && run.approvals.length > 1 && <ApprovalBatch approvals={run.approvals} conversationId={m.conversationId} />}
        <AnimatePresence>
          {run?.approvals.map((a) => (
            <ApprovalCard key={a.approvalId} a={a} conversationId={m.conversationId} />
          ))}
        </AnimatePresence>

        {!live && <ChangesSummary key={m.id} items={items} />}
        {run?.persistencePending && (
          <div className="turn-error selectable" role="alert">
            {tr('Resultado pendiente de guardar. Se conserva en memoria y puedes copiarlo; no cierres Duovra hasta que se guarde.')}
          </div>
        )}

        {status === 'failed' && (
          <div className="turn-error selectable" role="alert">
            <CircleAlert size={15} className="mt-px shrink-0" />
            <div className="min-w-0">
              <div className="turn-error-title">{tr('La ejecución falló')}</div>
              <ErrorBody m={m} />
            </div>
          </div>
        )}
        {(status === 'interrupted' || status === 'cancelled') && (
          <div className="turn-stopped" data-find-id={findId(m.id, 'error')}>
            <Square size={10} fill="currentColor" />
            {status === 'cancelled' ? tr('Detenida por el usuario.') : m.error ?? tr('La ejecución se interrumpió.')}
          </div>
        )}

        {!live && (copyText || m.usage) && (
          <footer className="turn-foot">
            {copyText && <AnswerCopy text={copyText} />}
            {m.usage && <UsageLine m={m} />}
          </footer>
        )}
      </div>
    </motion.article>
  );
});


export function fileNameOf(p: string) {
  return basename(p);
}
