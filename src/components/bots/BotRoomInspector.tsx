import { ArrowUpRight, Check, FileText, List, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { useMemo, useState, type CSSProperties } from 'react';
import { botsApi, type Bot, type BotRoom, type BotRoomThread } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { isPreviewableArtifact } from '../../lib/bots/present';
import { fmtTime } from '../../lib/format';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { confirmDialog } from '../ui/Dialog';
import { AvatarStack } from './BotRoomThread';
import { Buddy } from './Buddy';

type RoomInspectorTab = 'members' | 'activity' | 'files';

export function BotRoomInspector({
  room,
  roomThread,
  allBots,
  onJumpToBot,
  onOpenArtifact,
  onDeleted,
  onClose,
}: {
  room: BotRoom;
  roomThread: BotRoomThread | null;
  allBots: readonly Bot[];
  onJumpToBot: (botId: string) => void;
  onOpenArtifact: (botId: string, path: string) => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  useTr();
  const act = useBots((s) => s.act);
  const [tab, setTab] = useState<RoomInspectorTab>('members');
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(room.name);
  const [busy, setBusy] = useState(false);

  const botById = useMemo(() => new Map(allBots.map((b) => [b.id, b])), [allBots]);
  const members = useMemo(
    () => room.memberIds.map((id) => botById.get(id)).filter((b): b is Bot => !!b),
    [room.memberIds, botById],
  );
  const available = useMemo(
    () => allBots.filter((b) => !room.memberIds.includes(b.id)),
    [allBots, room.memberIds],
  );
  const sharedFiles = useMemo(() => {
    const out: Array<{ key: string; botId: string; botName: string; path: string; createdAt: number }> = [];
    const seen = new Set<string>();
    for (const msg of roomThread?.messages ?? []) {
      for (const art of msg.artifacts) {
        const key = `${art.botId}:${art.path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          key,
          botId: art.botId,
          botName: botById.get(art.botId)?.name ?? tr('Bot'),
          path: art.path,
          createdAt: msg.createdAt,
        });
      }
    }
    return out.reverse();
  }, [roomThread, botById]);

  const saveName = async () => {
    const clean = nameDraft.trim();
    if (!clean || clean === room.name) {
      setRenaming(false);
      setNameDraft(room.name);
      return;
    }
    setBusy(true);
    await act(async () => {
      await botsApi.updateRoom(room.id, clean, room.memberIds);
      await useBots.getState().load();
      await useBots.getState().loadRoomThread();
    });
    setBusy(false);
    setRenaming(false);
  };

  const updateMembers = async (nextIds: string[]) => {
    if (busy || nextIds.length < 2 || nextIds.length > 5) return;
    setBusy(true);
    await act(async () => {
      await botsApi.updateRoom(room.id, room.name, nextIds);
      await useBots.getState().load();
      await useBots.getState().loadRoomThread();
    });
    setBusy(false);
  };

  const removeRoom = async () => {
    const ok = await confirmDialog({
      title: tr('¿Eliminar la sala «{name}»?', { name: room.name }),
      body: tr('Se borra el historial de esta sala. Los bots y sus conversaciones individuales se conservan intactos.'),
      confirmLabel: tr('Eliminar sala'),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    const done = await act(async () => {
      await botsApi.deleteRoom(room.id);
      await useBots.getState().load();
    });
    setBusy(false);
    if (done) onDeleted();
  };

  return (
    <aside className="bi surface-panel" aria-label={tr('Ficha de la sala {name}', { name: room.name })}>
      <header className="bi-head">
        <button type="button" className="btn-icon bi-close" aria-label={tr('Cerrar ficha')} onClick={onClose}>
          <X size={15} aria-hidden />
        </button>

        <div className="room-inspector-stack">
          <AvatarStack bots={members} size={42} max={5} />
        </div>

        {renaming ? (
          <form
            className="room-rename-form"
            onSubmit={(event) => { event.preventDefault(); void saveName(); }}
          >
            <input
              className="input"
              maxLength={60}
              aria-label={tr('Nombre de la sala')}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
            />
            <button type="submit" className="btn-icon" disabled={busy} aria-label={tr('Guardar')}>
              <Check size={13} aria-hidden />
            </button>
          </form>
        ) : (
          <div className="room-inspector-title">
            <h2 className="bi-name">{room.name}</h2>
            <button
              type="button"
              className="btn-icon"
              aria-label={tr('Renombrar sala')}
              onClick={() => { setNameDraft(room.name); setRenaming(true); }}
            >
              <Pencil size={12} aria-hidden />
            </button>
          </div>
        )}
        <span className="bi-status" data-tone="online">
          {tr('{n} bots en la sala', { n: members.length })}
        </span>

        <div className="bi-seg" role="tablist" aria-label={tr('Secciones de la sala')}>
          {([
            { value: 'members' as const, label: tr('Miembros'), icon: <Users size={15} aria-hidden /> },
            { value: 'activity' as const, label: tr('Actividad'), icon: <List size={15} aria-hidden /> },
            { value: 'files' as const, label: tr('Archivos'), icon: <FileText size={15} aria-hidden /> },
          ]).map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={tab === opt.value}
              aria-label={opt.label}
              data-active={tab === opt.value || undefined}
              className="bi-seg-btn"
              onClick={() => setTab(opt.value)}
            >
              <span className="bi-seg-ico">{opt.icon}</span>
            </button>
          ))}
        </div>
      </header>

      <div className="bi-body">
        {tab === 'members' && (
          <div className="bi-stack">
            <section className="bi-card">
              <div className="bi-card-head">
                <span className="bi-card-kicker">{tr('Miembros ({n}/5)', { n: members.length })}</span>
              </div>
              <ul className="room-member-list">
                {members.map((bot) => (
                  <li key={bot.id} className="room-member-row" style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}>
                    <button
                      type="button"
                      className="room-member-jump"
                      onClick={() => onJumpToBot(bot.id)}
                    >
                      <span className="room-member-avatar">
                        <Buddy avatar={bot.avatar} variant="avatar" size={26} mood="idle" still />
                      </span>
                      <span className="room-member-copy">
                        <strong>{bot.name}</strong>
                        <small>{bot.role || tr('Bot')}</small>
                      </span>
                      <ArrowUpRight size={12} aria-hidden />
                    </button>
                    {members.length > 2 && (
                      <button
                        type="button"
                        className="btn-icon"
                        disabled={busy}
                        aria-label={tr('Quitar a {name} de la sala', { name: bot.name })}
                        onClick={() => void updateMembers(room.memberIds.filter((id) => id !== bot.id))}
                      >
                        <X size={12} aria-hidden />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            {available.length > 0 && members.length < 5 && (
              <section className="bi-card">
                <div className="bi-card-head">
                  <span className="bi-card-kicker">{tr('Añadir bot')}</span>
                </div>
                <ul className="room-member-list">
                  {available.map((bot) => (
                    <li key={bot.id} className="room-member-row" style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}>
                      <span className="room-member-avatar">
                        <Buddy avatar={bot.avatar} variant="avatar" size={24} mood="idle" still />
                      </span>
                      <span className="room-member-copy">
                        <strong>{bot.name}</strong>
                        <small>{bot.role || tr('Bot')}</small>
                      </span>
                      <button
                        type="button"
                        className="btn-icon"
                        disabled={busy}
                        aria-label={tr('Añadir a {name} a la sala', { name: bot.name })}
                        onClick={() => void updateMembers([...room.memberIds, bot.id])}
                      >
                        <Plus size={13} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <button type="button" className="btn btn-danger bi-adjust-btn" disabled={busy} onClick={() => void removeRoom()}>
              <Trash2 size={13} aria-hidden /> {tr('Eliminar sala')}
            </button>
          </div>
        )}

        {tab === 'activity' && (
          <div className="bi-stack">
            {(roomThread?.delegations.length ?? 0) === 0 ? (
              <div className="bi-empty-state">
                <span className="bi-empty-ico" aria-hidden><List size={18} /></span>
                <p>{tr('Sin relevos todavía.')}</p>
                <small>{tr('Aquí aparecerán las delegaciones entre bots de esta sala.')}</small>
              </div>
            ) : (
              <ul className="bi-act-list">
                {(roomThread?.delegations ?? []).slice().reverse().map((del) => {
                  const fromName = botById.get(del.fromBotId)?.name ?? tr('Bot');
                  const toName = botById.get(del.toBotId)?.name ?? tr('Bot');
                  return (
                    <li key={del.id} className="bi-act-row" data-state={del.status}>
                      <div className="bi-act-content">
                        <div className="bi-act-top">
                          <strong className="bi-act-title">{fromName} → {toName}</strong>
                          <time className="bi-act-time">{fmtTime(del.createdAt)}</time>
                        </div>
                        <p className="bi-act-desc">{del.resultSummary || del.brief}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {tab === 'files' && (
          <div className="bi-stack">
            {!sharedFiles.length ? (
              <div className="bi-empty-state">
                <span className="bi-empty-ico" aria-hidden><FileText size={18} /></span>
                <p>{tr('Sin archivos en la sala.')}</p>
                <small>{tr('Los entregables que generen los bots en esta sala aparecerán aquí.')}</small>
              </div>
            ) : (
              <ul className="bi-act-list">
                {sharedFiles.map((file) => {
                  const name = file.path.split('/').pop() ?? file.path;
                  return (
                    <li key={file.key}>
                      <button
                        type="button"
                        className="bi-act-row room-file-row"
                        onClick={() => (isPreviewableArtifact(file.path)
                          ? onOpenArtifact(file.botId, file.path)
                          : void act(() => botsApi.reveal(file.botId, file.path)))}
                      >
                        <span className="bi-act-ico" aria-hidden><FileText size={13} /></span>
                        <span className="bi-act-content">
                          <span className="bi-act-top">
                            <strong className="bi-act-title">{name}</strong>
                            <time className="bi-act-time">{fmtTime(file.createdAt)}</time>
                          </span>
                          <span className="bi-act-desc">{file.botName} · {file.path}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
