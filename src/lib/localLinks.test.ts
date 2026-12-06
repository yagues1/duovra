import { describe, expect, it } from 'vitest';
import { fileTabPath, localLink } from './localLinks';

describe('C04 · clasificación de enlaces, sin conceder acceso', () => {
  it.each(['docs/readme.md', 'src/code.ts', 'data/a.json', 'notes.txt', 'img/a.png', 'no-existe.md', 'docs/mi archivo.md'])('conserva la ruta local %s', (path) => {
    expect(localLink(path)?.path).toBe(path);
  });
  it('resuelve Windows, espacios, file URLs y referencias de línea', () => {
    expect(localLink('C:\\Work Tree\\a.md:12')).toEqual({ path: 'C:/Work Tree/a.md', line: 12 });
    expect(localLink('file:///C:/Work%20Tree/a%23b.md')).toEqual({ path: 'C:/Work Tree/a#b.md', line: undefined });
    expect(localLink('file:///C:/Work%20Tree/a.md#L7')).toEqual({ path: 'C:/Work Tree/a.md', line: 7 });
    expect(localLink('./a.json', 'docs/readme.md')?.path).toBe('docs/a.json');
  });
  it('DX-12: normaliza padres internos y rechaza escapes antes del IPC', () => {
    expect(localLink('../other.md#L7', 'docs/readme.md')).toEqual({ path: 'other.md', line: 7 });
    expect(localLink('../../mi%20archivo.md:12', 'docs/sub/readme.md')).toEqual({ path: 'mi archivo.md', line: 12 });
    expect(localLink('./hermano.md', 'docs/readme.md')?.path).toBe('docs/hermano.md');
    for (const href of ['../../outside.md', '../%2e%2e/outside.md', '..\\..\\outside.md']) expect(localLink(href, 'docs/readme.md')).toBeUndefined();
  });
  it('mantiene absoluta una ruta externa para que el backend la rechace', () => {
    expect(fileTabPath('C:/outside/secreto.txt', 'C:/project')).toBe('C:/outside/secreto.txt');
    expect(fileTabPath('c:\\Project\\docs\\a.md', 'C:/project')).toBe('docs/a.md');
    expect(fileTabPath('/repo-other/a', '/repo')).toBe('/repo-other/a');
  });
  it.each(['https://example.test/a.md', 'http://localhost:3000', 'javascript:alert(1)', 'data:text/html,x', 'shell:cmd', '//example.test/a', '#heading', 'file://host:42/a', 'file:///C:/a?x', 'file:///%00'])('no convierte protocolos o URL inválida en lectura local: %s', (href) => {
    expect(localLink(href)).toBeUndefined();
  });
  it('Actuación 12: resuelve porcentajes literales, línea:columna, rangos #L y rutas Windows con barra inicial', () => {
    expect(localLink('docs/100%_report.md')).toEqual({ path: 'docs/100%_report.md', line: undefined });
    expect(localLink('docs/mi%20archivo.md')).toEqual({ path: 'docs/mi archivo.md', line: undefined });
    expect(localLink('src/App.tsx:42:8')).toEqual({ path: 'src/App.tsx', line: 42 });
    expect(localLink('file:///C:/repo/src/a.ts#L10-L20')).toEqual({ path: 'C:/repo/src/a.ts', line: 10 });
    expect(fileTabPath('/C:/repo/src/a.ts', 'C:\\repo')).toBe('src/a.ts');
    expect(fileTabPath('/src/App.tsx', 'C:\\repo')).toBe('src/App.tsx');
    expect(localLink('../escape.txt', 'a.md')).toBeUndefined();
  });
});
