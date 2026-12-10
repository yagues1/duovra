import { describe, expect, it, vi } from 'vitest';
import { nativeViewsSuspended, onNativeOverlayChange, overlayCovers, suspendNativeViews, type OverlayCandidate } from './nativeOverlay';

const frame = { left: 600, top: 100, right: 1200, bottom: 800 };
const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
const floating = (b = box(0, 0, 10, 10)): OverlayCandidate => ({ box: b, modal: false, containsFrame: false });

describe('superposición sobre la vista nativa', () => {
  it('un modal tapa la vista aunque no se cruce con su hueco', () => {
    expect(overlayCovers(frame, [{ ...floating(), modal: true }], false)).toBe(true);
  });

  it('un menú o diálogo no modal solo la tapa si se cruza con el hueco', () => {
    expect(overlayCovers(frame, [floating(box(0, 0, 300, 300))], false)).toBe(false);
    expect(overlayCovers(frame, [floating(box(1100, 50, 1300, 200))], false)).toBe(true);
    expect(overlayCovers(frame, [floating(box(700, 200, 700, 200))], false), 'una caja vacía no cuenta').toBe(false);
  });

  it('la superficie que contiene el hueco (Workbench) nunca la tapa', () => {
    expect(overlayCovers(frame, [{ box: box(0, 0, 2000, 2000), modal: true, containsFrame: true }], false)).toBe(false);
  });

  it('la suspensión explícita oculta de inmediato y se restaura al liberar la última', () => {
    const listener = vi.fn();
    const off = onNativeOverlayChange(listener);
    const first = suspendNativeViews();
    const second = suspendNativeViews();
    expect(nativeViewsSuspended()).toBe(true);
    expect(overlayCovers(frame, [])).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    first();
    first();
    expect(nativeViewsSuspended(), 'liberar dos veces no descuenta otra suspensión').toBe(true);
    second();
    expect(nativeViewsSuspended()).toBe(false);
    expect(overlayCovers(frame, [])).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
  });
});
