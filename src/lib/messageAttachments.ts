import { invoke } from './tauriTransport';
import type { Attachment } from './types';

/** Lo que se sabe del archivo en disco; vacío si ya no está. */
export interface AttachmentInfo { size?: number | null; width?: number | null; height?: number | null; directory?: boolean }

const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
export const isImageAttachment = (a: Attachment) => a.image || IMAGE.test(a.name);

/** Extensión visible de una tarjeta: `INFORME.PDF` → `PDF`. Vacía si el nombre no tiene o no es corta. */
export function extensionOf(name: string): string {
  const ext = /[^.\\/]\.([\p{L}\p{N}]{1,8})$/u.exec(name)?.[1] ?? '';
  return ext.toUpperCase();
}

const infos = new Map<string, Promise<AttachmentInfo[]>>();
const MAX = 200;

/** Una lectura por mensaje: los adjuntos de un mensaje enviado no cambian. Si falla, se podrá repetir. */
export function attachmentsInfo(conversationId: string, messageId: string, space: string): Promise<AttachmentInfo[]> {
  const key = JSON.stringify([conversationId, messageId, space]);
  const saved = infos.get(key);
  if (saved) return saved;
  const read = invoke<AttachmentInfo[]>('message_attachments_info', { conversationId, messageId, space }).then((list) => (Array.isArray(list) ? list : []));
  infos.set(key, read);
  if (infos.size > MAX) infos.delete(infos.keys().next().value!);
  read.catch(() => infos.delete(key));
  return read;
}
