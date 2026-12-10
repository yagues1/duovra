import { describe, expect, it } from 'vitest';
import { changeInfo, changeLines, changePath, hasDiffContent, normalizeChange, rawChangePatch, resolveTurnChanges, splitTurnDiff, unifiedInfo } from './changes';
import type { FileChange, TimelineItem } from './types';

const patch = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`;
const files = (changes: FileChange[]): TimelineItem => ({ id: 'files', kind: 'file_change', status: 'completed', changes });
const general = (diff: string): TimelineItem => ({ id: 'diff', kind: 'diff', status: 'completed', diff });

describe('C02 · contrato común de cambios históricos', () => {
  it.each(['complete', 'partial', 'empty', 'absent'])('DX-07: el visor general conserva ambas rutas con agregado %s', (mode) => {
    const individual = files(['uno/a.ts', 'dos/a.ts'].map((path) => ({ path, kind: 'update', oldText: 'old', newText: 'new' })));
    const items = mode === 'absent' ? [individual] : [individual, general(mode === 'complete' ? patch('uno/a.ts') + patch('dos/a.ts') : mode === 'partial' ? patch('uno/a.ts') : '')];
    const result = resolveTurnChanges(items);
    expect(result.changes).toHaveLength(2);
    expect(result.full.edits).toBe(result.changes);
    expect(changeInfo(result.full)).toEqual(result.total);
    expect(changeInfo(JSON.parse(JSON.stringify(result.full)))).toEqual(result.total);
    expect(result.total.stats).toEqual({ added: 2, removed: 2 });
    expect(changeLines(result.full).filter((l) => l.type === 'add')).toHaveLength(2);
    expect(result.changes.every((c) => changeLines(c).length)).toBe(true);
  });
  it('DX-07: cobertura desconocida se declara parcial y sin falsos ceros', () => {
    const result = resolveTurnChanges([files([{ path: 'a', kind: 'update' }, { path: 'b', kind: 'update' }]), general('')]);
    expect(result.total).toEqual({ state: 'unavailable', stats: undefined });
    expect(changeInfo(result.full).stats).toBeUndefined();
    expect(result.full.edits?.map((e) => e.path)).toEqual(['a', 'b']);
  });
  it.each(['a path.png', 'one/same name.png', 'two/same name.png'])('DX-08: binario con espacios %s', (path) => {
    const diff = `diff --git a/${path} b/${path}\nBinary files a/${path} and b/${path} differ\n`;
    const result = splitTurnDiff(diff, [path]);
    expect(result[0].path).toBe(path);
    expect(changeInfo(result[0])).toEqual({ state: 'available', binary: true });
  });
  it('DX-08: renombrados y separadores Windows sin asociaciones aproximadas', () => {
    expect(splitTurnDiff('diff --git a/old name.png b/new name.png\nsimilarity index 100%\nrename from old name.png\nrename to new name.png\n')[0].path).toBe('new name.png');
    expect(splitTurnDiff('diff --git a\\folder\\a.png b\\folder\\a.png\nBinary files differ\n')[0].path).toBe('folder\\a.png');
    expect(splitTurnDiff('diff --git a/one x b/one y b/two z\nBinary files differ\n', ['one y b/two z', 'two z'])).toEqual([]);
  });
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
  it('DX-07: un agregado anterior a la última edición no borra el cambio posterior', () => {
    const edits=[{path:'a.ts',kind:'update',oldText:'old',newText:'mid'},{path:'a.ts',kind:'update',oldText:'mid',newText:'new'}];
    const result=resolveTurnChanges([files(edits),general(patch('a.ts').replace('+new','+mid'))]);
    expect(result.changes[0].edits).toEqual(edits);
    expect(changeLines(result.full).filter(l=>l.type==='add').map(l=>l.text)).toEqual(['mid','new']);
    expect(result.total).toEqual({state:'partial',stats:{added:2,removed:2}});
  });
  it('DX-07: ediciones con solo parches permanecen ordenadas si no se acredita un neto', () => {
    const edits=[{path:'a.ts',kind:'update',diff:patch('a.ts').replace('+new','+mid')},{path:'a.ts',kind:'update',diff:patch('a.ts').replace('-old','-mid')}];
    const result=resolveTurnChanges([files(edits),general(patch('a.ts'))]);
    expect(result.changes[0].edits).toEqual(edits);
    expect(result.total.state).toBe('partial');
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
  it.each(['\\q', '\\31', '\\400', '\\377', '\\000', '\t', '"resto'])(
    'F8: rechaza el escape o cierre Git inválido %j también con metadatos de texto',
    (suffix) => {
      const diff = patch('safe.ts').replace('diff --git a/safe.ts b/safe.ts', 'diff --git a/safe.ts "b/safe.ts' + suffix + '"');
      expect(splitTurnDiff(diff)).toEqual([]);
      const result = resolveTurnChanges([general(diff)]);
      expect(result.total).toEqual({ state: 'partial', stats: { added: 1, removed: 1 } });
      expect(result.changes[0].diff).toBe(diff);
      expect(rawChangePatch(result.full)).toBeUndefined();
    },
  );
  it('F8: acepta comillas escapadas y mezcla de rutas con y sin comillas', () => {
    const binary = '\nBinary files differ\n';
    expect(splitTurnDiff('diff --git "a/a\\" é" "b/a\\" é"' + binary)[0].path).toBe('a" é');
    expect(splitTurnDiff('diff --git a/a name "b/\\303\\241 name"' + binary)[0].path).toBe('á name');
    expect(splitTurnDiff('diff --git "a/\\303\\241 name" b/a name' + binary)[0].path).toBe('a name');
  });
  it('F8: conserva las altas y bajas con espacios y tabulador de cabecera', () => {
    const path = 'a b/p á.ts';
    const add = patch(path).replace('--- a/' + path, '--- /dev/null').replace('+++ b/' + path, '+++ b/' + path + '\t');
    const remove = patch(path).replace('+++ b/' + path, '+++ /dev/null');
    expect(splitTurnDiff(add)).toEqual([{ path, kind: 'add', diff: add }]);
    expect(splitTurnDiff(remove)).toEqual([{ path, kind: 'delete', diff: remove }]);
  });
  it('no inventa +0/−0 sin original ni parche', () => {
    expect(changeInfo({ path: 'x', kind: 'update' })).toEqual({ state: 'unavailable' });
    // 1.0.24: una escritura completa se puede abrir (sus líneas), pero sigue sin recuento.
    expect(changeInfo({ path: 'x', kind: 'write', newText: 'final' })).toEqual({ state: 'partial' });
  });
  it('1.0.24: altas y bajas de Codex (contenido completo en `diff`) se reconstruyen como diff completo', () => {
    const add = { path: 'n.ts', kind: 'add', diff: 'uno\ndos\n' };
    expect(changeInfo(add)).toEqual({ state: 'available', stats: { added: 2, removed: 0 } });
    expect(changeLines(add).filter((l) => l.type === 'add').map((l) => l.text)).toEqual(['uno', 'dos']);
    const del = { path: 'v.ts', kind: 'delete', diff: 'fin\n' };
    expect(changeInfo(del)).toEqual({ state: 'available', stats: { added: 0, removed: 1 } });
    // Un parche unificado se respeta tal cual; un diff vacío no oculta el antes/después de la herramienta.
    expect(normalizeChange({ path: 'a', kind: 'add', diff: '@@ -0,0 +1 @@\n+x\n' }).diff).toBe('@@ -0,0 +1 @@\n+x\n');
    expect(changeInfo({ path: 'a', kind: 'update', diff: '', oldText: 'a', newText: 'b' })).toEqual({ state: 'available', stats: { added: 1, removed: 1 } });
    expect(changeInfo({ path: 'a', kind: 'update', diff: '' })).toEqual({ state: 'unavailable' });
  });
  it('1.0.24: solo se puede abrir lo que tiene texto', () => {
    expect(hasDiffContent({ path: 'a', kind: 'update' })).toBe(false);
    expect(hasDiffContent({ path: 'a.png', kind: 'update', diff: 'diff --git a/a.png b/a.png\nBinary files a/a.png and b/a.png differ\n' })).toBe(false);
    expect(hasDiffContent({ path: 'a', kind: 'write', newText: 'x' })).toBe(true);
    expect(hasDiffContent({ path: 'a', kind: 'update', oldText: 'a', newText: 'b' })).toBe(true);
  });
  it('una escritura completa muestra sus líneas aunque no tenga recuento (paridad 1.0.19)', () => {
    expect(changeLines({ path: 'x', kind: 'update' })).toEqual([]);
    expect(changeLines({ path: 'x', kind: 'write', newText: 'final' }).filter((l) => l.type !== 'hunk').map((l) => [l.type, l.text])).toEqual([['add', 'final']]);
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

describe('F6-03/F6-04 · precedencia histórica y copia', () => {
  const change = { path: 'a', kind: 'update', oldText: 'old', newText: 'new' };
  const stale = patch('a').replace('+new', '+mid');
  it.each([1, 3])('conserva old→new ante old→mid discrepante (secuencia %s)', (changeSequence) => {
    const result = resolveTurnChanges([{ ...files([change]), changeSequence: 2 }, { ...general(stale), changeSequence }]);
    expect(result.changes).toEqual([change]);
    expect(changeLines(result.full).filter((line) => line.type === 'add').map((line) => line.text)).toEqual(['new']);
    expect(result.total).toEqual({ state: 'partial', stats: { added: 1, removed: 1 } });
    expect(rawChangePatch(result.full)).toBeUndefined();
  });
  it('un agregado posterior complementa datos ausentes aunque su posición en la cronología sea anterior', () => {
    const unknown = { ...files([{ path: 'a', kind: 'update' }]), changeSequence: 2 };
    expect(resolveTurnChanges([{ ...general(stale), changeSequence: 1 }, unknown]).total.state).toBe('unavailable');
    const result = resolveTurnChanges([{ ...general(patch('a')), changeSequence: 3 }, unknown]);
    expect(result.total.state).toBe('available');
    expect(rawChangePatch(result.full)).toBe(patch('a'));
  });
  it('la equivalencia acredita cobertura una sola vez; vacío, ausente y truncado mantienen sus estados', () => {
    const result = resolveTurnChanges([files([change]), general(patch('a'))]);
    expect(result.total).toEqual({ state: 'available', stats: { added: 1, removed: 1 } });
    expect(rawChangePatch(result.full)).toBe(patch('a'));
    expect(resolveTurnChanges([general('')]).total.state).toBe('empty');
    expect(resolveTurnChanges([files([change]), general('')]).total.state).toBe('partial');
    expect(resolveTurnChanges([files([change])]).total.state).toBe('available');
    expect(rawChangePatch(resolveTurnChanges([general(patch('a').replace('+new', ''))]).full)).toBeUndefined();
  });
  it('las ediciones sucesivas mantienen sus parches originales, sin un parche combinado', () => {
    const edits = [stale, patch('a').replace('-old', '-mid')].map((diff) => ({ path: 'a', kind: 'update', diff }));
    const result = resolveTurnChanges([files(edits)]);
    expect(rawChangePatch(result.full)).toBeUndefined();
    expect(result.full.edits?.[0].edits?.map(rawChangePatch)).toEqual(edits.map((edit) => edit.diff));
  });
  it('un cuerpo textual sin pareja de cabeceras Git solo puede copiarse como resumen', () => {
    const diff = patch('a').replace(/^--- .*\n^\+\+\+ .*\n/m, '');
    const result = resolveTurnChanges([general(diff)]);
    expect(changeLines(result.full).some((line) => line.type === 'add')).toBe(true);
    expect(rawChangePatch(result.full)).toBeUndefined();
  });
  it('conserva el parche ambiguo visible sin adjuntarlo a un homónimo', () => {
    const diff = 'diff --git a/one x b/one y b/two z\nBinary files differ\n';
    const result = resolveTurnChanges([files([{ ...change, path: 'two z' }]), general(diff)]);
    expect(result.changes[0].diff).toBeUndefined();
    expect(result.changes[1]).toMatchObject({ diff, partial: true });
    expect(result.total.state).toBe('partial');
  });
});
