import { Eye, GitBranch, RefreshCw, Trash2, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api, errorText } from '../../lib/ipc';
import { changeInfo, changeLines, rawChangePatch, unifiedInfo, type ChangeInfo } from '../../lib/changes';
import { firstChangedLine, parseUnified, TURN_DIFF_PATH, type DiffLine } from '../../lib/diff';
import { basename, fmtTime, relativeTo } from '../../lib/format';
import type { FileChange } from '../../lib/types';
import { activeRoot, useStore } from '../../state/store';
import { CopyButton, openFileTab } from '../chat/Markdown';
import { ChangeStats, DiffNotice, turnDiffTitle } from '../panel/ChangeStats';
import { DiffViewer } from '../panel/DiffViewer';
import { gitLetter } from '../panel/fileKinds';
import { confirmDialog } from '../ui/Dialog';
import { Segmented } from '../ui/Controls';
import { CopyPathButton, DeskEmpty, FileRow, ListDetail, OpenOutsideButton } from './DeskParts';
import { changedFiles, discardable, firstReadable, gitRows, locateChange, touchedFiles, turnChanges, type GitRow } from './model';
import { useChangeTurns, useGitPatches, useGitStatus } from './useDesk';
import { tr } from '../../i18n';

type Origin = 'turn' | 'git';
const NO_LINES: DiffLine[] = [];
const NO_INFO: ChangeInfo = { state: 'unavailable' };

/**
 * Cambios: qué tocó el agente en este turno o qué hay sin confirmar en Git, con el diff siempre a la vista.
 * `focus` es un cambio abierto desde el chat; puede ser de un turno anterior y entonces se dice cuál.
 */
