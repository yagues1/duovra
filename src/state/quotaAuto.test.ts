import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let presence: ((visible: boolean) => void) | undefined;
vi.mock('../lib/windowPresence', () => ({
  subscribeWindowPresence: (listener: (visible: boolean) => void) => {
    presence = listener;
    // Igual que el real: notifica el estado actual al suscribirse.
    listener(true);
    return () => { presence = undefined; };
  },
}));

import { api } from '../lib/ipc';
import { resetQuotaThrottleForTests, useQuota } from './quota';
import {
  FOCUS_STALE_MS, GOOGLE_RETRY_MS, POLL_MS, RETRY_MS, TURN_DEBOUNCE_MS, retryDelay,
  forceQuotaRefresh, quotaUpdatedAt, scheduleTurnRefresh, startQuotaAutoRefresh, stopQuotaAutoRefresh,
} from './quotaAuto';
import { useStore } from './store';

const initialQuota = useQuota.getState();
const initialStore = useStore.getState();
const installed = (['claude', 'codex', 'google'] as const).map((agent) => ({ agent, installed: true, path: null, version: '1' }));

let refresh: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  refresh = vi.fn(async () => true);
  useQuota.setState({ refreshForAgent: refresh as never });
  useStore.setState({ detection: installed as never, accountChanges: {} });
});

afterEach(() => {
  stopQuotaAutoRefresh();
  vi.useRealTimers();
  resetQuotaThrottleForTests();
  useQuota.setState(initialQuota);
  useStore.setState(initialStore);
  vi.restoreAllMocks();
});

const calls = (agent: string) => refresh.mock.calls.filter(([a]) => a === agent);

