import type { FileChange, Message, RunView, TimelineItem, Usage } from './types';

/** Devuelve `v` solo si es cadena; evita que `null` o tipos inesperados rompan `.replaceAll`/`.trim`. */
export function safeStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function cleanInputValue(value: unknown, depth = 0): unknown {
  if (value === null) return undefined;
  if (depth > 8) return value;
  if (Array.isArray(value)) return value.map((item) => cleanInputValue(item, depth + 1)).filter((item) => item !== undefined);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null) continue;
      const cleaned = cleanInputValue(v, depth + 1);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return value;
}

function sanitizeChange(raw: unknown): FileChange | null {
  if (!raw || typeof raw !== 'object') return null;
  const ch = raw as Record<string, unknown>;
  const path = safeStr(ch.path);
  const edits = Array.isArray(ch.edits)
    ? ch.edits.map(sanitizeChange).filter((e): e is FileChange => e !== null)
    : undefined;
  return {
    ...(ch as unknown as FileChange),
    path,
    kind: safeStr(ch.kind, 'update') || 'update',
    diff: typeof ch.diff === 'string' ? ch.diff : undefined,
    oldText: typeof ch.oldText === 'string' ? ch.oldText : undefined,
    newText: typeof ch.newText === 'string' ? ch.newText : undefined,
    rawPatch: typeof ch.rawPatch === 'string' ? ch.rawPatch : undefined,
    ...(edits ? { edits } : {}),
  };
}

function hasNonEmptyInput(input: unknown): boolean {
  if (input == null) return false;
  if (typeof input === 'string') return input.trim().length > 0;
  if (typeof input === 'object') return Object.keys(input as Record<string, unknown>).length > 0;
  return true;
}

/** Normaliza un elemento de la cronología para eliminar `null` de streaming o SQLite antes de llegar a React. */
export function sanitizeTimelineItem(raw: unknown): TimelineItem {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const changes = Array.isArray(src.changes)
    ? src.changes.map(sanitizeChange).filter((c): c is FileChange => c !== null && (!!c.path || c.diff != null || c.newText != null || c.oldText != null))
    : undefined;
  const cleanResult = src.result === null
    ? undefined
    : typeof src.result === 'string'
      ? src.result
      : src.result && typeof src.result === 'object'
        ? cleanInputValue(src.result)
        : src.result;
  return {
    ...(src as unknown as TimelineItem),
    id: safeStr(src.id),
    kind: (safeStr(src.kind, 'notice') || 'notice') as TimelineItem['kind'],
    status: (safeStr(src.status, 'completed') || 'completed') as TimelineItem['status'],
    text: typeof src.text === 'string' ? src.text : '',
    command: typeof src.command === 'string' ? src.command : undefined,
    description: typeof src.description === 'string' ? src.description : undefined,
    cwd: typeof src.cwd === 'string' ? src.cwd : undefined,
    output: typeof src.output === 'string' ? src.output : undefined,
    tool: typeof src.tool === 'string' ? src.tool : undefined,
    providerTool: typeof src.providerTool === 'string' ? src.providerTool : undefined,
    executor: typeof src.executor === 'string' ? src.executor : undefined,
    diff: typeof src.diff === 'string' ? src.diff : undefined,
    decision: typeof src.decision === 'string' ? src.decision : undefined,
    input: src.input === null ? undefined : cleanInputValue(src.input),
    result: cleanResult,
    query: src.query === null ? undefined : typeof src.query === 'string' ? src.query : cleanInputValue(src.query),
    ...(changes ? { changes } : {}),
  };
}

/** Fusiona actualizaciones de un mismo ítem evitando que un evento final con campos nulos o vacíos pise datos reales previos. */
export function mergeTimelineItem(prev: TimelineItem, incoming: TimelineItem): TimelineItem {
  const prevClean = sanitizeTimelineItem(prev);
  const nextClean = sanitizeTimelineItem(incoming);
  const mergedInput = hasNonEmptyInput(nextClean.input)
    ? (typeof prevClean.input === 'object' && prevClean.input && !Array.isArray(prevClean.input)
      && typeof nextClean.input === 'object' && nextClean.input && !Array.isArray(nextClean.input))
      ? { ...(prevClean.input as Record<string, unknown>), ...(nextClean.input as Record<string, unknown>) }
      : nextClean.input
    : prevClean.input;
  const keepPrevChanges = (!nextClean.changes?.length || nextClean.changes.every((c) => !c.path))
    && !!prevClean.changes?.some((c) => !!c.path);
  const nextCmd = safeStr(nextClean.command).trim();
  const prevCmd = safeStr(prevClean.command).trim();
  const genericCmd = !nextCmd || nextCmd === nextClean.providerTool || nextCmd === nextClean.tool || nextCmd === 'run_command';
  return {
    ...prevClean,
    ...nextClean,
    text: nextClean.text || prevClean.text || '',
    output: nextClean.output ?? prevClean.output,
    diff: nextClean.diff ?? prevClean.diff,
    tool: nextClean.tool ?? prevClean.tool,
    providerTool: nextClean.providerTool ?? prevClean.providerTool,
    executor: nextClean.executor ?? prevClean.executor,
    description: nextClean.description ?? prevClean.description,
    cwd: nextClean.cwd ?? prevClean.cwd,
    input: mergedInput,
    result: nextClean.result !== undefined ? nextClean.result : prevClean.result,
    query: nextClean.query !== undefined ? nextClean.query : prevClean.query,
    command: genericCmd && prevCmd && prevCmd !== 'run_command' ? prevClean.command : (nextClean.command ?? prevClean.command),
    changes: keepPrevChanges ? prevClean.changes : (nextClean.changes ?? prevClean.changes),
  };
}

