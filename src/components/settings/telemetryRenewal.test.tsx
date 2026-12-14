import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../../i18n';
import { normalizeTelemetryStatus, shouldShowTelemetryNotice, type TelemetryStatus } from '../../lib/telemetry';
import { TelemetryNoticeView } from './TelemetryPrivacy';

const backend = (extra: Record<string, unknown>) => normalizeTelemetryStatus({
  decision: 'pending', available: true, service: 'configured', mode: 'consent', notice: 'pending', automatic: 'inactive',
  consentVersion: '2.4', consentRenewal: true, ...extra,
}) as TelemetryStatus;
const render = (status: TelemetryStatus) => renderToStaticMarkup(<TelemetryNoticeView status={status} onChoice={vi.fn()} onDismiss={vi.fn()} />);
afterEach(() => setLocale('es'));

describe('renovación del consentimiento por la política 2.4', () => {
  it('se muestra a quien aceptó una versión anterior y desaparece al decidir', () => {
    expect(shouldShowTelemetryNotice(backend({}), false)).toBe(true);
    for (const decision of ['enabled', 'disabled'])
      expect(shouldShowTelemetryNotice(backend({ decision, notice: 'shown', consentRenewal: false }), false)).toBe(false);
    expect(shouldShowTelemetryNotice(backend({}), true), 'Escape la oculta en esta sesión').toBe(false);
  });
  it('explica qué cambia y que mientras tanto no se envía nada', () => {
    const html = render(backend({}));
    expect(html).toContain('Ha cambiado la política de privacidad');
    expect(html).toContain('política 2.4');
    expect(html).toContain('Hasta que respondas no se recopila ni se envía nada');
    for (const point of ['Más contadores', 'Total parcial de hoy', 'Cifras exactas']) expect(html).toContain(point);
    expect(html).toContain('Rechazar no limita ninguna función');
    expect(html).not.toContain('Ayúdanos a mejorar Duovra');
  });
  it('mantiene las dos opciones equivalentes', () => {
    const buttons = [...render(backend({})).matchAll(/<button[^>]*data-choice="(\w+)"[^>]*>/g)];
    expect(buttons.map((b) => b[1])).toEqual(['decline', 'accept']);
    expect(new Set(buttons.map((b) => b[0].replace(/data-choice="\w+"/, ''))).size).toBe(1);
  });
  it('un perfil nuevo ve el aviso inicial, sin hablar de cambios', () => {
    const html = render(backend({ consentRenewal: false }));
    expect(html).toContain('Ayúdanos a mejorar Duovra');
    expect(html).not.toContain('Ha cambiado la política de privacidad');
  });
  it('está traducida al inglés', () => {
    setLocale('en');
    const html = render(backend({}));
    expect(html).toContain('The privacy policy has changed');
    expect(html).not.toMatch(/política|Cifras|contadores|Rechazar/);
  });
  it('un backend anterior sin estos campos no se interpreta como renovación', () => {
    expect(backend({ consentVersion: undefined, consentRenewal: undefined })).toMatchObject({ consentVersion: '', consentRenewal: false });
  });
});
