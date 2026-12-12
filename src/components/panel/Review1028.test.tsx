import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../../state/store';
import { parseUnified } from '../../lib/diff';
import type { Conversation } from '../../lib/types';
import { setLocale } from '../../i18n';
import { WorkspaceGit, isDefaultBranch } from './WorkspaceGit';
import { addReviewComment } from './DiffParts';
import { DiffViewer } from './DiffViewer';

const original = useStore.getState();
afterEach(() => { useStore.setState(original, true); setLocale('es'); vi.restoreAllMocks(); });

const conv = (id: string, draft = ''): Conversation => ({
  id, projectId: 'p1', title: id, createdAt: 1, updatedAt: 1, lastAgent: null, lastModel: null, lastEffort: null, draft, started: true,
});
const status = (branch: string, staged = 1) => ({
  data: { repository: true, branch, initial: false, limited: false,
    entries: [...Array.from({ length: staged }, (_, i) => ({ path: `s${i}.ts`, index: 'M', worktree: '.' })), { path: 'u.ts', index: '.', worktree: 'M' }] },
  pending: false, untrackedPending: false,
});

describe('1.0.28 · selector de ámbito del diff en Cambios', () => {
  it('ofrece Cambios locales, Rama y Commits, con los locales seleccionados al abrir', () => {
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      const html = renderToStaticMarkup(<WorkspaceGit projectId="p" result={status('feat/x')} refresh={() => {}} />);
      expect(html).toContain(locale === 'es' ? 'aria-label="Ámbito del diff"' : 'aria-label="Diff scope"');
      const radios = [...html.matchAll(/role="radio" aria-checked="(true|false)"[^>]*>([^<]+)</g)].map((m) => [m[2], m[1]]);
      expect(radios).toEqual(locale === 'es'
        ? [['Cambios locales', 'true'], ['Rama', 'false'], ['Commits', 'false']]
        : [['Local changes', 'true'], ['Branch', 'false'], ['Commits', 'false']]);
    }
  });

  it('muestra commit y push; el aviso de rama por defecto solo en main/master con algo preparado', () => {
    const feature = renderToStaticMarkup(<WorkspaceGit projectId="p" result={status('feat/x', 2)} refresh={() => {}} />);
    expect(feature).toContain('Commit (2)');
    expect(feature).toContain('Push…');
    expect(feature).not.toContain('rama por defecto');
    // Sin `gh` detectado (estado inicial), «Crear PR» no aparece.
    expect(feature).not.toContain('Crear PR');
    const main = renderToStaticMarkup(<WorkspaceGit projectId="p" result={status('main')} refresh={() => {}} />);
    expect(main).toContain('Estás en la rama por defecto «main».');
    expect(renderToStaticMarkup(<WorkspaceGit projectId="p" result={status('main', 0)} refresh={() => {}} />)).not.toContain('Estás en la rama por defecto');
    expect([isDefaultBranch('main'), isDefaultBranch('master'), isDefaultBranch('feat/main'), isDefaultBranch(null)]).toEqual([true, true, false, false]);
  });

  it('fuera de un repositorio no ofrece el selector', () => {
    const html = renderToStaticMarkup(<WorkspaceGit projectId="p" result={{ data: { repository: false, branch: '', initial: false, limited: false, entries: [] }, pending: false }} refresh={() => {}} />);
    expect(html).not.toContain('Ámbito del diff');
  });
});

describe('1.0.28 · comentarios de línea hacia el compositor', () => {
  const lines = parseUnified('@@ -1,2 +1,2 @@\n a\n-b\n+B\n');

  it('añade el comentario al borrador de la conversación abierta sin enviarlo', () => {
    const injectDraft = vi.fn();
    const toast = vi.fn();
    const send = vi.fn();
    useStore.setState({ conversations: [conv('c1')], activeConversationId: 'c1', injectDraft, toast, send } as never);
    expect(addReviewComment('src/x.ts', lines, { anchor: 2, focus: 3 }, 'Revisa el nombre')).toBe(true);
    expect(injectDraft).toHaveBeenCalledWith('c1', '`src/x.ts:2`\n```diff\n-b\n+B\n```\nRevisa el nombre');
    // Sin `inline`: se acumula en un párrafo propio tras lo que ya hubiera en el borrador.
    expect(injectDraft.mock.calls[0]).toHaveLength(2);
    expect(send).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('Comentario añadido al borrador');
  });

  it('sin conversación abierta o con comentario vacío no toca ningún borrador', () => {
    const injectDraft = vi.fn();
    const toast = vi.fn();
    useStore.setState({ conversations: [], activeConversationId: null, injectDraft, toast } as never);
    expect(addReviewComment('src/x.ts', lines, { anchor: 1, focus: 1 }, 'nota')).toBe(false);
    expect(toast).toHaveBeenCalledWith(expect.any(String), 'error');
    useStore.setState({ conversations: [conv('c1')], activeConversationId: 'c1' } as never);
    expect(addReviewComment('src/x.ts', lines, { anchor: 1, focus: 1 }, '  ')).toBe(false);
    expect(injectDraft).not.toHaveBeenCalled();
  });

  it('el visor marca los números de línea de código como seleccionables solo si admite comentarios', () => {
    const commentable = renderToStaticMarkup(<DiffViewer lines={lines} commentPath="src/x.ts" />);
    expect(commentable).toContain('data-commentable="true"');
    // Dos números por línea de código (antiguo y nuevo) × 3 líneas; la cabecera del hunk no.
    expect((commentable.match(/data-ln="/g) ?? []).length).toBe(6);
    expect(commentable).not.toContain('data-ln="0"');
    expect(renderToStaticMarkup(<DiffViewer lines={lines} />)).not.toContain('data-commentable');
  });
});
