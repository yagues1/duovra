import type { AgentId } from './types';

/**
 * Registro central de proveedores (1.0.19). Sustituye los ternarios `agent === 'claude' ? … : …`:
 * un proveedor nuevo se declara aquí y el compilador señala cada tabla `Record<AgentId, …>` pendiente.
 * Google (Antigravity CLI, `agy`) tiene adaptador desde 1.0.19; Duo sigue limitado a Claude y Codex.
 */
export interface ProviderInfo {
  id: AgentId;
  /** Nombre completo (títulos, notificaciones). */
  name: string;
  /** Nombre corto para tarjetas con poco espacio («Cuota de Claude»). */
  short: string;
  /** `true` si Duovra ya puede ejecutar turnos con este proveedor. */
  runnable: boolean;
}

export const PROVIDERS: Record<AgentId, ProviderInfo> = {
  claude: { id: 'claude', name: 'Claude Code', short: 'Claude', runnable: true },
  codex: { id: 'codex', name: 'Codex', short: 'Codex', runnable: true },
  google: { id: 'google', name: 'Google', short: 'Google', runnable: true },
};

export const PROVIDER_IDS: readonly AgentId[] = ['claude', 'codex', 'google'];

/** Proveedores que aceptan turnos, cuentas y sesiones hoy. */
export const RUNNABLE_IDS: readonly AgentId[] = PROVIDER_IDS.filter((id) => PROVIDERS[id].runnable);

/** Proveedores que admite Duo Mode (experimental): Google queda fuera en 1.0.19. */
export const DUO_IDS: readonly AgentId[] = ['claude', 'codex'];

export const isProviderId = (value: unknown): value is AgentId => typeof value === 'string' && value in PROVIDERS;
export const isRunnable = (value: unknown): value is AgentId => isProviderId(value) && PROVIDERS[value].runnable;

/** Registro de valores por proveedor: la forma de no olvidar ninguno al añadir uno nuevo. */
export function perProvider<T>(make: (id: AgentId) => T): Record<AgentId, T> {
  return Object.fromEntries(PROVIDER_IDS.map((id) => [id, make(id)])) as Record<AgentId, T>;
}
