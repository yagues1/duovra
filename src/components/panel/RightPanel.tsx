import { Activity, AppWindow, FileCode2, FileDiff, FolderOpen, GitBranch, GitCompareArrows, Info, PanelsTopLeft, ScanEye, SquareTerminal, X, PanelTopClose } from 'lucide-react';
import { Activity as Keep, lazy, memo, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { activeRoot, activeSpace, useStore, type PanelTab } from '../../state/store';
import { spaceOf } from '../../lib/worktrees';
import { api, errorText, type GitScope, type GitStatus, type WorkspaceDocument } from '../../lib/ipc';
import { highlight, escapeHtml } from '../../lib/highlight';
import { asText, basename, displayCommand, langFromPath, relativeTo } from '../../lib/format';
import { firstChangedLine, parseUnified, TURN_DIFF_PATH } from '../../lib/diff';
import type { FileChange, TimelineItem } from '../../lib/types';
import { CopyButton, Markdown, openFileTab } from '../chat/Markdown';
import { VisualCanvas } from '../visual/VisualCanvas';
import { changeLines } from '../chat/TimelineItems';
import { changeInfo, collectChanges, rawChangePatch, unifiedInfo } from '../../lib/changes';
import { ChangeStats, DiffNotice, turnDiffTitle } from './ChangeStats';

import { gitBadge, RefreshButton, WorkspaceFiles, WorkspaceGit, useWorkspaceQuery } from './WorkspaceViews';
import { DiffRows, InlineChanges, MAX_LINES } from './DiffParts';
import { ActivityPanel } from './TurnInsights';
import { visualFile } from '../../lib/visual/types';
import { ExpandedVisualState } from '../visual/ExpandedVisual';
import { useLivePreview } from '../../state/livePreview';
import { WorkbenchTabs } from './WorkbenchTabs';
import { fileIdentity } from './FileIdentity';
import { tr } from '../../i18n';

const VisualViewer = lazy(() => import('../visual/VisualViewer'));
const WidgetViewer = lazy(() => import('../widgets/WidgetViewer'));
// Live Preview se carga bajo demanda: ni su código ni su WebView existen hasta abrir la vista.
const LivePreview = lazy(() => import('../livepreview/LivePreview'));
const loadingVisual = <p className="workspace-note" role="status">Abriendo visor…</p>;

const ICON = { file: FileCode2, diff: FileDiff, terminal: SquareTerminal, details: Info, gitDiff: GitBranch, visual: ScanEye, widget: PanelsTopLeft, files: FolderOpen, git: GitCompareArrows, activity: Activity, preview: AppWindow };

/** Vistas de consulta del contexto de la conversación y de los elementos que se abren en ella. */
export function RightPanel({ mode }: { mode: 'inline' | 'overlay' }) {
  const panel = useStore((s) => s.panel);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const interruptedDraft = useRef<{ input: HTMLTextAreaElement; start: number; end: number; direction: 'forward' | 'backward' | 'none'; value: string } | null>(null);
  const close = useStore((s) => s.closePanel);
  const closeTab = useStore((s) => s.closeTab);
  const setActive = useStore((s) => s.setActiveTab);
  const tab = panel.tabs.find((t) => t.id === panel.active);
  const tabPaths = panel.tabs.flatMap((item) => 'path' in item.payload ? [String(item.payload.path)] : []);
  const tabLabel = tab && 'path' in tab.payload ? fileIdentity(String(tab.payload.path), tabPaths).label : tab?.title;
  // Espacio activo (worktree o directorio principal): Workbench nunca mezcla espacios.
  const projectId = useStore(activeSpace);
  const [dialogRevision, refreshModality] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const previewExpanded = useLivePreview((s) => s.expanded) && panel.active === 'preview';
  const id = useId();
  const openingFocus = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const latest = useLatestChanges();
  const git = useGitStatus(projectId, panel.open);
  // 1.0.18: la insignia cuenta solo rutas seguidas con cambios; los archivos sin seguimiento van aparte.
  const changeCount = gitBadge(git.result);

  useLayoutEffect(() => {
    const shell = dialog.current;
    if (!panel.open || !shell) return;
    openingFocus.current = true;
    const origin = document.activeElement;
    return () => {
      if (shell.matches(':modal')) shell.close();
      if (document.querySelector('dialog:modal')) return;
      if (origin instanceof HTMLElement && origin !== document.body && origin.isConnected && !shell.contains(origin)) origin.focus({ preventScroll: true });
      else document.getElementById('workbench-toggle')?.focus({ preventScroll: true });
    };
  }, [panel.open]);

  useLayoutEffect(() => {
    const shell = dialog.current;
    // Promover Workbench a modal aquí pondría su diálogo encima de la vista ampliada.
    if (!panel.open || !shell || expanded || previewExpanded && !shell.matches(':modal')) return;
    // Live Preview ampliado vive en `body`: con Workbench modal (capa superior) quedaría debajo.
    const settings = document.querySelector<HTMLDialogElement>('.settings-dialog:modal');
    if (settingsOpen || settings) {
      if (!shell.open) shell.setAttribute('open', '');
      if (settings) {
        const retry = () => refreshModality((n) => n + 1);
        settings.addEventListener('close', retry, { once: true });
        return () => settings.removeEventListener('close', retry);
      }
      return;
    }
    const modal = mode === 'overlay' && !previewExpanded;
    const wasModal = shell.matches(':modal');
    const active = document.activeElement;
    const inside = active instanceof HTMLElement && shell.contains(active);
    if (modal && active instanceof HTMLTextAreaElement && active.matches('.composer-input')) {
      interruptedDraft.current = { input: active, start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection, value: active.value };
    }
    if (modal) {
      openingFocus.current = false;
      if (wasModal) return;
      shell.close();
      shell.showModal();
      (inside ? active : closeButton.current)?.focus({ preventScroll: true });
      return;
    }
    if (wasModal) shell.close();
    if (!shell.open) shell.setAttribute('open', '');
    const origin = document.activeElement;
    const draft = interruptedDraft.current;
    interruptedDraft.current = null;
    const restoreDraft = draft?.input.isConnected && draft.input.value === draft.value && (inside || origin === document.body);
    const target = inside ? active : openingFocus.current || origin === document.body ? closeButton.current : null;
    if (restoreDraft) {
      draft.input.focus({ preventScroll: true });
      draft.input.setSelectionRange(draft.start, draft.end, draft.direction);
    }
    // 1.0.18: el panel tiene su ancho final desde el primer cuadro (solo se animan opacidad y
    // desplazamiento), así que sus controles son visibles y enfocables sin esperar a la transición.
    openingFocus.current = false;
    if (!restoreDraft && !previewExpanded && !document.querySelector('dialog:modal')
      && (document.activeElement === origin || document.activeElement === document.body)) {
      target?.focus({ preventScroll: true });
    }
  }, [expanded, mode, panel.open, previewExpanded, settingsOpen, dialogRevision]);

  // Vistas conservadas, de la más reciente a la más antigua. Las fijas se conservan siempre tras
  // visitarlas; de las pestañas abiertas, solo las KEEP_OPENED más recientes.
  const current = panel.active ?? ACTIVITY_VIEW;
  const [recent, setRecent] = useState<string[]>([]);
  if (recent[0] !== current) setRecent(keepRecent(current, recent));
  const kept = recent[0] === current ? recent : keepRecent(current, recent);

  const focusActive = () => requestAnimationFrame(() => {
    if (!dialog.current?.inert && dialog.current?.open && !useStore.getState().settingsOpen) {
      tabList.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    }
  });
  // Tres vistas fijas (qué hizo el agente, qué archivos hay, qué ha cambiado) y, separadas, las
  // pestañas abiertas desde la conversación (archivos, diffs, salidas y vistas).
  const tabOptions = [
    { id: null, title: tr('Actividad'), kind: 'activity' as const },
    { id: 'files', title: tr('Archivos'), kind: 'files' as const },
    { id: 'git', title: tr('Cambios'), kind: 'git' as const },
    { id: 'preview', title: 'Live Preview', kind: 'preview' as const },
    ...panel.tabs,
  ];

  const contents = (
    <>
      <div className="panel-head">
        <h2 id={id + '-title'} className="panel-title">Workbench</h2>
        <div className="flex items-center gap-1">
          {tab && <button className="btn-icon" aria-label={tr('Cerrar pestaña {title}', { title: tabLabel ?? tab.title })} data-tip={tr('Cerrar pestaña')} onClick={() => { closeTab(tab.id); focusActive(); }}>
            <PanelTopClose size={14} aria-hidden />
          </button>}
          <button ref={closeButton} className="btn-icon" aria-label={tr('Cerrar Workbench')} data-tip={`${tr('Cerrar Workbench')} (Esc)`} onClick={close}>
            <X size={16} aria-hidden />
          </button>
        </div>
      </div>
      <WorkbenchTabs baseId={id} active={panel.active} icons={ICON} changeCount={changeCount} listRef={tabList}
        select={setActive} close={closeTab} focusActive={focusActive}
        items={tabOptions.map((item) => ({
          id: item.id, title: item.title, kind: item.kind, opened: 'payload' in item,
          path: 'payload' in item && 'path' in item.payload ? String(item.payload.path) : undefined,
          description: 'payload' in item && 'path' in item.payload
            ? item.kind === 'gitDiff' ? `${tr('Diff Git')} · ${gitView(item.payload.scope as GitScope)} · ${item.payload.path}` : String(item.payload.path)
            : item.kind === 'diff' ? tr('Diff del turno del agente') : undefined,
        }))} />
      <div className="min-h-0 flex-1 overflow-hidden" id={id + '-view'} role="tabpanel"
        aria-labelledby={`${id}-tab-${Math.max(0, tabOptions.findIndex((item) => item.id === panel.active))}`} tabIndex={0}>
        {/* 1.0.18: las vistas visitadas se conservan ocultas con `Activity`: mantienen estado, scroll
            y DOM, pero sus efectos (sondeos, observadores, límites de Live Preview) se detienen. Las
            pestañas abiertas conservan solo las más recientes (KEEP_OPENED). */}
        {kept.includes(ACTIVITY_VIEW) && <Keep mode={current === ACTIVITY_VIEW ? 'visible' : 'hidden'}><ActivityPanel /></Keep>}
        {projectId && <WorkspacePane key={projectId} projectId={projectId} active={panel.active} latest={latest} result={git.result} refresh={git.refresh} />}
        {projectId && kept.includes('preview') && <Keep mode={panel.open && current === 'preview' ? 'visible' : 'hidden'}>
          <Suspense fallback={loadingVisual}><LivePreview key={projectId} space={projectId} /></Suspense>
        </Keep>}
        {panel.tabs.filter((item) => kept.includes(item.id)).map((item) =>
          <Keep key={item.id} mode={item.id === current ? 'visible' : 'hidden'}><TabBody tab={item} /></Keep>)}
        {!tab && panel.active !== null && !projectId && <p className="workspace-note">{tr('Selecciona un proyecto.')}</p>}
      </div>
    </>
  );

  return (
    <dialog ref={dialog} id="workbench" data-mode={mode} data-closing={!panel.open || undefined} inert={!panel.open || undefined}
      onPointerDownCapture={() => { interruptedDraft.current = null; }}
      onKeyDownCapture={(event) => { if (event.key !== 'Escape') interruptedDraft.current = null; }} data-view={panel.active === 'preview' ? 'preview' : undefined} className="right-panel relative z-20 flex shrink-0 flex-col overflow-hidden"
      aria-labelledby={id + '-title'}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget && event.currentTarget.matches(':modal')) close(); }}>
      <ExpandedVisualState value={setExpanded}>{contents}</ExpandedVisualState>
    </dialog>
  );
}

