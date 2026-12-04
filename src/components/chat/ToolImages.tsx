import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Expand, X } from 'lucide-react';
import { invoke } from '../../lib/tauriTransport';
import type { ArtifactRef, Message, TimelineItem } from '../../lib/types';
import { useStore } from '../../state/store';
import { spaceOf } from '../../lib/worktrees';
import { tr } from '../../i18n';

export function ToolImages({ items, message }: { items: TimelineItem[]; message: Message }) {
  const conv = useStore((s) => s.conversations.find((c) => c.id === message.conversationId));
  if (!conv) return null;
  return <>{items.some((item) => item.artifactError) && <p className="turn-error" role="status">{tr('No se pudo guardar la imagen de la herramienta.')}</p>}{items.flatMap((item) => (item.artifacts ?? []).map((ref) => <ToolImage key={ref.id} artifact={ref} message={message} space={spaceOf(conv)} />))}</>;
}

function ToolImage({ artifact, message, space }: { artifact: ArtifactRef; message: Message; space: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    setUrl(null);
    void invoke<{ dataUrl: string }>('tool_artifact_read', { id: artifact.id, conversationId: message.conversationId, messageId: message.id, space }).then(
      (data) => { if (active) setUrl(data.dataUrl); }, () => undefined,
    );
    return () => { active = false; };
  }, [artifact.id, message.id, message.conversationId, space]);
  const title = artifact.provenance === 'capture' ? tr('Captura tomada') : artifact.provenance === 'opened' ? tr('Imagen abierta') : tr('Imagen de herramienta');
  if (!url) return null;
  return <figure className="tool-image">
    <figcaption>{title}</figcaption>
    <button ref={button} type="button" className="tool-image-open" aria-label={tr('Ampliar imagen')} onClick={() => setExpanded(true)}>
      <img src={url} alt={title} width={artifact.width} height={artifact.height} loading="lazy" />
      <span>{artifact.mime === 'image/png' ? 'PNG' : 'JPEG'} · {artifact.width} × {artifact.height}<Expand size={14} aria-hidden /></span>
    </button>
    {expanded && <ImageDialog url={url} title={title} close={() => { setExpanded(false); requestAnimationFrame(() => button.current?.focus({ preventScroll: true })); }} />}
  </figure>;
}

function ImageDialog({ url, title, close }: { url: string; title: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!; el.showModal();
    return () => el.close();
  }, []);
  return createPortal(<dialog ref={dialog} className="tool-image-dialog surface-popup" aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
    <header><span>{title}</span><button type="button" className="btn-icon" aria-label={tr('Cerrar')} onClick={close}><X size={17} aria-hidden /></button></header>
    <img src={url} alt={title} />
  </dialog>, document.body);
}
