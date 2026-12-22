import { QuotaNotice } from './QuotaNotice';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { ArrowDown, AtSign, FolderPlus, MessageSquarePlus, Upload } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from 'react';
import type { Intensity, Message } from '../../lib/types';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { activeRoot, useStore } from '../../state/store';
import { AssistantMessage, UserBubble } from './Messages';
import { ConversationSearch } from './ConversationSearch';
import { EMPTY_MESSAGES, FindSelection } from '../../lib/conversationFind';
import { Composer } from '../composer/Composer';
import { Background } from '../shell/Background';
import { useActivity } from '../../hooks/useActivity';
import { HERO_SIZE, MascotHost } from '../mascot/MascotHost';
import mark from '../../assets/duovra-mark.svg';
import { tr, useTr } from '../../i18n';
import { displayTitle } from '../../lib/format';
import { api } from '../../lib/ipc';
import { mentionText, overChat, planDrop } from '../../lib/chatDrop';
import { rootOf, spaceOf } from '../../lib/worktrees';
import { useWorkbenchDrag } from '../../lib/workbenchDrag';
import { CliDiagnostics } from './CliDiagnostics';
import { LoadError, LoadingState } from '../ui/LoadState';

/** Entrada de los estados vacíos: aparecen y suben unos píxeles, sin escalar el texto. */
const RISE = { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { type: 'spring', bounce: 0, duration: 0.6 } } as const;

function WelcomeMark() {
  return (
    <div className="welcome-mark">
      <img src={mark} alt="" draggable={false} />
    </div>
  );
}

const EMPTY_ATTACHMENTS: string[] = [];

