import {
  Check, ChevronRight, CircleSlash, FilePen, FileText, Globe, ListChecks, PanelRightOpen, Search, SquareTerminal, Wrench, X,
} from 'lucide-react';
import { memo, useMemo, useState, type ReactNode } from 'react';
import type { TimelineItem } from '../../lib/types';
import type { OperationKind } from '../../lib/turnActivity';
import {
  buildActivityTimeline, filterCounts, relativeFolder, type ActivityFilter, type ActivityGroup, type ActivityRow,
} from '../../lib/activityTimeline';
import { asText, displayCommand, fmtDuration, relativeTo } from '../../lib/format';
import { changeLines } from '../../lib/changes';
import { openDiffTab, openTerminalTab } from '../chat/TimelineItems';
import { CopyButton, openFileTab } from '../chat/Markdown';
import { tr } from '../../i18n';

const ICONS: Record<OperationKind, typeof FileText> = {
  command: SquareTerminal, read: FileText, search: Search, edit: FilePen, web: Globe, tool: Wrench, plan: ListChecks,
};
const verb = (kind: OperationKind) => ({
  command: tr('Ejecutó'), read: tr('Leyó'), search: tr('Buscó'), edit: tr('Editó'), web: tr('Consultó'), tool: tr('Usó'), plan: tr('Plan'),
})[kind];
const LIMIT = 60;

/**
 * Línea de tiempo de Actividad (1.0.22): una fila por operación con su objetivo real, lecturas
 * consecutivas agrupadas, filtros rápidos y detalle desplegable en el sitio.
 */
export function ActivityTimeline({ items, live, root, filter, setFilter }: {
  items: readonly TimelineItem[]; live: boolean; root?: string; filter: ActivityFilter; setFilter: (f: ActivityFilter) => void;
}) {
  const counts = useMemo(() => filterCounts(items), [items]);
  const entries = useMemo(() => buildActivityTimeline(items, filter), [items, filter]);
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, LIMIT);
  const pills: [ActivityFilter, string][] = [['all', tr('Todo')], ['edits', tr('Ediciones')], ['commands', tr('Comandos')], ['errors', tr('Errores')]];
  if (!counts.all) return null;
  return <section className="ap-section ap-timeline-v2" aria-label={tr('Línea de tiempo')}>
    <div className="atl-head">
      <h3>{tr('Línea de tiempo')}</h3>
      <div className="atl-filters" role="radiogroup" aria-label={tr('Filtrar operaciones')}>
        {pills.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={filter === id}
          className="atl-pill" data-tone={id === 'errors' && counts.errors ? 'error' : undefined}
          disabled={id !== 'all' && !counts[id]} onClick={() => setFilter(id)}>
          {label}<span className="atl-pill-n">{counts[id]}</span>
        </button>)}
      </div>
    </div>
    {!entries.length ? <p className="ap-note">{tr('Ninguna operación coincide con este filtro.')}</p>
      : <ol className="atl-list">
        {shown.map((entry) => entry.kind === 'group'
          ? <GroupRow key={entry.key} group={entry} root={root} live={live} />
          : <Row key={entry.key} row={entry} root={root} live={live} />)}
      </ol>}
    {entries.length > LIMIT && <button type="button" className="btn ap-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
      {all ? tr('Ver menos') : tr('Ver las {n} restantes', { n: entries.length - LIMIT })}
    </button>}
  </section>;
}

function StatusMark({ row }: { row: ActivityRow }) {
  if (row.running) return <span className="atl-state" data-tone="live" aria-label={tr('En curso')}><i /></span>;
  if (row.declined) return <span className="atl-badge" data-tone="warn"><CircleSlash size={10} aria-hidden />{tr('Rechazado')}</span>;
  if (row.failed) {
    const code = row.item.exitCode;
    return <span className="atl-badge" data-tone="error"><X size={10} aria-hidden />{code != null ? tr('código {code}', { code }) : tr('falló')}</span>;
  }
  return <span className="atl-state" data-tone="ok" aria-label={tr('Correcto')}><Check size={12} aria-hidden /></span>;
}

const Row = memo(function Row({ row, root, live, nested = false }: { row: ActivityRow; root?: string; live: boolean; nested?: boolean }) {
  const [open, setOpen] = useState(false);
  const Icon = ICONS[row.kind];
  const duration = row.durationMs != null ? fmtDuration(row.durationMs) : '';
  const label = `${verb(row.kind)} ${row.target}`.trim();
  return <li className="atl-item" data-kind={row.kind} data-failed={row.failed || row.declined || undefined} data-nested={nested || undefined}>
    <button type="button" className="atl-row" aria-expanded={open} aria-label={label} onClick={() => setOpen((v) => !v)}>
      <span className="atl-ic" aria-hidden><Icon size={13} /></span>
      <code className="atl-target">{row.target || verb(row.kind)}</code>
      {duration && <span className="atl-meta">{duration}</span>}
      <StatusMark row={row} />
      <ChevronRight size={12} className="atl-chev" aria-hidden />
    </button>
    {open && <div className="atl-detail"><RowDetail row={row} root={root} live={live} /></div>}
  </li>;
});

