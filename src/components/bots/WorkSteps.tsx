import {
  Bot as BotIcon,
  ChevronRight,
  FileCode2,
  FilePenLine,
  FileText,
  FolderSearch,
  Globe,
  ListChecks,
  MessagesSquare,
  Terminal,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';
import { botsApi, type Bot, type BotDelegation } from '../../lib/bots/api';
import { changedFiles, humanizeSteps, isPreviewableArtifact, type HumanStepKind } from '../../lib/bots/present';
import { activityOperations, operationFailed } from '../../lib/turnActivity';
import { activityRow } from '../../lib/activityTimeline';
import { basename, fmtDuration } from '../../lib/format';
import type { TimelineItem } from '../../lib/types';
import { useBots } from '../../state/bots';
import { tr } from '../../i18n';

/** Salida que se enseña de cada operación: basta para entenderla sin cargar el hilo. */
const MAX_OUTPUT = 4_000;
const MAX_FILE_CHIPS = 4;
/** Pasos a la vista de un turno en marcha; los anteriores quedan a un clic. */
const LIVE_STEPS = 6;

const isWorkRelative = (path: string) => !/^[a-zA-Z]:[\\/]|^\//.test(path) && !path.includes('..');

function stepsLabel(count: number, filesCount: number): string {
  if (count > 0) return count === 1 ? tr('1 paso') : tr('{n} pasos', { n: count });
  return filesCount === 1 ? tr('1 archivo') : tr('{n} archivos', { n: filesCount });
}

function stepIcon(kind: HumanStepKind) {
  switch (kind) {
    case 'web': return <Globe size={12} aria-hidden />;
    case 'explore': return <FolderSearch size={12} aria-hidden />;
    case 'read': return <FileText size={12} aria-hidden />;
    case 'edit': return <FilePenLine size={12} aria-hidden />;
    case 'command': return <Terminal size={12} aria-hidden />;
    case 'plan': return <ListChecks size={12} aria-hidden />;
    case 'agent': return <BotIcon size={12} aria-hidden />;
    default: return <Wrench size={12} aria-hidden />;
  }
}

/**
 * Qué hizo un bot, en pasos humanos y con el detalle técnico a un clic. Lo usan su hilo y las salas.
 * En marcha (`live`) se abre solo y cuenta lo ya hecho: lo que está haciendo lo dice su línea de estado.
 * `consults` son las consultas a otros bots, un paso más con su respuesta.
 */
export function WorkSteps({
  botId,
  items,
  workDir,
  consults = [],
  bots = [],
  live = false,
  onOpenArtifact,
}: {
  botId: string;
  items: readonly TimelineItem[];
  workDir?: string;
  consults?: readonly BotDelegation[];
  bots?: readonly Bot[];
  live?: boolean;
  onOpenArtifact?: (path: string) => void;
}) {
  const act = useBots((s) => s.act);
  const [showTech, setShowTech] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const { operations: all } = activityOperations(items);
  const operations = live ? all.filter((item) => item.status !== 'running') : all;
  const steps = humanizeSteps(operations);
  const touched = changedFiles(items, workDir);
  if (!steps.length && !touched.length && !consults.length) return null;
  const hidden = live && !showAll ? Math.max(0, steps.length - LIVE_STEPS) : 0;

  return (
    <details className="work-steps" open={live || undefined}>
      <summary className="work-steps-pill">
        <span>{stepsLabel(steps.length + consults.length, touched.length)}</span>
        <ChevronRight size={12} aria-hidden />
      </summary>
      <div className="work-steps-body">
        {touched.length > 0 && (
          <div className="work-files" aria-label={tr('Archivos tocados')}>
            {touched.slice(0, MAX_FILE_CHIPS).map((file) => (
              isWorkRelative(file)
                ? (
                  <button
                    key={file}
                    type="button"
                    className="work-file-chip"
                    onClick={() => (isPreviewableArtifact(file) && onOpenArtifact
                      ? onOpenArtifact(file)
                      : void act(() => botsApi.reveal(botId, file)))}
                  >
                    <FileCode2 size={11} aria-hidden />
                    <span>{file}</span>
                  </button>
                )
                : (
                  <span key={file} className="work-file-chip">
                    <FileCode2 size={11} aria-hidden />
                    <span>{basename(file)}</span>
                  </span>
                )
            ))}
            {touched.length > MAX_FILE_CHIPS && (
              <span className="work-file-more">{tr('+{n} más', { n: touched.length - MAX_FILE_CHIPS })}</span>
            )}
          </div>
        )}
        {hidden > 0 && (
          <button type="button" className="btn-link work-tech-toggle" onClick={() => setShowAll(true)}>
            {tr('Ver los {n} pasos anteriores', { n: hidden })}
          </button>
        )}
        {(steps.length > 0 || consults.length > 0) && (
          <ul className="work-human-steps">
            {steps.slice(hidden).map((step) => (
              <li key={step.key} className="work-human-step">
                <span className="work-human-ico">{stepIcon(step.kind)}</span>
                <span className="work-human-label">{step.label}</span>
                {step.declined
                  ? <em className="work-human-flag">{tr('Rechazado')}</em>
                  : step.failed
                    ? <em className="work-human-flag" data-error>{tr('Falló')}</em>
                    : null}
              </li>
            ))}
            {consults.map((del) => (
              <Consult key={del.id} delegation={del} name={bots.find((b) => b.id === del.toBotId)?.name ?? tr('Bot')} />
            ))}
          </ul>
        )}
        {operations.length > 0 && (
          <div className="work-tech-foot">
            <button
              type="button"
              className="btn-link work-tech-toggle"
              aria-expanded={showTech}
              onClick={() => setShowTech((v) => !v)}
            >
              {showTech ? tr('Ocultar detalle técnico') : tr('Ver detalle técnico')}
            </button>
            {showTech && (
              <ul className="work-ops">{operations.map((item) => <Operation key={item.id} item={item} />)}</ul>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

/** Consulta a otro bot: a quién, en qué quedó y, al abrirla, qué se le pidió y qué respondió. */
function Consult({ delegation: del, name }: { delegation: BotDelegation; name: string }) {
  const running = del.status === 'running';
  const flag = del.status === 'failed' ? tr('No completado')
    : del.status === 'cancelled' || del.status === 'rejected' ? tr('Cancelado')
      : del.askedUser ? tr('Preguntó en la sala') : null;
  return (
    <li className="work-human-step work-consult">
      <span className="work-human-ico">{running ? <span className="work-pulse" aria-hidden /> : <MessagesSquare size={12} aria-hidden />}</span>
      <details className="work-consult-body">
        <summary>
          <strong>{running ? tr('Consultando a {name}', { name }) : tr('Consultó a {name}', { name })}</strong>
          <span>{del.resultSummary || del.brief}</span>
        </summary>
        <p className="selectable">{del.brief}</p>
        {del.resultSummary && <p className="work-consult-answer selectable">{del.resultSummary}</p>}
      </details>
      {flag && <em className="work-human-flag" data-error={del.status === 'failed' || undefined}>{flag}</em>}
    </li>
  );
}

const VERB = {
  command: () => tr('Ejecutó'), read: () => tr('Leyó'), search: () => tr('Buscó'), edit: () => tr('Editó'),
  web: () => tr('Consultó'), plan: () => tr('Organizó'), tool: () => tr('Usó'),
};

function Operation({ item }: { item: TimelineItem }) {
  const row = activityRow(item);
  if (!row) return null;
  const body = (item.changes ?? []).map((c) => c.diff || c.newText || '').filter(Boolean).join('\n') || item.output || '';
  const line = <>
    <span className="work-verb">{VERB[row.kind]()}</span>
    <code>{row.target}</code>
    {item.status === 'declined' ? <em>{tr('Rechazado')}</em> : operationFailed(item) ? <em data-error>{tr('Falló')}</em> : row.durationMs ? <small>{fmtDuration(row.durationMs)}</small> : null}
  </>;
  return <li>{body
    ? <details><summary>{line}</summary><pre className="selectable">{body.length > MAX_OUTPUT ? body.slice(0, MAX_OUTPUT) + '\n…' : body}</pre></details>
    : <div>{line}</div>}</li>;
}
