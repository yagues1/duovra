// Ajustes → Atajos de teclado (1.0.23): lista editable de atajos globales.
//
// Pulsar una combinación la graba; Esc cancela. Se rechazan las combinaciones reservadas (edición de
// texto, envío) y las que ya usa otra acción, con un aviso que nombra esa acción.
import { RotateCcw } from 'lucide-react';
import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useStore } from '../../state/store';
import { actions, PALETTE_ID, shortcutBindings, shortcutDefaults } from '../../lib/actions';
import { checkBinding, comboFromEvent, comboId, customBindings, formatCombo, parseCombo, serializeCombo, SHORTCUTS_SETTING } from '../../lib/shortcuts';
import { modLabel } from '../../lib/platform';
import { Card } from '../ui/Controls';
import { tr } from '../../i18n';

function shortcutName(id: string): string {
  if (id === PALETTE_ID) return tr('Paleta de comandos');
  if (id === 'nav') return tr('Mostrar u ocultar la barra lateral');
  return actions.find((a) => a.id === id)?.label ?? id;
}

export function ShortcutList() {
  const settings = useStore((s) => s.settings);
  const setSetting = useStore((s) => s.setSetting);
  const [recording, setRecording] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const defaults = shortcutDefaults();
  const bindings = shortcutBindings(settings);
  const custom = customBindings(settings[SHORTCUTS_SETTING]);

  const save = (next: Record<string, string>) => void setSetting(SHORTCUTS_SETTING, next);
  const reset = (id: string) => {
    const { [id]: _removed, ...rest } = custom;
    save(rest);
    setProblem(null);
  };

  const onKey = (id: string, event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (recording !== id) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { setRecording(null); setProblem(null); return; }
    const combo = comboFromEvent(event.nativeEvent);
    if (!combo) {
      if (!['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) setProblem({ id, text: tr('Usa {mod} o Alt con otra tecla.', { mod: modLabel() }) });
      return;
    }
    const issue = checkBinding(id, combo, bindings);
    if (issue?.kind === 'reserved') { setProblem({ id, text: tr('{keys} está reservado para editar texto o enviar.', { keys: formatCombo(combo) }) }); return; }
    if (issue?.kind === 'conflict') { setProblem({ id, text: tr('{keys} ya lo usa «{action}».', { keys: formatCombo(combo), action: shortcutName(issue.with) }) }); return; }
    const isDefault = comboId(parseCombo(defaults[id])!) === comboId(combo);
    const { [id]: _previous, ...rest } = custom;
    save(isDefault ? rest : { ...rest, [id]: serializeCombo(combo) });
    setRecording(null);
    setProblem(null);
  };

  return (
    <Card title={tr('Navegación')} description={tr('Pulsa un atajo para cambiarlo y después la nueva combinación. Esc cancela.')}>
      <div className="kbd-list shortcut-list">
        {Object.keys(defaults).map((id) => {
          const combo = bindings[id];
          const changed = id in custom;
          const label = shortcutName(id);
          return <div key={id} data-recording={recording === id || undefined}>
            <span>{label}</span>
            <span className="shortcut-keys">
              {changed && <button type="button" className="btn-icon shortcut-reset" aria-label={tr('Restablecer {action}', { action: label })} data-tip={tr('Restablecer ({keys})', { keys: defaults[id] })}
                onClick={() => reset(id)}><RotateCcw size={12} aria-hidden /></button>}
              <button type="button" className="kbd shortcut-key" aria-label={tr('Cambiar atajo de {action}', { action: label })}
                aria-pressed={recording === id}
                onClick={() => { setRecording(recording === id ? null : id); setProblem(null); }}
                onBlur={() => { if (recording === id) setRecording(null); }}
                onKeyDown={(event) => onKey(id, event)}>
                {recording === id ? tr('Pulsa la combinación…') : combo ? formatCombo(combo) : tr('Sin atajo')}
              </button>
            </span>
            {problem?.id === id && <p className="shortcut-problem" role="alert">{problem.text}</p>}
          </div>;
        })}
        <div><span>{tr('Cerrar panel o capa')}</span><span className="kbd">Esc</span></div>
      </div>
    </Card>
  );
}
