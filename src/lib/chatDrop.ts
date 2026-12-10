// Arrastrar y soltar en el chat (1.0.23). Decide qué hace cada ruta soltada sobre la conversación:
// - Imágenes y documentos (PDF, Office, OpenDocument, RTF…) se adjuntan al compositor.
// - Archivos y carpetas de código dentro de la carpeta de trabajo se mencionan con `@"ruta"`.
// - Lo que queda fuera de la carpeta de trabajo se adjunta (el agente recibe su ruta).
import { isImagePath } from './attachments';
import { foldPath } from './format';

const DOCUMENT_RE = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|epub)$/i;

export function isDocumentPath(path: string): boolean {
  return isImagePath(path) || DOCUMENT_RE.test(path);
}

/** Ruta relativa con `/` si `path` está dentro de `root` (sin distinguir mayúsculas solo en raíces de Windows); si no, `null`. */
export function insideRoot(path: string, root: string | null | undefined): string | null {
  if (!root) return null;
  const a = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!r || !foldPath(a, root).startsWith(foldPath(r, root) + '/')) return null;
  const rel = a.slice(r.length + 1);
  return rel && !rel.split('/').includes('..') ? rel : null;
}

export interface DropPlan {
  /** Rutas absolutas que se añaden como adjuntos. */
  attach: string[];
  /** Rutas relativas a la carpeta de trabajo que se mencionan (las carpetas acaban en `/`). */
  mention: string[];
}

export function planDrop(paths: string[], root: string | null | undefined, isDir: (path: string) => boolean): DropPlan {
  const plan: DropPlan = { attach: [], mention: [] };
  for (const path of paths) {
    const relative = isDocumentPath(path) && !isDir(path) ? null : insideRoot(path, root);
    if (relative === null) plan.attach.push(path);
    else plan.mention.push(isDir(path) ? `${relative}/` : relative);
  }
  return plan;
}

/** Texto de las menciones con el mismo formato que «Insertar @ruta» de Workbench. */
export function mentionText(relative: string[]): string {
  return relative.map((path) => '@' + JSON.stringify(path)).join(' ');
}

/** El punto (en píxeles CSS) cae sobre la conversación y no sobre otra capa (un diálogo, Workbench…). */
export function overChat(x: number, y: number): boolean {
  const target = document.elementFromPoint(x, y);
  return !!target?.closest('.chat-stage') && !target.closest('dialog, [role="dialog"]');
}
