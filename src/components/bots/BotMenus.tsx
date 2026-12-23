import { MessageSquare, Pencil, Play, RotateCcw, SlidersHorizontal, Square, Trash2 } from 'lucide-react';
import type { MouseEvent } from 'react';
import { botsApi, type Bot, type BotRoom, type BotSummary } from '../../lib/bots/api';
import { canContinue, humanError, isBusy } from '../../lib/bots/present';
import { useBots } from '../../state/bots';
import { tr } from '../../i18n';
import { confirmDialog } from '../ui/Dialog';
import { MenuItem, MenuSeparator } from '../ui/Popover';

/** Dónde abrir el menú `...` de una fila: su botón o, con clic derecho, el puntero. */
export interface MenuTarget {
  anchor: HTMLButtonElement;
  point?: { x: number; y: number };
}

/** Clic derecho en una fila: el mismo menú que su botón `...`. */
export function openRowMenu(event: MouseEvent<HTMLElement>, onMenu: (target: MenuTarget) => void) {
  event.preventDefault();
  const anchor = event.currentTarget.querySelector<HTMLButtonElement>('.team-more');
  if (anchor) onMenu({ anchor, point: event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined });
}

async function resetBot(bot: Bot) {
  const ok = await confirmDialog({
    title: tr('¿Empezar de cero con {name}?', { name: bot.name }),
    body: tr('Deja de tener en cuenta la conversación anterior, pero conserva su perfil, su memoria y sus archivos. Los mensajes siguen a la vista.'),
    confirmLabel: tr('Empezar de cero'),
  });
  if (ok) void useBots.getState().act(() => botsApi.resetContext(bot.id));
}

/** Pide confirmación y elimina la sala. `false` si se cancela o no se pudo. */
export async function deleteRoom(room: BotRoom): Promise<boolean> {
  const ok = await confirmDialog({
    title: tr('¿Eliminar la sala «{name}»?', { name: room.name }),
    body: tr('Se borra el historial de esta sala. Los bots y sus conversaciones individuales se conservan intactos.'),
    confirmLabel: tr('Eliminar sala'),
    danger: true,
  });
  return ok && useBots.getState().act(async () => {
    await botsApi.deleteRoom(room.id);
    await useBots.getState().load();
  });
}

/** Para lo que haya en marcha en la sala: el encargo del equipo y cualquier bot que siga respondiendo en ella. */
function stopRoom(room: BotRoom) {
  void useBots.getState().act(async () => {
    if (room.mode === 'team') await botsApi.stopRoomTeamRun(room.id);
    const { live } = useBots.getState();
    for (const botId of room.memberIds) if (live[botId]?.roomId === room.id) await botsApi.stop(botId);
    await useBots.getState().loadRoomThread();
    await useBots.getState().load();
  });
}

/** Acciones de un bot: las mismas en su fila y en su conversación. Lo habitual arriba y borrar al final. */
export function BotMenuItems({ summary, onOpen, onEdit, onDelete, onClose }: {
  summary: BotSummary;
  /** Solo en la lista: dentro de la conversación ya está abierto. */
  onOpen?: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { bot, task } = summary;
  const live = useBots((s) => s.live[bot.id]);
  const act = useBots((s) => s.act);
  const busy = isBusy(summary, live);
  const pick = (action: () => void) => () => { onClose(); action(); };
  return (
    <>
      {onOpen && <MenuItem icon={<MessageSquare size={14} />} label={tr('Abrir')} onSelect={pick(onOpen)} />}
      <MenuItem icon={<Pencil size={14} />} label={tr('Editar')} onSelect={pick(onEdit)} />
      {busy
        ? <MenuItem icon={<Square size={13} />} label={tr('Detener')} onSelect={pick(() => void act(() => botsApi.stop(bot.id)))} />
        : task && canContinue(task, live) && (
          <MenuItem
            icon={<Play size={14} />}
            label={task.state === 'review' && humanError(task) ? tr('Reintentar') : tr('Continuar')}
            onSelect={pick(() => void act(() => botsApi.proceed(bot.id)))}
          />
        )}
      <MenuItem icon={<RotateCcw size={14} />} label={tr('Empezar de cero')} disabled={busy} onSelect={pick(() => void resetBot(bot))} />
      <MenuSeparator />
      <MenuItem icon={<Trash2 size={14} />} label={tr('Eliminar bot')} danger disabled={busy} onSelect={pick(onDelete)} />
    </>
  );
}

/** Acciones de una sala, en el mismo orden que las de un bot. */
export function RoomMenuItems({ room, onOpen, onManage, onDeleted, onClose }: {
  room: BotRoom;
  onOpen: () => void;
  onManage: () => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const working = useBots((s) => {
    const run = s.roomThread?.room.id === room.id ? s.roomThread.teamRun : null;
    return run?.state === 'running' || run?.state === 'paused'
      || (s.selectedRoom === room.id && !!s.leaderLive)
      || Object.values(s.live).some((turn) => turn.roomId === room.id);
  });
  const pick = (action: () => void) => () => { onClose(); action(); };
  return (
    <>
      <MenuItem icon={<MessageSquare size={14} />} label={tr('Abrir')} onSelect={pick(onOpen)} />
      <MenuItem icon={<SlidersHorizontal size={14} />} label={tr('Gestionar')} onSelect={pick(onManage)} />
      {working && <MenuItem icon={<Square size={13} />} label={tr('Detener')} onSelect={pick(() => stopRoom(room))} />}
      <MenuSeparator />
      <MenuItem icon={<Trash2 size={14} />} label={tr('Eliminar sala')} danger
        onSelect={pick(() => void deleteRoom(room).then((done) => { if (done) onDeleted(); }))} />
    </>
  );
}
