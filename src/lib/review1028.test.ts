import { describe, expect, it } from 'vitest';
import { attentionBadgeCount } from './activityCenter';
import type { RunView } from './types';
import { reviewerFor, reviewPrompt } from '../components/worktrees/worktreeActions';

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
