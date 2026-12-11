import { describe, expect, it } from 'vitest';
import {
  applySnippet, CURSOR_MARK, expandSnippet, matchSnippets, normalizeTrigger, parseSnippets, snippetPreview, snippetProblem, snippetToken, type Snippet,
} from './snippets';

const s = (trigger: string, body = 'Texto', description = ''): Snippet => ({ id: trigger, trigger, description, body });

describe('snippets del compositor (1.0.26)', () => {
  it('expande el marcador $CURSOR y coloca el cursor en él', () => {
    expect(expandSnippet(`Revisa ${CURSOR_MARK} ahora`)).toEqual({ text: 'Revisa  ahora', cursor: 7 });
    expect(expandSnippet('Sin marcador')).toEqual({ text: 'Sin marcador', cursor: 12 });
    // Solo cuenta el primero; los demás se eliminan.
    expect(expandSnippet(`a${CURSOR_MARK}b${CURSOR_MARK}c`)).toEqual({ text: 'abc', cursor: 1 });
  });

  it('sustituye solo «/disparador» y conserva el resto del borrador', () => {
    expect(applySnippet('/pr', 0, 3, `Título: ${CURSOR_MARK}`)).toEqual({ text: 'Título: ', caret: 8 });
    expect(applySnippet('Hola /fi y adiós', 5, 8, 'FIRMA')).toEqual({ text: 'Hola FIRMA y adiós', caret: 10 });
  });

  it('a mitad del texto solo reconoce «/» tras un espacio, no rutas ni el principio', () => {
    expect(snippetToken('Hola /fi', 8)).toEqual({ start: 5, end: 8, query: 'fi' });
    expect(snippetToken('Línea\n/fi', 9)).toEqual({ start: 6, end: 9, query: 'fi' });
    expect(snippetToken('Mira src/lib', 12)).toBeNull();
    expect(snippetToken('/fi', 3)).toBeNull();
    expect(snippetToken('Hola /fi', 6)).toBeNull(); // cursor dentro de la palabra
    expect(snippetToken('Ruta /usr/bin', 13)).toBeNull();
  });

  it('valida disparadores: vacíos, caracteres, comandos de Duovra y duplicados', () => {
    const all = [s('pr')];
    expect(normalizeTrigger('  /Mi Revisión ')).toBe('mi-revisión');
    expect(snippetProblem({ trigger: '', body: 'x' }, all)).toBeTruthy();
    expect(snippetProblem({ trigger: '-x', body: 'x' }, all)).toBeTruthy();
    expect(snippetProblem({ trigger: 'compact', body: 'x' }, all)).toContain('/compact');
    expect(snippetProblem({ trigger: 'PR', body: 'x' }, all)).toContain('/pr');
    expect(snippetProblem({ trigger: 'pr', body: 'otro' }, all, 'pr')).toBeNull();
    expect(snippetProblem({ trigger: 'nuevo', body: '  ' }, all)).toBeTruthy();
    expect(snippetProblem({ trigger: 'nuevo', body: 'ok' }, all)).toBeNull();
  });

  it('lee el ajuste guardado descartando entradas inválidas o repetidas', () => {
    expect(parseSnippets(null)).toEqual([]);
    expect(parseSnippets([s('pr'), s('pr'), { id: 1 }, s('bad trigger'), s('vacio', ' '), 'x'])).toEqual([s('pr')]);
  });

  it('ordena las coincidencias: exacta, prefijo, difusa y descripción', () => {
    const list = [s('review-pr', 'x', 'Revisión de PR'), s('pr'), s('bug', 'x', 'Informe de error')];
    expect(matchSnippets(list, 'pr').map((x) => x.trigger)).toEqual(['pr', 'review-pr']);
    expect(matchSnippets(list, 'informe').map((x) => x.trigger)).toEqual(['bug']);
    expect(matchSnippets(list, '').map((x) => x.trigger)).toEqual(['bug', 'pr', 'review-pr']);
    expect(matchSnippets(list, 'zzz')).toEqual([]);
  });

  it('vista previa en una línea con el marcador como «…»', () => {
    expect(snippetPreview(`Uno\n  dos ${CURSOR_MARK}`)).toBe('Uno dos …');
    expect(snippetPreview('x'.repeat(100), 10)).toHaveLength(10);
  });
});
