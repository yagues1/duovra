import { X } from 'lucide-react';
import { Activity as Keep, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { FileChange, TimelineItem } from '../../lib/types';
import { activeRoot, activeSpace, useStore } from '../../state/store';
import { useLivePreview } from '../../state/livePreview';
import { PanelResizeHandle, PanelWidthToggle } from '../panel/PanelResize';
import { ExpandedVisualState } from '../visual/ExpandedVisual';
import { ChangesView } from './ChangesView';
import { commandOutputs, deskView, latestChangeCount, outputFailed, type DeskView } from './model';
import { OutputsView } from './OutputsView';
import { PreviewView } from './PreviewView';
import { useChangeTurns, useCommandTurns } from './useDesk';
import { tr } from '../../i18n';

const VIEWS: readonly DeskView[] = ['changes', 'preview', 'outputs'];
const HOME: Record<DeskView, string> = { changes: 'git', preview: 'files', outputs: 'outputs' };

/**
 * Workbench como mesa de revisión (1.0.38): tres vistas (Cambios, Vista previa y Salidas) y nada más.
 * Todo vive en `components/workbench` y `styles/review-desk.css`; fuera solo quedan los puntos de entrada
 * (`openPanel`, `openTab`) y el hueco del panel, así que se puede retirar sin tocar el chat.
 */
export function Workbench({ mode }: { mode: 'inline' | 'overlay' }) {
  const panel = useStore((s) => s.panel);
  const close = useStore((s) => s.closePanel);
  const select = useStore((s) => s.setActiveTab);
  // Espacio activo (worktree o directorio principal): Workbench nunca mezcla espacios.
  const projectId = useStore(activeSpace);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const forgetDraft = usePanelDialog(dialog, closeButton, mode, expanded);

  const view = deskView(panel.active, panel.tabs);
  // Al volver a una vista se recupera lo que se estaba mirando en ella, si sigue abierto.
  const last = useRef<Partial<Record<DeskView, string>>>({});
  useLayoutEffect(() => { if (panel.active) last.current[view] = panel.active; }, [panel.active, view]);
  const show = (next: DeskView) => {
    if (next === view) return;
    const previous = last.current[next];
    const fixed = previous === 'preview' || previous === HOME[next];
    const tab = panel.tabs.findLast((item) => deskView(item.id, panel.tabs) === next);
    select(previous && (fixed || panel.tabs.some((item) => item.id === previous)) ? previous : next === 'preview' && tab ? tab.id : HOME[next]);
  };

  const tab = panel.tabs.find((item) => item.id === panel.active);
  const change = tab?.kind === 'diff' ? tab.payload.change as FileChange : undefined;
  const terminal = tab?.kind === 'terminal' ? tab.payload : undefined;
  const output = useMemo(() => terminal && { itemId: (terminal.item as TimelineItem).id, messageId: terminal.messageId as string | undefined }, [terminal]);

  // Las vistas visitadas se conservan ocultas: mantienen selección y scroll, pero detienen sus sondeos.
  const [visited, setVisited] = useState<readonly DeskView[]>([view]);
  if (!visited.includes(view)) setVisited([...visited, view]);
  const body = (item: DeskView) => {
    const visible = panel.open && item === view;
    switch (item) {
      case 'changes': return <ChangesView projectId={projectId!} focus={change} visible={visible} />;
      case 'preview': return <PreviewView projectId={projectId!} visible={visible} />;
      case 'outputs': return <OutputsView focus={output} />;
    }
  };

  return <dialog ref={dialog} id="workbench" data-mode={mode} data-closing={!panel.open || undefined} inert={!panel.open || undefined}
    data-view={panel.active === 'preview' ? 'preview' : undefined} className="right-panel desk relative z-20 flex shrink-0 flex-col overflow-hidden"
    aria-labelledby={id + '-title'}
    onPointerDownCapture={forgetDraft}
    onKeyDownCapture={(event) => { if (event.key !== 'Escape') forgetDraft(); }}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === event.currentTarget && event.currentTarget.matches(':modal')) close(); }}>
    <ExpandedVisualState value={setExpanded}>
      <PanelResizeHandle panel={dialog} preview={panel.active === 'preview'} />
      <div className="desk-head">
        <h2 id={id + '-title'} className="sr-only">Workbench</h2>
        <DeskTabs id={id} view={view} show={show} />
        <PanelWidthToggle />
        <button ref={closeButton} type="button" className="btn-icon" aria-label={tr('Cerrar Workbench')} onClick={close}><X size={16} aria-hidden /></button>
      </div>
      {VIEWS.filter((item) => item === view || visited.includes(item)).map((item) => <Keep key={item + projectId} mode={item === view ? 'visible' : 'hidden'}>
        <div className="desk-view" id={`${id}-${item}`} role="tabpanel" aria-labelledby={`${id}-tab-${item}`}>
          {projectId ? body(item) : <div className="desk-empty"><p>{tr('Selecciona un proyecto.')}</p></div>}
        </div>
      </Keep>)}
    </ExpandedVisualState>
  </dialog>;
}

