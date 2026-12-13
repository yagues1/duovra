import { CheckCircle2, RefreshCw, Terminal, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStore } from '../../state/store';
import { PROVIDERS, RUNNABLE_IDS } from '../../lib/providers';
import type { AgentDetection, AgentId } from '../../lib/types';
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

export interface CliDiagnosticRow {
  agent: AgentId;
  name: string;
  binary: string;
  status: 'checking' | 'installed' | 'missing';
  version: string | null;
  guide: string;
}

/** Resume el estado de detección del sistema para las 3 CLIs sin bloquear si falta alguna. */
export function buildCliDiagnosticRows(detection: readonly AgentDetection[] | null): CliDiagnosticRow[] {
  return RUNNABLE_IDS.map((agent) => {
    const found = detection?.find((entry) => entry.agent === agent);
    const meta = CLI_META[agent];
    const status = detection === null ? 'checking' : found?.installed ? 'installed' : 'missing';
    return {
      agent,
      name: PROVIDERS[agent].name,
      binary: meta.binary,
      status,
      version: found?.version ?? null,
      guide: meta.guide(),
    };
  });
}

/**
 * Diagnóstico inicial no bloqueante de CLIs (`claude`, `codex`, `agy`) al abrir Duovra o sin sesión
 * activa (1.0.31). Muestra estado en PATH, versión detectada, guía breve si falta y reescaneo.
 */
export function CliDiagnostics() {
  useTr();
  const detection = useStore((s) => s.detection);
  const refreshDetection = useStore((s) => s.refreshDetection);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    if (detection === null) {
      void refreshDetection();
    }
  }, [detection, refreshDetection]);

  const rescan = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      await refreshDetection();
    } finally {
      setScanning(false);
    }
  };

  const rows = buildCliDiagnosticRows(detection);
  const installedCount = rows.filter((r) => r.status === 'installed').length;
  const missingCount = rows.filter((r) => r.status === 'missing').length;

  return (
    <section className="cli-diag" aria-label={tr('Diagnóstico de CLIs')}>
      <header className="cli-diag-head">
        <span className="cli-diag-title">
          <Terminal size={13} aria-hidden />
          <span>{tr('Agentes detectados en el sistema')}</span>
        </span>
        <button
          type="button"
          className="cli-diag-rescan"
          disabled={scanning}
          onClick={() => void rescan()}
          aria-label={tr('Reescanear CLIs instaladas')}
        >
          <RefreshCw size={12} aria-hidden className={scanning ? 'animate-spin' : undefined} />
          <span>{scanning ? tr('Escaneando…') : tr('Reescanear')}</span>
        </button>
      </header>

      <ul className="cli-diag-list">
        {rows.map((row) => (
          <li key={row.agent} className="cli-diag-row" data-status={row.status}>
            <div className="cli-diag-main">
              <Mascot agent={row.agent} state="idle" size={18} animated={false} />
              <span className="cli-diag-name">{row.name}</span>
              <code className="cli-diag-bin">{row.binary}</code>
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
            </div>
            {row.status === 'missing' && <p className="cli-diag-guide">{row.guide}</p>}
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
