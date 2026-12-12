import { afterEach, describe, expect, it, vi } from 'vitest';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('./tauriTransport', () => ({ invoke, listen: vi.fn(async () => () => undefined) }));

import { api } from './ipc';
import { parseUnified } from './diff';
import { lineReference, reviewComment } from './reviewComments';
import { splitRowOf, splitRows } from './splitDiff';
import { attentionBadgeCount } from './activityCenter';
import type { RunView } from './types';
import { reviewerFor, reviewPrompt } from '../components/worktrees/worktreeActions';

afterEach(() => invoke.mockReset());

const patch = `@@ -10,4 +10,5 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 export { a };`;

describe('1.0.28 · comentarios de línea del diff', () => {
  const lines = parseUnified(patch);

  it('referencia ruta:línea con el número nuevo y ruta:inicio-fin para un rango', () => {
    expect(lineReference('src/a.ts', lines, { anchor: 3, focus: 3 })).toBe('src/a.ts:11');
    // El rango se ordena aunque se seleccione de abajo arriba; la línea eliminada no aporta número nuevo.
    expect(lineReference('src/a.ts', lines, { anchor: 4, focus: 1 })).toBe('src/a.ts:10-12');
    // Solo eliminadas: se usa su número antiguo.
    expect(lineReference('src/a.ts', lines, { anchor: 2, focus: 2 })).toBe('src/a.ts:11');
    // Una cabecera de hunk no es código comentable.
    expect(lineReference('src/a.ts', lines, { anchor: 0, focus: 0 })).toBeNull();
  });

  it('cita el fragmento con su signo y añade el comentario; vacío no produce nada', () => {
    const text = reviewComment('src/a.ts', lines, { anchor: 2, focus: 4 }, '  ¿Por qué cambia c?  ');
    expect(text).toBe(['`src/a.ts:11-12`', '```diff', '-const b = 2;', '+const b = 3;', '+const c = 4;', '```', '¿Por qué cambia c?'].join('\n'));
    expect(reviewComment('src/a.ts', lines, { anchor: 2, focus: 2 }, '   ')).toBeNull();
  });

  it('alarga la valla si el código citado ya contiene ```', () => {
    const fenced = parseUnified('@@ -1 +1 @@\n-x\n+const md = "```";\n');
    const text = reviewComment('a.md', fenced, { anchor: 2, focus: 2 }, 'ok')!;
    expect(text.split('\n')[1]).toBe('````diff');
    expect(text.split('\n')[3]).toBe('````');
  });

  it('la vista dividida conserva el índice original de cada línea para seleccionar y comentar', () => {
    const rows = splitRows(lines);
    const pair = rows.find((r) => r.kind === 'pair' && r.left?.type === 'del');
    expect(pair).toMatchObject({ left: { line: 2, text: 'const b = 2;' }, right: { line: 3, text: 'const b = 3;' } });
    expect(rows[splitRowOf(rows, 4)]).toMatchObject({ left: null, right: { line: 4, text: 'const c = 4;' } });
    expect(rows[splitRowOf(rows, 5)]).toMatchObject({ left: { line: 5, type: 'ctx' }, right: { line: 5, type: 'ctx' } });
    expect(splitRowOf(rows, 0)).toBe(-1);
  });
});

describe('1.0.28 · IPC de revisión', () => {
  it('el ámbito Rama viaja como `branch` y los commits por su sha', async () => {
    invoke.mockResolvedValue({ diff: '', limited: false });
    await api.gitDiff('p1', 'src/a.ts', 'branch');
    expect(invoke).toHaveBeenLastCalledWith('workspace_git_diff', { projectId: 'p1', path: 'src/a.ts', scope: 'branch' });
    await api.gitCommitDiff('p1', 'abc1234');
    expect(invoke).toHaveBeenLastCalledWith('workspace_git_commit_diff', { projectId: 'p1', sha: 'abc1234' });
  });

  it('commit y push usan la acción Git con sus opciones; el push siempre confirmado', async () => {
    invoke.mockResolvedValueOnce({ commit: { committed: false, defaultBranch: 'main', sha: null } });
    expect(await api.gitCommit('p1', 'feat: x')).toEqual({ committed: false, defaultBranch: 'main', sha: null });
    expect(invoke).toHaveBeenLastCalledWith('workspace_git_apply', { projectId: 'p1', action: 'commit', paths: [], options: { message: 'feat: x', allowDefaultBranch: false } });
    invoke.mockResolvedValueOnce({ push: { branch: 'feat/x', remote: 'origin', upstreamCreated: true } });
    expect((await api.gitPush('p1')).remote).toBe('origin');
    expect(invoke).toHaveBeenLastCalledWith('workspace_git_apply', { projectId: 'p1', action: 'push', paths: [], options: { confirmed: true } });
  });
});

const run = (conversationId: string, patch: Partial<RunView> = {}): RunView => ({
  runId: `r-${conversationId}`, conversationId, messageId: `m-${conversationId}`, agent: 'codex', model: 'gpt-6-luna',
  items: [], usage: null, approvals: [], startedAt: 1, ...patch,
});

describe('1.0.28 · contador del icono de la aplicación', () => {
  it('cuenta aprobaciones, preguntas y colas en pausa, una vez por conversación', () => {
    const runs = {
      a: run('a'),
      b: run('b', { approvals: [{ id: 'x' }] as unknown as RunView['approvals'] }),
      c: run('c'),
    };
    // a trabaja (no cuenta); b espera aprobación; c tiene una pregunta; d tiene un plan sin ejecución.
    const pending = { c: 1, d: 2 };
    expect(attentionBadgeCount(runs, pending, [])).toBe(3);
    // Una cola en pausa espera al usuario; una cola que avanza no. La de b no suma otra vez.
    expect(attentionBadgeCount(runs, pending, [
      { conversationId: 'e', pending: 2, pauseReason: 'error' },
      { conversationId: 'f', pending: 1, pauseReason: null },
      { conversationId: 'b', pending: 1, pauseReason: 'error' },
    ])).toBe(4);
    expect(attentionBadgeCount({}, {}, [])).toBe(0);
  });
});

describe('1.0.28 · revisar con el otro agente', () => {
  it('elige el proveedor contrario: Claude ↔ Codex', () => {
    expect(reviewerFor('claude')).toBe('codex');
    expect(reviewerFor('codex')).toBe('claude');
    expect(reviewerFor(null)).toBe('codex');
  });

  it('la instrucción cita el diff exacto de la rama y prohíbe cambiar archivos o hacer push', () => {
    const text = reviewPrompt({ branch: 'feat/x', base: 'main', path: 'C:/repo.worktrees/x', files: ['src/a.ts', 'src/b.ts'], commits: 2 });
    expect(text).toContain('«feat/x» frente a «main»');
    expect(text).toContain('`git diff main...feat/x`');
    expect(text).toContain('- src/a.ts');
    expect(text).toContain('Commits de la rama: 2');
    expect(text).toContain('No modifiques archivos, no hagas commit ni push');
  });
});
