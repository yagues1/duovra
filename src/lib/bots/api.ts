// Tipos y comandos de la sección Bots. Todo lo suyo entra y sale por aquí; el Chat no lo importa.
import { invoke } from '../tauriTransport';
import type { Memory } from '../context';
import type { Interaction } from '../interactions';
import type { AgentId, ApprovalInfo, Message, TimelineItem } from '../types';
import type { Avatar } from './buddy';

/** Proveedores admitidos en Bots (Claude Code, Codex y Google Antigravity CLI). */
export const BOT_AGENTS = ['claude', 'codex', 'google'] as const satisfies readonly AgentId[];
export type BotAgent = (typeof BOT_AGENTS)[number];

export type PermissionLevel = 'ask' | 'workspace' | 'autonomous';
export type FallbackMode = 'off' | 'ask' | 'auto';
export interface BotModel { agent: BotAgent; model: string; effort: string | null; accountId?: string | null }
export interface BotFolder { path: string; access: 'read' | 'write' }
export interface BotLimits { maxTurnsPerTask: number; maxTurnsPerDay: number; maxTaskMinutes: number; quotaStopPercent: number }
export type DelegationMode = 'confirm' | 'auto';
export interface BotCapabilities {
  files: boolean;
  git: boolean;
  commands: boolean;
  autoMemory: boolean;
  canDelegate: boolean;
  delegationMode: DelegationMode;
}
export const DEFAULT_CAPABILITIES: BotCapabilities = {
  files: true,
  git: true,
  commands: true,
  autoMemory: true,
  canDelegate: true,
  delegationMode: 'confirm',
};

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
  capabilities?: BotCapabilities;
}
export interface Bot extends BotInput {
  id: string;
  conversationId: string | null;
  capabilities: BotCapabilities;
  createdAt: number;
  updatedAt?: number;
}

