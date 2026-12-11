import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { CircleAlert, Copy, FolderOpen, GitBranch, Info, TriangleAlert } from 'lucide-react';
import { api, errorText } from '../../lib/ipc';
import type { Project } from '../../lib/types';
import {
  fmtBytes, type GitWorktree, type HookReport, type RemovalCheck, type Worktree, type WorktreeCreateRequest, type WorktreePreflight, type WorktreePrepareResult,
  type WorktreeSetupInfo, type WorktreeStatus,
} from '../../lib/worktrees';
import { configOf, draftOf, HookLog, HookSummary, sameConfig, saveSetupConfig, SetupSection, setupProblem, useSetupLog, type SetupDraft } from './WorktreeSetup';
import { useStore } from '../../state/store';
import { cleanupCandidates, cleanupVerdict, preselected, type CleanupVerdict } from '../../lib/worktreeCleanup';
import { tr } from '../../i18n';
import { trBackend } from '../../i18n/backend';

/**
 * Diálogos de worktrees (1.0.9): crear, importar, estado y espacio, y retirar o eliminar.
 * Un único anfitrión; se abren como `openWorktreeDialog({...})`.
 */
type Request =
  /** `onCreated` (1.0.11): quien abre el diálogo decide qué hacer con el worktree creado (p. ej. bifurcar en él). */
  | { kind: 'create'; project: Project; onCreated?: (worktree: Worktree) => void }
  | { kind: 'import'; project: Project }
  | { kind: 'info'; worktree: Worktree }
  | { kind: 'remove'; worktree: Worktree }
  /** 1.0.26: revisar y eliminar de una vez los worktrees limpios o ya fusionados del proyecto. */
  | { kind: 'cleanup'; project: Project };

const useRequest = create<{ req: Request | null; set: (req: Request | null) => void }>((set) => ({ req: null, set: (req) => set({ req }) }));

export function openWorktreeDialog(req: Request) {
  useRequest.getState().set(req);
}

export function WorktreeDialogHost() {
  const { req, set } = useRequest();
  if (!req) return null;
  const close = () => set(null);
  return createPortal(
    req.kind === 'create' ? <CreateDialog project={req.project} close={close} onCreated={req.onCreated} />
      : req.kind === 'import' ? <ImportDialog project={req.project} close={close} />
      : req.kind === 'info' ? <InfoDialog worktree={req.worktree} close={close} />
      : req.kind === 'cleanup' ? <CleanupDialog project={req.project} close={close} />
      : <RemoveDialog worktree={req.worktree} close={close} />,
    document.body,
  );
}

export function Shell({ title, close, children, footer, wide }: { title: string; close: () => void; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return (
    <dialog ref={ref} className={`surface-popup request-dialog wt-dialog m-auto p-0 ${wide ? 'w-[540px]' : 'w-[460px]'} max-w-[calc(100vw-32px)]`}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="p-5">
        <h2 id={`${id}-title`} className="m-0 text-[16px] font-semibold">{title}</h2>
        <div className="wt-body">{children}</div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div>
      </div>
    </dialog>
  );
}

function Problems({ errors, warnings }: { errors: string[]; warnings: string[] }) {
  if (!errors.length && !warnings.length) return null;
  return (
    <ul className="wt-problems" role="status">
      {errors.map((text) => <li key={text} data-tone="error"><CircleAlert size={13} aria-hidden /> {trBackend(text)}</li>)}
      {warnings.map((text) => <li key={text} data-tone="warn"><TriangleAlert size={13} aria-hidden /> {trBackend(text)}</li>)}
    </ul>
  );
}

/** Nombre legible → segmento válido para carpeta y rama (`Nueva función` → `nueva-funcion`). */
export function slugify(name: string): string {
  const out = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9/]+/g, '-').replace(/\/{2,}/g, '/').replace(/(^[-/]+|[-/]+$)/g, '').replace(/-\/|\/-/g, '/');
  return out.slice(0, 60) || 'worktree';
}

const join = (dir: string, leaf: string) => `${dir.replace(/[\\/]+$/, '')}\\${leaf.replace(/\//g, '-')}`;

