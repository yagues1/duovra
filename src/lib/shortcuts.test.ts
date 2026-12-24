import { describe, expect, it } from 'vitest';
import { checkBinding, comboFromEvent, effectiveBindings, formatCombo, matchesCombo, parseCombo } from './shortcuts';

const key = (k: string, mods: Partial<{ ctrl: boolean; shift: boolean; alt: boolean; code: string }> = {}) => ({
  key: k, code: mods.code ?? (k.length === 1 && /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : ''),
  ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: false,
});

describe('atajos personalizables', () => {
  it('lee y escribe combinaciones de forma canónica', () => {
    expect(formatCombo(parseCombo('ctrl+shift+p')!)).toBe('Ctrl+Shift+P');
    expect(formatCombo(parseCombo('Alt+M')!)).toBe('Alt+M');
    expect(formatCombo(parseCombo('Ctrl+,')!)).toBe('Ctrl+,');
    expect(parseCombo('Hiper+K')).toBeNull();
  });

  it('reconoce Alt+M por la tecla física aunque Windows dé otro carácter', () => {
    expect(matchesCombo(key('µ', { alt: true, code: 'KeyM' }), parseCombo('Alt+M')!)).toBe(true);
    expect(matchesCombo(key('m', { alt: true, ctrl: true }), parseCombo('Alt+M')!)).toBe(false);
    expect(matchesCombo(key('J', { ctrl: true }), parseCombo('Ctrl+J')!)).toBe(true);
  });

  it('solo graba combinaciones con Ctrl o Alt y una tecla que no sea un modificador', () => {
    expect(comboFromEvent(key('j'))).toBeNull();
    expect(comboFromEvent(key('Control', { ctrl: true }))).toBeNull();
    expect(formatCombo(comboFromEvent(key('k', { ctrl: true, shift: true }))!)).toBe('Ctrl+Shift+K');
  });

  it('no permite combinaciones reservadas ni repetidas', () => {
    const bindings = effectiveBindings({ palette: 'Ctrl+Shift+P', toggle: 'Ctrl+J' }, {});
    expect(checkBinding('toggle', parseCombo('Ctrl+C')!, bindings)).toEqual({ kind: 'reserved' });
    expect(checkBinding('toggle', parseCombo('Ctrl+Shift+P')!, bindings)).toEqual({ kind: 'conflict', with: 'palette' });
    expect(checkBinding('toggle', parseCombo('Ctrl+J')!, bindings)).toBeNull();
  });

  it('la combinación propia gana y la acción desplazada queda sin atajo, nunca dos a la vez', () => {
    const bindings = effectiveBindings({ a: 'Ctrl+J', b: 'Ctrl+K' }, { b: 'Ctrl+J', ghost: 'Ctrl+L', a: 'Ctrl+V' });
    expect(formatCombo(bindings.b!)).toBe('Ctrl+J');
    expect(bindings.a).toBeNull();
    expect('ghost' in bindings).toBe(false);
  });
});

describe('rotación de agentes (Alt+M)', () => {
  it('pasa al siguiente agente del selector y vuelve al primero', async () => {
    const { nextAgent, shortcutDefaults } = await import('./actions');
    expect(nextAgent('claude', ['claude', 'codex', 'google'])).toBe('codex');
    expect(nextAgent('google', ['claude', 'codex', 'google'])).toBe('claude');
    expect(nextAgent(undefined, ['claude', 'codex'])).toBe('claude');
    expect(nextAgent('claude', ['claude'])).toBeNull();
    const defaults = shortcutDefaults();
    expect(defaults).toMatchObject({ 'agent-next': 'Alt+M', palette: 'Ctrl+Shift+P' });
    for (const id of ['workbench-toggle', 'git', 'preview']) expect(defaults).not.toHaveProperty(id);
    expect(Object.values(effectiveBindings(defaults, {})).every(Boolean), 'los atajos predeterminados no chocan entre sí').toBe(true);
  });
});
