import { diffLines, diffStats, parseUnified, TURN_DIFF_PATH, type DiffLine } from './diff';
import { extractAgyFileChanges } from './agyDiff';
import type { FileChange, TimelineItem } from './types';

export type DiffState = 'available' | 'partial' | 'unavailable' | 'empty';
export interface ChangeInfo { state: DiffState; stats?: { added: number; removed: number }; binary?: boolean }

/** Identidad de presentación, nunca autorización. No elimina '..' ni compara basenames. */
export function changePath(path: string, root?: string, foldCase = true): string {
  const raw = typeof path === 'string' ? path : '';
  let value = raw.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
  value = value.split('/').filter((part) => part !== '.').join('/');
  const base = typeof root === 'string' ? root.replaceAll('\\', '/').replace(/\/$/, '') : undefined;
  const windows = /^[a-z]:\//i.test(base ?? value);
  const compare = (s: string) => windows ? s.toLowerCase() : s;
  if (base && compare(value).startsWith(compare(base) + '/')) value = value.slice(base.length + 1);
  if (value.split('/').includes('..')) return 'unsafe:' + raw;
  return foldCase ? compare(value) : value;
}

const GIT_HEADER = 'diff --git ';
const DEV_NULL = '/dev/null';
// Dos rutas de 4 KiB, incluso si Git representa cada byte con cuatro caracteres octales.
const MAX_GIT_HEADER = 36 * 1024;
const pathEncoder = new TextEncoder();
const pathDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const gitEscapes = new Map<number, number>([
  [34, 34], [92, 92], [97, 7], [98, 8], [102, 12], [110, 10], [114, 13], [116, 9], [118, 11],
]);

function quotedEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '"') return i;
    if (text[i] === '\\') i++;
  }
  return -1;
}

