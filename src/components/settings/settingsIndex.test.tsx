// 1.0.38 · Ajustes: el buscador y las secciones comparten índice, cada control guarda en su clave de siempre y no
// queda nada del Workbench ni de Live Preview.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, byLabel, fire, installMiniDom, mountPoint, type as write } from '../../test/miniDom';

const transport = vi.hoisted(() => ({ invoke: vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null) }));
vi.mock('../../lib/tauriTransport', () => ({ invoke: transport.invoke, listen: vi.fn(async () => () => undefined) }));

installMiniDom();
const { createRoot } = await import('react-dom/client');
const { setLocale } = await import('../../i18n');
const { SETTINGS_SECTIONS, useStore } = await import('../../state/store');
const { DEFAULT_BOT_GLOBAL_SETTINGS } = await import('../../lib/bots/api');
const { DistributionProvider } = await import('../distribution/Distribution');
const { initTelemetry } = await import('../../lib/telemetry');
const { SECTIONS, SettingsDialog } = await import('./SettingsView');
const { fold, searchSettings, setting, SETTINGS } = await import('./settingsIndex');
type SettingId = import('./settingsIndex').SettingId;
type SettingsSection = import('../../state/store').SettingsSection;

const atStart = useStore.getState();
const ids = Object.keys(SETTINGS) as SettingId[];
const name = (id: SettingsSection) => SECTIONS.find((s) => s.id === id)!.label;
const search = (query: string) => searchSettings(query, name);
let unmount: (() => void) | null = null;

const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
async function openSettings(section: SettingsSection, settings: Record<string, unknown> = {}) {
  useStore.setState({
    settingsOpen: true, settingsSection: section, settings,
    catalogs: { claude: { source: 'x', models: [{ id: 'haiku', label: 'Haiku 5.5', description: '', isDefault: true, efforts: ['low', 'medium'], defaultEffort: 'medium' }] } } as never,
    conversations: [{ id: 'c1', title: 'Demo', started: true }] as never, activeConversationId: 'c1',
  });
  const root = createRoot(mountPoint() as unknown as Element);
  unmount = () => root.unmount();
  await act(async () => root.render(<DistributionProvider><SettingsDialog intensity="reduced" /></DistributionProvider>));
  await settle();
}
const close = async () => { await act(async () => unmount?.()); unmount = null; };
const elements = () => all(document.body as never);
const painted = () => elements().map((el) => el.attributes['data-setting']).filter(Boolean);
const click = (label: string) => act(async () => fire(byLabel(label), 'onClick'));
const row = (id: string) => elements().find((el) => el.attributes['data-setting'] === id)!;
const radio = (id: string, text: string) => act(async () => fire(all(row(id)).find((el) => el.attributes.role === 'radio' && (el.attributes['aria-label'] ?? el.textContent) === text)!, 'onClick'));
const saved = () => transport.invoke.mock.calls.filter(([command]) => command === 'set_setting').map(([, args]) => { const { key, value } = args as { key: string; value: unknown }; return [key, value]; });

// Estado sin servicio: es el que ve una compilación local, con las métricas opcionales a la vista.
void initTelemetry('fixture');

beforeEach(() => {
  transport.invoke.mockReset().mockImplementation(async (command) => {
    if (command === 'bots_settings_get') return structuredClone(DEFAULT_BOT_GLOBAL_SETTINGS);
    if (command === 'bots_storage_info') return { path: 'C:/bots', bytes: 1, fileCount: 1, botCount: 1 };
    return null;
  });
});
afterEach(async () => {
  await close();
  setLocale('es');
  useStore.setState(atStart, true);
  vi.restoreAllMocks();
});

