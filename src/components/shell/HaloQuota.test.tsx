import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { useStore } from '../../state/store';
import { useQuota } from '../../state/quota';
import { QuotaOrbs } from './HaloQuota';
import { QuotaCard } from '../quota/QuotaCard';
import { googleWindows, summarize } from '../../lib/quota';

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
afterEach(() => { useStore.setState(originalStore, true); useQuota.setState(originalQuota, true); setLocale('es'); });

describe('Halo conserva precisión e identidad de cuota', () => {
  it('muestra la misma fracción restante que Ajustes, también con lectura obsoleta', () => {
    useStore.setState({ settings: { 'accounts.active.codex': 'work' }, accountChanges: {}, ready: false });
    useQuota.setState({ codex: { ...originalQuota.codex, accountId: 'work', data: { primary: { usedPercent: 74.5, resetsAt: 1 } } } });
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      const html = renderToStaticMarkup(<QuotaOrbs />);
      expect(html).toContain(locale === 'es' ? '25,5 % restante' : '25.5 % left');
      expect(html).toContain(locale === 'es' ? 'Desactualizado' : 'Out of date');
    }
  });

  it('oculta una lectura ajena y los datos durante el cambio, sin atribuirlos a la cuenta nueva', () => {
    useStore.setState({ settings: { 'accounts.active.codex': 'other' }, accountChanges: {}, ready: false });
    useQuota.setState({ codex: { ...originalQuota.codex, accountId: 'work', data: { primary: { usedPercent: 74.5 } } } });
    expect(renderToStaticMarkup(<QuotaOrbs />)).not.toContain('25,5 % restante');
    useStore.setState({ settings: { 'accounts.active.codex': 'work' }, accountChanges: { codex: true } });
    const switching = renderToStaticMarkup(<QuotaOrbs />);
    expect(switching).not.toContain('25,5 % restante');
    expect(switching).toContain('consultando');
  });

  it('hidrata la esfera de Google de inmediato desde caché y redondea a enteros con logo cuatricolor', () => {
    const now = Date.now();
    useStore.setState({
      detection: null,
      ready: false,
      settings: {
        'quota.google': {
          receivedAt: now,
          groups: [{
            name: 'Gemini Models',
            general: true,
            windows: [
              { id: 'gemini-5h', windowDurationMins: 300, remainingPercent: 41.6, resetsAt: null },
              { id: 'gemini-weekly', windowDurationMins: 10080, remainingPercent: 72.4, resetsAt: null },
            ],
          }],
        },
      },
    });
    const html = renderToStaticMarkup(<QuotaOrbs />);
    expect(html).toContain('data-agent="google"');
    expect(html).toContain('42 % restante');
    expect(html).toContain('72 % restante');
    expect(html).not.toContain('41,6');
    expect(html).not.toContain('72,4');
    // Colores oficiales de Gemini en el glifo
    expect(html).toContain('#4285F4');
    expect(html).toContain('#EA4335');
    expect(html).toContain('#FBBC04');
    expect(html).toContain('#34A853');

    const card = renderToStaticMarkup(<QuotaCard agent="google" summary={summarize(googleWindows(useStore.getState().settings['quota.google']), { now })} />);
    expect(card).toContain('42 % restante');
    expect(card).toContain('58 % usado');
    expect(card).toContain('72 % restante');
  });

  it('aplica patrón de rayas verticales cuando una ventana está agotada en Claude, Codex y Google', () => {
    const now = Date.now();
    const future = Math.floor((now + 3600_000) / 1000);
    useStore.setState({
      detection: [
        { agent: 'claude', installed: true, path: 'claude', version: '2.1.325' },
        { agent: 'codex', installed: true, path: 'codex', version: '0.173.0' },
        { agent: 'google', installed: true, path: 'agy', version: '1.5.25' },
      ] as never,
      settings: {
        'quota.claude': { default: { accountId: null, accountLabel: null, receivedAt: now, windows: { five_hour: { usedPercent: 100, resetsAt: future }, seven_day: { usedPercent: 30, resetsAt: future + 86400 } } } },
        'quota.google': { receivedAt: now, groups: [{ name: 'Gemini Models', general: true, windows: [{ id: 'gemini-5h', windowDurationMins: 300, remainingPercent: 0, resetsAt: future }, { id: 'gemini-weekly', windowDurationMins: 10080, remainingPercent: 50, resetsAt: future + 86400 }] }] },
      },
      accountChanges: {},
    });
    useQuota.setState({
      codex: { ...originalQuota.codex, accountId: null, data: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: future }, secondary: { usedPercent: 20, windowDurationMins: 10080, resetsAt: future + 86400 } } },
    });
    const html = renderToStaticMarkup(<QuotaOrbs />);
    for (const agent of ['claude', 'codex', 'google']) {
      expect(html).toContain(`id="halo-stripes-${agent}"`);
      expect(html).toContain(`url(#halo-stripes-${agent})`);
    }
  });
});
