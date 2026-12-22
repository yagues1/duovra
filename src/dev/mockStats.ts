/**
 * Estadísticas de desarrollo: genera turnos sintéticos y los agrupa con el mismo contrato que `db/stats.rs`,
 * de modo que periodo, proveedor, modelo y proyecto filtran de verdad en el navegador. Nunca son datos reales.
 *
 * `?estadisticas=vacias` (sin actividad), `error` (fallo de lectura) y `antiguas` (turnos sin tokens ni encargos).
 */
import type { BotsStatsOverview, BotStatRow, ModelRow, RoomStatRow, StatsOverview, StatsQuery, TokenRow, WorkOrigin } from '../lib/statsOverview';
import type { AgentId } from '../lib/types';

const DAY = 86_400_000;
const BUCKET = 15 * 60_000;

interface Turn {
  at: number; agent: AgentId; model: string; status: 'completed' | 'failed' | 'stopped'; ms: number;
  fresh: number; read: number; write: number; output: number; measured: boolean;
  project: string; session: string;
  bot?: string; room?: string; origin?: WorkOrigin; denied: number; files: number;
}

const PROJECTS = [['p1', 'Demo'], ['p2', 'Duovra Web'], ['p3', 'Proyecto con un nombre bastante largo para la lista']] as const;
const BOTS: Record<string, Pick<BotStatRow, 'name' | 'avatar'> & { agent: AgentId; model: string }> = {
  leader: { name: 'Líder', avatar: null, agent: 'claude', model: 'claude-sonnet-5-6' },
  b1: { name: 'Lía', avatar: { shape: 'clover', color: 'coral', detail: 'freckles' }, agent: 'claude', model: 'claude-haiku-5-5' },
  b2: { name: 'Nilo', avatar: { shape: 'arch', color: 'slate', detail: 'antenna' }, agent: 'codex', model: 'gpt-6-luna' },
  b3: { name: 'Revisora de documentación técnica', avatar: { shape: 'circle', color: 'olive', detail: 'none' }, agent: 'codex', model: 'gpt-6-luna' },
};
const ROOMS: Record<string, string> = { r1: 'Lanzamiento', r2: 'Investigación de mercado y competencia', direct: '', deleted: '' };

