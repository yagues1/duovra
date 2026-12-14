import { X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { suspendNativeViews } from '../../lib/nativeOverlay';
import { tr } from '../../i18n';

/** Hoja modal de la sección: título, contenido con desplazamiento y acciones siempre a la vista. */
export function BotDialog({ title, onClose, onSubmit, footer, width = 560, children }: {
  title: string; onClose: () => void; onSubmit: () => void; footer: ReactNode; width?: number; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    const resume = suspendNativeViews();
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog.close();
      resume();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return createPortal(
    <dialog ref={ref} className="surface-popup bot-dialog" style={{ width }} aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <form onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
        <header className="bot-dialog-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="btn-icon" aria-label={tr('Cerrar')} onClick={onClose}><X size={16} aria-hidden /></button>
        </header>
        <div className="bot-dialog-body">{children}</div>
        <footer className="bot-dialog-foot">{footer}</footer>
      </form>
    </dialog>,
    document.body,
  );
}
