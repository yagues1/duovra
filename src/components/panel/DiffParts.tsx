import { FileText, MessageSquarePlus, SquareArrowOutUpRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { TURN_DIFF_PATH, type DiffLine } from '../../lib/diff';
import { lineReference, reviewComment, type LineSelection } from '../../lib/reviewComments';
import { useStore } from '../../state/store';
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
  // Solo el modo de selección necesita el texto completo: un diff vivo no se vuelve a unir en cada render.
  const text = useMemo(() => selectText ? lines.map((l) => (l.type === 'add' ? '+' : l.type === 'del' ? '-' : l.type === 'ctx' ? ' ' : '') + l.text).join('\n') : '', [lines, selectText]);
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
          <button type="button" className="btn-icon" aria-label={tr('Abrir en una pestaña')}
            onClick={() => openDiffTab(change)}><SquareArrowOutUpRight size={13} aria-hidden /></button>
        </header>
        <div className="wb-diff-body">
          <DiffNotice info={info} />{lines.length > 0 && <DiffRows lines={lines} />}
        </div>
      </section>}
    </div>
  );
}

/**
 * Añade un comentario de revisión al borrador de la conversación abierta (1.0.28). No lo envía:
 * se pueden acumular varios antes de lanzar el turno. Devuelve `false` si no hay conversación o
 * el comentario está vacío.
 */
export function addReviewComment(path: string, lines: readonly DiffLine[], selection: LineSelection, note: string): boolean {
  const state = useStore.getState();
  const text = reviewComment(path, lines, selection, note);
  if (!text) return false;
  const id = state.activeConversationId;
  if (!id || !state.conversations.some((c) => c.id === id)) {
    state.toast(tr('Abre una conversación para añadir comentarios de revisión.'), 'error');
    return false;
  }
  state.injectDraft(id, text);
  state.toast(tr('Comentario añadido al borrador'));
  return true;
}

/** Cuadro de comentario bajo la última línea seleccionada del visor de diff. */
export function DiffCommentBox({ path, lines, selection, close }: {
  path: string; lines: readonly DiffLine[]; selection: LineSelection; close: () => void;
}) {
  const [note, setNote] = useState('');
  const reference = lineReference(path, lines, selection);
  const submit = () => { if (addReviewComment(path, lines, selection, note)) close(); };
  return <div className="dv-comment" role="group" aria-label={tr('Comentario de revisión')}
    onKeyDown={(e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
    }}>
    <span className="dv-comment-ref">{reference}</span>
    <textarea autoFocus rows={2} value={note} onChange={(e) => setNote(e.target.value)} aria-label={tr('Comentario para {ref}', { ref: reference ?? path })}
      placeholder={tr('Comentario para el agente…')} />
    <span className="dv-comment-actions">
      <button type="button" className="wg-action" onClick={close}>{tr('Cancelar')}</button>
      <button type="button" className="wg-action" data-tone="primary" disabled={!note.trim()} onClick={submit}>
        <MessageSquarePlus size={12} aria-hidden /><span>{tr('Añadir al borrador')}</span>
      </button>
    </span>
  </div>;
}
