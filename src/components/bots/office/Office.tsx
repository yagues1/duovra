import { ChevronLeft, Maximize, Minus, Plus } from 'lucide-react';
import { useReducedMotionConfig } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { BotRoom, BotSummary } from '../../../lib/bots/api';
import { leaderAvatar } from '../../../lib/bots/buddy';
import { planBounds } from '../../../lib/bots/office/camera';
import { depthSort, itemLayer, path, project, type Vec3 } from '../../../lib/bots/office/iso';
import { officeState, spotFor, type RoomStatus } from '../../../lib/bots/office/placement';
import { planOffice, type RoomPlan } from '../../../lib/bots/office/plan';
import { headerStatusLine, leaderDisplayName } from '../../../lib/bots/present';
import { useBots } from '../../../state/bots';
import { tr, useTr } from '../../../i18n';
import { Popover } from '../../ui/Popover';
import { Furniture } from './Furniture';
import { ACCENT } from './materials';
import { OfficeBot } from './OfficeBot';
import { BotCard, RoomCard } from './OfficePopover';
import { OfficeDefs, OfficeShell } from './Shell';
import { useCamera } from './useCamera';
import { useRoomRuns } from './useRoomRuns';

/** Cuánto dura el gesto de «hecho» al terminar un turno. */
const ACK_MS = 1600;
const FOCUS_ZOOM = 1.35;

type Card = { kind: 'bot' | 'room'; id: string; anchor: HTMLElement; point?: { x: number; y: number } };

/** Los que cambian el plano (altas, bajas, color y salas), y no cada tecla de un turno en marcha. */
const botKey = (bots: readonly BotSummary[]) => bots.map((b) => `${b.bot.id}:${b.bot.avatar.color}`).sort().join('|');
const roomKey = (rooms: readonly BotRoom[]) => rooms.map((r) => `${r.id}:${r.memberIds.length}`).sort().join('|');

/**
 * Oficina: el equipo entero en un plano isométrico que se recorre. No guarda nada propio: el sitio de
 * cada bot, su gesto y sus señales salen del estado real de la sección Bots.
 */
