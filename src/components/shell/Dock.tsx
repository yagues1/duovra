import { ChartNoAxesCombined, CircleHelp, Command, Bug, MessageCircle, PanelLeft, Settings, Sparkles } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { useLayout } from '../../hooks/useLayout';
import { besideDock } from '../activity/ActivityCenter';
import { UpdateDockButton, useDistribution } from '../distribution/Distribution';
import { SupportLink } from '../sidebar/SupportLink';
import { Popover, MenuItem } from '../ui/Popover';
import { paletteShortcut } from '../../lib/actions';
import { tr, useTr } from '../../i18n';
import { QuotaOrbs } from './HaloQuota';

/**
 * Dock global (1.0.15 · propuesta «Barra B»). Cápsula vertical de 56 px, siempre visible y sin
 * expansión, con los accesos globales que ya existían en Duovra: arriba la navegación entre
 * secciones, en medio las herramientas y abajo las cuotas (orbes Halo), la ayuda y Ajustes. La barra
 * de conversaciones queda solo para conversaciones y se oculta aparte con el primer botón (Ctrl+B).
 */
/** Secciones de Ajustes con acceso propio en el Dock: «Ajustes» no reabre en ellas. */
const OWN_ACCESS: string[] = ['statistics'];

export function Dock({ openPalette }: { openPalette: () => void }) {
  useTr();
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const section = useStore((s) => s.settingsSection);
  const collapsed = useStore((s) => s.settings['ui.sidebarCollapsed'] === true);
  const setSetting = useStore((s) => s.setSetting);
  const drawer = useStore((s) => s.navDrawer);
  const setDrawer = useStore((s) => s.setNavDrawer);
  const waiting = useWaitingCount();
  const { compactNav } = useLayout();
  const navShown = compactNav ? drawer : !collapsed;
  const toggleNav = () => (compactNav ? setDrawer(!drawer) : void setSetting('ui.sidebarCollapsed', !collapsed));
  const navLabel = navShown ? tr('Ocultar conversaciones') : tr('Mostrar conversaciones');
  const inSettings = (id: string) => settingsOpen && section === id;

  return (
    <nav className="dock" aria-label={tr('Navegación global')}>
      <div className="dock-scroll">
        <button type="button" id="conversation-nav-toggle" className="dock-btn" aria-pressed={navShown} aria-label={navLabel} data-tip={`${navLabel} (Ctrl+B)`} data-tip-side="right" onClick={toggleNav}>
          <PanelLeft size={20} strokeWidth={1.6} aria-hidden />
          {!navShown && waiting > 0 && <span className="dock-wait" aria-hidden />}
          {!navShown && waiting > 0 && <span className="sr-only">{waiting === 1 ? tr('1 conversación espera tu respuesta') : tr('{n} conversaciones esperan tu respuesta', { n: waiting })}</span>}
        </button>
        <span className="dock-sep" aria-hidden />
        <DockLink label={tr('Conversación')} current={view === 'chat' && !settingsOpen} onClick={() => setView('chat')}>
          <MessageCircle size={20} strokeWidth={1.6} aria-hidden />
        </DockLink>
        <DockLink label={tr('Estadísticas')} current={inSettings('statistics')} onClick={() => setView('settings', 'statistics')}>
          <ChartNoAxesCombined size={20} strokeWidth={1.6} aria-hidden />
        </DockLink>
      </div>

      <div className="dock-foot">
        <QuotaOrbs />
        <span className="dock-sep" aria-hidden />
        <UpdateDockButton />
        <SupportLink />
        <HelpMenu openPalette={openPalette} />
        <DockLink label={tr('Ajustes')} shortcut="Ctrl+," current={settingsOpen && !OWN_ACCESS.includes(section)} onClick={() => setView('settings', OWN_ACCESS.includes(section) ? 'appearance' : undefined)}>
          <Settings size={20} strokeWidth={1.6} aria-hidden />
        </DockLink>
      </div>
    </nav>
  );
}

function DockLink({ label, shortcut, current, onClick, children }: { label: string; shortcut?: string; current: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="dock-btn" aria-label={label} data-tip={shortcut ? `${label} (${shortcut})` : label} data-tip-side="right"
      aria-current={current ? 'page' : undefined} data-active={current || undefined} onClick={onClick}>
      {children}
    </button>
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
      <button ref={ref} type="button" className="dock-btn" aria-label={label} data-tip={label} data-tip-side="right"
        aria-haspopup="menu" aria-expanded={open} data-active={open || undefined} onClick={() => setOpen((o) => !o)}>
        <CircleHelp size={20} strokeWidth={1.6} aria-hidden />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref.current} point={point} width={244} ariaLabel={label}>
        <MenuItem icon={<Command size={14} />} label={tr('Paleta de comandos')} hint={paletteShortcut.label}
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
