// Equipo simulado para revisar la sección Bots en un navegador. No es una prueba de los proveedores.
// `?bots=vacio` empieza sin ninguno; `?bots=sala` deja a Uma pidiendo permiso en una sala y `?bots=sala-pregunta`, preguntando.
import { emitFixture } from '../lib/tauriTransport';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const now = Date.now();
const W = 'C:\\Users\\Demo\\AppData\\Duovra\\bots';
const LIMITS = { maxTurnsPerTask: 6, maxTurnsPerDay: 40, maxTaskMinutes: 30, quotaStopPercent: 85 };
const CAPS = { files: true, git: true, commands: true, autoMemory: true, canDelegate: false, delegationMode: 'confirm' };
let seq = 0;
const uid = (p: string) => `${p}-${++seq}`;

const bot = (id: string, name: string, role: string, shape: string, color: string, detail: string, extra: Row = {}): Row => ({
  id, conversationId: 'conv-' + id, name, role, instructions: '', avatar: { v: 1, shape, color, detail }, permissionLevel: 'workspace', state: 'active',
  models: [{ agent: 'claude', model: 'haiku', effort: 'medium' }, { agent: 'codex', model: 'gpt-6-luna', effort: 'high' }], folders: [], limits: LIMITS, fallbackMode: 'ask', capabilities: { ...CAPS }, createdAt: now, ...extra,
});
const bots: Row[] = [
  bot('lia', 'Lía', 'Investigación', 'pebble', 'lagoon', 'freckles', {
    folders: [{ path: 'C:\\Users\\Demo\\Proyectos\\Demo\\docs', access: 'read' }],
    capabilities: { ...CAPS, canDelegate: true, delegationMode: 'confirm' },
  }),
  bot('nilo', 'Nilo', 'Documentación', 'arch', 'coral', 'antenna'),
  bot('tobi', 'Tobi', 'QA y pruebas', 'triangle', 'mustard', 'ears', { permissionLevel: 'autonomous', models: [{ agent: 'claude', model: 'haiku', effort: 'medium' }] }),
  bot('uma', 'Uma', 'Revisión de código', 'clover', 'plum', 'cheeks', { models: [{ agent: 'codex', model: 'gpt-6-luna', effort: 'high' }] }),
  bot('otto', 'Otto', 'Resumen semanal', 'egg', 'jade', 'tuft', { state: 'paused' }),
  bot('sara', 'Sara', 'Arquitectura', 'wave', 'indigo', 'none'),
];
const tasks: Row[] = [];
const runs: Row[] = [];
const messages: Row[] = [];
const memories: Row[] = [];
const lives: Record<string, Row> = {};
const routines: Row[] = [
  { id: 'rt-1', botId: 'lia', name: 'Revisión matinal', prompt: 'Revisa los informes de la bandeja y prepara un resumen.', kind: 'daily', scheduleTime: '09:00', intervalMinutes: null, watchTarget: null, watchFingerprint: null, enabled: false, nextRunAt: null, lastRunAt: null, lastStatus: null, lastError: null, createdAt: now - 8e6, updatedAt: now - 8e6 },
];
const proposals: Row[] = [];
const artifacts: Row[] = [];
const soulUpdates: Row[] = [];
const delegations: Row[] = [];
const rooms: Row[] = [
  {
    id: 'room-producto',
    name: 'Equipo de producto',
    memberIds: ['lia', 'nilo', 'uma'],
    createdAt: now - 3e6,
    updatedAt: now - 4e5,
    lastMessage: { senderKind: 'bot', botId: 'nilo', content: 'He dejado el borrador del resumen ejecutivo listo para revisión.', createdAt: now - 4e5 },
  },
];
const roomMessages: Record<string, Row[]> = {
  'room-producto': [
    {
      id: 'rm-1', roomId: 'room-producto', senderKind: 'user', botId: null, taskId: null,
      content: '@Lía analiza qué librería de gráficos MIT pesa menos y pásale el resumen a @Nilo.',
      mentions: ['lia', 'nilo'], artifacts: [], createdAt: now - 9e5,
    },
    {
      id: 'rm-2', roomId: 'room-producto', senderKind: 'bot', botId: 'lia', taskId: 'rm-task-lia',
      content: 'He comparado uPlot (48 KB), Chart.js (200 KB) y ECharts. Recomiendo **uPlot** por ligereza y licencia MIT.',
      mentions: [], artifacts: [{ botId: 'lia', path: 'entregas/graficos.md', size: 4210, modifiedAt: now - 6e5 }], createdAt: now - 6e5,
    },
    {
      id: 'rm-3', roomId: 'room-producto', senderKind: 'bot', botId: 'nilo', taskId: 'rm-task-nilo',
      content: 'He dejado el borrador del resumen ejecutivo listo para revisión.',
      mentions: [], artifacts: [{ botId: 'nilo', path: 'entregas/resumen-ejecutivo.md', size: 2180, modifiedAt: now - 4e5 }], createdAt: now - 4e5,
    },
  ],
};
let maxConcurrent = 2;
let globalPaused = false;
let notificationsEnabled = true;

