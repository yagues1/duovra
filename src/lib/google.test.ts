import { beforeAll, describe, expect, it } from 'vitest';
import { AGENT_COLORS } from '../components/mascot/engine/states';
import { googleWindows, summarize } from './quota';
import { globalPermissions, googleModes, isRestricted, permissionSummary, permissionsFor, riskOf } from './permissions';
import { habitualPermission, permissionChoice, permissionKey } from './habitualPreferences';
import { groupModels } from './modelGroups';
import type { ModelInfo } from './types';

/** Lectura normalizada por `google::normalize_usage` a partir de la respuesta real de `agy usage --json` (Fase 2B). */
const USAGE = {
  receivedAt: 1_796_650_000_000,
  groups: [
    { name: 'Gemini Models', general: true, windows: [
      { id: 'gemini-weekly', windowDurationMins: 10080, remainingPercent: 72.9, resetsAt: 1_797_192_490 },
      { id: 'gemini-5h', windowDurationMins: 300, remainingPercent: 41.3, resetsAt: 1_796_656_986 },
    ] },
    { name: 'Claude and GPT models', general: false, windows: [
      { id: '3p-weekly', windowDurationMins: 10080, remainingPercent: 78.9, resetsAt: 1_797_192_327 },
      { id: '3p-5h', windowDurationMins: 300, remainingPercent: 100, resetsAt: null },
    ] },
  ],
};

describe('cuota de Google (agy usage --json)', () => {
  it('ventana de 5 h y semanal de Gemini como generales, terceros como específicas', () => {
    const w = googleWindows(USAGE);
    expect(w.map((x) => x.key)).toEqual(['gemini-5h', 'gemini-weekly', '3p-5h', '3p-weekly']);
    expect(w[0]).toMatchObject({ remaining: 41, windowDurationMins: 300, resetsAt: 1_796_656_986, receivedAt: USAGE.receivedAt });
    expect(w[1]).toMatchObject({ remaining: 73, windowDurationMins: 10080, resetsAt: 1_797_192_490, receivedAt: USAGE.receivedAt });
    expect(w[3]).toMatchObject({ remaining: 79, windowDurationMins: 10080, resetsAt: 1_797_192_327, receivedAt: USAGE.receivedAt });
    expect(w[0].scope).toBeUndefined();
    expect(w[2].scope).toBe('specific');
    expect(w[2].resetsAt).toBeNull();
    expect(w[2].label).toBe('Ventana de 5 h · Claude y GPT');
  });

  it('redondea los porcentajes de Google a enteros sin decimales', () => {
    const w = googleWindows({
      receivedAt: 1_796_650_000_000,
      groups: [
        { name: 'Gemini Models', general: true, windows: [
          { id: 'gemini-5h', windowDurationMins: 300, remainingPercent: 41.6, resetsAt: null },
          { id: 'gemini-weekly', windowDurationMins: 10080, remainingPercent: 72.4, resetsAt: null },
        ] },
      ],
    });
    expect(w[0]).toMatchObject({ remaining: 42, usedPercent: 58 });
    expect(w[1]).toMatchObject({ remaining: 72, usedPercent: 28 });
  });

  it('la tarjeta resume con los datos de Gemini y tolera lecturas vacías o corruptas', () => {
    const s = summarize(googleWindows(USAGE), { now: USAGE.receivedAt });
    expect(s.state).not.toBe('empty');
    expect(googleWindows(null)).toEqual([]);
    expect(googleWindows({ groups: [{ general: true, windows: [{ remainingPercent: 140 }] }] })).toEqual([]);
  });
});

