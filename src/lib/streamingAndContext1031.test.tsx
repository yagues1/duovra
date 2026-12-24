import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../i18n';
import {
  liveContext,
  modelContextWindow,
  inputBreakdown,
  resolveContextWindow,
} from './context';
import { markdownBlocks, stabilizeStreamingMarkdown } from './markdownBlocks';
import { reconcileFinishedMessage, reconcileTimelineItems } from './sanitizeItems';
import type { Conversation, Message, TimelineItem, Usage } from './types';

const transport = vi.hoisted(() => ({ handler: null as null | ((e: { payload: unknown }) => void) }));
vi.mock('./tauriTransport', () => ({
  invoke: vi.fn(async () => null),
  listen: vi.fn(async (_name: string, handler: (e: { payload: unknown }) => void) => {
    transport.handler = handler;
    return () => undefined;
  }),
}));

import { subscribeRunEvents } from './events';
import { UsageLine } from '../components/chat/Messages';
import { mergeRunUsage, useStore } from '../state/store';
import { useContextStore } from '../state/context';

const initialStore = useStore.getState();
const initialContext = useContextStore.getState();

function makeConv(id: string): Conversation {
  return {
    id,
    projectId: 'p1',
    title: 'Prueba 1.0.31',
    createdAt: 1,
    updatedAt: 1,
    lastAgent: 'claude',
    lastModel: 'claude-haiku-5-5',
    lastEffort: 'medium',
    draft: '',
    started: true,
  };
}

function makeAssistantMessage(over: Partial<Message> = {}): Message {
  return {
    id: 'm-asst',
    conversationId: 'c1',
    seq: 2,
    role: 'assistant',
    agent: 'claude',
    model: 'claude-haiku-5-5',
    effort: 'medium',
    content: 'Respuesta final',
    items: [],
    status: 'done',
    error: null,
    usage: null,
    contextNote: null,
    attachments: null,
    createdAt: 10,
    completedAt: 20,
    ...over,
  };
}