function task(botId: string, prompt: string, extra: Row = {}): Row {
  const t = { id: uid('t'), botId, prompt, attachments: [], state: 'done', waitReason: null, resumeAt: null, modelPosition: 0, summary: null, error: null, grants: 1, grantTurn: 0, createdAt: now - 4e6, startedAt: now - 4e6, finishedAt: null, ...extra };
  tasks.push(t);
  return t;
}
function turn(t: Row, n: number, reason: string, reply: string, items: Row[] = [], extra: Row = {}) {
  const conversationId = 'conv-' + t.botId;
  const at = now - 3.9e6 + seq * 1000;
  const base = { conversationId, agent: 'claude', model: 'claude-haiku-5-5', effort: 'medium', error: null, usage: null, contextNote: null, attachments: null, createdAt: at, completedAt: at };
  messages.push({ ...base, id: uid('m'), seq: ++seq, role: 'user', status: 'done', items: null, content: reason === 'start' ? t.prompt : extra.text ?? 'Continúa con la tarea por donde la dejaste.' });
  const id = uid('m');
  messages.push({ ...base, id, seq: ++seq, role: 'assistant', status: 'done', content: reply, items: [...items, { id: uid('i'), kind: 'text', status: 'completed', text: reply }] });
  runs.push({ id: uid('r'), taskId: t.id, messageId: id, turn: n, reason, agent: 'claude', model: 'haiku', outcome: 'done', autoDenied: extra.denied ?? 0, startedAt: at, finishedAt: at });
  return id;
}
const read = (path: string) => ({ id: uid('i'), kind: 'tool', tool: 'Read', status: 'completed', input: { file_path: path }, output: '# Licencias\n\nMIT, Apache-2.0…' });
const cmd = (command: string, output: string, exitCode = 0) => ({ id: uid('i'), kind: 'command', status: exitCode ? 'failed' : 'completed', command, output, exitCode, durationMs: 840 });
const edit = (path: string) => ({ id: uid('i'), kind: 'file_change', status: 'completed', changes: [{ path, kind: 'update', diff: '@@ -1,2 +1,3 @@\n # Guía\n+Cómo empezar en tres pasos.\n' }] });
const block = (status: string, summary: string) => `\n\n\`\`\`duovra-bot\n{"status":"${status}","summary":"${summary}","remember":[],"forget":[]}\n\`\`\``;
const memory = (botId: string, content: string, author: string, source: string[] = []) =>
  memories.push({ id: uid('mem'), conversationId: 'conv-' + botId, category: 'note', content, priority: 0, author, origin: 'manual', sourceMessages: source, archived: false, createdAt: now - 6e5, updatedAt: now });

