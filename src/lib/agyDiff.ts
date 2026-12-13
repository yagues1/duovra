import type { FileChange, TimelineItem } from './types';
import type { RunEvent } from '../state/store';

const AGY_WRITE_TOOLS = new Set([
  'write_to_file',
  'write_file',
  'create_file',
  'create_new_file',
  'save_file',
  'overwrite_file',
  'write_file_content',
  'write',
]);

const AGY_EDIT_TOOLS = new Set([
  'replace_file_content',
  'edit_file',
  'replace',
  'multi_replace_file_content',
  'multi_edit',
  'edit',
  'apply_patch',
  'patch_file',
  'update_file',
  'modify_file',
  'str_replace',
  'str_replace_editor',
  'insert_text',
  'notebookedit',
  'multiedit',
]);

const AGY_DELETE_TOOLS = new Set([
  'delete_file',
  'remove_file',
  'rm_file',
  'unlink_file',
]);

const PATH_KEYS = [
  'file_path', 'TargetFile', 'target_file', 'AbsolutePath', 'absolute_path',
  'path', 'Path', 'FilePath', 'target_path', 'TargetPath', 'file', 'filename',
  'uri', 'file_uri', 'target_uri', 'destination', 'destination_path',
  'output_path', 'new_path', 'old_path', 'notebook_path', 'source_path',
] as const;

const CONTENT_KEYS = [
  'content', 'Content', 'code_content', 'CodeContent', 'file_content', 'FileContent',
  'text', 'Text', 'new_content', 'NewContent', 'body',
] as const;

const OLD_TEXT_KEYS = [
  'target_content', 'TargetContent', 'Target', 'target', 'old_string', 'OldString',
  'old_text', 'oldText', 'search', 'find',
] as const;

const NEW_TEXT_KEYS = [
  'replacement_content', 'ReplacementContent', 'Replacement', 'replacement',
  'new_string', 'NewString', 'new_text', 'newText', 'replace',
] as const;

const DIFF_KEYS = ['diff', 'Diff', 'patch', 'Patch', 'unified_diff'] as const;

function firstString(obj: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.length > 0) return val;
  }
  return undefined;
}

/** Normaliza rutas y URIs `file:///` entregados por herramientas de `agy`. */
export function cleanAgyPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('file:///')) {
    const rest = trimmed.slice('file:///'.length);
    if (/^[a-z]:/i.test(rest)) return rest;
    return '/' + rest;
  }
  if (trimmed.startsWith('file://')) return trimmed.slice('file://'.length);
  return trimmed;
}

/** Extrae la ruta de archivo de la entrada de una herramienta de `agy` / Claude / Codex. */
export function extractAgyToolPath(input: unknown): string | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const raw = firstString(input as Record<string, unknown>, PATH_KEYS);
  return raw ? cleanAgyPath(raw) : undefined;
}

/** Indica si el nombre de herramienta corresponde a una escritura, edición o borrado de archivos. */
export function isMutationToolName(name: string | null | undefined): boolean {
  if (!name) return false;
  const lower = name.trim().toLowerCase();
  return AGY_WRITE_TOOLS.has(lower) || AGY_EDIT_TOOLS.has(lower) || AGY_DELETE_TOOLS.has(lower);
}

/** Extrae `FileChange[]` de un ítem de herramienta de `agy` si llegó sin normalizar como `file_change`. */
export function extractAgyFileChanges(item: TimelineItem): FileChange[] {
  if (item.kind === 'file_change' && item.changes?.length) return item.changes;
  const toolName = item.providerTool ?? item.tool;
  if (!isMutationToolName(toolName)) return [];
  const input = item.input && typeof item.input === 'object' && !Array.isArray(item.input)
    ? (item.input as Record<string, unknown>)
    : null;
  if (!input) return [];
  const path = extractAgyToolPath(input);
  if (!path) return [];
  const lower = toolName!.trim().toLowerCase();

  if (AGY_DELETE_TOOLS.has(lower)) {
    return [{ path, kind: 'delete' }];
  }

  if (AGY_WRITE_TOOLS.has(lower)) {
    const newText = firstString(input, CONTENT_KEYS);
    const isCreate = lower === 'create_file' || lower === 'create_new_file'
      || input.Overwrite === false || input.overwrite === false;
    return [{ path, kind: isCreate ? 'add' : 'write', ...(newText !== undefined ? { newText } : {}) }];
  }

  const chunkList = (['replacement_chunks', 'ReplacementChunks', 'edits', 'Edits', 'changes', 'Changes'] as const)
    .map((k) => input[k])
    .find((v): v is Record<string, unknown>[] => Array.isArray(v) && v.length > 0);

  if (chunkList) {
    return chunkList.map((chunk) => {
      const oldText = firstString(chunk, OLD_TEXT_KEYS);
      const newText = firstString(chunk, NEW_TEXT_KEYS);
      const diff = firstString(chunk, DIFF_KEYS);
      return {
        path,
        kind: 'update',
        ...(oldText !== undefined ? { oldText } : {}),
        ...(newText !== undefined ? { newText } : {}),
        ...(diff !== undefined ? { diff } : {}),
      };
    });
  }

  const oldText = firstString(input, OLD_TEXT_KEYS);
  const newText = firstString(input, NEW_TEXT_KEYS);
  const diff = firstString(input, DIFF_KEYS);
  return [{
    path,
    kind: 'update',
    ...(oldText !== undefined ? { oldText } : {}),
    ...(newText !== undefined ? { newText } : {}),
    ...(diff !== undefined ? { diff } : {}),
  }];
}

/** Determina si un elemento de cronología puede haber modificado o creado archivos en el worktree. */
export function isFileMutationItem(item: TimelineItem): boolean {
  if (item.kind === 'file_change' || item.kind === 'diff') return true;
  if (item.kind === 'command') return true;
  if (item.kind === 'tool') return isMutationToolName(item.providerTool ?? item.tool);
  return false;
}

/**
 * Decide si un evento de ejecución debe disparar el refresco real del estado Git / Diffs del worktree.
 * Se dispara al finalizar cualquier turno y tras completarse cualquier operación de escritura,
 * edición, borrado o comando en cualquiera de los 3 agentes.
 */
export function shouldRefreshWorktreeDiffs(ev: Pick<RunEvent, 'type'> & { item?: TimelineItem }): boolean {
  if (ev.type === 'finished') return true;
  if (ev.type === 'item' && ev.item) {
    return ev.item.status === 'completed' && isFileMutationItem(ev.item);
  }
  return false;
}

let gitRefreshTimer: number | null = null;

/** Dispara `duovra:git-refresh` inmediato (fin de turno) o agrupado (durante streaming). */
export function scheduleGitRefresh(immediate = false): void {
  if (typeof window === 'undefined') return;
  if (immediate) {
    if (gitRefreshTimer !== null) {
      window.clearTimeout(gitRefreshTimer);
      gitRefreshTimer = null;
    }
    window.dispatchEvent(new Event('duovra:git-refresh'));
    return;
  }
  if (gitRefreshTimer !== null) return;
  gitRefreshTimer = window.setTimeout(() => {
    gitRefreshTimer = null;
    window.dispatchEvent(new Event('duovra:git-refresh'));
  }, 320);
}
