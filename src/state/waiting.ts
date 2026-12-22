import { useMemo } from 'react';
import { useStore } from './store';

type State = Pick<ReturnType<typeof useStore.getState>, 'runs' | 'pendingInteractions'>;

/** Conversaciones que esperan al usuario: un permiso en curso, o un plan o una pregunta pendientes. */
function waitingIds(s: State): string[] {
  const out = new Set<string>();
  for (const id in s.pendingInteractions) if (s.pendingInteractions[id] > 0) out.add(id);
  for (const id in s.runs) if (s.runs[id].approvals.length) out.add(id);
  return [...out];
}

/**
 * `runs` cambia en cada fotograma mientras llega una respuesta. Estos selectores devuelven un valor
 * primitivo, así que quien los usa solo se repinta cuando cambia quién espera.
 */
const waitingKey = (s: State) => waitingIds(s).sort().join('\n');
const waitingCount = (s: State) => waitingIds(s).length;

export function useWaiting(): ReadonlySet<string> {
  const key = useStore(waitingKey);
  return useMemo(() => new Set(key ? key.split('\n') : []), [key]);
}

export const useWaitingCount = (): number => useStore(waitingCount);