describe('1.0.31 · contexto multi-paso con cache_read alto y pie de métricas', () => {
  afterEach(() => {
    useStore.setState(initialStore, true);
    useContextStore.setState(initialContext, true);
  });

  it('usa solo la última petición individual para el % de contexto (nunca supera 100 % por acumulación) y mantiene consistencia al cerrar turno', () => {
    // Simula un turno largo de 30 pasos donde el acumulado con cache_read supera 5.4M tokens,
    // pero la última petición individual ocupa 180k de una ventana de 1M (18 %).
    const step1: Usage = {
      source: 'claude',
      inputTokens: 120_000,
      freshInputTokens: 2_000,
      cachedInputTokens: 118_000,
      outputTokens: 150,
      contextTokens: 120_150,
      contextWindow: 1_000_000,
    };
    const step30: Usage = {
      source: 'claude',
      inputTokens: 5_426_000,
      freshInputTokens: 26_000,
      cachedInputTokens: 5_400_000,
      outputTokens: 3_200,
      contextTokens: 180_000,
      contextWindow: 1_000_000,
      turns: 30,
    };
    const mergedLive = mergeRunUsage(step1, step30)!;
    const live = liveContext(mergedLive, 'claude-haiku-5-5', null);
    expect(live).toEqual({ tokens: 180_000, window: 1_000_000, percent: 18, estimate: null });
    expect(live!.percent).toBeLessThanOrEqual(100);

    // Al cerrar el turno, el estado de contexto se sincroniza con exactamente los mismos valores.
    useContextStore.setState({
      status: {
        'c1:claude': {
          conversationId: 'c1',
          agent: 'claude',
          native: {
            hasSession: true,
            otherAccount: false,
            model: 'claude-haiku-5-5',
            contextTokens: 120_150,
            contextWindow: 1_000_000,
            percent: 12,
            source: 'provider',
            estimate: null,
            updatedAt: 1,
            compaction: null,
            uncertain: false,
          },
          activeCompaction: null,
          shared: {} as never,
        },
      },
    });
    useContextStore.getState().onRunEvent({
      type: 'finished',
      runId: 'r1',
      conversationId: 'c1',
      status: 'done',
      message: makeAssistantMessage({ usage: step30 }),
    });
    const afterFinish = useContextStore.getState().status['c1:claude']?.native;
    expect(afterFinish?.contextTokens).toBe(180_000);
    expect(afterFinish?.contextWindow).toBe(1_000_000);
    expect(afterFinish?.percent).toBe(18);
  });

  it('1.0.37 · la entrada del pie es la completa y dice cuánta es nueva', () => {
    // Turno real de Claude Code 2.1.356 con tres peticiones: solo 6 tokens sin caché.
    const claude = { inputTokens: 137_513, freshInputTokens: 6, cachedInputTokens: 108_472, cacheWriteInputTokens: 29_035 };
    expect(inputBreakdown(claude)).toEqual({ total: 137_513, fresh: 29_041, stored: 29_035, cacheRead: 108_472 });
    // Codex y Google: la entrada que informan ya contiene la caché.
    expect(inputBreakdown({ inputTokens: 320_000, freshInputTokens: 15_000, cachedInputTokens: 305_000 })?.total).toBe(320_000);
    // Registros antiguos: sin `inputTokens`, o con un `inputTokens` que excluía la caché.
    expect(inputBreakdown({ freshInputTokens: 20, cachedInputTokens: 900, cacheWriteInputTokens: 80 })?.total).toBe(1_000);
    expect(inputBreakdown({ inputTokens: 20, cachedInputTokens: 900, cacheWriteInputTokens: 80 })).toEqual({ total: 1_000, fresh: 100, stored: 80, cacheRead: 900 });
    expect(inputBreakdown({ inputTokens: 500 })).toEqual({ total: 500, fresh: 500, stored: 0, cacheRead: 0 });
    expect(inputBreakdown({ inputTokens: null })).toBeNull();
    expect(inputBreakdown(null)).toBeNull();

    const line = (usage: Record<string, unknown>) => renderToStaticMarkup(<UsageLine m={makeAssistantMessage({ usage: { source: 'claude', ...usage } })} />);
    const norm = (s: string) => s.replace(/\u00a0/g, ' ');
    try {
      setLocale('es');
      const html = norm(line({ ...claude, outputTokens: 322, costUsd: 0.042 }));
      expect(html).toContain('137,51 k entrada (29,04 k nueva)');
      expect(html).toContain('aria-label="Entrada del turno: 137,51 k. Nueva 29,04 k, de la que se guardó en caché 29,04 k. Leída de caché 108,47 k"');
      expect(html).toContain('>≈ 0,04 $</span>');
      expect(html).toContain('aria-label="≈ 0,04 $ (estimación de la CLI)"');
      expect(html).not.toContain('USD (estimación de la CLI)');
      expect(html).not.toContain('title=');
      // Codex y Google no informan escrituras de caché: la nueva es lo que no se leyó de ella.
      expect(norm(line({ inputTokens: 320_000, freshInputTokens: 15_000, cachedInputTokens: 305_000 }))).toContain('aria-label="Entrada del turno: 320 k. Nueva 15 k. Leída de caché 305 k"');
      // Sin caché no se añade un paréntesis vacío ni una parada de tabulación sin contenido.
      expect(line({ inputTokens: 500, outputTokens: 3 })).toContain('<span>500 entrada</span>');

      setLocale('en');
      const htmlEn = norm(line({ ...claude, outputTokens: 322, costUsd: 0.004 }));
      expect(htmlEn).toContain('137.51 k input (29.04 k new)');
      expect(htmlEn).toContain('>≈ &lt; $0.01</span>');
      expect(htmlEn).toContain('aria-label="≈ &lt; $0.01 (CLI estimate)"');
      expect(htmlEn).not.toContain('title=');
    } finally {
      setLocale('es');
    }
  });
});

