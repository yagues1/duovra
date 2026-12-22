import { afterEach, vi } from 'vitest';
import { setLocale } from '../i18n';

// Las pruebas que comprueban textos fuente en español son independientes del idioma del runner.
setLocale('es');

// En Windows, Node conserva la última zona horaria aunque se borre `TZ` (`vi.unstubAllEnvs`): hay que
// volver a fijar la del sistema para que una prueba con otra zona no altere las siguientes.
const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
afterEach(() => {
  vi.stubEnv('TZ', systemZone);
});
