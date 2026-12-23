import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Minus, Plus, X } from 'lucide-react';
import { clampView, doubleClickScale, fitScale, wheelFactor, zoomTo, ZOOM_STEP, type ImageView, type Size } from '../../lib/visual/imageViewport';
import { tr } from '../../i18n';

export interface LightboxImage { key: string; alt: string }

/** Aire alrededor de la imagen ajustada: deja libres los controles, que están fuera de ella. */
const PAD = { x: 64, y: 64 };

/**
 * Visor de imágenes (1.0.38): fondo translúcido y la imagen, sin marco ni cabecera. Rueda, pellizco, botones, doble clic
 * y teclado para el zoom; arrastrar para moverse al ampliar; ← y → recorren las imágenes del mensaje.
 */
export function Lightbox({ images, index, load, onIndex, onClose }: {
  images: readonly LightboxImage[]; index: number;
  /** Lee el original. Se rechaza si no está disponible. */
  load: (index: number) => Promise<string>;
  onIndex: (index: number) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false), [retry, setRetry] = useState(0);
  const [image, setImage] = useState<Size | null>(null);
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  /** `null`: ajustada; sigue ajustada al cambiar el tamaño de la ventana. */
  const [view, setView] = useState<ImageView | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; view: ImageView } | null>(null);
  const moved = useRef(false);
  /** Hasta el primer zoom no hay transición: la imagen aparece ya en su sitio. */
  const [touched, setTouched] = useState(false);
  const [dragging, setDragging] = useState(false);
  const current = images[index];
  const many = images.length > 1;

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    stage.current!.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = stage.current!;
    const measure = () => setBox({ width: Math.max(1, el.clientWidth - 2 * PAD.x), height: Math.max(1, el.clientHeight - 2 * PAD.y) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const loader = useRef(load);
  loader.current = load;
  useEffect(() => {
    let active = true;
    setUrl(null); setImage(null); setView(null); setError(false); setTouched(false);
    drag.current = null; setDragging(false);
    void loader.current(index).then((data) => { if (active) setUrl(data); }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [index, current?.key, retry]);

  // Ampliada puede ocupar todo el visor; ajustada respeta el aire de los controles.
  const room: Size = { width: box.width + 2 * PAD.x, height: box.height + 2 * PAD.y };
  const fit = image ? fitScale(image, box) : 1;
  const shown: ImageView = view && image && view.scale > fit ? clampView(view, image, room) : { scale: fit, x: 0, y: 0 };
  const zoomed = shown.scale > fit * 1.001;
  const latest = useRef({ image, box, room, shown });
  latest.current = { image, box, room, shown };

  const zoom = useCallback((scale: number | ((view: ImageView) => number), at?: { x: number; y: number }) => {
    const { image: size, box: inner, room: outer, shown: from } = latest.current;
    if (!size) return;
    const min = fitScale(size, inner), next = typeof scale === 'number' ? scale : scale(from);
    const to = next <= min * 1.001 ? null : clampView(zoomTo(from, next, size, inner, at), size, outer);
    if (to) latest.current.shown = to; // Varios pasos de rueda en el mismo fotograma se acumulan.
    else latest.current.shown = { scale: min, x: 0, y: 0 };
    setTouched(true);
    setView(to);
  }, []);
  const pointAt = (event: { clientX: number; clientY: number }) => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
  };

  // React registra `wheel` como pasivo y no dejaría cancelar el zoom de página del pellizco.
  useEffect(() => {
    const el = stage.current!;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoom((from) => from.scale * wheelFactor(event.deltaY, event.deltaMode, event.ctrlKey), pointAt(event));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);

  const go = (step: number) => { const next = index + step; if (next >= 0 && next < images.length) onIndex(next); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const run = {
      ArrowLeft: () => go(-1), ArrowRight: () => go(1),
      '+': () => zoom((v) => v.scale * ZOOM_STEP), '=': () => zoom((v) => v.scale * ZOOM_STEP), '-': () => zoom((v) => v.scale / ZOOM_STEP),
      '0': () => zoom(0), '1': () => zoom(1),
    }[event.key];
    if (!run) return;
    event.preventDefault();
    event.stopPropagation();
    run();
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    moved.current = false;
    if (event.button !== 0 || !zoomed) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view: shown };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from || from.id !== event.pointerId || !image) return;
    const dx = event.clientX - from.x, dy = event.clientY - from.y;
    if (Math.hypot(dx, dy) > 3) moved.current = true;
    setView(clampView({ scale: from.view.scale, x: from.view.x + dx, y: from.view.y + dy }, image, room));
  };
  const endDrag = () => { drag.current = null; setDragging(false); };
  /** Clic fuera de la imagen: cierra. El que termina un arrastre no cuenta. */
  const onClick = (event: React.MouseEvent) => {
    if (moved.current || !(event.target instanceof Element)) return;
    // Con la captura del puntero el clic llega al escenario: se decide por la posición.
    const rect = stage.current!.querySelector('img')?.getBoundingClientRect();
    if (rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) return;
    onClose();
  };

  return createPortal(
    <dialog ref={dialog} className="tool-image-dialog lightbox" aria-label={tr('Visor de imágenes')} onKeyDown={onKeyDown}
      onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={(event) => { if (!event.currentTarget.open) onClose(); }}>
      <div ref={stage} className="lightbox-stage" tabIndex={-1} data-animate={touched || undefined} data-zoomed={zoomed || undefined} data-dragging={dragging || undefined}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onClick={onClick}
        onDoubleClick={(event) => { if (image) zoom(doubleClickScale(shown, image, box), pointAt(event)); }}>
        {url && <img key={current.key} src={url} alt={current.alt} draggable={false} data-ready={!!image || undefined}
          onLoad={(event) => setImage({ width: event.currentTarget.naturalWidth || 1, height: event.currentTarget.naturalHeight || 1 })} onError={() => { setUrl(null); setError(true); }}
          style={image ? { width: image.width, height: image.height, transform: `translate(-50%, -50%) translate(${shown.x}px, ${shown.y}px) scale(${shown.scale})` } : undefined} />}
      </div>
      {!image && <p className="lightbox-note" role="status">{error
        ? <>{tr('Imagen no disponible')} <button type="button" onClick={() => setRetry((n) => n + 1)}>{tr('Reintentar')}</button></>
        : <span className="lightbox-loading">{tr('Cargando…')}</span>}</p>}
      {many && <span className="lightbox-count" role="status" aria-label={tr('Imagen {n} de {total}', { n: index + 1, total: images.length })}>{index + 1} / {images.length}</span>}
      <button type="button" className="lightbox-btn lightbox-close" aria-label={tr('Cerrar')} aria-keyshortcuts="Escape" onClick={onClose}><X size={18} aria-hidden /></button>
      {many && <>
        <button type="button" className="lightbox-btn lightbox-prev" aria-label={tr('Imagen anterior')} aria-keyshortcuts="ArrowLeft" aria-disabled={index === 0 || undefined} onClick={() => go(-1)}><ChevronLeft size={22} aria-hidden /></button>
        <button type="button" className="lightbox-btn lightbox-next" aria-label={tr('Imagen siguiente')} aria-keyshortcuts="ArrowRight" aria-disabled={index === images.length - 1 || undefined} onClick={() => go(1)}><ChevronRight size={22} aria-hidden /></button>
      </>}
      <div className="lightbox-tools" role="group" aria-label={tr('Zoom')}>
        <button type="button" aria-label={tr('Alejar')} disabled={!zoomed} onClick={() => zoom((v) => v.scale / ZOOM_STEP)}><Minus size={16} aria-hidden /></button>
        <output aria-live="off">{Math.round(shown.scale * 100)} %</output>
        <button type="button" aria-label={tr('Acercar')} disabled={!image} onClick={() => zoom((v) => v.scale * ZOOM_STEP)}><Plus size={16} aria-hidden /></button>
        <i aria-hidden />
        <button type="button" aria-pressed={!!image && Math.abs(shown.scale - 1) < .001} aria-label={tr('Tamaño real')} disabled={!image} onClick={() => zoom(1)}>100%</button>
        <button type="button" aria-pressed={!zoomed} disabled={!image} onClick={() => zoom(0)}>{tr('Ajustar')}</button>
      </div>
    </dialog>, document.body);
}
