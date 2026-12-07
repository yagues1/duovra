import { fmt, tr } from '../i18n';

/**
 * Cuotas de los proveedores para los orbes Halo del Dock (1.0.15). Solo normaliza lo que Duovra ya
 * recibe: la instantánea de `rate_limit_event` que deja Claude Code al terminar un turno y la lectura
 * `account/rateLimits/read` (o su notificación `updated`) de Codex App Server. No estima nada: si un
 * proveedor no informa una ventana, no aparece.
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
  scope?: 'specific';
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
  if (mins % 1440 === 0) return tr('Ventana de {n} días', { n: mins / 1440 });
  if (mins % 60 === 0) return tr('Ventana de {n} h', { n: mins / 60 });
  return tr('Ventana de {n} min', { n: mins });
}

const CLAUDE_WINDOW: Record<string, { label: () => string; mins: number | null }> = {
  five_hour: { label: () => tr('Ventana de 5 h'), mins: 300 },
  seven_day: { label: () => tr('Ventana de 7 días'), mins: 10080 },
  seven_day_opus: { label: () => tr('Ventana de 7 días · Opus'), mins: 10080 },
  seven_day_sonnet: { label: () => tr('Ventana de 7 días · Sonnet'), mins: 10080 },
};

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
  windows: Record<string, { receivedAt?: number; usedPercent: number; resetsAt: number | null; status?: string | null }>;
}

/** Ventanas de la instantánea de Claude Code, en el orden en que llegan (5 h antes que 7 días). */
export function claudeWindows(snapshot: ClaudeSnapshot | null | undefined): QuotaWindowView[] {
  if (!snapshot?.windows) return [];
  const out: QuotaWindowView[] = [];
  for (const [key, w] of Object.entries(snapshot.windows)) {
    const used = num(w?.usedPercent);
    if (used == null) continue;
    const known = CLAUDE_WINDOW[key];
    out.push({ ...view(key, known ? known.label() : key, used, w.resetsAt, known?.mins ?? null), receivedAt: w.receivedAt ?? snapshot.receivedAt, ...(key !== 'five_hour' && key !== 'seven_day' ? { scope: 'specific' as const } : {}) });
  }
  return out;
}

interface CodexWindow { usedPercent?: unknown; windowDurationMins?: unknown; resetsAt?: unknown }

/** Acepta la respuesta de `account/rateLimits/read` y la notificación `updated` (ambas `{ rateLimits }`). */
export function codexWindows(data: unknown, strict = false): QuotaWindowView[] {
  if (!data || typeof data !== 'object') return [];
  const raw = data as Record<string, unknown>;
  const snap = (raw.rateLimits && typeof raw.rateLimits === 'object' ? raw.rateLimits : raw) as { primary?: CodexWindow | null; secondary?: CodexWindow | null };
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

interface GoogleWindow { id?: unknown; windowDurationMins?: unknown; remainingPercent?: unknown; resetsAt?: unknown }
interface GoogleGroup { name?: unknown; general?: unknown; windows?: GoogleWindow[] }

/**
 * Lectura normalizada de `agy usage --json` (backend `google::normalize_usage`). El grupo de modelos
 * Gemini alimenta los anillos (5 h y semanal); los modelos de terceros de Antigravity (Claude y GPT)
 * se muestran como ventanas específicas, igual que las ventanas por modelo de Claude.
 */
export function googleWindows(data: unknown): QuotaWindowView[] {
  if (!data || typeof data !== 'object') return [];
  const raw = data as { groups?: GoogleGroup[]; receivedAt?: unknown };
  const receivedAt = num(raw.receivedAt) ?? undefined;
  const out: QuotaWindowView[] = [];
  for (const g of Array.isArray(raw.groups) ? raw.groups : []) {
    const general = g.general === true;
    const name = typeof g.name === 'string' ? g.name : '';
    for (const w of Array.isArray(g.windows) ? g.windows : []) {
      const remaining = num(w.remainingPercent);
      const mins = num(w.windowDurationMins);
      if (remaining == null || remaining < 0 || remaining > 100) continue;
      // Google muestra porcentajes enteros en esfera, tarjeta y tooltip.
      const roundedRemaining = Math.round(clamp(remaining));
      const base = mins === 300 ? tr('Ventana de 5 h') : mins === 10080 ? tr('Ventana semanal') : windowLabel(mins);
      const key = typeof w.id === 'string' && w.id ? w.id : `${name}-${mins}`;
      out.push({
        ...view(key, general ? base : `${base} · ${name}`, 100 - roundedRemaining, w.resetsAt, mins),
        receivedAt,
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
  const weeklyBlocked = general.some((w) => w.windowDurationMins === 10080 && w.remaining === 0);
  if (weeklyBlocked && !general.some(w => w.windowDurationMins === 300)) {
    const key = 'unmeasured-five-hour';
    windows = [{ key, label: windowLabel(300), windowDurationMins: 300, resetsAt: null, usedPercent: null, remaining: 0, incomplete: true }, ...windows];
    reasons[key] = 'missing';
  }
  return { state: Object.keys(reasons).length ? 'stale' : 'fresh', windows, remaining, tone: quotaTone(remaining), weeklyBlocked, reasons };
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
  const next = new Map(previous.map((w) => [w.windowDurationMins ?? w.key, { ...w, incomplete: source.partial ? w.incomplete : true }]));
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
  return [...next.values()]
    .sort((a, b) => (a.windowDurationMins ?? Infinity) - (b.windowDurationMins ?? Infinity));
}

export function quotaBarLabel(w: QuotaWindowView, stale?: string, blocked = false): string {
  const remaining = blocked ? 0 : w.remaining;
  return [w.label, tr('{pct} restante', { pct: formatQuotaPercent(remaining) }), stale, blocked && tr('Límite alcanzado')].filter(Boolean).join(' · ');
}

export function completeCodexReading(data: Record<string, unknown>, now: number): boolean {
  if (typeof data.accountId !== 'string' || !data.accountId || typeof data.ordinaryUsageAllowed !== 'boolean') return false;
  const windows = codexWindows(data, true);
  return [300, 10080].every(mins => windows.some(w => w.windowDurationMins === mins && w.resetsAt != null && w.resetsAt * 1000 > now));
}

export function olderCodexCycle(data: Record<string, unknown>, previous: QuotaWindowView[]): boolean {
  return codexWindows(data).some(w => previous.some(old => old.windowDurationMins === w.windowDurationMins
    && old.resetsAt != null && w.resetsAt != null && w.resetsAt < old.resetsAt));
}

export function codexRecoveryConfirmed(data: Record<string, unknown> | null, blockedUntil: number, now: number, providerAccountId: string): boolean {
  if (data?.ordinaryUsageAllowed !== true || data.accountId !== providerAccountId) return false;
  const valid = codexWindows(data, true).filter((w) => w.remaining > 0 && w.resetsAt != null && w.resetsAt * 1000 > now);
  return valid.some((w) => w.windowDurationMins === 300 && w.resetsAt! > blockedUntil)
    && valid.some((w) => w.windowDurationMins === 10080);
}
