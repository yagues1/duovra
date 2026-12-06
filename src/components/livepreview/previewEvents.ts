// Suscripción única a los eventos nativos de Live Preview (sin sondeo: el backend los agrupa).
import { useLivePreview } from '../../state/livePreview';
import { useStore } from '../../state/store';
import type { ElementInfo, LpSummary } from '../../lib/livePreview';
import { errorText } from '../../lib/ipc';

export function applyPreviewSummary(summary: LpSummary) {
  if (useLivePreview.getState().setLive(summary) && summary.error) {
    useStore.getState().toast(errorText(summary.error), 'error');
  }
}

interface PreviewElementEvent { space: string; node?: number; info?: ElementInfo; instance?: string; document?: number; generation?: number; error?: string }

export function applyPreviewElement(payload: PreviewElementEvent) {
  const { space, node, info, error, instance, document: doc, generation } = payload;
  if (error) {
    const pointing = useLivePreview.getState().pointing;
    if (!pointing || pointing.space !== space || pointing.instance !== instance ||
        pointing.document !== doc || pointing.generation !== generation ||
        pointing.conversationId !== useStore.getState().activeConversationId) return;
    useStore.getState().toast(errorText(error), 'error');
    return;
  }
  if (node == null || !info || !instance || doc == null || generation == null) return;
  const lp = useLivePreview.getState();
  const current = lp.element[space];
  if (current?.node === node && current.instance === instance && current.document === doc && current.generation === generation) return;
  if (lp.setElement(space, { node, info, instance, document: doc, generation })) lp.prepareNote(space, instance, doc, info, generation);
}

let started = false;

export function ensurePreviewEvents() {
  if (started) return;
  started = true;
  void import('@tauri-apps/api/event').then(async ({ listen }) => {
    await listen<LpSummary>('live-preview://changed', (event) => {
      const summary = event.payload;
      applyPreviewSummary(summary);
    });
    await listen<PreviewElementEvent>('live-preview://element', (event) => applyPreviewElement(event.payload));
  }).catch(() => {
    started = false;
  });
}
