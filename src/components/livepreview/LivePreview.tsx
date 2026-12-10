import {
  Activity, ArrowLeft, ArrowRight, Bug, Camera, ExternalLink, Images, Laptop, Maximize2, Minimize2, Monitor,
  MousePointerClick, Network, PictureInPicture2, RefreshCcwDot, RotateCcw, RotateCw, ScrollText, Server,
  SlidersHorizontal, Smartphone, Square, Tablet, TriangleAlert, X,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../state/store';
import { activeConversationIn, useLivePreview, type Drawer } from '../../state/livePreview';
import { useConversationNav, useLivePreviewHistory } from '../../state/livePreviewHistory';
import { errorText } from '../../lib/ipc';
import { previewDevTools } from '../../lib/platform';
import {
  DEVICES, fitViewport, isLocalUrl, loadErrorText, lpApi, portOf, resolveAddress, shortUrl,
  type Bounds, type LpNotice, type Viewport,
} from '../../lib/livePreview';
import { OVERLAY_SELECTOR, onNativeOverlayChange, overlayCandidates, overlayCovers } from '../../lib/nativeOverlay';
import { openFileTab } from '../chat/Markdown';
import { Omnibox } from './Omnibox';
import { PreviewStart } from './PreviewStart';
import { useAutoReload } from './autoReload';
import { confirmDialog } from '../ui/Dialog';
import { ensurePreviewEvents } from './previewEvents';
import { autoStopEnabled, installServerAutoStop, serverLabel, stopServer } from './serverPolicy';
import { isolatePreviewFocus } from './previewFocus';
import { getLocale, tr, useTr } from '../../i18n';
import '../../styles/live-preview.css';

const Tools = lazy(() => import('./PreviewTools'));

const DEVICE_ICON = { desktop: Monitor, laptop: Laptop, tablet: Tablet, mobile: Smartphone };
const deviceName = (id: string) => ({ desktop: tr('Escritorio'), laptop: tr('Portátil'), tablet: tr('Tablet'), mobile: tr('Móvil') }[id] ?? id);
const native = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * Live Preview de un espacio (proyecto o worktree). La página vive en una WebView nativa aislada.
 *
 * La interfaz se monta siempre en el mismo nodo (`host`) y la vista ampliada solo mueve ese nodo
 * de Workbench a `body`: así ampliar o reducir no desmonta los controles, no pierde su estado ni
 * oculta y vuelve a mostrar la página.
 */
export default function LivePreview({ space }: { space: string }) {
  useTr();
  ensurePreviewEvents();
  installServerAutoStop();
  const expanded = useLivePreview((s) => s.expanded);
  const slot = useRef<HTMLDivElement>(null);
  const [host] = useState(() => document.createElement('div'));
  useLayoutEffect(() => {
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target = expanded ? document.body : slot.current;
    if (!target) return;
    host.className = expanded ? 'lp-expanded' : 'lp-host';
    if (expanded) {
      host.setAttribute('role', 'dialog');
      host.setAttribute('aria-modal', 'true');
      host.setAttribute('aria-label', tr('Live Preview ampliado'));
    } else {
      host.removeAttribute('role');
      host.removeAttribute('aria-modal');
      host.removeAttribute('aria-label');
    }
    if (host.parentNode !== target) target.appendChild(host);
    if (expanded) return isolatePreviewFocus(host, origin);
  }, [expanded, host]);
  useLayoutEffect(() => () => host.remove(), [host]);
  // Al salir de la vista (otra pestaña, otro espacio, Workbench cerrado) no queda nada ampliado.
  useEffect(() => () => useLivePreview.getState().setExpanded(false), []);
  return <>
    <div ref={slot} className="lp-slot">
      {expanded && <div className="lp-placeholder workspace-note">{tr('Live Preview está en vista ampliada.')}</div>}
    </div>
    {createPortal(<PreviewSurface space={space} expanded={expanded} />, host)}
  </>;
}

function useConfig(space: string) {
  const stored = useLivePreview((s) => s.configs[space]);
  return stored ?? useLivePreview.getState().config(space);
}

function PreviewSurface({ space, expanded }: { space: string; expanded: boolean }) {
  const config = useConfig(space);
  const live = useLivePreview((s) => s.live[space]);
  const open = useLivePreview((s) => !!s.open[space]);
  const drawer = useLivePreview((s) => s.drawer[space] ?? null);
  const lp = useLivePreview.getState();
  const frame = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [responsive, setResponsive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Solo cuenta el último intento de apertura: uno anterior que termina tarde no pisa su estado.
  const attempt = useRef(0);
  const detached = !!live?.detached;
  const loadError = open ? live?.nav?.error ?? null : null;
  // Tras «Reintentar» la página sigue oculta hasta que termina la nueva carga (la detecta el cambio
  // de `seq`, que avanza con cada petición): sin parpadeos de la página de error de WebView2.
  const [retrySeq, setRetrySeq] = useState<number | null>(null);
  if (retrySeq !== null && (!open || ((live?.seq ?? 0) !== retrySeq && !live?.nav?.loading))) setRetrySeq(null);
  const retrying = retrySeq !== null;
  const viewport = config.viewport;
  const fitted = fitViewport(viewport, room);
  const device = viewport.mode === 'device';
  const toast = useStore((s) => s.toast);

  // Estado inicial: si la vista sigue viva (cambio de pestaña o de worktree) se recupera tal cual.
  useEffect(() => {
    if (!native) return;
    let alive = true;
    lpApi.state(space).then((summary) => {
      // Si mientras tanto empezó una apertura, su resultado manda.
      if (!alive || attempt.current) return;
      const lp = useLivePreview.getState();
      if (lp.setLive(summary) && summary.alive) lp.setOpen(space, true);
    }, () => undefined);
    return () => { alive = false; };
  }, [space]);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setRoom({ width: el.clientWidth - (device ? 24 : 0), height: el.clientHeight - (device ? 24 : 0) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [device]);

  useNativeView(space, frame, open && !detached && !loadError && !retrying, device, fitted.scale, expanded);
  useAutoReload(space, open && !!config.autoReload);

  // Esc sale del inspector o de la vista ampliada antes de cerrar Workbench.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]:not(#workbench)')) return;
      const s = useLivePreview.getState();
      if (s.live[space]?.inspecting) { s.cancelNote(); s.setElement(space, null); void lpApi.inspect(space, false); }
      else if (s.expanded) s.setExpanded(false);
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [space]);

  const bounds = (): Bounds | null => {
    const r = frame.current?.getBoundingClientRect();
    if (!r || r.width < 2 || r.height < 2) return null;
    return { x: r.left, y: r.top, width: r.width, height: r.height, cssWidth: window.innerWidth, zoom: fitted.scale, device };
  };

  /** Abre o navega. Devuelve si la orden se aceptó (la carga sigue en la página). */
  const navigate = async (raw: string, external = false): Promise<boolean> => {
    const intent = resolveAddress(raw);
    if (!intent) {
      toast(tr('Live Preview solo abre direcciones http o https, puertos locales y archivos .html del proyecto.'), 'error');
      return false;
    }
    if (intent.kind === 'file') {
      // Un .html del proyecto se abre en su vista renderizada aislada de Workbench (sin servidor).
      openFileTab(intent.path, undefined, true);
      return true;
    }
    const url = intent.url;
    const b = bounds();
    if (!b) return false;
    const mine = ++attempt.current;
    if (lp.selection?.space === space) lp.cancelNote();
    lp.setElement(space, null);
    setBusy(true);
    setFailure(null);
    try {
      const summary = await lpApi.open(space, url, external, b);
      if (mine !== attempt.current) return false;
      const current = useLivePreview.getState();
      current.setLive(summary);
      const latest = useLivePreview.getState().live[space];
      if (!latest?.alive || latest.instance !== summary.instance) return false;
      lp.setOpen(space, true);
      lp.remember(space, url);
      const conversationId = activeConversationIn(space);
      if (conversationId) useLivePreviewHistory.getState().remember(conversationId, url);
      return true;
    } catch (e) {
      if (mine !== attempt.current) return false;
      const message = errorText(e);
      if (message.startsWith('EXTERNAL:')) {
        setBusy(false);
        const ok = await confirmDialog({
          title: tr('¿Abrir un sitio externo?'),
          body: tr('{host} no es un servidor local. Live Preview lo abrirá aislado, sin acceso a Duovra, pero el contenido no es tuyo. Las páginas externas no se abren nunca solas.', { host: message.slice(9) }),
          confirmLabel: tr('Abrir'),
        });
        return ok && mine === attempt.current ? navigate(url, true) : false;
      }
      if (useLivePreview.getState().open[space]) toast(message, 'error');
      else setFailure(message);
      return false;
    } finally {
      if (mine === attempt.current) setBusy(false);
    }
  };

  const close = async () => {
    const mine = ++attempt.current;
    const instance = useLivePreview.getState().live[space]?.instance;
    await lpApi.close(space, instance).catch(() => undefined);
    const latest = useLivePreview.getState().live[space];
    if (mine !== attempt.current || (instance && latest?.instance !== instance)) return;
    lp.setOpen(space, false);
    lp.setElement(space, null);
    lp.setExpanded(false);
    // Ajustes → Live Preview: cerrar la vista también detiene el servidor que inició Duovra.
    if (autoStopEnabled() && useLivePreview.getState().live[space]?.server?.running) await stopServer(space);
  };

  // Dirección pedida desde la conversación: se abre por la acción explícita del usuario.
  const pending = useLivePreview((s) => s.pending[space]);
  useEffect(() => {
    if (!pending || detached) return;
    const url = useLivePreview.getState().consumePending(space);
    if (url) requestAnimationFrame(() => void navigate(url));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, space, detached]);

  // 1.0.24: cada conversación recuerda su última dirección. Al volver a ella con la vista abierta se
  // restaura (solo direcciones locales: las externas nunca se abren solas).
  const conversationId = useStore((s) => s.activeConversationId);
  const conversationNav = useConversationNav(activeConversationIn(space) ? conversationId : null);
  const conversationUrl = conversationNav.entries[conversationNav.index] ?? '';
  useEffect(() => {
    if (!open || detached || !conversationId || activeConversationIn(space) !== conversationId) return;
    const nav = useLivePreviewHistory.getState().get(conversationId);
    const last = nav.entries[nav.index];
    const page = useLivePreview.getState().live[space]?.nav?.url;
    if (last && last !== page && isLocalUrl(last)) requestAnimationFrame(() => void navigate(last));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, space]);

  const setViewport = (patch: Partial<Viewport>) => lp.setConfig(space, { viewport: { ...viewport, ...patch } });
  const toggleDrawer = (next: Drawer) => lp.setDrawer(space, drawer === next ? null : next);

  return (
    <div className="lp-root" data-expanded={expanded || undefined}>
      <NavBar space={space} url={conversationUrl} open={open} busy={busy} navigate={navigate} close={close} />
      {open && <ToolStrip space={space} drawer={drawer} toggleDrawer={toggleDrawer} responsive={responsive} viewport={viewport}
        room={room} fitted={fitted} setViewport={setViewport} autoReload={!!config.autoReload}
        setResponsive={(on) => setResponsive(on)} />}
      {open && responsive && <ResponsiveBar viewport={viewport} fitted={fitted} set={setViewport}
        mobile={!!live?.mobile} setMobile={(on) => void lpApi.emulate(space, on).catch((e) => toast(errorText(e), 'error'))} />}
      <Notices space={space} notices={live?.notices ?? []} />
      <div ref={stage} className="lp-stage" data-device={device || undefined}>
        <div ref={frame} className="lp-frame"
          style={device ? { width: Math.round(fitted.width * fitted.scale), height: Math.round(fitted.height * fitted.scale) } : undefined}>
          {detached ? <DetachedNote space={space} />
            : !open ? <PreviewStart space={space} navigate={navigate} failure={failure} busy={busy} />
              : (loadError || retrying) && <LoadError space={space} code={loadError} url={live?.nav?.url || config.url} retrying={retrying}
                retry={() => {
                  setRetrySeq(live?.seq ?? 0);
                  void lpApi.action(space, 'reload').catch((e) => { setRetrySeq(null); toast(errorText(e), 'error'); });
                }} />}
          {open && !loadError && live?.nav?.loading && <span className="lp-loading" aria-hidden />}
        </div>
      </div>
      {drawer && <Suspense fallback={<p className="workspace-note">{tr('Cargando…')}</p>}>
        <Tools space={space} drawer={drawer} close={() => lp.setDrawer(space, null)} />
      </Suspense>}
    </div>
  );
}

/**
 * Coloca la WebView nativa sobre el hueco y la oculta cuando algo de Duovra debe quedar encima.
 * Solo se oculta al dejar de estar activa (otra pestaña, otro espacio, error, ventana aparte): cambiar
 * el tamaño simulado, el zoom o ampliar la vista solo la recoloca, sin parpadeos.
 */
function useNativeView(space: string, frame: RefObject<HTMLDivElement | null>, active: boolean, device: boolean, zoom: number, expanded: boolean) {
  const view = useRef({ device, zoom });
  const resync = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    view.current = { device, zoom };
    resync.current();
  }, [device, zoom, expanded]);
  useEffect(() => {
    if (!native) return;
    if (!active) {
      void lpApi.bounds(space, null).catch(() => undefined);
      return;
    }
    let raf = 0;
    let last = '';
    // Una WebView nativa siempre se pinta encima del HTML: se oculta mientras un diálogo modal de
    // Duovra está abierto (o suspendido de antemano por la paleta o una confirmación) o mientras un
    // menú, desplegable o diálogo no modal se cruza con su hueco (no por superficies lejanas).
    const covered = (el: Element, r: DOMRect) => overlayCovers(
      { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, overlayCandidates(el));
    const place = () => {
      const el = frame.current;
      const r = el?.getBoundingClientRect();
      const visible = !!el && !!r && r.width > 2 && r.height > 2 && el.checkVisibility() && !covered(el, r);
      const { device: simulated, zoom: scale } = view.current;
      const b: Bounds | null = visible ? { x: r.left, y: r.top, width: r.width, height: r.height, cssWidth: window.innerWidth, zoom: scale, device: simulated } : null;
      const key = JSON.stringify(b);
      if (key === last) return;
      last = key;
      placeToasts(b);
      void lpApi.bounds(space, b).catch(() => undefined);
    };
    const sync = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; place(); });
    };
    resync.current = sync;
    sync();
    const ro = new ResizeObserver(place);
    if (frame.current) ro.observe(frame.current);
    const workbench = document.getElementById('workbench');
    if (workbench) ro.observe(workbench);
    const overlay = OVERLAY_SELECTOR;
    // La suspensión explícita se aplica sin esperar al siguiente frame.
    const offSuspend = onNativeOverlayChange(place);
    const mo = new MutationObserver((records) => {
      const affected = records.some((record) => record.type === 'attributes'
        ? record.target instanceof Element && record.target.matches(overlay)
        : [...record.addedNodes, ...record.removedNodes].some((node) =>
          node instanceof Element && (node.matches(overlay) || node.querySelector(overlay))));
      if (affected) sync();
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'data-state', 'class', 'role'] });
    window.addEventListener('resize', sync);
    window.addEventListener('animationend', sync, true);
    window.addEventListener('transitionend', sync, true);
    return () => {
      resync.current = () => undefined;
      offSuspend();
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', sync);
      window.removeEventListener('animationend', sync, true);
      window.removeEventListener('transitionend', sync, true);
      placeToasts(null);
      void lpApi.bounds(space, null).catch(() => undefined);
    };
  }, [space, frame, active]);
}

