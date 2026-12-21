import { lazy, Suspense, type ReactNode } from 'react';
import { ActivityCenterHost } from '../activity/ActivityCenter';
import { closeMessageMenu, MessageMenuHost, useMessageMenu } from '../context/MessageMenu';
import { SessionDialogHost, useSessionDialog } from '../sessions/SessionDialogHost';
import { DialogHost, useDialog } from '../ui/Dialog';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { closeWorktreeDialog, useWorktreeDialog, WorktreeDialogHost } from '../worktrees/WorktreeDialogHost';
import { dismissTelemetryNoticeForSession, useTelemetryNoticeVisible } from '../../lib/telemetry';
import { useActivityCenter } from '../../state/activityCenter';
import { useContextStore } from '../../state/context';
import { tr, useTr } from '../../i18n';

const CommandPalette = lazy(() => import('../ui/CommandPalette').then((m) => ({ default: m.CommandPalette })));
const TelemetryNotice = lazy(() => import('../settings/TelemetryPrivacy').then((m) => ({ default: m.TelemetryNotice })));

/**
 * Diálogos y menús globales, cada uno en su propia zona de error: están fuera de la vista principal y,
 * sin ella, un fallo al pintarlos desmontaba toda la ventana. `request` es lo que está abierto; al
 * cambiar se restablece la zona, y `close` descarta la petición que no se pudo mostrar.
 */
function Guard({ request, close, children }: { request: unknown; close: () => void; children: ReactNode }) {
  useTr();
  return <ErrorBoundary area={tr('el diálogo')} compact resetKey={request} onClose={close}>{children}</ErrorBoundary>;
}

function Dialogs() {
  const req = useDialog((s) => s.req);
  return <Guard request={req} close={() => { useDialog.getState().set(null); req?.resolve(null); }}><DialogHost /></Guard>;
}

function WorktreeDialogs() {
  return <Guard request={useWorktreeDialog((s) => s.req)} close={closeWorktreeDialog}><WorktreeDialogHost /></Guard>;
}

function SessionDialogs() {
  return <Guard request={useSessionDialog((s) => s.req)} close={() => useSessionDialog.setState({ req: null })}><SessionDialogHost /></Guard>;
}

/** El menú de los mensajes también monta los diálogos de memoria y contexto. */
function MessageMenu() {
  const message = useMessageMenu((s) => s.message);
  const dialog = useContextStore((s) => s.dialog);
  return <Guard request={dialog ?? message} close={() => { closeMessageMenu(); useContextStore.getState().close(); }}><MessageMenuHost /></Guard>;
}

function ActivityCenter() {
  return <Guard request={useActivityCenter((s) => s.open)} close={() => useActivityCenter.getState().setOpen(false)}><ActivityCenterHost /></Guard>;
}

/** El aviso de telemetría solo se descarga cuando hay que mostrarlo. */
function Telemetry() {
  const visible = useTelemetryNoticeVisible();
  return <Guard request={visible} close={dismissTelemetryNoticeForSession}>
    {visible && <Suspense fallback={null}><TelemetryNotice /></Suspense>}
  </Guard>;
}

export function OverlayHosts({ ready, notice, palette, closePalette }: { ready: boolean; notice: boolean; palette: boolean; closePalette: () => void }) {
  return <>
    <Dialogs />
    <WorktreeDialogs />
    {ready && <>
      <MessageMenu />
      <SessionDialogs />
      <Guard request={palette} close={closePalette}>
        {palette && <Suspense fallback={null}><CommandPalette close={closePalette} /></Suspense>}
      </Guard>
      <ActivityCenter />
    </>}
    {notice && <Telemetry />}
  </>;
}
