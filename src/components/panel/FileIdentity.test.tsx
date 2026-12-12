import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FileIdentity, fileIdentity } from './FileIdentity';
import { WorkbenchTabs } from './WorkbenchTabs';
import { FileCode2 } from 'lucide-react';

describe('identidad de archivos', () => {
  it('da prioridad al nombre y añade solo la carpeta necesaria en colisiones', () => {
    const paths = ['C:/repo/src/client/index.ts', 'C:/repo/src/server/index.ts'];
    const first = renderToStaticMarkup(<FileIdentity path={paths[0]} paths={paths} root="C:/repo" />);
    const second = renderToStaticMarkup(<FileIdentity path={paths[1]} paths={paths} root="C:/repo" />);
    expect(first).toContain('<strong>index.ts</strong>');
    expect(first).toContain('<small> · client</small>');
    expect(second).toContain('<small> · server</small>');
    // 1.0.29: sin globo nativo del navegador al pasar el ratón.
    expect(first).not.toContain('title=');
  });
  it('no añade contexto a nombres únicos, aunque tengan carpeta', () => {
    expect(renderToStaticMarkup(<FileIdentity path="README.md" />)).not.toContain('<small>');
    expect(fileIdentity('src/client/index.ts', ['src/server/server.ts']).label).toBe('index.ts');
  });
  it('amplía los segmentos cuando las carpetas inmediatas tampoco distinguen', () => {
    const paths = ['src/client/shared/index.ts', 'src/server/shared/index.ts'];
    expect(fileIdentity(paths[0], paths).label).toBe('index.ts · client/shared');
    expect(fileIdentity(paths[1], paths).label).toBe('index.ts · server/shared');
  });
  it('conserva la identidad en Windows, raíz del proyecto y rutas duplicadas', () => {
    const paths = ['C:\\repo\\index.ts', 'C:\\repo\\src\\index.ts'];
    expect(fileIdentity(paths[0], paths, 'C:/repo').label).toBe('index.ts · .');
    expect(fileIdentity(paths[1], paths, 'C:/repo').label).toBe('index.ts · src');
    expect(fileIdentity('src/index.ts', ['src/index.ts', 'src\\index.ts']).label).toBe('index.ts');
  });
  it('aplica la misma identidad visible y accesible a las pestañas abiertas', () => {
    const html = renderToStaticMarkup(<WorkbenchTabs baseId="test" active="client" changeCount={{ count: 0, limited: false }}
      items={['client', 'server'].map((folder) => ({ id: folder, title: 'index.ts', kind: 'file', opened: true, path: `src/${folder}/index.ts` }))}
      icons={{ file: FileCode2 }} listRef={{ current: null }} select={() => {}} close={() => {}} focusActive={() => {}} />);
    expect(html).toContain('aria-label="index.ts · client"');
    expect(html).toContain('aria-label="index.ts · server"');
    expect(html).toContain('class="panel-tab-label">index.ts · client</span>');
    expect(html).toContain('class="panel-tab-label">index.ts · server</span>');
  });
});
