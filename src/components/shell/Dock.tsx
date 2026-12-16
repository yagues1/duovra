import { ChartNoAxesCombined, CircleHelp, Command, Bug, MessageCircle, PanelLeft, Settings, Sparkles } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { botsNeedingYou, useBots } from '../../state/bots';
import { useLayout } from '../../hooks/useLayout';
import { besideDock } from '../activity/ActivityCenter';
import { UpdateDockButton, useDistribution } from '../distribution/Distribution';
import { SupportLink } from '../sidebar/SupportLink';
import { Popover, MenuItem } from '../ui/Popover';
import { PALETTE_ID, shortcutLabel } from '../../lib/actions';
import { tr, useTr } from '../../i18n';
import { QuotaOrbs } from './HaloQuota';

/**
 * Dock global (1.0.15 · propuesta «Barra B»). Cápsula vertical de 56 px, siempre visible y sin
 * expansión, con los accesos globales que ya existían en Duovra: arriba la navegación entre
 * secciones, en medio las herramientas y abajo las cuotas (orbes Halo), la ayuda y Ajustes. La barra
 * de conversaciones queda solo para conversaciones y se oculta aparte con el primer botón (Ctrl+B, ⌘B en macOS).
 */
/** Secciones de Ajustes con acceso propio en el Dock: «Ajustes» no reabre en ellas. */

export function Dock({ openPalette }: { openPalette: () => void }) {
  useTr();
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const collapsed = useStore((s) => s.settings['ui.sidebarCollapsed'] === true);
  const setSetting = useStore((s) => s.setSetting);
  const drawer = useStore((s) => s.navDrawer);
  const setDrawer = useStore((s) => s.setNavDrawer);
  const waiting = useWaitingCount();
  const botsWaiting = useBots(botsNeedingYou);
  const { compactNav } = useLayout();
  const navShown = compactNav ? drawer : !collapsed;
  const toggleNav = () => (compactNav ? setDrawer(!drawer) : void setSetting('ui.sidebarCollapsed', !collapsed));
  const navLabel = navShown ? tr('Ocultar conversaciones') : tr('Mostrar conversaciones');

  return (
    <nav className="dock" aria-label={tr('Navegación global')}>
      <div className="dock-scroll">
        <button type="button" id="conversation-nav-toggle" className="dock-btn" aria-pressed={navShown} aria-label={navLabel} onClick={toggleNav}>
          <PanelLeft size={20} strokeWidth={1.6} aria-hidden />
          {!navShown && waiting > 0 && <span className="dock-wait" aria-hidden />}
          {!navShown && waiting > 0 && <span className="sr-only">{waiting === 1 ? tr('1 conversación espera tu respuesta') : tr('{n} conversaciones esperan tu respuesta', { n: waiting })}</span>}
        </button>
        <span className="dock-sep" aria-hidden />
        <DockLink label={tr('Conversación')} current={view === 'chat' && !settingsOpen} onClick={() => setView('chat')}>
          <MessageCircle size={20} strokeWidth={1.6} aria-hidden />
        </DockLink>
        <DockLink label={tr('Bots')} current={view === 'bots' && !settingsOpen} onClick={() => setView('bots')}>
          <BuddyDockIcon />
          {botsWaiting > 0 && <span className="dock-wait" aria-hidden />}
        </DockLink>
        {botsWaiting > 0 && <span className="sr-only" role="status">{botsWaiting === 1 ? tr('1 bot te necesita') : tr('{n} bots te necesitan', { n: botsWaiting })}</span>}
        <DockLink label={tr('Estadísticas')} current={view === 'stats' && !settingsOpen} onClick={() => setView('stats')}>
          <ChartNoAxesCombined size={20} strokeWidth={1.6} aria-hidden />
        </DockLink>
      </div>

      <div className="dock-foot">
        <QuotaOrbs />
        <span className="dock-sep" aria-hidden />
        <UpdateDockButton />
        <SupportLink />
        <HelpMenu openPalette={openPalette} />
        <DockLink label={tr('Ajustes')} current={settingsOpen} onClick={() => setView('settings')}>
          <Settings size={20} strokeWidth={1.6} aria-hidden />
        </DockLink>
      </div>
    </nav>
  );
}

function DockLink({ label, current, onClick, children }: { label: string; current: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="dock-btn" aria-label={label}
      aria-current={current ? 'page' : undefined} data-active={current || undefined} onClick={onClick}>
      {children}
    </button>
  );
}

/** Icono amable de Bots coherente con el trazo 1.6 del resto del Dock. */
function BuddyDockIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.2v2.1" />
      <circle cx="12" cy="2.6" r="0.8" fill="currentColor" stroke="none" />
      <path d="M5 13.4C5 8.8 8 5.5 12 5.5s7 3.3 7 7.9c0 3.7-2.6 6.1-7 6.1s-7-2.4-7-6.1Z" />
      <circle cx="9.6" cy="12.4" r="1" fill="currentColor" stroke="none" />
      <circle cx="14.4" cy="12.4" r="1" fill="currentColor" stroke="none" />
      <path d="M10.2 15.2q1.8 1.3 3.6 0" />
    </svg>
  );
}

/** Ayuda: la paleta de comandos (con sus atajos), las Novedades (1.0.19) y el reporte de errores. */
function HelpMenu({ openPalette }: { openPalette: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { open: openModal } = useDistribution();
  const point = useMemo(() => (open ? besideDock(ref.current, 'bottom') : undefined), [open]);
  const label = tr('Ayuda');
  return (
    <>
      <button ref={ref} type="button" className="dock-btn" aria-label={label}
        aria-haspopup="menu" aria-expanded={open} data-active={open || undefined} onClick={() => setOpen((o) => !o)}>
        <CircleHelp size={20} strokeWidth={1.6} aria-hidden />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref.current} point={point} width={244} ariaLabel={label}>
        <MenuItem icon={<Command size={14} />} label={tr('Paleta de comandos')} hint={shortcutLabel(PALETTE_ID)}
          onSelect={() => { setOpen(false); openPalette(); }} />
        <MenuItem icon={<Sparkles size={14} />} label={tr('Novedades')} onSelect={() => { setOpen(false); useStore.getState().setView('news'); }} />
        <MenuItem icon={<Bug size={14} />} label={tr('Reportar un error')} onSelect={() => { setOpen(false); openModal('report'); }} />
      </Popover>
    </>
  );
}

/** Conversaciones que esperan al usuario: el Dock lo indica cuando la barra de conversaciones está oculta. */
function useWaitingCount() {
  const pending = useStore((s) => s.pendingInteractions);
  const runs = useStore((s) => s.runs);
  return useMemo(() => {
    const out = new Set<string>();
    for (const [id, n] of Object.entries(pending)) if (n > 0) out.add(id);
    for (const [id, run] of Object.entries(runs)) if (run.approvals.length) out.add(id);
    return out.size;
  }, [pending, runs]);
}
