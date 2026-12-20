import { Play, Repeat, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { botsApi, type Bot, type BotTask } from '../../lib/bots/api';
import { humanError, taskLine } from '../../lib/bots/present';
import { AGENT_NAME } from '../../lib/format';
import { useBots } from '../../state/bots';
import { tr } from '../../i18n';

/** Tarea parada: por qué y cómo seguir. Es la misma en el hilo del bot y en la sala. */
export function TaskPause({ task, bot }: { task: BotTask; bot: Bot }) {
  const act = useBots((s) => s.act);
  const [busy, setBusy] = useState(false);
  const error = humanError(task);
  const failed = task.state === 'review' && !!error;
  const next = bot.models[task.modelPosition + 1];
  const offer = task.waitReason === 'fallback' && next;

  const run = (action: () => Promise<void>) => {
    setBusy(true);
    void act(action).finally(() => setBusy(false));
  };

  return (
    <div className="work-pause" data-tone={failed ? 'error' : 'limit'} role="status">
      <p className="work-pause-note">{error ?? taskLine(task, bot)}</p>
      <div className="work-actions">
        {offer && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => botsApi.switchModel(bot.id))}>
            <Repeat size={13} aria-hidden /> {tr('Pasar a {model}', { model: `${AGENT_NAME[next.agent]} · ${next.model}` })}
          </button>
        )}
        <button type="button" className={offer ? 'btn' : 'btn btn-primary'} disabled={busy} onClick={() => run(() => botsApi.proceed(bot.id))}>
          {failed ? <RotateCw size={13} aria-hidden /> : <Play size={13} aria-hidden />}
          {failed ? tr('Reintentar') : tr('Continuar')}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => run(() => botsApi.closeTask(task.id))}>
          {tr('Cerrar tarea')}
        </button>
      </div>
    </div>
  );
}
