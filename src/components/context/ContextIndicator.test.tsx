import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// El render estático lee el estado inicial de zustand: se lee el estado actual (igual que HaloQuota).
vi.mock('../../state/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/store')>();
  const useStore = Object.assign((selector: (state: ReturnType<typeof actual.useStore.getState>) => unknown) => selector(actual.useStore.getState()), actual.useStore);
  return { ...actual, useStore };
});
vi.mock('../../state/context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/context')>();
  const useContextStore = Object.assign((selector: (state: ReturnType<typeof actual.useContextStore.getState>) => unknown) => selector(actual.useContextStore.getState()), actual.useContextStore);
  return { ...actual, useContextStore };
});
import { ContextIndicator } from './ContextIndicator';
import { useStore } from '../../state/store';
import { useContextStore } from '../../state/context';
import type { AgentCapabilities, AgentId, Capability, Conversation, Usage } from '../../lib/types';

const mainInitial = useStore.getState();
const contextInitial = useContextStore.getState();
const conv: Conversation = { id: 'c', projectId: 'p', title: 'c', createdAt: 1, updatedAt: 1, lastAgent: null, lastModel: null, lastEffort: null, draft: '', started: true };

function setup(agent: AgentId, compact: Pick<Capability, 'status' | 'integrated'>, usage: Usage) {
  const capability = { id: 'compact', level: 'installation', source: 'test', ...compact } as Capability;
  useStore.setState({
    capabilities: { [agent]: { agent, capabilities: [capability] } as unknown as AgentCapabilities },
    runs: { c: { runId: 'r', agent, model: 'm', messageId: 'a', conversationId: 'c', approvals: [], items: [], startedAt: 1, usage } },
  });
  useContextStore.setState({ status: { [`c:${agent}`]: { native: { hasSession: true } } as never } });
}

afterEach(() => {
  useStore.setState(mainInitial, true);
  useContextStore.setState(contextInitial, true);
});

describe('aviso de contexto casi lleno (1.0.30)', () => {
  it('Google: sin compactación integrada no ofrece un botón que siempre fallaría y explica qué hacer', () => {
    setup('google', { status: 'supported', integrated: 'no' }, { source: 'google', contextTokens: 850_000, contextWindow: 1_000_000 });
    const html = renderToStaticMarkup(<ContextIndicator conv={conv} agent="google" busy={false} />);
    expect(html).toContain('ctx-alert');
    expect(html).not.toContain('ctx-alert-action');
    expect(html).toContain('Si se llena, continúa en una conversación nueva.');
  });

  it('Claude: con compactación integrada mantiene la acción de compactar', () => {
    setup('claude', { status: 'supported', integrated: 'yes' }, { source: 'claude', contextTokens: 170_000, contextWindow: 200_000 });
    const html = renderToStaticMarkup(<ContextIndicator conv={conv} agent="claude" busy={false} />);
    expect(html).toContain('ctx-alert-action');
  });

  it('una cota inferior se rotula como mínimo («≥» y «al menos»)', () => {
    setup('google', { status: 'supported', integrated: 'no' }, { source: 'google', contextTokens: 900_000, contextWindow: 1_000_000, contextEstimate: 'lowerBound' });
    const html = renderToStaticMarkup(<ContextIndicator conv={conv} agent="google" busy={false} />);
    expect(html).toContain('≥ 90');
    expect(html).toContain('al menos 90 % ocupado');
  });
});
