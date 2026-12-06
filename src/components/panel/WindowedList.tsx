import { useState, type ReactNode } from 'react';

/** Ventana pequeña, sin dependencia; las flechas/PageUp/PageDown conservan el scroll nativo. */
export function WindowedList<T>({ items, rowHeight, render, label, height = 320 }: {
  items: T[]; rowHeight: number; render: (item: T, index: number) => ReactNode; label: string; height?: number;
}) {
  const [top, setTop] = useState(0);
  const [focused, setFocused] = useState<number>();
  const large = items.length * rowHeight > height;
  const start = large ? Math.max(0, Math.min(items.length - 1, Math.floor(top / rowHeight) - 8)) : 0;
  const end = large ? Math.min(items.length, start + Math.ceil(height / rowHeight) + 16) : items.length;
  const indices = Array.from({ length: end - start }, (_, offset) => start + offset);
  if (focused != null && focused < items.length && (focused < start || focused >= end)) indices.push(focused);
  indices.sort((a, b) => a - b);
  return <div className="windowed-list" role="region" aria-label={label} tabIndex={large ? 0 : undefined}
    style={large ? { maxHeight: height, overflow: 'auto', overflowAnchor: 'none' } : undefined}
    onScroll={(event) => setTop(event.currentTarget.scrollTop)}
    onFocusCapture={(event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-window-row]');
      setFocused(row ? Number(row.dataset.windowRow) : undefined);
    }}
    onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(undefined); }}
    onKeyDown={(event) => {
      // Tab monta la siguiente ventana antes de abandonar el último elemento visible.
      if (event.key !== 'Tab' || !large) return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')].filter((button) => {
        const index = Number(button.closest<HTMLElement>('[data-window-row]')?.dataset.windowRow);
        return index >= start && index < end;
      });
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0 || !buttons.length || event.target !== document.activeElement) return;
      const next = event.shiftKey ? start - 1 : end;
      if ((event.shiftKey ? index === 0 && start > 0 : index === buttons.length - 1 && end < items.length)) {
        event.preventDefault();
        event.currentTarget.scrollTop = next * rowHeight;
        setTop(next * rowHeight);
        const host = event.currentTarget;
        requestAnimationFrame(() => host.querySelector<HTMLElement>('[data-window-row="' + next + '"] button')?.focus());
      }
    }}>
    <div style={{ position: 'relative', height: items.length * rowHeight }}>
      {indices.map((index) => <div key={index} data-window-row={index}
        style={{ position: 'absolute', top: index * rowHeight, height: rowHeight, width: '100%' }}>{render(items[index], index)}</div>)}
    </div>
  </div>;
}
