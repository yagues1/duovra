// C2 (1.0.36): un diálogo que falla al pintarse no puede desmontar el resto de la aplicación.
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { byLabel, fire, installMiniDom, mountPoint } from './miniDom';

const broken = vi.hoisted(() => ({ on: true }));
vi.mock('../lib/tauriTransport', () => ({ invoke: vi.fn(async () => null), listen: vi.fn(async () => () => undefined) }));
vi.mock('../components/sessions/SessionDialogs', () => ({
  default: () => { if (broken.on) throw new Error('fallo de prueba'); return 'diálogo abierto'; },
}));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { OverlayHosts } = await import('../components/shell/OverlayHosts');
const { ViewBoundary } = await import('../components/shell/ViewBoundary');
const { openSessionDialog, useSessionDialog } = await import('../components/sessions/SessionDialogHost');
const { useStore } = await import('../state/store');

const text = () => document.body.textContent;
const project = { id: 'p', name: 'p', path: 'C:/p' } as never;
let unmount: () => void;
async function mount(ui: React.ReactElement) {
  const root = createRoot(mountPoint() as unknown as Element);
  unmount = () => root.unmount();
  await act(async () => root.render(ui));
}

beforeEach(() => { broken.on = true; vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(async () => {
  await act(async () => unmount());
  useSessionDialog.setState({ req: null });
  vi.restoreAllMocks();
});

it('el fallo de un diálogo deja viva la aplicación, se puede cerrar y no bloquea el siguiente', async () => {
  await mount(<><p>resto de la aplicación</p><OverlayHosts ready notice={false} palette={false} closePalette={() => undefined} /></>);
  await act(async () => openSessionDialog({ kind: 'archived', project }));
  expect(text()).toContain('resto de la aplicación');
  expect(text()).toContain('No se pudo mostrar el diálogo');

  await act(async () => fire(byLabel('Cerrar'), 'onClick'));
  expect(useSessionDialog.getState().req).toBeNull();
  expect(text()).not.toContain('No se pudo mostrar');

  broken.on = false;
  await act(async () => openSessionDialog({ kind: 'archived', project }));
  expect(text()).toContain('diálogo abierto');
});

it('el error de una conversación desaparece al abrir otra', async () => {
  const Chat = () => {
    if (useStore((s) => s.activeConversationId) === 'rota') throw new Error('fallo de prueba');
    return 'conversación visible';
  };
  useStore.setState({ activeConversationId: 'rota' });
  await mount(<ViewBoundary area="la conversación" view="chat"><Chat /></ViewBoundary>);
  expect(text()).toContain('No se pudo mostrar la conversación');
  await act(async () => useStore.setState({ activeConversationId: 'sana' }));
  expect(text()).toBe('conversación visible');
});
