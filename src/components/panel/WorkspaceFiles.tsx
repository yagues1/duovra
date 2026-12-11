import { ArrowLeft, AtSign, ChevronRight, ChevronsDownUp, Copy, Folder, FolderOpen, PanelRightOpen, Search, X } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { CopyButton, openFileTab } from '../chat/Markdown';
import { setActiveFile } from '../../lib/activeFile';
import { api, errorText, type GitEntry, type GitStatus, type WorkspaceDocument } from '../../lib/ipc';
import { basename, langFromPath } from '../../lib/format';
import { rootOf } from '../../lib/worktrees';
import { useStore } from '../../state/store';
import { tr } from '../../i18n';
import { CodeLines } from './CodeLines';
import { fileKind, gitLetter, middleTrim, searchPaths } from './fileKinds';
import { RefreshButton, useWorkspaceQuery } from './WorkspaceViews';
import { beginWorkbenchDrag } from '../../lib/workbenchDrag';

type Changes = { files: Map<string, GitEntry>; folders: Set<string> };

/** Inserta `@"ruta"` en el compositor de la conversación activa (mismo formato que las menciones). */
export function mentionInChat(path: string) {
  const store = useStore.getState();
  const id = store.activeConversationId;
  if (!id) { store.toast(tr('Abre una conversación para mencionar archivos.'), 'error'); return; }
  store.injectDraft(id, '@' + JSON.stringify(path), true);
}

function copyPath(path: string) {
  void navigator.clipboard.writeText(path).then(
    () => useStore.getState().toast(tr('Ruta copiada'), 'info'),
    () => useStore.getState().toast(tr('No se pudo copiar.'), 'error'),
  );
}

/**
 * Workbench · Archivos (1.0.22): barra con la ruta del proyecto, búsqueda instantánea, filtro de
 * modificados y visor integrado. El árbol se conserva al abrir un archivo: «Volver» regresa al
 * mismo sitio con las carpetas abiertas.
 */
export function WorkspaceFiles({ active, projectId, git, refreshGit }: { active: boolean; projectId: string; git?: GitStatus; refreshGit: () => void }) {
  const [revision, setRevision] = useState(0);
  const [collapse, setCollapse] = useState(0);
  const [query, setQuery] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [peek, setPeek] = useState<string | null>(null);
  // 1.0.27: el archivo abierto es el valor de `{file}` en los snippets de este espacio.
  useEffect(() => { setActiveFile(projectId, peek); return () => setActiveFile(projectId, null); }, [projectId, peek]);
  const search = useRef<HTMLInputElement>(null);
  const changes = useMemo<Changes>(() => {
    const files = new Map<string, GitEntry>();
    const folders = new Set<string>();
    for (const entry of git?.entries ?? []) {
      files.set(entry.path, entry);
      for (let end = entry.path.lastIndexOf('/'); end > 0; end = entry.path.lastIndexOf('/', end - 1)) folders.add(entry.path.slice(0, end));
    }
    return { files, folders };
  }, [git]);
  const changedPaths = useMemo(() => [...changes.files.keys()].filter((p) => !p.endsWith('/')).sort((a, b) => a.localeCompare(b)), [changes]);
  const root = useStore((s) => rootOf(projectId, s.projects, s.worktrees));
  const searching = query.trim().length > 0;
  const readCatalog = useMemo(() => () => api.workspaceCatalog(projectId), [projectId]);
  const catalog = useWorkspaceQuery(readCatalog, revision, active && searching);
  const results = useMemo(() => {
    if (!searching) return [];
    const pool = onlyChanged ? changedPaths : catalog.data?.entries.map((e) => e.path) ?? [];
    return searchPaths(pool, query);
  }, [searching, onlyChanged, changedPaths, catalog.data, query]);
  const refresh = () => { setRevision((n) => n + 1); refreshGit(); };

  const flat = searching ? results : onlyChanged ? changedPaths : null;
  // El árbol sigue montado (oculto) mientras se ve un archivo: al volver conserva carpetas y scroll.
  return <>{peek && <FilePeek projectId={projectId} path={peek} git={changes.files.get(peek)} back={() => setPeek(null)} />}
  <div className="workspace-view wf" hidden={!!peek}>
    <div className="wf-toolbar">
      <FolderOpen size={14} aria-hidden className="wf-root-ic" />
      <span className="wf-root" data-tip={root} dir="ltr">{root ? middleTrim(root) : tr('Proyecto')}</span>
      {root && <CopyButton text={root} label={tr('Copiar ruta del proyecto')} />}
      <button type="button" className="btn-icon" aria-label={tr('Contraer carpetas')} data-tip={tr('Contraer carpetas')}
        disabled={!!flat} onClick={() => setCollapse((n) => n + 1)}><ChevronsDownUp size={14} aria-hidden /></button>
      <RefreshButton label={tr('Actualizar archivos')} onClick={refresh} />
    </div>
    <div className="wf-search">
      <label className="wf-input">
        <Search size={13} aria-hidden />
        <input ref={search} value={query} spellCheck={false} placeholder={tr('Buscar archivos…')} aria-label={tr('Buscar archivos')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); setQuery(''); } }} />
        {query && <button type="button" className="wf-clear" aria-label={tr('Borrar búsqueda')} onClick={() => { setQuery(''); search.current?.focus(); }}><X size={12} aria-hidden /></button>}
      </label>
      <button type="button" className="atl-pill" aria-pressed={onlyChanged} disabled={!changedPaths.length && !onlyChanged}
        onClick={() => setOnlyChanged((v) => !v)} data-tip={tr('Solo archivos con cambios en Git')}>
        {tr('Modificados')}<span className="atl-pill-n">{changedPaths.length}</span>
      </button>
    </div>
    <div className="workspace-scroll">
      {flat ? <>
        {searching && !onlyChanged && catalog.pending && !catalog.data && <p className="workspace-note" role="status">{tr('Indexando archivos…')}</p>}
        {searching && catalog.error && <p className="workspace-note" role="status">{catalog.error}</p>}
        {searching && catalog.data?.limited && <p className="workspace-note">{tr('Búsqueda limitada a las primeras entradas del proyecto.')}</p>}
        {!flat.length && (!searching || onlyChanged || catalog.data) && <p className="workspace-note">{searching ? tr('Ningún archivo coincide con «{q}».', { q: query.trim() }) : tr('Sin archivos modificados.')}</p>}
        <ul className="workspace-tree wf-flat">
          {flat.map((path) => <li key={path}><FileRow path={path} name={basename(path)} detail={path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''}
            git={changes.files.get(path)} open={() => setPeek(path)} /></li>)}
        </ul>
      </> : <Directory active={active && !peek} projectId={projectId} path="" revision={revision} collapse={collapse} changes={changes} open={setPeek} />}
    </div>
  </div></>;
}

