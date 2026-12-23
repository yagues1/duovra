/** Dónde se abre una ficha de la Oficina: junto a lo que señala, dentro del plano y sin pisar los controles. */
export interface Rect { left: number; top: number; right: number; bottom: number }
export type Side = 'bottom' | 'top' | 'left' | 'right';
export interface CardPlace { left: number; top: number; side: Side; /** Solo si no cabe entera. */ maxHeight?: number }

const GAP = 8;
const SHORTEST = 140;
const covers = (a: Rect, b: Rect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/**
 * Prueba los cuatro lados y, si algo estorba, los sitios pegados a ese obstáculo. Se queda con el más cercano
 * que no tape al bot; pisar un control no es una opción: antes se recorta la ficha.
 */
export function placeCard(anchor: Rect, size: { w: number; h: number }, area: Rect, avoid: readonly Rect[] = []): CardPlace {
  const cx = (anchor.left + anchor.right) / 2, cy = (anchor.top + anchor.bottom) / 2;
  const { w } = size;
  for (let h = Math.min(size.h, area.bottom - area.top); ; h *= 0.9) {
    const clampX = (x: number) => Math.max(area.left, Math.min(x, area.right - w));
    const clampY = (y: number) => Math.max(area.top, Math.min(y, area.bottom - h));
    const across = [cx - w / 2, ...avoid.flatMap((r) => [r.left - GAP - w, r.right + GAP])].map(clampX);
    const along = [cy - h / 2, ...avoid.flatMap((r) => [r.top - GAP - h, r.bottom + GAP])].map(clampY);
    const spots: CardPlace[] = [
      ...across.map((left) => ({ left, top: clampY(anchor.bottom + GAP), side: 'bottom' as const })),
      ...along.map((top) => ({ left: clampX(anchor.right + GAP), top, side: 'right' as const })),
      ...along.map((top) => ({ left: clampX(anchor.left - GAP - w), top, side: 'left' as const })),
      ...across.map((left) => ({ left, top: clampY(anchor.top - GAP - h), side: 'top' as const })),
    ];
    let best: CardPlace | null = null, cost = Infinity;
    for (const spot of spots) {
      const card = { left: spot.left, top: spot.top, right: spot.left + w, bottom: spot.top + h };
      if (avoid.some((r) => covers(card, r) > 0)) continue;
      const far = Math.hypot(spot.left + w / 2 - cx, spot.top + h / 2 - cy);
      const next = covers(card, anchor) * 100 + far + (spot.side === 'bottom' ? 0 : 60);
      if (next < cost) { best = spot; cost = next; }
    }
    if (best) return { ...best, left: Math.round(best.left), top: Math.round(best.top), ...(h < size.h ? { maxHeight: Math.floor(h) } : {}) };
    if (h < SHORTEST) return { left: Math.round(clampX(cx - w / 2)), top: Math.round(area.top), side: 'bottom', maxHeight: SHORTEST };
  }
}