describe('1.0.31 · ventana de Claude Haiku 5.5 (1M) y prioridad del límite dinámico del CLI', () => {
  it('resuelve Claude Haiku 5.5 a 1_000_000 y reserva 200_000 para versiones anteriores (3 / 3.5 / 4.5)', () => {
    for (const model of ['claude-haiku-5-5', 'claude-haiku-5-5-20261001', 'haiku-5.5', 'haiku 5.5', 'Claude Haiku 5.5', 'haiku']) {
      expect(modelContextWindow(model), model).toBe(1_000_000);
    }
    for (const legacy of [
      'claude-haiku-4-5',
      'claude-haiku-4-5-20251001',
      'haiku-4.5',
      'haiku 4.5',
      'claude-3-5-haiku-20241022',
      'haiku-3.5',
      'haiku 3.5',
      'claude-3-haiku-20240307',
      'haiku 3',
    ]) {
      expect(modelContextWindow(legacy), legacy).toBe(200_000);
    }
  });

  it('Fable y las familias 5.6 tienen 1M; Antigravity y los alias sin familia no se inventan', () => {
    for (const model of ['fable', 'claude-fable-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-sonnet-4-6', 'gemini-helium-high']) {
      expect(modelContextWindow(model), model).toBe(1_000_000);
    }
    for (const model of ['default', 'gpt-oss-120b', 'nimbus']) expect(modelContextWindow(model), model).toBeNull();
  });

  it('prioriza siempre el límite dinámico del CLI (contextWindow, maxContextTokens, modelUsage) sobre el respaldo estático', () => {
    // 1) contextWindow explícito del CLI gana al fallback 1M de Haiku 5.5
    expect(resolveContextWindow({ contextWindow: 512_000 }, 'claude-haiku-5-5', null)).toBe(512_000);
    // 2) maxContextTokens del CLI gana al fallback estático
    expect(resolveContextWindow({ maxContextTokens: 400_000 }, 'claude-haiku-5-5', null)).toBe(400_000);
    // 3) modelUsage del CLI gana al fallback estático (incluso con sufijo de fecha)
    expect(resolveContextWindow({
      modelUsage: { 'claude-haiku-5-5-20261001': { contextWindow: 750_000 } },
    }, 'claude-haiku-5-5', null)).toBe(750_000);
    // 4) Sin valor dinámico del CLI, aplica el respaldo 1M para Haiku 5.5
    expect(resolveContextWindow({}, 'claude-haiku-5-5', null)).toBe(1_000_000);
    expect(liveContext({ contextTokens: 100_000 }, 'haiku 5.5', null)).toEqual({
      tokens: 100_000,
      window: 1_000_000,
      percent: 10,
      estimate: null,
    });
    // 5) Valor dinámico del CLI prevalece también en liveContext
    expect(liveContext({ contextTokens: 100_000, maxContextTokens: 200_000 }, 'claude-haiku-5-5', null)).toEqual({
      tokens: 100_000,
      window: 200_000,
      percent: 50,
      estimate: null,
    });
  });
});