describe('planificador automático de cuotas (1.0.21)', () => {
  it('agrupa los finales de turno con debounce y refresca solo ese proveedor', async () => {
    scheduleTurnRefresh('codex');
    scheduleTurnRefresh('codex');
    await vi.advanceTimersByTimeAsync(TURN_DEBOUNCE_MS - 10);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);
    expect(calls('codex')).toHaveLength(1);
    expect(calls('codex')[0][1]).toMatchObject({ force: true, manual: false });
    expect(calls('claude')).toHaveLength(0);
  });

  it('el clic fuerza la lectura al instante e invalida el debounce pendiente', async () => {
    scheduleTurnRefresh('claude');
    await forceQuotaRefresh('claude');
    expect(calls('claude')).toHaveLength(1);
    expect(calls('claude')[0][1]).toMatchObject({ manual: true });
    await vi.advanceTimersByTimeAsync(TURN_DEBOUNCE_MS * 2);
    expect(calls('claude')).toHaveLength(1);
  });

  it('un fallo automático reintenta en silencio y se detiene tras los reintentos previstos', async () => {
    refresh.mockResolvedValue(false);
    scheduleTurnRefresh('google', 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('google')).toHaveLength(1);
    // 1.0.24: Google usa backoff exponencial con jitter (±20 %): 5 s → 15 s → 45 s.
    await vi.advanceTimersByTimeAsync(GOOGLE_RETRY_MS[0] * 1.2);
    expect(calls('google')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(GOOGLE_RETRY_MS[1] * 1.2);
    expect(calls('google')).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(GOOGLE_RETRY_MS[2] * 1.2);
    expect(calls('google')).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls('google')).toHaveLength(4);
  });

  it('los demás proveedores mantienen sus reintentos y el jitter de Google queda acotado', async () => {
    refresh.mockResolvedValue(false);
    scheduleTurnRefresh('codex', 0);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    expect(calls('codex')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(RETRY_MS[1]);
    expect(calls('codex')).toHaveLength(3);
    expect(retryDelay('google', 0, () => 0)).toBe(4_000);
    expect(retryDelay('google', 2, () => 1)).toBe(54_000);
    expect(retryDelay('google', 3)).toBeUndefined();
    expect(retryDelay('codex', 0, () => 0)).toBe(RETRY_MS[0]);
  });

  it('pospone el sondeo de Google mientras hay un turno de Google en curso; el manual no espera', async () => {
    useStore.setState({ runs: { c1: { agent: 'google', persistencePending: false } } } as never);
    scheduleTurnRefresh('google', 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls('google')).toHaveLength(0);
    await forceQuotaRefresh('google');
    expect(calls('google')).toHaveLength(1);
    useStore.setState({ runs: {} } as never);
  });

  it('sondea cada 45 s con la ventana visible y se pausa en segundo plano', async () => {
    // Lecturas recientes: la primera visibilidad no fuerza una revalidación inmediata.
    const now = Date.now();
    useStore.setState((s) => ({ settings: { ...s.settings, 'quota.claude': { default: { receivedAt: now, windows: {} } }, 'quota.google': { receivedAt: now, groups: [] } } }));
    useQuota.setState((s) => ({ codex: { ...s.codex, accountId: null, windows: [{ key: 'p', label: '5 h', usedPercent: 1, remaining: 99, resetsAt: null, windowDurationMins: 300, receivedAt: now }] } }));
    startQuotaAutoRefresh();
    expect(presence).toBeTypeOf('function');
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(refresh).toHaveBeenCalledTimes(3);
    presence!(false);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('al recuperar el foco revalida si la lectura más antigua supera el umbral', async () => {
    startQuotaAutoRefresh();
    presence!(false);
    await vi.advanceTimersByTimeAsync(0);
    refresh.mockClear();
    const old = Date.now() - FOCUS_STALE_MS - 1000;
    useStore.setState((s) => ({ settings: { ...s.settings, 'quota.claude': { default: { receivedAt: old, windows: {} } } } }));
    presence!(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('no consulta un proveedor no instalado sin lecturas previas ni durante un cambio de cuenta', async () => {
    useStore.setState({ detection: installed.map((d) => (d.agent === 'google' ? { ...d, installed: false } : d)) as never, accountChanges: { codex: 'x' } as never });
    scheduleTurnRefresh('google', 0);
    scheduleTurnRefresh('codex', 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).not.toHaveBeenCalled();
    expect(await forceQuotaRefresh('codex')).toBe(false);
  });

  it('hidrata Codex desde la caché persistida con su hora real (SWR)', () => {
    useQuota.setState(initialQuota);
    const at = Date.now() - 30_000;
    useStore.setState((s) => ({ settings: { ...s.settings, 'quota.codex': { default: { receivedAt: at, data: { rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: Math.round(Date.now() / 1000) + 3600 } } } } } } }));
    startQuotaAutoRefresh();
    expect(useQuota.getState().codex.windows.length).toBeGreaterThan(0);
    expect(quotaUpdatedAt('codex')).toBe(at);
  });
});

describe('fallos silenciosos conservan la última cuota válida', () => {
  beforeEach(() => { useQuota.setState(initialQuota); });

  it('Codex: un fallo automático con datos previos no muestra error ni borra ventanas', async () => {
    vi.useRealTimers();
    const window = { key: 'p', label: '5 h', usedPercent: 30, remaining: 70, resetsAt: null, windowDurationMins: 300, receivedAt: Date.now() };
    useQuota.setState((s) => ({ codex: { ...s.codex, accountId: null, windows: [window] } }));
    vi.spyOn(api, 'codexRateLimits').mockRejectedValue(new Error('timeout'));
    expect(await useQuota.getState().refreshCodex(null, { silent: true })).toBe(false);
    expect(useQuota.getState().codex.error).toBeNull();
    expect(useQuota.getState().codex.windows).toHaveLength(1);
    expect(await useQuota.getState().refreshCodex(null)).toBe(false);
    expect(useQuota.getState().codex.error).toBeTruthy();
  });

  it('Google: un fallo automático conserva los datos sin error; el manual sí avisa', async () => {
    vi.useRealTimers();
    useQuota.setState({ google: { data: { receivedAt: 1, groups: [] }, error: null, loading: false } });
    const refreshMock = vi.spyOn(api, 'googleQuotaRefresh').mockRejectedValue(new Error('agy no respondió'));
    expect(await useQuota.getState().refreshGoogle(false)).toBe(false);
    expect(useQuota.getState().google).toMatchObject({ data: { receivedAt: 1 }, error: null });
    // 1.0.24: un fallo pasajero (503/429, timeout, red) conserva la lectura también en el manual.
    for (const message of ['Antigravity CLI no pudo leer la cuota: el servicio respondió 503 (temporal).', 'Antigravity CLI no respondió a tiempo al leer la cuota (timeout).']) {
      refreshMock.mockRejectedValueOnce(new Error(message));
      expect(await useQuota.getState().refreshGoogle(true)).toBe(false);
      expect(useQuota.getState().google).toMatchObject({ data: { receivedAt: 1 }, error: null });
    }
    refreshMock.mockRejectedValue(new Error('Antigravity CLI no pudo leer la cuota (¿sesión con clave de API?).'));
    expect(await useQuota.getState().refreshGoogle(true)).toBe(false);
    expect(useQuota.getState().google.error).toBeTruthy();
    expect(useQuota.getState().google.data).toMatchObject({ receivedAt: 1 });
  });

  it('Claude: «busy» automático con lectura previa no se convierte en fallo visible', async () => {
    vi.useRealTimers();
    useStore.setState((s) => ({ settings: { ...s.settings, 'quota.claude': { default: { receivedAt: 1, windows: { five_hour: { usedPercent: 10, resetsAt: null } } } } } }));
    useQuota.setState({ claude: { accountId: null, loading: false, status: 'fresh', epoch: 0 } });
    vi.spyOn(api, 'claudeQuotaRefresh').mockResolvedValue({ status: 'failed' });
    expect(await useQuota.getState().refreshClaude(false)).toBe(false);
    expect(useQuota.getState().claude.status).toBe('fresh');
    expect(await useQuota.getState().refreshClaude(true)).toBe(false);
    expect(useQuota.getState().claude.status).toBe('failed');
  });
});