function GroupRow({ group, root, live }: { group: ActivityGroup; root?: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  const folder = relativeFolder(group.folder, root);
  return <li className="atl-item atl-group" data-kind="read">
    <button type="button" className="atl-row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
      <span className="atl-ic" aria-hidden><FileText size={13} /></span>
      <span className="atl-group-label">
        {tr('Leyó {n} archivos', { n: group.rows.length })}{folder && <> {tr('en')} <code>{folder}</code></>}
      </span>
      <span className="atl-state" data-tone="ok" aria-hidden><Check size={12} /></span>
      <ChevronRight size={12} className="atl-chev" aria-hidden />
    </button>
    {open && <ol className="atl-list atl-sublist">
      {group.rows.map((row) => <Row key={row.key} row={row} root={root} live={live} nested />)}
    </ol>}
  </li>;
}

function Detail({ label, children, actions }: { label: string; children: ReactNode; actions?: ReactNode }) {
  return <div className="atl-block">
    <div className="atl-block-head"><span>{label}</span>{actions}</div>
    {children}
  </div>;
}

const tail = (text: string, n = 4000) => text.length > n ? '…\n' + text.slice(-n) : text;

function RowDetail({ row, root, live }: { row: ActivityRow; root?: string; live: boolean }) {
  const item = row.item;
  const open = (label: string, action: () => void) => <button type="button" className="atl-link" onClick={action}>
    <PanelRightOpen size={12} aria-hidden />{label}
  </button>;
  if (item.kind === 'file_change') {
    const changes = (item.changes ?? []).filter((change) => change && typeof change.path === 'string');
    return <>{changes.map((change, i) => {
      const lines = changeLines(change).filter((line) => line.type !== 'meta').slice(0, 40);
      return <Detail key={i} label={relativeTo(change.path, root)} actions={open(tr('Abrir diff'), () => openDiffTab(change))}>
        {lines.length ? <pre className="atl-pre atl-diff selectable">{lines.map((line, n) => <span key={n} data-t={line.type}>
          {line.type === 'hunk' ? line.text : `${line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '} ${line.text}`}{'\n'}
        </span>)}</pre> : <p className="atl-empty">{tr('Sin fragmento disponible.')}</p>}
      </Detail>;
    })}</>;
  }
  const command = item.kind === 'command' ? item.command : (item.input && typeof item.input === 'object' ? (item.input as Record<string, unknown>).command : undefined);
  const output = item.kind === 'command' ? item.output ?? '' : asText(item.result);
  if (row.kind === 'command' && typeof command === 'string') {
    return <Detail label={item.cwd ? item.cwd : tr('Comando')} actions={<>
      <CopyButton text={`${command}\n${output}`} label={tr('Copiar comando y salida')} />
      {item.kind === 'command' && open(tr('Abrir salida'), () => openTerminalTab(item))}
    </>}>
      <pre className="atl-pre atl-cmd selectable">$ {displayCommand(command)}</pre>
      <pre className="atl-pre selectable" data-tone={row.failed ? 'error' : undefined}>{output ? tail(output) : item.status === 'running' && live ? tr('Esperando salida…') : tr('Sin salida.')}</pre>
    </Detail>;
  }
  const params = item.input != null ? asText(item.input) : item.kind === 'web_search' ? asText(item.query) : '';
  return <>
    {row.path && <Detail label={relativeTo(row.path, root)} actions={open(tr('Abrir archivo'), () => openFileTab(row.path!))}>{null}</Detail>}
    {params && <Detail label={tr('Parámetros')} actions={<CopyButton text={params} label={tr('Copiar parámetros')} />}>
      <pre className="atl-pre selectable">{tail(params, 2400)}</pre>
    </Detail>}
    {output && <Detail label={tr('Resultado')}><pre className="atl-pre selectable" data-tone={row.failed ? 'error' : undefined}>{tail(output)}</pre></Detail>}
    {item.kind === 'plan' && item.text && <pre className="atl-pre selectable">{item.text}</pre>}
    {!row.path && !params && !output && !(item.kind === 'plan' && item.text) && <p className="atl-empty">{tr('El proveedor no comunicó más detalles.')}</p>}
  </>;
}
