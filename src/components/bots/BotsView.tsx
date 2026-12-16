import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Bell, BellOff, Pause, Play, Plus, Square } from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { botsApi, type Bot, type BotSummary } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { botMoment, botMood, teamSubtitle, type BotMoment } from '../../lib/bots/present';
import { fmtShortRelative } from '../../lib/format';
import { useLayout } from '../../hooks/useLayout';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { ArtifactViewer } from './ArtifactViewer';
import { BotCreator, type BotConfigTab } from './BotCreator';
import { BotDialog } from './BotDialog';
import { BotInspector, type IdentityView, type InspectorTab } from './BotInspector';
import { BotThread } from './BotThread';
import { Buddy } from './Buddy';

/** Por debajo de este ancho la ficha se abre como cajón sobre la conversación. */
const INSPECTOR_INLINE = 1180;
const MOMENT_ORDER: Record<BotMoment, number> = {
  needs: 0,
  working: 1,
  waiting: 2,
  free: 3,
  paused: 4,
};

export function BotsView() {
  useTr();
  const loaded = useBots((s) => s.loaded);
  const error = useBots((s) => s.error);
  const bots = useBots((s) => s.bots);
  const live = useBots((s) => s.live);
  const selected = useBots((s) => s.selected);
  const select = useBots((s) => s.select);
  const inline = useLayout().vw >= INSPECTOR_INLINE;
  const reduced = useReducedMotion();
  // Cerrado por defecto para que el hilo respire; se abre desde la cabecera flotante del bot.
  const [inspector, setInspector] = useState(false);
  const [inspectorTarget, setInspectorTarget] = useState<{ tab: InspectorTab; identityView?: IdentityView; seq: number }>({ tab: 'activity', seq: 0 });
  const [artifactPath, setArtifactPath] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<{ bot: Bot; tab: BotConfigTab } | null>(null);
  const [deleting, setDeleting] = useState<Bot | null>(null);
  const [pane, setPane] = useState<'team' | 'thread'>('team');
  const current = bots.find((b) => b.bot.id === selected);

  useEffect(() => {
    const { load, loadThread } = useBots.getState();
    void load();
    void loadThread();
  }, []);

  useEffect(() => {
    setArtifactPath(null);
  }, [selected]);

  // Siempre hay una conversación abierta: quien te necesita, quien trabaja o el primero de la lista.
  useEffect(() => {
    if (selected || !bots.length) return;
    const ordered = bots.slice().sort((a, b) => MOMENT_ORDER[botMoment(a, live[a.bot.id])] - MOMENT_ORDER[botMoment(b, live[b.bot.id])]);
    select(ordered[0].bot.id);
  }, [selected, bots, live, select]);

  const openEdit = (bot: Bot, tab: BotConfigTab = 'identity') => setEditing({ bot, tab });
  const openSoul = () => {
    setInspectorTarget((prev) => ({ tab: 'identity', identityView: 'soul', seq: prev.seq + 1 }));
    setInspector(true);
  };
  const creator = (creating || editing) && (
    <BotCreator
      key={editing ? `${editing.bot.id}-${editing.tab}` : 'new'}
      bot={editing?.bot}
      initialTab={editing?.tab ?? 'identity'}
      onClose={() => { setCreating(false); setEditing(null); }}
    />
  );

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
            <Buddy avatar={{ shape: 'pebble', color: 'lagoon', detail: 'freckles' }} variant="full" size={76} mood="idle" />
            <Buddy avatar={{ shape: 'arch', color: 'coral', detail: 'antenna' }} variant="full" size={102} mood="working" />
            <Buddy avatar={{ shape: 'egg', color: 'jade', detail: 'ears' }} variant="full" size={76} mood="idle" />
          </div>
          <h1>{tr('Crea tu primer bot')}</h1>
          <p>{tr('Cada bot tiene su memoria, su estilo y su carpeta de trabajo. Charla con él y déjalo avanzar a su ritmo.')}</p>
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={14} aria-hidden /> {tr('Crear bot')}</button>
        </div>}
        {creator}
      </div>
    );
  }

  return (
    <div className="bots" data-pane={pane}>
      <TeamColumn onCreate={() => setCreating(true)} onPick={(id) => { select(id); setPane('thread'); }} />
      {current && (
        <BotThread
          key={current.bot.id}
          summary={current}
          live={live[current.bot.id]}
          inspector={inspector}
          onInspector={() => setInspector((open) => !open)}
          onOpenSoul={openSoul}
          onOpenArtifact={(path) => setArtifactPath(path)}
          onBack={() => setPane('team')}
          onEdit={() => openEdit(current.bot, 'identity')}
          onDelete={() => setDeleting(current.bot)}
        />
      )}
      <AnimatePresence initial={false}>
        {current && inspector && !inline && (
          <motion.div
            key="bots-scrim"
            className="bots-scrim"
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.18 }}
            onClick={() => setInspector(false)}
          />
        )}
        {current && inspector && (
          <motion.div
            key="bots-inspector-wrap"
            className="bi-shell"
            data-overlay={!inline || undefined}
            initial={reduced ? false : inline ? { width: 0, opacity: 0 } : { x: 32, opacity: 0 }}
            animate={inline ? { width: 332, opacity: 1 } : { x: 0, opacity: 1 }}
            exit={reduced ? { opacity: 0 } : inline ? { width: 0, opacity: 0 } : { x: 32, opacity: 0 }}
            transition={reduced ? { duration: 0 } : { type: 'spring', bounce: 0, duration: 0.28 }}
          >
            <BotInspector
              key={`${current.bot.id}-${inspectorTarget.seq}`}
              summary={current}
              live={live[current.bot.id]}
              initialTab={inspectorTarget.tab}
              initialIdentityView={inspectorTarget.identityView}
              onOpenArtifact={(path) => setArtifactPath(path)}
              onEdit={(tab) => openEdit(current.bot, tab ?? 'identity')}
              onClose={() => setInspector(false)}
            />
          </motion.div>
        )}
      </AnimatePresence>
      {current && artifactPath && (
        <ArtifactViewer
          botId={current.bot.id}
          path={artifactPath}
          workDir={current.workDir}
          onClose={() => setArtifactPath(null)}
        />
      )}
      {creator}
      {deleting && <DeleteBot bot={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}

function TeamColumn({ onCreate, onPick }: { onCreate: () => void; onPick: (id: string) => void }) {
  const bots = useBots((s) => s.bots);
  const live = useBots((s) => s.live);
  const selected = useBots((s) => s.selected);
  const globalPaused = useBots((s) => s.globalPaused);
  const notificationsEnabled = useBots((s) => s.notificationsEnabled);
  const setGlobalPaused = useBots((s) => s.setGlobalPaused);
  const setNotificationsEnabled = useBots((s) => s.setNotificationsEnabled);
  const act = useBots((s) => s.act);
  const [pausing, setPausing] = useState(false);
  const busy = bots.some((b) => live[b.bot.id] || b.task?.state === 'running' || (b.queued > 0 && b.bot.state === 'active'));
  const ordered = useMemo(
    () => bots.slice().sort((a, b) => MOMENT_ORDER[botMoment(a, live[a.bot.id])] - MOMENT_ORDER[botMoment(b, live[b.bot.id])]),
    [bots, live],
  );

  const toggleGlobal = async () => {
    if (pausing) return;
    setPausing(true);
    await setGlobalPaused(!globalPaused);
    setPausing(false);
  };

  return (
    <nav className="team surface-panel" aria-label={tr('Bots')}>
      <header className="team-head">
        <h2>{tr('Bots')}</h2>
        <div className="team-head-actions">
          <button
            type="button"
            className="btn-icon team-head-btn"
            aria-pressed={notificationsEnabled}
            aria-label={notificationsEnabled ? tr('Silenciar avisos de Bots') : tr('Activar avisos de Bots')}
            onClick={() => void setNotificationsEnabled(!notificationsEnabled)}
          >
            {notificationsEnabled ? <Bell size={14} aria-hidden /> : <BellOff size={14} aria-hidden />}
          </button>
          <button
            type="button"
            className="btn-icon team-head-btn team-global-pause"
            data-paused={globalPaused || undefined}
            disabled={pausing}
            aria-pressed={globalPaused}
            aria-label={globalPaused ? tr('Reanudar todos los bots y rutinas') : tr('Pausar todos los bots y rutinas')}
            onClick={() => void toggleGlobal()}
          >
            {globalPaused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
          </button>
          <button type="button" className="btn-icon team-new" aria-label={tr('Nuevo bot')} onClick={onCreate}>
            <Plus size={16} aria-hidden />
          </button>
        </div>
      </header>
      {globalPaused && (
        <div className="team-pause-banner" role="status">
          <span>{tr('Autonomía en pausa')}</span>
          <button type="button" className="btn-link" disabled={pausing} onClick={() => void toggleGlobal()}>
            {tr('Reanudar')}
          </button>
        </div>
      )}
      <div className="team-list">
        <ul>
          {ordered.map((b) => (
            <li key={b.bot.id}>
              <TeamRow summary={b} current={b.bot.id === selected} onPick={onPick} />
            </li>
          ))}
        </ul>
      </div>
      {busy && !globalPaused && (
        <footer>
          <button type="button" className="btn" onClick={() => void act(() => botsApi.stopAll())}>
            <Square size={12} aria-hidden /> {tr('Detener todos')}
          </button>
        </footer>
      )}
    </nav>
  );
}

function TeamRow({ summary, current, onPick }: { summary: BotSummary; current: boolean; onPick: (id: string) => void }) {
  const live = useBots((s) => s.live[summary.bot.id]);
  const act = useBots((s) => s.act);
  const [toggling, setToggling] = useState(false);
  const { bot, last } = summary;
  const moment = botMoment(summary, live);
  const mood = botMood(summary, live);
  const paused = bot.state === 'paused';
  const subtitle = teamSubtitle(summary, live);

  const toggle = () => {
    if (toggling) return;
    setToggling(true);
    void act(() => (paused ? botsApi.resume(bot.id) : botsApi.stop(bot.id))).finally(() => setToggling(false));
  };

  return (
    <div
      className="team-item"
      data-moment={moment}
      data-mood={mood}
      data-current={current || undefined}
      style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
    >
      <button type="button" className="team-row" aria-current={current || undefined} onClick={() => onPick(bot.id)}>
        <span className="team-avatar">
          <span className="team-avatar-clip">
            <Buddy avatar={bot.avatar} variant="avatar" size={36} mood={mood} />
          </span>
          <span className="team-dot" aria-hidden />
        </span>
        <span className="team-text">
          <span className="team-title">
            <strong>{bot.name}</strong>
            {summary.queued > 0 && <span className="team-badge" aria-label={tr('{n} en cola', { n: summary.queued })}>+{summary.queued}</span>}
          </span>
          <small>{subtitle}</small>
        </span>
        {moment === 'needs'
          ? <span className="team-need-dot" aria-hidden />
          : moment === 'free' && last?.finishedAt && <time>{fmtShortRelative(last.finishedAt)}</time>}
      </button>
      <button
        type="button"
        className="btn-icon team-quick"
        disabled={toggling}
        aria-label={paused ? tr('Reanudar a {name}', { name: bot.name }) : tr('Pausar a {name}', { name: bot.name })}
        onClick={toggle}
      >
        {paused ? <Play size={12} aria-hidden /> : <Pause size={12} aria-hidden />}
      </button>
    </div>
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
