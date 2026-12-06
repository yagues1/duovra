import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { api } from '../../lib/ipc';
import { claudeWindows, codexWindows, summarize } from '../../lib/quota';
import { useStore } from '../../state/store';
import { useQuota } from '../../state/quota';
import { QuotaOrbs } from './HaloQuota';
import { QuotaBar } from '../settings/QuotaBar';
import type { Conversation, Message } from '../../lib/types';

vi.mock('../../state/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/store')>();
  const useStore = Object.assign((selector: (state: ReturnType<typeof actual.useStore.getState>) => unknown) => selector(actual.useStore.getState()), actual.useStore);
  return { ...actual, useStore };
});
vi.mock('../../state/quota', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/quota')>();
  const useQuota = Object.assign((selector: (state: ReturnType<typeof actual.useQuota.getState>) => unknown) => selector(actual.useQuota.getState()), actual.useQuota);
  return { ...actual, useQuota };
});

const originalStore = useStore.getState();
const originalQuota = useQuota.getState();

afterEach(() => {
  useStore.setState(originalStore, true);
  useQuota.setState(originalQuota, true);
  vi.restoreAllMocks();
  setLocale('es');
});

describe('Fase 5 · cuotas agotadas y continuación automática', () => {
  it('Actuación 20: bloqueo semanal marca todas las barras generales como indisponibles sin falsear su uso medido', () => {
    const now = Date.now();
    const future = Math.floor((now + 3600_000) / 1000);
    const windows = claudeWindows({
      accountId: null,
      accountLabel: null,
      receivedAt: now,
      windows: {
        five_hour: { usedPercent: 25, resetsAt: future },
        seven_day: { usedPercent: 100, resetsAt: future + 86400 },
      },
    });
    const summary = summarize(windows, { now });
    expect(summary.weeklyBlocked).toBe(true);

    useStore.setState({ settings: { 'quota.claude': { default: { accountId: null, accountLabel: null, receivedAt: now, windows: { five_hour: { usedPercent: 25, resetsAt: future }, seven_day: { usedPercent: 100, resetsAt: future + 86400 } } } } }, ready: false });
    const orbHtml = renderToStaticMarkup(<QuotaOrbs />);
    expect(orbHtml).toContain('data-blocked="true"');
    expect(orbHtml).toContain('Ventana de 5 h: 0 % restante · Límite alcanzado');

    for (const w of summary.windows) {
      const barHtml = renderToStaticMarkup(<QuotaBar w={w} blocked={!!summary.weeklyBlocked && w.scope !== 'specific'} />);
      expect(barHtml).toContain('0 % restante');
      expect(barHtml).toContain('data-blocked="true"');
    }
    const fiveHourBar = renderToStaticMarkup(<QuotaBar w={summary.windows[0]} blocked />);
    expect(fiveHourBar).toContain('25 % usado');
    expect(fiveHourBar).toContain('0 % restante');
  });

  it('Actuación 19: permite continuación automática también con el perfil predeterminado de Codex (accountId = null)', async () => {
    vi.spyOn(api, 'setSetting').mockResolvedValue(undefined);
    const submit = vi.spyOn(api, 'submitMessage').mockResolvedValue({
      mode: 'started',
      started: {
        runId: 'run-2',
        userMessage: { id: 'u2', conversationId: 'c-quota', seq: 3, role: 'user', agent: 'codex', model: 'gpt-6-luna', effort: 'high', content: 'Continúa', items: null, status: 'done', error: null, usage: null, contextNote: null, attachments: null, createdAt: 2000, completedAt: 2000 },
        assistantMessage: { id: 'a2', conversationId: 'c-quota', seq: 4, role: 'assistant', agent: 'codex', model: 'gpt-6-luna', effort: 'high', content: '', items: null, status: 'running', error: null, usage: null, contextNote: null, attachments: null, createdAt: 2000, completedAt: null },
      },
    } as never);
    const conv: Conversation = {
      id: 'c-quota',
      projectId: 'p',
      title: 'Quota',
      createdAt: 1,
      updatedAt: 1,
      lastAgent: 'codex',
      lastModel: 'gpt-6-luna',
      lastEffort: 'high',
      draft: '',
      started: true,
    };
    const msg: Message = {
      id: 'm-failed',
      conversationId: 'c-quota',
      seq: 2,
      role: 'assistant',
      agent: 'codex',
      model: 'gpt-6-luna',
      effort: 'high',
      content: '',
      items: null,
      status: 'failed',
      error: 'Limit reached',
      usage: null,
      contextNote: null,
      attachments: null,
      createdAt: 1000,
      completedAt: 1200,
    };
    useStore.setState({
      activeConversationId: 'c-quota',
      activeProjectId: 'p',
      conversations: [conv],
      messages: { 'c-quota': [msg] },
      prefs: { 'c-quota': { agent: 'codex', model: 'gpt-6-luna', effort: 'high' } },
      catalogs: { codex: { source: 'fixture', models: [{ id: 'gpt-6-luna', label: 'Luna', efforts: ['high'], isDefault: true }] } },
      settings: {},
    });
    const ok = await useStore.getState().send('c-quota', 'Continúa', [], {
      continuation: { accountId: null, messageId: 'm-failed', blockedUntil: 2000, providerAccountId: 'prov-1' },
    });
    expect(ok).toBe(true);
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0]?.[2]).toBeNull();
    expect(submit.mock.calls[0]?.[3]).toEqual(['m-failed', 2000, 'prov-1']);
    expect(codexWindows({ primary: { usedPercent: 100 } })[0].remaining).toBe(0);
  });
});
