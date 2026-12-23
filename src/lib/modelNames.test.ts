import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { baseModel, modelKeyName, modelName } from './modelNames';
import type { AgentId } from './types';

afterEach(() => setLocale('es'));

describe('nombres de modelo', () => {
  it('nombre formal sin proveedor, esfuerzo, ventana ni fecha', () => {
    const names: [AgentId, string, string][] = [
      ['claude', 'claude-opus-5-6', 'Opus 5.6'], ['claude', 'claude-opus-5-5', 'Opus 5.5'], ['claude', 'claude-opus-5', 'Opus 5'],
      ['claude', 'claude-sonnet-5-6[1m]', 'Sonnet 5.6'], ['claude', 'claude-haiku-5-5-20261001', 'Haiku 5.5'], ['claude', 'haiku', 'Haiku 5.5'],
      ['claude', 'claude-3-5-haiku', 'Haiku 3.5'], ['google', 'gemini-4-neon-high', 'Neon 4'], ['google', 'gemini-4-neon-xhigh', 'Neon 4'],
      ['google', 'gemini-helium', 'Helium'], ['google', 'gemini-3.5-flash-lite', 'Flash Lite 3.5'], ['google', 'claude-opus-5-5-medium', 'Opus 5.5'],
      ['google', 'gemini-pro-orchestrator-neon', 'Orchestrator · Neon'], ['google', 'gemini-pro-orchestrator', 'Orchestrator · Carbon'],
      ['codex', 'gpt-6-luna', 'GPT-6 Luna'], ['codex', 'gpt-6.2-sol', 'GPT-6.2 Sol'], ['codex', 'gpt-5.1-codex-max', 'GPT-5.1 Codex Max'],
    ];
    for (const [agent, id, name] of names) expect(modelName(agent, id), id).toBe(name);
  });

  it('un alias sin versión conocida se nombra limpio, sin inventar la versión', () => {
    expect(modelName('claude', 'opus')).toBe('Opus');
    expect(modelName('claude', 'default')).toBe('Predeterminado');
    expect(modelName('claude', '')).toBe('Modelo sin registrar');
    setLocale('en');
    expect(modelName('claude', null)).toBe('Unrecorded model');
  });

  it('en Codex `-max` es parte del modelo; en los demás, un esfuerzo', () => {
    expect(baseModel('codex', 'gpt-5.1-codex-max')).toBe('gpt-5.1-codex-max');
    expect(baseModel('google', 'gemini-4-carbon-max')).toBe('gemini-4-carbon');
  });

  it('el mismo modelo servido por dos proveedores se distingue por el proveedor', () => {
    const keys = ['claude/claude-opus-5-5', 'google/claude-opus-5-5', 'google/gemini-4-neon'];
    expect(keys.map((k) => modelKeyName(k, (a) => a.toUpperCase(), keys))).toEqual(['Opus 5.5 · CLAUDE', 'Opus 5.5 · GOOGLE', 'Neon 4']);
  });
});
