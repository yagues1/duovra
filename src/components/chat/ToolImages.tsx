import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { readToolImage, type ImageOwner } from '../../lib/toolImageReads';
import type { ArtifactRef, Message, TimelineItem } from '../../lib/types';
import { useStore } from '../../state/store';
import { spaceOf } from '../../lib/worktrees';
import { tr } from '../../i18n';
import { Lightbox } from './Lightbox';

/** Imagen del hilo: qué leer, cómo se llama y, si se sabe, cuánto mide (reserva su hueco antes de cargar). */
export interface ThreadImage { owner: ImageOwner; alt: string; width?: number | null; height?: number | null }
export const imageKey = ({ owner }: ThreadImage) => [owner.space, owner.conversationId, owner.messageId, owner.itemId, owner.id].join(':');

const altOf = (ref: ArtifactRef) => (ref.provenance === 'capture' ? tr('Captura tomada') : ref.provenance === 'opened' ? tr('Imagen abierta') : tr('Imagen de herramienta'));

function artifactImages(items: readonly TimelineItem[], message: Message, space: string): ThreadImage[] {
  return items.flatMap((item) => (item.artifacts ?? []).map((ref) => ({
    owner: { id: ref.id, itemId: item.id, conversationId: message.conversationId, messageId: message.id, space },
    alt: altOf(ref), width: ref.width, height: ref.height,
  })));
}

/** Espacio del mensaje si su conversación es la que está en pantalla. */
export function useImageSpace(message: Message): string | null {
  return useStore((s) => {
    const conv = s.conversations.find((c) => c.id === message.conversationId);
    return conv && s.activeConversationId === conv.id && s.activeProjectId === conv.projectId ? spaceOf(conv) : null;
  });
}

function isCurrentOwner({ conversationId, space }: ImageOwner) {
  const state = useStore.getState();
  const conversation = state.conversations.find((candidate) => candidate.id === conversationId);
  return !!conversation && state.activeConversationId === conversation.id && state.activeProjectId === conversation.projectId && spaceOf(conversation) === space;
}

/** Imágenes de las herramientas de un bloque. El visor recorre todas las del mensaje, no solo las del bloque. */
export function ToolImages({ items, message }: { items: TimelineItem[]; message: Message }) {
  const space = useImageSpace(message);
  if (space === null) return null;
  const images = artifactImages(items, message, space);
  const hasError = items.some((item) => item.artifactError);
  const all = artifactImages(message.items ?? [], message, space);
  const gallery = images.every((image) => all.some((other) => imageKey(other) === imageKey(image))) ? all : images;
  return (
    <>
      {hasError && <p className="turn-error" role="status">{tr('No se pudo guardar la imagen de la herramienta.')}</p>}
      {images.length > 0 && (
        <MediaStrip gallery={gallery}>
          {(open) => images.map((image) => <Thumb key={imageKey(image)} image={image} onOpen={(from) => open(image, from)} />)}
        </MediaStrip>
      )}
    </>
  );
}

/** Fila de miniaturas y tarjetas de un mensaje, con el visor que comparten. */
export function MediaStrip({ gallery, className = '', children }: {
  gallery: readonly ThreadImage[]; className?: string; children: (open: (image: ThreadImage, from: HTMLElement) => void) => ReactNode;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const index = shown === null ? -1 : gallery.findIndex((image) => imageKey(image) === shown);
  const close = () => { setShown(null); requestAnimationFrame(() => opener.current?.focus({ preventScroll: true })); };
  return (
    <>
      <div className={`tool-images-grid ${className}`.trim()}>
        {children((image, from) => { opener.current = from; setShown(imageKey(image)); })}
      </div>
      {index >= 0 && <Lightbox images={gallery.map((image) => ({ key: imageKey(image), alt: image.alt }))} index={index}
        load={(at) => { const { owner } = gallery[at]; return readToolImage(owner, false, () => isCurrentOwner(owner)); }}
        onIndex={(at) => setShown(imageKey(gallery[at]))} onClose={close} />}
    </>
  );
}

/** Miniatura: solo la imagen. `fallback` la sustituye si no se puede leer (p. ej. el archivo ya no está). */
export function Thumb({ image, onOpen, fallback }: { image: ThreadImage; onOpen: (from: HTMLElement) => void; fallback?: ReactNode }) {
  const { owner } = image;
  const key = imageKey(image);
  const [url, setUrl] = useState<string | null>(null), [error, setError] = useState(false);
  const [near, setNear] = useState(false), [retry, setRetry] = useState(0);
  const [natural, setNatural] = useState<number | null>(null);
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!card.current) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: '240px' });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let active = true;
    const current = () => active && isCurrentOwner(owner);
    setUrl(null);
    setError(false);
    if (near) void readToolImage(owner, true, current).then(
      (data) => { if (current()) setUrl(data); }, () => { if (current()) setError(true); },
    );
    return () => { active = false; };
  }, [near, key, retry]);
  if (error && fallback) return <>{fallback}</>;
  const ratio = image.width && image.height ? image.width / image.height : natural ?? 4 / 3;
  return (
    <figure ref={card} className="tool-image" style={{ '--ratio': ratio } as CSSProperties}>
      {error
        ? <p role="status">{tr('Imagen no disponible')} <button type="button" onClick={() => setRetry((n) => n + 1)}>{tr('Reintentar')}</button></p>
        : <button type="button" className="tool-image-open" disabled={!url} aria-label={tr('Ampliar imagen: {name}', { name: image.alt })} onClick={(event) => onOpen(event.currentTarget)}>
          {url && <img src={url} alt="" draggable={false} onLoad={(event) => { const { naturalWidth: w, naturalHeight: h } = event.currentTarget; if (w && h) setNatural(w / h); }} />}
        </button>}
    </figure>
  );
}
