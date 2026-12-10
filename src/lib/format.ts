import type { AgentId } from './types';
import { fmt, tr } from '../i18n';
import { PROVIDERS } from './providers';

export const AGENT_NAME: Record<AgentId, string> = { claude: PROVIDERS.claude.name, codex: PROVIDERS.codex.name, google: PROVIDERS.google.name };

export function effortLabel(e: string | null | undefined): string {
  if (!e) return tr('Predeterminado');
  const labels: Record<string, string> = {
    none: tr('Sin razonamiento'), minimal: tr('Mínimo'), low: tr('Bajo'), medium: tr('Medio'),
    high: tr('Alto'), xhigh: tr('Muy alto'), max: tr('Máximo'), ultra: tr('Ultra'),
  };
  return labels[e] ?? e;
}

export function fmtTokens(n: number | null | undefined): string {
  if (n == null) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)} M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)} k`;
  return String(n);
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null) return '';
  // Una media (Estadísticas) llega fraccionaria: se redondea antes de decidir la unidad.
  if (Math.round(ms) < 1000) return `${Math.round(ms)} ms`;
  const s = Math.round(ms / 100) / 10;
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${Math.round(s % 60)} s`;
}

export function fmtRelative(ts: number): string {
  const diff = ts - Date.now();
  const abs = Math.abs(diff);
  if (abs < 60_000) return tr('ahora');
  if (abs < 3_600_000) return fmt.relative(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return fmt.relative(Math.round(diff / 3_600_000), 'hour');
  if (abs < 7 * 86_400_000) return fmt.relative(Math.round(diff / 86_400_000), 'day');
  return fmt.date(ts, { day: 'numeric', month: 'short' });
}

/** Hora relativa compacta para listas estrechas (barra lateral): «ahora», «3 min», «2 h», «ayer», «4 d». */
export function fmtShortRelative(ts: number, now = Date.now()): string {
  const abs = Math.abs(now - ts);
  if (abs < 60_000) return tr('ahora');
  if (abs < 3_600_000) return `${Math.round(abs / 60_000)} min`;
  if (abs < 86_400_000) return `${Math.round(abs / 3_600_000)} h`;
  const days = Math.round(abs / 86_400_000);
  if (days === 1) return tr('ayer');
  if (days < 7) return `${days} d`;
  return fmt.date(ts, { day: 'numeric', month: 'short' });
}

export function fmtTime(ts: number): string {
  return fmt.time(ts, { hour: '2-digit', minute: '2-digit' });
}

/** Título visible: el título por defecto que guarda la base de datos se muestra en el idioma activo. */
export function displayTitle(title: string): string {
  return title === 'Nueva conversación' ? tr('Nueva conversación') : title;
}

export function basename(p: string | null | undefined): string {
  if (typeof p !== 'string' || !p) return '';
  const parts = p.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || p;
}

/** Raíz con unidad (`C:\…`) o UNC (`\\servidor\…`): una ruta de Windows. */
export const isWindowsRoot = (root: string) => /^(?:[a-z]:(?:[\\/]|$)|\\\\)/i.test(root);

/**
 * Texto de ruta para comparar con `root`: sin distinguir mayúsculas solo si la raíz es de Windows.
 * En macOS y Linux se respeta la grafía (Linux distingue mayúsculas).
 */
export const foldPath = (text: string, root: string) => (isWindowsRoot(root) ? text.toLowerCase() : text);

export function relativeTo(path: string | null | undefined, root: string | null | undefined): string {
  const safePath = typeof path === 'string' ? path : '';
  if (typeof root !== 'string' || !root) return safePath;
  const a = safePath.replace(/\\/g, '/');
  const r = root.replace(/\\/g, '/').replace(/\/$/, '');
  return foldPath(a, root).startsWith(foldPath(r, root) + '/') ? a.slice(r.length + 1) : safePath;
}

const EXT_LANG: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  rs: 'rust', py: 'python', json: 'json', css: 'css', scss: 'scss', html: 'xml', xml: 'xml', svg: 'xml',
  md: 'markdown', toml: 'ini', ini: 'ini', yml: 'yaml', yaml: 'yaml', sh: 'bash', bash: 'bash',
  ps1: 'powershell', go: 'go', java: 'java', kt: 'kotlin', cs: 'csharp', cpp: 'cpp', c: 'c', h: 'c', sql: 'sql',
};
export function langFromPath(p: string | null | undefined): string | undefined {
  if (typeof p !== 'string' || !p) return undefined;
  const ext = p.split('.').pop()?.toLowerCase() ?? '';
  return EXT_LANG[ext];
}

export function asText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/**
 * Codex en Windows envuelve los comandos en PowerShell (`powershell.exe -Command '…'`).
 * Para mostrarlos se extrae el comando interior; el original sigue disponible en el panel.
 */
export function displayCommand(cmd: unknown): string {
  if (typeof cmd !== 'string' || !cmd) return '';
  const c = cmd.trim().replace(/\\\\/g, '\\');
  const single = /^"?[^"]*(?:powershell|pwsh)(?:\.exe)?"?\s+(?:-NoProfile\s+)?-Command\s+'([\s\S]*)'$/i.exec(c);
  if (single) return single[1].replace(/''/g, "'");
  const double = /^"?[^"]*(?:powershell|pwsh)(?:\.exe)?"?\s+(?:-NoProfile\s+)?-Command\s+"([\s\S]*)"$/i.exec(c);
  if (double) return double[1].replace(/`"/g, '"').replace(/\\"/g, '"');
  return c;
}
