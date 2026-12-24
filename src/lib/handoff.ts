import { api, errorText, type GitEntry } from './ipc';
import { recordTelemetryFeature } from './telemetry';
import { collectChanges } from './changes';
import { TURN_DIFF_PATH } from './diff';
import { displayTitle, relativeTo } from './format';
import { PROVIDERS, RUNNABLE_IDS } from './providers';
import type { AgentId, Message, TimelineItem } from './types';
import { ensureCatalog, resolvePrefs, useStore } from '../state/store';
import { rootOf, spaceOf } from './worktrees';
import { tr } from '../i18n';

export interface HandoffContextInput {
  fromAgent: AgentId;
  toAgent: AgentId;
  title: string;
  messages: readonly Message[];
  gitEntries?: readonly GitEntry[];
  worktreeLabel?: string | null;
  branch?: string | null;
  root?: string | null;
}

export interface HandoffSummary {
  objective: string;
  modifiedFiles: string[];
  pendingItems: string[];
  recentSummary: string | null;
  prompt: string;
}

const MAX_OBJECTIVE_CHARS = 360;
const MAX_SUMMARY_CHARS = 420;
const MAX_FILES = 25;
const MAX_PENDING = 10;

function clipText(raw: string, max: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).trimEnd() + '…';
}

function extractPlanTasks(items: readonly TimelineItem[]): string[] {
  const lastPlan = [...items].reverse().find((it) => it.kind === 'plan');
  if (!lastPlan) return [];
  const rawTasks = (lastPlan as { tasks?: unknown }).tasks;
  if (!Array.isArray(rawTasks)) return [];
  const pending: string[] = [];
  for (const task of rawTasks) {
    if (!task || typeof task !== 'object') continue;
    const rec = task as Record<string, unknown>;
    const status = typeof rec.status === 'string' ? rec.status.toLowerCase() : '';
    if (status === 'completed' || status === 'done') continue;
    const label = typeof rec.content === 'string' ? rec.content : typeof rec.step === 'string' ? rec.step : typeof rec.title === 'string' ? rec.title : '';
    if (label.trim()) pending.push(clipText(label, 140));
  }
  return pending;
}

/** Agentes destino disponibles para un relevo desde `current`. */
export function handoffTargets(current: AgentId): AgentId[] {
  return RUNNABLE_IDS.filter((agent) => agent !== current);
}

/**
 * Construye el resumen estructurado de relevo (objetivo, archivos modificados y pendientes) que
 * sirve como contexto inicial de la nueva sesión en el mismo worktree.
 */
export function buildHandoffSummary(input: HandoffContextInput): HandoffSummary {
  const userMessages = input.messages.filter((m) => m.role === 'user' && m.content.trim().length > 0);
  const assistantMessages = input.messages.filter((m) => m.role === 'assistant');

  const firstUser = userMessages[0]?.content.trim();
  const lastUser = userMessages.at(-1)?.content.trim();
  let objective = firstUser ? clipText(firstUser, MAX_OBJECTIVE_CHARS) : displayTitle(input.title);
  if (lastUser && firstUser && lastUser !== firstUser) {
    objective = `${clipText(firstUser, 200)} · ${tr('Última indicación')}: ${clipText(lastUser, 180)}`;
  }

  const fileSet = new Set<string>();
  const addFile = (rawPath: string) => {
    const rel = relativeTo(rawPath, input.root ?? undefined).replaceAll('\\', '/').trim();
    if (!rel || rel === TURN_DIFF_PATH) return;
    fileSet.add(rel);
  };

  for (const msg of assistantMessages) {
    if (!msg.items?.length) continue;
    for (const ch of collectChanges(msg.items, input.root ?? undefined)) {
      if (ch.path && ch.path !== TURN_DIFF_PATH) addFile(ch.path);
    }
  }
  for (const entry of input.gitEntries ?? []) {
    if (entry.path) addFile(entry.path);
  }
  const modifiedFiles = [...fileSet].slice(0, MAX_FILES);

  const pendingSet = new Set<string>();
  const allAssistantItems = assistantMessages.flatMap((m) => m.items ?? []);
  for (const task of extractPlanTasks(allAssistantItems)) {
    pendingSet.add(task);
  }
  const lastAssistant = assistantMessages.at(-1);
  if (lastAssistant) {
    if (lastAssistant.status === 'interrupted' || lastAssistant.status === 'cancelled') {
      pendingSet.add(tr('El turno anterior se interrumpió antes de terminar: verifica el estado parcial y completa lo pendiente.'));
    } else if (lastAssistant.status === 'failed') {
      pendingSet.add(
        lastAssistant.error
          ? tr('Resolver el fallo del turno anterior: {error}', { error: clipText(lastAssistant.error, 140) })
          : tr('Resolver el fallo del turno anterior y completar la tarea.'),
      );
    }
    for (const item of lastAssistant.items ?? []) {
      if (item.status === 'failed' || item.status === 'declined' || item.status === 'interrupted') {
        const label = item.command || item.description || item.tool || item.kind;
        pendingSet.add(tr('Revisar operación no completada ({label}).', { label: clipText(String(label), 80) }));
      }
    }
  }
  if (pendingSet.size === 0) {
    pendingSet.add(tr('Revisar los cambios actuales del worktree y continuar con el siguiente paso del objetivo.'));
  }
  const pendingItems = [...pendingSet].slice(0, MAX_PENDING);

  const recentContent = [...assistantMessages]
    .reverse()
    .find((m) => m.content.trim().length > 0)?.content;
  const recentSummary = recentContent ? clipText(recentContent, MAX_SUMMARY_CHARS) : null;

  const fromName = PROVIDERS[input.fromAgent]?.name ?? input.fromAgent;
  const toName = PROVIDERS[input.toAgent]?.name ?? input.toAgent;
  const locationParts = [
    input.worktreeLabel ? `${tr('Worktree')}: ${input.worktreeLabel}` : null,
    input.branch ? `${tr('Rama')}: ${input.branch}` : null,
    input.root ? `${tr('Carpeta')}: ${input.root}` : null,
  ].filter(Boolean);

  const lines: string[] = [
    tr('Relevo de tarea desde {from} hacia {to}.', { from: fromName, to: toName }),
    ...(locationParts.length ? [locationParts.join(' · ')] : []),
    '',
    `## ${tr('Objetivo')}`,
    objective || tr('Continuar la tarea de la sesión anterior.'),
    '',
    `## ${tr('Archivos modificados')}`,
    ...(modifiedFiles.length
      ? modifiedFiles.map((file) => `- \`${file}\``)
      : [`- ${tr('Sin archivos modificados detectados todavía.')}`]),
  ];

  if (recentSummary) {
    lines.push('', `## ${tr('Estado reciente')}`, recentSummary);
  }

  lines.push(
    '',
    `## ${tr('Pendientes')}`,
    ...pendingItems.map((item) => `- ${item}`),
    '',
    tr('Continúa la tarea en este mismo worktree partiendo de este contexto.'),
  );

  return {
    objective,
    modifiedFiles,
    pendingItems,
    recentSummary,
    prompt: lines.join('\n'),
  };
}

