import { afterEach, describe, expect, it } from 'vitest';
import { trBackend } from './backend';
import { EN } from './en';
import { asLanguagePref, getLocale, setLocale, tr } from './index';

// Código de la app como texto (Vite), sin tests ni el propio módulo i18n.
const FILES = Object.entries(import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../i18n/**'], { query: '?raw', import: 'default', eager: true }));

/** Todos los textos fuente pasados a `tr('…')` o `tr("…")` en el código de la app. */
function sourceKeys() {
  const keys = new Map<string, string>();
  const re = /\btr\(\s*(['"])((?:\\.|(?!\1).)*)\1/g;
  for (const [file, code] of FILES) {
    for (const m of code.matchAll(re)) keys.set(m[2].replace(/\\(['"\\])/g, '$1'), file);
  }
  return keys;
}

// Código Rust que genera los mensajes de Bots. En los dos archivos compartidos con el Chat solo cuentan los que hablan de un bot.
const RUST = Object.entries(import.meta.glob<string>(['../../src-tauri/src/bots/*.rs', '!../../src-tauri/src/bots/tests.rs', '../../src-tauri/src/db/bots.rs', '../../src-tauri/src/agents/mod.rs', '../../src-tauri/src/notify.rs'], { query: '?raw', import: 'default', eager: true }));

/** Textos literales de los argumentos de una llamada de Rust que empieza en `from` (justo tras el paréntesis). */
function rustLiterals(code: string, from: number) {
  const found: string[] = [];
  for (let i = from, depth = 1; i < code.length && depth > 0; i++) {
    if (code[i] === '(') depth++;
    else if (code[i] === ')') depth--;
    else if (code[i] === '"') {
      const start = ++i;
      while (code[i] !== '"') i += code[i] === '\\' ? 2 : 1;
      found.push(code.slice(start, i).replace(/\\\r?\n\s*/g, '').replace(/\\(["\\])/g, '$1'));
    }
  }
  return found;
}

/** Mensajes de error y avisos de Bots tal como llegan a la interfaz, con un valor de ejemplo en cada hueco. */
function botMessages() {
  const messages = new Map<string, string>();
  for (const [file, source] of RUST) {
    const code = source.replace(/\r\n/g, '\n').split(/#\[cfg\(test\)\]\n(?:pub(?:\(crate\))? )?mod tests/)[0];
    const add = (text: string, context: boolean) => {
      if (!/\s/.test(text) || (!file.includes('bots') && !/\bbot\b/.test(text))) return;
      const sample = text.replace(/\{\{|\}\}|\{\w*\}/g, (m) => (m === '{{' ? '{' : m === '}}' ? '}' : /^\{[A-Z_]+\}$/.test(m) ? '7' : 'ejemplo.txt'));
      messages.set(context ? `${sample}: Acceso denegado. (os error 5)` : sample, file);
    };
    for (const m of code.matchAll(/\b(bail!|anyhow!|ensure!|context|with_context|ok_or)\(/g)) {
      for (const text of rustLiterals(code, m.index + m[0].length)) add(text, m[1].endsWith('context'));
    }
    for (const m of code.matchAll(/\bErr\("((?:\\.|[^"\\])*)"\.into\(\)\)/g)) add(m[1], false);
    for (const m of code.matchAll(/fn \w+_notice\(\) -> &'static str \{\s*"((?:\\.|[^"\\])*)"/g)) add(m[1], false);
  }
  return messages;
}

const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('catálogo inglés', () => {
  const keys = sourceKeys();

  it('traduce cada texto de la interfaz', () => {
    const missing = [...keys.keys()].filter((k) => !Object.hasOwn(EN, k));
    expect(missing).toEqual([]);
  });

  it('conserva los parámetros de cada texto', () => {
    const wrong = Object.entries(EN).filter(([es, en]) => params(es).join() !== params(en).join()).map(([es]) => es);
    expect(wrong).toEqual([]);
  });

  it('no usa plantillas ni concatenación como texto fuente', () => {
    const offenders = FILES.filter(([, code]) => /\btr\(\s*`/.test(code)).map(([file]) => file);
    expect(offenders).toEqual([]);
  });

  it('no deja nombres accesibles ni títulos literales sin traducir (DUO-AUD-0053)', () => {
    // Nombres propios, ejemplos técnicos y marcas no se traducen.
    const allowed = new Set(['Codex', 'Claude Code', 'Worktrees', 'http://localhost:5173', 'npm run dev', 'npm ci', 'docker compose down']);
    const offenders: string[] = [];
    for (const [file, code] of FILES) {
      if (!file.endsWith('.tsx')) continue;
      for (const m of code.matchAll(/\s(aria-label|title|placeholder|alt|data-tip)="([^"]+)"/g)) {
        if (!allowed.has(m[2]) && /[A-Za-zÁÉÍÓÚáéíóúñ]{3}/.test(m[2])) offenders.push(`${file}: ${m[1]}="${m[2]}"`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no deja avisos literales sin traducir', () => {
    // La auditoría visual de 1.0.12 mostró «Encargo actualizado» en español con la interfaz en inglés.
    const offenders = FILES.flatMap(([file, code]) => [...code.matchAll(/\btoast\(\s*(['"`])([^'"`]*)/g)]
      .filter((m) => /[A-Za-zÁÉÍÓÚáéíóúñ]{3}/.test(m[2])).map((m) => `${file}: ${m[2]}`));
    expect(offenders).toEqual([]);
  });

  it('no guarda traducciones huérfanas', () => {
    const unused = Object.keys(EN).filter((k) => !keys.has(k));
    expect(unused).toEqual([]);
  });
});

describe('tr', () => {
  afterEach(() => setLocale('es'));

  it('devuelve el español fuente y sustituye parámetros', () => {
    setLocale('es');
    expect(tr('Para {agent}', { agent: 'Codex' })).toBe('Para Codex');
  });

  it('cambia de idioma sin reiniciar', () => {
    setLocale('en');
    expect(getLocale()).toBe('en');
    expect(tr('Para {agent}', { agent: 'Codex' })).toBe('To Codex');
  });

  it('interpreta preferencias desconocidas como «idioma de Windows»', () => {
    expect(asLanguagePref(undefined)).toBe('system');
    expect(asLanguagePref('fr')).toBe('system');
    expect(asLanguagePref('en')).toBe('en');
  });
});

describe('trBackend', () => {
  afterEach(() => setLocale('es'));

  it('traduce el error al exportar una conversación eliminada', () => {
    const message = 'La conversación ya no existe.';
    setLocale('es');
    expect(trBackend(message)).toBe(message);
    setLocale('en');
    expect(trBackend(message)).toBe('The conversation no longer exists.');
  });

  it('traduce los errores frecuentes de la cola, las intervenciones, las CLI, las copias y los worktrees', () => {
    setLocale('en');
    const messages = [
      // agents/steer.rs
      'El turno ya terminó.', 'Este turno ya no admite intervenciones.', 'Resuelve primero la autorización pendiente.',
      'Codex ya está confirmando una intervención.', 'El proveedor no admite intervenir en este turno.',
      'No se pudo guardar la intervención. Reinicia Duovra para revisarla.',
      // agents/queue.rs
      'Antigravity CLI no admite redirigir un turno en marcha. Encola el mensaje o detén el turno antes de enviarlo.',
      'El proveedor no confirmó la interrupción. El mensaje no se ha enviado: revisa la ejecución antes de repetirlo.',
      'Otra ejecución empezó en esta conversación. El mensaje no se ha enviado.',
      'Duovra está preparando otro envío en esta conversación. Inténtalo de nuevo en un momento.',
      'Duovra sigue comprobando la cuenta de este encargo. Inténtalo de nuevo en un momento.',
      'El encargo ya salió de la cola.', 'El encargo ha cambiado. Inténtalo de nuevo.',
      'No se encuentra el adjunto «plano.png». Quítalo o vuelve a añadirlo.',
      // db/queue.rs
      'El encargo ha cambiado. Abre de nuevo la edición.', 'Revisa, reintenta o retira los encargos marcados antes de continuar.',
      'Reinicia Duovra para revisar la ejecución cuyo resultado no pudo guardarse.',
      'El encargo ya salió de la cola. Si está ejecutándose, puedes detenerlo.', 'El encargo ya no está pendiente de revisión.',
      'Este encargo ya no se puede mover.', 'La posición de destino ha cambiado.', 'La cuenta de este encargo ya no está disponible.',
      'Resuelve los encargos de la cola antes de enviar otro directamente.', 'Ya hay una ejecución activa o pendiente de guardar en esta conversación.',
      'El encargo ya cambió. Vuelve a cargar la cola.', 'El encargo falló. Comprueba sus efectos antes de reintentarlo.',
      'Se detuvo este encargo. Comprueba sus efectos antes de reintentarlo.', 'Se interrumpió este encargo. Comprueba sus efectos antes de reintentarlo.',
      // cli_updates.rs
      'Codex no está instalado en el sistema.', 'Hay una ejecución activa de Claude Code. Espera a que termine antes de actualizar.',
      'Ya hay una actualización en curso para Codex.', 'No se encontró «npm» en el PATH.', 'No se pudo lanzar el actualizador: Acceso denegado.',
      'La actualización tardó demasiado en responder.', 'La actualización terminó con error.',
      'Permiso denegado al actualizar. Ejecuta el comando manualmente en tu terminal.',
      'El archivo está en uso en Windows. Cierra procesos del agente o actualiza manualmente.',
      // backup.rs
      'El archivo no es una copia de seguridad de Duovra.', 'La copia de seguridad está dañada y no se puede restaurar.',
      'Esta copia usa un formato que esta versión de Duovra no entiende.',
      'La copia se creó con una versión más reciente de Duovra. Actualiza Duovra antes de restaurarla.',
      'La copia cambió mientras se preparaba. Vuelve a elegirla.', 'La selección de copia cambió. Vuelve a elegirla.',
      'Hay una restauración anterior sin reconciliar. Reinicia Duovra antes de continuar.', 'Selecciona primero una copia de seguridad.',
      'La restauración se interrumpió. Se recuperó la base anterior.', 'No se pudo guardar el archivo en D:/copia.duovra.: Acceso denegado. (os error 5)',
      // worktrees.rs
      'No se pudo iniciar Git: Acceso denegado. (os error 5)', 'Git tardó demasiado en responder', 'Git devolvió un error', 'La salida de Git supera el límite admitido por Duovra.',
      'La carpeta del proyecto no existe.', 'Este proyecto no es un repositorio Git.', 'No se pudo localizar el directorio principal del repositorio.',
      'La carpeta del worktree no existe o no se puede leer.', 'No se pudo crear la carpeta de worktrees: Acceso denegado. (os error 5)',
      'Enlace de worktree Git no válido.', 'La carpeta no contiene un enlace de worktree Git.: Acceso denegado. (os error 5)',
      'La carpeta no pertenece al directorio de worktrees del repositorio.', 'No se pudo acreditar que esta carpeta sea el worktree original.',
      'La rama del worktree no coincide con la registrada.', 'Esa carpeta no es un worktree de este repositorio.', 'Git no confirmó la identidad del worktree original.',
    ];
    expect(messages.filter((text) => trBackend(text) === text)).toEqual([]);
    expect(trBackend('Hay una ejecución activa de Claude Code. Espera a que termine antes de actualizar.')).toContain('Claude Code');
    expect(trBackend('No se pudo iniciar Git: Acceso denegado.')).toContain('Acceso denegado.');
  });

  it('traduce todos los errores y avisos que Bots genera en Rust', () => {
    const messages = botMessages();
    // Una muestra de cada origen: si la extracción deja de encontrarlos, la prueba no vale.
    for (const sample of [
      'La sala ya no existe.', 'Una sala necesita entre 7 y 7 bots.', 'El mensaje está vacío.', 'La carpeta ejemplo.txt apunta ahora a otro sitio. Vuelve a añadirla en el perfil del bot.',
      'No se encuentra ejemplo.txt: Acceso denegado. (os error 5)', 'No se pudo iniciar el turno del bot.', 'Aviso de bot no reconocido.', 'Aviso de bot no válido.',
      'Duovra rechazó una shell interactiva porque no puede revisar lo que se escribe en ella. El bot puede ejecutar cada comando directamente.',
    ]) expect([...messages.keys()]).toContain(sample);
    setLocale('en');
    const missing = [...messages].filter(([text]) => trBackend(text) === text).map(([text, file]) => `${file}: ${text}`);
    expect(missing).toEqual([]);
    // Avisos del Líder generados con format! en rooms.rs (también llegan a la interfaz vía trBackend).
    expect(trBackend('El Líder no pudo terminar su turno.')).toBe('The Leader could not finish its turn.');
    expect(trBackend('El Líder intentó encargar el trabajo a «Fantasma», que no forma parte de esta sala. Responde para indicar cómo seguir o detén el encargo.')).toContain('“Fantasma”');
    expect(trBackend('El Líder se ha pausado al alcanzar el límite de 10 delegaciones en este encargo. Responde para continuar o detén el encargo.')).toContain('limit of 10 dispatches');
    expect(trBackend('El Líder se ha pausado: ya encargó 3 veces trabajo a Comparador en este encargo. Responde para indicar cómo seguir o detén el encargo.')).toContain('Comparador 3 times');
    expect(trBackend('El Líder intentó encargar un trabajo, pero el encargo llegó incompleto. Responde para indicar cómo seguir o detén el encargo.')).toContain('arrived incomplete');
    // El motivo que acompaña al fallo también se traduce.
    expect(trBackend('No se pudo guardar la respuesta en la sala. La sala ya no existe.')).toBe(`The reply could not be saved in the room. ${trBackend('La sala ya no existe.')}`);
    expect(trBackend('La sala ya no existe.')).not.toBe('La sala ya no existe.');
  });

  it('conserva el nombre y la causa en los errores de archivos de Bots', () => {
    setLocale('en');
    expect(trBackend('No se encuentra la carpeta C:\\datos')).toBe('The folder C:\\datos was not found.');
    expect(trBackend('No se encuentra el archivo a.md: no existe')).toBe('File not found: a.md: no existe');
    expect(trBackend('No se pudo copiar a.md al bot receptor: disco lleno')).toBe('a.md could not be copied to the receiving bot: disco lleno');
    expect(trBackend('No se pudo crear la carpeta del bot: disco lleno')).toBe('The bot’s folder could not be created: disco lleno');
  });

  it('traduce el contexto de Duovra sin cambiar el detalle dinámico', () => {
    const message = 'No se pudo resolver la referencia: src/rèsumé.md';
    setLocale('es');
    expect(trBackend(message)).toBe(message);
    setLocale('en');
    expect(trBackend(message)).toBe('The reference could not be resolved: src/rèsumé.md');
    expect(trBackend('Git: fatal: bad revision')).toBe('Git: fatal: bad revision');
    expect(trBackend('Descarga y verifica el instalador primero.')).toBe('Download and verify the installer first.');
  });
});
