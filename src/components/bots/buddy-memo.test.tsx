// 1.0.36 · `<Buddy>` y las filas del equipo están memorizados: no se repintan con cada fragmento de otro bot,
// pero reaccionan siempre a su estado, su aspecto y el idioma.
import { act, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, installMiniDom, mountPoint, type Mounted } from '../../test/miniDom';
import type { Avatar } from '../../lib/bots/buddy';

vi.mock('../../lib/tauriTransport', () => ({ invoke: vi.fn(async () => null), listen: vi.fn(async () => () => undefined) }));
const drawn = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../lib/bots/buddy', async (original) => {
  const actual = await original<typeof import('../../lib/bots/buddy')>();
  // Cada dibujo de `Buddy` pide su geometría una vez.
  return { ...actual, buddyShape: (shape: Avatar['shape']) => { drawn.count++; return actual.buddyShape(shape); } };
});

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { setLocale } = await import('../../i18n');
const { useBots } = await import('../../state/bots');
const { DEFAULT_CAPABILITIES } = await import('../../lib/bots/api');
const { Buddy } = await import('./Buddy');
const { TeamRow } = await import('./BotsView');
type BotSummary = import('../../lib/bots/api').BotSummary;

const look = (extra: Partial<Avatar> = {}): Avatar => ({ v: 1, shape: 'circle', color: 'lagoon', detail: 'none', ...extra });
const initial = useBots.getState();
let root: ReturnType<typeof createRoot>;
let host: Mounted;
const render = (ui: ReactElement) => act(async () => root.render(ui));
const svg = () => all(host).find((el) => el.nodeName.toLowerCase() === 'svg')!;
beforeEach(() => {
  useBots.setState(initial, true);
  host = mountPoint();
  root = createRoot(host as unknown as Element);
  drawn.count = 0;
});
afterEach(async () => { await act(async () => root.unmount()); setLocale('es'); });

describe('Buddy memorizado', () => {
  it('un objeto de aspecto nuevo con los mismos valores no lo vuelve a dibujar', async () => {
    await render(<Buddy avatar={look()} size={40} mood="idle" />);
    const once = drawn.count;
    expect(once).toBeGreaterThan(0);
    await render(<Buddy avatar={look()} size={40} mood="idle" />);
    expect(drawn.count).toBe(once);
  });

  it('cada propiedad y cada campo del aspecto lo actualizan', async () => {
    const base = { avatar: look(), size: 40, mood: 'idle' } as const;
    const changes: Partial<Parameters<typeof Buddy>[0]>[] = [
      { mood: 'working' }, { mood: 'error' }, { state: 'waiting' }, { size: 72 }, { variant: 'avatar' }, { ack: true }, { still: true }, { className: 'x' },
      { avatar: look({ shape: 'wave' }) }, { avatar: look({ color: 'plum' }) }, { avatar: look({ detail: 'antenna' }) },
    ];
    for (const change of changes) {
      await render(<Buddy {...base} />);
      const before = drawn.count;
      await render(<Buddy {...base} {...change} />);
      expect(drawn.count, JSON.stringify(change)).toBeGreaterThan(before);
    }
    await render(<Buddy {...base} mood="working" />);
    expect(svg().attributes['data-mood']).toBe('working');
    await render(<Buddy {...base} mood="paused" />);
    expect(svg().attributes['data-mood']).toBe('paused');
  });
});

describe('fila del equipo memorizada', () => {
  const summary = (id: string): BotSummary => ({
    bot: { id, conversationId: `conv-${id}`, name: id, role: '', instructions: '', avatar: look(), permissionLevel: 'workspace', models: [], folders: [],
      limits: {}, fallbackMode: 'ask', capabilities: DEFAULT_CAPABILITIES, paused: false },
    task: null, last: null, queued: 0, activeTurn: 0, turnsToday: 0, workDir: '',
  } as unknown as BotSummary);
  const pick = () => undefined;
  const live = (items: unknown[], approvals = {}) => ({ runId: 'r', messageId: 'm', taskId: 't', roomId: null, items, approvals }) as never;

  it('ignora lo que escribe otro bot y sigue su propio turno y el idioma', async () => {
    const lia = summary('lia');
    const ui = () => <TeamRow summary={lia} current={false} onPick={pick} />;
    await render(ui());
    const idle = host.textContent;
    const once = drawn.count;
    await act(async () => useBots.setState({ live: { otro: live([{ id: 't', kind: 'text', text: 'hola' }]) } }));
    await render(ui());
    expect(drawn.count).toBe(once);
    await act(async () => useBots.setState({ live: { lia: live([]) } }));
    const row = () => all(host).find((el) => el.attributes.class === 'team-item')!;
    expect([row().attributes['data-mood'], svg().attributes['data-mood']]).toEqual(['working', 'working']);
    await act(async () => useBots.setState({ live: { lia: live([], { p: { kind: 'command' } }) } }));
    expect(row().attributes['data-moment']).toBe('needs');
    await act(async () => useBots.setState({ live: {} }));
    expect(host.textContent).toBe(idle);
    await act(async () => setLocale('en'));
    expect(host.textContent).not.toBe(idle);
  });
});

it('sin foco se pausan todas las animaciones continuas de Bots', async () => {
  const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
  const css = (fs.readFileSync('src/styles/bots.css', 'utf8') as string).replace(/\r\n/g, '\n');
  const rule = css.match(/:root\[data-away\] :is\(([^)]*)\) \{\s*animation-play-state: paused !important;\s*\}/);
  expect(rule?.[1].split(',').map((s) => s.trim())).toEqual(['.buddy *', '.work-pulse', '.bots .activity-pulse']);
  // Si aparece otra animación infinita en esta hoja, tiene que entrar en la pausa.
  const names = new Set([...css.matchAll(/animation:([^;]*infinite[^;]*);/g)].flatMap((m) => [...m[1].matchAll(/(?:^|,)\s*([\w-]+)/g)].map((n) => n[1])));
  expect([...names].filter((n) => !n.startsWith('dv-') && n !== 'work-breathe')).toEqual([]);
});