{
  const a = task('lia', 'Compara estas tres bibliotecas de gráficos y dime cuál encaja con un proyecto MIT.', { finishedAt: now - 5e5, summary: 'Comparativa de tres bibliotecas' });
  const m = turn(a, 1, 'start', 'Te recomiendo **uPlot**: es MIT, pesa poco y cubre las series temporales que usas.\n\n| Biblioteca | Licencia | Peso |\n|---|---|---|\n| uPlot | MIT | 48 KB |\n| Chart.js | MIT | 200 KB |\n| Highcharts | Comercial | 300 KB |\n\nHe dejado el detalle en `entregas/graficos.md`.' + block('done', 'ok'), [read('docs/licencias.md'), read('docs/graficos.md'), cmd('npm view uplot license', 'MIT'), edit('entregas/graficos.md')]);
  artifacts.push({ id: uid('art'), botId: 'lia', taskId: a.id, messageId: m, path: 'entregas/graficos.md', size: 4210, modifiedAt: now - 5e5, createdAt: now - 5e5 });
  delegations.push({
    id: 'del-demo-1',
    fromBotId: 'lia',
    toBotId: 'nilo',
    parentTaskId: a.id,
    childTaskId: 't-del-nilo',
    roomId: null,
    depth: 1,
    brief: 'Redacta una ficha corta de una página sobre uPlot para documentación interna.',
    attachments: ['entregas/graficos.md'],
    copiedFiles: ['recibidos/de-lia/graficos.md'],
    returnToMe: true,
    sourceMessageId: m,
    originChain: ['lia', 'nilo'],
    status: 'done',
    resultSummary: 'Ficha lista en entregas/ficha-uplot.md con tabla comparativa y licencia MIT.',
    resultArtifacts: [{ path: 'entregas/ficha-uplot.md', size: 1940, modifiedAt: now - 4.5e5 }],
    createdAt: now - 4.8e5,
    finishedAt: now - 4.5e5,
  });
  delegations.push({
    id: 'del-demo-room',
    fromBotId: 'lia',
    toBotId: 'nilo',
    parentTaskId: 'rm-task-lia',
    childTaskId: 'rm-task-nilo',
    roomId: 'room-producto',
    depth: 1,
    brief: 'Convierte la comparativa de gráficos en un resumen ejecutivo para el equipo.',
    attachments: ['entregas/graficos.md'],
    copiedFiles: ['recibidos/de-lia/graficos.md'],
    returnToMe: true,
    sourceMessageId: null,
    originChain: ['lia', 'nilo'],
    status: 'done',
    resultSummary: 'Resumen ejecutivo redactado en entregas/resumen-ejecutivo.md.',
    resultArtifacts: [{ path: 'entregas/resumen-ejecutivo.md', size: 2180, modifiedAt: now - 4e5 }],
    createdAt: now - 5.5e5,
    finishedAt: now - 4e5,
  });
  memory('lia', 'Prefieres bibliotecas con licencia MIT.', 'agent', [m]);
  memory('lia', 'Escribe siempre en español de España.', 'user');
  const b = task('lia', 'Ahora mira si hay avisos de seguridad en las dependencias.', { state: 'running', startedAt: now - 130000 });
  turn(b, 1, 'start', '', []);
  const id = messages.at(-1)!.id;
  Object.assign(messages.at(-1)!, { status: 'running', items: [], content: '' });
  Object.assign(runs.at(-1)!, { outcome: null, finishedAt: null });
  Object.assign(b, { state: 'waiting', waitReason: 'permission' });
  lives.lia = { runId: 'run-lia', messageId: id, items: [read('package.json'), read('package-lock.json')], approvals: { ap1: { agent: 'claude', kind: 'command', tool: 'Bash', command: 'npm audit --omit=dev', cwd: W + '\\lia\\work', options: ['accept', 'acceptForSession', 'decline'] } } };
  task('lia', 'Prepara un resumen de una página para el equipo.', { state: 'queued', startedAt: null });

  const c = task('nilo', 'Documenta los comandos del proyecto, uno por uno.', { state: 'waiting', waitReason: 'limit' });
  turn(c, 1, 'start', 'Empiezo por los comandos de desarrollo.' + block('continue', ''), [read('package.json')]);
  turn(c, 6, 'continue', 'Llevo 14 de 22 comandos. Me quedan los de publicación.' + block('continue', ''), [read('scripts/tauri.mjs'), edit('entregas/comandos.md'), cmd('npm run lint', 'error', 1)]);

  const d = task('tobi', 'Renombra las capturas por fecha y comprueba que no falta ninguna.', { finishedAt: now - 9e7, summary: 'Índice de capturas' });
  turn(d, 1, 'start', 'No puedo ejecutar comandos en este nivel, así que he preparado el índice. Para renombrarlas, ejecuta:\n\n```powershell\n.\\entregas\\renombrar.ps1\n```' + block('done', ''), [{ ...cmd('Get-ChildItem *.png', ''), status: 'declined', exitCode: null }, edit('entregas/renombrar.ps1')], { denied: 1 });

  const e = task('uma', 'Revisa la ortografía de la web.', { state: 'running', startedAt: now - 70000 });
  turn(e, 2, 'start', '', []);
  Object.assign(messages.at(-1)!, { status: 'running', items: [], content: '' });
  lives.uma = { runId: 'run-uma', messageId: messages.at(-1)!.id, items: [{ ...read('web/inicio.md'), status: 'running' }], approvals: {} };

  task('otto', 'Recopila los hitos de la semana y deja un resumen.', { state: 'queued', startedAt: null });

  const f = task('sara', 'Comprueba el contrato de eventos entre frontend y backend.', { state: 'review', error: 'No se pudo conectar con el proveedor tras dos intentos.' });
  turn(f, 1, 'start', '', []);
  Object.assign(runs.at(-1)!, { outcome: 'failed' });
}

