import type { ChangeInfo } from '../../lib/changes';
import { tr } from '../../i18n';

export function hasCompleteDiff(info: ChangeInfo): boolean {
  return info.state === 'available' || info.state === 'empty';
}

export function turnDiffTitle(info: ChangeInfo) {
  return hasCompleteDiff(info) ? tr('Diff completo del turno') : tr('Diff disponible del turno');
}

export function ChangeStats({ info }: { info: ChangeInfo }) {
  return <>
    {info.stats && <><span className="add">+{info.stats.added}</span><span className="del">−{info.stats.removed}</span></>}
    {/* Insignia compacta (1.0.29): texto corto visible y el completo para lectores de pantalla. */}
    {info.state === 'partial' && info.stats && <span className="change-badge"><span aria-hidden>{tr('Parcial')}</span><span className="sr-only">{tr('Estadísticas parciales')}</span></span>}
    {info.binary && <span className="faint">{tr('Archivo binario')}</span>}
  </>;
}

export function DiffNotice({ info }: { info: ChangeInfo }) {
  const text = info.state === 'unavailable' ? undefined : info.state === 'partial' ? tr('Diff parcial: se conservan las ediciones disponibles en su orden original.')
    : info.binary ? tr('Archivo binario: no hay estadísticas de texto.') : info.state === 'empty' ? tr('Diff disponible sin cambios textuales.') : undefined;
  return text ? <p className="workspace-note" role="status">{text}</p> : null;
}
