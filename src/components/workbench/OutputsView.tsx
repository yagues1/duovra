import { Ban, Check, CircleDashed, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtDuration, fmtTime } from '../../lib/format';
import { useStore } from '../../state/store';
import { CopyButton } from '../chat/Markdown';
import { Segmented } from '../ui/Controls';
import { ListDetail } from './DeskParts';
import { commandOutputs, outputFailed, type CommandOutput, type OutputStatus } from './model';
import { useCommandTurns } from './useDesk';
import { tr } from '../../i18n';

const STATUS: Record<OutputStatus, () => string> = {
  running: () => tr('En curso'), ok: () => tr('Correcto'), failed: () => tr('Fallido'), declined: () => tr('Rechazado'),
  interrupted: () => tr('Interrumpido'), done: () => tr('Terminado'),
};

function StatusIcon({ status }: { status: OutputStatus }) {
  return <span className="desk-status" data-status={status} role="img" aria-label={STATUS[status]()}>
    {status === 'running' ? <i /> : status === 'ok' ? <Check size={12} aria-hidden /> : status === 'failed' ? <X size={12} aria-hidden />
      : status === 'declined' ? <Ban size={11} aria-hidden /> : <CircleDashed size={11} aria-hidden />}
  </span>;
}

/** Salidas: cada comando que ejecutó el agente en esta conversación, con su resultado y su salida completa. */
export function OutputsView({ focus }: { focus?: { itemId: string; messageId?: string } }) {
  const turns = useCommandTurns();
  const release = useStore((s) => s.setActiveTab);
  const all = useMemo(() => commandOutputs(turns), [turns]);
  const failures = useMemo(() => all.filter(outputFailed), [all]);
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [pick, setPick] = useState<string>();
  const focused = focus && all.find((entry) => entry.itemId === focus.itemId && (!focus.messageId || entry.messageId === focus.messageId));
  // Lo que se abre desde el chat se ve aunque el filtro lo hubiera dejado fuera.
  const filtered = onlyFailed && (!focused || outputFailed(focused));
  const shown = filtered ? failures : all;
  const index = Math.max(0, shown.findIndex((entry) => entry.key === (focused?.key ?? pick)));
  const entry = shown[index];
  const choose = (i: number) => { setPick(shown[i]?.key); if (focus) release('outputs'); };
  if (!all.length) return <div className="desk-empty"><p>{tr('Los comandos que ejecute el agente en esta conversación aparecerán aquí con su salida.')}</p></div>;
  return <>
    <div className="desk-bar">
      <Segmented id="desk-outputs" label={tr('Filtrar salidas')} value={filtered ? 'failed' : 'all'}
        onChange={(value) => { setOnlyFailed(value === 'failed'); if (focus) release('outputs'); }}
        options={[
          { value: 'all', label: <>{tr('Todas')} <b>{all.length}</b></> },
          { value: 'failed', label: <>{tr('Con error')} <b>{failures.length}</b></>, disabled: !failures.length },
        ]} />
    </div>
    <ListDetail items={shown} selected={index} onSelect={choose} label={tr('Comandos ejecutados')}
      row={(item, i) => <button type="button" className="desk-row" data-command="" aria-current={i === index || undefined} onClick={() => choose(i)}>
        <StatusIcon status={item.status} />
        <span className="desk-name"><code>{item.command || item.description || tr('Comando')}</code></span>
        <span className="desk-figures">{fmtDuration(item.durationMs)}</span>
      </button>}>
      {entry && <OutputDetail key={entry.key} entry={entry} />}
    </ListDetail>
  </>;
}

function OutputDetail({ entry }: { entry: CommandOutput }) {
  const live = entry.status === 'running';
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // Mientras el comando escribe se sigue el final, salvo que se haya subido a leer.
  useEffect(() => {
    if (live && stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [entry.output, live]);
  return <section className="desk-output" aria-label={tr('Salida del comando')}>
    <header className="desk-file">
      <span className="desk-result" data-status={entry.status}>
        <StatusIcon status={entry.status} />{STATUS[entry.status]()}{entry.exitCode != null && entry.exitCode !== 0 && ` (${tr('código {code}', { code: entry.exitCode })})`}
      </span>
      <span className="desk-output-meta">{[fmtDuration(entry.durationMs), fmtTime(entry.at)].filter(Boolean).join(', ')}</span>
      <span className="desk-actions">{entry.output && <CopyButton text={entry.output} label={tr('Copiar salida')} announcement={tr('Salida copiada')} />}</span>
    </header>
    <div ref={box} className="desk-output-body" tabIndex={0} onScroll={(event) => {
      const el = event.currentTarget;
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    }}>
      <div className="desk-command">
        {entry.description && <p>{entry.description}</p>}
        <pre className="selectable">{entry.command}</pre>
        <CopyButton text={entry.command} label={tr('Copiar comando')} />
        {entry.cwd && <small className="selectable">{entry.cwd}</small>}
      </div>
      <pre className="desk-stdout selectable" data-tone={entry.status === 'failed' ? 'error' : undefined}>{entry.output || (live ? tr('Esperando salida…')
        : entry.status === 'declined' ? tr('El comando no llegó a ejecutarse.') : tr('Sin salida.'))}</pre>
    </div>
  </section>;
}