/** Generador determinista (mulberry32): la revisión visual no cambia entre recargas. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function turns(now: number, old: boolean): Turn[] {
  const next = random(20);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)];
  const out: Turn[] = [];
  for (let day = 0; day < 75; day++) {
    const n = Math.round(5 + 9 * next());
    for (let i = 0; i < n; i++) {
      const at = now - day * DAY - Math.floor(next() * (day ? DAY : now - new Date(now).setHours(0, 0, 0, 0)));
      const isBot = next() < 0.38;
      const bot = isBot ? pick(Object.keys(BOTS)) : undefined;
      const [agent, model] = bot ? [BOTS[bot].agent, BOTS[bot].model]
        : pick([['claude', 'claude-haiku-5-5'], ['claude', 'claude-sonnet-5-6'], ['codex', 'gpt-6-luna'], ['codex', 'gpt-6-luna'], ['google', 'gemini-4-neon'], ['google', 'modelo-sin-tarifa']] as const);
      const roll = next();
      const size = 0.4 + 1.8 * next();
      const room = bot === 'leader' ? pick(['r1', 'r2']) : pick(['r1', 'r1', 'r2', 'direct', 'deleted']);
      const measured = !old && room !== 'deleted' && next() > 0.04;
      out.push({
        at, agent, model, status: roll < 0.88 ? 'completed' : roll < 0.95 ? 'failed' : 'stopped', ms: Math.round(size * 40_000),
        fresh: measured ? Math.round(size * 22_000) : 0, read: measured ? Math.round(size * 140_000) : 0,
        write: measured && agent === 'claude' ? Math.round(size * 12_000) : 0, output: measured ? Math.round(size * 3_600) : 0, measured,
        project: pick(PROJECTS)[0], session: `s${day}-${i % 3}`,
        ...(isBot ? { bot, room, origin: bot === 'leader' ? 'team' : room === 'direct' ? pick(['chat', 'routine', 'delegation']) : pick(['team', 'team', 'room']) } : {}),
        denied: isBot && next() < 0.05 ? 1 : 0, files: isBot && next() < 0.3 ? 1 : 0,
      });
    }
  }
  return out;
}

const count = <T,>(rows: readonly T[], test: (row: T) => boolean) => rows.filter(test).length;
const add = (rows: readonly Turn[], pick: (row: Turn) => number) => rows.reduce((n, row) => n + pick(row), 0);
const percent = (n: number, total: number) => (total ? (n * 100) / total : null);

function group<T>(rows: readonly Turn[], key: (t: Turn) => string, make: (rows: Turn[]) => T): T[] {
  const map = new Map<string, Turn[]>();
  for (const row of rows) map.set(key(row), [...(map.get(key(row)) ?? []), row]);
  return [...map.values()].map(make);
}

const tokens = (rows: readonly Turn[]): TokenRow => ({
  agent: rows[0].agent, model: rows[0].model, turns: rows.length,
  fresh: add(rows, (t) => t.fresh), freshCount: count(rows, (t) => t.measured),
  cacheRead: add(rows, (t) => t.read), cacheWrite: add(rows, (t) => t.write),
  output: add(rows, (t) => t.output), outputCount: count(rows, (t) => t.measured), partial: 0, legacy: 0,
});
const activity = (rows: readonly Turn[]) => {
  const completed = count(rows, (t) => t.status === 'completed');
  const failed = count(rows, (t) => t.status === 'failed');
  const durationMs = add(rows, (t) => t.ms);
  return {
    turns: rows.length, completed, failed, stopped: rows.length - completed - failed, finished: rows.length, denied: add(rows, (t) => t.denied),
    durationMs, durationCount: rows.length, avgSeconds: rows.length ? durationMs / rows.length / 1000 : null,
  };
};
const byModel = (t: Turn) => `${t.agent}/${t.model}`;
const models = (rows: readonly Turn[]): ModelRow[] => group(rows, byModel, (g) => {
  const a = activity(g);
  return { ...tokens(g), completed: a.completed, finished: a.finished, durationMs: a.durationMs, durationCount: a.durationCount, successRate: percent(a.completed, a.finished), avgSeconds: a.avgSeconds };
});

function select(query: StatsQuery, mode: string | null, bots: boolean) {
  if (mode === 'error') throw new Error('No se pudo leer la base de datos: disk I/O error');
  const all = mode === 'vacias' ? [] : turns(query.now, mode === 'antiguas')
    .filter((t) => !!t.bot === bots && (query.provider === 'all' || t.agent === query.provider) && (!query.projectId || (!bots && t.project === query.projectId)));
  const since = query.since ?? 0;
  const inside = all.filter((t) => t.at >= since && t.at < query.now + 1);
  const model = (rows: Turn[]) => rows.filter((t) => !query.model || byModel(t) === query.model);
  const before = query.previousSince;
  return {
    range: { since, until: query.now + 1, previousSince: before, previousUntil: before == null ? null : since },
    rows: model(inside),
    previous: before == null ? null : model(all.filter((t) => t.at >= before && t.at < since)),
    availableModels: group(inside, byModel, ([t]) => ({ agent: t.agent, model: t.model })),
    daily: (rows: Turn[]) => group(rows, (t) => `${Math.floor(t.at / BUCKET)}/${byModel(t)}`, (g) => ({ ...tokens(g), at: Math.floor(g[0].at / BUCKET) * BUCKET })),
  };
}

export function mockChatStats(query: StatsQuery, mode: string | null): StatsOverview {
  const { range, rows, previous, availableModels, daily } = select(query, mode, false);
  const kpis = (list: Turn[]) => {
    const a = activity(list);
    const sessions = new Set(list.map((t) => t.session)).size;
    const top = models(list).sort((x, y) => y.turns - x.turns)[0];
    return {
      turns: a.turns, completed: a.completed, finished: a.finished, failed: a.failed, quota: a.failed > 4 ? 1 : 0, sessions,
      turnsPerSession: sessions ? a.turns / sessions : null, reliability: percent(a.completed, a.finished), top: top ? { agent: top.agent, model: top.model, turns: top.turns } : null,
    };
  };
  const uses = rows.length;
  return {
    range, kpis: kpis(rows), previousKpis: previous && kpis(previous), models: models(rows), previousModels: previous && models(previous), availableModels, daily: daily(rows),
    projects: group(rows, (t) => t.project, (g) => ({ projectId: g[0].project, project: PROJECTS.find(([id]) => id === g[0].project)![1], path: '', turns: g.length, sessions: new Set(g.map((t) => t.session)).size })),
    projectModels: group(rows, (t) => `${t.project}/${byModel(t)}`, (g) => ({ ...tokens(g), projectId: g[0].project })),
    tools: uses ? (['read', 'terminal', 'edit', 'search', 'web', 'plan'] as const).map((category, i) => ({ category, count: Math.max(1, Math.round((uses * 3) / (i + 1))) })) : [],
  };
}

export function mockBotsStats(query: StatsQuery, mode: string | null): BotsStatsOverview {
  const { range, rows, previous, availableModels, daily } = select(query, mode, true);
  const kpis = (list: Turn[]) => {
    const a = activity(list);
    return {
      ...a, leaderTurns: count(list, (t) => t.bot === 'leader'), activeBots: new Set(list.map((t) => t.bot).filter((b) => b !== 'leader')).size,
      activeRooms: new Set(list.map((t) => t.room).filter((r) => r === 'r1' || r === 'r2')).size, tasks: list.length, artifacts: add(list, (t) => t.files),
      reliability: percent(a.completed, a.finished),
    };
  };
  const runs = (list: Turn[]) => {
    const total = mode === 'antiguas' ? 0 : Math.ceil(count(list, (t) => t.origin === 'team') / 5);
    const [failed, stopped, paused, running] = [Math.floor(total * 0.06), Math.floor(total * 0.12), total > 3 ? 1 : 0, total > 6 ? 1 : 0];
    return { total, completed: total - failed - stopped - paused - running, paused, stopped, failed, running, dispatches: total * 3, returns: Math.floor(total * 0.6) };
  };
  const row = (g: Turn[]) => {
    const a = activity(g);
    return { ...a, artifacts: add(g, (t) => t.files), lastUsedAt: Math.max(...g.map((t) => t.at)), successRate: percent(a.completed, a.finished) };
  };
  const chats = count(rows, (t) => t.origin === 'delegation');
  return {
    range, kpis: kpis(rows), previousKpis: previous && kpis(previous), models: models(rows), previousModels: previous && models(previous), availableModels, daily: daily(rows),
    bots: group(rows, (t) => t.bot!, (g): BotStatRow => ({ ...row(g), botId: g[0].bot!, name: BOTS[g[0].bot!].name, avatar: BOTS[g[0].bot!].avatar, tasks: g.length })),
    botModels: group(rows, (t) => `${t.bot}/${byModel(t)}`, (g) => ({ ...tokens(g), botId: g[0].bot! })),
    rooms: group(rows, (t) => t.room!, (g): RoomStatRow => ({ ...row(g), roomId: g[0].room!, name: ROOMS[g[0].room!], bots: new Set(g.map((t) => t.bot)).size, teamRuns: g[0].room!.startsWith('r') ? runs(g).total : 0 })),
    roomModels: group(rows, (t) => `${t.room}/${byModel(t)}`, (g) => ({ ...tokens(g), roomId: g[0].room! })),
    origins: group(rows, (t) => t.origin!, (g) => { const a = activity(g); return { origin: g[0].origin!, tasks: g.length, turns: g.length, completed: a.completed, failed: a.failed, stopped: a.stopped }; }).sort((x, y) => y.tasks - x.tasks),
    teamRuns: runs(rows), previousTeamRuns: previous && runs(previous),
    mentions: { rooms: count(rows, (t) => t.origin === 'room'), chats },
    delegations: { total: chats, completed: Math.max(0, chats - 1), failed: Math.min(1, chats), cancelled: 0, pending: 0 },
  };
}
