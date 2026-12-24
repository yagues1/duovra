import { useActivityCenter } from '../state/activityCenter';
import { resolvePrefs, useStore } from '../state/store';
import { NAV_COMPACT } from '../hooks/useLayout';
import { viewport } from './viewport';
import type { AgentId } from './types';
import { tr } from '../i18n';
import { RUNNABLE_IDS } from './providers';
import { customBindings, effectiveBindings, formatCombo, matchesCombo, SHORTCUTS_SETTING, type Combo } from './shortcuts';

type State = ReturnType<typeof useStore.getState>;
/** Atajo predeterminado (personalizable en Ajustes → Atajos de teclado). */
interface Shortcut { combo: string; chatOnly?: boolean }
interface Action {
  id: string;
  label: string;
  slash?: string;
  shortcut?: Shortcut;
  available?: (state: State) => boolean;
  run: (state: State) => void;
  hidden?: boolean;
}

const workspace = (view?: 'files' | 'git' | 'preview') => (state: State) => {
  state.setView('chat');
  state.openPanel(view);
};

const hasProject = (state: State) => !!state.activeProjectId;
const hasChat = (state: State) => !!state.activeConversationId;

export function changeAgent(agent: AgentId, conversationId: string) {
  const state = useStore.getState();
  const conversation = state.conversations.find((item) => item.id === conversationId);
  if (conversation) state.setPrefs(conversationId, resolvePrefs(conversation, state, agent));
}

const canSwitchTo = (agent: AgentId) => (state: State) => {
  const id = state.activeConversationId;
  return !!id && !state.runs[id] && state.prefs[id]?.agent !== agent;
};

/** Siguiente agente disponible en el orden del selector (Claude Code → Codex → Google → …). */
export function nextAgent(current: AgentId | undefined, order: readonly AgentId[] = RUNNABLE_IDS): AgentId | null {
  if (order.length < 2) return null;
  const index = current ? order.indexOf(current) : -1;
  return order[(index + 1) % order.length];
}

const canRotate = (state: State) => {
  const id = state.activeConversationId;
  return !!id && !state.runs[id] && RUNNABLE_IDS.length > 1;
};

// Registro local compartido por paleta, teclado y comandos del compositor. En las combinaciones,
// `Ctrl` es la tecla principal del sistema: ⌘ en macOS (ver `shortcuts.ts`).
// `label` es un getter: se traduce al leerse y sigue el idioma activo.
export const actions: readonly Action[] = [
  { id: 'new', get label() { return tr('Nueva conversación'); }, shortcut: { combo: 'Ctrl+N' }, available: hasProject, run: (s) => { void s.newConversation(); } },
  { id: 'workbench-open', get label() { return tr('Abrir Workbench'); }, slash: 'workbench', available: (s) => hasProject(s) && (!s.panel.open || s.view !== 'chat'), run: workspace() },
  { id: 'workbench-close', get label() { return tr('Cerrar Workbench'); }, available: (s) => s.view === 'chat' && s.panel.open, run: (s) => s.closePanel() },
  { id: 'workbench-toggle', get label() { return tr('Mostrar u ocultar Workbench'); }, hidden: true, shortcut: { combo: 'Ctrl+J' }, available: hasProject,
    run: (s) => { if (s.view === 'chat' && s.panel.open) s.closePanel(); else workspace()(s); } },
  { id: 'files', get label() { return tr('Abrir Vista previa'); }, slash: 'archivos', available: hasProject, run: workspace('files') },
  { id: 'git', get label() { return tr('Abrir Cambios'); }, slash: 'git', shortcut: { combo: 'Ctrl+Shift+G' }, available: hasProject, run: workspace('git') },
  { id: 'preview', get label() { return tr('Abrir Live Preview'); }, shortcut: { combo: 'Ctrl+Shift+L' }, available: hasProject, run: workspace('preview') },
  { id: 'find', get label() { return tr('Buscar en la conversación'); }, slash: 'buscar', shortcut: { combo: 'Ctrl+F', chatOnly: true }, available: hasChat, run: (s) => {
    if (s.view === 'chat' && s.chatFind) document.querySelector<HTMLInputElement>('.conversation-search input')?.focus({ preventScroll: true });
    else s.openChatFind();
  } },
  { id: 'settings', get label() { return tr('Abrir Ajustes'); }, shortcut: { combo: 'Ctrl+,' }, run: (s) => s.setView('settings') },
  { id: 'add-project', get label() { return tr('Añadir carpeta como proyecto'); }, run: (s) => { void s.addProject(); } },
  { id: 'manage-projects', get label() { return tr('Gestionar proyectos'); }, run: (s) => s.setView('projects') },
  { id: 'activity-center', get label() { return tr('Activity Center'); }, run: () => useActivityCenter.getState().setOpen(true) },
  { id: 'statistics', get label() { return tr('Abrir estadísticas'); }, shortcut: { combo: 'Ctrl+Shift+E' }, run: (s) => s.setView('stats') },
  { id: 'claude', get label() { return tr('Cambiar a Claude Code'); }, available: canSwitchTo('claude'), run: (s) => changeAgent('claude', s.activeConversationId!) },
  { id: 'codex', get label() { return tr('Cambiar a Codex'); }, available: canSwitchTo('codex'), run: (s) => changeAgent('codex', s.activeConversationId!) },
  { id: 'agent-next', get label() { return tr('Cambiar al siguiente agente'); }, shortcut: { combo: 'Alt+M' }, available: canRotate, run: (s) => {
    const id = s.activeConversationId!;
    const next = nextAgent(s.prefs[id]?.agent);
    if (next) changeAgent(next, id);
  } },
  { id: 'nav', get label() { return tr('Alternar barra lateral'); }, hidden: true, shortcut: { combo: 'Ctrl+B' }, run: (s) => {
    if (viewport().width < NAV_COMPACT) s.setNavDrawer(!s.navDrawer);
    else void s.setSetting('ui.sidebarCollapsed', s.settings['ui.sidebarCollapsed'] !== true);
  } },
];

/** Id del atajo de la paleta de comandos (no es una acción de la propia paleta). */
export const PALETTE_ID = 'palette';

export const shortcutDefaults = (): Record<string, string> => ({
  [PALETTE_ID]: 'Ctrl+Shift+P',
  ...Object.fromEntries(actions.filter((a) => a.shortcut).map((a) => [a.id, a.shortcut!.combo])),
});

/** Atajos efectivos con las combinaciones propias del usuario. */
export function shortcutBindings(settings: Record<string, unknown> = useStore.getState().settings): Record<string, Combo | null> {
  return effectiveBindings(shortcutDefaults(), customBindings(settings[SHORTCUTS_SETTING]));
}

export function shortcutLabel(id: string, settings?: Record<string, unknown>): string | undefined {
  const combo = shortcutBindings(settings)[id];
  return combo ? formatCombo(combo) : undefined;
}

export function usesShortcut(event: KeyboardEvent, id: string, bindings: Record<string, Combo | null>) {
  const combo = bindings[id];
  if (!combo || !matchesCombo(event, combo)) return false;
  const chatOnly = actions.find((a) => a.id === id)?.shortcut?.chatOnly;
  return !chatOnly || event.target instanceof Element && !!event.target.closest('.chat-stage');
}

export function actionAvailable(action: Action, state: State) {
  return state.ready && (action.available?.(state) ?? true);
}

export function runAction(id: string) {
  const state = useStore.getState();
  const action = actions.find((entry) => entry.id === id);
  if (action && actionAvailable(action, state)) action.run(state);
}
