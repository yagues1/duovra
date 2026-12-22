import type { InsightUsageRow } from './insights';
import type { AgentId } from './types';

/**
 * Tarifas de API de referencia (USD por millón de tokens, nivel estándar y contexto corto) para calcular
 * una estimación ORIENTATIVA de lo que costaría el uso a precio de API. No es un cargo: con suscripción
 * no se factura. Valores leídos de las páginas oficiales el 22/12/2026 (Claude, Helium y
 * los modelos Claude de Google Cloud) y entre el 07 y el 10/12/2026 (el resto); revísalos al actualizar.
 * Claude: escritura de caché de 5 min (la que usa Claude Code). Codex: sin escritura de caché facturable.
 * Haiku 5.5 se tarifa con el nivel de hasta 100 000 tokens por prompt.
 */
export const PRICING_AS_OF = '2026-12-22';

export const PRICING_SOURCES: Record<AgentId, string> = {
  claude: 'https://platform.claude.com/docs/en/about-claude/pricing',
  codex: 'https://developers.openai.com/api/docs/pricing',
  // ai.google.dev/gemini-api/docs/pricing redirige (301) aquí desde diciembre de 2026.
  google: 'https://aistudio.google.com/docs/pricing',
};

export interface Rate {
  agent: AgentId;
  /** Se prueba contra el identificador del modelo registrado, en minúsculas. */
  match: RegExp;
  label: string;
  input: number;
  cachedInput: number;
  cacheWrite: number;
  output: number;
  /** Tarifa estimada (sin precio API único publicado): se presenta como aproximación. */
  estimate?: boolean;
}

const r = (agent: AgentId, match: RegExp, label: string, input: number, cachedInput: number, cacheWrite: number, output: number): Rate =>
  ({ agent, match, label, input, cachedInput, cacheWrite, output });

/**
 * Una versión concreta de Claude. `claude-opus-5` no casa con `claude-opus-5-6` (otra versión, otra
 * tarifa), pero sí con `claude-opus-5-20260401`, `claude-opus-5[1m]` o `claude-opus-5-high`.
 */
const claude = (agent: AgentId, id: string, label: string, input: number, cachedInput: number, cacheWrite: number, output: number) =>
  r(agent, new RegExp(`^claude-${id}(?!\\d|-\\d{1,2}(?!\\d))`), `Claude ${label}`, input, cachedInput, cacheWrite, output);

const HYDROGEN = r('google', /^gemini-4-hydrogen\b/, 'Gemini 4 Hydrogen', 1.50, 0.075, 0, 7.50);
const NEON = r('google', /^gemini-4-neon\b/, 'Gemini 4 Neon', 3, 0.15, 0, 15);
const CARBON = r('google', /^gemini-4-carbon\b/, 'Gemini 4 Carbon', 4, 0.20, 0, 20);

/**
 * Orchestrator (Antigravity) combina un planificador (Neon o Carbon) con Hydrogen como ejecutor y no
 * tiene un precio API único. Si los eventos traen el modelo concreto de cada llamada cuenta su tarifa
 * confirmada; si el uso llega agregado como `orchestrator`, se estima a partes iguales entre
 * planificador y ejecutor y se marca como tarifa híbrida estimada.
 */
const hybrid = (match: RegExp, label: string, planner: Rate): Rate => ({
  agent: 'google', match, label, estimate: true, cacheWrite: 0,
  input: (planner.input + HYDROGEN.input) / 2,
  cachedInput: (planner.cachedInput + HYDROGEN.cachedInput) / 2,
  output: (planner.output + HYDROGEN.output) / 2,
});

/**
 * Los turnos guardan el modelo real que comunica Claude Code. Un alias suelto (`opus`, `sonnet`, `fable`,
 * `default`) cambia de versión con el tiempo y no dice cuál se usó: se queda sin tarifa. `haiku` es la
 * excepción: la CLI lo resuelve a Haiku 5.5, la única versión a la que ha apuntado desde que existe Duovra.
 */
