// Preparación de worktrees (1.0.27): archivos ignorados que se copian al crear un worktree y scripts
// de setup/teardown del proyecto. La configuración se guarda en los ajustes locales de Duovra
// (`worktrees.setup.<proyecto>`), nunca en el repositorio; `.worktreeinclude` se lee si existe.
import { useEffect, useId, useState } from 'react';
import { CircleAlert, CircleCheck, Loader2, Terminal } from 'lucide-react';
import { listen } from '../../lib/tauriTransport';
import {
  parseIncludePatterns, validHookCommand, WORKTREE_SETUP_PREFIX, type HookReport, type WorktreeSetupConfig, type WorktreeSetupEvent, type WorktreeSetupInfo,
} from '../../lib/worktrees';
import { useStore } from '../../state/store';
import { tr } from '../../i18n';

export interface SetupDraft { include: string; setup: string; teardown: string }

export const draftOf = (config: WorktreeSetupConfig): SetupDraft => ({ include: config.include.join('\n'), setup: config.setup, teardown: config.teardown });

export function configOf(draft: SetupDraft): WorktreeSetupConfig {
  return { include: parseIncludePatterns(draft.include), setup: draft.setup.trim(), teardown: draft.teardown.trim() };
}

export const sameConfig = (a: WorktreeSetupConfig, b: WorktreeSetupConfig) =>
  a.setup === b.setup && a.teardown === b.teardown && a.include.join('\n') === b.include.join('\n');

/** Problema que impide guardar la configuración, o `null`. */
export function setupProblem(draft: SetupDraft): string | null {
  if (!validHookCommand(draft.setup) || !validHookCommand(draft.teardown)) return tr('Los comandos de setup y teardown deben ocupar una sola línea (máximo 400 caracteres).');
  return null;
}

export async function saveSetupConfig(projectId: string, config: WorktreeSetupConfig) {
  await useStore.getState().setSetting(WORKTREE_SETUP_PREFIX + projectId, config);
}

/** Sección plegable del diálogo de creación: patrones, comandos y si se ejecuta el setup ahora. */
export function SetupSection({ info, draft, onDraft, runSetup, onRunSetup }: {
  info: WorktreeSetupInfo; draft: SetupDraft; onDraft: (draft: SetupDraft) => void; runSetup: boolean; onRunSetup: (on: boolean) => void;
}) {
  const id = useId();
  const patterns = parseIncludePatterns(draft.include);
  const effective = [...new Set([...(patterns.length ? patterns : info.defaults), ...info.filePatterns])];
  const problem = setupProblem(draft);
  return (
    <details className="wt-setup">
      <summary>
        <span>{tr('Preparación del worktree')}</span>
        <span className="wt-setup-sum">{tr('Copia {patterns}', { patterns: effective.slice(0, 3).join(', ') + (effective.length > 3 ? '…' : '') })}
          {draft.setup.trim() && ' · ' + tr('setup: {command}', { command: draft.setup.trim() })}</span>
      </summary>
      <div className="wt-setup-body">
        <label className="wt-field">
          <span>{tr('Archivos ignorados que se copian (uno por línea, estilo .gitignore)')}</span>
          <textarea className="input wt-path" rows={3} spellCheck={false} value={draft.include} placeholder={info.defaults.join('\n')}
            onChange={(event) => onDraft({ ...draft, include: event.target.value })} />
        </label>
        {info.filePatterns.length > 0 && <p className="wt-meta">{tr('También de .worktreeinclude: {patterns}', { patterns: info.filePatterns.join(', ') })}</p>}
        <label className="wt-field">
          <span>{tr('Comando de setup (opcional)')}</span>
          <input className="input wt-path" spellCheck={false} value={draft.setup} placeholder="npm ci"
            onChange={(event) => onDraft({ ...draft, setup: event.target.value })} />
        </label>
        <label className="wt-field">
          <span>{tr('Comando de teardown al eliminar la carpeta (opcional)')}</span>
          <input className="input wt-path" spellCheck={false} value={draft.teardown} placeholder="docker compose down"
            onChange={(event) => onDraft({ ...draft, teardown: event.target.value })} />
        </label>
        <label className="wt-check" htmlFor={id + '-run'} data-disabled={!draft.setup.trim() || undefined}>
          <input id={id + '-run'} type="checkbox" checked={runSetup && !!draft.setup.trim()} disabled={!draft.setup.trim()} onChange={(event) => onRunSetup(event.target.checked)} />
          <span>{tr('Ejecutar el setup al crear el worktree')}</span>
        </label>
        <p className="wt-meta">{tr('Solo se copian archivos ignorados por Git, sin seguir enlaces ni salir del proyecto. Los comandos reciben DUOVRA_PORT y PORT con el puerto propio del worktree. Se guarda en Duovra, no en el repositorio.')}</p>
        {problem && <p className="snippet-problem" role="alert">{problem}</p>}
      </div>
    </details>
  );
}

/** Progreso de `worktree-setup` para un worktree: fase actual y últimas líneas de salida. */
export function useSetupLog(worktreeId: string | null) {
  const [log, setLog] = useState<{ phase: WorktreeSetupEvent['phase'] | null; lines: string[] }>({ phase: null, lines: [] });
  useEffect(() => {
    setLog({ phase: null, lines: [] });
    if (!worktreeId) return;
    const off = listen<WorktreeSetupEvent>('worktree-setup', ({ payload }) => {
      if (payload.worktreeId !== worktreeId) return;
      setLog((current) => ({
        phase: payload.phase,
        lines: payload.line === null ? (payload.phase === current.phase ? current.lines : []) : [...current.lines, payload.line].slice(-200),
      }));
    });
    return () => { void off.then((unlisten) => unlisten()); };
  }, [worktreeId]);
  return log;
}

const PHASE_TEXT = (phase: WorktreeSetupEvent['phase'] | null) => phase === 'setup' ? tr('Ejecutando el setup…')
  : phase === 'teardown' ? tr('Ejecutando el teardown…') : tr('Copiando archivos ignorados…');

/** Salida en vivo de un script (o de la copia) con la fase como estado accesible. */
export function HookLog({ phase, lines, running }: { phase: WorktreeSetupEvent['phase'] | null; lines: string[]; running: boolean }) {
  return (
    <div className="wt-hook">
      {running && <p className="wt-hook-phase" role="status"><Loader2 size={12} aria-hidden className="animate-spin" />{PHASE_TEXT(phase)}</p>}
      {lines.length > 0 && <pre className="wt-hook-log selectable" aria-label={tr('Salida del comando')}>{lines.slice(-60).join('\n')}</pre>}
    </div>
  );
}

/** Resumen final de un script: código de salida o tiempo agotado. */
export function HookSummary({ kind, report }: { kind: 'setup' | 'teardown'; report: HookReport }) {
  const ok = report.code === 0 && !report.timedOut;
  return (
    <p className="wt-note" data-tone={ok ? undefined : 'warn'}>
      {ok ? <CircleCheck size={13} aria-hidden /> : <CircleAlert size={13} aria-hidden />}
      <span><Terminal size={11} aria-hidden /> <code>{report.command}</code> · {ok ? (kind === 'setup' ? tr('Setup completado.') : tr('Teardown completado.'))
        : report.timedOut ? tr('Se detuvo: superó el tiempo máximo de 10 minutos.') : tr('Terminó con el código {code}.', { code: report.code ?? '—' })}</span>
    </p>
  );
}