export const ChatView = memo(function ChatView({ intensity }: { intensity: Intensity }) {
  useTr();
  const convId = useStore((s) => s.activeConversationId);
  const conv = useStore((s) => s.conversations.find((c) => c.id === s.activeConversationId));
  const project = useStore((s) => s.projects.find((p) => p.id === s.activeProjectId));
  const root = useStore(activeRoot);
  const messages = useStore((s) => (convId ? s.messages[convId] : undefined));
  const historyError = useStore((s) => (convId ? s.historyErrors[convId] : undefined));
  const liveMessage = useStore((s) => convId ? s.runs[convId]?.messageId : undefined);
  const activity = useActivity(convId ?? "");
  const attachments = conv?.draftAttachments ?? EMPTY_ATTACHMENTS;
  const setAttachments = useCallback((update: (paths: string[]) => string[]) => {
    if (convId) useStore.getState().saveDraftAttachments(convId, update);
  }, [convId]);
  const [dragging, setDragging] = useState(false);
  const workbenchDrag = useWorkbenchDrag((st) => st.drag);
  const scroller = useRef<HTMLDivElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const composerAgent = useStore((s) => (convId ? s.prefs[convId]?.agent : undefined));
  const stick = useRef(true);
  const lastScrollTop = useRef(0);
  const programmaticScroll = useRef(false);
  const [showJump, setShowJump] = useState(false);
  const request = useStore((s) => s.chatFind?.conversationId === convId ? s.chatFind : null);
  const focusHeading = useStore((s) => convId != null && s.focusConversationId === convId);
  const searching = !!request;
  const [revealId, setRevealId] = useState<string | null>(null);
  const closeFind = useStore((s) => s.closeChatFind);
  const currentConversation = useRef(convId);
  currentConversation.current = convId;

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!searching || !box) return;
    const focus = document.activeElement;
    const wasStuck = stick.current;
    const top = box.scrollTop;
    stick.current = false;
    return () => {
      if (currentConversation.current !== convId) return;
      requestAnimationFrame(() => {
        if (currentConversation.current !== convId || useStore.getState().chatFind) return;
        box.scrollTop = wasStuck ? box.scrollHeight : top;
        stick.current = wasStuck;
        if (focus instanceof HTMLElement && focus.isConnected) focus.focus({ preventScroll: true });
        else if (box.isConnected) box.focus({ preventScroll: true });
      });
    };
  }, [searching, convId]);

  // Arrastrar archivos y carpetas desde el Explorador (Tauri entrega rutas reales). Solo cuenta lo que se
  // suelta sobre la conversación: imágenes y documentos se adjuntan; el código del proyecto se menciona.
  useEffect(() => {
    let un: (() => void) | undefined;
    let cancelled = false;
    const point = (p: { x: number; y: number }) => overChat(p.x / window.devicePixelRatio, p.y / window.devicePixelRatio);
    void getCurrentWebview()
      .onDragDropEvent((e) => {
        if (e.payload.type === 'enter' || e.payload.type === 'over') setDragging(point(e.payload.position));
        else if (e.payload.type === 'leave') setDragging(false);
        else if (e.payload.type === 'drop') {
          setDragging(false);
          if (point(e.payload.position)) void dropPaths(e.payload.paths);
        }
      })
      .then((f) => { if (cancelled) f(); else un = f; }, () => undefined);
    return () => { cancelled = true; un?.(); };
  }, []);

  const pinToBottom = useCallback((el: HTMLDivElement) => {
    programmaticScroll.current = true;
    el.scrollTop = el.scrollHeight;
    lastScrollTop.current = el.scrollTop;
    programmaticScroll.current = false;
  }, []);

  const onWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    // Suelta el anclaje de inmediato en cuanto el usuario gira la rueda hacia arriba.
    if (e.deltaY < 0 && stick.current) {
      stick.current = false;
      setShowJump(true);
    }
  }, []);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    if (programmaticScroll.current) {
      lastScrollTop.current = el.scrollTop;
      return;
    }
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const movedUp = el.scrollTop < lastScrollTop.current - 1;
    lastScrollTop.current = el.scrollTop;
    if (movedUp) {
      stick.current = false;
      setShowJump(distance > 24);
      return;
    }
    if (useStore.getState().chatFind) {
      stick.current = false;
      setShowJump(distance > 24);
      return;
    }
    if (stick.current) {
      // Si el usuario seguía anclado al final y el contenido creció (p. ej. al montar el resumen de cambios),
      // no se suelta el anclaje por el aumento de `scrollHeight`.
      setShowJump(false);
      return;
    }
    if (distance <= 24) {
      stick.current = true;
      setShowJump(false);
    } else {
      setShowJump(true);
    }
  }, []);
  const focusAfterJump = useCallback(() => {
    (composerInput.current ?? scroller.current)?.focus({ preventScroll: true });
  }, []);

  // Mantiene la vista abajo mientras llega contenido o al montar el resumen final, salvo que el usuario haya subido.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) pinToBottom(el);
  }, [messages, activity.activity, liveMessage, pinToBottom]);

  useLayoutEffect(() => {
    stick.current = !useStore.getState().chatFind;
    setShowJump(false);
    const el = scroller.current;
    if (el) pinToBottom(el);
  }, [convId, pinToBottom]);

  useLayoutEffect(() => {
    if (!focusHeading || !messages || !scroller.current) return;
    const target = document.getElementById('conversation-title') ?? scroller.current;
    stick.current = false;
    target.scrollIntoView({ block: 'start', behavior: 'instant' });
    lastScrollTop.current = scroller.current.scrollTop;
    target.focus({ preventScroll: true });
    // Con Ajustes cerrándose (diálogo modal aún montado) lo de detrás es inerte y el foco no llega:
    // la petición se conserva y la atiende el diálogo al desmontarse (SettingsView).
    if (document.activeElement === target) useStore.setState({ focusConversationId: null });
  }, [focusHeading, messages]);

  // El contenido también crece sin cambios de estado (Markdown, fuentes, bloques que se
  // despliegan o el resumen de archivos al cerrar turno): si el usuario estaba al final, se mantiene ahí.
  useEffect(() => {
    const el = scroller.current;
    const content = el?.firstElementChild;
    if (!el || !content) return;
    const ro = new ResizeObserver(() => {
      if (stick.current) pinToBottom(el);
    });
    ro.observe(content);
    ro.observe(el);
    return () => ro.disconnect();
  }, [convId, !!messages, pinToBottom]);

  const list = messages ?? EMPTY_MESSAGES;
  const empty = list.length === 0;
  const lastMessage = list.at(-1);
  // Antes del `return` de abajo: un proyecto sin conversaciones debe ejecutar los mismos Hooks.
  const quotaNotice = useMemo(() => conv && <QuotaNotice conversation={conv} last={lastMessage} />, [conv, lastMessage]);

  if (!project || !conv) {
    return (
      <div className="chat-stage relative isolate flex min-w-0 flex-1">
        <Background intensity={intensity} />
        <div className="relative z-1 flex min-w-0 flex-1">{project ? <NoConversation /> : <NoProject />}</div>
      </div>
    );
  }

  return (
    <section ref={stageRef} className="chat-stage relative isolate flex min-h-0 min-w-0 flex-1 flex-col" aria-label={tr('Conversación')}>
      <Background view={activity} intensity={intensity} />
      <div ref={scroller} onScroll={onScroll} onWheel={onWheel} tabIndex={0} aria-label={tr('Historial de la conversación')}
        data-searching={searching || undefined} data-stuck={(!showJump && !searching) || undefined} className="chat-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="chat-column">
          {/* El título visible vive en la barra superior; este encabezado conserva la estructura y el destino del foco. */}
          <h1 id="conversation-title" tabIndex={-1} className="sr-only">{displayTitle(conv.title)}</h1>
          {historyError !== undefined
            ? <LoadError title={tr('No se pudo cargar la conversación')} detail={historyError} onRetry={() => useStore.getState().selectConversation(conv.id)} />
            : !messages ? <LoadingState label={tr('Cargando la conversación…')} />
              : empty && <EmptyConversation project={project.name} />}
          <FindSelection.Provider value={searching ? revealId : null}>
            <MessageList messages={list} liveMessage={liveMessage} root={root ?? project.path} />
          </FindSelection.Provider>
        </div>
      </div>

      {request && <ActiveSearch key={convId + ':' + request.request} conversationId={conv.id} scroller={scroller}
        messages={list} initial={request.query} initialMessage={request.messageId} reveal={setRevealId} close={closeFind} />}
      <AnimatePresence>
        {showJump && !searching && (
          <JumpToLatest
            returnFocus={focusAfterJump}
            onJump={() => {
              const el = scroller.current;
              if (!el) return;
              stick.current = !useStore.getState().chatFind;
              setShowJump(false);
              if (liveMessage || intensity === 'reduced') pinToBottom(el);
              else el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
            }}
          />
        )}
      </AnimatePresence>

      <Composer key={conv.id} conv={conv} attachments={attachments} setAttachments={setAttachments} activity={activity} inputRef={composerInput}
        notice={quotaNotice} />
      <MascotHost key={'mascot:' + conv.id} view={activity} agent={composerAgent ?? conv.lastAgent ?? 'codex'} empty={empty} ready={messages !== undefined} stage={stageRef} input={composerInput} />

      <AnimatePresence>
        {(dragging || !!workbenchDrag?.over) && (
          <motion.div className="drop-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
            <motion.div className="drop-card surface-popup" initial={{ y: 10, scale: 0.98 }} animate={{ y: 0, scale: 1 }} exit={{ y: 6, scale: 0.98 }} transition={{ type: 'spring', stiffness: 420, damping: 30 }}>
              {workbenchDrag ? <AtSign size={22} style={{ color: 'var(--accent)' }} aria-hidden /> : <Upload size={22} style={{ color: 'var(--accent)' }} aria-hidden />}
              <div className="mt-2 text-[14px] font-medium" style={{ color: 'var(--text-strong)' }}>
                {workbenchDrag ? tr('Suelta para mencionar {name}', { name: workbenchDrag.name }) : tr('Suelta para añadir al chat')}
              </div>
              <div className="mt-1 text-[12.5px] muted">{workbenchDrag
                ? tr('Se inserta su @ruta en el mensaje: el agente lo abre con sus herramientas.')
                : tr('Las imágenes y los documentos se adjuntan; los archivos y carpetas de código del proyecto se mencionan con su @ruta.')}</div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {workbenchDrag && <div className="workbench-drag-ghost" style={{ left: workbenchDrag.x + 12, top: workbenchDrag.y + 10 }} aria-hidden>
        <AtSign size={11} /> <span className="truncate">{workbenchDrag.path}</span>
      </div>}
    </section>
  );
});

