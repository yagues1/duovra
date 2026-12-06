import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/ipc';
import { effortKey, permissionKey } from '../lib/habitualPreferences';
import type { Conversation } from '../lib/types';
import { resolvePrefs, useStore } from './store';
import { useQuota } from './quota';

const initialState = useStore.getState();
const initialQuota = useQuota.getState();
const conversation = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
  id, projectId: 'p', title: id, createdAt: 1, updatedAt: 1, lastAgent: null,
  lastModel: null, lastEffort: null, draft: '', started: true, ...extra,
});

afterEach(() => {
  useStore.setState(initialState);
  useQuota.setState(initialQuota);
  vi.restoreAllMocks();
});

describe('Fase 6C · persistencia y aislamiento', () => {
  it('aplica la elección habitual de menor riesgo solo al chat nuevo y conserva la confirmación peligrosa', async () => {
    const current = conversation('old', { permissionPrefs: { codex: { sandbox: 'workspace-write', approval: 'on-request' } } });
    vi.spyOn(api, 'createConversation').mockResolvedValue(conversation('new', { started: false }));
    vi.spyOn(api, 'setSetting').mockResolvedValue(undefined);
    vi.spyOn(api, 'listMessages').mockResolvedValue({ messages: [], sessions: [] });
    vi.spyOn(api, 'messageQueue').mockResolvedValue({ entries: [], pauseReason: null } as never);
    const save = vi.spyOn(api, 'setConversationPermissions').mockResolvedValue(undefined);
    useStore.setState({
      activeProjectId: 'p', activeConversationId: current.id, conversations: [current],
      projects: [{ id: 'p', name: 'QA', path: 'C:/fixture', createdAt: 1, updatedAt: 1 }],
      settings: {
        [permissionKey('codex')]: { 'read-only/untrusted': 6 },
        [permissionKey('claude')]: { bypassPermissions: 7 },
      },
    });
    await useStore.getState().newConversation();
    expect(save).toHaveBeenCalledExactlyOnceWith('new', 'codex', { sandbox: 'read-only', approval: 'untrusted' });
    expect(useStore.getState().conversations.find(c => c.id === 'old')).toEqual(current);
    expect(useStore.getState().conversations.find(c => c.id === 'new')?.permissionPrefs?.claude).toBeUndefined();
  });

  it('registra cambios efectivos de permisos y recupera esfuerzos persistidos sin sustituir el contexto previo', async () => {
    const old = conversation('old', { lastAgent: 'codex', lastModel: 'm', lastEffort: 'medium' });
    const recorded = vi.spyOn(api, 'setSetting').mockResolvedValue(undefined);
    vi.spyOn(api, 'setConversationPermissions').mockResolvedValue(undefined);
    useStore.setState({
      conversations: [old],
      catalogs: { codex: { source: 'fixture', models: [{ id: 'm', label: 'Modelo QA', efforts: ['medium', 'high'], isDefault: true }] } },
      settings: { [effortKey('codex', 'm')]: 'high' },
    });
    expect(resolvePrefs(old, useStore.getState()).effort).toBe('medium');
    expect(resolvePrefs(conversation('new'), useStore.getState()).effort).toBe('high');
    useStore.getState().setPermissions('old', 'codex', { sandbox: 'read-only', approval: 'untrusted' });
    await vi.waitFor(() => expect(recorded).toHaveBeenCalledWith(permissionKey('codex'), { 'read-only/untrusted': 1 }));
  });

  it('un error de cuota de otra cuenta conserva por separado el agotamiento acreditado', () => {
    const quota = useQuota.getState();
    const reset = Math.floor(Date.now() / 1000) + 3600;
    quota.publishCodex('qa-f6c-a', { accountId: 'fixture-a', primary: { windowDurationMins: 300, usedPercent: 100, resetsAt: reset } });
    quota.publishCodex('qa-f6c-b', { error: 'Interrupción sintética' });
    expect(useQuota.getState().codex).toMatchObject({ accountId: 'qa-f6c-b', windows: [], error: 'Interrupción sintética' });
    quota.resetCodex('qa-f6c-a');
    expect(useQuota.getState().codex.windows[0].remaining).toBe(0);
    quota.publishCodex('qa-f6c-a', { accountId: 'fixture-a-new', primary: { windowDurationMins: 300, usedPercent: 10, resetsAt: reset } });
    expect(useQuota.getState().codex.windows[0].remaining).toBe(90);
  });
});

