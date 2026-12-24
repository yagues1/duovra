import { ArrowUp, Check, ChevronLeft, ChevronRight, RotateCcw, X } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { botsApi, type Bot, type TeamMessage, type TeamPlan } from '../../lib/bots/api';
import { BUDDY_COLORS, DEFAULT_LEADER_AVATAR, type Avatar } from '../../lib/bots/buddy';
import { assistantDraft, humanReason, levelName } from '../../lib/bots/present';
import { fmtTime } from '../../lib/format';
import { useBots } from '../../state/bots';
import { StopIcon } from '../composer/SendControl';
import { tr, useTr } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { Markdown } from '../chat/Markdown';
import { Buddy, type BuddyMood } from './Buddy';
import { Advanced, defaultModelFromSettings, modelLabel, useBotModels } from './fields';

/** El Líder de la sala, como remitente con su mascota `<Buddy>` viva y nombre visible. */
export function LeaderSender({
  avatar,
  name,
  at,
  mood = 'idle',
}: {
  avatar: Avatar;
  name: string;
  at?: number;
  mood?: BuddyMood;
}) {
  return (
    <div className="room-sender">
      <span className="room-sender-avatar room-leader-avatar" aria-hidden>
        <Buddy avatar={avatar} variant="avatar" size={20} mood={mood} still />
      </span>
      <span className="room-sender-name">{name}</span>
      {at !== undefined && <time className="room-sender-time">{fmtTime(at)}</time>}
    </div>
  );
}

/**
 * Equipo nuevo: se diseña hablando con el que será su Líder. Charla en pocas rondas, enseña una tarjeta con
 * bots, roles, aislamiento «Sin sesgo» y dinámica, y al aplicarla la conversación sigue en el hilo de la sala.
 */
