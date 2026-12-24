import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Check,
  ChevronRight,
  FilePen,
  FilePlus2,
  FileMinus2,
  FileText,
  FolderSearch,
  Globe,
  Info,
  ListChecks,
  PanelRightOpen,
  Search,
  Sparkles,
  SquareTerminal,
  Wrench,
  X,
  Bot,
  CircleSlash,
  MessageSquareText,
} from 'lucide-react';
import { memo, useContext, useMemo, useState, type ReactNode } from 'react';
import type { FileChange, TimelineItem } from '../../lib/types';
import { openVisualTab } from '../../lib/visual/tabs';
import { toolVisuals } from '../../lib/visual/tool';
import { VISUAL_LABEL } from '../../lib/visual/types';
import { asText, basename, displayCommand, fmtDuration, relativeTo } from '../../lib/format';
import { safeStr } from '../../lib/sanitizeItems';
import { TURN_DIFF_PATH, type DiffLine } from '../../lib/diff';
import { changeInfo, changeLines, resolveTurnChanges } from '../../lib/changes';
import { ChangeStats, turnDiffTitle } from '../panel/ChangeStats';
import { activeRoot, useStore } from '../../state/store';
import { RevealStep } from '../../lib/conversationFind';
import { TurnAgent } from '../../lib/turnAgent';
import { openFileTab, Markdown } from './Markdown';
import { tr, useTr } from '../../i18n';
import { trBackend } from '../../i18n/backend';

export { changeLines } from '../../lib/changes';

export function openDiffTab(ch: FileChange) {
  const s = useStore.getState();
  const root = activeRoot(s);
  s.openTab({ id: `diff:${ch.path}:${(ch.diff ?? ch.newText ?? '').length}`, kind: 'diff', title: ch.path === TURN_DIFF_PATH ? turnDiffTitle(changeInfo(ch)) : basename(ch.path), payload: { change: ch, root } });
}

export function openTerminalTab(item: TimelineItem) {
  const state = useStore.getState();
  const conversationId = state.activeConversationId;
  const live = conversationId ? state.runs[conversationId] : undefined;
  const messageId = live?.items.includes(item) ? live.messageId :
    conversationId ? state.messages[conversationId]?.find((message) => message.items?.includes(item))?.id : undefined;
  state.openTab({
    id: `term:${conversationId}:${messageId}:${item.id}`,
    kind: 'terminal',
    title: displayCommand(item.command).slice(0, 28) || 'Comando',
    payload: { item, conversationId, messageId },
  });
}

/**
 * Fila ligera de actividad (diseño Hilo): icono teñido por el agente, título, datos y, si tiene
 * detalle, un desplegable. Siempre empieza contraída (1.0.14): un fallo se señala con su insignia y su
 * color, y su salida se consulta al pulsar; un ítem en curso lleva el acento del agente.
 */
