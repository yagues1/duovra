import { useEffect, useState } from 'react';
import { FileArchive, FileSpreadsheet, FileText, Folder, Presentation } from 'lucide-react';
import { attachmentsInfo, extensionOf, isImageAttachment, type AttachmentInfo } from '../../lib/messageAttachments';
import { relativeTo } from '../../lib/format';
import type { Attachment, Message } from '../../lib/types';
import { visualFile } from '../../lib/visual/types';
import { fmtBytes } from '../../lib/worktrees';
import { tr } from '../../i18n';
import { fileKind } from '../panel/fileKinds';
import { openFileTab } from './Markdown';
import { MediaStrip, Thumb, useImageSpace, type ThreadImage } from './ToolImages';

/** Documentos que el Workbench no distingue porque no los abre, pero que sí se adjuntan al chat. */
function documentKind(name: string) {
  const ext = extensionOf(name).toLowerCase();
  if (ext === 'pdf') return { Icon: FileText, tone: 'pdf' };
  if (/^(docx?|odt|rtf|pages)$/.test(ext)) return { Icon: FileText, tone: 'ts' };
  if (/^(xlsx?|ods|csv|tsv|numbers)$/.test(ext)) return { Icon: FileSpreadsheet, tone: 'data' };
  if (/^(pptx?|odp|key)$/.test(ext)) return { Icon: Presentation, tone: 'style' };
  if (/^(zip|7z|rar|tar|gz)$/.test(ext)) return { Icon: FileArchive, tone: 'js' };
  return fileKind(name);
}

/** Adjuntos de un mensaje enviado: imágenes en grande y documentos como tarjetas, en el orden en que se añadieron. */
export function MessageAttachments({ message, root }: { message: Message; root: string }) {
  const attachments = message.attachments ?? [];
  const space = useImageSpace(message);
  const [info, setInfo] = useState<readonly AttachmentInfo[]>([]);
  const { conversationId, id } = message;
  const count = attachments.length;
  useEffect(() => {
    if (space === null || !count) return;
    let active = true;
    void attachmentsInfo(conversationId, id, space).then((list) => { if (active) setInfo(list); }, () => undefined);
    return () => { active = false; };
  }, [conversationId, id, space, count]);
  if (!count) return null;
  const images = attachments.map((a, i): ThreadImage | null => (space !== null && isImageAttachment(a)
    ? { owner: { id: `adjunto-${i}`, attachment: i, conversationId, messageId: id, space }, alt: a.name, width: info[i]?.width, height: info[i]?.height } : null));
  return (
    <MediaStrip className="msg-media" gallery={images.filter((image) => image !== null)}>
      {(open) => attachments.map((a, i) => {
        const card = <DocumentCard key={i} attachment={a} info={info[i]} root={root} />;
        const image = images[i];
        return image ? <Thumb key={i} image={image} fallback={card} onOpen={(from) => open(image, from)} /> : card;
      })}
    </MediaStrip>
  );
}

export function DocumentCard({ attachment: a, info, root }: { attachment: Attachment; info?: AttachmentInfo; root: string }) {
  const kind = documentKind(a.name);
  const Icon = info?.directory ? Folder : kind.Icon;
  const meta = info?.directory ? tr('Carpeta') : [extensionOf(a.name), info?.size != null ? fmtBytes(info.size) : ''].filter(Boolean).join(' · ') || tr('Archivo');
  const body = <>
    <span className="doc-card-icon" data-file-tone={info?.directory ? 'plain' : kind.tone} aria-hidden><Icon size={20} strokeWidth={1.6} /></span>
    <span className="doc-card-name">{a.name}</span>
    <span className="doc-card-meta">{meta}</span>
  </>;
  const opens = a.projectReference || (visualFile(a.path) === 'svg' && relativeTo(a.path, root) !== a.path);
  return opens
    ? <button type="button" className="doc-card" aria-label={tr('Abrir {name} en Workbench', { name: a.name })} onClick={() => openFileTab(a.path, undefined, !!visualFile(a.path))}>{body}</button>
    : <div className="doc-card">{body}</div>;
}
