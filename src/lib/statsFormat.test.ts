import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { delta, fmtAvg, fmtDelta, fmtDuration, fmtNum, fmtPct, fmtSeconds, fmtTokensCompact, fmtUsd } from './statsFormat';

/** Ninguna cifra visible con más de 2 decimales (separador «,» o «.»). */
const maxDecimals = (text: string) => Math.max(0, ...[...text.matchAll(/\d[.,](\d+)/g)].map((m) => (m[1].length === 3 && /\d[.,]\d{3}\b/.test(m[0]) ? 0 : m[1].length)));

afterEach(() => setLocale('es'));

describe('formateo de Estadísticas', () => {
  const samples = [0, 0.004, 0.005, 0.0149, 1 / 3, 2 / 3, 12.3456, 99.999, 1234.5678, 98_765.4321];

  it.each(['es', 'en'] as const)('nunca muestra más de 2 decimales (%s)', (locale) => {
    setLocale(locale);
    for (const n of samples) {
      for (const text of [fmtNum(n), fmtPct(n), fmtUsd(n), fmtSeconds(n), fmtSeconds(n * 100), fmtTokensCompact(n * 1_000_000), fmtDelta(n)]) {
        expect(maxDecimals(text), `${text} (${n})`).toBeLessThanOrEqual(2);
      }
    }
  });

  it('importes positivos menores de 0,01 se muestran como «< 0,01 $» / «< $0.01»', () => {
    setLocale('es');
    expect(fmtUsd(0.004).replace(/\s/g, ' ')).toBe('< 0,01 $');
    expect(fmtUsd(0)).not.toContain('<');
    setLocale('en');
    expect(fmtUsd(0.004)).toBe('< $0.01');
    expect(fmtUsd(12.345)).toBe('$12.35');
  });

  it('porcentajes, variaciones y tiempos', () => {
    setLocale('en');
    expect(fmtPct(200 / 3)).toBe('66.67%');
    expect(fmtDelta(delta(150, 100))).toBe('+50%');
    expect(fmtDelta(delta(75, 100))).toBe('−25%');
    expect(delta(5, 0)).toBeNull();
    expect(fmtDelta(null)).toBe('—');
    expect(fmtSeconds(4.567)).toBe('4.57 s');
    expect(fmtSeconds(150)).toBe('2.5 min');
    expect(fmtTokensCompact(1_234_567)).toBe('1.23 M');
    expect(fmtTokensCompact(950)).toBe('950');
    expect(fmtNum(null)).toBe('—');
  });

  it('duraciones y miles de millones sin ambigüedad entre idiomas', () => {
    expect(fmtDuration(45_000)).toBe('45 s');
    expect(fmtDuration(3_600_000 * 2 + 60_000 * 5)).toBe('2 h 5 min');
    expect(fmtDuration(null)).toBe('—');
    expect(fmtAvg(4.56)).toBe('4,6 s');
    expect(fmtAvg(80)).toBe(fmtDuration(80_000));
    // En español «billón» es 10^12: los miles de millones siguen en «M».
    expect(fmtTokensCompact(2_500_000_000)).toMatch(/M$/);
    setLocale('en');
    expect(fmtTokensCompact(2_500_000_000)).toBe('2.5 B');
  });
});