const ACTIVITY_VIEW = 'activity';
const FIXED_VIEWS = new Set([ACTIVITY_VIEW, 'files', 'git', 'preview']);
const KEEP_OPENED = 3;

export function keepRecent(current: string, recent: readonly string[]) {
  let opened = FIXED_VIEWS.has(current) ? 0 : 1;
  return [current, ...recent.filter((key) => key !== current && (FIXED_VIEWS.has(key) || ++opened <= KEEP_OPENED))];
}

type GitObservation = { status: GitStatus; started: number; finished: number };
let gitObservation = 0;

async function observeGit(projectId: string, untracked: boolean): Promise<GitObservation> {
  const started = ++gitObservation;
  const status = await api.gitStatus(projectId, untracked);
  return { status, started, finished: ++gitObservation };
}

export function mergeGitObservations(tracked?: GitObservation, untracked?: GitObservation) {
  const base = tracked?.status ?? untracked?.status;
  const entries = new Map(tracked?.status.entries.map((entry) => [entry.path, entry]));
  const conflicts: string[] = [];
  for (const entry of untracked?.status.entries ?? []) {
    if (!entries.has(entry.path) || untracked!.started > tracked!.finished) entries.set(entry.path, entry);
    else if (tracked!.started <= untracked!.finished) {
      entries.delete(entry.path);
      conflicts.push(entry.path);
    }
  }
  return { data: base && { ...base, entries: [...entries.values()] }, conflicts };
}

