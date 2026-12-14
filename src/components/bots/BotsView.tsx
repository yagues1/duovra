import { Plus, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { botsApi, type Bot, type BotSummary } from '../../lib/bots/api';
import { botLine, botMoment, type BotMoment } from '../../lib/bots/present';
import { fmtShortRelative } from '../../lib/format';
import { useLayout } from '../../hooks/useLayout';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { BotCreator } from './BotCreator';
import { BotDialog } from './BotDialog';
import { BotInspector } from './BotInspector';
import { BotThread, moodOf } from './BotThread';
import { Buddy } from './Buddy';

/** Por debajo de este ancho los detalles se abren como cajón sobre la conversación. */
const INSPECTOR_INLINE = 1180;
const TEAM: { moments: BotMoment[]; label: () => string }[] = [
  { moments: ['needs'], label: () => tr('Te necesitan') },
  { moments: ['working', 'waiting'], label: () => tr('Trabajando') },
  { moments: ['free', 'paused'], label: () => tr('Libres') },
];

export function BotsView() {
  useTr();
  const loaded = useBots((s) => s.loaded);
  const error = useBots((s) => s.error);
  const bots = useBots((s) => s.bots);
  const live = useBots((s) => s.live);
  const selected = useBots((s) => s.selected);
  const select = useBots((s) => s.select);
  const inline = useLayout().vw >= INSPECTOR_INLINE;
  const [inspector, setInspector] = useState(inline);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Bot | null>(null);
  const [deleting, setDeleting] = useState<Bot | null>(null);
  const [pane, setPane] = useState<'team' | 'thread'>('team');
  const current = bots.find((b) => b.bot.id === selected);

  useEffect(() => { setInspector(inline); }, [inline]);
  useEffect(() => {
    const { load, loadThread } = useBots.getState();
    void load();
    void loadThread();
  }, []);
  // Siempre hay una conversación abierta: quien te necesita, quien trabaja o el primero del equipo.
  useEffect(() => {
    if (selected || !bots.length) return;
    select(TEAM.flatMap(({ moments }) => bots.filter((b) => moments.includes(botMoment(b, live[b.bot.id]))))[0].bot.id);
  }, [selected, bots, live, select]);

  const creator = (creating || editing) && <BotCreator bot={editing ?? undefined} onClose={() => { setCreating(false); setEditing(null); }} />;

  if (!bots.length) {
    return (
      <div className="bots-none surface-panel">
        {loaded && error && <div className="bt-empty">
          <h1>{tr('No se pudieron cargar los bots')}</h1>
          <p className="selectable">{error}</p>
          <button type="button" className="btn" onClick={() => void useBots.getState().load()}>{tr('Reintentar')}</button>
        </div>}
        {loaded && !error && <div className="bt-empty">
          <div className="bots-trio" aria-hidden>
            <Buddy avatar={{ shape: 'pebble', color: 'lagoon', detail: 'freckles' }} size={72} />
            <Buddy avatar={{ shape: 'arch', color: 'coral', detail: 'antenna' }} size={100} />
            <Buddy avatar={{ shape: 'egg', color: 'jade', detail: 'ears' }} size={72} />
          </div>
          <h1>{tr('Crea tu primer bot')}</h1>
          <p>{tr('Cada bot tiene su encargo, su memoria y su carpeta. Le pides algo, trabaja por su cuenta y te avisa si te necesita.')}</p>
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={14} aria-hidden /> {tr('Crear bot')}</button>
        </div>}
        {creator}
      </div>
    );
  }

  return (
    <div className="bots" data-pane={pane}>
      <TeamColumn onCreate={() => setCreating(true)} onPick={(id) => { select(id); setPane('thread'); }} />
      {current && <BotThread key={current.bot.id} summary={current} live={live[current.bot.id]} inspector={inspector} onInspector={() => setInspector(!inspector)}
        onBack={() => setPane('team')} onEdit={() => setEditing(current.bot)} onDelete={() => setDeleting(current.bot)} />}
      {current && inspector && !inline && <div className="bots-scrim" onClick={() => setInspector(false)} />}
      {current && inspector && <BotInspector summary={current} onEdit={() => setEditing(current.bot)} onClose={() => setInspector(false)} />}
      {creator}
      {deleting && <DeleteBot bot={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}

function TeamColumn({ onCreate, onPick }: { onCreate: () => void; onPick: (id: string) => void }) {
  const bots = useBots((s) => s.bots);
  const live = useBots((s) => s.live);
  const selected = useBots((s) => s.selected);
  const act = useBots((s) => s.act);
  const busy = bots.some((b) => live[b.bot.id] || b.task?.state === 'running' || (b.queued > 0 && b.bot.state === 'active'));
  return (
    <nav className="team surface-panel" aria-label={tr('Equipo')}>
      <header className="team-head">
        <h2>{tr('Equipo')}</h2>
        <button type="button" className="btn-icon" aria-label={tr('Nuevo bot')} onClick={onCreate}><Plus size={16} aria-hidden /></button>
      </header>
      <div className="team-list">
        {TEAM.map(({ moments, label }) => {
          const group = bots.filter((b) => moments.includes(botMoment(b, live[b.bot.id])));
          return group.length > 0 && (
            <section key={moments[0]} aria-label={label()}>
              <h3>{label()}</h3>
              <ul>{group.map((b) => <li key={b.bot.id}><TeamRow summary={b} current={b.bot.id === selected} onPick={onPick} /></li>)}</ul>
            </section>
          );
        })}
      </div>
      {busy && <footer><button type="button" className="btn" onClick={() => void act(() => botsApi.stopAll())}><Square size={12} aria-hidden /> {tr('Detener todos')}</button></footer>}
    </nav>
  );
}

function TeamRow({ summary, current, onPick }: { summary: BotSummary; current: boolean; onPick: (id: string) => void }) {
  const live = useBots((s) => s.live[summary.bot.id]);
  const { bot, last } = summary;
  const moment = botMoment(summary, live);
  return (
    <button type="button" className="team-row" aria-current={current || undefined} data-moment={moment} onClick={() => onPick(bot.id)}>
      <Buddy avatar={bot.avatar} size={36} mood={moodOf(summary, live)} />
      <span className="team-text"><strong>{bot.name}</strong><small>{botLine(summary, live)}</small></span>
      {moment === 'free' && last?.finishedAt && <time>{fmtShortRelative(last.finishedAt)}</time>}
    </button>
  );
}

function DeleteBot({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const act = useBots((s) => s.act);
  const [files, setFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await act(async () => {
      await botsApi.remove(bot.id, files);
      await useBots.getState().load();
    });
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <BotDialog title={tr('¿Eliminar a {name}?', { name: bot.name })} width={430} onClose={onClose} onSubmit={() => void remove()} footer={<>
      <button type="button" className="btn" data-autofocus onClick={onClose}>{tr('Cancelar')}</button>
      <button type="submit" className="btn btn-danger" disabled={busy}>{tr('Eliminar bot')}</button>
    </>}>
      <p className="bot-hint">{tr('Se borran su conversación, su memoria y sus tareas. No se puede deshacer.')}</p>
      <label className="bot-check"><input type="checkbox" checked={files} onChange={(event) => setFiles(event.target.checked)} /> {tr('Borrar también los archivos de su carpeta')}</label>
    </BotDialog>
  );
}
