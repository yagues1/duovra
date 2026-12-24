import { describe, expect, it } from 'vitest';
import type { TimelineItem } from './types';
import { operationTarget } from './operationTarget';

const read = (id: string, path: string): TimelineItem => ({ id, kind: 'tool', status: 'completed', tool: 'Read', input: { file_path: path } });
const bash = (id: string, command: string, exitCode = 0): TimelineItem => ({ id, kind: 'command', status: 'completed', command, exitCode, durationMs: 1200 });
const edit = (id: string, path: string): TimelineItem => ({ id, kind: 'file_change', status: 'completed', changes: [{ path, kind: 'update', diff: '@@ -1 +1 @@\n-a\n+b' }] });

describe('objetivo de una operación', () => {
  it('muestra el objetivo real de cada operación', () => {
    expect(operationTarget(read('1', 'C:/p/src/components/StatsView.tsx'))).toBe('StatsView.tsx');
    expect(operationTarget(bash('2', 'npm run typecheck'))).toBe('npm run typecheck');
    expect(operationTarget({ id: '3', kind: 'tool', status: 'completed', tool: 'Bash', input: { command: 'git status' } })).toBe('git status');
    expect(operationTarget({ id: '4', kind: 'tool', status: 'completed', tool: 'Grep', input: { pattern: 'TODO' } })).toBe('TODO');
    expect(operationTarget(edit('5', 'C:/p/src/a.ts'))).toBe('a.ts');
  });
});
