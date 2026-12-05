import { describe, it, expect } from 'vitest';
import { codexRecoveryConfirmed, mergeCodexWindows, mergeClaudeSnapshots, summarize } from './quota';
import { effortKey, habitualPermission, permissionKey, rememberedEffort } from './habitualPreferences';
import type { ModelInfo } from './types';

const epoch = 1_800_000_000;
const quota = (daily: number, weekly: number, reset: number) => ({
  accountId: "fixture", ordinaryUsageAllowed: true,
  primary: { windowDurationMins: 300, usedPercent: daily, resetsAt: reset },
  secondary: { windowDurationMins: 10080, usedPercent: weekly, resetsAt: epoch + 10_000 },
});

describe('Fase 6C · cuotas', () => {
  it('conserva el agotamiento ante datos ausentes y regresión del ciclo', () => {
    const first = mergeCodexWindows([], quota(100, 30, epoch + 200), epoch * 1000);
    const incomplete = mergeCodexWindows(first, { secondary: quota(100, 40, epoch).secondary }, epoch * 1000);
    expect(incomplete.map((w) => w.remaining)).toEqual([0, 60]);
    expect(mergeCodexWindows(incomplete, quota(20, 40, epoch + 100), epoch * 1000)[0]).toMatchObject({ remaining: 0, incomplete: true });
    expect(mergeCodexWindows(incomplete, quota(20, 40, epoch + 500), epoch * 1000)[0].remaining).toBe(80);
  });

  it('distingue bloqueo semanal de los porcentajes efectivamente medidos', () => {
    const views = mergeCodexWindows([], quota(12, 100, epoch + 200), epoch * 1000);
    const summary = summarize(views, { now: epoch * 1000, error: true });
    expect(summary).toMatchObject({ state: 'stale', weeklyBlocked: true, remaining: 0 });
    expect(summary.windows.map((w) => w.remaining)).toEqual([88, 0]);
  });

  it('conserva el agotamiento Claude y descarta datos antiguos o parciales de esa cuenta', () => {
    const snapshot = (usedPercent: number, receivedAt: number, resetsAt: number) => ({
      accountId: 'claude-qa', accountLabel: null, receivedAt,
      windows: { five_hour: { usedPercent, resetsAt } },
    });
    const first = { qa: snapshot(100, epoch * 1000, epoch + 300) };
    const merged = mergeClaudeSnapshots(first, { qa: snapshot(40, epoch * 1000 + 1, epoch + 100), different: snapshot(1, epoch * 1000, epoch + 300) });
    expect(merged.qa.windows.five_hour.usedPercent).toBe(100);
    expect(merged.different.windows.five_hour.usedPercent).toBe(1);
  });

  it('exige renovación posterior, cuota semanal disponible y dos ventanas efectivas', () => {
    const blockedUntil = epoch + 50;
    const now = (epoch + 60) * 1000;
    expect(codexRecoveryConfirmed(quota(40, 20, epoch + 300), blockedUntil, now, "fixture")).toBe(true);
    expect(codexRecoveryConfirmed(quota(40, 100, epoch + 300), blockedUntil, now, "fixture")).toBe(false);
    expect(codexRecoveryConfirmed(quota(0, 20, blockedUntil), blockedUntil, now, "fixture")).toBe(false);
    expect(codexRecoveryConfirmed({ primary: quota(40, 20, epoch + 300).primary }, blockedUntil, now, "fixture")).toBe(false);
    expect(codexRecoveryConfirmed(null, blockedUntil, now, "fixture")).toBe(false);
  });
});

describe('Fase 6C · preferencias habituales', () => {
  it('recuerda por modelo y proveedor, y descarta esfuerzos retirados', () => {
    const model = { id: 'm', efforts: ['medium', 'high'] } as ModelInfo;
    const saved = { [effortKey('codex', 'm')]: 'high', [effortKey('claude', 'm')]: 'medium' };
    expect(rememberedEffort(saved, 'codex', model)).toBe('high');
    expect(rememberedEffort(saved, 'claude', model)).toBe('medium');
    expect(rememberedEffort(saved, 'codex', { ...model, id: 'other' })).toBeUndefined();
    expect(rememberedEffort(saved, 'codex', { ...model, efforts: ['medium'] })).toBeUndefined();
  });

  it('respeta el proveedor, cuenta preferencias peligrosas y omite empates y retiradas', () => {
    const key = permissionKey('claude');
    expect(habitualPermission({}, 'claude')).toBeUndefined();
    expect(habitualPermission({ [key]: { bypassPermissions: 3, manual: 2 } }, 'claude')).toEqual({ mode: 'bypassPermissions' });
    expect(habitualPermission({ [key]: { bypassPermissions: 3, manual: 3 } }, 'claude')).toBeUndefined();
    expect(habitualPermission({ [key]: { retired: 3, bypassPermissions: 2 } }, 'claude')).toBeUndefined();
    expect(habitualPermission({ [key]: { bypassPermissions: 3, manual: 2 } }, 'codex')).toBeUndefined();
  });
});
