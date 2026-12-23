import { ArrowUp, ChevronDown, CornerDownRight, ListPlus } from 'lucide-react';
import { useId, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AGENT_NAME } from '../../lib/format';
import { isMac, withMod } from '../../lib/platform';
import type { AgentId } from '../../lib/types';
import { tr } from '../../i18n';
import { MenuItem, MenuLabel, MenuSeparator, Popover } from '../ui/Popover';
import { alternativeMode, type Block, type DuringRun, type PrimaryAction, type RunModes } from './primaryAction';

const ICON: Record<DuringRun, LucideIcon> = { redirect: CornerDownRight, queue: ListPlus, steer: ArrowUp };
export const modeLabel = (mode: DuringRun) => (mode === 'redirect' ? tr('Redirigir') : mode === 'queue' ? tr('Encolar') : tr('Enviar ya'));

/** Motivo, en una línea, de que redirigir o intervenir no esté disponible. */
export function blockReason(block: Block, mode: DuringRun, agent: AgentId): string {
  switch (block) {
    case 'provider': return mode === 'steer' ? tr('{agent} no admite mensajes dentro del turno', { agent: AGENT_NAME[agent] })
      : tr('{agent} no admite redirigir: encola o detén el turno', { agent: AGENT_NAME[agent] });
    case 'queue': return tr('Revisa antes los encargos marcados en la cola');
    case 'saving': return tr('Se está guardando el resultado del turno');
    case 'agent': return tr('Elige Codex para escribir en su turno');
    case 'approval': return tr('Responde antes a la autorización pendiente');
    case 'stopping': return tr('El turno se está deteniendo');
    case 'starting': return tr('El turno todavía no admite mensajes');
  }
}

const NOTE: Record<DuringRun, () => string> = {
  redirect: () => tr('Detiene el turno y envía este mensaje'),
  queue: () => tr('Lo envía cuando termine el turno'),
  steer: () => tr('Entra en el turno de Codex sin cortarlo'),
};

/** Atajo real de cada opción con la tecla de envío elegida en Ajustes; `null` si no tiene. */
export function modeKeys(mode: DuringRun, main: DuringRun, enterSends: boolean): string | null {
  if (mode === main) return enterSends ? 'Enter' : withMod('Enter');
  if (mode === 'steer') return 'Alt+Enter';
  return enterSends && mode === alternativeMode(main) ? withMod('Enter') : null;
}

export interface SendControlProps {
  /** Acción de envío; `null` si no hay nada que enviar durante un turno. */
  primary: { action: PrimaryAction; disabled: boolean } | null;
  /** Nombre accesible de Enviar cuando no es un mensaje corriente (comando, cambios de un plan…). */
  sendLabel: string;
  /** Turno activo de la conversación. `mode`: lo que hará la tecla de envío, ya resuelto con `effectiveMode`. */
  run: { agent: AgentId; stopping: boolean; saving: boolean; modes: RunModes; mode: DuringRun } | null;
  enterSends: boolean;
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  onSend: () => void;
  onStop: () => void;
  onMode: (mode: DuringRun) => void;
}

/** Icono de parada: el mismo cuadrado redondeado en todos los compositores. */
export const StopIcon = () => <svg className="stop-icon" width={12} height={12} viewBox="0 0 12 12" aria-hidden><rect x="1" y="1" width="10" height="10" rx="2.6" fill="currentColor" /></svg>;

/**
 * Control de envío (1.0.38): un solo botón. En reposo, Enviar. Con un turno en marcha es Detener (solo el icono) y,
 * al escribir, el mismo elemento se transforma en la acción elegida y gana una flecha para cambiarla. Al vaciar el
 * texto vuelve a ser Detener; con texto se detiene con Escape o desde el menú de la flecha.
 */
