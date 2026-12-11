import { isLocalUrl } from '../../lib/livePreview';

/** Intervalo de puertos de Duovra (igual que `PORT_BASE`/`PORT_SPAN` de `live_preview/server.rs`). */
export const PORT_BASE = 20_000;
export const PORT_SPAN = 10_000;

/**
 * Puerto estable del espacio (1.0.27): FNV-1a de 32 bits de su id sobre el intervalo de Duovra, la
 * misma fórmula que `assigned_port` en Rust. Duovra lo inyecta como `DUOVRA_PORT` y `PORT` al
 * servidor de Live Preview y a los scripts de setup del worktree.
 */
export function assignedPort(space: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(space)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return PORT_BASE + (hash % PORT_SPAN);
}

/**
 * Solo direcciones locales observadas en este espacio; conserva la prioridad del servidor propio.
 * 1.0.27: con `port` (el asignado al espacio) se prueba primero `http://localhost:<port>`.
 */
export function serverCandidates(announced: readonly string[], mentioned: readonly string[], port?: number | null) {
  const own = port ? [`http://localhost:${port}`] : [];
  return [...new Set([...own, ...announced, ...mentioned])].filter((address) => /^https?:\/\//i.test(address) && isLocalUrl(address)).slice(0, 5);
}
