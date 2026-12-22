import type { TurnPhase } from '../../lib/activity';
import type { MascotState } from '../mascot/engine/states';

/** A 18 px no se distingue leer de editar: todo el trabajo con herramientas comparte pose y la fila no parpadea. */
const PHASE_POSE: Record<TurnPhase, MascotState> = {
  preparing: 'preparing', thinking: 'thinking', writing: 'streaming', working: 'command',
  waiting: 'permission', stopping: 'cancelled', saving: 'error',
};

/**
 * Pose de la mascota de una conversación en la barra lateral. Lo que espera al usuario manda, igual que
 * en el texto de la fila. Una acción fallida con el turno en curso sigue siendo trabajo: solo es error
 * no poder guardar el resultado o que el último turno terminara fallido.
 */
export function rowMascot(phase: TurnPhase | undefined, asks: boolean, lastFailed: boolean): MascotState {
  if (asks) return 'permission';
  if (phase) return PHASE_POSE[phase];
  return lastFailed ? 'error' : 'idle';
}
