// Ajustes → Atajos de teclado (1.0.23): lista editable de atajos globales.
//
// Pulsar una combinación la graba; Esc cancela. Se rechazan las combinaciones reservadas (edición de
// texto, envío) y las que ya usa otra acción, con un aviso que nombra esa acción.
import { RotateCcw } from 'lucide-react';
import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useStore } from '../../state/store';
import { shortcutBindings, shortcutDefaults } from '../../lib/actions';
import { checkBinding, comboFromEvent, comboId, composerShortcutLabel, customBindings, formatCombo, parseCombo, serializeCombo, SHORTCUTS_SETTING } from '../../lib/shortcuts';
import { modLabel, withMod } from '../../lib/platform';
import { Card } from '../ui/Controls';
import { tr } from '../../i18n';
import { setting } from './settingsIndex';
import { shortcutName } from './shortcutName';

export function ShortcutsSection() {
  return <><ShortcutList /><ComposerShortcuts /></>;
}

/** Combinaciones del cuadro de escritura: siguen a la tecla de envío elegida en Conversaciones. */
function ComposerShortcuts() {
  const enterSends = useStore((s) => s.settings['composer.enterToSend'] !== false);
  const goToEnter = useStore((s) => s.setView);
  const send = enterSends ? 'Enter' : withMod('Enter');
  const rows: [string, string][] = [
    [tr('Enviar mensaje'), send],
    [tr('Nueva línea'), enterSends ? tr('Mayús+Enter') : 'Enter'],
    [tr('Durante un turno: acción elegida en el compositor'), send],
    ...(enterSends ? [[tr('Durante un turno: la contraria (encolar o redirigir)'), withMod('Enter')] as [string, string]] : []),
    [tr('Escribir en el turno de Codex sin cortarlo'), 'Alt+Enter'],
    [tr('Pegar texto largo en línea (sin adjuntarlo)'), composerShortcutLabel('pasteInline')],
    [tr('Editar el último mensaje de la cola'), composerShortcutLabel('queueRecall')],
    [tr('Adelantar y enviar ya el primero de la cola (Codex)'), composerShortcutLabel('queuePromote')],
  ];
  return (
    <Card name="shortcutsComposer" title={setting('shortcutsComposer').label} actions={<button type="button" className="btn" onClick={() => goToEnter('settings', 'agents')}>{tr('Cambiar la tecla de envío')}</button>}>
      <ul className="kbd-list">
        {rows.map(([label, keys]) => <li key={label}><span>{label}</span><span className="kbd">{keys}</span></li>)}
      </ul>
    </Card>
  );
}

function ShortcutList() {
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
    <Card name="shortcuts" title={setting('shortcuts').label} description={setting('shortcuts').hint}>
      <ul className="kbd-list">
        {Object.keys(defaults).map((id) => {
          const combo = bindings[id];
          const changed = id in custom;
          const label = shortcutName(id);
          return <li key={id} data-setting={`shortcut-${id}`} data-recording={recording === id || undefined}>
            <span>{label}</span>
            <span className="shortcut-keys">
              {changed && <button type="button" className="btn-icon shortcut-reset" aria-label={tr('Restablecer {action}', { action: label })}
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
          </li>;
        })}
        <li><span>{tr('Cerrar panel o capa')}</span><span className="kbd">Esc</span></li>
      </ul>
    </Card>
  );
}
