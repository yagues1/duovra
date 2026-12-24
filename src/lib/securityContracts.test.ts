// Regresiones de Duovra 1.0.15 (seguridad) que dependen de cómo la interfaz llama al backend.
import { describe, expect, it } from 'vitest';
import composer from '../components/composer/Composer.tsx?raw';
import settings from '../components/settings/ProvidersSection.tsx?raw';
import { api } from './ipc';
import { installFixtureTransport } from './tauriTransport';

describe('rutas elegidas por el usuario (DUO-SEC-0002/0003)', () => {
  it('las carpetas de cuenta y los adjuntos se eligen con el selector del backend', () => {
    expect(composer).not.toMatch(/plugin-dialog/);
    expect(composer).toMatch(/api\.pickAttachments\(/);
    expect(composer).toMatch(/api\.inspectAttachments\(conv\.id, /);
    expect(settings).toMatch(/api\.pickAccountDir\(/);
    expect(settings).not.toMatch(/Carpeta de configuración de la cuenta'\) \}\)/);
  });

  it('las llamadas IPC envían la conversación y el título del selector', async () => {
    const calls: Array<[string, unknown]> = [];
    installFixtureTransport(async (command, args) => {
      calls.push([command, args]);
      return command === 'pick_account_dir' ? null : [];
    });
    await api.inspectAttachments('c1', ['C:\\a.txt']);
    await api.pickAttachments('Adjuntar');
    await api.pickAccountDir('Carpeta');
    expect(calls).toEqual([
      ['inspect_attachments', { conversationId: 'c1', paths: ['C:\\a.txt'] }],
      ['pick_attachments', { title: 'Adjuntar' }],
      ['pick_account_dir', { title: 'Carpeta' }],
    ]);
  });
});
