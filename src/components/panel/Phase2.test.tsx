import { renderToStaticMarkup } from 'react-dom/server';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { afterEach, describe, expect, it } from 'vitest';
import { useStore } from '../../state/store';
import { ChangesSummary } from '../chat/Messages';
import { TurnActivity } from '../chat/TurnActivity';
import { Markdown } from '../chat/Markdown';
import { gitBadge, gitGroups } from './WorkspaceViews';
import { WorkspaceGit } from './WorkspaceGit';
import { keepRecent } from './RightPanel';
import { ChangeRows, DiffRows, InlineChanges } from './DiffParts';
import { hasDiffContent } from '../../lib/changes';
import { parseUnified } from '../../lib/diff';
import type { TimelineItem } from '../../lib/types';
import { setLocale } from '../../i18n';

const html = renderToStaticMarkup;
// Texto visible del marcado, obtenido del árbol DOM de parse5 (sin expresiones regulares sobre HTML).
const textOf = (markup: string) => {
  const walk = (nodes: DefaultTreeAdapterTypes.ChildNode[]): string => nodes.map((node) =>
    node.nodeName === '#text' ? (node as DefaultTreeAdapterTypes.TextNode).value
      : node.nodeName === 'br' ? '\n'
        : 'childNodes' in node ? walk(node.childNodes) : '').join('');
  return walk(parseFragment(markup).childNodes);
};
const original = useStore.getState();
afterEach(() => { useStore.setState(original); setLocale('es'); });
const patch = '@@ -1 +1 @@\n-a\n+b\n';
const changes = (n: number): TimelineItem[] => [{ id: 'files', kind: 'file_change', status: 'completed', changes: Array.from({ length: n }, (_, i) => ({ path: `src/file${i}.ts`, kind: 'update', diff: patch })) }];

