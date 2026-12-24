/**
 * Mesa de revisión (1.0.38): qué enseña Workbench, calculado a partir de la conversación. Funciones puras,
 * sin React ni IPC: las tres vistas y la insignia de la barra superior leen de aquí.
 */
import { extractAgyFileChanges } from '../../lib/agyDiff';
import { changePath, hasDiffContent, resolveTurnChanges } from '../../lib/changes';
import { TURN_DIFF_PATH } from '../../lib/diff';
import { asText, displayCommand } from '../../lib/format';
import type { GitEntry, GitScope } from '../../lib/ipc';
import { operationFailed, operationKind } from '../../lib/turnActivity';
import type { AgentId, FileChange, Message, RunView, TimelineItem } from '../../lib/types';
import type { PanelTab } from '../../state/store';

export type DeskView = 'changes' | 'preview' | 'outputs';

/** Archivos, visuales y widgets abiertos: lo que enseña la Vista previa. */
export const isPreviewTab = (tab: PanelTab) => tab.kind === 'file' || tab.kind === 'visual' || tab.kind === 'widget';

/** Vista a la que pertenece lo que está activo en el panel. Sin nada activo, los cambios. */
export function deskView(active: string | null, tabs: readonly PanelTab[]): DeskView {
  if (active === 'files' || active === 'preview') return 'preview';
  if (active === 'outputs') return 'outputs';
  const tab = tabs.find((item) => item.id === active);
  return !tab || tab.kind === 'diff' ? 'changes' : tab.kind === 'terminal' ? 'outputs' : 'preview';
}

// ── Cambios ──

export function hasChanges(item: TimelineItem): boolean {
  return item.kind === 'diff' && !!item.diff
    || item.kind === 'file_change' && item.status === 'completed' && !!item.changes?.length
    || item.kind === 'tool' && item.status === 'completed' && extractAgyFileChanges(item).length > 0;
}

/** Un turno del agente con los elementos que hay que leer: los del historial o los de la ejecución en curso. */
export interface TurnSource { messageId: string; agent: AgentId | null; createdAt: number; live: boolean; items: TimelineItem[] }
export interface TurnChangeSet extends TurnSource { changes: FileChange[] }

const NO_ITEMS: TimelineItem[] = [];

/** Turnos del agente, del más reciente al más antiguo. */
export function turnSources(messages: readonly Message[], run?: Pick<RunView, 'messageId' | 'agent' | 'startedAt' | 'items'>): TurnSource[] {
  const out: TurnSource[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'assistant' || !m.agent) continue;
    const live = run?.messageId === m.id;
    out.push({ messageId: m.id, agent: m.agent, createdAt: m.createdAt, live, items: live ? run!.items : m.items ?? NO_ITEMS });
  }
  if (run && !out.some((turn) => turn.live)) out.unshift({ messageId: run.messageId, agent: run.agent, createdAt: run.startedAt, live: true, items: run.items });
  return out;
}

export function turnChanges(turn: TurnSource, root?: string): TurnChangeSet {
  return { ...turn, changes: turn.items.some(hasChanges) ? resolveTurnChanges(turn.items, root).changes : [] };
}

export const changedFiles = (changes: readonly FileChange[]) => changes.filter((change) => change.path !== TURN_DIFF_PATH).length;

const sameContent = (a: FileChange, b: FileChange) =>
  a === b || (a.diff ?? null) === (b.diff ?? null) && (a.newText ?? null) === (b.newText ?? null) && (a.oldText ?? null) === (b.oldText ?? null);

/** Turno al que pertenece un cambio abierto desde el chat (el resumen de un turno o un paso concreto). */
export function locateChange(change: FileChange, turns: readonly TurnSource[], root?: string): TurnChangeSet | undefined {
  const key = changePath(change.path, root);
  for (const turn of turns) {
    if (!turn.items.some(hasChanges)) continue;
    const resolved = resolveTurnChanges(turn.items, root);
    const found = change.path === TURN_DIFF_PATH
      ? change === resolved.full || resolved.changes.includes(change)
      : resolved.changes.includes(change) || turn.items.some((item) => (item.kind === 'tool' ? extractAgyFileChanges(item) : item.changes ?? [])
        .some((c) => typeof c?.path === 'string' && changePath(c.path, root) === key && sameContent(c, change)));
    if (found) return { ...turn, changes: resolved.changes };
  }
  return undefined;
}

export interface TouchedFile { change: FileChange; messageId: string }

