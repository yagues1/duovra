import { afterEach, describe, expect, it } from 'vitest';
import { CHIME_NOTES, playChime, resetChimeMemory, shouldChime, SOUND_SETTING } from './chime';

afterEach(resetChimeMemory);

describe('aviso sonoro (1.0.26)', () => {
  it('desactivado por defecto y nunca con la ventana enfocada', () => {
    expect(shouldChime({}, false, 'run:1:finished')).toBe(false);
    expect(shouldChime({ [SOUND_SETTING]: true }, true, 'run:1:finished')).toBe(false);
  });

  it('suena una sola vez por evento con el ajuste activo y la ventana en segundo plano', () => {
    const on = { [SOUND_SETTING]: true };
    expect(shouldChime(on, false, 'approval:7')).toBe(true);
    expect(shouldChime(on, false, 'approval:7')).toBe(false);
    expect(shouldChime(on, false, 'run:2:failed')).toBe(true);
  });

  it('cada tipo tiene su par de notas y reproducir sin Web Audio no falla', () => {
    expect(Object.keys(CHIME_NOTES).sort()).toEqual(['approval', 'failed', 'finished']);
    expect(() => playChime('finished')).not.toThrow();
  });
});
