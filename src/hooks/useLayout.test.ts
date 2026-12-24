import { describe, expect, it } from 'vitest';
import { computeLayout } from './useLayout';

describe('computeLayout · AUD-002', () => {
  it('en el mínimo declarado (760) contrae la navegación', () => {
    expect(computeLayout(760, false)).toEqual({ vw: 760, compactNav: true, rail: true, sidebarW: 56 });
  });
  it('en anchura intermedia mantiene un chat útil junto a la barra', () => {
    const l = computeLayout(1100, false);
    expect(l.rail).toBe(false);
    expect(1100 - l.sidebarW).toBeGreaterThanOrEqual(520);
  });
  it('el Dock de 56 px se reserva siempre, con o sin barra de conversaciones', () => {
    expect(computeLayout(1366, true).sidebarW).toBe(56);
    expect(computeLayout(1366, false).sidebarW).toBe(56 + 8 + 242);
    expect(computeLayout(800, false).sidebarW).toBe(56);
  });
});
