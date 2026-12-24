import { createContext, lazy, memo, Suspense, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { AppWindow, Check, CodeXml, Copy, Eye, Maximize, Maximize2, Network, PanelRightOpen } from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useReducedMotionConfig } from 'motion/react';
import { nextLength, safeCut } from '../../lib/smoothText';
import { highlight } from '../../lib/highlight';
import { activeRoot, activeSpace, useStore } from '../../state/store';
import { basename } from '../../lib/format';

import { fenceComplete, visualFile, visualLanguage } from '../../lib/visual/types';
import { useVisual } from '../visual/useVisual';
import { openVisualTab } from '../../lib/visual/tabs';
import { WIDGET_LANGUAGE } from '../../lib/widgets/view';
import { tr, useTr } from '../../i18n';
import { useBots } from '../../state/bots';
import { botsApi } from '../../lib/bots/api';
import { isLocalUrl } from '../../lib/livePreview';
import { useLivePreview } from '../../state/livePreview';
import { fileTabPath, localLink } from '../../lib/localLinks';
import { markdownBlocks, stabilizeStreamingMarkdown } from '../../lib/markdownBlocks';

const InteractiveFence = lazy(() => import('../widgets/InteractiveFence'));

const PATH_RE = /^(?:[A-Za-z]:[\\/]|\.{0,2}[\\/])?(?:[\w.%@-]+[\\/])*[\w.%@-]+\.[A-Za-z0-9]{1,8}(?::\d+(?::\d+)?|#L?\d+(?:-L?\d+)?)?$/;

/** Abre un archivo citado en la respuesta en el panel de consulta. */
export function openFileTab(path: string, line?: number, preview = false) {
  const s = useStore.getState();
  // Los bots no tienen Workbench: se muestra el archivo en su carpeta, sin tocar el espacio del Chat.
  if (s.view === 'bots') {
    const { selected, act } = useBots.getState();
    if (selected) void act(() => botsApi.reveal(selected, path));
    return;
  }
  const root = activeRoot(s);
  const space = activeSpace(s);
  if (!root || !space) return;
  const file = fileTabPath(path, root);
  const identity = /^[a-z]:[\\/]/i.test(root) ? file.toLowerCase() : file;
  s.openTab({ id: `file:${space}:${identity}`, kind: 'file', title: basename(file), payload: { path: file, projectId: space, line, preview } });
}

export function CopyButton({ text, label = tr('Copiar'), announcement, icon }: { text: string; label?: string; announcement?: string; icon?: ReactNode }) {
  const [done, setDone] = useState(false);
  return <>
    <button
      className="btn-icon"
      type="button"
      style={{ width: 26, height: 26 }}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        }, () => useStore.getState().toast(tr('No se pudo copiar al portapapeles'), 'error'));
      }}
    >
      {done ? <Check size={13} style={{ color: 'var(--success)' }} aria-hidden /> : icon ?? <Copy size={13} aria-hidden />}
    </button>
    {announcement && <span className="sr-only" role="status">{done ? announcement : ''}</span>}
  </>;
}

const LANG_NAME: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TSX', typescript: 'TypeScript', js: 'JavaScript', jsx: 'JSX', javascript: 'JavaScript',
  py: 'Python', python: 'Python', rs: 'Rust', rust: 'Rust', sh: 'Shell', bash: 'Bash', shell: 'Shell', ps1: 'PowerShell',
  powershell: 'PowerShell', json: 'JSON', css: 'CSS', html: 'HTML', md: 'Markdown', sql: 'SQL', yaml: 'YAML', yml: 'YAML',
  mermaid: 'Mermaid', svg: 'SVG', go: 'Go', java: 'Java', cs: 'C#', csharp: 'C#', cpp: 'C++', c: 'C', diff: 'Diff', toml: 'TOML',
};

function CopyText({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="code-copy"
      aria-label={tr('Copiar código')}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        });
      }}
    >
      {done ? <Check size={12} style={{ color: 'var(--success)' }} /> : <Copy size={12} />}
      {done ? tr('Copiado') : tr('Copiar')}
    </button>
  );
}