function CreateDialog({ project, close, onCreated }: { project: Project; close: () => void; onCreated?: (worktree: Worktree) => void }) {
  const upsert = useStore((s) => s.upsertWorktree);
  const selectSpace = useStore((s) => s.selectSpace);
  const toast = useStore((s) => s.toast);
  const [pf, setPf] = useState<WorktreePreflight | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [newBranch, setNewBranch] = useState(true);
  const [branch, setBranch] = useState('');
  const [base, setBase] = useState('');
  const [path, setPath] = useState('');
  const [dir, setDir] = useState('');
  const [edited, setEdited] = useState({ branch: false, path: false });
  const [check, setCheck] = useState<WorktreePreflight | null>(null);
  const [checking, setChecking] = useState(false);
  const [creating, setCreating] = useState(false);
  // 1.0.27: preparación (archivos ignorados que se copian y scripts del proyecto).
  const [setupInfo, setSetupInfo] = useState<WorktreeSetupInfo | null>(null);
  const [setupDraft, setSetupDraft] = useState<SetupDraft>({ include: '', setup: '', teardown: '' });
  const [runSetup, setRunSetup] = useState(true);
  const [prepared, setPrepared] = useState<{ worktree: Worktree; result: WorktreePrepareResult | null; error: string | null } | null>(null);
  const [preparingId, setPreparingId] = useState<string | null>(null);
  const log = useSetupLog(preparingId);
  const fieldId = useId();

  useEffect(() => {
    api.worktreeSetupConfig(project.id).then((info) => { setSetupInfo(info); setSetupDraft(draftOf(info.config)); }, () => undefined);
  }, [project.id]);

  useEffect(() => {
    api.worktreePreflight(project.id).then((p) => {
      setPf(p);
      setName(p.suggestedName);
      setBranch(p.suggestedBranch);
      setBase(p.mainBranch ?? 'HEAD');
      setPath(p.suggestedPath);
      setDir(p.baseDir);
    }, (err) => setLoadError(errorText(err)));
  }, [project.id]);

  const request = useMemo<WorktreeCreateRequest>(() => ({ name: name.trim(), path: path.trim(), newBranch, branch: branch.trim(), base: newBranch ? base : null }),
    [name, path, newBranch, branch, base]);

  // Validación real con Git (rama, ruta, permisos y espacio), con una pausa breve al escribir.
  useEffect(() => {
    if (!pf) return;
    let alive = true;
    setChecking(true);
    const timer = window.setTimeout(() => {
      api.worktreePreflight(project.id, request).then((result) => alive && setCheck(result), (err) => alive && setCheck({ ...pf, errors: [errorText(err)], warnings: [] }))
        .finally(() => alive && setChecking(false));
    }, 320);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [pf, project.id, request]);

  const changeName = (value: string) => {
    setName(value);
    const leaf = slugify(value);
    if (!edited.branch && newBranch) setBranch(leaf);
    if (!edited.path) setPath(join(dir, leaf));
  };

  const available = (pf?.localBranches ?? []).filter((b) => !pf?.busyBranches.includes(b));
  const choose = async () => {
    const picked = await openDialog({ directory: true, multiple: false, title: tr('Carpeta donde crear el worktree') });
    if (!picked || Array.isArray(picked)) return;
    setDir(picked);
    setEdited((e) => ({ ...e, path: true }));
    setPath(join(picked, slugify(name)));
  };

  const open = async (worktree: Worktree) => {
    close();
    toast(tr('Worktree «{name}» creado', { name: worktree.label }));
    if (onCreated) onCreated(worktree);
    else await selectSpace(project.id, worktree.id);
  };

  const submit = async () => {
    if (!check || check.errors.length || checking || creating || setupProblem(setupDraft)) return;
    setCreating(true);
    try {
      // La configuración de preparación se guarda en Duovra (no en el repositorio) solo si cambió.
      const config = configOf(setupDraft);
      if (setupInfo && !sameConfig(config, setupInfo.config)) await saveSetupConfig(project.id, config);
      const worktree = await api.worktreeCreate(project.id, request);
      upsert(worktree);
      // Copia de ignorados y setup: el progreso se muestra en el propio diálogo.
      setPreparingId(worktree.id);
      let result: WorktreePrepareResult | null = null;
      let error: string | null = null;
      try {
        result = await api.worktreePrepare(worktree.id, runSetup && !!config.setup);
      } catch (err) {
        error = errorText(err);
      }
      const quiet = !error && result && !result.copy.copied.length && !result.copy.skipped.length && !result.setup;
      if (quiet) return void await open(worktree);
      setPrepared({ worktree, result, error });
    } catch (err) {
      setCheck({ ...(check ?? pf!), errors: [errorText(err)], warnings: [] });
    } finally {
      setCreating(false);
    }
  };

  if (prepared || preparingId) {
    const result = prepared?.result;
    return (
      <Shell title={tr('Preparando «{name}»', { name: prepared?.worktree.label ?? request.name })} close={() => { if (prepared) void open(prepared.worktree); }} wide
        footer={<button type="button" className="btn btn-primary" data-autofocus disabled={!prepared} onClick={() => prepared && void open(prepared.worktree)}>
          {prepared ? tr('Abrir el worktree') : tr('Preparando…')}
        </button>}>
        <div className="wt-form">
          <HookLog phase={log.phase} lines={log.lines} running={!prepared} />
          {result && <>
            <p className="wt-note"><Info size={13} aria-hidden /><span>{result.copy.copied.length
              ? tr('Copiados {n} archivo(s) ignorados ({size}).', { n: result.copy.copied.length, size: fmtBytes(result.copy.bytes) })
              : tr('No había archivos ignorados que copiar.')} {tr('Puerto del worktree: {port}.', { port: result.port })}</span></p>
            {result.copy.copied.length > 0 && <ul className="wt-copied">{result.copy.copied.slice(0, 20).map((path) => <li key={path}>{path}</li>)}</ul>}
            {result.setup && <HookSummary kind="setup" report={result.setup} />}
          </>}
          {result && <Problems errors={[]} warnings={result.copy.skipped.map((line) => tr('No se copió {item}', { item: trBackend(line) }))} />}
          {prepared?.error && <Problems errors={[tr('El worktree se creó, pero no se pudo preparar: {error}', { error: trBackend(prepared.error) })]} warnings={[]} />}
        </div>
      </Shell>
    );
  }

  return (
    <Shell title={tr('Crear worktree en {project}', { project: project.name })} close={close} wide
      footer={<>
        <button type="button" className="btn" onClick={close}>{tr('Cancelar')}</button>
        <button type="button" className="btn btn-primary" disabled={!pf || checking || creating || !check || check.errors.length > 0 || !!setupProblem(setupDraft)} onClick={() => void submit()}>
          {creating ? tr('Creando…') : tr('Crear worktree')}
        </button>
      </>}>
      {loadError ? <Problems errors={[loadError]} warnings={[]} /> : !pf ? <p className="muted text-[13px]" role="status">{tr('Consultando Git…')}</p> : (
        <form className="wt-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label className="wt-field">
            <span>{tr('Nombre')}</span>
            <input data-autofocus className="input" value={name} onChange={(event) => changeName(event.target.value)} />
          </label>
          <fieldset className="wt-field">
            <legend>{tr('Rama')}</legend>
            <div className="wt-segment" role="radiogroup" aria-label={tr('Rama')}>
              <label><input type="radio" name={`${fieldId}-mode`} checked={newBranch} onChange={() => { setNewBranch(true); setBranch(slugify(name)); }} /> {tr('Nueva rama')}</label>
              <label><input type="radio" name={`${fieldId}-mode`} checked={!newBranch} disabled={!available.length}
                onChange={() => { setNewBranch(false); setBranch(available.find((b) => b !== pf.mainBranch) ?? available[0] ?? ''); }} /> {tr('Rama existente')}</label>
            </div>
            {newBranch ? (
              <div className="wt-row">
                <input className="input" aria-label={tr('Nombre de la nueva rama')} value={branch}
                  onChange={(event) => { setBranch(event.target.value); setEdited((e) => ({ ...e, branch: true })); }} />
                <span className="wt-from">{tr('desde')}</span>
                <select className="input" aria-label={tr('Referencia base')} value={base} onChange={(event) => setBase(event.target.value)}>
                  <option value="HEAD">HEAD</option>
                  {pf.localBranches.map((b) => <option key={b} value={b}>{b}</option>)}
                  {pf.remoteBranches.length > 0 && <optgroup label={tr('Remotas')}>
                    {pf.remoteBranches.map((b) => <option key={b} value={b}>{b}</option>)}
                  </optgroup>}
                </select>
              </div>
            ) : (
              <select className="input" aria-label={tr('Rama existente')} value={branch} onChange={(event) => setBranch(event.target.value)}>
                {available.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            )}
          </fieldset>
          <label className="wt-field">
            <span>{tr('Carpeta de destino')}</span>
            <div className="wt-row">
              <input className="input wt-path" value={path} spellCheck={false}
                onChange={(event) => { setPath(event.target.value); setEdited((e) => ({ ...e, path: true })); }} />
              <button type="button" className="btn" onClick={() => void choose()}>{tr('Elegir…')}</button>
            </div>
          </label>
          <p className="wt-note" data-tone={pf.mainDirty ? 'warn' : undefined}>
            <Info size={13} aria-hidden />
            <span>{newBranch
              ? tr('El worktree parte de «{base}», no de los cambios sin commit del directorio principal.', { base })
              : tr('El worktree contendrá la rama «{branch}» tal y como está en Git, no los cambios sin commit del directorio principal.', { branch })}
              {' '}{tr('Comparte los objetos de Git del repositorio. Solo se copian los archivos ignorados y se ejecuta el setup que configures abajo.')}</span>
          </p>
          {setupInfo && <SetupSection info={setupInfo} draft={setupDraft} onDraft={setSetupDraft} runSetup={runSetup} onRunSetup={setRunSetup} />}
          {check && (check.freeBytes != null || check.estimatedBytes != null) && (
            <p className="wt-meta">
              {check.estimatedBytes != null && tr('Archivos versionados: ~{size}', { size: fmtBytes(check.estimatedBytes) })}
              {check.estimatedBytes != null && check.freeBytes != null && ' · '}
              {check.freeBytes != null && tr('Libre en la unidad: {size}', { size: fmtBytes(check.freeBytes) })}
            </p>
          )}
          <Problems errors={check?.errors ?? []} warnings={check?.warnings ?? []} />
          <button type="submit" hidden />
        </form>
      )}
    </Shell>
  );
}

function ImportDialog({ project, close }: { project: Project; close: () => void }) {
  const upsert = useStore((s) => s.upsertWorktree);
  const toast = useStore((s) => s.toast);
  const [items, setItems] = useState<GitWorktree[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  useEffect(() => {
    api.worktreeImportable(project.id).then((list) => {
      setItems(list);
      setChosen(new Set(list.filter((w) => !w.prunable).map((w) => w.path)));
    }, (err) => setError(errorText(err)));
  }, [project.id]);
  const submit = async () => {
    setWorking(true);
    try {
      for (const path of chosen) upsert(await api.worktreeImport(project.id, path));
      toast(chosen.size === 1 ? tr('Worktree importado') : tr('{n} worktrees importados', { n: chosen.size }));
      close();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setWorking(false);
    }
  };
  return (
    <Shell title={tr('Importar worktrees de {project}', { project: project.name })} close={close}
      footer={<>
        <button type="button" className="btn" onClick={close}>{items?.length ? tr('Cancelar') : tr('Cerrar')}</button>
        {!!items?.length && <button type="button" className="btn btn-primary" data-autofocus disabled={!chosen.size || working} onClick={() => void submit()}>{tr('Importar')}</button>}
      </>}>
      {error ? <Problems errors={[error]} warnings={[]} /> : !items ? <p className="muted text-[13px]" role="status">{tr('Consultando Git…')}</p>
        : !items.length ? <p className="muted text-[13px]" data-autofocus tabIndex={-1}>{tr('Git no informa de worktrees de este repositorio que no estén ya en Duovra.')}</p> : (
          <>
            <p className="wt-note"><Info size={13} aria-hidden /><span>{tr('Importar solo los registra en Duovra: no se mueve ni modifica ningún archivo.')}</span></p>
            <ul className="wt-import">
              {items.map((w) => (
                <li key={w.path}>
                  <label>
                    <input type="checkbox" checked={chosen.has(w.path)} disabled={w.prunable}
                      onChange={(event) => setChosen((set) => { const next = new Set(set); if (event.target.checked) next.add(w.path); else next.delete(w.path); return next; })} />
                    <span className="wt-import-text">
                      <strong>{w.branch ?? (w.detached ? tr('HEAD separado') : '—')}</strong>
                      <span className="wt-path-text" data-tip={w.path} data-tip-truncated>{w.path}</span>
                      {w.prunable && <span className="wt-flag">{tr('La carpeta ya no existe')}</span>}
                      {w.locked && <span className="wt-flag">{tr('Bloqueado')}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
    </Shell>
  );
}

function InfoDialog({ worktree, close }: { worktree: Worktree; close: () => void }) {
  const toast = useStore((s) => s.toast);
  const [status, setStatus] = useState<WorktreeStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState<{ bytes: number; partial: boolean } | 'loading' | null>(null);
  useEffect(() => {
    api.worktreeStatus(worktree.id).then(setStatus, (err) => setError(errorText(err)));
  }, [worktree.id]);
  const measure = () => {
    setSize('loading');
    api.worktreeSize(worktree.id).then(setSize, (err) => { setSize(null); setError(errorText(err)); });
  };
  return (
    <Shell title={worktree.label} close={close}
      footer={<button type="button" className="btn" data-autofocus onClick={close}>{tr('Cerrar')}</button>}>
      <dl className="wt-facts">
        <dt>{tr('Rama')}</dt><dd><GitBranch size={12} aria-hidden /> {status?.branch ?? worktree.branch ?? tr('HEAD separado')}</dd>
        <dt>{tr('Origen')}</dt><dd>{worktree.managed ? tr('Creado por Duovra') : tr('Importado')}{worktree.baseRef && ` · ${tr('desde {base}', { base: worktree.baseRef })}`}</dd>
        <dt>{tr('Ubicación')}</dt>
        <dd className="wt-path-dd">
          <span className="wt-path-text selectable" data-tip={worktree.path} data-tip-truncated>{worktree.path}</span>
          <button type="button" className="btn-icon" aria-label={tr('Copiar ruta')} data-tip={tr('Copiar ruta')}
            onClick={() => void navigator.clipboard.writeText(worktree.path).then(() => toast(tr('Ruta copiada')))}><Copy size={13} /></button>
          <button type="button" className="btn-icon" aria-label={tr('Mostrar en el Explorador')} data-tip={tr('Mostrar en el Explorador')}
            disabled={!worktree.exists} onClick={() => void revealItemInDir(worktree.path)}><FolderOpen size={13} /></button>
        </dd>
        <dt>{tr('Estado')}</dt>
        <dd>{!worktree.exists ? tr('La carpeta ya no existe') : !status ? tr('Consultando…') : (
          status.changed + status.untracked === 0 ? tr('Sin cambios pendientes')
            : tr('{changed} con cambios · {untracked} sin seguimiento', { changed: status.changed, untracked: status.untracked })
        )}{status && (status.ahead > 0 || status.behind > 0) && ` · ${tr('{ahead} por delante, {behind} por detrás de {upstream}', { ahead: status.ahead, behind: status.behind, upstream: status.upstream ?? 'upstream' })}`}</dd>
        <dt>{tr('Espacio')}</dt>
        <dd>{size === null ? <button type="button" className="notice-link" disabled={!worktree.exists} onClick={measure}>{tr('Calcular espacio ocupado')}</button>
          : size === 'loading' ? tr('Calculando…') : `${fmtBytes(size.bytes)}${size.partial ? ` (${tr('parcial')})` : ''}`}</dd>
      </dl>
      {error && <Problems errors={[error]} warnings={[]} />}
    </Shell>
  );
}

function RemoveDialog({ worktree, close }: { worktree: Worktree; close: () => void }) {
  const retire = useStore((s) => s.retireWorktreeLocal);
  const toast = useStore((s) => s.toast);
  const [check, setCheck] = useState<RemovalCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteDir, setDeleteDir] = useState(false);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [working, setWorking] = useState(false);
  // 1.0.27: script de teardown del proyecto, antes de eliminar la carpeta.
  const [teardown, setTeardown] = useState('');
  const [runTeardown, setRunTeardown] = useState(true);
  const [tearing, setTearing] = useState(false);
  const [teardownReport, setTeardownReport] = useState<HookReport | null>(null);
  const log = useSetupLog(worktree.id);
  useEffect(() => {
    api.worktreeRemovalCheck(worktree.id).then(setCheck, (err) => setError(errorText(err)));
    api.worktreeSetupConfig(worktree.projectId).then((info) => setTeardown(info.config.teardown), () => undefined);
  }, [worktree.id, worktree.projectId]);
  const branchAllowed = !!check?.canDeleteBranch && (deleteDir || !check.exists);
  const withTeardown = deleteDir && !!teardown && runTeardown && !!check?.exists;
  const submit = async () => {
    setWorking(true);
    try {
      if (withTeardown) {
        setTearing(true);
        setTeardownReport(null);
        const report = await api.worktreeTeardown(worktree.id).finally(() => setTearing(false));
        setTeardownReport(report);
        if (report && (report.code !== 0 || report.timedOut)) {
          setError(tr('El teardown falló: no se eliminó nada. Revisa su salida o desactívalo para continuar.'));
          return;
        }
        // El teardown pudo dejar archivos: se vuelve a comprobar antes de eliminar.
        const fresh = await api.worktreeRemovalCheck(worktree.id);
        setCheck(fresh);
        if (!fresh.canRemoveDir) {
          setError(tr('Tras el teardown, la carpeta ya no se puede eliminar sin perder información.'));
          return;
        }
      }
      const result = await api.worktreeRemove(worktree.id, deleteDir, deleteBranch && branchAllowed);
      if (!result.retired) {
        setError(tr('La operación quedó incompleta. Comprueba de nuevo el estado del worktree.') + (result.warning ? ' ' + trBackend(result.warning) : ''));
        setDeleteDir(false);
        setDeleteBranch(false);
        setCheck(await api.worktreeRemovalCheck(worktree.id));
        return;
      }
      retire(worktree.id, result.conversations > 0);
      if (result.warning) toast(tr('La operación quedó incompleta. Comprueba de nuevo el estado del worktree.') + ' ' + trBackend(result.warning), 'error');
      else toast(result.directoryRemoved ? tr('Worktree eliminado') : tr('Worktree retirado de Duovra'));
      close();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setWorking(false);
    }
  };
  return (
    <Shell title={tr('Retirar o eliminar «{name}»', { name: worktree.label })} close={close}
      footer={<>
        <button type="button" className="btn" data-autofocus onClick={close}>{tr('Cancelar')}</button>
        <button type="button" className={deleteDir || deleteBranch ? 'btn btn-danger' : 'btn btn-primary'} disabled={!check || working} onClick={() => void submit()}>
          {deleteDir ? tr('Eliminar carpeta y retirar') : deleteBranch ? tr('Retirar y eliminar rama') : tr('Retirar de Duovra')}
        </button>
      </>}>
      <dl className="wt-facts wt-remove-context">
        <dt>{tr('Worktree')}</dt><dd>{worktree.label}</dd>
        <dt>{tr('Rama')}</dt><dd>{(check ? check.branch : worktree.branch) ?? tr('No disponible')}</dd>
        <dt>{tr('Ubicación')}</dt><dd className="selectable">{worktree.path}</dd>
      </dl>
      {!check && !error && <p className="muted text-[13px]" role="status">{tr('Comprobando el worktree con Git…')}</p>}
      {check && (
        <div className="wt-remove">
          <p className="wt-option"><strong>{tr('Retirar de Duovra')}</strong> · {tr('Deja de mostrarse aquí. La carpeta y la rama quedan intactas.')}</p>
          {check.conversations > 0 && (
            <p className="wt-note"><Info size={13} aria-hidden /><span>{tr('{n} conversación(es) conservarán su historial; su directorio dejará de estar disponible para nuevos mensajes.', { n: check.conversations })}</span></p>
          )}
          <label className="wt-check" data-disabled={!check.canRemoveDir || undefined}>
            <input type="checkbox" checked={deleteDir} disabled={!check.canRemoveDir} onChange={(event) => { setDeleteDir(event.target.checked); if (!event.target.checked) setDeleteBranch(false); }} />
            <span><strong>{tr('Eliminar también la carpeta')}</strong> · {tr('Borra los archivos de este worktree del disco con «git worktree remove», sin forzar.')}</span>
          </label>
          {!worktree.managed && <p className="wt-note" data-tone="warn"><TriangleAlert size={13} aria-hidden /><span>{tr('Este worktree no lo creó Duovra: otra herramienta podría estar usándolo.')}</span></p>}
          {!check.exists && <p className="wt-note"><Info size={13} aria-hidden /><span>{tr('La carpeta ya no existe: solo queda retirar la referencia.')}</span></p>}
          <Problems errors={check.blockers} warnings={check.warnings} />
          {deleteDir && <p className="wt-note wt-delete-consequence" role="status"><TriangleAlert size={13} aria-hidden />
            <span>{tr('Se eliminará la carpeta {path}. Esta acción no se puede deshacer desde Duovra.', { path: worktree.path })}</span>
          </p>}
          {deleteDir && teardown && check.exists && (
            <label className="wt-check">
              <input type="checkbox" checked={runTeardown} disabled={working} onChange={(event) => setRunTeardown(event.target.checked)} />
              <span><strong>{tr('Ejecutar antes el teardown')}</strong> · <code className="wt-path">{teardown}</code></span>
            </label>
          )}
          {(tearing || log.lines.length > 0) && <HookLog phase="teardown" lines={log.lines} running={tearing} />}
          {teardownReport && <HookSummary kind="teardown" report={teardownReport} />}
          {check.branch && (
            <label className="wt-check" data-disabled={!branchAllowed || undefined}>
              <input type="checkbox" checked={deleteBranch && branchAllowed} disabled={!branchAllowed} onChange={(event) => setDeleteBranch(event.target.checked)} />
              <span><strong>{tr('Eliminar también la rama «{branch}»', { branch: check.branch })}</strong> · {check.branchNote ? trBackend(check.branchNote) : tr('Su trabajo ya está en otra rama (git branch -d).')}</span>
            </label>
          )}
        </div>
      )}
      {error && <Problems errors={[error]} warnings={[]} />}
    </Shell>
  );
}

type CleanupRow = { worktree: Worktree; check: RemovalCheck | null; error?: string; verdict: CleanupVerdict };

/**
 * Limpieza rápida (1.0.26). Consulta con Git cada worktree vigente del proyecto y ofrece eliminar los
 * que se pueden borrar sin perder nada: sin cambios sin commit, sin archivos sin seguimiento ni
 * ignorados importantes y sin turnos o encargos activos. Si su rama ya está fusionada también se borra
 * (`git branch -d`); si no, se conserva. Pide una segunda confirmación y el backend repite todas las
 * comprobaciones antes de tocar el disco.
 */
function CleanupDialog({ project, close }: { project: Project; close: () => void }) {
  const worktrees = useStore((s) => s.worktrees);
  const retire = useStore((s) => s.retireWorktreeLocal);
  const toast = useStore((s) => s.toast);
  const targets = useMemo(() => cleanupCandidates(worktrees, project.id), [project.id]);
  const [rows, setRows] = useState<CleanupRow[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [failures, setFailures] = useState<string[]>([]);
  // 1.0.27: teardown del proyecto antes de eliminar cada carpeta.
  const [teardown, setTeardown] = useState('');
  const [tearingDown, setTearingDown] = useState<string | null>(null);
  useEffect(() => {
    api.worktreeSetupConfig(project.id).then((info) => setTeardown(info.config.teardown), () => undefined);
  }, [project.id]);
  const back = useRef<HTMLButtonElement>(null);
  // Al pedir la confirmación, el foco va a «Volver»: dos Intro seguidos nunca eliminan nada.
  useEffect(() => { if (confirming) back.current?.focus(); }, [confirming]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const out: CleanupRow[] = [];
      // De tres en tres: cada comprobación lanza varias consultas de Git.
      for (let i = 0; i < targets.length; i += 3) {
        out.push(...await Promise.all(targets.slice(i, i + 3).map(async (worktree): Promise<CleanupRow> => {
          try {
            const check = await api.worktreeRemovalCheck(worktree.id);
            return { worktree, check, verdict: cleanupVerdict(check) };
          } catch (err) {
            return { worktree, check: null, error: errorText(err), verdict: cleanupVerdict(null) };
          }
        })));
      }
      if (!alive) return;
      setRows(out);
      setChosen(new Set(out.filter((row) => preselected(row.verdict)).map((row) => row.worktree.id)));
    })();
    return () => { alive = false; };
  }, [targets]);
  const removable = rows?.filter((row) => row.verdict.removable) ?? [];
  const kept = rows?.filter((row) => !row.verdict.removable) ?? [];
  const selected = removable.filter((row) => chosen.has(row.worktree.id));
  const submit = async () => {
    setWorking(true);
    const failed: string[] = [];
    let done = 0;
    for (const row of selected) {
      const verdict = row.verdict;
      if (!verdict.removable) continue;
      try {
        if (teardown && verdict.deleteDir) {
          setTearingDown(row.worktree.label);
          const report = await api.worktreeTeardown(row.worktree.id).finally(() => setTearingDown(null));
          if (report && (report.code !== 0 || report.timedOut)) {
            failed.push(`${row.worktree.label}: ${tr('El teardown falló: no se eliminó nada. Revisa su salida o desactívalo para continuar.')}`);
            continue;
          }
        }
        const result = await api.worktreeRemove(row.worktree.id, verdict.deleteDir, verdict.deleteBranch);
        if (result.retired) {
          retire(row.worktree.id, result.conversations > 0);
          done += 1;
          if (result.warning) failed.push(`${row.worktree.label}: ${trBackend(result.warning)}`);
        } else failed.push(`${row.worktree.label}: ${tr('La operación quedó incompleta. Comprueba de nuevo el estado del worktree.')}`);
      } catch (err) {
        failed.push(`${row.worktree.label}: ${trBackend(errorText(err))}`);
      }
    }
    setWorking(false);
    setConfirming(false);
    if (done) toast(done === 1 ? tr('Worktree eliminado') : tr('{n} worktrees eliminados', { n: done }));
    if (failed.length) {
      setFailures(failed);
      setRows((list) => list?.filter((row) => !selected.some((s) => s.worktree.id === row.worktree.id) || failed.some((f) => f.startsWith(row.worktree.label + ':'))) ?? null);
      return;
    }
    close();
  };
  const toggle = (id: string, on: boolean) => setChosen((set) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); return next; });
  const describe = (verdict: CleanupVerdict) => !verdict.removable ? null
    : verdict.missing ? tr('La carpeta ya no existe: se retira la referencia.')
      : verdict.merged && verdict.integrated === 'squash' ? tr('Limpio y fusionado por squash: se eliminan la carpeta y la rama.')
      : verdict.merged && verdict.integrated === 'rebase' ? tr('Limpio y fusionado por rebase: se eliminan la carpeta y la rama.')
      : verdict.merged ? tr('Limpio y fusionado: se eliminan la carpeta y la rama.')
        : tr('Limpio, rama sin fusionar: se elimina la carpeta y la rama se conserva.');
  return (
    <Shell wide title={tr('Limpiar worktrees de {project}', { project: project.name })} close={close}
      footer={<>
        <button ref={back} type="button" className="btn" data-autofocus={!removable.length || undefined} onClick={confirming ? () => setConfirming(false) : close} disabled={working}>
          {confirming ? tr('Volver') : removable.length ? tr('Cancelar') : tr('Cerrar')}
        </button>
        {removable.length > 0 && (confirming
          ? <button key="confirm" type="button" className="btn btn-danger" disabled={working || !selected.length} onClick={() => void submit()}>
            {tearingDown ? tr('Teardown en {name}…', { name: tearingDown }) : working ? tr('Eliminando…') : tr('Confirmar y eliminar {n}', { n: selected.length })}
          </button>
          : <button key="review" type="button" className="btn btn-primary" data-autofocus disabled={!selected.length} onClick={() => setConfirming(true)}>
            {tr('Eliminar seleccionados ({n})', { n: selected.length })}
          </button>)}
      </>}>
      {!rows ? <p className="muted text-[13px]" role="status">{tr('Comprobando {n} worktree(s) con Git…', { n: targets.length })}</p>
        : !rows.length ? <p className="muted text-[13px]">{tr('Este proyecto no tiene worktrees en Duovra.')}</p> : (
          <>
            {confirming
              ? <p className="wt-note wt-delete-consequence" role="status"><TriangleAlert size={13} aria-hidden />
                <span>{tr('Se eliminarán {n} worktree(s) del disco con «git worktree remove», sin forzar. Las ramas fusionadas se borran con «git branch -d». Las conversaciones conservan su historial.', { n: selected.length })}</span></p>
              : <p className="wt-note"><Info size={13} aria-hidden /><span>{tr('Solo se ofrecen los worktrees sin cambios sin commit, archivos sin seguimiento ni turnos activos. Duovra vuelve a comprobarlo antes de eliminar.')}</span></p>}
            {removable.length > 0 ? <ul className="wt-import" aria-label={tr('Worktrees que se pueden eliminar')}>
              {removable.map(({ worktree, check, verdict }) => (
                <li key={worktree.id}>
                  <label>
                    <input type="checkbox" checked={chosen.has(worktree.id)} disabled={confirming || working} onChange={(event) => toggle(worktree.id, event.target.checked)} />
                    <span className="wt-import-text">
                      <strong>{worktree.label}</strong>
                      <span className="wt-path-text" data-tip={worktree.path} data-tip-truncated>{(check?.branch ?? worktree.branch) ?? tr('Sin rama')} · {worktree.path}</span>
                      <span className="wt-flag">{describe(verdict)}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul> : <p className="muted text-[13px]">{tr('Ningún worktree se puede eliminar ahora sin perder trabajo.')}</p>}
            {kept.length > 0 && <details className="wt-cleanup-kept">
              <summary>{tr('Se conservan {n}', { n: kept.length })}</summary>
              <ul className="wt-problems">
                {kept.map(({ worktree, verdict, error }) => (
                  <li key={worktree.id} data-tone="warn"><TriangleAlert size={13} aria-hidden />
                    <span><strong>{worktree.label}</strong> · {error ? trBackend(error) : !verdict.removable && verdict.reason ? trBackend(verdict.reason) : tr('No se pudo comprobar.')}</span>
                  </li>
                ))}
              </ul>
            </details>}
          </>
        )}
      {failures.length > 0 && <Problems errors={failures} warnings={[]} />}
    </Shell>
  );
}
