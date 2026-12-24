// 1.0.38 · Fichas de la Oficina: qué enseñan y que cada botón hace solo lo suyo. También la escena entera, ya montada.
import { act, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, fire, installMiniDom, mountPoint } from '../../../test/miniDom';

const transport = vi.hoisted(() => ({ invoke: vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null) }));
vi.mock('../../../lib/tauriTransport', () => ({ invoke: transport.invoke, listen: vi.fn(async () => () => undefined) }));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { setLocale } = await import('../../../i18n');
const { useBots } = await import('../../../state/bots');
const { botsApi, DEFAULT_CAPABILITIES } = await import('../../../lib/bots/api');
const { officeState } = await import('../../../lib/bots/office/placement');
const { BotCard, RoomCard } = await import('./OfficePopover');
const { Office } = await import('./Office');
const { along } = await import('./OfficeBot');
const { OfficeBuddy } = await import('./OfficeBuddy');
const { BUDDY_SHAPES, BUDDY_DETAILS } = await import('../../../lib/bots/buddy');

type Bot = import('../../../lib/bots/api').Bot;
type BotLive = import('../../../lib/bots/api').BotLive;
type BotRoom = import('../../../lib/bots/api').BotRoom;
type BotSummary = import('../../../lib/bots/api').BotSummary;
type BotTask = import('../../../lib/bots/api').BotTask;

const LIA: Bot = {
  id: 'lia', conversationId: 'conv-lia', name: 'Lía', role: 'Investigación', instructions: '', avatar: { v: 1, shape: 'arch', color: 'jade', detail: 'antenna' },
  permissionLevel: 'workspace', models: [], folders: [], limits: { maxTurnsPerTask: 0, maxTurnsPerDay: 0, maxTaskMinutes: 0, quotaStopPercent: 85 },
  fallbackMode: 'ask', capabilities: { ...DEFAULT_CAPABILITIES }, createdAt: 1,
};
const NOA: Bot = { ...LIA, id: 'noa', name: 'Noa', conversationId: 'conv-noa', createdAt: 2 };
const summary = (bot: Bot, task: Partial<BotTask> | null = null): BotSummary =>
  ({ bot, task: task && ({ id: 't', botId: bot.id, state: 'running', source: 'user', prompt: 'Compara las tres librerías', createdAt: 1, startedAt: 1, finishedAt: null, ...task } as BotTask), last: null, queued: 0, turnsToday: 0, workDir: '' });
const ask = { agent: 'claude', kind: 'command', tool: 'Bash', command: 'npm audit', cwd: 'C:\\demo', options: ['accept', 'acceptForSession', 'decline'] } as never;
const live = (extra: Partial<BotLive> = {}): BotLive => ({ runId: 'r', messageId: 'm', items: [], approvals: {}, ...extra }) as BotLive;
const ROOM: BotRoom = { id: 'sala', name: 'Producto', memberIds: ['lia', 'noa'], blindIds: [], mode: 'team', maxHandoffs: 6, createdAt: 1, updatedAt: 1, lastMessage: null };

const initial = useBots.getState();
let unmount: (() => void) | null = null;
const mount = async (ui: ReactElement) => {
  const root = createRoot(mountPoint() as unknown as Element);
  unmount = () => root.unmount();
  await act(async () => root.render(ui));
};
const elements = () => all(document.body as never);
const text = () => document.body.textContent ?? '';
const buttons = () => elements().filter((el) => el.tagName === 'BUTTON').map((el) => el.textContent.trim());
const press = (label: string) => act(async () => fire(elements().find((el) => el.tagName === 'BUTTON' && el.textContent.trim() === label)!, 'onClick'));

beforeEach(() => { transport.invoke.mockReset().mockResolvedValue(null); });
afterEach(async () => {
  await act(async () => unmount?.());
  unmount = null;
  setLocale('es');
  useBots.setState(initial, true);
  vi.restoreAllMocks();
});

