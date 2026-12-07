import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import type { Message, TimelineItem } from '../../lib/types';
import { useStore } from '../../state/store';
import { ActivityPanel } from './TurnInsights';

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
      expect(failed).toContain(locale === 'es' ? 'Incidencias de operaciones' : 'Operation issues');
      expect(failed).toContain('Fallo de prueba');
      expect(failed).toContain('<dd>0</dd>');
    }
  });

  it('mantiene una incidencia de operación aunque el turno también haya fallado', () => {
    const html = renderTurn('failed', [{ id: 'op', kind: 'command', command: 'check', status: 'failed', exitCode: 1 }]);
    expect(html).toContain('Incidencias de operaciones</dt><dd>1</dd>');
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
    expect(html.match(/falla-unico/g)).toHaveLength(1); // solo en «Errores y rechazos»
    expect(html).toContain('Incidencias de operaciones</dt><dd>1</dd>');
    expect(html).toContain('<dt>Operaciones</dt><dd>3</dd>'); // última revisión del plan + 2 comandos
  });

  it('la línea de tiempo muestra 50 operaciones y ofrece ver el resto', () => {
    const commands: TimelineItem[] = Array.from({ length: 75 }, (_, i) => ({ id: `c${i}`, kind: 'command', command: `cmd-${i}`, status: 'completed', exitCode: 0 }));
    const html = renderTurn('done', commands);
    expect(html).toContain('cmd-49');
    expect(html).not.toContain('cmd-50');
    expect(html).toContain('Ver las 25 restantes');
  });
});
