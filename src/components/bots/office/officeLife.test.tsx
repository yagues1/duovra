// 1.0.39 · La Oficina montada de verdad: clic, doble clic, ratón encima, café, muebles que se tocan, comandos que acaban y relevos.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bot, BotLive, BotRoom, BotSummary, BotTask } from '../../../lib/bots/api';
import type { RoomRun } from '../../../lib/bots/office/placement';
import { all, fire, installMiniDom, mountPoint } from '../../../test/miniDom';

const motion = vi.hoisted(() => ({ reduced: false, runs: {} as Record<string, unknown> }));
vi.mock('../../../lib/tauriTransport', () => ({ invoke: vi.fn(async () => null), listen: vi.fn(async () => () => undefined) }));
vi.mock('motion/react', async (load) => ({ ...(await load<typeof import('motion/react')>()), useReducedMotionConfig: () => motion.reduced }));
vi.mock('./useRoomRuns', () => ({ useRoomRuns: () => motion.runs }));

installMiniDom();
/** Quien vigila los atributos de la raíz: el DOM de pruebas no avisa solo. */
const watchers = new Set<() => void>();
Object.assign(globalThis, { MutationObserver: class { constructor(private run: () => void) {} observe() { watchers.add(this.run); } disconnect() { watchers.delete(this.run); } } });
// Cuadros con su hora, como en el navegador: sin ella un paseo no acabaría nunca.
Object.assign(globalThis, { requestAnimationFrame: (run: (time: number) => void) => setTimeout(() => run(Date.now()), 16) });
const setAway = (on: boolean) => act(async () => {
  if (on) document.documentElement.setAttribute('data-away', ''); else document.documentElement.removeAttribute('data-away');
  for (const run of [...watchers]) run();
});

const { createRoot } = await import('react-dom/client');
const { setLocale } = await import('../../../i18n');
const { useBots } = await import('../../../state/bots');
const { DEFAULT_CAPABILITIES } = await import('../../../lib/bots/api');
const { Office } = await import('./Office');

const bot = (id: string, name: string, createdAt: number): Bot => ({
  id, conversationId: `c-${id}`, name, role: 'Investigación', instructions: '', avatar: { v: 1, shape: 'arch', color: 'jade', detail: 'none' },
  permissionLevel: 'workspace', models: [], folders: [], limits: { maxTurnsPerTask: 0, maxTurnsPerDay: 0, maxTaskMinutes: 0, quotaStopPercent: 85 },
  fallbackMode: 'ask', capabilities: { ...DEFAULT_CAPABILITIES }, createdAt,
});
const LIA = bot('lia', 'Lía', 1), NOA = bot('noa', 'Noa', 2);
const summary = (b: Bot, task: Partial<BotTask> | null = null): BotSummary =>
  ({ bot: b, task: task && ({ id: 't', botId: b.id, state: 'running', source: 'user', prompt: 'x', createdAt: 1, startedAt: 1, finishedAt: null, ...task } as BotTask), last: null, queued: 0, turnsToday: 0, workDir: '' });
const step = (extra: object) => ({ id: 'i', kind: 'tool', tool: 'Read', status: 'running', input: { file_path: 'docs/guia.md' }, ...extra }) as never;
const live = (extra: Partial<BotLive> = {}): BotLive => ({ runId: 'r', messageId: 'm', items: [step({})], approvals: {}, ...extra });
const ROOM: BotRoom = { id: 'sala', name: 'Producto', memberIds: ['lia', 'noa'], blindIds: [], mode: 'team', maxHandoffs: 6, createdAt: 1, updatedAt: 1, lastMessage: null } as BotRoom;
const run = (currentBotId: string, leaderBusy = false): RoomRun => ({ teamRun: { id: 'tr', roomId: 'sala', state: 'running', currentBotId } as RoomRun['teamRun'], leaderBusy, leaderMood: 'working' });

const initial = useBots.getState();
const picked = { bot: vi.fn(), room: vi.fn(), back: vi.fn() };
let unmount: (() => void) | null = null, rerender: () => Promise<void> = async () => undefined;
const open = async (state: Partial<typeof initial>) => {
  useBots.setState(state);
  const root = createRoot(mountPoint() as unknown as Element);
  unmount = () => root.unmount();
  rerender = () => act(async () => root.render(<Office onPickBot={picked.bot} onPickRoom={picked.room} onBack={picked.back} />));
  await rerender();
};
const elements = () => all(document.body as never);
const button = (id: string) => elements().find((el) => el.attributes['data-bot'] === id)!;
const pose = (id: string) => { const svg = all(button(id) as never).find((el) => el.attributes['data-pose'])!; return `${svg.attributes['data-facing']} ${svg.attributes['data-pose']}`; };
const phaseIcon = (name: string) => elements().filter((el) => el.attributes['data-phase'] === name).length;
const tips = () => elements().filter((el) => el.attributes.class === 'sv-tip').map((el) => el.textContent);
const click = (id: string, detail = 1) => act(async () => fire(button(id), 'onClick', { detail }));
const furniture = (kind: string) => elements().find((el) => el.attributes['data-kind'] === kind && el.attributes.class === 'of-item')!;
const use = (kind: string) => act(async () => fire(furniture(kind), 'onClick'));
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); motion.reduced = false; motion.runs = {}; Object.values(picked).forEach((fn) => fn.mockReset()); });
afterEach(async () => {
  await act(async () => unmount?.());
  unmount = null;
  document.documentElement.removeAttribute('data-away');
  setLocale('es');
  useBots.setState(initial, true);
  vi.useRealTimers();
});

