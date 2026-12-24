/** Clasificación de enlaces; la autorización real sigue en Workspace::external. */
export function localLink(href: string, basePath = ''): { path: string } | undefined {
  const rawHref = typeof href === 'string' ? href : '';
  const safeBase = typeof basePath === 'string' ? basePath : '';
  if (!rawHref || rawHref.startsWith('#') || /[\u0000-\u001f]/.test(rawHref)) return undefined;
  let value = rawHref;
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
  const mark = /(?::\d+(?::\d+)?|#L?\d+(?:-L?\d+)?)$/.exec(value);
  if (mark) value = value.slice(0, mark.index);
  // Un fragmento Markdown no forma parte del nombre de archivo.
  value = value.replace(/#[^/\\]*$/, '');
  try { value = decodeURIComponent(value); } catch { /* conserva '%' literal si no es escape válido */ }
  if (/[\u0000-\u001f]/.test(value)) return undefined;
  value = value.replaceAll('\\', '/');
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z]:\//i.test(value)) return undefined;
  if (!value) return undefined;
  const absolute = /^(?:[a-z]:\/|\/)/i.test(value);
  const base = safeBase.replaceAll('\\', '/');
  // Solo referencias relativas: las absolutas conservan su identidad para la autorización nativa.
  const parts: string[] = [];
  const combined = base.slice(0, Math.max(0, base.lastIndexOf('/') + 1)) + value;
  if (!absolute) for (const part of combined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) return undefined; parts.pop(); }
    else parts.push(part);
  }
  const path = absolute ? value : parts.join('/');
  return path ? { path } : undefined;
}

/** Ruta relativa a la raíz si está dentro (también con barra inicial); fuera, tal cual, para que el backend la rechace. */
export function projectPath(path: string, root: string): string {
  const safePath = typeof path === 'string' ? path : '';
  const safeRoot = typeof root === 'string' ? root : '';
  let value = safePath.replaceAll('\\', '/').split('/').filter((part) => part !== '.').join('/');
  if (/^\/[a-z]:\//i.test(value)) value = value.slice(1);
  const base = safeRoot.replaceAll('\\', '/').replace(/\/$/, '');
  if (/^[a-z]:\//i.test(base) && /^\/[^/]/.test(value)) value = value.slice(1);
  const fold = (s: string) => /^[a-z]:\//i.test(base) ? s.toLowerCase() : s;
  return fold(value).startsWith(fold(base) + '/') ? value.slice(base.length + 1) : value;
}
