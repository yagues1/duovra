import { expect, it } from 'vitest';
import { asSection, SETTINGS_SECTIONS } from './store';

it('Ajustes incluye Bots y conserva todas las secciones', () => {
  expect(SETTINGS_SECTIONS).toEqual(['general', 'appearance', 'shortcuts', 'providers', 'permissions', 'context', 'agents', 'bots', 'usage', 'data', 'about']);
  for (const s of SETTINGS_SECTIONS) expect(asSection(s)).toBe(s);
});

it('las secciones anteriores llevan a su nuevo bloque', () => {
  expect(asSection('background')).toBe('appearance');
  expect(asSection('experimental')).toBe('appearance');
  expect(asSection('updates')).toBe('about');
  expect(asSection('accounts')).toBe('providers');
  expect(asSection('workflow')).toBe('agents');
  expect(asSection('conversations')).toBe('agents');
  expect(asSection('models')).toBe('providers');
  expect(asSection('duo')).toBe('agents');
  // La sección de Live Preview se retiró en la 1.0.38.
  expect(asSection('preview')).toBe('general');
  expect(asSection('xyz')).toBe('general');
  expect(asSection(undefined)).toBe('general');
});
