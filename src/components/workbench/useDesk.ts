import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { api, errorText, type GitStatus } from '../../lib/ipc';
import { spaceOf } from '../../lib/worktrees';
import type { Message, TimelineItem } from '../../lib/types';
import { activeRoot, useStore } from '../../state/store';
import { hasChanges, isCommand, latestChangeCount, turnSources, type GitRow, type TurnSource } from './model';

const NO_MESSAGES: Message[] = [];
const NO_ITEMS: TimelineItem[] = [];

/**
 * Turnos de la conversación activa. De la ejecución en curso solo se siguen los elementos que interesan a
 * quien lo pide: el texto que se está escribiendo no vuelve a pintar el panel.
 */
export function useTurns(relevant: (item: TimelineItem) => boolean): TurnSource[] {
  const id = useStore((s) => s.activeConversationId);
  const messages = useStore((s) => (id ? s.messages[id] : undefined) ?? NO_MESSAGES);
  const run = useStore(useShallow((s) => {
    const live = id ? s.runs[id] : undefined;
    return { messageId: live?.messageId, agent: live?.agent, startedAt: live?.startedAt };
  }));
  const items = useStore(useShallow((s) => (id ? s.runs[id]?.items.filter(relevant) : undefined) ?? NO_ITEMS));
  return useMemo(() => turnSources(messages, run.messageId
    ? { messageId: run.messageId, agent: run.agent!, startedAt: run.startedAt!, items } : undefined), [messages, run, items]);
}

export const useChangeTurns = () => useTurns(hasChanges);
export const useCommandTurns = () => useTurns(isCommand);

/** Archivos cambiados por el último turno que aún no se han visto con el panel abierto en Cambios. */
export function useUnseenChanges(seeing: boolean): number {
  const turns = useChangeTurns();
  const root = useStore(activeRoot);
  const latest = useMemo(() => latestChangeCount(turns, root), [turns, root]);
  const mark = latest ? latest.messageId + ':' + latest.count : null;
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => { if (seeing && mark) setSeen(mark); }, [seeing, mark]);
  return latest && !seeing && seen !== mark ? latest.count : 0;
}

/** Consulta con reintento: conserva el último resultado mientras llega el siguiente. */
export function useWorkspaceQuery<T>(read: () => Promise<T>, revision = 0, active = true) {
  const [lastSuccess, setLastSuccess] = useState<{ read: () => Promise<T>; data: T }>();
  const [result, setResult] = useState<{ data?: T; error?: string; read: () => Promise<T>; revision: number }>();
  const pending = !result || result.read !== read || result.revision !== revision;
  useEffect(() => {
    if (!active || !pending) return;
    let current = true;
    void read().then(
      (data) => { if (current) { setLastSuccess({ data, read }); setResult({ data, read, revision }); } },
      (error) => { if (current) setResult({ error: errorText(error), read, revision }); },
    );
    return () => { current = false; };
  }, [read, revision, active, pending]);
  return { settled: result?.read === read, data: result?.read === read && !pending ? result.data : lastSuccess?.read === read ? lastSuccess.data : undefined, error: !pending && result?.read === read ? result.error : undefined, pending };
}

type GitObservation = { status: GitStatus; started: number; finished: number };
let gitObservation = 0;

async function observeGit(projectId: string, untracked: boolean): Promise<GitObservation> {
  const started = ++gitObservation;
  const status = await api.gitStatus(projectId, untracked);
  return { status, started, finished: ++gitObservation };
}

export function mergeGitObservations(tracked?: GitObservation, untracked?: GitObservation) {
  const base = tracked?.status ?? untracked?.status;
  const entries = new Map(tracked?.status.entries.map((entry) => [entry.path, entry]));
  const conflicts: string[] = [];
  for (const entry of untracked?.status.entries ?? []) {
    if (!entries.has(entry.path) || untracked!.started > tracked!.finished) entries.set(entry.path, entry);
    else if (tracked!.started <= untracked!.finished) {
      entries.delete(entry.path);
      conflicts.push(entry.path);
    }
  }
  return { data: base && { ...base, entries: [...entries.values()] }, conflicts };
}

/**
 * Estado de Git del espacio: lo seguido llega primero y lo nuevo, que puede tardar, después. Se vuelve a leer
 * al recuperar el foco, al terminar un turno y cuando otra parte de la app avisa con `duovra:git-refresh`.
 */
