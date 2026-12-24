import { useEffect, useMemo, useState } from 'react';
import { useQuota } from '../../state/quota';
import { permissionsFor } from '../../lib/permissions';
import { canDispatch, catalogModels, speedFor, useStore, workModeFor } from '../../state/store';
import { codexRecoveryConfirmed, codexWindows, completeCodexReading, exhaustedWindowFor, googleWindows, relabelWindow } from '../../lib/quota';
import { api } from '../../lib/ipc';
import { useClaudeQuota } from '../../hooks/useClaudeQuota';
import { fmt, tr, useLocale } from '../../i18n';
import { fmtTime } from '../../lib/format';
import { normalizeError } from '../../lib/agentErrors';
import type { Conversation, Message } from '../../lib/types';

// Misma cadencia inicial y crecimiento exponencial que el control de cuotas existente.
const quotaRetryDelays = [5 * 60_000, 10 * 60_000];
const consumedTurns = new Set<string>();
type Authorization = { key: string; until: number; after: number; providerAccountId: string };
type FollowUp = 'waiting' | 'unavailable' | 'unconfirmed' | 'sendUnconfirmed';

function renewalLabel(resetsAt: number | null | undefined, now = Date.now()): string | null {
  if (resetsAt == null) return null;
  const ms = resetsAt * 1000;
  if (ms <= now) return null;
  const target = new Date(ms);
  const current = new Date(now);
  const sameDay = target.getFullYear() === current.getFullYear()
    && target.getMonth() === current.getMonth()
    && target.getDate() === current.getDate();
  if (sameDay || ms - now < 24 * 3_600_000) {
    return tr('Renueva a las {time}', { time: fmtTime(ms) });
  }
  return tr('Renueva el {date}', { date: fmt.dateTime(ms, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) });
}

function recoveryAvailable(codex: ReturnType<typeof useQuota.getState>['codex'], armed: Authorization, account: string | null) {
  const official = codex.official;
  if (codex.accountId !== account || codex.providerAccountId !== armed.providerAccountId || codex.error
    || !official || official.observation <= armed.after
    || !codexRecoveryConfirmed(official.data, armed.until, Date.now(), armed.providerAccountId)) return false;
  const windows = codexWindows(official.data);
  return windows.length > 0 && windows.every(report => codex.windows.some(w => w.scope !== 'specific' && w.remaining > 0
    && w.windowDurationMins === report.windowDurationMins && w.resetsAt === report.resetsAt));
}

