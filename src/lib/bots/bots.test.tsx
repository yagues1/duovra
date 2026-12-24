import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// Captura el manejador de `bot-event` para inyectar los eventos tal como los emite el backend.
const transport = vi.hoisted(() => ({ handler: null as null | ((e: { payload: unknown }) => void), invoke: vi.fn(async (_command: string): Promise<unknown> => null) }));
vi.mock('../tauriTransport', () => ({
  invoke: transport.invoke,
  listen: vi.fn(async (_name: string, handler: (e: { payload: unknown }) => void) => {
    transport.handler = handler;
    return () => undefined;
  }),
}));

import { setLocale } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { ArtifactPreviewBody, parseDelimitedTable } from '../../components/bots/ArtifactViewer';
import { BotCreator } from '../../components/bots/BotCreator';
import { BotInspector } from '../../components/bots/BotInspector';
import { BotRoomAssistant } from '../../components/bots/BotRoomAssistant';
import {
  BotRoomInspector,
  commitDraftState,
  editDraftState,
  fallbackRoomFiles,
  initDraftState,
  reconcileDraftState,
} from '../../components/bots/BotRoomInspector';
import { BotRoomThread } from '../../components/bots/BotRoomThread';
import { RoomRow } from '../../components/bots/BotsView';
import { BotThread as BotThreadView, JUMP_BOTTOM_THRESHOLD, shouldShowJumpBottom, welcomeGreeting } from '../../components/bots/BotThread';
import { BotsSettingsForm, BotsSettingsSection } from '../../components/settings/BotsSettings';
import { defaultModelFromSettings, ModelField, useBotModels } from '../../components/bots/fields';
import { StatsView } from '../../components/stats/StatsView';
import { Buddy, type BuddyMood } from '../../components/bots/Buddy';
import { BuddyLookRows } from '../../components/bots/BuddyPicker';
import { segmentedTarget } from '../../components/ui/Controls';
import { DelegationCard } from '../../components/bots/DelegationCard';
import { CapabilitiesField, formatModelName, PermissionField } from '../../components/bots/fields';
import { filterMentionOptions, MentionAutocomplete } from '../../components/bots/MentionAutocomplete';
import { Approval, WorkCard } from '../../components/bots/WorkCard';
import { botsNeedingYou, subscribeBotEvents, useBots, type TeamAssistant } from '../../state/bots';
import { useStore } from '../../state/store';
import { api } from '../ipc';
import type { ApprovalInfo } from '../types';
import { BOT_AGENTS, DEFAULT_CAPABILITIES, botsApi, type Bot, type BotDelegation, type BotLive, type BotRoom, type BotRoomMessage, type BotRoomTeamRun, type BotRoomThread as BotRoomThreadData, type BotRoutine, type BotRoutineProposal, type BotRun, type BotSummary, type BotTask, type BotThread, type TeamMessage, type TeamPlan } from './api';
import { BUDDY_COLORS, BUDDY_DETAILS, BUDDY_SHAPES, BUDDY_TONES, DEFAULT_LEADER_AVATAR, buddyScarfPalette, buddyShape, defaultLeaderAvatar, leaderAvatar, randomAvatar, type Avatar } from './buddy';
import {
  botLine,
  botMoment,
  botMood,
  canContinue,
  changedFiles,
  extractMentionedBots,
  findMentionQuery,
  headerStatusLine,
  humanizeSteps,
  isBusy,
  isVisibleLeaderMessage,
  humanError,
  inspectorStatus,
  isolationLines,
  leaderDisplayName,
  leaderMood,
  liveLine,
  nextRunLabel,
  roomConfig,
  roomInspectorStatus,
  roomNeeds,
  roomTarget,
  roomTimeline,
  routineScheduleLabel,
  shouldNotifyBot,
  shouldNotifyRoom,
  taskLine,
  teamRunBar,
  teamSubtitle,
  threadEntries,
  withoutReply,
} from './present';

const LIMITS = { maxTurnsPerTask: 0, maxTurnsPerDay: 0, maxTaskMinutes: 0, quotaStopPercent: 85 };

function makeBot(patch: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-1',
    conversationId: 'conv-bot-1',
    name: 'Lía',
    role: 'Investigación',
    instructions: '',
    avatar: { v: 1, shape: 'arch', color: 'jade', detail: 'antenna' },
    permissionLevel: 'workspace',
    models: [{ agent: 'claude', model: 'haiku', effort: 'medium' }],
    folders: [],
    limits: LIMITS,
    fallbackMode: 'ask',
    capabilities: { ...DEFAULT_CAPABILITIES },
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
  return { bot, task: null, last: null, queued: 0, activeTurn: 0, turnsToday: 0, workDir: 'C:\\bots\\bot-1\\work', ...patch };
}

afterEach(() => {
  setLocale('es');
  useBots.setState({
    loaded: false,
    error: null,
    bots: [],
    rooms: [],
    maxConcurrent: 2,
    globalPaused: false,
    notificationsEnabled: true,
    selected: null,
    selectedRoom: null,
    thread: null,
    roomThread: null,
    live: {},
    sending: {},
    roomSending: {},
    lastAckAt: {},
    drafts: {},
    roomDrafts: {},
  });
});