const FileRow = memo(function FileRow({ path, name, detail, git, open }: { path: string; name: string; detail?: string; git?: GitEntry; open: () => void }) {
  const { Icon, tone } = fileKind(name);
  const status = gitLetter(git);
  return <div className="workspace-row wf-row" data-changed={status ? true : undefined}>
    <button type="button" title={path} onClick={open} onPointerDown={(e) => beginWorkbenchDrag(e, path, name, mentionInChat)}>
      <Icon size={14} aria-hidden className="wf-ic" data-tone={tone} />
      <span className="workspace-name">{name}</span>
      {detail && <span className="wf-detail">{detail}</span>}
      {status && <span className="wf-git" data-tone={status.tone} title={status.label} aria-label={status.label}>{status.letter}</span>}
    </button>
    <span className="wf-actions">
      <button type="button" className="btn-icon" aria-label={tr('Mencionar {name} en el chat', { name })} data-tip={tr('Insertar @ruta en el chat')}
        onClick={() => mentionInChat(path)}><AtSign size={13} aria-hidden /></button>
      <button type="button" className="btn-icon" aria-label={tr('Copiar ruta de {name}', { name })} data-tip={tr('Copiar ruta relativa')}
        onClick={() => copyPath(path)}><Copy size={13} aria-hidden /></button>
    </span>
  </div>;
});

