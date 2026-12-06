/** Clasificación de enlaces; la autorización real sigue en Workspace::read_if_changed. */
export function localLink(href: string, basePath = ''): { path: string; line?: number } | undefined {
  if (!href || href.startsWith('#') || /[\u0000-\u001f]/.test(href)) return undefined;
  let value = href;
  if (/^file:/i.test(value)) {
    try {
      if (decodeURIComponent(value).replaceAll('\\', '/').split('/').includes('..')) return undefined;
      const url = new URL(value);
      if (url.protocol !== 'file:' || url.username || url.password || url.port || url.search) return undefined;
      value = (url.hostname && url.hostname !== 'localhost' ? '//' + url.hostname : '') + url.pathname;
      if (/^\/[a-z]:\//i.test(value)) value = value.slice(1);
      value += url.hash;
    } catch { return undefined; }
  } else {
    if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return undefined;
    if (value.startsWith('//')) return undefined; // enlaces web relativos al protocolo
  }
  if (/[\u0000-\u001f]/.test(value)) return undefined;
  const mark = /(?::(\d+)(?::\d+)?|#L?(\d+)(?:-L?\d+)?)$/.exec(value);
  const line = mark ? Number(mark[1] ?? mark[2]) : undefined;
  if (mark) value = value.slice(0, mark.index);
  // Un fragmento Markdown no forma parte del nombre de archivo.
  value = value.replace(/#[^/\\]*$/, '');
  try { value = decodeURIComponent(value); } catch { /* conserva '%' literal si no es escape válido */ }
  if (/[\u0000-\u001f]/.test(value)) return undefined;
  value = value.replaceAll('\\', '/');
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z]:\//i.test(value)) return undefined;
  if (!value) return undefined;
  const absolute = /^(?:[a-z]:\/|\/)/i.test(value);
  const base = basePath.replaceAll('\\', '/');
  // Solo referencias relativas: las absolutas conservan su identidad para la autorización nativa.
  const parts: string[] = [];
  const combined = base.slice(0, Math.max(0, base.lastIndexOf('/') + 1)) + value;
  if (!absolute) for (const part of combined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) return undefined; parts.pop(); }
    else parts.push(part);
  }
  const path = absolute ? value : parts.join('/');
  return path ? { path, line: Number.isSafeInteger(line) && line! > 0 ? line : undefined } : undefined;
}

/** Conserva el nombre real; la comparación Windows se limita a la raíz efectiva. */
export function fileTabPath(path: string, root: string): string {
  let value = path.replaceAll('\\', '/').split('/').filter((part) => part !== '.').join('/');
  if (/^\/[a-z]:\//i.test(value)) value = value.slice(1);
  const base = root.replaceAll('\\', '/').replace(/\/$/, '');
  if (/^[a-z]:\//i.test(base) && /^\/[^/]/.test(value)) value = value.slice(1);
  const fold = (s: string) => /^[a-z]:\//i.test(base) ? s.toLowerCase() : s;
  return fold(value).startsWith(fold(base) + '/') ? value.slice(base.length + 1) : value;
}
