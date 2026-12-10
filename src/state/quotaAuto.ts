/**
 * Refresco automático de cuotas (1.0.21). Sustituye los sondeos sueltos (Claude cada 5 min; Codex y
 * Google solo al iniciar) por un único planificador:
 *
 * - Inicio: la última lectura persistida se muestra al instante (SWR) y se revalida en silencio.
 * - Fin de turno: refresco con debounce de `TURN_DEBOUNCE_MS` cuando un agente termina o se aborta.
 * - Foco: al volver a la ventana se refresca si la lectura más antigua supera `FOCUS_STALE_MS`.
 * - Sondeo: cada `POLL_MS` mientras la ventana está visible y activa; se pausa minimizada o en segundo plano.
 *
 * Cada proveedor se consulta por separado y en paralelo, con su propio timeout (ver `quota.ts`), de
 * modo que uno lento no retrasa a los demás. Un fallo automático conserva el último valor válido y
 * programa reintentos silenciosos (`RETRY_MS`). El clic en un orbe fuerza la lectura sin debounce.
 */
import type { AgentId } from '../lib/types';
import { subscribeWindowPresence } from '../lib/windowPresence';
import { useQuota } from './quota';
import { useStore } from './store';

export const POLL_MS = 45_000;
export const FOCUS_STALE_MS = 15_000;
export const TURN_DEBOUNCE_MS = 1_500;
/** Reintentos silenciosos tras un fallo automático; después se espera al siguiente disparador. */
export const RETRY_MS = [4_000, 12_000] as const;
/** Google (1.0.24): backoff exponencial 5 s → 15 s → 45 s con ±20 % de jitter; el manual no espera. */
export const GOOGLE_RETRY_MS = [5_000, 15_000, 45_000] as const;
export const RETRY_JITTER = 0.2;

export function retryDelay(agent: AgentId, attempt: number, random = Math.random): number | undefined {
  const base = agent === 'google' ? GOOGLE_RETRY_MS[attempt] : RETRY_MS[attempt];
  if (base == null) return undefined;
  return agent === 'google' ? Math.round(base * (1 - RETRY_JITTER + random() * 2 * RETRY_JITTER)) : base;
}

/** Turno de Google en curso: el sondeo no lanza otro `agy` mientras trabaja. */
function googleTurnActive(): boolean {
  return Object.values(useStore.getState().runs).some((run) => run?.agent === 'google' && !run.persistencePending);
}

const AGENTS: readonly AgentId[] = ['claude', 'codex', 'google'];

const turnTimers = new Map<AgentId, ReturnType<typeof setTimeout>>();
const retryTimers = new Map<AgentId, { timer: ReturnType<typeof setTimeout>; attempt: number }>();
let pollTimer: ReturnType<typeof setInterval> | undefined;
let stopPresence: (() => void) | undefined;
let visible = false;
let started = false;

const activeAccount = (agent: AgentId) => (useStore.getState().settings[`accounts.active.${agent}`] as string | null | undefined) || null;

/** Momento (ms) de la última lectura válida de un proveedor para la cuenta activa, o `null`. */
export function quotaUpdatedAt(agent: AgentId): number | null {
  const settings = useStore.getState().settings;
  if (agent === 'claude') {
    const stored = settings['quota.claude'] as Record<string, { receivedAt?: number }> | undefined;
    const at = stored?.[activeAccount('claude') ?? 'default']?.receivedAt;
    return typeof at === 'number' ? at : null;
  }
  if (agent === 'google') {
    const data = useQuota.getState().google.data ?? settings['quota.google'];
    const at = data && typeof data === 'object' ? (data as { receivedAt?: unknown }).receivedAt : null;
    return typeof at === 'number' ? at : null;
  }
  const codex = useQuota.getState().codex;
  if (codex.accountId !== activeAccount('codex')) return null;
  const times = codex.windows.map((w) => w.receivedAt).filter((t): t is number => typeof t === 'number');
  return times.length ? Math.max(...times) : null;
}

/** Proveedores que merece la pena consultar: instalados, o con una lectura previa que revalidar. */
function eligible(agent: AgentId): boolean {
  const state = useStore.getState();
  if (state.accountChanges[agent]) return false;
  const detected = state.detection?.find((d) => d.agent === agent);
  if (!state.detection || detected?.installed) return true;
  return quotaUpdatedAt(agent) != null;
}

function clearRetry(agent: AgentId) {
  const pending = retryTimers.get(agent);
  if (pending) clearTimeout(pending.timer);
  retryTimers.delete(agent);
}

