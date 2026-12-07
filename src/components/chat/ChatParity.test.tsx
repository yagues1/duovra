import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TimelineEntry, commandBadge, reasoningTitle, toolName } from './TimelineItems';
import { TurnAgent } from '../../lib/turnAgent';
import { RevealStep } from '../../lib/conversationFind';
import { changeInfo, changeLines } from '../../lib/changes';
import type { AgentId, TimelineItem } from '../../lib/types';

/**
 * Paridad visual (1.0.19 · Fase 3 · Bloque B, punto 2): la misma operación normalizada produce el
 * mismo DOM con Claude Code, Codex y Google. El proveedor solo aporta su color (`data-agent` del turno).
 */
const AGENTS: AgentId[] = ['claude', 'codex', 'google'];
const render = (agent: AgentId, item: TimelineItem, open = false) =>
  renderToStaticMarkup(
    <TurnAgent.Provider value={agent}><RevealStep.Provider value={open}><TimelineEntry item={item} /></RevealStep.Provider></TurnAgent.Provider>,
  );
const same = (items: Record<AgentId, TimelineItem>) => {
  const html = AGENTS.map((a) => render(a, items[a]));
  expect(html[1]).toBe(html[0]);
  expect(html[2]).toBe(html[0]);
  return html[0];
};

describe('paridad de bloques entre Claude, Codex y Google', () => {
  it('un comando fallido muestra su código real con los tres proveedores', () => {
    const base = { id: 'c1', kind: 'command', status: 'failed', command: 'npm test', output: 'npm ERR!', exitCode: 2, durationMs: 1200 } as TimelineItem;
    const html = same({ claude: base, codex: base, google: base });
    expect(html).toContain('código 2');
    expect(html).not.toContain('código ?');
    // Desplegado, la salida también es idéntica.
    expect(render('claude', base, true)).toBe(render('google', base, true));
  });

  it('sin código informado nunca se muestra «código ?», sino «falló»', () => {
    const legacy = { id: 'c1', kind: 'command', status: 'failed', command: 'npm test', output: 'boom', exitCode: null } as TimelineItem;
    const html = same({ claude: legacy, codex: legacy, google: legacy });
    expect(html).toContain('falló');
    expect(html).not.toContain('código ?');
    expect(commandBadge({ ...legacy, status: 'completed' })).toBeNull();
    expect(commandBadge({ ...legacy, status: 'completed', exitCode: 0 })).toEqual({ tone: 'ok', text: 'correcto' });
    expect(commandBadge({ ...legacy, status: 'declined' })).toBeNull();
  });

  it('una lectura de archivo es el mismo bloque (Google llega con el nombre canónico)', () => {
    const claude = { id: 't1', kind: 'tool', status: 'completed', tool: 'Read', input: { file_path: 'src/a.ts' }, result: 'x' } as TimelineItem;
    const google = { ...claude, providerTool: 'view_file' } as TimelineItem;
    const html = same({ claude, codex: claude, google });
    expect(html).toContain('a.ts');
  });

  it('herramientas MCP y de protocolo no llegan con su nombre crudo', () => {
    expect(toolName('mcp__github__create_issue')).toBe('MCP · github › create issue');
    expect(toolName('codebase_search')).toBe('Codebase search');
    expect(toolName('CustomTool')).toBe('CustomTool');
  });

  it('el ejecutor de Orchestrator solo aparece si el stream lo expone', () => {
    const tool = { id: 't1', kind: 'tool', status: 'completed', tool: 'Read', input: { file_path: 'a.ts' } } as TimelineItem;
    expect(render('google', tool)).not.toContain('step-exec');
    expect(render('google', { ...tool, executor: 'gemini-4-hydrogen-high' })).toContain('gemini-4-hydrogen-high');
  });
});

describe('razonamiento', () => {
  const r = { id: 'r1', kind: 'reasoning', status: 'completed', text: 'pienso' } as TimelineItem;
  it('Claude y Google muestran «Razonamiento»; solo el resumen de Codex se titula «Resumen»', () => {
    expect(render('claude', r)).toContain('>Razonamiento<');
    expect(render('google', r)).toContain('>Razonamiento<');
    expect(render('codex', { ...r, isSummary: true })).toContain('Resumen del razonamiento');
    // Historial anterior a 1.0.19 sin el campo: Codex sigue siendo un resumen.
    expect(reasoningTitle(r, 'codex')).toBe('Resumen del razonamiento');
    expect(reasoningTitle({ ...r, isSummary: false }, 'codex')).toBe('Razonamiento');
    expect(reasoningTitle(r, null)).toBe('Razonamiento');
  });
});

describe('escritura de archivos (Write de Claude)', () => {
  it('un archivo nuevo muestra sus líneas, el recuento y la etiqueta «nuevo»', () => {
    const item = { id: 'w1', kind: 'file_change', status: 'completed', changes: [{ path: 'src/nuevo.ts', kind: 'add', newText: 'export const a = 1;\nexport const b = 2;\n' }] } as TimelineItem;
    const html = render('claude', item, true);
    expect(html).toContain('export const a = 1;');
    expect(html).toContain('nuevo');
    expect(html).toContain('Creó');
    expect(changeInfo(item.changes![0])).toMatchObject({ state: 'available', stats: { added: 2, removed: 0 } });
  });

  it('una sobrescritura sin contenido previo muestra las líneas escritas sin inventar el recuento', () => {
    const change = { path: 'src/a.ts', kind: 'write', newText: 'uno\ndos\n' };
    expect(changeLines(change).filter((l) => l.type === 'add')).toHaveLength(2);
    expect(changeInfo(change)).toEqual({ state: 'unavailable' });
    const html = render('claude', { id: 'w2', kind: 'file_change', status: 'completed', changes: [change] } as TimelineItem, true);
    expect(html).toContain('uno');
    expect(html).toContain('Escribió');
  });
});
