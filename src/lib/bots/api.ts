// Tipos y comandos de la sección Bots. Todo lo suyo entra y sale por aquí; el Chat no lo importa.
import { invoke } from '../tauriTransport';
import type { Memory } from '../context';
import type { Interaction } from '../interactions';
import type { AgentId, ApprovalInfo, Message, TimelineItem } from '../types';
import type { Avatar } from './buddy';

/** Los bots de la v1 trabajan solo con estos proveedores. */
export const BOT_AGENTS = ['claude', 'codex'] as const satisfies readonly AgentId[];
export type BotAgent = (typeof BOT_AGENTS)[number];

export type PermissionLevel = 'ask' | 'workspace' | 'autonomous';
export type FallbackMode = 'off' | 'ask' | 'auto';
export interface BotModel { agent: BotAgent; model: string; effort: string | null; accountId?: string | null }
export interface BotFolder { path: string; access: 'read' | 'write' }
export interface BotLimits { maxTurnsPerTask: number; maxTurnsPerDay: number; maxTaskMinutes: number; quotaStopPercent: number }

/** Lo que edita el usuario. */
export interface BotInput {
  name: string;
  role: string;
  instructions: string;
  avatar: Avatar;
  permissionLevel: PermissionLevel;
  models: BotModel[];
  folders: BotFolder[];
  limits: BotLimits;
  fallbackMode: FallbackMode;
}
export interface Bot extends BotInput {
  id: string;
  conversationId: string | null;
  state: 'active' | 'paused';
  createdAt: number;
  updatedAt?: number;
}

export type TaskState = 'queued' | 'running' | 'waiting' | 'review' | 'done' | 'failed' | 'cancelled';
export type WaitReason = 'permission' | 'question' | 'fallback' | 'quota' | 'limit' | 'day' | 'retry';
export interface BotTask {
  id: string;
  botId: string;
  prompt: string;
  attachments: string[];
  state: TaskState;
  waitReason: WaitReason | null;
  resumeAt: number | null;
  modelPosition: number;
  summary: string | null;
  error: string | null;
  grants: number;
  /** Turnos ya usados al empezar el tramo vigente. */
  grantTurn: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}
export interface BotRun {
  id: string;
  taskId: string;
  messageId: string | null;
  turn: number;
  reason: 'start' | 'continue' | 'retry' | 'fallback' | 'answer';
  agent: BotAgent;
  model: string;
  outcome: 'done' | 'failed' | 'cancelled' | 'interrupted' | null;
  /** Acciones que Duovra rechazó sola en «Autónomo». */
  autoDenied: number;
  startedAt: number;
  finishedAt: number | null;
}
export interface BotSummary { bot: Bot; task: BotTask | null; last: BotTask | null; queued: number; activeTurn?: number; turnsToday: number; workDir: string }
export interface BotLive { runId: string; messageId: string; items: TimelineItem[]; approvals: Record<string, ApprovalInfo> }
export interface BotThread {
  summary: BotSummary;
  hasMore: boolean;
  messages: Message[];
  runs: BotRun[];
  tasks: BotTask[];
  live: BotLive | null;
  interactions: Interaction[];
  memories: Memory[];
}
export interface BotFile { path: string; size: number; modifiedAt: number }
export interface BotQuota { agent: BotAgent; model: string; usedPercent: number | null; resetsAt: number | null }

export const botsApi = {
  list: () => invoke<{ bots: BotSummary[]; maxConcurrent: number }>('bots_list'),
  create: (input: BotInput) => invoke<string>('bot_create', { input }),
  update: (botId: string, input: BotInput) => invoke<void>('bot_update', { botId, input }),
  remove: (botId: string, removeFiles: boolean) => invoke<void>('bot_delete', { botId, removeFiles }),
  pickFolder: (title: string) => invoke<string | null>('bot_pick_folder', { title }),
  thread: (botId: string, before?: number) => invoke<BotThread>('bot_thread', { botId, before: before ?? null }),
  send: (botId: string, text: string, attachments: string[]) => invoke<void>('bot_send', { botId, text, attachments }),
  stop: (botId: string) => invoke<void>('bot_stop', { botId }),
  stopAll: () => invoke<void>('bots_stop_all'),
  resume: (botId: string) => invoke<void>('bot_resume', { botId }),
  /** «Continuar»: concede otro tramo de turnos y minutos a la tarea parada. */
  proceed: (botId: string) => invoke<void>('bot_task_continue', { botId }),
  switchModel: (botId: string) => invoke<void>('bot_task_switch', { botId }),
  closeTask: (taskId: string) => invoke<void>('bot_task_close', { taskId }),
  resetContext: (botId: string) => invoke<void>('bot_reset_context', { botId }),
  addMemory: (botId: string, content: string) => invoke<Memory>('bot_memory_add', { botId, content }),
  updateMemory: (botId: string, memoryId: string, content: string) => invoke<Memory>('bot_memory_update', { botId, memoryId, content }),
  deleteMemory: (botId: string, memoryId: string) => invoke<void>('bot_memory_delete', { botId, memoryId }),
  files: (botId: string) => invoke<BotFile[]>('bot_files', { botId }),
  reveal: (botId: string, path?: string) => invoke<void>('bot_reveal', { botId, path: path ?? null }),
  quota: (botId: string) => invoke<BotQuota[]>('bot_quota', { botId }),
};
