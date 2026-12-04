import { useState } from 'react';
import { X } from 'lucide-react';
import { useLivePreview } from '../../state/livePreview';
import { useStore } from '../../state/store';
import { lpApi, type Capture } from '../../lib/livePreview';
import type { Conversation } from '../../lib/types';
import { tr } from '../../i18n';

/** Solo prepara contexto. El envío pertenece siempre al compositor habitual. */
export function PreviewNote({ conv }: { conv: Conversation }) {
  const selection = useLivePreview((s) => s.selection);
  if (!selection || selection.conversationId !== conv.id) return null;
  return <Note key={`${conv.id}:${selection.instance}:${selection.document}:${selection.info.selector}`} selection={selection} />;
}

function Note({ selection }: { selection: NonNullable<ReturnType<typeof useLivePreview.getState>['selection']> }) {
  const [note, setNote] = useState('');
  const [include, setInclude] = useState(false);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [confirmed, setConfirmed] = useState(false);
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
      if (valid()) { setCapture(image); setConfirmed(false); }
    } catch { useStore.getState().toast(tr('No se pudo capturar el elemento.'), 'error'); }
    finally { setBusy(false); }
  };
  return <section className="lp-note" aria-label={tr('Nota para el agente')} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } }}>
    <header><span>{selection.info.text.slice(0, 60)} · <code>{selection.info.selector}</code></span>
      <button type="button" className="btn-icon" aria-label={tr('Cancelar selección')} onClick={cancel}><X size={13} aria-hidden /></button></header>
    <textarea className="selectable" rows={2} aria-label={tr('Nota para el agente')} value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} />
    <div className="lp-note-actions">
      <label><input type="checkbox" checked={include} onChange={(e) => { setInclude(e.target.checked); setConfirmed(false); }} />{tr('Incluir captura')}</label>
      {include && !capture && <button type="button" className="btn" disabled={busy} onClick={() => void shoot()}>{tr('Previsualizar captura')}</button>}
      <button type="button" className="btn approval-primary" disabled={busy || (include && (!capture || !confirmed))} onClick={() => {
        if (!valid()) return;
        const lp = useLivePreview.getState();
        if (lp.addRef({ kind: 'element', space: selection.space, info: selection.info, note: note.trim(), instance: selection.instance, document: selection.document, capture: include ? capture : null })) { lp.cancelNote(); requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer-input')?.focus({ preventScroll: true })); }
      }}>{tr('Añadir al chat')}</button>
    </div>
    {include && capture && <figure className="lp-note-capture"><img src={capture.dataUrl} alt={tr('Captura del elemento')} />
      <figcaption><label><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />{tr('Confirmar esta captura')}</label></figcaption></figure>}
  </section>;
}
