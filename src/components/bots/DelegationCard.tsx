import { ArrowRight, Check, ChevronRight, FileCode2, FileSpreadsheet, FileText, Paperclip, X } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { botsApi, type Bot, type BotDelegation } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { isPreviewableArtifact } from '../../lib/bots/present';
import { useBots } from '../../state/bots';
import { tr } from '../../i18n';
import { Buddy } from './Buddy';

function artifactIcon(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'csv' || ext === 'tsv') return <FileSpreadsheet size={12} aria-hidden />;
  if (['json', 'jsonl', 'html', 'htm', 'ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'css', 'sql', 'yaml', 'yml', 'toml'].includes(ext)) {
    return <FileCode2 size={12} aria-hidden />;
  }
  return <FileText size={12} aria-hidden />;
}

function MiniAvatar({ bot }: { bot?: Bot }) {
  if (!bot) return <span className="del-avatar-fallback" aria-hidden />;
  return (
    <span className="del-avatar" style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}>
      <Buddy avatar={bot.avatar} variant="avatar" size={18} mood="idle" still />
    </span>
  );
}

/**
 * Tarjeta de delegación discreta inline (sin barras de progreso aparatosas):
 * - Pendiente de confirmación: «Bot A propone pasárselo a Bot B» con Confirmar / Cancelar.
 * - En curso / completada: fila limpia con mini-avatares A → B, estado, resumen desplegable,
 *   artefactos previsualizables con ArtifactViewer y enlace rápido al hilo de Bot B.
 */
export function DelegationCard({
  delegation,
  bots,
  onJumpToBot,
  onOpenArtifact,
}: {
  delegation: BotDelegation;
  bots: readonly Bot[];
  onJumpToBot?: (botId: string) => void;
  onOpenArtifact?: (botId: string, path: string) => void;
}) {
  const act = useBots((s) => s.act);
  const [busy, setBusy] = useState(false);
  const fromBot = bots.find((b) => b.id === delegation.fromBotId);
  const toBot = bots.find((b) => b.id === delegation.toBotId);
  const fromName = fromBot?.name ?? tr('Bot');
  const toName = toBot?.name ?? tr('Bot');

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    await act(() => botsApi.confirmDelegation(delegation.id));
    setBusy(false);
  };

  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    await act(() => botsApi.cancelDelegation(delegation.id));
    setBusy(false);
  };

  if (delegation.status === 'pending_confirm') {
    return (
      <div className="del-card del-confirm" role="region" aria-label={tr('Propuesta de delegación')}>
        <div className="del-head">
          <span className="del-pair">
            <MiniAvatar bot={fromBot} />
            <ArrowRight size={11} className="del-arrow" aria-hidden />
            <MiniAvatar bot={toBot} />
          </span>
          <span className="del-title">
            {tr('{from} propone pasárselo a {to}', { from: fromName, to: toName })}
          </span>
        </div>
        <p className="del-brief selectable">{delegation.brief}</p>
        {delegation.attachments.length > 0 && (
          <div className="del-files" aria-label={tr('Archivos adjuntos')}>
            {delegation.attachments.map((file) => (
              <span key={file} className="del-file-chip">
                <Paperclip size={10} aria-hidden /> {file}
              </span>
            ))}
          </div>
        )}
        <div className="del-actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirm()}>
            <Check size={12} aria-hidden /> {tr('Confirmar')}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void cancel()}>
            <X size={12} aria-hidden /> {tr('Cancelar')}
          </button>
        </div>
      </div>
    );
  }

  // Cerrada porque el bot preguntó: el encargo no está hecho.
  const asked = delegation.status === 'done' && !!delegation.askedUser;
  const status = asked ? 'asked' : delegation.status;
  const statusText =
    asked ? (delegation.roomId ? tr('Preguntó en la sala') : tr('Hizo una pregunta'))
      : delegation.status === 'running' ? tr('Trabajando…')
      : delegation.status === 'done' ? tr('Completado')
        : delegation.status === 'cancelled' || delegation.status === 'rejected' ? tr('Cancelado')
          : tr('No completado');

  const hasBody = Boolean(delegation.brief || delegation.resultSummary || delegation.copiedFiles.length || delegation.resultArtifacts.length);

  return (
    <div className="del-card del-row" data-status={status} role="region" aria-label={tr('Delegación a {to}', { to: toName })}>
      <div className="del-row-main">
        <span className="del-pair">
          <MiniAvatar bot={fromBot} />
          <ArrowRight size={11} className="del-arrow" aria-hidden />
          <MiniAvatar bot={toBot} />
        </span>
        <span className="del-names">
          <strong>{fromName}</strong>
          <span aria-hidden>→</span>
          <strong>{toName}</strong>
        </span>
        <span className="del-status" data-status={status}>
          {delegation.status === 'running' && <span className="work-pulse" aria-hidden />}
          {statusText}
        </span>
        {onJumpToBot && toBot && (
          <button
            type="button"
            className="btn-link del-jump"
            onClick={() => onJumpToBot(toBot.id)}
          >
            {tr('Ver en {name}', { name: toName })}
          </button>
        )}
      </div>

      {hasBody && (
        <details className="del-details" open={delegation.status === 'running' ? undefined : undefined}>
          <summary className="del-summary-toggle">
            <ChevronRight size={11} aria-hidden />
            <span>{delegation.resultSummary ? delegation.resultSummary : delegation.brief}</span>
          </summary>
          <div className="del-details-body">
            <p className="del-brief selectable">{delegation.brief}</p>
            {delegation.resultSummary && (
              <p className="del-result selectable">{delegation.resultSummary}</p>
            )}
            {delegation.copiedFiles.length > 0 && (
              <div className="del-files">
                {delegation.copiedFiles.map((file) => (
                  <span key={file} className="del-file-chip">
                    <Paperclip size={10} aria-hidden /> {file}
                  </span>
                ))}
              </div>
            )}
          </div>
        </details>
      )}

      {delegation.resultArtifacts.length > 0 && (
        <div className="del-artifacts" aria-label={tr('Artefactos devueltos')}>
          {delegation.resultArtifacts.map((art) => {
            const name = art.path.split('/').pop() ?? art.path;
            const previewable = isPreviewableArtifact(art.path) && !!onOpenArtifact;
            return (
              <button
                key={art.path}
                type="button"
                className="del-artifact-chip"
                onClick={() => (previewable ? onOpenArtifact(delegation.toBotId, art.path) : void act(() => botsApi.reveal(delegation.toBotId, art.path)))}
              >
                {artifactIcon(art.path)}
                <span>{name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
