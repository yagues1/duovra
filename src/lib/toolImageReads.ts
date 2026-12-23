import { invoke } from './tauriTransport';

/** Imagen de una herramienta o, con `attachment`, la adjunta en esa posición de un mensaje del usuario. */
export interface ImageOwner { id: string; conversationId: string; messageId: string; space: string; itemId?: string; attachment?: number }
const MAX_READS = 2, MAX_THUMBNAILS = 16, MAX_CACHE_CHARS = 2 * 1024 * 1024;
type Subscriber = () => boolean;
interface Read {
  owner: ImageOwner;
  subscribers: Set<Subscriber>;
  invalidated: boolean;
  result: Promise<string>;
}
const cache = new Map<string, { url: string; at: number; owner: ImageOwner }>();
const pending = new Map<string, Read>();
let active = 0;
const queue: (() => void)[] = [];
const keyOf = (owner: ImageOwner, thumbnail: boolean) => JSON.stringify([owner.space, owner.conversationId, owner.messageId, owner.itemId, owner.id, thumbnail]);

export function invalidateToolImages(matches: (owner: ImageOwner) => boolean = () => true) {
  for (const [key, entry] of cache) if (matches(entry.owner)) cache.delete(key);
  for (const [key, read] of pending) {
    if (!matches(read.owner)) continue;
    read.invalidated = true;
    pending.delete(key);
  }
}

/** Dos IPC a la vez; originales solo bajo demanda, sin caché de originales. */
export function readToolImage(owner: ImageOwner, thumbnail: boolean, current: Subscriber): Promise<string> {
  const key = keyOf(owner, thumbnail);
  const { id, itemId: _itemId, attachment, ...context } = owner;
  const saved = cache.get(key);
  if (!current()) return Promise.reject(new Error('obsolete'));
  if (saved && Date.now() - saved.at < 30_000) {
    return Promise.resolve().then(() => {
      if (!current() || cache.get(key) !== saved) throw new Error('obsolete');
      return saved.url;
    });
  }
  let read = pending.get(key);
  if (!read) {
    const subscribers = new Set([current]);
    const start = () => {
      const entry = pending.get(key);
      if (entry?.subscribers !== subscribers || ![...subscribers].some((valid) => valid())) {
        reject(new Error('obsolete'));
        queue.shift()?.();
        return;
      }
      active++;
      const reading = attachment === undefined ? invoke<{ dataUrl: string }>('tool_artifact_read', { id, ...context, thumbnail })
        : invoke<{ dataUrl: string }>('message_attachment_read', { index: attachment, ...context, thumbnail });
      void reading.then((data) => {
        if (entry.invalidated || ![...subscribers].some((valid) => valid())) throw new Error('obsolete');
        if (thumbnail) {
          cache.delete(key);
          cache.set(key, { url: data.dataUrl, at: Date.now(), owner });
          let size = [...cache.values()].reduce((n, e) => n + e.url.length, 0);
          for (const [oldKey, saved] of cache) {
            if (cache.size <= MAX_THUMBNAILS && size <= MAX_CACHE_CHARS) break;
            cache.delete(oldKey);
            size -= saved.url.length;
          }
        }
        resolve(data.dataUrl);
      }).catch(reject).finally(() => { active--; queue.shift()?.(); });
    };
    let resolve!: (url: string) => void, reject!: (error: unknown) => void;
    const result = new Promise<string>((ok, fail) => { resolve = ok; reject = fail; });
    const entry = { owner, result, subscribers, invalidated: false };
    read = entry;
    pending.set(key, entry);
    void result.finally(() => { if (pending.get(key) === entry) pending.delete(key); }).catch(() => undefined);
    if (active < MAX_READS) start(); else queue.push(start);
  }
  const entry = read;
  entry.subscribers.add(current);
  return entry.result.then((url) => {
    if (!current() || entry.invalidated) throw new Error('obsolete');
    return url;
  }, (error) => {
    if (!current() || entry.invalidated) throw new Error('obsolete');
    throw error;
  });
}
