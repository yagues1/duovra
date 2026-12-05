import { useEffect, useRef, useState } from 'react';
import { useQuota } from '../../state/quota';
import { permissionsFor } from '../../lib/permissions';
import { canDispatch, speedFor, useStore, workModeFor } from '../../state/store';
import { codexRecoveryConfirmed } from '../../lib/quota';
import { api } from '../../lib/ipc';
import { useClaudeQuota } from '../../hooks/useClaudeQuota';
import { tr } from '../../i18n';
import type { Conversation, Message } from '../../lib/types';

export function QuotaNotice({ conversation, last }: { conversation: Conversation; last?: Message }) {
  const prefs = useStore((s) => s.prefs[conversation.id]);
  const agent = prefs?.agent ?? conversation.lastAgent;
  const codex = useQuota((s) => s.codex);
  const claude = useClaudeQuota();
  const account = useStore((s) => (s.settings['accounts.active.codex'] as string | null) || null);
  const switching = useStore((s) => !!s.accountChanges.codex);
  const running = useStore((s) => !!s.runs[conversation.id]);
  const signature = useStore((s) => {
    const current = s.prefs[conversation.id];
    if (!current || current.agent !== 'codex' || !canDispatch(current, s.catalogs.codex)) return '';
    return JSON.stringify([current, permissionsFor(conversation, 'codex', s.settings),
      speedFor(current, s.catalogs.codex, s.settings), workModeFor(conversation, 'codex'), conversation.worktreeId]);
  });
  const window = (agent === 'claude' ? claude.windows : codex.accountId === account && !switching ? codex.windows : [])
    .find((w) => w.windowDurationMins === 300 && w.remaining === 0);
  const providerAccountId = typeof codex.data?.accountId === 'string' ? codex.data.accountId : null;
  const blockedUntil = window?.resetsAt;
  const eligible = agent === 'codex' && account && !switching && signature && last?.agent === 'codex' && last.status === 'failed';
  const [verified, setVerified] = useState('');
  const key = eligible ? JSON.stringify([conversation.id, account, last.id, signature]) : '';
  const [armed, setArmed] = useState<{ key: string; until: number; epoch: number; providerAccountId: string } | null>(null);
  const consumed = useRef(new Set<string>());
  useEffect(() => {
    if (!key || !last || !blockedUntil || verified === key) return;
    let live = true;
    void api.runInsights(last.id).then((value) => {
      const turn = value?.details as Record<string, unknown> | undefined;
      if (live && turn?.usageLimitExceeded === true && turn.accountId === account && typeof turn.sessionId === 'string' && typeof turn.quotaIdentity === 'string') setVerified(key);
    }, () => undefined);
    return () => { live = false; };
  }, [key, last, account, verified, blockedUntil]);

  useEffect(() => {
    if (!armed || !account) return;
    if (key !== armed.key || running || providerAccountId && providerAccountId !== armed.providerAccountId) { setArmed(null); return; }
    if (codex.accountId !== account || codex.epoch <= armed.epoch || codex.error
      || !codexRecoveryConfirmed(codex.data, armed.until, Date.now(), armed.providerAccountId) || consumed.current.has(key) || !last) return;
    consumed.current.add(key);
    setArmed(null);
    void useStore.getState().send(conversation.id, 'Contin\u00faa', [], {
      continuation: { accountId: account, messageId: last.id, blockedUntil: armed.until, providerAccountId: armed.providerAccountId },
    });
  }, [armed, account, key, running, codex, last, providerAccountId, conversation.id]);

  useEffect(() => {
    if (!armed || armed.key !== key || !account) return;
    // La hora estimada solo programa una lectura oficial.
    const delay = Math.min(2147483647, Math.max(0, armed.until * 1000 - Date.now()));
    const timer = globalThis.setTimeout(() => { void useQuota.getState().refreshCodex(account); }, delay);
    return () => globalThis.clearTimeout(timer);
  }, [armed, key, account]);

  if (!window && !armed) return null;
  const selectable = !!providerAccountId && codex.data?.ordinaryUsageAllowed === false && !!blockedUntil && !!key && verified === key && !running && !consumed.current.has(key);
  return <div className="composer-notice chat-quota-notice">
    <strong>{tr('Cuota de cinco horas agotada')}</strong>
    {(selectable || armed) ? (
      <label>
        <input type="checkbox" checked={!!armed} onChange={(event) => {
          setArmed(event.currentTarget.checked && blockedUntil && providerAccountId ? { key, until: blockedUntil, epoch: codex.epoch, providerAccountId } : null);
        }} /> {tr('Enviar «Continúa» una vez al confirmarse la recuperación')}
      </label>
    ) : <span>{tr('Continuación automática no disponible para este turno.')}</span>}
  </div>;
}
