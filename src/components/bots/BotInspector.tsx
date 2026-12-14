import { FolderOpen, Pencil, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { botsApi, type BotFile, type BotInput, type BotQuota, type BotSummary } from '../../lib/bots/api';
import { taskLine } from '../../lib/bots/present';
import { AGENT_NAME, effortLabel, fmtRelative } from '../../lib/format';
import { errorText } from '../../lib/ipc';
import { useBots } from '../../state/bots';
import { fmt, tr, useTr } from '../../i18n';
import { Segmented } from '../ui/Controls';
import { Buddy } from './Buddy';
import { inputOf, LimitFields, modelLabel, PermissionField, Stepper, useBotModels } from './fields';

type Tab = 'profile' | 'memory' | 'tasks' | 'files';

export function BotInspector({ summary, onEdit, onClose }: { summary: BotSummary; onEdit: () => void; onClose: () => void }) {
  useTr();
  const [tab, setTab] = useState<Tab>('profile');
  const { bot } = summary;
  return (
    <aside className="bi surface-panel" aria-label={tr('Detalles de {name}', { name: bot.name })}>
      <header className="bi-head">
        <Buddy avatar={bot.avatar} size={30} />
        <h2>{bot.name}</h2>
        <button type="button" className="btn-icon" aria-label={tr('Editar perfil')} onClick={onEdit}><Pencil size={14} aria-hidden /></button>
        <button type="button" className="btn-icon" aria-label={tr('Cerrar detalles')} onClick={onClose}><X size={15} aria-hidden /></button>
      </header>
      <Segmented<Tab> id="bot-inspector" label={tr('Detalles del bot')} className="bot-segmented bi-tabs" value={tab} onChange={setTab} options={[
        { value: 'profile', label: tr('Perfil') }, { value: 'memory', label: tr('Memoria') },
        { value: 'tasks', label: tr('Tareas') }, { value: 'files', label: tr('Archivos') },
      ]} />
      <div className="bi-body" key={bot.id + tab}>
        {tab === 'profile' && <Profile summary={summary} />}
        {tab === 'memory' && <MemoryTab botId={bot.id} name={bot.name} />}
        {tab === 'tasks' && <Tasks summary={summary} />}
        {tab === 'files' && <Files summary={summary} />}
      </div>
    </aside>
  );
}

function Profile({ summary }: { summary: BotSummary }) {
  const { bot, turnsToday } = summary;
  const act = useBots((s) => s.act);
  const max = useBots((s) => s.maxConcurrent);
  const setMax = useBots((s) => s.setMaxConcurrent);
  const list = useBotModels();
  const [quota, setQuota] = useState<BotQuota[]>([]);
  useEffect(() => {
    let alive = true;
    botsApi.quota(bot.id).then((q) => { if (alive) setQuota(q); }, () => undefined);
    return () => { alive = false; };
  }, [bot.id, bot.models, turnsToday]);
  const save = (patch: Partial<BotInput>) => void act(async () => {
    await botsApi.update(bot.id, { ...inputOf(bot), ...patch });
    await useBots.getState().load();
  });
  return <>
    <section className="bi-section">
      <h3>{tr('Hoy')}</h3>
      <p className="bi-today">{tr('{n} de {max} turnos', { n: turnsToday, max: bot.limits.maxTurnsPerDay })}</p>
      <div className="bi-meter" aria-hidden><span style={{ width: `${Math.min(100, (turnsToday / bot.limits.maxTurnsPerDay) * 100)}%` }} /></div>
    </section>
    <section className="bi-section">
      <h3>{bot.models.length > 1 ? tr('Modelos') : tr('Modelo')}</h3>
      <ul className="bi-models">{bot.models.map((m, i) => {
        const used = quota[i]?.usedPercent;
        return (
          <li key={i}>
            <span>{AGENT_NAME[m.agent]} · {modelLabel(list, m)}</span>
            <small>{i ? tr('Respaldo {n}', { n: i }) : effortLabel(m.effort)} · {used == null ? tr('cuota sin datos') : tr('{n} % de cuota usada', { n: fmt.number(used, { maximumFractionDigits: 0 }) })}</small>
          </li>
        );
      })}</ul>
    </section>
    <section className="bi-section">
      <PermissionField id="bot-level" level={bot.permissionLevel} agents={bot.models.map((m) => m.agent)} onChange={(permissionLevel) => save({ permissionLevel })} />
      {bot.folders.length > 0 && <ul className="bi-folders">{bot.folders.map((f) => (
        <li key={f.path}><span>{f.path}</span><small>{f.access === 'write' ? tr('Leer y escribir') : tr('Leer')}</small></li>
      ))}</ul>}
    </section>
    <section className="bi-section">
      <h3>{tr('Límites')}</h3>
      <LimitFields limits={bot.limits} onChange={(limits) => save({ limits })} />
      <p className="bot-hint">{tr('Al llegar al límite, la tarea se para y la sigues con «Continuar».')}</p>
    </section>
    <section className="bi-section">
      <h3>{tr('Todo el equipo')}</h3>
      <Stepper label={tr('Bots a la vez')} value={max} min={1} max={4} onChange={setMax} />
    </section>
  </>;
}

function MemoryTab({ botId, name }: { botId: string; name: string }) {
  const memories = useBots((s) => s.thread?.memories);
  const act = useBots((s) => s.act);
  const [text, setText] = useState('');
  const add = async () => {
    if (text.trim() && await act(() => botsApi.addMemory(botId, text.trim()))) setText('');
  };
  return (
    <section className="bi-section">
      <p className="bot-hint">{tr('Lo que {name} recuerda entre tareas.', { name })}</p>
      <form className="bi-add" onSubmit={(event) => { event.preventDefault(); void add(); }}>
        <input className="input" aria-label={tr('Nuevo recuerdo')} placeholder={tr('Añade algo que deba recordar')} maxLength={300} value={text} onChange={(event) => setText(event.target.value)} />
        <button type="submit" className="btn" disabled={!text.trim()}>{tr('Añadir')}</button>
      </form>
      {memories && !memories.length && <p className="bi-empty">{tr('Todavía no recuerda nada.')}</p>}
      <ul className="bi-list">{memories?.map((m) => (
        <li key={m.id}>
          <div><p className="selectable">{m.content}</p><small>{m.author === 'user' ? tr('Lo añadiste tú') : tr('Lo aprendió')} · {fmtRelative(m.createdAt)}</small></div>
          <button type="button" className="btn-icon" aria-label={tr('Olvidar: {text}', { text: m.content })} onClick={() => void act(() => botsApi.deleteMemory(botId, m.id))}><Trash2 size={13} aria-hidden /></button>
        </li>
      ))}</ul>
    </section>
  );
}

function Tasks({ summary }: { summary: BotSummary }) {
  const tasks = useBots((s) => s.thread?.tasks);
  const act = useBots((s) => s.act);
  return (
    <section className="bi-section">
      {tasks && !tasks.length && <p className="bi-empty">{tr('Sin tareas todavía.')}</p>}
      <ul className="bi-list">{tasks?.slice().reverse().map((t) => (
        <li key={t.id}>
          <div>
            <p>{t.summary || t.prompt || tr('{n} archivos', { n: t.attachments.length })}</p>
            <small>{taskLine(t, summary.bot)} · {fmtRelative(t.finishedAt ?? t.startedAt ?? t.createdAt)}</small>
          </div>
          {t.state === 'queued' && <button type="button" className="btn-icon" aria-label={tr('Quitar de la cola: {text}', { text: t.prompt })} onClick={() => void act(() => botsApi.closeTask(t.id))}><X size={13} aria-hidden /></button>}
        </li>
      ))}</ul>
    </section>
  );
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const mega = bytes >= 1024 ** 2;
  return `${fmt.number(bytes / (mega ? 1024 ** 2 : 1024), { maximumFractionDigits: mega ? 1 : 0 })} ${mega ? 'MB' : 'KB'}`;
}

function Files({ summary }: { summary: BotSummary }) {
  const { id } = summary.bot;
  const act = useBots((s) => s.act);
  const [state, setState] = useState<{ files?: BotFile[]; error?: string }>({});
  // Se vuelve a leer al cambiar de turno: es cuando el bot deja archivos nuevos.
  useEffect(() => {
    let alive = true;
    botsApi.files(id).then((files) => { if (alive) setState({ files }); }, (e) => { if (alive) setState({ error: errorText(e) }); });
    return () => { alive = false; };
  }, [id, summary.turnsToday, summary.task?.state]);
  return (
    <section className="bi-section">
      <button type="button" className="btn" onClick={() => void act(() => botsApi.reveal(id))}><FolderOpen size={14} aria-hidden /> {tr('Abrir su carpeta')}</button>
      <p className="bot-hint">{tr('Las copias de seguridad de Duovra no incluyen estos archivos.')}</p>
      {state.error && <p className="work-error">{state.error}</p>}
      {state.files && !state.files.length && <p className="bi-empty">{tr('Su carpeta está vacía.')}</p>}
      <ul className="bi-list">{state.files?.map((f) => (
        <li key={f.path}>
          <button type="button" className="bi-file" onClick={() => void act(() => botsApi.reveal(id, f.path))}><p>{f.path}</p><small>{fileSize(f.size)} · {fmtRelative(f.modifiedAt)}</small></button>
        </li>
      ))}</ul>
    </section>
  );
}