/**
 * Los avisos de Duovra se centran abajo, justo donde suele estar la página nativa, que los taparía.
 * Con la página visible se colocan a su izquierda si hay sitio o, si no (vista ampliada), encima.
 */
function placeToasts(b: Bounds | null) {
  const root = document.documentElement;
  if (!b) {
    delete root.dataset.lpToasts;
    return;
  }
  if (b.x >= 340) {
    root.dataset.lpToasts = 'side';
    root.style.setProperty('--lp-toast-x', `${Math.round(b.x / 2)}px`);
  } else {
    root.dataset.lpToasts = 'top';
    root.style.setProperty('--lp-toast-x', `${Math.round(b.x + b.width / 2)}px`);
    root.style.setProperty('--lp-toast-bottom', `${Math.round(window.innerHeight - b.y + 8)}px`);
  }
}

function NavBar({ space, url, open, busy, navigate, close }: {
  space: string; url: string; open: boolean; busy: boolean;
  navigate: (url: string) => Promise<boolean>; close: () => Promise<void>;
}) {
  const nav = useLivePreview((s) => s.live[space]?.nav);
  const expanded = useLivePreview((s) => s.expanded);
  const setExpanded = useLivePreview((s) => s.setExpanded);
  const toast = useStore((s) => s.toast);
  const current = open ? nav?.url || url : url;
  const [draft, setDraft] = useState(current);
  const [editing, setEditing] = useState(false);
  if (!editing && draft !== current && current !== 'about:blank') setDraft(current);
  const act = (action: 'reload' | 'stop') => void lpApi.action(space, action).catch((e) => toast(errorText(e), 'error'));
  // Atrás/adelante recorren el historial de la conversación activa, no el de la vista compartida.
  const conversationId = useStore((s) => activeConversationIn(space, s));
  const history = useConversationNav(conversationId);
  const step = (delta: -1 | 1) => {
    if (!conversationId) return;
    const target = useLivePreviewHistory.getState().step(conversationId, delta);
    if (target) void navigate(target);
  };
  const local = current ? isLocalUrl(current) : true;
  return (
    <div className="lp-navbar" role="group" aria-label={tr('Navegación')}
      onFocusCapture={() => setEditing(true)} onBlurCapture={() => setEditing(false)}>
      <div className="lp-nav-group">
        <IconButton label={tr('Atrás')} disabled={!open || history.index <= 0} onClick={() => step(-1)}><ArrowLeft size={14} /></IconButton>
        <IconButton label={tr('Adelante')} disabled={!open || history.index >= history.entries.length - 1} onClick={() => step(1)}><ArrowRight size={14} /></IconButton>
        {nav?.loading && open
          ? <IconButton label={tr('Detener carga')} onClick={() => act('stop')}><X size={14} /></IconButton>
          : <IconButton label={tr('Recargar')} disabled={!open} onClick={() => act('reload')}><RotateCw size={13} /></IconButton>}
      </div>
      {/* Lo escrito se conserva si la dirección no es válida o la apertura falla; al aceptarse,
          la barra vuelve a mostrar la dirección real de la página. */}
      <Omnibox space={space} inputId={`lp-address-${space}`} value={draft} setValue={setDraft} current={current} local={local} busy={busy} submit={navigate} />
      <ServerChip space={space} />
      <div className="lp-nav-group">
        <IconButton label={tr('Abrir en el navegador')} disabled={!current} onClick={() => void lpApi.openExternal(current).catch((e) => toast(errorText(e), 'error'))}><ExternalLink size={13} /></IconButton>
        <IconButton expandControl label={expanded ? tr('Reducir') : tr('Ampliar')} disabled={!open} onClick={() => setExpanded(!expanded)}>
          {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </IconButton>
        <IconButton label={tr('Abrir en ventana independiente')} disabled={!open} onClick={() => {
          setExpanded(false);
          void lpApi.detach(space, getLocale()).catch((e) => toast(errorText(e), 'error'));
        }}><PictureInPicture2 size={13} /></IconButton>
        <IconButton label={tr('Cerrar Live Preview')} disabled={!open} onClick={() => void close()}><X size={15} /></IconButton>
      </div>
    </div>
  );
}

/** Servidor de desarrollo iniciado por Duovra en este espacio: puerto, estado y parada explícita. */
function ServerChip({ space }: { space: string }) {
  const server = useLivePreview((s) => s.live[space]?.server);
  const [stopping, setStopping] = useState(false);
  if (!server?.running) return null;
  const label = serverLabel(server.urls);
  return (
    <div className="lp-server-chip" role="status" aria-label={tr('Servidor en marcha en {port}', { port: label })}>
      <span className="lp-dot" aria-hidden />
      <button type="button" className="lp-server-port" data-tip={server.command || tr('Servidor iniciado por Duovra')}
        onClick={() => useLivePreview.getState().setDrawer(space, 'server')}>{label}</button>
      <button type="button" className="lp-server-stop" disabled={stopping} data-tip={tr('Cierra el servidor y todos sus subprocesos')}
        onClick={async () => { setStopping(true); await stopServer(space); setStopping(false); }}>
        <Square size={10} aria-hidden />{stopping ? tr('Deteniendo…') : tr('Detener servidor')}
      </button>
    </div>
  );
}

const QUICK_SIZES = [
  { id: 'desktop', label: () => tr('Escritorio'), Icon: Monitor },
  { id: 'tablet', label: () => tr('Tablet'), Icon: Tablet, width: 768, height: 1024 },
  { id: 'mobile', label: () => tr('Móvil'), Icon: Smartphone, width: 390, height: 844 },
] as const;

function ToolStrip({ space, drawer, toggleDrawer, responsive, setResponsive, viewport, room, fitted, setViewport, autoReload }: {
  space: string; drawer: Drawer; toggleDrawer: (d: Drawer) => void; responsive: boolean; setResponsive: (on: boolean) => void;
  viewport: Viewport; room: { width: number; height: number }; fitted: { width: number; height: number; scale: number };
  setViewport: (patch: Partial<Viewport>) => void; autoReload: boolean;
}) {
  const live = useLivePreview((s) => s.live[space]);
  const selected = useLivePreview((s) => s.selection);
  const element = useLivePreview((s) => s.element[space]);
  const conversationId = useStore((s) => s.activeConversationId);
  const captures = useLivePreview((s) => s.captures[space]?.length ?? 0);
  const addCapture = useLivePreview((s) => s.addCapture);
  const toast = useStore((s) => s.toast);
  const inspecting = !!live?.inspecting;
  const counts = live?.counts;
  const server = live?.server;
  const [diagnostics, setDiagnostics] = useState(false);
  const page = live?.nav?.url ?? '';
  // Captura rápida: se guarda en Capturas y se adjunta al compositor de la conversación activa.
  const shoot = async () => {
    try {
      const capture = await lpApi.capture(space, 'viewport');
      addCapture(space, capture);
      if (useLivePreview.getState().addRef({ space, kind: 'capture', capture, page })) toast(tr('Captura añadida al chat. Escribe tu instrucción y elige el agente.'), 'info');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const sendErrors = async () => {
    try {
      const entries = (await lpApi.console(space)).filter((entry) => entry.level === 'error').slice(-3);
      if (!entries.length) { toast(tr('No hay errores en la consola.'), 'info'); return; }
      let added = 0;
      for (const entry of entries) if (useLivePreview.getState().addRef({ space, kind: 'console', entry, page })) added++;
      toast(added ? tr('{n} errores añadidos al chat con la URL actual.', { n: added }) : tr('Esos errores ya están en el chat.'), 'info');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const quick = viewport.mode === 'fill' ? 'desktop' : QUICK_SIZES.find((q) => 'width' in q && q.width === viewport.width && q.height === viewport.height && !viewport.landscape)?.id ?? 'custom';
  const dims = viewport.mode === 'fill' ? `${Math.max(0, Math.round(room.width))}×${Math.max(0, Math.round(room.height))}` : `${fitted.width}×${fitted.height}${fitted.scale < 1 ? ` · ${Math.round(fitted.scale * 100)} %` : ''}`;
  const errors = counts?.errors ?? 0;
  // Fuera de Windows no hay CDP: se ocultan inspector, capturas, consola y red en lugar de fallar.
  const devTools = previewDevTools();
  return (
    <div className="lp-tools" role="toolbar" aria-label={tr('Herramientas de Live Preview')}>
      <div className="lp-seg lp-sizes" role="radiogroup" aria-label={tr('Tamaño de la vista')}>
        {QUICK_SIZES.map((q) => <button key={q.id} type="button" role="radio" aria-checked={quick === q.id}
          data-tip={'width' in q ? `${q.label()} · ${q.width}px` : `${q.label()} · 100 %`}
          onClick={() => setViewport('width' in q ? { mode: 'device', device: 'custom', width: q.width, height: q.height, landscape: false, scale: 'fit' } : { mode: 'fill' })}>
          <q.Icon size={13} aria-hidden /><span className="sr-only">{q.label()}</span>
        </button>)}
        <button type="button" role="radio" aria-checked={quick === 'custom' || responsive} aria-label={tr('Más tamaños')} data-tip={tr('Más tamaños y escala')}
          onClick={() => { if (!responsive && viewport.mode === 'fill') setViewport({ mode: 'device' }); setResponsive(!responsive); }}>
          <SlidersHorizontal size={12} aria-hidden />
        </button>
      </div>
      <span className="lp-size-chip" aria-live="polite" data-tip={tr('Dimensiones actuales de la página')}>{dims}</span>
      <span className="lp-tools-sep" aria-hidden />
      <div className="lp-tool-group" role="group" aria-label={tr('Inspección')}>
      {devTools && <>
      <ToolButton on={inspecting} label={inspecting ? tr('Salir de la selección (Esc)') : tr('Seleccionar un elemento de la página')}
        onClick={() => { const state = useLivePreview.getState(); state.cancelNote(); state.setElement(space, null); void lpApi.inspect(space, !inspecting).catch((e) => toast(errorText(e), 'error')); }}>
        <MousePointerClick size={13} /><span>{inspecting ? tr('Seleccionando…') : tr('Señalar')}</span>
      </ToolButton>
      <ToolButton label={tr('Enviar captura al chat')} onClick={() => void shoot()}><Camera size={13} /></ToolButton>
      <ToolButton on={drawer === 'captures'} label={tr('Capturas')} onClick={() => toggleDrawer('captures')}>
        <Images size={13} />{!!captures && <Badge>{captures}</Badge>}
      </ToolButton>
      </>}
      <ToolButton on={autoReload} label={autoReload ? tr('Auto-recarga activada: recarga cuando un agente edita archivos') : tr('Auto-recarga al terminar las ediciones del agente')}
        onClick={() => useLivePreview.getState().setConfig(space, { autoReload: !autoReload })}>
        <RefreshCcwDot size={13} />
      </ToolButton>
      {devTools && drawer !== 'element' && selected?.space === space && selected.conversationId === conversationId && element && (
        <ToolButton label={tr('Elemento seleccionado')} onClick={() => { const state = useLivePreview.getState(); const selected = state.selection; if (selected && selected.conversationId === useStore.getState().activeConversationId && selected.instance === live?.instance && selected.document === live.document) { state.setExpanded(false); useStore.getState().closePanel(); } }}><MousePointerClick size={13} /><span>{tr('Elemento')}</span></ToolButton>
      )}
      </div>
      {devTools && errors > 0 && <button type="button" className="lp-errors" onClick={() => void sendErrors()}
        aria-label={tr('Enviar {n} errores de consola al agente', { n: errors })} data-tip={tr('Enviar el error y la URL actual al chat activo')}>
        <Bug size={12} aria-hidden /><b>{errors > 99 ? '99+' : errors}</b><span>{tr('Enviar error al agente')}</span>
      </button>}
      <div className="lp-tool-group lp-diagnostics" role="group" aria-label={tr('Diagnóstico')}>
        <ToolButton on={diagnostics} label={tr('Diagnóstico')} onClick={() => setDiagnostics(!diagnostics)}><Activity size={13} /><span>{tr('Diagnóstico')}</span>{!!((counts?.errors ?? 0) + (counts?.failed ?? 0) + (counts?.warnings ?? 0)) && <Badge tone="warn">{(counts?.errors ?? 0) + (counts?.failed ?? 0) + (counts?.warnings ?? 0)}</Badge>}</ToolButton>
        {diagnostics && <div className="lp-diagnostic-actions">
      {devTools && <>
      <ToolButton on={drawer === 'console'} label={tr('Consola')} onClick={() => toggleDrawer('console')}>
        <ScrollText size={13} />{!!counts?.errors && <Badge tone="error">{counts.errors}</Badge>}
        {!counts?.errors && !!counts?.warnings && <Badge tone="warn">{counts.warnings}</Badge>}
      </ToolButton>
      <ToolButton on={drawer === 'network'} label={tr('Red')} onClick={() => toggleDrawer('network')}>
        <Network size={13} />{!!counts?.failed && <Badge tone="error">{counts.failed}</Badge>}
      </ToolButton>
      </>}
      <ToolButton on={drawer === 'server'} label={server?.running ? tr('Servidor iniciado por Duovra') : tr('Servidor de desarrollo')} onClick={() => toggleDrawer('server')}>
        <Server size={13} />{server?.running && <span className="lp-dot" aria-label={tr('En marcha')} />}
      </ToolButton>
</div>}

      </div>
    </div>
  );
}

function ResponsiveBar({ viewport, fitted, set, mobile, setMobile }: {
  viewport: Viewport; fitted: { width: number; height: number; scale: number };
  set: (patch: Partial<Viewport>) => void; mobile: boolean; setMobile: (on: boolean) => void;
}) {
  const scales: Array<'fit' | number> = ['fit', 0.5, 0.75, 1];
  return (
    <div className="lp-responsive">
      <div className="lp-seg" role="radiogroup" aria-label={tr('Dispositivo')}>
        {DEVICES.map((d) => {
          const Icon = DEVICE_ICON[d.kind];
          const on = viewport.device === d.id;
          return <button key={d.id} type="button" role="radio" aria-checked={on} data-tip={`${deviceName(d.id)} · ${d.width}×${d.height}`}
            onClick={() => set({ device: d.id, width: d.width, height: d.height })}><Icon size={13} aria-hidden /><span className="sr-only">{deviceName(d.id)}</span></button>;
        })}
        <button type="button" role="radio" aria-checked={viewport.device === 'custom'} onClick={() => set({ device: 'custom' })}>{tr('Personalizado')}</button>
      </div>
      <div className="lp-dims">
        <NumberField label={tr('Ancho')} value={viewport.landscape ? viewport.height : viewport.width}
          onChange={(v) => set(viewport.landscape ? { height: v, device: 'custom' } : { width: v, device: 'custom' })} />
        <span aria-hidden>×</span>
        <NumberField label={tr('Alto')} value={viewport.landscape ? viewport.width : viewport.height}
          onChange={(v) => set(viewport.landscape ? { width: v, device: 'custom' } : { height: v, device: 'custom' })} />
        <IconButton label={viewport.landscape ? tr('Vertical') : tr('Horizontal')} onClick={() => set({ landscape: !viewport.landscape })}><RotateCcw size={13} /></IconButton>
        <select className="lp-select" aria-label={tr('Escala')} value={String(viewport.scale)}
          onChange={(e) => set({ scale: e.target.value === 'fit' ? 'fit' : Number(e.target.value) })}>
          {scales.map((s) => <option key={String(s)} value={String(s)}>{s === 'fit' ? tr('Ajustar') : `${Math.round(s * 100)} %`}</option>)}
        </select>
        <span className="lp-size" aria-live="polite">{fitted.width}×{fitted.height} · {Math.round(fitted.scale * 100)} %</span>
      </div>
      <label className="lp-check" data-tip={tr('Cambia el agente de usuario y simula eventos táctiles. Recarga la página.')}>
        <input type="checkbox" checked={mobile} onChange={(e) => setMobile(e.target.checked)} />
        {tr('Emular táctil')}
      </label>
      <p className="lp-hint">{mobile ? tr('Simulación de tamaño con agente de usuario móvil y eventos táctiles. No es una emulación completa del dispositivo.')
        : tr('Simulación del tamaño de pantalla: no emula el dispositivo (agente de usuario, táctil ni rendimiento).')}</p>
    </div>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  if (document.activeElement?.getAttribute('aria-label') !== label && text !== String(value)) setText(String(value));
  return <input className="lp-num selectable" aria-label={label} inputMode="numeric" value={text}
    onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 4))}
    onBlur={() => { const v = Math.min(3840, Math.max(240, Number(text) || value)); setText(String(v)); onChange(v); }}
    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

const NOTICE_TEXT: Record<LpNotice['kind'], (detail: string) => string> = {
  navigation: (d) => tr('Duovra detuvo la navegación a un sitio externo o no admitido: {url}', { url: shortUrl(d, 70) }),
  popup: (d) => tr('La página intentó abrir una ventana nueva: {url}', { url: shortUrl(d, 70) }),
  download: (d) => tr('Descarga bloqueada: {url}', { url: shortUrl(d, 70) }),
  permission: (d) => tr('La página pidió un permiso ({kind}) y Duovra lo denegó.', { kind: d }),
};

function Notices({ space, notices }: { space: string; notices: LpNotice[] }) {
  const last = notices.at(-1);
  const toast = useStore((s) => s.toast);
  if (!last) return null;
  const canOpen = (last.kind === 'navigation' || last.kind === 'popup') && /^https?:/i.test(last.detail);
  return (
    <div className="lp-notice" role="status">
      <TriangleAlert size={13} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1">{NOTICE_TEXT[last.kind](last.detail)}</span>
      {canOpen && <button type="button" className="lp-link" onClick={() => void lpApi.allow(space, last.detail).then(() => lpApi.clear(space, 'notices')).catch((e) => toast(errorText(e), 'error'))}>{tr('Permitir y abrir aquí')}</button>}
      {(canOpen || last.kind === 'download') && <button type="button" className="lp-link" onClick={() => void lpApi.openExternal(last.detail).catch((e) => toast(errorText(e), 'error'))}>{tr('Abrir en el navegador')}</button>}
      <IconButton label={tr('Descartar aviso')} onClick={() => void lpApi.clear(space, 'notices')}><X size={12} /></IconButton>
    </div>
  );
}

/** Indica (sin peticiones HTTP) si algo escucha ya en el puerto configurado. */
function PortHint({ url }: { url: string }) {
  const [state, setState] = useState<boolean | null>(null);
  const local = isLocalUrl(url);
  useEffect(() => {
    // 1.0.22: solo se comprueban puertos de servidores locales; un dominio externo (https://brave.com)
    // nunca se compara con el puerto 443 de esta máquina.
    if (!local) return;
    let alive = true;
    lpApi.portOpen(url).then((v) => alive && setState(v), () => undefined);
    return () => { alive = false; };
  }, [url, local]);
  if (!local || state === null) return null;
  return <p className="lp-hint">{state ? tr('Hay un proceso escuchando en el puerto {port}.', { port: portOf(url) ?? '' })
    : tr('Nada escucha en el puerto {port}. Inicia tu servidor o configúralo en Servidor.', { port: portOf(url) ?? '' })}</p>;
}

/**
 * La página no se pudo cargar: el aviso de Duovra sustituye a la página de error de WebView2 (que
 * queda oculta). Consola, red y servidor siguen disponibles para averiguar por qué.
 */
function LoadError({ space, code, url, retrying, retry }: { space: string; code: string | null; url: string; retrying: boolean; retry: () => void }) {
  const toast = useStore((s) => s.toast);
  const local = isLocalUrl(url);
  return (
    <div className="lp-empty lp-load-error" role="alert" aria-busy={retrying || undefined}>
      <TriangleAlert size={20} aria-hidden className="lp-empty-icon" />
      <h3>{tr('No se pudo cargar la página')}</h3>
      <p>{code ? loadErrorText(code, url) : tr('Cargando de nuevo…')}</p>
      {code && <code className="lp-error-code">{code.replace(/^net::/, '')}</code>}
      <div className="lp-error-actions">
        <button type="button" className="lp-primary" disabled={retrying} onClick={retry}>
          <RotateCw size={12} aria-hidden />{retrying ? tr('Reintentando…') : tr('Reintentar')}
        </button>
        {local && <button type="button" className="lp-btn" onClick={() => useLivePreview.getState().setDrawer(space, 'server')}>
          <Server size={12} aria-hidden />{tr('Servidor de desarrollo')}
        </button>}
        <button type="button" className="lp-btn" onClick={() => void lpApi.openExternal(url).catch((e) => toast(errorText(e), 'error'))}>
          <ExternalLink size={12} aria-hidden />{tr('Abrir en el navegador')}
        </button>
      </div>
      {local && <PortHint url={url} />}
    </div>
  );
}

function DetachedNote({ space }: { space: string }) {
  const toast = useStore((s) => s.toast);
  return (
    <div className="lp-empty">
      <PictureInPicture2 size={20} aria-hidden className="lp-empty-icon" />
      <p>{previewDevTools() ? tr('La página está en una ventana independiente. Consola, red, capturas e inspector siguen aquí.') : tr('La página está en una ventana independiente.')}</p>
      <button type="button" className="lp-primary" onClick={() => void lpApi.attach(space).catch((e) => toast(errorText(e), 'error'))}>{tr('Traer a Workbench')}</button>
    </div>
  );
}


export function IconButton({ label, onClick, disabled, children, expandControl }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode; expandControl?: boolean }) {
  return <button type="button" className="btn-icon lp-icon" aria-label={label} data-tip={label} data-lp-expand={expandControl || undefined} disabled={disabled} onClick={onClick}>{children}</button>;
}

function ToolButton({ label, onClick, on, children }: { label: string; onClick: () => void; on?: boolean; children: ReactNode }) {
  return <button type="button" className="lp-tool" aria-label={label} data-tip={label} aria-pressed={on ?? undefined} onClick={onClick}>{children}</button>;
}

export function Badge({ tone, children }: { tone?: 'error' | 'warn'; children: ReactNode }) {
  return <span className="lp-badge" data-tone={tone}>{children}</span>;
}

