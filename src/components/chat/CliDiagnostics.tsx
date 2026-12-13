import { AlertCircle, ArrowUpCircle, Check, CheckCircle2, Copy, RefreshCw, Terminal, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStore } from '../../state/store';
import { PROVIDERS, RUNNABLE_IDS } from '../../lib/providers';
import { formatSemver, isNewerSemver } from '../../lib/cliUpdates';
import type { AgentDetection, AgentId, CliUpdateInfo } from '../../lib/types';
import { Mascot } from '../mascot/Mascot';
import { tr, useTr } from '../../i18n';

const CLI_META: Record<AgentId, { binary: string; guide: () => string }> = {
  claude: {
    binary: 'claude',
    guide: () => tr('Instálalo con npm i -g @anthropic-ai/claude-code y añade «claude» al PATH.'),
  },
  codex: {
    binary: 'codex',
    guide: () => tr('Instálalo con npm i -g @openai/codex y añade «codex» al PATH.'),
  },
  google: {
    binary: 'agy',
    guide: () => tr('Instala Google Antigravity CLI y asegúrate de tener «agy» disponible en el PATH.'),
  },
};

export interface CliUpdateError {
  message: string;
  manualCommand: string | null;
}

export interface CliDiagnosticRow {
  agent: AgentId;
  name: string;
  binary: string;
  status: 'checking' | 'installed' | 'missing';
  version: string | null;
  cleanVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  updating: boolean;
  error: CliUpdateError | null;
  guide: string;
}

/** Resume el estado de detección del sistema y actualizaciones disponibles para las 3 CLIs. */
export function buildCliDiagnosticRows(
  detection: readonly AgentDetection[] | null,
  updates?: Partial<Record<AgentId, CliUpdateInfo>>,
  updating?: Partial<Record<AgentId, boolean>>,
  errors?: Partial<Record<AgentId, CliUpdateError>>,
): CliDiagnosticRow[] {
  return RUNNABLE_IDS.map((agent) => {
    const found = detection?.find((entry) => entry.agent === agent);
    const meta = CLI_META[agent];
    const status = detection === null ? 'checking' : found?.installed ? 'installed' : 'missing';
    const info = updates?.[agent];
    const rawVersion = found?.version ?? null;
    const cleanVersion = formatSemver(rawVersion ?? info?.installedVersion ?? null);
    const latestVersion = formatSemver(info?.latestVersion ?? null);
    const updateAvailable =
      status === 'installed'
      && !!info?.updateAvailable
      && !!latestVersion
      && (cleanVersion ? isNewerSemver(cleanVersion, latestVersion) : true);
    return {
      agent,
      name: PROVIDERS[agent].name,
      binary: meta.binary,
      status,
      version: rawVersion,
      cleanVersion,
      latestVersion,
      updateAvailable,
      updating: !!updating?.[agent],
      error: errors?.[agent] ?? null,
      guide: meta.guide(),
    };
  });
}

export interface CliDiagnosticsViewProps {
  detection: readonly AgentDetection[] | null;
  cliUpdates?: Partial<Record<AgentId, CliUpdateInfo>>;
  cliUpdating?: Partial<Record<AgentId, boolean>>;
  cliUpdateErrors?: Partial<Record<AgentId, CliUpdateError>>;
  scanning?: boolean;
  updatingAll?: boolean;
  copiedAgent?: AgentId | null;
  onRescan?: () => void;
  onUpdate?: (agent: AgentId) => void;
  onUpdateAll?: () => void;
  onCopyCommand?: (agent: AgentId, cmd: string) => void;
}