function scheduleRetry(agent: AgentId, attempt: number) {
  clearRetry(agent);
  const delay = retryDelay(agent, attempt);
  if (delay == null) return;
  retryTimers.set(agent, { attempt, timer: setTimeout(() => {
    retryTimers.delete(agent);
    void run(agent, false, attempt + 1);
  }, delay) });
}

async function run(agent: AgentId, manual: boolean, attempt = 0): Promise<boolean> {
  if (!manual && !eligible(agent)) return true;
  // Se pospone: al terminar el turno `scheduleTurnRefresh` vuelve a leer la cuota.
  if (!manual && agent === 'google' && googleTurnActive()) return true;
  let ok = false;
  try {
    ok = await useQuota.getState().refreshForAgent(agent, { force: true, manual });
  } catch {
    ok = false;
  }
  if (ok) clearRetry(agent);
  // Un fallo manual ya se muestra en la tarjeta; el automático se reintenta sin avisar.
  else if (!manual) scheduleRetry(agent, attempt);
  return ok;
}

/** Consulta en paralelo los proveedores elegibles; ninguno espera al otro. */
export function refreshAllProviders(): Promise<boolean[]> {
  return Promise.all(AGENTS.map((agent) => run(agent, false)));
}

/** Fin (o aborto) de un turno: el consumo acaba de cambiar. Varios finales seguidos se agrupan. */
export function scheduleTurnRefresh(agent: AgentId, delay = TURN_DEBOUNCE_MS): void {
  const previous = turnTimers.get(agent);
  if (previous) clearTimeout(previous);
  turnTimers.set(agent, setTimeout(() => {
    turnTimers.delete(agent);
    void run(agent, false);
  }, delay));
}

/** Clic en el orbe o en «Actualizar»: lectura inmediata que ignora debounce y reintentos pendientes. */
export function forceQuotaRefresh(agent: AgentId): Promise<boolean> {
  // Durante un cambio de cuenta la lectura pertenecería a otra identidad.
  if (useStore.getState().accountChanges[agent]) return Promise.resolve(false);
  const pending = turnTimers.get(agent);
  if (pending) clearTimeout(pending);
  turnTimers.delete(agent);
  clearRetry(agent);
  return run(agent, true);
}

/** Hidrata Codex desde la última lectura persistida (Claude y Google ya llegan con los ajustes). */
function hydrateCodex() {
  const state = useStore.getState();
  const account = activeAccount('codex');
  const key = (account && state.accounts.find((a) => a.id === account)?.configDir) || 'default';
  const cache = state.settings['quota.codex'] as Record<string, { receivedAt?: number; data?: unknown }> | undefined;
  const entry = cache?.[key];
  if (entry?.data && typeof entry.receivedAt === 'number') useQuota.getState().hydrateCodex(account, entry.data, entry.receivedAt);
}

function stalest(): number {
  let oldest = Infinity;
  for (const agent of AGENTS) {
    if (!eligible(agent)) continue;
    oldest = Math.min(oldest, quotaUpdatedAt(agent) ?? 0);
  }
  return oldest === Infinity ? Date.now() : oldest;
}

function stopPolling() {
  if (pollTimer !== undefined) clearInterval(pollTimer);
  pollTimer = undefined;
}

function onPresence(next: boolean) {
  const was = visible;
  visible = next;
  if (!next) return stopPolling();
  if (pollTimer === undefined) pollTimer = setInterval(() => void refreshAllProviders(), POLL_MS);
  // Recuperar el foco con lecturas viejas: se revalida al momento.
  if (!was && Date.now() - stalest() > FOCUS_STALE_MS) void refreshAllProviders();
}

/** Arranca el planificador una sola vez (al estar la app lista). Devuelve la función de parada. */
export function startQuotaAutoRefresh(): () => void {
  if (started) return stopQuotaAutoRefresh;
  started = true;
  hydrateCodex();
  // La primera notificación de presencia lanza la revalidación inicial si la ventana está visible.
  visible = false;
  stopPresence = subscribeWindowPresence(onPresence);
  if (!visible) void refreshAllProviders();
  return stopQuotaAutoRefresh;
}

export function stopQuotaAutoRefresh(): void {
  started = false;
  stopPresence?.();
  stopPresence = undefined;
  stopPolling();
  for (const timer of turnTimers.values()) clearTimeout(timer);
  turnTimers.clear();
  for (const agent of [...retryTimers.keys()]) clearRetry(agent);
  visible = false;
}

