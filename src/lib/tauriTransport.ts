import { invoke as nativeInvoke } from '@tauri-apps/api/core';
import { listen as nativeListen } from '@tauri-apps/api/event';
import type { UnlistenFn } from '@tauri-apps/api/event';

type EventHandler = (event: { payload: unknown }) => void;
type FixtureInvoke = (command: string, args?: Record<string, unknown>) => unknown;
let fixtures: FixtureInvoke | undefined;
const listeners = new Map<string, Set<EventHandler>>();

type QaArgs = Readonly<Record<string, unknown>>;
type QaTrace = { command: string; args: QaArgs; phase: 'start' | 'settled'; ms?: number; status?: 'fulfilled' | 'rejected'; error?: string };
type NativeQa = { events: QaTrace[]; delay?: (command: string, args: QaArgs) => number };
function nativeQa(): NativeQa | undefined {
  if (typeof window === 'undefined') return;
  const qa = window as unknown as { __DUOVRA_ISOLATED_QA__?: boolean; __DUOVRA_NATIVE_QA_IPC__?: NativeQa };
  if (qa.__DUOVRA_ISOLATED_QA__ !== true) return;
  return qa.__DUOVRA_NATIVE_QA_IPC__ ??= { events: [] };
}

/** El frontend QA puede ejercitar el mismo store dentro de WebView2 con eventos locales. */
export function installFixtureTransport(invoke: FixtureInvoke) {
  fixtures = invoke;
}

export function emitFixture(event: string, payload: unknown) {
  listeners.get(event)?.forEach((handler) => handler({ payload }));
}

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (fixtures) return Promise.resolve().then(() => fixtures!(command, args) as T);
  const qa = nativeQa();
  if (!qa) return nativeInvoke<T>(command, args);
  // Solo metadatos de consulta, sin texto, adjuntos ni respuestas. La llamada real es obligatoria
  // y el resultado se conserva intacto; la QA puede observarlo y demorar su entrega hasta 2 s.
  const metadata = Object.freeze(Object.fromEntries(['projectId', 'path', 'untracked', 'space', 'kind', 'thumbnail'].filter(k => args && k in args).map(k => [k, args![k]])));
  const start = performance.now();
  const record = (trace: QaTrace) => { qa.events.push(trace); if (qa.events.length > 2000) qa.events.shift(); };
  let delay = 0;
  try { const requested = qa.delay?.(command, metadata) ?? 0; if (Number.isFinite(requested)) delay = Math.min(2000, Math.max(0, requested)); } catch { /* El observador no impide IPC. */ }
  record({ command, args: metadata, phase: 'start' });
  return nativeInvoke<T>(command, args).then(async value => {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    record({ command, args: metadata, phase: 'settled', status: 'fulfilled', ms: performance.now() - start });
    return value;
  }, error => {
    record({ command, args: metadata, phase: 'settled', status: 'rejected', error: String(error), ms: performance.now() - start });
    throw error;
  });
}

export async function listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<UnlistenFn> {
  if (!fixtures) return nativeListen<T>(event, handler);
  const group = listeners.get(event) ?? new Set<EventHandler>();
  const fn = handler as EventHandler;
  group.add(fn);
  listeners.set(event, group);
  return () => { group.delete(fn); };
}
