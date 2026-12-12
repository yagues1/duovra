import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { api, errorText, type BranchReview } from '../../lib/ipc';
import { PROVIDERS } from '../../lib/providers';
import type { AgentId } from '../../lib/types';
import type { Integration, Worktree } from '../../lib/worktrees';
import { resolvePrefs, useStore } from '../../state/store';
import { promptDialog } from '../ui/Dialog';
import { tr } from '../../i18n';

export async function renameWorktreeFlow(worktree: Worktree) {
  const label = await promptDialog({ title: tr('Renombrar worktree'), body: tr('Solo cambia el nombre que ves en Duovra; la carpeta y la rama no cambian.'), confirmLabel: tr('Renombrar'), initial: worktree.label });
  if (!label) return;
  const state = useStore.getState();
  try {
    await api.worktreeRename(worktree.id, label);
    state.upsertWorktree({ ...worktree, label });
  } catch (err) {
    state.toast(errorText(err), 'error');
  }
}

export async function copyWorktreePath(worktree: Worktree) {
  await navigator.clipboard.writeText(worktree.path);
  useStore.getState().toast(tr('Ruta copiada'));
}

/** Vuelve a enlazar un worktree movido fuera de Duovra (`git worktree repair`). */
export async function repairWorktreeFlow(worktree: Worktree) {
  const picked = await openDialog({ directory: true, multiple: false, title: tr('Nueva ubicación de «{name}»', { name: worktree.label }) });
  if (!picked || Array.isArray(picked)) return;
  const state = useStore.getState();
  try {
    state.upsertWorktree(await api.worktreeRepair(worktree.id, picked));
    state.toast(tr('Worktree reparado'));
  } catch (err) {
    state.toast(errorText(err), 'error');
  }
}

export function integrationPrompt(worktree: Worktree, info: Integration): string {
  const source = info.source ?? worktree.branch ?? tr('(sin rama)');
  const target = info.target ?? tr('(la rama del directorio principal)');
  const files = info.files.length ? `\n  ${info.files.slice(0, 15).map((f) => `- ${f}`).join('\n  ')}` : '';
  const conflicts = !info.conflictsChecked ? tr('no se pudieron comprobar')
    : info.conflicts.length ? info.conflicts.slice(0, 15).join(', ') : tr('ninguno previsto');
  return [
    tr('Prepara la integración de los cambios del worktree «{label}» ({path}).', { label: worktree.label, path: worktree.path }),
    '',
    `- ${tr('Rama de origen')}: ${source}`,
    `- ${tr('Rama de destino')}: ${target}`,
    `- ${tr('Estado')}: ${tr('{ahead} commit(s) por delante y {behind} por detrás de la rama de destino.', { ahead: info.ahead, behind: info.behind })}`,
    `- ${tr('Cambios sin commit')}: ${tr('{changed} archivo(s) modificados y {untracked} sin seguimiento.', { changed: info.changed, untracked: info.untracked })}${files}`,
    `- ${tr('Conflictos conocidos')}: ${conflicts}`,
    '',
    tr('Revisa el estado y propón los pasos (commits pendientes, rebase o merge). Espera mi confirmación antes de ejecutar cualquier comando que cambie ramas o el historial, y no hagas push.'),
  ].join('\n');
}

/**
 * Conversación del worktree donde dejar un borrador (DUO-AUD-0036): la activa si pertenece al
 * worktree y está libre; si no, una nueva. `null` (con aviso) si el usuario cambió de conversación
 * durante la espera o la nueva no quedó activa: nunca se escribe en una conversación ajena.
 */
async function worktreeDraftTarget(worktree: Worktree, startedIn: string | null, cancelled: string, failed: string): Promise<string | null> {
  const state = useStore.getState();
  if (state.activeConversationId !== startedIn) {
    state.toast(cancelled, 'error');
    return null;
  }
  const belongs = (id: string | null) => {
    const s = useStore.getState();
    const conv = s.conversations.find((c) => c.id === id);
    return !!conv && conv.projectId === worktree.projectId && conv.worktreeId === worktree.id ? conv : null;
  };
  const active = belongs(state.activeConversationId);
  let target = active && !state.runs[active.id] ? active.id : null;
  if (!target) {
    await state.newConversation(worktree.projectId, worktree.id);
    const created = useStore.getState().activeConversationId;
    target = created && created !== startedIn && belongs(created) && !useStore.getState().runs[created] ? created : null;
  }
  if (!target) useStore.getState().toast(failed, 'error');
  return target;
}

/**
 * Prepara la instrucción de integración en una conversación del worktree. No ejecuta nada: el
 * usuario la revisa, elige el agente y la envía.
 */
export async function prepareIntegrationFlow(worktree: Worktree) {
  const startedIn = useStore.getState().activeConversationId;
  let info: Integration;
  try {
    info = await api.worktreeIntegration(worktree.id);
  } catch (err) {
    useStore.getState().toast(errorText(err), 'error');
    return;
  }
  const target = await worktreeDraftTarget(worktree, startedIn,
    tr('Se canceló la preparación de la integración porque cambiaste de conversación.'),
    tr('No se pudo preparar la integración en una conversación de este worktree.'));
  if (target) useStore.getState().injectDraft(target, integrationPrompt(worktree, info));
}

