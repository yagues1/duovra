import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import {
  claudeWindows, codexEvent, codexLimitWindows, codexRecoveryConfirmed, codexWindows, compactLabel, completeCodexReading, exhaustedWindowFor, googleWindows,
  mergeClaudeSnapshots, mergeCodexWindows, relabelWindow, summarize, windowLabel,
} from './quota';

afterEach(() => setLocale('es'));

const NOW = 1_800_000_000_000;
const sec = (s: number) => NOW / 1000 + s;
const MONTH = 43_200;
/** Forma real del plan gratuito (codex-cli 0.179): una ventana de 30 días y la secundaria nula. */
const free = (used = 3, resetsAt = sec(86_400), allowed = true) => {
  const codex = { limitId: 'codex', limitName: null, primary: { usedPercent: used, windowDurationMins: MONTH, resetsAt }, secondary: null, planType: 'free' };
  return { accountId: 'acc', ordinaryUsageAllowed: allowed, rateLimits: codex, rateLimitsByLimitId: { codex } };
};
const spark = (used: number) => ({
  limitId: 'codex_spark', limitName: 'GPT-5.3-Codex-Spark',
  primary: { usedPercent: used, windowDurationMins: 300, resetsAt: sec(3_600) }, secondary: { usedPercent: 12, windowDurationMins: 10_080, resetsAt: sec(86_400) },
});

describe('Codex · plan gratuito con una sola ventana de 30 días', () => {
  it('es una lectura completa y vigente, sin ventanas inventadas', () => {
    expect(completeCodexReading(free(), NOW)).toBe(true);
    const summary = summarize(mergeCodexWindows([], free(), NOW), { now: NOW });
    expect(summary).toMatchObject({ state: 'fresh', remaining: 97, weeklyBlocked: false });
    expect(summary.windows.map((w) => w.label)).toEqual(['Ventana de 30 días']);
  });

  it('agotada bloquea el uso general y no añade una ventana de 5 h', () => {
    const summary = summarize(mergeCodexWindows([], free(100, sec(60), false), NOW), { now: NOW });
    expect(summary).toMatchObject({ state: 'fresh', remaining: 0, weeklyBlocked: true });
    expect(summary.windows).toHaveLength(1);
  });

  it('confirma la recuperación con esa única ventana renovada', () => {
    const blockedUntil = sec(-60);
    expect(codexRecoveryConfirmed(free(), blockedUntil, NOW, 'acc')).toBe(true);
    expect(codexRecoveryConfirmed(free(100), blockedUntil, NOW, 'acc')).toBe(false);
    expect(codexRecoveryConfirmed(free(3, sec(10)), sec(10), NOW, 'acc')).toBe(false);
    expect(codexRecoveryConfirmed(free(3, sec(10), false), blockedUntil, NOW, 'acc')).toBe(false);
    expect(codexRecoveryConfirmed(free(), blockedUntil, NOW, 'otra')).toBe(false);
  });

  it('una ventana informada pero ilegible, caducada o ausente no completa la lectura', () => {
    expect(completeCodexReading({ ...free(), rateLimits: { primary: { usedPercent: 3, windowDurationMins: MONTH, resetsAt: null } } }, NOW)).toBe(false);
    expect(completeCodexReading({ ...free(), rateLimits: { ...free().rateLimits, secondary: { usedPercent: 'x' } } }, NOW)).toBe(false);
    expect(completeCodexReading(free(3, sec(-1)), NOW)).toBe(false);
    expect(completeCodexReading({ ...free(), rateLimits: { primary: null, secondary: null } }, NOW)).toBe(false);
  });

  it('al cambiar de plan retira las ventanas que Codex ya no informa', () => {
    const paid = { accountId: 'acc', ordinaryUsageAllowed: true, rateLimits: {
      primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: sec(60) }, secondary: { usedPercent: 20, windowDurationMins: 10_080, resetsAt: sec(600) } } };
    const next = mergeCodexWindows(mergeCodexWindows([], paid, NOW), free(), NOW + 1);
    expect(next.map((w) => w.windowDurationMins)).toEqual([MONTH]);
  });
});

