import { describe, expect, it } from 'vitest';
import { conversationTargets, recentConversations, worktreeTargets, type JumpSource } from './paletteJump';
import type { Conversation, Project } from './types';
import type { Worktree } from './worktrees';

const project = (id: string, name: string): Project => ({ id, name, path: `C:/${name}`, createdAt: 0, updatedAt: 0 });
const conv = (id: string, updatedAt: number, extra: Partial<Conversation> = {}): Conversation => ({
  id, projectId: 'p1', title: `Chat ${id}`, createdAt: 0, updatedAt, lastAgent: null, lastModel: null, lastEffort: null, draft: '', started: true, ...extra,
});
const worktree = (id: string, extra: Partial<Worktree> = {}): Worktree => ({
  id, projectId: 'p1', path: `C:/wt/${id}`, branch: `feat/${id}`, label: id, managed: true, baseRef: null, retired: false, createdAt: 0, exists: true, ...extra,
});

const source = (over: Partial<JumpSource> = {}): JumpSource => ({
  conversations: [conv('a', 1), conv('b', 3, { worktreeId: 'w1' }), conv('c', 2), conv('d', 4, { started: false })],
  projects: [project('p1', 'Duovra')],
  worktrees: [worktree('w1'), worktree('w2', { retired: true }), worktree('w3')],
  activeConversationId: 'c', activeWorktreeId: 'w3',
  isListed: (c) => c.started !== false,
  ...over,
});

describe('salto rápido de la paleta (1.0.26)', () => {
  it('recientes: por fecha, sin la activa ni las provisionales, con proyecto y worktree', () => {
    const recent = recentConversations(source());
    expect(recent.map((t) => t.conversationId)).toEqual(['b', 'a']);
    expect(recent[0].detail).toContain('Duovra');
    expect(recent[0].detail).toContain('w1');
    expect(recentConversations(source(), 1)).toHaveLength(1);
  });

  it('worktrees: solo vigentes, sin el activo, buscables por rama', () => {
    const targets = worktreeTargets(source());
    expect(targets.map((t) => t.worktreeId)).toEqual(['w1']);
    expect(targets[0]).toMatchObject({ projectId: 'p1', kind: 'worktree' });
    expect(targets[0].search).toContain('feat/w1');
  });

  it('conversaciones: todas las listadas', () => {
    expect(conversationTargets(source()).map((t) => t.conversationId)).toEqual(['a', 'b', 'c']);
  });
});
