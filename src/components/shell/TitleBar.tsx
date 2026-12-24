import { ArrowRightLeft, ChevronDown, ChevronRight, Folder, FolderPlus, GitBranch, MessageSquare, PanelRight, Check, Settings2 } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isListed, useStore } from '../../state/store';
import { Popover, MenuItem, MenuSeparator, MenuLabel } from '../ui/Popover';
import { WindowControls } from './WindowControls';
import { basename, displayTitle } from '../../lib/format';
import { PROVIDERS } from '../../lib/providers';
import { executeHandoff, handoffTargets } from '../../lib/handoff';
import { Mascot } from '../mascot/Mascot';
import duovraMark from '../../assets/duovra-mark.svg';
import { tr } from '../../i18n';
import { isMac } from '../../lib/platform';
import { deskView } from '../workbench/model';
import { useUnseenChanges } from '../workbench/useDesk';

/** Conversaciones recientes del proyecto que ofrece el desplegable de la cápsula. */
const RECENT = 8;

/**
 * Barra superior · Propuesta B (1.0.9): marca a la izquierda, una única cápsula central con
 * proyecto y conversación, y Workbench más los controles nativos a la derecha.
 */
export function TitleBar() {
  const projects = useStore((s) => s.projects);
  const qaMode = useStore((s) => s.qaMode);
  const appVersion = useStore((s) => s.appVersion);
  const demo = import.meta.env.VITE_DUOVRA_QA === '1';
  const beta = /^(\d+\.\d+\.\d+)-beta\.(\d+)$/.exec(appVersion);
  const edition = demo ? tr('Demostración') : qaMode ? 'RC1 · QA' : beta ? `${beta[1]} Beta ${beta[2]}` : null;
  const activeProjectId = useStore((s) => s.activeProjectId);
  const activeConversationId = useStore((s) => s.activeConversationId);
  const activeWorktreeId = useStore((s) => s.activeWorktreeId);
  const allWorktrees = useStore((s) => s.worktrees);
  const selectSpace = useStore((s) => s.selectSpace);
  const selectProject = useStore((s) => s.selectProject);
  const selectConversation = useStore((s) => s.selectConversation);
  const addProject = useStore((s) => s.addProject);
  const panel = useStore((s) => s.panel);
  const togglePanel = useStore((s) => s.togglePanel);
  const unseen = useUnseenChanges(panel.open && deskView(panel.active, panel.tabs) === 'changes');
  const [open, setOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const capsule = useRef<HTMLButtonElement>(null);
  const handoffBtn = useRef<HTMLButtonElement>(null);
  const project = projects.find((p) => p.id === activeProjectId);
  const view = useStore((s) => s.view);
  const activeConv = useStore((s) => s.conversations.find((c) => c.id === s.activeConversationId));
  const activeAgent = useStore((s) => (s.activeConversationId ? s.prefs[s.activeConversationId]?.agent : undefined)) ?? activeConv?.lastAgent ?? 'codex';
  const activeBusy = useStore((s) => (s.activeConversationId ? !!s.runs[s.activeConversationId] : false));
  const canHandoff = view === 'chat' && !!activeConv && activeConv.started !== false;
  const rawThread = useStore((s) => s.conversations.find((c) => c.id === s.activeConversationId)?.title);
  const thread = rawThread && displayTitle(rawThread);
  const location = view === 'projects' ? tr('Proyectos') : view === 'news' ? tr('Novedades') : view === 'stats' ? tr('Estadísticas') : view === 'bots' ? tr('Bots') : thread;
  const conversations = useStore((s) => s.conversations);
  // Espacios del proyecto activo: directorio principal y sus worktrees (sin los retirados).
  const spaces = useMemo(() => allWorktrees.filter((w) => w.projectId === activeProjectId && !w.retired), [allWorktrees, activeProjectId]);
  const worktree = allWorktrees.find((w) => w.id === activeWorktreeId);
  const recent = useMemo(
    () => (open ? conversations.filter((c) => c.projectId === activeProjectId && (c.worktreeId ?? null) === activeWorktreeId && isListed(c))
      .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT) : []),
    [open, conversations, activeProjectId, activeWorktreeId],
  );
  const header = useRef<HTMLElement>(null);
  const leading = useRef<HTMLDivElement>(null);
  const trailing = useRef<HTMLDivElement>(null);
  useCenteredCapsule(header, leading, trailing, capsule, view, !!project);
  const projectName = project ? project.name : tr('Sin proyecto');
  // En el directorio principal no se repite nada: la cápsula solo nombra el worktree cuando hay uno activo.
  const spaceName = worktree && view === 'chat' ? worktree.label : null;
  const spaceContext = spaceName ? worktree?.branch ?? spaceName : null;
  const fullLabel = [projectName, spaceName, spaceContext !== spaceName ? spaceContext : null, location].filter(Boolean).join(' › ');

  return (
    <header
      data-tauri-drag-region
      ref={header}
      className="titlebar relative z-30 flex shrink-0 items-center gap-2 pl-[24px]"
      style={{ height: 'var(--titlebar-h)' }}
    >
      <div ref={leading} className="titlebar-leading" data-tauri-drag-region>
        <span className="brand" data-tauri-drag-region>
          <img src={duovraMark} alt="" width={16} height={16} draggable={false} />
          <span className="brand-name">Duovra{edition && ' ' + edition}</span>
        </span>
      </div>

      {/* Cápsula central: proyecto › worktree › conversación. Cada tramo es un `.capsule-seg`. */}
      <div className="titlebar-center" >
        <button
          ref={capsule}
          className="title-capsule"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={tr('Proyecto y conversación: {location}', { location: fullLabel })}
          data-space={spaceName ? '' : undefined}
        >
          <Folder size={14} strokeWidth={1.7} className="capsule-folder" aria-hidden />
          <span className="capsule-seg capsule-project">{projectName}</span>
          {spaceName && (
            <>
              <ChevronRight size={13} strokeWidth={1.8} className="capsule-sep" aria-hidden />
              <GitBranch size={12} strokeWidth={1.9} className="capsule-branch" aria-hidden />
              <span className="capsule-seg capsule-space">{spaceContext}</span>
            </>
          )}
          {location && (
            <>
              <ChevronRight size={13} strokeWidth={1.8} className="capsule-sep" aria-hidden />
              <span className="capsule-seg capsule-thread">{location}</span>
            </>
          )}
          <ChevronDown size={13} strokeWidth={1.8} className="capsule-chevron" aria-hidden />
        </button>
        <Popover open={open} onClose={() => setOpen(false)} anchor={capsule.current} width={300} ariaLabel={tr('Proyectos y conversaciones')}>
          {spaces.length > 0 && (
            <>
              <MenuLabel>{tr('Espacios de {project}', { project: projectName })}</MenuLabel>
              <MenuItem
                selected={!activeWorktreeId}
                icon={!activeWorktreeId ? <Check size={14} /> : <Folder size={14} />}
                label={tr('Directorio principal')}
                onSelect={() => { setOpen(false); if (activeProjectId) void selectSpace(activeProjectId, null); }}
              />
              {spaces.map((w) => (
                <MenuItem
                  key={w.id}
                  selected={w.id === activeWorktreeId}
                  disabled={!w.exists}
                  icon={w.id === activeWorktreeId ? <Check size={14} /> : <GitBranch size={14} />}
                  label={w.label}
                  hint={w.exists ? w.branch ?? undefined : tr('no disponible')}
                  onSelect={() => { setOpen(false); void selectSpace(w.projectId, w.id); }}
                />
              ))}
              <MenuSeparator />
            </>
          )}
          {recent.length > 0 && <MenuLabel>{spaceName ? tr('Conversaciones de {project}', { project: spaceName }) : tr('Conversaciones de {project}', { project: projectName })}</MenuLabel>}
          {recent.map((c) => (
            <MenuItem
              key={c.id}
              selected={c.id === activeConversationId}
              icon={c.id === activeConversationId ? <Check size={14} /> : <MessageSquare size={14} />}
              label={displayTitle(c.title)}
              onSelect={() => {
                setOpen(false);
                void selectConversation(c.id);
              }}
            />
          ))}
          {recent.length > 0 && <MenuSeparator />}
          {projects.length > 0 && <MenuLabel>{tr('Cambiar de proyecto')}</MenuLabel>}
          {projects.map((p) => (
            <MenuItem
              key={p.id}
              selected={p.id === activeProjectId}
              icon={p.id === activeProjectId ? <Check size={14} /> : <Folder size={14} />}
              label={p.name}
              hint={basename(p.path) !== p.name ? basename(p.path) : undefined}
              onSelect={() => {
                setOpen(false);
                void selectProject(p.id);
              }}
            />
          ))}
          {projects.length > 0 && <MenuSeparator />}
          <MenuItem
            icon={<FolderPlus size={14} />}
            label={tr('Añadir carpeta como proyecto')}
            onSelect={() => {
              setOpen(false);
              void addProject();
            }}
          />
          <MenuItem
            icon={<Settings2 size={14} />}
            label={tr('Gestionar proyectos')}
            onSelect={() => {
              setOpen(false);
              useStore.getState().setView('projects');
            }}
          />
        </Popover>
      </div>

      <div data-tauri-drag-region className="h-full flex-1" />
      <div ref={trailing} className="titlebar-trailing">
        {canHandoff && (
          <>
            <button
              ref={handoffBtn}
              type="button"
              className="titlebar-handoff"
              disabled={activeBusy}
              aria-haspopup="menu"
              aria-expanded={handoffOpen}
              aria-label={tr('Relevo a otro agente en este worktree')}
              onClick={() => setHandoffOpen((v) => !v)}
            >
              <ArrowRightLeft size={13} strokeWidth={1.8} aria-hidden />
              <span>{tr('Relevo')}</span>
            </button>
            <Popover
              open={handoffOpen}
              onClose={() => setHandoffOpen(false)}
              anchor={handoffBtn.current}
              placement="bottom-end"
              width={230}
              ariaLabel={tr('Relevo a otro agente')}
            >
              <MenuLabel>{tr('Transferir en este worktree')}</MenuLabel>
              {handoffTargets(activeAgent).map((target) => (
                <MenuItem
                  key={target}
                  icon={<Mascot agent={target} state="idle" size={18} animated={false} />}
                  label={PROVIDERS[target].name}
                  onSelect={() => {
                    setHandoffOpen(false);
                    if (activeConversationId) void executeHandoff(activeConversationId, target);
                  }}
                />
              ))}
            </Popover>
          </>
        )}
        {view === 'chat' && (
          <button
            id="workbench-toggle"
            className="btn-icon titlebar-workbench"
            aria-controls={panel.open ? 'workbench' : undefined}
            aria-label={panel.open ? tr('Ocultar Workbench') : unseen ? tr('Mostrar Workbench, archivos cambiados: {n}', { n: unseen }) : tr('Mostrar Workbench')}
            aria-expanded={panel.open}
            onClick={togglePanel}
          >
            <PanelRight size={16} strokeWidth={1.6} aria-hidden />
            {unseen > 0 && !panel.open && <span className="workbench-badge" aria-hidden>{unseen > 99 ? '99+' : unseen}</span>}
          </button>
        )}
        {/* macOS dibuja sus propios semáforos (titleBarStyle «Overlay») a la izquierda. */}
        {!isMac() && <WindowControls />}
      </div>
    </header>
  );
}

