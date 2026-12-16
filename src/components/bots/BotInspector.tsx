import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Brain,
  Check,
  ChevronRight,
  Clock,
  FileText,
  Fingerprint,
  FolderOpen,
  List,
  Pencil,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { botsApi, type BotFile, type BotLive, type BotQuota, type BotSummary, type BotTask } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { botMood, fallbackModeLabel, inspectorStatus, isolationLines, levelName, taskLine } from '../../lib/bots/present';
import type { Memory } from '../../lib/context';
import { AGENT_NAME, effortLabel, fmtRelative, fmtTime } from '../../lib/format';
import { errorText } from '../../lib/ipc';
import { SPRING } from '../../lib/motion';
import { useBots } from '../../state/bots';
import { fmt, tr, useTr } from '../../i18n';
import { segmentedTarget } from '../ui/Controls';
import { type BotConfigTab } from './BotCreator';
import { Buddy } from './Buddy';
import { inputOf, modelLabel, useBotModels } from './fields';

export type InspectorTab = 'activity' | 'security' | 'identity';
type IdentityView = 'overview' | 'soul' | 'memory' | 'files';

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

function fileSize(bytes: number): string {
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
  initialTab = 'activity',
  onEdit,
  onClose,
}: {
  summary: BotSummary;
  live?: BotLive;
  initialTab?: InspectorTab;
  onEdit: (tab?: BotConfigTab) => void;
  onClose: () => void;
}) {
  useTr();
  const [tab, setTab] = useState<InspectorTab>(initialTab);
  const [identityView, setIdentityView] = useState<IdentityView>('overview');
  const { bot } = summary;
  const mood = botMood(summary, live);
  const status = inspectorStatus(summary, live);

  useEffect(() => {
    setIdentityView('overview');
  }, [bot.id, tab]);

  return (
    <aside
      className="bi surface-panel"
      aria-label={tr('Ficha de {name}', { name: bot.name })}
      style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
    >
      <header className="bi-head">
        <button type="button" className="btn-icon bi-close" aria-label={tr('Cerrar ficha')} onClick={onClose}>
          <X size={15} aria-hidden />
        </button>

        <div className="bi-avatar-wrap">
          <span className="bi-avatar-ring">
            <Buddy avatar={bot.avatar} variant="avatar" size={74} mood={mood} />
          </span>
          <button
            type="button"
            className="bi-avatar-edit"
            aria-label={tr('Editar perfil de {name}', { name: bot.name })}
            onClick={() => onEdit('identity')}
          >
            <Pencil size={12} aria-hidden />
          </button>
        </div>

        <h2 className="bi-name">{bot.name}</h2>
        <span className="bi-status" data-tone={status.tone}>
          <span className="bi-status-dot" aria-hidden />
          {status.label}
        </span>

        <IconSegmented
          value={tab}
          onChange={setTab}
          label={tr('Secciones de la ficha')}
          options={[
            { value: 'activity', label: tr('Actividad'), icon: <List size={15} aria-hidden /> },
            { value: 'security', label: tr('Seguridad y permisos'), icon: <Shield size={15} aria-hidden /> },
            { value: 'identity', label: tr('Identidad'), icon: <Fingerprint size={15} aria-hidden /> },
          ]}
        />
      </header>

      <div className="bi-body" key={`${bot.id}-${tab}-${identityView}`}>
        {tab === 'activity' && <ActivityTab summary={summary} />}
        {tab === 'security' && <SecurityTab summary={summary} onConfigure={() => onEdit('security')} />}
        {tab === 'identity' && (
          <IdentityTab
            summary={summary}
            view={identityView}
            onView={setIdentityView}
            onEdit={() => onEdit('identity')}
          />
        )}
      </div>
    </aside>
  );
}

