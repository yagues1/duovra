import { basename, relativeTo } from '../../lib/format';

const normalize = (path: unknown) => (typeof path === 'string' ? path : '').replaceAll('\\', '/');

/** Solo los homónimos necesitan contexto: el sufijo de carpeta más corto que los distingue. */
export function fileIdentity(path: string, paths: readonly string[] = [], root?: string) {
  const safePath = typeof path === 'string' ? path : '';
  const relative = normalize(relativeTo(safePath, root));
  const name = basename(relative);
  const directory = relative.slice(0, Math.max(0, relative.lastIndexOf('/')));
  const peers = [...new Set([safePath, ...paths].filter((p): p is string => typeof p === 'string').map((candidate) => normalize(relativeTo(candidate, root))))]
    .filter((candidate) => basename(candidate).toLowerCase() === name.toLowerCase() && candidate.toLowerCase() !== relative.toLowerCase());
  if (!peers.length) return { name, context: '', label: name };
  const folders = directory.split('/').filter(Boolean);
  let context = directory || '.';
  for (let depth = 1; depth <= folders.length; depth++) {
    const suffix = folders.slice(-depth).join('/');
    if (peers.every((candidate) => {
      const peerDirectory = candidate.slice(0, Math.max(0, candidate.lastIndexOf('/')));
      return peerDirectory.split('/').filter(Boolean).slice(-depth).join('/').toLowerCase() !== suffix.toLowerCase();
    })) { context = suffix; break; }
  }
  return { name, context, label: `${name} · ${context}` };
}

/** Nombre prioritario, contexto mínimo en colisiones y ruta efectiva consultable. */
export function FileIdentity({ path, root, paths }: { path: string; root?: string; paths?: readonly string[] }) {
  const { name, context } = fileIdentity(path, paths, root);
  return <span className="workspace-file-label">
    <strong>{name}</strong>{context && <small> · {context}</small>}
  </span>;
}