export const RATES: readonly Rate[] = [
  r('claude', /^(haiku$|claude-haiku-5-5\b)/, 'Claude Haiku 5.5', 0.10, 0.01, 0.125, 0.50),
  claude('claude', 'haiku-4-5', 'Haiku 4.5', 1, 0.10, 1.25, 5),
  claude('claude', 'sonnet-5-6', 'Sonnet 5.6', 2, 0.10, 2.50, 10),
  claude('claude', 'sonnet-5-5', 'Sonnet 5.5', 2, 0.10, 2.50, 10),
  claude('claude', 'sonnet-5', 'Sonnet 5', 2, 0.20, 2.50, 10),
  claude('claude', 'sonnet-4-6', 'Sonnet 4.6', 3, 0.30, 3.75, 15),
  claude('claude', 'opus-5-6', 'Opus 5.6', 4, 0.20, 5, 20),
  claude('claude', 'opus-5-5', 'Opus 5.5', 4, 0.20, 5, 20),
  claude('claude', 'opus-5', 'Opus 5', 5, 0.50, 6.25, 25),
  claude('claude', 'opus-4-8', 'Opus 4.8', 5, 0.50, 6.25, 25),
  claude('claude', 'opus-4-7', 'Opus 4.7', 5, 0.50, 6.25, 25),
  claude('claude', 'opus-4-6', 'Opus 4.6', 5, 0.50, 6.25, 25),
  claude('claude', 'fable-5-2', 'Fable 5.2', 8, 0.20, 10, 40),
  claude('claude', 'fable-5-1', 'Fable 5.1', 10, 0.25, 12.50, 50),
  claude('claude', 'fable-5', 'Fable 5', 10, 1, 12.50, 50),
  r('codex', /^gpt-6-luna\b/, 'GPT-6 Luna', 0.10, 0.01, 0, 0.50),
  r('codex', /^gpt-6-sol\b/, 'GPT-6 Sol', 2, 0.20, 0, 10),
  r('codex', /^gpt-6-astra\b/, 'GPT-6 Astra', 10, 1, 0, 50),
  r('codex', /^gpt-6\.1-terra\b/, 'GPT-6.1 Terra', 1, 0.05, 0, 5),
  r('codex', /^gpt-6\.[12]-sol\b/, 'GPT-6.x Sol', 2, 0.10, 0, 10),
  r('codex', /^gpt-6\.2-astra\b/, 'GPT-6.2 Astra', 8, 0.40, 0, 40),
  r('codex', /^gpt-5\.6-luna\b/, 'GPT-5.6 Luna', 0.20, 0.02, 0, 1.20),
  r('codex', /^gpt-5\.6-terra\b/, 'GPT-5.6 Terra', 2, 0.20, 0, 12),
  r('codex', /^gpt-5\.6-sol\b/, 'GPT-5.6 Sol', 5, 0.50, 0, 30),
  // Gemini (nivel estándar, USD por 1M de tokens; caché implícita sin escritura facturable). Tarifas
  // confirmadas el 10/12/2026 para 1.0.24. Las variantes `-cyber` y `-cyber-permissive` comparten la
  // tarifa de su modelo.
  HYDROGEN,
  NEON,
  CARBON,
  r('google', /^gemini-helium\b/, 'Gemini Helium', 1.50, 0.075, 0, 7.50),
  // Claude en Antigravity: Google no publica un precio propio de Antigravity; es la tarifa de API de estos
  // modelos en Google Cloud (cloud.google.com/model-garden/partner-models/pricing, punto de acceso global).
  claude('google', 'opus-5-5', 'Opus 5.5', 4, 0.20, 5, 20),
  claude('google', 'sonnet-5-5', 'Sonnet 5.5', 2, 0.10, 2.50, 10),
  r('google', /^gemini-4-argon\b/, 'Gemini 4 Argon', 4, 0.20, 0, 20),
  r('google', /^gemini-3\.5-flash-lite\b/, 'Gemini 3.5 Flash-Lite', 0.30, 0.03, 0, 2.50),
  r('google', /^gemini-3\.[678]-flash(?!-lite)\b/, 'Gemini 3.x Flash', 0.75, 0.075, 0, 3.75),
  hybrid(/^(?:gemini-pro-)?orchestrator-neon\b/, 'Orchestrator · Neon + Hydrogen (estimada)', NEON),
  hybrid(/^(?:gemini-pro-)?orchestrator\b/, 'Orchestrator · Carbon + Hydrogen (estimada)', CARBON),
];

export function rateFor(agent: AgentId, model: string | null | undefined): Rate | null {
  const id = (model ?? '').trim().toLowerCase();
  return id ? RATES.find((rate) => rate.agent === agent && rate.match.test(id)) ?? null : null;
}

export interface ApiCost {
  /** USD equivalentes a tarifa API de los turnos con tarifa y desglose conocidos. */
  usd: number;
  /** Turnos incluidos en el cálculo. */
  priced: number;
  /** Turnos fuera del cálculo: modelo sin tarifa, sin desglose de tokens, parciales o heredados. */
  excluded: number;
  byAgent: Partial<Record<AgentId, number>>;
}

/**
 * Coste equivalente a tarifa API por agente y modelo:
 * `fresca·entrada + lectura·entradaEnCaché + escritura·escrituraDeCaché + salida·salida`.
 * Solo usa filas con desglose (`fresh`); lo demás se cuenta aparte, nunca se estima.
 */
export function apiCost(rows: readonly InsightUsageRow[]): ApiCost {
  const out: ApiCost = { usd: 0, priced: 0, excluded: 0, byAgent: {} };
  for (const row of rows) {
    const rate = rateFor(row.agent, row.model);
    const usable = Math.max(0, row.runs - row.partial - row.legacy);
    const measured = row.freshCount > 0 && row.outputCount > 0;
    if (!rate || !measured || !usable) { out.excluded += row.runs; continue; }
    const usd = ((row.freshInputTokens ?? 0) * rate.input + (row.cachedInputTokens ?? 0) * rate.cachedInput
      + (row.cacheWriteInputTokens ?? 0) * rate.cacheWrite + (row.outputTokens ?? 0) * rate.output) / 1_000_000;
    out.usd += usd;
    out.priced += usable;
    out.excluded += row.runs - usable;
    out.byAgent[row.agent] = (out.byAgent[row.agent] ?? 0) + usd;
  }
  return out;
}
