import { permissionKey } from '../../lib/habitualPreferences';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUp, ChevronDown, ChevronUp, CircleSlash, ClipboardList, CornerDownRight, FileText, Folder, Hammer, Image as ImageIcon, Info, ListPlus, Paperclip, Send, Square, StepForward, Terminal, TriangleAlert, X, Zap } from 'lucide-react';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { canDispatch, catalogModels, draftOf, draftStillIs, useStore, workModeFor } from '../../state/store';
import type { AgentId, Conversation, ModelCatalog, QueueEntry } from '../../lib/types';
import { AGENT_NAME, basename, effortLabel } from '../../lib/format';
import { RUNNABLE_IDS } from '../../lib/providers';
import { modPressed } from '../../lib/platform';
import { api, errorText } from '../../lib/ipc';
import { classifyAttachment, onlyImageNames, pasteTreatment, summarize, utf8Bytes, type AttachmentMeta, type Classified } from '../../lib/attachments';
import { lastQueued, oldestQueued, promoteProblem, recallDraft } from '../../lib/queueShortcuts';
import { composerShortcutLabel, matchesComposerShortcut } from '../../lib/shortcuts';
import { lastMentionedFile, snippetVariables, type SnippetVars } from '../../lib/snippets';
import { activeFile } from '../../lib/activeFile';
import { MenuItem, MenuLabel, Popover } from '../ui/Popover';
import { Mascot } from '../mascot/Mascot';
import { AgentActivity } from '../chat/AgentActivity';
import type { ActivityView } from '../../hooks/useActivity';
import { useAgentCatalog } from '../../hooks/useAgentCatalog';
import { useComposerSuggestions, type SlashMenu } from './ComposerSuggestions';
import { changeAgent, runAction } from '../../lib/actions';
import { buildCommandRegistry, isImmediate, localId, providerCommandText, type CommandContext, type CommandSpec, type LocalCommandId } from '../../lib/commands';
import { GoalCapsule } from './GoalCapsule';
import { ReviewForm, reviewLabel } from './ReviewPopover';
import { useActivityCenter } from '../../state/activityCenter';
import { openSessionDialog } from '../sessions/SessionDialogHost';
import { useContextStore } from '../../state/context';
import type { ComposerRequestKind } from '../../state/store';
import type { ReviewTarget } from '../../lib/types';
import { ModelPicker } from './ModelPicker';
import { EffortMenu } from './EffortMenu';
import { QueueTray } from './QueueTray';
import { PermissionMenu, shieldFor } from './PermissionMenu';
import { permissionCompactLabel, permissionsFor, permissionSummary, samePermissions } from '../../lib/permissions';
import { extractClipboardImages, recallPromptStep, sentPromptsOf } from '../../lib/promptHistory';
import { fmtBytes, rootOf, spaceOf } from '../../lib/worktrees';
import { useLivePreview } from '../../state/livePreview';
import { contextText, refAttachments, type PreviewRef } from '../../lib/livePreview';
import { PreviewNote } from '../livepreview/PreviewNote';
import { PreviewRefChips } from '../livepreview/PreviewRefChips';
import { CANCEL_ARM_MS, primaryAction } from './primaryAction';
import { tr, useTr } from '../../i18n';
import { ContextIndicator } from '../context/ContextIndicator';
import { PlanReplyChip } from '../chat/Interactions';
import type { WorkMode } from '../../lib/interactions';