/** Reparte lo soltado sobre la conversación activa entre adjuntos y menciones `@ruta`. */
async function dropPaths(paths: string[]) {
  const store = useStore.getState();
  const conv = store.conversations.find((c) => c.id === store.activeConversationId);
  if (!conv || !paths.length) return;
  const root = rootOf(spaceOf(conv), store.projects, store.worktrees);
  // Las rutas arrastradas ya están autorizadas (DUO-SEC-0003): el backend informa de si son carpetas.
  const meta = await api.inspectAttachments(conv.id, paths).catch(() => []);
  const dirs = new Set(meta.filter((m) => m.isDir).map((m) => m.path));
  const plan = planDrop(paths, root, (path) => dirs.has(path));
  if (plan.attach.length) store.saveDraftAttachments(conv.id, (a) => [...new Set([...a, ...plan.attach])]);
  if (plan.mention.length) store.injectDraft(conv.id, mentionText(plan.mention), true);
}

function ActiveSearch({ conversationId, ...props }: Omit<ComponentProps<typeof ConversationSearch>, 'run'> & { conversationId: string }) {
  const run = useStore((s) => s.runs[conversationId]);
  return <ConversationSearch {...props} run={run} />;
}

function JumpToLatest({ onJump, returnFocus }: { onJump: () => void; returnFocus: () => void }) {
  const present = useIsPresent();
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!present && document.activeElement === button.current) returnFocus();
  }, [present, returnFocus]);

  return (
    <motion.button
      ref={button}
      type="button"
      className="jump-btn surface-popup"
      initial={{ opacity: 0, y: 8, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.9 }}
      onClick={onJump}
      aria-label={tr('Ir al final')}
      aria-hidden={!present || undefined}
      tabIndex={present ? undefined : -1}
      style={present ? undefined : { pointerEvents: 'none' }}
    >
      <ArrowDown size={15} aria-hidden />
    </motion.button>
  );
}