describe('índice de Ajustes', () => {
  it('cada sección tiene su lugar en la navegación', () => {
    expect(SECTIONS.map((s) => s.id)).toEqual(SETTINGS_SECTIONS);
  });

  it('cada entrada se pinta en su sección y cada fila tiene entrada', async () => {
    for (const section of SETTINGS_SECTIONS) {
      await openSettings(section);
      const rows = painted().filter((id) => !id.startsWith('shortcut-'));
      expect(rows.toSorted(), section).toEqual(ids.filter((id) => SETTINGS[id].section === section).toSorted());
      await close();
    }
  });

  it('las descripciones caben en una línea en los dos idiomas', () => {
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      expect(ids.filter((id) => (setting(id).hint?.length ?? 0) > 85)).toEqual([]);
    }
  });

  it('no queda ningún ajuste del Workbench ni de Live Preview', async () => {
    const dead = /workbench|live preview|vista previa en vivo/i;
    expect(ids.filter((id) => dead.test(`${id} ${JSON.stringify(setting(id))}`))).toEqual([]);
    expect(search('workbench')).toEqual([]);
    expect(search('live preview')).toEqual([]);
    for (const section of SETTINGS_SECTIONS) {
      await openSettings(section);
      expect(document.body.textContent, section).not.toMatch(dead);
      await close();
    }
  });
});

describe('buscador', () => {
  it('ignora tildes y mayúsculas y exige todas las palabras', () => {
    expect(fold('Compactación')).toBe('compactacion');
    expect(search('COMPACTACION automatica')[0]).toMatchObject({ id: 'autoCompact', section: 'context' });
    expect(search('compactacion bots')).toEqual([]);
    expect(search('   ')).toEqual([]);
  });

  it('busca por nombre, descripción, sección y sinónimos, con el nombre primero', () => {
    expect(search('contraste')[0].id).toBe('contrast');
    expect(search('parpadea').map((h) => h.id)).toEqual(['noticeAttention']);
    expect(search('zoom').map((h) => h.id)).toEqual(['textScale']);
    expect(search('ruta codex').map((h) => h.id)).toEqual(['pathCodex']);
    const hits = search('permisos');
    expect(fold(hits[0].label).startsWith('permisos')).toBe(true);
    expect(hits.some((h) => h.id === 'codexApproval')).toBe(true);
  });

  it('funciona en inglés y encuentra cada atajo', () => {
    setLocale('en');
    expect(search('font size').map((h) => h.id)).toEqual(expect.arrayContaining(['readingSize', 'codeScale']));
    expect(search('backup')[0].section).toBe('data');
    expect(search('command palette')[0]).toMatchObject({ section: 'shortcuts', id: expect.stringMatching(/^shortcut-/) });
  });

  it('omite lo que ahora no existe', () => {
    useStore.setState({ conversations: [], activeConversationId: null });
    expect(search('modo de esta conversación')).toEqual([]);
  });

  it('filtra al escribir, se recorre con el teclado y abre la sección del resultado', async () => {
    await openSettings('general');
    const input = byLabel('Buscar en Ajustes');
    await act(async () => write(input, 'sandbox'));
    const options = () => elements().filter((el) => el.attributes.role === 'option');
    expect(options().length).toBeGreaterThan(0);
    expect(options()[0].attributes['aria-selected']).toBe('true');
    // La sección sigue montada, oculta, para no perder borradores.
    expect(row('language')).toBeTruthy();
    await act(async () => fire(input, 'onKeyDown', { key: 'Enter' }));
    expect(useStore.getState().settingsSection).toBe('permissions');
    expect(options()).toEqual([]);
  });

  it('explica que no hay resultados y Escape limpia sin cerrar', async () => {
    await openSettings('general');
    const input = byLabel('Buscar en Ajustes');
    await act(async () => write(input, 'xyzzy'));
    expect(document.body.textContent).toContain('Sin resultados para «xyzzy»');
    const stopPropagation = vi.fn(), preventDefault = vi.fn();
    await act(async () => fire(input, 'onKeyDown', { key: 'Escape', stopPropagation, preventDefault }));
    expect(preventDefault).toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('Sin resultados');
    expect(useStore.getState().settingsOpen).toBe(true);
  });
});

