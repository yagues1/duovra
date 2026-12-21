import { ArrowUp, Check, ChevronLeft, RotateCcw, Sparkles, Square, X } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { botsApi, type Bot, type BotRoom, type TeamMessage, type TeamPlan } from '../../lib/bots/api';
import { BUDDY_COLORS } from '../../lib/bots/buddy';
import { assistantDraft, humanReason, levelName } from '../../lib/bots/present';
import { useBots } from '../../state/bots';
import { tr, useTr } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { Markdown } from '../chat/Markdown';
import { Buddy } from './Buddy';
import { defaultModelFromSettings, modelLabel, useBotModels } from './fields';

/**
 * Asistente conversacional para diseñar o ajustar un equipo cooperativo de bots: charla en pocas
 * rondas, enseña una tarjeta resumen con bots, roles, aislamiento «Sin sesgo», bot de entrada y
 * dinámica de colaboración, y lo aplica en un clic.
 */
export function BotRoomAssistant({
  room,
  allBots,
  onManual,
  onBack,
  onClose,
}: {
  room: BotRoom | null;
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

  const model = useMemo(() => defaultModelFromSettings(list, globalSettings), [list, globalSettings]);
  const modelName = model ? modelLabel(list, model) : '';
  const defaultLevel = levelName(globalSettings.defaultPermission);

  const messages = assistant?.messages ?? [];
  const live = assistant?.live ?? null;
  const sending = assistant?.sending ?? null;
  const busy = Boolean(live || sending || applying);
  const canManual = room !== null || allBots.length >= 2;
  const draft = live ? assistantDraft(live.items) : null;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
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
    await act(() => botsApi.stopAssistant(room?.id ?? null));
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

  const ideas = room
    ? [
        tr('Añade un bot de apoyo técnico para consultas difíciles'),
        tr('Haz que el revisor trabaje sin sesgo y devuelva el trabajo si faltan pruebas'),
        tr('Ajusta la dinámica de colaboración y las instrucciones del equipo'),
      ]
    : [
        tr('Un equipo de investigación con redactor, juez sin sesgo que devuelva fallos y apoyo técnico'),
        tr('Un equipo de producto que analice ideas, revise riesgos entre sí y cierre el plan'),
        tr('Una sala libre con dos especialistas para contrastar enfoques'),
      ];

  return (
    <section className="bt ba surface-panel" aria-label={room ? tr('Asistente de {name}', { name: room.name }) : tr('Nuevo equipo')}>
      <header className="bt-head ba-head">
        <div className="bt-head-left">
          {onBack && (
            <button type="button" className="btn-icon bt-back" aria-label={tr('Volver a bots')} onClick={onBack}>
              <ChevronLeft size={17} aria-hidden />
            </button>
          )}
        </div>

        <div className="ba-title">
          <span className="ba-title-ico" aria-hidden>
            <Sparkles size={15} />
          </span>
          <span className="ba-title-copy">
            <h1>{room ? room.name : tr('Nuevo equipo')}</h1>
            {modelName && <span className="ba-title-meta">{modelName}</span>}
          </span>
        </div>

        <div className="bt-head-right ba-head-actions">
          {messages.length > 0 && (
            <button type="button" className="btn-link ba-head-link" disabled={busy} onClick={() => void resetAssistant()}>
              <RotateCcw size={12} aria-hidden /> {tr('Empezar de cero')}
            </button>
          )}
          {canManual && (
            <button type="button" className="btn-link ba-head-link" onClick={onManual}>
              {tr('Configurar manualmente')}
            </button>
          )}
          <button type="button" className="btn-icon" aria-label={tr('Cerrar asistente')} onClick={onClose}>
            <X size={15} aria-hidden />
          </button>
        </div>
      </header>

      <div ref={scroller} className="bt-scroll" role="log" aria-live="off" tabIndex={0} aria-label={tr('Conversación con el asistente')}>
        <div className="bt-list ba-list">
          {!messages.length && !sending && !live && (
            <div className="ba-welcome">
              <h2>{room ? tr('¿Qué quieres cambiar de «{name}»?', { name: room.name }) : tr('¿Qué equipo necesitas?')}</h2>
              <p>
                {room
                  ? tr('Cuéntame qué quieres ajustar: añadir o quitar bots, asignar roles, marcar quién trabaja sin sesgo o cambiar cómo colaboran.')
                  : tr('Dime el objetivo en una frase. Te ayudo a elegir bots, repartir roles y definir cómo cooperan entre sí.')}
              </p>
              <div className="ba-ideas">
                {ideas.map((idea) => (
                  <button
                    key={idea}
                    type="button"
                    className="ba-idea"
                    disabled={!model}
                    onClick={() => void sendText(idea)}
                  >
                    {idea}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg, idx) => (
            <AssistantBubble
              key={msg.id}
              message={msg}
              room={room}
              applied={assistant?.appliedMessageId === msg.id}
              applying={applying}
              busy={busy}
              hasModel={Boolean(model)}
              modelName={modelName}
              defaultLevel={defaultLevel}
              onApply={() => void handleApply(msg.id)}
              onFix={(reason) => void sendText(tr('Corrige la propuesta: {reason}', { reason }))}
              onRetry={() => retryMessage(idx)}
            />
          ))}

          {sending && (
            <article className="bt-msg" data-role="user" aria-label={tr('Tú')}>
              <p className="selectable">{sending}</p>
            </article>
          )}

          {(live || sending) && (
            <div className="ba-live">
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
              className="composer-input"
              rows={1}
              value={input}
              aria-label={tr('Mensaje para el asistente de equipos')}
              placeholder={room ? tr('Pide un cambio o responde al asistente…') : tr('Describe el equipo que necesitas…')}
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
                <button type="button" className="btn ba-stop-btn" disabled={stopping} onClick={() => void stop()}>
                  <Square size={11} aria-hidden /> {tr('Detener')}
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

function AssistantBubble({
  message,
  room,
  applied,
  applying,
  busy,
  hasModel,
  modelName,
  defaultLevel,
  onApply,
  onFix,
  onRetry,
}: {
  message: TeamMessage;
  room: BotRoom | null;
  applied: boolean;
  applying: boolean;
  busy: boolean;
  hasModel: boolean;
  modelName: string;
  defaultLevel: string;
  onApply: () => void;
  onFix: (reason: string) => void;
  onRetry: () => void;
}) {
  if (message.role === 'user') {
    return (
      <article className="bt-msg" data-role="user" aria-label={tr('Tú')}>
        <p className="selectable">{message.content}</p>
      </article>
    );
  }
  const failed = message.status === 'error' || (Boolean(message.error) && !message.content.trim());
  if (failed) {
    const reason = humanReason(trBackend(message.error || tr('No se pudo completar la respuesta.')));
    return (
      <div className="ba-error-card" role="alert">
        <p className="selectable">{reason}</p>
        <button type="button" className="btn bot-compact-btn" disabled={busy || !hasModel} onClick={onRetry}>
          {tr('Reintentar')}
        </button>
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
          room={room}
          applied={applied}
          applying={applying}
          busy={busy}
          hasModel={hasModel}
          modelName={modelName}
          defaultLevel={defaultLevel}
          onApply={onApply}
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

function TeamPlanCard({
  plan,
  room,
  applied,
  applying,
  busy,
  hasModel,
  modelName,
  defaultLevel,
  onApply,
}: {
  plan: TeamPlan;
  room: BotRoom | null;
  applied: boolean;
  applying: boolean;
  busy: boolean;
  hasModel: boolean;
  modelName: string;
  defaultLevel: string;
  onApply: () => void;
}) {
  const hasUpdates = plan.bots.some((b) => b.action === 'update');
  const hasNew = plan.bots.some((b) => b.action === 'create');
  const isTeam = plan.mode === 'team';
  return (
    <section className="ba-plan" aria-label={tr('Propuesta de equipo')}>
      <header className="ba-plan-head">
        <div className="ba-plan-head-row">
          <h3>{plan.name}</h3>
          <span className="ba-tag" data-tone={isTeam ? 'entry' : undefined}>
            {isTeam ? tr('Modo equipo') : tr('Modo libre')}
          </span>
        </div>
        {plan.context && <p className="selectable">{plan.context}</p>}
      </header>

      <ul className="ba-plan-bots">
        {plan.bots.map((bot) => {
          const isEntry = isTeam && plan.entryBot === bot.name;
          return (
            <li
              key={bot.name}
              className="ba-plan-bot"
              data-action={bot.action}
              style={{ '--bot': BUDDY_COLORS[bot.avatar.color] } as CSSProperties}
            >
              <div className="ba-plan-bot-top">
                <span className="room-member-avatar" aria-hidden>
                  <Buddy avatar={bot.avatar} variant="avatar" size={26} mood="idle" still />
                </span>
                <div className="ba-plan-bot-info">
                  <div className="ba-plan-bot-name">
                    <strong>{bot.name}</strong>
                    {bot.action === 'create' && <span className="ba-tag" data-tone="new">{tr('Nuevo')}</span>}
                    {bot.action === 'update' && <span className="ba-tag" data-tone="edit">{tr('Cambia')}</span>}
                    {isEntry && <span className="ba-tag" data-tone="entry">{tr('Entrada')}</span>}
                    {bot.support && <span className="ba-tag" data-tone="support">{tr('Apoyo')}</span>}
                    {bot.blind && <span className="ba-tag" data-tone="blind">{tr('Sin sesgo')}</span>}
                  </div>
                  {bot.specialty && <small className="ba-plan-spec">{bot.specialty}</small>}
                </div>
              </div>
              {bot.soul && (
                <details className="ba-plan-soul" open={bot.action !== 'keep' || undefined}>
                  <summary>{tr('Instrucciones')}</summary>
                  <p className="selectable">{bot.soul}</p>
                </details>
              )}
            </li>
          );
        })}
      </ul>

      {hasUpdates && (
        <p className="ba-plan-note">{tr('Sus instrucciones cambian también fuera de esta sala.')}</p>
      )}

      {isTeam ? (
        <div className="ba-plan-section">
          <span className="ba-plan-kicker">{tr('Dinámica del equipo')}</span>
          {plan.dynamics && <p className="ba-plan-dynamics selectable">{plan.dynamics}</p>}
          <p className="ba-plan-meta">
            {plan.entryBot
              ? tr('Bot de entrada: {name} · Hasta {n} relevos por encargo', { name: plan.entryBot, n: plan.maxHandoffs })
              : tr('Hasta {n} relevos por encargo', { n: plan.maxHandoffs })}
          </p>
        </div>
      ) : (
        <p className="ba-plan-note">{tr('Modo libre: conversación directa con menciones.')}</p>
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
          <span className="ba-plan-defaults">
            {tr('Los bots nuevos usarán {model} y permisos «{level}».', { model: modelName, level: defaultLevel })}
          </span>
        )}
        {applied ? (
          <span className="ba-applied">
            <Check size={13} aria-hidden /> {tr('Aplicado')}
          </span>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || applying || !hasModel}
            onClick={onApply}
          >
            {room ? tr('Aplicar cambios') : tr('Aplicar equipo')}
          </button>
        )}
      </footer>
    </section>
  );
}
