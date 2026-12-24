import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../../i18n';
import { mergeCodexWindows, claudeWindows, googleWindows, summarize } from '../../lib/quota';
import type { Conversation } from '../../lib/types';
import { useQuota } from '../../state/quota';
import { useStore } from '../../state/store';
import { QuotaCard } from '../quota/QuotaCard';
import { QuotaOrbs } from '../shell/HaloQuota';
import { QuotaNotice } from './QuotaNotice';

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

const store = useStore.getState();
const quota = useQuota.getState();
afterEach(() => { useStore.setState(store, true); useQuota.setState(quota, true); setLocale('es'); });

const at = Math.floor(Date.now() / 1000) + 3_600;
const conversation = { id: 'c', projectId: 'p', title: '', createdAt: 1, updatedAt: 1, lastAgent: 'codex', draft: '', started: true } as Conversation;
const notice = (agent: 'claude' | 'codex' | 'google', model: string, last?: import('../../lib/types').Message) => {
  useStore.setState({ prefs: { c: { agent, model, effort: null } } as never });
  return renderToStaticMarkup(<QuotaNotice conversation={conversation} last={last} />);
};
const makeAssistant = (patch: Partial<import('../../lib/types').Message>): import('../../lib/types').Message => ({
  id: 'm1', conversationId: 'c', seq: 2, role: 'assistant', agent: 'codex', model: 'gpt-6-luna', effort: 'high',
  content: '', items: null, status: 'done', error: null, usage: null, contextNote: null, attachments: null,
  createdAt: 1000, completedAt: 1200, ...patch,
});
const codex = (data: Record<string, unknown>) => useQuota.setState({ codex: { ...quota.codex, data, windows: mergeCodexWindows([], data, Date.now()) } });
const fiveHour = (used: number) => ({ accountId: 'a', ordinaryUsageAllowed: used < 100, rateLimits: { limitId: 'codex', primary: { usedPercent: used, windowDurationMins: 300, resetsAt: at }, secondary: null } });
const month = (used: number) => ({ accountId: 'a', ordinaryUsageAllowed: used < 100, rateLimits: { limitId: 'codex', primary: { usedPercent: used, windowDurationMins: 43_200, resetsAt: at }, secondary: null } });
const withSpark = { ...month(3), rateLimitsByLimitId: { codex_spark: { limitId: 'codex_spark', limitName: 'GPT-5.3-Codex-Spark', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: at } } } };

describe('aviso de cuota en la conversación', () => {
  it('nombra la ventana de 30 días del plan gratuito de Codex', () => {
    codex(month(100));
    expect(notice('codex', 'gpt-6-luna')).toContain('Cuota agotada: Ventana de 30 días');
    expect(notice('codex', 'gpt-6-luna')).not.toContain('Continuación automática');
    setLocale('en');
    expect(notice('codex', 'gpt-6-luna')).toContain('Quota exhausted: 30-day window');
    expect(notice('codex', 'gpt-6-luna')).not.toContain('Automatic continuation');
    codex(month(3));
    expect(notice('codex', 'gpt-6-luna')).toBe('');
  });

  it('en hilos vacíos, terminados o en Claude/Google muestra aviso global con hora de renovación sin mencionar continuación', () => {
    codex(fiveHour(100));
    const empty = notice('codex', 'gpt-6-luna');
    expect(empty).toContain('Cuota de cinco horas agotada · Renueva a las ');
    expect(empty).not.toContain('Continuación automática');
    expect(empty).not.toContain('este turno');

    const done = notice('codex', 'gpt-6-luna', makeAssistant({ status: 'done' }));
    expect(done).toContain('Cuota de cinco horas agotada · Renueva a las ');
    expect(done).not.toContain('Continuación automática');

    // Fallo ajeno a cuota tampoco sugiere continuación por cuota.
    const otherErr = notice('codex', 'gpt-6-luna', makeAssistant({ status: 'failed', error: 'Connection timed out' }));
    expect(otherErr).toContain('Cuota de cinco horas agotada · Renueva a las ');
    expect(otherErr).not.toContain('Continuación automática');

    // Claude y Google nunca muestran texto de continuación automática, incluso si el turno falló por cuota.
    useStore.setState({ settings: { 'quota.claude': { default: { accountId: null, accountLabel: null, receivedAt: Date.now(), windows: { five_hour: { usedPercent: 100, resetsAt: at } } } } } });
    const claudeHtml = notice('claude', 'haiku', makeAssistant({ agent: 'claude', status: 'failed', error: 'Usage limit reached' }));
    expect(claudeHtml).toContain('Cuota de cinco horas agotada · Renueva a las ');
    expect(claudeHtml).not.toContain('Continuación automática');

    setLocale('en');
    const enDone = notice('codex', 'gpt-6-luna', makeAssistant({ status: 'done' }));
    expect(enDone).toContain('Five-hour quota exhausted · Resets at ');
    expect(enDone).not.toContain('Automatic continuation');
  });

  it('reserva el aviso de continuación exclusivamente cuando el último turno de Codex falló por cuota', () => {
    codex(fiveHour(100));
    const failedQuota = notice('codex', 'gpt-6-luna', makeAssistant({ status: 'failed', error: 'Usage limit reached' }));
    expect(failedQuota).toContain('Cuota de cinco horas agotada · Renueva a las ');
    expect(failedQuota).toContain('Continuación automática no disponible para este turno.');

    setLocale('en');
    const failedQuotaEn = notice('codex', 'gpt-6-luna', makeAssistant({ status: 'failed', error: 'Usage limit reached' }));
    expect(failedQuotaEn).toContain('Five-hour quota exhausted · Resets at ');
    expect(failedQuotaEn).toContain('Automatic continuation is unavailable for this turn.');
  });

  it('el límite de un modelo solo avisa al usarlo', () => {
    codex(withSpark);
    expect(notice('codex', 'gpt-5.3-codex-spark')).toContain('Cuota agotada: Ventana de 5 h · GPT-5.3-Codex-Spark');
    expect(notice('codex', 'gpt-6-luna')).toBe('');
  });

  it('resuelve el alias de Claude con el catálogo y no avisa de ventanas ya renovadas', () => {
    const windows = (resetsAt: number) => ({ 'quota.claude': { default: { accountId: null, accountLabel: null, receivedAt: Date.now(), windows: { seven_day_opus: { usedPercent: 100, resetsAt } } } } });
    useStore.setState({ settings: windows(at), catalogs: { claude: { source: 'x', models: [{ id: 'default', label: 'Default', efforts: [], exact: 'claude-opus-5-6' }] } } as never });
    expect(notice('claude', 'default')).toContain('Cuota agotada: Ventana de 7 días · Opus');
    expect(notice('claude', 'haiku')).toBe('');
    useStore.setState({ settings: windows(at - 7_200) });
    expect(notice('claude', 'default')).toBe('');
  });

  it('en Google usa sus ventanas y no las de Codex', () => {
    codex(month(100));
    expect(notice('google', 'gemini-4-neon')).toBe('');
    useStore.setState({ settings: { 'quota.google': { receivedAt: Date.now(), groups: [{ name: 'Claude and GPT models', general: false, windows: [{ id: '3p-weekly', windowDurationMins: 10_080, remainingPercent: 0, resetsAt: at }] }] } } });
    expect(notice('google', 'claude-opus-5-5')).toContain('Cuota agotada: Ventana semanal · Claude y GPT');
    expect(notice('google', 'gemini-4-neon')).toBe('');
  });
});

