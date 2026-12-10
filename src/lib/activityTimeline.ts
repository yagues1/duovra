/**
 * Workbench · Actividad (1.0.22): filas descriptivas de la línea de tiempo.
 *
 * Cada operación se reduce a su objetivo real (archivo, comando, patrón o URL) para mostrarlo en
 * línea, y las lecturas consecutivas se agrupan en un bloque desplegable. Todo sale de los
 * elementos que entregó el proveedor: nada se inventa ni se reordena.
 */
import type { TimelineItem } from './types';
import { operationFailed, operationKind, type OperationKind } from './turnActivity';
import { basename, displayCommand, foldPath } from './format';

export type ActivityFilter = 'all' | 'edits' | 'commands' | 'errors';

export interface ActivityRow {
  key: string;
  kind: OperationKind;
  /** Objetivo real de la operación, en monoespaciada (puede estar vacío si el proveedor no lo dio). */
  target: string;
  /** Ruta completa cuando la operación apunta a un archivo. */
  path?: string;
  durationMs: number | null;
  failed: boolean;
  declined: boolean;
  running: boolean;
  item: TimelineItem;
}

export interface ActivityGroup {
  key: string;
  kind: 'group';
  /** Carpeta común de las lecturas agrupadas (vacía si no comparten ninguna). */
  folder: string;
  rows: ActivityRow[];
}

export type ActivityEntry = ActivityRow | ActivityGroup;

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

/** Ruta del archivo al que apunta la operación, si la tiene. */
export function operationPath(item: TimelineItem): string | undefined {
  if (item.kind === 'file_change') {
    const path = item.changes?.find((change) => typeof change?.path === 'string')?.path;
    return path || undefined;
  }
  if (item.kind === 'command') {
    const action = actionsOf(item).find((a) => typeof a.path === 'string' && a.path);
    return action?.path;
  }
  return firstString(item.input, PATH_KEYS);
}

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

function durationOf(item: TimelineItem): number | null {
  if (typeof item.durationMs === 'number' && item.durationMs >= 0) return item.durationMs;
  return null;
}

export function activityRow(item: TimelineItem): ActivityRow | null {
  const kind = operationKind(item);
  if (!kind) return null;
  return {
    key: item.id,
    kind,
    target: operationTarget(item),
    path: operationPath(item),
    durationMs: durationOf(item),
    failed: item.status !== 'running' && operationFailed(item),
    declined: item.status === 'declined',
    running: item.status === 'running',
    item,
  };
}

/** Carpeta común (con barra final) de varias rutas, o cadena vacía. */
export function commonFolder(paths: readonly string[]): string {
  const split = paths.map((p) => p.replace(/\\/g, '/').split('/').slice(0, -1));
  if (!split.length || split.some((parts) => !parts.length)) return '';
  const first = split[0];
  let n = 0;
  while (n < first.length && split.every((parts) => parts[n] === first[n])) n++;
  return n ? first.slice(0, n).join('/') + '/' : '';
}

/** Ruta relativa al proyecto cuando es posible (para mostrar carpetas cortas). */
export function relativeFolder(folder: string, root: string | undefined): string {
  if (!folder || !root) return folder;
  const normal = root.replace(/\\/g, '/').replace(/\/?$/, '/');
  return foldPath(folder, root).startsWith(foldPath(normal, root)) ? folder.slice(normal.length) || './' : folder;
}

export function matchesFilter(row: ActivityRow, filter: ActivityFilter): boolean {
  switch (filter) {
    case 'all': return true;
    case 'edits': return row.kind === 'edit';
    case 'commands': return row.kind === 'command';
    case 'errors': return row.failed || row.declined;
  }
}

/**
 * Filas de la línea de tiempo con las lecturas consecutivas (dos o más, sin errores) agrupadas en un
 * bloque. El filtro se aplica antes de agrupar para que un grupo nunca esconda una fila filtrada.
 */
export function buildActivityTimeline(items: readonly TimelineItem[], filter: ActivityFilter = 'all'): ActivityEntry[] {
  const rows = items.map(activityRow).filter((row): row is ActivityRow => !!row && matchesFilter(row, filter));
  const out: ActivityEntry[] = [];
  let run: ActivityRow[] = [];
  const flush = () => {
    if (run.length >= 2) {
      out.push({ key: `group:${run[0].key}`, kind: 'group', folder: commonFolder(run.map((row) => row.path ?? '').filter(Boolean)), rows: run });
    } else out.push(...run);
    run = [];
  };
  for (const row of rows) {
    if (row.kind === 'read' && !row.failed && !row.declined) { run.push(row); continue; }
    flush();
    out.push(row);
  }
  flush();
  return out;
}

/** Recuento por filtro, para las píldoras. */
export function filterCounts(items: readonly TimelineItem[]): Record<ActivityFilter, number> {
  const rows = items.map(activityRow).filter((row): row is ActivityRow => !!row);
  return {
    all: rows.length,
    edits: rows.filter((row) => matchesFilter(row, 'edits')).length,
    commands: rows.filter((row) => matchesFilter(row, 'commands')).length,
    errors: rows.filter((row) => matchesFilter(row, 'errors')).length,
  };
}
