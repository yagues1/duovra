import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { AccountOption } from './ProvidersSection';

afterEach(() => setLocale('es'));

describe('acciones de cuentas alternativas', () => {
  it('representa acciones explícitas y accesibles, sin selección radio incompleta', () => {
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      const html = renderToStaticMarkup(<AccountOption label="Trabajo" sub="C:/accounts/work" onSelect={() => {}} onRemove={() => {}} />);
      expect(html).toContain(locale === 'es' ? 'aria-label="Activar cuenta «Trabajo»"' : 'aria-label="Activate account “Trabajo”"');
      expect(html).not.toContain('role="radio"');
      expect(html).not.toContain('aria-checked');
      expect(html).toContain('C:/accounts/work');
      expect(html).toContain(locale === 'es' ? 'Quitar Trabajo' : 'Remove Trabajo');
    }
  });

  it('bloquea activación y retirada durante el cambio de cuenta', () => {
    const html = renderToStaticMarkup(<AccountOption label="Trabajo" sub="C:/accounts/work" disabled onSelect={() => {}} onRemove={() => {}} />);
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });
});