describe('fases a la vista', () => {
  it('cada fase lleva su icono y su postura; una señal la sustituye', async () => {
    await open({ bots: [summary(LIA, {}), summary(NOA, {})], live: { lia: live(), noa: live({ items: [step({ kind: 'command', command: 'npm test' })] }) } });
    expect([pose('lia'), pose('noa')]).toEqual(['ne scan', 'ne await']);
    expect([phaseIcon('read'), phaseIcon('run')]).toEqual([1, 1]);
    await act(async () => useBots.setState({ live: { lia: live({ approvals: { p: { options: [] } as never } }), noa: live({ items: [step({ kind: 'reasoning' })] }) } }));
    expect(pose('lia')).toBe('se ask');
    expect([phaseIcon('read'), phaseIcon('think')]).toEqual([0, 1]);
  });

  it('«Sin cuota» no lleva icono de fase ni gesticula, ni al pulsarlo', async () => {
    await open({ bots: [summary(LIA, { state: 'waiting', waitReason: 'quota', resumeAt: null })] });
    await click('lia');
    expect(pose('lia')).toBe('ne rest');
    expect(['think', 'read', 'edit', 'run'].map(phaseIcon)).toEqual([0, 0, 0, 0]);
    expect(document.body.textContent).toContain('Sin cuota');
    expect(document.body.textContent).not.toContain('Te necesita');
    expect(elements().some((el) => el.attributes['aria-label'] === 'Pasarle un café')).toBe(false);
  });

  it('al acabar un comando lo celebra o lo lamenta un momento y vuelve a lo suyo', async () => {
    const command = (extra: object) => ({ lia: live({ items: [step({ kind: 'command', command: 'npm test', ...extra })] }) });
    for (const [exitCode, gesture] of [[0, 'ne cheer'], [1, 'ne oops']] as const) {
      await act(async () => unmount?.());
      await open({ bots: [summary(LIA, {})], live: command({}) });
      expect(pose('lia')).toBe('ne await');
      await act(async () => useBots.setState({ live: command({ status: exitCode ? 'failed' : 'completed', exitCode }) }));
      expect(pose('lia')).toBe(gesture);
      await wait(1500);
      expect(pose('lia')).toBe('ne think');
    }
  });
});

describe('ratón', () => {
  it.each([['es', ['Lía', 'Investigación', 'Trabajando', 'Leyendo guia.md']], ['en', ['Lía', 'Investigación', 'Working', 'Reading guia.md']]] as const)('encima de un bot, una tarjeta con su rol, estado y paso (%s)', async (lang, words) => {
    setLocale(lang);
    await open({ bots: [summary(LIA, {})], live: { lia: live() } });
    expect(tips()).toEqual([]);
    await act(async () => fire(button('lia'), 'onPointerEnter', { pointerType: 'mouse' }));
    expect(tips()).toHaveLength(1);
    for (const word of words) expect(tips()[0]).toContain(word);
    expect(elements().filter((el) => 'title' in el.attributes)).toEqual([]);
    await act(async () => fire(button('lia'), 'onPointerLeave'));
    expect(tips()).toEqual([]);
  });

  it('un clic: mira a cámara, saluda y abre su ficha, sin tocar su turno', async () => {
    await open({ bots: [summary(LIA, {})], live: { lia: live() } });
    const before = useBots.getState().live;
    await click('lia');
    expect(pose('lia')).toBe('se hello');
    expect(button('lia').attributes['aria-expanded']).toBe('true');
    expect(elements().some((el) => el.attributes.class === 'of-spark')).toBe(true);
    expect(useBots.getState().live).toBe(before);
    await wait(1600);
    expect(pose('lia')).toBe('ne scan');
    expect(elements().some((el) => el.attributes.class === 'of-spark')).toBe(false);
  });

  it('desde la ficha se le pasa un café', async () => {
    await open({ bots: [summary(LIA, {})], live: { lia: live() } });
    await click('lia');
    await act(async () => fire(elements().find((el) => el.attributes['aria-label'] === 'Pasarle un café')!, 'onClick'));
    expect(pose('lia')).toBe('ne sip');
    expect(button('lia').attributes['aria-expanded']).toBe('false');
    await wait(3100);
    expect(pose('lia')).toBe('ne scan');
  });

  it('doble clic abre su chat o, si está en una sala, la sala', async () => {
    await open({ bots: [summary(LIA, {}), summary(NOA, { source: 'room:sala:team:tr:turn:1' })], rooms: [{ ...ROOM, memberIds: ['noa'] }], live: { lia: live(), noa: live({ roomId: 'sala' }) } });
    for (const id of ['lia', 'noa']) { await click(id); await click(id, 2); await act(async () => fire(button(id), 'onDoubleClick')); }
    expect(picked.bot.mock.calls).toEqual([['lia']]);
    expect(picked.room.mock.calls).toEqual([['sala']]);
    expect(button('lia').attributes['aria-expanded']).toBe('false');
  });
});

