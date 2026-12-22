import { fmt, tr } from '../i18n';

/**
 * Cuotas de los proveedores para los orbes Halo del Dock (1.0.15). Solo normaliza lo que Duovra ya
 * recibe: la instantánea de `rate_limit_event` que deja Claude Code al terminar un turno y la lectura
 * `account/rateLimits/read` (o su notificación `updated`) de Codex App Server. No estima nada: si un
 * proveedor no informa una ventana, no aparece; y toda ventana que informe se muestra, aunque sea nueva.
 */

export interface QuotaWindowView {
  key: string;
  label: string;
  usedPercent: number | null;
  /** Porcentaje restante, 0–100. */
  remaining: number;
  /** Segundos Unix de la renovación, si el proveedor la informa. */
  resetsAt: number | null;
  windowDurationMins: number | null;
  receivedAt?: number;
  exhausted?: { resetsAt: number | null; observed: number; official: boolean };
  incomplete?: boolean;
  /** Ventana de un modelo o servicio concreto: no cuenta para el resumen ni para los anillos. */
  scope?: 'specific';
  /** Modelo, servicio o grupo al que se limita, tal como lo nombra el proveedor. */
  name?: string;
}

export type QuotaTone = 'ok' | 'warn' | 'low';
/** `empty`: sin datos · `stale`: alguna ventana ya se renovó desde la lectura · `error`: la consulta falló. */
export type QuotaState = 'loading' | 'empty' | 'error' | 'stale' | 'fresh';

export interface QuotaSummary {
  state: QuotaState;
  windows: QuotaWindowView[];
  /** Restante de la ventana más restrictiva; `null` sin ventanas. */
  remaining: number | null;
  tone: QuotaTone | null;
  weeklyBlocked?: boolean;
  reasons?: Record<string, 'aged' | 'reset' | 'error' | 'missing'>;
}

export function quotaReadingLabel(summary: QuotaSummary, key?: string): string {
  const reasons = new Set(key ? [summary.reasons?.[key]] : Object.values(summary.reasons ?? {}));
  return [reasons.has('missing') && tr('Datos no disponibles'), reasons.has('error') && tr('Consulta fallida'), reasons.has('reset') && tr('Fecha de renovación alcanzada'), reasons.has('aged') && tr('Lectura desactualizada')].filter(Boolean).join(' · ')
    || (!key && summary.state === 'error' ? tr('Consulta fallida') : !key && summary.state === 'empty' ? tr('Datos no disponibles') : '');
}

const clamp = (n: number) => Math.max(0, Math.min(100, n));

/** Una decimal cuando hace falta; solo se redondea la presentación, nunca el dato recibido. */
export const formatQuotaPercent = (n: number) => `${fmt.number(n, { maximumFractionDigits: 1 })} %`;

/** Redondea una vez y deriva el complemento en décimas para que ambos sumen siempre 100 %. */
export function quotaPercentLabels(remaining: number) {
  const tenths = Math.round(clamp(remaining) * 10);
  return { remaining: formatQuotaPercent(tenths / 10), used: formatQuotaPercent((1000 - tenths) / 10) };
}

/** Mismos umbrales que las barras de Ajustes: ≥ 90 % usado es rojo y ≥ 70 % ámbar. */
export function quotaTone(remaining: number): QuotaTone {
  if (remaining <= 10) return 'low';
  if (remaining <= 30) return 'warn';
  return 'ok';
}

export function windowLabel(mins: number | null) {
  if (!mins) return tr('Ventana');
  if (mins % 1440 === 0 && mins > 1440) return tr('Ventana de {n} días', { n: mins / 1440 });
  if (mins % 60 === 0) return tr('Ventana de {n} h', { n: mins / 60 });
  return tr('Ventana de {n} min', { n: mins });
}

const ACRONYM = /^(?:ai|api|cli|gpt|ide|mcp|oauth|oss|sdk)$/i;

