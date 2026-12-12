import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, Conversation, Usage } from '../lib/types';
import type { ContextStatus } from '../lib/context';
import { AGENT_NAME } from '../lib/format';

// Captura el manejador de `run-event` para inyectar el mismo flujo que emite el backend.
const transport = vi.hoisted(() => ({ handler: null as null | ((e: { payload: unknown }) => void) }));
vi.mock('../lib/tauriTransport', () => ({
  invoke: vi.fn(async () => null),
  listen: vi.fn(async (_name: string, handler: (e: { payload: unknown }) => void) => {
    transport.handler = handler;
    return () => undefined;
  }),
}));

import { subscribeRunEvents } from '../lib/events';
import { useStore } from './store';
import { resetContextAlerts, useContextStore } from './context';

const mainInitial = useStore.getState();
const contextInitial = useContextStore.getState();

const conversation = (id: string, title: string): Conversation => ({
  id, projectId: 'p', title, createdAt: 1, updatedAt: 1, lastAgent: null, lastModel: null, lastEffort: null, draft: '', started: true,
});

function startRun(conversationId: string, agent: AgentId, model: string, runId: string) {
  useStore.setState((s) => ({
    runs: {
      ...s.runs,
      [conversationId]: { runId, agent, model, messageId: `${runId}-a`, conversationId, approvals: [], items: [], startedAt: 1, usage: null },
    },
  }));
}

function knownWindow(conversationId: string, agent: AgentId, model: string, contextWindow: number) {
  const native = { hasSession: true, otherAccount: false, model, contextTokens: null, contextWindow, percent: null, source: 'provider', updatedAt: 1, compaction: null, uncertain: false };
  useContextStore.setState((s) => ({ status: { ...s.status, [`${conversationId}:${agent}`]: { conversationId, agent, native } as unknown as ContextStatus } }));
}

const emit = (payload: unknown) => transport.handler?.({ payload });
const usage = (conversationId: string, runId: string, u: Usage) => emit({ type: 'usage', conversationId, runId, usage: u });
const toasts = () => useStore.getState().toasts.map((t) => ({ text: t.text, tone: t.tone }));

let unsubscribe: (() => void) | null = null;

beforeEach(async () => {
  // Entorno Node: los deltas no intervienen aquí, pero `events.ts` usa la API de fotogramas.
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  resetContextAlerts();
  useStore.setState({
    conversations: [conversation('c-claude', 'Refactor'), conversation('c-google', 'Informe')],
    activeConversationId: 'c-claude',
    runs: {},
    toasts: [],
  });
  unsubscribe = await subscribeRunEvents();
});

afterEach(() => {
  unsubscribe?.();
  useStore.setState(mainInitial);
  useContextStore.setState(contextInitial);
  resetContextAlerts();
  vi.unstubAllGlobals();
});

