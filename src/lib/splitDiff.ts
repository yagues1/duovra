import type { DiffLine } from './diff';

type Change = Extract<DiffLine, { oldNo: number | null }>;
/** `line`: índice de la fila en el diff original, para seleccionar y comentar también en vista dividida (1.0.28). */
export type Cell = { no: number | null; text: string; type: 'add' | 'del' | 'ctx'; line: number } | null;
export type SplitRow =
  | { kind: 'hunk' | 'meta'; text: string; block?: number }
  | { kind: 'pair'; left: Cell; right: Cell; block?: number };

/**
 * Diff dividido (1.0.22): las eliminaciones y adiciones consecutivas se emparejan línea a línea;
 * el contexto aparece en ambos lados. `block` marca la primera fila de cada bloque de cambios
 * para navegar entre ellos.
 */
export function splitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let block = 0;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.type === 'hunk' || line.type === 'meta') { rows.push({ kind: line.type, text: line.text }); i++; continue; }
    if (line.type === 'ctx') {
      rows.push({ kind: 'pair', left: { no: line.oldNo, text: line.text, type: 'ctx', line: i }, right: { no: line.newNo, text: line.text, type: 'ctx', line: i } });
      i++;
      continue;
    }
    const dels: [Change, number][] = [];
    const adds: [Change, number][] = [];
    while (i < lines.length && lines[i].type === 'del') { dels.push([lines[i] as Change, i]); i++; }
    while (i < lines.length && lines[i].type === 'add') { adds.push([lines[i] as Change, i]); i++; }
    const n = Math.max(dels.length, adds.length);
    for (let k = 0; k < n; k++) {
      const d = dels[k];
      const a = adds[k];
      rows.push({
        kind: 'pair',
        left: d ? { no: d[0].oldNo, text: d[0].text, type: 'del', line: d[1] } : null,
        right: a ? { no: a[0].newNo, text: a[0].text, type: 'add', line: a[1] } : null,
        block: k === 0 ? block : undefined,
      });
    }
    block++;
  }
  return rows;
}

/** Fila dividida que contiene la línea `index` del diff original (−1 si no está). */
export function splitRowOf(rows: readonly SplitRow[], index: number): number {
  return rows.findIndex((row) => row.kind === 'pair' && (row.left?.line === index || row.right?.line === index));
}

/** Índices (en `lines`) donde empieza cada bloque de cambios, para la vista unificada. */
export function changeBlocks(lines: readonly DiffLine[]): number[] {
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const type = lines[i].type;
    const prev = i > 0 ? lines[i - 1].type : null;
    if ((type === 'add' || type === 'del') && prev !== 'add' && prev !== 'del') starts.push(i);
  }
  return starts;
}