describe('Codex · rateLimitsByLimitId', () => {
  const data = { ...free(), rateLimitsByLimitId: { codex: free().rateLimits, codex_spark: spark(100) } };

  it('expone los límites por modelo aparte del general y sin duplicarlo', () => {
    expect(codexWindows(data)).toHaveLength(1);
    const limits = codexLimitWindows(data);
    expect(limits.map((w) => [w.key, w.label, w.remaining, w.scope])).toEqual([
      ['codex_spark:300', 'Ventana de 5 h · GPT-5.3-Codex-Spark', 0, 'specific'],
      ['codex_spark:10080', 'Ventana de 7 días · GPT-5.3-Codex-Spark', 88, 'specific'],
    ]);
    const summary = summarize(mergeCodexWindows([], data, NOW), { now: NOW });
    expect(summary).toMatchObject({ remaining: 97, weeklyBlocked: false, state: 'fresh' });
    expect(summary.windows.map((w) => w.windowDurationMins)).toEqual([MONTH, 300, 10_080]);
  });

  it('sin el campo, nulo o sin nombre sigue funcionando', () => {
    expect(codexLimitWindows({ rateLimits: free().rateLimits })).toEqual([]);
    expect(codexLimitWindows({ rateLimits: free().rateLimits, rateLimitsByLimitId: null })).toEqual([]);
    expect(codexLimitWindows(null)).toEqual([]);
    expect(codexLimitWindows({ rateLimits: free().rateLimits, rateLimitsByLimitId: { codex_other: { ...spark(1), limitId: 'codex_other', limitName: null } } })[0].label)
      .toBe('Ventana de 5 h · Codex Other');
    expect(mergeCodexWindows(mergeCodexWindows([], data, NOW), { ...free(), rateLimitsByLimitId: undefined }, NOW + 1)).toHaveLength(1);
  });

  it('una notificación de otro límite no pisa la cuota general', () => {
    const before = mergeCodexWindows([], data, NOW);
    const event = codexEvent({ rateLimits: { ...spark(40), limitName: null, primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: sec(7_200) } } }, data);
    const after = mergeCodexWindows(before, event, NOW + 1, { official: false, observed: 2, partial: true });
    expect(after.map((w) => [w.windowDurationMins, w.remaining])).toEqual([[MONTH, 97], [300, 60], [10_080, 88]]);
    expect(after[1].label).toBe('Ventana de 5 h · GPT-5.3-Codex-Spark');
    // La del límite general, con o sin identificador, sigue siendo la general.
    expect(codexWindows(codexEvent({ rateLimits: free(50).rateLimits }, data))[0].remaining).toBe(50);
    expect(codexWindows(codexEvent({ rateLimits: { ...free(50).rateLimits, limitId: null } }, null))[0].remaining).toBe(50);
  });

  it('solo avisa del límite que corresponde al modelo usado', () => {
    const windows = mergeCodexWindows([], data, NOW);
    expect(exhaustedWindowFor(windows, ['gpt-5.3-codex-spark'])?.key).toBe('codex_spark:300');
    expect(exhaustedWindowFor(windows, ['gpt-6-luna'])).toBeUndefined();
    expect(exhaustedWindowFor(mergeCodexWindows([], free(100, sec(60), false), NOW), ['gpt-6-luna'])?.windowDurationMins).toBe(MONTH);
  });

  it('al cambiar de idioma conserva el nombre del modelo', () => {
    const w = codexLimitWindows(data)[0];
    setLocale('en');
    expect(relabelWindow(w).label).toBe('5 h window · GPT-5.3-Codex-Spark');
  });
});

describe('Claude · ventanas dinámicas', () => {
  const w = (usedPercent: number, extra = {}) => ({ usedPercent, resetsAt: sec(3_600), ...extra });
  const snapshot = { accountId: null, accountLabel: null, receivedAt: NOW, windows: {
    seven_day_opus: w(10), seven_day_fable: w(100), seven_day_haiku: w(20), seven_day_oauth_apps: w(30), seven_day_cowork: w(40), seven_day_model_x: w(50),
    seven_day_fable_5_2: w(5), seven_day_gpt_oss: w(5), nimbus_quill: w(60), overage: w(1), seven_day_z: w(2, { label: 'Zeta Pro' }), five_hour: w(1), seven_day: w(2),
  } };
  const labels = () => claudeWindows(snapshot).map((x) => x.label);

  it('conserva todas, con las generales primero y nombres legibles en español', () => {
    expect(labels()).toEqual([
      'Ventana de 5 h', 'Ventana de 7 días',
      'Ventana de 7 días · Opus', 'Ventana de 7 días · Fable', 'Ventana de 7 días · Haiku', 'Ventana de 7 días · Apps OAuth', 'Ventana de 7 días · Cowork',
      'Ventana de 7 días · Model X', 'Ventana de 7 días · Fable 5.2', 'Ventana de 7 días · GPT OSS', 'Nimbus Quill', 'Uso adicional', 'Ventana de 7 días · Zeta Pro',
    ]);
    expect(claudeWindows(snapshot).filter((x) => x.scope !== 'specific').map((x) => x.key)).toEqual(['five_hour', 'seven_day']);
  });

  it('y en inglés, nunca con la clave cruda', () => {
    setLocale('en');
    expect(labels()).toContain('7-day window · OAuth apps');
    expect(labels()).toContain('Extra usage');
    for (const label of labels()) expect(label).not.toMatch(/_|^[a-z]/);
  });

  it('una ventana de modelo agotada no bloquea el resumen y solo avisa a su modelo', () => {
    const windows = claudeWindows(snapshot);
    expect(summarize(windows, { now: NOW })).toMatchObject({ remaining: 98, weeklyBlocked: false });
    expect(exhaustedWindowFor(windows, ['fable', 'claude-fable-5-2'])?.key).toBe('seven_day_fable');
    expect(exhaustedWindowFor(windows, ['claude-fable-5-2'])?.key).toBe('seven_day_fable');
    expect(exhaustedWindowFor(windows, ['claude-haiku-5-5'])).toBeUndefined();
  });

  it('una ventana de versión no se aplica a otra versión de la familia', () => {
    const windows = claudeWindows({ ...snapshot, windows: { seven_day_opus_5: w(100) } });
    expect(exhaustedWindowFor(windows, ['claude-opus-5'])).toBeDefined();
    expect(exhaustedWindowFor(windows, ['claude-opus-5-20260401'])).toBeDefined();
    expect(exhaustedWindowFor(windows, ['claude-opus-5-6'])).toBeUndefined();
  });

  it('una ventana específica antigua no marca toda la cuota como desactualizada', () => {
    const windows = claudeWindows({ ...snapshot, windows: { five_hour: w(1), seven_day_opus: w(10, { receivedAt: NOW - 3_600_000 }) } });
    expect(summarize(windows, { now: NOW })).toMatchObject({ state: 'fresh', reasons: { seven_day_opus: 'aged' } });
  });

  it('retira una ventana específica caducada que el proveedor ya no informa', () => {
    const old = { a: { ...snapshot, windows: { five_hour: w(1), seven_day_opus: { usedPercent: 10, resetsAt: sec(10) }, seven_day_haiku: w(20) } } };
    const next = { a: { ...snapshot, receivedAt: NOW + 60_000, windows: { five_hour: w(2) } } };
    expect(Object.keys(mergeClaudeSnapshots(old, next).a.windows)).toEqual(['five_hour', 'seven_day_haiku']);
  });
});

