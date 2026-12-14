import { AnimatePresence, LayoutGroup, motion, MotionConfig } from 'motion/react';
import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react';
import { useStore, type View } from './state/store';
import { subscribeNotificationOpen, subscribeRunEvents } from './lib/events';
import { subscribeBotEvents } from './state/bots';
import { useAppearance } from './hooks/useAppearance';
import { computeLayout, useLayout, usePanelSizing } from './hooks/useLayout';
import { usePreferences } from './hooks/usePreferences';
import { TitleBar } from './components/shell/TitleBar';
import { Sidebar } from './components/sidebar/Sidebar';
import { Dock } from './components/shell/Dock';
import { RightPanel } from './components/panel/RightPanel';
import { ChatView } from './components/chat/ChatView';
import { NewsPage } from './components/distribution/Distribution';
import { DialogHost } from './components/ui/Dialog';
import { WorktreeDialogHost } from './components/worktrees/WorktreeDialogHost';
import { MessageMenuHost } from './components/context/MessageMenu';
import { SessionDialogHost } from './components/sessions/SessionDialogHost';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { Intro } from './components/shell/Intro';
import { DistributionProvider } from './components/distribution/Distribution';
import { actions, actionAvailable, PALETTE_ID, runAction, shortcutBindings, usesShortcut } from './lib/actions';
import { SPRING } from './lib/motion';
import { tr, useLocale } from './i18n';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { handleWindowClose, reportCloseError, requestWindowClose } from './state/windowClose';
import { listen } from '@tauri-apps/api/event';
import { initTelemetry, recordTelemetryFeature, recordTelemetryLanguage, telemetryCollecting, useTelemetryNoticeVisible, useTelemetryStatus } from './lib/telemetry';
import { useActivityCenter } from './state/activityCenter';
import { ActivityCenterHost } from './components/activity/ActivityCenter';
import { AttentionBadge } from './hooks/useAttentionBadge';

const viewName = (view: View) => (view === 'chat' ? tr('la conversación') : view === 'news' ? tr('Novedades') : view === 'stats' ? tr('Estadísticas') : view === 'bots' ? tr('Bots') : tr('Proyectos y conversaciones'));
const SettingsDialog = lazy(() => import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsDialog })));
// Vistas y avisos secundarios (1.0.30): fuera del chunk principal, se cargan al abrirlos.
const ProjectsView = lazy(() => import('./components/projects/ProjectsView').then((m) => ({ default: m.ProjectsView })));
const StatsView = lazy(() => import('./components/stats/StatsView').then((m) => ({ default: m.StatsView })));
const BotsView = lazy(() => import('./components/bots/BotsView').then((m) => ({ default: m.BotsView })));
const CommandPalette = lazy(() => import('./components/ui/CommandPalette').then((m) => ({ default: m.CommandPalette })));
const TelemetryNotice = lazy(() => import('./components/settings/TelemetryPrivacy').then((m) => ({ default: m.TelemetryNotice })));


