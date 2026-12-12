/**
 * Bloques estables de Markdown (1.0.30). Durante el streaming, el texto de una respuesta se volvía a
 * analizar entero en cada publicación (cada 33–48 ms): coste cuadrático en respuestas largas. Aquí se
 * divide en bloques de nivel superior que ya no pueden cambiar; cada bloque se pinta memorizado y solo
 * el último se vuelve a analizar.
 *
 * Solo se corta donde CommonMark garantiza que el bloque anterior está cerrado: una línea en blanco
 * seguida de una línea **completa** que empieza en la columna 0 y no es un marcador de lista, fuera de
 * un bloque de código con vallas. Ningún contenedor (lista, cita) continúa en una línea sin sangría
 * después de una línea en blanco, y una tabla, un párrafo o un bloque HTML de tipo 6–7 terminan en la
 * línea en blanco. Si el texto tiene definiciones de enlaces o de notas al pie (son globales) o bloques
 * HTML que admiten líneas en blanco (tipos 1–5), no se divide.
 */
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:/m;
const RAW_HTML_BLOCK = /^ {0,3}<(?:!--|\?|![A-Za-z]|!\[CDATA\[|(?:pre|script|style|textarea)(?:[\s>]|$))/im;
const LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export function markdownBlocks(text: string): string[] {
  if (!text || DEFINITION.test(text) || RAW_HTML_BLOCK.test(text)) return [text];
  const blocks: string[] = [];
  let start = 0;
  let offset = 0;
  let blank = false;
  let fence: { char: string; size: number } | null = null;
  while (offset < text.length) {
    const newline = text.indexOf('\n', offset);
    // La última línea sin salto todavía puede cambiar (p. ej. «1» que acabará siendo «1. »).
    if (newline === -1) break;
    const lineStart = offset;
    const line = text.slice(lineStart, newline).replace(/\r$/, '');
    offset = newline + 1;
    if (fence) {
      const close = FENCE.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.size && !close[2].trim()) fence = null;
      blank = false;
      continue;
    }
    const isBlank = !line.trim();
    if (!isBlank && blank && !/^[ \t]/.test(line) && !LIST_MARKER.test(line) && text.slice(start, lineStart).trim()) {
      blocks.push(text.slice(start, lineStart));
      start = lineStart;
    }
    const open = FENCE.exec(line);
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) fence = { char: open[1][0], size: open[1].length };
    blank = isBlank;
  }
  blocks.push(text.slice(start));
  return blocks;
}