export function BotRoomAssistant({
  allBots,
  onManual,
  onBack,
  onClose,
}: {
  allBots: readonly Bot[];
  onManual: () => void;
  onBack?: () => void;
  onClose: () => void;
}) {
  useTr();
  const assistant = useBots((s) => s.assistant);
  const globalSettings = useBots((s) => s.globalSettings);
  const askAssistant = useBots((s) => s.askAssistant);
  const resetAssistant = useBots((s) => s.resetAssistant);
  const applyTeam = useBots((s) => s.applyTeam);
  const act = useBots((s) => s.act);
  const list = useBotModels();

  const [input, setInput] = useState('');
  const [applying, setApplying] = useState(false);
  const [stopping, setStopping] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const model = useMemo(() => defaultModelFromSettings(list, globalSettings), [list, globalSettings]);
  const modelName = model ? modelLabel(list, model) : '';
  const defaultLevel = levelName(globalSettings.defaultPermission);

  const messages = assistant?.messages ?? [];
  const live = assistant?.live ?? null;
  const sending = assistant?.sending ?? null;
  const busy = Boolean(live || sending || applying);
  const canManual = allBots.length >= 2;
  const draft = live ? assistantDraft(live.items) : null;
  const leaderBuddy = DEFAULT_LEADER_AVATAR;
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  const assistantMood: BuddyMood = busy
    ? 'working'
    : lastAssistant && (lastAssistant.status === 'error' || (Boolean(lastAssistant.error) && !lastAssistant.content.trim()) || Boolean(lastAssistant.planError))
      ? 'error'
      : lastAssistant?.plan && assistant?.appliedMessageId !== lastAssistant.id
        ? 'waiting'
        : 'idle';

  // Quien sube a leer se queda donde está; al enviar un mensaje se vuelve al final.
  const stuck = useRef(true);
  useLayoutEffect(() => { if (sending) stuck.current = true; }, [sending]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, live?.items, sending]);

  const sendText = async (raw: string) => {
    const clean = raw.trim();
    if (!clean || busy || !model) return;
    setInput('');
    const ok = await askAssistant(clean, model);
    if (!ok) setInput(clean);
  };

  const stop = async () => {
    if (stopping || !live) return;
    setStopping(true);
    await act(() => botsApi.stopAssistant(null));
    setStopping(false);
  };

  const handleApply = async (messageId: string) => {
    if (busy || !model) return;
    setApplying(true);
    await applyTeam(messageId, model);
    setApplying(false);
  };

  const retryMessage = (index: number) => {
    for (let i = index - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        void sendText(messages[i].content);
        return;
      }
    }
  };

  const ideas = [
    { label: tr('Investigación'), prompt: tr('Un equipo de investigación con redactor, juez sin sesgo que devuelva fallos y apoyo técnico') },
    { label: tr('Producto'), prompt: tr('Un equipo de producto que analice ideas, revise riesgos entre sí y cierre el plan') },
    { label: tr('Debate entre dos'), prompt: tr('Una sala libre con dos especialistas para contrastar enfoques') },
  ];

  return (
    <section className="bt ba surface-panel" aria-label={tr('Nuevo equipo')}>
      <header className="bt-head ba-head">
        <div className="bt-head-left">
          {onBack && (
            <button type="button" className="btn-icon bt-back" aria-label={tr('Volver a bots')} onClick={onBack}>
              <ChevronLeft size={17} aria-hidden />
            </button>
          )}
        </div>

        <div className="ba-title" style={{ '--bot': BUDDY_COLORS[leaderBuddy.color] } as CSSProperties}>
          <span className="ba-title-avatar" aria-hidden>
            <Buddy avatar={leaderBuddy} variant="avatar" size={30} mood={assistantMood} />
          </span>
          <span className="ba-title-copy">
            <h1>{tr('Nuevo equipo')}</h1>
            {modelName && <span className="ba-title-meta">{modelName}</span>}
          </span>
        </div>

        <div className="bt-head-right ba-head-actions">
          {messages.length > 0 && (
            <button type="button" className="btn-link ba-head-link" disabled={busy} onClick={() => void resetAssistant()}>
              <RotateCcw size={12} aria-hidden /> {tr('Empezar de cero')}
            </button>
          )}
          <button type="button" className="btn-icon" aria-label={tr('Cerrar')} onClick={onClose}>
            <X size={15} aria-hidden />
          </button>
        </div>
      </header>

      <div
        ref={scroller}
        className="bt-scroll"
        role="log"
        aria-live="off"
        tabIndex={0}
        aria-label={tr('Conversación con el Líder')}
        onScroll={({ currentTarget: el }) => { stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72; }}
      >
        <div className="bt-list ba-list">
          {!messages.length && !sending && !live && (
            <div className="ba-welcome">
              <h2>{tr('¿Qué equipo necesitas?')}</h2>
              <p>{tr('Soy el Líder del equipo. Dime el objetivo y te propongo quién hace qué.')}</p>
              <div className="ba-ideas">
                {ideas.map((idea) => (
                  <button
                    key={idea.label}
                    type="button"
                    className="ba-idea"
                    disabled={!model}
                    onClick={() => void sendText(idea.prompt)}
                  >
                    {idea.label}
                  </button>
                ))}
              </div>
              {canManual && (
                <button type="button" className="btn-link ba-manual" onClick={onManual}>
                  {tr('Configurar manualmente')}
                </button>
              )}
            </div>
          )}

          {messages.map((msg, idx) => {
            if (msg.role === 'user') {
              return (
                <AssistantBubble
                  key={msg.id}
                  message={msg}
                  turnBreak={idx > 0}
                  applied={false}
                  applying={false}
                  busy={busy}
                  hasModel={Boolean(model)}
                  modelName={modelName}
                  defaultLevel={defaultLevel}
                  onApply={() => undefined}
                  onFix={() => undefined}
                />
              );
            }
            // El turno en curso ya tiene su fila al final del hilo: aquí repetiría la cabecera sobre un hueco vacío.
            if (msg.id === live?.messageId || (msg.status === 'running' && !msg.content.trim())) return null;
            const failed = msg.status === 'error' || (Boolean(msg.error) && !msg.content.trim()) || Boolean(msg.planError);
            const waitingPlan = Boolean(msg.plan) && assistant?.appliedMessageId !== msg.id;
            return (
              <div
                key={msg.id}
                className="room-bot-msg room-leader-msg"
                style={{ '--bot': BUDDY_COLORS[leaderBuddy.color] } as CSSProperties}
              >
                <LeaderSender
                  avatar={leaderBuddy}
                  name={tr('Líder')}
                  at={msg.createdAt}
                  mood={failed ? 'error' : waitingPlan ? 'waiting' : 'idle'}
                />
                <AssistantBubble
                  message={msg}
                  applied={assistant?.appliedMessageId === msg.id}
                  applying={applying}
                  busy={busy}
                  hasModel={Boolean(model)}
                  modelName={modelName}
                  defaultLevel={defaultLevel}
                  onApply={() => void handleApply(msg.id)}
                  onAdjust={() => inputRef.current?.focus()}
                  onFix={(reason) => void sendText(tr('Corrige la propuesta: {reason}', { reason }))}
                  onRetry={() => retryMessage(idx)}
                />
              </div>
            );
          })}

          {sending && (
            <article className="bt-msg bt-sending" data-role="user" data-turn={messages.length > 0 || undefined} aria-label={tr('Tú')}>
              <p className="selectable">{sending}</p>
            </article>
          )}

          {(live || sending) && (
            <div className="ba-live room-leader-msg" style={{ '--bot': BUDDY_COLORS[leaderBuddy.color] } as CSSProperties}>
              <LeaderSender avatar={leaderBuddy} name={tr('Líder')} at={messages.find((m) => m.id === live?.messageId)?.createdAt} mood="working" />
              {draft?.text.trim() && (
                <article className="bt-msg selectable" data-role="bot">
                  <Markdown text={draft.text} streaming basePath="" />
                </article>
              )}
              {(draft?.drafting || !draft?.text.trim()) && (
                <div className="work-inline" role="status">
                  <span className="work-pulse" aria-hidden />
                  <span className="work-inline-text">
                    {draft?.drafting ? tr('Preparando el equipo…') : tr('Pensando…')}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <footer className="bt-foot">
        <div className="bt-foot-inner">
          <div className="composer bt-composer">
            <textarea
              ref={inputRef}
              className="composer-input"
              rows={1}
              value={input}
              aria-label={tr('Mensaje para el Líder')}
              placeholder={messages.length ? tr('Pide cambios o cuéntale más…') : tr('Describe el equipo que necesitas…')}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                void sendText(input);
              }}
            />
            <div className="composer-bar bt-bar">
              <div className="bt-bar-left">
                {!model && !list.loading && (
                  <span className="ba-no-model">{tr('Configura un modelo en Ajustes de Bots')}</span>
                )}
              </div>
              {live ? (
                <button type="button" className="stop-btn" aria-label={tr('Detener')} disabled={stopping} onClick={() => void stop()}>
                  <StopIcon />
                </button>
              ) : (
                <button
                  type="button"
                  className="send-btn bt-send"
                  disabled={busy || !model || !input.trim()}
                  aria-label={tr('Enviar')}
                  onClick={() => void sendText(input)}
                >
                  <ArrowUp size={17} aria-hidden />
                </button>
              )}
            </div>
          </div>
        </div>
      </footer>
    </section>
  );
}

/** Un mensaje de la conversación con el Líder, con su propuesta de equipo si la trae. */
export function AssistantBubble({
  message,
  existing = false,
  turnBreak = false,
  applied,
  applying,
  busy,
  hasModel,
  modelName,
  defaultLevel,
  onApply,
  onAdjust,
  onFix,
  onRetry,
}: {
  message: TeamMessage;
  /** Cambia una sala que ya existe. */
  existing?: boolean;
  turnBreak?: boolean;
  applied: boolean;
  applying: boolean;
  busy: boolean;
  hasModel: boolean;
  modelName: string;
  defaultLevel: string;
  onApply: () => void;
  /** Lleva al compositor para pedir cambios. Sin él, la propuesta solo se aplica. */
  onAdjust?: () => void;
  onFix: (reason: string) => void;
  /** Sin él no se ofrece reintentar. */
  onRetry?: () => void;
}) {
  if (message.role === 'user') {
    return (
      <article className="bt-msg" data-role="user" data-turn={turnBreak || undefined} aria-label={tr('Tú')}>
        <p className="selectable">{message.content}</p>
        <time>{fmtTime(message.createdAt)}</time>
      </article>
    );
  }
  const failed = message.status === 'error' || (Boolean(message.error) && !message.content.trim());
  if (failed) {
    const reason = humanReason(trBackend(message.error || tr('No se pudo completar la respuesta.')));
    return (
      <div className="ba-error-card" role="alert">
        <p className="selectable">{reason}</p>
        {onRetry && (
          <button type="button" className="btn bot-compact-btn" disabled={busy || !hasModel} onClick={onRetry}>
            {tr('Reintentar')}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="ba-reply">
      {message.content.trim() && (
        <article className="bt-msg selectable" data-role="bot">
          <Markdown text={message.content} streaming={false} basePath="" />
        </article>
      )}
      {message.plan && (
        <TeamPlanCard
          plan={message.plan}
          existing={existing}
          applied={applied}
          applying={applying}
          busy={busy}
          hasModel={hasModel}
          modelName={modelName}
          defaultLevel={defaultLevel}
          onApply={onApply}
          onAdjust={onAdjust}
        />
      )}
      {message.planError && (
        <div className="ba-error-card" role="alert">
          <p className="selectable">{trBackend(message.planError)}</p>
          <button
            type="button"
            className="btn bot-compact-btn"
            disabled={busy || !hasModel}
            onClick={() => onFix(trBackend(message.planError!))}
          >
            {tr('Pedir que lo corrija')}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Propuesta de equipo del Líder, para decidir de un vistazo: quién entra, con qué papel y un botón. Las
 * instrucciones y la dinámica quedan plegadas. `existing`: cambia una sala que ya existe («Aplicar cambios»).
 */
export function TeamPlanCard({
  plan,
  existing,
  applied,
  applying,
  busy,
  hasModel,
  modelName,
  defaultLevel,
  onApply,
  onAdjust,
}: {
  plan: TeamPlan;
  existing: boolean;
  applied: boolean;
  applying: boolean;
  busy: boolean;
  hasModel: boolean;
  modelName: string;
  defaultLevel: string;
  onApply: () => void;
  onAdjust?: () => void;
}) {
  const hasUpdates = plan.bots.some((b) => b.action === 'update');
  const hasNew = plan.bots.some((b) => b.action === 'create');
  const isTeam = plan.mode === 'team';
  const blocked = busy || applying;
  return (
    <section className="ba-plan" aria-label={tr('Propuesta de equipo')}>
      <header className="ba-plan-head">
        <h3>{plan.name}</h3>
        <span className="ba-plan-mode">{isTeam ? tr('Modo equipo') : tr('Modo libre')}</span>
      </header>

      <ul className="ba-plan-bots">
        {plan.bots.map((bot) => {
          const row = (
            <>
              <span className="ba-plan-avatar" aria-hidden>
                <Buddy avatar={bot.avatar} variant="avatar" size={34} mood="idle" still={bot.action === 'keep'} />
              </span>
              <span className="ba-plan-bot-info">
                <span className="ba-plan-bot-name">
                  <strong>{bot.name}</strong>
                  {bot.action === 'create' && <span className="ba-tag" data-tone="new">{tr('Nuevo')}</span>}
                  {bot.action === 'update' && <span className="ba-tag" data-tone="edit">{tr('Cambia')}</span>}
                  {bot.support && <span className="ba-tag" data-tone="support">{tr('Apoyo')}</span>}
                  {bot.blind && <span className="ba-tag" data-tone="blind">{tr('Sin sesgo')}</span>}
                </span>
                {bot.specialty && <small className="ba-plan-spec">{bot.specialty}</small>}
              </span>
            </>
          );
          return (
            <li
              key={bot.name}
              className="ba-plan-bot"
              data-action={bot.action}
              style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
            >
              {bot.soul ? (
                <details className="ba-plan-soul">
                  <summary aria-label={tr('Instrucciones de {name}', { name: bot.name })}>
                    {row}
                    <ChevronRight size={13} aria-hidden />
                  </summary>
                  <p className="selectable">{bot.soul}</p>
                </details>
              ) : <div className="ba-plan-row">{row}</div>}
            </li>
          );
        })}
      </ul>

      {(plan.context || isTeam) && (
        <Advanced
          label={tr('Cómo trabajarán')}
          note={isTeam ? tr('Hasta {n} delegaciones', { n: plan.maxHandoffs }) : undefined}
        >
          {plan.context && <p className="ba-plan-dynamics selectable">{plan.context}</p>}
          {isTeam && plan.dynamics && <p className="ba-plan-dynamics selectable">{plan.dynamics}</p>}
        </Advanced>
      )}

      {hasUpdates && (
        <p className="ba-plan-note">{tr('Sus instrucciones cambian también fuera de esta sala.')}</p>
      )}

      {plan.leaving.length > 0 && (
        <p className="ba-plan-warn">
          {plan.leaving.length === 1
            ? tr('{name} sale de la sala. El bot no se borra.', { name: plan.leaving[0] })
            : tr('{names} salen de la sala. Los bots no se borran.', { names: plan.leaving.join(', ') })}
        </p>
      )}

      <footer className="ba-plan-foot">
        {hasNew && modelName && (
          <span className="ba-plan-defaults">{tr('Nuevos con {model} · {level}', { model: modelName, level: defaultLevel })}</span>
        )}
        {applied ? (
          <span className="ba-applied">
            <Check size={13} aria-hidden /> {tr('Aplicado')}
          </span>
        ) : (
          <span className="ba-plan-actions">
            {onAdjust && <button type="button" className="btn" disabled={blocked} onClick={onAdjust}>{tr('Pedir cambios')}</button>}
            <button type="button" className="btn btn-primary" disabled={blocked || !hasModel} onClick={onApply}>
              {existing ? tr('Aplicar cambios') : tr('Aplicar equipo')}
            </button>
          </span>
        )}
      </footer>
    </section>
  );
}