describe('mascotas SVG de Duovra', () => {
  it('ofrece 8 formas claramente distintas, 10 colores vivos sin lima y 6 detalles (480 combinaciones)', () => {
    expect(BUDDY_SHAPES).toHaveLength(8);
    expect(Object.keys(BUDDY_COLORS)).toHaveLength(10);
    expect(BUDDY_DETAILS).toHaveLength(6);
    expect(BUDDY_SHAPES.length * Object.keys(BUDDY_COLORS).length * BUDDY_DETAILS.length).toBe(480);
    expect(Object.values(BUDDY_COLORS).map((c) => c.toLowerCase())).not.toContain('#c4f82a');
    expect(Object.values(BUDDY_COLORS).map((c) => c.toLowerCase())).not.toContain('#c4f25a');
    for (const tone of Object.values(BUDDY_TONES)) {
      expect(tone.light).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(tone.base).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(tone.shadow).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(tone.deep).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(tone.rim).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    const heads = new Set<string>();
    for (const shape of BUDDY_SHAPES) {
      const geo = buddyShape(shape);
      expect(geo.head).toMatch(/^M/);
      expect(geo.body).toMatch(/^M/);
      expect(geo.rim).toMatch(/^M/);
      heads.add(geo.head);
    }
    expect(heads.size).toBe(8);
  });

  it('randomAvatar nunca devuelve exactamente el mismo avatar actual', () => {
    const current: Avatar = { v: 1, shape: 'circle', color: 'bone', detail: 'none' };
    const next = randomAvatar(current, () => 0);
    expect(next).not.toEqual(current);
    expect(next.shape).toBe('circle');
    expect(next.color).not.toBe('bone');
  });

  it('Buddy renderiza grupos semánticos, encuadre circular en avatar y los 6 estados con data-still < 32 px', () => {
    const avatar: Avatar = { shape: 'clover', color: 'lagoon', detail: 'ears' };
    const full = renderToStaticMarkup(<Buddy avatar={avatar} variant="full" size={64} state="working" />);
    expect(full).toContain('viewBox="0 0 64 64"');
    expect(full).toContain('data-variant="full"');
    expect(full).toContain('data-shape="clover"');
    expect(full).toContain('data-mood="working"');
    expect(full).toContain('data-state="working"');
    expect(full).toContain('aria-hidden="true"');
    for (const part of ['shadow', 'feet', 'body', 'head', 'eyes', 'detail']) {
      expect(full).toContain(`data-part="${part}"`);
    }
    expect(full).toContain('data-foot="left"');
    expect(full).toContain('data-foot="right"');

    const smallAvatar = renderToStaticMarkup(<Buddy avatar={avatar} variant="avatar" size={28} mood="working" />);
    expect(smallAvatar).toContain('viewBox="5 -1.8 54 54"');
    expect(smallAvatar).toContain('data-variant="avatar"');
    expect(smallAvatar).toContain('data-still="true"');
    expect(smallAvatar).toContain('<clipPath');
    expect(smallAvatar).not.toContain('data-part="shadow"');

    const idleAck = renderToStaticMarkup(<Buddy avatar={avatar} variant="avatar" size={44} mood="idle" ack />);
    expect(idleAck).toContain('data-ack="true"');
    expect(idleAck).toContain('buddy-eyes-ack');

    const idleNormal = renderToStaticMarkup(<Buddy avatar={avatar} variant="full" size={48} mood="idle" />);
    expect(idleNormal).toContain('buddy-eyes-idle');

    const moods: BuddyMood[] = ['idle', 'working', 'waiting', 'paused', 'error', 'walking'];
    for (const m of moods) {
      const html = renderToStaticMarkup(<Buddy avatar={avatar} size={44} mood={m} />);
      expect(html).toContain(`data-mood="${m}"`);
      expect(html).not.toContain('data-still');
    }

    const paused = renderToStaticMarkup(<Buddy avatar={avatar} size={40} mood="paused" />);
    expect(paused).toContain('buddy-eyes-closed');

    const err = renderToStaticMarkup(<Buddy avatar={avatar} size={40} state="error" />);
    expect(err).toContain('buddy-eyes-error');
  });

  it('dos <Buddy> distintos renderizados a la vez no colisionan en IDs de <defs>', () => {
    const html = renderToStaticMarkup(
      <div>
        <Buddy avatar={{ shape: 'circle', color: 'olive', detail: 'antenna' }} variant="full" size={64} />
        <Buddy avatar={{ shape: 'wave', color: 'coral', detail: 'cheeks' }} variant="avatar" size={44} />
        <Buddy avatar={{ shape: 'egg', color: 'indigo', detail: 'freckles' }} variant="avatar" size={36} />
      </div>,
    );
    const ids = [...html.matchAll(/<(?:radialGradient|linearGradient|filter|clipPath)\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
    // Comunes: body + edge + face + shade (4). Full con antena: + metal + extra + shadow (7); avatar con bufanda: + scarf + clip (6); avatar con halo: + extra + clip (6).
    expect(ids).toHaveLength(19);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('la lana de la bufanda contrasta con el bot: azul noche sobre los cálidos y claros, ámbar sobre los fríos', () => {
    const coralScarf = buddyScarfPalette('coral');
    const slateScarf = buddyScarfPalette('slate');
    expect(buddyScarfPalette('bone')).toEqual(coralScarf);
    expect(buddyScarfPalette('lagoon')).toEqual(slateScarf);
    expect(slateScarf.top).not.toBe(coralScarf.top);

    const html = renderToStaticMarkup(
      <div>
        <Buddy avatar={{ shape: 'circle', color: 'coral', detail: 'cheeks' }} variant="full" size={64} />
        <Buddy avatar={{ shape: 'triangle', color: 'slate', detail: 'cheeks' }} variant="avatar" size={44} />
      </div>,
    );
    const scarfIds = [...html.matchAll(/<linearGradient\b[^>]*\bid="([^"]*-scarf)"/g)].map((m) => m[1]);
    expect(scarfIds).toHaveLength(2);
    expect(new Set(scarfIds).size).toBe(2);
    expect(html).toContain(coralScarf.top);
    expect(html).toContain(slateScarf.top);
  });
});

describe('onboarding conversacional', () => {
  it('genera saludo cálido de onboarding cuando el bot aún no tiene SOUL', () => {
    const fresh = welcomeGreeting('Lía', false);
    expect(fresh).toContain('Lía');
    expect(fresh).toContain('en qué quieres que te ayude');
    expect(fresh).not.toContain('entregas/');
    expect(fresh).not.toContain('recibidos/');

    const ready = welcomeGreeting('Lía', true);
    expect(ready).toContain('Lía');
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

  it('isolationLines describe el alcance real de Claude «Autónomo», «Su espacio», Codex y respaldos', () => {
    const claudeAuto = isolationLines(['claude'], 'autonomous');
    expect(claudeAuto).toHaveLength(1);
    expect(claudeAuto[0]).toContain('autonomía real');
    expect(claudeAuto[0]).toContain('ejecuta comandos sin preguntar');
    expect(claudeAuto[0]).not.toContain('no ejecuta programas');

    const codexWorkspace = isolationLines(['codex'], 'workspace');
    expect(codexWorkspace[0]).toContain('acceso web y comandos seguros');
    expect(codexWorkspace[0]).toContain('sandbox contiene la escritura');

    const codexAuto = isolationLines(['codex'], 'autonomous');
    expect(codexAuto[0]).toContain('sin sandbox restrictivo');

    const mixed = isolationLines(['claude', 'codex'], 'autonomous');
    expect(mixed).toHaveLength(2);
    expect(mixed[1]).toContain('Con el respaldo de Codex');
  });

  it('botMoment, botMood, teamSubtitle, taskLine y canContinue reflejan estado natural sin contadores de turno', () => {
    const bot = makeBot();
    const limitTask = makeTask({ state: 'waiting', waitReason: 'limit' });
    expect(botMoment(makeSummary({ bot, task: limitTask }))).toBe('waiting');
    expect(botMood(makeSummary({ bot, task: limitTask }))).toBe('waiting');
    expect(taskLine(limitTask, bot)).toBe('Ha llegado al límite de la tarea');
    expect(canContinue(limitTask)).toBe(true);

    // Sin cuota (con o sin hora de reanudación) y límite diario nunca entran en `needs` ni levantan la mano.
    const quotaNoTime = makeTask({ state: 'waiting', waitReason: 'quota', resumeAt: null });
    const quotaTimed = makeTask({ state: 'waiting', waitReason: 'quota', resumeAt: Date.now() + 3600_000 });
    const dayTask = makeTask({ state: 'waiting', waitReason: 'day' });
    for (const t of [quotaNoTime, quotaTimed, dayTask]) {
      expect(botMoment(makeSummary({ bot, task: t }))).toBe('waiting');
      expect(botMood(makeSummary({ bot, task: t }))).toBe('paused');
    }
    expect(inspectorStatus(makeSummary({ bot, task: quotaNoTime }))).toEqual({ tone: 'waiting', label: 'Sin cuota' });
    const asking: ApprovalInfo = { agent: 'claude', kind: 'command', command: 'npm test', reason: null, options: ['accept', 'decline'] };
    expect(inspectorStatus(makeSummary({ bot, task: quotaNoTime }), { runId: 'r', messageId: 'm', items: [], approvals: { a: asking } })).toEqual({ tone: 'waiting', label: 'Esperando' });
    expect(botsNeedingYou({ bots: [makeSummary({ bot, task: quotaNoTime }), makeSummary({ bot, task: quotaTimed }), makeSummary({ bot, task: dayTask })], live: {} })).toBe(0);

    // Permiso, pregunta y oferta explícita de respaldo sí entran en `needs`.
    for (const waitReason of ['permission', 'question', 'fallback'] as const) {
      expect(botMoment(makeSummary({ bot, task: makeTask({ state: 'waiting', waitReason }) }))).toBe('needs');
    }

    const errTask = makeTask({ state: 'review', error: 'Fallo de red' });
    expect(botMood(makeSummary({ bot, task: errTask }))).toBe('error');

    const retryTask = makeTask({ state: 'waiting', waitReason: 'retry' });
    expect(botMoment(makeSummary({ bot, task: retryTask }))).toBe('waiting');
    expect(canContinue(retryTask)).toBe(false);

    const liveWorking: BotLive = {
      runId: 'run-w',
      messageId: 'm-w',
      items: [{ id: 'i1', kind: 'tool', tool: 'Read', status: 'running', input: { file_path: 'docs/plan.md' } }],
      approvals: {},
    };
    const workingSummary = makeSummary({ bot, task: makeTask({ state: 'running' }), activeTurn: 2 });
    expect(teamSubtitle(workingSummary, liveWorking)).toBe('Leyendo plan.md');
    expect(teamSubtitle(workingSummary, liveWorking)).not.toContain('Turno');

    const liveWithApproval: BotLive = {
      runId: 'run-1',
      messageId: 'm-1',
      items: [],
      approvals: { ap1: { agent: 'claude', kind: 'command', command: 'npm test', options: ['accept', 'decline'] } },
    };
    const runningSummary = makeSummary({ bot, task: makeTask({ state: 'running' }) });
    expect(botMoment(runningSummary, liveWithApproval)).toBe('needs');
    expect(botLine(runningSummary, liveWithApproval)).toBe('Pide permiso');
    expect(teamSubtitle(runningSummary, liveWithApproval)).toBe('Pide permiso');
    expect(canContinue(makeTask({ state: 'waiting', waitReason: 'limit' }), liveWithApproval)).toBe(false);

    // Detener, la cola y los avisos: solo cuenta tener un turno en marcha, no lo que espera.
    expect(isBusy(runningSummary)).toBe(true);
    expect(isBusy(makeSummary({ bot, task: makeTask({ state: 'waiting', waitReason: 'permission' }) }))).toBe(true);
    expect(isBusy(makeSummary({ bot, task: limitTask }))).toBe(false);
    expect(isBusy(makeSummary({ bot, task: errTask, queued: 2 }))).toBe(false);
    expect(teamSubtitle(makeSummary({ bot, queued: 2 }))).toBe('2 tareas en cola');
    expect(taskLine(makeTask({ state: 'cancelled' }), bot)).toBe('Detenida');

    // Una pregunta cierra el turno: el bot queda libre, sin ámbar.
    const asked = makeSummary({ bot, last: makeTask({ state: 'done', waitReason: 'question', finishedAt: 2 }) });
    expect(botMoment(asked)).toBe('free');
    expect(inspectorStatus(asked)).toEqual({ tone: 'online', label: 'Online' });
    expect(liveLine([])).toBe('Pensando…');
    expect(liveLine([{ id: 'c1', kind: 'command', status: 'running', command: 'cd "C:/Users/Demo/AppData/Roaming/Duovra/bots/1/work" && dir' }])).toBe('Trabajando…');
    expect(headerStatusLine(workingSummary, {
      runId: 'run-cmd',
      messageId: 'm-cmd',
      items: [{ id: 'c1', kind: 'command', status: 'running', command: 'cd "%APPDATA%/Duovra/bots/1/work" && ls' }],
      approvals: {},
    })).toBe('Trabajando…');
    expect(inspectorStatus(makeSummary({ bot }))).toEqual({ tone: 'online', label: 'Online' });
    expect(formatModelName('default', 'Default (recommended)')).toBe('Predeterminado (recomendado)');
  });

  it('changedFiles extrae rutas relativas limpias y deduplicadas', () => {
    const files = changedFiles([
      { id: '1', kind: 'file_change', status: 'completed', changes: [{ path: 'C:\\bots\\bot-1\\work\\entregas\\resumen.md', kind: 'create' }] },
      { id: '2', kind: 'file_change', status: 'completed', changes: [{ path: 'entregas/resumen.md', kind: 'update' }, { path: 'entregas/datos.json', kind: 'create' }] },
    ], 'C:\\bots\\bot-1\\work');
    expect(files).toEqual(['entregas/resumen.md', 'entregas/datos.json']);
  });

  it('threadEntries oculta avisos internos de continuación y coloca la actividad al final de cada tarea', () => {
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

    // De una sala solo aparece aquí lo que está parado y necesita «Reintentar» o «Cerrar tarea».
    const room = (state: BotTask['state'], patch: Partial<BotTask> = {}) => threadEntries({ ...thread, messages: [], runs: [], tasks: [makeTask({ source: 'room:r1', state, ...patch })] }).length;
    expect([room('review', { error: 'Falló' }), room('waiting', { waitReason: 'fallback' })]).toEqual([1, 1]);
    expect([room('running'), room('waiting', { waitReason: 'permission' }), room('done')]).toEqual([0, 0, 0]);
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
  it('WorkCard muestra pill plegable de pasos, «Continuar» al pausar por límite y «Ha aprendido» sin barra de progreso', () => {
    const bot = makeBot();
    const task = makeTask({ state: 'waiting', waitReason: 'limit' });
    const run: BotRun = { id: 'r1', taskId: task.id, messageId: 'a1', turn: 6, reason: 'continue', agent: 'claude', model: 'haiku', outcome: 'done', autoDenied: 1, startedAt: 1000, finishedAt: 2000 };
    const summary = makeSummary({ bot, task });
    const thread: BotThread = {
      summary,
      hasMore: false,
      messages: [{
        id: 'a1', conversationId: 'conv-bot-1', seq: 2, role: 'assistant', agent: 'claude', model: 'haiku', effort: 'medium',
        status: 'done', content: 'Avance',
        items: [{ id: 'f1', kind: 'file_change', status: 'completed', changes: [{ path: 'entregas/resumen.md', kind: 'create' }] }],
        error: null, usage: null, contextNote: null, attachments: null, createdAt: 1000, completedAt: 2000,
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
    expect(html).not.toContain('turno 6 de 6');
    expect(html).not.toContain('work-progress');
    expect(html).toContain('1 paso');
    expect(html).toContain('entregas/resumen.md');
    expect(html).toContain('Continuar');
    expect(html).toContain('Ha aprendido');
    expect(html).toContain('Prefiere informes breves');
    expect(html).toContain('Deshacer');
    expect(html).toContain('Duovra rechazó 1 acción');
  });

  it('WorkCard muestra indicador discreto inline mientras trabaja', () => {
    const bot = makeBot();
    const task = makeTask({ state: 'running' });
    const run: BotRun = { id: 'r1', taskId: task.id, messageId: 'a1', turn: 1, reason: 'start', agent: 'claude', model: 'haiku', outcome: null, autoDenied: 0, startedAt: 1000, finishedAt: null };
    const summary = makeSummary({ bot, task });
    const live: BotLive = { runId: 'run-1', messageId: 'a1', items: [], approvals: {} };
    const thread: BotThread = { summary, hasMore: false, messages: [], runs: [run], tasks: [task], live, interactions: [], memories: [] };
    const html = renderToStaticMarkup(<WorkCard task={task} runs={[run]} summary={summary} thread={thread} live={live} />);
    expect(html).toContain('work-inline');
    expect(html).toContain('Pensando…');
    expect(html).not.toContain('work-progress');
  });

  it('BotInspector muestra avatar circular, pestañas, SOUL/MEMORIA en 2 columnas sin duplicar el nombre', () => {
    const bot = makeBot({
      role: '',
      instructions: '',
      models: [
        { agent: 'claude', model: 'haiku', effort: 'medium' },
        { agent: 'codex', model: 'gpt-6-luna', effort: 'high' },
      ],
    });
    const summary = makeSummary({ bot, turnsToday: 7 });

    const html = renderToStaticMarkup(<BotInspector summary={summary} onEdit={() => undefined} onClose={() => undefined} />);
    expect(html).toContain('data-variant="avatar"');
    expect(html).toContain('Online');
    expect([...html.matchAll(/class="bi-seg-label">([^<]+)</g)].map((m) => m[1])).toEqual(['Perfil', 'Rutinas', 'Actividad']);
    expect(html).toContain('bi-tile-grid');
    expect(html).toContain('SOUL');
    expect(html).toContain('Se define en vuestra primera charla');
    expect(html).toContain('Memoria');
    expect(html).toContain('Archivos');
    // El nombre del bot no se duplica dentro de la pestaña Perfil.
    expect(html.match(/>Lía</g)).toHaveLength(1);
    // Permisos, capacidades y respaldo van plegados y sin contadores de turnos.
    const folded = html.slice(html.indexOf('<details class="bot-advanced"'));
    expect(folded).not.toMatch(/^<details[^>]*\sopen/);
    expect(folded).toContain('Cuota y respaldo');
    expect(folded).toContain('Permisos, carpetas y respaldos');
    expect(html).not.toMatch(/Consumo de hoy|turnos|min\/tarea|Tope/);
  });

  it('PermissionField muestra las frases honestas de autonomía sin atributo title', () => {
    const html = renderToStaticMarkup(<PermissionField id="p" level="autonomous" agents={['claude', 'codex']} onChange={() => undefined} />);
    expect(html).toContain('Trabaja con autonomía real');
    expect(html).toContain('Con el respaldo de Codex');
    expect(html).not.toContain('no ejecuta programas');
    expect(html).not.toMatch(/\stitle=/);
  });

  it('cierre de turno limpia Pensando… al instante, evita duplicados y registra confirmación en el store', () => {
    const bot = makeBot();
    const task = makeTask({ state: 'running' });
    const summary = makeSummary({ bot, task });
    const baseMsg = {
      conversationId: 'conv-bot-1', agent: 'claude' as const, model: 'haiku', effort: 'medium',
      items: null, error: null, usage: null, contextNote: null, attachments: null, createdAt: 1000, completedAt: null,
    };
    const run: BotRun = { id: 'r1', taskId: task.id, messageId: 'a1', turn: 1, reason: 'start', agent: 'claude', model: 'haiku', outcome: null, autoDenied: 0, startedAt: 1000, finishedAt: null };
    useBots.setState({
      bots: [summary],
      selected: bot.id,
      sending: { [bot.id]: { text: 'Hola', files: [], at: 900 } },
      thread: { summary, hasMore: false, messages: [], runs: [run], tasks: [task], live: null, interactions: [], memories: [] },
    });

    useBots.getState().handle([{
      type: 'started', botId: bot.id, taskId: task.id, conversationId: 'conv-bot-1', runId: 'run-1', renamedTitle: null,
      userMessage: { ...baseMsg, id: 'u1', seq: 1, role: 'user', status: 'done', content: 'Hola' },
      assistantMessage: { ...baseMsg, id: 'a1', seq: 2, role: 'assistant', status: 'running', content: '' },
    }]);
    expect(useBots.getState().sending[bot.id]).toBeUndefined();
    expect(useBots.getState().thread?.messages).toHaveLength(2);

    useBots.getState().handle([{
      type: 'finished', runId: 'run-1', conversationId: 'conv-bot-1', status: 'done',
      message: { ...baseMsg, id: 'a1', seq: 2, role: 'assistant', status: 'done', content: 'Listo.\n```duovra-bot\n{"status":"done"}\n```' },
    }]);
    const after = useBots.getState();
    expect(after.live[bot.id]).toBeUndefined();
    expect(after.thread?.messages).toHaveLength(2);
    expect(after.thread?.tasks[0]?.state).toBe('done');
    expect(after.lastAckAt[bot.id]).toBeTypeOf('number');

    const html = renderToStaticMarkup(
      <WorkCard task={after.thread!.tasks[0]} runs={after.thread!.runs} summary={after.bots[0]} thread={after.thread!} />,
    );
    expect(html).not.toContain('Pensando…');
  });

  it('WorkCard muestra artefactos, chip de SOUL con enlace, propuesta de rutina en 1 clic y error humano con Reintentar', () => {
    const bot = makeBot();
    const task = makeTask({
      state: 'review',
      error: 'Error: ECONNREFUSED 127.0.0.1:443\n    at TCPConnectWrap.afterConnect (net.js:1141:16)',
    });
    const run: BotRun = { id: 'r1', taskId: task.id, messageId: 'a1', turn: 1, reason: 'start', agent: 'claude', model: 'haiku', outcome: 'done', autoDenied: 0, startedAt: 1000, finishedAt: 2000 };
    const proposal: BotRoutineProposal = {
      id: 'prop-1', botId: bot.id, messageId: 'a1', name: 'Revisión matinal', prompt: 'Resume el buzón',
      kind: 'daily', scheduleTime: '09:00', intervalMinutes: null, watchTarget: null, status: 'pending', routineId: null, createdAt: 2000,
    };
    const summary = makeSummary({ bot, task });
    const thread: BotThread = {
      summary, hasMore: false,
      messages: [{
        id: 'a1', conversationId: 'conv-bot-1', seq: 2, role: 'assistant', agent: 'claude', model: 'haiku', effort: 'medium',
        status: 'done', content: 'Hecho', items: null, error: null, usage: null, contextNote: null, attachments: null, createdAt: 1000, completedAt: 2000,
      }],
      runs: [run], tasks: [task], live: null, interactions: [], memories: [],
      artifacts: [{ id: 'art-1', botId: bot.id, taskId: task.id, messageId: 'a1', path: 'entregas/informe.md', size: 2048, modifiedAt: 2000, createdAt: 2000 }],
      proposals: [proposal],
      soulUpdates: [{ messageId: 'a1', botId: bot.id, prevRole: '', prevInstructions: '', nextRole: 'Analista', nextInstructions: 'Directo', createdAt: 2000 }],
    };

    const html = renderToStaticMarkup(
      <WorkCard task={task} runs={[run]} summary={summary} thread={thread} onOpenSoul={() => undefined} onOpenArtifact={() => undefined} />,
    );
    expect(html).toContain('informe.md');
    expect(html).toContain('Actualizó su SOUL');
    expect(html).toContain('Ver SOUL');
    expect(html).toContain('Revisión matinal');
    expect(html).toContain('Activar rutina');
    expect(html).toContain('Reintentar');
    expect(html).not.toContain('TCPConnectWrap');
    expect(humanError(task)).toContain('conexión');
  });

  it('ArtifactPreviewBody renderiza Markdown, tabla CSV, JSON formateado y HTML en iframe sandbox seguro', () => {
    expect(parseDelimitedTable('Nombre,Licencia\n"uPlot",MIT\nChart.js,MIT')).toEqual([
      ['Nombre', 'Licencia'],
      ['uPlot', 'MIT'],
      ['Chart.js', 'MIT'],
    ]);

    const csvHtml = renderToStaticMarkup(
      <ArtifactPreviewBody
        artifact={{ path: 'entregas/datos.csv', name: 'datos.csv', ext: 'csv', kind: 'csv', size: 42, modifiedAt: 1, content: 'A,B\n1,2', truncated: false }}
        mode="preview"
        workDir="C:\\bots\\b\\work"
      />,
    );
    expect(csvHtml).toContain('<table');
    expect(csvHtml).toContain('<th>A</th>');

    const safeHtml = renderToStaticMarkup(
      <ArtifactPreviewBody
        artifact={{ path: 'entregas/demo.html', name: 'demo.html', ext: 'html', kind: 'html', size: 42, modifiedAt: 1, content: '<h1>Hola</h1><script>alert(1)</script>', truncated: false }}
        mode="preview"
        workDir="C:\\bots\\b\\work"
      />,
    );
    expect(safeHtml).toContain('sandbox=""');
    expect(safeHtml).toContain('Vista segura sin scripts');

    const jsonCode = renderToStaticMarkup(
      <ArtifactPreviewBody
        artifact={{ path: 'entregas/out.json', name: 'out.json', ext: 'json', kind: 'json', size: 12, modifiedAt: 1, content: '{"ok":true}', truncated: false }}
        mode="code"
        workDir="C:\\bots\\b\\work"
      />,
    );
    expect(jsonCode).toContain('&quot;ok&quot;: true');
  });

  it('BotInspector muestra rutinas en su pestaña, delegación activa por defecto y sin bloqueos artificiales en Claude Autónomo', () => {
    expect(DEFAULT_CAPABILITIES).toEqual({
      files: true,
      git: true,
      commands: true,
      autoMemory: true,
      canDelegate: true,
      delegationMode: 'confirm',
    });

    const bot = makeBot({ permissionLevel: 'autonomous' });
    const summary = makeSummary({ bot });
    const routine: BotRoutine = {
      id: 'rt-1', botId: bot.id, name: 'Resumen diario', prompt: 'Resume', kind: 'weekdays',
      scheduleTime: '09:00', intervalMinutes: null, watchTarget: null, watchFingerprint: null,
      enabled: true, nextRunAt: Date.now() + 30 * 60_000, lastRunAt: null, lastStatus: null, lastError: null,
      createdAt: 1000, updatedAt: 1000,
    };
    useBots.setState({
      thread: { summary, hasMore: false, messages: [], runs: [], tasks: [], live: null, interactions: [], memories: [], routines: [routine] },
    });

    const actHtml = renderToStaticMarkup(<BotInspector summary={summary} routines={[routine]} initialTab="routines" onEdit={() => undefined} onClose={() => undefined} />);
    expect(actHtml).toContain('Rutinas');
    expect(actHtml).toContain('Resumen diario');
    expect(actHtml).toContain('Lunes a viernes · 09:00');
    expect(actHtml).toContain('Ejecutar ahora');

    const secHtml = renderToStaticMarkup(<BotInspector summary={summary} onEdit={() => undefined} onClose={() => undefined} />);
    expect(secHtml).toContain('Confirmar');
    expect(secHtml).toContain('Automática');
    expect(secHtml).not.toContain('Restringido en Claude Autónomo');

    const capsHtml = renderToStaticMarkup(
      <CapabilitiesField value={DEFAULT_CAPABILITIES} level="autonomous" agents={['claude']} onChange={() => undefined} />,
    );
    expect(capsHtml).toContain('Archivos de sus carpetas');
    expect(capsHtml).toContain('Estado y diffs de Git');
    expect(capsHtml).toContain('Ejecutar comandos');
    expect(capsHtml).toContain('Memoria y SOUL automáticos');
    expect(capsHtml).toContain('Sin preguntar, salvo acciones catastróficas.');
    expect(capsHtml).not.toContain('Restringido por el nivel «Autónomo»');

    expect(routineScheduleLabel({ kind: 'interval', intervalMinutes: 120 })).toBe('Cada 2 h');
    expect(nextRunLabel({ ...routine, enabled: false })).toBe('En pausa');
    expect(shouldNotifyBot({ notificationsEnabled: true, view: 'bots', selectedBotId: 'bot-1', botId: 'bot-1', documentHidden: false, windowFocused: true })).toBe(false);
    expect(shouldNotifyBot({ notificationsEnabled: true, view: 'chat', selectedBotId: 'bot-1', botId: 'bot-1', documentHidden: false, windowFocused: true })).toBe(true);
    expect(shouldNotifyBot({ notificationsEnabled: true, view: 'bots', selectedBotId: 'bot-1', botId: 'bot-1', documentHidden: true, windowFocused: false })).toBe(true);
    expect(shouldNotifyBot({ notificationsEnabled: false, view: 'chat', selectedBotId: null, botId: 'bot-1', documentHidden: true, windowFocused: false })).toBe(false);
  });

  it('Bloque 3: autocompletado @, tarjeta de delegación, vista de sala y 5.ª capacidad canDelegate', () => {
    const lia = makeBot({ id: 'bot-1', name: 'Lía', role: 'Investigación', capabilities: { ...DEFAULT_CAPABILITIES, canDelegate: true, delegationMode: 'confirm' } });
    const nilo = makeBot({ id: 'bot-2', name: 'Nilo', role: 'Documentación', avatar: { v: 1, shape: 'pebble', color: 'coral', detail: 'none' } });
    const bots = [lia, nilo];

    // 1) Autocompletado @ (en salas incluye @todos, en 1-a-1 solo bots).
    expect(findMentionQuery('Hola @ni', 8)).toEqual({ start: 5, end: 8, query: 'ni' });
    expect(findMentionQuery('correo@dominio.com', 18)).toBeNull();
    const roomOpts = filterMentionOptions(bots, '', true);
    expect(roomOpts.map((o) => o.id)).toEqual(['todos', 'bot-1', 'bot-2']);
    const mentionHtml = renderToStaticMarkup(
      <MentionAutocomplete options={roomOpts} activeIndex={0} onHover={() => undefined} onSelect={() => undefined} />,
    );
    expect(mentionHtml).toContain('@todos');
    expect(mentionHtml).toContain('Lía');
    expect(mentionHtml).toContain('Nilo');
    expect(mentionHtml).toContain('<clipPath');

    expect(extractMentionedBots('@Nilo y luego @Lia', bots).bots.map((b) => b.id)).toEqual(['bot-2', 'bot-1']);
    expect(extractMentionedBots('@todos revisad', bots).all).toBe(true);

    // 2) Tarjeta de delegación: confirmación en 1 clic y completada con artefacto + salto rápido.
    const pendingDel: BotDelegation = {
      id: 'del-1', fromBotId: lia.id, toBotId: nilo.id, parentTaskId: 't1', childTaskId: null, roomId: null,
      depth: 1, brief: 'Redacta la guía final', attachments: ['entregas/datos.md'], copiedFiles: [],
      returnToMe: true, sourceMessageId: null, originChain: [lia.id, nilo.id], status: 'pending_confirm',
      resultSummary: null, resultArtifacts: [], createdAt: 1000, finishedAt: null,
    };
    const pendingHtml = renderToStaticMarkup(<DelegationCard delegation={pendingDel} bots={bots} />);
    expect(pendingHtml).toContain('Lía propone pasárselo a Nilo');
    expect(pendingHtml).toContain('Redacta la guía final');
    expect(pendingHtml).toContain('entregas/datos.md');
    expect(pendingHtml).toContain('Confirmar');
    expect(pendingHtml).toContain('Cancelar');

    const doneDel: BotDelegation = {
      ...pendingDel,
      id: 'del-2',
      status: 'done',
      resultSummary: 'Guía lista en entregas/guia.md',
      resultArtifacts: [{ path: 'entregas/guia.md', size: 1200, modifiedAt: 2000 }],
      finishedAt: 2000,
    };
    const doneHtml = renderToStaticMarkup(
      <DelegationCard delegation={doneDel} bots={bots} onJumpToBot={() => undefined} onOpenArtifact={() => undefined} />,
    );
    expect(doneHtml).toContain('Completado');
    expect(doneHtml).toContain('guia.md');
    expect(doneHtml).toContain('Ir a la conversación de Nilo');
    expect(doneHtml).not.toContain('Ver en Nilo');
    expect(doneHtml).not.toContain('→');

    // 3) Vista de sala + ficha de sala + selector explícito «Para: @Bot».
    const room: BotRoom = {
      id: 'room-1', name: 'Equipo de producto', memberIds: [lia.id, nilo.id],
      createdAt: 1000, updatedAt: 2000,
      lastMessage: { senderKind: 'bot', botId: nilo.id, content: 'Resumen listo', createdAt: 2000 },
    };
    const roomThread: BotRoomThreadData = {
      room,
      messages: [
        { id: 'rm1', roomId: room.id, senderKind: 'user', botId: null, taskId: null, content: '@Nilo resume esto', mentions: [nilo.id], artifacts: [], createdAt: 1500 },
        { id: 'rm2', roomId: room.id, senderKind: 'bot', botId: nilo.id, taskId: 't-nilo', content: 'Resumen listo', mentions: [], artifacts: [{ botId: nilo.id, path: 'entregas/resumen.md', size: 512, modifiedAt: 2000 }], createdAt: 2000 },
      ],
      delegations: [{ ...doneDel, roomId: room.id, parentTaskId: 't-nilo' }],
      live: {},
    };
    const roomHtml = renderToStaticMarkup(
      <BotRoomThread
        room={room}
        roomThread={roomThread}
        allBots={bots}
        liveMap={{}}
        inspector={false}
        onInspector={() => undefined}
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onBack={() => undefined}
      />,
    );
    expect(roomHtml).toContain('Equipo de producto');
    expect(roomHtml).toContain('Para: @Nilo');
    expect(roomHtml).toContain('resumen.md');
    expect(roomHtml).toContain('room-avatar-stack');

    const roomInspectorTeamHtml = renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={roomThread}
        allBots={bots}
        initialTab="team"
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(roomInspectorTeamHtml).toContain('Miembros (2/5)');
    const roomInspectorSettingsHtml = renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={roomThread}
        allBots={bots}
        initialTab="settings"
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(roomInspectorSettingsHtml).toContain('Eliminar sala');

    // 4) 5.ª capacidad canDelegate + modo de delegación + notificaciones de sala.
    const capsHtml = renderToStaticMarkup(
      <CapabilitiesField value={{ ...DEFAULT_CAPABILITIES, canDelegate: true, delegationMode: 'confirm' }} level="workspace" agents={['claude']} onChange={() => undefined} />,
    );
    expect(capsHtml).toContain('Delegar tareas a otros bots');
    expect(capsHtml).toContain('Al delegar');
    expect(capsHtml).toContain('Confirmar');
    expect(capsHtml).toContain('Automática');

    expect(shouldNotifyRoom({ notificationsEnabled: true, view: 'bots', selectedRoomId: 'room-1', roomId: 'room-1', documentHidden: false, windowFocused: true })).toBe(false);
    expect(shouldNotifyRoom({ notificationsEnabled: true, view: 'bots', selectedRoomId: null, roomId: 'room-1', documentHidden: false, windowFocused: true })).toBe(true);
    expect(shouldNotifyRoom({ notificationsEnabled: true, view: 'bots', selectedRoomId: 'room-1', roomId: 'room-1', documentHidden: true, windowFocused: false })).toBe(true);
  });
});

describe('permisos y preguntas dentro de una sala', () => {
  const lia = makeBot({ id: 'lia', conversationId: 'conv-lia', name: 'Lía' });
  const nilo = makeBot({ id: 'nilo', conversationId: 'conv-nilo', name: 'Nilo' });
  const room: BotRoom = { id: 'room-1', name: 'Equipo', memberIds: ['lia', 'nilo'], createdAt: 1, updatedAt: 1, lastMessage: { senderKind: 'user', botId: null, content: 'Revisad esto', createdAt: 1 } };
  const other: BotRoom = { ...room, id: 'room-2', name: 'Otra sala' };
  const info: ApprovalInfo = { agent: 'claude', kind: 'command', command: 'npm audit', reason: null, options: ['accept', 'decline'] };
  const roomTask = makeTask({ id: 't-nilo', botId: 'nilo', state: 'waiting', waitReason: 'permission', source: 'room:room-1' });
  const waiting = makeSummary({ bot: nilo, task: roomTask });
  const notify = () => vi.mocked(botsApi.notifyNative);
  const emit = (payload: unknown) => transport.handler?.({ payload });
  const start = (roomId: string | null = room.id) => emit({
    type: 'started', botId: 'nilo', taskId: 't-nilo', roomId, conversationId: 'conv-oculta', runId: 'run-1', renamedTitle: null,
    userMessage: { id: 'u1', seq: 1, items: [] }, assistantMessage: { id: 'a1', seq: 2, items: [] },
  });
  const ask = () => emit({ type: 'approval', conversationId: 'conv-oculta', runId: 'run-1', approvalId: 'ap-1', approval: info });
  const roomHtml = (patch: Partial<BotRoomThreadData> = {}, target = room) => renderToStaticMarkup(
    <BotRoomThread
      room={target}
      roomThread={{ room: target, messages: [], delegations: [], live: {}, ...patch }}
      allBots={[lia, nilo]}
      liveMap={useBots.getState().live}
      inspector={false}
      onInspector={() => undefined}
      onJumpToBot={() => undefined}
      onOpenArtifact={() => undefined}
      onBack={() => undefined}
    />,
  );
  let unsubscribe: (() => void) | null = null;

  beforeEach(async () => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const bots = [makeSummary({ bot: lia }), waiting];
    transport.invoke.mockImplementation(async (command) => (command === 'bots_list' ? { bots, rooms: [room, other], maxConcurrent: 2 } : null));
    vi.spyOn(botsApi, 'notifyNative').mockResolvedValue(undefined as never);
    useStore.setState({ view: 'bots' });
    unsubscribe = await subscribeBotEvents();
    await vi.waitFor(() => expect(useBots.getState().rooms).toHaveLength(2));
  });

  afterEach(() => {
    unsubscribe?.();
    transport.invoke.mockReset().mockResolvedValue(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('el permiso aparece en su sala, firmado por el bot, y no en otra sala ni en el hilo 1-a-1', () => {
    start();
    expect(roomHtml()).toContain('Pensando…');
    ask();

    const html = roomHtml();
    expect(html).toContain('Solicitud de permiso de Nilo');
    expect(html).toContain('Nilo quiere ejecutar un comando');
    expect(html).toContain('npm audit');
    expect(html).toContain('Aprobar');
    expect(html).toContain('Rechazar');
    expect(html).toMatch(/room-sender-name">Nilo</);
    expect(html).toContain('data-moment="needs"');
    expect(html).toContain('Nilo pide permiso');
    expect(html).not.toContain('Pensando…');
    expect(roomHtml({}, other)).not.toContain('npm audit');

    // Su hilo 1-a-1, con un encargo propio abierto. En el render de servidor, Zustand lee el estado inicial.
    const thread: BotThread = { summary: waiting, messages: [], hasMore: false, runs: [], tasks: [makeTask({ id: 't-propio', botId: 'nilo' })], live: null, interactions: [], memories: [] };
    const initial = useBots.getInitialState();
    initial.thread = thread;
    const nothing = () => undefined;
    const direct = renderToStaticMarkup(
      <BotThreadView summary={waiting} live={useBots.getState().live.nilo} inspector={false} onInspector={nothing} onOpenSoul={nothing} onOpenArtifact={nothing} onBack={nothing} onEdit={nothing} onDelete={nothing} />,
    );
    initial.thread = null;
    expect(direct).toContain('Pensando…');
    expect(direct).not.toContain('npm audit');
    expect(direct).not.toContain('Solicitud de permiso');
    expect(direct).toContain('Pide permiso en una sala');
  });

  it('se aprueba y se rechaza con la decisión elegida, y al resolverse la tarjeta se retira', async () => {
    start();
    ask();
    const respond = vi.spyOn(api, 'respondApproval').mockResolvedValue(undefined as never);
    // Sin DOM: se ejecuta el componente dentro de un render y se pulsan sus botones.
    const clicks = new Map<string, () => void>();
    const visit = (node: ReactNode): void => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      const el = node as ReactElement<{ children?: ReactNode; onClick?: () => void }> | null;
      if (!el || typeof el !== 'object' || !('props' in el)) return;
      if (el.type === 'button') clicks.set(String(el.props.children), el.props.onClick!);
      visit(el.props.children);
    };
    const [[id, pending]] = Object.entries(useBots.getState().live.nilo.approvals);
    const Probe = () => { const tree = Approval({ id, info: pending, botName: 'Nilo' }); visit(tree); return tree; };
    renderToStaticMarkup(<Probe />);
    expect([...clicks.keys()]).toEqual(['Aprobar', 'Rechazar']);
    clicks.get('Aprobar')!();
    clicks.get('Rechazar')!();
    await vi.waitFor(() => expect(respond.mock.calls).toEqual([['ap-1', 'accept'], ['ap-1', 'decline']]));

    emit({ type: 'approvalResolved', conversationId: 'conv-oculta', runId: 'run-1', approvalId: 'ap-1' });
    const html = roomHtml();
    expect(html).not.toContain('npm audit');
    expect(html).toContain('Pensando…');
    expect(html).toContain('data-moment="working"');
  });

  it('la lista de salas marca en ámbar solo la sala que espera, también al arrancar sin turno vivo', () => {
    const bots = [makeSummary({ bot: lia }), waiting];
    const row = (target: BotRoom) => renderToStaticMarkup(
      <RoomRow room={target} botById={new Map([['lia', lia], ['nilo', nilo]])} needs={roomNeeds(target, bots, useBots.getState().live)} current={false} onPick={() => undefined} />,
    );
    for (const step of [() => undefined, () => { start(); ask(); }]) {
      step();
      expect(row(room)).toContain('team-need-dot');
      expect(row(room)).toContain('Nilo pide permiso');
      expect(row(other)).not.toContain('team-need-dot');
      expect(row(other)).toContain('Revisad esto');
    }
    emit({ type: 'approvalResolved', conversationId: 'conv-oculta', runId: 'run-1', approvalId: 'ap-1' });
    expect(row(room)).not.toContain('team-need-dot');

    const needs = (patch: Partial<BotTask>) => roomNeeds(room, [makeSummary({ bot: nilo, task: { ...roomTask, ...patch } })], {});
    expect(needs({})).toBe('nilo');
    expect(needs({ source: 'room:room-1:delegation:d1' })).toBe('nilo');
    expect(needs({ state: 'review', waitReason: null, error: 'Falló' })).toBeNull();
    expect(needs({ source: 'room:room-10' })).toBeNull();
    expect(needs({ source: undefined })).toBeNull();
  });

  it('el aviso nativo lleva a la sala y solo sale si no se está mirando', () => {
    useBots.setState({ selectedRoom: 'room-1' });
    start();
    ask();
    expect(notify()).not.toHaveBeenCalled();

    useBots.setState({ selectedRoom: 'room-2' });
    ask();
    expect(notify()).toHaveBeenCalledTimes(1);
    expect(notify()).toHaveBeenCalledWith(expect.objectContaining({ kind: 'permission', botId: 'nilo', botName: 'Nilo', roomId: 'room-1', roomName: 'Equipo' }));

    // Mirar el hilo 1-a-1 del bot no es mirar la sala.
    useBots.setState({ selectedRoom: null, selected: 'nilo' });
    ask();
    expect(notify()).toHaveBeenCalledTimes(2);
  });

  it('una delegación que acaba en pregunta no se da por completada', () => {
    const delegation: BotDelegation = {
      id: 'd1', fromBotId: 'lia', toBotId: 'nilo', parentTaskId: 't1', childTaskId: 't-nilo', roomId: 'room-1', depth: 1, brief: 'Redacta la guía', attachments: [], copiedFiles: [],
      returnToMe: true, sourceMessageId: null, originChain: ['lia', 'nilo'], status: 'done', resultSummary: '¿Para quién es?', resultArtifacts: [], createdAt: 1, finishedAt: 2,
    };
    const card = (patch: Partial<BotDelegation>) => renderToStaticMarkup(<DelegationCard delegation={{ ...delegation, ...patch }} bots={[lia, nilo]} />);
    expect(card({ askedUser: true })).toContain('Preguntó en la sala');
    expect(card({ askedUser: true })).toContain('data-status="asked"');
    expect(card({ askedUser: true, roomId: null })).toContain('Hizo una pregunta');
    expect(card({ askedUser: true })).not.toContain('Completado');
    expect(card({ askedUser: false })).toContain('Completado');

    emit({ type: 'delegation_finished', delegationId: 'd1', fromBotId: 'lia', toBotId: 'nilo', parentTaskId: 't1', roomId: 'room-1', status: 'done', askedUser: true });
    expect(notify()).toHaveBeenCalledWith(expect.objectContaining({ kind: 'question', botName: 'Nilo', roomId: 'room-1' }));
  });
});

describe('mejoras visuales y de UX en Bots (pasos humanos, subtítulo y creador integrado)', () => {
  it('humanizeSteps traduce y agrupa acciones sin exponer scripts de PowerShell, select:WebSearch ni globs', () => {
    const steps = humanizeSteps([
      { id: '1', kind: 'tool', tool: 'ToolSearch', status: 'completed', input: { query: 'select:WebSearch' } },
      { id: '2', kind: 'web_search', status: 'completed', query: 'openbot ux' },
      { id: '3', kind: 'command', status: 'completed', command: '$roots = @("src"); foreach ($r in $roots) { Get-ChildItem $r -Recurse }' },
      { id: '4', kind: 'tool', tool: 'Glob', status: 'completed', input: { pattern: '**/*.md' } },
      { id: '5', kind: 'tool', tool: 'Read', status: 'completed', input: { file_path: 'C:/repo/docs/bots-architecture.md' } },
      { id: '6', kind: 'file_change', status: 'completed', changes: [{ path: 'work/notas.md', kind: 'update' }] },
    ]);

    expect(steps.map((s) => s.label)).toEqual([
      'Buscó información en internet',
      'Exploró el proyecto (2 pasos)',
      'Leyó bots-architecture.md',
      'Editó notas.md',
    ]);
    const joined = steps.map((s) => s.label).join(' ');
    expect(joined).not.toMatch(/\$roots|Get-ChildItem|foreach|select:WebSearch|\*\*\/\*\.md/i);
  });

  it('WorkCard muestra pasos entendibles por defecto sin exponer comandos técnicos ni enlaces redundantes', () => {
    const bot = makeBot();
    const task = makeTask({ state: 'done', summary: 'Completado' });
    const run: BotRun = {
      id: 'r-human', taskId: task.id, messageId: 'm-human', turn: 1, reason: 'start', agent: 'claude', model: 'haiku',
      outcome: 'done', autoDenied: 0, startedAt: 1000, finishedAt: 2000,
    };
    const thread: BotThread = {
      summary: makeSummary({ bot }),
      hasMore: false,
      messages: [{
        id: 'm-human', conversationId: 'conv-bot-1', seq: 1, role: 'assistant', agent: 'claude', model: 'haiku',
        effort: 'medium', content: 'Listo.', status: 'done', error: null, usage: null, contextNote: null, attachments: null,
        createdAt: 1000, completedAt: 2000,
        items: [
          { id: 'op1', kind: 'command', status: 'completed', command: '$roots = @("."); Get-ChildItem -Recurse' },
          { id: 'op2', kind: 'tool', tool: 'Read', status: 'completed', input: { file_path: 'docs/bots-architecture.md' } },
        ],
      }],
      runs: [run],
      tasks: [task],
      live: null,
      interactions: [],
      memories: [],
    };
    const html = renderToStaticMarkup(<WorkCard task={task} runs={[run]} summary={makeSummary({ bot })} thread={thread} />);
    expect(html).toContain('2 pasos');
    expect(html).toContain('Exploró archivos del proyecto');
    expect(html).toContain('Leyó bots-architecture.md');
    expect(html).not.toContain('Ver detalle técnico');
    expect(html).not.toContain('Ver informe detallado');
    expect(html).not.toContain('$roots');
    expect(html).not.toContain('Get-ChildItem');
  });

  it('teamSubtitle deja de mostrar «Nuevo · listo para charlar» en cuanto existe conversación real', () => {
    const freshBot = makeBot({ role: '', instructions: '' });
    expect(teamSubtitle(makeSummary({ bot: freshBot, last: null }))).toBe('Nuevo · listo para charlar');

    const chattedWithSummary = makeSummary({
      bot: freshBot,
      last: makeTask({ state: 'done', summary: 'Resumen semanal listo', finishedAt: 2000 }),
    });
    expect(teamSubtitle(chattedWithSummary)).toBe('Resumen semanal listo');

    const chattedWithoutSummary = makeSummary({
      bot: freshBot,
      last: makeTask({ state: 'done', summary: null, prompt: 'Ayúdame a organizar notas', finishedAt: 2000 }),
    });
    expect(teamSubtitle(chattedWithoutSummary)).toBe('Ayúdame a organizar notas');
    expect(teamSubtitle(chattedWithoutSummary)).not.toContain('Nuevo · listo para charlar');
  });

  it('BotCreator se renderiza integrado en el lienzo con vista previa grande y lo técnico plegado, sin modal ni compositor', () => {
    const createHtml = renderToStaticMarkup(<BotCreator onClose={() => undefined} />);
    expect(createHtml).toContain('bot-create-canvas');
    expect(createHtml).toContain('bot-look-stage');
    expect(createHtml).toContain('width="136"');
    for (const row of ['Forma', 'Color', 'Accesorio']) expect(createHtml).toContain(`role="radiogroup" aria-label="${row}"`);
    const at = createHtml.indexOf('<details class="bot-advanced"');
    const [visible, folded] = [createHtml.slice(0, at), createHtml.slice(at)];
    expect(folded).not.toMatch(/^<details[^>]*\sopen/);
    for (const text of ['Nombre', 'Especialidad', 'Modelo']) expect(visible).toContain(text);
    for (const text of ['Permisos', 'Capacidades', 'Personalidad e instrucciones', 'Carpetas adicionales', 'Modelos de respaldo', 'Parar antes de agotar la cuota']) {
      expect(visible).not.toContain(text);
      expect(folded).toContain(text);
    }
    expect(createHtml).toContain('Crear bot');
    expect(createHtml).not.toContain('bot-dialog');
    expect(createHtml).not.toContain('bt-composer');
  });

  it('1.0.35: BotCreator hereda predeterminados de Ajustes → Bots y ofrece proveedor, modelo concreto, esfuerzo y permisos', () => {
    const models = {
      claude: [
        { id: 'claude-haiku-5-5', label: 'Haiku 5.5', description: '', isDefault: true, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
        { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', description: '', isDefault: false, efforts: ['medium', 'high'], defaultEffort: 'high' },
      ],
      codex: [
        { id: 'gpt-6-luna', label: 'GPT-6 Luna', description: '', isDefault: true, efforts: ['medium', 'high'], defaultEffort: 'high' },
      ],
      google: [
        { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', description: '', isDefault: true, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
      ],
      loading: false,
    };

    // Herencia desde Ajustes → Bots (proveedor + modelo concreto + esfuerzo).
    const picked = defaultModelFromSettings(models, {
      defaultAgent: 'codex',
      defaultModel: 'gpt-6-luna',
      defaultEffort: 'high',
      defaultPermission: 'autonomous',
      quotaStopEnabled: true,
      quotaStopPercent: 75,
      routinesPaused: false,
      maxDelegationDepth: 4,
      notificationsEnabled: true,
      notifyCompleted: true,
      notifyPending: true,
      notifyErrors: true,
    });
    expect(picked).toEqual({ agent: 'codex', model: 'gpt-6-luna', effort: 'high' });

    const pickerHtml = renderToStaticMarkup(
      <ModelField
        label="Modelo"
        list={models}
        value={{ agent: 'claude', model: 'claude-sonnet-5-5', effort: 'high' }}
        onChange={() => undefined}
      />,
    );
    expect(pickerHtml).toContain('Claude Code · Sonnet 5.5');
    expect(pickerHtml).toContain('aria-label="Razonamiento"');

    const prevInit = useBots.getInitialState().globalSettings;
    useBots.getInitialState().globalSettings = {
      ...prevInit,
      defaultAgent: 'codex',
      defaultModel: 'gpt-6-luna',
      defaultEffort: 'high',
      defaultPermission: 'ask',
    };
    const html = renderToStaticMarkup(<BotCreator onClose={() => undefined} />);
    useBots.getInitialState().globalSettings = prevInit;

    // El nivel heredado se lee sin abrir Avanzado.
    expect(html).toContain('<span class="bot-advanced-note">Solo consultar</span>');
    expect(html).toContain('Su espacio');
    expect(html).toContain('Autónomo');
  });

  it('1.0.35: el umbral del botón «Último mensaje» solo aparece con scroll real suficiente (>= 160 px)', () => {
    expect(JUMP_BOTTOM_THRESHOLD).toBeGreaterThanOrEqual(140);
    // Hilo corto sin desborde suficiente: nunca aparece.
    expect(shouldShowJumpBottom({ scrollHeight: 500, clientHeight: 450, scrollTop: 0 })).toBe(false);
    // Hilo largo pero el usuario está abajo o ha subido menos del umbral: no aparece.
    expect(shouldShowJumpBottom({ scrollHeight: 1500, clientHeight: 600, scrollTop: 900 })).toBe(false);
    expect(shouldShowJumpBottom({ scrollHeight: 1500, clientHeight: 600, scrollTop: 780 })).toBe(false);
    // Hilo largo y el usuario ha subido al menos 160 px: aparece.
    expect(shouldShowJumpBottom({ scrollHeight: 1500, clientHeight: 600, scrollTop: 700 })).toBe(true);
  });

  it('1.0.36: Sala en modo Equipo cooperativo, dinámica, sin sesgo, carpetas y barra discreta con Detener', () => {
    const lia = makeBot({ id: 'lia', name: 'Lía' });
    const nilo = makeBot({ id: 'nilo', name: 'Nilo' });
    const room: BotRoom = {
      id: 'room-team',
      name: 'Comité Técnico',
      description: 'Evaluar arquitectura con rigor.',
      mode: 'team',
      leader: null,
      dynamics: 'Lía redacta el análisis y Nilo lo revisa; si faltan pruebas, vuelve a Lía para corregir.',
      maxHandoffs: 10,
      blindIds: ['nilo'],
      folders: [{ path: 'C:/proyecto/docs', access: 'read' }],
      memberIds: ['lia', 'nilo'],
      createdAt: 1,
      updatedAt: 2,
      lastMessage: null,
    };
    const teamRun: BotRoomTeamRun = {
      id: 'tr-1',
      roomId: room.id,
      prompt: 'Revisa el RFC',
      attachments: [],
      currentBotId: 'nilo',
      previousBotId: 'lia',
      currentInstruction: 'Revisa el RFC sin sesgo',
      handoffCount: 2,
      maxHandoffs: 10,
      botAttempts: { lia: 1, nilo: 1 },
      turns: [
        { turnIndex: 0, botId: 'leader', botName: 'Líder', content: '', artifacts: [], instruction: 'Analiza el RFC', fromBotId: null, action: 'dispatch', toBotId: 'lia', completedAt: 5 },
        { turnIndex: 1, botId: 'lia', botName: 'Lía', content: 'Ok análisis inicial', artifacts: [], instruction: null, fromBotId: 'leader', action: 'result', toBotId: 'leader', completedAt: 10 },
        { turnIndex: 2, botId: 'leader', botName: 'Líder', content: '', artifacts: [], instruction: 'Revisa el RFC sin sesgo', fromBotId: 'lia', action: 'dispatch', toBotId: 'nilo', completedAt: 12 },
      ],
      state: 'paused',
      pauseReason: 'question',
      activeTaskId: null,
      createdAt: 1,
      finishedAt: null,
    };
    const roomHtml = renderToStaticMarkup(
      <BotRoomThread
        room={room}
        roomThread={{ room, messages: [], delegations: [], live: {}, teamRun }}
        allBots={[lia, nilo]}
        liveMap={{}}
        inspector={false}
        onInspector={() => undefined}
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onBack={() => undefined}
      />,
    );
    expect(roomHtml).toContain('room-progress');
    expect(roomHtml).toContain('Detener');
    expect(roomHtml).toContain('Nilo espera tu respuesta');
    expect(roomHtml).toContain('Responde para continuar el encargo…');
    expect(roomHtml).not.toContain('Ejecutar flujo');
    expect(roomHtml).not.toContain('wf-line');

    const inspectorTeamHtml = renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={{ room, messages: [], delegations: [], live: {}, teamRun }}
        allBots={[lia, nilo]}
        initialTab="team"
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(inspectorTeamHtml).toContain('Líder de la sala');
    expect(inspectorTeamHtml).toContain('Sin sesgo');
    expect(inspectorTeamHtml).not.toContain('Bot de entrada');
    expect(inspectorTeamHtml).not.toContain('Configurar con asistente');
    expect(inspectorTeamHtml).not.toContain('Flujo de pasos');

    const inspectorSettingsHtml = renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={{ room, messages: [], delegations: [], live: {}, teamRun }}
        allBots={[lia, nilo]}
        initialTab="settings"
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(inspectorSettingsHtml).toContain('Objetivo y contexto de la sala');
    expect(inspectorSettingsHtml).toContain('Evaluar arquitectura con rigor.');
    expect(inspectorSettingsHtml).toContain('Dinámica del equipo');
    expect(inspectorSettingsHtml).toContain('Equipo con Líder');
    expect(inspectorSettingsHtml).toContain('Delegaciones por encargo');
    expect(inspectorSettingsHtml).toContain('Carpetas compartidas');
    expect(inspectorSettingsHtml).toContain('C:/proyecto/docs');
    expect(inspectorSettingsHtml).not.toContain('Guardar contexto');
    expect(inspectorSettingsHtml).not.toContain('Guardar dinámica');
  });

  it('1.0.35: <Buddy> genera IDs únicos en <defs> por instancia y no usa filtros feGaussianBlur', () => {
    const html = renderToStaticMarkup(
      <>
        <Buddy avatar={{ shape: 'circle', color: 'coral', detail: 'ears' }} size={168} variant="full" />
        <Buddy avatar={{ shape: 'circle', color: 'jade', detail: 'cheeks' }} size={40} variant="avatar" />
        <Buddy avatar={{ shape: 'arch', color: 'mustard', detail: 'ears' }} size={40} variant="avatar" />
        <Buddy avatar={{ shape: 'wave', color: 'plum', detail: 'freckles' }} size={168} variant="full" />
      </>,
    );
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(6);
    expect(new Set(ids).size).toBe(ids.length);
    expect(html).not.toContain('feGaussianBlur');
  });

  it('1.0.35: Ajustes → Bots muestra predeterminados, cuota, rutinas, delegación, avisos y almacenamiento', () => {
    const html = renderToStaticMarkup(<><BotsSettingsForm /><BotsSettingsSection /></>);
    expect(html).toContain('Al crear un bot');
    expect(html).toContain('Corte de cuota para bots');
    expect(html).toContain('Pausar rutinas programadas');
    expect(html).toContain('Avisos de Bots');
    // Lo técnico está, pero plegado.
    const folded = html.slice(html.lastIndexOf('<details class="bot-advanced"'));
    expect(folded).toContain('Bots trabajando a la vez');
    expect(folded).toContain('Delegaciones encadenadas');
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(html).toContain('Archivos de los bots');
    expect(html).toContain('Abrir carpeta');
  });

  it('Estadísticas ofrece el ámbito Todo | Chat | Bots', () => {
    const statsHtml = renderToStaticMarkup(<StatsView />);
    expect(statsHtml).toContain('Ámbito de estadísticas');
    expect(statsHtml).toMatch(/Todo.*Chat.*Bots/s);
  });
});

describe('salas en vivo: pasos, barra cooperativa y errores', () => {
  const lia = makeBot({ id: 'lia', conversationId: 'conv-lia', name: 'Comparador' });
  const nilo = makeBot({ id: 'nilo', conversationId: 'conv-nilo', name: 'Juez' });
  const room: BotRoom = {
    id: 'room-1',
    name: 'Equipo',
    mode: 'team',
    leader: null,
    dynamics: 'Comparador analiza y Juez revisa; si falta rigor, vuelve a Comparador.',
    maxHandoffs: 10,
    memberIds: ['lia', 'nilo'],
    createdAt: 1,
    updatedAt: 1,
    lastMessage: null,
  };
  const makeRun = (patch: Partial<BotRoomTeamRun> = {}): BotRoomTeamRun => ({
    id: 'tr',
    roomId: room.id,
    prompt: 'Compara',
    attachments: [],
    currentBotId: 'nilo',
    previousBotId: 'lia',
    currentInstruction: 'Revisa el análisis',
    handoffCount: 1,
    maxHandoffs: 10,
    botAttempts: { lia: 1 },
    turns: [{ turnIndex: 0, botId: 'lia', botName: 'Comparador', content: 'Listo', artifacts: [], instruction: null, fromBotId: 'leader', action: 'result', toBotId: 'leader', completedAt: 10 }],
    state: 'running',
    pauseReason: null,
    activeTaskId: 't-nilo',
    createdAt: 1,
    finishedAt: null,
    ...patch,
  });
  const nameOf = (id: string | null | undefined) => (id === 'lia' ? 'Comparador' : id === 'nilo' ? 'Juez' : 'Bot');
  const read = { id: 'r1', kind: 'tool' as const, tool: 'Read', status: 'completed' as const, input: { file_path: 'C:/p/notas.md' } };
  const live = (patch: Partial<BotLive> = {}): BotLive => ({ runId: 'run-1', messageId: 'a2', taskId: 't-nilo', roomId: room.id, items: [], approvals: {}, ...patch });
  const message = (patch: Partial<BotRoomMessage>): BotRoomMessage => ({ id: 'm', roomId: room.id, senderKind: 'bot', botId: 'lia', taskId: 't-lia', content: 'Primera opinión', mentions: [], artifacts: [], createdAt: 5, ...patch });
  const delegation = (patch: Partial<BotDelegation> = {}): BotDelegation => ({
    id: 'd1', fromBotId: 'lia', toBotId: 'nilo', parentTaskId: 't-lia', childTaskId: 't2', roomId: room.id, depth: 1, brief: 'Revisa las licencias', attachments: [], copiedFiles: [],
    returnToMe: true, sourceMessageId: null, originChain: ['lia', 'nilo'], status: 'done', resultSummary: 'Todas son MIT', resultArtifacts: [], createdAt: 1, finishedAt: 2, ...patch,
  });
  const freeRoom: BotRoom = { ...room, mode: 'free' };
  const html = (patch: Partial<BotRoomThreadData> = {}, liveMap: Record<string, BotLive> = {}, summaries: BotSummary[] = [], activeRoom: BotRoom = room) => {
    const initial = useBots.getInitialState();
    initial.bots = summaries;
    const out = renderToStaticMarkup(
      <BotRoomThread
        room={activeRoom}
        roomThread={{ room: activeRoom, messages: [], delegations: [], live: {}, ...patch }}
        allBots={[lia, nilo]}
        liveMap={liveMap}
        inspector={false}
        onInspector={() => undefined}
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onBack={() => undefined}
      />,
    );
    initial.bots = [];
    return out;
  };

  it('un subagente se cuenta como tal, no como una herramienta auxiliar', () => {
    const task = { id: 'a', kind: 'tool' as const, tool: 'Task', status: 'completed' as const, input: { description: 'Compara licencias', prompt: 'largo' } };
    expect(humanizeSteps([task]).map((s) => [s.kind, s.label])).toEqual([['agent', 'Pidió a un subagente: Compara licencias']]);
    expect(humanizeSteps([task, { ...task, id: 'b', tool: 'Agent' }])[0].label).toBe('Trabajó con 2 subagentes');
    expect(humanizeSteps([{ id: 'c', kind: 'tool', tool: 'collabAgentToolCall', status: 'completed' }])[0].label).toBe('Trabajó con un subagente');
    expect(liveLine([{ ...task, status: 'running' }])).toBe('Trabajando con un subagente…');
  });

  it('en modo libre, mientras un bot trabaja la sala enseña sus pasos desplegados y lo que hace ahora', () => {
    const out = html({}, { nilo: live({ items: [read, { id: 'w', kind: 'web_search', status: 'running', query: 'licencias' }] }) }, [], freeRoom);
    expect(out).toMatch(/<details class="work-steps"[^>]* open=""/);
    expect(out).toContain('Leyó notas.md');
    expect(out).toContain('Consultando la web…');
    // Lo que aún está en marcha se dice en presente, no como un paso ya hecho.
    expect(out).not.toContain('Buscó información en internet');
    expect(out).toContain('Ir a la conversación de Juez');
  });

  it('en modo libre, los pasos siguen a la vista mientras escribe la respuesta, incluidos los de turnos anteriores de la misma tarea', () => {
    const turns = [{ taskId: 't-nilo', botId: 'nilo', messageId: 'a1', items: [{ ...read, id: 'r0', input: { file_path: 'C:/p/antes.md' } }] }, { taskId: 't-nilo', botId: 'nilo', messageId: 'a2', items: [] }];
    const out = html({ turns }, { nilo: live({ items: [read, { id: 't', kind: 'text', status: 'running', text: 'Creo que conviene' }] }) }, [], freeRoom);
    expect(out).toContain('Creo que conviene');
    expect(out).toContain('Leyó antes.md y notas.md');
  });

  it('en modo libre, un mensaje terminado conserva su trabajo plegado para inspeccionarlo sin relleno ni detalle técnico', () => {
    const out = html({ messages: [message({})], turns: [{ taskId: 't-lia', botId: 'lia', messageId: 'a1', items: [read, { id: 'c', kind: 'command', status: 'completed', command: 'npm test', exitCode: 0 }] }] }, {}, [], freeRoom);
    expect(out).toContain('2 pasos');
    expect(out).toContain('Ejecutó pruebas');
    expect(out).not.toContain('Ver detalle técnico');
    expect(out).not.toContain('Ver informe detallado');
    expect(out).not.toMatch(/<details class="work-steps"[^>]* open/);
  });

  it('en modo libre, una consulta a otro bot es un paso más, con su resultado; solo la que espera confirmación lleva tarjeta', () => {
    const out = html({ messages: [message({})], delegations: [delegation()] }, {}, [], freeRoom);
    expect(out).toContain('1 paso');
    expect(out).toContain('Comparador consultó a Juez');
    expect(out).toContain('Todas son MIT');
    expect(out).not.toContain('del-card');

    const pending = html({ messages: [message({})], delegations: [delegation({ status: 'pending_confirm', resultSummary: null })] }, {}, [], freeRoom);
    expect(pending).toContain('Comparador propone pasárselo a Juez');
    expect(pending).not.toContain('Comparador consultó a Juez');

    const running = html({ delegations: [delegation({ status: 'running', resultSummary: null })] }, { lia: live({ taskId: 't-lia', items: [read] }) }, [], freeRoom);
    expect(running).toContain('Comparador consulta a Juez');
    expect(running).toContain('Revisa las licencias');

    // Al abrir la sala con el turno empezado, la tarea se sabe por la lista de turnos.
    const opened = html(
      { delegations: [delegation({ status: 'running', resultSummary: null })], turns: [{ taskId: 't-lia', botId: 'lia', messageId: 'a2', items: [] }] },
      { lia: live({ taskId: undefined, items: [read] }) },
      [],
      freeRoom,
    );
    expect(opened).toContain('Comparador consulta a Juez');
    expect(opened).not.toContain('del-card');
  });

  it('en modo equipo, la línea de progreso ocupa una sola línea discreta con Buddy del actor actual y único botón Detener', () => {
    const returned = makeRun({
      currentBotId: 'lia',
      previousBotId: 'nilo',
      handoffCount: 2,
      turns: [
        { turnIndex: 0, botId: 'leader', botName: 'Líder', content: '', artifacts: [], instruction: 'Compara', fromBotId: null, action: 'dispatch', toBotId: 'lia', completedAt: 5 },
        { turnIndex: 1, botId: 'lia', botName: 'Comparador', content: 'v1', artifacts: [], instruction: null, fromBotId: 'leader', action: 'result', toBotId: 'leader', completedAt: 10 },
        { turnIndex: 2, botId: 'leader', botName: 'Líder', content: '', artifacts: [], instruction: 'Revisa', fromBotId: 'lia', action: 'dispatch', toBotId: 'nilo', completedAt: 12 },
        { turnIndex: 3, botId: 'nilo', botName: 'Juez', content: 'Falta detalle', artifacts: [], instruction: null, fromBotId: 'leader', action: 'result', toBotId: 'leader', completedAt: 20 },
        { turnIndex: 4, botId: 'leader', botName: 'Líder', content: '', artifacts: [], instruction: 'Corrige', fromBotId: 'nilo', action: 'dispatch', toBotId: 'lia', completedAt: 22 },
      ],
    });
    const out = html({ teamRun: returned }, { lia: live({ taskId: 't-lia', items: [{ ...read, status: 'running' }] }) });
    expect(out).toContain('class="room-progress"');
    expect(out).toContain('Comparador trabajando…');
    expect(out).toContain('data-mood="working"');
    expect(out.match(/Detener<\/button>/g)).toHaveLength(1);
    expect(out).not.toContain('wf-line');
    expect(out).not.toContain('work-steps');
    expect(out).not.toContain('room-wf-banner');
    expect(out).not.toContain('Solo encargo original');
  });

  it('la barra dice por qué trabaja, espera o se pausa el equipo cooperativo en lenguaje natural', () => {
    const botById = new Map([[lia.id, lia], [nilo.id, nilo]]);
    const bar = (patch: Partial<BotRoomTeamRun>, ctx: Partial<Parameters<typeof teamRunBar>[1]> = {}) =>
      teamRunBar(makeRun(patch), { messages: [], nameOf, botById, ...ctx });
    expect(bar({})).toMatchObject({ botId: 'nilo', actor: 'Juez', tone: 'running', status: 'Juez revisando…', stoppable: true });
    expect(bar({ currentBotId: 'lia' })).toMatchObject({ botId: 'lia', actor: 'Comparador', tone: 'running', status: 'Comparador trabajando…', stoppable: true });
    // Mientras el Líder decide o redacta una propuesta, la línea es suya.
    const deciding = bar({ currentBotId: 'leader' }, { leaderLive: { items: [{ id: 't', kind: 'text', status: 'running', text: 'Reviso' }] } });
    expect(deciding).toMatchObject({ botId: 'leader', actor: 'Líder', tone: 'running', status: 'Líder preparando respuesta…', stoppable: true });
    const proposing = bar({ currentBotId: 'leader' }, { leaderLive: { items: [{ id: 't', kind: 'text', status: 'running', text: 'Plan\n```duovra-team\n{"name":"X"' }] } });
    expect(proposing).toMatchObject({ botId: 'leader', actor: 'Líder', tone: 'running', status: 'Líder preparando el equipo…', stoppable: true });
    expect(bar({ currentBotId: 'leader' })).toMatchObject({ actor: 'Líder', status: 'Líder preparando respuesta…' });
    expect(bar({ state: 'paused', pauseReason: 'retry_limit', currentBotId: 'leader' })).toMatchObject({ tone: 'waiting', status: 'Pausado para evitar un bucle', stoppable: true });
    expect(bar({ state: 'paused', pauseReason: 'question' })).toMatchObject({ tone: 'waiting', status: 'Juez espera tu respuesta' });
    expect(bar({ state: 'paused', pauseReason: 'permission' })).toMatchObject({ tone: 'waiting', status: 'Juez pide permiso' });
    expect(bar({ state: 'paused', pauseReason: 'paused' })).toMatchObject({ tone: 'waiting', status: 'Autonomía en pausa' });
    expect(bar({ state: 'paused', pauseReason: 'handoff_limit' })).toMatchObject({ tone: 'waiting', status: 'Alcanzó el límite de delegaciones' });
    expect(bar({ state: 'paused', pauseReason: 'invalid_target' })).toMatchObject({ tone: 'waiting', status: 'Juez espera tus indicaciones' });
    const summary = (task: Partial<BotTask>) => makeSummary({ bot: nilo, task: makeTask({ botId: 'nilo', source: 'room:room-1:team:tr:turn:1', ...task }) });
    expect(bar({}, { summary: summary({ state: 'queued' }) })).toMatchObject({ tone: 'waiting', status: 'Juez · En cola' });
    expect(bar({}, { summary: summary({ state: 'waiting', waitReason: 'limit' }) })).toMatchObject({ tone: 'waiting', status: 'Juez · Ha llegado al límite de la tarea' });
    // El bot está con otra cosa: el turno aún no ha empezado.
    expect(bar({}, { summary: summary({ source: 'user' }) })).toMatchObject({ tone: 'waiting', status: 'Juez en cola…' });
    expect(bar({ state: 'done' })).toBeNull();
    expect(bar({ state: 'stopped' })).toBeNull();
    // Sin `teamRun`, pero el Líder está respondiendo en directo: muestra la línea única del Líder.
    expect(teamRunBar(null, { messages: [], nameOf, leaderLive: { items: [] } })).toMatchObject({
      botId: 'leader',
      actor: 'Líder',
      tone: 'running',
      status: 'Líder preparando respuesta…',
      stoppable: true,
    });
  });

  it('un encargo que falla lo dice en la barra, sin botón de detener, hasta que el usuario sigue adelante', () => {
    const failed = makeRun({ state: 'failed', pauseReason: 'error', error: 'No se pudo continuar el encargo del equipo. El bot ya no existe.', finishedAt: 100 });
    const out = html({ teamRun: failed });
    expect(out).toContain('No se pudo continuar el encargo del equipo. El bot ya no existe.');
    expect(out).not.toContain('Detener</button>');
    expect(teamRunBar(failed, { messages: [message({ senderKind: 'user', createdAt: 50 })], nameOf })).toMatchObject({ tone: 'error', stoppable: false });
    expect(teamRunBar(failed, { messages: [message({ senderKind: 'user', createdAt: 150 })], nameOf })).toBeNull();
    setLocale('en');
    expect(teamRunBar(failed, { messages: [], nameOf })?.status).toBe('The team request could not continue. The bot no longer exists.');
    setLocale('es');
  });

  it('una tarea de la sala que se para enseña su motivo y cómo seguir, sin quedarse en «Pensando…»', () => {
    const stopped = makeTask({ botId: 'nilo', source: 'room:room-1', state: 'review', error: 'Duovra no pudo cerrar este turno. Disco lleno.' });
    const out = html({}, {}, [makeSummary({ bot: lia }), makeSummary({ bot: nilo, task: stopped })]);
    expect(out).toContain('Duovra no pudo cerrar este turno. Disco lleno.');
    expect(out).toContain('Reintentar');
    expect(out).toContain('Cerrar tarea');
    expect(out).not.toContain('Pensando…');
    // Lo que se paró en otra parte no se resuelve aquí.
    const elsewhere = html({}, {}, [makeSummary({ bot: nilo, task: { ...stopped, source: 'user' } })]);
    expect(elsewhere).not.toContain('Reintentar');
  });

  it('la ficha tiene tres pestañas compactas con IconSegmented: Equipo, Ajustes y Archivos', () => {
    const out = renderToStaticMarkup(
      <BotRoomInspector room={room} roomThread={null} allBots={[lia, nilo]} onJumpToBot={() => undefined} onOpenArtifact={() => undefined} onDeleted={() => undefined} onClose={() => undefined} />,
    );
    expect(out).toContain('class="bi-seg"');
    const tabLabels = [...out.matchAll(/class="bi-seg-label">([^<]+)</g)].map((m) => m[1]);
    expect(tabLabels).toEqual(['Equipo', 'Ajustes', 'Archivos']);
    expect(out).not.toContain('Actividad');
    expect(out).not.toContain('bi-tabs');
  });

  it('recargar la sala retira un turno que ya no existe, pero no uno que acaba de empezar', async () => {
    const spy = vi.spyOn(botsApi, 'roomThread');
    const fresh: BotRoomThreadData = { room, messages: [], delegations: [], live: {} };
    useBots.setState({ selectedRoom: room.id, live: { nilo: live(), otro: live({ runId: 'run-9', roomId: 'room-2' }) } });
    spy.mockResolvedValueOnce(fresh);
    await useBots.getState().loadRoomThread();
    expect(Object.keys(useBots.getState().live)).toEqual(['otro']);

    // El turno empieza mientras se lee la sala: la instantánea va por detrás.
    spy.mockImplementationOnce(async () => {
      useBots.setState({ live: { nilo: live({ runId: 'run-2' }) } });
      return fresh;
    });
    await useBots.getState().loadRoomThread();
    expect(useBots.getState().live.nilo?.runId).toBe('run-2');
    spy.mockRestore();
  });
});

describe('equipos: consultas en vivo, papeles y asistente', () => {
  const lia = makeBot({ id: 'lia', conversationId: 'conv-lia', name: 'Lía', role: 'Redacción' });
  const nilo = makeBot({ id: 'nilo', conversationId: 'conv-nilo', name: 'Nilo', role: 'Pruebas técnicas' });
  const uma = makeBot({ id: 'uma', conversationId: 'conv-uma', name: 'Uma' });
  const room: BotRoom = {
    id: 'room-1',
    name: 'Equipo',
    description: 'Informes breves',
    mode: 'team',
    leader: null,
    dynamics: 'Lía redacta y pasa a Uma; si falta rigor, Uma devuelve a Lía.',
    maxHandoffs: 10,
    memberIds: ['lia', 'uma', 'nilo'],
    supportIds: ['nilo'],
    blindIds: ['uma'],
    createdAt: 1,
    updatedAt: 1,
    lastMessage: null,
  };
  const run: BotRoomTeamRun = {
    id: 'tr',
    roomId: room.id,
    prompt: 'Compara',
    attachments: [],
    currentBotId: 'lia',
    previousBotId: null,
    currentInstruction: null,
    handoffCount: 0,
    maxHandoffs: 10,
    botAttempts: {},
    turns: [],
    state: 'running',
    pauseReason: null,
    activeTaskId: 't-lia',
    createdAt: 1,
    finishedAt: null,
  };
  const nameOf = (id: string | null | undefined) => (id === 'lia' ? 'Lía' : id === 'nilo' ? 'Nilo' : id === 'uma' ? 'Uma' : 'Bot');
  const asked = (patch: Partial<BotDelegation> = {}): BotDelegation => ({
    id: 'd1', fromBotId: 'lia', toBotId: 'nilo', parentTaskId: 't-lia', childTaskId: 't-nilo', roomId: room.id, depth: 1, brief: 'Comprueba el cálculo', attachments: [], copiedFiles: [],
    returnToMe: true, sourceMessageId: null, originChain: ['lia', 'nilo'], status: 'running', resultSummary: null, resultArtifacts: [], createdAt: 1, finishedAt: null, ...patch,
  });
  const reading = { id: 'r1', kind: 'tool' as const, tool: 'Read', status: 'running' as const, input: { file_path: 'C:/p/notas.md' } };
  const live = (taskId: string, patch: Partial<BotLive> = {}): BotLive => ({ runId: `run-${taskId}`, messageId: `m-${taskId}`, taskId, roomId: room.id, items: [], approvals: {}, ...patch });
  const said = (patch: Partial<BotRoomMessage> = {}): BotRoomMessage => ({ id: 'm1', roomId: room.id, senderKind: 'bot', botId: 'lia', taskId: 't-lia', content: 'Informe final', mentions: [], artifacts: [], createdAt: 5, ...patch });
  /** Zustand lee el estado inicial en el render de servidor. */
  const withState = <T,>(patch: Partial<ReturnType<typeof useBots.getState>>, render: () => T): T => {
    const initial = useBots.getInitialState();
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, initial[k as keyof typeof initial]]));
    Object.assign(initial, patch);
    try { return render(); } finally { Object.assign(initial, before); }
  };
  const freeRoom: BotRoom = { ...room, mode: 'free' };
  const roomHtml = (
    patch: Partial<BotRoomThreadData> = {},
    liveMap: Record<string, BotLive> = {},
    state: Partial<ReturnType<typeof useBots.getState>> = {},
    activeRoom: BotRoom = room,
  ) => withState(state, () => renderToStaticMarkup(
    <BotRoomThread room={activeRoom} roomThread={{ room: activeRoom, messages: [], delegations: [], live: {}, ...patch }} allBots={[lia, nilo, uma]} liveMap={liveMap} inspector={false}
      onInspector={() => undefined} onJumpToBot={() => undefined} onOpenArtifact={() => undefined} onBack={() => undefined} />,
  ));

  describe('consultas dentro del trabajo de quien pregunta', () => {
    it('en vivo se ve quién pide ayuda, a quién y qué hace (pasos en modo libre; línea única en modo equipo)', () => {
      const freeOut = roomHtml({ delegations: [asked()] }, { nilo: live('t-nilo', { items: [reading] }) }, {}, freeRoom);
      expect(freeOut).toContain('Lía consulta a Nilo');
      expect(freeOut).toContain('Comprueba el cálculo');
      expect(freeOut).toContain('Leyendo notas.md');
      // El turno sigue siendo de Lía, aunque ahora mismo quien trabaja sea Nilo.
      expect(freeOut).toContain('Ir a la conversación de Lía');
      expect(freeOut).toContain('Esperando la respuesta de Nilo…');
      expect(freeOut).not.toContain('Ir a la conversación de Nilo');
      expect(freeOut).not.toContain('del-card');

      // En modo Equipo no hay pasos desplegables ni tarjetas internas: solo la línea única de progreso.
      const teamOut = roomHtml({ delegations: [asked()], teamRun: run }, { nilo: live('t-nilo', { items: [reading] }) });
      expect(teamOut).toContain('Lía consultando a Nilo…');
      expect(teamOut).not.toContain('En cola');
      expect(teamOut).not.toContain('work-steps');
      expect(teamOut).not.toContain('del-card');
    });

    it('al terminar en modo libre, el paso conserva la respuesta completa y los archivos, y no se hace pasar por una pregunta al usuario', () => {
      const out = roomHtml({
        messages: [said()],
        delegations: [asked({ status: 'done', askedUser: true, resultSummary: 'Cuadra', resultArtifacts: [{ path: 'entregas/calculo.md', size: 1, modifiedAt: 1 }],
          answer: 'El total es **cuatro**.\n\nArchivos en tu carpeta de trabajo:\n- recibidos/de-nilo/calculo.md' })],
      }, {}, {}, freeRoom);
      expect(out).toContain('Lía consultó a Nilo');
      expect(out).toContain('<strong>cuatro</strong>');
      expect(out).toContain('calculo.md');
      expect(out).not.toContain('Archivos en tu carpeta de trabajo');
      expect(out).not.toContain('Preguntó en la sala');
      expect(out).toContain('1 paso');
    });

    it('el permiso que pide el consultado queda a la vista, fuera de lo plegable', () => {
      const approval: ApprovalInfo = { agent: 'claude', kind: 'command', command: 'npm audit', reason: null, options: ['accept', 'decline'] };
      const out = roomHtml({ delegations: [asked()], teamRun: run }, { nilo: live('t-nilo', { approvals: { 'ap-1': approval } }) });
      expect(out).toContain('Solicitud de permiso de Nilo');
      expect(out.indexOf('npm audit')).toBeGreaterThan(out.lastIndexOf('</details>'));
      expect(out).toContain('Nilo pide permiso');
      expect(teamRunBar(run, { messages: [], nameOf, asks: { botId: 'nilo', name: 'Nilo', live: live('t-nilo', { approvals: { 'ap-1': approval } }) } }))
        .toMatchObject({ botId: 'nilo', tone: 'waiting', status: 'Nilo pide permiso' });

      const freeOut = roomHtml({ delegations: [asked()] }, { nilo: live('t-nilo', { approvals: { 'ap-1': approval } }) }, {}, freeRoom);
      expect(freeOut).toContain('Solicitud de permiso de Nilo');
      expect(freeOut.indexOf('npm audit')).toBeGreaterThan(freeOut.lastIndexOf('</details>'));
    });

    it('una consulta dentro de otra se anida en modo libre y no deja tarjetas sueltas, ni en marcha ni al acabar', () => {
      const chain = [asked(), asked({ id: 'd2', fromBotId: 'nilo', toBotId: 'uma', parentTaskId: 't-nilo', childTaskId: 't-uma', depth: 2, brief: 'Mira la fuente' })];
      const running = roomHtml({ delegations: chain }, { uma: live('t-uma', { items: [reading] }) }, {}, freeRoom);
      expect(running).toContain('Lía consulta a Nilo');
      expect(running).toContain('Nilo consulta a Uma');
      expect(running.match(/room-sender-name/g)).toHaveLength(1);
      const done = roomHtml({ messages: [said()], delegations: chain.map((d) => ({ ...d, status: 'done' as const, resultSummary: 'Listo' })) }, {}, {}, freeRoom);
      expect(done).toContain('Nilo consultó a Uma');
      expect(done).not.toContain('del-card');
    });

    it('pasar el trabajo a otro no es una consulta: en modo libre cada uno tiene su turno', () => {
      const relay = asked({ returnToMe: false, parentTaskId: 't-lia' });
      const out = roomHtml({ messages: [said()], delegations: [relay] }, { nilo: live('t-nilo', { items: [reading] }) }, {}, freeRoom);
      expect(out).toContain('Lía se lo pasó a Nilo');
      expect(out).not.toContain('Lía consulta a Nilo');
      expect(out).toContain('Ir a la conversación de Nilo');
    });

    it('una consulta interna que termina no lanza un aviso de Windows', async () => {
      vi.stubGlobal('window', globalThis);
      vi.stubGlobal('cancelAnimationFrame', () => undefined);
      const notify = vi.spyOn(botsApi, 'notifyNative').mockResolvedValue(undefined as never);
      transport.invoke.mockImplementation(async (command) => (command === 'bots_list' ? { bots: [makeSummary({ bot: lia }), makeSummary({ bot: nilo })], rooms: [room], maxConcurrent: 2 } : null));
      const off = await subscribeBotEvents();
      await vi.waitFor(() => expect(useBots.getState().rooms).toHaveLength(1));
      const finished = { type: 'delegation_finished', delegationId: 'd1', fromBotId: 'lia', toBotId: 'nilo', parentTaskId: 't-lia', roomId: room.id, status: 'done', askedUser: false };
      transport.handler?.({ payload: { ...finished, returnToMe: true } });
      expect(notify).not.toHaveBeenCalled();
      transport.handler?.({ payload: { ...finished, returnToMe: false } });
      expect(notify).toHaveBeenCalledTimes(1);
      off();
      transport.invoke.mockReset().mockResolvedValue(null);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });
  });

  describe('papeles y configuración cooperativa', () => {
    it('la ficha enseña el papel Especialista/Apoyo en Equipo, y en Ajustes el switch Sin sesgo y el atajo discreto al Líder', () => {
      const teamOut = renderToStaticMarkup(
        <BotRoomInspector room={room} roomThread={null} allBots={[lia, nilo, uma]} initialTab="team" onAskLeader={() => undefined} onJumpToBot={() => undefined} onOpenArtifact={() => undefined} onDeleted={() => undefined} onClose={() => undefined} />,
      );
      expect(teamOut).not.toContain('Configurar con asistente');
      expect(teamOut).not.toContain('Bot de entrada');
      // El atajo al Líder no compite en la cabecera.
      expect(teamOut).not.toContain('Pedir cambios al Líder');
      expect(teamOut).toContain('role="radiogroup" aria-label="Papel de Lía"');
      expect(teamOut).toContain('role="radiogroup" aria-label="Papel de Uma"');
      expect(teamOut).toContain('role="radiogroup" aria-label="Papel de Nilo"');
      expect(teamOut.match(/data-tone="blind"/g)).toHaveLength(1);
      expect(teamOut.match(/data-tone="support"/g)).toHaveLength(1);

      const settingsOut = renderToStaticMarkup(
        <BotRoomInspector room={room} roomThread={null} allBots={[lia, nilo, uma]} initialTab="settings" onAskLeader={() => undefined} onJumpToBot={() => undefined} onOpenArtifact={() => undefined} onDeleted={() => undefined} onClose={() => undefined} />,
      );
      expect(settingsOut).toContain('role="switch" aria-checked="true" aria-label="Sin sesgo para Uma"');
      expect(settingsOut).toContain('role="switch" aria-checked="false" aria-label="Sin sesgo para Lía"');
      expect(settingsOut).toContain('Evalúa solo con tu encargo');
      expect(settingsOut).toContain('Pedir cambios al Líder');
    });

    it('la configuración conserva el Líder de la sala (modelo, apariencia y nombre), limpia los papeles de quien sale y acota el límite de delegaciones', () => {
      expect(roomConfig(room, { name: 'Otro nombre' })).toEqual({
        name: 'Otro nombre',
        description: 'Informes breves',
        folders: [],
        mode: 'team',
        memberIds: ['lia', 'uma', 'nilo'],
        supportIds: ['nilo'],
        blindIds: ['uma'],
        leader: null,
        leaderAppearance: null,
        leaderName: null,
        dynamics: 'Lía redacta y pasa a Uma; si falta rigor, Uma devuelve a Lía.',
        maxHandoffs: 10,
      });
      const leader = { agent: 'codex' as const, model: 'gpt-6-luna', effort: 'high' };
      const customAvatar: Avatar = { v: 1, shape: 'clover', color: 'lagoon', detail: 'tuft' };
      expect(roomConfig({ ...room, leader, leaderAppearance: customAvatar, leaderName: 'Capitana' })).toMatchObject({
        leader,
        leaderAppearance: customAvatar,
        leaderName: 'Capitana',
      });
      expect(roomConfig(room, { leader, leaderAppearance: customAvatar, leaderName: '  Capitana  ' })).toMatchObject({
        leader,
        leaderAppearance: customAvatar,
        leaderName: 'Capitana',
      });
      expect(roomConfig({ ...room, leaderName: 'Capitana' }, { leaderName: '   ' }).leaderName).toBeNull();
      expect(roomConfig({ ...room, leader }, { leader: { ...leader, model: '  ' } }).leader).toBeNull();
      expect(roomConfig({ ...room, leader }, { leader: null }).leader).toBeNull();
      expect(roomConfig(room, { memberIds: ['lia', 'nilo'] })).toMatchObject({ memberIds: ['lia', 'nilo'], supportIds: ['nilo'], blindIds: [] });
      expect(roomConfig(room, { maxHandoffs: 99 }).maxHandoffs).toBe(20);
      expect(roomConfig(room, { maxHandoffs: 1 }).maxHandoffs).toBe(2);
      expect(roomConfig(room, { name: '  ' }).name).toBe('Equipo');
    });

    it('en el modo libre, los de apoyo no responden por omisión ni a @todos', () => {
      const free: BotRoom = { ...room, mode: 'free', memberIds: ['nilo', 'lia', 'uma'] };
      const composer = (text = '') => withState({ roomDrafts: { [room.id]: { text, files: [], recipientBotId: null } } }, () => renderToStaticMarkup(
        <BotRoomThread room={free} roomThread={{ room: free, messages: [said({ botId: 'nilo', taskId: 't-nilo' })], delegations: [], live: {} }} allBots={[lia, nilo, uma]} liveMap={{}} inspector={false}
          onInspector={() => undefined} onJumpToBot={() => undefined} onOpenArtifact={() => undefined} onBack={() => undefined} />,
      ));
      expect(composer()).toContain('Para: @Lía');
      expect(composer('@todos ¿qué opináis?')).toContain('Para: @todos (2)');
      expect(composer('@Nilo ¿lo ves?')).toContain('Para: @Nilo');
    });

    it('en modo Equipo, @Bot y el selector tienen prioridad sobre el Líder y soportan tildes, mayúsculas, espacios y autocompletado', () => {
      const comp = makeBot({ id: 'comp', name: 'Comparador' });
      const juez = makeBot({ id: 'juez', name: 'Juez' });
      const juezNorte = makeBot({ id: 'jn', name: 'Juez Norte' });
      const alvaro = makeBot({ id: 'alv', name: 'Álvaro' });
      const members = [comp, juez, juezNorte, alvaro];
      const teamRoom: BotRoom = { ...room, id: 'room-mentions', mode: 'team', memberIds: members.map((m) => m.id), supportIds: [], blindIds: [] };

      // Sin mención ni selector en modo Equipo: responde el Líder.
      const toLeader = roomTarget({ text: 'Prepara una comparativa', members, principals: members, team: true, chosen: null, lastSpeaker: 'comp' });
      expect(toLeader).toMatchObject({ toLeader: true, recipientId: null, all: false, mentioned: [], label: 'Para: Líder' });

      // Mención explícita `@Juez revisa esto` en modo Equipo: ejecuta a Juez y NO al Líder, incluso si otro bot está elegido.
      const toJuez = roomTarget({ text: '@Juez revisa esto', members, principals: members, team: true, chosen: 'comp', lastSpeaker: 'comp' });
      expect(toJuez.toLeader).toBe(false);
      expect(toJuez.mentioned.map((b) => b.id)).toEqual(['juez']);
      expect(toJuez.recipientId).toBeNull();
      expect(toJuez.label).toBe('Para: @Juez');

      // Mayúsculas, tildes, espacios múltiples, nombres compuestos y autocompletado `@`.
      expect(extractMentionedBots('@JUEZ revisa', members).bots.map((b) => b.id)).toEqual(['juez']);
      expect(extractMentionedBots('@juez  norte y @Juez', members).bots.map((b) => b.id)).toEqual(['jn', 'juez']);
      expect(extractMentionedBots('@ALVARO y @álvaro', members).bots.map((b) => b.id)).toEqual(['alv']);
      expect(extractMentionedBots('correo@juez.es @Jueza', members).bots).toEqual([]);
      const auto = filterMentionOptions(members, 'norte', true).find((o) => o.kind === 'bot');
      expect(auto?.insert).toBe('@Juez Norte ');
      expect(extractMentionedBots(`${auto!.insert}revisa esto`, members).bots.map((b) => b.id)).toEqual(['jn']);

      // Selector inferior en modo Equipo: elegir a Juez no se sobrescribe por el modo Equipo.
      const chosenJuez = roomTarget({ text: 'revisa esto', members, principals: members, team: true, chosen: 'juez', lastSpeaker: 'comp' });
      expect(chosenJuez).toMatchObject({ toLeader: false, recipientId: 'juez', label: 'Para: @Juez' });

      // Render del compositor en sala en modo Equipo: coherente con Líder, mención explícita y selector.
      const renderComposer = (text: string, recipientBotId: string | null = null) =>
        withState({ roomDrafts: { [teamRoom.id]: { text, files: [], recipientBotId } } }, () => renderToStaticMarkup(
          <BotRoomThread room={teamRoom} roomThread={{ room: teamRoom, messages: [], delegations: [], live: {} }} allBots={members} liveMap={{}} inspector={false}
            onInspector={() => undefined} onJumpToBot={() => undefined} onOpenArtifact={() => undefined} onBack={() => undefined} />,
        ));
      expect(renderComposer('')).toContain('Para: Líder');
      expect(renderComposer('')).toContain('Escribe al Líder o menciona @bot…');
      const mentionedHtml = renderComposer('@Juez revisa esto', null);
      expect(mentionedHtml).toContain('Para: @Juez');
      expect(mentionedHtml).toContain('data-explicit="true"');
      expect(mentionedHtml).not.toContain('Para: Líder');
      const selectedHtml = renderComposer('revisa esto', 'juez');
      expect(selectedHtml).toContain('Para: @Juez');
      expect(selectedHtml).not.toContain('Para: Líder');
    });
  });

  describe('asistente de equipos', () => {
    const plan: TeamPlan = {
      name: 'Investigación',
      context: 'Informes breves con fuentes.',
      mode: 'team',
      dynamics: 'Lía redacta la propuesta y la pasa a Contraste; si faltan pruebas, Contraste la devuelve a Lía para corregir.',
      maxHandoffs: 10,
      bots: [
        { id: 'lia', name: 'Lía', support: false, blind: false, specialty: 'Redacción', soul: 'Escribe claro.', avatar: lia.avatar, action: 'keep' },
        { id: null, name: 'Contraste', support: false, blind: true, specialty: 'Verificación', soul: 'Busca fallos.', avatar: nilo.avatar, action: 'create' },
        { id: 'nilo', name: 'Nilo', support: true, blind: false, specialty: 'Pruebas', soul: 'Comprueba cálculos.', avatar: nilo.avatar, action: 'update' },
      ],
      leaving: ['Uma'],
    };
    const note = (patch: Partial<TeamMessage> = {}): TeamMessage => ({ id: 'a1', role: 'assistant', content: 'Este es el equipo.', status: 'done', error: null, createdAt: 2, plan: null, planError: null, ...patch });
    const mine = note({ id: 'u1', role: 'user', content: 'Un equipo de investigación', createdAt: 1 });
    const chat = (patch: Partial<TeamAssistant> = {}): TeamAssistant => ({ roomId: null, loaded: true, messages: [], live: null, appliedMessageId: null, sending: null, ...patch });
    const haiku = { agent: 'claude' as const, model: 'haiku', effort: 'medium' };
    const catalogs = { claude: { models: [{ id: 'haiku', label: 'Haiku 5.5', isDefault: true, efforts: ['medium'], defaultEffort: 'medium' }] }, codex: { models: [] } };
    const view = (assistant: TeamAssistant, bots = [lia, nilo]) => {
      const store = useStore.getInitialState();
      const before = store.catalogs;
      store.catalogs = catalogs as never;
      try {
        return withState({ assistant }, () => renderToStaticMarkup(<BotRoomAssistant allBots={bots} onManual={() => undefined} onClose={() => undefined} />));
      } finally { store.catalogs = before; }
    };

    it('abre con una pregunta directa, ideas para empezar y el formulario como alternativa discreta', () => {
      const out = view(chat());
      expect(out).toContain('Nuevo equipo');
      expect(out).toContain('¿Qué equipo necesitas?');
      expect(out.match(/class="ba-idea"/g)).toHaveLength(3);
      expect(out).toContain('Configurar manualmente');
      expect(out).toContain('Haiku 5.5');
      expect(out).not.toContain('Empezar de cero');
      // El formulario necesita dos bots; el asistente crea los que falten.
      expect(view(chat(), [])).not.toContain('Configurar manualmente');
      expect(out).toContain('Soy el Líder del equipo.');
    });

    it('mientras piensa hay una sola cabecera del Líder, con su hora y sin hueco vacío encima', () => {
      const heads = (out: string) => (out.match(/room-sender-name/g) ?? []).length;
      const running = note({ id: 'a2', content: '', status: 'running', createdAt: 3 });
      const live = { runId: 'r', messageId: 'a2', items: [] };
      // Recién enviado, sin respuesta del motor todavía.
      const sent = view(chat({ sending: 'Hola' }));
      expect(heads(sent)).toBe(1);
      expect(sent).toContain('Pensando…');
      // El hilo guardado ya trae el mensaje vacío del turno, con o sin el aviso de que ha arrancado.
      for (const state of [{ messages: [mine, running], live }, { messages: [mine, running], sending: 'Hola' }]) {
        const out = view(chat(state));
        expect(heads(out)).toBe(1);
        expect(out.match(/Pensando…/g)).toHaveLength(1);
        expect(out).not.toMatch(/data-role="bot"/);
      }
      expect(view(chat({ messages: [mine, running], live })).match(/room-sender-time/g)).toHaveLength(1);
      // Al escribir sigue siendo la misma fila; los turnos anteriores conservan la suya.
      const writing = view(chat({ messages: [mine, note(), { ...mine, id: 'u2' }, running], live: { ...live, items: [{ id: 't', kind: 'text', status: 'running', text: 'Voy con ello' }] as never } }));
      expect(heads(writing)).toBe(2);
      expect(writing).toContain('Voy con ello');
      expect(writing).not.toContain('Pensando…');
      // Un turno detenido no desaparece del hilo.
      expect(heads(view(chat({ messages: [mine, note({ content: '', status: 'cancelled' })] })))).toBe(1);
    });

    it('la propuesta cooperativa se enseña entera antes de aplicarla: bots, apoyo, sin sesgo, dinámica y quién sale', () => {
      const out = view(chat({ messages: [mine, note({ plan })] }));
      const text = out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      expect(text).toContain('Un equipo de investigación');
      expect(text).toContain('Este es el equipo.');
      expect(text).toContain('Investigación');
      expect(text).toContain('Informes breves con fuentes.');
      expect(out.match(/data-action="(\w+)"/g)).toEqual(['data-action="keep"', 'data-action="create"', 'data-action="update"']);
      expect(text).toMatch(/Contraste Nuevo/);
      expect(text).toMatch(/Nilo Cambia/);
      expect(text).not.toContain('Entrada');
      expect(text).toContain('Sin sesgo');
      expect(text.match(/Apoyo/g)).toHaveLength(1);
      expect(text).toContain('Busca fallos.');
      expect(text).toContain('Cómo trabajarán');
      expect(text).toContain('Contraste la devuelve a Lía');
      expect(text).toContain('Hasta 10 delegaciones');
      // Instrucciones y dinámica están a un clic: la propuesta se lee de un vistazo.
      expect(out).not.toMatch(/<details[^>]*\sopen/);
      expect(text).toContain('Pedir cambios');
      expect(text).toContain('Uma sale de la sala. El bot no se borra.');
      expect(text).toContain('Sus instrucciones cambian también fuera de esta sala');
      expect(text).toContain('Aplicar equipo');
      expect(text).toContain('Empezar de cero');
      // Lo que no se ha elegido aquí también se dice: con qué modelo y permiso nacen los bots.
      expect(text).toContain('Haiku 5.5');
      expect(text).toContain('Su espacio');
    });

    it('en una sala que ya existe, el Líder propone cambios en el hilo de la sala, y lo aplicado no se vuelve a ofrecer', () => {
      const thread = (appliedMessageId: string | null) => {
        const store = useStore.getInitialState();
        const before = store.catalogs;
        store.catalogs = catalogs as never;
        try {
          return withState({ selectedRoom: room.id, leaderLive: null }, () => renderToStaticMarkup(
            <BotRoomThread room={room} roomThread={{ room, messages: [], delegations: [], live: {}, leader: { messages: [mine, note({ plan })], live: null, appliedMessageId } }}
              allBots={[lia, nilo, uma]} liveMap={{}} inspector={false}
              onInspector={() => undefined} onJumpToBot={() => undefined} onOpenArtifact={() => undefined} onBack={() => undefined} />,
          ));
        } finally { store.catalogs = before; }
      };
      const shown = thread(null);
      const text = shown.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      expect(text).toContain('Un equipo de investigación');
      expect(text).toContain('Líder');
      expect(text).toContain('Este es el equipo.');
      expect(shown).toContain('Aplicar cambios');
      expect(shown).not.toContain('Aplicar equipo');
      const applied = thread('a1');
      expect(applied).toContain('Aplicado');
      expect(applied).not.toContain('Aplicar cambios');
    });

    it('mientras escribe no enseña el bloque técnico: dice que está preparando el equipo', () => {
      const writing = (text: string) => view(chat({ messages: [mine], live: { runId: 'run-a', messageId: 'a1', items: [{ id: 't', kind: 'text', status: 'running', text }] } }));
      expect(writing('¿Para quién son los infor')).toContain('¿Para quién son los infor');
      for (const text of ['Aquí va.\n```duo', 'Aquí va.\n```duovra-team\n{"name":"Inv']) {
        const out = writing(text);
        expect(out).toContain('Aquí va.');
        expect(out).not.toContain('duo');
        expect(out).not.toContain('&quot;name');
      }
      expect(writing('Aquí va.\n```duovra-team\n{"name":"Inv')).toContain('Preparando el equipo…');
      const leader = writing('Aquí va.\n```duovra-leader\n{"action":"propose_team"');
      expect(leader).toContain('Aquí va.');
      expect(leader).not.toContain('duovra-leader');
      expect(leader).toContain('Preparando el equipo…');
      expect(writing('')).toContain('Pensando…');
      expect(writing('')).toContain('Detener');
    });

    it('un error o una propuesta que no se puede aplicar dicen qué pasa y cómo seguir', () => {
      const wrong = view(chat({ messages: [mine, note({ planError: 'Una sala necesita al menos un bot principal.' })] }));
      expect(wrong).toContain('Una sala necesita al menos un bot principal.');
      expect(wrong).toContain('Pedir que lo corrija');
      expect(wrong).not.toContain('Aplicar equipo');
      const failed = view(chat({ messages: [mine, note({ content: '', status: 'error', error: 'fetch failed' })] }));
      expect(failed).toContain('Hubo un problema temporal de conexión');
      expect(failed).toContain('Reintentar');
    });

    describe('conversación y aplicación', () => {
      let off: (() => void) | null = null;
      const emit = (payload: unknown) => transport.handler?.({ payload });
      const calls = (command: string) => transport.invoke.mock.calls.filter(([c]) => c === command).map((c) => (c as unknown[])[1]);
      let server: { messages: TeamMessage[]; live: unknown; appliedMessageId: string | null };

      beforeEach(async () => {
        vi.stubGlobal('window', globalThis);
        vi.stubGlobal('requestAnimationFrame', (run: () => void) => { run(); return 1; });
        vi.stubGlobal('cancelAnimationFrame', () => undefined);
        server = { messages: [], live: null, appliedMessageId: null };
        transport.invoke.mockReset().mockImplementation(async (command) => {
          if (command === 'bots_list') return { bots: [makeSummary({ bot: lia })], rooms: [room], maxConcurrent: 2 };
          if (command === 'bot_team_assistant_apply') return room.id;
          if (command === 'bot_team_assistant_get' || command === 'bot_team_assistant_send') return structuredClone(server);
          return null;
        });
        off = await subscribeBotEvents();
        await vi.waitFor(() => expect(useBots.getState().rooms).toHaveLength(1));
      });
      afterEach(() => {
        off?.();
        useBots.setState({ assistant: null });
        transport.invoke.mockReset().mockResolvedValue(null);
        vi.unstubAllGlobals();
      });

      it('lo que escribe se sigue en directo y la propuesta llega al terminar', async () => {
        useBots.getState().openAssistant(null);
        await vi.waitFor(() => expect(useBots.getState().assistant?.loaded).toBe(true));
        // El turno empieza, y hasta escribe, antes de que responda la orden de enviar.
        server = { messages: [mine], live: { runId: 'run-a', messageId: 'a1', items: [] }, appliedMessageId: null };
        const sent = useBots.getState().askAssistant('Un equipo de investigación', haiku);
        expect(useBots.getState().assistant?.sending).toBe('Un equipo de investigación');
        emit({ type: 'assistantStarted', roomId: null, runId: 'run-a', messageId: 'a1' });
        emit({ type: 'delta', runId: 'run-a', itemId: 't', kind: 'text', delta: 'Este es ' });
        expect(await sent).toBe(true);
        emit({ type: 'delta', runId: 'run-a', itemId: 't', kind: 'text', delta: 'el equipo.' });
        expect(useBots.getState().assistant).toMatchObject({ sending: null, live: { runId: 'run-a', items: [{ text: 'Este es el equipo.' }] } });
        expect(calls('bot_team_assistant_send')).toEqual([{ roomId: null, text: 'Un equipo de investigación', model: haiku }]);

        server = { messages: [mine, note({ plan })], live: null, appliedMessageId: null };
        emit({ type: 'assistantChanged' });
        await vi.waitFor(() => expect(useBots.getState().assistant?.live).toBeNull());
        expect(useBots.getState().assistant?.messages.at(-1)?.plan?.name).toBe('Investigación');
        // Nada de esto aparece como trabajo de un bot.
        expect(useBots.getState().live).toEqual({});
      });

      it('aplicar la propuesta abre la sala lista, y un fallo deja la conversación donde estaba', async () => {
        useBots.setState({ assistant: chat({ messages: [mine, note({ plan })] }) });
        transport.invoke.mockImplementationOnce(async () => { throw 'Este equipo ya está aplicado.'; });
        expect(await useBots.getState().applyTeam('a1', haiku)).toBe(false);
        expect(useBots.getState().assistant?.messages).toHaveLength(2);

        expect(await useBots.getState().applyTeam('a1', haiku)).toBe(true);
        expect(calls('bot_team_assistant_apply').at(-1)).toEqual({ roomId: null, messageId: 'a1', model: haiku });
        expect(useBots.getState()).toMatchObject({ assistant: null, selectedRoom: room.id, selected: null });
        expect(useBots.getState().rooms).toHaveLength(1);
      });

      it('un mensaje que no se pudo enviar no se pierde, y abrir otra cosa cierra el asistente', async () => {
        useBots.setState({ assistant: chat() });
        transport.invoke.mockImplementationOnce(async () => { throw 'Elige un modelo para el bot.'; });
        expect(await useBots.getState().askAssistant('hola', haiku)).toBe(false);
        expect(useBots.getState().assistant).toMatchObject({ sending: null, messages: [] });
        useBots.getState().select('lia');
        expect(useBots.getState().assistant).toBeNull();
        // Una respuesta que llega tarde no lo vuelve a abrir.
        useBots.getState().openAssistant(room.id);
        useBots.getState().closeAssistant();
        await Promise.resolve();
        await Promise.resolve();
        expect(useBots.getState().assistant).toBeNull();
      });
    });
  });
});

describe('Bloque B: Líder con identidad Buddy, chat minimalista y arreglos visuales', () => {
  const investigador = makeBot({
    id: 'inv',
    conversationId: 'conv-inv',
    name: 'Investigador',
    role: 'Búsqueda y análisis',
    avatar: { v: 1, shape: 'arch', color: 'jade', detail: 'antenna' },
  });
  const comparador = makeBot({
    id: 'comp',
    conversationId: 'conv-comp',
    name: 'Comparador',
    role: 'Síntesis comparativa',
    avatar: { v: 1, shape: 'pebble', color: 'coral', detail: 'cheeks' },
  });
  const juez = makeBot({
    id: 'juez',
    conversationId: 'conv-juez',
    name: 'Juez',
    role: 'Revisor independiente',
    avatar: { v: 1, shape: 'capsule', color: 'mustard', detail: 'freckles' },
  });
  const customLeaderAvatar: Avatar = { v: 1, shape: 'clover', color: 'lagoon', detail: 'tuft' };
  const makeRoom = (patch: Partial<BotRoom> = {}): BotRoom => ({
    id: 'room-bloque-b',
    name: 'Departamento de Arquitectura y Estrategia',
    description: 'Decisiones técnicas con criterio.',
    mode: 'team',
    leader: { agent: 'codex', model: 'gpt-6-luna', effort: 'high' },
    leaderAppearance: customLeaderAvatar,
    leaderName: null,
    dynamics: 'Investigador recopila, Comparador contrasta y Juez revisa.',
    maxHandoffs: 10,
    blindIds: ['juez'],
    memberIds: ['inv', 'comp', 'juez'],
    createdAt: 1000,
    updatedAt: 2000,
    lastMessage: null,
    ...patch,
  });
  const withState = <T,>(patch: Partial<ReturnType<typeof useBots.getState>>, render: () => T): T => {
    const initial = useBots.getInitialState();
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, initial[k as keyof typeof initial]]));
    Object.assign(initial, patch);
    try { return render(); } finally { Object.assign(initial, before); }
  };

  it('asigna apariencia determinista al Líder si falta, respeta la persistida y calcula su estado real', () => {
    const legacyA = defaultLeaderAvatar('sala-legacy-1');
    const legacyA2 = defaultLeaderAvatar('sala-legacy-1');
    expect(legacyA).toEqual(legacyA2);
    expect(BUDDY_SHAPES).toContain(legacyA.shape);
    expect(BUDDY_COLORS[legacyA.color]).toBeTruthy();
    expect(BUDDY_DETAILS).toContain(legacyA.detail);
    expect(defaultLeaderAvatar('')).toEqual(DEFAULT_LEADER_AVATAR);

    const legacyRoom = makeRoom({ id: 'sala-legacy-1', leaderAppearance: null, leaderName: null });
    expect(leaderAvatar(legacyRoom)).toEqual(legacyA);
    expect(leaderDisplayName(legacyRoom)).toBe('Líder');

    const persistedRoom = makeRoom({ leaderAppearance: customLeaderAvatar, leaderName: 'Directora' });
    expect(leaderAvatar(persistedRoom)).toEqual(customLeaderAvatar);
    expect(leaderDisplayName(persistedRoom)).toBe('Directora');

    const baseRun: BotRoomTeamRun = {
      id: 'run-mood',
      roomId: persistedRoom.id,
      prompt: 'Compara',
      attachments: [],
      currentBotId: 'inv',
      previousBotId: null,
      currentInstruction: null,
      handoffCount: 1,
      maxHandoffs: 10,
      botAttempts: {},
      turns: [],
      state: 'running',
      pauseReason: null,
      activeTaskId: 't-inv',
      createdAt: 10,
      finishedAt: null,
    };
    expect(leaderMood({})).toBe('idle');
    expect(leaderMood({ leaderLive: { items: [] } })).toBe('working');
    expect(leaderMood({ teamRun: baseRun })).toBe('working');
    expect(leaderMood({ teamRun: { ...baseRun, state: 'paused', pauseReason: 'question' } })).toBe('waiting');
    expect(leaderMood({ needs: 'inv' })).toBe('waiting');
    expect(leaderMood({ teamRun: { ...baseRun, state: 'failed', finishedAt: 50 } })).toBe('error');
    expect(leaderMood({
      teamRun: { ...baseRun, state: 'failed', finishedAt: 50 },
      messages: [{ id: 'u2', roomId: persistedRoom.id, senderKind: 'user', botId: null, taskId: null, content: 'Seguimos', mentions: [], artifacts: [], createdAt: 60 }],
    })).toBe('idle');
    expect(leaderMood({
      leaderMessages: [{ id: 'e1', role: 'assistant', content: '', status: 'error', error: 'fallo', createdAt: 10, plan: null, planError: null }],
    })).toBe('error');
  });

  it('renderiza al Líder con <Buddy> (y sin <Sparkles>) en cabecera, mensajes, compositor, inspector, barra lateral y BotRoomAssistant', () => {
    const room = makeRoom({
      leaderName: 'Directora',
      lastMessage: {
        senderKind: 'leader',
        botId: 'leader',
        content: 'Veredicto final listo con comparativa.',
        createdAt: 3000,
      },
    });
    const leaderMsg: TeamMessage = {
      id: 'lead-final',
      seq: 3,
      role: 'assistant',
      action: 'complete',
      content: 'Veredicto final listo con comparativa.',
      status: 'done',
      error: null,
      createdAt: 3000,
      plan: null,
      planError: null,
      runId: 'run-42',
      artifacts: [{ botId: 'comp', path: 'entregas/comparativa.md', size: 120, modifiedAt: 2900 }],
    };

    // 1. Cabecera de sala, cabecera de mensaje del Líder y selector de destinatario del compositor.
    const threadHtml = renderToStaticMarkup(
      <BotRoomThread
        room={room}
        roomThread={{ room, messages: [], delegations: [], live: {}, leader: { messages: [leaderMsg], live: null, appliedMessageId: null } }}
        allBots={[investigador, comparador, juez]}
        liveMap={{}}
        inspector={false}
        onInspector={() => undefined}
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onBack={() => undefined}
      />,
    );
    expect(threadHtml).not.toContain('lucide-sparkles');
    expect(threadHtml).toMatch(/<span class="room-avatar-stack"><span class="room-avatar-item room-avatar-leader" data-leader="true" aria-label="Directora · Líder del equipo"/);
    expect(threadHtml).toContain('data-shape="clover"');
    expect(threadHtml).toContain('room-leader-avatar');
    expect(threadHtml).toContain('Para: Directora');
    expect(threadHtml).toContain('room-target-avatar');
    expect(threadHtml).toContain('comparativa.md');

    // 2. Inspector de sala: AvatarStack con el Líder primero en cabecera y atajo discreto «Pedir cambios al Líder» en Ajustes (sin competir en cabecera).
    const inspectorTeamHtml = renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={null}
        allBots={[investigador, comparador, juez]}
        initialTab="team"
        onAskLeader={() => undefined}
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(inspectorTeamHtml).not.toContain('lucide-sparkles');
    expect(inspectorTeamHtml).toMatch(/<span class="room-avatar-stack"><span class="room-avatar-item room-avatar-leader" data-leader="true"/);
    expect(inspectorTeamHtml).not.toContain('Pedir cambios al Líder');

    const inspectorSettingsHtml = renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={null}
        allBots={[investigador, comparador, juez]}
        initialTab="settings"
        onAskLeader={() => undefined}
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(inspectorSettingsHtml).not.toContain('lucide-sparkles');
    expect(inspectorSettingsHtml).toContain('Pedir cambios al Líder');

    // 3. Barra lateral izquierda (`RoomRow`): Líder primero en AvatarStack y vista previa `lastMessage` del Líder.
    const botById = new Map([investigador, comparador, juez].map((b) => [b.id, b]));
    const rowHtml = renderToStaticMarkup(
      <RoomRow
        room={room}
        botById={botById}
        current={false}
        needs={null}
        leaderMood="working"
        onPick={() => undefined}
      />,
    );
    expect(rowHtml).not.toContain('lucide-sparkles');
    expect(rowHtml).toMatch(/<span class="room-avatar-stack"><span class="room-avatar-item room-avatar-leader" data-leader="true"/);
    expect(rowHtml).toContain('data-mood="working"');
    expect(rowHtml).toContain('Directora: Veredicto final listo con comparativa.');

    const defaultLeaderRow = renderToStaticMarkup(
      <RoomRow
        room={{ ...room, leaderName: null }}
        botById={botById}
        current={false}
        needs={null}
        onPick={() => undefined}
      />,
    );
    expect(defaultLeaderRow).toContain('Líder: Veredicto final listo con comparativa.');

    // 4. BotRoomAssistant: cabecera `.ba-title-avatar` con `<Buddy>` y mensajes con `LeaderSender`, sin `.ba-title-ico` ni `<Sparkles>`.
    const assistantState: TeamAssistant = {
      roomId: null,
      loaded: true,
      messages: [
        { id: 'u1', seq: 1, role: 'user', content: 'Quiero un equipo técnico', status: 'done', error: null, createdAt: 10, plan: null, planError: null },
        { id: 'a1', seq: 2, role: 'assistant', action: 'reply', content: '¿Qué entregables necesitas?', status: 'done', error: null, createdAt: 20, plan: null, planError: null },
      ],
      live: null,
      appliedMessageId: null,
      sending: null,
    };
    const assistantHtml = withState({ assistant: assistantState }, () =>
      renderToStaticMarkup(<BotRoomAssistant allBots={[investigador, comparador]} onManual={() => undefined} onClose={() => undefined} />),
    );
    expect(assistantHtml).not.toContain('lucide-sparkles');
    expect(assistantHtml).not.toContain('ba-title-ico');
    expect(assistantHtml).toContain('ba-title-avatar');
    expect(assistantHtml).toContain('room-leader-avatar');
    expect(assistantHtml).toContain('<time');
  });

  it('mantiene el hilo en modo Equipo minimalista: filtra dispatch y cabeceras vacías, sin tarjetas ni acordeones, con burbuja optimista y pre-creación unificada', () => {
    const room = makeRoom();
    const userMsg: BotRoomMessage = {
      id: 'm-user',
      roomId: room.id,
      senderKind: 'user',
      botId: null,
      taskId: null,
      content: 'Analiza las opciones de caché',
      mentions: [],
      artifacts: [],
      createdAt: 2000,
    };
    const directMentionReply: BotRoomMessage = {
      id: 'm-direct',
      roomId: room.id,
      senderKind: 'bot',
      botId: 'juez',
      taskId: 't-direct',
      content: 'Respuesta directa de @Juez.',
      mentions: [],
      artifacts: [],
      createdAt: 2500,
    };
    const leaderMessages: TeamMessage[] = [
      { id: 'pre-user', seq: 1, role: 'user', content: 'Crea el equipo de arquitectura', status: 'done', error: null, createdAt: 1000, plan: null, planError: null },
      { id: 'seq-dispatch', seq: 2, role: 'assistant', action: 'dispatch', content: 'Encargo interno a Investigador', status: 'done', error: null, createdAt: 2001, plan: null, planError: null },
      { id: 'seq-04-empty', seq: 4, role: 'assistant', action: 'reply', content: '   ', status: 'done', error: null, createdAt: 2002, plan: null, planError: null },
      {
        id: 'seq-final',
        seq: 5,
        role: 'assistant',
        action: 'complete',
        content: 'Recomendación final: usa caché híbrida.',
        status: 'done',
        error: null,
        createdAt: 3000,
        plan: null,
        planError: null,
        runId: 'run-9',
        artifacts: [{ botId: 'inv', path: 'entregas/informe.md', size: 80, modifiedAt: 2990 }],
      },
    ];

    const out = withState({ roomSending: { [room.id]: { text: 'Siguiente pregunta', files: ['C:/docs/spec.md'], at: 3500 } } }, () =>
      renderToStaticMarkup(
        <BotRoomThread
          room={room}
          roomThread={{
            room,
            messages: [userMsg, directMentionReply],
            delegations: [],
            live: {},
            turns: [{ taskId: 't-direct', botId: 'juez', messageId: 'm1', items: [{ id: 'r1', kind: 'tool', tool: 'Read', status: 'completed', input: { file_path: 'a.md' } }] }],
            leader: { messages: leaderMessages, live: null, appliedMessageId: null },
          }}
          allBots={[investigador, comparador, juez]}
          liveMap={{}}
          inspector={false}
          onInspector={() => undefined}
          onJumpToBot={() => undefined}
          onOpenArtifact={() => undefined}
          onBack={() => undefined}
        />,
      ),
    );

    // Mensajes reales presentes: pre-creación, usuario, mención directa y entrega final del Líder con archivo.
    expect(out).toContain('Crea el equipo de arquitectura');
    expect(out).toContain('Analiza las opciones de caché');
    expect(out).toContain('Respuesta directa de @Juez.');
    expect(out).toContain('Recomendación final: usa caché híbrida.');
    expect(out).toContain('informe.md');
    // Mensajes internos, cabeceras vacías, tarjetas y acordeones nunca aparecen en modo Equipo.
    expect(out).not.toContain('Encargo interno a Investigador');
    expect(out.match(/room-leader-msg/g)).toHaveLength(1);
    expect(out).not.toContain('work-steps');
    expect(out).not.toContain('<details');
    expect(out).not.toContain('wf-line');
    // Burbuja optimista `.bt-sending` en lugar del texto plano «Enviando a la sala…».
    expect(out).toContain('bt-sending');
    expect(out).toContain('Siguiente pregunta');
    expect(out).toContain('spec.md');
    expect(out).not.toContain('Enviando a la sala…');
    // Pre-creación del usuario unificada con `<time>` igual que RoomBubble.
    const preIndex = out.indexOf('Crea el equipo de arquitectura');
    const nextEntry = out.indexOf('Analiza las opciones de caché');
    expect(out.slice(preIndex, nextEntry)).toContain('<time');
  });

  it('muestra una única línea discreta de progreso con el actor actual y Detener, desaparece al terminar y conserva Approval y TaskPause', () => {
    const room = makeRoom();
    const baseRun: BotRoomTeamRun = {
      id: 'run-live',
      roomId: room.id,
      prompt: 'Investiga y compara',
      attachments: [],
      currentBotId: 'inv',
      previousBotId: null,
      currentInstruction: 'Investiga fuentes',
      handoffCount: 1,
      maxHandoffs: 10,
      botAttempts: { inv: 1 },
      turns: [],
      state: 'running',
      pauseReason: null,
      activeTaskId: 't-inv',
      createdAt: 100,
      finishedAt: null,
    };
    const renderRun = (
      teamRun: BotRoomTeamRun | null,
      liveMap: Record<string, BotLive> = {},
      summaries: BotSummary[] = [],
      leaderLive: { runId: string; messageId: string; items: [] } | null = null,
    ) => withState({ selectedRoom: room.id, bots: summaries, leaderLive }, () =>
      renderToStaticMarkup(
        <BotRoomThread
          room={room}
          roomThread={{
            room,
            messages: [{ id: 'u1', roomId: room.id, senderKind: 'user', botId: null, taskId: null, content: 'Haz la comparativa', mentions: [], artifacts: [], createdAt: 100 }],
            delegations: [],
            live: {},
            teamRun,
            leader: {
              messages: teamRun?.state === 'done'
                ? [{ id: 'l1', seq: 2, role: 'assistant', action: 'complete', content: 'Entrega cerrada.', status: 'done', error: null, createdAt: 200, plan: null, planError: null }]
                : [],
              live: null,
              appliedMessageId: null,
            },
          }}
          allBots={[investigador, comparador, juez]}
          liveMap={liveMap}
          inspector={false}
          onInspector={() => undefined}
          onJumpToBot={() => undefined}
          onOpenArtifact={() => undefined}
          onBack={() => undefined}
        />,
      ),
    );

    // 1. Investigador trabajando… (sin triple indicador ni work-steps).
    const invHtml = renderRun(baseRun, {
      inv: { runId: 'r1', messageId: 'm1', taskId: 't-inv', roomId: room.id, items: [{ id: 'w1', kind: 'web_search', status: 'running', query: 'x' }], approvals: {} },
    });
    expect(invHtml).toContain('class="room-progress"');
    expect(invHtml).toContain('Investigador trabajando…');
    expect(invHtml.match(/Detener<\/button>/g)).toHaveLength(1);
    expect(invHtml).toContain('<span class="bt-identity-status">Modo equipo · 3 bots</span>');
    expect(invHtml).not.toContain('room-live-turn');
    expect(invHtml).not.toContain('work-steps');

    // 2. Comparador trabajando… y Juez revisando… y Líder preparando respuesta…
    expect(renderRun({ ...baseRun, currentBotId: 'comp' })).toContain('Comparador trabajando…');
    expect(renderRun({ ...baseRun, currentBotId: 'juez' })).toContain('Juez revisando…');
    expect(renderRun({ ...baseRun, currentBotId: 'leader' }, {}, [], { runId: 'rl', messageId: 'ml', items: [] })).toContain('Líder preparando respuesta…');

    // 3. Al terminar (`done` o `stopped`), la línea de progreso desaparece limpiamente dejando solo usuario + respuesta del Líder.
    const doneHtml = renderRun({ ...baseRun, state: 'done', finishedAt: 200 });
    expect(doneHtml).not.toContain('class="room-progress"');
    expect(doneHtml).not.toContain('Detener</button>');
    expect(doneHtml).toContain('Haz la comparativa');
    expect(doneHtml).toContain('Entrega cerrada.');
    expect(renderRun({ ...baseRun, state: 'stopped', finishedAt: 200 })).not.toContain('class="room-progress"');

    // 4. <Approval> y <TaskPause> siguen visibles en modo Equipo cuando requieren intervención.
    const approval: ApprovalInfo = { agent: 'claude', kind: 'command', command: 'git status', reason: null, options: ['accept', 'decline'] };
    const haltedTask = makeTask({ botId: 'comp', source: `room:${room.id}`, state: 'review', error: 'Fallo controlado' });
    const interventionHtml = renderRun(
      baseRun,
      { inv: { runId: 'r1', messageId: 'm1', taskId: 't-inv', roomId: room.id, items: [], approvals: { 'ap-1': approval } } },
      [makeSummary({ bot: investigador }), makeSummary({ bot: comparador, task: haltedTask }), makeSummary({ bot: juez })],
    );
    expect(interventionHtml).toContain('Solicitud de permiso de Investigador');
    expect(interventionHtml).toContain('git status');
    expect(interventionHtml).toContain('Fallo controlado');
    expect(interventionHtml).toContain('Reintentar');
  });

  it('ordena el timeline de forma determinista ante colisiones de milisegundos y filtra mensajes no visibles del Líder', () => {
    const roomMsg = (id: string, senderKind: BotRoomMessage['senderKind'], createdAt: number): BotRoomMessage => ({
      id,
      roomId: 'room-1',
      senderKind,
      botId: senderKind === 'bot' ? 'inv' : null,
      taskId: null,
      content: id,
      mentions: [],
      artifacts: [],
      createdAt,
    });
    const leaderMsg = (id: string, patch: Partial<TeamMessage>): TeamMessage => ({
      id,
      role: 'assistant',
      content: id,
      status: 'done',
      error: null,
      createdAt: 1000,
      plan: null,
      planError: null,
      ...patch,
    });

    // Colisión exacta de milisegundos (1000 ms): pre-creación del usuario primero, luego mensaje de sala del usuario, luego respuesta del Líder debajo.
    const ordered = roomTimeline(
      [
        roomMsg('u-room', 'user', 1000),
        roomMsg('u-next', 'user', 2000),
      ],
      [
        leaderMsg('l-reply-same-ms', { seq: 3, role: 'assistant', action: 'reply', createdAt: 1000 }),
        leaderMsg('l-pre-user', { seq: 1, role: 'user', createdAt: 1000 }),
        leaderMsg('l-dispatch', { seq: 2, role: 'assistant', action: 'dispatch', createdAt: 1000 }),
        leaderMsg('l-empty', { seq: 4, role: 'assistant', action: 'reply', content: '   ', createdAt: 1500 }),
        leaderMsg('l-second-a', { seq: 6, role: 'assistant', action: 'complete', createdAt: 2000 }),
        leaderMsg('l-second-b', { seq: 5, role: 'assistant', action: 'reply', createdAt: 2000 }),
        leaderMsg('l-streaming', { seq: 7, role: 'assistant', action: 'reply', createdAt: 2500 }),
      ],
      'l-streaming',
    );
    expect(ordered.map((e) => e.key)).toEqual(['l-pre-user', 'u-room', 'l-reply-same-ms', 'u-next', 'l-second-b', 'l-second-a']);
    expect(isVisibleLeaderMessage(leaderMsg('x', { action: 'dispatch', content: 'Interno' }))).toBe(false);
    expect(isVisibleLeaderMessage(leaderMsg('x', { action: 'reply', content: '' }))).toBe(false);
    expect(isVisibleLeaderMessage(leaderMsg('x', { action: 'reply', content: '', status: 'error', error: 'Fallo' }))).toBe(true);
    expect(isVisibleLeaderMessage(leaderMsg('x', { action: 'complete', content: 'Entregado' }))).toBe(true);
  });
});

describe('Bloque C: rediseño del inspector de sala, archivos reales y limpieza de textos/CSS', () => {
  const autor = makeBot({
    id: 'autor',
    conversationId: 'conv-autor',
    name: 'Autor',
    role: 'Redacción técnica',
    avatar: { v: 1, shape: 'arch', color: 'jade', detail: 'antenna' },
  });
  const juez = makeBot({
    id: 'juez',
    conversationId: 'conv-juez',
    name: 'Juez',
    role: 'Revisión independiente',
    avatar: { v: 1, shape: 'capsule', color: 'mustard', detail: 'freckles' },
  });
  const apoyo = makeBot({
    id: 'apoyo',
    conversationId: 'conv-apoyo',
    name: 'Tester',
    role: 'Verificación rápida',
    avatar: { v: 1, shape: 'pebble', color: 'coral', detail: 'none' },
  });
  const makeRoom = (patch: Partial<BotRoom> = {}): BotRoom => ({
    id: 'room-bloque-c',
    name: 'Departamento con un nombre muy largo que nunca debe aplastar el botón de renombrar',
    description: 'Contexto inicial del departamento.',
    mode: 'team',
    leader: { agent: 'codex', model: 'gpt-6-luna', effort: 'high' },
    leaderAppearance: { v: 1, shape: 'clover', color: 'lagoon', detail: 'tuft' },
    leaderName: 'Directora',
    dynamics: 'Autor redacta, Juez revisa sin sesgo y Tester valida datos.',
    maxHandoffs: 12,
    folders: [{ path: 'C:/proyectos/duovra/docs', access: 'read' }],
    memberIds: ['autor', 'juez'],
    supportIds: [],
    blindIds: ['juez'],
    createdAt: 1000,
    updatedAt: 2000,
    lastMessage: null,
    ...patch,
  });
  const withState = <T,>(patch: Partial<ReturnType<typeof useBots.getState>>, render: () => T): T => {
    const initial = useBots.getInitialState();
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, initial[k as keyof typeof initial]]));
    Object.assign(initial, patch);
    try { return render(); } finally { Object.assign(initial, before); }
  };

  it('navega entre las 3 pestañas compactas (Equipo, Ajustes, Archivos) con IconSegmented y respeta accesibilidad sin title', () => {
    const room = makeRoom();
    const renderTab = (initialTab: 'team' | 'settings' | 'files') => renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={null}
        allBots={[autor, juez, apoyo]}
        initialTab={initialTab}
        onAskLeader={() => undefined}
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );

    const teamHtml = renderTab('team');
    expect(teamHtml).toContain('class="bi-seg"');
    expect([...teamHtml.matchAll(/class="bi-seg-label">([^<]+)</g)].map((m) => m[1])).toEqual(['Equipo', 'Ajustes', 'Archivos']);
    const activeTab = (html: string) => html.match(/aria-selected="true".*?class="bi-seg-label">([^<]+)</)?.[1];
    expect(activeTab(teamHtml)).toBe('Equipo');
    // El Líder aparece arriba del todo antes de Miembros; a quién añadir se elige en el menú de «Añadir bot».
    expect(teamHtml.indexOf('Líder de la sala')).toBeLessThan(teamHtml.indexOf('Miembros (2/5)'));
    expect(teamHtml).toContain('Añadir bot');
    // Controles interactivos diferenciados de chips pasivos (Segmented; el switch Sin sesgo vive en Ajustes).
    expect(teamHtml).toContain('role="radiogroup" aria-label="Papel de Autor"');
    expect(teamHtml).not.toContain('room-role-btn');
    expect(teamHtml).not.toContain('room-blind-btn');
    expect(teamHtml).not.toMatch(/\stitle=/);

    const settingsHtml = renderTab('settings');
    expect(activeTab(settingsHtml)).toBe('Ajustes');
    expect(settingsHtml).toContain('role="switch" aria-checked="true" aria-label="Sin sesgo para Juez"');
    expect(settingsHtml).toContain('Modo de sala');
    expect(settingsHtml).toContain('Objetivo y contexto de la sala');
    expect(settingsHtml).toContain('Dinámica del equipo');
    expect(settingsHtml).toContain('Delegaciones por encargo');
    expect(settingsHtml).toContain('Carpetas compartidas');
    expect(settingsHtml).toContain('room-folder-top');
    expect(settingsHtml).toContain('room-folder-access');
    // Solo modo y contexto están abiertos; el resto se despliega.
    expect(settingsHtml.match(/<details class="bot-advanced/g)).toHaveLength(3);
    expect(settingsHtml).not.toMatch(/<details[^>]*\sopen/);
    expect(settingsHtml).toContain('Pedir cambios al Líder');
    expect(settingsHtml).toContain('Eliminar sala');
    expect(settingsHtml).not.toContain('Guardar contexto');
    expect(settingsHtml).not.toContain('Guardar dinámica');
    expect(settingsHtml).not.toMatch(/\stitle=/);

    const filesHtml = renderTab('files');
    expect(activeTab(filesHtml)).toBe('Archivos');
    expect(filesHtml).toContain('Sin archivos en la sala.');
    expect(filesHtml).not.toMatch(/\stitle=/);

    // Navegación por teclado en IconSegmented (3 pestañas).
    expect(segmentedTarget('ArrowRight', 0, 3)).toBe(1);
    expect(segmentedTarget('ArrowRight', 1, 3)).toBe(2);
    expect(segmentedTarget('ArrowRight', 2, 3)).toBe(0);
    expect(segmentedTarget('ArrowLeft', 0, 3)).toBe(2);
  });

  it('cambiar room.updatedAt mientras el usuario edita Contexto o Dinámica no borra el borrador, y el guardado onBlur persiste', async () => {
    // 1. Máquina de estados de borradores sincronizados.
    let desc = initDraftState('room-1', 'Contexto inicial');
    desc = editDraftState(desc, 'Contexto editado sin guardar');
    expect(desc.dirty).toBe(true);

    // Llega un mensaje nuevo en la sala: cambia `room.updatedAt`, pero `room.description` sigue igual -> no borra el borrador.
    const afterUpdatedAt = reconcileDraftState(desc, 'room-1', 'Contexto inicial');
    expect(afterUpdatedAt).toBe(desc);
    expect(afterUpdatedAt.draft).toBe('Contexto editado sin guardar');

    // Si el servidor cambia `description` mientras hay edición local sucia, conserva el borrador del usuario.
    const afterConcurrentServerEdit = reconcileDraftState(desc, 'room-1', 'Actualizado desde el Líder');
    expect(afterConcurrentServerEdit.draft).toBe('Contexto editado sin guardar');
    expect(afterConcurrentServerEdit.confirmed).toBe('Actualizado desde el Líder');
    expect(afterConcurrentServerEdit.dirty).toBe(true);

    // Al guardar (`onBlur`), el valor confirmado y el borrador quedan sincronizados y limpios.
    const committed = commitDraftState(afterConcurrentServerEdit, 'Contexto editado sin guardar');
    expect(committed).toEqual({
      roomId: 'room-1',
      confirmed: 'Contexto editado sin guardar',
      draft: 'Contexto editado sin guardar',
      dirty: false,
    });

    // Sin cambios locales sucios, un cambio en servidor sí sincroniza el borrador.
    const syncedClean = reconcileDraftState(committed, 'room-1', 'Cambio remoto limpio');
    expect(syncedClean.draft).toBe('Cambio remoto limpio');
    expect(syncedClean.dirty).toBe(false);

    // Al cambiar de sala (`room.id`), se reinicia siempre al valor de la nueva sala.
    const otherRoom = reconcileDraftState(editDraftState(syncedClean, 'Borrador temporal'), 'room-2', 'Otra sala');
    expect(otherRoom).toEqual({ roomId: 'room-2', confirmed: 'Otra sala', draft: 'Otra sala', dirty: false });

    // 2. Comprueba en el código de BotRoomInspector que los borradores NO dependen de `room.updatedAt` y guardan en `onBlur`.
    const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
    const inspectorSource = fs.readFileSync('src/components/bots/BotRoomInspector.tsx', 'utf8') as string;
    expect(inspectorSource).not.toMatch(/setNameDraft|setDescDraft|setDynamicsDraft|setMaxHandoffsDraft/);
    expect(inspectorSource).toContain('onBlur={() => void commitDescription()}');
    expect(inspectorSource).toContain('onBlur={() => void commitDynamics()}');
    expect(inspectorSource).toContain('onBlur={() => void commitMaxHandoffs()}');
    expect(inspectorSource).toContain('onBlur={() => void commitName()}');
    expect(inspectorSource).toContain('onBlur={() => void commitLeaderName()}');

    // 3. Persistencia IPC de `updateRoomConfig` conservando los demás campos.
    transport.invoke.mockReset().mockResolvedValueOnce(makeRoom({ description: 'Nuevo contexto' }));
    const payload = roomConfig(makeRoom(), { description: 'Nuevo contexto' });
    await botsApi.updateRoomConfig('room-bloque-c', payload);
    expect(transport.invoke).toHaveBeenCalledWith('bot_room_update_config', {
      roomId: 'room-bloque-c',
      input: expect.objectContaining({ description: 'Nuevo contexto', dynamics: 'Autor redacta, Juez revisa sin sesgo y Tester valida datos.' }),
    });
  });

  it('bi-status refleja estados reales (working, waiting, error y reposo) sin data-tone fijo', () => {
    const room = makeRoom();
    const baseRun: BotRoomTeamRun = {
      id: 'run-c',
      roomId: room.id,
      prompt: 'Analiza el plan',
      attachments: [],
      currentBotId: 'autor',
      previousBotId: null,
      currentInstruction: null,
      handoffCount: 1,
      maxHandoffs: 12,
      botAttempts: { autor: 1 },
      turns: [],
      state: 'running',
      pauseReason: null,
      activeTaskId: 't-autor',
      createdAt: 100,
      finishedAt: null,
    };
    const renderStatus = (
      roomThread: BotRoomThreadData | null,
      state: Partial<ReturnType<typeof useBots.getState>> = {},
    ) => withState({ selectedRoom: room.id, ...state }, () => renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={roomThread}
        allBots={[autor, juez]}
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    ));

    // Reposo (online)
    expect(roomInspectorStatus({ room, memberCount: 2 })).toEqual({ tone: 'online', label: 'Modo equipo · 2 bots' });
    expect(renderStatus(null)).toContain('<span class="bi-status" data-tone="online">');

    // Trabajando (working) por teamRun activo o turno del Líder en vivo
    expect(roomInspectorStatus({ room, roomThread: { teamRun: baseRun, messages: [] } })).toEqual({ tone: 'working', label: 'Trabajando' });
    expect(renderStatus({ room, messages: [], delegations: [], live: {}, teamRun: baseRun })).toContain('<span class="bi-status" data-tone="working">');
    expect(renderStatus(null, { leaderLive: { runId: 'rl', messageId: 'ml', items: [] } })).toContain('<span class="bi-status" data-tone="working">');

    // Esperando (waiting) por pausa, pregunta o solicitud de permiso
    const pausedRun: BotRoomTeamRun = { ...baseRun, state: 'paused', pauseReason: 'question' };
    expect(roomInspectorStatus({ room, roomThread: { teamRun: pausedRun, messages: [] } })).toEqual({ tone: 'waiting', label: 'Esperando' });
    expect(renderStatus({ room, messages: [], delegations: [], live: {}, teamRun: pausedRun })).toContain('<span class="bi-status" data-tone="waiting">');
    const approval: ApprovalInfo = { agent: 'claude', kind: 'command', command: 'npm test', reason: null, options: ['accept', 'decline'] };
    const quotaRun: BotRoomTeamRun = { ...baseRun, state: 'paused', pauseReason: 'quota' };
    expect(roomInspectorStatus({ room, roomThread: { teamRun: quotaRun, messages: [] } })).toEqual({ tone: 'waiting', label: 'Sin cuota' });
    for (const teamRun of [baseRun, quotaRun]) {
      expect(roomInspectorStatus({
        room,
        roomThread: { teamRun, messages: [] },
        liveMap: { autor: { runId: 'r1', messageId: 'm1', roomId: room.id, items: [], approvals: { ap1: approval } } },
      })).toEqual({ tone: 'waiting', label: 'Esperando' });
    }

    // Error (error) por encargo fallido o fallo del Líder
    const failedRun: BotRoomTeamRun = { ...baseRun, state: 'failed', error: 'Error de red', finishedAt: 200 };
    expect(roomInspectorStatus({ room, roomThread: { teamRun: failedRun, messages: [] } })).toEqual({ tone: 'error', label: 'Requiere atención' });
    expect(renderStatus({ room, messages: [], delegations: [], live: {}, teamRun: failedRun })).toContain('<span class="bi-status" data-tone="error">');
    // Un mensaje posterior del usuario descarta el error del encargo anterior.
    expect(roomInspectorStatus({
      room,
      roomThread: {
        teamRun: failedRun,
        messages: [{ id: 'u2', roomId: room.id, senderKind: 'user', botId: null, taskId: null, content: 'Seguimos', mentions: [], artifacts: [], createdAt: 300 }],
      },
    }).tone).toBe('online');
  });

  it('permite editar el nombre y apariencia <Buddy> del Líder, reflejándolo y persistiendo en updateRoomConfig', async () => {
    const room = makeRoom({ leaderName: 'Directora', leaderAppearance: { v: 1, shape: 'wave', color: 'plum', detail: 'cheeks' } });
    const html = renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={null}
        allBots={[autor, juez]}
        initialTab="team"
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Nombre del Líder"');
    expect(html).toContain('value="Directora"');
    expect(html).toContain('aria-label="Cambiar aspecto del Líder"');
    expect(html).toContain('data-shape="wave"');

    // El selector reutilizable `<BuddyLookRows>` ofrece las mismas 8 formas, 10 colores y 6 accesorios que los bots.
    const pickerHtml = renderToStaticMarkup(
      <BuddyLookRows value={{ v: 1, shape: 'wave', color: 'plum', detail: 'cheeks' }} showRandom onChange={() => undefined} />,
    );
    expect(pickerHtml).toContain('aria-label="Forma"');
    expect(pickerHtml).toContain('aria-label="Color"');
    expect(pickerHtml).toContain('aria-label="Accesorio"');
    expect(pickerHtml).toContain('aria-label="Aspecto aleatorio"');

    const nextAvatar: Avatar = { v: 1, shape: 'egg', color: 'jade', detail: 'ears' };
    const cfg = roomConfig(room, { leaderName: 'Coordinadora', leaderAppearance: nextAvatar });
    expect(cfg.leaderName).toBe('Coordinadora');
    expect(cfg.leaderAppearance).toEqual(nextAvatar);

    transport.invoke.mockReset().mockResolvedValueOnce({ ...room, leaderName: 'Coordinadora', leaderAppearance: nextAvatar });
    await botsApi.updateRoomConfig(room.id, cfg);
    expect(transport.invoke).toHaveBeenCalledWith('bot_room_update_config', {
      roomId: room.id,
      input: expect.objectContaining({ leaderName: 'Coordinadora', leaderAppearance: nextAvatar }),
    });
  });

  it('la pestaña Archivos muestra entregables de run_dir aunque roomThread.messages esté vacío y consulta bot_room_files', async () => {
    const room = makeRoom();
    const runWithDeliverable: BotRoomTeamRun = {
      id: 'run-files-1',
      roomId: room.id,
      prompt: 'Compara motores de búsqueda locales',
      attachments: [],
      currentBotId: 'leader',
      previousBotId: 'autor',
      currentInstruction: null,
      handoffCount: 1,
      maxHandoffs: 12,
      botAttempts: { autor: 1 },
      turns: [
        {
          turnIndex: 0,
          botId: 'autor',
          botName: 'Autor',
          action: 'result',
          content: 'Informe terminado',
          artifacts: [{ botId: 'autor', path: 'entregas/buscadores.md', size: 1420, modifiedAt: 5000 }],
          completedAt: 5000,
        },
      ],
      state: 'done',
      pauseReason: null,
      activeTaskId: null,
      runDir: 'C:/datos/rooms/room-bloque-c/runs/run-files-1',
      createdAt: 4000,
      finishedAt: 5100,
    };
    const thread: BotRoomThreadData = {
      room,
      // En modo Equipo, los turnos intermedios no viven en `messages`.
      messages: [],
      delegations: [],
      live: {},
      teamRun: runWithDeliverable,
      teamRuns: [runWithDeliverable],
    };

    const botMap = new Map([[autor.id, autor], [juez.id, juez]]);
    const fallback = fallbackRoomFiles(thread, botMap);
    expect(fallback).toEqual([
      expect.objectContaining({
        path: 'entregas/buscadores.md',
        botId: 'autor',
        botName: 'Autor',
        runId: 'run-files-1',
        runPrompt: 'Compara motores de búsqueda locales',
      }),
    ]);

    const filesHtml = renderToStaticMarkup(
      <BotRoomInspector
        room={room}
        roomThread={thread}
        allBots={[autor, juez]}
        initialTab="files"
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(filesHtml).toContain('1 archivo');
    expect(filesHtml).toContain('buscadores.md');
    expect(filesHtml).toContain('Autor · ');
    expect(filesHtml).toContain('<h3>Compara motores de búsqueda locales</h3>');

    // Contrato IPC `botsApi.roomFiles` hacia `bot_room_files`.
    transport.invoke.mockReset().mockResolvedValueOnce(fallback);
    const listed = await botsApi.roomFiles(room.id);
    expect(transport.invoke).toHaveBeenCalledWith('bot_room_files', { roomId: room.id });
    expect(listed).toHaveLength(1);
    expect(listed[0].runId).toBe('run-files-1');
  });

  it('limpia bots.css y alinea la terminología final en Estadísticas y BotsSettings', async () => {
    const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
    const botsCss = fs.readFileSync('src/styles/bots.css', 'utf8') as string;
    const teamFieldsRule = botsCss.match(/\.room-team-fields\s*\{[^}]*\}/)?.[0] ?? '';
    expect(teamFieldsRule).not.toContain('border-top');
    const titleRule = botsCss.match(/\.room-inspector-title\s*\{[^}]*\}/)?.[0] ?? '';
    expect(titleRule).toContain('min-width: 0');
    expect(botsCss).toContain('.bi .bot-model { flex-direction: column;');
    expect(botsCss).toContain('.bi .bot-model .gselect:nth-child(2) { flex: none; width: 100%; min-width: 0; max-width: none; }');
    expect(botsCss).not.toContain('.bi-files-chev');
    expect(botsCss).not.toContain('.room-role-btn');
    expect(botsCss).not.toContain('.room-blind-btn');
    expect(botsCss).not.toContain('.bi-tabs');

    // BotsSettings: sin «flujos» ni «relevos».
    const settingsHtml = renderToStaticMarkup(<BotsSettingsForm />);
    expect(settingsHtml).toContain('Delegaciones encadenadas');
    expect(settingsHtml).toContain('Cuántas veces puede pasar un encargo de bot a bot.');
    expect(settingsHtml).not.toMatch(/flujos|relevos|turno, flujo/i);

    // Estadísticas: «encargos», «delegaciones» y «devoluciones», sin la terminología retirada.
    const statsSource = fs.readFileSync('src/components/stats/BotsStats.tsx', 'utf8') as string;
    expect(statsSource).toContain("tr('Encargos de equipo')");
    expect(statsSource).toContain("tr('Devoluciones')");
    expect(statsSource).not.toMatch(/Flujos ejecutados|Salas, flujos|relevos/i);
  });

  it('1.0.39: soporta Google en Bots con aislamiento transparente (ES/EN), selector no bloqueante y entrega parcial sin cuota', () => {
    expect(BOT_AGENTS).toEqual(['claude', 'codex', 'google']);

    // Aislamiento transparente de Google en ES y EN (incluye ausencia de hook síncrono por comando).
    setLocale('es');
    expect(isolationLines(['google'], 'ask')[0]).toMatch(/sin revisión síncrona por comando/i);
    expect(isolationLines(['google'], 'workspace')[0]).toMatch(/no tiene hook síncrono por comando/i);
    expect(isolationLines(['google'], 'autonomous')[0]).toMatch(/no ofrece hook síncrono por comando/i);
    setLocale('en');
    expect(isolationLines(['google'], 'ask')[0]).toMatch(/without a synchronous per-command hook/i);
    expect(isolationLines(['google'], 'workspace')[0]).toMatch(/no synchronous per-command hook/i);
    expect(isolationLines(['google'], 'autonomous')[0]).toMatch(/no synchronous per-command hook/i);
    setLocale('es');

    // `useBotModels` no queda bloqueado si Antigravity CLI no está instalada.
    // `renderToStaticMarkup` lee `getInitialState()` de Zustand (`getServerSnapshot`).
    const storeInit = useStore.getInitialState();
    const botsInit = useBots.getInitialState();
    const prevCatalogs = storeInit.catalogs;
    const prevDetection = storeInit.detection;
    const prevRefresh = storeInit.refreshCatalog;
    const prevGlobal = botsInit.globalSettings;
    try {
      storeInit.catalogs = {
        claude: { source: 'cli', models: [{ id: 'haiku', label: 'Haiku', efforts: ['medium'], defaultEffort: 'medium', isDefault: true }] },
        codex: { source: 'cli', models: [] },
      };
      storeInit.detection = [
        { agent: 'claude', installed: true, path: 'claude', version: '2.1', working: true },
        { agent: 'codex', installed: true, path: 'codex', version: '0.1', working: true },
        { agent: 'google', installed: false, path: null, version: null, working: false },
      ];
      storeInit.refreshCatalog = vi.fn(async () => undefined);
      let snapshot: ReturnType<typeof useBotModels> | null = null;
      const Probe = () => { snapshot = useBotModels(); return null; };
      renderToStaticMarkup(<Probe />);
      expect(snapshot!.loading).toBe(false);
      expect(snapshot!.claude).toHaveLength(1);
      expect(snapshot!.google).toEqual([]);

      // BotsSettingsForm expone Google en el selector de proveedor y muestra aviso claro si agy no está instalada.
      botsInit.globalSettings = { ...prevGlobal, defaultAgent: 'google', defaultModel: '' };
      const settingsHtml = renderToStaticMarkup(<BotsSettingsForm />);
      expect(settingsHtml).toContain('Google');
      expect(settingsHtml).toContain('Antigravity CLI no está instalada en este equipo.');
    } finally {
      botsInit.globalSettings = prevGlobal;
      storeInit.catalogs = prevCatalogs;
      storeInit.detection = prevDetection;
      storeInit.refreshCatalog = prevRefresh;
    }

    // Pausa por cuota en equipo: barra muestra `sin cuota` con hora de renovación, mood en reposo (`paused`)
    // y el mensaje de sistema de 0 tokens renderiza chips clicables para `entregas/`.
    const resumeAt = new Date(2026, 11, 24, 19, 30).getTime();
    const room = makeRoom();
    const quotaRun: BotRoomTeamRun = {
      id: 'run-quota-1',
      roomId: room.id,
      prompt: 'Analiza el coste del bloque',
      attachments: [],
      currentBotId: autor.id,
      previousBotId: 'leader',
      currentInstruction: 'Completa la tabla',
      handoffCount: 1,
      maxHandoffs: 10,
      botAttempts: { [autor.id]: 1 },
      turns: [],
      state: 'paused',
      pauseReason: 'quota',
      pauseDetail: JSON.stringify({ resumeAt }),
      activeTaskId: 't-quota',
      runDir: 'C:/datos/rooms/room-bloque-c/runs/run-quota-1',
      createdAt: 1000,
      finishedAt: null,
    };
    const bar = teamRunBar(quotaRun, {
      messages: [],
      nameOf: (id) => (id === autor.id ? autor.name : 'Bot'),
    });
    expect(bar).toMatchObject({ tone: 'waiting', quota: true, stoppable: true });
    expect(bar?.status).toContain('Autor sin cuota · sigue a las');
    expect(leaderMood({ teamRun: quotaRun })).toBe('paused');

    const sysText = 'El encargo quedó en pausa porque Autor se ha quedado sin cuota. Ya puedes consultar las entregas generadas: entregas/informe.md.';
    const roomHtml = renderToStaticMarkup(
      <BotRoomThread
        room={room}
        roomThread={{
          room,
          messages: [{
            id: 'm-sys-quota',
            roomId: room.id,
            senderKind: 'system',
            botId: null,
            taskId: 't-quota',
            content: sysText,
            mentions: [],
            artifacts: [{ botId: autor.id, path: 'entregas/informe.md', size: 1200, modifiedAt: 2000 }],
            createdAt: 2000,
          }],
          delegations: [],
          live: {},
          teamRun: quotaRun,
        }}
        allBots={[autor, juez]}
        liveMap={{}}
        inspector={false}
        onInspector={() => undefined}
        onJumpToBot={() => undefined}
        onOpenArtifact={() => undefined}
        onBack={() => undefined}
      />,
    );
    expect(roomHtml).toContain('room-system-entry');
    expect(roomHtml).toContain('entregas/informe.md');
    expect(roomHtml).toContain('del-artifact-chip');
    expect(roomHtml).toContain('informe.md');

    // Traducción al inglés de los dos avisos de 0 tokens del backend.
    setLocale('en');
    expect(trBackend(sysText)).toBe('The request was paused because Autor ran out of quota. You can already view the generated deliverables: entregas/informe.md.');
    expect(trBackend('El encargo quedó en pausa porque Autor se ha quedado sin cuota. Reanuda o cambia de modelo cuando quieras continuar.'))
      .toBe('The request was paused because Autor ran out of quota. Resume or switch models whenever you want to continue.');
    setLocale('es');
  });
});
