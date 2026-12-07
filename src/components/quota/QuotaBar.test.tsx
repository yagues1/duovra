import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { claudeWindows, codexWindows } from '../../lib/quota';
import { QuotaBar } from './QuotaBar';

afterEach(() => setLocale('es'));

describe('cuota restante de Ajustes, compartida con Halo', () => {
  it('muestra la fracción complementaria en ambos idiomas sin alterar el meter ni la barra', () => {
    const w = codexWindows({ primary: { usedPercent: 74.5 } })[0];
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      const html = renderToStaticMarkup(<QuotaBar w={w} stale />);
      expect(html).toContain(locale === 'es' ? '25,5 % restante' : '25.5 % left');
      expect(html).toContain(locale === 'es' ? '74,5 % usado' : '74.5 % used');
      expect(html).toContain('aria-valuenow="25.5"');
      expect(html).toContain('scaleX(0.255)');
    }
  });
  it('representa el mismo 46 % restante en la cifra accesible y la barra para ambos proveedores', () => {
    setLocale('es');
    const codex = codexWindows({ primary: { usedPercent: 54, windowDurationMins: 300 } })[0];
    const claude = claudeWindows({ accountId: null, accountLabel: null, receivedAt: 0, windows: { five_hour: { usedPercent: 54, resetsAt: null } } })[0];
    for (const w of [codex, claude]) {
      const html = renderToStaticMarkup(<QuotaBar w={w} />);
      expect(html).toContain('46 % restante');
      expect(html).toContain('54 % usado');
      expect(html).toContain('aria-valuenow="46"');
      expect(html).toContain('scaleX(0.46)');
    }
  });

  it('una cuota casi agotada ocupa el 5 %, y una lectura antigua usa color neutro sin alterar su valor', () => {
    setLocale('en');
    const w = codexWindows({ primary: { usedPercent: 95 } })[0];
    const html = renderToStaticMarkup(<QuotaBar w={w} />);
    expect(html).toContain('5 % left');
    expect(html).toContain('scaleX(0.05)');
    expect(html).toContain('var(--danger)');
    const stale = renderToStaticMarkup(<QuotaBar w={w} stale />);
    expect(stale).toContain('var(--text-tertiary)');
    expect(stale).toContain('aria-valuenow="5"');
  });
});
