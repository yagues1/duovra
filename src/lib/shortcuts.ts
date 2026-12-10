// Atajos de teclado personalizables (1.0.23).
//
// Cada acción declara su combinación predeterminada en texto (`Ctrl+Shift+P`, `Alt+M`). El usuario
// puede cambiarla en Ajustes → Atajos de teclado; las combinaciones propias se guardan en el ajuste
// `ui.shortcuts` (id → combinación) y nunca pueden repetirse ni ocupar una combinación reservada.

export interface Combo { key: string; ctrl: boolean; shift: boolean; alt: boolean }

export const SHORTCUTS_SETTING = 'ui.shortcuts';

/** Combinaciones que Duovra no permite asignar: edición de texto, envío y cierre de la ventana. */
const RESERVED = ['Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+Enter', 'Alt+F4', 'Ctrl+W'];

const KEY_NAMES: Record<string, string> = { ' ': 'Space', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', escape: 'Esc', enter: 'Enter', tab: 'Tab' };
const MODIFIER_KEYS = new Set(['control', 'shift', 'alt', 'meta', 'altgraph', 'os']);

const normalizeKey = (key: string) => key.length === 1 ? key.toLowerCase() : key.toLowerCase();

export function parseCombo(text: string): Combo | null {
  const parts = text.split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const combo: Combo = { key: '', ctrl: false, shift: false, alt: false };
  for (const [i, part] of parts.entries()) {
    const lower = part.toLowerCase();
    if (i < parts.length - 1) {
      if (lower === 'ctrl') combo.ctrl = true;
      else if (lower === 'shift' || lower === 'mayús') combo.shift = true;
      else if (lower === 'alt') combo.alt = true;
      else return null;
    } else {
      const named = Object.entries(KEY_NAMES).find(([, name]) => name.toLowerCase() === lower)?.[0];
      combo.key = named ?? normalizeKey(part);
    }
  }
  return combo.key ? combo : null;
}

export function formatCombo(combo: Combo): string {
  const key = KEY_NAMES[combo.key] ?? (combo.key.length === 1 ? combo.key.toUpperCase() : combo.key[0].toUpperCase() + combo.key.slice(1));
  return [combo.ctrl && 'Ctrl', combo.shift && 'Shift', combo.alt && 'Alt', key].filter(Boolean).join('+');
}

/** Clave canónica para comparar combinaciones escritas de formas distintas. */
export const comboId = (combo: Combo) => formatCombo(combo).toLowerCase();

/**
 * Tecla que identifica el evento. Con Alt, Windows puede dar un carácter distinto (p. ej. «µ» con
 * Alt+M en algunos teclados), así que para letras y cifras se usa la tecla física (`code`).
 */
function eventKey(event: Pick<KeyboardEvent, 'key' | 'code'>): string {
  const physical = /^Key([A-Z])$/.exec(event.code ?? '')?.[1] ?? /^Digit(\d)$/.exec(event.code ?? '')?.[1];
  return physical ? physical.toLowerCase() : normalizeKey(event.key);
}

/** Combinación pulsada en un evento; `null` si solo se pulsó un modificador o falta Ctrl/Alt. */
export function comboFromEvent(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): Combo | null {
  if (event.metaKey || MODIFIER_KEYS.has(event.key.toLowerCase())) return null;
  if (!event.ctrlKey && !event.altKey) return null;
  return { key: eventKey(event), ctrl: event.ctrlKey, shift: event.shiftKey, alt: event.altKey };
}

export function matchesCombo(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>, combo: Combo): boolean {
  return !event.metaKey && event.ctrlKey === combo.ctrl && event.shiftKey === combo.shift && event.altKey === combo.alt
    && eventKey(event) === combo.key;
}

export const isReserved = (combo: Combo) => RESERVED.some((r) => comboId(parseCombo(r)!) === comboId(combo));

/** Combinaciones propias guardadas (solo las válidas). */
export function customBindings(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !!parseCombo(entry[1])));
}

/**
 * Asignación efectiva: predeterminadas más las propias. Si una propia choca con otra (ajuste editado a
 * mano o predeterminada nueva), gana la propia y la otra acción queda sin atajo, nunca dos a la vez.
 */
export function effectiveBindings(defaults: Record<string, string>, custom: Record<string, string>): Record<string, Combo | null> {
  const out: Record<string, Combo | null> = {};
  const taken = new Map<string, string>();
  for (const [id, text] of Object.entries(custom)) {
    if (!(id in defaults)) continue;
    const combo = parseCombo(text);
    if (!combo || isReserved(combo) || taken.has(comboId(combo))) continue;
    out[id] = combo;
    taken.set(comboId(combo), id);
  }
  for (const [id, text] of Object.entries(defaults)) {
    if (id in out) continue;
    const combo = parseCombo(text);
    out[id] = combo && !taken.has(comboId(combo)) ? combo : null;
    if (out[id]) taken.set(comboId(combo!), id);
  }
  return out;
}

export type BindingProblem = { kind: 'reserved' } | { kind: 'conflict'; with: string } | null;

/** ¿Se puede asignar `combo` a `id`? Informa de la acción que ya la usa. */
export function checkBinding(id: string, combo: Combo, bindings: Record<string, Combo | null>): BindingProblem {
  if (isReserved(combo)) return { kind: 'reserved' };
  const other = Object.entries(bindings).find(([other, c]) => other !== id && c && comboId(c) === comboId(combo));
  return other ? { kind: 'conflict', with: other[0] } : null;
}
