import { invoke } from './tauriTransport';

export interface ImageOwner { id: string; conversationId: string; messageId: string; space: string }
const MAX_READS = 2, MAX_THUMBNAILS = 16, MAX_CACHE_CHARS = 2 * 1024 * 1024;
const cache = new Map<string, { url: string; at: number; id: string }>();
const pending = new Map<string, Promise<string>>();
const versions = new Map<string, number>();
let active = 0;
const queue: (() => void)[] = [];
const keyOf = (owner: ImageOwner, thumbnail: boolean) => JSON.stringify([owner.space, owner.conversationId, owner.messageId, owner.id, thumbnail]);
function pruneVersions() {
  const retained = new Set([...cache.values()].map((e) => e.id));
  for (const key of pending.keys()) retained.add((JSON.parse(key) as string[])[3]);
  for (const id of versions.keys()) if (!retained.has(id)) versions.delete(id);
}

export function invalidateToolImages(ids?: string[]) {
  if (!ids) { cache.clear(); for (const id of versions.keys()) versions.set(id, (versions.get(id) ?? 0) + 1); pruneVersions(); return; }
  for (const id of ids) {
    versions.set(id, (versions.get(id) ?? 0) + 1);
    for (const [key, entry] of cache) if (entry.id === id) cache.delete(key);
  }
}

/** Dos IPC a la vez; originales solo bajo demanda, sin caché de originales. */
export function readToolImage(owner: ImageOwner, thumbnail: boolean, current: () => boolean): Promise<string> {
  const key = keyOf(owner, thumbnail), version = versions.get(owner.id) ?? 0;
  versions.set(owner.id, version);
  const saved = cache.get(key);
  if (saved && Date.now() - saved.at < 30_000 && current()) return Promise.resolve(saved.url);
  const existing = pending.get(key);
  if (existing) return existing.then((url) => { if (!current() || versions.get(owner.id) !== version) throw new Error('obsolete'); return url; });
  const result = new Promise<string>((resolve, reject) => {
    const run = () => {
      if (!current() || versions.get(owner.id) !== version) { reject(new Error('obsolete')); queue.shift()?.(); return; }
      active++;
      void invoke<{ dataUrl: string }>('tool_artifact_read', { ...owner, thumbnail }).then((data) => {
        if (!current() || versions.get(owner.id) !== version) throw new Error('obsolete');
        if (thumbnail) {
          cache.delete(key); cache.set(key, { url: data.dataUrl, at: Date.now(), id: owner.id });
          let size = [...cache.values()].reduce((n, e) => n + e.url.length, 0);
          for (const [oldKey, entry] of cache) { if (cache.size <= MAX_THUMBNAILS && size <= MAX_CACHE_CHARS) break; cache.delete(oldKey); size -= entry.url.length; }
        }
        resolve(data.dataUrl);
      }).catch(reject).finally(() => { active--; queue.shift()?.(); });
    };
    if (active < MAX_READS) run(); else queue.push(run);
  });
  pending.set(key, result);
  void result.finally(() => { if (pending.get(key) === result) pending.delete(key); pruneVersions(); }).catch(() => undefined);
  return result;
}
