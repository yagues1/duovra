// Plantillas para revisar la Oficina en un navegador: `?bots=oficina` (5 bots y 1 sala),
// `?bots=oficina-grande` (14 bots y 3 salas, varios trabajando y uno pidiendo permiso),
// `?bots=oficina-descanso` (12 bots libres, para ver en marcha la Sala de Juegos y la Cafetería) y
// `?bots=oficina-mesa-briefing` (o `strategy`, `atelier`: 9 bots en la misma mesa, con puestos enfrentados).
// `?bots=oficina-fases` pone a la vez a quien piensa, lee, edita y espera un comando, con otro sin cuota, otro pidiendo permiso
// y una sala con pizarra; desde la página, `dispatchEvent(new CustomEvent('duovra-qa', { detail }))` repite un `bot-event`.
// Con el nombre de una especie al final (`oficina-grande-arch`), todos son de esa especie, cada uno de un color.
import { BUDDY_SHAPES } from '../lib/bots/buddy';
import { ROOM_KINDS, hash } from '../lib/bots/office/plan';
import { emitFixture } from '../lib/tauriTransport';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Demo {
  bots: Row[]; tasks: Row[]; rooms: Row[]; lives: Record<string, Row>; teamRuns: Record<string, Row>;
  bot: (id: string, name: string, role: string, shape: string, color: string, detail: string, extra?: Row) => Row;
  /** Turno en marcha del bot, con su tarea y su mensaje. */
  busy: (botId: string, prompt: string, items: Row[], task?: Row, live?: Row) => Row;
  read: (path: string) => Row;
  edit: (path: string) => Row;
}

const TEAM: [string, string, string, string, string, string][] = [
  ['lia', 'Lía', 'Investigación', 'pebble', 'lagoon', 'freckles'],
  ['nilo', 'Nilo', 'Documentación', 'arch', 'coral', 'antenna'],
  ['uma', 'Uma', 'Revisión de código', 'clover', 'plum', 'cheeks'],
  ['tobi', 'Tobi', 'QA y pruebas', 'triangle', 'mustard', 'ears'],
  ['otto', 'Otto', 'Resumen semanal', 'egg', 'jade', 'tuft'],
  ['sara', 'Sara', 'Arquitectura', 'wave', 'indigo', 'none'],
  ['bruno', 'Bruno', 'Redacción', 'capsule', 'bone', 'cheeks'],
  ['vera', 'Vera', 'Revisión crítica', 'circle', 'pink', 'antenna'],
  ['hugo', 'Hugo', 'Datos', 'egg', 'slate', 'ears'],
  ['alba', 'Alba', 'Diseño', 'arch', 'olive', 'tuft'],
  ['leo', 'Leo', 'Publicación', 'pebble', 'mustard', 'none'],
  ['noa', 'Noa', 'Soporte', 'clover', 'jade', 'freckles'],
  ['iker', 'Iker', 'Rendimiento', 'triangle', 'coral', 'antenna'],
  ['mara', 'Mara', 'Traducción', 'wave', 'pink', 'cheeks'],
];

let staged = false;

