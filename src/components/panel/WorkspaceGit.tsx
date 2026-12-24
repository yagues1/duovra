import { ArrowLeft, AtSign, Bot, ChevronRight, Folder, GitBranch, GitCommitHorizontal, GitCompare, GitPullRequestArrow, Minus, PanelRightOpen, Plus, Trash2, Undo2, Upload } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { CopyButton } from '../chat/Markdown';
import { openDiffTab } from '../chat/TimelineItems';
import { api, errorText, type BranchCommit, type BranchReview, type GitAction, type GitEntry, type GitScope } from '../../lib/ipc';
import { parseUnified, TURN_DIFF_PATH } from '../../lib/diff';
import { basename, relativeTo } from '../../lib/format';
import { changeInfo, changeLines, unifiedInfo } from '../../lib/changes';
import type { AgentId, FileChange } from '../../lib/types';
import { PROVIDERS } from '../../lib/providers';
import { useStore } from '../../state/store';
import { confirmDialog } from '../ui/Dialog';
import { tr } from '../../i18n';
import { ChangeStats, DiffNotice, turnDiffTitle } from './ChangeStats';
import { ChangeRows } from './DiffParts';
import { DiffViewer } from './DiffViewer';
import { FileIdentity } from './FileIdentity';
import { fileKind, gitLetter } from './fileKinds';
import { WindowedList } from './WindowedList';
import { gitGroups, RefreshButton, useWorkspaceQuery, type GitViewResult } from './WorkspaceViews';
import { mentionInChat } from '../../lib/workbenchDrag';
import { reviewBranchWithOtherAgent, reviewerFor } from '../worktrees/worktreeActions';

export interface LatestTurnChanges { changes: FileChange[]; agent?: AgentId | null; live: boolean }
type Selection = { kind: 'git'; path: string; scope: GitScope } | { kind: 'turn'; change: FileChange } | { kind: 'commit'; commit: BranchCommit };
/** Ámbito del estado de Git (1.0.28): cambios locales, diff de la rama frente a su base o sus commits. */
export type GitView = 'local' | 'branch' | 'commits';
const EMPTY: GitEntry[] = [];

/** Rama por defecto conocida en la interfaz; el backend además reconoce la de `origin/HEAD`. */
export const isDefaultBranch = (branch: string | undefined | null) => branch === 'main' || branch === 'master';

/** GitHub CLI se consulta una vez por sesión: sin `gh`, «Crear PR» no aparece. */
let ghProbe: Promise<boolean> | null = null;
function useGhAvailable() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let alive = true;
    ghProbe ??= api.ghAvailable().catch(() => false);
    void ghProbe.then((v) => { if (alive) setAvailable(v); });
    return () => { alive = false; };
  }, []);
  return available;
}

/**
 * Workbench · Cambios (1.0.22): rama actual, selector entre los cambios del último turno y el
 * estado de Git, acciones reales (preparar, quitar y descartar) y visor de diffs integrado.
 */
