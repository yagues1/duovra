import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { useStore } from '../../state/store';
import { useQuota } from '../../state/quota';
import { QuotaOrbs } from './HaloQuota';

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
});
