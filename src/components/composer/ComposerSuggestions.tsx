import { FileCode2, ScrollText, Terminal } from 'lucide-react';
import { useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { COMPOSER_POPUP_OPEN, observeComposerPosition, usePopupMotion } from '../ui/usePopupMotion';
import { PopupSurface } from '../ui/PopupSurface';
import { usableViewport } from '../../lib/viewport';
import { fuzzy } from '../../lib/fuzzy';
import { slashEntries, slashToken, type CommandContext, type CommandSpec, type SlashEntry, type UnavailableReason } from '../../lib/commands';
import { AGENT_NAME } from '../../lib/format';
import { api, errorText, type WorkspaceListing } from '../../lib/ipc';
import { useStore } from '../../state/store';
import { applySnippet, matchSnippets, parseSnippets, snippetPreview, snippetsFor, snippetToken, snippetVariables, SNIPPETS_SETTING, type Snippet, type SnippetVars } from '../../lib/snippets';
import { tr } from '../../i18n';

export interface SuggestionToken { mode: 'command' | 'snippet' | 'file'; start: number; end: number; query: string }

/**
 * Qué menú abre el cursor: «/» al principio del mensaje (comandos y snippets), «/» tras un espacio
 * (solo snippets, y solo si alguno coincide: una ruta como «src/lib» no abre nada) o «@» (archivos).
 */
export function suggestionToken(text: string, caret: number, snippets: readonly Snippet[] = []): SuggestionToken | null {
  const slash = slashToken(text, caret);
  if (slash) return { mode: 'command', start: 0, end: slash.end, query: slash.query };
  const snippet = snippets.length ? snippetToken(text, caret) : null;
  if (snippet && matchSnippets([...snippets], snippet.query, 1).length) return { mode: 'snippet', ...snippet };
  const match = /(?:^|\s)@([^\r\n@"<>]{0,120})$/.exec(text.slice(0, caret));
  if (!match || /[\w/\\.-]/.test(text[caret] ?? '')) return null;
  return { mode: 'file', start: caret - match[1].length - 1, end: caret, query: match[1] };
}

/** Menú «/» (fase 5): registro de comandos, contexto actual y qué hacer con el elegido. */
export interface SlashMenu {
  registry: CommandSpec[];
  ctx: CommandContext;
  /** Comando elegido y el resto del borrador (sin «/consulta»). Nunca se ejecuta nada del proveedor aquí. */
  onPick: (cmd: CommandSpec, rest: string) => void;
  help: boolean;
  setHelp: (help: boolean) => void;
  /** El informe de capacidades aún no ha llegado: Enter no envía «/…» como texto mientras tanto. */
  loading: boolean;
}

const REASON: Record<UnavailableReason, () => string> = {
  notIntegrated: () => tr('No disponible desde Duovra'),
  running: () => tr('No disponible mientras el agente trabaja'),
  idle: () => tr('Solo durante una ejecución'),
  capability: () => tr('El proveedor no lo admite en esta instalación'),
  context: () => tr('No aplica a esta conversación'),
  terminal: () => tr('Solo en la terminal interactiva'),
  duovra: () => tr('Lo gestiona el comando de Duovra'),
};

interface Option {
  id: string;
  label: string;
  detail: string;
  disabled: boolean;
  group?: SlashEntry['group'] | 'snippets';
  entry?: SlashEntry;
  snippet?: Snippet;
}

export function useComposerSuggestions({ text, projectId, field, update, suspended, slash, snippetProject, snippetVars }: {
  text: string; projectId: string; field: RefObject<HTMLTextAreaElement | null>; update: (value: string) => void; suspended: boolean;
  slash: SlashMenu;
  /** 1.0.27: proyecto cuyos snippets «Solo este proyecto» se ofrecen además de los globales. */
  snippetProject?: string;
  /** 1.0.27: valores de `{branch}`, `{file}`, `{selection}` y `{clipboard}` para un cuerpo concreto. */
  snippetVars?: (body: string) => Promise<SnippetVars>;
}) {
  const id = useId();
  const panelOpen = useStore((s) => s.panel.open);
  const [caret, setCaret] = useState(-1);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const [chosen, setChosen] = useState(0);
  const [cache, setCache] = useState<{ listing?: WorkspaceListing; at: number; error?: string }>();
  const storedSnippets = useStore((s) => s.settings[SNIPPETS_SETTING]);
  const snippets = useMemo(() => snippetsFor(parseSnippets(storedSnippets), snippetProject), [storedSnippets, snippetProject]);
  const rawToken = caret >= 0 && !suspended && focused ? suggestionToken(text, caret, snippets) : null;
  // Ayuda (`/help`): el menú lista todos los comandos, también los no disponibles con su motivo.
  const token = rawToken ?? (slash.help && focused && !suspended ? { mode: 'command' as const, start: 0, end: 0, query: '' } : null);
  const mode = token && dismissed !== text ? token.mode : null;
  const popupRef = useRef<HTMLDivElement>(null);
  const open = !!mode;
  const lastMode = useRef(mode);
  const [position, setPosition] = useState<{ left: number; top: number; width: number } | null>(null);
  // Se porta igual que los selectores: la geometría saliente no depende de
  // cambios de altura del borrador, avisos o del resto del compositor.
  useLayoutEffect(() => {
    if (mode) lastMode.current = mode;
  }, [mode]);
  useLayoutEffect(() => {
    if (!open) return;
    const composer = field.current?.closest<HTMLElement>('.composer');
    const popup = popupRef.current;
    if (!composer || !popup) return;
    const compute = () => {
      if (!usableViewport()) return;
      const rect = composer.getBoundingClientRect();
      const next = { left: rect.left, top: rect.top - popup.offsetHeight - 7, width: Math.min(410, rect.width) };
      setPosition(old => old && old.left === next.left && old.top === next.top && old.width === next.width ? old : next);
    };
    return observeComposerPosition(compute, [composer, popup, composer.parentElement, composer.closest('.chat-stage')]);
  }, [open, field]);
  useLayoutEffect(() => {
    if (open) document.dispatchEvent(new CustomEvent(COMPOSER_POPUP_OPEN, { detail: popupRef.current }));
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const onOtherPopup = (event: Event) => {
      if ((event as CustomEvent).detail === popupRef.current) return;
      setDismissed(text);
      if (slash.help) slash.setHelp(false);
    };
    document.addEventListener(COMPOSER_POPUP_OPEN, onOtherPopup);
    return () => document.removeEventListener(COMPOSER_POPUP_OPEN, onOtherPopup);
  }, [open, text, slash.help, slash.setHelp]);
  const query = useDeferredValue(token?.query.trim() ?? '');
  useEffect(() => {
    if (!mode) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (field.current?.contains(target) || document.getElementById(id)?.closest('.composer-suggestions')?.contains(target)) return;
      setDismissed(text);
      if (slash.help) slash.setHelp(false);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [mode, text, id, field, slash.help, slash.setHelp]);
  useEffect(() => {
    if (slash.help && (!focused || (!rawToken && text.trim()))) slash.setHelp(false);
  }, [slash.help, focused, !!rawToken, text]);

  useEffect(() => {
    if (mode !== 'file' || cache && Date.now() - cache.at < 30_000) return;
    let alive = true;
    void api.workspaceCatalog(projectId).then(
      (listing) => { if (alive) setCache({ listing, at: Date.now() }); },
      (error) => { if (alive) setCache({ error: errorText(error), at: Date.now() }); },
    );
    return () => { alive = false; };
  }, [mode, projectId, cache]);

  // El menú «/» usa la consulta inmediata (lista pequeña): Enter nunca llega antes que el filtro.
  const commandQuery = mode === 'command' ? token?.query.trim() ?? '' : '';
  const entries: SlashEntry[] = useMemo(
    () => (mode === 'command' ? slashEntries(slash.registry, commandQuery, slash.ctx, slash.help) : []),
    [mode, commandQuery, slash.registry, slash.ctx, slash.help],
  );
  const providerCount = useMemo(
    () => (mode === 'command' && !commandQuery && !slash.help ? slashEntries(slash.registry, '', slash.ctx, true)
      .filter((e) => e.group === 'provider' && e.available).length : 0),
    [mode, commandQuery, slash.registry, slash.ctx, slash.help],
  );
  const snippetQuery = mode === 'command' || mode === 'snippet' ? token?.query.trim() ?? '' : '';
  const snippetOptions = useMemo((): Option[] => (mode === 'command' || mode === 'snippet'
    ? matchSnippets(snippets, snippetQuery).map((s) => ({
      id: 'snippet:' + s.id, label: '/' + s.trigger, detail: s.description || snippetPreview(s.body), disabled: false, group: 'snippets', snippet: s,
    }))
    : []), [mode, snippets, snippetQuery]);
  const options = useMemo((): Option[] => {
    if (mode === 'snippet') return snippetOptions;
    if (mode === 'command') {
      const rows: Option[] = entries.map((e) => ({ id: e.cmd.id, label: e.cmd.name, detail: e.available ? e.cmd.description ?? '' : REASON[e.reason ?? 'notIntegrated'](), disabled: !e.available, group: e.group, entry: e }));
      // Grupos: Duovra, snippets propios y, al final, los comandos del proveedor.
      const split = rows.findIndex((row) => row.group === 'provider');
      const at = split < 0 ? rows.length : split;
      return [...rows.slice(0, at), ...(slash.help ? [] : snippetOptions), ...rows.slice(at)];
    }
    if (mode !== 'file') return [];
    const files = cache?.listing?.entries ?? [];
    return (query ? files.flatMap((file) => {
      const name = fuzzy(query, file.name);
      const path = fuzzy(query, file.path);
      return name || path ? [{ file, score: Math.max((name?.score ?? -1) + (name ? 25 : 0), path?.score ?? -1) }] : [];
    }).sort((a, b) => b.score - a.score).slice(0, 24).map(({ file }) => file) : files.slice(0, 24)).map((file) => ({
      id: file.path, label: file.name, detail: file.path, disabled: false,
    }));
  }, [mode, query, cache, panelOpen, entries, snippetOptions, slash.help]);
  const enabled = options.filter((option) => !option.disabled);
  const option = enabled[chosen % Math.max(1, enabled.length)];
  const optionIndex = option ? options.indexOf(option) : -1;

  useEffect(() => {
    if (optionIndex >= 0) document.getElementById(id + '-' + optionIndex)?.scrollIntoView({ block: 'nearest' });
  }, [id, optionIndex, option?.id]);

  const pick = (item: typeof option) => {
    if (!item || item.disabled || !token || !mode || (mode === 'file' && query !== token.query.trim())) return;
    if (item.snippet) {
      // Solo inserta texto (sin enviar): sustituye «/disparador» y deja el cursor en `$CURSOR` o al final.
      const { body } = item.snippet;
      const { start, end } = token;
      const insert = (vars: SnippetVars) => {
        // Si el borrador cambió mientras se leían las variables (rama, portapapeles), no se toca.
        if (field.current && field.current.value !== text) return;
        const next = applySnippet(text, start, end, body, vars);
        setDismissed(next.text);
        setCaret(-1);
        update(next.text);
        requestAnimationFrame(() => {
          const element = field.current;
          if (!element) return;
          element.focus({ preventScroll: true });
          element.setSelectionRange(next.caret, next.caret);
        });
      };
      if (snippetVars && snippetVariables(body).length) void snippetVars(body).then(insert, () => insert({}));
      else insert({});
      return;
    }
    if (mode === 'command') {
      const entry = entries.find((e) => e.cmd.id === item.id);
      if (!entry) return;
      // Elegir solo selecciona: el compositor decide si abre una interfaz o prepara el comando para enviarlo.
      const rest = text.slice(token.end).replace(/^ /, '');
      setDismissed(undefined);
      setCaret(-1);
      slash.onPick(entry.cmd, rest);
      return;
    }
    const insertion = '@' + JSON.stringify(item.id) + ' ';
    update(text.slice(0, token.start) + insertion + text.slice(token.end).replace(/^ /, ''));
    setCaret(-1);
    requestAnimationFrame(() => {
      const element = field.current;
      if (!element) return;
      element.focus({ preventScroll: true });
      element.setSelectionRange(token.start + insertion.length, token.start + insertion.length);
    });
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!mode || event.nativeEvent.isComposing) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(text);
      return true;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (enabled.length) setChosen((index) => (index + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length);
      return true;
    }
    const pendingFile = mode === 'file' && (!cache || query !== token?.query.trim());
    // Sin coincidencias, Enter envía el texto tal cual (un mensaje puede empezar por «/»), salvo mientras se
    // comprueban los comandos o si el texto nombra un comando que ahora no está disponible.
    const blockedCommand = mode === 'command' && !option && (slash.loading || entries.some((e) => !e.available));
    if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && (option || pendingFile || blockedCommand)) {
      event.preventDefault();
      if (!pendingFile && !blockedCommand) pick(option);
      return true;
    }
    if (event.key === 'Tab' && !event.shiftKey && option) {
      event.preventDefault();
      pick(option);
      return true;
    }
    return false;
  };

  const selectCaret = (element: HTMLTextAreaElement) => {
    setCaret(element.selectionStart === element.selectionEnd ? element.selectionStart : -1);
  };
  const onTextChange = (element: HTMLTextAreaElement) => {
    setChosen(0);
    setDismissed(undefined);
    selectCaret(element);
  };
  const groupLabel = (g: Option['group']) => (g === 'duovra' ? 'Duovra' : g === 'snippets' ? tr('Snippets') : AGENT_NAME[slash.ctx.agent]);
  const badge = (e: SlashEntry) => {
    if (!e.available) return null;
    if (e.cmd.support === 'custom') return tr('Personalizado');
    if (e.cmd.support === 'unknown') return tr('Sin verificar');
    return e.cmd.consumesCredits ? tr('Usa cuota') : null;
  };
  const contents = mode && <>
    <header>{mode === 'file' ? tr('Archivos del proyecto') : mode === 'snippet' ? tr('Snippets') : slash.help ? tr('Comandos · ayuda') : tr('Comandos')}</header>
    <div id={id} role="listbox" aria-label={mode === 'file' ? tr('Sugerencias de archivos') : mode === 'snippet' ? tr('Snippets') : tr('Comandos')} className="suggestion-list">
      {options.map((item, index) => {
        const first = mode === 'command' && item.group && (index === 0 || options[index - 1].group !== item.group);
        const tag = item.entry && badge(item.entry);
        return <div key={item.id} role="presentation">
          {first && <div className="suggestion-group" role="presentation">{groupLabel(item.group)}</div>}
          <div id={id + '-' + index} role="option" aria-selected={index === optionIndex}
            aria-disabled={item.disabled || undefined} className="productivity-option" title={item.detail}
            onMouseDown={(event) => event.preventDefault()} onClick={() => pick(item)}>
            {mode === 'file' ? <FileCode2 size={14} aria-hidden /> : item.snippet ? <ScrollText size={14} aria-hidden /> : <Terminal size={14} aria-hidden />}
            <div className="productivity-option-text"><strong>{item.label}</strong><small>{item.detail}</small></div>
            {tag && <span className="suggestion-tag">{tag}</span>}
          </div>
        </div>;
      })}
    </div>
    {!options.length && <p className="productivity-note" role="status">
      {mode === 'command' ? slash.loading ? tr('Comprobando los comandos disponibles…') : tr('Sin comandos coincidentes. Enter envía el texto tal cual.') : cache?.error ?? (cache?.listing ? tr('Sin archivos coincidentes') : tr('Buscando archivos…'))}
    </p>}
    {mode === 'command' && providerCount > 0 && <footer>{tr('Escribe para buscar entre {n} comandos de {agent}.', { n: providerCount, agent: AGENT_NAME[slash.ctx.agent] })}</footer>}
    {mode === 'snippet' && <footer>{tr('Inserta el texto del snippet; no se envía nada.')}</footer>}
    {mode === 'file' && options.length > 0 && <footer>{tr('Se envía la ruta relativa. El agente lee el archivo si lo necesita.')}
      {cache?.listing?.limited && ' ' + tr('La lista del proyecto está limitada.')}
    </footer>}
  </>;
  const motion = usePopupMotion(open);
  const popup = motion.present && createPortal(<PopupSurface elementRef={popupRef} open={open} className="composer-suggestions surface-popup"
    data-mode={mode ?? lastMode.current ?? undefined} data-popup-motion data-side="top" data-state={mode ? 'open' : 'closed'}
    style={{ left: position?.left ?? 0, top: position?.top ?? 0, width: position?.width, visibility: position ? undefined : 'hidden' }}
    onTransitionEnd={motion.onTransitionEnd}
    inert={!mode} aria-hidden={!mode || undefined}>
    {contents}
  </PopupSurface>, document.body);

  return {
    popup, onKey, onTextChange, selectCaret,
    onFocus: () => setFocused(true), onBlur: () => setFocused(false),
    controls: mode ? id : undefined,
    activeDescendant: mode && optionIndex >= 0 ? id + '-' + optionIndex : undefined,
  };
}