/** Decodifica los escapes de Git en el mismo búfer UTF-8, sin expandir sus bytes. */
function patchPath(text: string, tabSuffix = false): string | undefined {
  if (!text || text.length > MAX_GIT_HEADER) return undefined;
  if (!text.startsWith('"')) {
    const tab = tabSuffix ? text.indexOf('\t') : -1;
    const path = tab === -1 ? text : text.slice(0, tab);
    return path && !/["\x00-\x1f\x7f]/.test(path) ? path : undefined;
  }
  const end = quotedEnd(text, 0);
  if (end < 2 || end !== text.length - 1 && !(tabSuffix && text[end + 1] === '\t')) return undefined;
  const bytes = pathEncoder.encode(text.slice(1, end));
  let written = 0;
  for (let i = 0; i < bytes.length; i++) {
    let byte = bytes[i];
    if (byte === 92) {
      const code = bytes[++i];
      if (code >= 48 && code <= 51) {
        const second = bytes[++i] - 48;
        const third = bytes[++i] - 48;
        if (!(second >= 0 && second <= 7 && third >= 0 && third <= 7)) return undefined;
        byte = (code - 48) * 64 + second * 8 + third;
      } else {
        const decoded = gitEscapes.get(code);
        if (decoded === undefined) return undefined;
        byte = decoded;
      }
    } else if (byte < 32 || byte === 127) return undefined;
    if (byte === 0) return undefined;
    bytes[written++] = byte;
  }
  try { return pathDecoder.decode(bytes.subarray(0, written)); }
  catch { return undefined; }
}

function gitPrefix(path: string, side: 'a' | 'b'): boolean {
  return path[0] === side && (path[1] === '/' || path[1] === '\\');
}

function stripGitPrefix(path: string, side: 'a' | 'b'): string {
  return gitPrefix(path, side) ? path.slice(2) : path;
}

function gitHeaderPath(raw: string, before?: string, after?: string): string | undefined {
  if (raw.length > MAX_GIT_HEADER) return undefined;
  const quote = raw.indexOf('"');
  const firstSpace = raw.indexOf(' ');
  const multipleSpaces = firstSpace !== raw.lastIndexOf(' ');
  let separator: number;
  if (quote === 0) {
    const end = quotedEnd(raw, 0);
    if (end === -1) return undefined;
    separator = end + 1;
  } else if (quote > 0) separator = quote - 1;
  else if (!multipleSpaces) separator = firstSpace;
  // Los metadatos fijan una frontera aunque un nombre incluya la secuencia « b/».
  else if (after !== undefined) separator = raw.length - after.length - 3;
  else if (before !== undefined) separator = before.length + 2;
  // Sin metadatos, dos rutas con espacios solo se acreditan si tienen el mismo nombre.
  // El separador es el punto medio: la normalización de barras conserva la longitud.
  else separator = (raw.length - 1) / 2;

  if (!Number.isInteger(separator) || raw[separator] !== ' ') return undefined;
  const left = patchPath(raw.slice(0, separator));
  const right = patchPath(raw.slice(separator + 1));
  if (!left || !right || left === DEV_NULL || right === DEV_NULL) return undefined;
  const prefixed = gitPrefix(left, 'a') && gitPrefix(right, 'b');
  if (!prefixed && (gitPrefix(left, 'a') || gitPrefix(right, 'b') || quote === -1 && multipleSpaces)) return undefined;
  const old = prefixed ? left.slice(2) : left;
  const next = prefixed ? right.slice(2) : right;
  if (!old || !next) return undefined;
  if (before !== undefined && before !== old || after !== undefined && after !== next) return undefined;
  if (quote === -1 && multipleSpaces && (before === undefined || after === undefined)) {
    // Una sola ruta explícita basta para altas/bajas: Git repite el nombre en ambas posiciones.
    if (old.replaceAll('\\', '/') !== next.replaceAll('\\', '/')) return undefined;
  }
  return next;
}

function patchBlocks(diff: string): string[] {
  return diff.split(/(?<=\n)(?=diff --git )/).filter(Boolean);
}

function patchChange(block: string): FileChange | undefined {
  const metadata = new Map<string, string>();
  const fields = ['--- ', '+++ ', 'rename from ', 'rename to ', 'copy from ', 'copy to '];
  const git = block.startsWith(GIT_HEADER);
  let header: string | undefined;
  for (let start = 0; start < block.length;) {
    const newline = block.indexOf('\n', start);
    let end = newline === -1 ? block.length : newline;
    if (block[end - 1] === '\r') end--;
    if (start === 0 && git) {
      if (end - GIT_HEADER.length > MAX_GIT_HEADER) return undefined;
      header = block.slice(GIT_HEADER.length, end);
    } else {
      if (block.startsWith('@@ ', start) || block.startsWith('GIT binary patch', start)) break;
      const field = fields.find((prefix) => block.startsWith(prefix, start));
      if (field) {
        if (metadata.has(field) || end - start - field.length > MAX_GIT_HEADER) return undefined;
        const path = patchPath(block.slice(start + field.length, end), field === '--- ' || field === '+++ ');
        if (path === undefined) return undefined;
        metadata.set(field, path);
      }
    }
    if (newline === -1) break;
    start = newline + 1;
  }
  const old = metadata.get('--- '), next = metadata.get('+++ ');
  const rename = metadata.has('rename from ') || metadata.has('rename to ');
  const copy = metadata.has('copy from ') || metadata.has('copy to ');
  const source = metadata.get('rename from ') ?? metadata.get('copy from ');
  const target = metadata.get('rename to ') ?? metadata.get('copy to ');
  const before = old && old !== DEV_NULL ? stripGitPrefix(old, 'a') : undefined;
  const after = next && next !== DEV_NULL ? stripGitPrefix(next, 'b') : undefined;
  if (rename && copy || source && before !== undefined && source !== before || target && after !== undefined && target !== after) return undefined;
  const path = header !== undefined ? gitHeaderPath(header, source ?? before, target ?? after) : target ?? after ?? before;
  return path ? { path, kind: old === DEV_NULL ? 'add' : next === DEV_NULL ? 'delete' : 'update', diff: block } : undefined;
}

export function splitTurnDiff(diff: string, _knownPaths: string[] = []): FileChange[] {
  return patchBlocks(diff).flatMap((block) => patchChange(block) ?? []);
}

/** Escritura de un archivo completo cuyo contenido previo no se conoce. */
const overwrite = (change: FileChange) => change.kind === 'write' && change.newText != null && change.oldText == null && change.diff == null;

/** Cabeceras con las que empieza un parche unificado (o su aviso de binario). */
const UNIFIED_START = /^(?:diff --git |--- |@@ |index |Binary files |GIT binary patch|old mode |new file mode |deleted file mode |similarity index )/;

/**
 * Codex publica en `diff` el contenido completo de un archivo creado o eliminado, no un parche. Se
 * reinterpreta como texto nuevo/anterior para que el diff se reconstruya entero (1.0.24). Un `diff`
 * vacío no aporta nada: se descarta para que cuenten el antes/después de la herramienta si existen.
 */
export function normalizeChange(change: FileChange): FileChange {
  if (typeof change.diff !== 'string' || change.path === TURN_DIFF_PATH) return change;
  if (!change.diff.trim()) {
    const { diff: _empty, ...rest } = change;
    return rest;
  }
  if (UNIFIED_START.test(change.diff)) return change;
  const { diff, ...rest } = change;
  if (change.kind === 'add' && change.newText == null) return { ...rest, newText: diff };
  if (change.kind === 'delete' && change.oldText == null) return { ...rest, oldText: diff };
  return change;
}

const infos = new WeakMap<FileChange, ChangeInfo>();
const lineCache = new WeakMap<FileChange, DiffLine[]>();
export function changeInfo(original: FileChange): ChangeInfo {
  const cached = infos.get(original);
  if (cached) return cached;
  const change = original.edits ? original : normalizeChange(original);
  let info: ChangeInfo;
  if (change.edits) {
    const parts = change.edits.map(changeInfo);
    const known = parts.filter((p) => p.stats);
    info = { state: known.length ? 'partial' : 'unavailable', stats: known.length ? known.reduce((a, p) => ({ added: a.added + p.stats!.added, removed: a.removed + p.stats!.removed }), { added: 0, removed: 0 }) : undefined };
    if (change.aggregate) {
      const binary = parts.some((p) => p.binary);
      info = { ...info, state: parts.every((p) => p.state === 'unavailable') ? 'unavailable' : parts.some((p) => p.state === 'unavailable' || p.state === 'partial') || binary && known.length > 0 ? 'partial' : parts.every((p) => p.state === 'empty') ? 'empty' : 'available', ...(binary && !known.length ? { binary: true } : {}) };
    }
  } else if (change.diff != null) info = unifiedInfo(change.diff);
  else if (change.oldText != null && change.newText != null || change.kind === 'add' && change.newText != null || change.kind === 'delete' && change.oldText != null) {
    const lines = changeLines(change);
    const stats = diffStats(lines);
    info = { state: lines[0]?.type === 'meta' ? 'partial' : stats.added || stats.removed ? 'available' : 'empty', stats };
  } else if (overwrite(change)) info = { state: 'partial' };
  else info = { state: 'unavailable' };
  // Una escritura completa sin el contenido anterior (Google `write_to_file`, historial previo a
  // 1.0.24) muestra sus líneas en el diff (`changeLines`) pero sin recuento: no se inventan −0
  // (contrato C02). Un archivo nuevo llega como `add` y sí tiene recuento completo.
  if (change.aggregate && change.coverage) info = change.coverage;
  if (change.partial) info = { ...info, state: 'partial' };
  infos.set(original, info);
  return info;
}

/**
 * Hay algo que abrir: líneas de texto reconstruibles. Un binario sin estadísticas o un cambio sin
 * ninguna fuente de diff se presenta como fila discreta, sin botón (1.0.24).
 */
export function hasDiffContent(change: FileChange): boolean {
  const info = changeInfo(change);
  if (info.state === 'unavailable') return false;
  if (info.binary && !info.stats) return false;
  return info.state !== 'empty' || !!rawChangePatch(change);
}

/** Recuento lineal sin construir miles de filas durante la apertura del resumen. */
export function unifiedInfo(diff: string): ChangeInfo {
  const text = typeof diff === 'string' ? diff : '';
  const binary = /^(?:Binary files |GIT binary patch|Archivo nuevo binario)/m.test(text);
  let added = 0, removed = 0, old = 0, next = 0, hunks = 0, partial = false;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const h = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (h) { partial ||= old !== 0 || next !== 0; old = Number(h[1] ?? 1); next = Number(h[2] ?? 1); hunks++; }
    else if (old > 0 || next > 0) {
      if (line.startsWith('\\')) continue;
      if (line.startsWith('+') && next > 0) { next--; added++; }
      else if (line.startsWith('-') && old > 0) { old--; removed++; }
      else if (line.startsWith(' ') && old > 0 && next > 0) { old--; next--; }
      else partial = true;
    } else if (/^[+-]/.test(line) && !/^(---|\+\+\+)/.test(line)) partial = true;
  }
  partial ||= old !== 0 || next !== 0;
  if (binary && !hunks) {
    const incomplete = patchBlocks(diff).some((block) => /^GIT binary patch\r?$/m.test(block) && !completeBinaryPatch(block));
    return { state: incomplete ? 'partial' : 'available', binary: true };
  }
  const modeOnly = /^old mode \d+$/m.test(diff) && /^new mode \d+$/m.test(diff) && !/^index /m.test(diff);
  const renameOnly = /^similarity index 100%$/m.test(diff) && (['rename', 'copy'].some((kind) => diff.includes('\n' + kind + ' from ') && diff.includes('\n' + kind + ' to ')));
  const emptyFile = /^(?:new|deleted) file mode /m.test(diff) && /^index (?:0+\.\.e69de29[0-9a-f]*|e69de29[0-9a-f]*\.\.0+)(?: |$)/m.test(diff);
  if (!hunks && diff.trim() && !modeOnly && !renameOnly && !emptyFile) return { state: 'unavailable' };
  return { state: partial || binary ? 'partial' : added || removed ? 'available' : 'empty', stats: partial && !added && !removed ? undefined : { added, removed }, ...(binary ? { binary: true } : {}) };
}

