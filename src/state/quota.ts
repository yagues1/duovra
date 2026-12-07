import { create } from 'zustand';
import { codexWindows, completeCodexReading, mergeCodexWindows, olderCodexCycle, type QuotaWindowView } from '../lib/quota';
import { api, errorText } from '../lib/ipc';

/**
 * Última lectura de la cuota de Codex compartida por el Dock y Ajustes (1.0.15). Las fuentes son las
 * que Duovra ya usaba: `codex_rate_limits` (account/rateLimits/read) y la notificación
 * `account/rateLimits/updated` que llega durante un turno. Sin sondeo: se lee al iniciar, al cambiar
 * de cuenta, manualmente o durante el seguimiento acotado de una continuación autorizada.
 */
interface CodexQuota {
  data: Record<string, unknown> | null;
  windows: QuotaWindowView[];
  error: string | null;
  loading: boolean;
  /** Cuenta para la que se leyó (`null` = configuración predeterminada de Codex). */
  accountId: string | null;
  providerAccountId: string | null;
  official: { data: Record<string, unknown>; observation: number } | null;
  generation: number;
}

/** Cuota de Google (`agy usage --json`): lectura explícita, sin turnos. Se conserva durante el refresco. */
interface GoogleQuota { data: Record<string, unknown> | null; error: string | null; loading: boolean }

interface QuotaStore {
  codex: CodexQuota;
  google: GoogleQuota;
  refreshGoogle: (manual?: boolean) => Promise<void>;
  publishGoogle: (data: unknown) => void;
  claude: { accountId: string | null; loading: boolean; status: string | null; epoch: number };
  /** `manual` (botón) ignora el backoff del backend y muestra el giro; la lectura automática no. */
  refreshClaude: (manual?: boolean) => Promise<void>;
  refreshCodex: (accountId: string | null) => Promise<void>;
  /** Publica una lectura hecha por otra vista (Ajustes) para no repetir la consulta. */
  publishCodex: (accountId: string | null, value: Record<string, unknown> | { error: string }) => void;
  applyCodexEvent: (accountId: string | null, data: unknown) => void;
  resetCodex: (accountId: string | null) => void;
}

let claudePending: Promise<{ status: string }> | null = null;
const MIN_SPIN_MS = 600;

const EMPTY: CodexQuota = {
  data: null, windows: [], error: null, loading: false, accountId: null,
  providerAccountId: null, official: null, generation: 0,
};

const codexHistory = new Map<string | null, { windows: QuotaWindowView[]; providerAccountId: string | null }>();
let observation = 0;
let codexPending: { accountId: string | null; generation: number; promise: Promise<void> } | undefined;

function accountView(accountId: string | null, generation: number): CodexQuota {
  return { ...EMPTY, ...codexHistory.get(accountId), accountId, generation };
}

function codexReading(current: CodexQuota, data: Record<string, unknown>, official: boolean, observed: number): CodexQuota {
  const now = Date.now();
  const identity = typeof data.accountId === 'string' && data.accountId ? data.accountId : null;
  const differentIdentity = !!identity && !!current.providerAccountId && identity !== current.providerAccountId;
  const complete = official && completeCodexReading(data, now);
  if (!official && differentIdentity) return current;
  const previous = official && differentIdentity ? [] : current.windows;
  // Una respuesta de otro ciclo anterior no reemplaza la confirmación ni la identidad vigente.
  if (official && !differentIdentity && olderCodexCycle(data, codexWindows(current.official?.data))) return current;
  const windows = mergeCodexWindows(previous, data, now, { official: complete, observed, partial: !official });
  const providerAccountId = official ? identity ?? current.providerAccountId : current.providerAccountId;
  codexHistory.set(current.accountId, { windows, providerAccountId });
  return {
    ...current, windows, providerAccountId,
    data: official && (identity || !current.providerAccountId) ? data : current.data,
    official: complete ? { data, observation: observed } : differentIdentity ? null : current.official,
  };
}

let googlePending: Promise<void> | null = null;