export function officeScene(scene: string, demo: Demo) {
  if (staged) return;
  staged = true;
  const { bots, tasks, rooms, lives, teamRuns, bot, busy, read, edit } = demo;
  const large = scene.startsWith('oficina-grande'), free = scene.startsWith('oficina-descanso'), phases = scene.startsWith('oficina-fases');
  const kind = ROOM_KINDS.find((k) => scene.startsWith(`oficina-mesa-${k}`)), only = BUDDY_SHAPES.find((s) => scene.endsWith(`-${s}`));
  const leader = only ? { mode: 'team', leaderAppearance: { v: 1, shape: only, color: 'mustard', detail: 'none' } } : { mode: 'team', leader: null };
  const now = Date.now();
  bots.splice(0, bots.length, ...TEAM.slice(0, large ? 14 : free ? 12 : kind ? 10 : phases ? 9 : 5).map(([id, name, role, shape, color, detail], i) => bot(id, name, role, only ?? shape, color, detail, { createdAt: now - 9e8 + i * 1000 })));
  tasks.length = rooms.length = 0;
  for (const id of Object.keys(lives)) delete lives[id];

  const room = (id: string, name: string, memberIds: string[], extra: Row = {}) => rooms.push({ id, name, memberIds, createdAt: now - 8e8 + rooms.length * 1000, updatedAt: now, lastMessage: null, ...extra });
  const team = (id: string, currentBotId: string, prompt: string, instruction: string, done: [string, string][], activeTaskId: string) => {
    teamRuns[id] = {
      id: `run-${id}`, roomId: id, prompt, attachments: [], currentBotId, previousBotId: done.at(-1)?.[0] ?? null, currentInstruction: instruction,
      handoffCount: done.length, maxHandoffs: 10, botAttempts: {}, state: 'running', pauseReason: null, pauseDetail: null, activeTaskId, createdAt: now - 6e5, finishedAt: null,
      turns: done.map(([botId, botName], i) => ({ turnIndex: i, botId, botName, action: 'result', toBotId: 'leader', content: '', artifacts: [], completedAt: now - 5e5 + i * 6e4 })),
    };
  };

  if (free) {
    room('room-producto', 'Producto', ['lia', 'nilo', 'uma']);
    return;
  }
  if (phases) {
    const doing = (id: string, kind: string, extra: Row = {}) => ({ id: `paso-${id}`, kind, status: 'running', ...extra });
    busy('lia', 'Decide qué librería encaja mejor.', [read('docs/licencias.md'), doing('lia', 'reasoning', { text: '' })]);
    busy('nilo', 'Encuentra dónde se usa el parser antiguo.', [doing('nilo', 'tool', { tool: 'Grep', input: { pattern: 'parseLegacy' } })]);
    busy('uma', 'Reescribe la guía de inicio.', [doing('uma', 'file_change', { changes: [{ path: 'docs/guia.md', kind: 'update', diff: '' }] })]);
    busy('tobi', 'Pasa las pruebas y arregla lo que falle.', [doing('tobi', 'command', { command: 'npm test' })]);
    busy('sara', 'Revisa las dependencias.', [read('package.json')], { state: 'waiting', waitReason: 'permission' }, {
      approvals: { 'ap-fases': { agent: 'claude', kind: 'command', tool: 'Bash', command: 'npm audit --omit=dev', cwd: 'C:\\Users\\Demo\\Proyectos\\Demo', options: ['accept', 'acceptForSession', 'decline'] } },
    });
    busy('otto', 'Resume la semana.', []);
    Object.assign(tasks.at(-1)!, { state: 'waiting', waitReason: 'quota', resumeAt: null });
    delete lives.otto;
    let id = 'room-pizarra-0';
    for (let i = 1; ROOM_KINDS[hash(id) % ROOM_KINDS.length] !== 'strategy'; i++) id = `room-pizarra-${i}`;
    room(id, 'Producto', ['bruno', 'vera'], leader);
    const draft = busy('bruno', 'Redacta la nota.', [doing('bruno', 'file_change', { changes: [{ path: 'entregas/nota.md', kind: 'update', diff: '' }] })], { source: `room:${id}:team:run-${id}:turn:1` }, { roomId: id });
    team(id, 'bruno', 'Prepara el anuncio', 'Redacta la nota', [], draft.id);
    addEventListener('duovra-qa', (event) => {
      const detail = (event as CustomEvent<Row>).detail;
      if (detail.teamTo) { Object.assign(teamRuns[id], { currentBotId: detail.teamTo }); emitFixture('bot-event', { type: 'roomChanged', roomId: id }); } else emitFixture('bot-event', detail);
    });
    return;
  }
  if (kind) {
    // El carácter de una sala sale de su identificador: se busca uno que dé el pedido.
    let id = 'room-mesa-0';
    for (let i = 1; ROOM_KINDS[hash(id) % ROOM_KINDS.length] !== kind; i++) id = `room-mesa-${i}`;
    const members = bots.map((b) => b.id);
    room(id, 'Mesa', members, leader);
    const turn = busy(members[0], 'Prepara la reunión.', [{ ...read('docs/reunion.md'), status: 'running' }], { source: `room:${id}:team:run-${id}:turn:1` }, { roomId: id });
    team(id, members[0], 'Preparad la reunión', 'Prepara la reunión', [], turn.id);
    return;
  }
  if (!large) {
    room('room-producto', 'Producto', ['lia', 'nilo'], leader);
    busy('uma', 'Revisa la ortografía de la web.', [{ ...read('web/inicio.md'), status: 'running' }]);
    return;
  }
  room('room-producto', 'Producto', ['lia', 'uma', 'nilo', 'sara'], leader);
  room('room-lanzamiento', 'Lanzamiento', ['bruno', 'vera', 'leo'], leader);
  room('room-calidad', 'Calidad', ['tobi', 'iker']);

  const review = busy('uma', 'Revisa la comparativa y valida la licencia.', [read('docs/licencias.md'), { ...read('entregas/comparativa.md'), status: 'running' }], { source: 'room:room-producto:team:run-room-producto:turn:3' }, { roomId: 'room-producto' });
  team('room-producto', 'uma', 'Compara las tres librerías de gráficos y recomienda una', 'Valida la licencia', [['lia', 'Lía']], review.id);
  const draft = busy('bruno', 'Redacta la nota de la versión 2.', [{ ...edit('entregas/nota.md'), status: 'running' }], { source: 'room:room-lanzamiento:team:run-room-lanzamiento:turn:2' }, { roomId: 'room-lanzamiento' });
  team('room-lanzamiento', 'bruno', 'Prepara el anuncio de la versión 2', 'Redacta la nota', [], draft.id);

  busy('hugo', 'Cruza las métricas de noviembre con las de octubre.', [{ ...read('datos/noviembre.csv'), status: 'running' }]);
  busy('alba', 'Dibuja tres propuestas para la portada.', [{ ...edit('entregas/portada.svg'), status: 'running' }]);
  busy('mara', 'Traduce la guía de inicio al inglés.', [{ ...edit('docs/en/start.md'), status: 'running' }]);
  busy('noa', 'Mira si hay avisos de seguridad en las dependencias.', [read('package.json')], { state: 'waiting', waitReason: 'permission' }, {
    approvals: { 'ap-oficina': { agent: 'claude', kind: 'command', tool: 'Bash', command: 'npm audit --omit=dev', cwd: 'C:\\Users\\Demo\\Proyectos\\Demo', options: ['accept', 'acceptForSession', 'decline'] } },
  });
}
