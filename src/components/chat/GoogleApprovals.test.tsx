import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { api } from '../../lib/ipc';
import type { ApprovalInfo, Message, RunView } from '../../lib/types';
import { useStore } from '../../state/store';
import { AssistantMessage } from './Messages';

const original = useStore.getState();

afterEach(() => {
  useStore.setState(original, true);
  setLocale('es');
  vi.restoreAllMocks();
});

// Solicitud tal como la emite el adaptador de Google (`approval_info` en google.rs).
const commandApproval: ApprovalInfo = {
  agent: 'google',
  kind: 'command',
  tool: 'run_command',
  itemId: 'g-1',
  command: 'npm test\nnpm run lint',
  changes: null,
  input: null,
  reason: 'La política de permisos de este turno impidió a Antigravity ejecutar comandos. Si lo permites, Duovra reanuda la tarea en la misma conversación y Antigravity podrá ejecutar comandos hasta que termine.',
  options: ['accept', 'acceptForSession', 'decline'],
  planMode: false,
};

const message: Message = {
  id: 'a1', conversationId: 'c1', seq: 2, role: 'assistant', agent: 'google', model: 'gemini-4-neon', effort: null,
  content: '', items: [], status: 'running', error: null, completedAt: null, contextNote: null, usage: null, attachments: [], createdAt: 1,
};

function run(approvals: RunView['approvals']): RunView {
  return { runId: 'r1', conversationId: 'c1', messageId: 'a1', agent: 'google', model: 'gemini-4-neon', items: [], approvals, startedAt: 1, usage: null };
}

function seed(approvals: RunView['approvals'] = []) {
  useStore.setState({
    conversations: [{ id: 'c1', projectId: 'p', title: 'c1', createdAt: 1, updatedAt: 1, lastAgent: 'google', lastModel: 'gemini-4-neon', lastEffort: null, draft: '', started: true }],
    activeConversationId: 'c1',
    runs: { c1: run(approvals) },
    toasts: [],
    settings: { 'notify.taskAttention': false, 'notify.taskToast': false, 'notify.native': false },
  });
}

describe('permisos de Google en el sistema de aprobaciones (1.0.30)', () => {
  it('la solicitud de Google entra en la cola del turno y se resuelve con la decisión del usuario', async () => {
    seed();
    useStore.getState().handleRunEvent({ type: 'approval', runId: 'r1', conversationId: 'c1', approvalId: 'ap-1', approval: commandApproval });
    expect(useStore.getState().runs.c1?.approvals.map((a) => a.approvalId)).toEqual(['ap-1']);
    const respond = vi.spyOn(api, 'respondApproval').mockResolvedValue(undefined as never);
    await useStore.getState().respondApproval('c1', 'ap-1', 'acceptForSession');
    expect(respond).toHaveBeenCalledWith('ap-1', 'acceptForSession');
    expect(useStore.getState().runs.c1?.approvals).toEqual([]);
  });

  it('si el backend ya no la espera, la tarjeta sigue visible y se avisa del motivo', async () => {
    seed([{ approvalId: 'ap-2', info: commandApproval }]);
    vi.spyOn(api, 'respondApproval').mockRejectedValue(new Error('Antigravity CLI ya no espera esta respuesta'));
    await useStore.getState().respondApproval('c1', 'ap-2', 'accept');
    expect(useStore.getState().runs.c1?.approvals.map((a) => a.approvalId)).toEqual(['ap-2']);
    expect(useStore.getState().toasts.at(-1)?.tone).toBe('error');
  });

  it('el cierre emitido por el backend (cancelación o fin) retira la solicitud', () => {
    seed([{ approvalId: 'ap-3', info: commandApproval }]);
    useStore.getState().handleRunEvent({ type: 'approvalResolved', runId: 'r1', approvalId: 'ap-3', decision: 'cancel' });
    expect(useStore.getState().runs.c1?.approvals).toEqual([]);
  });

  it('la tarjeta muestra los comandos bloqueados, el alcance y las tres decisiones', () => {
    seed([{ approvalId: 'ap-4', info: commandApproval }]);
    const html = renderToStaticMarkup(<AssistantMessage m={message} run={run([{ approvalId: 'ap-4', info: commandApproval }])} />);
    expect(html).toContain('Google quiere ejecutar un comando');
    expect(html).toContain('npm test');
    expect(html).toContain('npm run lint');
    expect(html).toContain('podrá ejecutar comandos hasta que termine');
    expect(html).toContain('Aprobar en esta sesión');
    expect(html).toContain('Rechazar');
  });

  it('en inglés el motivo de Duovra también se traduce', () => {
    setLocale('en');
    seed([{ approvalId: 'ap-5', info: commandApproval }]);
    const html = renderToStaticMarkup(<AssistantMessage m={message} run={run([{ approvalId: 'ap-5', info: commandApproval }])} />);
    expect(html).toContain('can run commands until it finishes');
  });

  it('traduce los avisos del ciclo de permisos sin tocar el detalle del proveedor', () => {
    setLocale('en');
    expect(trBackend('Duovra permite ejecutar comandos sin volver a preguntar: ya lo aprobaste en esta sesión.'))
      .toBe('Duovra allows Antigravity to run commands without asking again: you already approved it in this session.');
    expect(trBackend('Duovra reanuda la tarea de Antigravity con permiso para leer URL.')).toBe('Duovra resumes the Antigravity task with permission to read URLs.');
    expect(trBackend('Rechazaste el permiso para acceder a archivos fuera del proyecto: Antigravity terminó el turno sin hacerlo.'))
      .toBe('You declined permission to access files outside the project: Antigravity ended the turn without doing it.');
    expect(trBackend('Antigravity bloqueó «browser_click» por su propia política, no por el perfil de permisos de Duovra. Revisa la configuración de Antigravity CLI o pide otra forma de hacerlo.'))
      .toContain('Antigravity blocked “browser_click” by its own policy');
    expect(trBackend('Antigravity CLI denegó una operación que necesitaba aprobación. Revisa el perfil de permisos de Google en Ajustes. Detalle: Request denied: unknown capability'))
      .toBe('Antigravity CLI denied an operation that needed approval. Check the Google permission profile in Settings. Detail: Request denied: unknown capability');
    expect(trBackend('Antigravity CLI se quedó esperando una aprobación que no puede pedirse sin terminal (run_command). Duovra detuvo el proceso: cambia el perfil de permisos de Google o reformula la tarea.'))
      .toContain('without a terminal (run_command)');
    setLocale('es');
    expect(trBackend('Duovra reanuda la tarea de Antigravity con permiso para leer URL.')).toBe('Duovra reanuda la tarea de Antigravity con permiso para leer URL.');
  });
});