export const Composer = memo(function Composer({ conv, attachments, setAttachments, activity, inputRef: ta, notice }: {
  conv: Conversation;
  attachments: string[];
  activity: ActivityView;
  setAttachments: (f: (a: string[]) => string[]) => void;
  notice?: React.ReactNode;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  useTr();
  const prefs = useStore((s) => s.prefs[conv.id]);
  const runId = useStore((s) => s.runs[conv.id]?.runId);
  const busy = !!runId;
  const historyLoaded = useStore((s) => !!s.messages[conv.id]);
  const persistencePending = useStore((s) => !!s.runs[conv.id]?.persistencePending);
  const stopping = useStore((s) => !!s.runs[conv.id]?.stopping || !!s.runs[conv.id]?.persistencePending);
  const send = useStore((s) => s.send);
  const steer = useStore((s) => s.steer);
  const steerRun = useStore((s) => {
    const run = s.runs[conv.id];
    return run?.steerable && !run.stopping && !run.approvals.length ? run.runId : null;
  });
  const queue = useStore((s) => s.queues[conv.id]);
  // Con una cola pendiente o pausada, Enviar también añade el mensaje a la cola (lo decide el backend).
  const queuePending = !!queue?.entries.length;
  const fastOn = useStore((s) => s.settings['composer.fast'] === true);
  const setSetting = useStore((s) => s.setSetting);
  const cancel = useStore((s) => s.cancel);
  const saveDraft = useStore((s) => s.saveDraft);
  const enterSends = useStore((s) => s.settings['composer.enterToSend'] !== false);
  const setPrefs = useStore((s) => s.setPrefs);
  const [text, setText] = useState(() => draftOf(conv));
  /** Posición actual al recorrer prompts enviados con ArrowUp cuando el campo está vacío (1.0.31). */
  const historyNav = useRef<{ index: number | null; text: string }>({ index: null, text: '' });
  const agentBtn = useRef<HTMLButtonElement>(null);
  const modelBtn = useRef<HTMLButtonElement>(null);
  const effortBtn = useRef<HTMLButtonElement>(null);
  const agentMenuId = useId();
  const modelMenuId = useId();
  const effortMenuId = useId();
  const permBtn = useRef<HTMLButtonElement>(null);
  const fastBtn = useRef<HTMLButtonElement>(null);
  const permMenuId = useId();
  const fastMenuId = useId();
  const modeBtn = useRef<HTMLButtonElement>(null);
  const modeMenuId = useId();
  const [picker, setPicker] = useState<'agent' | 'model' | 'effort' | 'perm' | 'fast' | 'mode' | null>(null);
  const setWorkMode = useStore((s) => s.setWorkMode);
  // «Solicitar cambios» de un plan (fase 4): el próximo envío es la petición de cambios.
  const planReply = useStore((s) => (s.planReply?.conversationId === conv.id ? s.planReply : null));
  const replyPlan = useStore((s) => {
    const id = s.planReply?.conversationId === conv.id ? s.planReply.interactionId : null;
    const found = id ? s.interactions[conv.id]?.find((i) => i.id === id) : undefined;
    return found?.kind === 'plan' ? found : undefined;
  });
  const decidePlan = useStore((s) => s.decidePlan);
  const agent = prefs?.agent ?? conv.lastAgent ?? 'codex';
  const permHistoryKey = permissionKey(agent);
  const permSettings = useStore(useShallow((s) => ({
    'claude.permissionMode': s.settings['claude.permissionMode'],
    'google.permissionMode': s.settings['google.permissionMode'],
    'codex.sandbox': s.settings['codex.sandbox'],
    'codex.approvalPolicy': s.settings['codex.approvalPolicy'],
    [permHistoryKey]: s.settings[permHistoryKey],
  })));
  const setPermissions = useStore((s) => s.setPermissions);
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  /** Momento del último envío o encolado desde este compositor (guarda contra doble clic). */
  const lastSubmit = useRef(0);
  const updateText = (value: string, keepHistory = false) => {
    if (!keepHistory) historyNav.current = { index: null, text: '' };
    setText(value);
    saveDraft(conv.id, value);
  };
  /**
   * Tras una confirmación asíncrona, vacía el borrador solo si sigue siendo el texto enviado
   * (DUO-AUD-0069): lo escrito mientras se esperaba la respuesta se conserva.
   */
  const clearSentDraft = (sent: string) => { if (draftStillIs(conv.id, sent)) updateText(''); };
  // ---------- Agent Control Center (fase 5) ----------
  /** Comando elegido en el menú «/» que requiere un envío explícito (comandos del proveedor, `/stop`). */
  const [armed, setArmed] = useState<CommandSpec | null>(null);
  const [help, setHelp] = useState(false);
  const [ctxSignal, setCtxSignal] = useState(0);
  const [goalSignal, setGoalSignal] = useState(0);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [sendMenu, setSendMenu] = useState<string | null>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const sendMoreBtn = useRef<HTMLButtonElement>(null);
  const sendMenuId = useId();
  const reviewId = useId();
  useEffect(() => { setArmed(null); setHelp(false); setReviewOpen(false); }, [conv.id]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      // La navegación desde Estadísticas ya ha entregado el foco al historial.
      if (document.activeElement?.id !== 'conversation-title') ta.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el || CSS.supports('field-sizing', 'content')) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const catalog = useAgentCatalog(agent);
  // Permisos propios de esta conversación y agente; si no hay, los ajustes globales.
  const permissions = useMemo(() => permissionsFor(conv, agent, permSettings), [conv, agent, permSettings]);
  // Modo de trabajo de este agente en la conversación. Es independiente de los permisos.
  const workMode = workModeFor(conv, agent);
  const shield = shieldFor(agent, permissions);
  const models = catalogModels(catalog);
  const model = models.find((m) => m.id === prefs?.model);
  const modelLabel = catalog === 'loading' ? tr('Cargando modelos…') : catalog && 'error' in catalog
    ? tr('Modelos no disponibles') : (model?.label ?? prefs?.model) || tr('Elige un modelo');
  const efforts = model?.efforts ?? [];
  const effort = prefs?.effort ?? null;
  const invalidEffort = !!model && effort !== null && !efforts.includes(effort);
  const replacement = invalidEffort ? model : !model && prefs?.model ? models.find((m) => m.isDefault) ?? models[0] : undefined;
  const replacementEffort = effort && replacement?.efforts.includes(effort) ? effort : replacement?.defaultEffort ?? null;
  const catalogPending = !catalog || catalog === 'loading' || 'error' in catalog;
  const showEffort = efforts.length > 0 || picker === 'effort' || (catalogPending && effort !== null);
  // Referencias de Live Preview (elementos, errores, capturas): se añaden al mensaje al enviarlo.
  const previewRefs = useLivePreview((s) => s.refs[conv.id]) ?? NO_REFS;
  const hasRefs = previewRefs.length > 0;
  const hasDraft = text.trim().length > 0 || attachments.length > 0 || hasRefs;
  const replying = !!planReply && !!replyPlan;
  // Las opciones pertenecen al turno que estaba activo al abrirlas.
  const runControls = busy && hasDraft && !armed && !replying;
  const sendMenuOpen = runControls && sendMenu !== null && sendMenu === runId;
  useLayoutEffect(() => {
    if (sendMenu !== null && !sendMenuOpen) setSendMenu(null);
  }, [sendMenu, sendMenuOpen]);
  const canSend = historyLoaded && !!queue && !sending
    && !!prefs && canDispatch(prefs, catalog) && (text.trim().length > 0 || attachments.length > 0 || hasRefs || !!armed);
  const claudeLoggedOut =
    agent === 'claude' && catalog && catalog !== 'loading' && 'models' in catalog &&
    ((catalog as ModelCatalog).account as { tokenSource?: string } | undefined)?.tokenSource === 'none';

  // Metadatos reales de los adjuntos (existencia, tamaño, carpeta) para explicar su tratamiento.
  const [meta, setMeta] = useState<Record<string, AttachmentMeta>>({});
  useEffect(() => {
    const missing = attachments.filter((p) => !meta[p]);
    if (!missing.length) return;
    let alive = true;
    api.inspectAttachments(conv.id, missing).then(
      (list) => alive && setMeta((m) => ({ ...m, ...Object.fromEntries(list.map((x) => [x.path, x])) })),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [attachments, meta, conv.id]);
  const classified = useMemo(() => attachments.map((p) => classifyAttachment(meta[p]?.unavailable ? undefined : meta[p], p, agent, model)), [attachments, meta, agent, model]);

  const canSteer = !!steerRun && !sending && !armed && (text.trim().length > 0 || attachments.length > 0 || hasRefs);
  // Modo rápido: solo si el proveedor lo publica para el modelo elegido. Se aplica al próximo
  // mensaje; los encargos ya enviados conservan el modo con el que se capturaron.
  const fastInfo = model?.fast ?? null;
  const agentHasFast = models.some((entry) => entry.fast);
  const fastActive = fastOn && !!fastInfo;
  const fastMenuOpen = picker === 'fast' && !!fastInfo;
  useLayoutEffect(() => {
    if (picker === 'fast' && !fastMenuOpen) setPicker(null);
  }, [picker, fastMenuOpen]);

  const capability = useStore((s) => s.capabilities[agent]);
  const refreshCapabilities = useStore((s) => s.refreshCapabilities);
  const report = capability && capability !== 'loading' && 'capabilities' in capability ? capability : null;
  const hasMessages = useStore((s) => (s.messages[conv.id]?.length ?? 0) > 0);
  const queueBusy = !!queue?.entries.some((e) => e.state === 'running');
  // El registro sale del informe de capacidades en caché; solo se consulta al escribir «/».
  useEffect(() => { if (text.startsWith('/') && capability === undefined) void refreshCapabilities(agent); }, [text.startsWith('/'), capability, agent]);
  const registry = useMemo(() => buildCommandRegistry(agent, report), [agent, report]);
  const commandCtx: CommandContext = useMemo(() => ({
    agent, running: busy, report, hasChat: true, hasProject: true, hasMessages,
    hasEffort: efforts.length > 0, hasFast: !!fastInfo, queueBusy,
  }), [agent, busy, report, hasMessages, efforts.length, fastInfo, queueBusy]);

  const focusInput = () => requestAnimationFrame(() => ta.current?.focus({ preventScroll: true }));
  /** Acciones de Duovra: reutilizan la interfaz que ya existe para cada función. */
  const runLocal = (id: LocalCommandId | ComposerRequestKind) => {
    const state = useStore.getState();
    switch (id) {
      case 'compact': case 'context': setCtxSignal((n) => n + 1); break;
      case 'plan': case 'build': setWorkMode(conv.id, agent, id); state.toast(id === 'plan' ? tr('Modo Planificar activado') : tr('Modo Construir activado')); focusInput(); break;
      case 'model': case 'effort': case 'fast': case 'agent': case 'mode': setPicker(id); break;
      case 'permissions': case 'perm': setPicker('perm'); break;
      case 'review': setReviewOpen(true); break;
      case 'diff': runAction('git'); break;
      case 'fork': {
        const last = [...(state.messages[conv.id] ?? [])].reverse().find((m) => m.role === 'assistant' && m.status === 'done');
        if (last) openSessionDialog({ kind: 'fork', purpose: 'fork', message: last });
        else state.toast(tr('Todavía no hay una respuesta completa desde la que bifurcar.'));
        break;
      }
      case 'resume': {
        const project = state.projects.find((p) => p.id === conv.projectId);
        if (project) openSessionDialog({ kind: 'import', project });
        break;
      }
      case 'new': void state.newConversation(); break;
      case 'memory': useContextStore.getState().open({ kind: 'memory', conversationId: conv.id }); break;
      case 'usage': state.setView('stats'); break;
      case 'tasks': state.setView('chat'); state.openPanel(); state.setActiveTab(null); break;
      // Activity Center local.
      case 'status': useActivityCenter.getState().setOpen(true); break;
      case 'goal': setGoalSignal((n) => n + 1); break;
      case 'help': setHelp(true); updateText('/'); focusInput(); break;
      case 'stop': void cancel(conv.id); break;
    }
  };
  const slash: SlashMenu = {
    registry, ctx: commandCtx, help, setHelp, loading: capability === undefined || capability === 'loading',
    onPick: (cmd, rest) => {
      setHelp(false);
      const id = localId(cmd);
      if (id && isImmediate(cmd)) {
        updateText(rest);
        runLocal(id);
        return;
      }
      // Comandos del proveedor y `/stop`: quedan preparados y se ejecutan solo con un envío explícito.
      updateText(rest);
      setArmed(cmd);
      focusInput();
    },
  };
  /** Última selección no vacía del cuadro de texto: valor de `{selection}` en los snippets (1.0.27). */
  const lastSelection = useRef('');
  const snippetVars = async (body: string): Promise<SnippetVars> => {
    const needed = snippetVariables(body);
    const space = spaceOf(conv);
    const vars: SnippetVars = {};
    if (needed.includes('selection')) { vars.selection = lastSelection.current; lastSelection.current = ''; }
    if (needed.includes('file')) vars.file = activeFile(space) ?? lastMentionedFile(ta.current?.value ?? text) ?? '';
    if (needed.includes('branch')) {
      const worktree = useStore.getState().worktrees.find((w) => w.id === space);
      vars.branch = worktree?.branch ?? (await api.gitStatus(space).catch(() => null))?.branch ?? '';
    }
    if (needed.includes('clipboard')) {
      vars.clipboard = await navigator.clipboard.readText().catch(() => {
        useStore.getState().toast(tr('No se pudo leer el portapapeles: {clipboard} queda vacío.'), 'error');
        return '';
      });
    }
    return vars;
  };
  const suggestions = useComposerSuggestions({
    text, projectId: spaceOf(conv), field: ta, update: updateText, suspended: picker !== null || reviewOpen || sendMenuOpen, slash,
    snippetProject: conv.projectId, snippetVars,
  });

  // Peticiones externas (avisos de error, comandos): abren el selector o panel correspondiente.
  const request = useStore((s) => (s.composerRequest?.conversationId === conv.id ? s.composerRequest : null));
  useEffect(() => {
    if (!request) return;
    useStore.setState({ composerRequest: null });
    runLocal(request.kind);
  }, [request?.nonce]);

  const startReview = async (target: ReviewTarget) => {
    setReviewOpen(false);
    if (agent === 'claude') {
      // Claude Code: se prepara su comando nativo en el compositor, identificado como tal.
      const cmd = registry.find((c) => c.name === '/code-review' && c.origin !== 'local');
      if (!cmd) return void useStore.getState().toast(tr('Claude Code no comunica /code-review en esta instalación.'), 'error');
      setArmed(cmd);
      updateText(target.type === 'baseBranch' ? target.branch : '');
      focusInput();
      return;
    }
    const ok = await send(conv.id, reviewLabel(target), [], { review: target });
    if (ok) focusInput();
  };

  /** Ejecuta el comando preparado. Los del proveedor se envían tal cual; nunca entran en la cola. */
  const submitArmed = async () => {
    if (!armed || submitting.current) return;
    if (localId(armed) === 'stop') {
      setArmed(null);
      await cancel(conv.id);
      return;
    }
    if (attachments.length || hasRefs) {
      useStore.getState().toast(tr('Los comandos no admiten adjuntos. Quítalos o envía un mensaje normal.'), 'error');
      return;
    }
    if (busy) {
      useStore.getState().toast(tr('Los comandos del proveedor se envían cuando termina la ejecución actual.'), 'error');
      return;
    }
    submitting.current = true;
    lastSubmit.current = Date.now();
    setSending(true);
    try {
      const sent = text;
      const ok = await send(conv.id, providerCommandText(armed, sent), [], { providerCommand: true });
      if (ok) { setArmed(null); clearSentDraft(sent); }
    } finally {
      submitting.current = false;
      lastSubmit.current = Date.now();
      setSending(false);
    }
  };

  const submit = async (action: 'send' | 'steer' | 'interrupt' = 'send') => {
    if (planReply && action === 'send') return void submitChanges();
    if (armed && action === 'send') return void submitArmed();
    if ((action === 'steer' ? !canSteer : !canSend) || submitting.current) return;
    submitting.current = true;
    lastSubmit.current = Date.now();
    setSending(true);
    try {
      const refs = previewRefs;
      const { outText, outAttachments } = withPreviewContext(conv, text, attachments, refs);
      const ok = action === 'steer' && steerRun
        ? await steer(steerRun, outText, outAttachments)
        : await send(conv.id, outText, outAttachments, action === 'interrupt' ? { interrupt: true } : undefined);
      if (!ok) return;
      for (const ref of refs) useLivePreview.getState().removeRef(conv.id, ref.id);
      clearSentDraft(text);
      if (attachments.length) setAttachments((paths) => paths.filter((path) => !attachments.includes(path)));
      if (document.activeElement === document.body) ta.current?.focus({ preventScroll: true });
    } finally {
      submitting.current = false;
      lastSubmit.current = Date.now();
      setSending(false);
    }
  };

  /** Petición de cambios de un plan: viaja como decisión explícita sobre esa versión, no como un mensaje suelto. */
  const submitChanges = async () => {
    if (!replyPlan || !text.trim() || submitting.current) return;
    submitting.current = true;
    setSending(true);
    try {
      const sent = text;
      const ok = await decidePlan(replyPlan, 'changes', { feedback: sent });
      if (ok) clearSentDraft(sent);
    } finally {
      submitting.current = false;
      lastSubmit.current = Date.now();
      setSending(false);
    }
  };

  useEffect(() => {
    if (!conv.draft && !draftOf(conv)) setText('');
  }, [conv.id, conv.draft]);

  // Texto preparado por Duovra (integración de un worktree): se añade al borrador para revisarlo; nunca se envía solo.
  const inject = useStore((s) => (s.composerInject?.conversationId === conv.id ? s.composerInject : null));
  useEffect(() => {
    if (!inject) return;
    useStore.setState({ composerInject: null });
    const current = draftOf(useStore.getState().conversations.find((c) => c.id === conv.id) ?? conv);
    updateText(!current.trim() ? inject.text + (inject.inline ? ' ' : '')
      : inject.inline ? `${current.replace(/[ \t]+$/, '')}${/\n$/.test(current.replace(/[ \t]+$/, '')) ? '' : ' '}${inject.text} `
        : `${current.trimEnd()}\n\n${inject.text}`);
    requestAnimationFrame(() => ta.current?.focus({ preventScroll: true }));
  }, [inject?.nonce]);

  // Botón principal: enviar, redirigir al vuelo (si hay turno activo y texto), encolar o cancelar.
  const canReply = replying && !sending && text.trim().length > 0 && !(busy && !(replyPlan.native && replyPlan.status === 'pending'));
  const primary = persistencePending ? { action: 'cancel' as const, disabled: true } : replying
    ? { action: 'send' as const, disabled: !canReply }
    : armed ? { action: 'send' as const, disabled: sending || (localId(armed) !== 'stop' && busy) }
    : primaryAction({ running: busy, queuePending, hasDraft, canSend, stopping });
  const primaryLabel = persistencePending ? tr('Guardando resultado…') : primary.action === 'cancel'
    ? stopping ? tr('Cancelando…') : tr('Cancelar ejecución')
    : armed ? tr('Ejecutar {command}', { command: armed.name })
    : primary.action === 'steer' ? tr('Redirigir')
    : primary.action === 'queue' ? tr('Añadir a la cola') : replying ? tr('Enviar los cambios del plan') : tr('Enviar mensaje');
  const cancelling = useRef(false);
  const onPrimary = () => {
    if (primary.action === 'steer') return void submit('interrupt');
    if (primary.action !== 'cancel') return void submit();
    // Un doble clic sobre Enviar no cancela la ejecución que acaba de iniciar; una cancelación en curso no se repite.
    if (primary.disabled || cancelling.current || Date.now() - lastSubmit.current < CANCEL_ARM_MS) return;
    cancelling.current = true;
    void cancel(conv.id).finally(() => { cancelling.current = false; });
  };

  const switchAgent = (a: AgentId) => {
    if (a !== agent) changeAgent(a, conv.id);
    setPicker(null);
  };

  /** Momento del último Mod+Shift+V: el pegado que sigue va en línea aunque sea largo (1.0.27). */
  const inlinePaste = useRef(0);
  /** Inserta texto en la selección actual del cuadro de texto, como haría un pegado. */
  const insertAtSelection = (value: string) => {
    const el = ta.current;
    if (!el) return;
    const { selectionStart: start, selectionEnd: end } = el;
    const next = el.value.slice(0, start) + value + el.value.slice(end);
    updateText(next);
    requestAnimationFrame(() => { el.focus({ preventScroll: true }); el.setSelectionRange(start + value.length, start + value.length); });
  };
  /** Pegado largo (≥ 32 KiB) → adjunto `.txt` limpio en la caché de Duovra, ya autorizado. */
  const attachPastedText = (value: string) => {
    void api.savePastedText(value).then(
      (path) => {
        if (useStore.getState().activeConversationId !== conv.id) return;
        setAttachments((a) => [...new Set([...a, path])]);
        useStore.getState().toast(tr('Texto largo adjuntado como {name} ({size}). {keys} lo pega en línea.', {
          name: basename(path), size: fmtBytes(utf8Bytes(value)), keys: composerShortcutLabel('pasteInline'),
        }));
      },
      (error) => useStore.getState().toast(tr('No se pudo adjuntar el texto pegado: {error}', { error: errorText(error) }), 'error'),
    );
  };

  /**
   * Ctrl+V (⌘V en macOS) con una imagen (captura de pantalla): se guarda en la caché de Duovra y se
   * adjunta. macOS suele acompañar la imagen de un `text/plain` (el nombre del archivo): ese texto no
   * se pega; cualquier otro texto se pega como siempre, junto a la imagen adjunta.
   * 1.0.27: un texto de 32 KiB o más se adjunta como `.txt`, salvo que se pegue con Mod+Shift+V.
   */
  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const data = event.clipboardData;
    if (!data) return;
    const armedAt = inlinePaste.current;
    inlinePaste.current = 0;
    const images = extractClipboardImages(data);
    if (!images.length) {
      const plain = data.getData('text/plain');
      if (pasteTreatment(plain, armedAt) === 'attach') {
        event.preventDefault();
        attachPastedText(plain);
      }
      return;
    }
    if (onlyImageNames(data.getData('text/plain'), images.map((file) => file.name))) event.preventDefault();
    void Promise.all(images.map(async (file) => api.savePastedImage(await fileBase64(file)))).then(
      (paths) => {
        if (useStore.getState().activeConversationId === conv.id) setAttachments((a) => [...new Set([...a, ...paths])]);
      },
      (error) => useStore.getState().toast(tr('No se pudo adjuntar la imagen pegada: {error}', { error: errorText(error) }), 'error'),
    );
  };

  /** Alt+↑ (1.0.27): retira de la cola el último encargo pendiente y lo devuelve al compositor para editarlo. */
  const recalling = useRef(false);
  const recallQueued = async () => {
    const state = useStore.getState();
    const last = lastQueued(state.queues[conv.id]?.entries);
    if (!last) return void state.toast(tr('No hay mensajes en cola para editar.'));
    if (recalling.current) return;
    recalling.current = true;
    try {
      if (!await state.updateQueue(conv.id, { type: 'remove', id: last.id })) return;
      restoreToComposer(last.input.request.text, last.input.request.attachments);
      state.toast(tr('Mensaje recuperado de la cola para editarlo'));
    } finally {
      recalling.current = false;
    }
  };
  /** Devuelve un encargo al compositor (delante de lo ya escrito), con sus adjuntos. */
  const restoreToComposer = (recalled: string, files: string[]) => {
    updateText(recallDraft(recalled, ta.current?.value ?? text));
    if (files.length) setAttachments((a) => [...new Set([...a, ...files])]);
    requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus({ preventScroll: true }); el.setSelectionRange(recalled.length, recalled.length); } });
  };

  /**
   * Mod+Shift+Enter (1.0.27): adelanta el encargo más antiguo de la cola y lo envía ya al turno activo
   * con la intervención nativa (`steer_run`). Se retira de la cola antes de intervenir (así no puede
   * empezar también como turno nuevo); si la intervención falla, vuelve al compositor y no se pierde.
   */
  const promoteQueued = async () => {
    const state = useStore.getState();
    const oldest = oldestQueued(state.queues[conv.id]?.entries);
    const problem = promoteProblem(oldest, steerRun);
    if (problem?.kind === 'empty') return void state.toast(tr('No hay mensajes en cola para adelantar.'));
    if (problem?.kind === 'noSteer') return void state.toast(tr('Adelantar un mensaje de la cola necesita un turno de Codex activo que admita intervenir.'), 'error');
    if (problem?.kind === 'agent') return void state.toast(tr('El mensaje más antiguo de la cola es para {agent}: solo se puede adelantar en un turno de Codex.', { agent: AGENT_NAME[problem.agent] }), 'error');
    if (!oldest || !steerRun || submitting.current) return;
    const { text: queued, attachments: files } = oldest.input.request;
    submitting.current = true;
    setSending(true);
    try {
      if (!await state.updateQueue(conv.id, { type: 'remove', id: oldest.id })) return;
      if (!await steer(steerRun, queued, files)) {
        restoreToComposer(queued, files);
        state.toast(tr('No se pudo adelantar el mensaje: vuelve a estar en el compositor.'), 'error');
      }
    } finally {
      submitting.current = false;
      lastSubmit.current = Date.now();
      setSending(false);
    }
  };

  /** Redirigir ya desde la cola (1.0.31): retira el encargo y lo lanza inmediatamente (interrumpiendo si hay turno activo). */
  const steerQueuedEntry = async (entry: QueueEntry): Promise<boolean> => {
    if (submitting.current) return false;
    const state = useStore.getState();
    const { text: queued, attachments: files } = entry.input.request;
    submitting.current = true;
    setSending(true);
    try {
      if (!await state.updateQueue(conv.id, { type: 'remove', id: entry.id })) return false;
      const runningNow = !!useStore.getState().runs[conv.id];
      const ok = await send(conv.id, queued, files, runningNow ? { interrupt: true } : undefined);
      if (!ok) {
        restoreToComposer(queued, files);
        state.toast(tr('No se pudo redirigir el mensaje: vuelve a estar en el compositor.'), 'error');
      }
      return ok;
    } finally {
      submitting.current = false;
      lastSubmit.current = Date.now();
      setSending(false);
    }
  };

  const attach = async () => {
    const list = await api.pickAttachments(tr('Adjuntar archivos')).catch(() => [] as string[]);
    if (!list.length || useStore.getState().activeConversationId !== conv.id) return;
    setAttachments((a) => [...new Set([...a, ...list])]);
  };

  return (
    <div className="composer-wrap">
      {notice}
      <AnimatePresence>
        {claudeLoggedOut && (
          <Notice key="logout" tone="warn">
            <TriangleAlert size={13} />
            {tr('Claude Code no tiene sesión iniciada en esta cuenta.')}
            <button className="notice-link" onClick={() => useStore.getState().setView('settings', 'providers')}>
              {tr('Iniciar sesión')}
            </button>
          </Notice>
        )}
        {replacement && (
          <Notice key="replaced" tone="warn">
            <TriangleAlert size={13} className="shrink-0" />
            <span className="min-w-0">
              {invalidEffort && effort
                ? tr('El esfuerzo «{effort}» ya no está disponible en {model}.', { effort: effortLabel(effort), model: replacement.label })
                : tr('«{model}» ya no está disponible en {agent}.', { model: prefs?.model, agent: AGENT_NAME[agent] })}
            </span>
            <button className="notice-link" onClick={() => {
              modelBtn.current?.focus({ preventScroll: true });
              setPrefs(conv.id, { model: replacement.id, effort: replacementEffort }, prefs);
            }}>
              {tr('Usar {option}', { option: invalidEffort ? replacementEffort ? effortLabel(replacementEffort) : tr('Predeterminado') : replacement.label })}
            </button>
            <button className="notice-link" onClick={() => setPicker('model')}>
              {tr('Elegir otro')}
            </button>
          </Notice>
        )}
      </AnimatePresence>

      <GoalCapsule conversationId={conv.id} agent={agent} openSignal={goalSignal} anchorFallback={composerRef.current} />
      <AgentActivity view={activity} idleAgent={agent} />
      <QueueTray
        conversationId={conv.id}
        queue={queue}
        active={busy}
        focusComposer={() => ta.current?.focus({ preventScroll: true })}
        onEditEntry={restoreToComposer}
        onSteerEntry={steerQueuedEntry}
      />

      <div ref={composerRef} className="composer" data-suggestions-open={!!suggestions.controls || undefined} data-agent={agent} data-busy={busy || undefined} data-waiting={activity.activity === 'waiting' || undefined}
        data-mode={workMode} data-replying={replying || undefined}>
        <PlanReplyChip conversationId={conv.id} />
        {armed && (
          <div className="command-chip" role="status">
            <Terminal size={12} aria-hidden />
            <strong>{armed.name}</strong>
            <span className="command-chip-note">
              {localId(armed) === 'stop' ? tr('Enter detiene la ejecución')
                : armed.support === 'custom' ? tr('Comando personalizado de {agent} · usa cuota · Enter lo envía', { agent: AGENT_NAME[agent] })
                : armed.support === 'unknown' ? tr('Comando de {agent} sin verificar en Duovra · usa cuota · Enter lo envía', { agent: AGENT_NAME[agent] })
                : tr('Comando de {agent} · usa cuota · Enter lo envía', { agent: AGENT_NAME[agent] })}
            </span>
            <button type="button" className="attach-remove" aria-label={tr('Quitar el comando')} onClick={() => { setArmed(null); focusInput(); }}>
              <X size={11} />
            </button>
          </div>
        )}
        <Popover composerMotion open={reviewOpen} onClose={() => setReviewOpen(false)} anchor={composerRef.current} placement="top-start" width={340}
          menuId={reviewId} role="dialog" ariaLabel={tr('Revisión de código')} className="composer-popup goal-pop">
          {reviewOpen && <ReviewForm agent={agent} onCancel={() => { setReviewOpen(false); focusInput(); }} onStart={(t) => void startReview(t)} />}
        </Popover>
        <PreviewNote conv={conv} />
        {hasRefs && <PreviewRefChips conversationId={conv.id} refs={previewRefs} />}
        <AnimatePresence initial={false}>
          {attachments.length > 0 && (
            <motion.div
              className="composer-attachments"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
            >
              <div className="flex flex-wrap gap-1.5 px-4 pt-3">
                <AnimatePresence initial={false}>
                  {classified.map((c) => (
                    <AttachmentChip key={c.path} c={c} onRemove={() => setAttachments((a) => a.filter((x) => x !== c.path))} />
                  ))}
                </AnimatePresence>
              </div>
              <div className="attach-summary">
                <Info size={12} className="shrink-0" />
                <span className="min-w-0">{summarize(classified)}</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {suggestions.popup}
        <textarea
          ref={ta}
          className="composer-input selectable"
          rows={1}
          value={text}
          placeholder={armed ? (armed.args.length ? tr('Argumentos: {args}', { args: armed.args.map((a) => a.name).join(' ') }) : tr('Sin argumentos. Enter ejecuta el comando.'))
            : replying ? tr('Describe los cambios que quieres en el plan…')
            : workMode === 'plan' ? tr('Describe qué quieres planificar…') : tr('Describe un cambio o pregunta sobre el código…')}
          onChange={(e) => {
            updateText(e.target.value);
            suggestions.onTextChange(e.currentTarget);
          }}
          onPaste={onPaste}
          onFocus={suggestions.onFocus}
          onBlur={suggestions.onBlur}
          onSelect={(event) => {
            const el = event.currentTarget;
            if (el.selectionEnd > el.selectionStart) lastSelection.current = el.value.slice(el.selectionStart, el.selectionEnd);
            suggestions.selectCaret(el);
          }}
          aria-controls={suggestions.controls}
          aria-activedescendant={suggestions.activeDescendant}
          onKeyDown={(e) => {
            // 1.0.27 · Mod+Shift+V: el pegado que sigue va en línea aunque sea largo. Si el sistema no
            // lanza el evento de pegado (macOS no asocia ⇧⌘V a pegar), se lee el portapapeles.
            if (matchesComposerShortcut(e.nativeEvent, 'pasteInline')) {
              const at = Date.now();
              inlinePaste.current = at;
              window.setTimeout(() => {
                if (inlinePaste.current !== at) return;
                inlinePaste.current = 0;
                void navigator.clipboard.readText().then((value) => { if (value) insertAtSelection(value); },
                  () => useStore.getState().toast(tr('No se pudo leer el portapapeles.'), 'error'));
              }, 150);
              return;
            }
            // 1.0.27 · Cola: Alt+↑ recupera el último encargo para editarlo; Mod+Shift+Enter adelanta el más antiguo.
            if (!e.nativeEvent.isComposing && matchesComposerShortcut(e.nativeEvent, 'queueRecall')) {
              e.preventDefault();
              void recallQueued();
              return;
            }
            if (!e.nativeEvent.isComposing && matchesComposerShortcut(e.nativeEvent, 'queuePromote')) {
              e.preventDefault();
              void promoteQueued();
              return;
            }
            if (suggestions.onKey(e)) return;
            // 1.0.31 · Historial rápido: ArrowUp con textarea vacío recupera el último prompt enviado.
            if (
              !e.nativeEvent.isComposing
              && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
              && (e.key === 'ArrowUp' || e.key === 'ArrowDown')
            ) {
              const navigating = historyNav.current.index !== null && text === historyNav.current.text;
              if ((e.key === 'ArrowUp' && (text === '' || navigating)) || (e.key === 'ArrowDown' && navigating)) {
                const prompts = sentPromptsOf(useStore.getState().messages[conv.id]);
                const step = recallPromptStep(prompts, navigating ? historyNav.current.index : null, e.key === 'ArrowUp' ? 'up' : 'down');
                if (step) {
                  e.preventDefault();
                  historyNav.current = step;
                  updateText(step.text, true);
                  requestAnimationFrame(() => {
                    const el = ta.current;
                    if (el) el.setSelectionRange(step.text.length, step.text.length);
                  });
                  return;
                }
              }
            }
            // Quitar el comando preparado: Escape, o Retroceso al principio del borrador.
            if (armed && (e.key === 'Escape' || (e.key === 'Backspace' && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0))) {
              e.preventDefault();
              setArmed(null);
              return;
            }
            // Con un turno de Codex que admite intervención nativa, Alt+Enter interviene sin cortar el turno.
            if (e.key === 'Enter' && e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && steerRun) {
              e.preventDefault();
              void submit('steer');
              return;
            }
            // 1.0.31 · Durante un turno activo con borrador: Enter redirige al vuelo; Ctrl+Enter encola.
            if (runControls && e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
              if (modPressed(e)) {
                e.preventDefault();
                void submit('send');
                return;
              }
              if (enterSends) {
                e.preventDefault();
                void submit('interrupt');
                return;
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && (enterSends || modPressed(e))) {
              e.preventDefault();
              void submit();
            }
          }}
          aria-label={tr('Mensaje')}
        />

        <div className="composer-bar">
          <div className="composer-group">
            <button className="btn-icon composer-attach" aria-label={tr('Adjuntar archivos')} onClick={() => void attach()}>
              <Paperclip size={16} strokeWidth={1.7} />
            </button>

            <button
              ref={agentBtn}
              className="agent-btn composer-picker"
              onClick={() => setPicker(picker === 'agent' ? null : 'agent')}
              aria-label={tr('Agente para el próximo mensaje: {agent}', { agent: AGENT_NAME[agent] })}
              aria-haspopup="menu"
              aria-expanded={picker === 'agent'}
              aria-controls={picker === 'agent' ? agentMenuId : undefined}
            >
              <Mascot agent={agent} state="idle" size={22} animated={false} />
            </button>
            <Popover composerMotion open={picker === 'agent'} onClose={() => setPicker(null)} anchor={agentBtn.current}
              placement="top-start" width={160} menuId={agentMenuId} ariaLabel={tr('Agente para el próximo mensaje')} className="composer-popup">
              <MenuLabel>{tr('Agente')}</MenuLabel>
              {RUNNABLE_IDS.map((a) => (
                <MenuItem
                  key={a}
                  selected={agent === a}
                  icon={<Mascot agent={a} state="idle" size={22} animated={false} />}
                  label={AGENT_NAME[a]}
                  onSelect={() => switchAgent(a)}
                />
              ))}
            </Popover>

            <button
              ref={modelBtn}
              className="model-btn composer-picker"
              onClick={() => setPicker(picker === 'model' ? null : 'model')}
              aria-label={tr('Modelo: {model}', { model: modelLabel })}
              aria-haspopup="dialog"
              aria-expanded={picker === 'model'}
              aria-controls={picker === 'model' ? modelMenuId : undefined}
            >
              <span className="truncate">{modelLabel}</span>
              <ChevronDown size={11} aria-hidden className="picker-chevron" />
            </button>
            <Popover composerMotion open={picker === 'model'} onClose={() => setPicker(null)} anchor={modelBtn.current}
              placement="top-start" width={300} menuId={modelMenuId} role="dialog" ariaLabel={tr('Modelo')} className="composer-popup">
              <ModelPicker key={picker === 'model' ? 'open' : 'closed'} conv={conv} onDone={() => {
                modelBtn.current?.focus();
                setPicker(null);
              }} />
            </Popover>

            {showEffort && (
              <>
                <button
                  ref={effortBtn}
                  className="effort-btn composer-picker"
                  onClick={() => setPicker(picker === 'effort' ? null : 'effort')}
                  aria-label={tr('Esfuerzo: {effort}', { effort: effort ? effortLabel(effort) : tr('Predeterminado') })}
                  aria-haspopup="menu"
                  aria-expanded={picker === 'effort'}
                  aria-controls={picker === 'effort' ? effortMenuId : undefined}
                >
                  <span className="effort-label">{effort ? effortLabel(effort) : tr('Esfuerzo')}</span>
                  <ChevronDown size={11} aria-hidden className="picker-chevron" />
                </button>
              </>
            )}
                <Popover composerMotion open={showEffort && picker === 'effort'} onClose={() => setPicker(null)} anchor={effortBtn.current}
                  placement="top-start" width={212}
                  menuId={effortMenuId} role="menu" ariaLabel={tr('Esfuerzo')} className="composer-popup">
                  {efforts.length > 0 ? (
                    <EffortMenu efforts={efforts} value={effort} defaultEffort={model?.defaultEffort} onSelect={(level) => {
                      setPrefs(conv.id, { effort: level }, prefs);
                      setPicker(null);
                      effortBtn.current?.focus({ preventScroll: true });
                    }} />
                  ) : (
                    <div className="p-3 text-[13px] muted" role="status">
                      {!catalog || catalog === 'loading' ? tr('Consultando modelos…') : tr('Este modelo no ofrece niveles de esfuerzo.')}
                    </div>
                  )}
                </Popover>

          </div>

          <div className="composer-send-actions">
            {/* 1.0.31: selector compacto de permisos por sesión (3 modos claros). */}
            <button
              ref={permBtn}
              type="button"
              className="perm-btn perm-pill composer-picker"
              data-risk={shield.risk}
              data-restricted={shield.restricted || undefined}
              onClick={() => setPicker(picker === 'perm' ? null : 'perm')}
              aria-label={tr('Permisos: {summary}', { summary: permissionSummary(agent, permissions) })}
              aria-haspopup="menu"
              aria-expanded={picker === 'perm'}
              aria-controls={picker === 'perm' ? permMenuId : undefined}
            >
              <shield.Icon size={14} strokeWidth={1.7} aria-hidden />
              <span className="perm-pill-label">{permissionCompactLabel(agent, permissions)}</span>
              <ChevronDown size={11} aria-hidden className="picker-chevron" />
            </button>
            <Popover composerMotion open={picker === 'perm'} onClose={() => setPicker(null)} anchor={permBtn.current}
              placement="top-end" width={318} menuId={permMenuId} role="menu" ariaLabel={tr('Permisos')} className="composer-popup">
              <PermissionMenu key={agent} open={picker === 'perm'} agent={agent} value={permissions} busy={busy} onChange={(next) => {
                if (!samePermissions(next, permissions)) setPermissions(conv.id, agent, next);
                setPicker(null);
                permBtn.current?.focus({ preventScroll: true });
              }} />
            </Popover>

            <button
              ref={modeBtn}
              type="button"
              className="mode-btn composer-picker composer-icon-picker"
              data-mode={workMode}
              onClick={() => setPicker(picker === 'mode' ? null : 'mode')}
              aria-label={tr('Modo de trabajo: {mode}', { mode: workMode === 'plan' ? tr('Planificar') : tr('Construir') })}
              aria-haspopup="menu"
              aria-expanded={picker === 'mode'}
              aria-controls={picker === 'mode' ? modeMenuId : undefined}
            >
              {workMode === 'plan' ? <ClipboardList size={15} strokeWidth={1.8} aria-hidden /> : <Hammer size={15} strokeWidth={1.8} aria-hidden />}
            </button>
            <Popover composerMotion open={picker === 'mode'} onClose={() => setPicker(null)} anchor={modeBtn.current}
              placement="top-end" width={272} menuId={modeMenuId} ariaLabel={tr('Modo de trabajo')} className="composer-popup">
              <MenuLabel>{tr('Modo de trabajo · {agent}', { agent: AGENT_NAME[agent] })}</MenuLabel>
              {(['build', 'plan'] as WorkMode[]).map((mode) => (
                <MenuItem
                  key={mode}
                  selected={workMode === mode}
                  icon={mode === 'plan' ? <ClipboardList size={14} strokeWidth={1.7} /> : <Hammer size={14} strokeWidth={1.7} />}
                  label={mode === 'plan' ? tr('Planificar') : tr('Construir')}
                  onSelect={() => {
                    if (mode !== workMode) setWorkMode(conv.id, agent, mode);
                    setPicker(null);
                    modeBtn.current?.focus({ preventScroll: true });
                  }}
                />
              ))}
              <div className="perm-foot" role="note">
                {workMode === 'plan'
                  ? agent === 'claude'
                    ? tr('Modo plan nativo de Claude Code. No es un sandbox: lo que no sea de solo lectura te pide aprobación.')
                    : agent === 'google'
                    ? tr('Google planifica en solo lectura: Antigravity deniega escrituras, comandos, MCP y URLs en este turno.')
                    : tr('Modo plan nativo de Codex. El sandbox y la aprobación elegidos siguen vigentes.')
                  : tr('Cambiar de modo no modifica los permisos.')}
              </div>
            </Popover>
            <ContextIndicator conv={conv} agent={agent} busy={busy} openSignal={ctxSignal} />
            {agentHasFast && (
              <>
                <button
                  ref={fastBtn}
                  type="button"
                  className="fast-btn composer-picker"
                  data-active={fastActive || undefined}
                  disabled={!fastInfo}
                  onClick={() => setPicker(picker === 'fast' ? null : 'fast')}
                  aria-haspopup="menu"
                  aria-expanded={fastMenuOpen}
                  aria-controls={fastMenuOpen ? fastMenuId : undefined}
                  aria-label={fastInfo ? (fastActive ? tr('Velocidad para el próximo mensaje: rápida') : tr('Velocidad para el próximo mensaje: estándar')) : tr('Modo rápido no disponible para este modelo')}
                >
                  <Zap size={15} strokeWidth={1.8} aria-hidden fill={fastActive ? 'currentColor' : 'none'} />
                </button>
              </>
            )}
                <Popover composerMotion open={fastMenuOpen} onClose={() => setPicker(null)} anchor={fastBtn.current}
                  placement="top-end" width={236} menuId={fastMenuId} ariaLabel={tr('Velocidad')} className="composer-popup">
                  <MenuLabel>{tr('Velocidad del próximo mensaje')}</MenuLabel>
                  <MenuItem selected={!fastActive} icon={<Zap size={14} strokeWidth={1.7} />} label={tr('Estándar')}
                    onSelect={() => { void setSetting('composer.fast', false); setPicker(null); }} />
                  <MenuItem selected={fastActive} icon={<Zap size={14} strokeWidth={1.7} fill="currentColor" />} label={tr('Rápido')}
                    hint={fastInfo?.description || undefined}
                    onSelect={() => { void setSetting('composer.fast', true); setPicker(null); }} />
                </Popover>
            {runControls && (
              <>
                <button
                  type="button"
                  className="queue-secondary-btn composer-picker"
                  disabled={!canSend}
                  onClick={() => void submit('send')}
                  aria-label={tr('Encolar mensaje (Ctrl+Enter)')}
                >
                  <ListPlus size={13} strokeWidth={1.8} aria-hidden />
                  <span>{tr('Encolar')}</span>
                </button>
                <button ref={sendMoreBtn} type="button" className="send-more composer-picker" onClick={() => setSendMenu(sendMenuOpen ? null : runId ?? null)}
                  aria-haspopup="menu" aria-expanded={sendMenuOpen} aria-controls={sendMenuOpen ? sendMenuId : undefined}
                  aria-label={tr('Más formas de enviar')}>
                  <ChevronUp size={13} aria-hidden />
                </button>
              </>
            )}
                <Popover composerMotion open={sendMenuOpen} onClose={() => setSendMenu(null)} anchor={sendMoreBtn.current} placement="top-end" width={292}
                  menuId={sendMenuId} ariaLabel={tr('Enviar durante la ejecución')} className="composer-popup send-menu">
                  <MenuLabel>{tr('El agente está trabajando')}</MenuLabel>
                  <MenuItem icon={<StepForward size={14} strokeWidth={1.7} />}
                    label={<SendOption title={tr('Redirigir')} note={tr('Interrumpe limpiamente el turno activo y lanza este mensaje ahora · Enter')} />}
                    disabled={!canSend || stopping} onSelect={() => { setSendMenu(null); void submit('interrupt'); }} />
                  <MenuItem icon={<ListPlus size={14} strokeWidth={1.7} />}
                    label={<SendOption title={tr('Añadir a la cola')} note={tr('Se envía cuando termine, con la configuración de ahora · Ctrl+Enter')} />}
                    disabled={!canSend} onSelect={() => { setSendMenu(null); void submit('send'); }} />
                  <MenuItem icon={<Send size={14} strokeWidth={1.7} />}
                    label={<SendOption title={tr('Enviar ahora')} note={steerRun ? tr('Intervención nativa en el turno activo de Codex · Alt+Enter')
                      : agent !== 'codex' ? tr('{agent} no admite intervenir en el turno: usa la cola o interrumpe', { agent: AGENT_NAME[agent] })
                      : tr('No hay un turno de Codex que admita intervenir ahora')} />}
                    disabled={!canSteer} onSelect={() => { setSendMenu(null); void submit('steer'); }} />
                </Popover>
            <motion.button
              type="button"
              className="send-btn"
              data-action={primary.action}
              disabled={primary.disabled}
              onClick={onPrimary}
              aria-label={primaryLabel}
              aria-keyshortcuts={primary.action === 'steer' ? 'Enter' : steerRun ? 'Alt+Enter' : undefined}
              whileTap={{ scale: 0.94 }}
              transition={{ type: 'spring', stiffness: 650, damping: 36 }}
            >
              {primary.action === 'steer' ? (
                <span className="send-btn-steer">
                  <CornerDownRight size={14} strokeWidth={2.2} aria-hidden />
                  <span>{tr('Redirigir')}</span>
                </span>
              ) : (
                <>
                  <ArrowUp size={17} strokeWidth={2.2} aria-hidden className="send-btn-ic" data-icon="send" />
                  <Square size={11} fill="currentColor" strokeWidth={0} aria-hidden className="send-btn-ic" data-icon="cancel" />
                </>
              )}
            </motion.button>
          </div>
        </div>
      </div>
    </div>
  );
});

function SendOption({ title, note }: { title: string; note: string }) {
  return <span className="send-option"><span>{title}</span><small>{note}</small></span>;
}

function Notice({ tone, children }: { tone: 'warn'; children: React.ReactNode }) {
  return (
    <motion.div
      className="composer-notice surface-popup"
      data-tone={tone}
      role="status"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 6 }}
      transition={{ type: 'spring', bounce: 0.15, duration: 0.36 }}
    >
      {children}
    </motion.div>
  );
}

