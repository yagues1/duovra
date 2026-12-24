import { expect, it } from 'vitest';
import { asSection, SETTINGS_SECTIONS } from './store';

it('Ajustes incluye Bots y conserva todas las secciones', () => {
  expect(SETTINGS_SECTIONS).toEqual(['general', 'providers', 'models', 'agents', 'bots', 'permissions', 'usage', 'shortcuts', 'data']);
  for (const s of SETTINGS_SECTIONS) expect(asSection(s)).toBe(s);
});

it('las secciones anteriores llevan a su nuevo bloque', () => {
  expect(asSection('appearance')).toBe('general');
  expect(asSection('background')).toBe('general');
  expect(asSection('updates')).toBe('data');
  expect(asSection('accounts')).toBe('providers');
  expect(asSection('workflow')).toBe('agents');
  expect(asSection('conversations')).toBe('agents');
  expect(asSection('context')).toBe('models');
  expect(asSection('duo')).toBe('agents');
  // La sección de Live Preview se retiró en la 1.0.38.
  expect(asSection('preview')).toBe('general');
  expect(asSection('xyz')).toBe('general');
  expect(asSection(undefined)).toBe('general');
});
