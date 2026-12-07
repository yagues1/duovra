import { tr } from '../i18n';
// Diffs unificados para el panel de consulta.
// Codex entrega el diff ya calculado; Claude Code entrega texto anterior y nuevo (Edit),
// así que aquí se calcula un diff por líneas (LCS) con contexto.

export type DiffLine =
  | { type: 'hunk'; text: string }
  | { type: 'add' | 'del' | 'ctx'; text: string; oldNo: number | null; newNo: number | null }
  | { type: 'meta'; text: string };

const MAX_CELLS = 4_000_000;

/**
 * Resultados recientes (DUO-AUD-0088): varios consumidores calculan el mismo diff durante el
 * render (línea temporal, panel, estadísticas). Caché LRU pequeña por contenido y contexto.
 */
const CACHE_LIMIT = 24;
const cache = new Map<string, DiffLine[]>();

export function diffLines(oldText: string, newText: string, context = 3): DiffLine[] {
  const key = `${context}\u0000${oldText.length}\u0000${oldText}\u0000${newText}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const result = computeDiff(oldText, newText, context);
  cache.set(key, result);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return result;
}

function computeDiff(oldText: string, newText: string, context: number): DiffLine[] {
  // Un texto vacío no tiene líneas (archivo nuevo o eliminado).
  // 1.0.19: el salto de línea final termina la última línea; no es una línea vacía más (mismo
  // recuento que un diff unificado de Git).
  const lines = (text: string) => text === '' ? [] : (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
  const a = lines(oldText);
  const b = lines(newText);
  // DUO-AUD-0088: el prefijo común se recorre sin tabla (el recorrido lo trataría igual) y las
  // líneas se comparan por identificador entero en lugar de por texto.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  const n = a.length - head;
  const m = b.length - head;
  if (n * m > MAX_CELLS) {
    return [
      { type: 'meta', text: tr('El cambio es demasiado grande para calcular el diff en la interfaz.') },
      ...a.map((t, i) => ({ type: 'del' as const, text: t, oldNo: i + 1, newNo: null })),
      ...b.map((t, i) => ({ type: 'add' as const, text: t, oldNo: null, newNo: i + 1 })),
    ];
  }
  const ids = new Map<string, number>();
  const intern = (line: string) => {
    let id = ids.get(line);
    if (id === undefined) ids.set(line, (id = ids.size));
    return id;
  };
  const x = new Uint32Array(n);
  const y = new Uint32Array(m);
  for (let i = 0; i < n; i++) x[i] = intern(a[head + i]);
  for (let j = 0; j < m; j++) y[j] = intern(b[head + j]);
  // Tabla LCS compacta (de abajo arriba) solo de la parte tras el prefijo común.
  const w = m + 1;
  const t = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    const row = i * w;
    const below = row + w;
    const xi = x[i];
    for (let j = m - 1; j >= 0; j--) {
      t[row + j] = xi === y[j] ? t[below + j + 1] + 1 : Math.max(t[below + j], t[row + j + 1]);
    }
  }
  const ops: Array<{ type: 'add' | 'del' | 'ctx'; text: string; oldNo: number | null; newNo: number | null }> = [];
  for (let k = 0; k < head; k++) ops.push({ type: 'ctx', text: a[k], oldNo: k + 1, newNo: k + 1 });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      ops.push({ type: 'ctx', text: a[head + i], oldNo: head + i + 1, newNo: head + j + 1 });
      i++;
      j++;
    } else if (j < m && (i >= n || t[i * w + j + 1] >= t[(i + 1) * w + j])) {
      ops.push({ type: 'add', text: b[head + j], oldNo: null, newNo: head + j + 1 });
      j++;
    } else {
      ops.push({ type: 'del', text: a[head + i], oldNo: head + i + 1, newNo: null });
      i++;
    }
  }
  // Agrupa en bloques con `context` líneas alrededor de cada cambio.
  const keep = new Array(ops.length).fill(false);
  ops.forEach((op, k) => {
    if (op.type !== 'ctx') for (let d = -context; d <= context; d++) if (ops[k + d]) keep[k + d] = true;
  });
  const out: DiffLine[] = [];
  let k = 0;
  while (k < ops.length) {
    if (!keep[k]) {
      k++;
      continue;
    }
    const start = k;
    while (k < ops.length && keep[k]) k++;
    const block = ops.slice(start, k);
    const o = block.find((x) => x.oldNo != null)?.oldNo ?? 0;
    const nn = block.find((x) => x.newNo != null)?.newNo ?? 0;
    const oc = block.filter((x) => x.type !== 'add').length;
    const nc = block.filter((x) => x.type !== 'del').length;
    out.push({ type: 'hunk', text: `@@ -${o},${oc} +${nn},${nc} @@` });
    out.push(...block);
  }
  return out;
}

/**
 * Interpreta un diff unificado de texto (el que produce Codex o git).
 *
 * DUO-AUD-0054: dentro de un bloque `@@` se consumen exactamente las líneas que anuncia su
 * cabecera, de modo que un contenido añadido o eliminado que empiece por `++`/`--` (`+++new`,
 * `---old`) no se confunde con las cabeceras de archivo. Fuera de un bloque se conservan las
 * reglas anteriores para diffs sin recuentos fiables.
 */
export function parseUnified(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of diff.replace(/\r\n/g, '\n').split('\n')) {
    const inHunk = oldLeft > 0 || newLeft > 0;
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h && !(inHunk && (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')))) {
      oldNo = Number(h[1]);
      newNo = Number(h[3]);
      oldLeft = h[2] === undefined ? 1 : Number(h[2]);
      newLeft = h[4] === undefined ? 1 : Number(h[4]);
      out.push({ type: 'hunk', text: line });
    } else if (inHunk) {
      if (line.startsWith('\\')) out.push({ type: 'meta', text: line });
      else if (line.startsWith('+') && newLeft > 0) {
        out.push({ type: 'add', text: line.slice(1), oldNo: null, newNo: newNo++ });
        newLeft--;
      } else if (line.startsWith('-') && oldLeft > 0) {
        out.push({ type: 'del', text: line.slice(1), oldNo: oldNo++, newNo: null });
        oldLeft--;
      } else {
        out.push({ type: 'ctx', text: line.startsWith(' ') ? line.slice(1) : line, oldNo: oldNo++, newNo: newNo++ });
        oldLeft = Math.max(0, oldLeft - 1);
        newLeft = Math.max(0, newLeft - 1);
      }
    } else if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) {
      out.push({ type: 'meta', text: line });
    } else if (line.startsWith('+')) {
      out.push({ type: 'add', text: line.slice(1), oldNo: null, newNo: newNo++ });
    } else if (line.startsWith('-')) {
      out.push({ type: 'del', text: line.slice(1), oldNo: oldNo++, newNo: null });
    } else if (line.startsWith('\\')) {
      out.push({ type: 'meta', text: line });
    } else if (out.length) {
      out.push({ type: 'ctx', text: line.startsWith(' ') ? line.slice(1) : line, oldNo: oldNo++, newNo: newNo++ });
    }
  }
  while (out.length && out[out.length - 1].type === 'ctx' && (out[out.length - 1] as { text: string }).text === '') out.pop();
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.type === 'add') added++;
    else if (l.type === 'del') removed++;
  }
  return { added, removed };
}

/** Primera línea nueva modificada: se usa para resaltar y desplazar la vista previa. */
export function firstChangedLine(lines: DiffLine[]): number | null {
  for (const l of lines) if (l.type === 'add' && l.newNo != null) return l.newNo;
  return null;
}

/** Ruta simbólica del diff completo de un turno (no es un archivo). Se muestra traducida. */
export const TURN_DIFF_PATH = "duovra:turn-diff";
