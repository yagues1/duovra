// Atajos y utilidades de la cola en el compositor (1.0.27 / 1.0.31): recuperar para editar,
// redirigir ya, reordenar y previsualizar en una línea. Lógica pura y comprobable en Vitest.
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

/** Vista previa compacta en una sola línea de un encargo de la cola. */
export function queuePreviewLine(entry: QueueEntry, attachmentFallback = 'Encargo con adjuntos'): string {
  const first = entry.input.request.text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return first || attachmentFallback;
}

/**
 * Calcula el `before` (id destino o `null` al final) para mover un encargo pendiente una posición
 * arriba (`-1`) o abajo (`+1`). Devuelve `undefined` si no se puede mover.
 */
export function moveTargetBefore(
  pending: readonly QueueEntry[],
  index: number,
  by: -1 | 1,
): string | null | undefined {
  const current = pending[index];
  const neighbor = pending[index + by];
  if (!current || current.state !== 'pending' || !neighbor || neighbor.state !== 'pending') return undefined;
  return by < 0 ? neighbor.id : (pending[index + 2]?.id ?? null);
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
