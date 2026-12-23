/**
 * Formateo numérico de Estadísticas (1.0.20). Regla estricta: ningún número visible muestra más de
 * 2 cifras decimales. Todo pasa por `Intl.NumberFormat` con la configuración regional activa
 * (ES/EN), así que separadores y símbolos siguen el idioma de la interfaz.
 */
import { getLocale, intlLocale } from '../i18n';

const MAX = 2;
const cache = new Map<string, Intl.NumberFormat>();

function nf(options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = intlLocale() + JSON.stringify(options);
  let f = cache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: MAX, ...options });
    cache.set(key, f);
  }
  return f;
}

const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/** Número genérico (medias, conteos): hasta 2 decimales. */
export function fmtNum(n: number | null | undefined, digits = MAX): string {
  if (!finite(n)) return '—';
  return nf({ maximumFractionDigits: Math.min(digits, MAX) }).format(n);
}

/** Porcentaje a partir de un valor 0–100 (no de una fracción): «66,67 %» / «66.67%». */
export function fmtPct(n: number | null | undefined, digits = MAX): string {
  if (!finite(n)) return '—';
  return nf({ style: 'percent', maximumFractionDigits: Math.min(digits, MAX) }).format(n / 100);
}

/**
 * Importe en dólares con 2 decimales. Un importe positivo inferior a 0,01 se muestra como
 * «< 0,01 $» (ES) o «< $0.01» (EN) en lugar de redondear a cero.
 */
export function fmtUsd(n: number | null | undefined): string {
  if (!finite(n)) return '—';
  const f = nf({ style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: MAX });
  if (n > 0 && n < 0.01) return `< ${f.format(0.01)}`;
  return f.format(n);
}

/** Duración media en segundos: «4,5 s», «2,25 min» o «1,5 h». */
export function fmtSeconds(s: number | null | undefined): string {
  if (!finite(s)) return '—';
  if (s < 60) return `${fmtNum(s)} s`;
  if (s < 3600) return `${fmtNum(s / 60)} min`;
  return `${fmtNum(s / 3600)} h`;
}

/** Tiempo acumulado: «45 s», «12 min 5 s», «3 h 20 min». */
export function fmtDuration(ms: number | null | undefined): string {
  if (!finite(ms)) return '—';
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total} s`;
  const [mins, secs] = [Math.floor(total / 60), total % 60];
  if (mins < 60) return secs ? `${mins} min ${secs} s` : `${mins} min`;
  const [hours, rest] = [Math.floor(mins / 60), mins % 60];
  return rest ? `${fmtNum(hours, 0)} h ${rest} min` : `${fmtNum(hours, 0)} h`;
}

/** Duración media por turno, a partir de segundos: «4,5 s», «1 min 20 s». */
export function fmtAvg(seconds: number | null | undefined): string {
  if (!finite(seconds)) return '—';
  return seconds < 60 ? `${fmtNum(seconds, seconds < 10 ? 1 : 0)} s` : fmtDuration(seconds * 1000);
}

/** Tokens compactos: «950», «1,25 k», «3,4 M». En español «B» sería un billón: los miles de millones siguen en «M». */
export function fmtTokensCompact(n: number | null | undefined): string {
  if (!finite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000 && getLocale() === 'en') return `${fmtNum(n / 1_000_000_000)} B`;
  if (abs >= 1_000_000) return `${fmtNum(n / 1_000_000)} M`;
  if (abs >= 1_000) return `${fmtNum(n / 1_000)} k`;
  return fmtNum(Math.round(n), 0);
}

/**
 * Variación porcentual respecto al periodo anterior. `null` si no hay base comparable (periodo
 * anterior vacío o «Todo»): la interfaz no inventa una variación.
 */
export function delta(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (!finite(current) || !finite(previous) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/** Variación con signo explícito: «+12,5 %», «−3 %», «0 %». */
export function fmtDelta(d: number | null, digits = MAX): string {
  if (d == null || !Number.isFinite(d)) return '—';
  const text = fmtPct(Math.abs(d), digits);
  const rounded = Math.round(Math.abs(d) * 10 ** digits) / 10 ** digits;
  if (rounded === 0) return fmtPct(0);
  return `${d > 0 ? '+' : '−'}${text}`;
}
