import { describe, expect, it } from 'vitest';
import { plainLine } from './plainText';

describe('extracto sin Markdown', () => {
  it('quita títulos, énfasis, código, listas, citas, enlaces, tablas y separadores', () => {
    expect(plainLine('## Resumen\n\n**Listo**: `npm test` pasa y *todo* _va_ bien.')).toBe('Resumen Listo: npm test pasa y todo va bien.');
    expect(plainLine('- [x] Uno\n- Dos\n1. Tres\n> cita\n\n---\n[guía](https://a.b/c) ~~no~~')).toBe('Uno Dos Tres cita guía no');
    expect(plainLine('```ts\nconst a = 1;\n```')).toBe('const a = 1;');
    expect(plainLine('| Bot | Estado |\n| --- | :---: |\n| Lía | **ok** |')).toBe('Bot · Estado Lía · ok');
  });

  it('un texto cortado no deja marcadores sueltos', () => {
    expect(plainLine('### Plan\n**Primero revisar `src/li')).toBe('Plan Primero revisar src/li');
  });

  it('lo que no es Markdown queda como está', () => {
    for (const text of ['mi_variable_larga y 2 * 3 * 4', 'C# y el #123', '@Lía ¿lo miras?', 'a-b-c', '__init__'.slice(2, 6)]) expect(plainLine(text)).toBe(text);
  });
});