export function useGitStatus(projectId: string | null | undefined, active: boolean) {
  const [revision, setRevision] = useState(0);
  const [newRevision, setNewRevision] = useState(0);
  const busy = useStore((s) => Object.keys(s.runs).some((id) => s.conversations.some((c) => c.id === id && spaceOf(c) === projectId)));
  const read = useMemo(() => () => observeGit(projectId!, false), [projectId]);
  const tracked = useWorkspaceQuery(read, revision, active && !!projectId);
  const readNew = useMemo(() => () => observeGit(projectId!, true), [projectId]);
  // Un reintento de seguidos conserva la observación previa y la consulta de nuevos que ya esté en vuelo.
  const readNewEnabled = tracked.settled && (tracked.data?.status.repository ?? true);
  const untracked = useWorkspaceQuery(readNew, newRevision, active && !!projectId && readNewEnabled);
  const merged = useMemo(() => mergeGitObservations(tracked.data, untracked.data), [tracked.data, untracked.data]);
  const reconcile = useMemo(() => () => api.gitStatus(projectId!, null, merged.conflicts), [projectId, merged.conflicts]);
  const needsReconciliation = merged.conflicts.length > 0;
  const focused = useWorkspaceQuery(reconcile, 0, active && !!projectId && needsReconciliation && !tracked.pending && !untracked.pending);
  const data = merged.data && focused.data ? { ...merged.data, entries: [...merged.data.entries, ...focused.data.entries] } : merged.data;
  const result = { ...tracked, data, untrackedPending: readNewEnabled && untracked.pending, untrackedError: untracked.error, untrackedLimited: untracked.data?.status.limited ?? false,
    reconciling: needsReconciliation && focused.pending, reconciliationError: needsReconciliation && (focused.error || focused.data?.limited),
    retryTracked: () => setRevision((n) => n + 1), retryUntracked: () => setNewRevision((n) => n + 1) };
  useEffect(() => {
    const refresh = () => { setRevision((n) => n + 1); setNewRevision((n) => n + 1); };
    window.addEventListener('duovra:git-refresh', refresh);
    window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('duovra:git-refresh', refresh); window.removeEventListener('focus', refresh); };
  }, []);
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) { setRevision((n) => n + 1); setNewRevision((n) => n + 1); }
    wasBusy.current = busy;
  }, [busy]);
  return { result, refresh: () => { setRevision((n) => n + 1); setNewRevision((n) => n + 1); } };
}

