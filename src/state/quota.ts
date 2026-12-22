import { create } from 'zustand';
import { codexEvent, codexLimitWindows, codexWindows, completeCodexReading, mergeCodexWindows, olderCodexCycle, type QuotaWindowView } from '../lib/quota';
import { api, errorText } from '../lib/ipc';
import type { AgentId } from '../lib/types';
// Import circular (store ↔ quota): ambos módulos solo se usan dentro de funciones, nunca al evaluarse.
import { useStore } from './store';

export const QUOTA_TIMEOUT_MS = 5000;
/** `agy` puede tardar hasta 20 s por variante (1.0.24); el backend limita y serializa sus procesos. */
export const GOOGLE_QUOTA_TIMEOUT_MS = 45_000;
/** Fallo pasajero (servicio 503/429, timeout o red): la última lectura válida se conserva sin aviso. */
export function transientQuotaError(error: unknown): boolean {
  return /\b(?:503|429)\b|timeout|tiempo de espera|no respondió|temporal|temporary|network|\bred\b|unavailable|resource_exhausted|econn/i.test(errorText(error));
}
const AUTO_REFRESH_COOLDOWN_MS = 10_000;
const lastAutoRefreshAt = new Map<AgentId, number>();

export function resetQuotaThrottleForTests(): void {
  lastAutoRefreshAt.clear();
}

export async function withTimeout<T>(promise: Promise<T>, ms = QUOTA_TIMEOUT_MS, label = 'Quota timeout'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Última lectura de la cuota de Codex compartida por el Dock y Ajustes (1.0.15). Las fuentes son
 * `codex_rate_limits` (account/rateLimits/read) y la notificación `account/rateLimits/updated` que
 * llega durante un turno. Desde 1.0.21 el planificador `quotaAuto.ts` decide cuándo se lee
 * (inicio, fin de turno, foco y sondeo visible); los fallos automáticos conservan la última lectura.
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
  /** Resuelve `true` si hay una lectura válida (o ya había otra consulta en curso). */
  refreshGoogle: (manual?: boolean) => Promise<boolean>;
  publishGoogle: (data: unknown) => void;
  claude: { accountId: string | null; loading: boolean; status: string | null; epoch: number };
  /** `manual` (botón) ignora el backoff del backend y muestra el giro; la lectura automática no. */
  refreshClaude: (manual?: boolean) => Promise<boolean>;
  /** `silent`: un fallo con datos previos no se muestra como error (se reintenta en segundo plano). */
  refreshCodex: (accountId: string | null, opts?: { silent?: boolean }) => Promise<boolean>;
  /** Hidrata la última lectura persistida de Codex (SWR) con su hora real de recepción. */
  hydrateCodex: (accountId: string | null, data: unknown, receivedAt: number) => void;
  /** Publica una lectura hecha por otra vista (Ajustes) para no repetir la consulta. */
  publishCodex: (accountId: string | null, value: Record<string, unknown> | { error: string }) => void;
  applyCodexEvent: (accountId: string | null, data: unknown) => void;
  resetCodex: (accountId: string | null) => void;
  refreshAll: (manual?: boolean, timeoutMs?: number) => Promise<void>;
  refreshForAgent: (agent: AgentId, opts?: { manual?: boolean; force?: boolean }) => Promise<boolean>;
}

let claudePending: Promise<{ status: string }> | null = null;
/** Estados del sondeo de Claude que no son un fallo visible: la lectura anterior sigue siendo válida. */
const CLAUDE_TRANSIENT = new Set(['busy', 'cancelled', 'failed']);
const MIN_SPIN_MS = 600;

const EMPTY: CodexQuota = {
  data: null, windows: [], error: null, loading: false, accountId: null,
  providerAccountId: null, official: null, generation: 0,
};

const codexHistory = new Map<string | null, { windows: QuotaWindowView[]; providerAccountId: string | null }>();
let observation = 0;
let codexPending: { accountId: string | null; generation: number; promise: Promise<boolean> } | undefined;