export function WorkspaceGit({ projectId, result, refresh, latest, root }: {
  projectId: string; result: GitViewResult; refresh: () => void; latest?: LatestTurnChanges; root?: string;
}) {
  const status = result.data;
  const entries = status?.entries ?? EMPTY;
  const groups = useMemo(() => gitGroups(entries), [entries]);
  const turnCount = latest?.changes.filter((c) => c.path !== TURN_DIFF_PATH).length ?? 0;
  const [mode, setMode] = useState<'turn' | 'git'>(() => latest?.live && latest.changes.length ? 'turn' : 'git');
  const [view, setView] = useState<GitView>('local');
  const [branchRevision, setBranchRevision] = useState(0);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  // 1.0.31: despliega archivos nuevos automáticamente cuando son pocos (≤ 25) para ver su diff al
  // instante; con listados grandes se conserva plegado por rendimiento.
  const [untrackedToggle, setUntrackedToggle] = useState<boolean | null>(null);
  const showUntracked = untrackedToggle ?? (groups.untrackedCount > 0 && groups.untrackedCount <= 25);
  const trackedLimited = status?.limited || !!result.reconciliationError;

  const apply = async (action: GitAction, paths: string[], scope?: GitScope) => {
    if (!paths.length || busy) return;
    if (action === 'discard') {
      const untracked = scope === 'untracked';
      const ok = await confirmDialog({
        title: paths.length === 1
          ? (untracked ? tr('¿Eliminar {name}?', { name: basename(paths[0]) }) : tr('¿Descartar los cambios de {name}?', { name: basename(paths[0]) }))
          : (untracked ? tr('¿Eliminar {n} archivos sin seguimiento?', { n: paths.length }) : tr('¿Descartar los cambios de {n} archivos?', { n: paths.length })),
        body: untracked
          ? tr('Los archivos se borrarán del disco. Git no los conoce, así que no se pueden recuperar desde Git.')
          : tr('Se perderán los cambios sin preparar de estos archivos. Los cambios ya preparados se conservan. No se puede deshacer desde Duovra.'),
        confirmLabel: untracked ? tr('Eliminar') : tr('Descartar'),
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await api.gitApply(projectId, action, paths);
      if (selected?.kind === 'git' && paths.includes(selected.path)) setSelected(null);
    } catch (error) {
      useStore.getState().toast(errorText(error), 'error');
    } finally {
      setBusy(false);
      refresh();
      window.dispatchEvent(new Event('duovra:git-refresh'));
    }
  };

  if (selected) {
    return selected.kind === 'git'
      ? <GitDiffPane projectId={projectId} path={selected.path} scope={selected.scope} back={() => setSelected(null)} busy={busy} apply={apply} />
      : selected.kind === 'commit'
        ? <CommitDiffPane projectId={projectId} commit={selected.commit} back={() => setSelected(null)} />
        : <TurnDiffPane change={selected.change} root={root} back={() => setSelected(null)} />;
  }
  const refreshAll = () => { refresh(); setBranchRevision((n) => n + 1); };

  const atLeast = (n: number, limited?: boolean) => limited ? tr('Al menos {n}', { n }) : String(n);
  const row = (scope: GitScope) => (entry: GitEntry) => <GitRow key={entry.path + scope} entry={entry} scope={scope} busy={busy}
    open={() => setSelected({ kind: 'git', path: entry.path, scope })} apply={apply} />;
  return <div className="workspace-view wg">
    <div className="wf-toolbar">
      <GitBranch size={14} aria-hidden className="wf-root-ic" />
      <span className="wg-branch">{status?.repository ? status.branch : tr('Repositorio Git')}</span>
      {status?.initial && <span className="wf-meta">{tr('Rama sin commits')}</span>}
      {/* 1.0.29: el ámbito comparte fila con la rama; ya no se apila una tercera barra de pestañas. */}
      {mode === 'git' && status?.repository && <div className="wg-scope" role="radiogroup" aria-label={tr('Ámbito del diff')}>
        {([['local', tr('Cambios locales')], ['branch', tr('Rama')], ['commits', tr('Commits')]] as const).map(([id, label]) =>
          <button key={id} type="button" role="radio" aria-checked={view === id} onClick={() => setView(id)}>{label}</button>)}
      </div>}
      <RefreshButton label={tr('Actualizar Git')} onClick={refreshAll} />
    </div>
    <div className="wg-nav">
    <div className="wg-switch" role="tablist" aria-label={tr('Origen de los cambios')}>
      <button type="button" role="tab" aria-selected={mode === 'turn'} onClick={() => setMode('turn')} disabled={!latest?.changes.length}>
        <Bot size={13} aria-hidden />{tr('Último turno')}<span className="atl-pill-n">{turnCount}</span>
      </button>
      <button type="button" role="tab" aria-selected={mode === 'git'} onClick={() => setMode('git')}>
        <GitBranch size={13} aria-hidden />{tr('Estado de Git')}<span className="atl-pill-n">{status?.repository ? atLeast(groups.tracked, trackedLimited) : '—'}</span>
      </button>
    </div>
    </div>
    <div className="workspace-scroll" aria-busy={result.pending || busy || undefined}>
      {mode === 'turn' ? <TurnList latest={latest} root={root} select={(change) => setSelected({ kind: 'turn', change })} />
      : view !== 'local' && status?.repository ? <BranchView projectId={projectId} root={root} view={view} revision={branchRevision}
          open={(path) => setSelected({ kind: 'git', path, scope: 'branch' })} openCommit={(commit) => setSelected({ kind: 'commit', commit })} /> : <>
        {result.pending && !status && <p className="workspace-note" role="status">{tr('Consultando Git…')}</p>}
        {result.error && <p className="workspace-note" role="status">{result.error} {result.retryTracked && <RefreshButton label={tr('Reintentar seguidos')} onClick={result.retryTracked} />}</p>}
        {status && !status.repository && <p className="workspace-note">{tr('La carpeta no pertenece a un repositorio Git.')}</p>}
        {status?.repository && <>
          {result.reconciling && <p className="workspace-note" role="status">{tr('Comprobando rutas con cambios de ámbito…')}</p>}
          {result.reconciliationError && <p className="workspace-note" role="status">{tr('No se pudo confirmar el estado de algunas rutas.')}</p>}
          {status.limited && <p className="workspace-note">{tr('La lista está limitada.')}</p>}
          {!result.pending && !result.error && !groups.tracked && !groups.untrackedCount && <p className="workspace-note">{tr('Árbol de trabajo limpio: no hay cambios.')}</p>}
          <CommitBar projectId={projectId} branch={status.initial ? null : status.branch} staged={groups.staged.length} busy={busy} setBusy={setBusy} done={refreshAll} />
          {groups.staged.length > 0 && <GitGroup title={tr('Preparados (staged)')} count={groups.staged.length} actions={<>
            <GroupButton icon={<Minus size={12} />} label={tr('Quitar todo')} disabled={busy} onClick={() => void apply('unstage', groups.staged.map((e) => e.path))} />
          </>}><WindowedList items={groups.staged} rowHeight={30} label={tr('Preparados (staged)')} render={row('staged')} /></GitGroup>}
          {groups.unstaged.length > 0 && <GitGroup title={tr('Sin preparar (unstaged)')} count={groups.unstaged.length} actions={<>
            <GroupButton icon={<Undo2 size={12} />} label={tr('Descartar todo')} tone="danger" disabled={busy}
              onClick={() => void apply('discard', groups.unstaged.map((e) => e.path), 'unstaged')} />
            <GroupButton icon={<Plus size={12} />} label={tr('Preparar todo')} disabled={busy} onClick={() => void apply('stage', groups.unstaged.map((e) => e.path))} />
          </>}><WindowedList items={groups.unstaged} rowHeight={30} label={tr('Sin preparar (unstaged)')} render={row('unstaged')} /></GitGroup>}
          {(result.untrackedPending || result.untrackedError || groups.untrackedCount > 0) && <GitGroup title={tr('Sin seguimiento')}
            count={result.untrackedPending ? '…' : result.untrackedError ? '—' : atLeast(groups.untrackedCount, result.untrackedLimited)}
            open={showUntracked} toggle={() => setUntrackedToggle(!showUntracked)} actions={groups.untrackedCount > 0 ? <>
              <GroupButton icon={<Plus size={12} />} label={tr('Preparar todo')} disabled={busy}
                onClick={() => void apply('stage', groups.untracked.filter((e) => !e.path.endsWith('/')).map((e) => e.path))} />
            </> : result.untrackedError && result.retryUntracked ? <RefreshButton label={tr('Reintentar sin seguimiento')} onClick={result.retryUntracked} /> : null}>
            {result.untrackedLimited && <p className="workspace-note">{tr('La enumeración de archivos nuevos es incompleta.')}</p>}
            <WindowedList items={groups.untracked} rowHeight={30} label={tr('Sin seguimiento')} render={row('untracked')} />
          </GitGroup>}
        </>}
      </>}
    </div>
  </div>;
}

function GitGroup({ title, count, actions, open = true, toggle, children }: {
  title: string; count: number | string; actions?: React.ReactNode; open?: boolean; toggle?: () => void; children: React.ReactNode;
}) {
  return <section className="wg-group" role="group" aria-label={title}>
    <header className="wg-group-head">
      {toggle ? <button type="button" className="wg-group-toggle" aria-expanded={open} onClick={toggle}>
        <ChevronRight size={12} className="workspace-chevron" aria-hidden /><h4>{title}</h4>
      </button> : <h4>{title}</h4>}
      <span className="atl-pill-n">{count}</span>
      <span className="wg-group-actions">{actions}</span>
    </header>
    {open && children}
  </section>;
}

function GroupButton({ icon, label, onClick, disabled, tone }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; tone?: 'danger' }) {
  // Con poco ancho la etiqueta se oculta: el nombre accesible no depende de ella.
  return <button type="button" className="wg-action" data-tone={tone} aria-label={label} disabled={disabled} onClick={onClick}>{icon}<span>{label}</span></button>;
}

function GitRow({ entry, scope, busy, open, apply }: {
  entry: GitEntry; scope: GitScope; busy: boolean; open: () => void; apply: (action: GitAction, paths: string[], scope?: GitScope) => Promise<void>;
}) {
  const nested = entry.path.endsWith('/');
  const status = gitLetter(scope === 'staged' ? { ...entry, worktree: '.' } : entry);
  const name = basename(entry.path.replace(/\/$/, ''));
  const { Icon, tone } = fileKind(name);
  const folder = entry.path.replace(/\/$/, '').includes('/') ? entry.path.slice(0, entry.path.replace(/\/$/, '').lastIndexOf('/')) : '';
  if (nested) return <div className="workspace-row wf-row" data-nested>
    <span className="git-nested"><Folder size={14} aria-hidden /><span className="workspace-name">{entry.path}</span></span>
    <CopyButton text={entry.path} label={tr('Copiar ruta de {name}', { name: entry.path })} />
  </div>;
  return <div className="workspace-row wf-row wg-row">
    <button type="button" onClick={open}>
      <Icon size={14} aria-hidden className="wf-ic" data-tone={tone} />
      <span className="workspace-name">{name}</span>
      {folder && <span className="wf-detail">{folder}</span>}
      {status && <span className="wf-git" data-tone={status.tone} aria-label={status.label}>{status.letter}</span>}
    </button>
    <span className="wf-actions">
      {scope !== 'staged' && <button type="button" className="btn-icon" disabled={busy} aria-label={scope === 'untracked' ? tr('Eliminar {name}', { name }) : tr('Descartar cambios de {name}', { name })}
        onClick={() => void apply('discard', [entry.path], scope)}>
        {scope === 'untracked' ? <Trash2 size={13} aria-hidden /> : <Undo2 size={13} aria-hidden />}
      </button>}
      {scope === 'staged'
        ? <button type="button" className="btn-icon" disabled={busy} aria-label={tr('Quitar {name} del índice', { name })}
          onClick={() => void apply('unstage', [entry.path])}><Minus size={14} aria-hidden /></button>
        : <button type="button" className="btn-icon" disabled={busy} aria-label={tr('Preparar {name}', { name })}
          onClick={() => void apply('stage', [entry.path])}><Plus size={14} aria-hidden /></button>}
    </span>
  </div>;
}

function TurnList({ latest, root, select }: { latest?: LatestTurnChanges; root?: string; select: (change: FileChange) => void }) {
  if (!latest?.changes.length) return <p className="workspace-note">{tr('El último turno del agente no cambió archivos.')}</p>;
  return <section className="wg-group" aria-label={tr('Cambios del agente')}>
    <header className="wg-group-head">
      <h4>{latest.live ? tr('Cambios del turno en curso') : tr('Cambios del último turno')}</h4>
      {latest.agent && <span className="wf-meta">{PROVIDERS[latest.agent]?.name ?? latest.agent}</span>}
    </header>
    <ChangeRows changes={latest.changes} root={root} onSelect={select} />
  </section>;
}

const scopeName = (scope: GitScope) => ({ staged: tr('Preparado (staged)'), unstaged: tr('Sin preparar (unstaged)'), untracked: tr('Sin seguimiento'), branch: tr('Cambios de la rama') })[scope];

function PaneHead({ back, path, sub, children }: { back: () => void; path: string; sub: string; children?: React.ReactNode }) {
  const { Icon, tone } = fileKind(basename(path));
  return <div className="wf-toolbar">
    <button type="button" className="btn-icon" aria-label={tr('Volver a la lista')} onClick={back} autoFocus>
      <ArrowLeft size={14} aria-hidden />
    </button>
    <Icon size={14} aria-hidden className="wf-ic" data-tone={tone} />
    <span className="wf-peek-title"><strong>{basename(path)}</strong><small>{sub}</small></span>
    {children}
  </div>;
}

function GitDiffPane({ projectId, path, scope, back, busy, apply }: {
  projectId: string; path: string; scope: GitScope; back: () => void; busy: boolean;
  apply: (action: GitAction, paths: string[], scope?: GitScope) => Promise<void>;
}) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const onRefresh = () => setRevision((n) => n + 1);
    window.addEventListener('duovra:git-refresh', onRefresh);
    return () => window.removeEventListener('duovra:git-refresh', onRefresh);
  }, []);
  const read = useMemo(() => () => api.gitDiff(projectId, path, scope), [projectId, path, scope]);
  const result = useWorkspaceQuery(read, revision);
  const patch = result.data;
  const lines = useMemo(() => parseUnified(patch?.diff ?? ''), [patch]);
  const info = patch ? unifiedInfo(patch.diff) : { state: 'unavailable' as const };
  return <div className="workspace-view wf-peek" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } }}>
    <PaneHead back={back} path={path} sub={`${scopeName(scope)} · ${path}`}>
      <span className="wg-stats"><ChangeStats info={patch?.limited ? { ...info, state: 'partial' } : info} /></span>
    </PaneHead>
    <div className="min-h-0 flex-1 overflow-auto" aria-busy={result.pending || undefined}>
      {result.pending && !patch && <p className="workspace-note" role="status">{tr('Cargando diff…')}</p>}
      {result.error && <p className="workspace-note" role="status">{result.error}</p>}
      {patch?.limited && <p className="workspace-note">{tr('El diff supera el límite de vista.')}</p>}
      {patch && !patch.diff && !patch.limited && <p className="workspace-note" role="status">{tr('El archivo ya no presenta cambios en este ámbito.')}</p>}
      {patch && <><DiffNotice info={info} />
        {lines.length > 0 && <DiffViewer lines={lines} commentPath={path} toolbar={<span className="dv-actions">
          {scope === 'branch' ? null : scope === 'staged'
            ? <button type="button" className="wg-action" disabled={busy} onClick={() => void apply('unstage', [path])}><Minus size={12} aria-hidden /><span>{tr('Quitar del índice')}</span></button>
            : <>
              <button type="button" className="wg-action" data-tone="danger" disabled={busy} onClick={() => void apply('discard', [path], scope)}>
                {scope === 'untracked' ? <Trash2 size={12} aria-hidden /> : <Undo2 size={12} aria-hidden />}<span>{scope === 'untracked' ? tr('Eliminar') : tr('Descartar')}</span>
              </button>
              <button type="button" className="wg-action" disabled={busy} onClick={() => void apply('stage', [path])}><Plus size={12} aria-hidden /><span>{tr('Preparar')}</span></button>
            </>}
          <CopyButton text={patch.diff} label={tr('Copiar diff Git')} />
          <button type="button" className="btn-icon" aria-label={tr('Mencionar {name} en el chat', { name: basename(path) })}
            onClick={() => mentionInChat(path)}><AtSign size={13} aria-hidden /></button>
          <RefreshButton label={tr('Recargar diff Git')} onClick={() => setRevision((n) => n + 1)} />
        </span>} />}</>}
    </div>
  </div>;
}

