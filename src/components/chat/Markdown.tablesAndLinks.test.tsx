import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const openUrlMock = vi.fn();
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: (...args: unknown[]) => openUrlMock(...args) }));

import { openMarkdownExternalLink, Markdown } from './Markdown';

afterEach(() => {
  openUrlMock.mockReset();
});

describe('Markdown · tablas Liquid Glass y enlaces', () => {
  it('envuelve las tablas Markdown en un contenedor desplazable .md-table-wrap', () => {
    const md = '| Archivo | Cambios |\n| --- | --- |\n| `App.tsx` | 12 |';
    const html = renderToStaticMarkup(<Markdown text={md} />);
    expect(html).toContain('<div class="md-table-wrap"><table>');
    expect(html).toContain('<th>Archivo</th>');
    expect(html).toContain('App.tsx');
    expect(html).toContain('<td>12</td>');
  });

  it('los enlaces web, también los locales, se abren en el navegador del sistema; el resto se ignora', () => {
    for (const url of ['https://example.com/docs', 'http://localhost:5173/']) {
      expect(openMarkdownExternalLink(url)).toBe(true);
      expect(openUrlMock).toHaveBeenLastCalledWith(url);
    }
    openUrlMock.mockReset();
    expect(openMarkdownExternalLink('javascript:alert(1)')).toBe(false);
    expect(openUrlMock).not.toHaveBeenCalled();
  });
});