function accountView(accountId: string | null, generation: number): CodexQuota {
  return { ...EMPTY, ...codexHistory.get(accountId), accountId, generation };
}

function codexReading(current: CodexQuota, data: Record<string, unknown>, official: boolean, observed: number, now = Date.now()): CodexQuota {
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

let googlePending: Promise<boolean> | null = null;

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
        const data = await withTimeout(api.googleQuotaRefresh(manual), GOOGLE_QUOTA_TIMEOUT_MS, 'Google quota timeout');
        if (manual) await new Promise((resolve) => setTimeout(resolve, Math.max(0, MIN_SPIN_MS - (Date.now() - started))));
        set({ google: { data, error: null, loading: false } });
        if (data && typeof data === 'object') {
          useStore.setState((st) => ({ settings: { ...st.settings, 'quota.google': data } }));
        }
        return true;
      } catch (e) {
        // Con datos previos, un fallo automático o pasajero conserva la última lectura (con su hora) sin
        // convertirla en error; el planificador reintenta con espera creciente.
        set((s) => ({ google: { ...s.google, loading: false, error: s.google.data && (!manual || transientQuotaError(e)) ? s.google.error : errorText(e) } }));
        return false;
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
    const accountId = (useStore.getState().settings['accounts.active.claude'] as string | null) || null;
    if (get().claude.loading) {
      if (get().claude.accountId === accountId) return true;
      await claudePending?.catch(() => undefined);
      if (get().claude.loading && get().claude.accountId === accountId) return true;
      if (((useStore.getState().settings['accounts.active.claude'] as string | null) || null) !== accountId) return true;
    }
    const stored = useStore.getState().settings['quota.claude'] as Record<string, unknown> | undefined;
    // Con una lectura válida de esta cuenta, un fallo automático no sustituye su estado: se reintenta.
    const silent = !manual && !!stored?.[accountId ?? 'default'];
    const epoch = get().claude.epoch + 1;
    // La actualización es «in-place»: el estado anterior de la misma cuenta se conserva mientras se consulta,
    // de modo que la tarjeta no cambia de contenido ni de tamaño. Otra cuenta no hereda el estado.
    const previous = get().claude.accountId === accountId ? get().claude.status : null;
    set({ claude: { accountId, loading: true, status: previous, epoch } });
    try {
      const started = Date.now();
      const pending = withTimeout(api.claudeQuotaRefresh(manual), QUOTA_TIMEOUT_MS, 'Claude quota timeout');
      claudePending = pending;
      const result = await pending;
      // El giro es visible al menos MIN_SPIN_MS aunque el backend responda al instante (busy, backoff…).
      if (manual) await new Promise((resolve) => setTimeout(resolve, Math.max(0, MIN_SPIN_MS - (Date.now() - started))));
      if (get().claude.epoch !== epoch || ((useStore.getState().settings['accounts.active.claude'] as string | null) || null) !== accountId) return true;
      const ok = result.status === 'fresh';
      const status = !ok && silent && CLAUDE_TRANSIENT.has(result.status) ? previous : result.status;
      set({ claude: { accountId, loading: false, status, epoch } });
      // Los datos se publican exclusivamente mediante el evento ordenado del backend.
      return ok;
    } catch {
      if (get().claude.epoch === epoch) set({ claude: { accountId, loading: false, status: silent ? previous : 'failed', epoch } });
      return false;
    }
    finally { if (get().claude.epoch === epoch && get().claude.loading) set((s) => ({ claude: { ...s.claude, loading: false } })); }
  },
  refreshCodex(accountId, opts = {}) {
    const current = get().codex;
    if (codexPending?.accountId === accountId && codexPending.generation === current.generation) return codexPending.promise;
    const generation = current.generation + 1;
    const observed = ++observation;
    // Publica la promesa antes de notificar a las vistas para que puedan compartir la consulta.
    const promise = Promise.resolve().then(async () => {
      try {
        const data = await withTimeout(api.codexRateLimits(accountId), QUOTA_TIMEOUT_MS, 'Codex quota timeout');
        if (get().codex.generation === generation) {
          set({ codex: { ...codexReading(get().codex, data, true, observed), loading: false } });
        }
        return true;
      } catch (e) {
        if (get().codex.generation === generation) {
          set((s) => ({ codex: { ...s.codex, loading: false, error: opts.silent && s.codex.windows.length ? s.codex.error : errorText(e) } }));
        }
        return false;
      } finally {
        if (codexPending?.promise === promise) codexPending = undefined;
      }
    });
    codexPending = { accountId, generation, promise };
    const base = current.accountId === accountId ? current : accountView(accountId, generation);
    set({ codex: { ...base, generation, loading: true, error: opts.silent ? base.error : null } });
    return promise;
  },
  hydrateCodex(accountId, data, receivedAt) {
    const current = get().codex;
    if (current.accountId !== accountId && current.accountId !== null) return;
    if (current.windows.length || !data || typeof data !== 'object' || !codexWindows(data).length) return;
    const base = current.accountId === accountId ? current : accountView(accountId, current.generation);
    set({ codex: { ...codexReading(base, data as Record<string, unknown>, true, ++observation, receivedAt), loading: current.loading } });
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
    const event = codexEvent(data, current.official?.data ?? current.data);
    if (current.accountId !== accountId || !codexWindows(event).length && !codexLimitWindows(event).length) return;
    set({ codex: codexReading(current, event as Record<string, unknown>, false, ++observation) });
  },
  resetCodex(accountId) {
    set((s) => ({ codex: accountView(accountId, s.codex.generation + 1) }));
  },
  async refreshAll(manual = false, timeoutMs = QUOTA_TIMEOUT_MS) {
    const settings = useStore.getState().settings;
    const codexAccount = (settings['accounts.active.codex'] as string | null | undefined) || null;
    try {
      const swr = await withTimeout(api.quotaRefreshAll(manual, codexAccount), timeoutMs, 'Quota SWR timeout');
      const cached = swr?.cached;
      if (cached && typeof cached === 'object') {
        if (cached.claude && typeof cached.claude === 'object') {
          useStore.setState((st) => ({
            settings: st.settings['quota.claude'] ? st.settings : { ...st.settings, 'quota.claude': cached.claude },
          }));
        }
        if (cached.google && typeof cached.google === 'object') {
          if (!get().google.data) get().publishGoogle(cached.google);
          useStore.setState((st) => ({
            settings: st.settings['quota.google'] ? st.settings : { ...st.settings, 'quota.google': cached.google },
          }));
        }
        if (cached.codex && typeof cached.codex === 'object' && get().codex.windows.length === 0) {
          get().applyCodexEvent(codexAccount, cached.codex);
        }
      }
      if (swr?.refreshing === true) return;
    } catch {
      // Fallback directo en paralelo si `quota_refresh_all` no está disponible.
    }
    await Promise.allSettled([
      withTimeout(get().refreshClaude(manual), timeoutMs, 'Claude quota timeout'),
      withTimeout(get().refreshCodex(codexAccount), timeoutMs, 'Codex quota timeout'),
      withTimeout(get().refreshGoogle(manual), timeoutMs, 'Google quota timeout'),
    ]);
  },
  async refreshForAgent(agent, opts = {}) {
    const manual = !!opts.manual;
    const force = !!opts.force || manual;
    const now = Date.now();
    const last = lastAutoRefreshAt.get(agent) ?? 0;
    if (!force && now - last < AUTO_REFRESH_COOLDOWN_MS) return true;
    lastAutoRefreshAt.set(agent, now);
    if (agent === 'claude') return get().refreshClaude(manual);
    if (agent === 'google') return get().refreshGoogle(manual);
    const codexAccount = (useStore.getState().settings['accounts.active.codex'] as string | null | undefined) || null;
    return get().refreshCodex(codexAccount, { silent: !manual });
  },
}));