export function changeLines(original: FileChange): DiffLine[] {
  const cached = lineCache.get(original);
  if (cached) return cached;
  const change = original.edits ? original : normalizeChange(original);
  const lines: DiffLine[] = change.edits ? change.edits.flatMap((edit, i) => [{ type: 'meta' as const, text: `# ${i + 1} · ${edit.path}` }, ...changeLines(edit)])
    : change.diff != null ? parseUnified(change.diff)
    : change.oldText != null && change.newText != null || change.kind === 'add' && change.newText != null || change.kind === 'delete' && change.oldText != null
      || overwrite(change)
      ? diffLines(change.oldText ?? '', change.newText ?? '') : [];
  lineCache.set(original, lines);
  return lines;
}

interface TurnChanges { changes: FileChange[]; total: ChangeInfo; turnDiff?: string; full: FileChange }
function reliableNet(patch: FileChange, edits: FileChange[]): boolean {
  if (edits.length === 1 && edits[0].diff === patch.diff) return true;
  if (edits.length === 1 && edits[0].diff != null) {
    const effective = (change: FileChange) => changeLines(change).filter((line) => 'oldNo' in line || line.text.startsWith('\\ No newline'));
    const evidence = effective(edits[0]);
    const candidate = effective(patch);
    return !changeInfo(patch).binary && evidence.some((line) => line.type === 'add' || line.type === 'del') &&
      JSON.stringify(evidence) === JSON.stringify(candidate);
  }
  if (edits.some((e, i) => e.oldText == null || e.newText == null || i > 0 && edits[i - 1].newText !== e.oldText)) return false;
  const expected: FileChange = { path: patch.path, kind: 'update', oldText: edits[0].oldText, newText: edits.at(-1)!.newText };
  if (!['available', 'empty'].includes(changeInfo(expected).state)) return false;
  // El orden +/- de las líneas puede diferir entre Git y LCS; se verifica cada secuencia por separado.
  return (['add', 'del'] as const).every((type) => {
    const rows = (change: FileChange) => changeLines(change)
      .filter((line): line is Extract<DiffLine, { oldNo: number | null }> => line.type === type);
    const expectedRows = rows(expected), patchRows = rows(patch);
    return expectedRows.length === patchRows.length && expectedRows.every((row, i) =>
      row.text === patchRows[i].text && row.oldNo === patchRows[i].oldNo && row.newNo === patchRows[i].newNo);
  });
}
const turns = new WeakMap<TimelineItem[], { root?: string; result: TurnChanges }>();
export function resolveTurnChanges(items: TimelineItem[], root?: string): TurnChanges {
  const cached = turns.get(items);
  if (cached && cached.root === root) return cached.result;
  const aggregate = items.findLast((i) => i.kind === 'diff' && i.diff != null);
  const turnDiff = aggregate?.diff ?? undefined;
  const eventOrder = new Map<FileChange, number | undefined>();
  const byPath = new Map<string, FileChange[]>();
  for (const item of items) {
    if (item.status !== 'completed') continue;
    const itemChanges = item.kind === 'file_change' ? (item.changes ?? []) : item.kind === 'tool' ? extractAgyFileChanges(item) : [];
    if (!itemChanges.length) continue;
    for (const change of itemChanges) {
      if (!change || typeof change.path !== 'string' && change.diff == null && change.newText == null && change.oldText == null) continue;
      const safeChange = typeof change.path === 'string' ? change : { ...change, path: '' };
      const key = changePath(safeChange.path, root, false);
      const list = byPath.get(key) ?? [];
      list.push(safeChange); byPath.set(key, list);
      eventOrder.set(safeChange, item.changeSequence);
    }
  }
  const patches = turnDiff == null ? [] : splitTurnDiff(turnDiff);
  const patchGroups = new Map<string, FileChange[]>();
  for (const patch of patches) {
    const key = changePath(patch.path, root, false);
    patchGroups.set(key, [...patchGroups.get(key) ?? [], patch]);
  }
  const changes: FileChange[] = [];
  const consumed = new Set<string>();
  const selected = new Set<string>();
  let discrepancy = false;
  for (const [key, list] of byPath) {
    let patchKey = patchGroups.has(key) ? key : undefined;
    if (!patchKey && /^[a-z]:[\\/]/i.test(root ?? '') && !key.startsWith('unsafe:')) {
      const candidates = [...patchGroups.keys()].filter((p) => p.toLowerCase() === key.toLowerCase());
      const sources = [...byPath.keys()].filter((p) => p.toLowerCase() === key.toLowerCase());
      // NTFS puede tener directorios sensibles a mayúsculas: una colisión nunca se fusiona.
      if (candidates.length === 1 && sources.length === 1) patchKey = candidates[0];
    }
    if (patchKey) consumed.add(patchKey);
    const matches = patchKey ? patchGroups.get(patchKey) : undefined;
    const patch = matches?.length === 1 ? matches[0] : undefined;
    const complete = patch && ['available', 'empty'].includes(changeInfo(patch).state);
    const notOlder = list.every((edit) => eventOrder.get(edit) == null ||
      aggregate?.changeSequence != null && aggregate.changeSequence >= eventOrder.get(edit)!);
    if (patch && complete && (reliableNet(patch, list) || notOlder && list.every((c) => changeInfo(c).state === 'unavailable'))) {
      changes.push({ ...patch, path: list[0].path });
      selected.add(patch.diff!);
    } else {
      discrepancy ||= turnDiff != null;
      changes.push(list.length === 1 ? list[0] : { path: list[0].path, kind: list[0].kind, edits: list });
    }
  }
  for (const [key, list] of patchGroups) if (!consumed.has(key)) {
    changes.push(list.length === 1 ? list[0] : { path: list[0].path, kind: 'update', edits: list });
    if (list.length === 1) selected.add(list[0].diff!);
  }
  const blocks = turnDiff == null ? [] : patchBlocks(turnDiff);
  const attributed = new Set(patches.map((patch) => patch.diff));
  const unassigned = blocks.filter((block) => !attributed.has(block));
  if (changes.length && unassigned.length) {
    changes.push({ path: TURN_DIFF_PATH, kind: 'update', diff: unassigned.join(''), partial: true });
  }
  if (!changes.length && turnDiff != null) changes.push({ path: TURN_DIFF_PATH, kind: 'update', diff: turnDiff });
  const unresolved = unassigned.some((block) => block.startsWith('diff --git '));
  const parts = changes.map(changeInfo);
  const known = parts.filter((p) => p.stats);
  const incomplete = discrepancy || unresolved || parts.some((p) => p.state === 'partial' || p.state === 'unavailable');
  const binary = parts.some((p) => p.binary);
  const anyAvailable = parts.some((p) => p.state !== 'unavailable');
  let total: ChangeInfo = { state: !anyAvailable ? 'unavailable' : incomplete ? 'partial' : parts.every((p) => p.state === 'empty') ? 'empty' : 'available',
    ...(binary && !known.length ? { binary: true } : {}),
    stats: known.length ? known.reduce((a, p) => ({ added: a.added + p.stats!.added, removed: a.removed + p.stats!.removed }), { added: 0, removed: 0 }) : undefined };
  if (turnDiff != null) {
    const general = unifiedInfo(turnDiff);
    // Con rutas resueltas se suman los archivos complementarios una vez. Un general que omite
    // otra ruta conocida no debe borrar sus estadísticas. Sin rutas solo acredita el total global.
    if (!unresolved && changes.length === 1 && changes[0].path === TURN_DIFF_PATH && general.stats) total = general;
    else if (general.state === 'partial' && !blocks.every((block) => ['available', 'empty'].includes(unifiedInfo(block).state)) && total.state !== 'unavailable') total = { ...total, state: 'partial' };
  }
  const completePatch = turnDiff && !discrepancy && blocks.every((block) => selected.has(block) || unassigned.includes(block)) && canCopyPatch(turnDiff) ? turnDiff : undefined;
  const full: FileChange = {
    path: TURN_DIFF_PATH, kind: 'update', edits: changes, aggregate: true, coverage: total, partial: total.state === 'partial',
    rawPatch: completePatch ?? (changes.length === 1 ? rawChangePatch(changes[0]) : undefined),
  };
  // El contenedor general comparte exactamente el contrato y las estadísticas del resumen.
  infos.set(full, total);
  const result = { changes, total, turnDiff, full };
  turns.set(items, { root, result });
  return result;
}