export const CodeBlock = memo(function CodeBlock({ code, lang, actions, body, pending = false }: { code: string; lang?: string; actions?: ReactNode; body?: ReactNode; pending?: boolean }) {
  useTr();
  const safeCode = typeof code === 'string' ? code : '';
  const html = useMemo(() => body || pending ? null : highlight(safeCode, lang), [body, safeCode, lang, pending]);
  const lines = useMemo(() => safeCode.split('\n').length, [safeCode]);
  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{lang ? (LANG_NAME[lang.toLowerCase()] ?? lang) : 'Texto'}</span>
        {lines > 1 && <span className="code-lines">{tr('{n} líneas', { n: lines })}</span>}
        {actions}
        <CopyText text={safeCode} />
      </div>
      {body ?? <pre className="selectable">
        {html ? <code dangerouslySetInnerHTML={{ __html: html }} /> : <code>{safeCode}</code>}
      </pre>}
    </div>
  );
});

function useNearFence(complete: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const anchor = ref.current;
    if (!anchor || !complete || near) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setNear(true);
    }, { rootMargin: '120px' });
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [complete, near]);
  return { ref, near };
}

function MermaidFence({ code, complete }: { code: string; complete: boolean }) {
  const { ref, near } = useNearFence(complete);
  const [source, setSource] = useState(false);
  const [fit, setFit] = useState(true);
  const result = useVisual('mermaid', code, near && complete);
  const image = complete && result?.content?.type === 'image' ? result.content : undefined;
  const showing = !!image && !source;
  const error = complete ? result?.error : undefined;
  const actions = image && <>
    <button className="code-copy" type="button" aria-pressed={source} onClick={() => setSource((value) => !value)}>
      {source ? <Network size={13} aria-hidden /> : <CodeXml size={13} aria-hidden />}
      {source ? tr('Diagrama') : tr('Código')}
    </button>
    {showing && <button className="code-copy" type="button" aria-label={tr('Ajustar diagrama')} aria-pressed={fit} onClick={() => setFit((value) => !value)}>
      <Maximize size={13} aria-hidden />
    </button>}
    <button className="code-copy" type="button" data-workbench aria-label={tr('Ampliar diagrama en Workbench')}
      onClick={() => openVisualTab({ kind: 'mermaid', text: code }, 'Diagrama Mermaid')}>
      <Maximize2 size={13} aria-hidden />
    </button>
  </>;
  return <div ref={ref} data-visual-kind="mermaid" data-stream-pending={!complete || undefined}>
    {error && <p role="status" className="visual-note selectable">{tr('No se pudo dibujar el diagrama.')} {error}</p>}
    <CodeBlock code={code} lang="mermaid" actions={actions} body={showing && image ? (
      <div className="visual-inline" data-fit={fit} tabIndex={0} aria-label={tr('Área del diagrama')}>
        <img src={image.src} width={image.width ?? undefined} height={image.height ?? undefined}
          alt={tr('Diagrama Mermaid. El código está disponible en este bloque.')} draggable={false} />
      </div>
    ) : undefined} />
  </div>;
}

const widgetLoading = () => <p className="visual-note" role="status">{tr('Preparando vista interactiva…')}</p>;

function WidgetMount({ source, complete, streaming }: { source: string; complete: boolean; streaming: boolean }) {
  const { ref, near } = useNearFence(complete);
  return <div ref={ref} className="widget-mount" data-visual-kind="widget" data-stream-pending={!complete && streaming || undefined}>
    {complete ? near ? <Suspense fallback={widgetLoading()}><InteractiveFence source={source} /></Suspense> : widgetLoading()
      : streaming ? <p className="visual-note">{tr('Esperando el cierre de la vista interactiva…')}</p>
      : <CodeBlock code={source} lang={WIDGET_LANGUAGE} body={<>
          <p className="visual-note" role="status">{tr('La vista interactiva necesita una cerca de cierre.')}</p>
          <pre className="selectable"><code>{source}</code></pre>
        </>} />}
  </div>;
}

