import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { groupSteps, layoutTurn } from '../../lib/turnActivity';
import type { TimelineItem } from '../../lib/types';
import { TurnActivity } from './TurnActivity';

const cmd = (id: string, patch: Partial<TimelineItem> = {}): TimelineItem => ({ id, kind: 'command', status: 'completed', command: `orden-${id}`, exitCode: 0, durationMs: 1000, ...patch });
const html = (items: TimelineItem[]) => renderToStaticMarkup(<TurnActivity items={items} messageId="m" />);

describe('cápsula de pasos (1.0.38)', () => {
  it('cuenta los pasos visibles y suma solo las duraciones conocidas', () => {
    const items = [cmd('a'), { id: 'r', kind: 'reasoning', status: 'completed', text: 'Pienso' } as TimelineItem,
      { id: 'v', kind: 'reasoning', status: 'completed', text: '' } as TimelineItem, cmd('b', { durationMs: 133_000 })];
    expect(groupSteps(items)).toEqual({ count: 3, durationMs: 134_000 });
    expect(groupSteps([cmd('a', { durationMs: null })])).toEqual({ count: 1, durationMs: null });
  });
  it('junta en una sola cápsula las tandas consecutivas, con el razonamiento dentro', () => {
    const { segments } = layoutTurn([cmd('a'), { id: 'r', kind: 'reasoning', status: 'completed', text: 'Pienso' }, cmd('b'),
      { id: 't', kind: 'text', status: 'completed', text: 'Listo' }], false);
    expect(segments.map((s) => s.kind)).toEqual(['group', 'answer']);
    const text = html([cmd('a'), cmd('b'), cmd('c'), cmd('d', { durationMs: 131_000 })]);
    expect(text).toContain('4 pasos');
    expect(text).toContain('2 min 14 s');
    expect(text).not.toContain('orden-a');
    expect(text).toContain('aria-expanded="false"');
  });
});
