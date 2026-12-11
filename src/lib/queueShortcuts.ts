// Atajos de la cola en el compositor (1.0.27): qué encargo recupera Alt+↑ y cuál adelanta
// Mod+Shift+Enter. Lógica pura; el compositor hace las llamadas (`update_message_queue`, `steer_run`).
import type { AgentId, QueueEntry } from './types';

/** Último encargo pendiente (el que se recupera para editar). Nunca uno en ejecución, bloqueado o por revisar. */
export function lastQueued(entries: readonly QueueEntry[] | undefined): QueueEntry | undefined {
  return [...(entries ?? [])].reverse().find((row) => row.state === 'pending');
}

/** Encargo pendiente más antiguo (el que se adelanta). */
export function oldestQueued(entries: readonly QueueEntry[] | undefined): QueueEntry | undefined {
  return (entries ?? []).find((row) => row.state === 'pending');
}

/** Borrador tras recuperar un encargo: el texto recuperado va delante de lo que ya hubiera escrito. */
export function recallDraft(recalled: string, current: string): string {
  return current.trim() ? `${recalled}\n\n${current}` : recalled;
}

export type PromoteProblem = { kind: 'empty' } | { kind: 'noSteer' } | { kind: 'agent'; agent: AgentId } | null;

/**
 * ¿Se puede adelantar el encargo? Solo con un turno de Codex que admita intervenir (`steerRun`) y si
 * el encargo es para Codex: nunca se cambia el agente que eligió el usuario al encolarlo.
 */
export function promoteProblem(entry: QueueEntry | undefined, steerRun: string | null): PromoteProblem {
  if (!entry) return { kind: 'empty' };
  if (!steerRun) return { kind: 'noSteer' };
  if (entry.input.request.agent !== 'codex') return { kind: 'agent', agent: entry.input.request.agent };
  return null;
}
