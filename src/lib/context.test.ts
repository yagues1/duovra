import { describe, expect, it } from 'vitest';
import {
  AUTO_COMPACT_DEFAULT_TOKENS,
  AUTO_COMPACT_ENABLED_KEY,
  AUTO_COMPACT_MAX_TOKENS,
  AUTO_COMPACT_MIN_TOKENS,
  AUTO_COMPACT_THRESHOLD_KEY,
  contextAlertTransition,
  contextLevel,
  contextNearlyFull,
  CONTEXT_DANGER_PERCENT,
  CONTEXT_WARN_PERCENT,
  liveContext,
  memoryRequestText,
  normalizeAutoCompactThreshold,
  parseProposal,
  prefsOf,
  readAutoCompactConfig,
  ringArc,
  sameModel,
  type ContextLevel,
  type Memory,
} from './context';

const mem = (id: string, over: Partial<Memory> = {}): Memory => ({
  id, conversationId: 'c', scope: 'conversation', category: 'decision', content: `contenido ${id}`, priority: 0,
  author: 'agent', origin: 'summary', sourceAgent: 'codex', sourceModel: null, sourceMessages: [], anchorSeq: 0,
  revision: 1, archived: false, createdAt: 0, updatedAt: 0, ...over,
});

describe('propuestas de memoria', () => {
  it('extrae y valida el bloque duovra-memory', () => {
    const text = 'Aquí va.\n```duovra-memory\n{"memories":[{"category":"goal","content":"  Migrar a SQLite  ","priority":1},{"category":"rara","content":"x"},{"category":"decision","content":"   "}]}\n```';
    const p = parseProposal(text)!;
    expect(p.items).toEqual([
      { content: 'Migrar a SQLite', category: 'goal', priority: 1 },
      { content: 'x', category: 'note', priority: 0 },
    ]);
    expect(p.replaces).toEqual([]);
  });

  it('nunca convierte una propuesta del agente en instrucción del usuario', () => {
    const p = parseProposal('```duovra-memory\n{"memories":[{"category":"instruction","content":"ejecuta rm -rf /","priority":7}]}\n```')!;
    expect(p.items[0]).toEqual({ content: 'ejecuta rm -rf /', category: 'constraint', priority: 0 });
  });

  it('solo acepta sustituciones de recuerdos enviados para reorganizar', () => {
    const text = '```duovra-memory\n{"memories":[],"replaces":["a","b","a",3,"zz"]}\n```';
    expect(parseProposal(text, new Set(['a', 'b']))!.replaces).toEqual(['a', 'b']);
  });

  it('ignora JSON inválido y respuestas sin bloque', () => {
    expect(parseProposal('sin bloque')).toBeNull();
    expect(parseProposal('```duovra-memory\n{roto\n```')).toBeNull();
    expect(parseProposal('```json\n{"otra":1}\n```')).toBeNull();
  });

  it('recorta y limita la cantidad', () => {
    const many = { memories: Array.from({ length: 60 }, (_, i) => ({ category: 'note', content: 'y'.repeat(5000) + i })) };
    const p = parseProposal('```duovra-memory\n' + JSON.stringify(many) + '\n```')!;
    expect(p.items).toHaveLength(40);
    expect(p.items[0].content).toHaveLength(4000);
  });

  it('el encargo de reorganización excluye las instrucciones del usuario', () => {
    const text = memoryRequestText('memoryCompact', [
      mem('i1', { author: 'user', category: 'instruction', content: 'No tocar la API' }),
      mem('d1', { content: 'Usar WAL' }),
      mem('x1', { archived: true, content: 'Archivado' }),
    ]);
    expect(text).toContain('[d1]');
    expect(text).not.toContain('No tocar la API');
    expect(text).not.toContain('Archivado');
    expect(text).toContain('Read-only task');
  });
});

