import { actions, PALETTE_ID } from '../../lib/actions';
import { tr } from '../../i18n';

/** Nombre visible de una acción con atajo. */
export function shortcutName(id: string): string {
  if (id === PALETTE_ID) return tr('Paleta de comandos');
  if (id === 'nav') return tr('Mostrar u ocultar la barra lateral');
  return actions.find((a) => a.id === id)?.label ?? id;
}