describe('ficha de un bot', () => {
  const noop = () => undefined;
  const show = async (s: BotSummary, turn?: BotLive, over: { onChat?: () => void; onClose?: () => void; activity?: 'pingpong' } = {}) => {
    const lives = turn ? { [s.bot.id]: turn } : {};
    useBots.setState({ bots: [s], live: lives });
    await mount(<BotCard summary={s} place={officeState({ bots: [s], rooms: [], live: lives }).places[0]} activity={over.activity} onChat={over.onChat ?? noop} onClose={over.onClose ?? noop} />);
  };

  it('en reposo solo abre su chat, y cierra la ficha al hacerlo', async () => {
    const onChat = vi.fn(), onClose = vi.fn();
    await show(summary(LIA), undefined, { onChat, onClose });
    expect(buttons()).toEqual(['Abrir chat']);
    await press('Abrir chat');
    expect([onChat.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);
  });

  it.each([['es', 'Jugando al ping-pong'], ['en', 'Playing ping-pong']] as const)('jugando lo dice en %s, y trabajando deja de decirlo', async (lang, words) => {
    setLocale(lang);
    await show(summary(LIA), undefined, { activity: 'pingpong' });
    expect(text()).toContain(words);
    await act(async () => unmount?.());
    await show(summary(LIA, {}), live(), { activity: 'pingpong' });
    expect(text()).not.toContain(words);
  });

  it('trabajando enseña su encargo y se puede detener', async () => {
    const stop = vi.spyOn(botsApi, 'stop').mockResolvedValue(undefined);
    await show(summary(LIA, {}), live());
    expect(text()).toContain('Compara las tres librerías');
    expect(buttons()).toEqual(['Abrir chat', 'Detener']);
    await press('Detener');
    expect(stop).toHaveBeenCalledExactlyOnceWith('lia');
  });

  it.each([['Aprobar', 'accept'], ['Denegar', 'decline']])('esperando permiso enseña el comando entero y «%s» responde %s', async (label, decision) => {
    await show(summary(LIA, { state: 'waiting', waitReason: 'permission' }), live({ approvals: { p1: ask } }));
    expect(text()).toContain('npm audit');
    expect(buttons()).toEqual(['Aprobar', 'Denegar', 'Abrir chat', 'Detener']);
    await press(label);
    expect(transport.invoke).toHaveBeenCalledWith('respond_approval', expect.objectContaining({ approvalId: 'p1', decision }));
  });

  it('en inglés dice lo mismo', async () => {
    setLocale('en');
    await show(summary(LIA, { state: 'waiting', waitReason: 'permission' }), live({ approvals: { p1: ask } }));
    expect(buttons()).toEqual(['Approve', 'Deny', 'Open chat', 'Stop']);
  });
});

describe('ficha de una sala', () => {
  it('enseña miembros y progreso del encargo, y abre la sala', async () => {
    const teamRun = { id: 'tr', roomId: 'sala', prompt: 'Prepara el anuncio', state: 'running', currentBotId: 'noa', turns: [{ turnIndex: 0, botId: 'lia', action: 'result', artifacts: [] }], botAttempts: {}, handoffCount: 1, maxHandoffs: 6 } as never;
    vi.spyOn(botsApi, 'roomThread').mockResolvedValue({ room: ROOM, messages: [], delegations: [], teamRun, leader: { messages: [], live: null } } as never);
    const onOpen = vi.fn(), onClose = vi.fn();
    await mount(<RoomCard room={ROOM} bots={[summary(LIA), summary(NOA)]} run={{ teamRun, leaderBusy: false, leaderMood: 'working' }} onOpen={onOpen} onClose={onClose} />);
    for (const part of ['Producto', '2 bots', 'Prepara el anuncio', '1 entrega hecha', 'Lía, Noa']) expect(text()).toContain(part);
    await press('Abrir sala');
    expect([onOpen.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('escena', () => {
  const stage = () => {
    const bots = [summary(LIA, { state: 'waiting', waitReason: 'permission' }), summary(NOA)];
    // En el servidor zustand sirve el estado inicial: se pone ahí para dibujar sin navegador.
    Object.assign(useBots.getInitialState(), { bots, rooms: [ROOM], live: { lia: live({ approvals: { p1: ask } }) } });
    return renderToStaticMarkup(<Office onPickBot={() => undefined} onPickRoom={() => undefined} onBack={() => undefined} />);
  };
  afterEach(() => { Object.assign(useBots.getInitialState(), { bots: [], rooms: [], live: {} }); });

  it('todo lo que se pulsa tiene nombre accesible, sin globos nativos', () => {
    const html = stage();
    expect(html).not.toMatch(/\stitle=/);
    expect(html).toContain('aria-label="Lía. Pide permiso"');
    expect(html).toContain('aria-label="Sala Producto"');
    for (const name of ['Alejar', 'Acercar']) expect(html).toContain(`aria-label="${name}"`);
    expect(html).toContain('1 te necesita');
    expect(html.match(/class="of-bot"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Noa. Tomando un café"');
    for (const zone of ['Sala de juegos', 'Cafetería']) expect(html).toContain(zone);
  });

  it('las sombras y la luz son relleno normal: ni un filtro SVG', () => {
    expect(stage()).not.toMatch(/undefined|NaN/);
    expect(stage()).not.toMatch(/<filter|feDropShadow|feGaussianBlur/);
  });
});

it('el paseo avanza por el camino y mira hacia donde va', () => {
  const way = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 3 }];
  expect(along(way, 1)).toEqual({ x: 1, y: 0, face: 'se', leg: 0 });
  expect(along(way, 3)).toEqual({ x: 2, y: 1, face: 'sw', leg: 1 });
  expect(along(way, 99)).toEqual({ x: 2, y: 3, face: 'sw', leg: 1 });
  const back = way.toReversed();
  expect([along(back, 1).face, along(back, 4).face]).toEqual(['ne', 'nw']);
});

describe('gestos y pantallas', () => {
  /** La Oficina dibujada con ese estado; `figures` y `lit`, lo que hace cada bot y qué está encendido. */
  const stage = (state: Partial<ReturnType<typeof useBots.getState>>) => {
    Object.assign(useBots.getInitialState(), { bots: [], rooms: [], live: {}, globalPaused: false, ...state });
    try {
      const html = renderToStaticMarkup(<Office onPickBot={() => undefined} onPickRoom={() => undefined} onBack={() => undefined} />);
      const figures = [...html.matchAll(/data-bot="([^"]+)".*?data-facing="(\w+)" data-pose="(\w+)"/gs)].map(([, id, face, pose]) => `${id} ${face} ${pose}`);
      const lit = [...html.matchAll(/data-kind="(\w+)" data-power="(\w+)"/g)].map(([, kind, power]) => `${kind} ${power}`);
      return { html, figures, lit, laptops: html.match(/class="of-laptop" data-open/g)?.length ?? 0 };
    } finally { Object.assign(useBots.getInitialState(), { bots: [], rooms: [], live: {}, globalPaused: false }); }
  };
  const writing = { items: [{ id: 'i', kind: 'text', status: 'running' }] } as unknown as Partial<BotLive>;

  it('en su escritorio, de cara al monitor encendido; pidiendo permiso, vuelto hacia el usuario', () => {
    const work = stage({ bots: [summary(LIA, {})], live: { lia: live(writing) } });
    expect(work.figures).toEqual(['lia ne type']);
    expect(work.lit).toEqual(['desk on']);
    const wait = stage({ bots: [summary(LIA, { state: 'waiting', waitReason: 'permission' })], live: { lia: live({ approvals: { p1: ask } }) } });
    expect(wait.figures).toEqual(['lia se ask']);
    expect(wait.lit).toEqual(['desk ask']);
    expect(wait.html).toContain('<b>Pide permiso</b>');
  });

  it('sin cuota muestra su propia señal tenue, postura rest y nunca activa «te necesita»', () => {
    const q = stage({ bots: [summary(LIA, { state: 'waiting', waitReason: 'quota', resumeAt: null })] });
    expect(q.figures).toEqual(['lia ne rest']);
    expect(q.lit).toEqual([]);
    expect(q.html).toContain('data-signal="quota"');
    expect(q.html).toContain('<b>Sin cuota</b>');
    expect(q.html).not.toContain('Te necesita');
    expect(q.html).not.toContain('te necesita');
    setLocale('en');
    const qEn = stage({ bots: [summary(LIA, { state: 'waiting', waitReason: 'quota', resumeAt: null })] });
    expect(qEn.html).toContain('<b>Out of quota</b>');
    expect(qEn.html).not.toContain('Needs you');
  });

  it('el portátil solo está abierto para quien se sienta a trabajar en la sala', () => {
    expect(stage({ bots: [summary(LIA), summary(NOA)], rooms: [ROOM] }).laptops).toBe(0);
    const met = stage({ bots: [summary(LIA, { source: 'room:sala:team:r:turn:1' }), summary(NOA)], rooms: [ROOM], live: { lia: live({ ...writing, roomId: 'sala' }) } });
    // Lía presenta de pie; siguen la sesión Noa y el Líder, cada uno en el suyo.
    expect(met.figures).toContain('lia nw present');
    expect(met.figures.filter((f) => f.endsWith(' type'))).toHaveLength(2);
    expect(met.laptops).toBe(2);
  });

  it('un juego se anima solo con quien juega presente', () => {
    const two = stage({ bots: [summary(LIA), summary(NOA)] });
    expect(two.figures).toEqual(['lia se paddle', 'noa nw paddle']);
    expect(two.lit).toEqual(['pingpong on']);
    expect(two.html).toContain('of-ball');
    const one = stage({ bots: [summary(LIA)] });
    expect(one.lit.filter((l) => l.startsWith('pingpong'))).toEqual([]);
    expect(one.html).not.toContain('of-ball');
  });
});

it('con todo en pausa nadie juega ni tiene nada entre manos', () => {
  Object.assign(useBots.getInitialState(), { bots: [summary(LIA), summary(NOA)], rooms: [], live: {}, globalPaused: true });
  try {
    const html = renderToStaticMarkup(<Office onPickBot={() => undefined} onPickRoom={() => undefined} onBack={() => undefined} />);
    expect(html).toContain('aria-label="Noa. En pausa"');
    expect(html).toContain('data-pose="rest"');
    expect(html).not.toMatch(/data-power|data-prop|data-pose="(?!rest)|of-ball/);
  } finally { Object.assign(useBots.getInitialState(), { bots: [], globalPaused: false }); }
});

describe('mascota en tres cuartos', () => {
  /** Cientos de dibujos por caso: con el equipo cargado, los 5 s de serie no bastan. */
  const MANY = 30_000;
  type Look = Parameters<typeof OfficeBuddy>[0];
  const POSES: Look['pose'][] = ['rest', 'walk', 'type', 'scan', 'think', 'await', 'ask', 'fail', 'present', 'joystick', 'pad', 'paddle', 'board', 'cup', 'book', 'chat', 'cheer', 'oops', 'sip', 'stretch', 'peek', 'hello', 'nod'];
  const draw = (shape: Look['avatar']['shape'], facing: Look['facing'], pose: Look['pose'], detail: Look['avatar']['detail'] = 'none') =>
    renderToStaticMarkup(<OfficeBuddy avatar={{ v: 1, shape, color: 'jade', detail }} size={70} mood="idle" facing={facing} pose={pose} />);
  /** Lo dibujado, sin la orientación ni el reflejo. */
  const inside = (html: string) => html.replace(/^<svg[^>]*>/, '').replace('<g transform="translate(64 0) scale(-1 1)"><ellipse data-part="shadow"', '<g><ellipse data-part="shadow"');

  it.each(BUDDY_SHAPES)('%s: las vistas a izquierda y derecha son el mismo dibujo reflejado, sin valores rotos', (shape) => {
    for (const pose of POSES) for (const detail of BUDDY_DETAILS) for (const [right, left] of [['se', 'sw'], ['ne', 'nw']] as const) {
      const html = draw(shape, right, pose, detail);
      expect(html).not.toMatch(/NaN|undefined|Infinity/);
      expect(inside(draw(shape, left, pose, detail))).toBe(inside(html));
    }
  }, MANY);

  it('los brazos llevan el relleno del cuerpo; los del Búho son sus alas', () => {
    for (const shape of BUDDY_SHAPES) for (const pose of POSES) for (const facing of ['se', 'ne'] as const) {
      // Al teclear de frente los pone enteros el portátil: aquí saldrían dobles.
      if ((pose === 'type' || pose === 'scan') && facing === 'se') { expect(draw(shape, facing, pose), shape).not.toContain('data-arm'); continue; }
      const limbs = [...draw(shape, facing, pose).matchAll(/<g data-arm="\w+"[^>]*>(?:<g transform[^>]*><g data-prop.*?<\/g><\/g>)?<path d="[^"]+" fill="([^"]+)"/g)].map((m) => m[1]);
      expect(limbs.length, `${shape} ${facing} ${pose}`).toBeGreaterThan(0);
      for (const fill of limbs) expect(fill, `${shape} ${facing} ${pose}`).toMatch(shape === 'egg' ? /^#0D6E7A$/ : /-body\)$/);
    }
  }, MANY);

  it.each(['pad', 'cup', 'book'] as const)('%s: de frente va delante del torso; de espaldas, el cuerpo lo tapa', (pose) => {
    for (const shape of BUDDY_SHAPES) {
      const [front, back] = (['se', 'ne'] as const).map((facing) => { const html = draw(shape, facing, pose, 'cheeks'); return html.indexOf(`data-prop="${pose}"`) - html.indexOf('data-part="body"'); });
      expect(front, shape).toBeGreaterThan(0);
      expect(back, shape).toBeLessThan(0);
    }
  });

  /** Centro horizontal de cada rasgo, con los giros de la cabeza aplicados (la inclinación del cuerpo los mueve juntos). */
  const features = (html: string) => {
    const at: Record<string, number[]> = {};
    const stack: { k: number; dx: number; nose: boolean }[] = [{ k: 1, dx: 0, nose: false }];
    for (const [tag, close, name, attrs] of html.slice(html.indexOf('<g data-head="">')).matchAll(/<(\/?)(\w+)([^>]*)>/g)) {
      if (close) { if (name === 'g' && stack.length > 1) stack.pop(); continue; }
      const top = stack[stack.length - 1];
      const by = /transform="(?:matrix\(([\d.]+) 0 0 1 |translate\()(-?[\d.]+)/.exec(attrs);
      const here = by ? { ...top, k: top.k * Number(by[1] ?? 1), dx: top.dx + top.k * Number(by[2]) } : top;
      if (name === 'g') { stack.push({ ...here, nose: here.nose || attrs.includes('data-nose') }); continue; }
      const d = / d="([^"]+)"/.exec(attrs)?.[1].replace(/H(-?[\d.]+)/g, 'L$1 0');
      const xs = d ? [...d.matchAll(/(-?[\d.]+) -?[\d.]+/g)].map((m) => Number(m[1])) : [Number(/ cx="([\d.]+)"/.exec(attrs)?.[1])];
      const x = here.k * (Math.min(...xs) + Math.max(...xs)) / 2 + here.dx;
      if (tag.includes('data-eye')) (at.eyes ??= []).push(x);
      if (tag.includes('data-mouth')) (at.mouth ??= []).push(x);
      if (here.nose) (at.nose ??= []).push(x);
      if (tag.includes('-face)')) (at.notch ??= []).push(here.k * xs[0] + here.dx);
    }
    return Object.fromEntries(Object.entries(at).map(([key, xs]) => [key, xs.reduce((a, b) => a + b, 0) / xs.length]));
  };

  it.each(['egg', 'arch', 'capsule'] as const)('%s: ojos, nariz y boca comparten eje en todas las expresiones y posturas', (shape) => {
    for (const facing of ['se', 'sw'] as const) for (const mood of ['idle', 'working', 'waiting', 'error', 'walking', 'paused'] as const) for (const pose of POSES) for (const ack of [false, true]) {
      const { eyes, nose, mouth, notch } = features(renderToStaticMarkup(<OfficeBuddy avatar={{ v: 1, shape, color: 'jade', detail: 'none' }} size={70} mood={mood} facing={facing} pose={pose} ack={ack} />));
      const where = `${facing} ${mood} ${pose}`;
      expect(Math.abs(mouth - eyes), `boca ${where}`).toBeLessThan(0.05);
      expect(Math.abs(nose - mouth), `nariz ${where}`).toBeLessThan(0.05);
      // La «V» de la máscara del Búho cae sobre el pico.
      if (shape === 'egg') expect(Math.abs(notch - nose), `máscara ${where}`).toBeLessThan(0.05);
    }
  }, MANY);
});

it('ninguna pieza dibujada con `transform` recibe el origen de giro del CSS: la cola y el halo se quedan en su anclaje', async () => {
  const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
  const css = `${fs.readFileSync('src/styles/bots.css', 'utf8')}${fs.readFileSync('src/styles/office.css', 'utf8')}`;
  // Con `transform-box: fill-box`, el atributo `transform` del SVG también giraría o se reflejaría sobre el centro de la pieza.
  const boxed = [...css.matchAll(/([^{}]+)\{[^{}]*transform-box: fill-box/g)].flatMap(([, s]) => [...s.matchAll(/\[data-(part|prop|foot)(?:='(\w+)')?\]/g)].map((m) => ({ attr: `data-${m[1]}`, value: m[2] })));
  expect(boxed.length).toBeGreaterThan(3);
  expect(boxed.some((b) => b.attr === 'data-part' && !b.value)).toBe(false);
  for (const shape of BUDDY_SHAPES) for (const detail of BUDDY_DETAILS) for (const facing of ['se', 'sw', 'nw', 'ne'] as const) {
    const html = renderToStaticMarkup(<OfficeBuddy avatar={{ v: 1, shape, color: 'jade', detail }} size={70} mood="idle" facing={facing} pose="type" />);
    for (const [tag] of html.matchAll(/<[a-z]+[^>]*\stransform="[^>]*>/g)) for (const { attr, value } of boxed) {
      expect(tag.includes(value ? `${attr}="${value}"` : `${attr}=`), `${shape} ${detail} ${facing}: ${tag}`).toBe(false);
    }
  }
});

it('tecleando de espaldas, el brazo va del hombro al teclado sin asomar más allá de la mano ni colgar en curva', async () => {
  const { planOffice } = await import('../../../lib/bots/office/plan');
  const { handsOn, toBody } = await import('../../../lib/bots/office/body');
  const { isBack } = await import('../../../lib/bots/office/facing');
  const plan = planOffice(Array.from({ length: 9 }, (_, i) => ({ id: `b${i}`, color: 'jade' as const })), [{ id: 'mesa', members: 9 }]);
  const spots = [...Object.values(plan.desks).slice(0, 1), ...plan.rooms[0].seats].filter((s) => s.keys && isBack(s.face));
  expect(new Set(spots.map((s) => s.face))).toEqual(new Set(['ne', 'nw']));
  for (const shape of BUDDY_SHAPES) for (const spot of spots) {
    const on = handsOn(spot.keys!, spot.face), seat = [spot.x, spot.y, spot.z] as const;
    const hands = { near: toBody(seat, spot.face, on.near), far: toBody(seat, spot.face, on.far) };
    const html = renderToStaticMarkup(<OfficeBuddy avatar={{ v: 1, shape, color: 'jade', detail: 'none' }} size={70} mood="working" facing={spot.face} pose="type" hands={hands} />);
    const arm = /data-arm="near"[^>]*><path d="M([\d.-]+) ([\d.-]+) Q([\d.-]+) ([\d.-]+) /.exec(html)!;
    const [, y0, bx, by] = arm.slice(1).map(Number);
    expect(bx, `${shape} ${spot.face}: codo por fuera de la mano`).toBeLessThan(hands.near[0]);
    expect(by, `${shape} ${spot.face}: codo colgando`).toBeLessThan(Math.max(y0, hands.near[1]) + 6);
  }
});

it('el vapor de la cafetera calla con la ventana detrás y con movimiento reducido', async () => {
  const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
  const css: string = fs.readFileSync('src/styles/office.css', 'utf8');
  // La única regla que lo anima vive dentro de `no-preference` y respeta los ajustes de la aplicación.
  const rules = [...css.matchAll(/([^{}]*)\.of-vapor \{ animation/g)];
  expect(rules).toHaveLength(1);
  expect(rules[0][1]).toContain(":root:not([data-intensity='reduced'], [data-animations='off'])");
  const block = css.lastIndexOf('@media', rules[0].index! + rules[0][1].length);
  expect(css.slice(block, block + 60)).toContain('prefers-reduced-motion: no-preference');
  expect(css).toMatch(/:root\[data-away\] \.office :is\(\.of-item \*, \.of-bot \*\) \{ animation-play-state: paused !important; \}/);
});
