import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TurnActivity } from './TurnActivity';
import { FindSelection, findId } from '../../lib/conversationFind';
import { useStore } from '../../state/store';
import type { Message, TimelineItem } from '../../lib/types';

const { readToolImage } = vi.hoisted(() => ({ readToolImage: vi.fn() }));
vi.mock('../../lib/toolImageReads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/toolImageReads')>();
  return { ...actual, readToolImage };
});
vi.mock('../../state/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/store')>();
  const useStore = Object.assign((selector: (state: ReturnType<typeof actual.useStore.getState>) => unknown) => selector(actual.useStore.getState()), actual.useStore);
  return { ...actual, useStore };
});

const original = useStore.getState();
afterEach(() => {
  useStore.setState(original);
  readToolImage.mockReset();
});

const message: Message = {
  id: 'm1',
  conversationId: 'c1',
  seq: 2,
  role: 'assistant',
  agent: 'claude',
  model: 'claude-haiku-5-5',
  effort: 'medium',
  content: '',
  items: null,
  status: 'done',
  error: null,
  usage: null,
  contextNote: null,
  attachments: null,
  createdAt: 1000,
  completedAt: 1500,
};

const items: TimelineItem[] = [
  {
    id: 'op1',
    kind: 'tool',
    tool: 'Read',
    status: 'completed',
    artifacts: [
      { id: 'img1', mime: 'image/png', width: 640, height: 360, provenance: 'opened' },
      { id: 'img2', mime: 'image/jpeg', width: 800, height: 600, provenance: 'capture' },
    ],
  },
];

describe('Actuación 07 · imágenes de herramientas dentro de TurnActivity', () => {
  it('mantiene las imágenes ocultas y sin cargar cuando el bloque está contraído', () => {
    useStore.setState({
      activeConversationId: 'c1',
      activeProjectId: 'p1',
      conversations: [{ id: 'c1', projectId: 'p1' } as never],
    });
    const markup = renderToStaticMarkup(<TurnActivity items={items} messageId="m1" message={message} />);
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('activity-images-pill');
    expect(markup).not.toContain('tool-images-grid');
    expect(markup).not.toContain('tool-image');
    expect(readToolImage).not.toHaveBeenCalled();
  });

  it('agrupa las miniaturas compactas dentro del bloque al desplegarlo', () => {
    useStore.setState({
      activeConversationId: 'c1',
      activeProjectId: 'p1',
      conversations: [{ id: 'c1', projectId: 'p1' } as never],
    });
    const markup = renderToStaticMarkup(
      <FindSelection.Provider value={findId('m1', 'op1')}>
        <TurnActivity items={items} messageId="m1" message={message} />
      </FindSelection.Provider>,
    );
    expect(markup).toContain('aria-expanded="true"');
    expect(markup).toContain('activity-list');
    expect(markup).toContain('tool-images-grid');
    expect(markup.match(/class="tool-image"/g)).toHaveLength(2);
    // Solo la imagen: ni cabecera, ni formato ni medidas a la vista; el nombre es accesible.
    expect(markup).not.toMatch(/<figcaption|640 × 360|800 × 600|PNG|JPEG/);
    expect(markup.replace(/<[^>]+>/g, '')).not.toContain('Imagen abierta');
    expect(markup).toContain('aria-label="Ampliar imagen: Imagen abierta"');
    // Cada hueco se reserva con su proporción antes de cargar.
    expect(markup).toMatch(/--ratio:1\.77/);
    expect(markup).toMatch(/--ratio:1\.33/);
  });
});