function TurnDiffPane({ change, root, back }: { change: FileChange; root?: string; back: () => void }) {
  const lines = useMemo(() => changeLines(change), [change]);
  const info = changeInfo(change);
  const isFile = change.path !== TURN_DIFF_PATH;
  return <div className="workspace-view wf-peek" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } }}>
    <PaneHead back={back} path={isFile ? change.path : turnDiffTitle(info)} sub={tr('Cambio del agente')}>
      <span className="wg-stats"><ChangeStats info={info} /></span>
    </PaneHead>
    {isFile && <p className="wg-path"><FileIdentity path={change.path} root={root} paths={[change.path]} /></p>}
    <div className="min-h-0 flex-1 overflow-auto">
      <DiffNotice info={info} />
      {lines.length > 0 && <DiffViewer lines={lines} commentPath={isFile ? relativeTo(change.path, root) : undefined} toolbar={<span className="dv-actions">
        <button type="button" className="btn-icon" aria-label={tr('Abrir en una pestaña')} onClick={() => openDiffTab(change)}>
          <PanelRightOpen size={13} aria-hidden />
        </button>
      </span>} />}
    </div>
  </div>;
}

/**
 * Commit, push y PR desde Cambios (1.0.28). El commit solo confirma lo preparado y avisa antes de
 * hacerlo en la rama por defecto; el push pide confirmación y nunca se fuerza; «Crear PR» abre el
 * formulario de GitHub en el navegador y solo aparece si GitHub CLI está instalado.
 */