describe('halo y tarjeta con ventanas dinámicas', () => {
  it('Codex con una sola ventana dibuja un único anillo, sin otro vacío', () => {
    codex(month(3));
    const orb = renderToStaticMarkup(<QuotaOrbs />).split('<button ').find((o) => o.includes('data-agent="codex"'))!;
    expect(orb).toContain('Ventana de 30 días: 97 % restante');
    expect(orb.match(/halo-ring /g)?.length).toBe(1);
    expect(orb).not.toContain('data-dashed');
    expect(orb).not.toContain('halo-track-inner');
  });

  it('el halo solo menciona un límite específico cuando se agota', () => {
    codex(withSpark);
    expect(renderToStaticMarkup(<QuotaOrbs />)).toContain('Ventana de 5 h · GPT-5.3-Codex-Spark: 0 % restante');
    codex({ ...withSpark, rateLimitsByLimitId: { codex_spark: { ...withSpark.rateLimitsByLimitId.codex_spark, primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: at } } } });
    expect(renderToStaticMarkup(<QuotaOrbs />)).not.toContain('Spark');
  });

  it('la tarjeta agrupa las específicas bajo un encabezado, solo si las hay', () => {
    const card = (windows: ReturnType<typeof claudeWindows>, agent: 'claude' | 'google') => renderToStaticMarkup(<QuotaCard agent={agent} summary={summarize(windows, { now: Date.now() })} />);
    const claude = (windows: Record<string, { usedPercent: number; resetsAt: null }>) => claudeWindows({ accountId: null, accountLabel: null, receivedAt: Date.now(), windows });
    const html = card(claude({ five_hour: { usedPercent: 1, resetsAt: null }, seven_day_fable: { usedPercent: 2, resetsAt: null } }), 'claude');
    expect(html.indexOf('Ventana de 5 h')).toBeLessThan(html.indexOf('Límites específicos'));
    expect(html.indexOf('Límites específicos')).toBeLessThan(html.indexOf('<span>Fable · 7\u00a0días</span>'));
    expect(html).toContain('aria-label="Ventana de 7 días · Fable"');
    expect(html).not.toContain('title=');
    expect(card(claude({ five_hour: { usedPercent: 1, resetsAt: null } }), 'claude')).not.toContain('Límites específicos');
    expect(card(googleWindows({ groups: [{ name: 'Gemini Models', general: true, windows: [{ id: 'g', windowDurationMins: 300, remainingPercent: 5 }] }] }), 'google')).not.toContain('Límites específicos');
  });
});
