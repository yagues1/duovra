import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AppWindow,
  Bot,
  BrainCircuit,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  Copy,
  Database,
  Download,
  ExternalLink,
  BookMarked,
  FolderOpen,
  Gauge,
  Keyboard,
  MessagesSquare,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import { accountSelectionPending, catalogModels, useStore, type SettingsSection } from '../../state/store';
import { RequestEpoch } from '../../lib/requestEpoch';
import { api, errorText } from '../../lib/ipc';
import { useQuota } from '../../state/quota';
import { PROVIDERS, PROVIDER_IDS, RUNNABLE_IDS } from '../../lib/providers';
import { useGoogleQuota } from '../shell/HaloQuota';
import { codexPlan, relabelWindow, summarize } from '../../lib/quota';
import type { AgentId, Intensity } from '../../lib/types';
import { DEFAULT_BACKGROUND } from '../../lib/background';
import { saveBackgroundPreferences } from '../../state/backgroundPreferences';
import { AGENT_NAME, effortLabel, fmtRelative } from '../../lib/format';
import { BotsIcon } from '../ui/BotsIcon';
import { Badge, Card, Field, Segmented, Select, Switch } from '../ui/Controls';
import { Mascot } from '../mascot/Mascot';
import { perfState } from '../../hooks/useAppearance';
import { useAgentCatalog } from '../../hooks/useAgentCatalog';
import { maxZoom } from '../../hooks/usePreferences';
import { promptDialog, confirmDialog } from '../ui/Dialog';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { normalizeCatalog } from '../../lib/catalog';
import { DEFAULT_HUE, HUE_IDS, HUES, hueLabel, type HueId } from '../../lib/hues';
import { asLanguagePref, LANGUAGE_KEY, tr, type LanguagePref } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { UpdateSettings, useDistribution } from '../distribution/Distribution';
import { SPRING } from '../../lib/motion';
import { defaultConfigDir, modLabel, platform, withMod } from '../../lib/platform';
import { composerShortcutLabel } from '../../lib/shortcuts';
import { AgentCapabilities } from './AgentCapabilities';
import { ContextSettings } from './ContextSettings';
import { readingOptions, type MascotMotion, type ReadingSize } from '../../lib/appearance';
import { BackgroundSettings } from './BackgroundSettings';
import { QuotaCard } from '../quota/QuotaCard';
import { restoreConfirmBody } from '../../lib/backups';
import { useClaudeQuota } from '../../hooks/useClaudeQuota';
import { useTelemetryStatus, telemetryStateLabel } from '../../lib/telemetry';
import { forceQuotaRefresh } from '../../state/quotaAuto';
import { STOP_SERVER_SETTING } from '../livepreview/serverPolicy';
import { ShortcutList } from './ShortcutSettings';
import { TelemetryPrivacyCard } from './TelemetryPrivacy';
import { SnippetSettings } from './SnippetSettings';
import { BotsSettingsSection } from './BotsSettings';
import { playChime, SOUND_SETTING } from '../../lib/chime';

const REPO = 'https://github.com/yagues1/duovra';

// Getters: las etiquetas se traducen al leerlas, así cambian de idioma sin reiniciar.
// 1.0.20: cuatro secciones, sin grupos intermedios.
/**
 * Índice de Ajustes (1.0.21): nueve bloques cortos agrupados. La columna izquierda es la navegación
 * rápida: un clic (o ↑/↓, Inicio/Fin) salta directamente a cualquier bloque.
 */