const active = (id: string) => tasks.find((t) => t.botId === id && ['running', 'waiting', 'review'].includes(t.state));
const summary = (b: Row) => {
  const act = active(b.id) ?? null;
  const activeTurn = act ? Math.max(0, ...runs.filter((r) => r.taskId === act.id).map((r) => r.turn), 0) - (act.grantTurn ?? 0) : 0;
  return {
    bot: structuredClone(b), task: act, last: tasks.filter((t) => t.botId === b.id && t.finishedAt).at(-1) ?? null,
    queued: tasks.filter((t) => t.botId === b.id && t.state === 'queued').length,
    activeTurn: Math.max(0, activeTurn),
    turnsToday: runs.filter((r) => tasks.find((t) => t.id === r.taskId)?.botId === b.id).length + 4,
    workDir: `${W}\\${b.id}\\work`,
  };
};
const changed = (botId: string) => emitFixture('bot-event', { type: 'botChanged', botId });

/** Un turno con el mismo orden de eventos que el backend. */
function play(t: Row, reason: string) {
  const b = bots.find((x) => x.id === t.botId)!;
  const n = runs.filter((r) => r.taskId === t.id).length + 1;
  turn(t, n, reason, '', []);
  const [user, assistant] = messages.slice(-2);
  const run = runs.at(-1)!;
  Object.assign(assistant, { status: 'running', items: [], content: '' });
  Object.assign(run, { outcome: null, finishedAt: null });
  Object.assign(t, { state: 'running', waitReason: null, startedAt: t.startedAt ?? Date.now() });
  const runId = uid('run');
  const live = { runId, messageId: assistant.id, items: [] as Row[], approvals: {} };
  lives[b.id] = live;
  const conversationId = b.conversationId;
  emitFixture('bot-event', { type: 'started', botId: b.id, taskId: t.id, conversationId, runId, userMessage: user, assistantMessage: assistant, renamedTitle: null });
  changed(b.id);
  const text = `Hecho. He preparado lo que pedías y lo tienes en \`entregas/\`.${block('done', 'Encargo completado')}`;
  const op = read('entregas/notas.md');
  const steps: Array<() => void> = [
    () => emitFixture('bot-event', { type: 'item', runId, conversationId, item: { ...op, status: 'running' } }),
    () => emitFixture('bot-event', { type: 'item', runId, conversationId, item: op }),
    ...text.match(/[\s\S]{1,9}/g)!.map((delta) => () => emitFixture('bot-event', { type: 'delta', runId, conversationId, itemId: 'txt' + runId, kind: 'text', delta })),
  ];
  const step = () => {
    if (lives[b.id] !== live) return;
    const next = steps.shift();
    if (next) { next(); setTimeout(step, steps.length > 40 ? 700 : 45); return; }
    Object.assign(assistant, { status: 'done', content: text, completedAt: Date.now(), items: [op, { id: 'txt' + runId, kind: 'text', status: 'completed', text }] });
    Object.assign(run, { outcome: 'done', finishedAt: Date.now() });
    Object.assign(t, { state: 'done', summary: 'Encargo completado', finishedAt: Date.now() });
    delete lives[b.id];
    emitFixture('bot-event', { type: 'finished', runId, conversationId, status: 'done', message: assistant });
    const queued = tasks.find((x) => x.botId === b.id && x.state === 'queued');
    if (queued) play(queued, 'start');
    changed(b.id);
  };
  setTimeout(step, 600);
}

