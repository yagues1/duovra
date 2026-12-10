import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLivePreviewHistoryForTests, useLivePreviewHistory } from './livePreviewHistory';
import { useStore } from './store';

describe('Live Preview · historial por conversación (1.0.24)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useStore.setState((s) => ({ settings: { ...s.settings, 'ui.livePreview.conversations': undefined } }));
    resetLivePreviewHistoryForTests();
  });

  it('aísla la pila atrás/adelante, el autocompletado y la última dirección de cada conversación', () => {
    const h = useLivePreviewHistory.getState();
    h.remember('a', 'http://localhost:5173/');
    h.visit('a', 'http://localhost:5173/');
    h.visit('a', 'http://localhost:5173/login');
    h.remember('b', 'http://localhost:3000/buscar?q=secreto');
    h.visit('b', 'http://localhost:3000/buscar?q=secreto');
    const a = h.get('a'), b = h.get('b');
    expect(a.entries).toEqual(['http://localhost:5173/', 'http://localhost:5173/login']);
    expect(a.recent).toEqual(['http://localhost:5173/']);
    expect(b.entries).toEqual(['http://localhost:3000/buscar?q=secreto']);
    expect(a.recent.concat(a.entries).some((u) => u.includes('secreto'))).toBe(false);
    expect(h.get('c')).toMatchObject({ entries: [], index: -1, recent: [] });
  });

  it('atrás y adelante mueven el índice sin apilar; una navegación nueva corta lo que había delante', () => {
    const h = useLivePreviewHistory.getState();
    for (const url of ['http://localhost/1', 'http://localhost/2', 'http://localhost/3']) h.visit('a', url);
    expect(h.step('a', 1)).toBeUndefined();
    expect(h.step('a', -1)).toBe('http://localhost/2');
    h.visit('a', 'http://localhost/2');
    expect(h.get('a')).toMatchObject({ index: 1, entries: ['http://localhost/1', 'http://localhost/2', 'http://localhost/3'] });
    expect(h.step('a', 1)).toBe('http://localhost/3');
    h.visit('a', 'http://localhost/3');
    expect(h.get('a').index).toBe(2);
    h.step('a', -1); h.visit('a', 'http://localhost/2');
    h.visit('a', 'http://localhost/nueva');
    expect(h.get('a').entries).toEqual(['http://localhost/1', 'http://localhost/2', 'http://localhost/nueva']);
    // Páginas internas (about:blank, errores) no entran en el historial.
    h.visit('a', 'about:blank');
    expect(h.get('a').entries).toHaveLength(3);
  });

  it('persiste en los ajustes y se restaura tras reiniciar', async () => {
    const setSetting = vi.fn(async (key: string, value: unknown) => {
      useStore.setState((s) => ({ settings: { ...s.settings, [key]: value } }));
    });
    useStore.setState({ setSetting } as never);
    useLivePreviewHistory.getState().visit('a', 'http://localhost:4321/');
    await vi.advanceTimersByTimeAsync(500);
    expect(setSetting).toHaveBeenCalledWith('ui.livePreview.conversations', expect.objectContaining({ a: expect.objectContaining({ entries: ['http://localhost:4321/'] }) }));
    resetLivePreviewHistoryForTests();
    expect(useLivePreviewHistory.getState().get('a').entries).toEqual(['http://localhost:4321/']);
  });
});
