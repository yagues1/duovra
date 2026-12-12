import type { DiffLine } from './diff';

type CodeLine = Extract<DiffLine, { oldNo: number | null }>;

/** Rango seleccionado en un visor de diff: índices de `lines`, en cualquier orden. */
export interface LineSelection { anchor: number; focus: number }

export function selectionBounds(sel: LineSelection): [number, number] {
  return sel.anchor <= sel.focus ? [sel.anchor, sel.focus] : [sel.focus, sel.anchor];
}

/** Una fila admite comentario si es código (añadida, eliminada o contexto), no cabecera ni meta. */
export function isCodeLine(line: DiffLine | undefined): line is CodeLine {
  return !!line && (line.type === 'add' || line.type === 'del' || line.type === 'ctx');
}

/**
 * Referencia `ruta:línea` o `ruta:inicio-fin` (1.0.28). Se usan los números del archivo nuevo; las
 * líneas eliminadas, que solo existen en el antiguo, aportan su número antiguo si no hay otro.
 */
export function lineReference(path: string, lines: readonly DiffLine[], sel: LineSelection): string | null {
  const [start, end] = selectionBounds(sel);
  const picked = lines.slice(start, end + 1).filter(isCodeLine);
  if (!picked.length) return null;
  const newer = picked.map((l) => l.newNo).filter((n): n is number => n != null);
  const numbers = newer.length ? newer : picked.map((l) => l.oldNo).filter((n): n is number => n != null);
  if (!numbers.length) return path;
  const first = Math.min(...numbers);
  const last = Math.max(...numbers);
  return first === last ? `${path}:${first}` : `${path}:${first}-${last}`;
}

const MAX_QUOTED = 40;

/**
 * Comentario de revisión para el borrador del compositor: referencia, fragmento citado (como
 * bloque `diff`, para conservar qué se añadió o eliminó) y el texto del usuario. Nunca se envía solo.
 */
export function reviewComment(path: string, lines: readonly DiffLine[], sel: LineSelection, note: string): string | null {
  const reference = lineReference(path, lines, sel);
  const text = note.trim();
  if (!reference || !text) return null;
  const [start, end] = selectionBounds(sel);
  const code = lines.slice(start, end + 1).filter(isCodeLine);
  const quoted = code.slice(0, MAX_QUOTED).map((l) => (l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ') + l.text);
  if (code.length > MAX_QUOTED) quoted.push(`… (+${code.length - MAX_QUOTED})`);
  // Un fragmento que ya contiene ``` necesita una valla más larga para no cerrarse antes de tiempo.
  const longest = Math.max(2, ...quoted.map((l) => (l.match(/`+/g) ?? []).reduce((m, run) => Math.max(m, run.length), 0)));
  const fence = '`'.repeat(longest + 1);
  return [`\`${reference}\``, `${fence}diff`, ...quoted, fence, text].join('\n');
}
