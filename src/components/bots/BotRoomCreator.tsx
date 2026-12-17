import { Check } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { botsApi, type Bot } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { useBots } from '../../state/bots';
import { tr } from '../../i18n';
import { BotDialog } from './BotDialog';
import { Buddy } from './Buddy';

const MIN_MEMBERS = 2;
const MAX_MEMBERS = 5;

/** Modal compacto «Nueva sala» sin scroll: nombre + selección rápida con clic (mín. 2, máx. 5). */
export function BotRoomCreator({
  bots,
  onCreated,
  onClose,
}: {
  bots: readonly Bot[];
  onCreated: (roomId: string) => void;
  onClose: () => void;
}) {
  const act = useBots((s) => s.act);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>(() => bots.slice(0, Math.min(2, bots.length)).map((b) => b.id));
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) => {
    setPicked((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_MEMBERS) return prev;
      return [...prev, id];
    });
  };

  const valid = name.trim().length > 0 && picked.length >= MIN_MEMBERS && picked.length <= MAX_MEMBERS;

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    let createdId: string | null = null;
    const ok = await act(async () => {
      const room = await botsApi.createRoom(name.trim(), picked);
      createdId = room.id;
      await useBots.getState().load();
    });
    setBusy(false);
    if (ok && createdId) {
      onCreated(createdId);
      onClose();
    }
  };

  return (
    <BotDialog
      title={tr('Nueva sala')}
      width={460}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>{tr('Cancelar')}</button>
          <button type="submit" className="btn btn-primary" disabled={!valid || busy}>
            {tr('Crear sala')}
          </button>
        </>
      )}
    >
      <div className="room-creator">
        <label className="bot-field">
          <span className="bot-label">{tr('Nombre de la sala')}</span>
          <input
            className="input"
            data-autofocus
            maxLength={60}
            placeholder={tr('Ej. Equipo de producto, Revisión técnica…')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>

        <div className="bot-field">
          <div className="room-picker-head">
            <span className="bot-label">{tr('Bots en la sala')}</span>
            <small>{tr('{n} seleccionados (mín. {min}, máx. {max})', { n: picked.length, min: MIN_MEMBERS, max: MAX_MEMBERS })}</small>
          </div>
          <div className="room-picker-grid" role="group" aria-label={tr('Seleccionar bots para la sala')}>
            {bots.map((bot) => {
              const selected = picked.includes(bot.id);
              const disabled = !selected && picked.length >= MAX_MEMBERS;
              return (
                <button
                  key={bot.id}
                  type="button"
                  className="room-pick-chip"
                  data-selected={selected || undefined}
                  disabled={disabled}
                  aria-pressed={selected}
                  style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
                  onClick={() => toggle(bot.id)}
                >
                  <span className="room-pick-avatar">
                    <Buddy avatar={bot.avatar} variant="avatar" size={26} mood="idle" still />
                  </span>
                  <span className="room-pick-copy">
                    <strong>{bot.name}</strong>
                    {bot.role && <small>{bot.role}</small>}
                  </span>
                  <span className="room-pick-check" aria-hidden>
                    {selected && <Check size={12} />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </BotDialog>
  );
}
