/**
 * Nombre visible de un modelo a partir de su identificador (1.0.38). Único formateador de la aplicación para
 * identificadores sin etiqueta del catálogo: `claude-opus-5-6` → `Opus 5.6`, `gemini-4-neon-high` → `Neon 4`,
 * `gpt-6.2-sol` → `GPT-6.2 Sol`. El proveedor no se repite: siempre lo dice el icono o la columna de al lado.
 */
import type { AgentId } from './types';
import { tr } from '../i18n';

const EFFORT = /-(?:minimal|low|medium|high|xhigh|max)$/;

/**
 * Identificador sin ventana (`[1m]`), esfuerzo ni fecha. Mismas reglas que `base_model` en
 * `src-tauri/src/db/stats.rs`, que es quien agrupa; en Codex `-max` es parte del nombre del modelo.
 */
export function baseModel(agent: AgentId, id: string): string {
  let base = id.trim().toLowerCase().split('[')[0];
  if (agent !== 'codex' || !base.endsWith('-max')) base = base.replace(EFFORT, '');
  base = base.replace(/-20\d{6}$/, '');
  return agent === 'claude' && base === 'haiku' ? 'claude-haiku-5-5' : base;
}

const ACRONYM = new Set(['gpt', 'oss', 'ai']);
const word = (w: string) => (ACRONYM.has(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1));
const words = (parts: string[]) => parts.map(word).join(' ');
const isNumber = (part: string) => /^\d+(?:\.\d+)*$/.test(part);

export function modelName(agent: AgentId, id: string | null | undefined): string {
  const base = baseModel(agent, id ?? '');
  if (!base) return tr('Modelo sin registrar');
  if (base === 'default') return tr('Predeterminado');
  const orchestrator = /^(?:gemini-pro-)?orchestrator(?:-(.+))?$/.exec(base);
  if (orchestrator) return `Orchestrator · ${orchestrator[1] ? words(orchestrator[1].split('-')) : 'Carbon'}`;
  const [family, ...rest] = base.split('-');
  if (family === 'gpt' && rest.length) return [`GPT-${rest[0]}`, words(rest.slice(1))].filter(Boolean).join(' ');
  if ((family === 'claude' || family === 'gemini') && rest.length) {
    // `claude-3-5-haiku` y `claude-haiku-4-5`: la versión va siempre detrás del nombre, unida con puntos.
    const version = rest.filter(isNumber).join('.');
    const name = words(rest.filter((part) => !isNumber(part)));
    return [name || word(family), version].filter(Boolean).join(' ');
  }
  return words(base.split('-'));
}

/** Nombre de una clave `proveedor/modelo`. `keys`: las demás de la lista, para distinguir el mismo modelo servido por dos proveedores. */
export function modelKeyName(key: string, name: (agent: AgentId) => string, keys: readonly string[] = []): string {
  const at = key.indexOf('/');
  const [agent, label] = [key.slice(0, at) as AgentId, modelName(key.slice(0, at) as AgentId, key.slice(at + 1))];
  const twin = keys.some((other) => other !== key && modelName(other.slice(0, other.indexOf('/')) as AgentId, other.slice(other.indexOf('/') + 1)) === label);
  return twin ? `${label} · ${name(agent)}` : label;
}
