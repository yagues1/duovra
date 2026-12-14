import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { Buddy } from '../../components/bots/Buddy';
import { PermissionField } from '../../components/bots/fields';
import { WorkCard } from '../../components/bots/WorkCard';
import { botsNeedingYou, useBots } from '../../state/bots';
import { useStore } from '../../state/store';
import type { Bot, BotLive, BotRun, BotSummary, BotTask, BotThread } from './api';
import { BUDDY_COLORS, BUDDY_DETAILS, BUDDY_SHAPES, buddyShape, randomAvatar, type Avatar } from './buddy';
import { botLine, botMoment, canContinue, isolationLines, liveLine, taskLine, threadEntries, withoutReply } from './present';

const LIMITS = { maxTurnsPerTask: 6, maxTurnsPerDay: 40, maxTaskMinutes: 30, quotaStopPercent: 85 };

function makeBot(patch: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-1',
    conversationId: 'conv-bot-1',
    name: 'Lía',
    role: 'Investigación',
    instructions: '',
    avatar: { v: 1, shape: 'arch', color: 'jade', detail: 'antenna' },
    permissionLevel: 'workspace',
    state: 'active',
    models: [{ agent: 'claude', model: 'haiku', effort: 'medium' }],
    folders: [],
    limits: LIMITS,
    fallbackMode: 'ask',
    createdAt: 1_700_000_000_000,
    ...patch,
  };
}

function makeTask(patch: Partial<BotTask> = {}): BotTask {
  return {
    id: 'task-1',
    botId: 'bot-1',
    prompt: 'Compara tres librerías',
    attachments: [],
    state: 'running',
    waitReason: null,
    resumeAt: null,
    modelPosition: 0,
    summary: null,
    error: null,
    grants: 1,
    grantTurn: 0,
    createdAt: 1_700_000_000_000,
    startedAt: 1_700_000_000_000,
    finishedAt: null,
    ...patch,
  };
}

function makeSummary(patch: Partial<BotSummary> = {}): BotSummary {
  const bot = patch.bot ?? makeBot();
  return { bot, task: null, last: null, queued: 0, turnsToday: 0, workDir: 'C:\\bots\\bot-1\\work', ...patch };
}

afterEach(() => {
  setLocale('es');
  useBots.setState({ loaded: false, error: null, bots: [], maxConcurrent: 2, selected: null, thread: null, live: {}, drafts: {} });
});

describe('mascotas SVG', () => {
  it('ofrece 8 formas, 10 colores sin lima y 6 detalles (480 combinaciones)', () => {
    expect(BUDDY_SHAPES).toHaveLength(8);
    expect(Object.keys(BUDDY_COLORS)).toHaveLength(10);
    expect(BUDDY_DETAILS).toHaveLength(6);
    expect(BUDDY_SHAPES.length * Object.keys(BUDDY_COLORS).length * BUDDY_DETAILS.length).toBe(480);
    expect(Object.values(BUDDY_COLORS).map((c) => c.toLowerCase())).not.toContain('#c4f82a');
    for (const shape of BUDDY_SHAPES) expect(buddyShape(shape).path).toMatch(/^M/);
  });

  it('randomAvatar nunca devuelve exactamente el mismo avatar actual', () => {
    const current: Avatar = { v: 1, shape: 'circle', color: 'bone', detail: 'none' };
    const next = randomAvatar(current, () => 0);
    expect(next).not.toEqual(current);
    expect(next.shape).toBe('circle');
    expect(next.color).not.toBe('bone');
  });

  it('Buddy renderiza un SVG decorativo 64×64, quieto por debajo de 32 px y con ojos cerrados en pausa', () => {
    const avatar: Avatar = { shape: 'clover', color: 'lagoon', detail: 'ears' };
    const small = renderToStaticMarkup(<Buddy avatar={avatar} size={28} mood="working" />);
    expect(small).toContain('viewBox="0 0 64 64"');
    expect(small).toContain('aria-hidden="true"');
    expect(small).toContain('data-still="true"');

    const paused = renderToStaticMarkup(<Buddy avatar={avatar} size={40} mood="paused" />);
    expect(paused).toContain('data-mood="paused"');
    expect(paused).not.toContain('data-still');
    expect(paused).not.toContain('buddy-eyes');
  });
});

