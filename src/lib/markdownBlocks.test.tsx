import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { markdownBlocks } from './markdownBlocks';

const html = (text: string) => renderToStaticMarkup(<ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>);
// Entre bloques de nivel superior solo cambia el espacio en blanco que react-markdown deja entre etiquetas.
const normalize = (markup: string) => markup.replace(/>\s+</g, '><').trim();

const SAMPLES: Record<string, string> = {
  mixto: [
    '# Plan', '', 'Primero reviso el **login**.', '', '1. Leer `auth.ts`', '2. Ejecutar tests', '', 'Texto entre listas.', '',
    '3. Continúa la numeración', '', '- uno', '', '- dos (lista holgada)', '', '  sigue dentro del elemento', '',
    '> cita', '> de dos líneas', '', '> otra cita', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '---', '',
    'Título setext', '===', '', '    código sangrado', '', '    con hueco', '', 'Fin.', '',
  ].join('\n'),
  vallas: [
    'Antes:', '', '```ts', 'const a = 1;', '', 'Esto sigue en la valla', '', '```', '', 'Después.', '', '~~~~', '```', '', 'x', '~~~~', '',
    '- elemento', '  ```', '  dentro de la lista', '', 'sin sangría', '  ```', '', 'cola',
  ].join('\n'),
  anidado: [
    '1. Paso', '', '    ```bash', '    npm test', '', '    ```', '', '   texto del paso', '', '2. Otro', '', '* * *', '', '+ más', '', 'Final', '', 'Cierre.', '',
  ].join('\n'),
  crlf: 'Uno\r\n\r\nDos\r\n\r\n- a\r\n- b\r\n\r\nTres\r\n',
};

// Mínimo de bloques por muestra: la equivalencia no vale nada si el texto no llega a dividirse.
const MIN_BLOCKS: Record<string, number> = { mixto: 9, vallas: 3, anidado: 3, crlf: 3 };

describe('bloques estables de Markdown (1.0.30)', () => {
  for (const [name, text] of Object.entries(SAMPLES)) {
    it(`${name}: pintar los bloques por separado da el mismo HTML que el texto entero`, () => {
      const blocks = markdownBlocks(text);
      expect(blocks.length).toBeGreaterThanOrEqual(MIN_BLOCKS[name]);
      expect(blocks.join('')).toBe(text);
      expect(normalize(blocks.map(html).join(''))).toBe(normalize(html(text)));
    });

    it(`${name}: durante el streaming, los bloques cerrados nunca cambian`, () => {
      let previous: string[] = [];
      for (let cut = 0; cut <= text.length; cut++) {
        const blocks = markdownBlocks(text.slice(0, cut));
        const closed = blocks.slice(0, -1);
        expect(closed.slice(0, previous.length)).toEqual(previous);
        previous = closed;
      }
    });
  }

  it('divide en límites seguros y no dentro de vallas ni antes de un marcador de lista', () => {
    expect(markdownBlocks('a\n\nb\n\n- c\n\nd\n')).toEqual(['a\n\n', 'b\n\n- c\n\n', 'd\n']);
    expect(markdownBlocks('```\nx\n\ny\n```\n\nz\n')).toEqual(['```\nx\n\ny\n```\n\n', 'z\n']);
    // La última línea sin salto todavía puede convertirse en un marcador de lista.
    expect(markdownBlocks('1. a\n\n2')).toEqual(['1. a\n\n2']);
  });

  it('no divide textos con definiciones globales o bloques HTML que admiten líneas en blanco', () => {
    for (const text of ['Ver [doc][1].\n\nOtro.\n\n[1]: https://example.com\n', 'Nota[^n].\n\nMás.\n\n[^n]: detalle\n', 'a\n\n<!--\n\nb\n-->\n\nc\n', 'a\n\n<pre>\n\nb\n</pre>\n\nc\n']) {
      expect(markdownBlocks(text)).toEqual([text]);
    }
  });
});
