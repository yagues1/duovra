import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import type { PlanSnapshot } from '../../lib/insights';
import type { Message, TimelineItem } from '../../lib/types';
import { useStore } from '../../state/store';
import { ActivityPanel, PlanBlock } from './TurnInsights';

// SSR usa el snapshot inicial de Zustand; el fixture debe ser el snapshot leído por la vista.
vi.mock('../../state/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/store')>();
  const useStore = Object.assign((selector: (state: ReturnType<typeof actual.useStore.getState>) => unknown) => selector(actual.useStore.getState()), actual.useStore);
  return { ...actual, useStore };
});

const original = useStore.getState();
afterEach(() => { useStore.setState(original, true); setLocale('es'); });

function renderTurn(status: Message['status'], items: TimelineItem[] = [], extra: Partial<Message> = {}) {
  const turn = { ...extra, id: 'm', conversationId: 'c', role: 'assistant', agent: 'codex', model: 'gpt-6-luna', status, items, createdAt: 1000, completedAt: 2000, seq: 1, content: '', error: status === 'failed' ? 'Fallo de prueba' : null } as Message;
  useStore.setState({ activeConversationId: 'c', messages: { c: [turn] }, runs: {} });
  return renderToStaticMarkup(<ActivityPanel />);
}

describe('información de turnos sin operaciones y fallos', () => {
  it('distingue respuesta normal y fallo sin atribuir una respuesta al turno fallido', () => {
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      const normal = renderTurn('done');
      expect(normal).toContain(locale === 'es' ? 'el agente solo respondió' : 'the agent only replied');
      const failed = renderTurn('failed');
      expect(failed).toContain(locale === 'es' ? 'No se registraron operaciones antes del fallo.' : 'No operations were recorded before the failure.');
      expect(failed).not.toContain(locale === 'es' ? 'el agente solo respondió' : 'the agent only replied');
      expect(failed).toContain(locale === 'es' ? '<dt>Incidencias</dt><dd>0</dd>' : '<dt>Issues</dt><dd>0</dd>');
      expect(failed).toContain('Fallo de prueba');
      expect(failed).toContain('<dd>0</dd>');
    }
  });

  it('mantiene una incidencia de operación aunque el turno también haya fallado', () => {
    const html = renderTurn('failed', [{ id: 'op', kind: 'command', command: 'check', status: 'failed', exitCode: 1 }]);
    expect(html).toMatch(/<dt>Incidencias<\/dt><dd><button[^>]*>1<\/button><\/dd>/);
    expect(html).not.toContain('No se registraron operaciones');
  });

  it('un turno importado no dice que «el agente solo respondió»', () => {
    const html = renderTurn('done', [], { contextNote: { mode: 'none', imported: true } });
    expect(html).toContain('Historial importado');
    expect(html).not.toContain('el agente solo respondió');
  });

  it('las revisiones del plan y los errores no se repiten en la línea de tiempo', () => {
    const plan = (id: string): TimelineItem => ({ id, kind: 'plan', status: 'completed', tasks: [] } as unknown as TimelineItem);
    const failed: TimelineItem = { id: 'bad', kind: 'command', command: 'falla-unico', status: 'failed', exitCode: 2 };
    const ok: TimelineItem = { id: 'ok', kind: 'command', command: 'bien-unico', status: 'completed', exitCode: 0 };
    const html = renderTurn('done', [plan('p1'), plan('p2'), plan('p3'), failed, ok]);
    // 1.0.22: el error vive solo en su fila de la línea de tiempo (sin sección aparte que lo repita).
    expect(html.match(/>falla-unico</g)).toHaveLength(1);
    expect(html).toMatch(/<dt>Incidencias<\/dt><dd><button[^>]*>1<\/button><\/dd>/);
    expect(html).toContain('<dt>Operaciones</dt><dd>3</dd>'); // última revisión del plan + 2 comandos
  });

  it('el plan se lee sin descripción, con una sola revisión o con las de versiones anteriores', () => {
    const task = { id: '1', title: 'Título único', status: 'running' as const };
    const render = (snapshots: PlanSnapshot[]) => renderToStaticMarkup(<PlanBlock source="Claude Code · Task tools" snapshots={snapshots} live />);
    const last: PlanSnapshot = { source: 'Claude Code · Task tools', explanation: null, tasks: [task] };
    const html = render([last]);
    expect(html.match(/Título único/g)).toHaveLength(1);
    expect(html).not.toContain('Revisiones anteriores');
    const legacy = render([{ ...last, tasks: [{ ...task, description: 'Detalle antiguo', status: 'pending' }] }, last]);
    expect(legacy).toContain('Revisiones anteriores (1)');
    expect(legacy).toContain('Detalle antiguo');
  });

  it('la línea de tiempo muestra 60 operaciones y ofrece ver el resto', () => {
    const commands: TimelineItem[] = Array.from({ length: 85 }, (_, i) => ({ id: `c${i}`, kind: 'command', command: `cmd-${i}`, status: 'completed', exitCode: 0 }));
    const html = renderTurn('done', commands);
    expect(html).toContain('>cmd-59<');
    expect(html).not.toContain('cmd-60');
    expect(html).toContain('Ver las 25 restantes');
  });
});