function IconSegmented<T extends string>({
  value,
  options,
  label,
  onChange,
}: {
  value: T;
  options: { value: T; label: string; icon: ReactNode }[];
  label: string;
  onChange: (v: T) => void;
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
            aria-label={opt.label}
            data-active={active || undefined}
            tabIndex={index === (selected < 0 ? 0 : selected) ? 0 : -1}
            className="bi-seg-btn"
            onClick={() => onChange(opt.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {active && <motion.span layoutId="bi-seg-pill" className="bi-seg-pill" transition={SPRING.pill} />}
            <span className="bi-seg-ico">{opt.icon}</span>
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

  if (!groups.length) {
    return (
      <div className="bi-empty-state">
        <span className="bi-empty-ico" aria-hidden><List size={18} /></span>
        <p>{tr('Sin actividad todavía.')}</p>
        <small>{tr('Aquí aparecerán sus encargos ordenados por fecha.')}</small>
      </div>
    );
  }

  return (
    <div className="bi-activity">
      {groups.map((group) => (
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
      ))}
    </div>
  );
}

function SecurityTab({ summary, onConfigure }: { summary: BotSummary; onConfigure: () => void }) {
  const { bot, turnsToday } = summary;
  const list = useBotModels();
  const [quota, setQuota] = useState<BotQuota[]>([]);

  useEffect(() => {
    let alive = true;
    botsApi.quota(bot.id).then((q) => { if (alive) setQuota(q); }, () => undefined);
    return () => { alive = false; };
  }, [bot.id, bot.models, turnsToday]);

  const turnsPct = Math.min(100, (turnsToday / Math.max(1, bot.limits.maxTurnsPerDay)) * 100);
  const primaryQuota = quota[0]?.usedPercent;
  const lines = isolationLines(bot.models.map((m) => m.agent), bot.permissionLevel);

  return (
    <div className="bi-stack">
      <section className="bi-card">
        <div className="bi-card-head">
          <span className="bi-card-kicker"><Shield size={13} aria-hidden /> {tr('Nivel de permiso')}</span>
          <span className="bi-pill-badge" data-level={bot.permissionLevel}>{levelName(bot.permissionLevel)}</span>
        </div>
        <div className="bi-card-copy">
          {lines.map((line) => <p key={line}>{line}</p>)}
        </div>
        {bot.folders.length > 0 && (
          <p className="bi-card-footnote">
            {bot.folders.length === 1
              ? tr('+1 carpeta adicional conectada')
              : tr('+{n} carpetas adicionales conectadas', { n: bot.folders.length })}
          </p>
        )}
      </section>

      <section className="bi-card">
        <div className="bi-card-head">
          <span className="bi-card-kicker">{bot.models.length > 1 ? tr('Proveedor y respaldo') : tr('Proveedor y modelo')}</span>
          {bot.models.length > 1 && <span className="bi-chip">{fallbackModeLabel(bot.fallbackMode)}</span>}
        </div>
        <ul className="bi-models">
          {bot.models.map((m, i) => {
            const used = quota[i]?.usedPercent;
            return (
              <li key={i} data-primary={i === 0 || undefined}>
                <div className="bi-model-line">
                  <span className="bi-model-tag">{i === 0 ? tr('Principal') : tr('Respaldo {n}', { n: i })}</span>
                  <strong>{AGENT_NAME[m.agent]} · {modelLabel(list, m)}</strong>
                </div>
                <small>
                  {effortLabel(m.effort)} · {used == null ? tr('cuota sin datos') : tr('{n} % de cuota usada', { n: fmt.number(used, { maximumFractionDigits: 0 }) })}
                </small>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="bi-card">
        <div className="bi-card-head">
          <span className="bi-card-kicker">{tr('Consumo de hoy')}</span>
          {primaryQuota != null && (
            <span className="bi-chip">{tr('{n} % cuota', { n: fmt.number(primaryQuota, { maximumFractionDigits: 0 }) })}</span>
          )}
        </div>
        <p className="bi-today">{tr('{n} de {max} turnos', { n: turnsToday, max: bot.limits.maxTurnsPerDay })}</p>
        <div className="bi-meter" aria-hidden>
          <span style={{ width: `${turnsPct}%` }} />
        </div>
        <div className="bi-limits-summary">
          <span>{tr('{n} turnos/tarea', { n: bot.limits.maxTurnsPerTask })}</span>
          <span>{tr('{n} min/tarea', { n: bot.limits.maxTaskMinutes })}</span>
          <span>{tr('Tope {n} %', { n: bot.limits.quotaStopPercent })}</span>
        </div>
      </section>

      <button type="button" className="btn bi-adjust-btn" onClick={onConfigure}>
        <SlidersHorizontal size={14} aria-hidden /> {tr('Ajustar permisos y límites')}
      </button>
    </div>
  );
}

function IdentityTab({
  summary,
  view,
  onView,
  onEdit,
}: {
  summary: BotSummary;
  view: IdentityView;
  onView: (next: IdentityView) => void;
  onEdit: () => void;
}) {
  const { bot } = summary;
  const act = useBots((s) => s.act);
  const memories = useBots((s) => s.thread?.memories ?? []);
  const list = useBotModels();
  const [filesInfo, setFilesInfo] = useState<{ count: number; updatedAt: number | null }>({ count: 0, updatedAt: null });

  useEffect(() => {
    let alive = true;
    botsApi.files(bot.id).then((items) => {
      if (!alive) return;
      const latest = items.reduce<number | null>((acc, f) => (acc == null || f.modifiedAt > acc ? f.modifiedAt : acc), null);
      setFilesInfo({ count: items.length, updatedAt: latest });
    }, () => undefined);
    return () => { alive = false; };
  }, [bot.id, summary.turnsToday, summary.task?.state]);

  if (view === 'soul') {
    return <SoulDetail summary={summary} onBack={() => onView('overview')} onEdit={onEdit} />;
  }
  if (view === 'memory') {
    return <MemoryDetail botId={bot.id} name={bot.name} onBack={() => onView('overview')} />;
  }
  if (view === 'files') {
    return <FilesDetail summary={summary} onBack={() => onView('overview')} />;
  }

  const latestMemoryAt = memories.reduce<number | null>((acc, m) => (acc == null || m.updatedAt > acc ? m.updatedAt : acc), null);
  const hasSoul = !!bot.instructions.trim() || !!bot.role.trim();
  const soulSnippet = bot.instructions.trim()
    ? bot.instructions.trim()
    : bot.role.trim()
      ? bot.role.trim()
      : tr('Se define en vuestra primera charla');
  const primary = bot.models[0];
  const primaryModelText = primary ? `${AGENT_NAME[primary.agent]} · ${modelLabel(list, primary)}` : tr('Sin modelo');

  return (
    <div className="bi-stack">
      <section className="bi-id-card">
        <div className="bi-id-text">
          <strong>{bot.role || primaryModelText}</strong>
          <span>{bot.role ? primaryModelText : tr('Aspecto, modelo y permisos')}</span>
        </div>
        <button type="button" className="btn bi-id-edit" onClick={onEdit}>
          <Pencil size={12} aria-hidden /> {tr('Editar')}
        </button>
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
            <ChevronRight size={13} aria-hidden />
          </span>
        </button>

        <button type="button" className="bi-tile" data-kind="memory" onClick={() => onView('memory')}>
          <span className="bi-tile-ico" aria-hidden><Brain size={15} /></span>
          <div className="bi-tile-copy">
            <strong className="bi-tile-title">{tr('MEMORIA')}</strong>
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
            <ChevronRight size={13} aria-hidden />
          </span>
        </button>
      </div>

      <div className="bi-files-row">
        <button type="button" className="bi-files-open" onClick={() => onView('files')}>
          <span className="bi-files-ico" aria-hidden><FolderOpen size={15} /></span>
          <span className="bi-files-copy">
            <strong>{tr('ARCHIVOS')}</strong>
            <small>
              {filesInfo.count === 0
                ? tr('Carpeta work vacía')
                : filesInfo.count === 1
                  ? tr('1 archivo en work')
                  : tr('{n} archivos en work', { n: filesInfo.count })}
            </small>
          </span>
          <ChevronRight size={14} className="bi-files-chev" aria-hidden />
        </button>
        <button
          type="button"
          className="btn-icon bi-files-reveal"
          aria-label={tr('Abrir carpeta work')}
          onClick={() => void act(() => botsApi.reveal(bot.id))}
        >
          <ArrowUpRight size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}

function SubviewHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="bi-subhead">
      <button type="button" className="btn-icon bi-back-btn" aria-label={tr('Volver a Identidad')} onClick={onBack}>
        <ArrowLeft size={15} aria-hidden />
      </button>
      <h3>{title}</h3>
    </div>
  );
}

function SoulDetail({ summary, onBack, onEdit }: { summary: BotSummary; onBack: () => void; onEdit: () => void }) {
  const { bot } = summary;
  const act = useBots((s) => s.act);
  const [editing, setEditing] = useState(false);
  const [role, setRole] = useState(bot.role);
  const [instructions, setInstructions] = useState(bot.instructions);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRole(bot.role);
    setInstructions(bot.instructions);
    setEditing(false);
  }, [bot.id, bot.role, bot.instructions]);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    const ok = await act(async () => {
      await botsApi.update(bot.id, { ...inputOf(bot), role: role.trim(), instructions: instructions.trim() });
      await useBots.getState().load();
    });
    setSaving(false);
    if (ok) setEditing(false);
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
            <button type="button" className="btn" onClick={() => { setRole(bot.role); setInstructions(bot.instructions); setEditing(false); }}>{tr('Cancelar')}</button>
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
            <button type="button" className="btn" onClick={onEdit}>
              {tr('Configuración')}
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
      <SubviewHeader title={tr('MEMORIA')} onBack={onBack} />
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

function FilesDetail({ summary, onBack }: { summary: BotSummary; onBack: () => void }) {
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
      <SubviewHeader title={tr('ARCHIVOS')} onBack={onBack} />
      <div className="bi-files-bar">
        <button type="button" className="btn" onClick={() => void act(() => botsApi.reveal(id))}>
          <FolderOpen size={14} aria-hidden /> {tr('Abrir carpeta work')}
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
          return (
            <li key={f.path}>
              <button type="button" className="bi-file" onClick={() => void act(() => botsApi.reveal(id, f.path))}>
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