// La lista histórica no cambia con cada token o pulsación del compositor.
const MessageList = memo(function MessageList({ messages, liveMessage, root }: { messages: Message[]; liveMessage?: string; root: string }) {
  return messages.map((m) => m.role === 'user'
    ? <UserBubble key={m.id} m={m} root={root} />
    : <HistoryTurn key={m.id} m={m} live={m.id === liveMessage} />);
});

const ignoreUpdates = () => () => undefined;

const HistoryTurn = memo(function HistoryTurn({ m, live }: { m: Message; live: boolean }) {
  // Solo el turno activo escucha el store. Su componente conserva la identidad al terminar.
  const run = useSyncExternalStore(live ? useStore.subscribe : ignoreUpdates, () => {
    const r = live ? useStore.getState().runs[m.conversationId] : undefined;
    return r?.messageId === m.id ? r : undefined;
  });
  return <AssistantMessage m={m} run={run} />;
});

function EmptyConversation({ project }: { project: string }) {
  return (
    <motion.div {...RISE} className="empty-thread">
      {/* Hueco del anfitrión: la mascota viva flota encima (MascotHost). */}
      <span className="mascot-hero-anchor" data-mascot-anchor style={{ width: HERO_SIZE, height: HERO_SIZE }} />
      <h2 className="empty-thread-title">
        {tr('Trabaja en {project}', { project })}
      </h2>
      <p className="mt-2.5 max-w-[440px] text-[14px] leading-[1.6] muted">
        {tr('Elige quién responde a cada mensaje. Claude Code, Codex y Antigravity comparten el historial de esta conversación.')}
      </p>
      <CliDiagnostics />
    </motion.div>
  );
}

function NoProject() {
  const addProject = useStore((s) => s.addProject);
  return (
    <section className="welcome-project flex min-h-0 flex-1 items-center justify-center overflow-y-auto">
      <motion.div {...RISE} className="empty-thread max-w-[460px]">
        <WelcomeMark />
        <h1 className="m-0 text-[24px] font-semibold tracking-[-0.02em]" style={{ color: 'var(--text-strong)' }}>
          {tr('Empieza por un proyecto')}
        </h1>
        <p className="mt-2 text-[14px] leading-relaxed muted">
          {tr('Un proyecto es una carpeta de tu equipo. Claude Code, Codex y Antigravity trabajarán dentro de ella.')}
        </p>
        <button className="btn btn-primary mt-4" onClick={() => void addProject()}>
          <FolderPlus size={15} aria-hidden /> {tr('Añadir carpeta')}
        </button>
        <CliDiagnostics />
      </motion.div>
    </section>
  );
}

function NoConversation() {
  const newConversation = useStore((s) => s.newConversation);
  const worktree = useStore((s) => s.worktrees.find((w) => w.id === s.activeWorktreeId));
  return (
    <section className="flex flex-1 items-center justify-center overflow-y-auto">
      <motion.div {...RISE} className="empty-thread max-w-[460px]">
        <WelcomeMark />
        <p className="m-0 text-[14px] muted">{worktree
          ? tr('El worktree «{name}» todavía no tiene conversaciones.', { name: worktree.label })
          : tr('Este proyecto todavía no tiene conversaciones.')}</p>
        <button className="btn btn-primary mt-4" onClick={() => void newConversation()}>
          <MessageSquarePlus size={15} /> {tr('Nueva conversación')}
        </button>
        <CliDiagnostics />
      </motion.div>
    </section>
  );
}
