import { rememberedEffort } from '../../lib/habitualPreferences';
import { Check, ChevronLeft, ChevronRight, RefreshCw, Search, TriangleAlert } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { catalogModels, useStore } from '../../state/store';
import type { Conversation, ModelInfo } from '../../lib/types';
import { AGENT_NAME, effortLabel, fmtRelative } from '../../lib/format';
import { groupModels, searchModels } from '../../lib/modelGroups';
import { tr } from '../../i18n';

/** A partir de este tamaño de catálogo aparece la búsqueda. */
const SEARCH_FROM = 8;

/** Niveles compatibles en una línea corta: «Bajo – Máximo». */
function effortSummary(m: ModelInfo): string | null {
  if (!m.efforts.length) return null;
  if (m.efforts.length === 1) return effortLabel(m.efforts[0]);
  return tr('{from} – {to}', { from: effortLabel(m.efforts[0]), to: effortLabel(m.efforts.at(-1)) });
}

const NAV = '.mp-model, .mp-more, .mp-back';

/**
 * Flechas, Inicio y Fin recorren las opciones del selector; desde la búsqueda, ↓ entra en la lista y
 * Enter elige el primer resultado. Enter y Espacio activan la opción enfocada (son botones) y Escape
 * lo atiende el Popover, que devuelve el foco al disparador.
 */
export function modelPickerKey(event: KeyboardEvent<HTMLElement>) {
  const root = event.currentTarget;
  const options = [...root.querySelectorAll<HTMLElement>(NAV)];
  if (!options.length) return;
  const active = document.activeElement as HTMLElement | null;
  const inSearch = active?.tagName === 'INPUT';
  if (inSearch && event.key === 'Enter') {
    const first = root.querySelector<HTMLElement>('.mp-model');
    if (first) { event.preventDefault(); first.click(); }
    return;
  }
  const current = active ? options.indexOf(active) : -1;
  let next = -1;
  if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % options.length;
  else if (event.key === 'ArrowUp') {
    if (current <= 0 && root.querySelector('input')) { event.preventDefault(); root.querySelector<HTMLElement>('input')!.focus(); return; }
    next = current < 0 ? options.length - 1 : (current - 1 + options.length) % options.length;
  } else if (!inSearch && event.key === 'Home') next = 0;
  else if (!inSearch && event.key === 'End') next = options.length - 1;
  if (next < 0) return;
  event.preventDefault();
  options[next].focus();
  options[next].scrollIntoView?.({ block: 'nearest' });
}

