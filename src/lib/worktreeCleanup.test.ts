import { describe, expect, it } from 'vitest';
import { cleanupCandidates, cleanupVerdict, preselected } from './worktreeCleanup';
import type { RemovalCheck, Worktree } from './worktrees';

const check = (over: Partial<RemovalCheck> = {}): RemovalCheck => ({
  exists: true, branch: 'feat/x', canRemoveDir: true, blockers: [], warnings: [], canDeleteBranch: true,
  branchNote: null, exclusiveCommits: 0, conversations: 0, ...over,
});

describe('limpieza de worktrees (1.0.26)', () => {
  it('limpio y fusionado: carpeta y rama, preseleccionado', () => {
    const verdict = cleanupVerdict(check());
    expect(verdict).toMatchObject({ removable: true, merged: true, deleteDir: true, deleteBranch: true });
    expect(preselected(verdict)).toBe(true);
  });

  it('limpio sin fusionar: solo la carpeta y sin preseleccionar', () => {
    const verdict = cleanupVerdict(check({ canDeleteBranch: false, exclusiveCommits: 2 }));
    expect(verdict).toMatchObject({ removable: true, merged: false, deleteDir: true, deleteBranch: false });
    expect(preselected(verdict)).toBe(false);
  });

  it('con cambios, turnos activos o sin comprobar: se conserva con su motivo', () => {
    expect(cleanupVerdict(check({ canRemoveDir: false, blockers: ['Tiene 2 archivo(s) con cambios sin commit.'] })))
      .toEqual({ removable: false, reason: 'Tiene 2 archivo(s) con cambios sin commit.' });
    expect(cleanupVerdict(null)).toEqual({ removable: false, reason: null });
  });

  it('carpeta desaparecida: solo se retira la referencia', () => {
    const verdict = cleanupVerdict(check({ exists: false, canRemoveDir: false, canDeleteBranch: false }));
    expect(verdict).toMatchObject({ removable: true, missing: true, deleteDir: false, deleteBranch: false });
    expect(preselected(verdict)).toBe(true);
  });

  it('candidatos: worktrees vigentes del proyecto', () => {
    const w = (id: string, projectId: string, retired = false) => ({ id, projectId, retired } as Worktree);
    expect(cleanupCandidates([w('a', 'p'), w('b', 'p', true), w('c', 'q')], 'p').map((x) => x.id)).toEqual(['a']);
  });
});
