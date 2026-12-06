import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { claudeWindows, codexWindows, formatQuotaPercent, quotaPercentLabels, quotaTone, summarize } from './quota';

afterEach(() => setLocale('es'));

const NOW = 1_800_000_000_000;
const inSec = (s: number) => Math.floor(NOW / 1000) + s;

describe('cuotas de los orbes Halo', () => {
  it('presenta enteros, fracciones, límites y redondeos a décimas con complementos de 100', () => {
    setLocale('en');
    for (const remaining of [0, 0.01, 0.05, 1, 25.5, 33.25, 50.05, 74.5, 99.95, 100]) {
      const labels = quotaPercentLabels(remaining);
      expect(Math.round((parseFloat(labels.remaining) + parseFloat(labels.used)) * 10)).toBe(1000);
      expect(labels.remaining).toBe(formatQuotaPercent(remaining));
    }
    expect(quotaPercentLabels(25.5)).toEqual({ remaining: '25.5 %', used: '74.5 %' });
    expect(quotaPercentLabels(0)).toEqual({ remaining: '0 %', used: '100 %' });
    const w = codexWindows({ primary: { usedPercent: 66.667 } })[0];
    quotaPercentLabels(w.remaining);
    expect(w.usedPercent).toBe(66.667);
    expect(w.remaining).toBeCloseTo(33.333);
  });
  it('convierte el uso en porcentaje restante y lo acota', () => {
    const w = codexWindows({ rateLimits: { primary: { usedPercent: 34, windowDurationMins: 300, resetsAt: inSec(60) }, secondary: { usedPercent: 140, windowDurationMins: 10080, resetsAt: null } } });
    expect(w.map((x) => x.remaining)).toEqual([66, 0]);
    expect(w[1].resetsAt).toBeNull();
  });

  it('acepta la notificación sin envoltorio y omite ventanas ausentes', () => {
    expect(codexWindows({ primary: null, secondary: { usedPercent: 10, windowDurationMins: 10080 } })).toHaveLength(1);
    expect(codexWindows(null)).toEqual([]);
    expect(codexWindows({ rateLimits: { primary: { usedPercent: 'x' } } })).toEqual([]);
  });

  it('lee la instantánea de Claude Code sin inventar ventanas', () => {
    const w = claudeWindows({ accountId: null, accountLabel: null, receivedAt: NOW, windows: { five_hour: { usedPercent: 54, resetsAt: inSec(3600) }, seven_day: { usedPercent: 74.5, resetsAt: null } } });
    expect(w.map((x) => [x.key, x.remaining, x.windowDurationMins])).toEqual([['five_hour', 46, 300], ['seven_day', 25.5, 10080]]);
    expect(claudeWindows(undefined)).toEqual([]);
  });

  it('usa los mismos umbrales que Ajustes: rojo ≥ 90 % usado, ámbar ≥ 70 %', () => {
    expect(quotaTone(50)).toBe('ok');
    expect(quotaTone(30)).toBe('warn');
    expect(quotaTone(10)).toBe('low');
  });

  it('C6-03 · muestra el bloqueo semanal también en la ventana corta sin inventar su medición', () => {
    const windows = codexWindows({ secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: inSec(3600) } });
    const summary = summarize(windows, { now: NOW });
    expect(summary).toMatchObject({ remaining: 0, weeklyBlocked: true, reasons: { 'unmeasured-five-hour': 'missing' } });
    expect(summary.windows[0]).toMatchObject({ windowDurationMins: 300, remaining: 0, usedPercent: null });
    expect(windows).toHaveLength(1);
  });

  it('distingue sin datos, consultando, error, desactualizado y vigente', () => {
    expect(summarize([], { now: NOW }).state).toBe('empty');
    expect(summarize([], { now: NOW, loading: true }).state).toBe('loading');
    expect(summarize([], { now: NOW, error: true }).state).toBe('error');
    const stale = codexWindows({ primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: inSec(-5) } });
    expect(summarize(stale, { now: NOW }).state).toBe('stale');
    const fresh = codexWindows({ primary: { usedPercent: 20, resetsAt: inSec(5) }, secondary: { usedPercent: 95, resetsAt: null } });
    const s = summarize(fresh, { now: NOW });
    expect([s.state, s.remaining, s.tone]).toEqual(['fresh', 5, 'low']);
  });
});
