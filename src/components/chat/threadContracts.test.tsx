import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useStore } from '../../state/store';
import { ChangesSummary } from './Messages';
import { ChangeStats } from './ChangeStats';
import { DiffPreview } from './TimelineItems';
import { TurnActivity } from './TurnActivity';
import { Markdown } from './Markdown';
import type { TimelineItem } from '../../lib/types';
import { setLocale } from '../../i18n';

const html = renderToStaticMarkup;
const original = useStore.getState();
afterEach(() => { useStore.setState(original); setLocale('es'); });
const patch = '@@ -1 +1 @@\n-a\n+b\n';
const changes = (n: number): TimelineItem[] => [{ id: 'files', kind: 'file_change', status: 'completed', changes: Array.from({ length: n }, (_, i) => ({ path: `src/file${i}.ts`, kind: 'update', diff: patch })) }];

describe('contratos de representación del hilo', () => {
  it.each([1, 5, 6, 26, 2000])('%i archivos: máximo cinco iniciales y estadísticas globales', (n) => {
    const text = html(<ChangesSummary items={changes(n)} />);
    expect((text.match(/class="file-line"/g) ?? []).length).toBe(Math.min(n, 5));
    expect(text).toContain('+' + n); expect(text.includes('Ver diff completo')).toBe(n > 1);
    expect(text.includes('archivos restantes')).toBe(n > 5);
    if (n > 5) expect(text).toContain(`Mostrar los ${n - 5} archivos restantes`);
  });
  it('sin ningún diff, fila discreta sin aviso repetido, sin falsos +0 ni botón para abrir', () => {
    const summary = html(<ChangesSummary items={[{ id: 'f', kind: 'file_change', status: 'completed', changes: [{ path: 'a', kind: 'update' }] }]} />);
    expect(summary).not.toContain('Diff no disponible'); expect(summary).not.toContain('+0');
    expect(summary).toContain('data-static'); expect(summary).not.toContain('Ver diff');
  });
  it('un diff enorme no monta miles de filas', () => {
    const text = html(<DiffPreview ch={{ path: 'a.ts', kind: 'add', diff: '@@ -0,0 +1,8000 @@\n' + '+b\n'.repeat(8000) }} />);
    expect((text.match(/class="diffp-row/g) ?? []).length).toBeLessThan(60);
    expect(text).toMatch(/Mostrar \d+ líneas más/);
  });
  it.each(['completed', 'failed', 'running'] as const)('la actividad contraída no revela sus pasos: %s', (status) => {
    const text = html(<TurnActivity items={[{ id: 'a', kind: 'command', command: 'secret-command', status, exitCode: status === 'failed' ? 1 : 0 }]} messageId="turn" />);
    expect(text).not.toContain('secret-command'); expect(text).not.toContain('activity-list');
  });
  it('los enlaces locales conservan su acción y los protocolos activos no se ejecutan', () => {
    const text = html(<Markdown text={'[Guía](C:/work/docs/readme.md) [Código](src/a.ts) [Web](https://example.test) [Inseguro](javascript:alert%281%29)'} />);
    expect((text.match(/class="file-ref"/g) ?? []).length).toBe(2);
    expect(text).toContain('href="https://example.test"'); expect(text).not.toContain('href="javascript:');
  });
  it('Markdown no solicita recursos externos ni interpreta HTML activo', () => {
    const text = html(<Markdown basePath="docs/a.md" text={'![Remoto](https://example.test/a.png) <script>alert(1)</script>'} />);
    expect(text).not.toContain('<img'); expect(text).not.toContain('<script>');
  });
  it('traduce los controles al inglés', () => {
    setLocale('en'); const text = html(<ChangesSummary items={changes(6)} />);
    expect(text).toContain('Show the remaining 1 files'); expect(text).toContain('View full diff');
  });
  it('«Estadísticas parciales» es una insignia corta que no aplasta el nombre', () => {
    const text = html(<ChangeStats info={{ state: 'partial', stats: { added: 8, removed: 2 } }} />);
    expect(text).toContain('<span class="change-badge"><span aria-hidden="true">Parcial</span><span class="sr-only">Estadísticas parciales</span></span>');
    expect(text).not.toContain('class="faint">Estadísticas parciales');
  });
});
