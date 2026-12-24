// Pulido del chat tras retirar el panel lateral (1.0.38): incidencias plegadas, permiso a la vista, nombre
// formal del modelo, archivos fuera de Duovra y diffs dentro del hilo.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { all, byLabel, fire, hasLabel, installMiniDom, mountPoint } from '../../test/miniDom';
import type { Approval, Message, RunView, TimelineItem } from '../../lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../lib/tauriTransport', () => ({ invoke, listen: vi.fn(async () => () => undefined) }));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { AssistantMessage, ChangesSummary } = await import('./Messages');
const { TurnActivity } = await import('./TurnActivity');
const { openFile } = await import('./Markdown');
const { useStore } = await import('../../state/store');
const { setLocale } = await import('../../i18n');

const original = useStore.getState();
let root: { unmount: () => void } | undefined;
const mount = async (node: React.ReactNode) => { const next = createRoot(mountPoint() as unknown as Element); root = next; await act(async () => next.render(node)); };
const text = () => all(document.body as never).filter((el) => el.childNodes.length === 1).map((el) => el.textContent).join('\n');
const cmd = (id: string, patch: Partial<TimelineItem> = {}): TimelineItem => ({ id, kind: 'command', status: 'completed', command: `orden-${id}`, exitCode: 0, ...patch });
const failed = cmd('roto', { status: 'failed', exitCode: 1, output: 'AssertionError: expected 1 to be 2' });
const declined = cmd('vetado', { status: 'declined', exitCode: null });
const message = (patch: Partial<Message> = {}): Message => ({
  id: 'm1', conversationId: 'c1', seq: 2, role: 'assistant', agent: 'claude', model: 'claude-haiku-5-5', effort: 'medium', content: '', items: [],
  status: 'done', error: null, completedAt: 2, contextNote: null, usage: null, attachments: [], createdAt: 1, ...patch,
} as Message);
const run = (patch: Partial<RunView> = {}): RunView => ({ runId: 'r1', conversationId: 'c1', messageId: 'm1', agent: 'claude', model: 'claude-haiku-5-5', items: [], approvals: [], startedAt: 1, usage: null, ...patch });
const patch = (n: number) => `@@ -0,0 +1,${n} @@\n` + Array.from({ length: n }, (_, i) => `+linea ${i + 1}\n`).join('');