export default function App() {
  const ready = useStore((s) => s.ready);
  const [palette, setPalette] = useState(false);
  const bootError = useStore((s) => s.bootError);
  const view = useStore((s) => s.view);
  const qaMode = useStore((s) => s.qaMode);
  const analytics = useTelemetryStatus();
  const settingsOpen = useStore((s) => s.settingsOpen);
  const workbenchOpen = useStore((s) => s.panel.open);
  const preview = useStore((s) => s.panel.active === 'preview');
  const collapsed = useStore((s) => s.settings['ui.sidebarCollapsed'] === true);
  const activitySizing = usePanelSizing(false);
  const previewSizing = usePanelSizing(true);
  const activityOpen = useActivityCenter((s) => s.open);
  const { effective } = useAppearance();
  // Al cambiar de idioma se vuelve a pintar el árbol (los componentes memorizados se suscriben con useTr).
  const locale = useLocale();
  const layout = useLayout();
  useEffect(() => { if (ready && !bootError) void initTelemetry(qaMode); }, [ready, bootError, qaMode]);
  const collecting = telemetryCollecting(analytics);
  // Estadísticas, Novedades (obsoleto de 1.0.19) y Bots no se registran: el contrato del servidor no los admite.
  useEffect(() => { if (collecting && view !== 'stats' && view !== 'news' && view !== 'bots') recordTelemetryFeature(view); }, [view, collecting]);
  useEffect(() => { recordTelemetryLanguage(locale); }, [locale, collecting]);
  useEffect(() => { if (settingsOpen) recordTelemetryFeature('settings'); }, [settingsOpen]);
  useEffect(() => { if (workbenchOpen) recordTelemetryFeature('workbench'); }, [workbenchOpen]);
  useEffect(() => { if (activityOpen) recordTelemetryFeature('activity'); }, [activityOpen]);
  useEffect(() => {
    let un: (() => void) | undefined;
    let cancelled = false;
    void subscribeRunEvents().then((f) => {
      if (cancelled) f();
      else un = f;
    });
    let unOpen: (() => void) | undefined;
    void subscribeNotificationOpen().then((f) => {
      if (cancelled) f();
      else unOpen = f;
    });
    let unBots: (() => void) | undefined;
    void subscribeBotEvents().then((f) => {
      if (cancelled) f();
      else unBots = f;
    });
    void useStore.getState().init();
    return () => {
      cancelled = true;
      un?.();
      unOpen?.();
      unBots?.();
    };
  }, []);

  useEffect(() => {
    let cancelled=false;
    let unlisten: (()=>void)|undefined;
    let unlistenExit: (()=>void)|undefined;
    void getCurrentWindow().onCloseRequested(handleWindowClose).then(fn=>{
      if(cancelled)fn();else unlisten=fn;
    }).catch(reportCloseError);
    // Cmd+Q (macOS) o una salida pedida por el sistema: el backend la retiene mientras exista la
    // ventana y la interfaz aplica la misma confirmación que el botón de cerrar.
    void listen('duovra://exit-requested', () => void requestWindowClose()).then(fn=>{
      if(cancelled)fn();else unlistenExit=fn;
    }).catch(()=>{});
    return ()=>{cancelled=true;unlisten?.();unlistenExit?.();};
  }, []);

  // Al pasar a una ventana amplia, el cajón de navegación deja de tener sentido.
  useEffect(() => {
    if (!layout.compactNav) useStore.getState().setNavDrawer(false);
  }, [layout.compactNav]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const store = useStore.getState();
      if (!store.ready || document.querySelector('dialog[open]:not(#workbench)')) return;
      if (store.settingsOpen) {
        // En la primera apertura, los atajos y Tab esperan al diálogo que carga.
        if (event.key === 'Escape') void store.closeSettings();
        if (event.key === 'Escape' || event.key === 'Tab') event.preventDefault();
        return;
      }
      const bindings = shortcutBindings(store.settings);
      if (usesShortcut(event, PALETTE_ID, bindings)) {
        event.preventDefault();
        setPalette(true);
        return;
      }
      if (document.querySelector('dialog:modal, .popover[data-state="open"], [role="menu"]')) return;
      const action = actions.find((item) => usesShortcut(event, item.id, bindings));
      if (action && actionAvailable(action, store)) {
        event.preventDefault();
        runAction(action.id);
        return;
      }
      if (event.key !== 'Escape') return;
      if (store.chatFind && event.target instanceof Element && event.target.closest('.chat-stage')) {
        event.preventDefault();
        store.closeChatFind();
      } else if (store.navDrawer) store.setNavDrawer(false);
      else if (store.panel.open) runAction('workbench-close');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activityLayout = computeLayout(layout.vw, collapsed, false, false, activitySizing);
  const previewLayout = computeLayout(layout.vw, collapsed, false, true, previewSizing);
  const vars = {
    '--sidebar-w': layout.sidebarW + 'px',
    '--activity-panel-width': activityLayout.inlinePanelW + 'px',
    '--preview-panel-width': previewLayout.inlinePanelW + 'px',
    '--overlay-panel-width': layout.overlayPanelW + 'px',
  } as CSSProperties;

  return (
    <MotionConfig reducedMotion={effective === 'reduced' ? 'always' : 'user'}>
      <DistributionProvider>
      <PreferenceEffects />
      <div className="relative flex h-full flex-col" style={vars}>
        <a className="skip-link" href="#workspace-main">{tr('Ir al espacio de trabajo')}</a>
        <TitleBar />
        {bootError ? (
          <div className="relative grid flex-1 place-items-center p-8">
            <div className="surface-panel max-w-[520px] rounded-[22px] p-6">
              <h1 className="m-0 text-[17px] font-semibold">{tr('No se pudo iniciar la aplicación')}</h1>
              <p className="selectable mb-0 mt-2 text-[13px] muted">{bootError}</p>
            </div>
          </div>
        ) : (
          ready && (
            <LayoutGroup>
              <div className="app-body relative flex min-h-0 flex-1" data-panel={layout.panelMode}>
                <Dock openPalette={() => setPalette(true)} />
                {/* Estadísticas y Bots ocupan todo el ancho: solo queda el Dock de iconos (1.0.21). */}
                {view !== 'stats' && view !== 'bots' && <Sidebar rail={layout.rail} compactNav={layout.compactNav} reduced={effective === 'reduced'} />}
                <main id="workspace-main" tabIndex={-1} className="relative flex min-h-0 min-w-0 flex-1">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={view}
                      className="flex min-h-0 min-w-0 flex-1"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
                    >
                      <ErrorBoundary area={viewName(view)} resetKey={view}>
                        {view === 'chat' && <ChatView intensity={effective} />}
                        <Suspense fallback={null}>
                          {view === 'projects' && <ProjectsView />}
                          {view === 'news' && <NewsPage />}
                          {view === 'stats' && <StatsView />}
                          {view === 'bots' && <BotsView />}
                        </Suspense>
                      </ErrorBoundary>
                    </motion.div>
                  </AnimatePresence>
                </main>
                {view === 'chat' && (
                  <ErrorBoundary area={tr('el panel de detalles')} compact>
                    <WorkbenchSlot mode={layout.panelMode} open={workbenchOpen} preview={preview} reduced={effective === 'reduced'} />
                  </ErrorBoundary>
                )}
              </div>
            </LayoutGroup>
          )
        )}
        {ready && !bootError && (
          <ErrorBoundary area={tr('Ajustes')} compact>
            <SettingsLayer intensity={effective} />
          </ErrorBoundary>
        )}
        <Toasts />
        <DialogHost />
        <WorktreeDialogHost />
        {ready && <MessageMenuHost />}
        {ready && <SessionDialogHost />}
        {ready && palette && <Suspense fallback={null}><CommandPalette close={() => setPalette(false)} /></Suspense>}
        {ready && <ActivityCenterHost />}
        {ready && <AttentionBadge />}
        <Intro reduced={effective === 'reduced'} />
        {ready && !bootError && <TelemetryNoticeHost />}
      </div>
      </DistributionProvider>
    </MotionConfig>
  );
}

function PreferenceEffects() {
  usePreferences();
  return null;
}

// El hueco cambia de ancho una sola vez (sin interpolar el layout: el chat refluye en un único
// cuadro) y el panel entra y sale solo con opacidad y desplazamiento, que resuelve el compositor.
// Al cerrar, el panel se conserva montado mientras se desvanece sobre el chat ya ampliado.
function WorkbenchSlot({ mode, open, preview, reduced }: { mode: 'inline' | 'overlay'; open: boolean; preview: boolean; reduced: boolean }) {
  const [present, setPresent] = useState(open);
  if (open !== present && (open || reduced || mode === 'overlay')) setPresent(open);
  useEffect(() => {
    if (open || !present) return;
    // Respaldo si no llega `transitionend` (animaciones desactivadas o pestaña oculta).
    const timer = window.setTimeout(() => setPresent(false), 320);
    return () => window.clearTimeout(timer);
  }, [open, present]);
  return (
    <div className="workbench-slot" data-mode={mode} data-open={open || undefined} data-preview={preview || undefined}
      onTransitionEnd={(event) => {
        if (!open && event.target instanceof HTMLElement && event.target.id === 'workbench' && event.propertyName === 'opacity') setPresent(false);
      }}>
      {(open || present && !reduced && mode === 'inline') && <RightPanel mode={mode} />}
    </div>
  );
}

function SettingsLayer({ intensity }: { intensity: ReturnType<typeof useAppearance>['effective'] }) {
  const open = useStore((s) => s.settingsOpen);
  const [visited, setVisited] = useState(open);
  if (open && !visited) setVisited(true);
  return visited && <Suspense fallback={null}><SettingsDialog intensity={intensity} /></Suspense>;
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toast-stack pointer-events-none fixed bottom-6 left-1/2 z-[70] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            className="toast surface-popup pointer-events-auto selectable"
            data-tone={t.tone}
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8, transition: { duration: 0.16 } }}
            transition={SPRING.enter}
            role={t.tone === 'error' ? 'alert' : 'status'}
          >
            {t.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/** El aviso de telemetría solo se descarga cuando hay que mostrarlo. */
function TelemetryNoticeHost() {
  const visible = useTelemetryNoticeVisible();
  return visible ? <Suspense fallback={null}><TelemetryNotice /></Suspense> : null;
}