function completeBinaryPatch(block: string): boolean {
  const match = /^GIT binary patch\r?\n([\s\S]*)$/m.exec(block);
  if (!match || !/^index [0-9a-f]+\.\.[0-9a-f]+/m.test(block)) return false;
  const body = match[1].replace(/\r\n/g, '\n');
  if (!body.endsWith('\n\n')) return false;
  const sections = body.slice(0, -2).split('\n\n');
  return sections.length <= 2 && sections.every((section) => {
    const [header, ...lines] = section.split('\n');
    return /^(literal|delta) \d+$/.test(header) && lines.length > 0 && lines.every((line) => {
      if (!/^[A-Za-z][0-9A-Za-z!#$%&()*+\-;<=>?@^_\x60{|}~]+$/.test(line)) return false;
      const code = line.charCodeAt(0);
      const length = code <= 90 ? code - 64 : code - 70;
      return line.length === 1 + Math.ceil(length / 4) * 5;
    });
  });
}

function canCopyPatch(diff: string | null | undefined): diff is string {
  if (!diff?.trim()) return false;
  return patchBlocks(diff).every((block) => {
    if (block.startsWith(GIT_HEADER) && !patchChange(block)) return false;
    const part = unifiedInfo(block);
    if (part.state !== 'available' && part.state !== 'empty') return false;
    return part.binary ? completeBinaryPatch(block)
      : part.state === 'empty' ? block.startsWith('diff --git ')
        : block.endsWith('\n') && /^--- .+\r?\n\+\+\+ .+\r?$/m.test(block) && /^@@ /m.test(block);
  });
}

export function rawChangePatch(change: FileChange): string | undefined {
  if (change.rawPatch) return change.rawPatch;
  return !change.partial && canCopyPatch(change.diff) ? change.diff : undefined;
}

export const collectChanges = (items: TimelineItem[], root?: string) => resolveTurnChanges(items, root).changes;
