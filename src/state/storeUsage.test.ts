import { afterEach, describe, expect, it } from 'vitest';
import { mergeRunUsage, useStore } from './store';

const initialState = useStore.getState();

afterEach(() => {
  useStore.setState(initialState);
});

describe('mergeRunUsage y medidor de contexto en streaming', () => {
  it('mantiene contextTokens positivo ante eventos intermedios con 0 o null', () => {
    const first = { source: 'claude' as const, contextTokens: 48_500, contextWindow: 200_000, outputTokens: 120 };
    const zeroEvent = mergeRunUsage(first, { source: 'claude', contextTokens: 0, outputTokens: 180 });
    expect(zeroEvent?.contextTokens).toBe(48_500);
    expect(zeroEvent?.contextWindow).toBe(200_000);
    expect(zeroEvent?.outputTokens).toBe(180);

    const smallerEvent = mergeRunUsage(zeroEvent, { source: 'claude', contextTokens: 1_200, contextWindow: null });
    expect(smallerEvent?.contextTokens).toBe(48_500);
    expect(smallerEvent?.contextWindow).toBe(200_000);

    const largerEvent = mergeRunUsage(smallerEvent, { source: 'claude', contextTokens: 52_300 });
    expect(largerEvent?.contextTokens).toBe(52_300);
  });

  it('permite descender contextTokens solo cuando llega marca de compactación', () => {
    const prev = { source: 'claude' as const, contextTokens: 160_000, contextWindow: 200_000 };
    const compacted = mergeRunUsage(prev, { source: 'claude', contextTokens: 14_200, compacted: true } as never);
    expect(compacted?.contextTokens).toBe(14_200);
  });

  it('una compactación del proveedor abre una época nueva en la que el medidor puede bajar', () => {
    const before = { source: 'claude' as const, contextTokens: 182_001, contextWindow: 200_000 };
    // Época 1: el backend aplica los tokens posteriores a la compactación.
    const after = mergeRunUsage(before, { source: 'claude', contextTokens: 13_186, compactionEpoch: 1 });
    expect(after?.contextTokens).toBe(13_186);
    expect(after?.compactionEpoch).toBe(1);
    expect(after?.contextWindow).toBe(200_000);
    // Dentro de la misma época vuelve la protección contra bajadas intermedias.
    const tiny = mergeRunUsage(after, { source: 'claude', contextTokens: 900, compactionEpoch: 1 });
    expect(tiny?.contextTokens).toBe(13_186);
    // Un evento tardío sin época no reabre la anterior ni recupera el valor previo a compactar.
    const late = mergeRunUsage(tiny, { source: 'claude', contextTokens: 13_402 });
    expect(late?.contextTokens).toBe(13_402);
    expect(late?.compactionEpoch).toBe(1);
  });

  it('una época nueva sin tokens conocidos deja el medidor vacío en vez del valor anterior', () => {
    const prev = { source: 'codex' as const, contextTokens: 240_000, contextWindow: 258_000, compactionEpoch: 1 };
    const compacted = mergeRunUsage(prev, { source: 'codex', contextTokens: null, compactionEpoch: 2 });
    expect(compacted?.contextTokens ?? null).toBeNull();
    expect(compacted?.contextWindow).toBe(258_000);
  });

  it('mantiene la marca de cota inferior mientras no llega un valor mayor', () => {
    const prev = { source: 'google' as const, contextTokens: 300_000, contextWindow: 1_000_000, contextEstimate: 'lowerBound' as const };
    const same = mergeRunUsage(prev, { source: 'google', contextTokens: 120_000 });
    expect(same?.contextTokens).toBe(300_000);
    expect(same?.contextEstimate).toBe('lowerBound');
    const exact = mergeRunUsage(same, { source: 'google', contextTokens: 320_000, contextEstimate: null });
    expect(exact?.contextTokens).toBe(320_000);
    expect(exact?.contextEstimate ?? null).toBeNull();
  });

  it('maneja eventos usage del run sin degradar el medidor en vivo', () => {
    useStore.setState({
      conversations: [
        {
          id: 'c1',
          projectId: 'p1',
          title: 'c1',
          createdAt: 1,
          updatedAt: 1,
          lastAgent: 'google',
          lastModel: 'gemini-4-neon',
          lastEffort: null,
          draft: '',
          started: true,
        },
      ],
      runs: {
        c1: {
          runId: 'r1',
          agent: 'google',
          model: 'gemini-4-neon',
          messageId: 'a1',
          conversationId: 'c1',
          approvals: [],
          items: [],
          startedAt: 1,
          usage: { source: 'google', contextTokens: 42_000, contextWindow: 1_000_000 },
        },
      },
    });
    useStore.getState().handleRunEvent({
      type: 'usage',
      runId: 'r1',
      conversationId: 'c1',
      usage: { source: 'google', contextTokens: 0, outputTokens: 320 },
    });
    const runUsage = useStore.getState().runs.c1?.usage;
    expect(runUsage?.contextTokens).toBe(42_000);
    expect(runUsage?.contextWindow).toBe(1_000_000);
    expect(runUsage?.outputTokens).toBe(320);
  });
});