export function QuotaNotice({ conversation, last }: { conversation: Conversation; last?: Message }) {
  const prefs = useStore((s) => s.prefs[conversation.id]);
  const agent = prefs?.agent ?? conversation.lastAgent;
  const codex = useQuota((s) => s.codex);
  const claude = useClaudeQuota();
  const account = useStore((s) => (s.settings['accounts.active.codex'] as string | null) || null);
  const switching = useStore((s) => !!s.accountChanges.codex);
  const active = useStore((s) => s.activeConversationId === conversation.id);
  const running = useStore((s) => !!s.runs[conversation.id]);
  const signature = useStore((s) => {
    const current = s.prefs[conversation.id];
    if (!current || current.agent !== 'codex' || !canDispatch(current, s.catalogs.codex)) return '';
    return JSON.stringify([current, permissionsFor(conversation, 'codex', s.settings),
      speedFor(current, s.catalogs.codex, s.settings), workModeFor(conversation, 'codex'), conversation.worktreeId]);
  });
  const googleData = useQuota((s) => s.google.data);
  const googleCached = useStore((s) => s.settings['quota.google']);
  const locale = useLocale();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const google = useMemo(() => googleWindows(googleData ?? googleCached), [googleData, googleCached, locale]);
  const model = prefs?.model ?? conversation.lastModel ?? '';
  const exact = useStore((s) => catalogModels(s.catalogs[agent]).find((m) => m.id === model)?.exact);
  const codexNow = codex.accountId === account && !switching ? codex.windows : [];
  // En Codex el agotamiento dura hasta la confirmación oficial; en los demás, hasta la hora de renovación.
  const windows = agent === 'codex' ? codexNow : (agent === 'claude' ? claude.windows : google).filter((w) => w.resetsAt == null || w.resetsAt * 1000 > Date.now());
  const window = exhaustedWindowFor(windows, [model, exact ?? '']);
  const official = codex.accountId === account && !switching ? codex.official : null;
  const providerAccountId = official?.data.accountId as string | undefined;
  // Continuar exige que se renueven todas las ventanas generales agotadas, acreditadas por la misma lectura.
  const reports = codexWindows(official?.data);
  const spent = codexNow.filter((w) => w.scope !== 'specific' && w.remaining === 0);
  const accredited = spent.every((w) => w.exhausted?.official && w.exhausted.resetsAt != null
    && reports.some((r) => r.windowDurationMins === w.windowDurationMins && r.resetsAt === w.exhausted!.resetsAt));
  const blockedUntil = spent.length && accredited ? Math.max(...spent.map((w) => w.exhausted!.resetsAt!)) : null;
  const eligible = active && agent === 'codex' && !switching && signature && last?.agent === 'codex' && last.status === 'failed';
  const [verified, setVerified] = useState('');
  const key = eligible ? JSON.stringify([conversation.id, account, last.id, signature]) : '';
  const turn = JSON.stringify([conversation.id, last?.id]);
  const [armed, setArmed] = useState<Authorization | null>(null);
  const [followUp, setFollowUp] = useState<{ turn: string; state: FollowUp } | null>(null);
  useEffect(() => {
    if (!key || !last || !blockedUntil || verified === key) return;
    let live = true;
    void api.runInsights(last.id).then((value) => {
      const turn = value?.details as Record<string, unknown> | undefined;
      if (live && turn?.usageLimitExceeded === true && (turn.accountId ?? null) === account && typeof turn.sessionId === 'string' && typeof turn.quotaIdentity === 'string') setVerified(key);
    }, () => undefined);
    return () => { live = false; };
  }, [key, last, account, verified, blockedUntil]);

  const invalid = !!armed && (key !== armed.key || running
    || codex.accountId !== account || codex.providerAccountId !== armed.providerAccountId);

  useEffect(() => {
    if (!armed || !invalid) return;
    setArmed(null);
    setFollowUp({ turn, state: 'unavailable' });
  }, [armed, invalid, turn]);

  useEffect(() => {
    if (!armed || invalid || !last || consumedTurns.has(turn) || !recoveryAvailable(codex, armed, account)) return;
    consumedTurns.add(turn);
    setArmed(null);
    setFollowUp(null);
    void useStore.getState().send(conversation.id, 'Continúa', [], {
      continuation: { accountId: account, messageId: last.id, blockedUntil: armed.until, providerAccountId: armed.providerAccountId },
    }).then(sent => {
      if (!sent) setFollowUp({ turn, state: 'sendUnconfirmed' });
    }, () => setFollowUp({ turn, state: 'sendUnconfirmed' }));
  }, [armed, invalid, account, codex, last, turn, conversation.id]);

  useEffect(() => {
    if (!armed || invalid) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const schedule = (delay: number) => { timer = setTimeout(read, Math.min(2147483647, Math.max(0, delay))); };
    const read = async () => {
      if (Date.now() < armed.until * 1000) {
        schedule(armed.until * 1000 - Date.now());
        return;
      }
      setFollowUp({ turn, state: 'waiting' });
      await useQuota.getState().refreshCodex(account);
      if (cancelled || consumedTurns.has(turn) || recoveryAvailable(useQuota.getState().codex, armed, account)) return;
      const delay = quotaRetryDelays[attempts++];
      if (delay !== undefined) schedule(delay);
      else {
        setArmed(null);
        setFollowUp({ turn, state: 'unconfirmed' });
      }
    };
    schedule(armed.until * 1000 - Date.now());
    return () => { cancelled = true; clearTimeout(timer); };
  }, [armed, invalid, account, turn]);

  const status = followUp?.turn === turn ? followUp.state : null;
  if (!window && !armed && !status) return null;
  // Solo se muestra la continuación automática cuando el último turno de ESTA conversación falló por cuota en Codex.
  const failedByQuota = agent === 'codex'
    && last?.role === 'assistant'
    && last.agent === 'codex'
    && last.status === 'failed'
    && (normalizeError(last.error ?? '', 'codex').kind === 'usageLimit' || /\bcuota\b/i.test(last.error ?? '') || (!!key && verified === key));
  const selectable = failedByQuota && !!official && !!providerAccountId && official.data.ordinaryUsageAllowed === false
    && !!window && !!blockedUntil && completeCodexReading(official.data, Date.now())
    && !!key && verified === key && !running && !consumedTurns.has(turn);
  const statusText = status === 'waiting' ? tr('Esperando confirmación oficial de la cuota…')
    : status === 'unconfirmed' ? tr('No se confirmó la recuperación tras reintentar la consulta.')
      : status === 'sendUnconfirmed' ? tr('El envío de «Continúa» no se confirmó. Revisa el último turno.')
        : status === 'unavailable' ? tr('La solicitud de continuación ya no está disponible.') : null;
  const baseTitle = window
    ? (window.scope !== 'specific' && window.windowDurationMins === 300
      ? tr('Cuota de cinco horas agotada')
      : tr('Cuota agotada: {window}', { window: agent === 'codex' ? relabelWindow(window).label : window.label }))
    : null;
  const renewal = window ? renewalLabel(window.exhausted?.resetsAt ?? window.resetsAt) : null;
  const title = baseTitle && renewal ? `${baseTitle} · ${renewal}` : baseTitle;
  return <div className="composer-notice chat-quota-notice">
    {title && <strong>{title}</strong>}
    {(selectable || (armed && !invalid)) ? (
      <label>
        <input type="checkbox" checked={!!armed && !invalid} onChange={(event) => {
          setFollowUp(null);
          setArmed(event.currentTarget.checked && blockedUntil && providerAccountId && official
            ? { key, until: blockedUntil, after: official.observation, providerAccountId } : null);
        }} /> {tr('Enviar «Continúa» una vez al confirmarse la recuperación')}
      </label>
    ) : failedByQuota && !statusText && <span>{tr('Continuación automática no disponible para este turno.')}</span>}
    {statusText && <span role="status">{statusText}</span>}
  </div>;
}
