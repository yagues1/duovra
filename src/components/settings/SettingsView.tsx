import {
  BrainCircuit, Check, Database, Gauge, Info, Keyboard, MessagesSquare, Palette, Plug, Search, ShieldCheck, SlidersHorizontal, X,
} from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { tr, useLocale } from '../../i18n';
import type { Intensity } from '../../lib/types';
import { useStore, type SettingsSection } from '../../state/store';
import { BotsIcon } from '../ui/BotsIcon';
import { Select } from '../ui/Controls';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { AboutSection } from './AboutSection';
import { AppearanceSection } from './AppearanceSection';
import { BotsSettingsSection } from './BotsSettings';
import { ContextSettings } from './ContextSettings';
import { ConversationsSection } from './ConversationsSection';
import { DataSection } from './DataSection';
import { GeneralSection } from './GeneralSection';
import { PermissionsSection } from './PermissionsSection';
import { ProvidersSection } from './ProvidersSection';
import { SettingsResults } from './SettingsResults';
import { searchSettings, type SearchHit } from './settingsIndex';
import { ShortcutsSection } from './ShortcutSettings';
import { UsageSection } from './UsageSection';

/**
 * Índice de Ajustes (1.0.38): once secciones cortas en tres grupos. Getters: las etiquetas se traducen al leerlas,
 * así cambian de idioma sin reiniciar.
 */
export const SECTIONS: { id: SettingsSection; label: string; group: string; icon: (size: number) => ReactNode }[] = [
  { id: 'general', get label() { return tr('General'); }, group: '', icon: (n) => <SlidersHorizontal size={n} /> },
  { id: 'appearance', get label() { return tr('Apariencia'); }, group: '', icon: (n) => <Palette size={n} /> },
  { id: 'shortcuts', get label() { return tr('Atajos de teclado'); }, group: '', icon: (n) => <Keyboard size={n} /> },
  { id: 'providers', get label() { return tr('Proveedores'); }, get group() { return tr('Agentes'); }, icon: (n) => <Plug size={n} /> },
  { id: 'permissions', get label() { return tr('Permisos'); }, get group() { return tr('Agentes'); }, icon: (n) => <ShieldCheck size={n} /> },
  { id: 'context', get label() { return tr('Contexto y memoria'); }, get group() { return tr('Agentes'); }, icon: (n) => <BrainCircuit size={n} /> },
  { id: 'agents', get label() { return tr('Conversaciones'); }, get group() { return tr('Agentes'); }, icon: (n) => <MessagesSquare size={n} /> },
  { id: 'bots', get label() { return tr('Bots'); }, get group() { return tr('Agentes'); }, icon: (n) => <BotsIcon size={n} /> },
  { id: 'usage', get label() { return tr('Cuotas y uso'); }, get group() { return tr('Sistema'); }, icon: (n) => <Gauge size={n} /> },
  { id: 'data', get label() { return tr('Privacidad y datos'); }, get group() { return tr('Sistema'); }, icon: (n) => <Database size={n} /> },
  { id: 'about', get label() { return tr('Actualizaciones y soporte'); }, get group() { return tr('Sistema'); }, icon: (n) => <Info size={n} /> },
];
const sectionLabel = (id: SettingsSection) => SECTIONS.find((s) => s.id === id)!.label;

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/** Duración de la salida del diálogo (settings.css: settings-dialog-out). */
const CLOSE_MS = 180;

/**
 * Ajustes como diálogo sobre la pantalla actual: la conversación sigue montada
 * detrás (desplazamiento, compositor y ejecuciones intactos) y el fondo se oscurece apenas. Un
 * `<dialog>` modal nativo vuelve inerte lo de detrás, atrapa el foco, atiende Escape y devuelve el
 * foco al control que lo abrió. Los agentes siguen trabajando mientras está abierto.
 */
export function SettingsDialog({ intensity }: { intensity: Intensity }) {
  const open = useStore((s) => s.settingsOpen);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open || !mounted) return;
    const t = window.setTimeout(() => setMounted(false), CLOSE_MS);
    return () => window.clearTimeout(t);
  }, [open, mounted]);
  if (!mounted) return null;
  return <SettingsFrame open={open} intensity={intensity} />;
}