describe('presentación de Bots', () => {
  it('withoutReply oculta bloques duovra-bot completos, abiertos y fragmentos finales en streaming', () => {
    const reply = 'Informe listo en entregas/resumen.md.\n\n```duovra-bot\n{"status":"done","summary":"Listo"}\n```';
    expect(withoutReply(reply)).toBe('Informe listo en entregas/resumen.md.');
    expect(withoutReply('Escribiendo…\n\n```duovra-bot\n{"status":"con')).toBe('Escribiendo…');
    expect(withoutReply('Escribiendo…\n```duov', true)).toBe('Escribiendo…');
    expect(withoutReply('Escribiendo…\n```', true)).toBe('Escribiendo…');
    const code = 'Ejemplo:\n```ts\nconst x = 1;\n```';
    expect(withoutReply(code)).toBe(code);
    expect(withoutReply(code, true)).toBe(code);
    expect(withoutReply(`${code}\n\n\`\`\`duov`, true)).toBe(code);
  });

  it('isolationLines describe el aislamiento real de Claude «Autónomo», Codex y respaldos', () => {
    const claudeAuto = isolationLines(['claude'], 'autonomous');
    expect(claudeAuto).toHaveLength(1);
    expect(claudeAuto[0]).toContain('no ejecuta programas');
    expect(claudeAuto[0]).toContain('Su espacio');
    expect(claudeAuto[0]).toContain('Codex');

    const codexWorkspace = isolationLines(['codex'], 'workspace');
    expect(codexWorkspace[0]).toContain('sandbox bloquea escribir fuera');
    expect(codexWorkspace[0]).toContain('leer el resto del equipo');

    const mixed = isolationLines(['claude', 'codex'], 'autonomous');
    expect(mixed).toHaveLength(2);
    expect(mixed[1]).toContain('Con el respaldo de Codex');
  });

  it('botMoment, taskLine y canContinue reflejan límite, permiso, reintento y pausa', () => {
    const bot = makeBot();
    const limitTask = makeTask({ state: 'waiting', waitReason: 'limit' });
    expect(botMoment(makeSummary({ bot, task: limitTask }))).toBe('needs');
    expect(taskLine(limitTask, bot)).toBe('Ha llegado al límite de la tarea');
    expect(canContinue(limitTask)).toBe(true);

    const retryTask = makeTask({ state: 'waiting', waitReason: 'retry' });
    expect(botMoment(makeSummary({ bot, task: retryTask }))).toBe('waiting');
    expect(canContinue(retryTask)).toBe(false);

    const liveWithApproval: BotLive = {
      runId: 'run-1',
      messageId: 'm-1',
      items: [],
      approvals: { ap1: { agent: 'claude', kind: 'command', command: 'npm test', options: ['accept', 'decline'] } },
    };
    const runningSummary = makeSummary({ bot, task: makeTask({ state: 'running' }) });
    expect(botMoment(runningSummary, liveWithApproval)).toBe('needs');
    expect(botLine(runningSummary, liveWithApproval)).toBe('Pide permiso');
    expect(canContinue(makeTask({ state: 'waiting', waitReason: 'limit' }), liveWithApproval)).toBe(false);

    const pausedBot = makeBot({ state: 'paused' });
    expect(botMoment(makeSummary({ bot: pausedBot }))).toBe('paused');
    expect(liveLine([])).toBe('Pensando…');
  });

  it('threadEntries oculta avisos internos de continuación y coloca la tarjeta al final de cada tarea', () => {
    const bot = makeBot();
    const task = makeTask({ state: 'done', summary: 'Completado' });
    const baseMsg = {
      conversationId: 'conv-bot-1', agent: 'claude' as const, model: 'haiku', effort: 'medium',
      status: 'done' as const, items: null, error: null, usage: null, contextNote: null, attachments: null,
      createdAt: 1000, completedAt: 1000,
    };
    const runs: BotRun[] = [
      { id: 'r1', taskId: task.id, messageId: 'm2', turn: 1, reason: 'start', agent: 'claude', model: 'haiku', outcome: 'done', autoDenied: 0, startedAt: 1000, finishedAt: 1100 },
      { id: 'r2', taskId: task.id, messageId: 'm4', turn: 2, reason: 'continue', agent: 'claude', model: 'haiku', outcome: 'done', autoDenied: 0, startedAt: 1200, finishedAt: 1300 },
    ];
    const thread: BotThread = {
      summary: makeSummary({ bot }),
      hasMore: false,
      messages: [
        { ...baseMsg, id: 'm1', seq: 1, role: 'user', content: 'Haz la comparativa' },
        { ...baseMsg, id: 'm2', seq: 2, role: 'assistant', content: 'Paso 1' },
        { ...baseMsg, id: 'm3', seq: 3, role: 'user', content: 'Continúa con la tarea por donde la dejaste.' },
        { ...baseMsg, id: 'm4', seq: 4, role: 'assistant', content: 'Listo' },
      ],
      runs,
      tasks: [task],
      live: null,
      interactions: [],
      memories: [],
    };
    const entries = threadEntries(thread);
    expect(entries.map((e) => e.key)).toEqual(['m1', 'm2', 'm4', 'task:task-1']);
  });
});

