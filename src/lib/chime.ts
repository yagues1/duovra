// Aviso sonoro opcional (1.0.26): un tono breve sintetizado con Web Audio API cuando un turno termina
// o pide autorización mientras la ventana de Duovra no tiene el foco. Sin archivos de audio ni
// dependencias. Desactivado por defecto (Ajustes → Agentes y sesiones → Avisos de tareas).

export const SOUND_SETTING = 'notify.sound';
export type ChimeKind = 'finished' | 'failed' | 'approval';

/** Notas (Hz) de cada aviso: dos notas ascendentes al terminar, descendentes si falla, repetida si pide permiso. */
export const CHIME_NOTES: Record<ChimeKind, readonly [number, number]> = {
  finished: [659.25, 987.77],
  failed: [523.25, 392],
  approval: [880, 880],
};

const MAX_REMEMBERED = 256;
const played: string[] = [];

/** Se reproduce solo con el ajuste activo y la ventana sin foco, y una vez por evento (`key`). */
export function shouldChime(settings: Record<string, unknown>, focused: boolean, key: string): boolean {
  if (settings[SOUND_SETTING] !== true || focused) return false;
  if (played.includes(key)) return false;
  played.push(key);
  if (played.length > MAX_REMEMBERED) played.shift();
  return true;
}

type AudioCtor = typeof AudioContext;
let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (context) return context;
  const Ctor: AudioCtor | undefined = typeof window === 'undefined' ? undefined
    : window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!Ctor) return null;
  try { context = new Ctor(); } catch { context = null; }
  return context;
}

/** Dos notas sinusoidales cortas con envolvente suave (~0,35 s, volumen bajo). Nunca lanza errores. */
export function playChime(kind: ChimeKind = 'finished') {
  const ctx = audio();
  if (!ctx) return;
  const play = () => {
    const start = ctx.currentTime + 0.01;
    CHIME_NOTES[kind].forEach((frequency, index) => {
      const at = start + index * 0.13;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.07, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.24);
    });
  };
  try {
    if (ctx.state === 'suspended') void ctx.resume().then(play, () => undefined);
    else play();
  } catch { /* Sin audio disponible: el aviso visual sigue funcionando. */ }
}

/** Solo pruebas. */
export function resetChimeMemory() {
  played.length = 0;
}