function WorkspacePane({ projectId, active, latest, result, refresh }: {
  projectId: string; active: string | null; latest: ReturnType<typeof useLatestChanges>;
  result: ReturnType<typeof useGitStatus>['result']; refresh: () => void;
}) {
  const files = active === 'files';
  const git = active === 'git';
  const [visited, setVisited] = useState({ files, git });
  if (files && !visited.files || git && !visited.git) setVisited({ files: visited.files || files, git: visited.git || git });
  return <>
    {visited.files && <Keep mode={files ? 'visible' : 'hidden'}>
      <div className="workspace-pane"><WorkspaceFiles active={files} projectId={projectId} git={result.data} refreshGit={refresh} /></div>
    </Keep>}
    {visited.git && <Keep mode={git ? 'visible' : 'hidden'}>
      <div className="workspace-pane"><WorkspaceGit projectId={projectId} result={result} refresh={refresh} agentChanges={<LatestChanges latest={latest} />} /></div>
    </Keep>}
  </>;
}

const NO_ITEMS: TimelineItem[] = [];

/** Cambios del último turno con modificaciones de la conversación activa (lo que hizo el agente). */
function useLatestChanges() {
  const id = useStore((s) => s.activeConversationId);
  const messages = useStore((s) => id ? s.messages[id] : undefined);
  const history = useMemo(() => messages?.findLast((m) => m.role === 'assistant' && m.items?.some(hasChanges)), [messages]);
  const liveItems = useStore(useShallow((s) => id ? s.runs[id]?.items.filter(hasChanges) ?? NO_ITEMS : NO_ITEMS));
  const agent = useStore((s) => id && liveItems.length ? s.runs[id]?.agent : undefined);
  const live = !!liveItems.length;
  const items = live ? liveItems : history?.items;
  const root = useStore(activeRoot);
  return useMemo(() => {
    if (!items) return undefined;
    let changes = collectChanges(items, root);
    if (!changes.length) {
      const diff = items.findLast((i) => i.kind === 'diff' && i.diff)?.diff;
      if (diff) changes = [{ path: TURN_DIFF_PATH, kind: 'update', diff }];
    }
    return { changes, agent: live ? agent : history?.agent, live };
  }, [items, agent, live, history?.agent, root]);
}

