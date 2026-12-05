import { create } from 'zustand';
import { mergeCodexWindows, type QuotaWindowView } from '../lib/quota';
import { api, errorText } from '../lib/ipc';

/**
 * Última lectura de la cuota de Codex compartida por el Dock y Ajustes (1.0.15). Las fuentes son las
 * que Duovra ya usaba: `codex_rate_limits` (account/rateLimits/read) y la notificación
 * `account/rateLimits/updated` que llega durante un turno. Sin sondeo: se lee al iniciar, al cambiar
 * de cuenta y cuando el usuario lo pide.
 */
interface CodexQuota {
  data: Record<string, unknown> | null;
  windows: QuotaWindowView[];
  error: string | null;
  loading: boolean;
  /** Cuenta para la que se leyó (`null` = configuración predeterminada de Codex). */
  accountId: string | null;
  receivedAt: number | null;
  epoch: number;
}

interface QuotaStore {
  codex: CodexQuota;
  claude: { accountId: string | null; loading: boolean; status: string | null; epoch: number };
  refreshClaude: () => Promise<void>;
  refreshCodex: (accountId: string | null) => Promise<void>;
  /** Publica una lectura hecha por otra vista (Ajustes) para no repetir la consulta. */
  publishCodex: (accountId: string | null, value: Record<string, unknown> | { error: string }) => void;
  applyCodexEvent: (accountId: string | null, data: unknown) => void;
  resetCodex: (accountId: string | null) => void;
}

let claudePending: Promise<{ status: string }> | null = null;

const EMPTY: CodexQuota = { data: null, windows: [], error: null, loading: false, accountId: null, receivedAt: null, epoch: 0 };

const codexHistory = new Map<string | null, QuotaWindowView[]>();
const codexIdentities = new Map<string | null, string>();
function codexReading(accountId: string | null, data: Record<string, unknown>, epoch: number): CodexQuota {
  const receivedAt = Date.now();
  const identity = typeof data.accountId === 'string' && data.accountId ? data.accountId : null;
  const previousIdentity = codexIdentities.get(accountId);
  let previous = codexHistory.get(accountId) ?? [];
  if (identity) {
    if (previousIdentity && previousIdentity !== identity) previous = [];
    codexIdentities.set(accountId, identity);
  }
  const windows = mergeCodexWindows(previous, previousIdentity && !identity ? null : data, receivedAt);
  codexHistory.set(accountId, windows);
  return { data, windows, error: null, loading: false, accountId, receivedAt, epoch };
}

export const useQuota = create<QuotaStore>((set, get) => ({
  codex: EMPTY,
  claude: { accountId: null, loading: false, status: null, epoch: 0 },
  async refreshClaude() {
    const { useStore } = await import('./store');
    const accountId = (useStore.getState().settings['accounts.active.claude'] as string | null) || null;
    if (get().claude.loading) {
      if (get().claude.accountId === accountId) return;
      await claudePending?.catch(() => undefined);
      if (get().claude.loading && get().claude.accountId === accountId) return;
      if (((useStore.getState().settings['accounts.active.claude'] as string | null) || null) !== accountId) return;
    }
    const epoch = get().claude.epoch + 1;
    set({ claude: { accountId, loading: true, status: null, epoch } });
    try {
      const pending = api.claudeQuotaRefresh(); claudePending = pending;
      const result = await pending;
      if (get().claude.epoch !== epoch || ((useStore.getState().settings['accounts.active.claude'] as string | null) || null) !== accountId) return;
      set({ claude: { accountId, loading: false, status: result.status, epoch } });
      // Los datos se publican exclusivamente mediante el evento ordenado del backend.
    } catch { if (get().claude.epoch === epoch) set({ claude: { accountId, loading: false, status: 'failed', epoch } }); }
    finally { if (get().claude.epoch === epoch && get().claude.loading) set((s) => ({ claude: { ...s.claude, loading: false } })); }
  },
  async refreshCodex(accountId) {
    if (get().codex.loading && get().codex.accountId === accountId) return;
    const epoch = get().codex.epoch + 1;
    set((s) => ({ codex: { ...s.codex, loading: true, error: null, accountId, epoch, ...(s.codex.accountId === accountId ? {} : { data: null, receivedAt: null, windows: codexHistory.get(accountId) ?? [] }) } }));
    try {
      const data = await api.codexRateLimits(accountId);
      if (get().codex.epoch === epoch) set({ codex: codexReading(accountId, data, epoch) });
    } catch (e) {
      if (get().codex.epoch === epoch) set((s) => ({ codex: { ...s.codex, loading: false, error: errorText(e) } }));
    }
  },
  publishCodex(accountId, value) {
    const epoch = get().codex.epoch + 1;
    set({ codex: 'error' in value && typeof value.error === 'string'
      ? { ...(get().codex.accountId === accountId ? get().codex : EMPTY), windows: codexHistory.get(accountId) ?? [], accountId, loading: false, error: value.error, epoch }
      : codexReading(accountId, value, epoch) });
  },
  applyCodexEvent(accountId, data) {
    if (!data || typeof data !== 'object' || get().codex.accountId !== accountId) return;
    set({ codex: codexReading(accountId, data as Record<string, unknown>, get().codex.epoch + 1) });
  },
  resetCodex(accountId) {
    set((s) => ({ codex: { ...EMPTY, accountId, windows: codexHistory.get(accountId) ?? [], epoch: s.codex.epoch + 1 } }));
  },
}));
