import { lazy, Suspense } from 'react';
import { create } from 'zustand';
import type { Project } from '../../lib/types';
import type { Worktree } from '../../lib/worktrees';

/**
 * Anfitrión de los diálogos de worktrees (1.0.9): un único anfitrión; se abren como
 * `openWorktreeDialog({...})`. El código de los diálogos se carga solo al abrir uno (1.0.30).
 */
export type WorktreeDialogRequest =
  /** `onCreated` (1.0.11): quien abre el diálogo decide qué hacer con el worktree creado (p. ej. bifurcar en él). */
  | { kind: 'create'; project: Project; onCreated?: (worktree: Worktree) => void }
  | { kind: 'import'; project: Project }
  | { kind: 'info'; worktree: Worktree }
  | { kind: 'remove'; worktree: Worktree }
  /** 1.0.26: revisar y eliminar de una vez los worktrees limpios o ya fusionados del proyecto. */
  | { kind: 'cleanup'; project: Project };

export const useWorktreeDialog = create<{ req: WorktreeDialogRequest | null }>(() => ({ req: null }));

export function openWorktreeDialog(req: WorktreeDialogRequest) {
  useWorktreeDialog.setState({ req });
}

export function closeWorktreeDialog() {
  useWorktreeDialog.setState({ req: null });
}

const WorktreeDialogs = lazy(() => import('./WorktreeDialogs'));

export function WorktreeDialogHost() {
  const open = useWorktreeDialog((s) => s.req !== null);
  if (!open) return null;
  return <Suspense fallback={null}><WorktreeDialogs /></Suspense>;
}
