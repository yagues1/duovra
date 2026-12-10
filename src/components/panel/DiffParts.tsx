import { FileText, SquareArrowOutUpRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { TURN_DIFF_PATH, type DiffLine } from '../../lib/diff';
import { basename } from '../../lib/format';
import type { FileChange } from '../../lib/types';
import { openDiffTab } from '../chat/TimelineItems';
import { changeInfo, changeLines, hasDiffContent } from '../../lib/changes';
import { ChangeStats, DiffNotice, turnDiffTitle } from './ChangeStats';
import { WindowedList } from './WindowedList';
import { tr } from '../../i18n';
import { FileIdentity } from './FileIdentity';

export const MAX_LINES = 6_000;

/** Filas de un diff unificado: número antiguo, número nuevo, signo y texto. */
export function DiffRows({ lines }: { lines: DiffLine[] }) {
  const [selectText, setSelectText] = useState(false);
  const text = useMemo(() => lines.map((l) => (l.type === 'add' ? '+' : l.type === 'del' ? '-' : l.type === 'ctx' ? ' ' : '') + l.text).join('\n'), [lines]);
  return <div className="diff-view selectable virtual-diff">
    {lines.length > 21 && <button type="button" className="changes-all" aria-pressed={selectText} onClick={() => setSelectText((value) => !value)}>
      {selectText ? tr('Ver líneas del diff') : tr('Seleccionar texto completo')}
    </button>}
    {selectText ? <textarea readOnly className="diff-select-text" aria-label={tr('Texto completo del diff')} value={text} /> :
      <WindowedList items={lines} rowHeight={20} height={420} label={tr('Líneas del diff')} render={(l, i) => <div className="diff-line" data-type={l.type} data-diff-row={i}>
        <span className="code-no">{'oldNo' in l ? l.oldNo ?? '' : ''}</span>
        <span className="code-no">{'newNo' in l ? l.newNo ?? '' : ''}</span>
        <span className="code-text">{'oldNo' in l && <span className="diff-sign">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</span>}{l.text}</span>
      </div>} />}
  </div>;
}

/** Lista plana de archivos cambiados con sus líneas añadidas y eliminadas. */
export function ChangeRows({ changes, root, selected, onSelect, canOpen }: {
  changes: FileChange[]; root?: string; selected?: string; onSelect: (change: FileChange) => void;
  /** Sin texto que abrir (binario o sin diff): fila discreta y desactivada. */
  canOpen?: (change: FileChange) => boolean;
}) {
  const paths = useMemo(() => changes.map((c) => c.path), [changes]);
  return <div className="wb-changes">
    <WindowedList items={changes} rowHeight={32} label={tr('Archivos del turno')} render={(c) => (
      <button type="button" className="wb-change" aria-current={selected === c.path || undefined} disabled={canOpen ? !canOpen(c) : undefined} onClick={() => onSelect(c)}>
        <FileText size={13} aria-hidden />
        {c.path === TURN_DIFF_PATH ? <span className="workspace-file-label">{turnDiffTitle(changeInfo(c))}</span> : <FileIdentity path={c.path} root={root} paths={paths} />}
        <ChangeStats info={changeInfo(c)} />
      </button>
    )} />
  </div>;
}

/** Cambios del agente al estilo de la propuesta A: lista de archivos y diff del seleccionado debajo. */
export function InlineChanges({ changes, root }: { changes: FileChange[]; root?: string }) {
  const [path, setPath] = useState<string>();
  const change = changes.find((c) => c.path === path);
  const lines = useMemo(() => (change ? changeLines(change) : []), [change]);
  const info = change ? changeInfo(change) : undefined;
  return (
    <div className="wb-inline-changes">
      <ChangeRows changes={changes} root={root} selected={change?.path} onSelect={(c) => setPath(c.path)} canOpen={hasDiffContent} />
      {!change && <p className="workspace-note">{tr('Selecciona un archivo para consultar su diff.')}</p>}
      {change && info && <section className="wb-diff" aria-label={change.path === TURN_DIFF_PATH ? turnDiffTitle(info) : tr('Diff de {name}', { name: basename(change.path) })}>
        <header className="wb-diff-head">
          <span className="wb-diff-path">
            {change.path === TURN_DIFF_PATH ? turnDiffTitle(info) : <FileIdentity path={change.path} root={root} paths={changes.map((entry) => entry.path)} />}
          </span>
          <ChangeStats info={info} />
          <button type="button" className="btn-icon" aria-label={tr('Abrir en una pestaña')} data-tip={tr('Abrir en una pestaña')}
            onClick={() => openDiffTab(change)}><SquareArrowOutUpRight size={13} aria-hidden /></button>
        </header>
        <div className="wb-diff-body">
          <DiffNotice info={info} />{lines.length > 0 && <DiffRows lines={lines} />}
        </div>
      </section>}
    </div>
  );
}
