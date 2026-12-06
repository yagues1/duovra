import { ChevronRight, FileCode2, Folder, FolderOpen, GitBranch, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CopyButton, openFileTab } from '../chat/Markdown';
import { api, errorText, type GitEntry, type GitScope, type GitStatus } from '../../lib/ipc';
import { basename } from '../../lib/format';
import { useStore } from '../../state/store';
import { tr } from '../../i18n';
import { FileIdentity } from './FileIdentity';
import { WindowedList } from './WindowedList';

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
  return <button type="button" className="btn-icon" onClick={onClick} aria-label={label} data-tip={label}>
    <RefreshCw size={14} aria-hidden />
  </button>;
}

const describe = (code: string) => ({ A: tr('Añadido'), M: tr('Modificado'), D: tr('Eliminado'), T: tr('Tipo cambiado'), U: tr('En conflicto'), '?': tr('Sin seguimiento') } as Record<string, string>)[code] ?? code;

export function WorkspaceFiles({ active, projectId, git, refreshGit }: { active: boolean; projectId: string; git?: GitStatus; refreshGit: () => void }) {
  const [revision, setRevision] = useState(0);
  // Índice por ruta y marca en sus carpetas ascendientes.
  const changes = useMemo(() => {
    const files = new Map<string, GitEntry>();
    const folders = new Set<string>();
    for (const entry of git?.entries ?? []) {
      files.set(entry.path, entry);
      for (let end = entry.path.lastIndexOf('/'); end > 0; end = entry.path.lastIndexOf('/', end - 1)) {
        folders.add(entry.path.slice(0, end));
      }
    }
    return { files, folders };
  }, [git]);
  const root = useStore((s) => s.projects.find((p) => p.id === projectId)?.path);
  return <div className="workspace-view">
    <div className="workspace-heading">
      <div className="min-w-0">
        <h3>{tr('Archivos del proyecto')}</h3>
        {root && <p className="workspace-root" data-tip={root} data-tip-truncated>{root}</p>}
      </div>
      <RefreshButton label={tr('Actualizar archivos')} onClick={() => { setRevision((n) => n + 1); refreshGit(); }} />
    </div>
    <div className="workspace-scroll">
      <Directory active={active} projectId={projectId} path="" revision={revision} changes={changes} />
    </div>
  </div>;
}

function Directory({ active, projectId, path, revision, changes }: {
  active: boolean; projectId: string; path: string; revision: number; changes: { files: Map<string, GitEntry>; folders: Set<string> };
}) {
  const read = useMemo(() => () => api.workspaceList(projectId, path), [projectId, path]);
  const result = useWorkspaceQuery(read, revision, active);
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set());
  if (!result.data) return <p className="workspace-note" role="status">{result.error ?? tr('Cargando carpeta…')}</p>;
  // DUO-AUD-0037: mientras se relee, la lista anterior se conserva marcada como pendiente y se anuncia.
  const refreshing = active && result.pending;
  return <>
    {refreshing && path === '' && <p className="workspace-note" role="status">{tr('Actualizando carpeta…')}</p>}
    {result.data.limited && <p className="workspace-note" role="status">{tr('Lista limitada a las primeras entradas.')}</p>}
    {!result.data.entries.length && <p className="workspace-note">{tr('Carpeta vacía.')}</p>}
    <ul className="workspace-tree" aria-busy={refreshing || undefined} data-stale={refreshing || undefined}>
      {result.data.entries.map((entry) => {
        const expanded = opened.has(entry.path);
        const git = changes.files.get(entry.path);
        const code = git && (git.worktree === '.' ? git.index : git.worktree);
        const Icon = entry.directory ? expanded ? FolderOpen : Folder : FileCode2;
        return <li key={entry.path}>
          <div className="workspace-row" data-changed={code || changes.folders.has(entry.path) || undefined}>
            <button type="button" title={entry.path} aria-expanded={entry.directory ? expanded : undefined} onClick={() => {
              if (!entry.directory) { openFileTab(entry.path); return; }
              setVisited((old) => old.has(entry.path) ? old : new Set(old).add(entry.path));
              setOpened((old) => {
                const next = new Set(old);
                if (next.has(entry.path)) next.delete(entry.path);
                else next.add(entry.path);
                return next;
              });
            }}>
              {entry.directory && <ChevronRight size={13} className="workspace-chevron" aria-hidden />}
              <Icon size={15} aria-hidden />
              <span className="workspace-name">{entry.name}</span>
              {code && <span className="workspace-status" title={describe(code)} aria-label={describe(code)}>{code}</span>}
              {changes.folders.has(entry.path) && <span className="workspace-dot" title={tr('Contiene cambios')} aria-label={tr('Contiene cambios')} />}
            </button>
            <CopyButton text={entry.path} label={tr('Copiar ruta de {name}', { name: entry.name })} />
          </div>
          {entry.directory && visited.has(entry.path) && <div hidden={!expanded} className="workspace-children">
            <Directory active={active && expanded} projectId={projectId} path={entry.path} revision={revision} changes={changes} />
          </div>}
        </li>;
      })}
    </ul>
  </>;
}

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