describe('store de Bots y aislamiento del Chat', () => {
  it('procesa bot-event sin mutar el store del Chat y calcula botsNeedingYou', () => {
    const chatBefore = {
      projects: useStore.getState().projects.length,
      conversations: useStore.getState().conversations.length,
      runs: Object.keys(useStore.getState().runs).length,
      messages: Object.keys(useStore.getState().messages).length,
      interactions: Object.keys(useStore.getState().interactions).length,
    };
    const summary = makeSummary({ task: makeTask({ state: 'running' }) });
    useBots.setState({ bots: [summary], selected: summary.bot.id });

    const baseMsg = {
      conversationId: 'conv-bot-1', agent: 'claude' as const, model: 'haiku', effort: 'medium',
      items: null, error: null, usage: null, contextNote: null, attachments: null, createdAt: 1000, completedAt: null,
    };
    useBots.getState().handle([
      {
        type: 'started', botId: 'bot-1', taskId: 'task-1', conversationId: 'conv-bot-1', runId: 'run-1', renamedTitle: null,
        userMessage: { ...baseMsg, id: 'u1', seq: 1, role: 'user', status: 'done', content: 'Hola' },
        assistantMessage: { ...baseMsg, id: 'a1', seq: 2, role: 'assistant', status: 'running', content: '' },
      },
      { type: 'delta', runId: 'run-1', conversationId: 'conv-bot-1', itemId: 't1', kind: 'text', delta: 'Trabajando' },
      { type: 'approval', runId: 'run-1', conversationId: 'conv-bot-1', approvalId: 'ap1', approval: { agent: 'claude', kind: 'command', command: 'dir', options: ['accept', 'decline'] } },
    ]);

    expect(botsNeedingYou(useBots.getState())).toBe(1);
    expect(useBots.getState().live['bot-1']?.items[0]?.text).toBe('Trabajando');

    useBots.getState().handle([
      { type: 'approvalResolved', runId: 'run-1', approvalId: 'ap1', decision: 'accept' },
      { type: 'finished', runId: 'run-1', conversationId: 'conv-bot-1', status: 'done', message: { ...baseMsg, id: 'a1', seq: 2, role: 'assistant', status: 'done', content: 'Hecho' } },
    ]);

    expect(useBots.getState().live['bot-1']).toBeUndefined();
    expect(useStore.getState().projects.length).toBe(chatBefore.projects);
    expect(useStore.getState().conversations.length).toBe(chatBefore.conversations);
    expect(Object.keys(useStore.getState().runs).length).toBe(chatBefore.runs);
    expect(Object.keys(useStore.getState().messages).length).toBe(chatBefore.messages);
    expect(Object.keys(useStore.getState().interactions).length).toBe(chatBefore.interactions);
  });
});

describe('componentes de Bots', () => {
  it('WorkCard muestra «Continuar» al pausar por límite y «Ha aprendido» con Deshacer', () => {
    const bot = makeBot();
    const task = makeTask({ state: 'waiting', waitReason: 'limit' });
    const run: BotRun = { id: 'r1', taskId: task.id, messageId: 'a1', turn: 6, reason: 'continue', agent: 'claude', model: 'haiku', outcome: 'done', autoDenied: 1, startedAt: 1000, finishedAt: 2000 };
    const summary = makeSummary({ bot, task });
    const thread: BotThread = {
      summary,
      hasMore: false,
      messages: [{
        id: 'a1', conversationId: 'conv-bot-1', seq: 2, role: 'assistant', agent: 'claude', model: 'haiku', effort: 'medium',
        status: 'done', content: 'Avance', items: [], error: null, usage: null, contextNote: null, attachments: null, createdAt: 1000, completedAt: 2000,
      }],
      runs: [run],
      tasks: [task],
      live: null,
      interactions: [],
      memories: [{
        id: 'mem-1', conversationId: 'conv-bot-1', scope: 'conversation', category: 'note', content: 'Prefiere informes breves',
        priority: 0, author: 'agent', origin: 'message', sourceAgent: 'claude', sourceModel: 'haiku', sourceMessages: ['a1'],
        anchorSeq: 2, revision: 1, archived: false, createdAt: 2000, updatedAt: 2000,
      }],
    };
    const html = renderToStaticMarkup(<WorkCard task={task} runs={[run]} summary={summary} thread={thread} />);
    expect(html).toContain('Continuar');
    expect(html).toContain('Le das otros 6 turnos o 30 min');
    expect(html).toContain('Ha aprendido');
    expect(html).toContain('Prefiere informes breves');
    expect(html).toContain('Deshacer');
    expect(html).toContain('Duovra rechazó 1 acción');
  });

  it('PermissionField muestra las frases claras sin atributo title', () => {
    const html = renderToStaticMarkup(<PermissionField id="p" level="autonomous" agents={['claude', 'codex']} onChange={() => undefined} />);
    expect(html).toContain('Edita solo en sus carpetas y no ejecuta programas');
    expect(html).toContain('Con el respaldo de Codex');
    expect(html).not.toMatch(/\stitle=/);
  });
});
