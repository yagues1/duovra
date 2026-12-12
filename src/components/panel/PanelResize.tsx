import { Columns2, PanelRight } from 'lucide-react';
import { useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { clampPanel, HALF_SETTING, panelMax, PANEL_MIN, PREVIEW_WIDTH_SETTING, WIDTH_SETTING } from '../../hooks/useLayout';
import { viewport } from '../../lib/viewport';
import { tr } from '../../i18n';

const STEP = 24;

/**
 * Tirador del borde izquierdo de Workbench (1.0.22). Mientras se arrastra, el ancho se aplica solo
 * como variable CSS en el hueco y en el panel (sin renders de React); al soltar se guarda la
 * preferencia y el layout se recalcula una vez. Doble clic vuelve al ancho automático.
 */
export function PanelResizeHandle({ panel, preview }: { panel: React.RefObject<HTMLDialogElement | null>; preview: boolean }) {
  const [dragging, setDragging] = useState(false);
  const start = useRef({ x: 0, width: 0 });
  const key = preview ? PREVIEW_WIDTH_SETTING : WIDTH_SETTING;
  const current = () => panel.current?.getBoundingClientRect().width ?? 0;
  const apply = (width: number) => {
    const el = panel.current;
    el?.style.setProperty('--panel-w', `${width}px`);
    (el?.parentElement as HTMLElement | null)?.style.setProperty('--panel-w', `${width}px`);
  };
  const clear = () => {
    const el = panel.current;
    el?.style.removeProperty('--panel-w');
    (el?.parentElement as HTMLElement | null)?.style.removeProperty('--panel-w');
  };
  const save = (width: number | null) => {
    const store = useStore.getState();
    if (store.settings[HALF_SETTING] === true) void store.setSetting(HALF_SETTING, false);
    void store.setSetting(key, width);
    // Tras guardar, el layout ya refleja el ancho: se retira el valor provisional.
    requestAnimationFrame(clear);
  };
  const width = Math.round(current());
  return <div className="panel-resize" role="separator" aria-orientation="vertical" tabIndex={0}
    aria-label={tr('Cambiar el ancho de Workbench')} aria-valuemin={PANEL_MIN} aria-valuemax={panelMax(viewport().width)} aria-valuenow={width || undefined}
    data-dragging={dragging || undefined}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { x: event.clientX, width: current() };
      setDragging(true);
    }}
    onPointerMove={(event) => {
      if (!dragging) return;
      apply(clampPanel(start.current.width + start.current.x - event.clientX, viewport().width));
    }}
    onPointerUp={(event) => {
      if (!dragging) return;
      setDragging(false);
      event.currentTarget.releasePointerCapture(event.pointerId);
      const next = clampPanel(start.current.width + start.current.x - event.clientX, viewport().width);
      if (Math.abs(next - start.current.width) < 2) { clear(); return; }
      save(next);
    }}
    onPointerCancel={() => { setDragging(false); clear(); }}
    onDoubleClick={() => { clear(); save(null); }}
    onKeyDown={(event) => {
      const delta = event.key === 'ArrowLeft' ? STEP : event.key === 'ArrowRight' ? -STEP : 0;
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        save(event.key === 'Home' ? PANEL_MIN : panelMax(viewport().width));
        return;
      }
      if (!delta) return;
      event.preventDefault();
      save(clampPanel(current() + delta, viewport().width));
    }} />;
}

/** Alterna entre el ancho estándar y la vista amplia (50 % de la ventana). */
export function PanelWidthToggle() {
  const half = useStore((s) => s.settings[HALF_SETTING] === true);
  const label = half ? tr('Ancho estándar') : tr('Vista amplia (50 %)');
  return <button type="button" className="btn-icon" aria-pressed={half} aria-label={label}
    onClick={() => void useStore.getState().setSetting(HALF_SETTING, !half)}>
    {half ? <PanelRight size={14} aria-hidden /> : <Columns2 size={14} aria-hidden />}
  </button>;
}
