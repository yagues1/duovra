import { useState } from 'react';
import { X } from 'lucide-react';
import { CopyButton } from '../chat/Markdown';
import { ExpandedVisual } from '../visual/ExpandedVisual';
import { widgetTitle, type WidgetView } from '../../lib/widgets/view';
import { WidgetModes, WidgetPreview } from './WidgetPreview';
import { tr } from '../../i18n';

export default function WidgetViewer({ view, close }: { view: WidgetView; close: () => void }) {
  const [preview, setPreview] = useState(true);
  const title = widgetTitle(view);
  return <ExpandedVisual title={title} close={close}>
    <div className="visual-viewer widget-viewer" data-kind="widget">
      <div className="visual-title">
        <div className="min-w-0">
          <h3 className="truncate">{title}</h3>
          <p>{tr('Vista interactiva')}</p>
        </div>
        <div className="visual-title-actions">
          <CopyButton text={view.source} label={tr('Copiar definición')} announcement={tr('Definición copiada')} />
          <button className="btn-icon" type="button" data-close-visual onClick={close} aria-label={tr('Cerrar vista ampliada')}>
            <X size={15} aria-hidden />
          </button>
        </div>
      </div>
      <div className="visual-tools"><WidgetModes preview={preview} onChange={setPreview} /></div>
      <WidgetPreview view={view} preview={preview} />
    </div>
  </ExpandedVisual>;
}