function LatestChanges({ latest }: { latest: ReturnType<typeof useLatestChanges> }) {
  const root = useStore(activeRoot);
  if (!latest?.changes.length) return null;
  return <section className="workspace-agent-changes" aria-label={tr('Cambios del agente')}>
    <h4>{latest.live ? tr('Cambios del turno en curso') : tr('Cambios del último turno')}{latest.changes.some((c) => c.path !== TURN_DIFF_PATH) ? ` · ${latest.changes.filter((c) => c.path !== TURN_DIFF_PATH).length}` : ''}{latest.agent ? ` · ${latest.agent === 'claude' ? 'Claude Code' : 'Codex'}` : ''}</h4>
    <InlineChanges changes={latest.changes} root={root} />
  </section>;
}

function hasChanges(item: TimelineItem) {
  return item.kind === 'diff' && !!item.diff || item.kind === 'file_change' && item.status === 'completed' && !!item.changes?.length;
}

function TabBody({ tab }: { tab: PanelTab }) {
  switch (tab.kind) {
    case 'file':
      return <FileView path={String(tab.payload.path)} projectId={String(tab.payload.projectId)}
        line={tab.payload.line as number | undefined} initialPreview={tab.payload.preview === true} />;
    case 'visual':
      return <Suspense fallback={loadingVisual}><VisualViewer source={tab.payload.source} title={tab.title} /></Suspense>;
    case 'widget':
      return <Suspense fallback={loadingVisual}><WidgetViewer view={tab.payload.view} /></Suspense>;
    case 'gitDiff':
      return <GitDiffView key={String(tab.payload.selectedAt)} projectId={String(tab.payload.projectId)} path={String(tab.payload.path)} scope={tab.payload.scope as GitScope} />;
    case 'diff':
      return <DiffView change={tab.payload.change as FileChange} root={tab.payload.root as string | undefined} />;
    case 'terminal':
      return <TerminalView item={tab.payload.item as TimelineItem}
        conversationId={tab.payload.conversationId as string | undefined}
        messageId={tab.payload.messageId as string | undefined} />;
    default:
      return <DetailsView data={tab.payload} />;
  }
}

