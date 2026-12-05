import { diffLines, diffStats, parseUnified, TURN_DIFF_PATH, type DiffLine } from './diff';
import type { FileChange, TimelineItem } from './types';

export type DiffState = 'available' | 'partial' | 'unavailable' | 'empty';
export interface ChangeInfo { state: DiffState; stats?: { added: number; removed: number }; binary?: boolean }

/** Identidad de presentación, nunca autorización. No elimina '..' ni compara basenames. */
export function changePath(path: string, root?: string, foldCase = true): string {
  let value = path.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
  value = value.split('/').filter((part) => part !== '.').join('/');
  const base = root?.replaceAll('\\', '/').replace(/\/$/, '');
  const windows = /^[a-z]:\//i.test(base ?? value);
  const compare = (s: string) => windows ? s.toLowerCase() : s;
  if (base && compare(value).startsWith(compare(base) + '/')) value = value.slice(base.length + 1);
  if (value.split('/').includes('..')) return 'unsafe:' + path;
  return foldCase ? compare(value) : value;
}

/** Cabeceras Git entrecomilladas (incluido UTF-8 octal), sin evaluar escapes como código. */
function patchPath(text: string, prefix = true): string | undefined {
  let path = text.split('\t', 1)[0];
  if (path.startsWith('"')) {
    if (!/^"(?:\\.|[^"\\])*"$/.test(path)) return undefined;
    const bytes: number[] = [];
    const encoder = new TextEncoder();
    const escapes: Record<string, string> = { '"': '"', '\\': '\\', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
    for (const token of path.slice(1, -1).matchAll(/\\([0-3][0-7]{2}|.)|./gu)) {
      const escaped = token[1];
      if (!escaped) bytes.push(...encoder.encode(token[0]));
      else if (escaped.length === 3) bytes.push(parseInt(escaped, 8));
      else if (Object.hasOwn(escapes, escaped)) bytes.push(escapes[escaped].charCodeAt(0));
      else return undefined;
    }
    try { path = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(bytes)); }
    catch { return undefined; }
  }
  if (path === '/dev/null') return undefined;
  return prefix ? path.replace(/^[ab][\\/]/, '') : path;
}

function patchBlocks(diff: string): string[] {
  return diff.split(/(?=^diff --git )/m).filter(Boolean);
}

export function splitTurnDiff(diff: string, _knownPaths: string[] = []): FileChange[] {
  // Git diffs son la fuente inequívoca. Los diffs sin diff --git solo admiten una pareja de cabeceras.
  const blocks = patchBlocks(diff);
  if (blocks.length === 1 && !blocks[0].startsWith('diff --git ') && (blocks[0].match(/^--- /gm)?.length ?? 0) > 1) return [];
  const result: FileChange[] = [];
  for (const block of blocks) {
    const metadata = block.split(/^(?:@@ |GIT binary patch\r?$)/m, 1)[0].replace(/\r\n/g, '\n');
    const old = /^--- (.+)$/m.exec(metadata)?.[1];
    const next = /^\+\+\+ (.+)$/m.exec(metadata)?.[1];
    const destination = /^(?:rename|copy) to (.+)$/m.exec(metadata)?.[1];
    let path = destination ? patchPath(destination, false) : next && next !== '/dev/null' ? patchPath(next) : old && patchPath(old);
    if (!path && (destination || next)) continue;
    if (!path) {
      const header = /^diff --git ("(?:\\.|[^"])*"|\S+) ("(?:\\.|[^"])*"|\S+)$/m.exec(metadata);
      path = header && patchPath(header[2]) || undefined;
      if (!path) {
        // Git no entrecomilla los espacios. Enumera parejas completas, nunca basenames.
        const raw = /^diff --git (.+)$/m.exec(metadata)?.[1];
        const pairs: { old: string; next: string }[] = [];
        if (raw) for (let i = 1; i < raw.length; i++) {
          if (raw[i] !== ' ') continue;
          const a = raw.slice(0, i), b = raw.slice(i + 1);
          if (!/^(a[\\/]|"a[\\/])/.test(a) || !/^(b[\\/]|"b[\\/])/.test(b)) continue;
          const oldPath = patchPath(a), nextPath = patchPath(b);
          if (oldPath && nextPath) pairs.push({ old: oldPath.replaceAll('\\', '/'), next: nextPath.replaceAll('\\', '/') });
        }
        const candidates = pairs.filter((p) => p.old === p.next);
        if (candidates.length === 1) path = candidates[0].next;
      }
    }
    if (path) result.push({ path, kind: old === '/dev/null' ? 'add' : next === '/dev/null' ? 'delete' : 'update', diff: block });
  }
  return result;
}

const infos = new WeakMap<FileChange, ChangeInfo>();
const lineCache = new WeakMap<FileChange, DiffLine[]>();
export function changeInfo(change: FileChange): ChangeInfo {
  const cached = infos.get(change);
  if (cached) return cached;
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
  } else info = { state: 'unavailable' };
  if (change.aggregate && change.coverage) info = change.coverage;
  if (change.partial) info = { ...info, state: 'partial' };
  infos.set(change, info);
  return info;
}

/** Recuento lineal sin construir miles de filas durante la apertura del resumen. */
export function unifiedInfo(diff: string): ChangeInfo {
  const binary = /^(?:Binary files |GIT binary patch|Archivo nuevo binario)/m.test(diff);
  let added = 0, removed = 0, old = 0, next = 0, hunks = 0, partial = false;
  for (const line of diff.replace(/\r\n/g, '\n').split('\n')) {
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

export function changeLines(change: FileChange): DiffLine[] {
  const cached = lineCache.get(change);
  if (cached) return cached;
  const lines: DiffLine[] = change.edits ? change.edits.flatMap((edit, i) => [{ type: 'meta' as const, text: `# ${i + 1} · ${edit.path}` }, ...changeLines(edit)])
    : change.diff != null ? parseUnified(change.diff)
    : change.oldText != null && change.newText != null || change.kind === 'add' && change.newText != null || change.kind === 'delete' && change.oldText != null
      ? diffLines(change.oldText ?? '', change.newText ?? '') : [];
  lineCache.set(change, lines);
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
    if (item.kind !== 'file_change' || item.status !== 'completed') continue;
    for (const change of item.changes ?? []) {
      const key = changePath(change.path, root, false);
      const list = byPath.get(key) ?? [];
      list.push(change); byPath.set(key, list);
      eventOrder.set(change, item.changeSequence);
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