describe('C01–C06 · contratos de representación compartidos', () => {
  it('C01 (1.0.18): 4 seguidos y 996 nuevos; el principal cuenta 4 y lo nuevo va aparte y plegado', () => {
    const entries = [...Array.from({ length: 4 }, (_, i) => ({ path: `tracked${i}`, index: i === 0 ? 'M' : '.', worktree: 'M' })), ...Array.from({ length: 996 }, (_, i) => ({ path: `new${i}`, index: '.', worktree: '?' }))];
    const text = html(<WorkspaceGit projectId="p" result={{ data: { repository: true, branch: 'qa', initial: false, limited: false, entries }, pending: false, untrackedPending: false }} refresh={() => {}} />);
    const plain = textOf(text);
    expect(plain).toContain('Estado de Git4'); expect(plain).toContain('Sin seguimiento996');
    expect(plain).not.toContain('1000');
    // Lo sin seguimiento no construye filas hasta desplegarlo; el preparado+modificado sale en ambos grupos.
    expect(text).toContain('aria-expanded="false"');
    expect((text.match(/class="workspace-row[ "]/g) ?? []).length).toBe(5);
  });
  it('C01 (1.0.18): nuevo preparado cuenta como seguido, limpio, limitado y nuevos aún en consulta', () => {
    const status = { repository: true, branch: 'qa', initial: false, limited: false, entries: [{ path: 'added', index: 'A', worktree: '.' }] };
    const render = (data = status, extra = {}) => textOf(html(<WorkspaceGit projectId="p" result={{ data, pending: false, untrackedPending: false, ...extra }} refresh={() => {}} />));
    expect(render()).toContain('Estado de Git1');
    expect(render({ ...status, entries: [] })).toContain('Árbol de trabajo limpio: no hay cambios.');
    // 1.0.29: sin tarjetas de contadores; un grupo vacío no aparece ni repite su cero.
    expect(render({ ...status, entries: [] })).not.toContain('Sin seguimiento');
    expect(render({ ...status, limited: true })).toContain('Al menos 1');
    // Una enumeración lenta de nuevos no retrasa ni oculta el recuento principal.
    const pending = render(status, { untrackedPending: true });
    expect(pending).toContain('Estado de Git1'); expect(pending).toContain('Sin seguimiento…');
    expect(render(status, { untrackedLimited: true, data: { ...status, entries: [...status.entries, { path: 'n', index: '.', worktree: '?' }] } })).toContain('Al menos 1');
  });
  it('C01 (1.0.18): recuentos por rutas únicas, nuevos preparados y repositorios anidados', () => {
    const tracked = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `t${i}`, index: '.', worktree: 'M' }));
    const fresh = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `n${i}`, index: '.', worktree: '?' }));
    expect(gitGroups([...tracked(4), ...fresh(996)])).toMatchObject({ tracked: 4, untrackedCount: 996 });
    // Preparar un archivo nuevo lo mueve de sin seguimiento a Git: 5 y 995.
    expect(gitGroups([...tracked(4), { path: 'n0', index: 'A', worktree: '.' }, ...fresh(996).slice(1)])).toMatchObject({ tracked: 5, untrackedCount: 995 });
    const both = gitGroups([{ path: 'mm', index: 'M', worktree: 'M' }, { path: 'del', index: 'D', worktree: '.' }, { path: 'ren', index: 'A', worktree: '.' }, { path: 'bin.png', index: '.', worktree: 'M' }]);
    expect(both.tracked).toBe(4); expect(both.staged.length).toBe(3); expect(both.unstaged.length).toBe(2);
    expect(gitGroups([...tracked(500), ...fresh(500)])).toMatchObject({ tracked: 500, untrackedCount: 500 });
    expect(gitGroups([...fresh(1001), { path: 'Duovra-1.0.14/', index: '.', worktree: '?' }]).untrackedCount).toBe(1002);
    // Insignia: solo seguidos; no espera a lo nuevo; mínimo si la consulta se limitó; nada mientras consulta.
    const data = { repository: true, branch: 'qa', initial: false, limited: false, entries: [...tracked(2), ...fresh(1001)] };
    expect(gitBadge({ data, pending: false })).toEqual({ count: 2, limited: false });
    expect(gitBadge({ data, pending: false, untrackedPending: true })).toEqual({ count: 2, limited: false });
    expect(gitBadge({ data: { ...data, limited: true }, pending: false })).toEqual({ count: 2, limited: true });
    expect(gitBadge({ data, pending: true })).toBeUndefined();
    expect(gitBadge({ data: { ...data, repository: false, entries: [] }, pending: false })).toBeUndefined();
  });
  it('Workbench conserva las vistas fijas y como máximo tres pestañas abiertas recientes', () => {
    let kept: string[] = [];
    for (const view of ['activity', 'files', 'tab1', 'git', 'tab2', 'tab3', 'preview', 'tab4']) kept = keepRecent(view, kept);
    expect(kept).toEqual(['tab4', 'preview', 'tab3', 'tab2', 'git', 'files', 'activity']);
    expect(keepRecent('git', kept)).toEqual(['git', 'tab4', 'preview', 'tab3', 'tab2', 'files', 'activity']);
  });
  it.each([1, 5, 6, 26, 2000])('C06: %i archivos, máximo cinco iniciales y estadísticas globales', (n) => {
    const text = html(<ChangesSummary items={changes(n)} />);
    expect((text.match(/class="file-line"/g) ?? []).length).toBe(Math.min(n, 5));
    expect(text).toContain('+' + n); expect(text).toContain('Ver diff completo');
    expect(text.includes('archivos restantes')).toBe(n > 5);
    if (n > 5) expect(text).toContain(`Mostrar los ${n - 5} archivos restantes`);
  });
  it('C02 (1.0.24): sin ningún diff, fila discreta sin aviso repetido, sin falsos +0 ni botón para abrir', () => {
    const items: TimelineItem[] = [{ id: 'f', kind: 'file_change', status: 'completed', changes: [{ path: 'a', kind: 'update' }] }];
    const summary = html(<ChangesSummary items={items} />);
    const rows = html(<ChangeRows changes={items[0].changes!} onSelect={() => {}} canOpen={hasDiffContent} />);
    for (const text of [summary, rows]) {
      expect(text).not.toContain('Diff no disponible'); expect(text).not.toContain('+0');
    }
    expect(summary).toContain('data-static'); expect(summary).not.toContain('Ver diff');
    expect(rows).toContain('disabled');
  });
  it('C03: no monta parches hasta seleccionar, ni miles de filas al abrir', () => {
    expect(html(<InlineChanges changes={changes(1)[0].changes!} />)).not.toContain('class="diff-line"');
    const text = html(<DiffRows lines={parseUnified('@@ -0,0 +1,8000 @@\n' + '+b\n'.repeat(8000))} />);
    expect((text.match(/class="diff-line"/g) ?? []).length).toBeLessThan(60);
    expect(text).toContain('Seleccionar texto completo');
  });
  it.each(['completed', 'failed', 'running'] as const)('C05: contraído solo cabecera y, si falla, su incidencia: %s', (status) => {
    const items: TimelineItem[] = [{ id: 'a', kind: 'command', command: 'secret-command', status, exitCode: status === 'failed' ? 1 : 0 }];
    const text = html(<TurnActivity items={items} messageId="turn" />);
    // 1.0.38: lo que falla se ve sin desplegar; lo demás sigue contraído.
    expect(text.includes('secret-command')).toBe(status === 'failed'); expect(text).not.toContain('activity-list');
    if (status === 'failed') expect(text).toContain('1 incidencia');
  });
  it('C04: enlaces locales conservan acciones y protocolos activos no ejecutan', () => {
    const text = html(<Markdown text={'[Guía](C:/work/docs/readme.md) [Código](src/a.ts) [Web](https://example.test) [Inseguro](javascript:alert%281%29)'} />);
    expect((text.match(/class="file-ref"/g) ?? []).length).toBe(2);
    expect(text).toContain('href="https://example.test"'); expect(text).not.toContain('href="javascript:');
  });
  it('C04: Markdown previsualizado no solicita recursos externos ni interpreta HTML activo', () => {
    const text = html(<Markdown basePath="docs/a.md" text={'![Remoto](https://example.test/a.png) <script>alert(1)</script>'} />);
    expect(text).not.toContain('<img'); expect(text).not.toContain('<script>');
  });
  it('traduce los nuevos controles al inglés', () => {
    setLocale('en'); const text = html(<ChangesSummary items={changes(6)} />);
    expect(text).toContain('Show the remaining 1 files'); expect(text).toContain('View full diff');
  });
});