export type TaskState = 'queued' | 'running' | 'waiting' | 'review' | 'done' | 'failed' | 'cancelled';
/** `question` solo acompaña a tareas cerradas: el bot terminó preguntando. */
export type WaitReason = 'permission' | 'question' | 'fallback' | 'quota' | 'limit' | 'day' | 'retry';
export interface BotTask {
  id: string;
  botId: string;
  source?: string;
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

export type RoutineKind = 'daily' | 'weekdays' | 'interval' | 'watch';
export interface BotRoutineInput {
  name: string;
  prompt: string;
  kind: RoutineKind;
  scheduleTime?: string | null;
  intervalMinutes?: number | null;
  watchTarget?: string | null;
  enabled: boolean;
}
export interface BotRoutine {
  id: string;
  botId: string;
  name: string;
  prompt: string;
  kind: RoutineKind;
  scheduleTime: string | null;
  intervalMinutes: number | null;
  watchTarget: string | null;
  watchFingerprint: string | null;
  enabled: boolean;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}
export interface BotRoutineProposal {
  id: string;
  botId: string;
  messageId: string;
  name: string;
  prompt: string;
  kind: RoutineKind;
  scheduleTime: string | null;
  intervalMinutes: number | null;
  watchTarget: string | null;
  status: 'pending' | 'accepted' | 'dismissed';
  routineId: string | null;
  createdAt: number;
}
export interface BotTurnArtifact {
  id: string;
  botId: string;
  taskId: string;
  messageId: string | null;
  path: string;
  size: number;
  modifiedAt: number;
  createdAt: number;
}
export interface BotArtifactContent {
  path: string;
  name: string;
  ext: string;
  kind: 'markdown' | 'json' | 'csv' | 'html' | 'code' | 'text';
  size: number;
  modifiedAt: number;
  content: string;
  truncated: boolean;
}
export interface BotSoulUpdate {
  messageId: string;
  botId: string;
  prevRole: string;
  prevInstructions: string;
  nextRole: string;
  nextInstructions: string;
  createdAt: number;
}
export interface BotDelegationArtifact {
  path: string;
  size: number;
  modifiedAt: number;
}
export type DelegationStatus = 'pending_confirm' | 'running' | 'done' | 'failed' | 'cancelled' | 'rejected';
export interface BotDelegation {
  id: string;
  fromBotId: string;
  toBotId: string;
  parentTaskId: string;
  childTaskId: string | null;
  roomId: string | null;
  depth: number;
  brief: string;
  attachments: string[];
  copiedFiles: string[];
  returnToMe: boolean;
  sourceMessageId: string | null;
  originChain: string[];
  status: DelegationStatus;
  resultSummary: string | null;
  /** Respuesta completa, en las consultas dentro de una sala: no se publica como mensaje. */
  answer?: string | null;
  resultArtifacts: BotDelegationArtifact[];
  /** Terminó preguntando al usuario en la sala, no con el encargo hecho. */
  askedUser?: boolean;
  createdAt: number;
  finishedAt: number | null;
}
export interface BotRoomArtifact {
  botId: string;
  path: string;
  size: number;
  modifiedAt: number;
  /** Encargo en cuya carpeta compartida está, si no es la del bot. */
  runId?: string;
}
export interface BotRoomFile {
  key: string;
  path: string;
  size: number;
  modifiedAt: number;
  botId: string | null;
  botName: string | null;
  runId: string | null;
  runPrompt: string | null;
}
export interface BotRoomMessage {
  id: string;
  roomId: string;
  senderKind: 'user' | 'bot' | 'system';
  botId: string | null;
  taskId: string | null;
  content: string;
  mentions: string[];
  artifacts: BotRoomArtifact[];
  createdAt: number;
}
export interface BotRoomMessageSummary {
  senderKind: 'user' | 'bot' | 'system' | 'leader';
  botId: string | null;
  content: string;
  createdAt: number;
}
export type RoomMode = 'free' | 'team';
export const DEFAULT_MAX_HANDOFFS = 10;
export const MIN_MAX_HANDOFFS = 2;
export const MAX_MAX_HANDOFFS = 20;

export interface BotRoomTeamTurn {
  turnIndex: number;
  botId: string;
  botName: string;
  fromBotId?: string | null;
  instruction?: string | null;
  /**
   * Turno del Líder (`botId: 'leader'`): `reply`, `propose_team`, `dispatch`, `complete` o `paused` (llegó a un
   * límite). Turno de un miembro: `result`, que vuelve siempre al Líder. `handoff`: encargos de antes de 1.0.36.
   */
  action: 'reply' | 'propose_team' | 'dispatch' | 'complete' | 'paused' | 'result' | 'question' | 'user_answer';
  toBotId?: string | null;
  content: string;
  summary?: string | null;
  artifacts: BotRoomArtifact[];
  messageId?: string | null;
  completedAt: number;
}

export interface BotRoomTeamRun {
  id: string;
  roomId: string;
  prompt: string;
  attachments: string[];
  currentBotId: string;
  previousBotId: string | null;
  currentInstruction: string | null;
  handoffCount: number;
  maxHandoffs: number;
  botAttempts: Record<string, number>;
  turns: BotRoomTeamTurn[];
  state: 'running' | 'paused' | 'done' | 'stopped' | 'failed';
  pauseReason: string | null;
  pauseDetail?: string | null;
  /** Por qué falló, si `state` es `failed`. */
  error?: string | null;
  activeTaskId: string | null;
  runDir?: string | null;
  createdAt: number;
  finishedAt: number | null;
}

export interface BotRoomConfigInput {
  name: string;
  memberIds: string[];
  /** Miembros de apoyo: ayudan cuando un compañero los consulta. */
  supportIds: string[];
  /** Miembros sin sesgo: trabajan aislados solo con el encargo original y su instrucción concreta. */
  blindIds: string[];
  description: string;
  folders: BotFolder[];
  mode: RoomMode;
  /** Modelo del Líder de la sala. `null`: hereda el predeterminado de Ajustes → Bots. */
  leader: BotModel | null;
  /** Apariencia `<Buddy>` persistida en `leader_json.appearance`. `null`: aspecto determinista. */
  leaderAppearance?: Avatar | null;
  /** Nombre visible opcional del Líder en `leader_json.name` (por defecto `Líder`). */
  leaderName?: string | null;
  dynamics: string;
  maxHandoffs: number;
}

export interface BotGlobalSettings {
  defaultAgent: BotAgent;
  defaultModel: string;
  defaultEffort: string | null;
  defaultPermission: PermissionLevel;
  quotaStopEnabled: boolean;
  quotaStopPercent: number;
  routinesPaused: boolean;
  maxDelegationDepth: number;
  notificationsEnabled: boolean;
  notifyCompleted: boolean;
  notifyPending: boolean;
  notifyErrors: boolean;
}

export const DEFAULT_BOT_GLOBAL_SETTINGS: BotGlobalSettings = {
  defaultAgent: 'claude',
  defaultModel: '',
  defaultEffort: null,
  defaultPermission: 'workspace',
  quotaStopEnabled: true,
  quotaStopPercent: 85,
  routinesPaused: false,
  maxDelegationDepth: 4,
  notificationsEnabled: true,
  notifyCompleted: true,
  notifyPending: true,
  notifyErrors: true,
};

export interface BotsStorageInfo {
  path: string;
  bytes: number;
  fileCount: number;
  botCount: number;
}

export interface BotRoom {
  id: string;
  name: string;
  description?: string;
  mode?: RoomMode;
  leader?: BotModel | null;
  leaderAppearance?: Avatar | null;
  leaderName?: string | null;
  dynamics?: string;
  maxHandoffs?: number;
  folders?: BotFolder[];
  memberIds: string[];
  supportIds?: string[];
  blindIds?: string[];
  createdAt: number;
  updatedAt: number;
  lastMessage: BotRoomMessageSummary | null;
}

/** Bot de un equipo propuesto por el asistente. */
export interface TeamPlanBot {
  /** `null`: se crea al aplicar. */
  id: string | null;
  name: string;
  support: boolean;
  blind: boolean;
  specialty: string;
  soul: string;
  avatar: Avatar;
  action: 'create' | 'update' | 'keep';
}
export interface TeamPlan {
  name: string;
  context: string;
  mode: RoomMode;
  dynamics: string;
  maxHandoffs: number;
  bots: TeamPlanBot[];
  /** Miembros actuales que salen de la sala. */
  leaving: string[];
}
export interface TeamMessage {
  id: string;
  seq?: number;
  role: 'user' | 'assistant';
  action?: 'reply' | 'propose_team' | 'dispatch' | 'complete';
  content: string;
  status: string;
  error: string | null;
  createdAt: number;
  /** Solo el último mensaje con propuesta la trae. */
  plan: TeamPlan | null;
  planError: string | null;
  /** En entregas finales (`complete`), encargo y archivos entregados por el equipo. */
  runId?: string | null;
  artifacts?: BotRoomArtifact[];
}
export interface TeamLive { runId: string; messageId: string; items: TimelineItem[] }
export interface TeamAssistantState { messages: TeamMessage[]; live: TeamLive | null; appliedMessageId: string | null }
/** Lo que hizo un bot en un turno de la sala: operaciones y herramientas, sin el texto de la respuesta. */
export interface BotRoomTurn {
  taskId: string;
  botId: string;
  messageId: string;
  items: TimelineItem[];
}
export interface BotRoomThread {
  room: BotRoom;
  /** Lo que ha dicho el Líder de la sala, su turno en vivo y la última propuesta aplicada. */
  leader?: TeamAssistantState;
  messages: BotRoomMessage[];
  delegations: BotDelegation[];
  live: Record<string, BotLive>;
  teamRun?: BotRoomTeamRun | null;
  teamRuns?: BotRoomTeamRun[];
  turns?: BotRoomTurn[];
}
export interface BotNativeNotice {
  kind: 'finished' | 'scheduled_finished' | 'permission' | 'question' | 'attention' | 'delegation_confirm' | 'delegation_finished' | 'room_reply' | 'team_run_finished' | 'team_run_failed';
  key: string;
  botId: string;
  botName: string;
  roomId?: string;
  roomName?: string;
  locale?: 'es' | 'en';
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
export interface BotLive { runId: string; messageId: string; taskId?: string; roomId?: string | null; items: TimelineItem[]; approvals: Record<string, ApprovalInfo> }
export interface BotThread {
  summary: BotSummary;
  hasMore: boolean;
  messages: Message[];
  runs: BotRun[];
  tasks: BotTask[];
  live: BotLive | null;
  interactions: Interaction[];
  memories: Memory[];
  routines?: BotRoutine[];
  proposals?: BotRoutineProposal[];
  artifacts?: BotTurnArtifact[];
  soulUpdates?: BotSoulUpdate[];
  delegations?: BotDelegation[];
}
export interface BotFile { path: string; size: number; modifiedAt: number }
export interface BotQuota { agent: BotAgent; model: string; usedPercent: number | null; resetsAt: number | null }

export const botsApi = {
  list: () => invoke<{ bots: BotSummary[]; rooms?: BotRoom[]; maxConcurrent: number; globalPaused?: boolean; notificationsEnabled?: boolean; globalSettings?: BotGlobalSettings }>('bots_list'),
  getSettings: () => invoke<BotGlobalSettings>('bots_settings_get'),
  setSettings: (input: BotGlobalSettings) => invoke<BotGlobalSettings>('bots_settings_set', { input }),
  storageInfo: () => invoke<BotsStorageInfo>('bots_storage_info'),
  openStorageFolder: () => invoke<void>('bots_open_storage_folder'),
  create: (input: BotInput) => invoke<string>('bot_create', { input }),
  /** Solo los campos que cambian: el resto se queda como esté en el bot al guardar. */
  update: (botId: string, changes: Partial<BotInput>) => invoke<void>('bot_update', { botId, changes }),
  /** `false`: el bot ya no existe, pero su carpeta no se pudo borrar. */
  remove: (botId: string, removeFiles: boolean) => invoke<boolean>('bot_delete', { botId, removeFiles }),
  pickFolder: (title: string) => invoke<string | null>('bot_pick_folder', { title }),
  thread: (botId: string, before?: number) => invoke<BotThread>('bot_thread', { botId, before: before ?? null }),
  send: (botId: string, text: string, attachments: string[]) => invoke<void>('bot_send', { botId, text, attachments }),
  stop: (botId: string) => invoke<void>('bot_stop', { botId }),
  stopAll: () => invoke<void>('bots_stop_all'),
  setGlobalPause: (paused: boolean) => invoke<void>('bots_set_global_pause', { paused }),
  setNotifications: (enabled: boolean) => invoke<void>('bots_set_notifications', { enabled }),
  /** «Reintentar» o «Continuar» la tarea parada. */
  proceed: (botId: string) => invoke<void>('bot_task_continue', { botId }),
  switchModel: (botId: string) => invoke<void>('bot_task_switch', { botId }),
  closeTask: (taskId: string) => invoke<void>('bot_task_close', { taskId }),
  resetContext: (botId: string) => invoke<void>('bot_reset_context', { botId }),
  addMemory: (botId: string, content: string) => invoke<Memory>('bot_memory_add', { botId, content }),
  updateMemory: (botId: string, memoryId: string, content: string) => invoke<Memory>('bot_memory_update', { botId, memoryId, content }),
  deleteMemory: (botId: string, memoryId: string) => invoke<void>('bot_memory_delete', { botId, memoryId }),
  files: (botId: string) => invoke<BotFile[]>('bot_files', { botId }),
  reveal: (botId: string, path?: string, ref?: { roomId: string; runId: string }) =>
    invoke<void>('bot_reveal', { botId, path: path ?? null, roomId: ref?.roomId ?? null, runId: ref?.runId ?? null }),
  readArtifact: (botId: string, path: string, ref?: { roomId: string; runId: string }) =>
    invoke<BotArtifactContent>('bot_artifact_read', { botId, path, roomId: ref?.roomId ?? null, runId: ref?.runId ?? null }),
  quota: (botId: string) => invoke<BotQuota[]>('bot_quota', { botId }),
  createRoutine: (botId: string, input: BotRoutineInput) => invoke<BotRoutine>('bot_routine_create', { botId, input }),
  updateRoutine: (routineId: string, input: BotRoutineInput) => invoke<BotRoutine>('bot_routine_update', { routineId, input }),
  toggleRoutine: (routineId: string, enabled: boolean) => invoke<BotRoutine>('bot_routine_toggle', { routineId, enabled }),
  deleteRoutine: (routineId: string) => invoke<void>('bot_routine_delete', { routineId }),
  runRoutineNow: (routineId: string) => invoke<void>('bot_routine_run_now', { routineId }),
  acceptProposal: (proposalId: string, overrides?: BotRoutineInput | null) => invoke<BotRoutine>('bot_routine_proposal_accept', { proposalId, overrides: overrides ?? null }),
  dismissProposal: (proposalId: string) => invoke<void>('bot_routine_proposal_dismiss', { proposalId }),
  notifyNative: (notice: BotNativeNotice) => invoke<boolean>('notify_bot_native', { notice }),
  confirmDelegation: (delegationId: string) => invoke<BotDelegation>('bot_delegation_confirm', { delegationId }),
  cancelDelegation: (delegationId: string) => invoke<BotDelegation>('bot_delegation_cancel', { delegationId }),
  sendMention: (fromBotId: string, toBotId: string, text: string, attachments: string[]) =>
    invoke<BotDelegation>('bot_send_mention', { fromBotId, toBotId, text, attachments }),
  roomsList: () => invoke<BotRoom[]>('bot_rooms_list'),
  createRoom: (name: string, memberIds: string[], supportIds: string[] = []) => invoke<BotRoom>('bot_room_create', { name, memberIds, supportIds }),
  updateRoomConfig: (roomId: string, input: BotRoomConfigInput) => invoke<BotRoom>('bot_room_update_config', { roomId, input }),
  deleteRoom: (roomId: string) => invoke<void>('bot_room_delete', { roomId }),
  roomThread: (roomId: string) => invoke<BotRoomThread>('bot_room_thread', { roomId }),
  roomFiles: (roomId: string) => invoke<BotRoomFile[]>('bot_room_files', { roomId }),
  /** Sin destinatario ni mención, en modo Equipo responde el Líder. */
  sendRoomMessage: (roomId: string, text: string, attachments: string[], recipientBotId?: string | null) =>
    invoke<BotRoomMessage>('bot_room_send', { roomId, text, attachments, recipientBotId: recipientBotId ?? null }),
  stopRoomTeamRun: (roomId: string) => invoke<void>('bot_room_team_stop', { roomId }),
  /** Asistente de equipos. `roomId: null` es el de una sala que aún no existe. */
  assistant: (roomId: string | null) => invoke<TeamAssistantState>('bot_team_assistant_get', { roomId }),
  askAssistant: (roomId: string | null, text: string, model: BotModel) => invoke<TeamAssistantState>('bot_team_assistant_send', { roomId, text, model }),
  stopAssistant: (roomId: string | null) => invoke<void>('bot_team_assistant_stop', { roomId }),
  resetAssistant: (roomId: string | null) => invoke<void>('bot_team_assistant_reset', { roomId }),
  /** Crea los bots que faltan, guarda las instrucciones y deja la sala lista. Devuelve la sala. */
  applyTeam: (roomId: string | null, messageId: string, model: BotModel) => invoke<string>('bot_team_assistant_apply', { roomId, messageId, model }),
};