function SettingsFrame({ open, intensity }: { open: boolean; intensity: Intensity }) {
  const section = useStore((s) => s.settingsSection);
  const setView = useStore((s) => s.setView);
  const closeSettings = useStore((s) => s.closeSettings);
  const pulse = useStore((s) => s.savedPulse);
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const navRefs = useRef<Partial<Record<SettingsSection, HTMLButtonElement | null>>>({});
  const peek = useStore((s) => s.settingsPeek);
  const setPeek = useStore((s) => s.setSettingsPeek);
  const previewTrigger = useRef<HTMLElement | null>(null);
  const previewExit = useRef<HTMLButtonElement>(null);
  const uid = useId();
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(0);
  const [target, setTarget] = useState<{ id: string } | null>(null);
  const locale = useLocale();
  const hits = useMemo(() => searchSettings(query, sectionLabel), [query, locale]);
  const searching = query.trim().length > 0;

  useLayoutEffect(() => {
    const el = dialog.current!;
    const trigger = document.activeElement;
    // Lo que queda detrás no debe gastar: las mascotas pausan su animación (mascot.css).
    document.documentElement.dataset.settingsOpen = '';
    el.showModal();
    navRefs.current[section]?.focus({ preventScroll: true });
    return () => {
      delete document.documentElement.dataset.settingsOpen;
      if (el.open) el.close();
      // Se cerró para abrir una conversación con foco en su título (p. ej. desde Estadísticas): mientras
      // el diálogo seguía montado, ese foco no podía llegar; se aplica ahora.
      const state = useStore.getState();
      const title = state.focusConversationId && state.focusConversationId === state.activeConversationId
        ? document.getElementById('conversation-title') : null;
      if (title) {
        title.focus({ preventScroll: true });
        useStore.setState({ focusConversationId: null });
        return;
      }
      // El foco vuelve a quien abrió Ajustes; si ya no existe, al compositor.
      const target = trigger instanceof HTMLElement && trigger.isConnected && trigger !== document.body
        ? trigger : document.querySelector<HTMLElement>('.composer-input');
      target?.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    if (peek) previewExit.current?.focus({ preventScroll: true });
    else if (previewTrigger.current) {
      previewTrigger.current.focus({ preventScroll: true });
      previewTrigger.current = null;
    }
  }, [peek]);

  const showPreview = () => {
    previewTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPeek(true);
  };

  // Cerrado pero aún animando la salida: ya no atrapa el foco ni los clics.
  useEffect(() => {
    if (!open) dialog.current?.setAttribute('inert', '');
  }, [open]);

  // Si el control enfocado desaparece (la sección anterior termina su salida), el foco no cae al body:
  // vuelve al panel o a la pestaña activa.
  useEffect(() => {
    const el = dialog.current;
    if (!el || !open) return;
    let frame = 0;
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!el.open || el.contains(document.activeElement)) return;
        (body.current ?? navRefs.current[section])?.focus({ preventScroll: true });
      });
    };
    el.addEventListener('focusout', onFocusOut);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('focusout', onFocusOut);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!searching) body.current?.scrollTo({ top: 0 });
  }, [section, searching]);

  // Un resultado del buscador lleva a su fila: abre los desplegables que la contienen, la centra, la resalta un
  // instante y deja el foco en su control. Algunas secciones leen sus datos al abrirse, así que se espera un poco.
  useEffect(() => {
    if (!target) return;
    const until = performance.now() + 1500;
    let frame = 0, timer = 0;
    let row: HTMLElement | null = null;
    const find = () => {
      row = body.current?.querySelector<HTMLElement>(`[data-setting="${target.id}"]`) ?? null;
      if (!row) { if (performance.now() < until) frame = requestAnimationFrame(find); return; }
      for (let el: Element | null = row; el && el !== body.current; el = el.parentElement) if (el instanceof HTMLDetailsElement) el.open = true;
      row.scrollIntoView({ block: row.offsetHeight > body.current!.clientHeight ? 'start' : 'center' });
      row.dataset.found = '';
      (row.querySelector<HTMLElement>('.settings-fold-body input') ?? row.querySelector<HTMLElement>('.setting-control :is(button, input, [tabindex="0"]):not(:disabled):not([tabindex="-1"]), summary, button:not(:disabled):not([tabindex="-1"])') ?? body.current)?.focus({ preventScroll: true });
      timer = window.setTimeout(() => delete row?.dataset.found, 1600);
    };
    frame = requestAnimationFrame(find);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); delete row?.dataset.found; };
  }, [target]);

  const find = (next: string) => { setQuery(next); setPicked(0); setTarget(null); };
  const jump = (hit: SearchHit) => {
    setQuery('');
    setView('settings', hit.section);
    setTarget({ id: hit.id });
  };
  const onSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && query) {
      event.preventDefault();
      event.stopPropagation();
      find('');
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && hits.length) {
      event.preventDefault();
      setPicked((n) => (n + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
    } else if (event.key === 'Enter' && hits[picked] && !event.nativeEvent.isComposing) {
      event.preventDefault();
      jump(hits[picked]);
    }
  };

  const go = (id: SettingsSection, focus = false) => {
    find('');
    setView('settings', id);
    if (focus) navRefs.current[id]?.focus();
  };
  const onNavKey = (event: ReactKeyboardEvent) => {
    const i = SECTIONS.findIndex((s) => s.id === section);
    const next = event.key === 'ArrowDown' ? (i + 1) % SECTIONS.length
      : event.key === 'ArrowUp' ? (i - 1 + SECTIONS.length) % SECTIONS.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? SECTIONS.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    go(SECTIONS[next].id, true);
  };

  // El <dialog> modal deja salir el foco tras el último control (en WebView2 acaba en el body), y una
  // sección que se está sustituyendo puede quedarse sin controles un instante: el diálogo recorre su
  // propia lista en orden del documento y nunca deja Tab al navegador.
  const trapTab = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)]
      .filter((el) => !el.matches('[tabindex="-1"]') && !el.closest('[inert], [hidden], [aria-hidden="true"]') && el.getClientRects().length > 0);
    if (!items.length) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = at < 0 ? (event.shiftKey ? items.length - 1 : 0) : (at + (event.shiftKey ? -1 : 1) + items.length) % items.length;
    items[next].focus();
  };

  let lastGroup = '';
  return (
    <dialog
      ref={dialog}
      onKeyDown={(event) => {
        if (peek && event.key === 'Escape') {
          event.preventDefault();
          setPeek(false);
        } else if (!peek && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
          event.preventDefault();
          event.stopPropagation();
          search.current?.focus();
          search.current?.select();
        } else trapTab(event);
      }}
      className="settings-dialog"
      data-state={open ? 'open' : 'closed'}
      data-section={section}
      data-peek={peek || undefined}
      aria-labelledby={peek ? undefined : `${uid}-title`}
      aria-label={peek ? tr('Vista previa del fondo') : undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (peek) setPeek(false);
        else void closeSettings();
      }}
      onMouseDown={(event) => {
        // Un clic fuera de la ventana (sobre el velo) cierra el diálogo.
        if (event.target !== event.currentTarget) return;
        if (peek) setPeek(false);
        else void closeSettings();
      }}
    >
      {peek && <button ref={previewExit} className="btn settings-preview-exit" type="button" onClick={() => setPeek(false)}>
        {tr('Volver a Ajustes')}
      </button>}
      <div className="settings-frame" hidden={peek}>
        <nav className="settings-side" aria-label={tr('Secciones de ajustes')}>
          <h1 id={`${uid}-title`} className="settings-side-title">{tr('Ajustes')}</h1>
          <div className="settings-search">
            <Search size={14} aria-hidden />
            <input ref={search} type="text" role="combobox" aria-label={tr('Buscar en Ajustes')} aria-expanded={searching} aria-controls={`${uid}-results`} aria-autocomplete="list"
              aria-activedescendant={searching && hits[picked] ? `${uid}-hit-${hits[picked].id}` : undefined} placeholder={tr('Buscar ajustes')} spellCheck={false} autoComplete="off"
              value={query} onChange={(event) => find(event.target.value)} onKeyDown={onSearchKey} />
            {query && <button type="button" className="settings-search-clear" aria-label={tr('Borrar la búsqueda')} onClick={() => { find(''); search.current?.focus(); }}><X size={13} aria-hidden /></button>}
          </div>
          {/* En ventanas estrechas la lista se sustituye por este selector (settings-dialog.css). */}
          <Select className="settings-section-select" label={tr('Secciones de ajustes')} align="start" value={section} onChange={(id) => go(id as SettingsSection)}
            options={SECTIONS.map((s) => ({ value: s.id, label: s.label }))} />
          <div className="settings-nav-list" role="tablist" aria-orientation="vertical" onKeyDown={onNavKey}>
            {SECTIONS.map((s) => {
              const group = s.group !== lastGroup ? s.group : null;
              lastGroup = s.group;
              const active = section === s.id;
              return (
                <div key={s.id} className="contents">
                  {group && <p className="settings-nav-group" aria-hidden>{group}</p>}
                  <button
                    ref={(el) => { navRefs.current[s.id] = el; }}
                    type="button"
                    role="tab"
                    id={`${uid}-tab-${s.id}`}
                    aria-selected={active}
                    aria-controls={`${uid}-panel`}
                    tabIndex={active ? 0 : -1}
                    className="settings-nav"
                    data-on={(active && !searching) || undefined}
                    onClick={() => go(s.id)}
                  >
                    {s.icon(15)}
                    <span className="truncate">{s.label}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </nav>
        <div className="settings-main">
          <header className="settings-topbar"><h2>{searching ? tr('Resultados') : sectionLabel(section)}</h2></header>
          <ActiveWork />
          <div ref={body} className="settings-scroll" id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${section}`} tabIndex={-1}>
            {searching && <SettingsResults id={uid} query={query} hits={hits} picked={picked} sections={SECTIONS} onPick={setPicked} onJump={jump} />}
            {/* Buscar no desmonta la sección: un fondo sin aplicar o un snippet a medias siguen ahí al volver. */}
            <div key={section} className="settings-content" hidden={searching}>
              <ErrorBoundary area={sectionLabel(section)} resetKey={section} compact>
                {section === 'general' && <GeneralSection />}
                {section === 'appearance' && <AppearanceSection effectiveIntensity={intensity} onPeek={showPreview} />}
                {section === 'shortcuts' && <ShortcutsSection />}
                {section === 'providers' && <ProvidersSection />}
                {section === 'permissions' && <PermissionsSection />}
                {section === 'context' && <ContextSettings />}
                {section === 'agents' && <ConversationsSection />}
                {section === 'bots' && <BotsSettingsSection />}
                {section === 'usage' && <UsageSection />}
                {section === 'data' && <DataSection />}
                {section === 'about' && <AboutSection />}
              </ErrorBoundary>
            </div>
          </div>
        </div>
        <button type="button" className="btn-icon settings-close" aria-label={tr('Cerrar Ajustes')} onClick={() => void closeSettings()}>
          <X size={16} strokeWidth={1.8} aria-hidden />
        </button>
        <SavedIndicator pulse={pulse} />
      </div>
    </dialog>
  );
}

/**
 * Ejecuciones activas mientras Ajustes está abierto: siguen su curso detrás. Si alguna espera una
 * autorización se avisa aquí con un acceso directo, porque los controles de permiso de la
 * conversación quedan inertes bajo el diálogo.
 */
function ActiveWork() {
  const waiting = useStore(useShallow((s) => Object.values(s.runs).filter((run) => run.approvals.length > 0).map((run) => run.conversationId)));
  const running = useStore((s) => Object.keys(s.runs).length);
  const title = useStore((s) => s.conversations.find((c) => c.id === waiting[0])?.title);
  const closeSettings = useStore((s) => s.closeSettings);
  if (!running) return null;
  const review = async () => {
    const id = waiting[0];
    if (id && await closeSettings()) void useStore.getState().selectConversation(id);
  };
  return (
    <div className="settings-activity" role="status" data-waiting={waiting.length > 0 || undefined}>
      <span className="settings-activity-dot" aria-hidden />
      {waiting.length > 0 ? (
        <>
          <span className="min-w-0 truncate">{waiting.length > 1 ? tr('{n} conversaciones esperan tu autorización', { n: waiting.length }) : tr('«{title}» espera tu autorización', { title: title ?? tr('Una conversación') })}</span>
          <button type="button" className="notice-link" onClick={() => void review()}>{tr('Revisar')}</button>
        </>
      ) : (
        <span className="min-w-0 truncate">{running > 1 ? tr('{n} agentes trabajando. Sigue en curso detrás.', { n: running }) : tr('Un agente está trabajando. Sigue en curso detrás.')}</span>
      )}
    </div>
  );
}

/** Confirmación discreta de guardado: flota sobre la esquina y no mueve nada. */
function SavedIndicator({ pulse }: { pulse: number }) {
  const [visible, setVisible] = useState(false);
  const seen = useRef(pulse);
  useEffect(() => {
    if (pulse === seen.current) return;
    seen.current = pulse;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 1600);
    return () => clearTimeout(t);
  }, [pulse]);
  return <div className="settings-saved" data-visible={visible || undefined} role="status">{visible && <><Check size={13} strokeWidth={2.4} aria-hidden /> {tr('Guardado')}</>}</div>;
}