function Directory({ active, projectId, path, revision, collapse, changes, open }: {
  active: boolean; projectId: string; path: string; revision: number; collapse: number; changes: Changes; open: (path: string) => void;
}) {
  const read = useMemo(() => () => api.workspaceList(projectId, path), [projectId, path]);
  const result = useWorkspaceQuery(read, revision, active);
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set());
  const [seenCollapse, setSeenCollapse] = useState(collapse);
  if (seenCollapse !== collapse) { setSeenCollapse(collapse); setOpened(new Set()); }
  if (!result.data) return <p className="workspace-note" role="status">{result.error ?? tr('Cargando carpeta…')}</p>;
  const refreshing = active && result.pending;
  return <>
    {refreshing && path === '' && <p className="workspace-note" role="status">{tr('Actualizando carpeta…')}</p>}
    {result.data.limited && <p className="workspace-note" role="status">{tr('Lista limitada a las primeras entradas.')}</p>}
    {!result.data.entries.length && <p className="workspace-note">{tr('Carpeta vacía.')}</p>}
    <ul className="workspace-tree" aria-busy={refreshing || undefined} data-stale={refreshing || undefined}>
      {result.data.entries.map((entry) => {
        if (!entry.directory) return <li key={entry.path}><FileRow path={entry.path} name={entry.name} git={changes.files.get(entry.path)} open={() => open(entry.path)} /></li>;
        const expanded = opened.has(entry.path);
        return <li key={entry.path}>
          <div className="workspace-row wf-row" data-changed={changes.folders.has(entry.path) || undefined}>
            <button type="button" title={entry.path} aria-expanded={expanded}
              onPointerDown={(e) => beginWorkbenchDrag(e, entry.path + '/', entry.name, mentionInChat)} onClick={() => {
              setVisited((old) => old.has(entry.path) ? old : new Set(old).add(entry.path));
              setOpened((old) => {
                const next = new Set(old);
                if (next.has(entry.path)) next.delete(entry.path); else next.add(entry.path);
                return next;
              });
            }}>
              <ChevronRight size={13} className="workspace-chevron" aria-hidden />
              {expanded ? <FolderOpen size={14} aria-hidden className="wf-ic" data-tone="folder" /> : <Folder size={14} aria-hidden className="wf-ic" data-tone="folder" />}
              <span className="workspace-name">{entry.name}</span>
              {changes.folders.has(entry.path) && <span className="workspace-dot" title={tr('Contiene cambios')} aria-label={tr('Contiene cambios')} />}
            </button>
            <span className="wf-actions">
              <button type="button" className="btn-icon" aria-label={tr('Mencionar {name} en el chat', { name: entry.name })} data-tip={tr('Insertar @ruta en el chat')}
                onClick={() => mentionInChat(entry.path + '/')}><AtSign size={13} aria-hidden /></button>
              <button type="button" className="btn-icon" aria-label={tr('Copiar ruta de {name}', { name: entry.name })} data-tip={tr('Copiar ruta relativa')}
                onClick={() => copyPath(entry.path)}><Copy size={13} aria-hidden /></button>
            </span>
          </div>
          {visited.has(entry.path) && <div hidden={!expanded} className="workspace-children">
            <Directory active={active && expanded} projectId={projectId} path={entry.path} revision={revision} collapse={collapse} changes={changes} open={open} />
          </div>}
        </li>;
      })}
    </ul>
  </>;
}

/** Visor de archivo dentro de Archivos: números de línea, resaltado, copiar y volver al árbol. */
function FilePeek({ projectId, path, git, back }: { projectId: string; path: string; git?: GitEntry; back: () => void }) {
  const [state, setState] = useState<WorkspaceDocument | { error: string } | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    api.workspaceRead(projectId, path).then(
      (doc) => { if (alive) setState(doc ?? { error: tr('Archivo no disponible.') }); },
      (error) => { if (alive) setState({ error: errorText(error) }); },
    );
    return () => { alive = false; };
  }, [projectId, path, revision]);
  const file = state && !('error' in state) ? state : undefined;
  const { Icon, tone } = fileKind(basename(path));
  const status = gitLetter(git);
  const lines = file && !file.binary ? file.content.split('\n').length : 0;
  return <div className="workspace-view wf wf-peek" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } }}>
    <div className="wf-toolbar">
      <button type="button" className="btn-icon" aria-label={tr('Volver al árbol')} data-tip={tr('Volver al árbol (Esc)')} onClick={back} autoFocus>
        <ArrowLeft size={14} aria-hidden />
      </button>
      <Icon size={14} aria-hidden className="wf-ic" data-tone={tone} />
      <span className="wf-peek-title" data-tip={path}>
        <strong>{basename(path)}</strong>
        {path.includes('/') && <small>{path.slice(0, path.lastIndexOf('/'))}</small>}
      </span>
      {status && <span className="wf-git" data-tone={status.tone} title={status.label}>{status.letter}</span>}
      {lines > 0 && <span className="wf-meta">{tr('{n} líneas', { n: lines })}</span>}
      <button type="button" className="btn-icon" aria-label={tr('Mencionar {name} en el chat', { name: basename(path) })} data-tip={tr('Insertar @ruta en el chat')}
        onClick={() => mentionInChat(path)}><AtSign size={13} aria-hidden /></button>
      {file && !file.binary && <CopyButton text={file.content} label={tr('Copiar contenido')} />}
      <button type="button" className="btn-icon" aria-label={tr('Abrir en una pestaña')} data-tip={tr('Abrir en una pestaña')} onClick={() => openFileTab(path)}>
        <PanelRightOpen size={13} aria-hidden />
      </button>
      <RefreshButton label={tr('Recargar archivo')} onClick={() => setRevision((n) => n + 1)} />
    </div>
    <div className="min-h-0 flex-1 overflow-auto">
      {!state && <p className="workspace-note" role="status">{tr('Cargando…')}</p>}
      {state && 'error' in state && <p className="workspace-note" role="status">{state.error}</p>}
      {file?.truncated && <p className="workspace-note" role="status">{tr('Vista limitada al primer MB del archivo.')}</p>}
      {file && (file.image ? <div className="wf-image"><img src={file.image} alt={basename(path)} /></div>
        : file.binary ? <p className="workspace-note">{tr('Archivo binario')} ({file.size} bytes).</p>
          : <CodeLines text={file.content} lang={langFromPath(path)} />)}
    </div>
  </div>;
}
