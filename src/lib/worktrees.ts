// Worktrees de Git (1.0.9): tipos y utilidades del espacio de trabajo activo.
import type { Project } from './types';

export interface Worktree {
  id: string;
  projectId: string;
  path: string;
  branch: string | null;
  label: string;
  /** Creado por Duovra (`true`) o importado de un worktree existente. */
  managed: boolean;
  baseRef: string | null;
  /** Retirado de Duovra: solo se conserva por el historial de sus conversaciones. */
  retired: boolean;
  createdAt: number;
  /** El directorio existía al leerlo. */
  exists: boolean;
}

export interface WorktreeStatus {
  exists: boolean;
  branch: string | null;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  changed: number;
  untracked: number;
  conflicted: number;
  files: string[];
}

export interface GitWorktree {
  path: string;
  head: string | null;
  branch: string | null;
  detached: boolean;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
}

export interface WorktreeCreateRequest {
  name: string;
  path: string;
  newBranch: boolean;
  branch: string;
  base: string | null;
}

export interface WorktreePreflight {
  gitVersion: string | null;
  mainPath: string;
  mainBranch: string | null;
  localBranches: string[];
  remoteBranches: string[];
  busyBranches: string[];
  baseDir: string;
  suggestedName: string;
  suggestedBranch: string;
  suggestedPath: string;
  errors: string[];
  warnings: string[];
  freeBytes: number | null;
  estimatedBytes: number | null;
  mainDirty: boolean;
}

export interface RemovalCheck {
  exists: boolean;
  branch: string | null;
  canRemoveDir: boolean;
  blockers: string[];
  warnings: string[];
  canDeleteBranch: boolean;
  branchNote: string | null;
  exclusiveCommits: number;
  conversations: number;
  /** 1.0.27: sus cambios ya están en la rama principal por squash o rebase (se puede borrar). */
  integrated?: 'squash' | 'rebase' | null;
  branchTip?: string | null;
}

/** 1.0.27: preparación de worktrees por proyecto (ajuste local `worktrees.setup.<id>`). */
export interface WorktreeSetupConfig {
  include: string[];
  setup: string;
  teardown: string;
}

export const WORKTREE_SETUP_PREFIX = 'worktrees.setup.';

export interface WorktreeSetupInfo {
  config: WorktreeSetupConfig;
  /** Patrones leídos de `.worktreeinclude` en la raíz del proyecto. */
  filePatterns: string[];
  /** Patrones que se aplicarán: los configurados (o `.env*`) y los del archivo. */
  effective: string[];
  defaults: string[];
}

export interface HookReport {
  command: string;
  code: number | null;
  timedOut: boolean;
  tail: string[];
}

export interface WorktreePrepareResult {
  copy: { copied: string[]; skipped: string[]; bytes: number };
  setup: HookReport | null;
  port: number;
}

/** Evento `worktree-setup`: fase actual y, si la hay, una línea de salida del script. */
export interface WorktreeSetupEvent {
  worktreeId: string;
  phase: 'copy' | 'setup' | 'teardown';
  line: string | null;
}

/** Texto del área de patrones (uno por línea) → lista limpia, sin vacíos, comentarios ni duplicados. */
export function parseIncludePatterns(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line && !line.startsWith('#') && line.length <= 200 && !out.includes(line)) out.push(line);
  }
  return out.slice(0, 50);
}

/** Un comando de setup/teardown válido: una sola línea y como mucho 400 caracteres. */
export function validHookCommand(command: string): boolean {
  const trimmed = command.trim();
  return trimmed.length <= 400 && !/[\r\n\0]/.test(trimmed);
}

export interface Integration {
  source: string | null;
  target: string | null;
  ahead: number;
  behind: number;
  changed: number;
  untracked: number;
  files: string[];
  conflicts: string[];
  conflictsChecked: boolean;
}

/**
 * Espacio de una conversación: el id de su worktree o, en el directorio principal, el del proyecto.
 * El hilo, los adjuntos y las menciones de archivos lo usan para leer siempre del mismo directorio.
 */
export function spaceOf(conv: { projectId: string; worktreeId?: string | null }): string {
  return conv.worktreeId ?? conv.projectId;
}

/** Directorio raíz de un espacio (proyecto o worktree), si se conoce. */
export function rootOf(space: string | null | undefined, projects: Project[], worktrees: Worktree[]): string | undefined {
  if (!space) return undefined;
  return projects.find((p) => p.id === space)?.path ?? worktrees.find((w) => w.id === space && !w.retired)?.path;
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