describe('persistencia', () => {
  it('General guarda en sus claves', async () => {
    await openSettings('general');
    await radio('startView', 'Proyectos');
    await click('Restaurar la última conversación');
    await click('Aviso al terminar una tarea');
    await click('Resaltar en la barra de tareas');
    await click('Notificaciones de Windows');
    expect(saved()).toEqual([['startup.view', 'projects'], ['startup.restoreConversation', false], ['notify.taskToast', false], ['notify.taskAttention', false], ['notify.native', false]]);
  });

  it('Apariencia guarda en sus claves y conserva el contraste heredado', async () => {
    await openSettings('appearance', { 'glass.contrast': 'high' });
    expect(byLabel('Contraste alto').attributes['aria-checked']).toBe('true');
    await radio('density', 'Compacta');
    await radio('readingSize', 'Grande');
    await radio('textScale', '110 %');
    await click('Contraste alto');
    await click('Animaciones');
    await radio('intensity', 'Completo');
    await radio('mascots', 'Discretas');
    await act(async () => fire(all(row('accent')).filter((el) => el.attributes.role === 'radio')[1], 'onClick'));
    expect(saved().map(([key]) => key)).toEqual(['ui.density', 'ui.readingSize', 'ui.textScale', 'ui.contrast', 'appearance.animations', 'appearance.intensity', 'appearance.mascots', 'appearance.hue']);
    expect(saved().slice(0, 7).map(([, value]) => value)).toEqual(['compact', 'large', 1.1, 'normal', false, 'full', 'subtle']);
  });

  it('Permisos guarda en sus claves y avisa de lo peligroso', async () => {
    await openSettings('permissions');
    await radio('codexApproval', 'Nunca');
    await radio('codexSandbox', 'Acceso completo');
    await radio('googlePermission', 'Solo lectura');
    expect(saved()).toEqual([['codex.approvalPolicy', 'never'], ['codex.sandbox', 'danger-full-access'], ['google.permissionMode', 'readOnly']]);
    expect(all(row('codexSandbox')).some((el) => el.attributes['data-tone'] === 'warn' && el.textContent.startsWith('Peligroso'))).toBe(true);
  });

  it('Contexto, Conversaciones y Proveedores guardan en sus claves', async () => {
    await openSettings('context');
    await click('Compartir contexto entre agentes');
    await radio('contextMode', 'Económico');
    await click('Recordar la memoria tras compactar');
    await close();
    await openSettings('agents');
    await radio('defaultAgent', 'Claude Code');
    await radio('enterSends', 'Ctrl+Enter');
    await close();
    await openSettings('providers');
    await click('Resúmenes de razonamiento');
    const path = all(row('pathCodex')).find((el) => el.tagName === 'INPUT')!;
    await act(async () => write(path, ' C:/codex.exe '));
    await act(async () => fire(all(row('pathCodex')).find((el) => el.tagName === 'FORM')!, 'onSubmit'));
    expect(saved()).toEqual([['context.enabled', false], ['context.mode', 'economy'], ['context.resendAfterCompaction', false],
      ['defaults.agent', 'claude'], ['composer.enterToSend', false], ['claude.thinkingSummaries', false], ['agents.codex.path', 'C:/codex.exe']]);
  });

  it('Actualizaciones guarda en sus claves', async () => {
    await openSettings('about');
    await click('Comprobar al iniciar');
    await click('Avisar de versiones nuevas');
    await click('Comprobar versiones de las CLIs');
    expect(saved()).toEqual([['updates.autoCheck', false], ['updates.notify', false], ['updates.cliCheck', false]]);
  });

  it('confirma con «Guardado» lo que se guarda, también en Bots', async () => {
    await openSettings('bots');
    expect(document.body.textContent).not.toContain('Guardado');
    await click('Pausar rutinas programadas');
    await settle();
    expect(transport.invoke.mock.calls.some(([command]) => command === 'bots_settings_set')).toBe(true);
    expect(document.body.textContent).toContain('Guardado');
  });
});