/** Uma trabaja en la sala, no en su hilo: el permiso o la pregunta se resuelven allí. */
function roomScene(asks: boolean) {
  if (lives.uma?.roomId) return;
  Object.assign(active('uma')!, { state: 'waiting', waitReason: asks ? 'question' : 'permission', source: 'room:room-producto' });
  Object.assign(lives.uma, {
    roomId: 'room-producto',
    approvals: asks ? {} : { 'ap-sala': { agent: 'codex', kind: 'command', command: 'npm run lint -- web/inicio.md', cwd: W + '\\uma\\work', options: ['accept', 'acceptForSession', 'decline'] } },
    questions: !asks ? [] : [{
      id: 'q-sala', conversationId: 'conv-uma-sala', messageId: lives.uma.messageId, runId: 'run-uma', agent: 'codex', itemId: null, version: 1, native: true, kind: 'question', status: 'pending', createdAt: now, resolvedAt: null, response: null,
      payload: { source: 'native', questions: [{ id: 'p1', custom: true, secret: false, question: '¿Reviso también la versión en inglés?', header: 'Alcance', multiSelect: false, options: [{ label: 'Solo español', description: 'La web principal' }, { label: 'Ambas', description: 'Tarda algo más' }] }] },
    }],
  });
  delegations.find((d) => d.id === 'del-demo-room')!.askedUser = true;
}

/** Decisión sobre el permiso de la sala simulada. */
export function resolveBotApproval(approvalId: string) {
  if (approvalId !== 'ap-sala' || !lives.uma?.approvals[approvalId]) return;
  lives.uma.approvals = {};
  Object.assign(active('uma')!, { state: 'running', waitReason: null });
  emitFixture('bot-event', { type: 'approvalResolved', conversationId: 'conv-uma-sala', runId: 'run-uma', approvalId });
  changed('uma');
}

