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

  it('unifica el anillo discontinuo con marcas radiales cuando una ventana está agotada, bloqueada o sin lectura en Claude, Codex y Google', () => {
    const now = Date.now();
    const future = Math.floor((now + 3600_000) / 1000);
    useStore.setState({
      detection: [
        { agent: 'claude', installed: true, path: 'claude', version: '2.1.325' },
        { agent: 'codex', installed: true, path: 'codex', version: '0.173.0' },
        { agent: 'google', installed: true, path: 'agy', version: '1.5.25' },
      ] as never,
      settings: {
        // Claude: 5h agotada (0 % restante), semanal activa (70 % restante)
        'quota.claude': { default: { accountId: null, accountLabel: null, receivedAt: now, windows: { five_hour: { usedPercent: 100, resetsAt: future }, seven_day: { usedPercent: 30, resetsAt: future + 86400 } } } },
        // Google: 5h activa (50 % restante), semanal agotada (0 % restante -> bloqueo semanal)
        'quota.google': { receivedAt: now, groups: [{ name: 'Gemini Models', general: true, windows: [{ id: 'gemini-5h', windowDurationMins: 300, remainingPercent: 50, resetsAt: future }, { id: 'gemini-weekly', windowDurationMins: 10080, remainingPercent: 0, resetsAt: future + 86400 }] }] },
      },
      accountChanges: {},
    });
    useQuota.setState({
      // Codex: 5h agotada (0 % restante), semanal activa (80 % restante)
      codex: { ...originalQuota.codex, accountId: null, data: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: future }, secondary: { usedPercent: 20, windowDurationMins: 10080, resetsAt: future + 86400 } } },
    });
    const html = renderToStaticMarkup(<QuotaOrbs />);
    expect(html).not.toContain('halo-stripes-');
    expect(html).not.toContain('<pattern');

    const orbs = html.split('<button ').slice(1);
    expect(orbs).toHaveLength(3);
    for (const orb of orbs) {
      expect(orb).toContain('data-exhausted="true"');
      expect(orb).toContain('data-dashed="true"');
      expect(orb).toContain('stroke-dasharray="2 3.2"');
    }

    // Claude y Codex tienen 5h agotada y semanal activa: exactamente un halo-ring activo y un track agotado
    const claudeOrb = orbs.find((o) => o.includes('data-agent="claude"'))!;
    const codexOrb = orbs.find((o) => o.includes('data-agent="codex"'))!;
    const googleOrb = orbs.find((o) => o.includes('data-agent="google"'))!;
    expect(claudeOrb.match(/class="halo-ring/g)?.length).toBe(1);
    expect(codexOrb.match(/class="halo-ring/g)?.length).toBe(1);
    // Google tiene bloqueo semanal (semanal=0%): ambos anillos quedan bloqueados/discontinuos sin halo-ring
    expect(googleOrb).toContain('data-blocked="true"');
    expect(googleOrb.match(/data-dashed="true"/g)?.length).toBe(2);
    expect(googleOrb.match(/class="halo-ring/g)).toBeNull();

    // Sin lectura disponible en los 3 proveedores: ambos anillos llevan marcas radiales discontinuas
    useStore.setState({ settings: {}, accountChanges: {} });
    useQuota.setState({ codex: { ...originalQuota.codex, accountId: null, data: null } });
    const emptyHtml = renderToStaticMarkup(<QuotaOrbs />);
    const emptyOrbs = emptyHtml.split('<button ').slice(1);
    expect(emptyOrbs).toHaveLength(3);
    for (const orb of emptyOrbs) {
      expect(orb.match(/data-dashed="true"/g)?.length).toBe(2);
      expect(orb.match(/stroke-dasharray="2 3\.2"/g)?.length).toBe(2);
      expect(orb).not.toContain('class="halo-ring');
    }
  });
});

describe('1.0.28 · orbes de cuota sin tooltip al pasar el ratón', () => {
  it('Claude, Codex y Google no llevan title ni data-tip; conservan aria-label y abren la tarjeta con el clic', () => {
    useStore.setState({ detection: null, ready: false, settings: { 'accounts.active.codex': 'work' }, accountChanges: {} });
    useQuota.setState({ codex: { ...originalQuota.codex, accountId: 'work', data: { primary: { usedPercent: 40 } } } });
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      const html = renderToStaticMarkup(<QuotaOrbs />);
      const orbs = [...html.matchAll(/<button[^>]*class="halo-orb"[^>]*>/g)].map((m) => m[0]);
      expect(orbs.map((o) => /data-agent="(\w+)"/.exec(o)?.[1])).toEqual(['claude', 'codex', 'google']);
      for (const orb of orbs) {
        expect(orb).not.toMatch(/\stitle=/);
        expect(orb).not.toMatch(/\sdata-tip/);
        expect(orb).toMatch(/\saria-label="[^"]+"/);
        // El clic sigue siendo el único modo de abrir la tarjeta completa (diálogo), cerrada de inicio.
        expect(orb).toContain('aria-haspopup="dialog"');
        expect(orb).toContain('aria-expanded="false"');
      }
      // Ningún descendiente del orbe aporta un tooltip nativo (<title> de SVG incluido).
      expect(html).not.toMatch(/<title>/);
    }
  });
});
