/**
 * Duo Mode en el compositor (1.0.13; rediseño 1.0.18). Un único botón: apagado muestra «Duo» y lo
 * activa; encendido muestra el modo y los logotipos de quien hace cada fase, y abre el panel común
 * (modos, equipo por fase y configuración avanzada plegada). Ajustes → Duo Mode usa el mismo panel.
 */
import { useId, useRef, useState } from 'react';
import { ChevronDown, TriangleAlert } from 'lucide-react';
import { Popover } from '../ui/Popover';
import { Switch } from '../ui/Controls';
import { DuoGlyph } from './DuoGlyph';
import { DuoConfigPanel, modalityRoles, phaseName, ProviderMark } from './DuoConfigPanel';
import { tr, useTr } from '../../i18n';
import { useStore } from '../../state/store';
import { api } from '../../lib/ipc';
import { duoRoles, useDuo } from '../../state/duo';
import { useAgentCatalog } from '../../hooks/useAgentCatalog';
import {
  duoModality, isDuoExperimentalEnabled, modalityLabel, roleAgent, shortModel,
  type DuoModality, type DuoRole, type RoleResolution,
} from '../../lib/duo';
import type { Conversation } from '../../lib/types';

export function useDuoEnabled(conv: Conversation): boolean {
  const experimental = useStore((s) => isDuoExperimentalEnabled(s.settings));
  return experimental && conv.workModes?.duo === 'on';
}

export function setDuoEnabled(conv: Conversation, enabled: boolean) {
  const store = useStore.getState();
  if (enabled && !isDuoExperimentalEnabled(store.settings)) return;
  useStore.setState({ conversations: store.conversations.map((c) => c.id === conv.id ? { ...c, workModes: { ...c.workModes, duo: enabled ? 'on' : 'off' } } : c) });
  void api.setConversationDuo(conv.id, enabled).catch((err) => store.toast(String(err), 'error'));
}

/** Cadena compacta de modelos según la modalidad. */
export function duoChain(roles: Record<DuoRole, RoleResolution>, modality: DuoModality): string {
  const name = (r: RoleResolution) => (r.status === 'ok' ? shortModel(r.model) : r.status === 'loading' ? '…' : '?');
  const parts = [name(roles.architect), name(roles.builder)];
  if (modality !== 'quick') parts.push(name(roles.reviewer));
  return parts.join(' → ');
}

export function DuoComposerControl({ conv, onFocus }: { conv: Conversation; onFocus: () => void }) {
  const experimental = useStore((s) => isDuoExperimentalEnabled(s.settings));
  if (!experimental) return null;
  return <DuoComposerControlInner conv={conv} onFocus={onFocus} />;
}

function DuoComposerControlInner({ conv, onFocus }: { conv: Conversation; onFocus: () => void }) {
  useTr();
  const enabled = useDuoEnabled(conv);
  const settings = useStore((s) => s.settings);
  // Los catálogos se cargan solo cuando Duo está activo o se abre el menú.
  const [open, setOpen] = useState(false);
  useAgentCatalog('claude', enabled || open);
  useAgentCatalog('codex', enabled || open);
  useStore((s) => s.catalogs);
  const roles = duoRoles(settings);
  const chosen = useDuo((s) => s.modality[conv.id]);
  const modality = chosen ?? duoModality(settings);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  // Solo cuentan las fases del modo elegido: Rápido no usa revisión.
  const unavailable = modalityRoles(modality).some((role) => (roles[role] as RoleResolution).status === 'unavailable');
  const chain = duoChain(roles, modality);
  // Cerrado: modo y logotipos por fase. Los modelos se leen al desplegar (y en la ayuda emergente).
  const phases = modalityRoles(modality).map((role) => ({ role, agent: roleAgent(role, settings) }));
  const team = phases.map(({ role, agent }) => `${phaseName(role)}: ${agent === 'claude' ? 'Claude Code' : 'Codex'}`).join(', ');

  return (
    <>
      <button
        ref={button}
        type="button"
        className="duo-btn composer-picker"
        data-on={enabled || undefined}
        data-warn={(enabled && unavailable) || undefined}
        onClick={() => (enabled ? setOpen(!open) : (setDuoEnabled(conv, true), onFocus()))}
        aria-haspopup={enabled ? 'dialog' : undefined}
        aria-expanded={enabled ? open : undefined}
        aria-controls={enabled && open ? menuId : undefined}
        aria-pressed={enabled ? undefined : false}
        aria-label={enabled ? tr('Duo Mode: {modality}. {team}. Configurar', { modality: modalityLabel(modality), team }) : tr('Activar Duo Mode')}
        data-tip={enabled ? `${modalityLabel(modality)} · ${chain}` : tr('Duo Mode: dos agentes planifican, construyen y revisan; Duovra los coordina')}
      >
        <DuoGlyph size={15} active={enabled} />
        <span className="duo-btn-label">Duo</span>
        {enabled && <span className="duo-btn-mode">{modalityLabel(modality)}</span>}
        {enabled && <span className="duo-btn-team" aria-hidden>{phases.map(({ role, agent }) => <ProviderMark key={role} agent={agent} size={12} />)}</span>}
        {enabled && unavailable && <TriangleAlert size={12} aria-hidden className="duo-btn-warn" />}
        {enabled && <ChevronDown size={11} aria-hidden className="picker-chevron" />}
      </button>
      <Popover composerMotion open={enabled && open} onClose={() => setOpen(false)} anchor={button.current} placement="top-start" width={440}
        menuId={menuId} role="dialog" ariaLabel={tr('Duo Mode')} className="composer-popup duo-menu">
        <header className="duo-config-head">
          <DuoGlyph size={16} active />
          <span className="duo-config-name">Duo Mode</span>
          {unavailable && <span className="duo-warn" role="status"><TriangleAlert size={12} aria-hidden /> {tr('Hay un modelo no disponible')}</span>}
          <Switch checked label={tr('Desactivar Duo Mode')} onChange={() => { setOpen(false); setDuoEnabled(conv, false); onFocus(); }} />
        </header>
        <DuoConfigPanel conv={conv} />
      </Popover>
    </>
  );
}