const SECTIONS: { id: SettingsSection; label: string; hint: string; group: string; icon: (size: number) => ReactNode }[] = [
  { id: 'general', get label() { return tr('General e interfaz'); }, get hint() { return tr('Idioma, aspecto, fondo y cómo se abre Duovra.'); }, get group() { return tr('General'); }, icon: (n) => <SlidersHorizontal size={n} /> },
  { id: 'providers', get label() { return tr('Proveedores y conexiones'); }, get hint() { return tr('CLIs instaladas y cuentas de cada proveedor. Duovra no guarda ni reutiliza credenciales.'); }, get group() { return tr('Agentes'); }, icon: (n) => <Plug size={n} /> },
  { id: 'models', get label() { return tr('Modelos y contexto'); }, get hint() { return tr('Modelo y razonamiento predeterminados, contexto compartido y catálogo de modelos.'); }, get group() { return tr('Agentes'); }, icon: (n) => <BrainCircuit size={n} /> },
  { id: 'agents', get label() { return tr('Agentes y sesiones'); }, get hint() { return tr('Agente de las conversaciones nuevas, escritura, avisos y worktrees.'); }, get group() { return tr('Agentes'); }, icon: (n) => <Bot size={n} /> },
  { id: 'bots', get label() { return tr('Bots'); }, get hint() { return tr('Cómo empiezan los bots nuevos, cuota, rutinas y avisos.'); }, get group() { return tr('Agentes'); }, icon: (n) => <BotsIcon size={n} /> },
  { id: 'permissions', get label() { return tr('Herramientas y permisos'); }, get hint() { return tr('Qué puede ejecutar cada agente y qué funciones admite.'); }, get group() { return tr('Agentes'); }, icon: (n) => <ShieldCheck size={n} /> },
  { id: 'preview', get label() { return tr('Live Preview y navegador'); }, get hint() { return tr('Dónde se abren los enlaces web y qué hacer con los servidores de desarrollo.'); }, get group() { return tr('Espacio de trabajo'); }, icon: (n) => <AppWindow size={n} /> },
  { id: 'usage', get label() { return tr('Costes y cuotas'); }, get hint() { return tr('Cuota restante de cada proveedor, actualizada automáticamente.'); }, get group() { return tr('Espacio de trabajo'); }, icon: (n) => <Gauge size={n} /> },
  { id: 'shortcuts', get label() { return tr('Atajos de teclado'); }, get hint() { return tr('Combinaciones de Duovra; puedes cambiarlas.'); }, get group() { return tr('Espacio de trabajo'); }, icon: (n) => <Keyboard size={n} /> },
  { id: 'data', get label() { return tr('Privacidad, datos y sistema'); }, get hint() { return tr('Actualizaciones, datos locales, copias de seguridad, privacidad y diagnóstico.'); }, get group() { return tr('Sistema'); }, icon: (n) => <Database size={n} /> },
];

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
  const visibleSections = SECTIONS;
  const activeSection: SettingsSection = section;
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

  useLayoutEffect(() => {
    const el = dialog.current!;
    const trigger = document.activeElement;
    // Lo que queda detrás no debe gastar: las mascotas pausan su animación (mascot.css).
    document.documentElement.dataset.settingsOpen = '';
    el.showModal();
    navRefs.current[activeSection]?.focus({ preventScroll: true });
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
        (body.current ?? navRefs.current[activeSection])?.focus({ preventScroll: true });
      });
    };
    el.addEventListener('focusout', onFocusOut);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('focusout', onFocusOut);
    };
  }, [open]);

  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [activeSection]);

  const go = (id: SettingsSection, focus = false) => {
    setView('settings', id);
    if (focus) navRefs.current[id]?.focus();
  };
  const onNavKey = (event: ReactKeyboardEvent) => {
    const i = visibleSections.findIndex((s) => s.id === activeSection);
    const next = event.key === 'ArrowDown' ? (i + 1) % visibleSections.length
      : event.key === 'ArrowUp' ? (i - 1 + visibleSections.length) % visibleSections.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? visibleSections.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    go(visibleSections[next].id, true);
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
        } else trapTab(event);
      }}
      className="settings-dialog"
      data-state={open ? 'open' : 'closed'}
      data-section={activeSection}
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
        <nav className="settings-nav-col" aria-label={tr('Secciones de ajustes')}>
          <h1 id={`${uid}-title`} className="settings-nav-title">{tr('Ajustes')}</h1>
          <div className="settings-nav-list" role="tablist" aria-orientation="vertical" onKeyDown={onNavKey}>
            {visibleSections.map((s) => {
              const group = s.group !== lastGroup ? s.group : null;
              lastGroup = s.group;
              const active = activeSection === s.id;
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
                    data-on={active || undefined}
                    onClick={() => go(s.id)}
                  >
                    {active && <motion.span layoutId={`${uid}-pill`} className="settings-nav-pill" transition={SPRING.pill} />}
                    <span className="relative flex min-w-0 items-center gap-2.5">
                      <span className="settings-nav-icon">{s.icon(15)}</span>
                      <span className="truncate">{s.label}</span>
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex-1" />
          <SavedIndicator pulse={pulse} />
        </nav>
        <div className="settings-main">
          <button type="button" className="btn-icon settings-close" aria-label={tr('Cerrar Ajustes')} onClick={() => void closeSettings()}>
            <X size={16} strokeWidth={1.8} />
          </button>
          <ActiveWork />
          <div ref={body} className="settings-scroll" id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${activeSection}`} tabIndex={-1}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeSection}
                className="settings-content"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
              >
                <ErrorBoundary area={visibleSections.find((x) => x.id === activeSection)?.label ?? tr('esta sección')} resetKey={activeSection} compact>
                  {activeSection === 'general' && <General effectiveIntensity={intensity} onPeek={showPreview} />}
                  {activeSection === 'providers' && <Providers />}
                  {activeSection === 'models' && <ModelsSection />}
                  {activeSection === 'agents' && <AgentsSection />}
                  {activeSection === 'bots' && <><Header id="bots" /><BotsSettingsSection /></>}
                  {activeSection === 'permissions' && <PermissionsSection />}
                  {activeSection === 'preview' && <PreviewSection />}
                  {activeSection === 'usage' && <UsageSection />}
                  {activeSection === 'shortcuts' && <ShortcutsSection />}
                  {activeSection === 'data' && <DataSection />}
                </ErrorBoundary>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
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

/** Microanimación de guardado automático. */
function SavedIndicator({ pulse }: { pulse: number }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!pulse) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 1600);
    return () => clearTimeout(t);
  }, [pulse]);
  return (
    <div className="h-8 px-2.5" aria-live="polite">
      <AnimatePresence>
        {visible && (
          <motion.div
            key={pulse}
            className="flex items-center gap-1.5 text-[12.5px]"
            style={{ color: 'var(--success)' }}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ type: 'spring', stiffness: 520, damping: 30 }}
          >
            <motion.span initial={{ scale: 0 }} animate={{ scale: [0, 1.25, 1] }} transition={{ duration: 0.35 }} className="grid place-items-center">
              <Check size={13} strokeWidth={2.4} />
            </motion.span>
            {tr('Guardado')}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function useSetting<T>(key: string, fallback: T): [T, (v: T) => void] {
  const v = useStore((s) => s.settings[key] as T | undefined);
  const set = useStore((s) => s.setSetting);
  return [v ?? fallback, (x: T) => void set(key, x)];
}

/** Vista previa sin escribir en disco: actualiza el estado en memoria mientras se arrastra. */

/** Cabecera de cada bloque: icono, título y resumen tomados del índice. */
function Header({ id }: { id: SettingsSection }) {
  const section = SECTIONS.find((s) => s.id === id)!;
  return (
    <div className="settings-section-head">
      <span className="settings-section-icon" aria-hidden>{section.icon(20)}</span>
      <div className="min-w-0">
        <h2>{section.label}</h2>
        <p>{section.hint}</p>
      </div>
    </div>
  );
}

/** Bloque plegable con aspecto de tarjeta: ajustes avanzados que no hace falta ver siempre. */
function Fold({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <details className="settings-card settings-fold">
      <summary>
        <ChevronRight size={14} className="settings-fold-chev" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="settings-fold-title">{title}</span>
          {hint && <span className="settings-fold-hint">{hint}</span>}
        </span>
      </summary>
      <div className="px-4 pb-2">{children}</div>
    </details>
  );
}

function DefaultModel({ agent }: { agent: AgentId }) {
  const catalog = useAgentCatalog(agent);
  // El catálogo puede venir corrupto (AUD-001): se normaliza antes de leerlo.
  const models = useMemo(() => catalogModels(catalog && catalog !== 'loading' ? normalizeCatalog(catalog) : catalog), [catalog]);
  const [model, setModel] = useSetting<string>(`defaults.model.${agent}`, '');
  const [effort, setEffort] = useSetting<string>(`defaults.effort.${agent}`, '');
  const current = models.find((m) => m.id === model) ?? models.find((m) => m.isDefault) ?? models[0];
  return (
    <Field label={<span className="flex items-center gap-2"><Mascot agent={agent} state="idle" size={20} animated={false} />{AGENT_NAME[agent]}</span>} hint={models.length ? tr('Modelo y nivel de razonamiento para las conversaciones nuevas.') : tr('Sin catálogo de modelos disponible todavía.')}>
      <Select
        label={tr('Modelo de {agent}', { agent: AGENT_NAME[agent] })}
        value={model}
        onChange={(next) => {
          setModel(next);
          const nextModel = models.find((m) => m.id === next) ?? models.find((m) => m.isDefault) ?? models[0];
          if (effort && (!nextModel || !nextModel.efforts?.includes(effort))) setEffort('');
        }}
        options={[{ value: '', label: tr('El recomendado por el agente') }, ...models.map((m) => ({ value: m.id, label: m.label }))]}
      />
      {current && (current.efforts?.length ?? 0) > 0 && (
        <Select
          label={tr('Razonamiento')}
          value={effort}
          onChange={setEffort}
          options={[{ value: '', label: tr('Predeterminado') }, ...current.efforts.map((e) => ({ value: e, label: effortLabel(e) }))]}
        />
      )}
    </Field>
  );
}

// ---------- Proveedores, agentes y modelos ----------

function Providers() {
  const detection = useStore((s) => s.detection);
  const refresh = useStore((s) => s.refreshDetection);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Header id="providers" />
      <Card
        title={tr('Instalaciones detectadas')}
        actions={
          <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await refresh(true); setBusy(false); }}>
            <RefreshCw size={13} className={busy ? 'animate-spin' : ''} /> {tr('Volver a detectar')}
          </button>
        }
      >
        {PROVIDER_IDS.map((a) => {
          const d = detection?.find((x) => x.agent === a);
          return (
            <AgentPath key={a} agent={a} detected={d?.path ?? null} version={d?.version ?? null} installed={d?.installed} />
          );
        })}
      </Card>
      <p className="settings-subhead">{tr('Cuentas')}</p>
      <AccountCard agent="claude" />
      <AccountCard agent="codex" />
      <GoogleAccountCard />
    </>
  );
}

// ---------- Modelos y contexto ----------

function ModelsSection() {
  const [summaries, setSummaries] = useSetting('claude.thinkingSummaries', true);
  return (
    <>
      <Header id="models" />
      <Card title={tr('Modelos predeterminados')}>
        <DefaultModel agent="claude" />
        <DefaultModel agent="codex" />
        <DefaultModel agent="google" />
      </Card>
      <Card title="Claude Code">
        <Field label={tr('Resúmenes de razonamiento')} hint={tr('Pide a Claude Code los resúmenes de pensamiento oficiales (showThinkingSummaries) solo en las sesiones que abre Duovra. Algunos modelos no los entregan; si no llegan, no se muestra nada.')}>
          <Switch label={tr('Resúmenes de razonamiento')} checked={summaries} onChange={setSummaries} />
        </Field>
      </Card>
      <ErrorBoundary area={tr('Contexto y memoria')} compact>
        <ContextSettings header={<p className="settings-subhead">{tr('Contexto y memoria')}</p>} />
      </ErrorBoundary>
      <Fold title={tr('Avanzado · Catálogo de modelos')} hint={tr('Todos los modelos que informa cada agente para la cuenta activa.')}>
        <p className="mb-1 mt-1 text-[12.5px] faint">{tr('Que un modelo aparezca aquí no garantiza que tu plan pueda usarlo: si el proveedor lo rechaza, verás el error en la conversación.')}</p>
        {RUNNABLE_IDS.map((a) => (
          <ErrorBoundary key={a} area={tr('los modelos de {agent}', { agent: AGENT_NAME[a] })} compact>
            <AgentModels agent={a} />
          </ErrorBoundary>
        ))}
      </Fold>
    </>
  );
}

// ---------- Herramientas y permisos ----------

function PermissionsSection() {
  return (
    <>
      <Header id="permissions" />
      <PermissionCards />
      <ErrorBoundary area={tr('Capacidades de los agentes')} compact>
        <AgentCapabilities />
      </ErrorBoundary>
    </>
  );
}

/** Permisos de ejecución de herramientas y terminal de cada agente (Flujo de trabajo). */
function PermissionCards() {
  const [approval, setApproval] = useSetting('codex.approvalPolicy', 'on-request');
  const [sandbox, setSandbox] = useSetting('codex.sandbox', 'workspace-write');
  const [perm, setPerm] = useSetting('claude.permissionMode', 'manual');
  const [googlePerm, setGooglePerm] = useSetting('google.permissionMode', 'acceptEdits');
  return (
    <>
      <Card title="Codex">
        <Field label={tr('Aprobaciones')} hint={tr('Cuándo pide Codex permiso antes de ejecutar comandos o salir del sandbox.')}>
          <Select label={tr('Política de aprobación')} value={approval} onChange={setApproval} options={[
            { value: 'untrusted', label: tr('Pedir para todo lo no confiable') },
            { value: 'on-request', label: tr('Cuando el modelo lo pida') },
            { value: 'never', label: tr('Nunca preguntar') },
          ]} />
        </Field>
        <Field label="Sandbox" hint={tr('Acceso de Codex al sistema de archivos durante los turnos.')}>
          <Select label="Sandbox" value={sandbox} onChange={setSandbox} options={[
            { value: 'read-only', label: tr('Solo lectura') },
            { value: 'workspace-write', label: tr('Escritura en el proyecto') },
            { value: 'danger-full-access', label: tr('Acceso completo (peligroso)') },
          ]} />
        </Field>
      </Card>
      <Card title="Claude Code">
        <Field label={tr('Modo de permisos')} hint={tr('Con «Manual», cada herramienta que lo requiera se aprueba desde la conversación.')}>
          <Select label={tr('Modo de permisos')} value={perm} onChange={setPerm} options={[
            { value: 'manual', label: tr('Manual (preguntar)') },
            { value: 'acceptEdits', label: tr('Aceptar ediciones') },
            { value: 'auto', label: tr('Automático de Claude Code') },
            { value: 'dontAsk', label: tr('No preguntar (denegar lo no permitido)') },
            { value: 'bypassPermissions', label: tr('Omitir permisos (peligroso)') },
          ]} />
        </Field>
      </Card>
      <Card title={tr('Nexo · {name}', { name: PROVIDERS.google.name })}>
        <Field label={tr('Perfil de permisos')} hint={tr('Antigravity CLI no pregunta en Duovra: lo que el perfil no permite se deniega y se muestra en la conversación.')}>
          <Select label={tr('Perfil de permisos')} value={googlePerm} onChange={setGooglePerm} options={[
            { value: 'readOnly', label: tr('Solo lectura') },
            { value: 'acceptEdits', label: tr('Aceptar ediciones (sin comandos)') },
            { value: 'auto', label: tr('Automático de Antigravity (peligroso)') },
          ]} />
        </Field>
      </Card>
    </>
  );
}

function AgentPath({ agent, detected, version, installed }: { agent: AgentId; detected: string | null; version: string | null; installed?: boolean }) {
  const [custom, setCustom] = useSetting<string>(`agents.${agent}.path`, '');
  const [draft, setDraft] = useState(custom);
  const updateInfo = useStore((s) => s.cliUpdates[agent]);
  const updating = useStore((s) => !!s.cliUpdating[agent]);
  const updateError = useStore((s) => s.cliUpdateErrors[agent]);
  const updateCli = useStore((s) => s.updateCli);
  const [copied, setCopied] = useState(false);
  return (
    <div className="setting-row items-start">
      <Mascot agent={agent} state="idle" size={34} animated={false} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
          {AGENT_NAME[agent]}
          {installed === undefined ? <Badge tone="neutral">{tr('Comprobando')}</Badge> : installed && version ? <Badge tone="ok">{version}</Badge> : installed ? <Badge tone="warn">{tr('No responde')}</Badge> : <Badge tone="error">{tr('No encontrado')}</Badge>}
          {updating ? (
            <Badge tone="neutral">{tr('Actualizando…')}</Badge>
          ) : installed && updateInfo?.updateAvailable && updateInfo.latestVersion ? (
            <button
              type="button"
              className="cli-diag-update"
              onClick={() => void updateCli(agent)}
              aria-label={tr('Actualizar {agent} a {version}', { agent: AGENT_NAME[agent], version: updateInfo.latestVersion })}
            >
              <span>{tr('Actualizar a {version}', { version: updateInfo.latestVersion })}</span>
            </button>
          ) : null}
        </div>
        <div className="mt-0.5 truncate font-mono text-[11.5px] faint">
          {detected ?? tr('No está en el PATH ni en las rutas habituales.')}
        </div>
        {updateError && (
          <div className="cli-diag-error mt-1.5" role="alert">
            <span className="cli-diag-error-text">{trBackend(updateError.message)}</span>
            {updateError.manualCommand && (
              <button
                type="button"
                className="cli-diag-copy"
                onClick={() => {
                  void navigator.clipboard.writeText(updateError.manualCommand!).then(
                    () => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); },
                    () => useStore.getState().toast(tr('No se pudo copiar el comando.'), 'error'),
                  );
                }}
              >
                <span>{copied ? tr('Copiado') : tr('Copiar comando')}</span>
              </button>
            )}
          </div>
        )}
        <div className="mt-2 flex gap-2">
          <input className="input" placeholder={tr('Ruta personalizada del ejecutable (opcional)')} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button className="btn" disabled={draft === custom} onClick={() => { setCustom(draft.trim()); void useStore.getState().refreshDetection(true); void useStore.getState().refreshCatalog(agent, true); }}>
            {tr('Aplicar')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- Modelos ----------

function AgentModels({ agent }: { agent: AgentId }) {
  const raw = useStore((s) => s.catalogs[agent]);
  const refresh = useStore((s) => s.refreshCatalog);
  // Defensa adicional: aunque el almacén ya normaliza, la vista no confía en la forma de los datos.
  const c = useMemo(() => (raw && raw !== 'loading' ? normalizeCatalog(raw) : raw), [raw]);
  const loading = c === 'loading' || !c;
  return (
    <Card
      title={<span className="flex items-center gap-2"><Mascot agent={agent} state="idle" size={24} animated={false} />{AGENT_NAME[agent]}</span>}
      actions={
        <button className="btn" disabled={loading} onClick={() => void refresh(agent, true)}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> {tr('Actualizar')}
        </button>
      }
    >
      {loading ? (
        <p className="py-2 text-[13px] muted">{tr('Consultando a {agent}…', { agent: AGENT_NAME[agent] })}</p>
      ) : 'error' in c ? (
        <div className="py-2">
          <p className="m-0 text-[13px]" style={{ color: 'var(--text-primary)' }}>{tr('No se pudo obtener el catálogo de {agent}.', { agent: AGENT_NAME[agent] })}</p>
          <p className="selectable mb-0 mt-1 text-[12.5px]" style={{ color: 'var(--danger)' }}>{c.error}</p>
        </div>
      ) : c.models.length === 0 ? (
        <p className="py-2 text-[13px] muted">{tr('{agent} no ha informado ningún modelo para esta cuenta. Pulsa «Actualizar» para volver a consultarlo.', { agent: AGENT_NAME[agent] })}</p>
      ) : (
        <>
          {c.models.map((m) => (
            <div key={m.id} className="setting-row model-row">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-[13.5px]" style={{ color: 'var(--text-primary)' }}>
                  {m.label}
                  {m.isDefault && <Badge tone="ok">{tr('Predeterminado')}</Badge>}
                  {m.alias && <Badge tone="neutral">{tr('Alias')}</Badge>}
                  {m.fast && <Badge tone="neutral">{tr('Rápido')}</Badge>}
                </div>
                <div className="selectable break-all font-mono text-[11.5px] faint">{m.id}{m.exact && m.exact !== m.id ? ` → ${m.exact}` : ''}</div>
                {m.description && <div className="mt-0.5 text-[12.5px] faint">{m.description}</div>}
              </div>
              <div className="model-efforts">
                {m.efforts.length ? (
                  m.efforts.map((e) => (
                    <span key={e} className="chip" data-default={e === m.defaultEffort || undefined}>{effortLabel(e)}</span>
                  ))
                ) : (
                  <span className="text-[12px] faint">{tr('Sin niveles de razonamiento informados')}</span>
                )}
              </div>
            </div>
          ))}
          <p className="mb-2 mt-2 text-[12px] faint">
            {tr('Fuente:')} {c.source}{c.version ? ' ' + tr('(versión {version})', { version: c.version }) : ''}
            {c.stale ? ' · ' + tr('datos desactualizados') : c.checkedAt ? ' · ' + fmtRelative(c.checkedAt) : ''}
            {c.skipped ? ' · ' + tr('{n} entradas sin identificador válido o duplicadas omitidas', { n: c.skipped }) : ''}
          </p>
        </>
      )}
    </Card>
  );
}

function AccountCard({ agent }: { agent: AgentId }) {
  const allAccounts = useStore((s) => s.accounts);
  const accounts = useMemo(() => allAccounts.filter((a) => a.agent === agent), [allAccounts, agent]);
  const setAccounts = useStore((s) => s.setAccounts);
  const active = useStore((s) => (s.settings[`accounts.active.${agent}`] as string | null | undefined) || null);
  const switching = useStore((s) => !!s.accountChanges[agent]);
  const [status, setStatus] = useState<Record<string, unknown> | { error: string } | null>(null);
  const reads = useRef(new RequestEpoch()).current;
  const operation = useRef(false);
  const activeSummary = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const toast = useStore((s) => s.toast);
  const selectedNow = () => useStore.getState().settings[`accounts.active.${agent}`] || null;

  const load = async () => {
    if (accountSelectionPending(agent)) return;
    const token = reads.begin();
    const current = () => reads.isCurrent(token) && selectedNow() === active && !accountSelectionPending(agent);
    setStatus(null);
    try {
      const result = await api.agentAccount(agent, active);
      if (current()) {
        setStatus(result);
        if (agent === 'claude') void useStore.getState().refreshCatalog('claude', true);
      }
    } catch (e) {
      if (current()) setStatus({ error: errorText(e) });
    } finally {
      reads.finish(token);
    }
  };
  useLayoutEffect(() => {
    setStatus(null);
    void load();
    return () => reads.invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, active, switching, reload]);

  const choose = async (id: string | null) => {
    if (operation.current || accountSelectionPending(agent) || id === selectedNow()) return;
    const trigger = document.activeElement;
    operation.current = true;
    setBusy(true);
    reads.invalidate();
    setStatus(null);
    try {
      await useStore.getState().setSetting(`accounts.active.${agent}`, id, true);
      // La alternativa activada deja la lista: el resumen estable es el destino de foco.
      requestAnimationFrame(() => activeSummary.current?.focus());
    } catch (e) {
      toast(tr('No se pudo guardar el ajuste: {error}', { error: errorText(e) }), 'error');
      setReload((n) => n + 1);
      requestAnimationFrame(() => { if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus(); });
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const add = async () => {
    const label = await promptDialog({ title: tr('Nueva cuenta de {agent}', { agent: AGENT_NAME[agent] }), body: tr('Ponle un nombre y elige después una carpeta vacía donde la CLI guardará su configuración.'), confirmLabel: tr('Elegir carpeta'), placeholder: tr('Trabajo, personal…') });
    if (!label) return;
    try {
      const dir = await api.pickAccountDir(tr('Carpeta de configuración de la cuenta'));
      if (!dir) return;
      const r = await api.addAccount(agent, label, dir);
      setAccounts(r.accounts);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const remove = async (id: string, label: string) => {
    if (!(await confirmDialog({ title: tr('¿Quitar «{label}»?', { label }), body: tr('Solo se quita de la aplicación. La carpeta y su configuración no se borran.'), confirmLabel: tr('Quitar cuenta'), danger: true }))) return;
    if (operation.current || accountSelectionPending(agent)) return;
    if (selectedNow() === id) {
      toast(tr('Selecciona otra cuenta antes de quitar la cuenta activa.'), 'error');
      return;
    }
    operation.current = true;
    setBusy(true);
    try {
      const r = await api.removeAccount(id);
      setAccounts(r.accounts);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const login = async () => {
    if (operation.current || accountSelectionPending(agent) || selectedNow() !== active) return;
    operation.current = true;
    setBusy(true);
    const label = accounts.find((account) => account.id === active)?.label ?? tr('Configuración predeterminada del usuario');
    try {
      const r = await api.startLogin(agent, active);
      if (selectedNow() !== active || accountSelectionPending(agent)) {
        toast(tr('La cuenta seleccionada ha cambiado. Comprueba la cuenta antes de continuar.'), 'error');
        return;
      }
      if (typeof r.authUrl === 'string') {
        await openUrl(r.authUrl);
        toast(tr('Completa el inicio de sesión de Codex para «{account}» en el navegador y pulsa «Comprobar» en esa cuenta.', { account: label }));
      } else toast(tr('Completa el inicio de sesión de Claude Code para «{account}» en la consola y pulsa «Comprobar» en esa cuenta.', { account: label }));
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  return (
    <Card
      title={<span className="flex items-center gap-2"><Mascot agent={agent} state="idle" size={24} animated={false} />{AGENT_NAME[agent]}</span>}
      actions={
        <>
          <button className="btn" disabled={busy || switching} onClick={() => void load()}><RefreshCw size={13} /> {tr('Comprobar')}</button>
          <button className="btn" disabled={busy || switching} onClick={() => void login()}><ExternalLink size={13} /> {tr('Iniciar sesión')}</button>
        </>
      }
    >
      <div ref={activeSummary} className="account-active" role="group" tabIndex={-1} aria-label={tr('Cuenta activa de {agent}: {account}', { agent: AGENT_NAME[agent], account: accounts.find((a) => a.id === active)?.label ?? tr('Configuración predeterminada del usuario') })}>
        <span className="account-active-label">{tr('Cuenta activa')}</span>
        <div className="account-active-identity">
          <strong>{accounts.find((a) => a.id === active)?.label ?? tr('Configuración predeterminada del usuario')}</strong>
          <span>{accounts.find((a) => a.id === active)?.configDir ?? defaultConfigDir(agent)}</span>
        </div>
      </div>
      <AccountStatus agent={agent} status={status} />
      <details className="account-management">
        <summary>{tr('Cambiar o gestionar cuentas')}</summary>
        <div className="mt-1 flex flex-col gap-1 pb-2">
          {!!active && <AccountOption label={tr('Configuración predeterminada del usuario')} sub={defaultConfigDir(agent)} disabled={busy || switching} onSelect={() => void choose(null)} />}
          {accounts.filter((a) => a.id !== active).map((a) => (
            <AccountOption key={a.id} label={a.label} sub={a.configDir ?? ''} disabled={busy || switching} onSelect={() => void choose(a.id)} onRemove={() => void remove(a.id, a.label)} />
          ))}
          <button className="btn mt-1 self-start" onClick={() => void add()}><Plus size={13} /> {tr('Añadir cuenta')}</button>
        </div>
      </details>
    </Card>
  );
}

export function AccountOption({ label, sub, disabled, onSelect, onRemove }: { label: string; sub: string; disabled?: boolean; onSelect: () => void; onRemove?: () => void }) {
  return (
    <div className="account-option">
      <button type="button" aria-label={tr('Activar cuenta «{account}»', { account: label })} className="flex min-w-0 flex-1 items-center gap-3 text-left" disabled={disabled} onClick={onSelect}>
        <span className="notice-link text-[12px]">{tr('Activar')}</span>
        <span className="min-w-0">
          <span className="block text-[13px]">{label}</span>
          <span className="block truncate font-mono text-[11px] faint">{sub}</span>
        </span>
      </button>
      {onRemove && (
        <button className="btn-icon" aria-label={tr('Quitar {name}', { name: label })} disabled={disabled} onClick={onRemove}>
          <Trash2 size={13} />
        </button>
      )}
    </div>
  );
}

function AccountStatus({ agent, status }: { agent: AgentId; status: Record<string, unknown> | { error: string } | null }) {
  if (!status) return <p className="text-[13px] muted">{tr('Comprobando…')}</p>;
  if ('error' in status && typeof status.error === 'string') return <p className="selectable text-[13px]" style={{ color: 'var(--danger)' }}>{status.error}</p>;
  if (agent === 'codex') {
    const acc = (status as Record<string, unknown>).account as { type?: string; email?: string; planType?: string } | null;
    return (
      <Field label={acc ? (acc.type === 'chatgpt' ? `ChatGPT ${acc.email ?? ''}` : tr('Clave de API de OpenAI')) : tr('Sin sesión iniciada')} hint={acc?.planType ? tr('Plan informado por Codex: {plan}', { plan: acc.planType }) : 'Codex App Server · account/read'}>
        <Badge tone={acc ? 'ok' : 'warn'}>{acc ? tr('Conectada') : tr('Desconectada')}</Badge>
      </Field>
    );
  }
  const st = (status as Record<string, unknown>).status as { loggedIn?: boolean; authMethod?: string; apiProvider?: string; email?: string; subscriptionType?: string } | undefined;
  const method = st?.authMethod;
  const label = !st?.loggedIn ? tr('Sin sesión iniciada') : method === 'claude.ai' || method === 'oauth' ? tr('Suscripción de Claude (inicio de sesión de Claude Code)') : method?.toLowerCase().includes('api') ? tr('Clave de API de Anthropic (facturación por uso)') : tr('Método: {method}', { method });
  return (
    <Field label={label} hint={[st?.email, st?.subscriptionType, st?.apiProvider && st.apiProvider !== 'firstParty' ? tr('Proveedor {provider}', { provider: st.apiProvider }) : null].filter(Boolean).join('  ') || 'claude auth status'}>
      <Badge tone={st?.loggedIn ? 'ok' : 'warn'}>{st?.loggedIn ? tr('Conectada') : tr('Desconectada')}</Badge>
    </Field>
  );
}

/** Google usa la sesión de Antigravity CLI del usuario: sin perfiles; solo estado y cuota. */
function GoogleAccountCard() {
  return (
    <Card title={<span className="flex items-center gap-2"><Mascot agent="google" state="idle" size={24} animated={false} />{AGENT_NAME.google}</span>}>
      <div className="account-active" role="group" aria-label={tr('Cuenta activa de {agent}: {account}', { agent: AGENT_NAME.google, account: tr('Sesión de Antigravity CLI') })}>
        <span className="account-active-label">{tr('Cuenta activa')}</span>
        <div className="account-active-identity">
          <strong>{tr('Sesión de Antigravity CLI')}</strong>
          <span>{tr('Inicia sesión ejecutando «agy» en una terminal.')}</span>
        </div>
      </div>
    </Card>
  );
}

// ---------- Uso y cuotas ----------

function GoogleQuota() {
  const q = useGoogleQuota();
  const summary = summarize(q.summary.windows, { now: Date.now(), loading: q.refreshing && !q.summary.windows.length, error: !!q.error });
  return (
    <div className="settings-provider-quota">
      <QuotaCard agent="google" summary={summary} refreshing={q.refreshing} onRefresh={q.refresh} error={q.error} note={q.note} />
    </div>
  );
}

function CodexQuota() {
  const active = useStore(s => (s.settings['accounts.active.codex'] as string | null | undefined) || null);
  const switching = useStore(s => !!s.accountChanges.codex);
  const quota = useQuota((s) => s.codex);
  const refresh = useQuota((s) => s.refreshCodex);
  useEffect(() => {
    const current = useQuota.getState().codex;
    if (!switching && !(current.accountId === active && (current.data || current.loading || current.error))) void refresh(active);
  }, [active, switching, refresh]);
  // Durante un cambio de cuenta no se reutiliza una lectura perteneciente a otra identidad.
  const data = quota.accountId === active && !switching ? quota.data : null;
  const windows = quota.accountId === active && !switching ? quota.windows.map(relabelWindow) : [];
  const plan = codexPlan(data);
  const summary = summarize(windows, { now: Date.now(), loading: switching || quota.loading, error: quota.accountId === active && !!quota.error });
  return (
    <div className="settings-provider-quota">
      <QuotaCard agent="codex" summary={summary} refreshing={quota.loading} refreshDisabled={switching} onRefresh={() => void forceQuotaRefresh('codex')}
        error={quota.accountId === active ? quota.error : null}
        note={!windows.length && data ? tr('Codex no informa ventanas de uso para esta cuenta.') : null}>
        {plan.credits && <p className="halo-note">
          {tr('créditos {value}', { value: plan.credits.hasCredits ? (plan.credits.balance ?? tr('sí')) : tr('no') })}
        </p>}
      </QuotaCard>
    </div>
  );
}

/** Última instantánea oficial de la cuenta activa; se actualiza sola y a demanda, sin enviar mensajes. */
function ClaudeQuota() {
  const { snapshot, stored, active: activeId, windows, summary, loading, note } = useClaudeQuota();
  const others = Object.entries(stored ?? {}).filter(([key]) => key !== (activeId ?? 'default'));
  return (
    <div className="settings-provider-quota">
      <QuotaCard agent="claude" summary={summary} refreshing={loading} onRefresh={() => void forceQuotaRefresh('claude')} note={note}>
        {!snapshot && <p className="halo-note">
          {tr('Claude Code comunica el uso de la suscripción al terminar cada respuesta. Aparecerá aquí después del primer turno con esta cuenta. Con una API key o un proveedor en la nube puede no comunicarse.')}
        </p>}
        {!!snapshot && !windows.length && <p className="halo-note">{tr('El último evento no incluía porcentajes de uso (estado: {status}).', { status: snapshot.status ?? tr('desconocido') })}</p>}
        {!windows.length && others.length > 0 && <p className="halo-note">{others.length === 1 ? tr('También hay datos de otra cuenta; se muestran al activarla.') : tr('También hay datos de {n} otras cuentas; se muestran al activarlas.', { n: others.length })}</p>}
      </QuotaCard>
    </div>
  );
}

// ---------- Apariencia ----------

/** Claves de Apariencia: «Restablecer» las devuelve a sus valores predeterminados. */
export const APPEARANCE_KEYS = [
  'appearance.intensity', 'appearance.animations', 'appearance.background', 'appearance.backdrop', 'ui.contrast',
  'appearance.hue', 'ui.density', 'ui.textScale', 'ui.readingSize',
  'appearance.fieldIntensity', 'appearance.ambient', 'appearance.mascots',
];

const rgb255 = ([r, g, b]: readonly number[]) => `rgb(${r} ${g} ${b})`;
/** Muestra de cada matiz: sus tres tonos en un disco, como en la selección anterior. */
const hueSwatch = (id: HueId) => {
  const [strong, hue, deep] = [HUES[id].strong, HUES[id].hue, HUES[id].deep].map(rgb255);
  return `conic-gradient(from 210deg, ${strong}, ${hue}, ${deep}, ${strong})`;
};
const hueOptions = () => HUE_IDS.map((id) => ({ value: id, label: hueLabel(id), swatch: hueSwatch(id) }));

/**
 * Apariencia en cuatro grupos (Interfaz, Fondo, Mascotas y Movimiento) más el acento. Cada control
 * modifica algo real: variables CSS, el zoom del WebView, la configuración del campo de luz o las
 * animaciones de las mascotas. Se guardan en los ajustes de Duovra (SQLite), nunca en las
 * configuraciones de Claude Code o Codex.
 */
function Appearance({ effectiveIntensity, onPeek }: { effectiveIntensity: Intensity; onPeek: () => void }) {
  const [backgroundReset, setBackgroundReset] = useState(0);
  const [intensity, setIntensity] = useSetting<'auto' | 'reduced' | 'balanced' | 'full'>('appearance.intensity', 'auto');
  const [animations, setAnimations] = useSetting('appearance.animations', true);
  const legacyContrast = useStore((st) => !Object.hasOwn(st.settings, 'ui.contrast') && st.settings['glass.contrast'] === 'high' ? 'high' : 'normal');
  const [contrast, setContrast] = useSetting<'normal' | 'high'>('ui.contrast', legacyContrast);
  const [hue, setHue] = useSetting<HueId>('appearance.hue', DEFAULT_HUE);
  const [density, setDensity] = useSetting<'compact' | 'normal' | 'spacious'>('ui.density', 'normal');
  const [textScale, setTextScale] = useSetting('ui.textScale', 1);
  const [reading, setReading] = useSetting<ReadingSize>('ui.readingSize', 'normal');
  const [mascots, setMascots] = useSetting<MascotMotion>('appearance.mascots', 'full');
  const [language, setLanguage] = useSetting<LanguagePref>(LANGUAGE_KEY, 'system');
  const setSetting = useStore((s) => s.setSetting);
  const [zoomCap, setZoomCap] = useState(maxZoom);
  useEffect(() => {
    const r = () => setZoomCap(maxZoom());
    window.addEventListener('resize', r);
    return () => window.removeEventListener('resize', r);
  }, []);
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reset = async () => {
    if (!(await confirmDialog({ title: tr('¿Restablecer la apariencia?'), body: tr('Se recuperan los valores predeterminados de interfaz, fondo, mascotas, movimiento y acento. Se descartan los cambios pendientes del fondo y se conservan los presets personales.'), confirmLabel: 'Restablecer' }))) return;
    try {
      await saveBackgroundPreferences((current) => ({ ...current, active: DEFAULT_BACKGROUND }));
    } catch (error) {
      useStore.getState().toast(tr('No se pudo restablecer el fondo. {error}', { error: errorText(error) }), 'error');
      return;
    }
    for (const k of APPEARANCE_KEYS) await setSetting(k, null);
    setBackgroundReset((count) => count + 1);
  };
  return (
    <>
      <Card title={tr('Idioma')}>
        <Field label={tr('Idioma de la interfaz')} hint={tr('Se aplica al instante. Las respuestas de los agentes, el código y las rutas no se traducen.')}>
          <Segmented id="language" value={asLanguagePref(language)} onChange={(v) => setLanguage(v as LanguagePref)} options={[
            { value: 'system', label: platform() === 'windows' ? tr('Idioma de Windows') : tr('Idioma del sistema') },
            { value: 'es', label: 'Español' },
            { value: 'en', label: 'English' },
          ]} />
        </Field>
      </Card>

      <BackgroundSettings key={backgroundReset} intensity={effectiveIntensity} onPeek={onPeek} />

      <Card title={tr('Interfaz')}>
        <Field label={tr('Densidad')} hint={tr('Espacio entre mensajes, actividad, filas y listas.')}>
          <Segmented id="density" value={density} onChange={setDensity} options={[
            { value: 'compact', label: tr('Compacta') },
            { value: 'normal', label: tr('Normal') },
            { value: 'spacious', label: tr('Amplia') },
          ]} />
        </Field>
        <Field label={tr('Texto de la conversación')} hint={tr('Tamaño de lectura de los mensajes, las respuestas y el compositor.')}>
          <Segmented id="reading-size" value={reading} onChange={setReading} options={readingOptions()} />
        </Field>
        <Field label={tr('Escala de la interfaz')} hint={textScale > zoomCap + 0.001 ? tr('Limitada al {pct} % mientras la ventana sea tan pequeña.', { pct: Math.round(zoomCap * 100) }) : tr('Escala toda la ventana por igual.')}>
          <Segmented id="text-scale" value={String(textScale)} onChange={(v) => setTextScale(Number(v))} options={[
            { value: '0.9', label: '90 %' },
            { value: '1', label: '100 %' },
            { value: '1.1', label: '110 %' },
            { value: '1.2', label: '120 %' },
          ]} />
        </Field>
        <Field label={tr('Contraste alto')} hint={tr('Refuerza bordes y aclara los textos secundarios.')}>
          <Switch label={tr('Contraste alto')} checked={contrast === 'high'} onChange={(on) => setContrast(on ? 'high' : 'normal')} />
        </Field>
      </Card>

      <Card title={tr('Acento')}>
        <Field label={tr('Color de acento')} hint={tr('Iconos, selección, foco, compositor y luz de los fondos integrados. Las imágenes conservan sus colores.')}>
          <Select label={tr('Color de acento')} className="hue-select" value={hue} onChange={(v) => setHue(v as HueId)} options={hueOptions()} />
        </Field>
      </Card>

      <Card title={tr('Mascotas')}>
        <Field label={tr('Animaciones de las mascotas')} hint={tr('Claude Code y Codex reaccionan a lo que hace cada agente. Discretas mantiene los gestos y suprime el movimiento continuo.')}>
          <Segmented id="mascots" value={mascots} onChange={setMascots} options={[
            { value: 'full', label: tr('Completas') },
            { value: 'subtle', label: tr('Discretas') },
            { value: 'off', label: tr('Desactivadas') },
          ]} />
        </Field>
      </Card>

      <Card title={tr('Movimiento')}>
        <Field label={tr('Animaciones')} hint={reduced ? (platform() === 'windows' ? tr('Windows pide reducir el movimiento: Duovra lo respeta siempre y usa transiciones mínimas.') : tr('El sistema pide reducir el movimiento: Duovra lo respeta siempre y usa transiciones mínimas.')) : tr('Desactivadas, Duovra usa transiciones mínimas, fondo quieto y mascotas en pose fija.')}>
          <Switch label={tr('Animaciones')} checked={animations} onChange={setAnimations} />
        </Field>
        <Field label={tr('Nivel de efectos')} hint={tr('Automático baja un nivel si el rendimiento medido cae de forma sostenida. Reducido equivale a la preferencia de movimiento reducido.')}>
          <Segmented id="intensity" value={intensity} onChange={setIntensity} options={[
            { value: 'auto', label: tr('Automático') },
            { value: 'reduced', label: tr('Reducido') },
            { value: 'balanced', label: tr('Equilibrado') },
            { value: 'full', label: tr('Completo') },
          ]} />
        </Field>
      </Card>
      <div className="settings-reset">
        <button className="btn" onClick={() => void reset()}><RotateCcw size={13} aria-hidden /> {tr('Restablecer la apariencia')}</button>
      </div>
    </>
  );
}

// ---------- General e interfaz ----------

function General({ effectiveIntensity, onPeek }: { effectiveIntensity: Intensity; onPeek: () => void }) {
  return (
    <>
      <Header id="general" />
      <StartupCard />
      <Appearance effectiveIntensity={effectiveIntensity} onPeek={onPeek} />
    </>
  );
}

function StartupCard() {
  const [startView, setStartView] = useSetting<'last' | 'projects'>('startup.view', 'last');
  const [restore, setRestore] = useSetting('startup.restoreConversation', true);
  return (
      <Card title={tr('Al abrir Duovra')}>
        <Field label={tr('Pantalla inicial')} hint={tr('Se aplica en el próximo inicio.')}>
          <Select label={tr('Pantalla inicial')} value={startView} onChange={(v) => setStartView(v as 'last' | 'projects')} options={[
            { value: 'last', label: tr('Última conversación') },
            { value: 'projects', label: tr('Proyectos y conversaciones') },
          ]} />
        </Field>
        <Field label={tr('Restaurar la última conversación')} hint={tr('Vuelve al proyecto y a la conversación que tenías abiertos. Desactivado, se abre el último proyecto sin seleccionar conversación.')}>
          <Switch label={tr('Restaurar la última conversación')} checked={restore} onChange={setRestore} />
        </Field>
      </Card>
  );
}

// ---------- Flujo de trabajo y Nexo ----------

/** Clave de la preferencia de enlaces: un clic normal en un enlace web lo abre en Workbench. */
export const LINKS_IN_WORKBENCH_KEY = 'links.openInWorkbench';

function AgentsSection() {
  const [agent, setAgent] = useSetting<AgentId>('defaults.agent', 'codex');
  const [enterSends, setEnterSends] = useSetting('composer.enterToSend', true);
  const [chatWidth, setChatWidth] = useSetting<'narrow' | 'normal' | 'wide'>('ui.chatWidth', 'normal');
  const [codeScale, setCodeScale] = useSetting('ui.codeScale', 1);
  const [worktreeDir, setWorktreeDir] = useSetting<string>('worktrees.location', '');
  return (
    <>
      <Header id="agents" />
      <Card title={tr('Conversaciones nuevas')}>
        <Field label={tr('Agente predeterminado')} hint={tr('Siempre puedes cambiarlo en el cuadro de escritura, mensaje a mensaje.')}>
          <Segmented id="def-agent" value={agent} onChange={setAgent} options={RUNNABLE_IDS.map((value) => ({ value, label: PROVIDERS[value].name }))} />
        </Field>
      </Card>
      <Card title={tr('Escritura y lectura')}>
        <Field label={tr('Enviar mensajes con')} hint={enterSends ? tr('Enter envía y Mayús+Enter añade una línea.') : tr('{keys} envía y Enter añade una línea.', { keys: withMod('Enter') })}>
          <Segmented id="enter-send" value={enterSends ? 'enter' : 'ctrl'} onChange={(v) => setEnterSends(v === 'enter')} options={[
            { value: 'enter', label: 'Enter' },
            { value: 'ctrl', label: withMod('Enter') },
          ]} />
        </Field>
        <Field label={tr('Anchura de la conversación')} hint={tr('Anchura máxima de la columna de mensajes y del compositor.')}>
          <Segmented id="chat-width" value={chatWidth} onChange={setChatWidth} options={[
            { value: 'narrow', label: tr('Estrecha') },
            { value: 'normal', label: tr('Normal') },
            { value: 'wide', label: tr('Amplia') },
          ]} />
        </Field>
        <Field label={tr('Tamaño del código')} hint={tr('Bloques de código y fragmentos dentro de las respuestas.')}>
          <Segmented id="code-scale" value={String(codeScale)} onChange={(v) => setCodeScale(Number(v))} options={[
            { value: '0.9', label: '90 %' },
            { value: '1', label: '100 %' },
            { value: '1.12', label: '112 %' },
            { value: '1.25', label: '125 %' },
          ]} />
        </Field>
      </Card>
      <SnippetSettings />
      <TaskNotices />
      <Card title="Worktrees">
        <Field label={tr('Ubicación de los worktrees')} hint={worktreeDir
          ? tr('Los nuevos worktrees se crean en {dir} › <repositorio> › <nombre>. Siempre puedes cambiarla al crear uno.', { dir: worktreeDir })
          : tr('Junto a cada repositorio, en «<repositorio>.worktrees», fuera de su árbol de archivos. Siempre puedes cambiarla al crear uno.')}>
          <div className="flex flex-wrap gap-2">
            <button className="btn" onClick={async () => {
              const picked = await openDialog({ directory: true, multiple: false, title: tr('Carpeta para los worktrees') });
              if (picked && !Array.isArray(picked)) setWorktreeDir(picked);
            }}>{tr('Elegir carpeta…')}</button>
            {worktreeDir && <button className="btn" onClick={() => setWorktreeDir('')}>{tr('Junto al repositorio')}</button>}
          </div>
        </Field>
      </Card>
    </>
  );
}

// ---------- Live Preview y navegador ----------

function PreviewSection() {
  const [linksInWorkbench, setLinksInWorkbench] = useSetting(LINKS_IN_WORKBENCH_KEY, true);
  const [stopServers, setStopServers] = useSetting(STOP_SERVER_SETTING, false);
  return (
    <>
      <Header id="preview" />
      <Card title={tr('Enlaces')}>
        <Field label={tr('Abrir enlaces en Workbench')} hint={tr('Un clic en un enlace web lo abre en la vista previa de Workbench. {mod}+clic, el clic central y las páginas de inicio de sesión se abren siempre en el navegador.', { mod: modLabel() })}>
          <Switch label={tr('Abrir enlaces en Workbench')} checked={linksInWorkbench !== false} onChange={setLinksInWorkbench} />
        </Field>
      </Card>
      <Card title={tr('Servidores de desarrollo')}>
        <Field label={tr('Detener el servidor automáticamente')} hint={tr('Al cerrar Live Preview o cambiar de proyecto, Duovra detiene el servidor que inició en ese espacio, con todos sus subprocesos. Los servidores que abriste fuera de Duovra no se tocan.')}>
          <Switch label={tr('Detener el servidor automáticamente')} checked={stopServers === true} onChange={setStopServers} />
        </Field>
      </Card>
    </>
  );
}

// ---------- Costes y cuotas ----------

function UsageSection() {
  const setView = useStore((s) => s.setView);
  return (
    <>
      <Header id="usage" />
      <Card title={tr('Cuota restante')}>
        <p className="settings-card-sub mt-1 text-[12.5px] faint">{tr('Se actualiza sola al terminar cada turno, al volver a Duovra y cada 45 s mientras la ventana está activa. Si una consulta falla se conserva el último valor válido.')}</p>
        <ClaudeQuota />
        <CodexQuota />
        <GoogleQuota />
      </Card>
      <Card title={tr('Coste de uso')}>
        <Field label={tr('Estadísticas')} hint={tr('Coste real con caché por proveedor, modelo y proyecto, con su evolución diaria.')}>
          <button className="btn" onClick={() => setView('stats')}><ChartNoAxesCombined size={13} aria-hidden /> {tr('Abrir estadísticas')}</button>
        </Field>
      </Card>
    </>
  );
}

// ---------- Atajos de teclado ----------

function ShortcutsSection() {
  const enterSends = useStore((s) => s.settings['composer.enterToSend'] !== false);
  return (
    <>
      <Header id="shortcuts" />
      <ShortcutList />
      <Card title={tr('Cuadro de escritura')}>
        <div className="kbd-list">
          {([[tr('Enviar mensaje'), enterSends ? 'Enter' : withMod('Enter')], [tr('Nueva línea'), enterSends ? tr('Mayús+Enter') : 'Enter'],
            [tr('Durante un turno: acción elegida en el compositor'), enterSends ? 'Enter' : withMod('Enter')],
            ...(enterSends ? [[tr('Durante un turno: la contraria (encolar o redirigir)'), withMod('Enter')]] : []),
            [tr('Escribir en el turno de Codex sin cortarlo'), 'Alt+Enter'],
            [tr('Pegar texto largo en línea (sin adjuntarlo)'), composerShortcutLabel('pasteInline')],
            [tr('Editar el último mensaje de la cola'), composerShortcutLabel('queueRecall')],
            [tr('Adelantar y enviar ya el primero de la cola (Codex)'), composerShortcutLabel('queuePromote')]] as [string, string][]).map(([label, keys]) => (
            <div key={label}><span>{label}</span><span className="kbd">{keys}</span></div>
          ))}
        </div>
        <p className="settings-card-sub mt-2 text-[12.5px] faint">{tr('Cambia la tecla de envío en Agentes y sesiones › Escritura y lectura.')}</p>
      </Card>
    </>
  );
}

// ---------- Avisos de tareas ----------

function TaskNotices() {
  const [toast, setToast] = useSetting('notify.taskToast', true);
  const [attention, setAttention] = useSetting('notify.taskAttention', true);
  const [native, setNative] = useSetting('notify.native', true);
  const [sound, setSound] = useSetting(SOUND_SETTING, false);
  return (
    <>
      <Card title={tr('Avisos de tareas')}>
        <Field label={tr('Aviso al terminar una tarea')} hint={tr('Mensaje dentro de Duovra cuando un agente termina en una conversación que no estás viendo.')}>
          <Switch label={tr('Aviso al terminar una tarea')} checked={toast} onChange={setToast} />
        </Field>
        <Field label={tr('Resaltar en la barra de tareas')} hint={tr('Si Duovra está en segundo plano, su icono parpadea en la barra de tareas de Windows al terminar una tarea.')}>
          <Switch label={tr('Resaltar en la barra de tareas')} checked={attention} onChange={setAttention} />
        </Field>
        <Field label={tr('Notificaciones de Windows')} hint={tr('Aviso del sistema cuando un agente termina, falla o necesita tu autorización mientras miras otra conversación. Pulsarlo abre esa conversación. No incluye prompts ni respuestas, y Windows puede silenciarlas desde su configuración.')}>
          <Switch label={tr('Notificaciones de Windows')} checked={native} onChange={setNative} />
        </Field>
        <Field label={tr('Aviso sonoro')} hint={tr('Un tono breve cuando un agente termina o pide tu autorización mientras Duovra está en segundo plano. Se genera en la propia aplicación, sin archivos de audio.')}>
          <div className="flex items-center gap-2">
            <button type="button" className="btn" onClick={() => playChime('finished')}>{tr('Probar')}</button>
            {/* Activarlo es un gesto del usuario: el contexto de audio queda desbloqueado y se oye el tono. */}
            <Switch label={tr('Aviso sonoro')} checked={sound} onChange={(on) => { setSound(on); if (on) playChime('finished'); }} />
          </div>
        </Field>
      </Card>
    </>
  );
}

// ---------- Privacidad, datos y sistema ----------

function DataFeature({ icon, title, status, action, children }: { icon: ReactNode; title: string; status: string; action: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <section className="data-feature">
    <div className="data-feature-row">{icon}<div><strong>{title}</strong><p>{status}</p></div><button type="button" className="btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{action}</button></div>
    {open && <div id={id} className="data-feature-content">{children}</div>}
  </section>;
}

function DataSection() {
  const { info, open } = useDistribution();
  const telemetry = useTelemetryStatus();
  const detection = useStore((s) => s.detection);
  const toast = useStore((s) => s.toast);
  const [dataDir, setDataDir] = useState<string>();
  useEffect(() => {
    void import('@tauri-apps/api/path')
      .then(({ appDataDir }) => appDataDir())
      .then(setDataDir, () => setDataDir(undefined));
  }, []);
  const webview = /Edg\/([\d.]+)/.exec(navigator.userAgent)?.[1];
  const agents = PROVIDER_IDS.map((a) => {
    const d = detection?.find((x) => x.agent === a);
    return { agent: a, state: !detection ? tr('Comprobando') : d?.installed && d.version ? d.version : d?.installed ? tr('No responde') : tr('No encontrado'), ok: !!(d?.installed && d.version) };
  });
  const diagnostic = [
    `Duovra ${info?.version ?? '?'}`,
    `Sistema: ${info?.platform ?? '?'}`,
    `WebView2: ${webview ?? 'desconocido'}`,
    `Canal de actualización: ${info?.updaterEnabled ? 'configurado' : 'no configurado'}`,
    `Servicio de reportes: ${info?.reportingEnabled ? 'configurado' : 'no configurado'}`,
    ...agents.map((a) => `${AGENT_NAME[a.agent]}: ${a.state}`),
  ].join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(diagnostic);
      toast(tr('Diagnóstico copiado. No incluye rutas, conversaciones ni credenciales.'));
    } catch {
      toast(tr('No se pudo copiar el diagnóstico.'), 'error');
    }
  };
  return (
    <>
      <Header id="data" />
      <UpdateSettings />
      <Card title={tr('Datos y privacidad')}>
        <DataFeature icon={<Activity size={17} aria-hidden />} title={tr('Estadísticas de uso')} status={telemetryStateLabel(telemetry)} action={tr('Configurar')}><TelemetryPrivacyCard /></DataFeature>
        <DataFeature icon={<Database size={17} aria-hidden />} title={tr('Copias de seguridad')} status={tr('Almacenamiento local')} action={tr('Gestionar')}><BackupCard /></DataFeature>
        <DataFeature icon={<FolderOpen size={17} aria-hidden />} title={tr('Datos')} status={tr('Almacenamiento local')} action={tr('Ver ubicación')}>
      <Card>
        <Field label={tr('Ubicación de los datos')} hint={tr('Proyectos, conversaciones, borradores y ajustes (studio.sqlite3). Se conservan al actualizar o desinstalar, salvo que lo elijas en el desinstalador.')}>
          <span className="mono-path selectable">{dataDir ?? '…'}</span>
          <button className="btn-icon" aria-label={tr('Mostrar en el Explorador')} disabled={!dataDir} onClick={() => dataDir && void revealItemInDir(dataDir).catch((e) => toast(errorText(e), 'error'))}>
            <FolderOpen size={14} />
          </button>
        </Field>
      </Card>
      </DataFeature>
      </Card>
      <Card title={tr('Diagnóstico y soporte')}>
      <DataFeature icon={<Activity size={17} aria-hidden />} title={tr('Diagnóstico')} status={tr('Registro técnico')} action={tr('Ver registro')}>
      <Card actions={<button className="btn" onClick={() => void copy()}><Copy size={13} /> {tr('Copiar diagnóstico')}</button>}>
        <Field label={tr('Versión instalada')}><span className="tabular-nums text-[13.5px]" style={{ color: 'var(--text-strong)' }}>{info?.version ?? '…'}</span></Field>
        <Field label={tr('Sistema')}><span className="text-[13px] muted">{info?.platform ?? '…'}</span></Field>
        <Field label="WebView2"><span className="tabular-nums text-[13px] muted">{webview ?? tr('Desconocido')}</span></Field>
        <Field label={tr('Servicio de reportes')} hint={info?.reportingEnabled ? undefined : tr('Esta compilación no incluye la dirección del servicio de envío.')}>
          <Badge tone={info?.reportingEnabled ? 'ok' : 'neutral'}>{info?.reportingEnabled ? tr('Configurado') : tr('No configurado')}</Badge>
        </Field>
        {agents.map((a) => (
          <Field key={a.agent} label={<span className="flex items-center gap-2"><Mascot agent={a.agent} state="idle" size={20} animated={false} />{AGENT_NAME[a.agent]}</span>}>
            <Badge tone={a.ok ? 'ok' : detection ? 'warn' : 'neutral'}>{a.state}</Badge>
          </Field>
        ))}
      </Card>
      <PerformanceCard />
      </DataFeature>
      <div className="data-feature-row"><MessagesSquare size={17} aria-hidden /><div><strong>{tr('Reportar un problema')}</strong><p>{tr('Envío con autorización')}</p></div><button type="button" className="btn" onClick={() => open('report')}>{tr('Crear reporte')}</button></div>
      <DataFeature icon={<BookMarked size={17} aria-hidden />} title={tr('Documentación y licencia')} status="MIT" action={tr('Consultar')}>
      <Card title={tr('Documentación y licencia')}>
        <p className="settings-card-sub mt-2 text-[12.5px] faint">{tr('Duovra es software libre con licencia MIT. Claude Code y Codex son productos de sus respectivos proveedores y tienen sus propias condiciones.')}</p>
        <div className="link-row">
          <button className="btn" onClick={() => void openUrl(`${REPO}#readme`)}><ExternalLink size={13} /> {tr('Documentación')}</button>
          <button className="btn" onClick={() => void openUrl(`${REPO}/blob/main/CHANGELOG.md`)}><ExternalLink size={13} /> {tr('Historial de cambios')}</button>
          <button className="btn" onClick={() => void openUrl(`${REPO}/blob/main/LICENSE`)}><ExternalLink size={13} /> {tr('Licencia MIT')}</button>
          <button className="btn" onClick={() => void openUrl(REPO)}><ExternalLink size={13} /> {tr('Código fuente')}</button>
        </div>
      </Card>
      </DataFeature>
      </Card>
    </>
  );
}


/**
 * Copias de seguridad de los datos personales. La restauración se valida antes de cambiar nada,
 * requiere confirmación y se aplica al reiniciar Duovra (con una copia previa del estado actual).
 */
function BackupCard() {
  const toast = useStore((s) => s.toast);
  const flushDrafts = useStore((s) => s.flushDrafts);
  const [busy, setBusy] = useState<'create' | 'restore' | null>(null);
  const create = async () => {
    setBusy('create');
    try {
      await flushDrafts();
      const path = await api.backupCreate();
      if (path) toast(tr('Copia de seguridad guardada como «{file}».', { file: path.split(/[\/]/).pop() }));
    } catch (error) {
      toast(errorText(error), 'error');
    } finally {
      setBusy(null);
    }
  };
  const restore = async () => {
    setBusy('restore');
    try {
      await flushDrafts();
      const summary = await api.backupPickRestore();
      if (!summary) return;
      const confirmed = await confirmDialog({
        title: tr('¿Restaurar esta copia de seguridad?'),
        body: restoreConfirmBody(summary),
        confirmLabel: tr('Restaurar y reiniciar'),
        danger: true,
      });
      if (confirmed) await api.backupConfirmRestore();
    } catch (error) {
      toast(errorText(error), 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card title={tr('Copias de seguridad')}>
      <Field label={tr('Crear copia')} hint={tr('Guarda en un archivo .duovra tus proyectos, conversaciones, mensajes, borradores, preferencias y fondos personalizados. No incluye las carpetas de código ni las credenciales de Claude Code y Codex.')}>
        <button className="btn" disabled={busy !== null} onClick={() => void create()}><Download size={13} /> {tr('Crear copia de seguridad…')}</button>
      </Field>
      <Field label={tr('Restaurar copia')} hint={tr('Valida el archivo y muestra su contenido antes de cambiar nada. Duovra guarda antes el estado actual y se reinicia para aplicar la copia.')}>
        <button className="btn" disabled={busy !== null} onClick={() => void restore()}><RotateCcw size={13} /> {tr('Restaurar copia…')}</button>
      </Field>
      <p className="mb-0 mt-2 text-[12.5px] faint">{tr('Incluye los bots con su configuración, SOUL y memoria, pero no los archivos de sus carpetas: cópialos aparte si los necesitas.')}</p>
    </Card>
  );
}

function PerformanceCard() {
  const [fps, setFps] = useState(perfState.lastFps);
  useEffect(() => {
    const t = setInterval(() => setFps(perfState.lastFps), 2000);
    return () => clearInterval(t);
  }, []);
  return (
    <Card title={tr('Rendimiento medido')}>
      <Field label={tr('Fotogramas por segundo')} hint={tr('Muestra de 2 s tomada periódicamente en esta ventana (WebView2).')}>
        <span className="tabular-nums text-[14px]" style={{ color: 'var(--text-strong)' }}>{fps ? `${fps} fps` : 'Midiendo…'}</span>
      </Field>
      <Field label={tr('Nivel automático actual')} hint={tr('Se usa con la intensidad visual en «Automática».')}>
        <span className="text-[13px] muted">{{ reduced: 'Reducida', balanced: 'Equilibrada', full: 'Completa' }[perfState.autoLevel]}</span>
      </Field>
    </Card>
  );
}