function CommitBar({ projectId, branch, staged, busy, setBusy, done }: {
  projectId: string; branch: string | null; staged: number; busy: boolean; setBusy: (busy: boolean) => void; done: () => void;
}) {
  const [message, setMessage] = useState('');
  // Plegado (1.0.29): el campo solo se despliega con archivos preparados o al pulsar «Commit…».
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? staged > 0;
  const fieldId = useId();
  const gh = useGhAvailable();
  const toast = useStore.getState().toast;
  const run = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await task(); } catch (error) { toast(errorText(error), 'error'); } finally {
      setBusy(false);
      done();
      window.dispatchEvent(new Event('duovra:git-refresh'));
    }
  };
  const confirmDefault = (name: string) => confirmDialog({
    title: tr('¿Hacer commit directamente en «{branch}»?', { branch: name }),
    body: tr('«{branch}» es la rama por defecto del repositorio. Lo habitual es trabajar en una rama o worktree propio y integrarlo después.', { branch: name }),
    confirmLabel: tr('Commit en «{branch}»', { branch: name }), danger: true,
  });
  const commit = () => run(async () => {
    const allow = isDefaultBranch(branch) ? await confirmDefault(branch!) : false;
    if (isDefaultBranch(branch) && !allow) return;
    let outcome = await api.gitCommit(projectId, message, allow);
    // La rama por defecto que solo conoce el backend (`origin/HEAD`) también se confirma antes.
    if (!outcome.committed && outcome.defaultBranch) {
      if (!await confirmDefault(outcome.defaultBranch)) return;
      outcome = await api.gitCommit(projectId, message, true);
    }
    if (outcome.committed) {
      setMessage('');
      setOpen(null);
      toast(tr('Commit {sha} creado', { sha: outcome.sha ?? '' }));
    }
  });
  const push = () => run(async () => {
    if (!branch) return;
    const ok = await confirmDialog({
      title: tr('¿Hacer push de «{branch}»?', { branch }),
      body: (isDefaultBranch(branch) ? tr('Atención: es la rama por defecto.') + ' ' : '')
        + tr('Se enviarán los commits de la rama a su upstream (o a «origin», que quedará como upstream). Nunca se fuerza.'),
      confirmLabel: tr('Hacer push'),
    });
    if (!ok) return;
    const outcome = await api.gitPush(projectId);
    toast(tr('Push de «{branch}» a {remote} completado', { branch: outcome.branch, remote: outcome.remote }));
  });
  const pr = () => run(async () => {
    await api.ghPrCreate(projectId);
    toast(tr('Formulario del PR abierto en el navegador'));
  });
  return <section className="wg-commit" aria-label={tr('Commit y push')} data-expanded={expanded || undefined}>
    <div className="wg-commit-bar">
      <button type="button" className="wg-action" aria-expanded={expanded} aria-controls={fieldId} disabled={busy && !expanded}
        onClick={() => setOpen(!expanded)}>
        <GitCommitHorizontal size={12} aria-hidden /><span>{tr('Commit…')}</span>
      </button>
      <button type="button" className="wg-action" disabled={busy || !branch} onClick={() => void push()}>
        <Upload size={12} aria-hidden /><span>{tr('Push')}</span>
      </button>
      {gh && <button type="button" className="wg-action" disabled={busy || !branch} onClick={() => void pr()}>
        <GitPullRequestArrow size={12} aria-hidden /><span>{tr('Crear PR')}</span>
      </button>}
    </div>
    {expanded && <div className="wg-commit-compose" id={fieldId}>
      <textarea rows={1} value={message} disabled={busy} onChange={(e) => setMessage(e.target.value)} aria-label={tr('Mensaje del commit')}
        autoFocus={open === true}
        placeholder={staged ? tr('Mensaje del commit') : tr('Prepara archivos para hacer commit')}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !message) { e.preventDefault(); setOpen(false); }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && staged && message.trim()) { e.preventDefault(); void commit(); }
        }} />
      <button type="button" className="wg-action" data-tone="primary" disabled={busy || !staged || !message.trim() || !branch} onClick={() => void commit()}>
        <span>{staged ? tr('Commit ({n})', { n: staged }) : tr('Commit')}</span>
      </button>
    </div>}
    {expanded && isDefaultBranch(branch) && <p className="wg-commit-warn" role="note">{tr('Estás en la rama por defecto «{branch}».', { branch: branch! })}</p>}
  </section>;
}