/** Nombre legible de un identificador del proveedor: `model_x` → «Model X», `fable_5_2` → «Fable 5.2». */
export function readableId(id: string): string {
  return id.split(/[_\-\s]+/).filter(Boolean)
    .map((word) => (/^oauth$/i.test(word) ? 'OAuth' : ACRONYM.test(word) ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
    .join(' ')
    .replace(/\b(\d{1,2}) (?=\d{1,2}\b)/g, '$1.')
    .replace(/\bGPT (?=\d)/g, 'GPT-');
}

const SERVICE: Record<string, () => string> = {
  oauth_apps: () => tr('Apps OAuth'),
  overage: () => tr('Uso adicional'),
  overage_included: () => tr('Uso adicional incluido'),
  'Claude and GPT': () => tr('Claude y GPT'),
};
/** Los nombres con mayúsculas ya vienen escritos por el proveedor; el resto son identificadores. */
const displayName = (name: string) => SERVICE[name]?.() ?? (/[A-Z]/.test(name) ? name : readableId(name));
const withName = (base: string, name?: string) => (name ? `${base} · ${displayName(name)}` : base);

/** Etiqueta en el idioma actual de una ventana guardada con otro. */
export const relabelWindow = (w: QuotaWindowView): QuotaWindowView => ({ ...w, label: withName(windowLabel(w.windowDurationMins), w.name) });

/** «Fable · 7 días»: el nombre delante y la duración corta, para la lista de límites específicos. */
export function compactLabel(w: QuotaWindowView): string {
  const mins = w.windowDurationMins;
  const time = !mins ? '' : mins % 1440 === 0 && mins > 1440 ? tr('{n} días', { n: mins / 1440 }) : mins % 60 === 0 ? `${mins / 60} h` : `${mins} min`;
  // Espacio duro: «7 días» no se parte entre dos líneas.
  return w.name ? [displayName(w.name), time.replace(' ', '\u00a0')].filter(Boolean).join(' · ') : w.label;
}

const COUNT: Record<string, number> = { one: 1, three: 3, five: 5, seven: 7, fourteen: 14, thirty: 30 };
/** `seven_day_fable` → 7 días y `fable`. Sin duración reconocible, solo el nombre. */
function claudeWindowKey(key: string): { mins: number | null; name?: string } {
  const [, count, unit, name] = /^([a-z]+|\d+)_(hour|day)s?(?:_(.+))?$/.exec(key) ?? [];
  const n = COUNT[count] ?? Number(count);
  return n > 0 ? { mins: n * (unit === 'day' ? 1440 : 60), name } : { mins: null, name: key };
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function view(key: string, label: string, used: number, resetsAt: unknown, mins: number | null): QuotaWindowView {
  const usedPercent = clamp(used);
  return { key, label, usedPercent, remaining: clamp(100 - usedPercent), resetsAt: num(resetsAt), windowDurationMins: mins };
}

export interface ClaudeSnapshot {
  accountId: string | null;
  accountLabel: string | null;
  receivedAt: number;
  status?: string | null;
  windows: Record<string, { receivedAt?: number; usedPercent: number; resetsAt: number | null; status?: string | null; /** Nombre que da el proveedor al modelo o servicio. */ label?: string | null }>;
}

const CLAUDE_GENERAL = ['five_hour', 'seven_day'];

/** Todas las ventanas de la instantánea de Claude Code: primero las generales (5 h y 7 días) y después las específicas. */
export function claudeWindows(snapshot: ClaudeSnapshot | null | undefined): QuotaWindowView[] {
  if (!snapshot?.windows) return [];
  const out: QuotaWindowView[] = [];
  for (const [key, w] of Object.entries(snapshot.windows)) {
    const used = num(w?.usedPercent);
    if (used == null) continue;
    const parsed = claudeWindowKey(key);
    const name = w.label || parsed.name;
    const label = parsed.mins == null && name ? displayName(name) : withName(windowLabel(parsed.mins), name);
    out.push({ ...view(key, label, used, w.resetsAt, parsed.mins), receivedAt: w.receivedAt ?? snapshot.receivedAt, ...(CLAUDE_GENERAL.includes(key) ? {} : { scope: 'specific' as const, name }) });
  }
  const rank = (w: QuotaWindowView) => (w.scope ? CLAUDE_GENERAL.length : CLAUDE_GENERAL.indexOf(w.key));
  return out.sort((a, b) => rank(a) - rank(b));
}

interface CodexWindow { usedPercent?: unknown; windowDurationMins?: unknown; resetsAt?: unknown }
interface CodexSnapshot { limitId?: unknown; limitName?: unknown; primary?: CodexWindow | null; secondary?: CodexWindow | null }

const record = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const codexSnapshot = (data: unknown) => (record(record(data)?.rateLimits) ?? record(data) ?? {}) as CodexSnapshot;
/** Identificador del límite general: el de `rateLimits` o, si no lo informa, `codex`. */
const codexMainLimit = (data: unknown) => text(codexSnapshot(data).limitId) ?? 'codex';

/** Acepta la respuesta de `account/rateLimits/read` y la notificación `updated` (ambas `{ rateLimits }`). */
export function codexWindows(data: unknown, strict = false): QuotaWindowView[] {
  const snap = codexSnapshot(data);
  const out: QuotaWindowView[] = [];
  for (const key of ['primary', 'secondary'] as const) {
    const w = snap[key];
    const used = num(w?.usedPercent);
    if (!w || used == null || strict && (used < 0 || used > 100 || !Number.isSafeInteger(w.resetsAt))) continue;
    const mins = num(w.windowDurationMins);
    out.push(view(key, windowLabel(mins), used, w.resetsAt, mins));
  }
  return out;
}

/**
 * Límites propios de algunos modelos (`rateLimitsByLimitId`), sin repetir el general, que ya llega en
 * `rateLimits`. Las versiones de Codex que no envían el campo no tienen ninguno.
 */
export function codexLimitWindows(data: unknown): QuotaWindowView[] {
  const main = codexMainLimit(data);
  return Object.entries(record(record(data)?.rateLimitsByLimitId) ?? {}).flatMap(([id, raw]) => {
    const limit = record(raw) as CodexSnapshot | null;
    if (!limit || id === main || limit.limitId === main) return [];
    return codexWindows(limit).map((w) => relabelWindow({ ...w, key: `${id}:${w.windowDurationMins ?? w.key}`, scope: 'specific', name: text(limit.limitName) ?? id }));
  });
}

/** Notificación `updated`: si trata de un límite distinto del general, lo presenta como `rateLimitsByLimitId`. */
export function codexEvent(event: unknown, reading: unknown): unknown {
  const limit = codexSnapshot(event);
  const id = text(limit.limitId);
  return !id || id === codexMainLimit(reading) ? event : { rateLimitsByLimitId: { [id]: limit } };
}

interface GoogleWindow { id?: unknown; windowDurationMins?: unknown; remainingPercent?: unknown; resetsAt?: unknown }
interface GoogleGroup { name?: unknown; general?: unknown; windows?: GoogleWindow[] }

/**
 * Lectura normalizada de `agy usage --json` (backend `google::normalize_usage`). El grupo de modelos
 * Gemini alimenta los anillos (5 h y semanal); los modelos de terceros de Antigravity (Claude y GPT)
 * se muestran como ventanas específicas con el nombre de su grupo, para no confundirlas con las de Claude Code.
 */
export function googleWindows(data: unknown): QuotaWindowView[] {
  if (!data || typeof data !== 'object') return [];
  const raw = data as { groups?: GoogleGroup[]; receivedAt?: unknown };
  const receivedAt = num(raw.receivedAt) ?? undefined;
  const out: QuotaWindowView[] = [];
  for (const g of Array.isArray(raw.groups) ? raw.groups : []) {
    const general = g.general === true;
    const name = (text(g.name) ?? '').replace(/\s+models?$/i, '');
    for (const w of Array.isArray(g.windows) ? g.windows : []) {
      const remaining = num(w.remainingPercent);
      const mins = num(w.windowDurationMins);
      if (remaining == null || remaining < 0 || remaining > 100) continue;
      // Google muestra porcentajes enteros en esfera, tarjeta y tooltip.
      const roundedRemaining = Math.round(clamp(remaining));
      const base = mins === 300 ? tr('Ventana de 5 h') : mins === 10080 ? tr('Ventana semanal') : windowLabel(mins);
      const key = typeof w.id === 'string' && w.id ? w.id : `${name}-${mins}`;
      out.push({
        ...view(key, general ? base : withName(base, name), 100 - roundedRemaining, w.resetsAt, mins),
        receivedAt, name,
        ...(general ? {} : { scope: 'specific' as const }),
      });
    }
  }
  // Ventana corta antes que la semanal, y las generales antes que las específicas.
  return out.sort((a, b) => Number(!!a.scope) - Number(!!b.scope) || (a.windowDurationMins ?? 0) - (b.windowDurationMins ?? 0));
}

/** Detalles de plan y créditos que Codex devuelve junto a las ventanas. */
export function codexPlan(data: unknown): { planType?: string; credits?: { hasCredits: boolean; balance?: string } } {
  const raw = (data && typeof data === 'object' ? (data as Record<string, unknown>).rateLimits ?? data : null) as Record<string, unknown> | null;
  if (!raw) return {};
  return {
    planType: typeof raw.planType === 'string' ? raw.planType : undefined,
    credits: raw.credits && typeof raw.credits === 'object' ? raw.credits as { hasCredits: boolean; balance?: string } : undefined,
  };
}

export function summarize(windows: QuotaWindowView[], opts: { loading?: boolean; error?: boolean; now: number }): QuotaSummary {
  const reasons: NonNullable<QuotaSummary['reasons']> = {};
  for (const w of windows) {
    const reset = w.exhausted?.resetsAt ?? w.resetsAt;
    const reason = opts.error ? 'error' : w.incomplete ? 'missing' : reset != null && reset * 1000 <= opts.now ? 'reset' : w.receivedAt != null && opts.now - w.receivedAt > 10 * 60_000 ? 'aged' : null;
    if (reason) reasons[w.key] = reason;
  }
  const general = windows.filter((w) => w.scope !== 'specific');
  if (!general.length) {
    const state: QuotaState = opts.loading ? 'loading' : opts.error ? 'error' : 'empty';
    return { state, windows, remaining: null, tone: null, ...(Object.keys(reasons).length ? { reasons } : {}) };
  }
  const remaining = Math.min(...general.map((w) => w.remaining));
  // Agotada una ventana larga (semanal o los 30 días del plan gratuito de Codex) no queda uso general.
  const long = general.filter((w) => (w.windowDurationMins ?? 0) >= 10080 && w.remaining === 0);
  const weeklyBlocked = long.length > 0;
  // Con una lectura oficial completa, si no hay ventana de 5 h es que el plan no la tiene.
  if (long.some((w) => w.windowDurationMins === 10080 && !w.exhausted?.official) && !general.some(w => w.windowDurationMins === 300)) {
    const key = 'unmeasured-five-hour';
    windows = [{ key, label: windowLabel(300), windowDurationMins: 300, resetsAt: null, usedPercent: null, remaining: 0, incomplete: true }, ...windows];
    reasons[key] = 'missing';
  }
  const stale = windows.some((w) => w.scope !== 'specific' && reasons[w.key]);
  return { state: stale ? 'stale' : 'fresh', windows, remaining, tone: quotaTone(remaining), weeklyBlocked, reasons };
}

/** Eventos de cuentas o ventanas distintas no se pisan aunque lleguen fuera de orden. */
export function mergeClaudeSnapshots(current: unknown, incoming: unknown): Record<string, ClaudeSnapshot> {
  const out = { ...(current && typeof current === 'object' ? current as Record<string, ClaudeSnapshot> : {}) };
  if (!incoming || typeof incoming !== 'object') return out;
  for (const [account, next] of Object.entries(incoming as Record<string, ClaudeSnapshot>)) {
    if (!next?.windows || typeof next.receivedAt !== 'number') continue;
    const old = out[account];
    const windows = { ...old?.windows };
    for (const [key, w] of Object.entries(next.windows)) if (w && num(w.usedPercent) != null && (!windows[key] || (
      (w.receivedAt ?? next.receivedAt) >= (windows[key].receivedAt ?? old?.receivedAt ?? 0)
      && (windows[key].resetsAt == null || w.resetsAt != null && w.resetsAt >= windows[key].resetsAt)
      && !(windows[key].usedPercent >= 100 && w.usedPercent < 100 && (w.receivedAt ?? next.receivedAt) <= (windows[key].receivedAt ?? old?.receivedAt ?? 0))
    ))) windows[key] = w;
    // Una ventana específica ya renovada que el proveedor deja de informar no se queda para siempre.
    if (old && next.receivedAt > old.receivedAt) for (const [key, w] of Object.entries(windows)) {
      if (!CLAUDE_GENERAL.includes(key) && !next.windows[key] && (w.resetsAt == null || w.resetsAt * 1000 <= next.receivedAt)) delete windows[key];
    }
    out[account] = { ...(!old || next.receivedAt >= old.receivedAt ? next : old), windows };
  }
  return out;
}


/** Conserva la evidencia de agotamiento separada del último porcentaje medido. */
export function mergeCodexWindows(
  previous: QuotaWindowView[], data: unknown, now: number,
  source: { official: boolean; observed: number; partial?: boolean } = { official: true, observed: now },
): QuotaWindowView[] {
  const ordinaryAllowed = source.official && (data as Record<string, unknown> | null)?.ordinaryUsageAllowed === true;
  const next = new Map(previous.filter((w) => w.scope !== 'specific').map((w) => [w.windowDurationMins ?? w.key, { ...w, incomplete: source.partial ? w.incomplete : true }]));
  for (const w of codexWindows(data)) {
    const key = w.windowDurationMins ?? w.key;
    const old = next.get(key);
    const exhausted = old?.exhausted;
    if (old?.resetsAt != null && (w.resetsAt == null || w.resetsAt < old.resetsAt)) continue;
    const canRecover = exhausted && ordinaryAllowed && w.remaining > 0 && w.resetsAt != null && w.resetsAt * 1000 > now
      && (exhausted.resetsAt == null || w.resetsAt > exhausted.resetsAt
        || w.resetsAt === exhausted.resetsAt && source.observed > exhausted.observed);
    // Repetir una notificación del mismo agotamiento no cambia la vigencia de su evidencia.
    const evidence = canRecover ? undefined : w.remaining === 0 && (!exhausted || exhausted.resetsAt !== w.resetsAt || source.official && !exhausted.official)
      ? { resetsAt: w.resetsAt, observed: source.observed, official: source.official } : exhausted;
    if (source.partial && old && old.usedPercent === w.usedPercent && old.resetsAt === w.resetsAt && old.exhausted === evidence) continue;
    next.set(key, {
      ...w, key: w.windowDurationMins == null ? w.key : String(w.windowDurationMins),
      remaining: evidence ? 0 : w.remaining, receivedAt: now, incomplete: false, exhausted: evidence,
    });
  }
  // Una lectura completa describe todas las ventanas del plan: las que faltan ya no existen.
  if (source.official && completeCodexReading(data as Record<string, unknown>, now)) {
    const reported = new Set(codexWindows(data).map((w) => w.windowDurationMins ?? w.key));
    for (const [key, w] of next) if (!reported.has(key) && (ordinaryAllowed || !w.exhausted)) next.delete(key);
  }
  const byDuration = (a: QuotaWindowView, b: QuotaWindowView) => (a.windowDurationMins ?? Infinity) - (b.windowDurationMins ?? Infinity);
  return [...[...next.values()].sort(byDuration), ...mergeCodexLimits(previous, data, now, source.partial)];
}

/** Los límites por modelo se sustituyen con cada lectura; una notificación solo actualiza los que trae. */
function mergeCodexLimits(previous: QuotaWindowView[], data: unknown, now: number, partial?: boolean): QuotaWindowView[] {
  const next = new Map(partial ? previous.filter((w) => w.scope === 'specific').map((w) => [w.key, w]) : []);
  const id = (w: QuotaWindowView) => w.key.slice(0, w.key.lastIndexOf(':'));
  for (const w of codexLimitWindows(data)) {
    const old = next.get(w.key);
    if (old?.resetsAt != null && (w.resetsAt == null || w.resetsAt < old.resetsAt)) continue;
    // Las notificaciones pueden omitir el nombre: se conserva el de la lectura.
    const name = w.name === id(w) ? old?.name ?? w.name : w.name;
    next.set(w.key, { ...relabelWindow({ ...w, name }), receivedAt: now });
  }
  return [...next.values()];
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** ¿Afecta la ventana a alguno de esos identificadores? Las generales sin nombre afectan a todos. */
function windowApplies(w: QuotaWindowView, models: string[]): boolean {
  if (!w.name) return w.scope !== 'specific';
  return w.name.split(/\s+and\s+|[,&/]/i).map(slug).filter(Boolean).some((name) => {
    // `opus` cubre toda la familia; `opus-5` no es `opus-5-6`, pero sí `opus-5-20260401`.
    const re = new RegExp(`(?:^|-)${name}${/\d$/.test(name) ? '(?!-\\d{1,2}(?:-|$))' : ''}(?:-|$)`);
    return models.some((model) => re.test(slug(model)));
  });
}

/**
 * Ventana agotada que impide usar ese modelo (alias e identificador real): primero las generales, y
 * entre varias la que más tarda en renovarse, que es la que de verdad manda.
 */
export function exhaustedWindowFor(windows: QuotaWindowView[], models: string[]): QuotaWindowView | undefined {
  const reset = (w: QuotaWindowView) => w.exhausted?.resetsAt ?? w.resetsAt ?? Infinity;
  return windows.filter((w) => w.remaining === 0 && windowApplies(w, models))
    .sort((a, b) => Number(!!a.scope) - Number(!!b.scope) || reset(b) - reset(a))[0];
}

export function quotaBarLabel(w: QuotaWindowView, stale?: string, blocked = false): string {
  const remaining = blocked ? 0 : w.remaining;
  return [w.label, tr('{pct} restante', { pct: formatQuotaPercent(remaining) }), stale, blocked && tr('Límite alcanzado')].filter(Boolean).join(' · ');
}

/** Ventanas generales informadas (no nulas) si todas son legibles y siguen vigentes; vacío en otro caso. */
function currentCodexWindows(data: Record<string, unknown>, now: number): QuotaWindowView[] {
  const limits = codexSnapshot(data);
  const windows = codexWindows(data, true);
  const reported = [limits.primary, limits.secondary].filter((w) => w != null).length;
  return windows.length === reported && windows.every((w) => w.resetsAt != null && w.resetsAt * 1000 > now) ? windows : [];
}

/** Lectura con identidad y al menos una ventana. Cada plan tiene las suyas: el gratuito, solo una de 30 días. */
export function completeCodexReading(data: Record<string, unknown>, now: number): boolean {
  if (typeof data.accountId !== 'string' || !data.accountId || typeof data.ordinaryUsageAllowed !== 'boolean') return false;
  return currentCodexWindows(data, now).length > 0;
}

export function olderCodexCycle(data: Record<string, unknown>, previous: QuotaWindowView[]): boolean {
  return codexWindows(data).some(w => previous.some(old => old.windowDurationMins === w.windowDurationMins
    && old.resetsAt != null && w.resetsAt != null && w.resetsAt < old.resetsAt));
}

export function codexRecoveryConfirmed(data: Record<string, unknown> | null, blockedUntil: number, now: number, providerAccountId: string): boolean {
  if (data?.ordinaryUsageAllowed !== true || data.accountId !== providerAccountId) return false;
  const windows = currentCodexWindows(data, now);
  return windows.length > 0 && windows.every((w) => w.remaining > 0 && w.resetsAt! > blockedUntil);
}
