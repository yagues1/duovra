// Snippets del compositor (1.0.26): plantillas propias que se insertan escribiendo «/disparador».
//
// Conviven con los comandos «/» de Duovra y del proveedor sin ambigüedad:
//  - Al principio del mensaje aparecen en su propio grupo del menú «/», entre Duovra y el proveedor.
//    Elegir uno solo inserta texto: nunca se envía ni se ejecuta nada.
//  - A mitad del texto, «/» tras un espacio solo ofrece snippets, y solo si alguno coincide (las rutas
//    como «src/lib» no abren nada).
//  - Un disparador no puede llamarse como un comando de Duovra (se valida al guardarlo).
// Se guardan en los ajustes locales (`composer.snippets`); nada sale del equipo.
import { fuzzy } from './fuzzy';
import { LOCAL_COMMANDS } from './commands';
import { tr } from '../i18n';

export interface Snippet {
  id: string;
  /** Sin la barra: `pr`, `bug-report`. */
  trigger: string;
  description: string;
  body: string;
}

export const SNIPPETS_SETTING = 'composer.snippets';
/** Marcador opcional del cuerpo: el cursor queda ahí al expandir (el primero; el resto se elimina). */
export const CURSOR_MARK = '$CURSOR';
export const MAX_SNIPPETS = 100;
export const MAX_TRIGGER = 32;
export const MAX_DESCRIPTION = 120;
export const MAX_BODY = 8000;

const TRIGGER = /^[\p{L}\p{N}][\p{L}\p{N}_.-]*$/u;

/** «/Mi PR» → «mi-pr»: minúsculas, sin barra inicial y con guiones en lugar de espacios. */
export function normalizeTrigger(raw: string): string {
  return raw.trim().replace(/^\/+/, '').toLowerCase().replace(/\s+/g, '-').slice(0, MAX_TRIGGER);
}

/** Lee el ajuste guardado y descarta lo que no sea un snippet válido. */
export function parseSnippets(value: unknown): Snippet[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: Snippet[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const { id, trigger, description, body } = raw as Record<string, unknown>;
    if (typeof id !== 'string' || typeof trigger !== 'string' || typeof body !== 'string') continue;
    if (!TRIGGER.test(trigger) || trigger.length > MAX_TRIGGER || seen.has(trigger) || !body.trim()) continue;
    seen.add(trigger);
    out.push({ id, trigger, description: typeof description === 'string' ? description.slice(0, MAX_DESCRIPTION) : '', body: body.slice(0, MAX_BODY) });
    if (out.length === MAX_SNIPPETS) break;
  }
  return out;
}

const RESERVED = () => new Set(LOCAL_COMMANDS.map((c) => c.name.slice(1)));

/** Motivo por el que no se puede guardar, o `null`. `editing`: id del snippet que se está editando. */
export function snippetProblem(draft: Pick<Snippet, 'trigger' | 'body'>, all: Snippet[], editing?: string): string | null {
  const trigger = normalizeTrigger(draft.trigger);
  if (!trigger) return tr('Escribe un disparador.');
  if (!TRIGGER.test(trigger)) return tr('El disparador solo admite letras, números, guiones, puntos y guiones bajos, y debe empezar por una letra o un número.');
  if (RESERVED().has(trigger)) return tr('/{trigger} ya es un comando de Duovra. Elige otro disparador.', { trigger });
  if (all.some((s) => s.trigger === trigger && s.id !== editing)) return tr('Ya tienes un snippet con /{trigger}.', { trigger });
  if (!draft.body.trim()) return tr('Escribe el texto que se insertará.');
  if (draft.body.length > MAX_BODY) return tr('El texto supera {n} caracteres.', { n: MAX_BODY });
  if (!editing && all.length >= MAX_SNIPPETS) return tr('Has alcanzado el máximo de {n} snippets.', { n: MAX_SNIPPETS });
  return null;
}

/** Texto expandido y posición del cursor (el primer `$CURSOR`, o el final). */
export function expandSnippet(body: string): { text: string; cursor: number } {
  const at = body.indexOf(CURSOR_MARK);
  const text = body.split(CURSOR_MARK).join('');
  return { text, cursor: at >= 0 ? at : text.length };
}

/** Sustituye `[start, end)` de `text` por el snippet y devuelve el texto y el cursor resultantes. */
export function applySnippet(text: string, start: number, end: number, body: string): { text: string; caret: number } {
  const { text: inserted, cursor } = expandSnippet(body);
  const rest = text.slice(end);
  return { text: text.slice(0, start) + inserted + rest, caret: start + cursor };
}

/** «/consulta» a mitad del texto (tras un espacio o salto de línea), con el cursor al final. */
export function snippetToken(text: string, caret: number): { start: number; end: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(?:^|\s)\/([\p{L}\p{N}_.-]{0,32})$/u.exec(before);
  if (!m || /[\p{L}\p{N}_/\\.-]/u.test(text[caret] ?? '')) return null;
  const start = caret - m[1].length - 1;
  // Al principio del mensaje lo atiende el menú «/» de comandos.
  if (start === 0) return null;
  return { start, end: caret, query: m[1] };
}

/** Snippets que coinciden con la consulta, los mejores primero. Sin consulta, todos por disparador. */
export function matchSnippets(snippets: Snippet[], query: string, limit = 8): Snippet[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...snippets].sort((a, b) => a.trigger.localeCompare(b.trigger)).slice(0, limit);
  return snippets.flatMap((s) => {
    if (s.trigger === q) return [{ s, score: 1000 }];
    if (s.trigger.startsWith(q)) return [{ s, score: 800 - s.trigger.length }];
    const m = fuzzy(q, s.trigger);
    if (m) return [{ s, score: 300 + m.score }];
    const at = q.length >= 3 ? s.description.toLowerCase().indexOf(q) : -1;
    return at >= 0 ? [{ s, score: 100 - Math.min(at, 99) }] : [];
  }).sort((a, b) => b.score - a.score).slice(0, limit).map(({ s }) => s);
}

/** Vista previa de una línea para menús y listas (el marcador del cursor aparece como «…»). */
export function snippetPreview(body: string, max = 80): string {
  // El marcador del cursor se muestra como «…» para que la vista previa se lea bien.
  const line = body.split(CURSOR_MARK).join('…').replace(/\s+/g, ' ').trim();
  return line.length > max ? line.slice(0, max - 1) + '…' : line;
}

export function newSnippetId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