export const useQuota = create<QuotaStore>((set, get) => ({
  codex: EMPTY,
  google: { data: null, error: null, loading: false },
  refreshGoogle(manual = false) {
    if (googlePending) return googlePending;
    // In-place: los datos anteriores siguen visibles mientras se consulta (tarjeta de tamaño estable).
    set((s) => ({ google: { ...s.google, loading: true, error: null } }));
    const started = Date.now();
    googlePending = (async () => {
      try {
        const data = await api.googleQuotaRefresh();
        if (manual) await new Promise((resolve) => setTimeout(resolve, Math.max(0, MIN_SPIN_MS - (Date.now() - started))));
        set({ google: { data, error: null, loading: false } });
        if (data && typeof data === 'object') {
          void import('./store').then(({ useStore }) => {
            useStore.setState((st) => ({ settings: { ...st.settings, 'quota.google': data } }));
          });
        }
      } catch (e) {
        set((s) => ({ google: { ...s.google, loading: false, error: errorText(e) } }));
      } finally {
        googlePending = null;
      }
    })();
    return googlePending;
  },
  publishGoogle(data) {
    if (data && typeof data === 'object') set((s) => ({ google: { ...s.google, data: data as Record<string, unknown>, error: null } }));
  },
  claude: { accountId: null, loading: false, status: null, epoch: 0 },
  async refreshClaude(manual = false) {
    const { useStore } = await import('./store');
    const accountId = (useStore.getState().settings['accounts.active.claude'] as string | null) || null;
    if (get().claude.loading) {
      if (get().claude.accountId === accountId) return;
      await claudePending?.catch(() => undefined);
      if (get().claude.loading && get().claude.accountId === accountId) return;
      if (((useStore.getState().settings['accounts.active.claude'] as string | null) || null) !== accountId) return;
    }
    const epoch = get().claude.epoch + 1;
    // La actualización es «in-place»: el estado anterior de la misma cuenta se conserva mientras se consulta,
    // de modo que la tarjeta no cambia de contenido ni de tamaño. Otra cuenta no hereda el estado.
    const previous = get().claude.accountId === accountId ? get().claude.status : null;
    set({ claude: { accountId, loading: true, status: previous, epoch } });
    try {
      const started = Date.now();
      const pending = api.claudeQuotaRefresh(manual); claudePending = pending;
      const result = await pending;
      // El giro es visible al menos MIN_SPIN_MS aunque el backend responda al instante (busy, backoff…).
      if (manual) await new Promise((resolve) => setTimeout(resolve, Math.max(0, MIN_SPIN_MS - (Date.now() - started))));
      if (get().claude.epoch !== epoch || ((useStore.getState().settings['accounts.active.claude'] as string | null) || null) !== accountId) return;
      set({ claude: { accountId, loading: false, status: result.status, epoch } });
      // Los datos se publican exclusivamente mediante el evento ordenado del backend.
    } catch { if (get().claude.epoch === epoch) set({ claude: { accountId, loading: false, status: 'failed', epoch } }); }
    finally { if (get().claude.epoch === epoch && get().claude.loading) set((s) => ({ claude: { ...s.claude, loading: false } })); }
  },
  refreshCodex(accountId) {
    const current = get().codex;
    if (codexPending?.accountId === accountId && codexPending.generation === current.generation) return codexPending.promise;
    const generation = current.generation + 1;
    const observed = ++observation;
    // Publica la promesa antes de notificar a las vistas para que puedan compartir la consulta.
    const promise = Promise.resolve().then(async () => {
      try {
        const data = await api.codexRateLimits(accountId);
        if (get().codex.generation === generation) {
          set({ codex: { ...codexReading(get().codex, data, true, observed), loading: false } });
        }
      } catch (e) {
        if (get().codex.generation === generation) set((s) => ({ codex: { ...s.codex, loading: false, error: errorText(e) } }));
      } finally {
        if (codexPending?.promise === promise) codexPending = undefined;
      }
    });
    codexPending = { accountId, generation, promise };
    set({ codex: { ...(current.accountId === accountId ? current : accountView(accountId, generation)), generation, loading: true, error: null } });
    return promise;
  },
  publishCodex(accountId, value) {
    const current = get().codex;
    const generation = current.generation + 1;
    const base = current.accountId === accountId ? current : accountView(accountId, generation);
    set({ codex: 'error' in value && typeof value.error === 'string'
      ? { ...base, loading: false, error: value.error, generation }
      : { ...codexReading(base, value, true, ++observation), loading: false, error: null, generation } });
  },
  applyCodexEvent(accountId, data) {
    const current = get().codex;
    if (current.accountId !== accountId || !codexWindows(data).length) return;
    set({ codex: codexReading(current, data as Record<string, unknown>, false, ++observation) });
  },
  resetCodex(accountId) {
    set((s) => ({ codex: accountView(accountId, s.codex.generation + 1) }));
  },
}));