export function Step({
  icon,
  title,
  extra,
  meta,
  status,
  children,
  onOpen,
  openLabel = tr('Abrir en el panel'),
  defaultOpen = false,
}: {
  icon: ReactNode;
  title: ReactNode;
  extra?: ReactNode;
  meta?: ReactNode;
  status: TimelineItem['status'];
  children?: ReactNode;
  onOpen?: () => void;
  openLabel?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const systemReduced = useReducedMotion();
  const reduced = systemReduced || typeof document !== 'undefined' &&
    (document.documentElement.dataset.intensity === 'reduced' || document.documentElement.dataset.animations === 'off');
  const reveal = useContext(RevealStep);
  const expanded = open || reveal;
  const expandable = !!children;
  return (
    <div className="step" data-status={status}>
      <div className="step-line">
        <button
          className="step-row"
          onClick={() => (expandable ? setOpen((o) => !o) : onOpen?.())}
          aria-expanded={expandable ? expanded : undefined}
          disabled={!expandable && !onOpen}
        >
          <span className="step-ic" aria-hidden>{icon}</span>
          <span className="step-title">{title}</span>
          {extra}
          {status === 'declined' && <span className="step-badge" data-tone="warn"><CircleSlash size={11} /> {tr('Rechazado')}</span>}
          {status === 'interrupted' && <span className="step-badge" data-tone="warn"><CircleSlash size={11} /> {tr('Interrumpido')}</span>}
          {meta && <span className="step-meta">{meta}</span>}
          {expandable && <ChevronRight size={13} className="step-chev" aria-hidden />}
        </button>
        {onOpen && (
          <button className="step-open" onClick={onOpen} aria-label={openLabel}>
            <PanelRightOpen size={13} />
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {expanded && children && (
          <motion.div
            initial={reveal ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={reveal || reduced ? { duration: 0 } : { type: 'spring', bounce: 0, duration: 0.32 }}
            className="overflow-hidden"
          >
            <div className="step-detail">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

type Action = { type?: string; name?: string; path?: string; query?: string };

/** Acción común de un comando de Codex (`commandActions`), si todas sus partes son del mismo tipo. */
function commandAction(item: TimelineItem): { verb: string; target: string } | null {
  const actions = (item as { actions?: Action[] }).actions;
  if (!Array.isArray(actions) || !actions.length || !actions.every((a) => a.type === actions[0].type)) return null;
  const running = item.status === 'running';
  const names = actions.map((a) => a.type === 'search' ? a.query ?? (a.path ? basename(a.path) : '') : a.name ?? (a.path ? basename(a.path) : a.query ?? '')).filter(Boolean);
  const target = names.length > 2 ? tr('{names} y {n} más', { names: names.slice(0, 2).join(', '), n: names.length - 2 }) : names.join(', ');
  switch (actions[0].type) {
    case 'read': return { verb: running ? tr('Leyendo') : tr('Leyó'), target };
    case 'search': return { verb: running ? tr('Buscando') : tr('Buscó'), target };
    case 'listFiles': return { verb: running ? tr('Listando') : tr('Listó'), target: target || tr('archivos') };
    default: return null;
  }
}

function commandTitle(item: TimelineItem): ReactNode {
  const action = commandAction(item);
  const live = item.status === 'running' ? 'live-text' : undefined;
  if (action) return <span className={live}>{action.verb} {action.target && <b>{action.target}</b>}</span>;
  const desc = safeStr(item.description).trim();
  // La descripción es una frase del agente; solo el comando va en monoespaciada.
  if (desc) return <span className={live}>{desc}</span>;
  return <code className={live}>{displayCommand(item.command) || tr('Comando')}</code>;
}

function tail(s: string, n = 6000) {
  const safe = safeStr(s);
  return safe.length > n ? '…\n' + safe.slice(-n) : safe;
}

function firstStrArg(input: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = input[key];
    if (typeof val === 'string' && val.trim()) return val;
  }
  return undefined;
}

const PATH_KEYS = [
  'file_path', 'TargetFile', 'target_file', 'AbsolutePath', 'absolute_path',
  'path', 'Path', 'FilePath', 'DirectoryPath', 'directory_path',
  'SearchPath', 'search_path', 'SearchDirectory', 'search_directory', 'notebook_path',
] as const;

function canonicalTool(tool: string | null | undefined): string | null {
  if (!tool) return null;
  switch (tool.toLowerCase()) {
    case 'read': case 'read_file': case 'view_file': case 'view_file_outline': case 'view_code_item': case 'read_many_files': return 'Read';
    case 'write': case 'write_file': case 'write_to_file': case 'create_file': return 'Write';
    case 'edit': case 'edit_file': case 'replace': case 'replace_file_content': case 'multi_edit': case 'multi_replace_file_content': return 'Edit';
    case 'ls': case 'list_dir': case 'list_directory': return 'LS';
    case 'glob': case 'find_by_name': return 'Glob';
    case 'grep': case 'grep_search': case 'search_file_content': case 'codebase_search': return 'Grep';
    case 'bash': case 'run_command': case 'shell': case 'execute_command': case 'terminal': case 'run_shell_command': return 'Bash';
    case 'websearch': case 'search_web': case 'web_search': return 'WebSearch';
    case 'webfetch': case 'read_url': case 'read_url_content': case 'web_fetch': return 'WebFetch';
    default: return tool;
  }
}

function toolSummary(item: TimelineItem): { title: ReactNode; path?: string; icon: ReactNode } {
  const input = (item.input && typeof item.input === 'object' ? item.input : {}) as Record<string, unknown>;
  const path = firstStrArg(input, PATH_KEYS);
  const query = firstStrArg(input, ['query', 'Query', 'pattern', 'Pattern', 'search_term', 'glob', 'name', 'url', 'Url']);
  const cmd = firstStrArg(input, ['command', 'CommandLine', 'command_line', 'cmd', 'Command', 'script']);
  const running = item.status === 'running';
  switch (canonicalTool(item.tool ?? item.providerTool)) {
    case 'Read':
      return { title: <>{running ? tr('Leyendo') : tr('Leyó')} <b>{path ? basename(path) : tr('un archivo')}</b></>, path, icon: <FileText size={13} /> };
    case 'Edit':
      return { title: <>{running ? tr('Editando') : tr('Editó')} <b>{path ? basename(path) : tr('un archivo')}</b></>, path, icon: <FilePen size={13} /> };
    case 'Write':
      return { title: <>{running ? tr('Escribiendo') : tr('Escribió')} <b>{path ? basename(path) : tr('un archivo')}</b></>, path, icon: <FilePlus2 size={13} /> };
    case 'Glob':
      return { title: <>{tr('Buscó archivos')} <code>{query ?? (path ? basename(path) : '')}</code></>, path, icon: <FolderSearch size={13} /> };
    case 'Grep':
      return { title: <>{tr('Buscó')} <code>{query ?? (path ? basename(path) : '')}</code></>, path, icon: <Search size={13} /> };
    case 'Task':
    case 'Agent':
      return { title: <>{tr('Subagente:')} {firstStrArg(input, ['description', 'Description', 'subagent_type']) ?? ''}</>, icon: <Bot size={13} /> };
    case 'LS':
      return { title: <>{running ? tr('Listando') : tr('Listó')} <code>{path ?? ''}</code></>, icon: <FolderSearch size={13} /> };
    case 'WebSearch':
      return { title: <>{tr('Buscó en la web')} <b>{query ?? ''}</b></>, icon: <Globe size={13} /> };
    case 'WebFetch':
      return { title: <>{tr('Consultó')} <code>{firstStrArg(input, ['url', 'Url', 'uri']) ?? query ?? ''}</code></>, icon: <Globe size={13} /> };
    case 'Bash':
      return { title: <code>{displayCommand(cmd ?? '') || safeStr(item.tool ?? item.providerTool)}</code>, icon: <SquareTerminal size={13} /> };
    default: {
      const target = cmd ? displayCommand(cmd) : path ? basename(path) : query;
      const label = toolName(item.tool ?? item.providerTool) ?? tr('Herramienta');
      return {
        title: target ? <>{label}: <code>{target}</code></> : label,
        path,
        icon: <Wrench size={13} />,
      };
    }
  }
}

/**
 * Nombre legible de una herramienta sin resumen propio, igual para los tres proveedores: los nombres
 * de protocolo (`mcp__servidor__herramienta`, `snake_case`) no llegan crudos a la cronología.
 */
export function toolName(tool: string | null | undefined): string | null {
  if (!tool) return null;
  const mcp = /^mcp__([^_].*?)__(.+)$/.exec(tool);
  if (mcp) return `MCP · ${mcp[1]} › ${mcp[2].replace(/_/g, ' ')}`;
  return /^[a-z]+(_[a-z0-9]+)+$/.test(tool) ? tool.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : tool;
}

/** Insignia del resultado de un comando: el código solo se muestra si el proveedor lo informó. */
export function commandBadge(item: TimelineItem): { tone: 'ok' | 'err'; text: string } | null {
  if (item.status === 'running' || item.status === 'declined' || item.status === 'interrupted') return null;
  const failed = item.status === 'failed' || (item.exitCode != null && item.exitCode !== 0);
  if (failed) return { tone: 'err', text: item.exitCode != null ? tr('código {code}', { code: item.exitCode }) : tr('falló') };
  return item.exitCode === 0 ? { tone: 'ok', text: tr('correcto') } : null;
}

/** Google Orchestrator: ejecutor que atendió la operación (solo si el stream lo expuso). */
function ExecutorTag({ item }: { item: TimelineItem }) {
  return item.executor ? <span className="step-exec">{item.executor}</span> : null;
}

/** Título del razonamiento: «Resumen» solo cuando el proveedor publica un resumen (Codex). */
export function reasoningTitle(item: TimelineItem, agent: string | null): string {
  return (item.isSummary ?? agent === 'codex') ? tr('Resumen del razonamiento') : tr('Razonamiento');
}

/** Vista previa de un diff dentro de la conversación (las primeras líneas; el resto, en el panel). */
function DiffPreview({ ch, root, max = 14 }: { ch: FileChange; root?: string; max?: number }) {
  const lines = useMemo(() => changeLines(ch), [ch]);
  const info = changeInfo(ch);
  const shown = lines.filter((l) => l.type !== 'meta').slice(0, max);
  const rest = lines.filter((l) => l.type !== 'meta').length - shown.length;
  return (
    <div className="diffp">
      <button className="diffp-head" onClick={() => openDiffTab(ch)}>
        <span className="diffp-path">{relativeTo(ch.path, root)}</span>
        {ch.kind === 'add' && <span className="diffp-tag" data-tone="new">{tr('nuevo')}</span>}
        {ch.kind === 'delete' && <span className="diffp-tag" data-tone="del">{tr('eliminado')}</span>}
        <ChangeStats info={info} />
        <PanelRightOpen size={12} className="diffp-open" />
      </button>
      {shown.length > 0 && (
        <pre className="diffp-body selectable">
          {shown.map((l, i) => (
            <span key={i} className="ln" data-t={l.type}>{lineText(l)}</span>
          ))}
          {rest > 0 && <span className="ln" data-t="more">… {tr('{n} líneas más', { n: rest })}</span>}
        </pre>
      )}
    </div>
  );
}

function lineText(l: DiffLine) {
  if (l.type === 'hunk' || l.type === 'meta') return l.text;
  return `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '} ${l.text}`;
}

function verbIcon(kind: string) {
  return kind === 'add' ? <FilePlus2 size={13} /> : kind === 'delete' ? <FileMinus2 size={13} /> : <FilePen size={13} />;
}

/**
 * `live`: el turno sigue en curso (la nota de texto se escribe en streaming). Los comandos y los cambios
 * de archivos quedan contraídos también mientras trabaja (1.0.14): se despliegan solo al pulsar.
 */
export const TimelineEntry = memo(function TimelineEntry({ item, live = false }: { item: TimelineItem; live?: boolean }) {
  useTr();
  const reveal = useContext(RevealStep);
  const agent = useContext(TurnAgent);
  switch (item.kind) {
    case 'reasoning': {
      // Solo llega aquí con texto: los razonamientos sin contenido legible no se muestran.
      return (
        <Step icon={<Sparkles size={13} />} title={reasoningTitle(item, agent)}
          meta={item.durationMs ? fmtDuration(item.durationMs) : undefined} status={item.status}>
          <div className="step-reasoning selectable">{item.text?.trim()}</div>
        </Step>
      );
    }
    case 'text':
      return (
        <div className="activity-note">
          <MessageSquareText size={13} aria-hidden className="activity-note-ic" />
          <div className="min-w-0 flex-1"><Markdown text={item.text ?? ''} streaming={live && item.status === 'running'} /></div>
        </div>
      );
    case 'command': {
      const out = item.output ?? '';
      const failed = item.status === 'failed' || (item.exitCode != null && item.exitCode !== 0);
      const badge = commandBadge(item);
      return (
        <Step
          icon={<SquareTerminal size={13} />}
          title={commandTitle(item)}
          extra={<>
            <ExecutorTag item={item} />
            {badge && <span className="step-badge" data-tone={badge.tone}>{badge.tone === 'ok' ? <Check size={11} /> : <X size={11} />} {badge.text}</span>}
          </>}
          meta={fmtDuration(item.durationMs) || undefined}
          status={failed && item.status !== 'running' ? 'failed' : item.status}
          onOpen={() => openTerminalTab(item)}
          openLabel={tr('Abrir la salida en el panel')}
        >
          {(item.description || commandAction(item)) && <pre className="step-pre selectable mb-2">{displayCommand(item.command)}</pre>}
          {out ? <pre className="step-pre selectable" data-tone={failed ? 'err' : undefined}>{reveal ? out : tail(out)}</pre> : <div className="step-empty">{item.status === 'running' ? tr('Esperando salida…') : tr('Sin salida.')}</div>}
        </Step>
      );
    }
    case 'file_change': {
      const changes = (item.changes ?? []).filter((ch) => ch && typeof ch === 'object');
      const st = useStore.getState();
      const root = activeRoot(st);
      const verb = (k: string) => (k === 'add' ? tr('Creó') : k === 'delete' ? tr('Eliminó') : k === 'write' ? tr('Escribió') : tr('Editó'));
      const { total } = resolveTurnChanges([{ ...item, status: 'completed', changes }], root);
      const running = item.status === 'running';
      const firstPath = safeStr(changes[0]?.path);
      const label = firstPath ? basename(firstPath) : tr('un archivo');
      const title =
        changes.length === 1 ? <>{running ? tr('Editando') : verb(safeStr(changes[0]?.kind, 'update'))} <b>{label}</b></>
          : changes.length > 1 ? <>{running ? tr('Editando {n} archivos', { n: changes.length }) : tr('Editó {n} archivos', { n: changes.length })}</>
            : <>{running ? tr('Editando') : tr('Editó')} <b>{tr('un archivo')}</b></>;
      return (
        <Step
          icon={verbIcon(changes.length === 1 ? safeStr(changes[0]?.kind, 'update') : 'update')}
          title={<span className={running ? 'live-text' : undefined}>{title}</span>}
          extra={<><ExecutorTag item={item} /><span className="step-stats"><ChangeStats info={total} /></span></>}
          status={item.status}
        >
          {changes.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {changes.map((ch, i) => <DiffPreview key={i} ch={{ ...ch, path: safeStr(ch.path), kind: safeStr(ch.kind, 'update') }} root={root} max={changes.length > 1 ? 8 : 14} />)}
            </div>
          )}
        </Step>
      );
    }
    case 'web_search':
      return <Step icon={<Globe size={13} />} title={<>{tr('Buscó en la web')} <b>{asText(item.query) || ''}</b></>} status={item.status} />;
    case 'plan':
      return (
        <Step icon={<ListChecks size={13} />} title={tr('Plan de trabajo')} status={item.status} defaultOpen>
          <div className="step-plan">
            <Markdown text={item.text ?? ''} />
          </div>
        </Step>
      );
    case 'notice':
      return <Step icon={<Info size={13} />} title={<span className="muted">{item.text ? trBackend(item.text) : item.text}</span>} status="completed" />;
    case 'tool': {
      const { title, path, icon } = toolSummary(item);
      const result = asText(item.result);
      const visuals = item.status === 'completed' ? toolVisuals(item.result) : [];
      const hasDetail = (item.input != null && item.tool !== 'Read') || !!result;
      return (
        <Step
          icon={icon}
          title={<span className={item.status === 'running' ? 'live-text' : undefined}>{title}</span>}
          extra={<ExecutorTag item={item} />}
          status={item.status}
          onOpen={path ? () => openFileTab(path) : undefined}
          openLabel={tr('Abrir el archivo en el panel')}
        >
          {hasDetail ? (
            <>
              {item.input != null && <pre className="step-pre selectable mb-2">{reveal ? asText(item.input) : tail(asText(item.input), 3000)}</pre>}
              {visuals.length > 0 && <div className="visual-tool-actions">{visuals.map((source, i) => (
                <button key={i} type="button" className="btn" onClick={() => openVisualTab(source, VISUAL_LABEL[source.kind] + ' · ' + (item.tool ?? tr('Herramienta')))}>
                  {tr('Vista previa {kind}', { kind: VISUAL_LABEL[source.kind] })}
                </button>
              ))}</div>}
              {result && <pre className="step-pre selectable" data-tone={item.status === 'failed' ? 'err' : undefined}>{reveal ? result : tail(result, 4000)}</pre>}
            </>
          ) : undefined}
        </Step>
      );
    }
    default:
      return null;
  }
});
