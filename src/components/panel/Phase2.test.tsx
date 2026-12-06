import { renderToStaticMarkup } from 'react-dom/server';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { afterEach, describe, expect, it } from 'vitest';
import { useStore } from '../../state/store';
import { ChangesSummary } from '../chat/Messages';
import { TurnActivity } from '../chat/TurnActivity';
import { Markdown } from '../chat/Markdown';
import { WorkspaceGit } from './WorkspaceViews';
import { ChangeRows, DiffRows, InlineChanges } from './DiffParts';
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
  it('C01: 4 seguidos y 996 nuevos; preparado+modificado no duplica el total', () => {
    const entries = [...Array.from({ length: 4 }, (_, i) => ({ path: `tracked${i}`, index: i === 0 ? 'M' : '.', worktree: 'M' })), ...Array.from({ length: 996 }, (_, i) => ({ path: `new${i}`, index: '.', worktree: '?' }))];
    const text = html(<WorkspaceGit projectId="p" result={{ data: { repository: true, branch: 'qa', initial: false, limited: false, entries }, pending: false, untrackedPending: false }} refresh={() => {}} />);
    const plain = textOf(text);
    expect(plain).toContain('Seguidos con cambios · 4'); expect(plain).toContain('Sin seguimiento · 996');
    expect(text).toContain('1000 rutas afectadas');
    expect((text.match(/class="workspace-row"/g) ?? []).length).toBeLessThan(80);
  });
  it('C01: nuevos preparados son seguidos, limpio tiene ceros acreditados y limitado declara mínimo', () => {
    const status = { repository: true, branch: 'qa', initial: false, limited: false, entries: [{ path: 'added', index: 'A', worktree: '.' }] };
    const render = (data = status, untrackedPending = false) => html(<WorkspaceGit projectId="p" result={{ data, pending: false, untrackedPending }} refresh={() => {}} />);
    expect(render()).toContain('1 rutas afectadas');
    expect(render({ ...status, entries: [] })).toContain('0 rutas afectadas');
    expect(render({ ...status, limited: true })).toContain('Al menos 1 rutas afectadas');
    const pending = render(status, true);
    expect(pending).toContain('Consultando archivos nuevos'); expect(pending).not.toContain('rutas afectadas');
  });
  it.each([1, 5, 6, 26, 2000])('C06: %i archivos, máximo cinco iniciales y estadísticas globales', (n) => {
    const text = html(<ChangesSummary items={changes(n)} />);
    expect((text.match(/class="file-line"/g) ?? []).length).toBe(Math.min(n, 5));
    expect(text).toContain('+' + n); expect(text).toContain('Ver diff completo');
    expect(text.includes('archivos restantes')).toBe(n > 5);
    if (n > 5) expect(text).toContain(`Mostrar los ${n - 5} archivos restantes`);
  });
  it('C02: chat y Workbench muestran no disponible sin falsos +0', () => {
    const items: TimelineItem[] = [{ id: 'f', kind: 'file_change', status: 'completed', changes: [{ path: 'a', kind: 'update' }] }];
    for (const text of [html(<ChangesSummary items={items} />), html(<ChangeRows changes={items[0].changes!} onSelect={() => {}} />)]) {
      expect(text).toContain('Diff no disponible'); expect(text).not.toContain('+0');
    }
  });
  it('C03: no monta parches hasta seleccionar, ni miles de filas al abrir', () => {
    expect(html(<InlineChanges changes={changes(1)[0].changes!} />)).not.toContain('class="diff-line"');
    const text = html(<DiffRows lines={parseUnified('@@ -0,0 +1,8000 @@\n' + '+b\n'.repeat(8000))} />);
    expect((text.match(/class="diff-line"/g) ?? []).length).toBeLessThan(60);
    expect(text).toContain('Seleccionar texto completo');
  });
  it.each(['completed', 'failed', 'running'] as const)('C05: contraído solo cabecera, incluso %s o recuperado', (status) => {
    const items: TimelineItem[] = [{ id: 'a', kind: 'command', command: 'secret-command', status, exitCode: status === 'failed' ? 1 : 0 }];
    const text = html(<TurnActivity items={items} messageId="turn" />);
    expect(text).not.toContain('secret-command'); expect(text).not.toContain('activity-list');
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
