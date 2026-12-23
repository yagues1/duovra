import { useEffect, useState } from 'react';
import { botsApi, type BotRoom, type BotRoomThread } from '../../../lib/bots/api';
import type { RoomRun } from '../../../lib/bots/office/placement';
import { leaderMood } from '../../../lib/bots/present';
import { listen } from '../../../lib/tauriTransport';
import type { BotEvent } from '../../../state/bots';

export const runOf = (thread: BotRoomThread): RoomRun => ({
  teamRun: thread.teamRun ?? null,
  leaderBusy: !!thread.leader?.live,
  leaderMood: leaderMood({ leaderLive: thread.leader?.live, teamRun: thread.teamRun, messages: thread.messages, leaderMessages: thread.leader?.messages }),
});

const SETTLE_MS = 120;

/**
 * Encargo en curso de cada sala con Líder. El store solo sigue el de la sala abierta y en la Oficina no
 * hay ninguna, así que se lee al entrar y se repite, agrupado, cuando un evento dice que ha cambiado.
 */
export function useRoomRuns(rooms: readonly BotRoom[]): Record<string, RoomRun> {
  const [runs, setRuns] = useState<Record<string, RoomRun>>({});
  const teams = rooms.filter((r) => r.mode === 'team').map((r) => r.id).join('\n');

  useEffect(() => {
    const ids = teams ? teams.split('\n') : [];
    const dirty = new Set(ids);
    let timer = 0, closed = false, unlisten: (() => void) | undefined;
    const read = async () => {
      timer = 0;
      const now = [...dirty];
      dirty.clear();
      // Si una sala no se puede leer, se queda con lo que ya se sabía: su propio hilo enseña el error.
      const found = await Promise.all(now.map((id) => botsApi.roomThread(id).then((thread) => [id, runOf(thread)] as const, () => null)));
      if (!closed) setRuns((prev) => ({ ...prev, ...Object.fromEntries(found.filter((entry) => entry !== null)) }));
    };
    const mark = (id?: string | null) => {
      for (const known of ids) if (!id || id === known) dirty.add(known);
      if (dirty.size && !timer) timer = window.setTimeout(() => void read(), SETTLE_MS);
    };
    if (ids.length) {
      void read();
      void listen<BotEvent>('bot-event', ({ payload }) => {
        if (payload.type === 'assistantChanged') mark();
        else if ((payload.type === 'roomChanged' || payload.type === 'assistantStarted' || payload.type.startsWith('team_run_')) && 'roomId' in payload && payload.roomId) mark(payload.roomId);
      }).then((off) => { if (closed) off(); else unlisten = off; });
    }
    return () => { closed = true; window.clearTimeout(timer); unlisten?.(); };
  }, [teams]);

  return runs;
}
