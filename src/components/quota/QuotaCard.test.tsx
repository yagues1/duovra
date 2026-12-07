import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { claudeWindows, summarize } from '../../lib/quota';
import type { AgentId } from '../../lib/types';
import { QuotaCard } from './QuotaCard';

afterEach(() => setLocale('es'));

const now = Date.now();
const claude = () => summarize(claudeWindows({
  accountId: null, accountLabel: null, receivedAt: now,
  windows: { five_hour: { usedPercent: 41.4, resetsAt: Math.floor(now / 1000) + 3 * 3600 }, seven_day: { usedPercent: 10.8, resetsAt: Math.floor(now / 1000) + 5 * 86400 } },
}), { now });

describe('tarjeta de cuota única', () => {
  it.each([['claude', 'Cuota de Claude'], ['codex', 'Cuota de Codex'], ['google', 'Cuota de Google']] as [AgentId, string][])(
    'título corto y completo para %s, con ventanas de 5 h y 7 días', (agent, title) => {
      const html = renderToStaticMarkup(<QuotaCard agent={agent} summary={claude()} onRefresh={() => undefined} />);
      expect(html).toContain(`>${title}<`);
      expect(html).not.toContain('Claude Code');
      expect(html.match(/role="meter"/g)).toHaveLength(2);
      expect(html).toContain('58,6 % restante');
      expect(html).toContain('89,2 % restante');
    });

  it('no repite textos: ni «Última lectura», ni nota técnica, ni insignia en estado normal', () => {
    const html = renderToStaticMarkup(<QuotaCard agent="claude" summary={claude()} onRefresh={() => undefined} />);
    expect(html).not.toContain('Última lectura');
    expect(html).not.toContain('Refresco automático');
    expect(html).not.toContain('halo-badge');
    expect(html.match(/Se renueva/g)).toHaveLength(2); // una línea breve por ventana
    expect(html).not.toContain('halo-note');
  });

  it('el porcentaje restante y usado aparece al posar el ratón sobre la barra', () => {
    const html = renderToStaticMarkup(<QuotaCard agent="claude" summary={claude()} />);
    expect(html).toMatch(/data-tip="[^"]*58,6 % restante · 41,4 % usado/);
  });

  it('refrescar conserva el contenido y el tamaño: solo cambian los atributos de estado', () => {
    const summary = claude();
    const idle = renderToStaticMarkup(<QuotaCard agent="claude" summary={summary} onRefresh={() => undefined} />);
    const busy = renderToStaticMarkup(<QuotaCard agent="claude" summary={summary} refreshing onRefresh={() => undefined} />);
    expect(busy).toContain('aria-busy="true"');
    const strip = (html: string) => html.replace(/ data-refreshing="true"| aria-busy="true"| aria-disabled="true"/g, '');
    expect(strip(busy)).toBe(strip(idle));
  });

  it('el estado excepcional usa una sola insignia y la nota técnica solo aparece si se pasa', () => {
    const stale = summarize(claudeWindows({ accountId: null, accountLabel: null, receivedAt: now - 3_600_000, windows: { five_hour: { usedPercent: 10, resetsAt: null } } }), { now });
    const html = renderToStaticMarkup(<QuotaCard agent="claude" summary={stale} />);
    expect(html.match(/halo-badge/g)).toHaveLength(1);
    expect(html).toContain('Desactualizado');
  });
});