/** Revisor cruzado (1.0.28): Codex revisa lo de Claude y Claude lo de Codex (o lo de cualquier otro). */
export function reviewerFor(author: AgentId | null | undefined): AgentId {
  return author === 'codex' ? 'claude' : 'codex';
}

export interface BranchReviewRef {
  branch: string | null;
  base: string | null;
  path: string;
  files: readonly string[];
  commits?: number;
}

/** Instrucción de revisión de código de una rama frente a su base, con la referencia exacta al diff. */
export function reviewPrompt(ref: BranchReviewRef): string {
  const branch = ref.branch ?? tr('(sin rama)');
  const base = ref.base ?? tr('(la rama del directorio principal)');
  const diff = ref.base && ref.branch ? `git diff ${ref.base}...${ref.branch}` : 'git diff';
  const files = ref.files.length ? `\n  ${ref.files.slice(0, 20).map((f) => `- ${f}`).join('\n  ')}${ref.files.length > 20 ? `\n  - … (+${ref.files.length - 20})` : ''}` : ` ${tr('ninguno')}`;
  return [
    tr('Revisa el código de la rama «{branch}» frente a «{base}» en {path}.', { branch, base, path: ref.path }),
    '',
    `- ${tr('Diff de la rama')}: \`${diff}\``,
    ...(ref.commits != null ? [`- ${tr('Commits de la rama')}: ${ref.commits}`] : []),
    `- ${tr('Archivos cambiados')}:${files}`,
    '',
    tr('Haz una revisión de código: busca errores, regresiones, problemas de seguridad, casos límite y pruebas que falten. Indica cada hallazgo con ruta:línea, su gravedad y una corrección propuesta. No modifiques archivos, no hagas commit ni push: solo revisa e informa.'),
  ].join('\n');
}

/** Cambia el compositor de `conversationId` al revisor, con su última combinación de modelo. */
function selectReviewer(conversationId: string, reviewer: AgentId) {
  const state = useStore.getState();
  const conv = state.conversations.find((c) => c.id === conversationId);
  if (!conv || (state.prefs[conversationId]?.agent ?? conv.lastAgent) === reviewer) return;
  state.setPrefs(conversationId, resolvePrefs(conv, state, reviewer));
}

/** Agente que escribió los cambios: el seleccionado en la conversación o el último usado. */
function authorOf(conversationId: string): AgentId | null {
  const state = useStore.getState();
  return state.prefs[conversationId]?.agent ?? state.conversations.find((c) => c.id === conversationId)?.lastAgent ?? null;
}

/**
 * «Revisar con el otro agente» (1.0.28): deja en el borrador de una conversación del worktree la
 * petición de revisión del diff de su rama, con el otro proveedor seleccionado. No envía nada ni
 * encadena turnos entre agentes: el usuario revisa el borrador y decide.
 */
export async function reviewWithOtherAgentFlow(worktree: Worktree) {
  const startedIn = useStore.getState().activeConversationId;
  const author = startedIn ? authorOf(startedIn) : null;
  let info: Integration;
  try {
    info = await api.worktreeIntegration(worktree.id);
  } catch (err) {
    useStore.getState().toast(errorText(err), 'error');
    return;
  }
  const target = await worktreeDraftTarget(worktree, startedIn,
    tr('Se canceló la preparación de la revisión porque cambiaste de conversación.'),
    tr('No se pudo preparar la revisión en una conversación de este worktree.'));
  if (!target) return;
  const reviewer = reviewerFor(author ?? authorOf(target));
  selectReviewer(target, reviewer);
  useStore.getState().injectDraft(target, reviewPrompt({
    branch: info.source ?? worktree.branch, base: info.target, path: worktree.path, files: info.files, commits: info.ahead,
  }));
  useStore.getState().toast(tr('Revisión preparada para {agent}: revisa el borrador y envíalo.', { agent: PROVIDERS[reviewer].short }));
}

/** Misma acción desde Cambios › Rama, sobre la conversación abierta (si está libre). */
export function reviewBranchWithOtherAgent(review: BranchReview, path: string) {
  const state = useStore.getState();
  const id = state.activeConversationId;
  if (!id || state.runs[id]) {
    state.toast(tr('Abre una conversación libre de este espacio para preparar la revisión.'), 'error');
    return;
  }
  const reviewer = reviewerFor(authorOf(id));
  selectReviewer(id, reviewer);
  state.injectDraft(id, reviewPrompt({ branch: review.branch, base: review.base, path, files: review.files.map((f) => f.path), commits: review.commits.length }));
  state.toast(tr('Revisión preparada para {agent}: revisa el borrador y envíalo.', { agent: PROVIDERS[reviewer].short }));
}