/** Cambios › Rama y Commits (1.0.28): diff de la rama frente a su base y sus commits propios. */
function BranchView({ projectId, root, view, revision, open, openCommit }: {
  projectId: string; root?: string; view: Exclude<GitView, 'local'>; revision: number;
  open: (path: string) => void; openCommit: (commit: BranchCommit) => void;
}) {
  const read = useMemo(() => () => api.gitBranchReview(projectId), [projectId]);
  const result = useWorkspaceQuery<BranchReview>(read, revision);
  const review = result.data;
  const reviewer = useStore((s) => {
    const id = s.activeConversationId;
    return reviewerFor(id ? s.prefs[id]?.agent ?? s.conversations.find((c) => c.id === id)?.lastAgent : null);
  });
  if (result.pending && !review) return <p className="workspace-note" role="status">{tr('Consultando la rama…')}</p>;
  if (result.error) return <p className="workspace-note" role="status">{result.error}</p>;
  if (!review) return null;
  return <>
    <p className="wg-base">
      <GitCompare size={13} aria-hidden />
      <span>{tr('«{branch}» frente a «{base}»', { branch: review.branch ?? tr('HEAD separado'), base: review.base })}</span>
      <button type="button" className="wg-action" disabled={!review.files.length} onClick={() => reviewBranchWithOtherAgent(review, root ?? '')}>
        <Bot size={12} aria-hidden /><span>{tr('Revisar con {agent}', { agent: PROVIDERS[reviewer].short })}</span>
      </button>
    </p>
    {review.limited && <p className="workspace-note">{tr('La lista está limitada.')}</p>}
    {view === 'branch' ? <GitGroup title={tr('Archivos de la rama')} count={review.files.length}>
      {review.files.length ? <WindowedList items={review.files} rowHeight={30} label={tr('Archivos de la rama')} render={(entry) =>
        <BranchRow key={entry.path} entry={entry} open={() => open(entry.path)} />} />
        : <p className="workspace-note">{tr('La rama no tiene cambios respecto a su base.')}</p>}
    </GitGroup> : <GitGroup title={tr('Commits de la rama')} count={review.commits.length}>
      {review.commits.length ? <ul className="wg-commits">{review.commits.map((c) => <li key={c.sha}>
        <button type="button" onClick={() => openCommit(c)}>
          <code>{c.short}</code><span className="workspace-name">{c.subject}</span>
          <span className="wf-detail">{c.author} · {new Date(c.time * 1000).toLocaleDateString()}</span>
        </button>
      </li>)}</ul> : <p className="workspace-note">{tr('La rama no tiene commits propios.')}</p>}
    </GitGroup>}
  </>;
}

