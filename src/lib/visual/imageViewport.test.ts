import { describe, expect, it } from 'vitest';
import { clampView, doubleClickScale, fitScale, MAX_ZOOM, wheelFactor, zoomTo } from './imageViewport';

const photo = { width: 2000, height: 1000 }, box = { width: 1000, height: 800 };

describe('visor de imágenes: zoom y desplazamiento', () => {
  it('ajusta sin ampliar y tolera medidas vacías', () => {
    expect(fitScale(photo, box)).toBe(0.5);
    expect(fitScale({ width: 100, height: 50 }, box)).toBe(1);
    expect(fitScale({ width: 0, height: 0 }, box)).toBe(1);
  });

  it('amplía sobre el puntero: el punto señalado no se mueve', () => {
    const at = { x: 200, y: -50 };
    const next = zoomTo({ scale: 1, x: 0, y: 0 }, 2, photo, box, at);
    expect(next.scale).toBe(2);
    // Punto de la imagen bajo el puntero antes y después.
    expect((at.x - next.x) / 2).toBeCloseTo(200);
    expect((at.y - next.y) / 2).toBeCloseTo(-50);
  });

  it('nunca baja del ajuste, pasa del máximo ni pierde la imagen de vista', () => {
    expect(zoomTo({ scale: 1, x: 300, y: 0 }, 0.01, photo, box)).toEqual({ scale: 0.5, x: 0, y: 0 });
    expect(zoomTo({ scale: 1, x: 0, y: 0 }, 99, photo, box).scale).toBe(MAX_ZOOM);
    expect(clampView({ scale: 1, x: 9999, y: 9999 }, photo, box)).toEqual({ scale: 1, x: 500, y: 100 });
  });

  it('doble clic alterna entre ajuste y tamaño real, o el doble si ya cabía', () => {
    expect(doubleClickScale({ scale: 0.5, x: 0, y: 0 }, photo, box)).toBe(1);
    expect(doubleClickScale({ scale: 1, x: 0, y: 0 }, photo, box)).toBe(0.5);
    expect(doubleClickScale({ scale: 1, x: 0, y: 0 }, { width: 100, height: 50 }, box)).toBe(2);
  });

  it('la rueda es simétrica y acotada, y el pellizco responde más', () => {
    expect(wheelFactor(100, 0, false) * wheelFactor(-100, 0, false)).toBeCloseTo(1);
    expect(wheelFactor(-3, 1, false)).toBeCloseTo(wheelFactor(-48, 0, false));
    expect(wheelFactor(-9999, 0, false)).toBe(wheelFactor(-240, 0, false));
    expect(wheelFactor(-10, 0, true)).toBeGreaterThan(wheelFactor(-10, 0, false));
  });
});
