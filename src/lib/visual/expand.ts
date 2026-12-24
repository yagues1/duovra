import { create } from 'zustand';
import type { WidgetView } from '../widgets/view';
import { VISUAL_LABEL, type VisualSource } from './types';

/** Diagrama, HTML, SVG o vista interactiva que se está viendo ampliada, encima de la conversación. */
export type Expanded = { kind: 'visual'; source: VisualSource; title: string } | { kind: 'widget'; view: WidgetView };

export const useExpanded = create<{ current: Expanded | null }>(() => ({ current: null }));

export const expandVisual = (source: VisualSource, title: string = VISUAL_LABEL[source.kind]) =>
  useExpanded.setState({ current: { kind: 'visual', source, title } });
export const expandWidget = (view: WidgetView) => useExpanded.setState({ current: { kind: 'widget', view } });
export const closeExpanded = () => useExpanded.setState({ current: null });
