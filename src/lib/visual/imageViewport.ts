/**
 * Zoom y desplazamiento del visor de imágenes (1.0.38). `x` e `y` son la distancia del centro de la imagen al centro
 * del visor; `scale` 1 es el tamaño real. Solo cuentas: el visor aplica el resultado como `transform`.
 */
export interface Size { width: number; height: number }
export interface Point { x: number; y: number }
export interface ImageView extends Point { scale: number }

export const MAX_ZOOM = 8;
export const ZOOM_STEP = 1.4;

/** Escala con la que la imagen cabe entera, sin ampliarla por encima de su tamaño real. */
export function fitScale(image: Size, box: Size): number {
  if (!image.width || !image.height || box.width <= 0 || box.height <= 0) return 1;
  return Math.min(1, box.width / image.width, box.height / image.height);
}

/** Impide sacar la imagen del visor; en el eje en que cabe entera, queda centrada. */
export function clampView(view: ImageView, image: Size, box: Size): ImageView {
  const clamp = (value: number, extent: number, room: number) => {
    const limit = Math.max(0, (extent * view.scale - room) / 2);
    return Math.min(limit, Math.max(-limit, value)) || 0;
  };
  return { scale: view.scale, x: clamp(view.x, image.width, box.width), y: clamp(view.y, image.height, box.height) };
}

/** Cambia la escala dejando quieto el punto `at` (relativo al centro del visor). Nunca baja del ajuste. */
export function zoomTo(view: ImageView, scale: number, image: Size, box: Size, at: Point = { x: 0, y: 0 }): ImageView {
  const next = Math.min(MAX_ZOOM, Math.max(fitScale(image, box), scale));
  const ratio = next / view.scale;
  return clampView({ scale: next, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio }, image, box);
}

/** Factor de zoom de un paso de rueda, o de un pellizco del panel táctil (llega como rueda con Ctrl). */
export function wheelFactor(delta: number, mode: number, pinch: boolean): number {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? 240 : 1);
  return Math.exp(-Math.max(-240, Math.min(240, pixels)) * (pinch ? 0.01 : 0.0022));
}

/** Doble clic: del ajuste al tamaño real (o al doble, si ya se veía entero) y vuelta. */
export function doubleClickScale(view: ImageView, image: Size, box: Size): number {
  const fit = fitScale(image, box);
  return view.scale > fit * 1.01 ? fit : Math.max(1, fit * 2);
}