describe('muebles', () => {
  it('una lámpara baja, se apaga y vuelve; el bot de al lado la mira', async () => {
    await open({ bots: [summary(LIA)], rooms: [] });
    const dial = () => furniture('lamp').attributes['data-dial'];
    expect(dial()).toBeUndefined();
    const seen: (string | undefined)[] = [];
    for (let i = 0; i < 3; i++) { await use('lamp'); seen.push(dial()); }
    expect(seen).toEqual(['1', '2', undefined]);
  });

  it('la cafetera se pone en marcha un momento y quien está en la barra se gira', async () => {
    await open({ bots: [summary(LIA)], rooms: [] });
    await use('bar');
    expect(furniture('bar').attributes['data-busy']).toBe('');
    await wait(3300);
    expect(furniture('bar').attributes['data-busy']).toBeUndefined();
  });

  it('la pizarra gana o cambia una nota', async () => {
    const id = await (async () => { const { ROOM_KINDS, hash } = await import('../../../lib/bots/office/plan'); for (let i = 0; ; i++) if (ROOM_KINDS[hash(`s${i}`) % 3] === 'strategy') return `s${i}`; })();
    await open({ bots: [summary(LIA), summary(NOA)], rooms: [{ ...ROOM, id }] });
    const before = all(furniture('board') as never).length;
    await use('board');
    expect(all(furniture('board') as never).length).toBeGreaterThan(before);
  });
});

describe('relevos', () => {
  const both = { bots: [summary(LIA, { source: 'room:sala:team:tr:turn:1' }), summary(NOA)], rooms: [ROOM], live: { lia: live({ roomId: 'sala' }) } };
  it('el Líder y quien recibe el encargo se miran y asienten', async () => {
    motion.runs = { sala: run('leader', true) };
    await open(both);
    expect(pose('lead:sala')).toBe('se type');
    motion.runs = { sala: run('lia') };
    await rerender();
    await wait(300);
    expect(pose('lead:sala')).toMatch(/ nod$/);
    expect(pose('lia')).toMatch(/ nod$/);
    await wait(2000);
    expect([pose('lead:sala'), pose('lia')]).toEqual(['se type', 'nw present']);
  });
});

describe('quieta', () => {
  it('con la ventana detrás no queda ningún temporizador y los gestos caen; al volver, sigue', async () => {
    await open({ bots: [summary(LIA, {})], live: { lia: live() } });
    await click('lia');
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await setAway(true);
    expect(pose('lia')).toBe('ne scan');
    await wait(50); // El cuadro con el que la ficha coge el foco.
    expect(vi.getTimerCount()).toBe(0);
    await setAway(false);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('con movimiento reducido no hay gestos ni temporizadores, y las lámparas siguen respondiendo', async () => {
    motion.reduced = true;
    await open({ bots: [summary(LIA, {})], live: { lia: live() } });
    await click('lia');
    expect(pose('lia')).toBe('ne scan');
    expect(button('lia').attributes['aria-expanded']).toBe('true');
    expect(elements().some((el) => el.attributes['aria-label'] === 'Pasarle un café')).toBe(false);
    await use('lamp');
    expect(furniture('lamp').attributes['data-dial']).toBe('1');
    await wait(50);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ninguna animación de la Oficina vive fuera de `no-preference`, y todas se paran con la ventana detrás', async () => {
    const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
    const css: string = fs.readFileSync('src/styles/office.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    let outside = '', i = 0;
    for (const { index } of css.matchAll(/@media \(prefers-reduced-motion: no-preference\) \{/g)) {
      outside += css.slice(i, index);
      let depth = 0;
      for (i = css.indexOf('{', index); i < css.length; i++) { if (css[i] === '{') depth++; else if (css[i] === '}' && --depth === 0) break; }
      const block = css.slice(index, i);
      for (const [selector] of block.matchAll(/^ {2}\S[^{]*(?=\{)/gm)) expect(selector).toContain(":root:not([data-intensity='reduced'], [data-animations='off'])");
    }
    outside += css.slice(i);
    expect(outside).not.toMatch(/animation(-name)?: (of|dv)-/);
    for (const part of ['.of-item *', '.of-bot *', '.of-over *']) expect(css).toMatch(new RegExp(`:root\\[data-away\\] \\.office [^{]*\\${part.replace('*', '\\*')}[^{]*\\{ animation-play-state: paused !important; \\}`));
  });
});