export function WorkspaceGit({ projectId, result, refresh, agentChanges }: {
  projectId: string; result: GitViewResult; refresh: () => void; agentChanges?: ReactNode;
}) {
  const status = result.data;
  const entries = status?.entries ?? EMPTY_ENTRIES;
  const paths = useMemo(() => entries.map((entry) => entry.path), [entries]);
  const groups = useMemo(() => gitGroups(entries), [entries]);
  // La sección sin seguimiento empieza contraída: sus filas no se construyen hasta abrirla.
  const [showUntracked, setShowUntracked] = useState(false);
  const atLeast = (n: number, limited: boolean | undefined) => limited ? tr('Al menos {n}', { n }) : String(n);
  const trackedLimited = status?.limited || !!result.reconciliationError;
  const untrackedState = result.untrackedPending ? tr('Consultando…') : result.untrackedError ? tr('Consulta fallida') : atLeast(groups.untrackedCount, result.untrackedLimited);
  return <div className="workspace-view">
    <div className="workspace-heading">
      <h3><GitBranch size={15} aria-hidden /> {status?.repository ? status.branch : tr('Repositorio Git')}{status?.initial && <small> · {tr('Rama sin commits')}</small>}</h3>
      <RefreshButton label={tr('Actualizar Git')} onClick={refresh} />
    </div>
    <div className="workspace-scroll" aria-busy={result.pending || undefined}>
      {agentChanges}
      {result.pending && !status && <p className="workspace-note" role="status">{tr('Consultando Git…')}</p>}
      {result.error && <p className="workspace-note" role="status">{result.error} {result.retryTracked && <RefreshButton label={tr('Reintentar seguidos')} onClick={result.retryTracked} />}</p>}
      {status && !status.repository && <p className="workspace-note">{tr('La carpeta no pertenece a un repositorio Git.')}</p>}
      {status?.repository && <>
        <section className="git-section" aria-labelledby={projectId + '-git-tracked'}>
          <header className="git-section-head">
            <h4 id={projectId + '-git-tracked'}>{tr('Cambios en Git')}</h4>
            <span className="git-count" role="status">{result.pending ? tr('Actualizando…') : result.error ? '—' : atLeast(groups.tracked, trackedLimited)}</span>
          </header>
          {result.reconciling && <p className="workspace-note" role="status">{tr('Comprobando rutas con cambios de ámbito…')}</p>}
          {result.reconciliationError && <p className="workspace-note" role="status">{tr('No se pudo confirmar el estado de algunas rutas.')}</p>}
          {status.limited && <p className="workspace-note">{tr('La lista está limitada.')}</p>}
          {!result.pending && !result.error && !groups.tracked && <p className="workspace-note">{tr('Sin cambios en archivos seguidos.')}</p>}
          {([['staged', tr('Preparados (staged)'), groups.staged], ['unstaged', tr('Sin preparar (unstaged)'), groups.unstaged]] as const).map(([scope, title, group]) => group.length > 0 &&
            <div className="workspace-group" key={scope} role="group" aria-label={title}>
              <h5>{title} <span>{group.length}</span></h5>
              <WindowedList items={group} rowHeight={30} label={title} render={(entry) => <GitRow key={entry.path} entry={entry} scope={scope} projectId={projectId} paths={paths} />} />
            </div>)}
        </section>
        {(result.untrackedPending || result.untrackedError || groups.untrackedCount > 0) && <section className="git-section" data-untracked>
          <header className="git-section-head">
            <button type="button" className="git-section-toggle" aria-expanded={showUntracked} aria-controls={projectId + '-git-untracked'}
              disabled={!groups.untrackedCount} onClick={() => setShowUntracked((open) => !open)}>
              <ChevronRight size={13} className="workspace-chevron" aria-hidden />
              <h4>{tr('Sin seguimiento')}</h4>
            </button>
            <span className="git-count" role="status">{untrackedState}</span>
            {result.untrackedError && result.retryUntracked && <RefreshButton label={tr('Reintentar sin seguimiento')} onClick={result.retryUntracked} />}
          </header>
          <div id={projectId + '-git-untracked'} hidden={!showUntracked}>
            {showUntracked && <>
              <p className="workspace-note">{tr('Archivos nuevos que Git todavía no sigue. No se cuentan en los cambios revisables.')}</p>
              {result.untrackedLimited && <p className="workspace-note">{tr('La enumeración de archivos nuevos es incompleta.')}</p>}
              <WindowedList items={groups.untracked} rowHeight={30} label={tr('Sin seguimiento')} render={(entry) => <GitRow key={entry.path} entry={entry} scope="untracked" projectId={projectId} paths={paths} />} />
            </>}
          </div>
        </section>}
      </>}
    </div>
  </div>;
}

const EMPTY_ENTRIES: GitEntry[] = [];

function GitRow({ entry, scope, projectId, paths }: { entry: GitEntry; scope: GitScope; projectId: string; paths: string[] }) {
  const code = scope === 'staged' ? entry.index : entry.worktree;
  // Git devuelve «carpeta/» para un repositorio o worktree anidado: no tiene diff propio.
  if (entry.path.endsWith('/')) return <div className="workspace-row" data-nested title={tr('Carpeta con su propio repositorio Git; su contenido no se enumera.')}>
    <span className="git-nested"><Folder size={14} aria-hidden /><span className="workspace-name">{entry.path}</span></span>
    <CopyButton text={entry.path} label={tr('Copiar ruta de {name}', { name: entry.path })} />
  </div>;
  return <div className="workspace-row">
    <button type="button" title={entry.path} onClick={() => useStore.getState().openTab({
    id: 'gitDiff:' + projectId + ':' + scope + ':' + entry.path,
      kind: 'gitDiff',
      title: basename(entry.path),
      payload: { projectId, path: entry.path, scope, selectedAt: Date.now() },
    })}>
      <span className="workspace-status" aria-label={describe(code)}>{code}</span>
      <FileIdentity path={entry.path} paths={paths} />
    </button>
  </div>;
}