/** Contenido del archivo en base64 (sin el prefijo `data:`). */
function fileBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error(tr('No se pudo leer la imagen.')));
    reader.readAsDataURL(file);
  });
}

const TREATMENT_ICON = { inline: ImageIcon, reference: FileText, binary: FileText, unsupported: CircleSlash };

const NO_REFS: PreviewRef[] = [];

/** Añade al mensaje el contexto de Live Preview y sus capturas como adjuntos de imagen. */
function withPreviewContext(conv: Conversation, text: string, attachments: string[], refs: PreviewRef[]) {
  if (!refs.length) return { outText: text, outAttachments: attachments };
  const s = useStore.getState();
  const space = spaceOf(conv);
  const worktree = s.worktrees.find((w) => w.id === space);
  const project = s.projects.find((p) => p.id === conv.projectId);
  const label = worktree ? `${project?.name ?? ''} › ${worktree.label}` : project?.name ?? '';
  const extra = contextText(refs, { label, root: rootOf(space, s.projects, s.worktrees) });
  const images = refAttachments(refs).filter((path) => !attachments.includes(path));
  return { outText: text.trim() ? `${text}

${extra}` : extra, outAttachments: [...attachments, ...images] };
}

function AttachmentChip({ c, onRemove }: { c: Classified; onRemove: () => void }) {
  const Icon = c.short.startsWith('Carpeta') ? Folder : TREATMENT_ICON[c.treatment];
  return (
    <motion.span
      layout
      className="attach-chip"
      data-treatment={c.treatment}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 4 }}
      transition={{ type: 'spring', bounce: 0.2, duration: 0.32 }}
    >
      <span className="flex min-w-0 items-center gap-1.5" tabIndex={0} aria-label={`${c.name}: ${c.short}`}>
        <Icon size={12} className="shrink-0" />
        <span className="max-w-[160px] truncate">{c.name}</span>
        <span className="attach-kind">{c.short}</span>
      </span>
      <button className="attach-remove" aria-label={tr('Quitar {name}', { name: c.name })} onClick={onRemove}>
        <X size={11} />
      </button>
    </motion.span>
  );
}
