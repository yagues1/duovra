import { useSyncExternalStore } from 'react';
import { useStore } from '../state/store';
import { viewport } from '../lib/viewport';

/**
 * Distribución adaptable de la ventana (AUD-002). Se calcula a partir del ancho lógico real, sin
 * aumentar el mínimo de 760 × 520 declarado en tauri.conf.json.
 *
 * - Ancha: barra lateral completa + chat + panel derecho en línea (si está abierto).
 * - Intermedia: el panel solo va en línea si al chat le quedan al menos CHAT_MIN px; si no, se
 *   superpone sobre el chat como hoja flotante.
 * - Estrecha (< NAV_COMPACT): la barra de conversaciones se oculta; al mostrarla se abre como cajón
 *   superpuesto y se cierra al elegir destino, con Escape o pulsando fuera.
 *
 * 1.0.15: el Dock global (DOCK_W) está siempre a la izquierda y nunca se expande. La barra de
 * conversaciones se muestra u oculta aparte: `rail` significa ahora «barra de conversaciones oculta».
 */
export const NAV_COMPACT = 840;
export const CHAT_MIN = 520;
/** Anchura del Dock global y separación con la barra de conversaciones (`--pane-gap`). */
export const DOCK_W = 56;
export const SIDEBAR_W = 242;
const GAP = 8;


function subscribe(cb: () => void) {
  window.addEventListener('resize', cb);
  return () => window.removeEventListener('resize', cb);
}
const width = () => viewport().width;

export function panelWidth(vw: number, wide = false) {
  // Live Preview necesita más ancho para que la página sea útil sin ampliarla.
  if (wide) return Math.round(Math.min(860, Math.max(420, vw * 0.4)));
  return Math.round(Math.min(450, Math.max(304, vw * 0.25)));
}

export interface Layout {
  vw: number;
  compactNav: boolean;
  /** Barra de conversaciones oculta (por preferencia o por falta de espacio). */
  rail: boolean;
  /** Ancho que ocupa la navegación a la izquierda del chat: Dock más, si se muestra, la barra de conversaciones. */
  sidebarW: number;
  panelMode: 'inline' | 'overlay';
  inlinePanelW: number;
  overlayPanelW: number;
  panelW: number;
}

/**
 * `settingsOpen` reduce la barra de proyectos a un riel. Desde 1.0.0 Ajustes es un diálogo sobre la
 * vista actual y no lo usa: se conserva para quien calcule una disposición con Ajustes a pantalla completa.
 */
export function computeLayout(vw: number, userCollapsed: boolean, settingsOpen = false, wide = false): Layout {
  const compactNav = vw < NAV_COMPACT;
  const rail = compactNav || userCollapsed || settingsOpen;
  const sidebarW = DOCK_W + (rail ? 0 : GAP + SIDEBAR_W);
  const inlinePanelW = panelWidth(vw, wide);
  const room = vw - sidebarW - inlinePanelW - 40;
  const panelMode = room >= CHAT_MIN ? 'inline' : 'overlay';
  const overlayPanelW = Math.min(wide ? 860 : 500, vw - sidebarW - 24);
  const panelW = panelMode === 'inline' ? inlinePanelW : overlayPanelW;
  return { vw, compactNav, rail, sidebarW, panelMode, inlinePanelW, overlayPanelW, panelW };
}

export function useLayout(): Layout {
  const vw = useSyncExternalStore(subscribe, width, () => 1360);
  const collapsed = useStore((s) => s.settings['ui.sidebarCollapsed'] === true);
  const wide = useStore((s) => s.panel.active === 'preview');
  return computeLayout(vw, collapsed, false, wide);
}
