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
  usedPercent: number;
  /** Porcentaje restante, 0–100. */
  remaining: number;
  /** Segundos Unix de la renovación, si el proveedor la informa. */
  resetsAt: number | null;
  windowDurationMins: number | null;
  receivedAt?: number;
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
export function codexWindows(data: unknown): QuotaWindowView[] {
  if (!data || typeof data !== 'object') return [];
  const raw = data as Record<string, unknown>;
  const snap = (raw.rateLimits && typeof raw.rateLimits === 'object' ? raw.rateLimits : raw) as { primary?: CodexWindow | null; secondary?: CodexWindow | null };
  const out: QuotaWindowView[] = [];
  for (const key of ['primary', 'secondary'] as const) {
    const w = snap[key];
    const used = num(w?.usedPercent);
    if (!w || used == null) continue;
    const mins = num(w.windowDurationMins);
    out.push(view(key, windowLabel(mins), used, w.resetsAt, mins));
  }
  return out;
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
    const reason = opts.error ? 'error' : w.incomplete ? 'missing' : w.resetsAt != null && w.resetsAt * 1000 <= opts.now ? 'reset' : w.receivedAt != null && opts.now - w.receivedAt > 10 * 60_000 ? 'aged' : null;
    if (reason) reasons[w.key] = reason;
  }
  const general = windows.filter((w) => w.scope !== 'specific');
  if (!general.length) {
    const state: QuotaState = opts.loading ? 'loading' : opts.error ? 'error' : 'empty';
    return { state, windows, remaining: null, tone: null, ...(Object.keys(reasons).length ? { reasons } : {}) };
  }
  const remaining = Math.min(...general.map((w) => w.remaining));
  const weeklyBlocked = general.some((w) => w.windowDurationMins === 10080 && w.remaining === 0);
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


/** Conserva ventanas acreditadas ante lecturas parciales o eventos de ciclos anteriores. */
export function mergeCodexWindows(previous: QuotaWindowView[], data: unknown, now: number): QuotaWindowView[] {
  const next = new Map(previous.map((w) => [w.windowDurationMins ?? w.key, { ...w, incomplete: true }]));
  for (const w of codexWindows(data)) {
    const key = w.windowDurationMins ?? w.key;
    const old = next.get(key);
    const expired = w.resetsAt != null && w.resetsAt * 1000 <= now;
    if (old && (old.resetsAt != null && (w.resetsAt == null || w.resetsAt < old.resetsAt)
      || (old.remaining === 0 && w.remaining > 0 && (expired || w.resetsAt == null)))) continue;
    next.set(key, { ...w, key: w.windowDurationMins == null ? w.key : String(w.windowDurationMins), receivedAt: now, incomplete: false });
  }
  return [...next.values()]
    .sort((a, b) => (a.windowDurationMins ?? Infinity) - (b.windowDurationMins ?? Infinity));
}

export function quotaBarLabel(w: QuotaWindowView, stale?: string, blocked = false): string {
  return [w.label, tr('{pct} restante', { pct: formatQuotaPercent(w.remaining) }), stale, blocked && tr('Límite alcanzado')].filter(Boolean).join(' · ');
}

export function codexRecoveryConfirmed(data: Record<string, unknown> | null, blockedUntil: number, now: number, providerAccountId: string): boolean {
  if (data?.ordinaryUsageAllowed !== true || data.accountId !== providerAccountId) return false;
  const valid = codexWindows(data).filter((w) => w.remaining > 0 && w.resetsAt != null && w.resetsAt * 1000 > now);
  return valid.some((w) => w.windowDurationMins === 300 && w.resetsAt! > blockedUntil)
    && valid.some((w) => w.windowDurationMins === 10080);
}
