import type { ReactNode } from 'react';
import { useStore, type View } from '../../state/store';
import { ErrorBoundary } from '../ui/ErrorBoundary';

/** Zona de error de la vista principal. En el chat, abrir otra conversación también la restablece. */
export function ViewBoundary({ area, view, children }: { area: string; view: View; children: ReactNode }) {
  const conversation = useStore((s) => s.activeConversationId);
  return <ErrorBoundary area={area} resetKey={view === 'chat' ? `chat:${conversation ?? ''}` : view}>{children}</ErrorBoundary>;
}