const MarkdownSource = createContext({ text: '', streaming: false, basePath: '' });
const InsideLink = createContext(false);
const InsidePre = createContext(false);
const MarkdownCode: NonNullable<Components['code']> = ({ className, children, node }) => {
  const source = useContext(MarkdownSource);
  const insideLink = useContext(InsideLink);
  const insidePre = useContext(InsidePre);
  const text = String(children ?? '');
  const lang = /language-([\w+-]+)/.exec(className ?? '')?.[1];
  if (insidePre || lang || text.includes('\n')) {
    const code = text.replace(/\n$/, '');
    const kind = visualLanguage(lang);
    const start = node?.position?.start.offset;
    const end = node?.position?.end.offset;
    const confirmed = start != null && end != null && fenceComplete(source.text, start, end, source.streaming);
    if (className?.split(/\s/, 1)[0] === 'language-' + WIDGET_LANGUAGE) {
      return <WidgetMount source={code} complete={confirmed} streaming={source.streaming} />;
    }
    const complete = !source.streaming || confirmed;
    if (kind === 'mermaid') return <MermaidFence code={code} complete={complete} />;
    return <CodeBlock code={code} lang={lang} pending={!complete} actions={kind && complete && (
      <button className="code-copy" type="button" data-workbench onClick={() => openVisualTab({ kind, text: code })}>
        <Eye size={13} aria-hidden /> Vista previa
      </button>
    )} />;
  }
  const m = PATH_RE.exec(text.trim());
  const resolved = !insideLink && m && /[\\/.]/.test(text) ? localLink(text.trim(), source.basePath) : undefined;
  if (resolved) {
    return (
      <button type="button" className="file-ref" onClick={() => openFileTab(resolved.path, resolved.line, !resolved.line && !!visualFile(resolved.path))}>
        <code>{text}<PanelRightOpen size={11} className="ml-1 inline align-[-1px] opacity-70" aria-hidden /></code>
      </button>
    );
  }
  return <code>{children}</code>;
};

/** Acción discreta junto a un servidor local mencionado por el agente. Nunca abre nada por sí sola. */
function PreviewLinkAction({ url }: { url: string }) {
  const space = useStore((s) => (s.view === 'bots' ? null : activeSpace(s)));
  if (!space) return null;
  const label = tr('Abrir en Live Preview');
  return <button type="button" className="lp-link-action" aria-label={`${label}: ${url}`}
    onClick={() => {
      useLivePreview.getState().requestOpen(space, url);
      useStore.getState().openPanel('preview');
    }}><AppWindow size={11} aria-hidden /></button>;
}

export function openMarkdownExternalLink(
  href: string,
  opts?: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean; button?: number },
): 'preview' | 'external' | null {
  if (!/^https?:/i.test(href)) return null;
  const unmodifiedLeft =
    !opts?.ctrlKey && !opts?.metaKey && !opts?.shiftKey && !opts?.altKey && (opts?.button === undefined || opts.button === 0);
  if (unmodifiedLeft) {
    const state = useStore.getState();
    const space = state.view === 'bots' ? null : activeSpace(state);
    if (space) {
      useLivePreview.getState().requestOpen(space, href);
      state.openPanel('preview');
      return 'preview';
    }
  }
  void openUrl(href);
  return 'external';
}

const components: Components = {
  pre: ({ children }) => <InsidePre.Provider value={true}>{children}</InsidePre.Provider>,
  code: MarkdownCode,
  a: MarkdownLink,
  img: MarkdownImage,
  table: ({ children }) => (
    <div className="md-table-wrap">
      <table>{children}</table>
    </div>
  ),
};

function MarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const { basePath } = useContext(MarkdownSource);
  const insideLink = useContext(InsideLink);
  if (!basePath) return <img src={src} alt={alt ?? ''} />;
  const local = src ? localLink(src, basePath) : undefined;
  if (insideLink) return <span>{alt || (local && basename(local.path))}</span>;
  return local ? <button type="button" className="file-ref" onClick={() => openFileTab(local.path, undefined, true)}>{alt || basename(local.path)}</button> : <span>{alt}</span>;
}

