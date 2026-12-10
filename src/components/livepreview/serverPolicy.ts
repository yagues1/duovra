// Servidores de desarrollo iniciados desde Live Preview (1.0.23): parada explícita y automática.
//
// El backend detiene siempre el árbol completo (Job Object con KILL_ON_JOB_CLOSE en Windows), así
// que aquí solo se decide CUÁNDO pedirlo. La parada automática es opcional (Ajustes → Live Preview):
// al cerrar Live Preview del espacio y al cambiar a otro proyecto.
import { useStore } from '../../state/store';
import { useLivePreview } from '../../state/livePreview';
import { errorText } from '../../lib/ipc';
import { lpApi, portOf } from '../../lib/livePreview';
import type { Worktree } from '../../lib/worktrees';
import { tr } from '../../i18n';

export const STOP_SERVER_SETTING = 'livePreview.stopServerOnClose';

export const autoStopEnabled = () => useStore.getState().settings[STOP_SERVER_SETTING] === true;

/** Proyecto al que pertenece un espacio: el propio proyecto o el dueño del worktree. */
export function projectOfSpace(space: string, worktrees: readonly Pick<Worktree, 'id' | 'projectId'>[]): string {
  return worktrees.find((w) => w.id === space)?.projectId ?? space;
}

/** Espacios con servidor en marcha que no pertenecen al proyecto que pasa a estar activo. */
export function serversToStop(running: readonly string[], nextProject: string | null, worktrees: readonly Pick<Worktree, 'id' | 'projectId'>[]): string[] {
  return running.filter((space) => projectOfSpace(space, worktrees) !== nextProject);
}

/** Texto breve del servidor para la barra: puerto si se conoce. */
export function serverLabel(urls: readonly string[]): string {
  const port = urls.length ? portOf(urls[0]) : null;
  return port ? `:${port}` : tr('En marcha');
}

export async function stopServer(space: string): Promise<boolean> {
  try {
    await lpApi.serverStop(space);
    return true;
  } catch (e) {
    useStore.getState().toast(errorText(e), 'error');
    return false;
  }
}

export function runningServers(): string[] {
  return Object.entries(useLivePreview.getState().live).filter(([, s]) => s.server?.running).map(([space]) => space);
}

let installed = false;

/** Una única suscripción: detiene los servidores del proyecto que se deja si la opción está activa. */
export function installServerAutoStop() {
  if (installed) return;
  installed = true;
  useStore.subscribe((state, previous) => {
    if (state.activeProjectId === previous.activeProjectId || !autoStopEnabled()) return;
    for (const space of serversToStop(runningServers(), state.activeProjectId, state.worktrees)) void stopServer(space);
  });
}