describe('avisos de contexto en tiempo real (1.0.30)', () => {
  it('Claude: varios pasos con caché cruzan 80 % y 90 %, compacta dentro del turno y se rearma', () => {
    const claude = AGENT_NAME.claude;
    startRun('c-claude', 'claude', 'claude-haiku-5-5', 'r1');
    // Claude Code no publica la ventana hasta el final: se usa la última conocida del mismo modelo.
    knownWindow('c-claude', 'claude', 'claude-haiku-5-5', 200_000);

    // Cada `message.usage` ya llega sumado por el backend: input + cache_read + cache_creation.
    usage('c-claude', 'r1', { source: 'claude', contextTokens: 40_000, cachedInputTokens: 38_000, outputTokens: 400 });
    usage('c-claude', 'r1', { source: 'claude', contextTokens: 120_000, cachedInputTokens: 110_000, outputTokens: 900 });
    expect(toasts()).toEqual([]);

    usage('c-claude', 'r1', { source: 'claude', contextTokens: 165_000, cachedInputTokens: 150_000, outputTokens: 1_200 });
    // 165 000 / 200 000 = 82,5 %: el aviso redondea a entero desde el 10 %.
    expect(toasts()).toEqual([{ text: `${claude} ya usa el 83 % de su ventana de contexto.`, tone: 'info' }]);

    // Un evento intermedio con 0 no baja el medidor ni repite el aviso.
    usage('c-claude', 'r1', { source: 'claude', contextTokens: 0, outputTokens: 1_300 });
    usage('c-claude', 'r1', { source: 'claude', contextTokens: 170_000, outputTokens: 1_400 });
    expect(toasts()).toHaveLength(1);

    usage('c-claude', 'r1', { source: 'claude', contextTokens: 182_001, cachedInputTokens: 170_000, outputTokens: 1_500 });
    expect(toasts().at(-1)).toEqual({
      text: `El contexto de ${claude} está casi lleno (91 %). Compacta o empieza una conversación nueva antes de la siguiente tarea larga.`,
      tone: 'error',
    });

    // `compact_boundary`: el backend emite la compactación y el uso de la nueva época.
    emit({ type: 'compaction', conversationId: 'c-claude', agent: 'claude', state: 'completed', runId: 'r1', detail: { trigger: 'auto', preTokens: 182_001, postTokens: 13_186 } });
    usage('c-claude', 'r1', { source: 'claude', contextTokens: 13_186, compactionEpoch: 1 });
    expect(useStore.getState().runs['c-claude']?.usage?.contextTokens).toBe(13_186);
    expect(toasts().at(-1)?.text).toBe(`${claude} compactó automáticamente su contexto: de 182 k a 13 k tokens.`);

    // El aviso quedó rearmado: si vuelve a llenarse, avisa otra vez.
    const before = toasts().length;
    usage('c-claude', 'r1', { source: 'claude', contextTokens: 13_402, compactionEpoch: 1 });
    usage('c-claude', 'r1', { source: 'claude', contextTokens: 161_000, compactionEpoch: 1 });
    expect(toasts()).toHaveLength(before + 1);
    expect(toasts().at(-1)?.tone).toBe('info');
  });

  it('una compactación automática se muestra aunque antes hubiera una manual terminada', () => {
    useContextStore.setState({ compaction: { 'c-claude': { agent: 'claude', generation: 'g-manual', state: 'completed' } } });
    emit({ type: 'compaction', conversationId: 'c-claude', agent: 'claude', state: 'completed', runId: 'r1', detail: { trigger: 'auto' } });
    expect(useContextStore.getState().compaction['c-claude']?.generation).toBeUndefined();
    expect(toasts().at(-1)?.text).toBe(`${AGENT_NAME.claude} compactó automáticamente su contexto nativo.`);
  });

  it('un evento de otra generación no pisa una compactación manual en curso', () => {
    useContextStore.setState({ compaction: { 'c-claude': { agent: 'claude', generation: 'g2', state: 'running' } } });
    emit({ type: 'compaction', conversationId: 'c-claude', agent: 'claude', generation: 'g1', state: 'completed' });
    emit({ type: 'compaction', conversationId: 'c-claude', agent: 'claude', state: 'completed', detail: { trigger: 'auto' } });
    expect(useContextStore.getState().compaction['c-claude']).toMatchObject({ generation: 'g2', state: 'running' });
    expect(toasts()).toEqual([]);
  });

  it('Google: usageMetadata en vivo con su ventana, aviso en segundo plano con el título', () => {
    const google = AGENT_NAME.google;
    startRun('c-google', 'google', 'gemini-4-neon', 'g1');
    usage('c-google', 'g1', { source: 'google', contextTokens: 400_000, contextWindow: 1_000_000, cachedInputTokens: 350_000 });
    usage('c-google', 'g1', { source: 'google', contextTokens: 805_000, contextWindow: 1_000_000, cachedInputTokens: 700_000 });
    // La conversación de Google no es la activa: el aviso lleva su título.
    expect(toasts()).toEqual([{ text: `«Informe»: ${google} ya usa el 81 % de su ventana de contexto.`, tone: 'info' }]);
    // Sin ventana en un evento posterior se conserva la anterior: el nivel no cambia.
    usage('c-google', 'g1', { source: 'google', contextTokens: 810_000, contextWindow: null });
    expect(toasts()).toHaveLength(1);
    expect(useStore.getState().runs['c-google']?.usage?.contextWindow).toBe(1_000_000);
  });

  it('Google: una cota inferior solo avisa cuando ya garantiza el umbral y no propone compactar', () => {
    useStore.setState({ capabilities: { google: { agent: 'google', capabilities: [{ id: 'compact', level: 'installation', status: 'supported', integrated: 'no', source: 'test' }] } as never } });
    startRun('c-google', 'google', 'gemini-4-neon', 'g2');
    usage('c-google', 'g2', { source: 'google', contextTokens: 700_000, contextWindow: 1_000_000, contextEstimate: 'lowerBound' });
    expect(toasts()).toEqual([]);
    usage('c-google', 'g2', { source: 'google', contextTokens: 920_000, contextWindow: 1_000_000, contextEstimate: 'lowerBound' });
    expect(toasts()).toEqual([{
      text: `«Informe»: El contexto de ${AGENT_NAME.google} está casi lleno (92 %). Continúa en una conversación nueva antes de la siguiente tarea larga.`,
      tone: 'error',
    }]);
  });

  it('no avisa sin ventana fiable y descarta el uso de un run que ya no es el vigente', () => {
    startRun('c-claude', 'claude', 'claude-haiku-5-5', 'r2');
    // Sin ventana conocida del mismo modelo no hay porcentaje: nunca se avisa por suposición.
    usage('c-claude', 'r2', { source: 'claude', contextTokens: 60_000 });
    expect(toasts()).toEqual([]);
    knownWindow('c-claude', 'claude', 'claude-opus-5-5', 200_000);
    usage('c-claude', 'r2', { source: 'claude', contextTokens: 190_000 });
    expect(toasts()).toEqual([]);
    // Un run anterior de la misma conversación no mueve el medidor del vigente.
    knownWindow('c-claude', 'claude', 'claude-haiku-5-5', 200_000);
    usage('c-claude', 'old-run', { source: 'claude', contextTokens: 10_000 });
    expect(useStore.getState().runs['c-claude']?.usage?.contextTokens).toBe(190_000);
  });
});
