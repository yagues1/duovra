import { ChevronDown, ChevronUp, Columns2, Rows3 } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { DiffLine } from '../../lib/diff';
import { isCodeLine, selectionBounds, type LineSelection } from '../../lib/reviewComments';
import { changeBlocks, splitRowOf, splitRows, type Cell as SplitCell } from '../../lib/splitDiff';
import { useStore } from '../../state/store';
import { DiffCommentBox, MAX_LINES } from './DiffParts';
import { tr } from '../../i18n';

const SPLIT_MIN = 640;
const CHUNK = 200;
const MODE_SETTING = 'ui.workbenchDiffMode';

/**
 * Visor de diffs de Workbench (1.0.22): resaltado verde/rojo, navegación entre bloques de cambios y
 * vista dividida cuando el panel es ancho (≥ 640 px). La preferencia de vista se recuerda.
 *
 * 1.0.28: con `commentPath`, un clic en el número de una línea la selecciona (Mayús + clic amplía el
 * rango) y abre un comentario de revisión que se añade al borrador del compositor.
 */
export function DiffViewer({ lines, toolbar, commentPath }: { lines: DiffLine[]; toolbar?: ReactNode; commentPath?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const stored = useStore((s) => s.settings[MODE_SETTING] === 'split' ? 'split' : 'unified');
  const [current, setCurrent] = useState(-1);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const canSplit = width >= SPLIT_MIN;
  const split = canSplit && stored === 'split';
  const shown = useMemo(() => lines.slice(0, MAX_LINES), [lines]);
  const blocks = useMemo(() => changeBlocks(shown), [shown]);
  const blockAt = useMemo(() => new Map(blocks.map((line, n) => [line, n])), [blocks]);
  const rows = useMemo(() => split ? splitRows(shown) : [], [split, shown]);
  const [selection, setSelection] = useState<LineSelection | null>(null);
  useEffect(() => { setSelection(null); }, [lines, commentPath]);
  const bounds = selection ? selectionBounds(selection) : null;
  const selected = (i: number | undefined) => !!bounds && i != null && i >= bounds[0] && i <= bounds[1] || undefined;
  const boxAfter = bounds ? split ? splitRowOf(rows, bounds[1]) : bounds[1] : -1;
  const pick = (event: MouseEvent<HTMLDivElement>) => {
    if (!commentPath) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-ln]');
    const index = target ? Number(target.dataset.ln) : NaN;
    if (!Number.isInteger(index) || !isCodeLine(shown[index])) return;
    setSelection((current) => event.shiftKey && current ? { anchor: current.anchor, focus: index } : { anchor: index, focus: index });
  };
  const box = selection && commentPath
    ? <DiffCommentBox path={commentPath} lines={shown} selection={selection} close={() => setSelection(null)} />
    : null;
  const go = (delta: number) => {
    if (!blocks.length) return;
    const next = (current + delta + blocks.length) % blocks.length;
    setCurrent(next);
    body.current?.querySelector(`[data-block="${next}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  return <div ref={host} className="dv">
    <div className="dv-bar">
      {toolbar}
      <span className="dv-nav" role="group" aria-label={tr('Navegar entre cambios')}>
        <span className="dv-count" aria-live="polite">{blocks.length ? `${current < 0 ? '–' : current + 1}/${blocks.length}` : tr('Sin cambios')}</span>
        <button type="button" className="btn-icon" disabled={!blocks.length} aria-label={tr('Cambio anterior')} data-tip={tr('Cambio anterior')} onClick={() => go(-1)}><ChevronUp size={14} aria-hidden /></button>
        <button type="button" className="btn-icon" disabled={!blocks.length} aria-label={tr('Cambio siguiente')} data-tip={tr('Cambio siguiente')} onClick={() => go(1)}><ChevronDown size={14} aria-hidden /></button>
      </span>
      <span className="dv-mode" role="radiogroup" aria-label={tr('Vista del diff')}>
        <button type="button" role="radio" aria-checked={!split} aria-label={tr('Vista unificada')} data-tip={tr('Vista unificada')}
          onClick={() => void useStore.getState().setSetting(MODE_SETTING, 'unified')}><Rows3 size={13} aria-hidden /></button>
        <button type="button" role="radio" aria-checked={split} disabled={!canSplit} aria-label={tr('Vista dividida')}
          data-tip={canSplit ? tr('Vista dividida') : tr('Ensancha Workbench para la vista dividida')}
          onClick={() => void useStore.getState().setSetting(MODE_SETTING, 'split')}><Columns2 size={13} aria-hidden /></button>
      </span>
    </div>
    <div ref={body} className="dv-body diff-view selectable" data-split={split || undefined} data-commentable={commentPath ? true : undefined} onClick={pick}>
      {lines.length > MAX_LINES && <p className="workspace-note">{tr('Se muestran las primeras {n} líneas.', { n: MAX_LINES })}</p>}
      {split ? <Chunks count={rows.length} render={(i) => {
        const row = rows[i];
        if (row.kind !== 'pair') return <div key={i} className="dv-hunk" data-type={row.kind}>{row.text}</div>;
        return <Fragment key={i}>
          <div className="dv-split" data-block={row.block}>
            <Cell cell={row.left} selected={selected(row.left?.line)} />
            <Cell cell={row.right} selected={selected(row.right?.line)} />
          </div>
          {i === boxAfter && box}
        </Fragment>;
      }} /> : <Chunks count={shown.length} render={(i) => {
        const l = shown[i];
        const block = blockAt.get(i) ?? -1;
        if (l.type === 'hunk' || l.type === 'meta') return <div key={i} className="dv-hunk" data-type={l.type}>{l.text}</div>;
        return <Fragment key={i}>
          <div className="diff-line" data-type={l.type} data-block={block >= 0 ? block : undefined} data-selected={selected(i)}>
            <span className="code-no" data-ln={i}>{l.oldNo ?? ''}</span>
            <span className="code-no" data-ln={i}>{l.newNo ?? ''}</span>
            <span className="code-text"><span className="diff-sign">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</span>{l.text}</span>
          </div>
          {i === boxAfter && box}
        </Fragment>;
      }} />}
    </div>
  </div>;
}

function Cell({ cell, selected }: { cell: SplitCell; selected?: boolean }) {
  if (!cell) return <div className="dv-cell" data-type="empty"><span className="code-no" /><span className="code-text" /></div>;
  return <div className="dv-cell diff-line" data-type={cell.type} data-selected={selected}>
    <span className="code-no" data-ln={cell.line}>{cell.no ?? ''}</span>
    <span className="code-text">{cell.text || ' '}</span>
  </div>;
}

/** Bloques de filas con `content-visibility`: diffs largos sin coste de pintura fuera de pantalla. */
function Chunks({ count, render }: { count: number; render: (i: number) => ReactNode }) {
  const starts: number[] = [];
  for (let i = 0; i < count; i += CHUNK) starts.push(i);
  return <>{starts.map((start) => <div key={start} className="code-chunk" style={{ containIntrinsicSize: `auto ${Math.min(CHUNK, count - start) * 20}px` }}>
    {Array.from({ length: Math.min(CHUNK, count - start) }, (_, k) => render(start + k))}
  </div>)}</>;
}
