// Limpieza rápida de worktrees (1.0.26). Clasifica cada worktree con la comprobación de retirada que
// ya hace el backend (`worktree_removal_check`): cambios sin commit, archivos sin seguimiento,
// ignorados importantes, ejecuciones o encargos activos y bloqueos de Git. El backend repite la
// comprobación al eliminar, así que esta vista nunca es la única barrera.
import type { RemovalCheck, Worktree } from './worktrees';

export type CleanupVerdict =
  | {
    removable: true;
    /** La carpeta ya no existe: solo queda retirar la referencia. */
    missing: boolean;
    /**
     * La rama no tiene commits exclusivos (fusionada o publicada) y se borra con `git branch -d`, o
     * (1.0.27) sus cambios ya están en la rama principal por squash o rebase.
     */
    merged: boolean;
    /** 1.0.27: fusionada por squash o rebase (sus commits no son antecesores de la rama principal). */
    integrated: 'squash' | 'rebase' | null;
    deleteDir: boolean;
    deleteBranch: boolean;
  }
  | { removable: false; reason: string | null };

export function cleanupVerdict(check: RemovalCheck | null): CleanupVerdict {
  if (!check) return { removable: false, reason: null };
  if (!check.exists) {
    return { removable: true, missing: true, merged: check.canDeleteBranch, integrated: check.integrated ?? null, deleteDir: false, deleteBranch: check.canDeleteBranch && !!check.branch };
  }
  if (!check.canRemoveDir) return { removable: false, reason: check.blockers[0] ?? null };
  const merged = check.canDeleteBranch && !!check.branch;
  return { removable: true, missing: false, merged, integrated: merged ? check.integrated ?? null : null, deleteDir: true, deleteBranch: merged };
}

/** Preselección: los fusionados y los que ya no existen. Los limpios sin fusionar se ofrecen sin marcar. */
export function preselected(verdict: CleanupVerdict): boolean {
  return verdict.removable && (verdict.missing || verdict.merged);
}

/** Worktrees que entran en la revisión: vigentes y del proyecto indicado. */
export function cleanupCandidates(worktrees: Worktree[], projectId: string): Worktree[] {
  return worktrees.filter((w) => w.projectId === projectId && !w.retired);
}
