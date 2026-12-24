import { useRef, useState } from 'react';
import { ExpandedVisual } from './ExpandedVisual';
import { CodeXml, Eye, Minimize2, Moon, RotateCw, Sun, X, ZoomIn, ZoomOut } from 'lucide-react';
import { CopyButton } from '../chat/Markdown';
import { VISUAL_LABEL, type VisualSource } from '../../lib/visual/types';
import { VisualCanvas, type ImageBackdrop, type Viewport } from './VisualCanvas';
import { useVisual } from './useVisual';
import { MermaidCanvas, type DiagramPosition } from './MermaidCanvas';
import type { DiagramFit } from '../../lib/visual/diagramViewport';
import { tr } from '../../i18n';

export default function VisualViewer({ source, title, close }: { source: VisualSource; title: string; close: () => void }) {
  const [preview, setPreview] = useState(true);
  const [zoom, setZoom] = useState<number | null>(null);
  const [diagramMode, setDiagramMode] = useState<DiagramFit | number>('auto');
  const [diagramZoom, setDiagramZoom] = useState(1);
  const diagramPosition = useRef<DiagramPosition | null>(null);
  const [viewport, setViewport] = useState<Viewport>('fit');
  const [backdrop, setBackdrop] = useState<ImageBackdrop>('dark');
  const [revision, setRevision] = useState(0);
  const result = useVisual(source.kind, source.text, preview, revision);
  const content = result?.content;
  const image = content?.type === 'image' ? content : undefined;
  const diagram = source.kind === 'mermaid' ? image : undefined;
  const dimensions = source.kind === 'svg' && image?.width && image.height ? Math.round(image.width) + ' × ' + Math.round(image.height) : undefined;
  const changeZoom = (button: HTMLButtonElement, factor: number) => {
    if (diagram) {
      setDiagramMode(diagramZoom * factor);
      return;
    }
    const img = button.closest('.visual-viewer')?.querySelector('img');
    const scale = zoom ?? (img && image?.width ? img.clientWidth / image.width : 1);
    setZoom(Math.min(4, Math.max(0.05, scale * factor)));
  };

  return <ExpandedVisual title={title} close={close}><div className="visual-viewer" data-kind={source.kind}>
    <div className="visual-title">
      <div className="min-w-0">
        <h3 className="truncate">{title}</h3>
        <p className="truncate">{VISUAL_LABEL[source.kind]}{dimensions ? ' · ' + dimensions : ''}</p>
      </div>
      <div className="visual-title-actions">
        <CopyButton text={source.text} label={tr('Copiar {kind}', { kind: VISUAL_LABEL[source.kind] })} />
        {source.kind === 'html' && <button className="btn-icon" type="button" aria-label={tr('Recargar HTML')}
          onClick={() => setRevision((value) => value + 1)}><RotateCw size={14} aria-hidden /></button>}
        <button className="btn-icon" type="button" data-close-visual onClick={close} aria-label={tr('Cerrar vista ampliada')}><X size={15} aria-hidden /></button>
      </div>
    </div>
    <div className="visual-tools">
      <button type="button" className="visual-mode" onClick={() => setPreview(false)} aria-pressed={!preview}><CodeXml size={14} aria-hidden /> {tr('Código')}</button>
      <button type="button" className="visual-mode" onClick={() => setPreview(true)} aria-pressed={preview}><Eye size={14} aria-hidden /> {source.kind === 'mermaid' ? tr('Diagrama') : tr('Vista previa')}</button>
      {preview && image && <>
        <button className="btn-icon" type="button" onClick={(event) => changeZoom(event.currentTarget, 0.8)} aria-label={tr('Reducir zoom')}><ZoomOut size={15} aria-hidden /></button>
        <button className="btn-icon" type="button" onClick={(event) => changeZoom(event.currentTarget, 1.25)} aria-label={tr('Aumentar zoom')}><ZoomIn size={15} aria-hidden /></button>
        {diagram ? <>
          <button className="visual-mode" type="button" onClick={() => setDiagramMode('view')} aria-pressed={diagramMode === 'view'}>{tr('Ajustar a vista')}</button>
          <button className="visual-mode" type="button" onClick={() => setDiagramMode('width')} aria-pressed={diagramMode === 'width'}>{tr('Ajustar a anchura')}</button>
          <button className="visual-mode" type="button" onClick={() => setDiagramMode('actual')} aria-pressed={diagramMode === 'actual'}>{tr('Escala real')}</button>
          <output className="visual-scale" aria-label={tr('Nivel de zoom')}>{Math.round(diagramZoom * 100)} %</output>
        </> : <>
          <button className="btn-icon" type="button" onClick={() => setZoom(null)} aria-pressed={zoom === null} aria-label={tr('Ajustar al espacio')}><Minimize2 size={14} aria-hidden /></button>
          {zoom !== null && <output className="visual-scale" aria-label={tr('Nivel de zoom')}>{Math.round(zoom * 100)} %</output>}
        </>}
        {source.kind === 'svg' && <button className="btn-icon" type="button" onClick={() => setBackdrop((value) => value === 'dark' ? 'light' : 'dark')}
          aria-pressed={backdrop === 'light'} aria-label={tr('Fondo claro')}>{backdrop === 'dark' ? <Sun size={15} aria-hidden /> : <Moon size={15} aria-hidden />}</button>}
      </>}
      {preview && content?.type === 'document' && <select className="visual-viewport" aria-label={tr('Anchura de la vista HTML')} value={viewport} onChange={(event) => setViewport(event.currentTarget.value as Viewport)}>
        <option value="fit">{tr('Ajustar')}</option><option value="mobile">390 px</option><option value="desktop">1024 px</option>
      </select>}
    </div>
    {preview && !content && <p className="visual-note selectable" role="status">
      {result?.error ?? tr('Preparando vista previa…')}
    </p>}
    {preview && diagram ? <MermaidCanvas image={diagram} title={title} mode={diagramMode} position={diagramPosition} reportScale={setDiagramZoom} />
      : preview && content ? <VisualCanvas key={revision} content={content} title={title} zoom={zoom}
        viewport={viewport} backdrop={backdrop} closeExpanded={close} /> : (
      <div className="visual-source selectable" tabIndex={0} aria-label={tr('Código fuente')}><pre><code>{source.text}</code></pre></div>
    )}
  </div></ExpandedVisual>;
}