export function SendControl({ primary, sendLabel, run, enterSends, menuOpen, onMenu, onSend, onStop, onMode }: SendControlProps) {
  const more = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  if (!run) {
    return (
      <div className="send-control" role="group" aria-label={tr('Envío')}>
        {primary && (
          <button type="button" className="send-btn" data-action={primary.action} disabled={primary.disabled} onClick={onSend} aria-label={sendLabel}>
            <ArrowUp size={17} strokeWidth={2.2} aria-hidden />
          </button>
        )}
      </div>
    );
  }

  const ending = run.stopping || run.saving;
  // La respuesta a un plan se envía igual que en reposo: sin acciones entre las que elegir.
  const reply = primary?.action === 'send' && !primary.disabled;
  const split = primary && primary.action !== 'send' ? { mode: primary.action, disabled: primary.disabled } : null;
  const state = split ? split.mode : reply ? 'send' : 'stop';
  const stop = state === 'stop';
  const open = menuOpen && !!split;
  const shown = split?.mode ?? run.mode;
  const MainIcon = reply ? ArrowUp : ICON[shown];
  const stopLabel = run.saving ? tr('Guardando resultado…') : run.stopping ? tr('Deteniendo…') : tr('Detener la ejecución');
  const options: DuringRun[] = run.modes.offersSteer ? ['redirect', 'queue', 'steer'] : ['redirect', 'queue'];
  const sendKeys = enterSends ? 'Enter' : isMac() ? 'Meta+Enter' : 'Control+Enter';

  return (
    <div className="send-control" role="group" aria-label={tr('Envío')}>
      <div className="send-split" data-mode={state} data-disabled={split?.disabled || undefined} data-ending={(stop && ending) || undefined}>
        <button type="button" className="send-split-main" disabled={stop ? ending : split?.disabled} onClick={stop ? onStop : onSend}
          aria-label={stop ? stopLabel : split ? modeLabel(split.mode) : sendLabel} aria-keyshortcuts={stop ? 'Escape' : sendKeys}>
          {/* Los dos iconos y la etiqueta están siempre: solo cambia cuál se ve, y así la transición es del propio botón. */}
          <span className="send-split-icon" aria-hidden>
            <span data-shown={stop || undefined}><StopIcon /></span>
            <span data-shown={!stop || undefined}><MainIcon size={reply ? 17 : 14} strokeWidth={2.1} /></span>
          </span>
          <span className="send-split-label" aria-hidden><span>{modeLabel(shown)}</span></span>
        </button>
        <button ref={more} type="button" className="send-split-more" disabled={!split} onClick={() => onMenu(!open)}
          aria-hidden={!split || undefined} aria-label={tr('Cambiar cómo se envía')} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}>
          <ChevronDown size={13} strokeWidth={2.1} aria-hidden />
        </button>
      </div>
      {stop && <span className="send-tip" aria-hidden>{stopLabel}{!ending && <span className="kbd">Esc</span>}</span>}
      <Popover composerMotion open={open} onClose={() => onMenu(false)} anchor={more.current} placement="top-end" width={286}
        menuId={menuId} ariaLabel={tr('Cómo se envía durante el turno')} className="composer-popup send-menu">
        <MenuLabel>{tr('Mientras {agent} trabaja', { agent: AGENT_NAME[run.agent] })}</MenuLabel>
        {split && options.map((mode) => {
          const block = mode === 'queue' ? null : run.modes[mode];
          const Icon = ICON[mode];
          const keys = modeKeys(mode, split.mode, enterSends);
          return (
            // `aria-disabled` y no `disabled`: el motivo se puede leer con el teclado y con un lector de pantalla.
            <button key={mode} type="button" role="menuitemradio" aria-checked={mode === split.mode} aria-disabled={!!block || undefined} tabIndex={-1}
              className="menu-item send-option" data-selected={mode === split.mode || undefined} data-blocked={!!block || undefined}
              onClick={() => { if (!block) onMode(mode); }}>
              <span className="menu-icon" aria-hidden><Icon size={14} strokeWidth={1.8} /></span>
              <span className="send-option-text">
                <span className="send-option-title">{modeLabel(mode)}{keys && !block && <span className="kbd">{keys}</span>}</span>
                <span className="send-option-note">{block ? blockReason(block, mode, run.agent) : NOTE[mode]()}</span>
              </span>
            </button>
          );
        })}
        <MenuSeparator />
        <MenuItem danger disabled={ending} icon={<StopIcon />} label={stopLabel} hint={ending ? undefined : 'Esc'} onSelect={() => { onMenu(false); onStop(); }} />
      </Popover>
    </div>
  );
}
