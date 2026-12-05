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
