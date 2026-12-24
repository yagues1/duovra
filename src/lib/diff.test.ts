import { describe, expect, it } from 'vitest';
import { diffLines, diffStats, parseUnified } from './diff';

describe('diffLines', () => {
  it('detecta líneas añadidas y eliminadas con contexto', () => {
    const lines = diffLines('a\nb\nc\nd', 'a\nB\nc\nd\ne');
    expect(diffStats(lines)).toEqual({ added: 2, removed: 1 });
    expect(lines[0]).toMatchObject({ type: 'hunk' });
  });
  it('un archivo nuevo solo tiene líneas añadidas', () => {
    expect(diffStats(diffLines('', 'hola desde Claude'))).toEqual({ added: 1, removed: 0 });
  });
  it('sin cambios no produce bloques', () => {
    expect(diffLines('x\ny', 'x\ny')).toEqual([]);
  });
});

describe('parseUnified', () => {
  it('numera las líneas a partir de la cabecera del bloque', () => {
    const lines = parseUnified('--- a/f\n+++ b/f\n@@ -10,2 +10,3 @@\n uno\n-dos\n+DOS\n+tres\n');
    const add = lines.filter((l) => l.type === 'add');
    expect(add).toHaveLength(2);
    expect(add[0]).toMatchObject({ newNo: 11 });
    expect(diffStats(lines)).toEqual({ added: 2, removed: 1 });
  });
});

// DUO-AUD-0054: contenido que empieza por «++»/«--» dentro de un bloque no es una cabecera.
describe('parseUnified con contenido parecido a cabeceras', () => {
  const patch = '--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n---old\n++++new\n unchanged\n';
  it('clasifica +++/--- de contenido como añadido y eliminado', () => {
    const lines = parseUnified(patch);
    expect(diffStats(lines)).toEqual({ added: 1, removed: 1 });
    expect(lines.filter((l) => l.type === 'meta').map((l) => l.text)).toEqual(['--- a/f', '+++ b/f']);
    expect(lines.find((l) => l.type === 'del')).toMatchObject({ text: '--old', oldNo: 1 });
    expect(lines.find((l) => l.type === 'add')).toMatchObject({ text: '+++new', newNo: 1 });
    expect(lines.find((l) => l.type === 'ctx')).toMatchObject({ text: 'unchanged', oldNo: 2, newNo: 2 });
  });
  it('reconoce cabeceras de un segundo archivo tras completar el bloque', () => {
    const lines = parseUnified(`${patch}diff --git a/g b/g\n--- a/g\n+++ b/g\n@@ -3 +3 @@\n-x\n+y\n`);
    expect(diffStats(lines)).toEqual({ added: 2, removed: 2 });
    expect(lines.filter((l) => l.type === 'meta')).toHaveLength(5);
    expect(lines.filter((l) => l.type === 'add').at(-1)).toMatchObject({ text: 'y', newNo: 3 });
  });
  it('conserva el aviso de final de archivo como metadato', () => {
    const lines = parseUnified(['@@ -1 +1 @@', '-a', `${String.fromCharCode(92)} No newline at end of file`, '+b', ''].join('\n'));
    expect(diffStats(lines)).toEqual({ added: 1, removed: 1 });
    expect(lines.some((l) => l.type === 'meta' && l.text.startsWith(String.fromCharCode(92)))).toBe(true);
  });
});
