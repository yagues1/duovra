import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChangeRows } from './DiffParts';
import { ChangeStats } from './ChangeStats';

// Código y estilos de la app como texto (Vite), sin las propias pruebas.
const CODE = Object.entries(import.meta.glob<string>(['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }));
// Vitest vacía los CSS importados: se leen del disco (el proyecto no incluye los tipos de Node).
const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
const STYLE_DIRS = ['src/styles/', 'src/components/widgets/'];
const CSS: [string, string][] = STYLE_DIRS.flatMap((dir) => (fs.readdirSync(dir) as string[]).filter((name) => name.endsWith('.css'))
  .map((name): [string, string] => [dir + name, fs.readFileSync(dir + name, 'utf8')]));
const css = (file: string) => CSS.find(([name]) => name.endsWith(file))?.[1] ?? '';
/** Declaraciones de todas las reglas con ese selector exacto, en orden. */
const rule = (source: string, selector: string) => {
  const text = source.replace(/\r\n/g, '\n');
  const out: string[] = [];
  for (let at = text.indexOf(`\n${selector} {`); at >= 0; at = text.indexOf(`\n${selector} {`, at + 1)) out.push(text.slice(at, text.indexOf('}', at)));
  return out.join('\n');
};

/** Etiquetas JSX de apertura con su texto completo (atributos con llaves incluidos). */
function openingTags(src: string) {
  const out: { name: string; text: string }[] = [];
  const re = /<([A-Za-z][\w.]*)(?=[\s>/])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length, depth = 0, quote: string | null = null, ok = true;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
      else if ((c === '<' || c === ';' || c === ')') && depth === 0) { ok = false; break; }
    }
    if (ok) out.push({ name: m[1], text: src.slice(m.index, i + 1) });
  }
  return out;
}

describe('1.0.29 · sin tooltips al pasar el ratón', () => {
  it('no queda el sistema global de tooltips flotantes', () => {
    expect(CODE.some(([file]) => file.endsWith('/ui/Tooltip.tsx'))).toBe(false);
    for (const [file, code] of CODE) {
      expect(code, file).not.toMatch(/TooltipHost|['"]app-tooltip['"]|\[data-tip\]|dataset\.tip/);
    }
    for (const [file, source] of CSS) expect(source, file).not.toMatch(/(^|[\s,}])\.tooltip\b|\[data-tip/);
  });

  it('ningún elemento lleva data-tip', () => {
    const offenders = CODE.filter(([, code]) => /\sdata-tip(-\w+)?[=\s/>]/.test(code)).map(([file]) => file);
    expect(offenders).toEqual([]);
  });

  it('solo <iframe> conserva el atributo HTML title', () => {
    const offenders: string[] = [];
    for (const [file, code] of CODE) {
      if (!file.endsWith('.tsx')) continue;
      for (const tag of openingTags(code)) {
        // Las props `title` de componentes (Card, Shell, Step…) son texto visible, no globos del navegador.
        if (/^[a-z]/.test(tag.name) && tag.name !== 'iframe' && /\stitle[=\s/>]/.test(tag.text.replace(/\{[\s\S]*\}/g, (inner) => inner.includes('<') ? '{}' : inner))) {
          offenders.push(`${file}: <${tag.name}>`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('1.0.29 · filas de «Archivos del turno» en una sola línea', () => {
  const changes = [
    { path: 'C:/repo/scripts/release-notes.mjs', kind: 'update', diff: '@@ -1,2 +1,8 @@\n a\n+b\n', partial: true },
    { path: 'C:/repo/src/a-very-long-file-name-that-would-otherwise-wrap-onto-two-lines.ts', kind: 'update', diff: '@@ -1 +1 @@\n-a\n+b\n' },
  ];

  it('cada fila es una sola etiqueta en línea con el nombre y las cifras', () => {
    const html = renderToStaticMarkup(<ChangeRows changes={changes} root="C:/repo" onSelect={() => {}} />);
    const rows = html.match(/<button type="button" class="wb-change"[\s\S]*?<\/button>/g) ?? [];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatch(/<span class="workspace-file-label"><strong>[^<]+<\/strong><\/span>/);
      expect(row).not.toContain('<br');
    }
  });

  it('«Estadísticas parciales» es una insignia corta que no aplasta el nombre', () => {
    const html = renderToStaticMarkup(<ChangeStats info={{ state: 'partial', stats: { added: 8, removed: 2 } }} />);
    expect(html).toContain('<span class="change-badge"><span aria-hidden="true">Parcial</span><span class="sr-only">Estadísticas parciales</span></span>');
    expect(html).not.toContain('class="faint">Estadísticas parciales');
  });

  it('el nombre recorta con elipsis y la insignia y las cifras no encogen', () => {
    const panel = css('styles/panel.css');
    const strong = rule(panel, '.wb-change .workspace-file-label > strong');
    for (const decl of ['min-width: 0', 'overflow: hidden', 'text-overflow: ellipsis', 'white-space: nowrap']) expect(strong).toContain(decl);
    expect(rule(panel, '.wb-change .workspace-file-label')).toContain('flex-wrap: nowrap');
    expect(rule(panel, '.wb-change')).toContain('white-space: nowrap');
    expect(rule(panel, '.change-badge')).toContain('flex-shrink: 0');
    expect(rule(panel, ':is(.wb-change, .file-line) > :is(.add, .del, .faint, .change-badge)')).toContain('flex-shrink: 0');
  });

  it('las rutas de Cambios recortan con elipsis al final, sin dirección rtl', () => {
    const workbench = css('styles/workbench.css');
    const detail = rule(workbench, '.wf-detail');
    expect(detail).toContain('text-overflow: ellipsis');
    expect(detail).not.toContain('direction: rtl');
    expect(workbench).not.toContain('direction: rtl');
  });
});