/**
 * La cápsula se centra sobre el área útil de la conversación (entre la barra lateral y Workbench en
 * línea), no sobre la ventana. Si el hueco libre a ambos lados de ese centro no alcanza, se coloca en
 * el centro del espacio que dejan la marca y los controles de la derecha. Siempre se recorta con
 * elipsis, nunca se solapa ni desplaza a los demás elementos.
 */
const GAP = 12;
const MIN_CENTERED = 220;
function useCenteredCapsule(
  header: React.RefObject<HTMLElement | null>, left: React.RefObject<HTMLElement | null>, right: React.RefObject<HTMLElement | null>,
  capsule: React.RefObject<HTMLElement | null>, view: string, hasProject: boolean,
) {
  useLayoutEffect(() => {
    const bar = header.current;
    const target = capsule.current?.parentElement;
    if (!bar || !target) return;
    const main = document.getElementById('workspace-main');
    const measure = () => {
      const box = bar.getBoundingClientRect();
      const start = (left.current?.getBoundingClientRect().right ?? box.left) - box.left + GAP;
      const end = (right.current?.getBoundingClientRect().left ?? box.right) - box.left - GAP;
      const bounds = main?.getBoundingClientRect() ?? box;
      const center = bounds.left + bounds.width / 2 - box.left;
      const available = Math.max(0, end - start);
      const halfMin = Math.min(available, MIN_CENTERED) / 2;
      const clamped = Math.max(start + halfMin, Math.min(end - halfMin, center));
      target.dataset.placed = '';
      target.style.left = `${clamped}px`;
      const room = `${Math.max(0, 2 * Math.min(clamped - start, end - clamped))}px`;
      target.style.maxWidth = room;
      target.style.setProperty('--capsule-room', room);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [bar, left.current, right.current, main]) if (element) observer.observe(element);
    return () => observer.disconnect();
  }, [header, left, right, capsule, view, hasProject]);
}