/** Últimos archivos tocados en la conversación, sin repetir ruta: el acceso que ofrecen los estados vacíos. */
export function touchedFiles(turns: readonly TurnSource[], root?: string, limit = 6): TouchedFile[] {
  const seen = new Set<string>();
  const out: TouchedFile[] = [];
  for (const turn of turns) {
    if (!turn.items.some(hasChanges)) continue;
    for (const change of resolveTurnChanges(turn.items, root).changes) {
      const key = changePath(change.path, root);
      if (change.path === TURN_DIFF_PATH || seen.has(key)) continue;
      seen.add(key);
      out.push({ change, messageId: turn.messageId });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** Primer cambio con algo que leer; así la mesa se abre con un diff delante y no con una caja vacía. */
export const firstReadable = (changes: readonly FileChange[]) => changes.find(hasDiffContent) ?? changes[0];

export interface GitRow { key: string; path: string; scope: Exclude<GitScope, 'branch'>; entry: GitEntry; nested: boolean }

/** Una fila por archivo y ámbito: lo modificado, lo nuevo y, al final, lo ya preparado. */
export function gitRows(entries: readonly GitEntry[]): GitRow[] {
  const row = (entry: GitEntry, scope: GitRow['scope']): GitRow => ({ key: scope + ':' + entry.path, path: entry.path, scope, entry, nested: entry.path.endsWith('/') });
  return [
    ...entries.filter((e) => e.worktree !== '.' && e.worktree !== '?').map((e) => row(e, 'unstaged')),
    ...entries.filter((e) => e.worktree === '?').map((e) => row(e, 'untracked')),
    ...entries.filter((e) => e.index !== '.' && e.worktree !== '?').map((e) => row(e, 'staged')),
  ];
}

/** Fila de Git que se puede descartar para un archivo del turno; sin ella, no hay nada que descartar. */
export function discardable(rows: readonly GitRow[], path: string, root?: string): GitRow | undefined {
  const key = changePath(path, root);
  return rows.find((row) => row.scope !== 'staged' && !row.nested && changePath(row.path) === key);
}

/** Archivos que cambió el último turno: la cifra de la insignia de la barra superior. */
export function latestChangeCount(turns: readonly TurnSource[], root?: string): { messageId: string; count: number } | null {
  const latest = turns[0];
  if (!latest) return null;
  const { changes } = turnChanges(latest, root);
  return changes.length ? { messageId: latest.messageId, count: changedFiles(changes) || 1 } : null;
}

// ── Salidas ──

export type OutputStatus = 'running' | 'ok' | 'failed' | 'declined' | 'interrupted' | 'done';
export interface CommandOutput {
  key: string;
  itemId: string;
  messageId: string;
  agent: AgentId | null;
  at: number;
  command: string;
  description: string | null;
  cwd: string | null;
  status: OutputStatus;
  exitCode: number | null;
  durationMs: number | null;
  output: string;
}

const COMMAND_KEYS = ['command', 'CommandLine', 'command_line', 'cmd', 'Command', 'script'];

/** Un comando es un elemento `command` o una herramienta de terminal; las lecturas de Codex también lo son. */
export const isCommand = (item: TimelineItem) => item.kind === 'command' || item.kind === 'tool' && operationKind(item) === 'command';

function outputStatus(item: TimelineItem): OutputStatus {
  if (item.status === 'running') return 'running';
  if (item.status === 'declined' || item.status === 'interrupted') return item.status;
  if (operationFailed(item)) return 'failed';
  // Sin código de salida no se afirma que terminó bien: solo que terminó.
  return item.exitCode === 0 ? 'ok' : 'done';
}

/** Comandos de la conversación, del más reciente al más antiguo. */
export function commandOutputs(turns: readonly TurnSource[]): CommandOutput[] {
  return turns.flatMap((turn) => turn.items.filter(isCommand).map((item): CommandOutput => {
    const input = (item.input && typeof item.input === 'object' ? item.input : {}) as Record<string, unknown>;
    const fromInput = COMMAND_KEYS.map((key) => input[key]).find((value) => typeof value === 'string' && value.trim());
    return {
      key: turn.messageId + ':' + item.id, itemId: item.id, messageId: turn.messageId, agent: turn.agent, at: item.startedAt ?? turn.createdAt,
      command: displayCommand(item.command ?? fromInput), description: item.description?.trim() || null, cwd: item.cwd ?? null,
      status: outputStatus(item), exitCode: item.exitCode ?? null, durationMs: item.durationMs ?? null,
      output: item.output ?? asText(item.result),
    };
  }).reverse());
}

export const outputFailed = (entry: CommandOutput) => entry.status === 'failed' || entry.status === 'declined';
