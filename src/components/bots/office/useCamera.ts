import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { NEAR_ZOOM, centerOn, clampCamera, fitCamera, stickAll, zoomAt, type Bounds, type Camera } from '../../../lib/bots/office/camera';
import type { Point } from '../../../lib/bots/office/iso';

const STEP = 1.35;
/** Tiempo en el que la cámara recorre dos tercios de lo que le falta. */
const EASE_MS = 85;
const DRAG_SLOP = 4;

export interface OfficeCamera {
  fit: () => void;
  zoom: (direction: 1 | -1) => void;
  focus: (point: Point, k?: number) => void;
  pan: (dx: number, dy: number) => void;
  /** El último gesto fue un arrastre: el clic que lo cierra no cuenta. */
  dragged: () => boolean;
}

/**
 * Pan y zoom del plano. Escribe directamente en el DOM: mover la cámara no vuelve a renderizar la escena.
 * `bounds` es la planta entera, de la que no se sale; `core`, lo que se encuadra al abrir.
 * Mientras nadie la toque, la planta se reencuadra sola al cambiar el tamaño de la ventana o crecer.
 */
export function useCamera(view: RefObject<HTMLDivElement | null>, world: RefObject<HTMLDivElement | null>, bounds: Bounds, core: Bounds, still: boolean, onMove: () => void): OfficeCamera {
  const state = useRef({ now: { x: 0, y: 0, k: 1 } as Camera, target: { x: 0, y: 0, k: 1 } as Camera, frame: 0, last: 0, touched: false, dragged: false, ready: false, size: { w: 1, h: 1 } });
  const live = useRef({ bounds, core, still, onMove });
  live.current = { bounds, core, still, onMove };

  // Se mide al cambiar de tamaño, no en cada cuadro: leerlo mientras se pinta obligaría a recalcular el plano.
  const size = useCallback(() => state.current.size, []);

  const paint = useCallback(() => {
    const el = world.current;
    if (!el) return;
    const { x, y, k } = state.current.now;
    el.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
    el.toggleAttribute('data-near', k >= NEAR_ZOOM);
    // La escala se escribe solo en los rótulos: heredada desde el plano, cada paso de zoom recalcularía miles de nodos.
    for (const label of el.querySelectorAll<HTMLElement>('[data-label]')) if (label.style.getPropertyValue('--k') !== String(k)) label.style.setProperty('--k', String(k));
    // Al acercarse, el rótulo de cada estancia la acompaña en vez de quedarse fuera por arriba.
    const labels = [...el.querySelectorAll<HTMLElement>('[data-stick]')];
    const tags = labels.map((label) => { const [x, y, w, d, tx, ty] = label.dataset.stick!.split(' ').map(Number); return { at: { x: tx, y: ty }, room: { x, y, w, d } }; });
    stickAll(tags, state.current.now, state.current.size).forEach((move, i) => {
      labels[i].toggleAttribute('data-off', !move.shown);
      labels[i].style.transform = move.x || move.y ? `translate(${move.x.toFixed(1)}px, ${move.y.toFixed(1)}px)` : '';
    });
  }, [world]);
  // Un rótulo recién montado (un bot nuevo) también necesita su escala.
  useLayoutEffect(paint);

  const settle = useCallback(() => {
    const s = state.current;
    cancelAnimationFrame(s.frame);
    s.frame = 0;
    s.now = s.target;
    world.current?.removeAttribute('data-moving');
    paint();
  }, [paint, world]);

  const go = useCallback((target: Camera, jump = false) => {
    const s = state.current;
    s.target = clampCamera(target, live.current.bounds, size());
    if (jump || live.current.still) { settle(); return; }
    if (s.frame) return;
    // Solo durante el gesto: fuera de él, el navegador vuelve a rasterizar nítido a la escala final.
    world.current?.setAttribute('data-moving', '');
    s.last = performance.now();
    const step = (time: number) => {
      const ease = 1 - Math.exp(-Math.min(50, time - s.last) / EASE_MS);
      s.last = time;
      const { now, target: to } = s;
      if (Math.abs(to.x - now.x) + Math.abs(to.y - now.y) < 0.4 && Math.abs(to.k / now.k - 1) < 0.001) { settle(); return; }
      s.now = { x: now.x + (to.x - now.x) * ease, y: now.y + (to.y - now.y) * ease, k: now.k + (to.k - now.k) * ease };
      paint();
      s.frame = requestAnimationFrame(step);
    };
    s.frame = requestAnimationFrame(step);
  }, [paint, settle, size, world]);

  const minZoom = useCallback(() => Math.min(0.5, fitCamera(live.current.core, size()).k * 0.8), [size]);
  const fit = useCallback(() => { state.current.touched = false; live.current.onMove(); go(fitCamera(live.current.core, size())); }, [go, size]);

  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    const refit = () => {
      const s = state.current;
      const jump = !s.ready;
      s.size = { w: el.clientWidth || 1, h: el.clientHeight || 1 };
      s.ready = true;
      go(s.touched ? s.target : fitCamera(live.current.core, size()), jump);
    };
    refit();
    const observer = new ResizeObserver(() => { state.current.ready = false; refit(); });
    observer.observe(el);
    return () => observer.disconnect();
  }, [core.x, core.y, core.w, core.h, go, size, view]);

  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const events = new AbortController();
    const opts = { signal: events.signal };
    const local = (event: MouseEvent) => { const r = el.getBoundingClientRect(); return { x: event.clientX - r.left, y: event.clientY - r.top }; };
    el.addEventListener('wheel', (event) => {
      event.preventDefault();
      const s = state.current;
      const delta = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
      s.touched = true;
      live.current.onMove();
      go(zoomAt(s.target, local(event), s.target.k * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.0016)), minZoom()));
    }, { ...opts, passive: false });
    let drag: { id: number; x: number; y: number; from: Camera } | null = null;
    el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 && event.button !== 1) return;
      state.current.dragged = false;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, from: state.current.target };
    }, opts);
    el.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      const s = state.current;
      if (!s.dragged) {
        if (Math.hypot(dx, dy) < DRAG_SLOP) return;
        s.dragged = s.touched = true;
        el.setPointerCapture(event.pointerId);
        el.setAttribute('data-dragging', '');
        live.current.onMove();
      }
      cancelAnimationFrame(s.frame);
      s.frame = 0;
      world.current?.setAttribute('data-moving', '');
      s.now = s.target = clampCamera({ ...drag.from, x: drag.from.x + dx, y: drag.from.y + dy }, live.current.bounds, size());
      paint();
    }, opts);
    const drop = () => {
      if (drag && state.current.dragged) world.current?.removeAttribute('data-moving');
      drag = null;
      el.removeAttribute('data-dragging');
    };
    el.addEventListener('pointerup', drop, opts);
    el.addEventListener('pointercancel', drop, opts);
    return () => { events.abort(); cancelAnimationFrame(state.current.frame); state.current.frame = 0; };
  }, [go, minZoom, paint, size, view, world]);

  return useMemo(() => ({
    fit,
    zoom: (direction) => {
      const s = state.current, { w, h } = size();
      s.touched = true;
      live.current.onMove();
      go(zoomAt(s.target, { x: w / 2, y: h / 2 }, s.target.k * (direction > 0 ? STEP : 1 / STEP), minZoom()));
    },
    focus: (point, k) => {
      const s = state.current;
      s.touched = true;
      go(centerOn(point, k ?? s.target.k, size()));
    },
    pan: (dx, dy) => {
      const s = state.current;
      s.touched = true;
      live.current.onMove();
      go({ ...s.target, x: s.target.x + dx, y: s.target.y + dy });
    },
    dragged: () => state.current.dragged,
  }), [fit, go, minZoom, size]);
}