function Toolbar({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="workspace-toolbar">
      <div className="workspace-toolbar-title">
        <strong title={title}>{title}</strong>
        {sub && sub !== title && <small title={sub}>{sub}</small>}
      </div>
      {children}
    </div>
  );
}

const CHUNK = 200;

const CodeLines = memo(function CodeLines({ text, lang, mark }: { text: string; lang?: string; mark?: number }) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!mark) return;
    body.current?.querySelector('[data-line="' + mark + '"]')?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [mark]);
  const lines = useMemo(() => text.replace(/\r\n/g, '\n').split('\n'), [text]);
  const html = useMemo(
    () => lines.slice(0, MAX_LINES).map((l) => (lines.length <= 4000 && l.length <= 4000 ? (highlight(l, lang) ?? escapeHtml(l)) : escapeHtml(l))),
    [lines, lang],
  );
  const chunks = useMemo(() => {
    const c: number[] = [];
    for (let i = 0; i < Math.min(lines.length, MAX_LINES); i += CHUNK) c.push(i);
    return c;
  }, [lines]);
  return (
    <div ref={body} className="code-view selectable">
      {lines.length > MAX_LINES && <p className="workspace-note">{tr('Se muestran las primeras {n} líneas.', { n: MAX_LINES })}</p>}
      {chunks.map((start) => (
        <div key={start} className="code-chunk" style={{ containIntrinsicSize: `auto ${Math.min(CHUNK, lines.length - start) * 19}px` }}>
          {html.slice(start, start + CHUNK).map((h, i) => {
            const n = start + i + 1;
            return (
              <div key={n} className="code-line" data-mark={mark && Math.abs(n - mark) <= 0 ? true : undefined} data-line={n}>
                <span className="code-no">{n}</span>
                <span className="code-text" dangerouslySetInnerHTML={{ __html: h || ' ' }} />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
});

function FileView({ path, projectId, line, initialPreview }: { path: string; projectId: string; line?: number; initialPreview?: boolean }) {
  const [state, setState] = useState<WorkspaceDocument | { error: string } | null>(null);
  const [renderMarkdown, setRenderMarkdown] = useState(!line);
  useEffect(() => { setRenderMarkdown(!line); }, [path, line]);
  const reload = useRef<() => void>(() => {});
  const shown = useRef<{ key: string; revision?: string }>({ key: '' });
  useEffect(() => {
    let alive = true;
    let busy = false;
    // Al volver a mostrar la pestaña (Activity) se conserva el documento y solo se comprueba si cambió.
    const key = projectId + '\0' + path;
    const same = shown.current.key === key;
    let revision: string | undefined = same ? shown.current.revision : undefined;
    const read = async (force = false) => {
      if (busy) return;
      busy = true;
      try {
        const document = await api.workspaceRead(projectId, path, force ? undefined : revision);
        if (document && alive) {
          revision = document.revision ?? undefined;
          shown.current = { key, revision };
          setState(document);
        }
      } catch (error) {
        revision = undefined;
        shown.current = { key };
        if (alive) {
          const message = errorText(error);
          setState((previous) => previous && 'error' in previous && previous.error === message ? previous : { error: message });
        }
      } finally {
        busy = false;
      }
    };
    reload.current = () => { void read(true); };
    if (!same) {
      shown.current = { key };
      setState(null);
    }
    void read();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void read();
    }, 2500);
    return () => { alive = false; window.clearInterval(timer); };
  }, [path, projectId]);
  const file = state && !('error' in state) ? state : undefined;
  const kind = visualFile(path);
  const fileActions = file && <>
    <CopyButton text={file.relative} label={tr('Copiar ruta relativa')} />
    <button className="btn-icon" aria-label={tr('Mostrar en el Explorador')} data-tip={tr('Mostrar en el Explorador')}
      onClick={() => void revealItemInDir(file.path).catch((error) => useStore.getState().toast(errorText(error), 'error'))}>
      <FolderOpen size={14} aria-hidden />
    </button>
  </>;
  if (file && !file.binary && kind) return <Suspense fallback={loadingVisual}>
    <VisualViewer key={String(line) + String(initialPreview)} source={{ kind, text: file.content }} title={basename(path)} path={file.relative}
      initialPreview={initialPreview && !line} truncated={file.truncated} reloadFile={() => reload.current()} actions={fileActions}
      codeBody={<div>
        {file.truncated && <p className="workspace-note">{tr('Vista limitada al primer MB del archivo.')}</p>}
        <CodeLines text={file.content} lang={langFromPath(path)} mark={line} />
      </div>} />
  </Suspense>;
  return (
    <div className="flex h-full flex-col">
      <Toolbar title={basename(path)} sub={file?.relative ?? path}>
        <RefreshButton label={tr('Recargar archivo')} onClick={() => reload.current()} />
        {file && <>
          {/\.(md|markdown)$/i.test(path) && !file.binary && <button type="button" className="changes-all" aria-pressed={renderMarkdown}
            onClick={() => setRenderMarkdown((value) => !value)}>{renderMarkdown ? tr('Ver original') : tr('Vista renderizada')}</button>}
          {!file.binary && <CopyButton text={file.content} label={tr('Copiar contenido')} />}
          {fileActions}
        </>}
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-auto">
        {!state && <p className="workspace-note" role="status">{tr('Cargando…')}</p>}
        {state && 'error' in state && (
          <div className="workspace-note" role="status">
            <p>{state.error}</p>
            <p className="mt-1"><code>{path}</code></p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className="btn" onClick={() => reload.current()}>{tr('Reintentar')}</button>
              <CopyButton text={path} label={tr('Copiar ruta')} />
              <button type="button" className="btn" onClick={() => useStore.getState().setActiveTab('files')}>{tr('Archivos')}</button>
            </div>
          </div>
        )}
        {file?.truncated && <p className="workspace-note" role="status">{tr('Vista limitada al primer MB del archivo.')}</p>}
        {file && (file.image ? <VisualCanvas content={{ type: 'image', src: file.image, width: null, height: null }} title={basename(path)} zoom={null} viewport="fit" backdrop="dark" /> : file.binary ? (
          <p className="workspace-note">{tr('Archivo binario')} ({file.size} bytes).</p>
        ) : <>
          {/\.(md|markdown)$/i.test(path) && renderMarkdown
            ? <div className="workspace-markdown selectable"><Markdown text={file.content} basePath={file.relative} /></div>
            : <CodeLines text={file.content} lang={langFromPath(path)} mark={line} />}
        </>)}
      </div>
    </div>
  );
}

const gitView = (scope: GitScope) => ({ staged: tr('Preparado (staged)'), unstaged: tr('Sin preparar (unstaged)'), untracked: tr('Sin seguimiento') })[scope];

function GitDiffView({ projectId, path, scope }: { projectId: string; path: string; scope: GitScope }) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision((n) => n + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  const read = useMemo(() => async () => {
    // Siempre es el Git actual; el diff histórico del agente no interviene aquí.
    const patch = await api.gitDiff(projectId, path, scope);
    return { ...patch, gone: !patch.diff && !patch.limited };
  }, [projectId, path, scope]);
  const result = useWorkspaceQuery(read, revision);
  useEffect(() => {
    if ((result.data?.gone || result.error) && !result.pending) window.dispatchEvent(new Event('duovra:git-refresh'));
  }, [result.data, result.error, result.pending]);
  const patch = !result.pending ? result.data : undefined;
  const lines = useMemo(() => parseUnified(patch?.diff ?? ''), [patch]);
  const info = result.data ? unifiedInfo(result.data.diff) : { state: 'unavailable' as const };
  return <div className="flex h-full flex-col">
    <Toolbar title={basename(path)} sub={`Git · ${gitView(scope)} · ${path}`}>
      {patch && !patch.gone && <>
        <ChangeStats info={patch.limited ? { ...info, state: 'partial' } : info} />
        <CopyButton text={patch.diff} label={tr('Copiar diff Git')} />
      </>}
      <RefreshButton label={tr('Recargar diff Git')} onClick={() => setRevision((n) => n + 1)} />
    </Toolbar>
    <div className="min-h-0 flex-1 overflow-auto" aria-busy={result.pending || undefined}>
      {result.pending && <p className="workspace-note" role="status">{tr('Cargando diff…')}</p>}
      {result.error && <p className="workspace-note" role="status">{result.error}</p>}
      {patch?.limited && <p className="workspace-note">{tr('El diff supera el límite de vista.')}</p>}
      {patch?.gone && <p className="workspace-note" role="status">{tr('El archivo ya no presenta cambios en este ámbito. Se ha actualizado Git; consulta su estado actual en Cambios.')}</p>}
      {patch && !patch.gone && <><DiffNotice info={info} />
        {lines.length > 0 && <DiffRows lines={lines} />}</>}
    </div>
  </div>;
}

function DiffView({ change, root }: { change: FileChange; root?: string }) {
  const lines = useMemo(() => changeLines(change), [change]);
  const info = changeInfo(change);
  const patch = rawChangePatch(change);
  const text = patch ?? lines.map((l) => ('oldNo' in l ? (l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ') : '') + l.text).join('\n');
  // Pestañas guardadas antes de 1.0.3 usan la etiqueta española como ruta del diff completo.
  const isFile = change.path !== TURN_DIFF_PATH && !change.path.startsWith('Diff completo');
  return (
    <div className="flex h-full flex-col">
      <Toolbar title={isFile ? basename(change.path) : turnDiffTitle(info)} sub={isFile ? relativeTo(change.path, root) : undefined}>
        <ChangeStats info={info} />
        {text && <CopyButton text={text} label={patch ? tr('Copiar diff') : tr('Copiar resumen de cambios')} />}
        {isFile && (
          <button
            className="btn h-7 px-3 text-[12px]"
            onClick={() =>
              openFileTab(change.path, firstChangedLine(lines) ?? undefined)
            }
          >
            {tr('Ver archivo')}
          </button>
        )}
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-auto">
        <DiffNotice info={info} />
        {!patch && change.edits?.flatMap((edit) => edit.edits ?? [edit]).map((edit, index) => {
          const raw = rawChangePatch(edit);
          return raw && <div key={index} className="workspace-note">{edit.path} · {index + 1} <CopyButton text={raw} label={tr('Copiar diff')} /></div>;
        })}
        {lines.length > 0 && <DiffRows lines={lines} />}
      </div>
    </div>
  );
}

function TerminalView({ item, conversationId, messageId }: { item: TimelineItem; conversationId?: string; messageId?: string }) {
  const latest = useStore((s) => {
    if (!conversationId || !messageId) return undefined;
    const live = s.runs[conversationId];
    const items = live?.messageId === messageId ? live.items : s.messages[conversationId]?.find((m) => m.id === messageId)?.items;
    return items?.find((entry) => entry.id === item.id);
  });
  const it = latest ?? item;
  const out = it.output ?? '';
  return (
    <div className="flex h-full flex-col">
      <Toolbar title={it.description || tr('Comando')} sub={it.cwd ?? undefined}>
        {it.exitCode != null && (
          <span className="chip" style={{ color: it.exitCode === 0 ? 'var(--success)' : 'var(--danger)' }}>
            exit {it.exitCode}
          </span>
        )}
        <CopyButton text={`${it.command ?? ''}\n${out}`} label={tr('Copiar comando y salida')} />
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
        <pre className="term-cmd selectable">{displayCommand(it.command)}</pre>
        {displayCommand(it.command) !== it.command && <div className="mb-2 font-mono text-[11px] faint selectable">Comando original: {it.command}</div>}
        <pre className="term-out surface-code selectable">{out || (it.status === 'running' ? tr('Esperando salida…') : tr('Sin salida.'))}</pre>
      </div>
    </div>
  );
}

function DetailsView({ data }: { data: Record<string, unknown> }) {
  const text = asText(data);
  return (
    <div className="flex h-full flex-col">
      <Toolbar title={tr('Detalles')}>
        <CopyButton text={text} />
      </Toolbar>
      <pre className="term-out surface-code selectable mx-4 mb-4 min-h-0 flex-1 overflow-auto">{text}</pre>
    </div>
  );
}
