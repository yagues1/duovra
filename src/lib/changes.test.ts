import { describe, expect, it } from 'vitest';
import { changeInfo, changeLines, changePath, resolveTurnChanges, splitTurnDiff, unifiedInfo } from './changes';
import type { FileChange, TimelineItem } from './types';

const patch = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`;
const files = (changes: FileChange[]): TimelineItem => ({ id: 'files', kind: 'file_change', status: 'completed', changes });
const general = (diff: string): TimelineItem => ({ id: 'diff', kind: 'diff', status: 'completed', diff });

describe('C02 · contrato común de cambios históricos', () => {
  it('complementa lista Codex sin parches con diff general y cuenta una vez', () => {
    const result = resolveTurnChanges([files([{ path: 'src/a.ts', kind: 'update' }]), general(patch('src/a.ts'))]);
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0].diff).toBe(patch('src/a.ts'));
    expect(result.total.stats).toEqual({ added: 1, removed: 1 });
  });
  it('conserva ediciones Claude sucesivas separadas y ordenadas sin inventar un neto', () => {
    const edits = [{ path: 'a', kind: 'update', oldText: 'a', newText: 'b' }, { path: 'a', kind: 'update', oldText: 'b', newText: 'c' }];
    const result = resolveTurnChanges([files(edits)]);
    expect(result.changes[0].edits).toEqual(edits);
    expect(result.changes[0].diff).toBeUndefined();
    expect(changeLines(result.changes[0]).filter((l) => l.type === 'add').map((l) => l.text)).toEqual(['b', 'c']);
    expect(result.total.state).toBe('partial');
  });
  it('el general neto evita duplicar eventos individuales', () => {
    const result = resolveTurnChanges([files([{ path: 'a.ts', kind: 'update', oldText: 'old', newText: 'mid' }, { path: 'a.ts', kind: 'update', oldText: 'mid', newText: 'new' }]), general(patch('a.ts'))]);
    expect(result.changes[0].edits).toBeUndefined();
    expect(result.total.stats).toEqual({ added: 1, removed: 1 });
  });
  it('un general con rutas no borra las estadísticas de otro archivo individual conocido', () => {
    const result = resolveTurnChanges([files([{ path: 'a.ts', kind: 'update' }, { path: 'b.ts', kind: 'update', oldText: 'old', newText: 'new' }]), general(patch('a.ts'))]);
    expect(result.total.stats).toEqual({ added: 2, removed: 2 });
  });
  it('no empareja homónimos mediante basename', () => {
    const result = resolveTurnChanges([files([{ path: 'uno/a.ts', kind: 'update' }, { path: 'dos/a.ts', kind: 'update' }]), general(patch('uno/a.ts'))]);
    expect(changeInfo(result.changes[0]).state).toBe('available');
    expect(changeInfo(result.changes[1]).state).toBe('unavailable');
    expect(result.total.state).toBe('partial');
  });
  it('resuelve Windows absoluto/relativo y separadores solo dentro de la raíz efectiva', () => {
    const result = resolveTurnChanges([files([{ path: 'C:\\Work Tree\\src\\A.ts', kind: 'update' }]), general(patch('src/a.ts'))], 'c:/work tree');
    expect(result.changes).toHaveLength(1);
    expect(changeInfo(result.changes[0]).stats?.added).toBe(1);
    expect(changePath('C:/work tree-other/src/a.ts', 'C:/work tree')).not.toBe(changePath('src/a.ts', 'C:/work tree'));
    expect(changePath('../src/a.ts', 'C:/work tree')).not.toBe(changePath('src/a.ts', 'C:/work tree'));
    expect(changePath('/repo/A.ts', '/repo')).not.toBe(changePath('a.ts', '/repo'));
  });
  it('interpreta cabeceras Git con espacios y octales UTF-8 sin evaluar código', () => {
    const text = 'diff --git "a/mi \\303\\241.ts" "b/mi \\303\\241.ts"\n--- "a/mi \\303\\241.ts"\n+++ "b/mi \\303\\241.ts"\n@@ -0,0 +1 @@\n+hola\n';
    expect(splitTurnDiff(text)[0].path).toBe('mi á.ts');
  });
  it.each([{ path: 'x', kind: 'update' }, { path: 'x', kind: 'write', newText: 'final' }])('no inventa +0/−0 sin original ni parche', (change) => {
    expect(changeInfo(change)).toEqual({ state: 'unavailable' });
    expect(changeLines(change)).toEqual([]);
  });
  it('distingue binario, vacío acreditado, parcial y no disponible', () => {
    expect(unifiedInfo('Binary files a/a.png and b/a.png differ')).toEqual({ state: 'available', binary: true });
    expect(changeInfo({ path: 'a', kind: 'update', oldText: 'same', newText: 'same' })).toEqual({ state: 'empty', stats: { added: 0, removed: 0 } });
    expect(unifiedInfo('@@ -1,2 +1,2 @@\n-old\n+new\n')).toEqual({ state: 'partial', stats: { added: 1, removed: 1 } });
    expect(unifiedInfo('@@ -1,2 +1,2 @@')).toEqual({ state: 'partial', stats: undefined });
    expect(unifiedInfo('sin datos')).toEqual({ state: 'unavailable' });
    expect(unifiedInfo('')).toEqual({ state: 'empty', stats: { added: 0, removed: 0 } });
    expect(resolveTurnChanges([files([{ path: 'image.png', kind: 'update', diff: 'Binary files a/a.png and b/a.png differ' }])]).total).toMatchObject({ state: 'available', binary: true });
  });
  it('mantiene cambios nuevos del general y excluye eventos no aplicados', () => {
    const result = resolveTurnChanges([{ ...files([{ path: 'rejected', kind: 'add' }]), status: 'declined' }, general(patch('a') + patch('b'))]);
    expect(result.changes.map((c) => c.path)).toEqual(['a', 'b']);
    expect(result.total.stats).toEqual({ added: 2, removed: 2 });
  });
  it('un general parcial no sustituye ediciones válidas', () => {
    const change = { path: 'a', kind: 'update', oldText: 'old', newText: 'new' };
    const result = resolveTurnChanges([files([change]), general(patch('a').replace('+new', ''))]);
    expect(result.changes[0]).toBe(change);
    expect(result.total.state).toBe('partial');
  });
  it('no acredita cero a partir de cabeceras truncadas y sí de cambios solo de modo', () => {
    expect(unifiedInfo('diff --git a/x b/x\nindex 1234567..7654321 100644\n')).toEqual({ state: 'unavailable' });
    expect(unifiedInfo('diff --git a/x b/x\nold mode 100644\nnew mode 100755\n')).toEqual({ state: 'empty', stats: { added: 0, removed: 0 } });
  });
  it('mantiene separados dos nombres cuya diferencia de mayúsculas es ambigua', () => {
    const result = resolveTurnChanges([files([{ path: 'src/A.ts', kind: 'update' }, { path: 'src/a.ts', kind: 'update' }]), general(patch('src/a.ts'))], 'C:/repo');
    expect(result.changes).toHaveLength(2);
    expect(changeInfo(result.changes[0]).state).toBe('unavailable');
    expect(changeInfo(result.changes[1]).state).toBe('available');
  });
});
