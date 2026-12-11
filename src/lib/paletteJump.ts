// Salto rápido desde la paleta de comandos (1.0.26): conversaciones recientes, proyectos y worktrees
// sin abrir la barra lateral. Función pura para que la paleta y las pruebas compartan la selección.
import type { Conversation, Project } from './types';
import type { Worktree } from './worktrees';
import { tr } from '../i18n';

export type JumpKind = 'recent' | 'chat' | 'project' | 'worktree';

export interface JumpTarget {
  id: string;
  kind: JumpKind;
  label: string;
  /** Texto adicional que también se busca (rama, proyecto). */
  search: string;
  detail: string;
  /** Conversación, proyecto o par proyecto/worktree de destino. */
  conversationId?: string;
  projectId?: string;
  worktreeId?: string;
}

export interface JumpSource {
  conversations: Conversation[];
  projects: Project[];
  worktrees: Worktree[];
  activeConversationId: string | null;
  activeWorktreeId: string | null;
  isListed: (conversation: Conversation) => boolean;
}

/** Conversaciones recientes que se ofrecen sin escribir nada. */
export const RECENT_LIMIT = 6;

export function recentConversations(source: JumpSource, limit = RECENT_LIMIT): JumpTarget[] {
  const names = new Map(source.projects.map((p) => [p.id, p.name]));
  const labels = new Map(source.worktrees.map((w) => [w.id, w.label]));
  return source.conversations
    .filter((c) => source.isListed(c) && c.id !== source.activeConversationId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
    .map((c) => {
      const space = c.worktreeId ? labels.get(c.worktreeId) : undefined;
      const project = names.get(c.projectId) ?? '';
      return {
        id: 'recent:' + c.id, kind: 'recent', label: c.title, conversationId: c.id,
        search: [c.title, project, space].filter(Boolean).join(' '),
        detail: [tr('Reciente'), project, space].filter(Boolean).join(' · '),
      };
    });
}

export function conversationTargets(source: JumpSource): JumpTarget[] {
  const names = new Map(source.projects.map((p) => [p.id, p.name]));
  return source.conversations.filter(source.isListed).map((c) => ({
    id: 'chat:' + c.id, kind: 'chat', label: c.title, conversationId: c.id,
    search: c.title, detail: names.get(c.projectId) ?? '',
  }));
}

export function projectTargets(source: JumpSource): JumpTarget[] {
  return source.projects.map((p) => ({
    id: 'project:' + p.id, kind: 'project', label: p.name, projectId: p.id,
    search: p.name, detail: tr('Cambiar de proyecto') + ' · ' + p.path,
  }));
}

/** Worktrees vigentes de todos los proyectos (no los retirados ni el activo). */
export function worktreeTargets(source: JumpSource): JumpTarget[] {
  const names = new Map(source.projects.map((p) => [p.id, p.name]));
  return source.worktrees
    .filter((w) => !w.retired && w.id !== source.activeWorktreeId && names.has(w.projectId))
    .map((w) => ({
      id: 'worktree:' + w.id, kind: 'worktree', label: w.label, projectId: w.projectId, worktreeId: w.id,
      search: [w.label, w.branch, names.get(w.projectId)].filter(Boolean).join(' '),
      detail: [tr('Worktree'), names.get(w.projectId), w.branch].filter(Boolean).join(' · '),
    }));
}
