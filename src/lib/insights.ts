import type { AgentId, Usage } from './types';

export type InsightStatus = 'pending' | 'running' | 'completed' | 'blocked' | 'failed' | 'cancelled' | 'interrupted' | 'removed';

export interface InsightTask {
  id?: string;
  title?: string;
  status?: InsightStatus | null;
  description?: string | null;
  activeForm?: string | null;
  blockedBy?: string[];
  blocks?: string[];
}

export interface PlanSnapshot {
  source: string;
  explanation?: string | null;
  receivedAt?: number;
  tasks: InsightTask[];
}

export interface SubagentInsight {
  id: string;
  role?: string;
  runId?: string;
  agentId?: string;
  itemId?: string;
  description?: string;
  model?: string;
  effort?: string;
  status?: InsightStatus;
  parentId?: string;
  progress?: string;
  result?: string;
  lastTool?: string;
  tools?: string[];
  durationMs?: number;
  totalTokens?: number;
  toolCalls?: number;
  endedAt?: number;
}

export interface RunInsights {
  legacy: boolean;
  details: {
    userMessageId?: string;
    historyMessages?: number;
    accountId?: string;
    accountLabel?: string;
    accountSource?: 'profile' | 'cli';
    requestedModel?: string;
    /** Exacto que anunciaba el catálogo al enviar (alias → exacto). No prueba el modelo usado. */
    catalogResolved?: string;
    requestedEffort?: string;
    requestedSpeed?: string | null;
    sessionId?: string;
    providerTurnId?: string;
    sessionModel?: string;
    lastRequestModel?: string;
    reroutedFrom?: string;
    reroutedTo?: string;
    lastInputTokens?: number;
    continuity?: 'new' | 'resumed' | 'resumeRequested';
    contextSent?: boolean;
    compacted?: boolean;
    plans?: PlanSnapshot[];
    subagents?: Record<string, SubagentInsight>;
  };
  metrics: Usage & {
    accountingVersion?: number;
    freshInputTokens?: number | null;
    cacheWriteInputTokens?: number | null;
    totalTokens?: number | null;
    sessionId?: string | null;
    sessionCostUsd?: number | null;
    maxOutputTokens?: number | null;
    threadTotal?: { totalTokens?: number };
    partial?: boolean;
  };
}

export interface UsageScope {
  conversationId: string | null;
  projectId: string | null;
  days: 1 | 7 | 30 | null;
}

export interface InsightUsageRow {
  agent: AgentId;
  model: string | null;
  projectId: string;
  project: string;
  conversationId: string;
  conversation: string;
  runs: number;
  completed: number;
  failed: number;
  cancelled: number;
  interrupted: number;
  running: number;
  legacy: number;
  partial: number;
  durationMs: number | null;
  durationCount: number;
  inputTokens: number | null;
  inputCount: number;
  freshInputTokens: number | null;
  freshCount: number;
  cachedInputTokens: number | null;
  cacheReadCount: number;
  cacheWriteInputTokens: number | null;
  cacheWriteCount: number;
  outputTokens: number | null;
  outputCount: number;
  reportedUsd: number | null;
  reportedCount: number;
  estimatedUsd: number | null;
  estimatedCount: number;
}