export function mockBots(cmd: string, a: Row, query: URLSearchParams): unknown {
  if (query.get('bots') === 'vacio' && bots.length === 6 && bots[0].id === 'lia') { bots.length = 0; tasks.length = 0; }
  if (query.get('bots')?.startsWith('sala')) roomScene(query.get('bots') === 'sala-pregunta');
  const b = bots.find((x) => x.id === a.botId);
  const t = b && active(b.id);
  switch (cmd) {
    case 'bots_list': return { bots: bots.map(summary), rooms: structuredClone(rooms), maxConcurrent, globalPaused, notificationsEnabled };
    case 'bots_set_global_pause':
      globalPaused = Boolean(a.paused);
      emitFixture('bot-event', { type: 'globalPauseChanged', paused: globalPaused });
      return null;
    case 'bots_set_notifications':
      notificationsEnabled = Boolean(a.enabled);
      emitFixture('bot-event', { type: 'notificationsChanged', enabled: notificationsEnabled });
      return null;
    case 'bot_create': { const id = uid('bot'); bots.push(bot(id, '', '', 'circle', 'bone', 'none', structuredClone(a.input))); changed(id); return id; }
    case 'bot_update': Object.assign(b!, structuredClone(a.input)); changed(b!.id); return null;
    case 'bot_delete': bots.splice(bots.indexOf(b!), 1); changed(b!.id); return null;
    case 'bot_pick_folder': return 'C:\\Users\\Demo\\Documentos\\Informes trimestrales de la empresa\\2026';
    case 'bot_thread': {
      const mine = tasks.filter((x) => x.botId === b!.id);
      return structuredClone({
        summary: summary(b!), hasMore: false, messages: messages.filter((m) => m.conversationId === b!.conversationId), runs: runs.filter((r) => mine.some((x) => x.id === r.taskId)),
        tasks: mine, live: lives[b!.id]?.roomId ? null : lives[b!.id] ?? null, interactions: [], memories: memories.filter((m) => m.conversationId === b!.conversationId),
        routines: routines.filter((r) => r.botId === b!.id),
        proposals: proposals.filter((p) => p.botId === b!.id),
        artifacts: artifacts.filter((x) => x.botId === b!.id),
        soulUpdates: soulUpdates.filter((u) => u.botId === b!.id),
        delegations: delegations.filter((d) => d.fromBotId === b!.id || d.toBotId === b!.id),
      });
    }
    case 'bot_delegation_confirm': {
      const d = delegations.find((x) => x.id === a.delegationId);
      if (d) {
        d.status = 'done';
        d.resultSummary = 'Encargo completado en vista simulada.';
        d.finishedAt = Date.now();
        changed(d.fromBotId);
        changed(d.toBotId);
      }
      return d ?? null;
    }
    case 'bot_delegation_cancel': {
      const d = delegations.find((x) => x.id === a.delegationId);
      if (d) {
        d.status = 'cancelled';
        d.finishedAt = Date.now();
        changed(d.fromBotId);
      }
      return d ?? null;
    }
    case 'bot_send_mention': {
      const d = {
        id: uid('del'),
        fromBotId: a.fromBotId,
        toBotId: a.toBotId,
        parentTaskId: tasks.filter((x) => x.botId === a.fromBotId).at(-1)?.id ?? 't-mention',
        childTaskId: uid('t'),
        roomId: null,
        depth: 1,
        brief: String(a.text),
        attachments: [],
        copiedFiles: [],
        returnToMe: false,
        sourceMessageId: null,
        originChain: [a.fromBotId, a.toBotId],
        status: 'running',
        resultSummary: null,
        resultArtifacts: [],
        createdAt: Date.now(),
        finishedAt: null,
      };
      delegations.push(d);
      const next = task(a.toBotId, String(a.text), { state: 'queued', startedAt: null });
      play(next, 'start');
      changed(a.fromBotId);
      return d;
    }
    case 'bot_rooms_list': return structuredClone(rooms);
    case 'bot_room_create': {
      const r = { id: uid('room'), name: String(a.name), memberIds: [...a.memberIds], createdAt: Date.now(), updatedAt: Date.now(), lastMessage: null };
      rooms.unshift(r);
      roomMessages[r.id] = [];
      emitFixture('bot-event', { type: 'roomChanged', roomId: r.id });
      return structuredClone(r);
    }
    case 'bot_room_update': {
      const r = rooms.find((x) => x.id === a.roomId);
      if (r) {
        r.name = String(a.name);
        r.memberIds = [...a.memberIds];
        r.updatedAt = Date.now();
        emitFixture('bot-event', { type: 'roomChanged', roomId: r.id });
      }
      return structuredClone(r ?? null);
    }
    case 'bot_room_delete': {
      const idx = rooms.findIndex((x) => x.id === a.roomId);
      if (idx >= 0) rooms.splice(idx, 1);
      delete roomMessages[a.roomId];
      emitFixture('bot-event', { type: 'roomChanged', roomId: a.roomId });
      return null;
    }
    case 'bot_room_thread': {
      const r = rooms.find((x) => x.id === a.roomId);
      return structuredClone({
        room: r,
        messages: roomMessages[a.roomId] ?? [],
        delegations: delegations.filter((d) => d.roomId === a.roomId),
        live: Object.fromEntries(Object.entries(lives).filter(([, l]) => l.roomId === a.roomId)),
        interactions: Object.fromEntries(Object.entries(lives).filter(([, l]) => l.roomId === a.roomId).map(([id, l]) => [id, l.questions])),
      });
    }
    case 'bot_room_send': {
      const r = rooms.find((x) => x.id === a.roomId);
      const userMsg = {
        id: uid('rm'), roomId: a.roomId, senderKind: 'user', botId: null, taskId: null,
        content: String(a.text), mentions: [], artifacts: [], createdAt: Date.now(),
      };
      (roomMessages[a.roomId] ??= []).push(userMsg);
      if (r) {
        r.updatedAt = userMsg.createdAt;
        r.lastMessage = { senderKind: 'user', botId: null, content: userMsg.content, createdAt: userMsg.createdAt };
        const responderId = a.recipientBotId ?? r.memberIds[0];
        const responder = bots.find((x) => x.id === responderId) ?? bots[0];
        setTimeout(() => {
          const reply = {
            id: uid('rm'), roomId: a.roomId, senderKind: 'bot', botId: responder.id, taskId: null,
            content: `Recibido en **${r.name}**. Me pongo con ello y os aviso al terminar.`,
            mentions: [], artifacts: [], createdAt: Date.now(),
          };
          (roomMessages[a.roomId] ??= []).push(reply);
          r.updatedAt = reply.createdAt;
          r.lastMessage = { senderKind: 'bot', botId: responder.id, content: reply.content, createdAt: reply.createdAt };
          emitFixture('bot-event', { type: 'roomChanged', roomId: r.id });
        }, 450);
        emitFixture('bot-event', { type: 'roomChanged', roomId: r.id });
      }
      return structuredClone(userMsg);
    }
    case 'bot_routine_create': {
      const r = { id: uid('rt'), botId: a.botId, ...a.input, watchFingerprint: null, nextRunAt: a.input.enabled ? Date.now() + 3_600_000 : null, lastRunAt: null, lastStatus: null, lastError: null, createdAt: Date.now(), updatedAt: Date.now() };
      routines.push(r);
      changed(a.botId);
      return r;
    }
    case 'bot_routine_toggle': {
      const r = routines.find((x) => x.id === a.routineId);
      if (r) { r.enabled = Boolean(a.enabled); r.nextRunAt = r.enabled ? Date.now() + 3_600_000 : null; changed(r.botId); }
      return r ?? null;
    }
    case 'bot_routine_delete': {
      const idx = routines.findIndex((x) => x.id === a.routineId);
      if (idx >= 0) { const [r] = routines.splice(idx, 1); changed(r.botId); }
      return null;
    }
    case 'bot_routine_run_now': {
      const r = routines.find((x) => x.id === a.routineId);
      if (r) { const next = task(r.botId, r.prompt, { source: `schedule:${r.id}`, state: 'queued', startedAt: null }); play(next, 'start'); }
      return null;
    }
    case 'bot_routine_proposal_accept': {
      const p = proposals.find((x) => x.id === a.proposalId);
      if (p) {
        p.status = 'accepted';
        const r = { id: uid('rt'), botId: p.botId, ...(a.overrides ?? p), enabled: true, watchFingerprint: null, nextRunAt: Date.now() + 3_600_000, lastRunAt: null, lastStatus: null, lastError: null, createdAt: Date.now(), updatedAt: Date.now() };
        routines.push(r);
        changed(p.botId);
        return r;
      }
      return null;
    }
    case 'bot_routine_proposal_dismiss': {
      const p = proposals.find((x) => x.id === a.proposalId);
      if (p) { p.status = 'dismissed'; changed(p.botId); }
      return null;
    }
    case 'bot_artifact_read': {
      const rel = String(a.path ?? 'entregas/graficos.md');
      const name = rel.split('/').pop() ?? rel;
      const ext = name.split('.').pop()?.toLowerCase() ?? 'md';
      return {
        path: rel, name, ext, kind: ext === 'md' ? 'markdown' : ext === 'json' ? 'json' : ext === 'csv' ? 'csv' : ext === 'html' ? 'html' : 'code',
        size: 4210, modifiedAt: now - 5e5, truncated: false,
        content: '# Comparativa de gráficos\n\n- **uPlot**: MIT, 48 KB.\n- **Chart.js**: MIT, 200 KB.\n',
      };
    }
    case 'notify_bot_native': return true;
    case 'bot_send': {
      const answer = t?.waitReason === 'question';
      const next = answer ? t : task(b!.id, String(a.text), { state: 'queued', startedAt: null, attachments: a.attachments });
      if (answer || (!t && b!.state === 'active')) play(next!, answer ? 'answer' : 'start'); else changed(b!.id);
      return null;
    }
    case 'bot_stop': case 'bots_stop_all':
      for (const x of b ? [b] : bots.filter((y) => lives[y.id])) {
        delete lives[x.id];
        x.state = 'paused';
        const current = active(x.id);
        if (current) Object.assign(current, { state: 'review', waitReason: null });
        changed(x.id);
      }
      return null;
    case 'bot_resume': case 'bot_task_continue': case 'bot_task_switch':
      b!.state = 'active';
      if (t) { t.grantTurn = runs.filter((r) => r.taskId === t.id).length; play(t, 'continue'); } else changed(b!.id);
      return null;
    case 'bot_task_close': { const x = tasks.find((y) => y.id === a.taskId)!; Object.assign(x, { state: 'cancelled', waitReason: null, finishedAt: Date.now() }); changed(x.botId); return null; }
    case 'bot_memory_add': memory(b!.id, String(a.content), 'user'); changed(b!.id); return memories.at(-1);
    case 'bot_memory_update': {
      const m = memories.find((x) => x.id === a.memoryId);
      if (m) { m.content = String(a.content); m.updatedAt = Date.now(); }
      changed(b!.id);
      return m ?? null;
    }
    case 'bot_memory_delete': memories.splice(memories.findIndex((m) => m.id === a.memoryId), 1); changed(b!.id); return null;
    case 'bot_files': return [{ path: 'entregas/graficos.md', size: 4210, modifiedAt: now - 5e5 }, { path: 'recibidos/catálogo 2026.pdf', size: 3_400_000, modifiedAt: now - 9e6 }];
    case 'bot_quota': return b!.models.map((m: Row, i: number) => ({ agent: m.agent, model: m.model, usedPercent: i ? null : 62, resetsAt: null }));
    default: return null;
  }
}
