import { useSyncExternalStore } from 'react';
import { useStore } from '../state/store';
import { viewport } from '../lib/viewport';

/**
 * Distribución adaptable de la ventana (AUD-002). Se calcula a partir del ancho lógico real, sin
 * aumentar el mínimo de 760 × 520 declarado en tauri.conf.json.
 *
 * - Ancha: barra lateral completa + chat.
 * - Estrecha (< NAV_COMPACT): la barra de conversaciones se oculta; al mostrarla se abre como cajón
 *   superpuesto y se cierra al elegir destino, con Escape o pulsando fuera.
 *
 * 1.0.15: el Dock global (DOCK_W) está siempre a la izquierda y nunca se expande. La barra de
 * conversaciones se muestra u oculta aparte: `rail` significa ahora «barra de conversaciones oculta».
 */
export const NAV_COMPACT = 840;
/** Anchura del Dock global y separación con la barra de conversaciones (`--pane-gap`). */
export const DOCK_W = 56;
export const SIDEBAR_W = 242;
const GAP = 8;

function subscribe(cb: () => void) {
  window.addEventListener('resize', cb);
  return () => window.removeEventListener('resize', cb);
}
const width = () => viewport().width;

export interface Layout {
  vw: number;
  compactNav: boolean;
  /** Barra de conversaciones oculta (por preferencia o por falta de espacio). */
  rail: boolean;
  /** Ancho que ocupa la navegación a la izquierda del chat: Dock más, si se muestra, la barra de conversaciones. */
  sidebarW: number;
}

export function computeLayout(vw: number, userCollapsed: boolean): Layout {
  const compactNav = vw < NAV_COMPACT;
  const rail = compactNav || userCollapsed;
  return { vw, compactNav, rail, sidebarW: DOCK_W + (rail ? 0 : GAP + SIDEBAR_W) };
}

export function useLayout(): Layout {
  const vw = useSyncExternalStore(subscribe, width, () => 1360);
  const collapsed = useStore((s) => s.settings['ui.sidebarCollapsed'] === true);
  return computeLayout(vw, collapsed);
}
