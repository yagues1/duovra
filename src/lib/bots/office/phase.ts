/** En qué anda un turno, a partir de lo que entrega el proveedor: de aquí salen la postura, la pantalla y el icono. */
import { tr } from '../../../i18n';
import type { TimelineItem } from '../../types';
import { operationFailed, operationKind, type OperationKind } from '../../turnActivity';
import type { BotLive } from '../api';
import { liveLine } from '../present';

/** `think`, razona o aún no ha dicho nada; `read`, lee o busca; `edit`, escribe; `run`, espera a un comando o a otra herramienta. */
export type Phase = 'think' | 'read' | 'edit' | 'run';

type Turn = Pick<BotLive, 'items'>;

const OF: Record<OperationKind, Phase> = { read: 'read', search: 'read', web: 'read', edit: 'edit', command: 'run', tool: 'run', plan: 'think' };

/** Lo que está en marcha o, entre un paso y otro, lo último que hizo. */
const current = (live: Turn | undefined): TimelineItem | undefined => live?.items.findLast((item) => item.status === 'running') ?? live?.items.at(-1);

export function phaseOf(live: Turn | undefined): Phase {
  const item = current(live), running = item?.status === 'running';
  if (!item) return 'think';
  if (item.kind === 'text') return running ? 'edit' : 'think';
  const kind = operationKind(item), phase = kind ? OF[kind] : 'think';
  // Terminado, ya no hay nada que esperar: repasa el resultado.
  return phase === 'run' && !running ? 'think' : phase;
}

/** El paso exacto, dicho igual que en el resto de la sección Bots. */
export function stepLine(live: Turn | undefined): string {
  const item = current(live);
  if (!item || (phaseOf(live) === 'think' && operationKind(item) !== 'plan')) return tr('Pensando…');
  return item.kind === 'text' ? tr('Escribiendo…') : liveLine([item]);
}

/** Cómo ha acabado un comando que estaba en marcha: solo cuenta la primera vez que se ve terminado. */
export function outcomeOf(prev: BotLive | undefined, next: BotLive | undefined): 'cheer' | 'oops' | null {
  if (!prev || !next || prev === next || prev.runId !== next.runId) return null;
  const pending = new Set(prev.items.filter((item) => item.status === 'running' && operationKind(item) === 'command').map((item) => item.id));
  if (!pending.size) return null;
  const done = next.items.findLast((item) => pending.has(item.id) && (item.status === 'completed' || item.status === 'failed'));
  return done ? (operationFailed(done) ? 'oops' : 'cheer') : null;
}

/** Bloque del plan por el que va: cambia al dar por hecha una de sus tareas. `null`, sin plan. */
export function blockOf(live: Turn | undefined): string | null {
  const plan = live?.items.findLast((item) => item.kind === 'plan');
  return plan ? String(plan.text?.match(/\[x\]/gi)?.length ?? 0) : null;
}