describe('permisos de Google', () => {
  it('perfiles propios, sin sandbox ni aprobación de Codex', () => {
    expect(globalPermissions('google', {})).toEqual({ mode: 'acceptEdits' });
    expect(globalPermissions('google', { 'google.permissionMode': 'readOnly' })).toEqual({ mode: 'readOnly' });
    expect(globalPermissions('google', { 'google.permissionMode': 'manual' })).toEqual({ mode: 'acceptEdits' });
    expect(permissionsFor({ permissionPrefs: { google: { mode: 'auto' } } } as never, 'google', {})).toEqual({ mode: 'auto' });
    expect(googleModes().map((o) => o.value)).toEqual(['readOnly', 'acceptEdits', 'auto']);
    expect(riskOf('google', { mode: 'auto' })).toBe('danger');
    expect(isRestricted('google', { mode: 'readOnly' })).toBe(true);
    expect(permissionSummary('google', { mode: 'readOnly' })).toBe('Solo lectura');
  });

  it('el permiso habitual de Google usa su modo', () => {
    expect(permissionChoice('google', { mode: 'readOnly' })).toBe('readOnly');
    expect(permissionChoice('google', { mode: 'manual' })).toBeUndefined();
    expect(habitualPermission({ [permissionKey('google')]: { readOnly: 3, auto: 1 } }, 'google')).toEqual({ mode: 'readOnly' });
  });
});

describe('catálogo de Google', () => {
  const m = (id: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ id, label: id, efforts: [], ...extra });
  it('cada familia y cada preset de Orchestrator aparecen en la lista principal', () => {
    const models = [
      m('gemini-4-neon', { efforts: ['low', 'medium', 'high', 'xhigh'], group: 'gemini', isDefault: true }),
      m('gemini-4-hydrogen', { efforts: ['low', 'medium'], group: 'gemini' }),
      m('gemini-pro-orchestrator-neon', { group: 'orchestrator', traits: { orchestrator: { planner: 'Neon', executor: 'Gemini 4 Hydrogen' } } }),
      m('gemini-pro-orchestrator', { group: 'orchestrator' }),
    ];
    const g = groupModels(models);
    expect(g.primary.map((x) => x.id)).toEqual(models.map((x) => x.id));
    expect(g.more).toEqual([]);
  });
});

describe('identidad cromática de Google', () => {
  // El entorno de tests no procesa CSS como texto: se lee del disco (módulo de Node resuelto en ejecución).
  const fs = 'node:fs';
  let SOURCES: Record<string, string> = {};
  let tokens = '';
  beforeAll(async () => {
    const { readFileSync } = await import(/* @vite-ignore */ fs) as { readFileSync: (p: URL, e: 'utf8') => string };
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
    SOURCES = Object.fromEntries(['../styles/tokens.css', '../styles/conversation.css', '../styles/settings.css', '../components/mascot/engine/states.ts'].map((p) => [p, read(p)]));
    tokens = SOURCES['../styles/tokens.css'];
  });
  const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim();
  const hexRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');

  it('un único violeta azulado: tokens CSS y mascota coinciden', () => {
    expect(token('agent-google')).toBe(AGENT_COLORS.google.main);
    expect(token('agent-google-rgb')).toBe(hexRgb(AGENT_COLORS.google.main));
    expect(token('agent-google-deep')).toBe(AGENT_COLORS.google.deep);
    expect(token('agent-claude')).toBe(AGENT_COLORS.claude.main);
    expect(token('agent-codex')).toBe(AGENT_COLORS.codex.main);
  });

  it('el tono de Google no se confunde con Claude, Codex ni los estados', () => {
    const hue = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
      const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return (h * 60 + 360) % 360;
    };
    const google = hue(AGENT_COLORS.google.main);
    expect(google).toBeGreaterThan(235);
    expect(google).toBeLessThan(260);
    for (const other of [AGENT_COLORS.claude.main, AGENT_COLORS.codex.main, '#94d6ad', '#f39ca7', '#e8bf7f']) {
      const diff = Math.abs(hue(other) - google);
      expect(Math.min(diff, 360 - diff)).toBeGreaterThan(50);
    }
  });

  it('sin el valor provisional anterior en estilos ni en la mascota', () => {
    expect(Object.values(SOURCES).every((t) => t.length > 100)).toBe(true);
    for (const text of Object.values(SOURCES)) expect(text).not.toMatch(/#9ea8f0|#6d78d6|158 168 240/i);
  });
});