describe('Fase 6D · vigencia de las cuotas', () => {
  const now = 1_800_000_000;
  const reading = (used: number, cycle: number, ordinaryUsageAllowed: boolean, accountId = 'identidad') => ({
    accountId, ordinaryUsageAllowed,
    rateLimits: {
      primary: { windowDurationMins: 300, usedPercent: used, resetsAt: now + cycle },
      secondary: { windowDurationMins: 10080, usedPercent: 40, resetsAt: now + 604800 },
    },
  });
  const partial = (used: number, cycle: number) => ({ rateLimits: { primary: reading(used, cycle, false).rateLimits.primary } });
  function deferredRead() {
    let finish!: (value: Record<string, unknown>) => void;
    const pending = new Promise<Record<string, unknown>>(resolve => { finish = resolve; });
    const read = vi.spyOn(api, 'codexRateLimits').mockReturnValueOnce(pending);
    return { finish, read };
  }
  afterEach(() => vi.useRealTimers());

  it('C6-01 · un evento sin identidad no escribe autorización ni elimina la confirmación', () => {
    vi.useFakeTimers({ now: now * 1000 });
    const store = useQuota.getState();
    store.resetCodex('c6-01-parcial');
    store.applyCodexEvent('c6-01-parcial', partial(100, 90));
    expect(useQuota.getState().codex).toMatchObject({ official: null, providerAccountId: null });
    store.publishCodex('c6-01-parcial', reading(100, 90, false));
    const { official, generation } = useQuota.getState().codex;
    store.applyCodexEvent('c6-01-parcial', partial(30, 90));
    store.applyCodexEvent('c6-01-parcial', partial(30, 90));
    expect(useQuota.getState().codex).toMatchObject({ official, generation, providerAccountId: 'identidad' });
    expect(useQuota.getState().codex.windows[0]).toMatchObject({ usedPercent: 30, remaining: 0 });
  });

  it('C6-01/02 · comparte la consulta y acepta un nuevo ciclo oficial durante las notificaciones', async () => {
    vi.useFakeTimers({ now: now * 1000 });
    const store = useQuota.getState();
    store.publishCodex('c6-01-curso', reading(100, 90, false));
    const { finish, read } = deferredRead();
    const refreshing = store.refreshCodex('c6-01-curso');
    expect(store.refreshCodex('c6-01-curso')).toBe(refreshing);
    await Promise.resolve();
    store.applyCodexEvent('c6-01-curso', partial(100, 90));
    expect(useQuota.getState().codex.loading).toBe(true);
    finish(reading(30, 300, true));
    await refreshing;
    expect(read).toHaveBeenCalledTimes(1);
    expect(useQuota.getState().codex.official?.data).toEqual(reading(30, 300, true));
    expect(useQuota.getState().codex.windows[0].remaining).toBe(70);
    store.publishCodex('c6-01-curso', reading(100, 90, false));
    expect(useQuota.getState().codex.official?.data).toEqual(reading(30, 300, true));
  });

  it('C6-01 · invalida la consulta al cambiar de cuenta aunque llegue después una respuesta completa', async () => {
    vi.useFakeTimers({ now: now * 1000 });
    const store = useQuota.getState();
    store.publishCodex('c6-01-salida', reading(100, 90, false));
    const { finish } = deferredRead();
    const refreshing = store.refreshCodex('c6-01-salida');
    store.resetCodex('c6-01-destino');
    store.publishCodex('c6-01-destino', reading(20, 200, true, 'nueva-cuenta'));
    finish(reading(30, 300, true));
    await refreshing;
    expect(useQuota.getState().codex).toMatchObject({ accountId: 'c6-01-destino', providerAccountId: 'nueva-cuenta' });
    expect(useQuota.getState().codex.windows[0].remaining).toBe(80);
  });

  it('C6-03 · 100 seguido de 30 contradictorio mantiene el agotamiento hasta una recuperación oficial', () => {
    vi.useFakeTimers({ now: now * 1000 });
    const store = useQuota.getState();
    const account = 'c6-03-mismo-ciclo';
    store.publishCodex(account, reading(100, 90, false));
    store.publishCodex(account, reading(30, 90, false));
    expect(useQuota.getState().codex.windows[0]).toMatchObject({ usedPercent: 30, remaining: 0 });
    store.publishCodex(account, { error: 'Interrupción QA' });
    vi.advanceTimersByTime(91_000);
    expect(useQuota.getState().codex.windows[0].remaining).toBe(0);
    store.publishCodex(account, reading(30, 500, true));
    expect(useQuota.getState().codex.windows[0].remaining).toBe(70);
    store.publishCodex(account, reading(100, 500, false));
    store.publishCodex(account, reading(25, 500, true));
    expect(useQuota.getState().codex.windows[0].remaining).toBe(75);
  });

  it('C6-03 · una señal de agotamiento posterior al inicio de una consulta protege el mismo ciclo', async () => {
    vi.useFakeTimers({ now: now * 1000 });
    const store = useQuota.getState();
    store.publishCodex('c6-03-en-vuelo', reading(30, 90, true));
    const { finish } = deferredRead();
    const refreshing = store.refreshCodex('c6-03-en-vuelo');
    store.applyCodexEvent('c6-03-en-vuelo', partial(100, 90));
    finish(reading(30, 90, true));
    await refreshing;
    expect(useQuota.getState().codex.windows[0]).toMatchObject({ usedPercent: 30, remaining: 0 });
  });
});