function DeskTabs({ id, view, show }: { id: string; view: DeskView; show: (view: DeskView) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const root = useStore(activeRoot);
  const changeTurns = useChangeTurns();
  const commandTurns = useCommandTurns();
  const changed = useMemo(() => latestChangeCount(changeTurns, root)?.count ?? 0, [changeTurns, root]);
  // Solo los fallos del último turno: los antiguos ya se vieron y siguen en el filtro «Con error».
  const failed = useMemo(() => commandOutputs(commandTurns.slice(0, 1)).filter(outputFailed).length, [commandTurns]);
  const tabs = [
    { view: 'changes' as const, label: tr('Cambios'), count: changed, name: tr('Cambios, archivos en el turno: {n}', { n: changed }) },
    { view: 'preview' as const, label: tr('Vista previa'), count: 0, name: '' },
    { view: 'outputs' as const, label: tr('Salidas'), count: failed, name: tr('Salidas, con error en el último turno: {n}', { n: failed }), error: true },
  ];
  const move = (event: KeyboardEvent) => {
    const index = VIEWS.indexOf(view);
    const next = event.key === 'ArrowRight' ? (index + 1) % VIEWS.length : event.key === 'ArrowLeft' ? (index + VIEWS.length - 1) % VIEWS.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? VIEWS.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    show(VIEWS[next]);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return <div ref={list} className="desk-tabs" role="tablist" aria-label={tr('Vistas de Workbench')} onKeyDown={move}>
    {tabs.map((tab) => <button key={tab.view} id={`${id}-tab-${tab.view}`} type="button" role="tab" aria-selected={tab.view === view}
      aria-controls={tab.view === view ? `${id}-${tab.view}` : undefined} tabIndex={tab.view === view ? 0 : -1}
      aria-label={tab.count ? tab.name : undefined} onClick={() => show(tab.view)}>
      {tab.label}{tab.count > 0 && <b data-tone={tab.error ? 'error' : undefined} aria-hidden>{tab.count}</b>}
    </button>)}
  </div>;
}

/**
 * El panel es un `<dialog>`: en línea convive con el chat y, sin sitio, se superpone como modal. Aquí se
 * guarda y devuelve el foco (y el cursor del borrador) en cada paso. Devuelve cómo olvidar ese borrador.
 */
function usePanelDialog(dialog: React.RefObject<HTMLDialogElement | null>, closeButton: React.RefObject<HTMLButtonElement | null>, mode: 'inline' | 'overlay', expanded: boolean) {
  const open = useStore((s) => s.panel.open);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const previewActive = useStore((s) => s.panel.active === 'preview');
  const previewExpanded = useLivePreview((s) => s.expanded) && previewActive;
  const interruptedDraft = useRef<{ input: HTMLTextAreaElement; start: number; end: number; direction: 'forward' | 'backward' | 'none'; value: string } | null>(null);
  const [dialogRevision, refreshModality] = useState(0);
  const openingFocus = useRef(false);

  useLayoutEffect(() => {
    const shell = dialog.current;
    if (!open || !shell) return;
    openingFocus.current = true;
    const origin = document.activeElement;
    return () => {
      if (shell.matches(':modal')) shell.close();
      if (document.querySelector('dialog:modal')) return;
      if (origin instanceof HTMLElement && origin !== document.body && origin.isConnected && !shell.contains(origin)) origin.focus({ preventScroll: true });
      else document.getElementById('workbench-toggle')?.focus({ preventScroll: true });
    };
  }, [open, dialog]);

  useLayoutEffect(() => {
    const shell = dialog.current;
    // Promover Workbench a modal aquí pondría su diálogo encima de la vista ampliada.
    if (!open || !shell || expanded || previewExpanded && !shell.matches(':modal')) return;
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
    // El panel tiene su ancho final desde el primer cuadro (solo se animan opacidad y desplazamiento),
    // así que sus controles son visibles y enfocables sin esperar a la transición.
    openingFocus.current = false;
    if (!restoreDraft && !previewExpanded && !document.querySelector('dialog:modal')
      && (document.activeElement === origin || document.activeElement === document.body)) {
      target?.focus({ preventScroll: true });
    }
  }, [expanded, mode, open, previewExpanded, settingsOpen, dialogRevision, dialog, closeButton]);

  return () => { interruptedDraft.current = null; };
}
