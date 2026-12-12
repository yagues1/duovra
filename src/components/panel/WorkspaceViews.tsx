import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorText, type GitEntry, type GitStatus } from '../../lib/ipc';

export function useWorkspaceQuery<T>(read: () => Promise<T>, revision = 0, active = true) {
  const [lastSuccess, setLastSuccess] = useState<{ read: () => Promise<T>; data: T }>();
  const [result, setResult] = useState<{ data?: T; error?: string; read: () => Promise<T>; revision: number }>();
  const pending = !result || result.read !== read || result.revision !== revision;
  useEffect(() => {
    if (!active || !pending) return;
    let current = true;
    void read().then(
      (data) => { if (current) { setLastSuccess({ data, read }); setResult({ data, read, revision }); } },
      (error) => { if (current) setResult({ error: errorText(error), read, revision }); },
    );
    return () => { current = false; };
  }, [read, revision, active, pending]);
  return { settled: result?.read === read, data: result?.read === read && !pending ? result.data : lastSuccess?.read === read ? lastSuccess.data : undefined, error: !pending && result?.read === read ? result.error : undefined, pending };
}

export function RefreshButton({ onClick, label }: { onClick: () => void; label: string }) {
  return <button type="button" className="btn-icon" onClick={onClick} aria-label={label}>
    <RefreshCw size={14} aria-hidden />
  </button>;
}


export { WorkspaceFiles } from './WorkspaceFiles';

export type GitViewResult = { data?: GitStatus; error?: string; pending: boolean; untrackedPending?: boolean; untrackedError?: string; untrackedLimited?: boolean; reconciling?: boolean; reconciliationError?: string | boolean; retryTracked?: () => void; retryUntracked?: () => void };

/**
 * Recuentos de Cambios (1.0.18). El principal cuenta rutas únicas seguidas con cambios revisables
 * mediante diff (preparadas o no); un archivo preparado y modificado aparece en ambos grupos pero
 * cuenta una vez. Los archivos sin seguimiento se cuentan aparte y nunca se suman al principal.
 */
export function gitGroups(entries: readonly GitEntry[]) {
  const staged: GitEntry[] = [], unstaged: GitEntry[] = [], untracked: GitEntry[] = [];
  const tracked = new Set<string>(), fresh = new Set<string>();
  for (const entry of entries) {
    if (entry.worktree === '?') { untracked.push(entry); fresh.add(entry.path); continue; }
    if (entry.index !== '.') staged.push(entry);
    if (entry.worktree !== '.') unstaged.push(entry);
    tracked.add(entry.path);
  }
  return { staged, unstaged, untracked, tracked: tracked.size, untrackedCount: fresh.size };
}

/** Insignia de la pestaña Cambios: solo rutas seguidas; `limited` indica que es un mínimo. */
export function gitBadge(result: GitViewResult): { count: number; limited: boolean } | undefined {
  if (result.pending || result.error || result.reconciling || !result.data?.repository) return undefined;
  return { count: gitGroups(result.data.entries).tracked, limited: result.data.limited || !!result.reconciliationError };
}

export { WorkspaceGit } from './WorkspaceGit';
