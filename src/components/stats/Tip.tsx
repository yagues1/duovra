/**
 * Detalle flotante de Estadísticas: lo que no cabe en una vista de un vistazo. Aparece al pasar el ratón o al
 * enfocar con el teclado, nunca recibe el puntero y su texto queda enlazado como descripción accesible.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type HTMLAttributes, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface TipRow { label: string; value: string; /** Punto de color: valor de `data-agent`. */ tone?: string; strong?: boolean; /** Parte de la fila anterior: va sangrada y sin punto. */ sub?: boolean }
export interface TipData { title?: string; rows?: readonly TipRow[]; /** Segundo bloque, tras un filo. */ more?: readonly TipRow[]; notes?: readonly string[] }

export const tipText = (tip: TipData) =>
  [tip.title, ...[...(tip.rows ?? []), ...(tip.more ?? [])].map((r) => `${r.label}: ${r.value}`), ...(tip.notes ?? [])].filter(Boolean).join('. ');

const Rows = ({ rows }: { rows: readonly TipRow[] }) => (
  <dl>
    {rows.map((r) => (
      <div key={r.label} data-strong={r.strong || undefined} data-sub={r.sub || undefined}>
        <dt>{r.tone && <i data-agent={r.tone} />}{r.label}</dt>
        <dd>{r.value}</dd>
      </div>
    ))}
  </dl>
);

const GAP = 8;

/** Se coloca junto al elemento (debajo o al lado) y se queda siempre dentro de la ventana. */
export function FloatingTip({ anchor, tip, side = 'below' }: { anchor: DOMRect; tip: TipData; side?: 'below' | 'beside' }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>();
  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = ref.current!;
    const beside = side === 'beside';
    let left = beside ? anchor.right + GAP : anchor.left + anchor.width / 2 - w / 2;
    let top = beside ? anchor.top : anchor.bottom + GAP;
    if (beside && left + w > innerWidth - GAP) left = anchor.left - w - GAP;
    if (!beside && top + h > innerHeight - GAP) top = anchor.top - h - GAP;
    setPos({ left: Math.max(GAP, Math.min(left, innerWidth - w - GAP)), top: Math.max(GAP, Math.min(top, innerHeight - h - GAP)) });
  }, [anchor, tip, side]);
  return createPortal(
    <div ref={ref} className="sv-tip" aria-hidden style={pos ?? { visibility: 'hidden' }}>
      {tip.title && <strong>{tip.title}</strong>}
      {!!tip.rows?.length && <Rows rows={tip.rows} />}
      {!!tip.more?.length && <Rows rows={tip.more} />}
      {tip.notes?.map((note) => <p key={note}>{note}</p>)}
    </div>,
    document.body,
  );
}

/** Al desplazar la vista el ancla se mueve: el detalle se cierra en vez de quedarse atrás. */
export function useCloseOnScroll(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    window.addEventListener('scroll', close, true);
    return () => window.removeEventListener('scroll', close, true);
  }, [open, close]);
}

type TippedProps = Omit<HTMLAttributes<HTMLElement>, 'onSelect'> & {
  tip: TipData;
  children: ReactNode;
  /** Con acción se dibuja como botón. */
  onSelect?: () => void;
};

/** Elemento con detalle flotante. Con `onSelect` es un botón; si no, un grupo que también admite foco. */
export function Tipped({ tip, children, onSelect, ...rest }: TippedProps) {
  const id = useId();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [close] = useState(() => () => setAnchor(null));
  useCloseOnScroll(anchor != null, close);
  const props = {
    ...rest,
    'aria-describedby': id,
    onPointerEnter: (e: PointerEvent<HTMLElement>) => setAnchor(e.currentTarget.getBoundingClientRect()),
    onPointerLeave: close,
    onFocus: (e: FocusEvent<HTMLElement>) => { if (e.currentTarget.matches(':focus-visible')) setAnchor(e.currentTarget.getBoundingClientRect()); },
    onBlur: close,
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Escape') close(); },
  };
  const content = (
    <>
      {children}
      <span id={id} hidden>{tipText(tip)}</span>
      {anchor && <FloatingTip anchor={anchor} tip={tip} />}
    </>
  );
  return onSelect
    ? <button type="button" {...props} onClick={onSelect}>{content}</button>
    : <div role="group" tabIndex={0} {...props}>{content}</div>;
}
