// Superposición sobre vistas nativas (1.0.23).
//
// Una WebView nativa (Live Preview) siempre se pinta encima del HTML de Duovra. Este módulo decide
// cuándo debe ocultarse y permite a las superficies modales suspenderla de forma síncrona antes de
// mostrarse, sin esperar al siguiente frame: la paleta de comandos y los diálogos de confirmación
// llaman a `suspendNativeViews()` justo antes de `showModal()` y liberan la suspensión al cerrar.

export interface Box { left: number; top: number; right: number; bottom: number }

/** Descripción mínima de una superficie de Duovra candidata a tapar la vista nativa. */
export interface OverlayCandidate {
  box: Box;
  /** Diálogo modal (`showModal`): tapa toda la ventana, se cruce o no. */
  modal: boolean;
  /** La superficie contiene el propio hueco de la vista (Workbench, vista ampliada): nunca la tapa. */
  containsFrame: boolean;
}

/**
 * Superficies flotantes de Duovra: menús, desplegables, sugerencias y diálogos. Los tooltips no
 * cuentan: ocultar la página al pasar por un botón de la barra la haría parpadear.
 */
export const OVERLAY_SELECTOR = [
  'dialog[open]',
  '.popover[data-state="open"]',
  '.gselect-content',
  '.composer-suggestions[data-state="open"]',
  '[role="menu"]',
  '[role="listbox"]',
].join(', ');

const intersects = (a: Box, b: Box) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

/** ¿Alguna superficie tapa el hueco? Los modales siempre; el resto, solo si se cruza con él. */
export function overlayCovers(frame: Box, candidates: readonly OverlayCandidate[], suspended = nativeViewsSuspended()): boolean {
  if (suspended) return true;
  return candidates.some((c) => !c.containsFrame && (c.modal || (c.box.right - c.box.left > 0 && c.box.bottom - c.box.top > 0 && intersects(frame, c.box))));
}

/** Recoge del documento las superficies candidatas para un hueco concreto. */
export function overlayCandidates(frame: Element): OverlayCandidate[] {
  const out: OverlayCandidate[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR)) {
    if (el.id === 'workbench' || el.contains(frame) || el.closest('[inert], [aria-hidden="true"]')) continue;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) continue;
    const modal = el instanceof HTMLDialogElement && el.matches(':modal');
    const r = el.getBoundingClientRect();
    out.push({ box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, modal, containsFrame: false });
  }
  return out;
}

let suspensions = 0;
const listeners = new Set<() => void>();

export const nativeViewsSuspended = () => suspensions > 0;

/** Escucha cambios de suspensión. Devuelve la función para dejar de escuchar. */
export function onNativeOverlayChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Suspende de inmediato todas las vistas nativas (las oculta) hasta llamar a la función devuelta.
 * Es idempotente por llamada: liberar dos veces no descuenta otra suspensión.
 */
export function suspendNativeViews(): () => void {
  suspensions++;
  if (suspensions === 1) listeners.forEach((l) => l());
  let released = false;
  return () => {
    if (released) return;
    released = true;
    suspensions--;
    if (suspensions === 0) listeners.forEach((l) => l());
  };
}