/** Una entrada por familia, búsqueda en catálogos grandes y acceso al resto del catálogo. */
export function ModelPicker({ conv, onDone }: { conv: Conversation; onDone: () => void }) {
  const prefs = useStore((s) => s.prefs[conv.id]);
  const catalog = useStore((s) => (prefs ? s.catalogs[prefs.agent] : undefined));
  const setPrefs = useStore((s) => s.setPrefs);
  const refresh = useStore((s) => s.refreshCatalog);
  const models = catalogModels(catalog);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState('');
  const groups = useMemo(() => groupModels(models, prefs?.model), [models, prefs?.model]);
  const found = useMemo(() => (query.trim() ? searchModels(models, query) : null), [models, query]);
  const primary = useMemo(() => groups.primary.filter((m) => m.group !== 'orchestrator'), [groups]);
  const orchestrators = useMemo(() => groups.primary.filter((m) => m.group === 'orchestrator'), [groups]);
  const showMoreModels = more && groups.more.length > 0 && !found;
  const focusNext = useRef(false);
  const inner = useRef<HTMLDivElement>(null);
  const loaded = !!prefs && !!catalog && catalog !== 'loading' && !('error' in catalog);

  useLayoutEffect(() => {
    const picker = inner.current;
    if (!picker) return;
    const popup = picker.closest('.popover');
    if (focusNext.current || document.activeElement === popup) {
      picker.querySelector<HTMLElement>('[data-popover-focus]')?.focus();
      focusNext.current = false;
    }
  }, [showMoreModels, loaded]);

  if (!prefs) return null;
  if (catalog === 'loading' || !catalog) return <div key="loading" className="p-3 text-[13px] muted" role="status" tabIndex={-1} data-popover-focus>{tr('Consultando modelos…')}</div>;
  if ('error' in catalog)
    return (
      <div key="error" className="p-3 text-[13px]">
        <div role="status">
          <div className="muted">{tr('No se pudieron obtener los modelos de {agent}.', { agent: AGENT_NAME[prefs.agent] })}</div>
          <div className="selectable mt-1 text-[12px] faint">{catalog.error}</div>
        </div>
        <button className="btn mt-3" data-popover-focus onClick={() => void refresh(prefs.agent, true)}>
          <RefreshCw size={13} aria-hidden /> {tr('Reintentar')}
        </button>
      </div>
    );

  const showMore = (value: boolean) => {
    focusNext.current = true;
    setMore(value);
  };
  const pick = (m: ModelInfo) => {
    const settings = useStore.getState().settings;
    const saved = rememberedEffort(settings, prefs.agent, m);
    const fallback = settings[`defaults.effort.${prefs.agent}`] as string | undefined;
    const effort = m.id === prefs.model ? prefs.effort : saved !== undefined ? saved : fallback && m.efforts.includes(fallback) ? fallback : m.defaultEffort ?? null;
    setPrefs(conv.id, { model: m.id, effort }, prefs);
    onDone();
  };
  // Una elección guardada que el proveedor ya no comunica: se muestra, nunca se sustituye sola.
  const retired = prefs.model && !models.some((m) => m.id === prefs.model) ? prefs.model : null;
  const searchable = models.length >= SEARCH_FROM;

  const row = (m: ModelInfo, legacy = false, focus = false) => {
    const efforts = effortSummary(m);
    return (
      <button
        key={m.id}
        aria-current={m.id === prefs.model || undefined}
        data-popover-focus={focus || undefined}
        className="mp-model"
        data-selected={m.id === prefs.model || undefined}
        onClick={() => pick(m)}
      >
        <span className="mp-check" aria-hidden>{m.id === prefs.model && <Check size={14} />}</span>
        <span className="mp-model-text">
          <span className="mp-model-name">
            {m.label}
            {legacy && <span className="mp-legacy">{tr('Versión anterior')}</span>}
          </span>
          {m.description && <span className="mp-model-desc">{m.description}</span>}
          {m.traits?.orchestrator && (
            <span className="mp-model-meta mp-orchestrator">
              <span>{tr('Planificador: {planner}', { planner: m.traits.orchestrator.planner ?? m.label })}</span>
              {m.traits.orchestrator.executor && <span>{tr('Ejecutor: {executor}', { executor: m.traits.orchestrator.executor })}</span>}
            </span>
          )}
          {(efforts || m.fast || m.alias) && (
            <span className="mp-model-meta">
              {efforts && <span>{efforts}</span>}
              {m.alias && m.exact && <span className="mp-tag">{tr('Alias')}</span>}
              {m.fast && <span className="mp-tag">{tr('Rápido')}</span>}
            </span>
          )}
        </span>
      </button>
    );
  };

  const firstFocus = !searchable && !retired;
  return (
    <div key="models" className="mp" ref={inner} onKeyDown={modelPickerKey}>
        {!showMoreModels && (
          <>
            <div className="mp-head">{tr('Modelos de {agent}', { agent: AGENT_NAME[prefs.agent] })}</div>
            {searchable && (
              <label className="mp-search">
                <Search size={13} aria-hidden />
                <input
                  data-popover-focus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tr('Buscar modelo o identificador')}
                  aria-label={tr('Buscar modelo o identificador')}
                  spellCheck={false}
                />
              </label>
            )}
            {retired && !found && (
              <div className="mp-retired" role="status" tabIndex={searchable ? undefined : -1} data-popover-focus={searchable ? undefined : true}>
                <TriangleAlert size={13} aria-hidden />
                <span>{tr('«{model}» ya no aparece en el catálogo. Elige otro modelo.', { model: retired })}</span>
              </div>
            )}
            {models.length === 0 && <div className="px-2.5 pb-2 text-[12.5px] muted" role="status" tabIndex={-1} data-popover-focus>{tr('El agente no informa modelos para esta cuenta.')}</div>}
            {found ? (
              <div className="mp-list mp-scroll" aria-live="polite">
                {found.length ? found.map((m) => row(m)) : <div className="px-2.5 py-2 text-[12.5px] muted">{tr('Ningún modelo coincide.')}</div>}
              </div>
            ) : (
              <div className="mp-list mp-scroll">
                {primary.map((m, i) => row(m, m.id === groups.legacy, firstFocus && (primary.some((entry) => entry.id === prefs.model) ? m.id === prefs.model : i === 0)))}
                {/* Orchestrator de Google: un grupo propio del selector (planificador + ejecutor). */}
                {orchestrators.length > 0 && (
                  <div className="mp-group" role="group" aria-label={tr('Orchestrator · planificador + ejecutor')}>
                    <div className="mp-subhead">{tr('Orchestrator · planificador + ejecutor')}</div>
                    {orchestrators.map((m) => row(m))}
                  </div>
                )}
              </div>
            )}
            {groups.more.length > 0 && !found && (
              <button className="mp-more" onClick={() => showMore(true)}>
                <span>{tr('Más modelos')}</span>
                <span className="mp-count">{groups.more.length}</span>
                <ChevronRight size={14} aria-hidden />
              </button>
            )}
            <div className="mp-source" data-stale={catalog.stale || undefined}>
              {tr('Fuente: {source}', { source: catalog.source })}
              {catalog.stale
                ? ' · ' + tr('datos desactualizados')
                : catalog.checkedAt ? ' · ' + fmtRelative(catalog.checkedAt) : ''}
            </div>
          </>
        )}
        {showMoreModels && (
          <>
            <button className="mp-back" data-popover-focus onClick={() => showMore(false)}>
              <ChevronLeft size={14} aria-hidden /> {tr('Modelos')}
            </button>
            <div className="mp-head">{tr('Más modelos')}</div>
            <div className="mp-list mp-scroll">{groups.more.map((m) => row(m))}</div>
          </>
        )}
    </div>
  );
}
