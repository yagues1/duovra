import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Expand, X } from 'lucide-react';
import { readToolImage } from '../../lib/toolImageReads';
import type { ArtifactRef, Message, TimelineItem } from '../../lib/types';
import { useStore } from '../../state/store';
import { spaceOf } from '../../lib/worktrees';
import { tr } from '../../i18n';

export function ToolImages({ items, message }: { items: TimelineItem[]; message: Message }) {
  const conv = useStore((s) => s.conversations.find((c) => c.id === message.conversationId));
  const active = useStore((s) => s.activeConversationId === message.conversationId && s.activeProjectId === conv?.projectId);
  if (!conv || !active) return null;
  const space = spaceOf(conv);
  const artifacts = items.flatMap((item) => (item.artifacts ?? []).map((ref) => ({ itemId: item.id, ref })));
  const hasError = items.some((item) => item.artifactError);
  if (!artifacts.length && !hasError) return null;
  return (
    <>
      {hasError && <p className="turn-error" role="status">{tr('No se pudo guardar la imagen de la herramienta.')}</p>}
      {artifacts.length > 0 && (
        <div className="tool-images-grid">
          {artifacts.map(({ itemId, ref }) => (
            <ToolImage key={`${space}:${message.conversationId}:${message.id}:${ref.id}`} artifact={ref} itemId={itemId} message={message} space={space} />
          ))}
        </div>
      )}
    </>
  );
}

function isCurrentOwner(message: Message, space: string) {
  const state = useStore.getState();
  const conversation = state.conversations.find((candidate) => candidate.id === message.conversationId);
  return !!conversation && state.activeConversationId === conversation.id && state.activeProjectId === conversation.projectId && spaceOf(conversation) === space;
}

function ToolImage({ artifact, itemId, message, space }: { artifact: ArtifactRef; itemId: string; message: Message; space: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [near, setNear] = useState(false), [retry, setRetry] = useState(0);
  const [original, setOriginal] = useState<string | null>(null), [error, setError] = useState(false);
  const card = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: '240px' });
    observer.observe(card.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let active = true;
    const current = () => active && isCurrentOwner(message, space);
    setUrl(null);
    setError(false);
    if (near) void readToolImage({ id: artifact.id, itemId, conversationId: message.conversationId, messageId: message.id, space }, true, current).then(
      (data) => { if (current()) setUrl(data); }, () => { if (current()) setError(true); },
    );
    return () => { active = false; };
  }, [near, artifact.id, itemId, message.id, message.conversationId, space, retry]);
  useEffect(() => {
    let active = true;
    const current = () => active && isCurrentOwner(message, space);
    if (expanded) void readToolImage({ id: artifact.id, itemId, conversationId: message.conversationId, messageId: message.id, space }, false, current).then(
      (data) => { if (current()) setOriginal(data); }, () => { if (current()) setError(true); },
    );
    else setOriginal(null);
    return () => { active = false; };
  }, [expanded, artifact.id, itemId, message.id, message.conversationId, space, retry]);
  const title = artifact.provenance === 'capture' ? tr('Captura tomada') : artifact.provenance === 'opened' ? tr('Imagen abierta') : tr('Imagen de herramienta');
  return <figure ref={card} className="tool-image">
    <figcaption>{title}</figcaption>
    {error && <p role="status">{tr('Imagen no disponible')} <button type="button" onClick={() => setRetry((n) => n + 1)}>{tr('Reintentar')}</button></p>}
    <button ref={button} type="button" className="tool-image-open" disabled={!url} aria-label={tr('Ampliar imagen')} onClick={() => setExpanded(true)}>
      {url ? <img src={url} alt={title} width={artifact.width} height={artifact.height} /> : <span className="tool-image-placeholder" aria-hidden />}
      <span>{artifact.mime === 'image/png' ? 'PNG' : 'JPEG'} · {artifact.width} × {artifact.height}<Expand size={12} aria-hidden /></span>
    </button>
    {expanded && <ImageDialog url={original} title={title} error={error} retry={() => setRetry((n) => n + 1)} close={() => { setExpanded(false); setOriginal(null); requestAnimationFrame(() => button.current?.focus({ preventScroll: true })); }} />}
  </figure>;
}

function ImageDialog({ url, title, close, error, retry }: { url: string | null; title: string; close: () => void; error: boolean; retry: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!; el.showModal();
    return () => el.close();
  }, []);
  return createPortal(<dialog ref={dialog} className="tool-image-dialog surface-popup" aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
    <header><span>{title}</span><button type="button" className="btn-icon" aria-label={tr('Cerrar')} onClick={close}><X size={17} aria-hidden /></button></header>
    {url ? <img src={url} alt={title} /> : <p role="status">{error ? tr('Imagen no disponible') : tr('Cargando…')}{error && <button type="button" onClick={retry}>{tr('Reintentar')}</button>}</p>}
  </dialog>, document.body);
}
