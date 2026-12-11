// Atajos de teclado personalizables (1.0.23).
//
// Cada acción declara su combinación predeterminada en texto (`Ctrl+Shift+P`, `Alt+M`); `Ctrl`
// significa la tecla principal del sistema (⌘ en macOS). El usuario
// puede cambiarla en Ajustes → Atajos de teclado; las combinaciones propias se guardan en el ajuste
// `ui.shortcuts` (id → combinación) y nunca pueden repetirse ni ocupar una combinación reservada.

import { isMac } from './platform';

/**
 * `mod` es la tecla principal: Cmd (⌘) en macOS y Ctrl en Windows y Linux. Se guarda como `Ctrl+…`
 * (formato histórico de `ui.shortcuts`), así que las combinaciones propias sirven en los tres sistemas.
 */
export interface Combo { key: string; mod: boolean; shift: boolean; alt: boolean }

export const SHORTCUTS_SETTING = 'ui.shortcuts';

/** Combinaciones que Duovra no permite asignar: edición de texto, envío y cierre de la ventana. */
const RESERVED = ['Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+Enter', 'Alt+F4', 'Ctrl+W'];
/** macOS: además, salir, ocultar y minimizar (⌘Q, ⌘H, ⌘M). */
const RESERVED_MAC = ['Ctrl+Q', 'Ctrl+H', 'Ctrl+M'];

const KEY_NAMES: Record<string, string> = { ' ': 'Space', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', escape: 'Esc', enter: 'Enter', tab: 'Tab' };
const MODIFIER_KEYS = new Set(['control', 'shift', 'alt', 'meta', 'altgraph', 'os']);
const MOD_NAMES = new Set(['ctrl', 'mod', 'cmd', 'command', '⌘']);

const normalizeKey = (key: string) => key.length === 1 ? key.toLowerCase() : key.toLowerCase();

export function parseCombo(text: string): Combo | null {
  const parts = text.split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const combo: Combo = { key: '', mod: false, shift: false, alt: false };
  for (const [i, part] of parts.entries()) {
    const lower = part.toLowerCase();
    if (i < parts.length - 1) {
      if (MOD_NAMES.has(lower)) combo.mod = true;
      else if (lower === 'shift' || lower === 'mayús') combo.shift = true;
      else if (lower === 'alt' || lower === 'option') combo.alt = true;
      else return null;
    } else {
      const named = Object.entries(KEY_NAMES).find(([, name]) => name.toLowerCase() === lower)?.[0];
      combo.key = named ?? normalizeKey(part);
    }
  }
  return combo.key ? combo : null;
}

const keyLabel = (key: string) => KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));

/** Texto canónico para guardar y comparar (`Ctrl+Shift+P`), igual en todos los sistemas. */
export function serializeCombo(combo: Combo): string {
  return [combo.mod && 'Ctrl', combo.shift && 'Shift', combo.alt && 'Alt', keyLabel(combo.key)].filter(Boolean).join('+');
}

/** Texto visible: `⌥⇧⌘P` en macOS (orden de Apple), `Ctrl+Shift+P` en Windows y Linux. */
export function formatCombo(combo: Combo): string {
  if (!isMac()) return serializeCombo(combo);
  return [combo.alt && '⌥', combo.shift && '⇧', combo.mod && '⌘', keyLabel(combo.key)].filter(Boolean).join('');
}

/** Clave canónica para comparar combinaciones escritas de formas distintas. */
export const comboId = (combo: Combo) => serializeCombo(combo).toLowerCase();

/**
 * Tecla que identifica el evento. Con Alt (Option en macOS) el carácter cambia según el teclado
 * (p. ej. «µ» con Alt+M), así que para letras y cifras se usa la tecla física (`code`).
 */
function eventKey(event: Pick<KeyboardEvent, 'key' | 'code'>): string {
  const physical = /^Key([A-Z])$/.exec(event.code ?? '')?.[1] ?? /^Digit(\d)$/.exec(event.code ?? '')?.[1];
  return physical ? physical.toLowerCase() : normalizeKey(event.key);
}

type KeyInfo = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>;

/** Tecla principal pulsada y ausencia de la otra (Ctrl en macOS, Cmd/Windows en el resto). */
function modState(event: KeyInfo): { mod: boolean; other: boolean } {
  return isMac() ? { mod: event.metaKey, other: event.ctrlKey } : { mod: event.ctrlKey, other: event.metaKey };
}

/** Combinación pulsada en un evento; `null` si solo se pulsó un modificador o falta Mod/Alt. */
export function comboFromEvent(event: KeyInfo): Combo | null {
  const { mod, other } = modState(event);
  if (other || MODIFIER_KEYS.has(event.key.toLowerCase())) return null;
  if (!mod && !event.altKey) return null;
  return { key: eventKey(event), mod, shift: event.shiftKey, alt: event.altKey };
}

export function matchesCombo(event: KeyInfo, combo: Combo): boolean {
  const { mod, other } = modState(event);
  return !other && mod === combo.mod && event.shiftKey === combo.shift && event.altKey === combo.alt
    && eventKey(event) === combo.key;
}

export const isReserved = (combo: Combo) =>
  [...RESERVED, ...(isMac() ? RESERVED_MAC : [])].some((r) => comboId(parseCombo(r)!) === comboId(combo));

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

/**
 * 1.0.27: atajos fijos del compositor (no personalizables). `Ctrl` es la tecla principal del sistema.
 * - `pasteInline`: pega el portapapeles en línea aunque sea un texto largo.
 * - `queueRecall`: recupera el último mensaje encolado para editarlo en el compositor.
 * - `queuePromote`: adelanta el mensaje más antiguo de la cola y lo envía ya al turno activo.
 */
export const COMPOSER_SHORTCUTS = {
  pasteInline: 'Ctrl+Shift+V',
  queueRecall: 'Alt+ArrowUp',
  queuePromote: 'Ctrl+Shift+Enter',
} as const;

export type ComposerShortcut = keyof typeof COMPOSER_SHORTCUTS;

export function matchesComposerShortcut(event: KeyInfo, id: ComposerShortcut): boolean {
  return matchesCombo(event, parseCombo(COMPOSER_SHORTCUTS[id])!);
}

/** Texto visible del atajo del compositor (`⌥↑` en macOS, `Alt+↑` en Windows y Linux). */
export function composerShortcutLabel(id: ComposerShortcut): string {
  return formatCombo(parseCombo(COMPOSER_SHORTCUTS[id])!);
}