function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const { basePath } = useContext(MarkdownSource);
  children = <InsideLink.Provider value={true}>{children}</InsideLink.Provider>;
  const local = href ? localLink(href, basePath) : undefined;
  if (local) return <button type="button" className="file-ref"
    onClick={() => openFileTab(local.path, local.line, !local.line)}>{children}</button>;
  return <><a href={href} onClick={(event) => {
    event.preventDefault();
    if (href) openMarkdownExternalLink(href, event);
  }}>{children}</a>{href && isLocalUrl(href) && <PreviewLinkAction url={href} />}</>;
}

export const Markdown = memo(function Markdown({ text, streaming = false, basePath = '' }: { text: string; streaming?: boolean; basePath?: string }) {
  const safeText = typeof text === 'string' ? text : '';
  const safeBase = typeof basePath === 'string' ? basePath : '';
  const shown = useSmoothText(safeText, streaming);
  return <MarkdownBody text={shown} streaming={streaming || shown.length < safeText.length} basePath={safeBase} />;
});

/**
 * Revelado progresivo (1.0.14, ver `lib/smoothText`). Solo anima el texto que llega después de montar:
 * al abrir una conversación con una respuesta en curso se muestra lo recibido sin repetirlo. Publica como
 * mucho cada 33 ms (48 ms en textos largos, que se vuelven a analizar enteros) y respeta el movimiento
 * reducido mostrando cada ráfaga tal cual.
 */
function useSmoothText(text: string, streaming: boolean): string {
  const safe = typeof text === 'string' ? text : '';
  const reduce = !!useReducedMotionConfig();
  const [length, setLength] = useState(safe.length);
  const target = useRef({ text: safe, streaming });
  target.current = { text: safe, streaming };
  // Al cerrar el turno (`streaming === false`), vaciar inmediatamente al texto completo para evitar
  // re-renders tardíos mientras se monta el pie del mensaje o el resumen de cambios.
  const active = !reduce && streaming;
  useEffect(() => {
    if (!streaming) {
      setLength(safe.length);
      return;
    }
  }, [streaming, safe.length]);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    let last = performance.now();
    let published = last;
    let current = Math.min(length, target.current.text.length);
    const tick = (now: number) => {
      const { text: full, streaming: live } = target.current;
      if (current > full.length) current = full.length;
      current = nextLength(current, full.length, now - last, live);
      last = now;
      const interval = full.length >= 4096 ? 32 : 16;
      if (now - published >= interval || current >= full.length) {
        published = now;
        setLength(current);
      }
      if (current < full.length || live) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // `length` solo fija el punto de partida al (re)activarse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  if (!active) return safe;
  return safe.slice(0, safeCut(safe, length));
}

const markdownPlugins = [remarkGfm];
const urlTransform: NonNullable<Parameters<typeof ReactMarkdown>[0]['urlTransform']> = (url, key, node) =>
  key === 'href' && node.tagName === 'a' && localLink(url) ? url : defaultUrlTransform(url);

/**
 * 1.0.30: el texto se pinta por bloques estables (`lib/markdownBlocks`). Los bloques cerrados no se
 * vuelven a analizar mientras llega la respuesta; solo el último. El HTML es el mismo que con un único
 * análisis, también al terminar, así que nada se vuelve a montar (diagramas, widgets) al cerrar el turno.
 */
const MarkdownBody = memo(function MarkdownBody({ text, streaming, basePath }: { text: string; streaming: boolean; basePath: string }) {
  const blocks = useMemo(() => markdownBlocks(text), [text]);
  return (
    <div className="md">
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} text={block} streaming={streaming && index === blocks.length - 1} basePath={basePath} />
      ))}
    </div>
  );
});

const MarkdownBlock = memo(function MarkdownBlock({ text, streaming, basePath }: { text: string; streaming: boolean; basePath: string }) {
  // Cada bloque memorizado se suscribe al idioma: sus etiquetas se traducen sin volver a analizar el resto.
  useTr();
  const source = useMemo(() => ({ text, streaming, basePath }), [text, streaming, basePath]);
  const display = useMemo(() => stabilizeStreamingMarkdown(text, streaming), [text, streaming]);
  return (
    <MarkdownSource.Provider value={source}>
      <ReactMarkdown remarkPlugins={markdownPlugins} components={components} urlTransform={urlTransform}>
        {display}
      </ReactMarkdown>
    </MarkdownSource.Provider>
  );
});