export function Office({ onPickBot, onPickRoom, onBack }: { onPickBot: (id: string) => void; onPickRoom: (id: string) => void; onBack: () => void }) {
  useTr();
  const bots = useBots((s) => s.bots);
  const rooms = useBots((s) => s.rooms);
  const live = useBots((s) => s.live);
  const lastAckAt = useBots((s) => s.lastAckAt);
  const globalPaused = useBots((s) => s.globalPaused);
  const still = !!useReducedMotionConfig();
  const runs = useRoomRuns(rooms);
  const view = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState<Card | null>(null);
  const close = useCallback(() => setCard(null), []);

  const plan = useMemo(
    () => planOffice(
      bots.slice().sort((a, b) => a.bot.createdAt - b.bot.createdAt || a.bot.id.localeCompare(b.bot.id)).map(({ bot }) => ({ id: bot.id, color: bot.avatar.color })),
      rooms.slice().sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)).map((r) => ({ id: r.id, members: r.memberIds.length })),
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [botKey(bots), roomKey(rooms)],
  );
  const sorted = useMemo(() => depthSort(plan.items), [plan]);
  const bounds = useMemo(() => planBounds(plan), [plan]);
  const camera = useCamera(view, world, bounds, still, close);
  const state = useMemo(() => officeState({ bots, rooms, live, runs, globalPaused }), [bots, rooms, live, runs, globalPaused]);
  const placeOf = new Map(state.places.map((p) => [p.botId, p]));
  const summaryOf = new Map(bots.map((b) => [b.bot.id, b]));

  // El gesto de «hecho» se apaga solo.
  const [, tick] = useState(0);
  const latest = Math.max(0, ...Object.values(lastAckAt));
  useEffect(() => {
    const left = latest + ACK_MS - Date.now();
    if (left <= 0) return;
    const timer = window.setTimeout(() => tick((n) => n + 1), left);
    return () => window.clearTimeout(timer);
  }, [latest]);

  const pickBot = useCallback((id: string, anchor: HTMLElement) => {
    if (!camera.dragged()) setCard((prev) => (prev?.kind === 'bot' && prev.id === id ? null : { kind: 'bot', id, anchor }));
  }, [camera]);
  const pickRoom = (id: string, anchor: HTMLElement, point?: { x: number; y: number }) => {
    if (!camera.dragged()) setCard((prev) => (prev?.kind === 'room' && prev.id === id ? null : { kind: 'room', id, anchor, point }));
  };

  // «Te necesitan»: va de uno en uno, con la cámara, a quien espera al usuario.
  const next = useRef(0);
  const needing = state.places.filter((p) => p.signal);
  const visitNeeding = () => {
    const place = needing[next.current++ % needing.length];
    const spot = spotFor(plan, place, rooms);
    const p = project(spot.x, spot.y, 0.7);
    close();
    camera.focus(p, FOCUS_ZOOM);
  };

  /** Con el teclado se puede llegar a un bot que está fuera de la vista: la cámara lo sigue. */
  const reveal = (target: EventTarget & Element) => {
    const el = view.current;
    if (!el || !target.matches('[data-spot]') || !target.matches(':focus-visible')) return;
    const r = target.getBoundingClientRect(), v = el.getBoundingClientRect();
    if (r.left < v.left + 12 || r.right > v.right - 12 || r.top < v.top + 48 || r.bottom > v.bottom - 48) {
      camera.pan(v.left + v.width / 2 - (r.left + r.width / 2), v.top + v.height / 2 - (r.top + r.height / 2));
    }
  };

  const cardBot = card?.kind === 'bot' ? summaryOf.get(card.id) : undefined;
  const cardRoom = card?.kind === 'room' ? rooms.find((r) => r.id === card.id) : undefined;
  const { counts } = state;
  const summary = [
    counts.working === 1 ? tr('1 trabajando') : counts.working ? tr('{n} trabajando', { n: counts.working }) : null,
    counts.teams === 1 ? tr('1 equipo activo') : counts.teams ? tr('{n} equipos activos', { n: counts.teams }) : null,
  ].filter(Boolean);

  return (
    <section className="office" aria-label={tr('Oficina')}>
      <OfficeDefs />
      <div
        ref={view}
        className="office-view"
        tabIndex={0}
        role="group"
        aria-label={tr('Plano de la oficina. Flechas para moverte, más y menos para el zoom y 0 para centrar.')}
        onFocusCapture={(event) => reveal(event.target)}
        onScroll={(event) => { event.currentTarget.scrollTo(0, 0); }}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          const move: Record<string, [number, number]> = { ArrowLeft: [90, 0], ArrowRight: [-90, 0], ArrowUp: [0, 90], ArrowDown: [0, -90] };
          if (move[event.key]) camera.pan(...move[event.key]);
          else if (event.key === '+' || event.key === '=') camera.zoom(1);
          else if (event.key === '-') camera.zoom(-1);
          else if (event.key === '0') camera.fit();
          else return;
          event.preventDefault();
        }}
      >
        <div ref={world} className="office-world">
          <OfficeShell plan={plan} />
          <RoomFloors plans={plan.rooms} status={state.rooms} onPick={pickRoom} />
          {sorted.map((item, i) => (
            <Furniture key={item.id} item={item} layer={itemLayer(i)}
              lit={item.kind === 'desk' ? placeOf.get(item.botId!)?.zone === 'desk' && !!placeOf.get(item.botId!)?.active
                : (item.kind === 'screen' || item.kind === 'table') && state.rooms.some((r) => r.id === item.roomId && r.tone === 'working')} />
          ))}
          {plan.rooms.map((room) => {
            const data = rooms.find((r) => r.id === room.id);
            const status = state.rooms.find((r) => r.id === room.id);
            if (!data || data.mode !== 'team' || !status) return null;
            const name = leaderDisplayName(data);
            return (
              <OfficeBot key={`lead:${room.id}`} id={`lead:${room.id}`} name={name} label={tr('{name}, al frente de {room}', { name, room: data.name })} avatar={leaderAvatar(data)}
                mood={globalPaused && status.tone === 'idle' ? 'paused' : status.leaderMood} signal={null} ack={false} spot={room.lead} sorted={sorted} still={still}
                open={card?.kind === 'room' && card.id === room.id} onPick={(_, anchor) => pickRoom(room.id, anchor)} />
            );
          })}
          {state.places.map((place) => {
            const found = summaryOf.get(place.botId)!;
            const line = headerStatusLine(found, live[place.botId]) ?? (globalPaused ? tr('En pausa') : tr('Libre'));
            return (
              <OfficeBot key={place.botId} id={place.botId} name={found.bot.name} label={`${found.bot.name}. ${line}`} avatar={found.bot.avatar} mood={place.mood} signal={place.signal}
                ack={Date.now() - (lastAckAt[place.botId] ?? 0) < ACK_MS} spot={spotFor(plan, place, rooms)} sorted={sorted} still={still}
                open={card?.kind === 'bot' && card.id === place.botId} onPick={pickBot} />
            );
          })}
          {plan.rooms.map((room) => {
            const data = rooms.find((r) => r.id === room.id);
            const status = state.rooms.find((r) => r.id === room.id);
            if (!data || !status) return null;
            const p = project(room.x + room.w / 2, room.y, plan.wall + 0.12);
            return (
              <div key={room.id} className="of-room" data-label data-tone={status.tone} style={{ left: p.x, top: p.y, '--accent-room': ACCENT[room.accent] } as CSSProperties}>
                <button type="button" className="of-room-btn" data-spot aria-haspopup="dialog" aria-expanded={card?.kind === 'room' && card.id === room.id}
                  aria-label={tr('Sala {name}', { name: data.name })} onClick={(event) => pickRoom(room.id, event.currentTarget)}>
                  <i aria-hidden /><span>{data.name}</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="office-top">
        <button type="button" className="btn-icon office-back" aria-label={tr('Volver a la lista')} onClick={onBack}><ChevronLeft size={18} aria-hidden /></button>
        <div className="office-pill" role="status">
          {summary.length ? summary.map((text, i) => <span key={i} data-on={i === 0 && counts.working > 0 ? '' : undefined}>{text}</span>) : <span>{globalPaused ? tr('Todos en pausa') : tr('Todo tranquilo')}</span>}
          {counts.needsYou > 0 && <button type="button" onClick={visitNeeding}>{counts.needsYou === 1 ? tr('1 te necesita') : tr('{n} te necesitan', { n: counts.needsYou })}</button>}
        </div>
      </div>
      <div className="office-zoom" role="group" aria-label={tr('Zoom')}>
        <button type="button" className="btn-icon" aria-label={tr('Alejar')} onClick={() => camera.zoom(-1)}><Minus size={16} aria-hidden /></button>
        <button type="button" className="btn-icon" aria-label={tr('Acercar')} onClick={() => camera.zoom(1)}><Plus size={16} aria-hidden /></button>
        <button type="button" className="office-center" onClick={() => camera.fit()}><Maximize size={14} aria-hidden /> {tr('Centrar')}</button>
      </div>

      <Popover open={!!(cardBot || cardRoom)} onClose={close} anchor={card?.anchor ?? null} point={card?.point} width={312} role="dialog" className="of-pop"
        ariaLabel={cardBot?.bot.name ?? cardRoom?.name}>
        {cardBot && <BotCard key={cardBot.bot.id} summary={cardBot} place={placeOf.get(cardBot.bot.id)!} room={rooms.find((r) => r.id === placeOf.get(cardBot.bot.id)!.roomId)} onChat={() => onPickBot(cardBot.bot.id)} onClose={close} />}
        {cardRoom && <RoomCard key={cardRoom.id} room={cardRoom} run={runs[cardRoom.id]} bots={bots} onOpen={() => onPickRoom(cardRoom.id)} onClose={close} />}
      </Popover>
    </section>
  );
}

/** Suelo de cada sala: es también su zona de clic. Con el ratón basta; el teclado usa el rótulo. */
function RoomFloors({ plans, status, onPick }: { plans: readonly RoomPlan[]; status: readonly RoomStatus[]; onPick: (id: string, anchor: HTMLElement, point: { x: number; y: number }) => void }) {
  return (
    <svg className="of-floors" aria-hidden="true">
      {plans.map((room) => {
        const { x, y, w, d } = room;
        return <path key={room.id} className="of-floor" data-tone={status.find((s) => s.id === room.id)?.tone} style={{ '--accent-room': ACCENT[room.accent] } as CSSProperties}
          d={path([[x, y, 0], [x + w, y, 0], [x + w, y + d, 0], [x, y + d, 0]] as Vec3[])}
          onClick={(event) => onPick(room.id, event.currentTarget.ownerSVGElement as unknown as HTMLElement, { x: event.clientX, y: event.clientY })} />;
      })}
    </svg>
  );
}