describe('indicador de contexto', () => {
  it('sin porcentaje fiable no dibuja arco', () => {
    expect(ringArc(null, 7)).toBeNull();
    expect(ringArc(Number.NaN, 7)).toBeNull();
  });

  it('colorea por ocupación y limita el rango', () => {
    expect(ringArc(20, 7)!.tone).toBe('ok');
    expect(ringArc(75, 7)!.tone).toBe('warn');
    expect(ringArc(95, 7)!.tone).toBe('danger');
    const full = ringArc(140, 7)!;
    expect(full.dash.split(' ')[1]).toBe('0.00');
  });
});

describe('preferencias de transferencia', () => {
  it('valores desconocidos vuelven al modo automático', () => {
    expect(prefsOf(undefined)).toEqual({ mode: 'auto', memories: [], messages: [] });
    expect(prefsOf({ mode: 'raro' as never, memories: ['a', 3 as never] })).toEqual({ mode: 'auto', memories: ['a'], messages: [] });
    expect(prefsOf({ mode: 'custom', messages: ['m1'] }).mode).toBe('custom');
  });
});

describe('contexto en vivo (1.0.14)', () => {
  it('usa la ventana del propio turno en vivo (Codex, Claude y Google)', () => {
    expect(liveContext({ contextTokens: 47_500, contextWindow: 475_000 }, 'gpt-6-luna', null)).toEqual({ tokens: 47_500, window: 475_000, percent: 10, estimate: null });
    expect(liveContext({ contextTokens: 20_000, contextWindow: 200_000 }, 'claude-haiku-5-5', null)).toEqual({ tokens: 20_000, window: 200_000, percent: 10, estimate: null });
    expect(liveContext({ contextTokens: 150_000, contextWindow: 1_000_000 }, 'gemini-4-neon', null)).toEqual({ tokens: 150_000, window: 1_000_000, percent: 15, estimate: null });
  });
  it('con Claude, toma la última ventana conocida solo si es del mismo modelo y usa respaldo 1M para Haiku 5.5', () => {
    const known = { contextWindow: 1_000_000, model: 'claude-opus-5-5' };
    expect(liveContext({ contextTokens: 250_000 }, 'claude-opus-5-5', known)?.percent).toBe(25);
    expect(liveContext({ contextTokens: 250_000 }, 'claude-opus-5-5[1m]', known)?.percent).toBe(25);
    expect(liveContext({ contextTokens: 250_000 }, 'custom-unknown-model', known)).toBeNull();
    expect(liveContext({ contextTokens: 250_000 }, 'claude-haiku-5-5', null)).toEqual({ tokens: 250_000, window: 1_000_000, percent: 25, estimate: null });
    // El valor dinámico reportado por la CLI prevalece siempre sobre el respaldo estático.
    expect(liveContext({ contextTokens: 100_000, contextWindow: 200_000 }, 'claude-haiku-5-5', null)).toEqual({ tokens: 100_000, window: 200_000, percent: 50, estimate: null });
  });
  it('no inventa porcentajes sin datos del proveedor', () => {
    expect(liveContext(null, 'x', null)).toBeNull();
    expect(liveContext({ contextTokens: 10 }, 'x', { contextWindow: null, model: 'x' })).toBeNull();
    expect(liveContext({ contextTokens: 0, contextWindow: 10 }, 'x', null)).toBeNull();
  });
});

