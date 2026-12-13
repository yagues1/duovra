import type { Message } from './types';

/**
 * Extrae imágenes reales desde el evento `paste` del portapapeles (Windows WebView2, Chromium y
 * macOS). Revisa tanto `clipboardData.items` (`getAsFile`) como `clipboardData.files` sin duplicar.
 */
export function extractClipboardImages(data: Pick<DataTransfer, 'files' | 'items'> | null | undefined): File[] {
  if (!data) return [];
  const out: File[] = [];
  const seen = new Set<string>();
  const add = (file: File | null | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const key = `${file.name}\0${file.size}\0${file.type}\0${file.lastModified}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(file);
  };
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        add(item.getAsFile());
      }
    }
  }
  if (data.files) {
    for (const file of Array.from(data.files)) {
      add(file);
    }
  }
  return out;
}

/** Prompts enviados por el usuario en la conversación actual, del más antiguo al más reciente. */
export function sentPromptsOf(messages: readonly Pick<Message, 'role' | 'content'>[] | undefined): string[] {
  if (!messages?.length) return [];
  return messages
    .filter((m) => m.role === 'user' && typeof m.content === 'string' && m.content.trim().length > 0)
    .map((m) => m.content);
}

/**
 * Navegación por el historial de prompts con `ArrowUp` (cuando el compositor está vacío o recorriendo
 * el historial) y `ArrowDown` (para volver al borrador vacío).
 */
export function recallPromptStep(
  prompts: readonly string[],
  currentIndex: number | null,
  direction: 'up' | 'down',
): { index: number | null; text: string } | null {
  if (!prompts.length) return null;
  if (direction === 'up') {
    const nextIndex = currentIndex === null ? prompts.length - 1 : Math.max(0, currentIndex - 1);
    return { index: nextIndex, text: prompts[nextIndex] };
  }
  if (currentIndex === null) return null;
  if (currentIndex >= prompts.length - 1) return { index: null, text: '' };
  const nextIndex = currentIndex + 1;
  return { index: nextIndex, text: prompts[nextIndex] };
}