/** Normaliza un mensaje completo cargado desde SQLite o recibido por eventos. */
export function sanitizeMessage(raw: Message): Message {
  const src = raw as unknown as Record<string, unknown>;
  const items = Array.isArray(src.items) ? src.items.map(sanitizeTimelineItem) : null;
  return {
    ...raw,
    content: safeStr(src.content),
    error: typeof src.error === 'string' ? src.error : null,
    model: typeof src.model === 'string' ? src.model : null,
    effort: typeof src.effort === 'string' ? src.effort : null,
    items,
  };
}

/**
 * Reconcilia los elementos de streaming en vivo con los elementos definitivos al cerrar el turno (1.0.31).
 * - Deduplica por `id` estable y conserva el orden cronológico entre texto y tarjetas de herramientas.
 * - Fusiona cada bloque definitivo sobre su bloque transmitido (`mergeTimelineItem`) sin perder campos ni texto.
 * - Si el cierre no trajo elementos (o dejó alguno en `running`), conserva lo transmitido cerrando su estado.
 */
export function reconcileTimelineItems(
  liveItems: readonly TimelineItem[],
  finalItems: readonly TimelineItem[] | null | undefined,
  status: Message['status'],
): TimelineItem[] {
  const closedStatus: TimelineItem['status'] = status === 'done' ? 'completed' : 'interrupted';
  const close = (item: TimelineItem): TimelineItem =>
    item.status === 'running' ? { ...item, status: closedStatus } : item;
  const order: string[] = [];
  const byId = new Map<string, TimelineItem>();
  const put = (raw: TimelineItem, preferMerge: boolean) => {
    const clean = sanitizeTimelineItem(raw);
    if (!clean.id) return;
    const prev = byId.get(clean.id);
    if (!prev) {
      order.push(clean.id);
      byId.set(clean.id, clean);
    } else if (preferMerge) {
      byId.set(clean.id, mergeTimelineItem(prev, clean));
    }
  };
  for (const item of liveItems) put(item, true);
  if (finalItems && finalItems.length > 0) {
    // Si los ítems definitivos traen IDs reconciliados, se fusionan in-place manteniendo el orden del streaming.
    for (const item of finalItems) put(item, true);
    // Elimina bloques vacíos en `running` que no existan en `finalItems` (p. ej. bloques cerrados sin texto).
    const finalIds = new Set(finalItems.map((it) => sanitizeTimelineItem(it).id).filter(Boolean));
    return order
      .map((id) => byId.get(id)!)
      .filter((item) => finalIds.has(item.id) || (item.kind !== 'text' || !!item.text?.trim()))
      .map(close);
  }
  return order.map((id) => close(byId.get(id)!));
}

/** Reconcilia el mensaje definitivo recibido en `finished` con el estado en vivo del `RunView`. */
export function reconcileFinishedMessage(
  run: Pick<RunView, 'items' | 'usage' | 'resolvedModel' | 'model'>,
  incoming: Message | null,
  mergeUsage?: (prev: Usage | null | undefined, next: Usage | null | undefined) => Usage | null,
): Message | null {
  if (!incoming) return null;
  const clean = sanitizeMessage(incoming);
  const items = reconcileTimelineItems(run.items, clean.items, clean.status);
  const derivedContent = items
    .filter((i) => i.kind === 'text' && typeof i.text === 'string' && i.text.trim().length > 0)
    .map((i) => i.text!.trim())
    .join('\n\n');
  const content = clean.content.trim() ? clean.content : derivedContent;
  const usage = mergeUsage ? mergeUsage(run.usage, clean.usage) : (clean.usage ?? run.usage);
  return {
    ...clean,
    items,
    content,
    usage,
  };
}