function BranchRow({ entry, open }: { entry: GitEntry; open: () => void }) {
  const status = gitLetter({ ...entry, worktree: '.' });
  const name = basename(entry.path);
  const { Icon, tone } = fileKind(name);
  const folder = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';
  return <div className="workspace-row wf-row wg-row">
    <button type="button" aria-label={entry.path} onClick={open}>
      <Icon size={14} aria-hidden className="wf-ic" data-tone={tone} />
      <span className="workspace-name">{name}</span>
      {folder && <span className="wf-detail">{folder}</span>}
      {status && <span className="wf-git" data-tone={status.tone} aria-label={status.label}>{status.letter}</span>}
    </button>
  </div>;
}

function CommitDiffPane({ projectId, commit, back }: { projectId: string; commit: BranchCommit; back: () => void }) {
  const [revision, setRevision] = useState(0);
  const read = useMemo(() => () => api.gitCommitDiff(projectId, commit.sha), [projectId, commit.sha]);
  const result = useWorkspaceQuery(read, revision);
  const patch = result.data;
  const lines = useMemo(() => parseUnified(patch?.diff ?? ''), [patch]);
  return <div className="workspace-view wf-peek" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } }}>
    <div className="wf-toolbar">
      <button type="button" className="btn-icon" aria-label={tr('Volver a la lista')} onClick={back} autoFocus>
        <ArrowLeft size={14} aria-hidden />
      </button>
      <GitCommitHorizontal size={14} aria-hidden className="wf-ic" />
      <span className="wf-peek-title"><strong>{commit.subject}</strong><small>{commit.short} · {commit.author}</small></span>
    </div>
    <div className="min-h-0 flex-1 overflow-auto" aria-busy={result.pending || undefined}>
      {result.pending && !patch && <p className="workspace-note" role="status">{tr('Cargando diff…')}</p>}
      {result.error && <p className="workspace-note" role="status">{result.error}</p>}
      {patch?.limited && <p className="workspace-note">{tr('El diff supera el límite de vista.')}</p>}
      {patch && !patch.diff && <p className="workspace-note">{tr('El commit no cambia archivos de este espacio.')}</p>}
      {lines.length > 0 && <DiffViewer lines={lines} toolbar={<span className="dv-actions">
        <CopyButton text={patch?.diff ?? ''} label={tr('Copiar diff del commit')} />
        <RefreshButton label={tr('Recargar diff')} onClick={() => setRevision((n) => n + 1)} />
      </span>} />}
    </div>
  </div>;
}