beforeEach(() => {
  invoke.mockReset().mockResolvedValue('default');
  useStore.setState({
    projects: [{ id: 'p1', name: 'p1', path: 'C:\\p' } as never], conversations: [{ id: 'c1', projectId: 'p1' } as never],
    activeProjectId: 'p1', activeConversationId: 'c1', view: 'chat', toast: vi.fn(),
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  setLocale('es');
  useStore.setState(original, true);
});

describe('errores y rechazos dentro de la cápsula', () => {
  it('plegada no enseña ni el paso ni su salida, y no se anuncia como alerta', () => {
    for (const turnLive of [false, true]) {
      const html = renderToStaticMarkup(<TurnActivity items={[cmd('a'), failed, declined]} messageId="m1" turnLive={turnLive} run={turnLive ? run({ items: [failed] }) : undefined} />);
      expect(html).toContain('aria-expanded="false"');
      for (const hidden of ['orden-roto', 'orden-vetado', 'AssertionError', 'activity-issue', 'incidencia', 'data-failed']) expect(html, hidden).not.toContain(hidden);
    }
  });

  it('al desplegarla están los dos, en su orden', async () => {
    await mount(<TurnActivity items={[cmd('a'), failed, declined]} messageId="m1" />);
    await act(async () => fire(all(document.body as never).find((el) => el.attributes.class === 'activity-head')!, 'onClick'));
    expect(text()).toMatch(/orden-a[\s\S]*orden-roto[\s\S]*orden-vetado/);
  });

  it('solo un turno que terminó fallando lleva el matiz, en su última cápsula', () => {
    const answer: TimelineItem = { id: 't', kind: 'text', status: 'completed', text: 'Sigo' };
    const items = [failed, answer, cmd('b')];
    const markup = (status: Message['status']) => renderToStaticMarkup(<AssistantMessage m={message({ items, status, error: status === 'failed' ? 'Sin conexión' : null })} />);
    expect(markup('done')).not.toContain('data-failed');
    expect(markup('failed').match(/data-failed/g)).toHaveLength(1);
    expect(markup('failed').indexOf('data-failed')).toBeGreaterThan(markup('failed').indexOf('Sigo'));
  });

  it('el motivo del turno fallido va en la cápsula, sin tarjeta; sus acciones aparecen al desplegarla', async () => {
    for (const items of [[cmd('a'), cmd('b')], []]) {
      const failure = message({ items, status: 'failed', error: 'Sin conexión' });
      const html = renderToStaticMarkup(<AssistantMessage m={failure} />);
      expect(html).toContain('data-failed');
      expect(html).toContain('La ejecución falló · Sin conexión');
      for (const hidden of ['class="turn-error', 'Preparar de nuevo', 'activity-list']) expect(html, hidden).not.toContain(hidden);
      await mount(<AssistantMessage m={failure} />);
      await act(async () => fire(all(document.body as never).find((el) => el.attributes.class === 'activity-head')!, 'onClick'));
      expect(text()).toContain('Preparar de nuevo');
      await act(async () => root?.unmount());
      root = undefined;
    }
  });
});

describe('permiso activo', () => {
  const approval = (info: Partial<Approval['info']>): Approval => ({ approvalId: 'ap', info: { agent: 'claude', kind: 'command', command: 'npm publish', options: ['accept', 'decline'], ...info } } as Approval);

  it('se ve entero sin desplegar nada mientras el fallo anterior sigue plegado', () => {
    const live = run({ items: [failed], approvals: [approval({})] });
    const html = renderToStaticMarkup(<AssistantMessage m={message({ status: 'running' })} run={live} />);
    expect(html).toContain('npm publish');
    expect(html).toContain('Aprobar');
    expect(html).not.toContain('orden-roto');
  });

  it('un cambio de archivos enseña su diff en la propia tarjeta, y completo a petición', async () => {
    const live = run({ approvals: [approval({ kind: 'file_change', command: null, changes: [{ path: 'C:\\p\\a.ts', kind: 'update', diff: patch(40) }] })] });
    await mount(<AssistantMessage m={message({ status: 'running' })} run={live} />);
    expect(text()).toContain('+ linea 1');
    expect(text()).not.toContain('+ linea 40');
    await act(async () => fire(byLabel('Mostrar 27 líneas más'), 'onClick'));
    expect(text()).toContain('+ linea 40');
  });
});

describe('cabecera de la respuesta', () => {
  const chip = (m: Partial<Message>, r?: RunView) => /class="turn-chip">([^<]*)</.exec(renderToStaticMarkup(<AssistantMessage m={message(m)} run={r} />))?.[1];
  it('usa el mismo nombre de modelo que Estadísticas', () => {
    expect(chip({})).toBe('Haiku 5.5');
    expect(chip({ agent: 'codex', model: 'gpt-6-luna' })).toBe('GPT-6 Luna');
    expect(chip({ status: 'running', model: 'haiku' }, run({ resolvedModel: 'claude-haiku-5-5' }))).toBe('Haiku 5.5');
    expect(chip({ status: 'running', model: 'opus' }, run({ resolvedModel: 'claude-opus-5-6' }))).toBe('Opus 5.6');
  });
  it('si respondió otro modelo, lo dice con ambos nombres', () => {
    expect(chip({ model: 'claude-sonnet-5-6', usage: { requestedModel: 'claude-opus-5-6' } as never })).toBe('Opus 5.6 → Sonnet 5.6');
  });
});

describe('archivos y diffs sin panel lateral', () => {
  it('una ruta citada se abre fuera de Duovra, y avisa si solo se muestra en su carpeta', async () => {
    await act(async () => openFile('src/a.ts'));
    expect(invoke).toHaveBeenCalledWith('workspace_open_external', { projectId: 'p1', path: 'src/a.ts' });
    expect(useStore.getState().toast).not.toHaveBeenCalled();
    // Los agentes también citan rutas con barra inicial: siguen siendo del proyecto.
    for (const cited of ['/C:/p/src/a.ts', '/src/a.ts', 'c:\\p\\src\\a.ts']) {
      invoke.mockClear();
      await act(async () => openFile(cited));
      expect(invoke).toHaveBeenCalledWith('workspace_open_external', { projectId: 'p1', path: 'src/a.ts' });
    }
    invoke.mockResolvedValue('reveal');
    await act(async () => openFile('instalar.exe'));
    expect(useStore.getState().toast).toHaveBeenCalledWith(expect.stringContaining('carpeta'));
    invoke.mockRejectedValue('no existe');
    await act(async () => openFile('falta.ts'));
    expect(useStore.getState().toast).toHaveBeenLastCalledWith(expect.any(String), 'error');
  });

  it('en el resumen de cambios el diff se despliega debajo, sin salir del hilo', async () => {
    await mount(<ChangesSummary items={[{ id: 'f', kind: 'file_change', status: 'completed', changes: [{ path: 'C:\\p\\a.ts', kind: 'update', diff: patch(3) }] }]} />);
    expect(text()).not.toContain('+ linea 2');
    const row = () => all(document.body as never).find((el) => el.attributes.class === 'file-line')!;
    await act(async () => fire(row(), 'onClick'));
    expect(row().attributes['aria-expanded']).toBe('true');
    expect(text()).toContain('+ linea 2');
    expect(hasLabel('Abrir a.ts en el editor del sistema')).toBe(true);
    await act(async () => fire(row(), 'onClick'));
    expect(text()).not.toContain('+ linea 2');
  });
});