/** Vista presentacional de la tarjeta de diagnóstico y actualización de CLIs. */
export function CliDiagnosticsView({
  detection,
  cliUpdates,
  cliUpdating,
  cliUpdateErrors,
  scanning = false,
  updatingAll = false,
  copiedAgent = null,
  onRescan,
  onUpdate,
  onUpdateAll,
  onCopyCommand,
}: CliDiagnosticsViewProps) {
  useTr();
  const rows = buildCliDiagnosticRows(detection, cliUpdates, cliUpdating, cliUpdateErrors);
  const installedCount = rows.filter((r) => r.status === 'installed').length;
  const missingCount = rows.filter((r) => r.status === 'missing').length;
  const outdatedRows = rows.filter((r) => r.updateAvailable && !r.updating);
  const anyUpdating = rows.some((r) => r.updating) || updatingAll;

  return (
    <section className="cli-diag" aria-label={tr('Diagnóstico de CLIs')}>
      <header className="cli-diag-head">
        <span className="cli-diag-title">
          <Terminal size={13} aria-hidden />
          <span>{tr('Agentes detectados en el sistema')}</span>
        </span>
        <div className="cli-diag-actions">
          {outdatedRows.length > 1 && (
            <button
              type="button"
              className="cli-diag-update-all"
              disabled={anyUpdating || scanning}
              onClick={onUpdateAll}
              aria-label={tr('Actualizar todas las CLIs desactualizadas')}
            >
              <ArrowUpCircle size={12} aria-hidden />
              <span>{updatingAll ? tr('Actualizando…') : tr('Actualizar todo')}</span>
            </button>
          )}
          <button
            type="button"
            className="cli-diag-rescan"
            disabled={scanning}
            onClick={onRescan}
            aria-label={tr('Reescanear CLIs instaladas')}
          >
            <RefreshCw size={12} aria-hidden className={scanning ? 'animate-spin' : undefined} />
            <span>{scanning ? tr('Escaneando…') : tr('Reescanear')}</span>
          </button>
        </div>
      </header>

      <ul className="cli-diag-list">
        {rows.map((row) => (
          <li key={row.agent} className="cli-diag-row" data-status={row.status} data-updating={row.updating || undefined}>
            <div className="cli-diag-main">
              <Mascot agent={row.agent} state="idle" size={18} animated={false} />
              <span className="cli-diag-name">{row.name}</span>
              <code className="cli-diag-bin">{row.binary}</code>
              <div className="cli-diag-right">
                {row.updating ? (
                  <span className="cli-diag-status" data-status="updating" role="status">
                    <RefreshCw size={11} aria-hidden className="animate-spin" />
                    <span>{tr('Actualizando…')}</span>
                  </span>
                ) : row.updateAvailable && row.latestVersion ? (
                  <>
                    <span className="cli-diag-status" data-status="outdated">
                      <span>
                        {row.cleanVersion
                          ? `${row.cleanVersion} → ${row.latestVersion}`
                          : row.latestVersion}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="cli-diag-update"
                      disabled={scanning}
                      onClick={() => onUpdate?.(row.agent)}
                      aria-label={tr('Actualizar {agent} a {version}', { agent: row.name, version: row.latestVersion })}
                    >
                      <ArrowUpCircle size={11} aria-hidden />
                      <span>{tr('Actualizar')}</span>
                    </button>
                  </>
                ) : (
                  <span className="cli-diag-status" data-status={row.status}>
                    {row.status === 'installed' && <CheckCircle2 size={12} aria-hidden />}
                    {row.status === 'missing' && <XCircle size={12} aria-hidden />}
                    <span>
                      {row.status === 'checking'
                        ? tr('Comprobando…')
                        : row.status === 'installed'
                          ? row.version ? `${tr('Instalado')} · ${row.version}` : tr('Instalado')
                          : tr('No encontrado en PATH')}
                    </span>
                  </span>
                )}
              </div>
            </div>
            {row.status === 'missing' && <p className="cli-diag-guide">{row.guide}</p>}
            {row.error && (
              <div className="cli-diag-error" role="alert">
                <AlertCircle size={12} aria-hidden className="shrink-0" />
                <span className="cli-diag-error-text">{row.error.message}</span>
                {row.error.manualCommand && (
                  <div className="cli-diag-error-cmd">
                    <code className="cli-diag-cmd">{row.error.manualCommand}</code>
                    <button
                      type="button"
                      className="cli-diag-copy"
                      onClick={() => onCopyCommand?.(row.agent, row.error!.manualCommand!)}
                      aria-label={tr('Copiar comando manual para {agent}', { agent: row.name })}
                    >
                      {copiedAgent === row.agent ? <Check size={11} aria-hidden /> : <Copy size={11} aria-hidden />}
                      <span>{copiedAgent === row.agent ? tr('Copiado') : tr('Copiar comando')}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      {detection !== null && missingCount > 0 && installedCount > 0 && (
        <p className="cli-diag-foot">
          {tr('Puedes trabajar con los agentes instalados; el resto es opcional.')}
        </p>
      )}
    </section>
  );
}

/**
 * Diagnóstico inicial no bloqueante de CLIs (`claude`, `codex`, `agy`) al abrir Duovra o sin sesión
 * activa (1.0.31 · ampliado con comprobación y actualización integrada en 1.0.32).
 */
export function CliDiagnostics() {
  const detection = useStore((s) => s.detection);
  const cliUpdates = useStore((s) => s.cliUpdates);
  const cliUpdating = useStore((s) => s.cliUpdating);
  const cliUpdateErrors = useStore((s) => s.cliUpdateErrors);
  const refreshDetection = useStore((s) => s.refreshDetection);
  const checkCliUpdates = useStore((s) => s.checkCliUpdates);
  const updateCli = useStore((s) => s.updateCli);
  const [scanning, setScanning] = useState(false);
  const [updatingAll, setUpdatingAll] = useState(false);
  const [copiedAgent, setCopiedAgent] = useState<AgentId | null>(null);

  useEffect(() => {
    if (detection === null) {
      void refreshDetection();
    } else if (detection.some((d) => d.installed) && Object.keys(cliUpdates).length === 0) {
      void checkCliUpdates(false);
    }
  }, [detection, refreshDetection, checkCliUpdates]);

  const rescan = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      await refreshDetection(true);
    } finally {
      setScanning(false);
    }
  };

  const rows = buildCliDiagnosticRows(detection, cliUpdates, cliUpdating, cliUpdateErrors);
  const outdatedRows = rows.filter((r) => r.updateAvailable && !r.updating);

  const updateAll = async () => {
    if (updatingAll || outdatedRows.length === 0) return;
    setUpdatingAll(true);
    try {
      for (const row of outdatedRows) {
        await updateCli(row.agent);
      }
    } finally {
      setUpdatingAll(false);
    }
  };

  const copyCommand = async (agent: AgentId, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedAgent(agent);
      window.setTimeout(() => setCopiedAgent((cur) => (cur === agent ? null : cur)), 2000);
    } catch {
      useStore.getState().toast(tr('No se pudo copiar el comando.'), 'error');
    }
  };

  return (
    <CliDiagnosticsView
      detection={detection}
      cliUpdates={cliUpdates}
      cliUpdating={cliUpdating}
      cliUpdateErrors={cliUpdateErrors}
      scanning={scanning}
      updatingAll={updatingAll}
      copiedAgent={copiedAgent}
      onRescan={() => void rescan()}
      onUpdate={(agent) => void updateCli(agent)}
      onUpdateAll={() => void updateAll()}
      onCopyCommand={(agent, cmd) => void copyCommand(agent, cmd)}
    />
  );
}
