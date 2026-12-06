import { useState } from 'react';
import { X } from 'lucide-react';
import { useLivePreview } from '../../state/livePreview';
import { useStore } from '../../state/store';
import { lpApi } from '../../lib/livePreview';
import type { Conversation } from '../../lib/types';
import { tr } from '../../i18n';
import { CopyButton } from '../chat/Markdown';

/** Solo prepara contexto. El envío pertenece siempre al compositor habitual. */
export function PreviewNote({ conv }: { conv: Conversation }) {
  const selection = useLivePreview((s) => s.selection);
  const draft = useLivePreview((s) => s.notes[conv.id]);
  const recovered = useLivePreview((s) => s.recoveredNotes[conv.id]);
  const selected = selection?.conversationId === conv.id ? selection : null;
  return <>{!selected && draft?.text && <section className="lp-note" aria-label={tr('Nota recuperada')}><p role="status">{tr('La selección se invalidó. El texto de la nota sigue disponible.')}</p><pre className="selectable">{draft.text}</pre><CopyButton text={draft.text} /></section>}
    {recovered?.map((text, i) => <details className="lp-note" key={i}><summary>{tr('Nota recuperada')}</summary><pre className="selectable">{text}</pre><CopyButton text={text} /></details>)}
    {selected && <Note key={selected.id} selection={selected} />}</>;
}

function Note({ selection }: { selection: NonNullable<ReturnType<typeof useLivePreview.getState>['selection']> }) {
  const draft = useLivePreview((s) => s.notes[selection.conversationId]);
  const { text: note = '', include = false, capture = null, confirmed = false } = draft ?? {};
  const update = (patch: Partial<NonNullable<typeof draft>>) => useLivePreview.getState().updateNote(selection.conversationId, selection.id, patch);
  const [busy, setBusy] = useState(false);
  const valid = () => {
    const lp = useLivePreview.getState();
    return lp.selection === selection && useStore.getState().activeConversationId === selection.conversationId
      && lp.live[selection.space]?.instance === selection.instance && lp.live[selection.space]?.document === selection.document;
  };
  const cancel = () => {
    useLivePreview.getState().cancelNote();
    useLivePreview.getState().setElement(selection.space, null);
    void lpApi.inspect(selection.space, false).catch(() => undefined);
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer-input')?.focus({ preventScroll: true }));
  };
  const shoot = async () => {
    setBusy(true);
    try {
      const image = await lpApi.capture(selection.space, 'element');
      if (valid()) update({ capture: image, confirmed: false });
    } catch { useStore.getState().toast(tr('No se pudo capturar el elemento.'), 'error'); }
    finally { setBusy(false); }
  };
  return <section className="lp-note" aria-label={tr('Nota para el agente')} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } }}>
    <header>
      <span className="lp-note-target">
        {selection.info.text.trim() && <span className="lp-note-text">{selection.info.text.slice(0, 60)}</span>}
        <code className="lp-note-selector">{selection.info.selector}</code>
      </span>
      <button type="button" className="btn-icon" aria-label={tr('Cancelar selección')} onClick={cancel}><X size={13} aria-hidden /></button>
    </header>
    <textarea className="selectable" rows={2} aria-label={tr('Nota para el agente')} value={note} maxLength={4000} onChange={(e) => update({ text: e.target.value })} />
    <div className="lp-note-actions">
      <label><input type="checkbox" checked={include} onChange={(e) => update({ include: e.target.checked, confirmed: false })} />{tr('Incluir captura')}</label>
      {include && !capture && <button type="button" className="btn" disabled={busy} onClick={() => void shoot()}>{tr('Previsualizar captura')}</button>}
      <button type="button" className="btn approval-primary" disabled={busy || (include && (!capture || !confirmed))} onClick={() => {
        if (!valid()) return;
        const lp = useLivePreview.getState();
        if (lp.addRef({ kind: 'element', space: selection.space, info: selection.info, note: note.trim(), instance: selection.instance, document: selection.document, generation: selection.generation, selectionId: selection.id, capture: include ? capture : null })) { update({ text: '', capture: null, confirmed: false }); lp.cancelNote(); requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer-input')?.focus({ preventScroll: true })); }
      }}>{tr('Añadir al chat')}</button>
    </div>
    {include && capture && <figure className="lp-note-capture"><img src={capture.dataUrl} alt={tr('Captura del elemento')} />
      <figcaption><label><input type="checkbox" checked={confirmed} onChange={(e) => update({ confirmed: e.target.checked })} />{tr('Confirmar esta captura')}</label></figcaption></figure>}
  </section>;
}