describe('1.0.31 · batching por frame, vaciado final, reconciliación estable y Markdown en streaming', () => {
  let frames: (() => void)[] = [];
  let unsubscribe: (() => void) | null = null;

  beforeEach(async () => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
    useStore.setState({
      conversations: [makeConv('c1')],
      messages: { c1: [makeAssistantMessage({ id: 'a1', status: 'running', content: '', items: [] })] },
      runs: {
        c1: {
          runId: 'r1',
          conversationId: 'c1',
          messageId: 'a1',
          agent: 'claude',
          model: 'claude-haiku-5-5',
          items: [],
          usage: null,
          approvals: [],
          startedAt: 1,
        },
      },
    });
    unsubscribe = await subscribeRunEvents();
  });

  afterEach(() => {
    unsubscribe?.();
    unsubscribe = null;
    useStore.setState(initialStore, true);
    useContextStore.setState(initialContext, true);
    vi.unstubAllGlobals();
  });

  it('agrupa múltiples deltas en un único commit de estado por frame y vacía de inmediato al cerrar turno sin perder el último fragmento', () => {
    let commits = 0;
    const stopSub = useStore.subscribe(() => { commits += 1; });
    try {
      const emit = (payload: unknown) => transport.handler?.({ payload });
      // Llegan muchos deltas intercalados (razonamiento + texto) dentro del mismo frame
      for (const part of ['Analizo ', 'el ', 'código.']) {
        emit({ type: 'delta', conversationId: 'c1', runId: 'r1', itemId: 'r-0', kind: 'reasoning', delta: part });
      }
      for (const part of ['Hola ', 'mundo']) {
        emit({ type: 'delta', conversationId: 'c1', runId: 'r1', itemId: 't-1', kind: 'text', delta: part });
      }
      expect(commits).toBe(0);

      // Un único tick de rAF realiza exactamente 1 commit en Zustand
      const pending = frames;
      frames = [];
      for (const cb of pending) cb();
      expect(commits).toBe(1);
      expect(useStore.getState().runs.c1?.items.map((i) => [i.id, i.text])).toEqual([
        ['r-0', 'Analizo el código.'],
        ['t-1', 'Hola mundo'],
      ]);

      // Llega el último fragmento y enseguida `finished` ANTES del siguiente frame:
      // el buffer debe vaciarse inmediatamente y reconciliarse sin perder « final!».
      emit({ type: 'delta', conversationId: 'c1', runId: 'r1', itemId: 't-1', kind: 'text', delta: ' final!' });
      emit({
        type: 'finished',
        conversationId: 'c1',
        runId: 'r1',
        status: 'done',
        message: makeAssistantMessage({
          id: 'a1',
          status: 'done',
          content: '',
          items: [{ id: 't-1', kind: 'text', status: 'completed', text: '' }],
        }),
      });
      const saved = useStore.getState().messages.c1?.find((m) => m.id === 'a1');
      expect(saved?.status).toBe('done');
      expect(saved?.items?.map((i) => [i.id, i.text, i.status])).toEqual([
        ['r-0', 'Analizo el código.', 'completed'],
        ['t-1', 'Hola mundo final!', 'completed'],
      ]);
      expect(saved?.content).toBe('Hola mundo final!');
    } finally {
      stopSub();
    }
  });

  it('reconcilia texto y tarjetas de herramientas por ID estable sin duplicados ni reordenamientos', () => {
    const liveItems: TimelineItem[] = [
      { id: 't-0', kind: 'text', status: 'completed', text: 'Voy a revisar el archivo.' },
      { id: 'tool-1', kind: 'tool', status: 'running', tool: 'Read', input: { file_path: 'src/App.tsx' } },
      { id: 't-2', kind: 'text', status: 'running', text: 'Corrección aplicada.' },
    ];
    const finalItems: TimelineItem[] = [
      { id: 't-0', kind: 'text', status: 'completed', text: 'Voy a revisar el archivo.' },
      { id: 'tool-1', kind: 'tool', status: 'completed', tool: 'Read', result: 'ok' },
      { id: 't-2', kind: 'text', status: 'completed', text: 'Corrección aplicada.' },
    ];
    const reconciled = reconcileTimelineItems(liveItems, finalItems, 'done');
    expect(reconciled.map((i) => i.id)).toEqual(['t-0', 'tool-1', 't-2']);
    expect(reconciled[1].input).toEqual({ file_path: 'src/App.tsx' });
    expect(reconciled[1].result).toBe('ok');
    expect(reconciled[2].status).toBe('completed');

    // `reconcileFinishedMessage` conserva el orden estable y no duplica bloques ni pierde usage en vivo.
    const msg = reconcileFinishedMessage(
      {
        items: liveItems,
        usage: { source: 'claude', contextTokens: 45_000, contextWindow: 1_000_000 },
        model: 'claude-haiku-5-5',
      },
      makeAssistantMessage({
        id: 'a1',
        items: finalItems,
        usage: { source: 'claude', inputTokens: 120_000, cachedInputTokens: 100_000, outputTokens: 200 },
      }),
      mergeRunUsage,
    );
    expect(msg?.items?.map((i) => i.id)).toEqual(['t-0', 'tool-1', 't-2']);
    expect(msg?.usage?.contextTokens).toBe(45_000);
    expect(msg?.usage?.contextWindow).toBe(1_000_000);
  });

  it('estabiliza cercas de código abiertas y filas parciales de tablas durante streaming sin alterar el resultado final', () => {
    // Cerca de apertura a medio escribir sin salto de línea: se retiene para evitar parpadeo de backticks.
    expect(stabilizeStreamingMarkdown('Texto\n```ts', true)).toBe('Texto\n');
    // Bloque de código abierto: se cierra virtualmente para mantener layout estable.
    expect(stabilizeStreamingMarkdown('```ts\nconst x = 1;', true)).toBe('```ts\nconst x = 1;\n```');
    // Cierre parcial de cerca (` `` `) dentro de bloque abierto: no filtra backticks al código.
    expect(stabilizeStreamingMarkdown('```ts\nconst x = 1;\n``', true)).toBe('```ts\nconst x = 1;\n```');
    // Fila parcial de tabla GFM: se retiene hasta completarse con `\n`.
    expect(stabilizeStreamingMarkdown('| A | B |\n|---|---|\n| 1 |', true)).toBe('| A | B |\n|---|---|\n');
    // Al finalizar streaming devuelve el texto íntegro sin recortes.
    const raw = '| A | B |\n|---|---|\n| 1 | 2 |';
    expect(stabilizeStreamingMarkdown(raw, false)).toBe(raw);
    // Los bloques cerrados previos permanecen intactos mientras crece el bloque activo final.
    const stepA = markdownBlocks('Párrafo cerrado.\n\n```ts\nconst a = 1;');
    const stepB = markdownBlocks('Párrafo cerrado.\n\n```ts\nconst a = 1;\nconst b = 2;');
    expect(stepA[0]).toBe('Párrafo cerrado.\n\n');
    expect(stepB[0]).toBe(stepA[0]);
  });
});