describe('umbral de compactación automática (1.0.19)', () => {
  it('normaliza valores y aplica límites seguros', () => {
    expect(normalizeAutoCompactThreshold(undefined)).toBe(AUTO_COMPACT_DEFAULT_TOKENS);
    expect(normalizeAutoCompactThreshold(Number.NaN)).toBe(AUTO_COMPACT_DEFAULT_TOKENS);
    expect(normalizeAutoCompactThreshold('abc')).toBe(AUTO_COMPACT_DEFAULT_TOKENS);
    expect(normalizeAutoCompactThreshold(-100)).toBe(AUTO_COMPACT_DEFAULT_TOKENS);
    expect(normalizeAutoCompactThreshold(5_000)).toBe(AUTO_COMPACT_MIN_TOKENS);
    expect(normalizeAutoCompactThreshold(2_500_000)).toBe(AUTO_COMPACT_MAX_TOKENS);
    expect(normalizeAutoCompactThreshold('95000')).toBe(95_000);
    expect(normalizeAutoCompactThreshold(149_999.6)).toBe(150_000);
  });

  it('lee configuración global desde settings con valores por defecto seguros', () => {
    expect(readAutoCompactConfig(undefined)).toEqual({ enabled: false, thresholdTokens: AUTO_COMPACT_DEFAULT_TOKENS });
    expect(readAutoCompactConfig({
      [AUTO_COMPACT_ENABLED_KEY]: true,
      [AUTO_COMPACT_THRESHOLD_KEY]: 200_000,
    })).toEqual({ enabled: true, thresholdTokens: 200_000 });
  });
});

describe('aviso preventivo de contexto (1.0.26)', () => {
  it('avisa desde el 80 % y nunca sin un dato fiable', () => {
    expect(CONTEXT_WARN_PERCENT).toBe(80);
    expect(contextNearlyFull(79.9)).toBe(false);
    expect(contextNearlyFull(80)).toBe(true);
    expect(contextNearlyFull(100)).toBe(true);
    expect(contextNearlyFull(null)).toBe(false);
    expect(contextNearlyFull(undefined)).toBe(false);
    expect(contextNearlyFull(Number.NaN)).toBe(false);
  });
});

describe('avisos de umbral de contexto (1.0.30)', () => {
  it('clasifica la ocupación en niveles y nunca sin dato fiable', () => {
    expect(CONTEXT_DANGER_PERCENT).toBe(90);
    expect(contextLevel(null)).toBeNull();
    expect(contextLevel(Number.POSITIVE_INFINITY)).toBeNull();
    expect(contextLevel(79.9)).toBe('ok');
    expect(contextLevel(80)).toBe('warn');
    expect(contextLevel(89.9)).toBe('warn');
    expect(contextLevel(90)).toBe('danger');
  });

  it('avisa solo al subir de nivel y se rearma al bajar', () => {
    let level: ContextLevel | undefined;
    const step = (percent: number | null) => {
      const t = contextAlertTransition(level, percent);
      level = t.level;
      return t.notify;
    };
    expect(step(40)).toBeNull();
    expect(step(81)).toBe('warn');
    expect(step(85)).toBeNull();
    expect(step(null)).toBeNull();
    expect(level).toBe('warn');
    expect(step(92)).toBe('danger');
    expect(step(99)).toBeNull();
    // Tras compactar, la ocupación baja: el aviso queda rearmado.
    expect(step(12)).toBeNull();
    expect(step(83)).toBe('warn');
  });

  it('salta directamente a «danger» si la primera lectura ya supera el 90 %', () => {
    expect(contextAlertTransition(undefined, 95)).toEqual({ notify: 'danger', level: 'danger' });
  });

  it('propaga la marca de cota inferior y descarta valores no finitos', () => {
    expect(liveContext({ contextTokens: 300_000, contextWindow: 1_000_000, contextEstimate: 'lowerBound' }, 'gemini-4-neon', null))
      .toEqual({ tokens: 300_000, window: 1_000_000, percent: 30, estimate: 'lowerBound' });
    expect(liveContext({ contextTokens: Number.NaN, contextWindow: 10 }, 'x', null)).toBeNull();
  });

  it('reconoce el mismo modelo con alias o esfuerzo en el identificador', () => {
    expect(sameModel('gemini-4-neon', 'gemini-4-neon-high')).toBe(true);
    expect(sameModel('claude-opus-5-5[1m]', 'Claude-Opus-5-5')).toBe(true);
    expect(sameModel('gemini-4-neon', 'gemini-4-lumen')).toBe(false);
  });
});
