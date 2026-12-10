import { FileCode2, Globe, History, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { resolveAddress, shortUrl, type AddressIntent } from '../../lib/livePreview';
import { useLivePreviewHistory, useConversationNav } from '../../state/livePreviewHistory';
import { activeConversationIn } from '../../state/livePreview';
import { useStore } from '../../state/store';
import { tr } from '../../i18n';

type Option = { key: string; kind: 'intent' | 'history'; label: string; detail?: string; value: string; intent?: AddressIntent };

/**
 * Barra de direcciones de Live Preview (1.0.22): interpreta lo escrito (`resolveAddress`) y muestra
 * debajo la acción que hará Intro y el historial filtrado, con «Limpiar historial». El menú usa la
 * clase `popover` para que la WebView nativa se oculte mientras lo cubre.
 */
export function Omnibox({ space, value, setValue, current, local, busy, submit, inputId }: {
  space: string; value: string; setValue: (v: string) => void; current: string; local: boolean; busy: boolean;
  submit: (raw: string) => Promise<boolean>; inputId: string;
}) {
  // 1.0.24: el autocompletado es de la conversación activa; nunca muestra lo visitado desde otro chat.
  const conversationId = useStore((s) => activeConversationIn(space, s));
  const recent = useConversationNav(conversationId).recent;
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const typed = value.trim() !== current.trim();
  const options = useMemo<Option[]>(() => {
    const out: Option[] = [];
    const intent = typed ? resolveAddress(value) : null;
    if (intent) {
      out.push({
        key: 'intent', kind: 'intent', intent, value,
        label: intent.kind === 'url' ? intent.url : intent.kind === 'file' ? intent.path : intent.query,
        detail: intent.kind === 'url' ? (intent.local ? tr('Abrir servidor local') : tr('Abrir sitio externo')) : intent.kind === 'file' ? tr('Abrir archivo del proyecto') : tr('Buscar en la web'),
      });
    }
    const q = typed ? value.trim().toLowerCase() : '';
    for (const url of recent) {
      if (q && !url.toLowerCase().includes(q)) continue;
      if (intent?.kind === 'url' && intent.url === url) continue;
      out.push({ key: 'h:' + url, kind: 'history', label: url, value: url });
      if (out.length >= 9) break;
    }
    return out;
  }, [typed, value, recent]);
  const active = Math.min(index, options.length - 1);
  const shown = open && (options.length > 0 || recent.length > 0);
  const choose = (option: Option) => {
    setOpen(false);
    setValue(option.value);
    void submit(option.value).then((ok) => { if (ok) input.current?.blur(); });
  };
  const clear = () => {
    if (conversationId) useLivePreviewHistory.getState().clearRecent(conversationId);
    setIndex(0);
    input.current?.focus();
  };
  return (
    <form className="lp-address" data-local={local || undefined} aria-busy={busy || undefined} onSubmit={(e) => {
      e.preventDefault();
      if (busy) return;
      setOpen(false);
      void submit(value).then((ok) => { if (ok) input.current?.blur(); });
    }}>
      <span className="lp-address-icon" data-tip={local ? tr('Servidor local') : tr('Sitio externo · aislado')}>
        {local ? <ShieldCheck size={12} aria-hidden /> : <Globe size={12} aria-hidden />}
      </span>
      <input id={inputId} ref={input} className="selectable" value={value} spellCheck={false} autoComplete="off"
        role="combobox" aria-expanded={shown} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={shown && options[active] ? `${listId}-${active}` : undefined}
        aria-label={tr('Dirección de la página')} placeholder={tr('Puerto, localhost:5173, dominio o archivo .html')}
        onFocus={(e) => { setOpen(true); setIndex(0); e.currentTarget.select(); }}
        onBlur={() => setOpen(false)}
        onChange={(e) => { setValue(e.target.value); setOpen(true); setIndex(0); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (shown) { e.preventDefault(); e.stopPropagation(); setOpen(false); return; }
            setValue(current);
            e.currentTarget.blur();
            return;
          }
          if (!shown || !options.length) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
            setIndex(next);
            if (options[next].kind === 'history') setValue(options[next].value);
          }
        }} />
      {shown && <div className="popover lp-omni" data-state="open" role="presentation" onPointerDown={(e) => e.preventDefault()}>
        <ul id={listId} role="listbox" aria-label={tr('Sugerencias de dirección')}>
          {options.map((option, i) => {
            const Icon = option.kind === 'history' ? History : option.intent?.kind === 'file' ? FileCode2 : option.intent?.kind === 'search' ? Search
              : option.intent?.kind === 'url' && option.intent.local ? ShieldCheck : Globe;
            return <li key={option.key} id={`${listId}-${i}`} role="option" aria-selected={i === active} className="lp-omni-item"
              onPointerEnter={() => setIndex(i)} onClick={() => choose(option)}>
              <Icon size={13} aria-hidden />
              <span className="lp-omni-label">{shortUrl(option.label, 80)}</span>
              {option.detail && <span className="lp-omni-detail">{option.detail}</span>}
            </li>;
          })}
          {!options.length && <li className="lp-omni-empty" role="presentation">{tr('Sin coincidencias en el historial.')}</li>}
        </ul>
        {recent.length > 0 && <div className="lp-omni-foot">
          <span>{tr('{n} direcciones recientes', { n: recent.length })}</span>
          <button type="button" className="lp-link" onClick={clear}><Trash2 size={11} aria-hidden />{tr('Limpiar historial')}</button>
        </div>}
      </div>}
    </form>
  );
}
