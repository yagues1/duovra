import { Check, Code2, Copy, ExternalLink, Eye, FileCode2, FileSpreadsheet, FileText, ShieldAlert, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { botsApi, type BotArtifactContent } from '../../lib/bots/api';
import { errorText } from '../../lib/ipc';
import { suspendNativeViews } from '../../lib/nativeOverlay';
import { tr, useTr } from '../../i18n';
import { Markdown } from '../chat/Markdown';

const MAX_CSV_ROWS = 200;

/** Parser ligero de CSV/TSV sin dependencias externas para vista de tabla segura. */
export function parseDelimitedTable(content: string, delimiter: ',' | '\t' = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"' && content[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && content[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= MAX_CSV_ROWS) break;
    } else {
      cell += ch;
    }
  }
  if ((cell.length > 0 || row.length > 0) && rows.length < MAX_CSV_ROWS) {
    row.push(cell);
    if (row.some((c) => c.trim().length > 0)) rows.push(row);
  }
  return rows;
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function ArtifactPreviewBody({
  artifact,
  mode,
  workDir,
}: {
  artifact: BotArtifactContent;
  mode: 'preview' | 'code';
  workDir: string;
}) {
  useTr();
  const csvRows = useMemo(() => {
    if (artifact.kind !== 'csv') return [];
    const sep = artifact.ext === 'tsv' ? '\t' : ',';
    return parseDelimitedTable(artifact.content, sep);
  }, [artifact.kind, artifact.ext, artifact.content]);

  if (artifact.kind === 'markdown' && mode === 'preview') {
    return (
      <div className="art-md selectable">
        <Markdown text={artifact.content} basePath={workDir} />
      </div>
    );
  }

  if (artifact.kind === 'csv' && mode === 'preview' && csvRows.length > 0) {
    const [head, ...body] = csvRows;
    return (
      <div className="art-table-wrap selectable">
        <table className="art-table">
          <thead>
            <tr>{head.map((cell, i) => <th key={i}>{cell}</th>)}</tr>
          </thead>
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri}>{head.map((_, ci) => <td key={ci}>{r[ci] ?? ''}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (artifact.kind === 'html' && mode === 'preview') {
    // Vista segura estricta: sandbox vacío bloquea scripts, formularios, navegación y acceso a Tauri.
    return (
      <div className="art-html-safe">
        <p className="art-safe-banner">
          <ShieldAlert size={13} aria-hidden />
          {tr('Vista segura sin scripts ni acceso a la aplicación.')}
        </p>
        <iframe
          className="art-html-frame"
          title={artifact.name}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={artifact.content}
        />
      </div>
    );
  }

  const display = artifact.kind === 'json' ? prettyJson(artifact.content) : artifact.content;
  return <pre className="art-code selectable"><code>{display}</code></pre>;
}

/** Visor ligero integrado para entregables y archivos del bot en `work/`. */
export function ArtifactViewer({
  botId,
  path,
  workDir,
  roomRef,
  onClose,
}: {
  botId: string;
  path: string;
  workDir: string;
  roomRef?: { roomId: string; runId: string };
  onClose: () => void;
}) {
  useTr();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [state, setState] = useState<{ loading: boolean; artifact?: BotArtifactContent; error?: string }>({ loading: true });
  const [mode, setMode] = useState<'preview' | 'code'>('preview');
  const [copied, setCopied] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const trigger = document.activeElement;
    const resume = suspendNativeViews();
    dialog.showModal();
    return () => {
      dialog.close();
      resume();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setState({ loading: true });
    botsApi.readArtifact(botId, path, roomRef).then(
      (artifact) => {
        if (!alive) return;
        setState({ loading: false, artifact });
        // HTML abre en modo código por defecto para máxima seguridad; Markdown/CSV en vista previa.
        setMode(artifact.kind === 'markdown' || artifact.kind === 'csv' ? 'preview' : 'code');
      },
      (err) => {
        if (alive) setState({ loading: false, error: errorText(err) });
      },
    );
    return () => { alive = false; };
  }, [botId, path, roomRef?.roomId, roomRef?.runId]);

  const copy = async () => {
    const text = state.artifact?.content;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Sin permiso de portapapeles: no bloquea.
    }
  };

  // Los avisos flotantes quedan detrás del diálogo modal: el error se enseña en el propio visor.
  const reveal = async () => {
    setRevealError(null);
    try {
      await botsApi.reveal(botId, path, roomRef);
    } catch (error) {
      setRevealError(errorText(error));
    }
  };

  const canToggleMode = state.artifact && (state.artifact.kind === 'markdown' || state.artifact.kind === 'csv' || state.artifact.kind === 'html');
  const icon = state.artifact?.kind === 'csv'
    ? <FileSpreadsheet size={15} aria-hidden />
    : state.artifact?.kind === 'code' || state.artifact?.kind === 'json' || state.artifact?.kind === 'html'
      ? <FileCode2 size={15} aria-hidden />
      : <FileText size={15} aria-hidden />;

  return createPortal(
    <dialog
      ref={dialogRef}
      className="surface-popup art-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === dialogRef.current) onClose(); }}
    >
      <div className="art-shell">
        <header className="art-head">
          <div className="art-title">
            <span className="art-ico">{icon}</span>
            <div className="art-title-text">
              <h2 id={titleId}>{state.artifact?.name ?? path.split('/').pop()}</h2>
              <small>{path}</small>
            </div>
          </div>
          <div className="art-actions">
            {canToggleMode && (
              <button
                type="button"
                className="btn art-btn"
                onClick={() => setMode((m) => (m === 'preview' ? 'code' : 'preview'))}
              >
                {mode === 'preview' ? <><Code2 size={13} aria-hidden /> {tr('Código')}</> : <><Eye size={13} aria-hidden /> {tr('Vista segura')}</>}
              </button>
            )}
            <button type="button" className="btn art-btn" disabled={!state.artifact} onClick={() => void copy()}>
              {copied ? <><Check size={13} aria-hidden /> {tr('Copiado')}</> : <><Copy size={13} aria-hidden /> {tr('Copiar')}</>}
            </button>
            <button type="button" className="btn art-btn" onClick={() => void reveal()}>
              <ExternalLink size={13} aria-hidden /> {tr('Abrir en el sistema')}
            </button>
            <button type="button" className="btn-icon" aria-label={tr('Cerrar')} onClick={onClose}>
              <X size={16} aria-hidden />
            </button>
          </div>
        </header>

        {revealError !== null && <p className="work-error art-notice" role="alert">{tr('No se pudo abrir en el sistema: {error}', { error: revealError })}</p>}
        <div className="art-body">
          {state.loading && <p className="art-status">{tr('Cargando archivo…')}</p>}
          {state.error && <p className="work-error">{state.error}</p>}
          {state.artifact && (
            <>
              {state.artifact.truncated && (
                <p className="art-safe-banner">{tr('Archivo grande: se muestran los primeros 512 KB. Ábrelo en el sistema para verlo completo.')}</p>
              )}
              <ArtifactPreviewBody artifact={state.artifact} mode={mode} workDir={workDir} />
            </>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
