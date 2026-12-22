import type { AgentId } from './types';

// Plataforma de escritorio actual (1.0.25): Windows (WebView2), macOS (WKWebView) o Linux (WebKitGTK).
//
// Se deduce del agente de usuario del propio WebView, que identifica el sistema sin pedir nada al
// backend: «Windows NT» en WebView2, «Macintosh» en WKWebView y «Linux»/«X11» en WebKitGTK. Se expone
// en `<html data-platform>` para que el CSS adapte la barra de título y los controles de ventana.

export type Platform = 'windows' | 'macos' | 'linux';

export function detectPlatform(userAgent: string): Platform {
  if (/Windows NT|Win64|Win32/i.test(userAgent)) return 'windows';
  if (/Macintosh|Mac OS X|iPhone|iPad/i.test(userAgent)) return 'macos';
  if (/Linux|X11|CrOS|BSD/i.test(userAgent)) return 'linux';
  // Agentes desconocidos (pruebas): el comportamiento histórico de Duovra.
  return 'windows';
}

let current: Platform | null = null;

export function platform(): Platform {
  if (!current) current = detectPlatform(typeof navigator === 'undefined' ? '' : navigator.userAgent);
  return current;
}

export const isMac = () => platform() === 'macos';

/** Solo pruebas: fija la plataforma (o vuelve a deducirla con `null`). */
export function setPlatform(next: Platform | null) {
  current = next;
  if (typeof document !== 'undefined') applyPlatform();
}

/** Publica la plataforma en `<html data-platform>`. */
export function applyPlatform() {
  document.documentElement.dataset.platform = platform();
}

/**
 * Consola, red, inspector y capturas de Live Preview usan el protocolo DevTools integrado en WebView2:
 * solo existen en Windows. En macOS y Linux la vista previa y el servidor de desarrollo sí funcionan.
 */
export const previewDevTools = () => platform() === 'windows';

/** Carpeta de configuración predeterminada de una CLI, escrita como la conoce el usuario de cada sistema. */
export const defaultConfigDir = (agent: AgentId) => (platform() === 'windows' ? `%USERPROFILE%\\.${agent}` : `~/.${agent}`);

/** Tecla principal de los atajos: Cmd (⌘) en macOS, Ctrl en Windows y Linux. */
export function modPressed(event: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return isMac() ? event.metaKey : event.ctrlKey;
}

/** Nombre visible de la tecla principal en textos de ayuda: «⌘» o «Ctrl». */
export const modLabel = () => (isMac() ? '⌘' : 'Ctrl');

/** Combinación visible con la tecla principal: `⌘Enter` en macOS, `Ctrl+Enter` en el resto. */
export const withMod = (key: string) => (isMac() ? `⌘${key}` : `Ctrl+${key}`);
