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

const scopes = () => [['staged', tr('Preparados (staged)')], ['unstaged', tr('Sin preparar (unstaged)')], ['untracked', tr('Sin seguimiento')]] as const;
export function WorkspaceGit({ projectId, result, refresh, agentChanges }: {
  projectId: string; result: { data?: GitStatus; error?: string; pending: boolean; untrackedPending?: boolean; untrackedError?: string; untrackedLimited?: boolean; reconciling?: boolean; reconciliationError?: string | boolean; retryTracked?: () => void; retryUntracked?: () => void }; refresh: () => void; agentChanges?: ReactNode;
}) {
  const status = result.data;
  const entries = status?.entries ?? [];
  const paths = useMemo(() => entries.map((entry) => entry.path), [entries]);
  const modified = new Set(entries.filter((entry) => entry.worktree !== '?').map((entry) => entry.path)).size;
  const created = new Set(entries.filter((entry) => entry.worktree === '?').map((entry) => entry.path)).size;
  return <div className="workspace-view">
    <div className="workspace-heading">
      <h3><GitBranch size={15} aria-hidden /> {status?.repository ? status.branch : tr('Repositorio Git')}</h3>
      <RefreshButton label={tr('Actualizar Git')} onClick={refresh} />
    </div>
    <div className="workspace-scroll" aria-busy={result.pending || undefined}>
      {agentChanges}
      {result.pending && !status && <p className="workspace-note" role="status">{tr('Consultando Git…')}</p>}
      {result.pending && status && <p className="workspace-note" role="status">{tr('Actualizando Git…')}</p>}
      {result.error && <p className="workspace-note" role="status">{result.error} {result.retryTracked && <RefreshButton label={tr('Reintentar seguidos')} onClick={result.retryTracked} />}</p>}
      {result.untrackedError && result.retryUntracked && <RefreshButton label={tr('Reintentar sin seguimiento')} onClick={result.retryUntracked} />}
      {status && !status.repository && <p className="workspace-note">{tr('La carpeta no pertenece a un repositorio Git.')}</p>}
      {status?.repository && <>
        <p className="workspace-note">{status.initial && tr('Rama sin commits') + ' · '}
          {tr('Git')}
        </p>
        <p className="workspace-note" role="status">{tr('Seguidos con cambios')} · {result.error ?? (result.pending ? tr('Consultando Git…') : status.limited ? tr('Al menos {n}', { n: modified }) : modified)}<br />
          {tr('Sin seguimiento')} · {result.untrackedPending ? tr('Consultando archivos nuevos…') : result.untrackedError ?? (result.untrackedLimited ? tr('Al menos {n}', { n: created }) : created)}
        </p>
        {result.reconciling && <p className="workspace-note" role="status">{tr('Comprobando rutas con cambios de ámbito…')}</p>}
        {result.reconciliationError && <p className="workspace-note" role="status">{tr('No se pudo confirmar el estado de algunas rutas.')}</p>}
        {!result.untrackedPending && !result.pending && !result.reconciling && <p className="workspace-note">{status.limited || result.reconciliationError || result.untrackedLimited || result.error || result.untrackedError ? tr('Al menos {n} rutas afectadas', { n: new Set(paths).size }) : tr('{n} rutas afectadas', { n: new Set(paths).size })}</p>}
        {status.limited && <p className="workspace-note">{tr('La lista está limitada.')}</p>}
        {result.untrackedLimited && <p className="workspace-note">{tr('La enumeración de archivos nuevos es incompleta.')}</p>}
        {scopes().map(([scope, title]) => {
          const group = entries.filter((entry) => scope === 'staged' ? entry.index !== '.' : scope === 'untracked' ? entry.worktree === '?' : !['.', '?'].includes(entry.worktree));
          if (!group.length) return null;
          return <section className="workspace-group" key={scope} aria-label={title}>
            <h4>{title} <span>{group.length}</span></h4>
            <WindowedList items={group} rowHeight={30} label={title} render={(entry) => <GitRow key={entry.path} entry={entry} scope={scope} projectId={projectId} paths={paths} />} />
          </section>;
        })}
      </>}
    </div>
  </div>;
}

function GitRow({ entry, scope, projectId, paths }: { entry: GitEntry; scope: GitScope; projectId: string; paths: string[] }) {
  const code = scope === 'staged' ? entry.index : entry.worktree;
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
