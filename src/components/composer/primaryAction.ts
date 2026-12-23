/**
 * Qué hace el control de envío del compositor según el estado real de la ejecución, la cola y el borrador.
 * La animación nunca retrasa este cálculo.
 *
 * | Ejecución activa | Borrador | Control                                                        |
 * |------------------|----------|----------------------------------------------------------------|
 * | No               | No       | Enviar (deshabilitado)                                         |
 * | No               | Sí       | Enviar (o encolar si la cola tiene encargos pendientes)        |
 * | Sí               | No       | Detener                                                        |
 * | Sí               | Sí       | Encolar / Redirigir / Enviar ya, con flecha integrada          |
 *
 * Es siempre el mismo botón (1.0.38). Con borrador, el turno se detiene con Escape o desde el menú de la flecha.
 */
import type { AgentId, QueueView, RunView } from '../../lib/types';

/** Qué hacer con un mensaje escrito mientras el agente trabaja. */
export type DuringRun =
  /** Detiene el turno y envía el mensaje en cuanto se cierra. */
  | 'redirect'
  /** Espera a que termine el turno. */
  | 'queue'
  /** Entra en el turno activo sin cortarlo (`turn/steer` de Codex). */
  | 'steer';

/** Por qué no se puede redirigir o intervenir ahora. */
export type Block = 'provider' | 'queue' | 'saving' | 'agent' | 'approval' | 'stopping' | 'starting';

export interface RunModes {
  redirect: Block | null;
  steer: Block | null;
  /** Solo un turno de Codex puede admitir la intervención nativa: con otros agentes no se ofrece. */
  offersSteer: boolean;
}

type ActiveRun = Pick<RunView, 'agent' | 'stopping' | 'persistencePending' | 'steerable'> & { approvals: readonly unknown[] };

const REVIEW_PAUSES = ['restart', 'storage', 'steer'];

/** Mismas condiciones que comprueba el backend antes de cortar (`ensure_redirectable`): el botón no promete de más. */
export function redirectBlock(run: Pick<ActiveRun, 'agent' | 'stopping' | 'persistencePending'> | undefined, queue: QueueView | undefined): Block | null {
  if (run?.persistencePending) return 'saving';
  // Antigravity CLI no confirma una interrupción. Si el turno ya se está deteniendo, el mensaje sí puede esperarlo.
  if (run?.agent === 'google' && !run.stopping) return 'provider';
  if (queue?.entries.some((e) => e.state === 'review' || e.state === 'blocked') || REVIEW_PAUSES.includes(queue?.pauseReason ?? '')) return 'queue';
  return null;
}

/** La disponibilidad depende del agente del turno activo, no del que está elegido para el próximo mensaje. */
export function runModes(run: ActiveRun, composerAgent: AgentId, queue: QueueView | undefined): RunModes {
  const steer: Block | null = run.agent !== 'codex' ? 'provider'
    : run.persistencePending ? 'saving'
    : run.stopping ? 'stopping'
    : composerAgent !== 'codex' ? 'agent'
    : run.approvals.length ? 'approval'
    : !run.steerable ? 'starting' : null;
  return { redirect: redirectBlock(run, queue), steer, offersSteer: run.agent === 'codex' };
}

export const asDuringRun = (value: unknown): DuringRun => (value === 'queue' || value === 'steer' ? value : 'redirect');

/** El modo elegido o, si ahora no se puede, encolar: nunca corta un turno que el usuario no pidió cortar. */
export function effectiveMode(preferred: DuringRun, modes: RunModes): DuringRun {
  return preferred !== 'queue' && modes[preferred] ? 'queue' : preferred;
}

/** Lo que hace Mod+Enter mientras el agente trabaja: lo contrario de la acción principal. */
export const alternativeMode = (main: DuringRun): DuringRun => (main === 'queue' ? 'redirect' : 'queue');

export interface PrimaryActionInput {
  /** Hay una ejecución activa en esta conversación. */
  running: boolean;
  /** La cola tiene encargos pendientes o pausados: el backend encolará el mensaje. */
  queuePending: boolean;
  /** El borrador tiene texto, adjuntos o referencias. */
  hasDraft: boolean;
  /** El compositor admite enviar ahora (modelo válido, historial cargado, sin envío en curso…). */
  canSend: boolean;
  /** Acción durante la ejecución, ya resuelta con `effectiveMode`. */
  mode: DuringRun;
}

export type PrimaryAction = 'send' | DuringRun;

/** `null` cuando no hay nada que enviar durante un turno: el control queda en Detener. */
export function primaryAction({ running, queuePending, hasDraft, canSend, mode }: PrimaryActionInput): { action: PrimaryAction; disabled: boolean } | null {
  if (running) return hasDraft ? { action: mode, disabled: !canSend } : null;
  return { action: hasDraft && queuePending ? 'queue' : 'send', disabled: !canSend };
}

/**
 * Margen tras enviar desde el compositor: un doble clic sobre Enviar no debe detener la ejecución que
 * acaba de iniciar. Una ejecución iniciada desde la cola se puede detener de inmediato.
 */
export const CANCEL_ARM_MS = 450;
