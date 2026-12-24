import { describe, expect, it } from 'vitest';
import type { Message, TimelineItem } from '../../lib/types';
import type { PanelTab } from '../../state/store';
import { commandOutputs, deskView, discardable, firstReadable, gitRows, latestChangeCount, locateChange, outputFailed, touchedFiles, turnChanges, turnSources } from './model';

const ROOT = 'C:/demo';
const edit = (id: string, path: string, diff = '@@ -1 +1 @@\n-a\n+b\n'): TimelineItem => ({ id, kind: 'file_change', status: 'completed', changes: [{ path: `${ROOT}/${path}`, kind: 'update', diff }] });
const run = (id: string, patch: Partial<TimelineItem> = {}): TimelineItem => ({ id, kind: 'command', status: 'completed', command: id, exitCode: 0, ...patch });
const turn = (id: string, items: TimelineItem[] | null): Message => ({ id, conversationId: 'c', role: 'assistant', agent: 'claude', content: '', items, status: 'done', createdAt: Number(id.slice(1)) }) as Message;
const tab = (id: string, kind: string) => ({ id, kind, title: id, payload: {} }) as unknown as PanelTab;

describe('mesa de revisión · modelo', () => {
  it('cada cosa que se abre va a una de las tres vistas', () => {
    const tabs = [tab('f', 'file'), tab('d', 'diff'), tab('t', 'terminal'), tab('v', 'visual'), tab('w', 'widget')];
    expect([null, 'git', 'files', 'preview', 'outputs', 'f', 'd', 't', 'v', 'w', 'cerrada'].map((id) => deskView(id, tabs)))
      .toEqual(['changes', 'changes', 'preview', 'preview', 'outputs', 'preview', 'changes', 'outputs', 'preview', 'preview', 'changes']);
  });
  it('ordena los turnos del más reciente al más antiguo e incluye la ejecución en curso', () => {
    const live = { messageId: 'm3', agent: 'codex' as const, startedAt: 3, items: [edit('x', 'c.ts')] };
    expect(turnSources([turn('m1', []), turn('m2', [])], live).map((t) => [t.messageId, t.live])).toEqual([['m3', true], ['m2', false], ['m1', false]]);
    expect(turnSources([turn('m3', null)], live)).toMatchObject([{ messageId: 'm3', live: true, items: live.items }]);
  });
  it('la insignia cuenta los archivos del último turno, no los de turnos anteriores', () => {
    const messages = [turn('m1', [edit('a', 'a.ts')]), turn('m2', [edit('b', 'b.ts'), edit('c', 'c.ts'), edit('d', 'b.ts')])];
    expect(latestChangeCount(turnSources(messages), ROOT)).toEqual({ messageId: 'm2', count: 2 });
    expect(latestChangeCount(turnSources([...messages, turn('m3', [run('x')])]), ROOT)).toBeNull();
    expect(latestChangeCount([], ROOT)).toBeNull();
  });
  it('sitúa un cambio abierto desde el chat en su turno aunque el último tocara el mismo archivo', () => {
    const old = edit('a', 'a.ts', '@@ -1 +1 @@\n-1\n+2\n');
    const turns = turnSources([turn('m1', [old]), turn('m2', [edit('b', 'a.ts', '@@ -1 +1 @@\n-2\n+3\n')])]);
    expect(locateChange(old.changes![0], turns, ROOT)?.messageId).toBe('m1');
    expect(locateChange({ path: 'z.ts', kind: 'update', diff: '' }, turns, ROOT)).toBeUndefined();
  });
  it('los últimos archivos tocados no se repiten y respetan el límite', () => {
    const turns = turnSources([turn('m1', [edit('a', 'a.ts'), edit('b', 'b.ts')]), turn('m2', [edit('c', 'a.ts')])]);
    expect(touchedFiles(turns, ROOT).map((f) => [f.change.path.split('/').pop(), f.messageId])).toEqual([['a.ts', 'm2'], ['b.ts', 'm1']]);
    expect(touchedFiles(turns, ROOT, 1)).toHaveLength(1);
  });
  it('empieza por el primer cambio con algo que leer', () => {
    const { changes } = turnChanges(turnSources([turn('m1', [edit('a', 'a.ts')])])[0], ROOT);
    expect(firstReadable([{ path: 'x.png', kind: 'add' }, ...changes])).toBe(changes[0]);
    expect(firstReadable([])).toBeUndefined();
  });
  it('separa Git por ámbito y solo ofrece descartar lo que está sin preparar', () => {
    const rows = gitRows([{ path: 'a.ts', index: 'M', worktree: 'M' }, { path: 'b.ts', index: 'A', worktree: '.' }, { path: 'n.ts', index: '.', worktree: '?' }, { path: 'sub/', index: '.', worktree: '?' }]);
    expect(rows.map((r) => r.key)).toEqual(['unstaged:a.ts', 'untracked:n.ts', 'untracked:sub/', 'staged:a.ts', 'staged:b.ts']);
    expect(discardable(rows, `${ROOT}/a.ts`, ROOT)?.scope).toBe('unstaged');
    expect(discardable(rows, `${ROOT}/n.ts`, ROOT)?.scope).toBe('untracked');
    expect(discardable(rows, `${ROOT}/b.ts`, ROOT)).toBeUndefined();
    expect(discardable(rows, `${ROOT}/limpio.ts`, ROOT)).toBeUndefined();
  });
  it('las salidas van de la más reciente a la más antigua y distinguen terminar de terminar bien', () => {
    const turns = turnSources([turn('m1', [run('uno'), edit('e', 'a.ts'), run('dos', { exitCode: 2 })]),
      turn('m2', [run('tres', { status: 'declined', exitCode: null }), run('cuatro', { exitCode: null }), run('cinco', { status: 'running', exitCode: null })])]);
    const out = commandOutputs(turns);
    expect(out.map((o) => [o.command, o.status])).toEqual([['cinco', 'running'], ['cuatro', 'done'], ['tres', 'declined'], ['dos', 'failed'], ['uno', 'ok']]);
    expect(out.filter(outputFailed).map((o) => o.command)).toEqual(['tres', 'dos']);
  });
});
