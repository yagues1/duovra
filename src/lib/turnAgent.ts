import { createContext } from 'react';
import type { AgentId } from './types';

/**
 * Proveedor del turno que se está pintando (1.0.19). Los bloques de la cronología son los mismos
 * componentes para Claude, Codex y Google: el proveedor solo aporta identidad cromática (vía
 * `data-agent`) y sirve de respaldo para historial antiguo sin los campos normalizados.
 */
export const TurnAgent = createContext<AgentId | null>(null);