export function useGitStatus(projectId: string | null | undefined, active: boolean) {
  const [revision, setRevision] = useState(0);
  const [newRevision, setNewRevision] = useState(0);
  const busy = useStore((s) => Object.keys(s.runs).some((id) => s.conversations.some((c) => c.id === id && spaceOf(c) === projectId)));
  const read = useMemo(() => () => observeGit(projectId!, false), [projectId]);
  const tracked = useWorkspaceQuery(read, revision, active && !!projectId);
  const readNew = useMemo(() => () => observeGit(projectId!, true), [projectId]);
  // Un reintento de seguidos conserva la observación previa y la consulta de nuevos que ya esté en vuelo.
  const readNewEnabled = tracked.settled && (tracked.data?.status.repository ?? true);
  const untracked = useWorkspaceQuery(readNew, newRevision, active && !!projectId && readNewEnabled);
  const merged = useMemo(() => mergeGitObservations(tracked.data, untracked.data), [tracked.data, untracked.data]);
  const reconcile = useMemo(() => () => api.gitStatus(projectId!, null, merged.conflicts), [projectId, merged.conflicts]);
  const needsReconciliation = merged.conflicts.length > 0;
  const focused = useWorkspaceQuery(reconcile, 0, active && !!projectId && needsReconciliation && !tracked.pending && !untracked.pending);
  const data = useMemo(() => merged.data && focused.data ? { ...merged.data, entries: [...merged.data.entries, ...focused.data.entries] } : merged.data,
    [merged.data, focused.data]);
  const refresh = useMemo(() => () => { setRevision((n) => n + 1); setNewRevision((n) => n + 1); }, []);
  useEffect(() => {
    window.addEventListener('duovra:git-refresh', refresh);
    window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('duovra:git-refresh', refresh); window.removeEventListener('focus', refresh); };
  }, [refresh]);
  // Al volver a la vista (Activity repite los efectos) lo leído puede haber envejecido.
  const shown = useRef(false);
  useEffect(() => {
    if (!active) return;
    if (shown.current) refresh();
    shown.current = true;
  }, [active, refresh]);
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) refresh();
    wasBusy.current = busy;
  }, [busy, refresh]);
  return {
    data, refresh, pending: tracked.pending, untrackedPending: readNewEnabled && untracked.pending,
    error: tracked.error ?? untracked.error,
    limited: !!(tracked.data?.status.limited || untracked.data?.status.limited || needsReconciliation && (focused.error || focused.data?.limited)),
  };
}

export type GitPatch = { diff: string; limited: boolean; error?: string };
/** Diffs que se leen por adelantado para dar sus cifras en la lista; el resto se lee al seleccionarlo. */
export const EAGER_PATCHES = 20;

/** Diffs de Git de las primeras filas y de la seleccionada, de tres en tres. Conserva lo leído mientras relee. */
export function useGitPatches(projectId: string | null | undefined, rows: readonly GitRow[], selected: string | undefined, stamp: unknown, active: boolean) {
  const [patches, setPatches] = useState<Record<string, GitPatch>>({});
  const wanted = useMemo(() => {
    const chosen = rows.filter((row) => row.key === selected && !row.nested);
    return [...chosen, ...rows.filter((row) => row.key !== selected && !row.nested).slice(0, EAGER_PATCHES)];
  }, [rows, selected]);
  const done = useRef<{ stamp: unknown; projectId: unknown; keys: Set<string> }>({ stamp: undefined, projectId: undefined, keys: new Set() });
  useEffect(() => {
    if (!active || !projectId) return;
    if (done.current.projectId !== projectId) setPatches({});
    if (done.current.stamp !== stamp || done.current.projectId !== projectId) done.current = { stamp, projectId, keys: new Set() };
    const { keys } = done.current;
    const queue = wanted.filter((row) => !keys.has(row.key));
    if (!queue.length) return;
    let alive = true;
    const worker = async () => {
      for (let row = queue.shift(); alive && row; row = queue.shift()) {
        const next = await api.gitDiff(projectId, row.path, row.scope).catch((error): GitPatch => ({ diff: '', limited: false, error: errorText(error) }));
        if (!alive) return;
        keys.add(row.key);
        const { key } = row;
        setPatches((all) => (all[key]?.diff === next.diff && all[key].limited === next.limited && all[key].error === ('error' in next ? next.error : undefined) ? all : { ...all, [key]: next }));
      }
    };
    // Lo seguido y lo nuevo llegan casi a la vez: se agrupan en una sola tanda.
    const timer = window.setTimeout(() => { void worker(); void worker(); void worker(); }, 60);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [projectId, wanted, stamp, active]);
  return patches;
}

/** Ancho y alto útiles de un elemento, para decidir entre lista encima o al lado. */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize((prev) => prev.width === el.clientWidth && prev.height === el.clientHeight ? prev : { width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, ...size };
}
