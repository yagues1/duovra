import { Heart } from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { getLocale, tr, useTr } from '../../i18n';
import { supportUrl } from '../../lib/support';

/** Abre el apartado de apoyo de la web oficial en el idioma actual. Nada más: sin ventanas internas. */
export function openSupport() {
  void openUrl(supportUrl(getLocale())).catch(() => undefined);
}

/** Acceso de apoyo del Dock (1.0.15). */
export function SupportLink() {
  useTr();
  const label = tr('Apoyar Duovra');
  const hint = tr('Se abre en el navegador');
  return (
    <button type="button" className="dock-btn support-rail" data-support-link aria-label={`${label} (${hint})`}
      onClick={openSupport}>
      <Heart className="support-heart" size={20} strokeWidth={1.7} aria-hidden />
    </button>
  );
}
