import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { tr } from '../../i18n';

/** Diálogo modal a ventana casi completa. Al cerrarse devuelve el foco a lo que lo abrió. */
export function ExpandedVisual({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-close-visual]')?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} className="visual-expanded" aria-labelledby={id}
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); close(); }}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <span id={id} className="sr-only">{tr('{title} · Vista ampliada', { title })}</span>
    {children}
  </dialog>;
}
