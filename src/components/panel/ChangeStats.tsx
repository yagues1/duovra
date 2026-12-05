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
    {info.state === 'partial' && <span className="faint">{tr('Estadísticas parciales')}</span>}
    {info.state === 'unavailable' && <span className="faint">{tr('Diff no disponible')}</span>}
    {info.binary && <span className="faint">{tr('Archivo binario')}</span>}
  </>;
}

export function DiffNotice({ info }: { info: ChangeInfo }) {
  const text = info.state === 'unavailable' ? tr('Diff no disponible') : info.state === 'partial' ? tr('Diff parcial: se conservan las ediciones disponibles en su orden original.')
    : info.binary ? tr('Archivo binario: no hay estadísticas de texto.') : info.state === 'empty' ? tr('Diff disponible sin cambios textuales.') : undefined;
  return text ? <p className="workspace-note" role="status">{text}</p> : null;
}
