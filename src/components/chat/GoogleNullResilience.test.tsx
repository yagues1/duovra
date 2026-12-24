import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AssistantMessage, ChangesSummary, UserBubble } from './Messages';
import { TimelineEntry } from './TimelineItems';
import { Markdown } from './Markdown';
import { changePath } from '../../lib/changes';
import { localLink, projectPath } from '../../lib/localLinks';
import { mergeTimelineItem, sanitizeMessage, sanitizeTimelineItem } from '../../lib/sanitizeItems';
import { TurnAgent } from '../../lib/turnAgent';
import { RevealStep } from '../../lib/conversationFind';
import type { Message, TimelineItem } from '../../lib/types';

describe('resiliencia ante campos null de Google (replaceAll / render)', () => {
  it('renderiza mensajes y tool calls de Google con propiedades null sin lanzar excepciones', () => {
    const nullItems = [
      { id: 't1', kind: 'reasoning', status: 'completed', text: null },
      { id: 't2', kind: 'text', status: 'completed', text: null },
      { id: 't3', kind: 'tool', status: 'completed', tool: null, input: { file_path: null, command: null, pattern: null, query: null }, result: null },
      { id: 't4', kind: 'tool', status: 'completed', tool: 'Read', input: { file_path: null }, result: null },
      { id: 't5', kind: 'command', status: 'completed', command: null, description: null, output: null },
      { id: 't6', kind: 'file_change', status: 'completed', changes: [{ path: null, kind: 'update', diff: null }] },
      { id: 't7', kind: 'web_search', status: 'completed', query: null },
      { id: 't8', kind: 'plan', status: 'completed', text: null },
    ] as unknown as TimelineItem[];

    const msg = {
      id: 'm-google-null',
      conversationId: 'c-null',
      seq: 2,
      role: 'assistant',
      agent: 'google',
      model: 'gemini-4-neon',
      effort: null,
      content: null,
      items: nullItems,
      status: 'done',
      error: null,
      usage: null,
      contextNote: null,
      attachments: null,
      createdAt: Date.now(),
      completedAt: Date.now(),
    } as unknown as Message;

    expect(() => renderToStaticMarkup(
      <TurnAgent.Provider value="google">
        <RevealStep.Provider value={true}>
          <AssistantMessage m={msg} />
          <ChangesSummary items={nullItems} />
          {nullItems.map((it) => <TimelineEntry key={it.id} item={it} />)}
        </RevealStep.Provider>
      </TurnAgent.Provider>,
    )).not.toThrow();

    const userMsg = { ...msg, id: 'u-null', role: 'user', seq: 1 } as unknown as Message;
    expect(() => renderToStaticMarkup(<UserBubble m={userMsg} root="" />)).not.toThrow();
    expect(() => renderToStaticMarkup(<Markdown text={null as unknown as string} basePath={null as unknown as string} />)).not.toThrow();
    expect(() => changePath(null as unknown as string, null as unknown as string)).not.toThrow();
    expect(() => localLink(null as unknown as string, null as unknown as string)).not.toThrow();
    expect(() => projectPath(null as unknown as string, null as unknown as string)).not.toThrow();
  });

  it('sanitiza campos null al cargar desde SQLite y preserva argumentos ACTIVE al llegar DONE vacío', () => {
    const clean = sanitizeMessage({
      id: 'm1', conversationId: 'c1', seq: 1, role: 'assistant', agent: 'google',
      model: null, effort: null, content: null, status: 'done', error: null, usage: null,
      contextNote: null, attachments: null, createdAt: 1, completedAt: 2,
      items: [
        { id: 'g-1', kind: 'file_change', status: 'completed', changes: [{ path: null, kind: 'update', diff: null }] },
        { id: 'g-2', kind: 'tool', status: 'completed', tool: 'Read', input: { file_path: null }, result: null },
      ],
    } as unknown as Message);

    expect(clean.content).toBe('');
    expect(clean.items?.[0].changes).toEqual([]);
    expect((clean.items?.[1].input as Record<string, unknown>)).toEqual({});

    const active = sanitizeTimelineItem({
      id: 'g-3', kind: 'file_change', status: 'running',
      changes: [{ path: 'src/App.tsx', kind: 'update' }],
      input: { file_path: 'src/App.tsx' },
      command: 'npm run typecheck',
    });
    const doneWithNulls = {
      id: 'g-3', kind: 'file_change', status: 'completed',
      changes: [{ path: null, kind: 'update', diff: null }],
      input: { file_path: null },
      command: 'run_command',
    } as unknown as TimelineItem;

    const merged = mergeTimelineItem(active, doneWithNulls);
    expect(merged.changes?.[0]?.path).toBe('src/App.tsx');
    expect((merged.input as Record<string, unknown>).file_path).toBe('src/App.tsx');
    expect(merged.command).toBe('npm run typecheck');
  });
});
