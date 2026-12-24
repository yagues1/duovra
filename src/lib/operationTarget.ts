import type { TimelineItem } from './types';
import { operationKind } from './turnActivity';
import { basename, displayCommand } from './format';

const PATH_KEYS = ['file_path', 'TargetFile', 'target_file', 'AbsolutePath', 'absolute_path', 'path', 'Path', 'FilePath',
  'DirectoryPath', 'directory_path', 'SearchPath', 'search_path', 'notebook_path'];
const QUERY_KEYS = ['pattern', 'Pattern', 'query', 'Query', 'search_term', 'glob', 'url', 'Url', 'uri', 'description', 'name'];
const COMMAND_KEYS = ['command', 'CommandLine', 'command_line', 'cmd', 'Command', 'script'];

function firstString(input: unknown, keys: readonly string[]): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  for (const key of keys) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

type Action = { type?: string; name?: string; path?: string; query?: string; command?: string };
const actionsOf = (item: TimelineItem): Action[] => {
  const actions = (item as { actions?: unknown }).actions;
  return Array.isArray(actions) ? actions as Action[] : [];
};

/** Objetivo real de una operación: `StatsView.tsx`, `npm run typecheck`, `TODO` … */
export function operationTarget(item: TimelineItem): string {
  const kind = operationKind(item);
  if (item.kind === 'file_change') {
    const paths = (item.changes ?? []).map((change) => change?.path).filter((p): p is string => typeof p === 'string' && !!p);
    if (paths.length > 1) return `${basename(paths[0])} +${paths.length - 1}`;
    return paths[0] ? basename(paths[0]) : '';
  }
  if (item.kind === 'web_search') return typeof item.query === 'string' ? item.query : '';
  if (item.kind === 'plan') return '';
  if (item.kind === 'command') {
    const actions = actionsOf(item);
    if ((kind === 'read' || kind === 'search') && actions.length) {
      const names = actions.map((a) => a.type === 'search' ? a.query ?? (a.path ? basename(a.path) : '') : a.name ?? (a.path ? basename(a.path) : a.query ?? '')).filter(Boolean);
      if (names.length) return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
    }
    return displayCommand(item.command ?? '') || (item.description ?? '').trim();
  }
  const command = firstString(item.input, COMMAND_KEYS);
  if (kind === 'command' && command) return displayCommand(command);
  const path = firstString(item.input, PATH_KEYS);
  if ((kind === 'read' || kind === 'edit') && path) return basename(path);
  const query = firstString(item.input, QUERY_KEYS);
  if (query) return query;
  if (path) return basename(path);
  if (command) return displayCommand(command);
  return item.tool ?? item.providerTool ?? '';
}
