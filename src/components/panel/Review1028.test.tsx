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
    expect(feature).toContain('>Push<');
    expect(feature).not.toContain('rama por defecto');
    // Sin `gh` detectado (estado inicial), «Crear PR» no aparece.
    expect(feature).not.toContain('Crear PR');
    const main = renderToStaticMarkup(<WorkspaceGit projectId="p" result={status('main')} refresh={() => {}} />);
    expect(main).toContain('Estás en la rama por defecto «main».');
    expect(renderToStaticMarkup(<WorkspaceGit projectId="p" result={status('main', 0)} refresh={() => {}} />)).not.toContain('Estás en la rama por defecto');
    expect([isDefaultBranch('main'), isDefaultBranch('master'), isDefaultBranch('feat/main'), isDefaultBranch(null)]).toEqual([true, true, false, false]);
  });

  it('1.0.29: barra de commit en una línea; el mensaje solo se despliega con archivos preparados', () => {
    const idle = renderToStaticMarkup(<WorkspaceGit projectId="p" result={status('feat/x', 0)} refresh={() => {}} />);
    const bar = idle.match(/<div class="wg-commit-bar">([\s\S]*?)<\/div>/)?.[1] ?? '';
    expect([...bar.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1])).toEqual(['Commit…', 'Push']);
    expect(bar).toContain('aria-expanded="false"');
    expect(idle).not.toContain('<textarea');
    const staged = renderToStaticMarkup(<WorkspaceGit projectId="p" result={status('feat/x', 2)} refresh={() => {}} />);
    expect(staged).toContain('aria-expanded="true"');
    expect(staged).toMatch(/<div class="wg-commit-compose" id="[^"]+"><textarea rows="1"/);
  });

  it('1.0.29: sin tarjetas de contadores y con el ámbito en la fila de la rama', () => {
    const html = renderToStaticMarkup(<WorkspaceGit projectId="p" result={status('feat/x', 2)} refresh={() => {}} />);
    expect(html).not.toContain('wg-counts');
    // Los recuentos siguen en la cabecera de cada lista.
    expect(html).toMatch(/<h4>Preparados \(staged\)<\/h4><span class="atl-pill-n">2<\/span>/);
    expect(html).toMatch(/<h4>Sin preparar \(unstaged\)<\/h4><span class="atl-pill-n">1<\/span>/);
    // Dos filas como máximo: rama + ámbito + actualizar, y debajo el origen (turno o Git).
    const toolbar = html.match(/<div class="wf-toolbar">([\s\S]*?)<div class="wg-nav">/)?.[1] ?? '';
    expect(toolbar).toContain('class="wg-branch">feat/x<');
    expect(toolbar).toContain('role="radiogroup"');
    expect(toolbar).not.toContain('role="tablist"');
    expect(html.match(/role="(tablist|radiogroup)"/g)).toHaveLength(2);
    // Las acciones de grupo conservan su nombre aunque la etiqueta se oculte por falta de ancho.
    expect(html).toContain('aria-label="Quitar todo"');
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
