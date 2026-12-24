import { ChevronDown, FolderOpen, RefreshCw, X } from 'lucide-react';
import { Activity as Keep, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { setActiveFile } from '../../lib/activeFile';
import { basename, langFromPath, relativeTo } from '../../lib/format';
import { api, errorText, type WorkspaceDocument } from '../../lib/ipc';
import { visualFile } from '../../lib/visual/types';
import { activeRoot, useStore, type PanelTab } from '../../state/store';
import { useLivePreview } from '../../state/livePreview';
import { CopyButton, Markdown, openFileTab } from '../chat/Markdown';
import { CodeLines } from '../panel/CodeLines';
import { fileKind } from '../panel/fileKinds';
import { Segmented } from '../ui/Controls';
import { MenuItem, MenuLabel, Popover } from '../ui/Popover';
import { VisualCanvas } from '../visual/VisualCanvas';
import { CopyPathButton, DeskEmpty, OpenOutsideButton } from './DeskParts';
import { isPreviewTab, touchedFiles } from './model';
import { useChangeTurns } from './useDesk';
import { tr } from '../../i18n';

const VisualViewer = lazy(() => import('../visual/VisualViewer'));
const WidgetViewer = lazy(() => import('../widgets/WidgetViewer'));
// Live Preview se carga bajo demanda: ni su código ni su WebView existen hasta abrir la vista.
const LivePreview = lazy(() => import('../livepreview/LivePreview'));
const Opening = () => <p className="workspace-note" role="status">{tr('Abriendo visor…')}</p>;
const MARKDOWN = /\.(md|markdown)$/i;

/**
 * Vista previa: el archivo citado en el chat o elegido en Cambios, a buen tamaño, y la web local del
 * proyecto. Lo que se abrió antes queda a un clic en «Recientes», sin fila de pestañas.
 */
export function PreviewView({ projectId, visible }: { projectId: string; visible: boolean }) {
  const active = useStore((s) => s.panel.active);
  const tabs = useStore((s) => s.panel.tabs);
  const select = useStore((s) => s.setActiveTab);
  const web = active === 'preview';
  const opened = useMemo(() => tabs.filter(isPreviewTab), [tabs]);
  const tab = opened.find((item) => item.id === active);
  const [last, setLast] = useState<string>();
  if (tab && tab.id !== last) setLast(tab.id);
  const [webVisited, setWebVisited] = useState(web);
  if (web && !webVisited) setWebVisited(true);
  const errors = useLivePreview((s) => s.live[projectId]?.counts?.errors ?? 0);
  const close = () => {
    if (!tab) return;
    const rest = opened.filter((item) => item.id !== tab.id);
    useStore.getState().closeTab(tab.id);
    // Cerrar no debe saltar a otra vista de la mesa: se vuelve a lo anterior de esta o al estado vacío.
    const { panel } = useStore.getState();
    if (!panel.tabs.some((item) => item.id === panel.active && isPreviewTab(item))) select(rest.at(-1)?.id ?? 'files');
  };
  return <>
    <div className="desk-bar">
      <Segmented id="desk-preview" label={tr('Qué previsualizar')} value={web ? 'web' : 'file'}
        onChange={(value) => select(value === 'web' ? 'preview' : opened.find((item) => item.id === last)?.id ?? opened.at(-1)?.id ?? 'files')}
        options={[
          { value: 'file', label: tr('Archivo') },
          { value: 'web', label: <>{tr('Web local')}{errors > 0 && <> <b data-tone="error">{errors}</b></>}</> },
        ]} />
      {!web && <span className="desk-bar-end">
        <RecentFiles opened={opened} current={tab?.id} projectId={projectId} />
        {tab && <button type="button" className="btn-icon" aria-label={tr('Cerrar {title}', { title: tab.title })} onClick={close}><X size={14} aria-hidden /></button>}
      </span>}
    </div>
    <div className="desk-preview">
      {webVisited && <Keep mode={visible && web ? 'visible' : 'hidden'}>
        <Suspense fallback={<Opening />}><LivePreview space={projectId} /></Suspense>
      </Keep>}
      {!web && (tab ? <PreviewBody key={tab.id} tab={tab} /> : <EmptyPreview openWeb={() => select('preview')} />)}
    </div>
  </>;
}

function PreviewBody({ tab }: { tab: PanelTab }) {
  if (tab.kind === 'visual') return <Suspense fallback={<Opening />}><VisualViewer source={tab.payload.source} title={tab.title} /></Suspense>;
  if (tab.kind === 'widget') return <Suspense fallback={<Opening />}><WidgetViewer view={tab.payload.view} /></Suspense>;
  return <FileView path={String(tab.payload.path)} projectId={String(tab.payload.projectId)}
    line={tab.payload.line as number | undefined} initialPreview={tab.payload.preview === true} />;
}

function EmptyPreview({ openWeb }: { openWeb: () => void }) {
  const root = useStore(activeRoot);
  const turns = useChangeTurns();
  const touched = useMemo(() => touchedFiles(turns, root).filter((file) => file.change.kind !== 'delete'), [turns, root]);
  return <DeskEmpty text={tr('Pulsa un archivo citado en el chat para verlo aquí.')} touched={touched} root={root}
    open={(file) => openFileTab(file.change.path)}>
    <button type="button" className="desk-link" onClick={openWeb}>{tr('Abrir la web local del proyecto')}</button>
  </DeskEmpty>;
}

/** Menú con lo ya abierto y los últimos archivos que tocó el agente. */
function RecentFiles({ opened, current, projectId }: { opened: PanelTab[]; current?: string; projectId: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const root = useStore(activeRoot);
  const turns = useChangeTurns();
  const touched = useMemo(() => {
    const shown = new Set(opened.flatMap((tab) => tab.kind === 'file' ? [relativeTo(String(tab.payload.path), root).replaceAll('\\', '/').toLowerCase()] : []));
    return touchedFiles(turns, root).filter((file) => file.change.kind !== 'delete' && !shown.has(relativeTo(file.change.path, root).replaceAll('\\', '/').toLowerCase()));
  }, [opened, turns, root]);
  if (opened.length + touched.length < 2 && current) return null;
  if (!opened.length && !touched.length) return null;
  const icon = (name: string) => { const { Icon, tone } = fileKind(name); return <Icon size={14} className="desk-ic" data-tone={tone} aria-hidden />; };
  return <>
    <button ref={button} type="button" className="desk-menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
      {tr('Recientes')}<ChevronDown size={12} aria-hidden />
    </button>
    <Popover open={open} onClose={() => setOpen(false)} anchor={button.current} placement="bottom-end" width={280} ariaLabel={tr('Archivos recientes')}>
      {opened.toReversed().map((tab) => <MenuItem key={tab.id} icon={icon(tab.title)} label={tab.title} selected={tab.id === current}
        onSelect={() => { setOpen(false); useStore.getState().setActiveTab(tab.id); }} />)}
      {touched.length > 0 && <MenuLabel>{tr('Últimos archivos tocados')}</MenuLabel>}
      {touched.map((file) => <MenuItem key={projectId + file.change.path} icon={icon(basename(file.change.path))} label={basename(file.change.path)}
        onSelect={() => { setOpen(false); openFileTab(file.change.path); }} />)}
    </Popover>
  </>;
}

/** Lee el archivo y lo vuelve a comprobar cada 2,5 s mientras se ve, sin transferirlo si no cambió. */
function useDocument(projectId: string, path: string) {
  const [state, setState] = useState<WorkspaceDocument | { error: string } | null>(null);
  const reload = useRef<() => void>(() => {});
  const shown = useRef<{ key: string; revision?: string }>({ key: '' });
  useEffect(() => {
    let alive = true;
    let busy = false;
    // Al volver a mostrar la vista (Activity) se conserva el documento y solo se comprueba si cambió.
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
  return { state, reload: () => reload.current() };
}

export function FileView({ path, projectId, line, initialPreview }: { path: string; projectId: string; line?: number; initialPreview?: boolean }) {
  const { state, reload } = useDocument(projectId, path);
  const markdown = MARKDOWN.test(path);
  const [rendered, setRendered] = useState(!line);
  useEffect(() => { setRendered(!line); }, [path, line]);
  const file = state && !('error' in state) ? state : undefined;
  const relative = file?.relative;
  // El archivo que se ve es el valor de `{file}` en los snippets de este espacio (1.0.27).
  useEffect(() => {
    if (!relative) return;
    setActiveFile(projectId, relative);
    return () => setActiveFile(projectId, null);
  }, [projectId, relative]);
  const kind = visualFile(path);
  const actions = file && <>
    <OpenOutsideButton projectId={projectId} path={file.relative} />
    <button type="button" className="btn-icon" aria-label={tr('Mostrar en el Explorador')}
      onClick={() => void revealItemInDir(file.path).catch((error) => useStore.getState().toast(errorText(error), 'error'))}>
      <FolderOpen size={14} aria-hidden />
    </button>
    <CopyPathButton path={file.relative} />
  </>;
  if (file && !file.binary && kind) return <Suspense fallback={<Opening />}>
    <VisualViewer key={String(line) + String(initialPreview)} source={{ kind, text: file.content }} title={basename(path)} path={file.relative}
      // Un SVG se abre ya dibujado; el HTML citado empieza por su código salvo que se pida la vista.
      initialPreview={!line && (initialPreview || kind === 'svg')} truncated={file.truncated} reloadFile={reload} actions={actions}
      codeBody={<div>
        {file.truncated && <p className="workspace-note">{tr('Vista limitada al primer MB del archivo.')}</p>}
        <CodeLines text={file.content} lang={langFromPath(path)} mark={line} />
      </div>} />
  </Suspense>;
  return <section className="desk-document" aria-label={basename(path)}>
    <header className="desk-file">
      <span className="desk-path">{file?.relative ?? path}</span>
      {markdown && file && !file.binary && <button type="button" className="desk-link" aria-pressed={!rendered} onClick={() => setRendered(!rendered)}>{tr('Ver código')}</button>}
      <span className="desk-actions">
        {actions}
        {file && !file.binary && !file.image && <CopyButton text={file.content} label={tr('Copiar contenido')} />}
        <button type="button" className="btn-icon" aria-label={tr('Recargar archivo')} onClick={reload}><RefreshCw size={14} aria-hidden /></button>
      </span>
    </header>
    <div className="desk-document-body" tabIndex={0} aria-label={tr('Contenido del archivo')} role="region">
      {!state && <p className="workspace-note" role="status">{tr('Cargando…')}</p>}
      {state && 'error' in state && <div className="desk-empty" role="status">
        <p>{state.error}</p>
        <button type="button" className="desk-link" onClick={reload}>{tr('Reintentar')}</button>
      </div>}
      {file?.truncated && <p className="workspace-note" role="status">{tr('Vista limitada al primer MB del archivo.')}</p>}
      {file && (file.image ? <VisualCanvas content={{ type: 'image', src: file.image, width: null, height: null }} title={basename(path)} zoom={null} viewport="fit" backdrop="dark" />
        : file.binary ? <p className="workspace-note">{tr('Archivo binario')} ({file.size} bytes).</p>
        : markdown && rendered ? <div className="desk-markdown selectable"><Markdown text={file.content} basePath={file.relative} /></div>
        : <CodeLines text={file.content} lang={langFromPath(path)} mark={line} />)}
    </div>
  </section>;
}