let handoffInFlight = false;

/**
 * Relevo en 1 clic (1.0.31): crea una nueva sesión en el mismo proyecto y worktree con el agente
 * destino seleccionado y precarga el resumen estructurado como contexto inicial en el compositor.
 */
export async function executeHandoff(conversationId: string, toAgent: AgentId): Promise<boolean> {
  if (handoffInFlight) return false;
  const state = useStore.getState();
  const conv = state.conversations.find((c) => c.id === conversationId);
  if (!conv) return false;
  handoffInFlight = true;
  const fromAgent: AgentId = state.prefs[conversationId]?.agent ?? conv.lastAgent ?? 'codex';
  const space = spaceOf(conv);
  const root = rootOf(space, state.projects, state.worktrees);
  const worktree = conv.worktreeId ? state.worktrees.find((w) => w.id === conv.worktreeId) : undefined;

  try {
    let messages = state.messages[conversationId];
    if (!messages) {
      try {
        const loaded = await api.listMessages(conversationId);
        messages = loaded.messages;
      } catch {
        messages = [];
      }
    }

    const git = await api.gitStatus(space, true).catch(() => null);
    const summary = buildHandoffSummary({
      fromAgent,
      toAgent,
      title: conv.title,
      messages,
      gitEntries: git?.repository ? git.entries : undefined,
      worktreeLabel: worktree?.label ?? null,
      branch: git?.repository && git.branch ? git.branch : worktree?.branch ?? null,
      root: root ?? null,
    });

    const cleanTitle = displayTitle(conv.title);
    const handoffTitle = tr('Relevo · {title}', { title: cleanTitle }).slice(0, 80);

    const created = await api.createConversation(conv.projectId, handoffTitle, conv.worktreeId ?? null);
    const createdWithStart = { ...created, started: false };
    useStore.setState((s) => ({
      conversations: [createdWithStart, ...s.conversations.filter((c) => c.id !== created.id)],
    }));
    // Guardamos el borrador antes de montar el Composer de la sesión nueva para que useState(() => draftOf(conv))
    // lo cargue una sola vez sin llamar a injectDraft (que concatenaría el mismo texto una segunda vez).
    useStore.getState().saveDraft(created.id, summary.prompt);
    await useStore.getState().selectConversation(created.id);
    ensureCatalog(toAgent);
    const currentState = useStore.getState();
    const targetConv = currentState.conversations.find((c) => c.id === created.id) ?? createdWithStart;
    currentState.setPrefs(created.id, resolvePrefs(targetConv, currentState, toAgent));
    recordTelemetryFeature('handoff');
    currentState.toast(tr('Relevo preparado para {agent} en este worktree.', { agent: PROVIDERS[toAgent].name }));
    return true;
  } catch (err) {
    useStore.getState().toast(errorText(err), 'error');
    return false;
  } finally {
    handoffInFlight = false;
  }
}
