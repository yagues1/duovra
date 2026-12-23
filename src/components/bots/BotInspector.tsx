import {
  AlertCircle,
  ArrowLeft,
  Brain,
  CalendarClock,
  Check,
  ChevronRight,
  Clock,
  FileText,
  FolderOpen,
  List,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  UserRound,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import {
  botsApi,
  DEFAULT_CAPABILITIES,
  type BotCapabilities,
  type BotFile,
  type BotLive,
  type BotModel,
  type BotQuota,
  type BotRoutine,
  type BotRoutineInput,
  type BotSummary,
  type BotTask,
  type RoutineKind,
} from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import {
  botMood,
  fallbackModeLabel,
  inspectorStatus,
  isolationLines,
  isPreviewableArtifact,
  levelName,
  nextRunLabel,
  routineScheduleLabel,
  taskLine,
} from '../../lib/bots/present';
import type { Memory } from '../../lib/context';
import { AGENT_NAME, basename, fmtRelative, fmtTime } from '../../lib/format';
import { errorText } from '../../lib/ipc';
import { SPRING } from '../../lib/motion';
import { useBots } from '../../state/bots';
import { fmt, tr, useTr } from '../../i18n';
import { segmentedTarget } from '../ui/Controls';
import { confirmDialog } from '../ui/Dialog';
import { type BotConfigTab } from './BotCreator';
import { Buddy } from './Buddy';
import { Advanced, BotSwitch, CapabilitiesField, inputOf, IntervalInput, ModelField, modelLabel, useBotModels } from './fields';

export type InspectorTab = 'profile' | 'routines' | 'activity';
export type IdentityView = 'overview' | 'soul' | 'memory' | 'files';

const EMPTY_ROUTINES: BotRoutine[] = [];
const EMPTY_MEMORIES: Memory[] = [];

interface DayGroup {
  key: 'today' | 'yesterday' | 'earlier';
  label: string;
  tasks: BotTask[];
}

function dayBucket(ts: number, now: Date): 'today' | 'yesterday' | 'earlier' {
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return 'today';
  const startYesterday = startToday - 86_400_000;
  if (ts >= startYesterday) return 'yesterday';
  return 'earlier';
}

function groupTasksByDay(tasks: readonly BotTask[], now = new Date()): DayGroup[] {
  const buckets: Record<'today' | 'yesterday' | 'earlier', BotTask[]> = { today: [], yesterday: [], earlier: [] };
  const ordered = tasks.slice().sort((a, b) => (b.finishedAt ?? b.startedAt ?? b.createdAt) - (a.finishedAt ?? a.startedAt ?? a.createdAt));
  for (const t of ordered) {
    const ts = t.finishedAt ?? t.startedAt ?? t.createdAt;
    buckets[dayBucket(ts, now)].push(t);
  }
  const out: DayGroup[] = [];
  if (buckets.today.length) out.push({ key: 'today', label: tr('Hoy'), tasks: buckets.today });
  if (buckets.yesterday.length) out.push({ key: 'yesterday', label: tr('Ayer'), tasks: buckets.yesterday });
  if (buckets.earlier.length) out.push({ key: 'earlier', label: tr('Anteriores'), tasks: buckets.earlier });
  return out;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const mega = bytes >= 1024 ** 2;
  return `${fmt.number(bytes / (mega ? 1024 ** 2 : 1024), { maximumFractionDigits: mega ? 1 : 0 })} ${mega ? 'MB' : 'KB'}`;
}

function splitFilePath(rel: string): { dir: string | null; name: string } {
  const at = rel.lastIndexOf('/');
  return at < 0 ? { dir: null, name: rel } : { dir: rel.slice(0, at), name: rel.slice(at + 1) };
}

function formatShortDate(ts?: number | null): string {
  if (!ts) return tr('Sin cambios');
  return fmt.date(ts, { day: 'numeric', month: 'short' });
}

export function BotInspector({
  summary,
  live,
  routines,
  initialTab = 'profile',
  initialIdentityView = 'overview',
  onOpenArtifact,
  onEdit,
  onClose,
}: {
  summary: BotSummary;
  live?: BotLive;
  routines?: BotRoutine[];
  initialTab?: InspectorTab;
  initialIdentityView?: IdentityView;
  onOpenArtifact?: (path: string) => void;
  onEdit: (tab?: BotConfigTab) => void;
  onClose: () => void;
}) {
  useTr();
  const [tab, setTab] = useState<InspectorTab>(initialTab);
  const [identityView, setIdentityView] = useState<IdentityView>(initialIdentityView);
  const { bot } = summary;
  const mood = botMood(summary, live);
  const status = inspectorStatus(summary, live);

  useEffect(() => {
    setIdentityView(tab === 'profile' ? initialIdentityView : 'overview');
  }, [bot.id, tab, initialIdentityView]);

  return (
    <aside
      className="bi surface-panel"
      aria-label={tr('Ficha de {name}', { name: bot.name })}
      style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
    >
      <header className="bi-head">
        <div className="bi-head-main">
          <span className="bi-avatar-ring">
            <Buddy avatar={bot.avatar} variant="avatar" size={46} mood={mood} />
          </span>
          <div className="bi-head-copy">
            <h2 className="bi-name">{bot.name}</h2>
            <span className="bi-status" data-tone={status.tone}>
              <span className="bi-status-dot" aria-hidden />
              {status.label}
            </span>
          </div>
          <button type="button" className="btn-icon" aria-label={tr('Editar a {name}', { name: bot.name })} onClick={() => onEdit('identity')}>
            <Pencil size={14} aria-hidden />
          </button>
          <button type="button" className="btn-icon" aria-label={tr('Cerrar ficha')} onClick={onClose}>
            <X size={15} aria-hidden />
          </button>
        </div>

        <IconSegmented
          value={tab}
          onChange={setTab}
          label={tr('Secciones de la ficha')}
          options={[
            { value: 'profile', label: tr('Perfil'), icon: <UserRound size={13} aria-hidden /> },
            { value: 'routines', label: tr('Rutinas'), icon: <CalendarClock size={13} aria-hidden /> },
            { value: 'activity', label: tr('Actividad'), icon: <List size={13} aria-hidden /> },
          ]}
        />
      </header>

      <div className="bi-body" key={`${bot.id}-${tab}-${identityView}`}>
        {tab === 'profile' && (
          <ProfileTab summary={summary} view={identityView} onView={setIdentityView} onOpenArtifact={onOpenArtifact} onConfigure={() => onEdit('security')} />
        )}
        {tab === 'routines' && <RoutinesTab summary={summary} routinesProp={routines} />}
        {tab === 'activity' && <ActivityTab summary={summary} />}
      </div>
    </aside>
  );
}

/** Pestañas de una ficha: icono y nombre siempre a la vista. */
export function IconSegmented<T extends string>({
  value,
  options,
  label,
  onChange,
  layoutId = 'bi-seg-pill',
}: {
  value: T;
  options: { value: T; label: string; icon: ReactNode }[];
  label: string;
  onChange: (v: T) => void;
  layoutId?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = options.findIndex((o) => o.value === value);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = segmentedTarget(event.key, index, options.length);
    if (next < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    refs.current[next]?.focus();
    if (options[next].value !== value) onChange(options[next].value);
  };

  return (
    <div className="bi-seg" role="tablist" aria-label={label}>
      {options.map((opt, index) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => { refs.current[index] = el; }}
            type="button"
            role="tab"
            aria-selected={active}
            data-active={active || undefined}
            tabIndex={index === (selected < 0 ? 0 : selected) ? 0 : -1}
            className="bi-seg-btn"
            onClick={() => onChange(opt.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {active && <motion.span layoutId={layoutId} className="bi-seg-pill" transition={SPRING.pill} />}
            <span className="bi-seg-ico">{opt.icon}</span>
            <span className="bi-seg-label">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function ActivityTab({ summary }: { summary: BotSummary }) {
  const tasks = useBots((s) => s.thread?.tasks);
  const act = useBots((s) => s.act);
  const groups = useMemo(() => groupTasksByDay(tasks ?? []), [tasks]);

  return (
    <div className="bi-activity">
      {!groups.length ? (
        <div className="bi-empty-state">
          <span className="bi-empty-ico" aria-hidden><List size={18} /></span>
          <p>{tr('Sin actividad todavía.')}</p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.key} className="bi-day-group" aria-label={group.label}>
            <h3 className="bi-day-label">{group.label}</h3>
            <ul className="bi-act-list">
              {group.tasks.map((t) => {
                const ts = t.finishedAt ?? t.startedAt ?? t.createdAt;
                const taskLabel = t.prompt.trim() || t.summary?.trim() || tr('{n} archivos', { n: t.attachments.length });
                const desc = (t.summary && t.summary.trim() !== taskLabel ? t.summary.trim() : null) ?? taskLine(t, summary.bot);
                const timeText = group.key === 'earlier'
                  ? `${fmt.date(ts, { day: 'numeric', month: 'short' })} · ${fmtTime(ts)}`
                  : fmtTime(ts);
                return (
                  <li key={t.id} className="bi-act-row" data-state={t.state}>
                    <span className="bi-act-ico" aria-hidden>
                      {t.state === 'running' ? <span className="activity-pulse" />
                        : t.state === 'done' ? <Check size={13} />
                          : t.state === 'failed' || t.state === 'review' ? <AlertCircle size={13} />
                            : <Clock size={13} />}
                    </span>
                    <div className="bi-act-content">
                      <div className="bi-act-top">
                        <strong className="bi-act-title">{taskLabel}</strong>
                        <time className="bi-act-time">{timeText}</time>
                      </div>
                      <p className="bi-act-desc">{desc}</p>
                    </div>
                    {t.state === 'queued' && (
                      <button
                        type="button"
                        className="btn-icon bi-act-cancel"
                        aria-label={tr('Quitar de la cola: {text}', { text: taskLabel })}
                        onClick={() => void act(() => botsApi.closeTask(t.id))}
                      >
                        <X size={12} aria-hidden />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function RoutinesTab({ summary, routinesProp }: { summary: BotSummary; routinesProp?: BotRoutine[] }) {
  const storeRoutines = useBots((s) => s.thread?.routines);
  const routines = routinesProp ?? storeRoutines ?? EMPTY_ROUTINES;
  const globalPaused = useBots((s) => s.globalPaused);
  const act = useBots((s) => s.act);
  const { bot } = summary;
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<RoutineKind>('daily');
  const [time, setTime] = useState('09:00');
  const [interval, setInterval] = useState(60);
  const [watchTarget, setWatchTarget] = useState('inbox');
  const [busyId, setBusyId] = useState<string | null>(null);

  const create = async () => {
    if (!name.trim() || !prompt.trim()) return;
    setBusyId('new');
    const input: BotRoutineInput = {
      name: name.trim(),
      prompt: prompt.trim(),
      kind,
      scheduleTime: kind === 'daily' || kind === 'weekdays' ? time : null,
      intervalMinutes: kind === 'interval' ? Math.max(15, interval) : null,
      watchTarget: kind === 'watch' ? watchTarget : null,
      // Las rutinas nuevas siempre nacen desactivadas por política opt-in.
      enabled: false,
    };
    const ok = await act(() => botsApi.createRoutine(bot.id, input));
    setBusyId(null);
    if (ok) {
      setName('');
      setPrompt('');
      setAdding(false);
    }
  };

  const remove = async (routine: BotRoutine) => {
    const ok = await confirmDialog({
      title: tr('¿Eliminar la rutina «{name}»?', { name: routine.name }),
      body: tr('Deja de ejecutarse y se borra. No se puede deshacer.'),
      confirmLabel: tr('Eliminar rutina'),
      danger: true,
    });
    if (!ok) return;
    setBusyId(routine.id);
    await act(() => botsApi.deleteRoutine(routine.id));
    setBusyId(null);
  };

  return (
    <section className="bi-routines" aria-label={tr('Rutinas')}>
      {!adding && (
        <button type="button" className="btn bi-add-btn" onClick={() => setAdding(true)}>
          <Plus size={13} aria-hidden /> {tr('Nueva rutina')}
        </button>
      )}

      {adding && (
        <form
          className="bi-routine-form"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input
            className="input"
            maxLength={80}
            required
            placeholder={tr('Nombre (ej. Revisión matinal)')}
            aria-label={tr('Nombre de la rutina')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            className="input"
            rows={2}
            maxLength={2000}
            required
            placeholder={tr('Qué debe revisar o hacer…')}
            aria-label={tr('Instrucción de la rutina')}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <div className="bi-routine-row">
            <select
              className="input"
              aria-label={tr('Frecuencia')}
              value={kind}
              onChange={(e) => setKind(e.target.value as RoutineKind)}
            >
              <option value="daily">{tr('Diaria')}</option>
              <option value="weekdays">{tr('Días laborables')}</option>
              <option value="interval">{tr('Cada N minutos')}</option>
              <option value="watch">{tr('Al cambiar carpeta')}</option>
            </select>
            {(kind === 'daily' || kind === 'weekdays') && (
              <input className="input" type="time" aria-label={tr('Hora')} value={time} onChange={(e) => setTime(e.target.value)} />
            )}
            {kind === 'interval' && (
              <IntervalInput className="input" value={interval} onChange={setInterval} />
            )}
            {kind === 'watch' && (
              <select className="input" aria-label={tr('Carpeta vigilada')} value={watchTarget} onChange={(e) => setWatchTarget(e.target.value)}>
                <option value="inbox">{tr('Bandeja recibidos/')}</option>
                {bot.folders.map((f) => (
                  <option key={f.path} value={f.path}>{basename(f.path)}</option>
                ))}
              </select>
            )}
          </div>
          <p className="bi-routine-hint">{tr('Se crea en pausa. Solo se ejecuta con Duovra abierta.')}</p>
          <div className="bi-mem-edit-actions">
            <button type="button" className="btn" onClick={() => setAdding(false)}>{tr('Cancelar')}</button>
            <button type="submit" className="btn btn-primary" disabled={busyId === 'new' || !name.trim() || !prompt.trim()}>
              {tr('Guardar rutina')}
            </button>
          </div>
        </form>
      )}

      {routines.length === 0 ? !adding && (
        <div className="bi-empty-state">
          <span className="bi-empty-ico" aria-hidden><CalendarClock size={18} /></span>
          <p>{tr('Sin rutinas')}</p>
          <small>{tr('Créala aquí o pídesela en el chat.')}</small>
        </div>
      ) : (
        <ul className="bi-routine-list">
          {routines.map((r) => (
            <li key={r.id} className="bi-routine-item" data-enabled={r.enabled || undefined}>
              <div className="bi-routine-main">
                <div className="bi-routine-top">
                  <strong>{r.name}</strong>
                  <BotSwitch
                    checked={r.enabled}
                    label={r.enabled ? tr('Pausar rutina {name}', { name: r.name }) : tr('Activar rutina {name}', { name: r.name })}
                    disabled={busyId === r.id}
                    onChange={(enabled) => {
                      setBusyId(r.id);
                      void act(() => botsApi.toggleRoutine(r.id, enabled)).finally(() => setBusyId(null));
                    }}
                  />
                </div>
                <small className="bi-routine-meta">
                  {routineScheduleLabel(r)} · {globalPaused && r.enabled ? tr('En pausa global') : nextRunLabel(r)}
                </small>
                <div className="bi-routine-actions">
                  <button
                    type="button"
                    className="btn-link"
                    disabled={busyId === r.id || globalPaused}
                    onClick={() => {
                      setBusyId(r.id);
                      void act(() => botsApi.runRoutineNow(r.id)).finally(() => setBusyId(null));
                    }}
                  >
                    <Play size={11} aria-hidden /> {tr('Ejecutar ahora')}
                  </button>
                  <button
                    type="button"
                    className="btn-icon bi-routine-del"
                    aria-label={tr('Eliminar rutina {name}', { name: r.name })}
                    disabled={busyId === r.id}
                    onClick={() => void remove(r)}
                  >
                    <Trash2 size={12} aria-hidden />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Lo técnico de la ficha: permisos, capacidades y proveedor. La cuota se consulta al abrirlo. */
function AdvancedZone({ summary, onConfigure }: { summary: BotSummary; onConfigure: () => void }) {
  const { bot, turnsToday } = summary;
  const act = useBots((s) => s.act);
  const list = useBotModels();
  const [open, setOpen] = useState(false);
  const [quota, setQuota] = useState<BotQuota[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    botsApi.quota(bot.id).then((q) => { if (alive) setQuota(q); }, () => undefined);
    return () => { alive = false; };
  }, [open, bot.id, bot.models, turnsToday]);

  const agents = bot.models.map((m) => m.agent);
  const caps: BotCapabilities = { ...DEFAULT_CAPABILITIES, ...bot.capabilities };

  const saveCaps = async (capabilities: BotCapabilities) => {
    if (saving) return;
    setSaving(true);
    await act(async () => {
      await botsApi.update(bot.id, { capabilities });
      await useBots.getState().load();
    });
    setSaving(false);
  };

  return (
    <Advanced note={levelName(bot.permissionLevel)} onOpen={() => setOpen(true)}>
      <div className="bot-field">
        <span className="bot-label">{tr('Permisos')} · {levelName(bot.permissionLevel)}</span>
        <div className="bot-hint">
          {isolationLines(agents, bot.permissionLevel).map((line) => <p key={line}>{line}</p>)}
          {bot.folders.length > 0 && (
            <p>{bot.folders.length === 1 ? tr('+1 carpeta adicional conectada') : tr('+{n} carpetas adicionales conectadas', { n: bot.folders.length })}</p>
          )}
        </div>
      </div>

      <CapabilitiesField value={caps} level={bot.permissionLevel} agents={agents} disabled={saving} onChange={(next) => void saveCaps(next)} />

      <div className="bot-field">
        <div className="bot-field-row">
          <span className="bot-label">{bot.models.length > 1 ? tr('Cuota y respaldo') : tr('Cuota')}</span>
          {bot.models.length > 1 && <span className="bi-chip">{fallbackModeLabel(bot.fallbackMode)}</span>}
        </div>
        <ul className="bi-models">
          {bot.models.map((m, i) => {
            const used = quota[i]?.usedPercent;
            return (
              <li key={i}>
                <strong>{AGENT_NAME[m.agent]} · {modelLabel(list, m)}</strong>
                <small>{used == null ? tr('Sin datos') : tr('{n} % usado', { n: fmt.number(used, { maximumFractionDigits: 0 }) })}</small>
              </li>
            );
          })}
        </ul>
      </div>

      <button type="button" className="btn bi-adjust-btn" onClick={onConfigure}>
        <SlidersHorizontal size={14} aria-hidden /> {tr('Permisos, carpetas y respaldos')}
      </button>
    </Advanced>
  );
}

function ProfileTab({
  summary,
  view,
  onView,
  onOpenArtifact,
  onConfigure,
}: {
  summary: BotSummary;
  view: IdentityView;
  onView: (next: IdentityView) => void;
  onOpenArtifact?: (path: string) => void;
  onConfigure: () => void;
}) {
  const { bot } = summary;
  const act = useBots((s) => s.act);
  const [savingModel, setSavingModel] = useState(false);
  const memories = useBots((s) => s.thread?.memories ?? EMPTY_MEMORIES);
  const list = useBotModels();
  const [fileCount, setFileCount] = useState(0);

  useEffect(() => {
    let alive = true;
    botsApi.files(bot.id).then((items) => { if (alive) setFileCount(items.length); }, () => undefined);
    return () => { alive = false; };
  }, [bot.id, summary.turnsToday, summary.task?.state]);

  if (view === 'soul') {
    return <SoulDetail summary={summary} onBack={() => onView('overview')} />;
  }
  if (view === 'memory') {
    return <MemoryDetail botId={bot.id} name={bot.name} onBack={() => onView('overview')} />;
  }
  if (view === 'files') {
    return <FilesDetail summary={summary} onBack={() => onView('overview')} onOpenArtifact={onOpenArtifact} />;
  }

  const latestMemoryAt = memories.reduce<number | null>((acc, m) => (acc == null || m.updatedAt > acc ? m.updatedAt : acc), null);
  const hasSoul = !!bot.instructions.trim() || !!bot.role.trim();
  const soulSnippet = bot.instructions.trim()
    ? bot.instructions.trim()
    : bot.role.trim()
      ? bot.role.trim()
      : tr('Se define en vuestra primera charla');
  const primary = bot.models[0];
  const changeModel = async (model: BotModel) => {
    if (savingModel) return;
    setSavingModel(true);
    await act(async () => {
      await botsApi.update(bot.id, { models: bot.models.with(0, model) });
      await useBots.getState().load();
    });
    setSavingModel(false);
  };

  return (
    <div className="bi-stack">
      <section className="bi-card">
        {bot.role && <p className="bi-role">{bot.role}</p>}
        {primary
          ? <ModelField label={tr('Modelo')} list={list} value={primary} taken={bot.models} onChange={(m) => void changeModel(m)} />
          : <p className="bot-hint">{tr('Sin modelo')}</p>}
      </section>

      <div className="bi-tile-grid">
        <button type="button" className="bi-tile" data-kind="soul" onClick={() => onView('soul')}>
          <span className="bi-tile-ico" aria-hidden><Sparkles size={15} /></span>
          <div className="bi-tile-copy">
            <strong className="bi-tile-title">SOUL</strong>
            <span className="bi-tile-sub">{soulSnippet}</span>
          </div>
          <span className="bi-tile-foot">
            <span>{hasSoul ? formatShortDate(bot.updatedAt ?? bot.createdAt) : tr('Pendiente')}</span>
          </span>
        </button>

        <button type="button" className="bi-tile" data-kind="memory" onClick={() => onView('memory')}>
          <span className="bi-tile-ico" aria-hidden><Brain size={15} /></span>
          <div className="bi-tile-copy">
            <strong className="bi-tile-title">{tr('Memoria')}</strong>
            <span className="bi-tile-sub">
              {memories.length === 0
                ? tr('Sin recuerdos todavía')
                : memories.length === 1
                  ? tr('1 recuerdo')
                  : tr('{n} recuerdos', { n: memories.length })}
            </span>
          </div>
          <span className="bi-tile-foot">
            <span>{latestMemoryAt ? formatShortDate(latestMemoryAt) : tr('Vacía')}</span>
          </span>
        </button>
      </div>

      <button type="button" className="bi-files-open" onClick={() => onView('files')}>
        <span className="bi-files-ico" aria-hidden><FolderOpen size={15} /></span>
        <strong>{tr('Archivos')}</strong>
        <small>
          {fileCount === 0
            ? tr('Carpeta vacía')
            : fileCount === 1
              ? tr('1 archivo')
              : tr('{n} archivos', { n: fileCount })}
        </small>
        <ChevronRight size={14} aria-hidden />
      </button>

      <AdvancedZone summary={summary} onConfigure={onConfigure} />
    </div>
  );
}

function SubviewHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="bi-subhead">
      <button type="button" className="btn-icon bi-back-btn" aria-label={tr('Volver al perfil')} onClick={onBack}>
        <ArrowLeft size={15} aria-hidden />
      </button>
      <h3>{title}</h3>
    </div>
  );
}

function SoulDetail({ summary, onBack }: { summary: BotSummary; onBack: () => void }) {
  const { bot } = summary;
  const act = useBots((s) => s.act);
  const [editing, setEditing] = useState(false);
  // `null`: sin tocar. Solo lo escrito aquí es borrador; lo demás sigue al bot, que puede actualizar su SOUL
  // mientras el formulario está abierto.
  const [roleDraft, setRole] = useState<string | null>(null);
  const [instructionsDraft, setInstructions] = useState<string | null>(null);
  const role = roleDraft ?? bot.role;
  const instructions = instructionsDraft ?? bot.instructions;
  const [saving, setSaving] = useState(false);
  const stopEditing = () => {
    setRole(null);
    setInstructions(null);
    setEditing(false);
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    const ok = await act(async () => {
      await botsApi.update(bot.id, { ...inputOf(bot), role: role.trim(), instructions: instructions.trim() });
      await useBots.getState().load();
    });
    setSaving(false);
    if (ok) stopEditing();
  };

  return (
    <div className="bi-subview">
      <SubviewHeader title={tr('SOUL')} onBack={onBack} />
      {editing ? (
        <form className="bi-soul-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <label className="bot-field">
            <span className="bot-label">{tr('Especialidad')}</span>
            <input className="input" maxLength={80} value={role} onChange={(e) => setRole(e.target.value)} placeholder={tr('Investigación, documentación…')} />
          </label>
          <label className="bot-field">
            <span className="bot-label">{tr('Personalidad e instrucciones')}</span>
            <textarea
              className="input bot-textarea"
              rows={7}
              maxLength={8000}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder={tr('Qué debe hacer, cómo te gusta recibirlo y qué debe evitar.')}
            />
          </label>
          <div className="bi-mem-edit-actions">
            <button type="button" className="btn" onClick={stopEditing}>{tr('Cancelar')}</button>
            <button type="submit" className="btn btn-primary" disabled={saving}><Check size={12} aria-hidden /> {tr('Guardar')}</button>
          </div>
        </form>
      ) : (
        <div className="bi-stack">
          <div className="bi-card">
            <span className="bi-card-kicker">{tr('Especialidad')}</span>
            <p className="bi-soul-role">{bot.role || tr('Sin especialidad definida')}</p>
          </div>
          <div className="bi-card">
            <span className="bi-card-kicker">{tr('Instrucciones')}</span>
            <p className="bi-soul-text selectable">
              {bot.instructions.trim() || tr('Se define en vuestra primera charla, o puedes escribirlo aquí cuando quieras.')}
            </p>
          </div>
          <div className="bi-soul-actions">
            <button type="button" className="btn btn-primary" onClick={() => setEditing(true)}>
              <Pencil size={13} aria-hidden /> {tr('Editar SOUL')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function MemoryDetail({ botId, name, onBack }: { botId: string; name: string; onBack: () => void }) {
  const memories = useBots((s) => s.thread?.memories);
  const act = useBots((s) => s.act);
  const [text, setText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [saving, setSaving] = useState(false);
  const [removed, setRemoved] = useState<string | null>(null);

  const add = async () => {
    if (text.trim() && await act(() => botsApi.addMemory(botId, text.trim()))) setText('');
  };
  const startEdit = (m: Memory) => {
    setEditingId(m.id);
    setEditingText(m.content);
  };
  const cancelEdit = () => {
    setEditingId(null);
    setEditingText('');
  };
  const saveEdit = async () => {
    if (!editingId || !editingText.trim() || saving) return;
    setSaving(true);
    const ok = await act(() => botsApi.updateMemory(botId, editingId, editingText.trim()));
    setSaving(false);
    if (ok) cancelEdit();
  };
  const forget = async (m: Memory) => {
    const ok = await act(() => botsApi.deleteMemory(botId, m.id));
    if (ok) setRemoved(m.content);
  };
  const undoRemove = async () => {
    if (!removed) return;
    const content = removed;
    setRemoved(null);
    await act(() => botsApi.addMemory(botId, content));
  };

  return (
    <div className="bi-subview">
      <SubviewHeader title={tr('Memoria')} onBack={onBack} />
      <p className="bot-hint">{tr('Lo que {name} recuerda entre tareas.', { name })}</p>
      <form className="bi-add" onSubmit={(event) => { event.preventDefault(); void add(); }}>
        <input
          className="input"
          aria-label={tr('Nuevo recuerdo')}
          placeholder={tr('Añade algo que deba recordar')}
          maxLength={300}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="btn" disabled={!text.trim()}>{tr('Añadir')}</button>
      </form>
      {removed && (
        <div className="bi-undo-bar" role="status">
          <span>{tr('Recuerdo eliminado')}</span>
          <button type="button" className="btn-link" onClick={() => void undoRemove()}>
            <Undo2 size={12} aria-hidden /> {tr('Deshacer')}
          </button>
        </div>
      )}
      {memories && !memories.length && <p className="bi-empty">{tr('Todavía no recuerda nada.')}</p>}
      <ul className="bi-list bi-memory-list">
        {memories?.map((m) => (
          <li key={m.id} className="bi-mem-item">
            {editingId === m.id ? (
              <form className="bi-mem-edit" onSubmit={(event) => { event.preventDefault(); void saveEdit(); }}>
                <textarea
                  className="input"
                  rows={2}
                  maxLength={300}
                  aria-label={tr('Editar recuerdo')}
                  value={editingText}
                  onChange={(event) => setEditingText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); }
                    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void saveEdit(); }
                  }}
                />
                <div className="bi-mem-edit-actions">
                  <button type="submit" className="btn btn-primary" disabled={!editingText.trim() || saving}>
                    <Check size={12} aria-hidden /> {tr('Guardar')}
                  </button>
                  <button type="button" className="btn" onClick={cancelEdit}>{tr('Cancelar')}</button>
                </div>
              </form>
            ) : (
              <>
                <div className="bi-mem-body">
                  <p className="selectable">{m.content}</p>
                  <small>{m.author === 'user' ? tr('Lo añadiste tú') : tr('Lo aprendió')} · {fmtRelative(m.createdAt)}</small>
                </div>
                <div className="bi-mem-actions">
                  <button type="button" className="btn-icon" aria-label={tr('Editar recuerdo: {text}', { text: m.content })} onClick={() => startEdit(m)}>
                    <Pencil size={12} aria-hidden />
                  </button>
                  <button type="button" className="btn-icon" aria-label={tr('Olvidar: {text}', { text: m.content })} onClick={() => void forget(m)}>
                    <Trash2 size={12} aria-hidden />
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function FilesDetail({
  summary,
  onBack,
  onOpenArtifact,
}: {
  summary: BotSummary;
  onBack: () => void;
  onOpenArtifact?: (path: string) => void;
}) {
  const { id } = summary.bot;
  const act = useBots((s) => s.act);
  const [state, setState] = useState<{ files?: BotFile[]; error?: string; loading?: boolean }>({});

  const refresh = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: undefined }));
    return botsApi.files(id).then(
      (files) => setState({ files, loading: false }),
      (e) => setState({ error: errorText(e), loading: false }),
    );
  }, [id]);

  useEffect(() => {
    let alive = true;
    botsApi.files(id).then(
      (files) => { if (alive) setState({ files, loading: false }); },
      (e) => { if (alive) setState({ error: errorText(e), loading: false }); },
    );
    return () => { alive = false; };
  }, [id, summary.turnsToday, summary.task?.state]);

  return (
    <div className="bi-subview">
      <SubviewHeader title={tr('Archivos')} onBack={onBack} />
      <div className="bi-files-bar">
        <button type="button" className="btn" onClick={() => void act(() => botsApi.reveal(id))}>
          <FolderOpen size={14} aria-hidden /> {tr('Abrir carpeta')}
        </button>
        <button type="button" className="btn-icon" aria-label={tr('Actualizar archivos')} disabled={state.loading} onClick={() => void refresh()}>
          <RefreshCw size={14} aria-hidden />
        </button>
      </div>
      <p className="bot-hint">{tr('Las copias de seguridad de Duovra no incluyen estos archivos.')}</p>
      {state.error && <p className="work-error">{state.error}</p>}
      {state.files && !state.files.length && <p className="bi-empty">{tr('Su carpeta está vacía.')}</p>}
      <ul className="bi-list bi-files-list">
        {state.files?.map((f) => {
          const { dir, name } = splitFilePath(f.path);
          const previewable = isPreviewableArtifact(f.path) && !!onOpenArtifact;
          return (
            <li key={f.path}>
              <button
                type="button"
                className="bi-file"
                onClick={() => (previewable ? onOpenArtifact(f.path) : void act(() => botsApi.reveal(id, f.path)))}
              >
                <FileText size={14} className="bi-file-ico" aria-hidden />
                <span className="bi-file-info">
                  <span className="bi-file-name">{name}</span>
                  <small>{dir ? `${dir}/ · ` : ''}{fileSize(f.size)} · {fmtRelative(f.modifiedAt)}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