export function ChangesView({ projectId, focus, visible }: { projectId: string; focus?: FileChange; visible: boolean }) {
  const root = useStore(activeRoot);
  const turns = useChangeTurns();
  const release = useStore((s) => s.setActiveTab);
  const latest = useMemo(() => turns[0] && turnChanges(turns[0], root), [turns, root]);
  const located = useMemo(() => focus ? locateChange(focus, turns, root) : undefined, [focus, turns, root]);
  const [chosen, setChosen] = useState<Origin | null>(null);
  const [turnPick, setTurnPick] = useState<string>();
  const [gitPick, setGitPick] = useState<string>();
  const [busy, setBusy] = useState(false);
  const git = useGitStatus(projectId, visible);
  const rows = useMemo(() => gitRows(git.data?.entries ?? []), [git.data]);
  const repository = !!git.data?.repository;

  const turn = located ?? (focus ? undefined : latest);
  const changes = focus && !turn ? [focus] : turn?.changes ?? [];
  // Sin nada en el turno y con cambios en el repositorio, lo útil es Git; lo que elija el usuario manda.
  const origin: Origin = focus ? 'turn' : chosen ?? (!changes.length && repository && rows.length ? 'git' : 'turn');
  const pickedTurn = changes.findIndex((change) => change.path === (focus?.path ?? turnPick));
  const turnIndex = pickedTurn >= 0 ? pickedTurn : focus ? -1 : Math.max(0, changes.indexOf(firstReadable(changes)));
  const change = focus ?? changes[turnIndex];
  const gitIndex = Math.max(0, rows.findIndex((row) => row.key === gitPick));
  const row = origin === 'git' ? rows[gitIndex] : undefined;
  const patches = useGitPatches(projectId, rows, row?.key, git.data, visible && origin === 'git');
  const touched = useMemo(() => changes.length ? [] : touchedFiles(turns, root), [changes.length, turns, root]);

  const pickTurn = (index: number) => { setChosen('turn'); setTurnPick(changes[index]?.path); if (focus) keepTurn(changes[index]); };
  // En un turno anterior, elegir otro archivo mantiene ese turno: se abre como si se hubiera pulsado en el chat.
  const keepTurn = (next: FileChange | undefined) => {
    if (!next || turn?.messageId === latest?.messageId) release('git');
    else openChange(next);
  };

  const discard = async (target: GitRow) => {
    if (busy) return;
    const name = basename(target.path), fresh = target.scope === 'untracked';
    const ok = await confirmDialog({
      title: fresh ? tr('¿Eliminar {name}?', { name }) : tr('¿Descartar los cambios de {name}?', { name }),
      body: fresh ? tr('El archivo se borrará del disco. Git no lo conoce, así que no se puede recuperar desde Git.')
        : tr('Se perderán todos los cambios sin preparar del archivo, también los anteriores a este turno. No se puede deshacer desde Duovra.'),
      confirmLabel: fresh ? tr('Eliminar') : tr('Descartar'), danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.gitApply(projectId, 'discard', [target.path]);
      useStore.getState().toast(fresh ? tr('{name} eliminado', { name }) : tr('Cambios de {name} descartados', { name }));
    } catch (error) {
      useStore.getState().toast(errorText(error), 'error');
    } finally {
      setBusy(false);
      window.dispatchEvent(new Event('duovra:git-refresh'));
    }
  };

  const past = focus && turn && turn.messageId !== latest?.messageId;
  return <>
    <div className="desk-bar">
      <Segmented<Origin> id="desk-origin" label={tr('Origen de los cambios')} value={origin}
        onChange={(next) => { setChosen(next); if (focus) release('git'); }}
        options={[
          { value: 'turn', label: <>{tr('Turno actual')} <b>{changedFiles(latest?.changes ?? [])}</b></> },
          { value: 'git', label: <>{tr('Cambios Git')} <b>{repository ? rows.length + (git.limited ? '+' : '') : '–'}</b></>, disabled: !!git.data && !repository },
        ]} />
      {origin === 'git' && repository && <span className="desk-bar-end">
        {git.data?.branch && <span className="desk-branch"><GitBranch size={12} aria-hidden /><span>{git.data.branch}</span></span>}
        <button type="button" className="btn-icon" aria-label={tr('Actualizar Git')} onClick={git.refresh}><RefreshCw size={13} aria-hidden /></button>
      </span>}
    </div>
    {past && <p className="desk-strip">{tr('Cambios del turno de las {time}', { time: fmtTime(turn.createdAt) })}
      <button type="button" onClick={() => { setTurnPick(undefined); release('git'); }}>{tr('Volver al turno actual')}</button></p>}
    {origin === 'git'
      ? !rows.length ? <DeskEmpty root={root} touched={touched} open={(file) => openChange(file.change)}
          text={git.error ?? (git.pending || git.untrackedPending ? tr('Consultando Git…') : tr('Árbol de trabajo limpio: no hay cambios.'))} />
        : <ListDetail items={rows} selected={gitIndex} onSelect={(i) => { setChosen('git'); setGitPick(rows[i].key); }} label={tr('Cambios Git')}
            row={(item, i) => {
              const patch = patches[item.key];
              const letter = gitLetter(item.scope === 'staged' ? { ...item.entry, worktree: '.' } : item.entry);
              return <FileRow path={item.path.replace(/\/$/, '')} current={i === gitIndex} onClick={() => { setChosen('git'); setGitPick(item.key); }}>
                {item.scope === 'staged' && <span className="desk-tag">{tr('Preparado')}</span>}
                {patch && !patch.error && <ChangeStats info={gitInfo(patch.diff, patch.limited)} />}
                {letter && <span className="desk-letter" data-tone={letter.tone} role="img" aria-label={letter.label}>{letter.letter}</span>}
              </FileRow>;
            }}>
            {row && <GitDetail key={row.key} row={row} patch={patches[row.key]} projectId={projectId} busy={busy} discard={() => void discard(row)} />}
          </ListDetail>
      : !change ? <DeskEmpty root={root} touched={touched} open={(file) => openChange(file.change)}
          text={latest?.live ? tr('Este turno todavía no ha cambiado archivos.') : latest ? tr('El último turno no cambió archivos.') : tr('Los archivos que cambie el agente aparecerán aquí.')} />
        : <ListDetail items={changes} selected={turnIndex} onSelect={pickTurn} label={tr('Archivos del turno')}
            row={(item, i) => item.path === TURN_DIFF_PATH
              ? <button type="button" className="desk-row" aria-current={i === turnIndex || undefined} onClick={() => pickTurn(i)}>
                  <span className="desk-name">{turnDiffTitle(changeInfo(item))}</span><span className="desk-figures"><ChangeStats info={changeInfo(item)} /></span>
                </button>
              : <FileRow path={item.path} root={root} current={i === turnIndex} onClick={() => pickTurn(i)}>
                  {item.kind === 'add' && <span className="desk-tag">{tr('nuevo')}</span>}
                  {item.kind === 'delete' && <span className="desk-tag">{tr('eliminado')}</span>}
                  <ChangeStats info={changeInfo(item)} />
                </FileRow>}>
            <TurnDetail change={change} root={root} projectId={projectId} busy={busy}
              discard={(() => { const target = change.path !== TURN_DIFF_PATH && discardable(rows, change.path, root); return target ? () => void discard(target) : undefined; })()} />
          </ListDetail>}
  </>;
}

/** Abre un cambio en esta vista; el mismo camino que usan el chat y los accesos a archivos recientes. */
function openChange(change: FileChange) {
  useStore.getState().openTab({ id: 'diff:' + change.path, kind: 'diff', title: basename(change.path), payload: { change } });
}

function gitInfo(diff: string, limited: boolean): ChangeInfo {
  const info = unifiedInfo(diff);
  return limited ? { ...info, state: 'partial' } : info;
}

function TurnDetail({ change, root, projectId, busy, discard }: { change: FileChange; root?: string; projectId: string; busy: boolean; discard?: () => void }) {
  const lines = useMemo(() => changeLines(change), [change]);
  const isFile = change.path !== TURN_DIFF_PATH;
  const patch = rawChangePatch(change) ?? undefined;
  return <DiffPane path={isFile ? relativeTo(change.path, root).replaceAll('\\', '/') : undefined} title={turnDiffTitle(changeInfo(change))}
    info={changeInfo(change)} lines={lines} patch={patch} projectId={projectId} gone={change.kind === 'delete'} busy={busy} discard={discard} />;
}

function GitDetail({ row, patch, projectId, busy, discard }: {
  row: GitRow; patch?: { diff: string; limited: boolean; error?: string }; projectId: string; busy: boolean; discard: () => void;
}) {
  const lines = useMemo(() => patch?.diff ? parseUnified(patch.diff) : NO_LINES, [patch?.diff]);
  const info = useMemo(() => patch && !patch.error ? gitInfo(patch.diff, patch.limited) : NO_INFO, [patch]);
  const gone = row.scope === 'staged' ? row.entry.index === 'D' : row.entry.worktree === 'D';
  if (row.nested) return <p className="workspace-note">{tr('Carpeta con su propio repositorio: ábrela como proyecto para revisar sus cambios.')}</p>;
  return <DiffPane path={row.path} info={info} lines={lines} patch={patch?.diff} projectId={projectId} gone={gone} busy={busy}
    discard={row.scope === 'staged' ? undefined : discard} erase={row.scope === 'untracked'}
    note={patch?.error ?? (!patch ? tr('Cargando diff…') : patch.limited ? tr('El diff supera el límite de vista.')
      : !patch.diff ? tr('El archivo ya no presenta cambios en este ámbito.') : undefined)} />;
}

/** Diff del archivo elegido y sus acciones: abrir fuera, ver el archivo, copiar la ruta y descartar. */
function DiffPane({ path, title, info, lines, patch, projectId, gone, busy, discard, erase, note }: {
  path?: string; title?: string; info: ChangeInfo; lines: DiffLine[]; patch?: string; projectId: string; gone: boolean; busy: boolean;
  discard?: () => void; erase?: boolean; note?: string;
}) {
  const name = path ? basename(path) : '';
  // Con un diff delante, la cabecera y la navegación entre cambios comparten una sola fila fija.
  const head = <header className="desk-file">
      <span className="desk-path">{path ?? title}</span>
      {path && <span className="desk-actions">
        {!gone && <>
          <OpenOutsideButton projectId={projectId} path={path} />
          <button type="button" className="btn-icon" aria-label={tr('Ver el archivo {name}', { name })} onClick={() => openFileTab(path, firstChangedLine(lines) ?? undefined)}><Eye size={14} aria-hidden /></button>
        </>}
        <CopyPathButton path={path} />
        {discard && <button type="button" className="btn-icon" data-tone="danger" disabled={busy} onClick={discard}
          aria-label={erase ? tr('Eliminar {name}', { name }) : tr('Descartar cambios de {name}', { name })}>
          {erase ? <Trash2 size={14} aria-hidden /> : <Undo2 size={14} aria-hidden />}
        </button>}
      </span>}
      {!path && patch && <CopyButton text={patch} label={tr('Copiar diff')} />}
    </header>;
  // Las rutas a/ y b/ repiten lo que ya dice la cabecera.
  const shown = useMemo(() => path ? lines.filter((line) => line.type !== 'meta' || !/^(---|\+\+\+|diff --git|index) /.test(line.text)) : lines, [lines, path]);
  return <section className="desk-diff" aria-label={path ? tr('Diff de {name}', { name }) : title}>
    {!shown.length && head}
    <div className="desk-diff-body">
      {shown.length > 0 && <DiffViewer lines={shown} commentPath={path} toolbar={head} />}
      {note && <p className="workspace-note" role="status">{note}</p>}
      <DiffNotice info={info} />
      {!note && !lines.length && !info.binary && <p className="workspace-note">{tr('El agente no informó del contenido de este cambio.')}</p>}
    </div>
  </section>;
}