describe('Google · Gemini y «Claude and GPT»', () => {
  const data = { receivedAt: NOW, groups: [
    { name: 'Gemini Models', general: true, windows: [{ id: 'gemini-5h', windowDurationMins: 300, remainingPercent: 0, resetsAt: sec(60) }, { id: 'gemini-weekly', windowDurationMins: 10_080, remainingPercent: 70, resetsAt: sec(600) }] },
    { name: 'Claude and GPT models', general: false, windows: [{ id: '3p-5h', windowDurationMins: 300, remainingPercent: 100, resetsAt: null }, { id: '3p-weekly', windowDurationMins: 10_080, remainingPercent: 0, resetsAt: sec(600) }] },
  ] };

  it('nombres claros en los dos idiomas y claves distintas de las de Claude Code', () => {
    expect(googleWindows(data).map((w) => w.label)).toEqual(['Ventana de 5 h', 'Ventana semanal', 'Ventana de 5 h · Claude y GPT', 'Ventana semanal · Claude y GPT']);
    const claude = claudeWindows({ accountId: null, accountLabel: null, receivedAt: NOW, windows: { five_hour: { usedPercent: 1, resetsAt: null }, seven_day: { usedPercent: 1, resetsAt: null } } }).map((w) => w.key);
    expect(googleWindows(data).some((w) => claude.includes(w.key))).toBe(false);
    setLocale('en');
    expect(googleWindows(data).map((w) => w.label)).toEqual(['5 h window', 'Weekly window', '5 h window · Claude and GPT', 'Weekly window · Claude and GPT']);
  });

  it('cada grupo solo afecta a sus modelos', () => {
    const windows = googleWindows(data);
    expect(exhaustedWindowFor(windows, ['gemini-4-neon'])?.key).toBe('gemini-5h');
    expect(exhaustedWindowFor(windows, ['claude-opus-5-5'])?.key).toBe('3p-weekly');
    expect(exhaustedWindowFor(windows, ['gpt-oss-120b'])?.key).toBe('3p-weekly');
  });
});

it('la etiqueta compacta pone el nombre delante', () => {
  const [spark5h, spark7d] = codexLimitWindows({ rateLimitsByLimitId: { codex_spark: spark(1) } });
  expect([compactLabel(spark5h), compactLabel(spark7d)]).toEqual(['GPT-5.3-Codex-Spark · 5\u00a0h', 'GPT-5.3-Codex-Spark · 7\u00a0días']);
  setLocale('en');
  expect(compactLabel(spark7d)).toBe('GPT-5.3-Codex-Spark · 7\u00a0days');
  expect(compactLabel({ ...spark7d, name: 'nimbus_quill', windowDurationMins: null })).toBe('Nimbus Quill');
});

it('una ventana de un día se expresa en horas', () => {
  expect(windowLabel(1440)).toBe('Ventana de 24 h');
  expect(windowLabel(MONTH)).toBe('Ventana de 30 días');
});
