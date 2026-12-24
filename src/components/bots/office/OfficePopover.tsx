import { ArrowRight, Coffee, MessageSquare, Square } from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { botsApi, type Bot, type BotRoom, type BotRoomThread, type BotSummary } from '../../../lib/bots/api';
import { BUDDY_COLORS, leaderAvatar } from '../../../lib/bots/buddy';
import { botMood, headerStatusLine, humanError, isBusy, leaderDisplayName, liveLine, queueCountLabel, roomInspectorStatus, roomNeeds, teamRunBar } from '../../../lib/bots/present';
import { activityLine } from '../../../lib/bots/office/activity';
import type { Activity } from '../../../lib/bots/office/plan';
import type { Place, RoomRun } from '../../../lib/bots/office/placement';
import { useBots } from '../../../state/bots';
import { tr } from '../../../i18n';
import { AvatarStack } from '../BotRoomThread';
import { Buddy } from '../Buddy';
import { Approval } from '../WorkCard';

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Ficha rápida de un bot: qué hace y lo que se puede hacer con él sin salir de la Oficina. */
export function BotCard({ summary, place, activity = null, room, onChat, onCoffee, onClose }: { /** Si ahora puede tomárselo. */ onCoffee?: () => void; summary: BotSummary; place: Place; activity?: Activity | null; room?: BotRoom; onChat: () => void; onClose: () => void }) {
  const { bot, task, queued } = summary;
  const live = useBots((s) => s.live[bot.id]);
  const globalPaused = useBots((s) => s.globalPaused);
  const act = useBots((s) => s.act);
  const [stopping, setStopping] = useState(false);
  const busy = isBusy(summary, live);
  const approvals = Object.entries(live?.approvals ?? {});
  const error = task?.state === 'review' ? humanError(task) : null;
  const tone = place.signal === 'error' ? 'error' : place.signal === 'quota' ? 'quota' : place.signal ? 'waiting' : place.active ? 'working' : 'online';
  const status = headerStatusLine(summary, live) ?? (globalPaused ? tr('En pausa') : place.zone === 'room' ? tr('Con su equipo') : activityLine(activity ?? 'chat'));
  const doing = live && !approvals.length ? liveLine(live.items) : null;
  const stop = async () => {
    setStopping(true);
    await act(() => botsApi.stop(bot.id));
    setStopping(false);
  };
  return (
    <div className="of-card">
      <header className="of-card-head">
        <span className="of-card-avatar" style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}><Buddy avatar={bot.avatar} variant="avatar" size={34} mood={botMood(summary, live)} /></span>
        <div>
          <strong>{bot.name}</strong>
          {bot.role && <small>{bot.role}</small>}
        </div>
        {onCoffee && <button type="button" className="of-card-coffee" aria-label={tr('Pasarle un café')} onClick={() => { onClose(); onCoffee(); }}><Coffee size={13} aria-hidden /> {tr('Café')}</button>}
      </header>
      <p className="of-card-status" data-tone={tone}><span aria-hidden />{status}</p>
      {doing && doing !== status && <p className="of-card-note">{doing}</p>}
      {task?.prompt && <p className="of-card-task"><span>{tr('Encargo')}</span>{oneLine(task.prompt)}</p>}
      {error && <p className="of-card-error">{error}</p>}
      {room && <p className="of-card-note">{tr('En la sala {name}', { name: room.name })}</p>}
      {queued > 0 && <p className="of-card-note">{queueCountLabel(queued)}</p>}
      {approvals.map(([id, info]) => <Approval key={id} id={id} info={info} botName={bot.name} brief />)}
      <div className="of-card-actions">
        <button type="button" className={approvals.length ? 'btn' : 'btn btn-primary'} data-popover-focus onClick={() => { onClose(); onChat(); }}><MessageSquare size={14} aria-hidden /> {tr('Abrir chat')}</button>
        {busy && <button type="button" className="btn" disabled={stopping} onClick={() => void stop()}><Square size={12} aria-hidden /> {tr('Detener')}</button>}
      </div>
    </div>
  );
}

/** Ficha rápida de una sala: quién está, por dónde va el encargo y la puerta de entrada. */
export function RoomCard({ room, run, bots, onOpen, onClose }: { room: BotRoom; run?: RoomRun; bots: readonly BotSummary[]; onOpen: () => void; onClose: () => void }) {
  const live = useBots((s) => s.live);
  const globalPaused = useBots((s) => s.globalPaused);
  const [thread, setThread] = useState<BotRoomThread | null>(null);
  // En modo libre no hay encargo que seguir; en modo equipo, lo guardado se refresca al abrir la ficha.
  useEffect(() => {
    let closed = false;
    if (room.mode === 'team') void botsApi.roomThread(room.id).then((fresh) => { if (!closed) setThread(fresh); }, () => undefined);
    return () => { closed = true; };
  }, [room.id, room.mode, run]);
  const byId = new Map(bots.map((b) => [b.bot.id, b.bot]));
  const members = room.memberIds.map((id) => byId.get(id)).filter((b): b is Bot => !!b);
  const teamRun = thread?.teamRun ?? run?.teamRun ?? null;
  const nameOf = (id: string | null | undefined) => (id && byId.get(id)?.name) || tr('Bot');
  const needs = roomNeeds(room, bots, live);
  const status = roomInspectorStatus({ room, roomThread: thread, summaries: bots, liveMap: live, leaderLive: thread?.leader?.live ?? null, globalPaused });
  const bar = teamRunBar(teamRun, {
    messages: thread?.messages ?? [], live: live[teamRun?.currentBotId ?? ''], leaderLive: thread?.leader?.live, leaderName: leaderDisplayName(room), blindIds: room.blindIds,
    botById: byId, summary: bots.find((b) => b.bot.id === teamRun?.currentBotId), nameOf,
  });
  const line = needs ? tr('{name} pide permiso', { name: nameOf(needs) }) : bar?.status ?? status.label;
  const tone = needs ? 'waiting' : bar ? (bar.tone === 'running' ? 'working' : bar.quota ? 'quota' : bar.tone) : status.tone;
  const active = teamRun && (teamRun.state === 'running' || teamRun.state === 'paused');
  const steps = active ? teamRun.turns.filter((t) => t.action === 'result').length : 0;
  return (
    <div className="of-card">
      <header className="of-card-head">
        <div>
          <strong>{room.name}</strong>
          <small>{members.length === 1 ? tr('1 bot') : tr('{n} bots', { n: members.length })}</small>
        </div>
      </header>
      <p className="of-card-status" data-tone={tone}><span aria-hidden />{line}</p>
      {active && <p className="of-card-task"><span>{tr('Encargo')}</span>{oneLine(teamRun.prompt)}</p>}
      {active && <p className="of-card-note">{steps === 1 ? tr('1 entrega hecha') : tr('{n} entregas hechas', { n: steps })}</p>}
      <div className="of-card-members">
        <AvatarStack bots={members} leader={room.mode === 'team' ? { avatar: leaderAvatar(room), name: leaderDisplayName(room), mood: run?.leaderMood ?? 'idle' } : null} size={24} max={6} />
        <span>{members.map((m) => m.name).join(', ')}</span>
      </div>
      <div className="of-card-actions">
        <button type="button" className="btn btn-primary" data-popover-focus onClick={() => { onClose(); onOpen(); }}>{tr('Abrir sala')} <ArrowRight size={14} aria-hidden /></button>
      </div>
    </div>
  );
}
