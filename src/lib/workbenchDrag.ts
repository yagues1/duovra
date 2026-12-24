// Arrastrar desde las listas de Workbench al chat (1.0.23). Con `dragDropEnabled`, WebView2 en Windows
// entrega los arrastres a Tauri y no emite los eventos HTML5 de soltar dentro de la página, así que el
// arrastre interno se hace con eventos de puntero: a partir de unos píxeles aparece una etiqueta que
// sigue al cursor y, al soltarla sobre la conversación, se inserta la mención `@ruta`.
import type { PointerEvent as ReactPointerEvent } from 'react';
import { create } from 'zustand';
import { overChat } from './chatDrop';
import { useStore } from '../state/store';
import { tr } from '../i18n';

export interface WorkbenchDrag {
  /** Ruta relativa (las carpetas acaban en `/`). */
  path: string;
  name: string;
  x: number;
  y: number;
  /** El puntero está sobre la conversación. */
  over: boolean;
}

export const useWorkbenchDrag = create<{ drag: WorkbenchDrag | null }>(() => ({ drag: null }));

const THRESHOLD = 6;

/** Inserta `@"ruta"` en el compositor de la conversación activa (mismo formato que las menciones). */
export function mentionInChat(path: string) {
  const store = useStore.getState();
  const id = store.activeConversationId;
  if (!id) { store.toast(tr('Abre una conversación para mencionar archivos.'), 'error'); return; }
  store.injectDraft(id, '@' + JSON.stringify(path), true);
}

export function beginWorkbenchDrag(event: ReactPointerEvent, path: string, name: string, onDrop: (path: string) => void) {
  if (event.button !== 0 || event.pointerType === 'touch' || useWorkbenchDrag.getState().drag) return;
  const startX = event.clientX;
  const startY = event.clientY;
  let active = false;
  const swallow = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
  const cleanup = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('blur', cancel);
    document.documentElement.removeAttribute('data-workbench-drag');
    useWorkbenchDrag.setState({ drag: null });
  };
  const move = (e: PointerEvent) => {
    if (!active && Math.hypot(e.clientX - startX, e.clientY - startY) < THRESHOLD) return;
    if (!active) {
      active = true;
      document.documentElement.setAttribute('data-workbench-drag', '');
      window.getSelection()?.removeAllRanges();
    }
    useWorkbenchDrag.setState({ drag: { path, name, x: e.clientX, y: e.clientY, over: overChat(e.clientX, e.clientY) } });
  };
  const end = (e: PointerEvent) => {
    const drop = active && e.type === 'pointerup' && overChat(e.clientX, e.clientY);
    cleanup();
    if (!active) return;
    // El clic que sigue al arrastre no abre el archivo ni despliega la carpeta.
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    if (drop) onDrop(path);
  };
  const cancel = () => cleanup();
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !active) return;
    e.preventDefault();
    e.stopPropagation();
    cleanup();
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  window.addEventListener('keydown', key, true);
  window.addEventListener('blur', cancel);
}