describe('Actuación 22 · preferencias habituales en flujos reales', () => {
  it('recuerda el esfuerzo por proveedor y modelo al cambiar entre modelos y al reutilizar una conversación vacía', async () => {
    vi.spyOn(api, 'setSetting').mockResolvedValue(undefined);
    vi.spyOn(api, 'setConversationPrefs').mockResolvedValue(undefined);
    vi.spyOn(api, 'setConversationPermissions').mockResolvedValue(undefined);
    vi.spyOn(api, 'listMessages').mockResolvedValue({ messages: [], sessions: [] });
    vi.spyOn(api, 'messageQueue').mockResolvedValue({ entries: [], pauseReason: null } as never);
    const existing = conversation('existing', { lastAgent: 'codex', lastModel: 'gpt-6-luna', lastEffort: 'low', started: true });
    const provisional = conversation('empty', { started: false, lastAgent: null, lastModel: null, lastEffort: null });
    useStore.setState({
      activeProjectId: 'p',
      activeConversationId: 'existing',
      conversations: [provisional, existing],
      projects: [{ id: 'p', name: 'QA', path: 'C:/fixture', createdAt: 1, updatedAt: 1 }],
      catalogs: {
        codex: {
          source: 'fixture',
          models: [
            { id: 'gpt-6-luna', label: 'Luna', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', isDefault: true },
            { id: 'gpt-6-sol', label: 'Sol', efforts: ['low', 'high'], defaultEffort: 'low' },
          ],
        },
        claude: {
          source: 'fixture',
          models: [{ id: 'claude-haiku-5-5', label: 'Haiku', efforts: ['low', 'medium'], defaultEffort: 'medium', isDefault: true }],
        },
      },
      prefs: {
        existing: { agent: 'codex', model: 'gpt-6-luna', effort: 'low' },
        empty: { agent: 'codex', model: 'gpt-6-luna', effort: 'medium' },
      },
      settings: { [permissionKey('codex')]: { 'workspace-write/on-request': 2 }, [permissionKey('claude')]: { bypassPermissions: 5 } },
    });
    // Guardar esfuerzo en una conversación nueva/otra actualiza settings al instante.
    useStore.getState().setPrefs('existing', { effort: 'high' });
    expect(useStore.getState().settings[effortKey('codex', 'gpt-6-luna')]).toBe('high');
    // Reutilizar la conversación provisional vacía recoge el último esfuerzo y el permiso seguro habitual.
    await useStore.getState().newConversation();
    expect(useStore.getState().activeConversationId).toBe('empty');
    expect(useStore.getState().prefs.empty).toEqual({ agent: 'codex', model: 'gpt-6-luna', effort: 'high' });
    expect(useStore.getState().conversations.find((c) => c.id === 'empty')?.permissionPrefs?.codex).toEqual({ sandbox: 'workspace-write', approval: 'on-request' });
    expect(useStore.getState().conversations.find((c) => c.id === 'empty')?.permissionPrefs?.claude).toBeUndefined();
    // La conversación existente conserva su propia preferencia explícita sin alterarse al reiniciar.
    const restarted = conversation('new-after-restart', { started: false });
    expect(resolvePrefs(existing, useStore.getState())).toEqual({ agent: 'codex', model: 'gpt-6-luna', effort: 'low' });
    expect(resolvePrefs(conversation('untouched', { lastAgent: 'codex', lastModel: 'gpt-6-sol', lastEffort: 'low', started: true }), useStore.getState())).toEqual({ agent: 'codex', model: 'gpt-6-sol', effort: 'low' });
    expect(resolvePrefs(restarted, useStore.getState())).toEqual({ agent: 'codex', model: 'gpt-6-luna', effort: 'high' });
  });
});
