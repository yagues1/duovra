import type { AgentId, ModelInfo, Settings } from './types';
import { CLAUDE_MODES, CODEX_SANDBOXES, CODEX_APPROVALS, GOOGLE_MODES, type Permissions } from './permissions';

export const effortKey = (agent: AgentId, model: string) => 'ui.effortHistory.' + agent + '.' + model;
export const permissionKey = (agent: AgentId) => 'ui.permissionHistory.' + agent;

export function rememberedEffort(settings: Settings, agent: AgentId, model: ModelInfo) {
  const saved = settings[effortKey(agent, model.id)];
  return saved === null || typeof saved === 'string' && model.efforts.includes(saved) ? saved : undefined;
}

export function permissionChoice(agent: AgentId, p: Permissions): string | undefined {
  if (agent === 'claude') return CLAUDE_MODES.find((mode) => mode === p.mode);
  if (agent === 'google') return GOOGLE_MODES.find((mode) => mode === p.mode);
  if (!CODEX_SANDBOXES.some((mode) => mode === p.sandbox) || !CODEX_APPROVALS.some((mode) => mode === p.approval)) return;
  return p.sandbox + '/' + p.approval;
}

export function permissionCounts(settings: Settings, agent: AgentId): Record<string, number> {
  const saved = settings[permissionKey(agent)];
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, number> : {};
}

export function habitualPermission(settings: Settings, agent: AgentId): Permissions | undefined {
  const ranked = Object.entries(permissionCounts(settings, agent))
    .filter(([, count]) => Number.isSafeInteger(count) && count > 0)
    .sort((a, b) => b[1] - a[1]);
  const first = ranked[0];
  if (!first || first[1] === ranked[1]?.[1]) return;
  const [sandbox, approval] = first[0].split('/');
  const candidate = agent === 'codex' ? { sandbox, approval } : { mode: first[0] };
  return permissionChoice(agent, candidate) === first[0] ? candidate : undefined;
}
