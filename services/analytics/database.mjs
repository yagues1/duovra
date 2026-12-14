import {
  ACTIVATION_STEPS, CLI_COMBOS, HISTOGRAM_EDGES, INSTALL_AGE_BUCKETS, KEY_FEATURES, MAX_SAMPLE,
  MEASURES, PROVIDERS, RECEIPT_DAYS, REJECTION_REASONS, batchProblem, canonicalBatch,
  classifyModelProvider, compareVersions, dayAt, earliestDay, normalizeModelKey
} from "./contract.mjs";

/**
 * Tope diario de filas y lotes aceptados. Protege la cuota de D1 (plan gratuito: 100 000 filas escritas al día
 * para toda la cuenta). Coste medido: 1 escritura por fila, 5 por lote y 3 al borrar su recibo, así que el peor
 * día cuesta 50 000 + 8 × 3000 = 74 000 y deja margen para los rechazos y el resto de bases.
 */
export const MAX_DAILY_EVENTS = 50_000;
export const MAX_DAILY_BATCHES = 3000;
/** Tope de rechazos contados por hora, entre todos los motivos: un abuso no puede agotar las escrituras de D1. */
export const MAX_HOURLY_REJECTIONS = 200;
export class IngestCapacityError extends Error {}

export function budgetLimits(env) {
  const limit = (value, maximum) => {
    if (value === undefined) return maximum;
    if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value) || Number(value) > maximum) throw new Error("invalid capacity configuration");
    return Number(value);
  };
  return { events: limit(env.MAX_DAILY_EVENTS, MAX_DAILY_EVENTS), batches: limit(env.MAX_DAILY_BATCHES, MAX_DAILY_BATCHES) };
}

const TOTALS_KEY = "day, version, channel, platform, scope, metric, category";
const BINS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const DAY_MS = 86_400_000;

function hourUtcAt(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 13);
}

/**
 * Suma el lote a los totales diarios en una sola transacción. Solo queda un recibo (UUID aleatorio del
 * lote, hash y día de recepción) para deduplicar sus reintentos; el contenido se funde con el de los
 * demás lotes y no se guarda por separado. Devuelve false si el UUID ya existía con otro contenido.
 */
export async function ingest(db, body, now = Date.now(), limits = budgetLimits({})) {
  if (batchProblem(body, now) !== null) throw new TypeError("invalid batch");
  const channel = body.channel ?? "release";
  const platform = body.platform ?? "unknown";
  const resolvedEvents = body.events.map(e => ({
    ...e,
    key: e.metric === "models" ? normalizeModelKey(e.key, e.provider ?? null) : e.key
  }));
  const normalized = canonicalBatch(body);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized)));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  const nonce = crypto.randomUUID();
  const received = dayAt(now);
  const acceptedAt = new Date(now).toISOString();
  const counts = BINS.map(i => `COALESCE(json_extract(e.value, '$.counts[${i}]'), 0)`).join(", ");
  const result = await db.batch([
    db.prepare(`INSERT INTO analytics_receipts (batch_id, payload_hash, received_day, receipt_nonce)
      SELECT ?, ?, ?, ?
      WHERE COALESCE((SELECT events FROM telemetry_budget WHERE day = ?), 0) + ? <= ?
        AND COALESCE((SELECT batches FROM telemetry_budget WHERE day = ?), 0) < ?
      ON CONFLICT(batch_id) DO NOTHING`)
      .bind(body.batchId, hash, received, nonce, received, resolvedEvents.length, limits.events, received, limits.batches),
    db.prepare(`INSERT INTO analytics_totals (day, version, channel, platform, scope, metric, category, value, reports, ${BINS.map(i => "c" + i).join(", ")})
      SELECT json_extract(e.value, '$.day'), ?, ?, ?, ?, json_extract(e.value, '$.metric'), json_extract(e.value, '$.key'),
             COALESCE(json_extract(e.value, '$.value'), 0), 1, ${counts}
      FROM analytics_receipts r CROSS JOIN json_each(?) e
      WHERE r.batch_id = ? AND r.receipt_nonce = ?
      ON CONFLICT(day, version, channel, platform, scope, metric, category) DO UPDATE SET value = value + excluded.value,
        reports = reports + 1, ${BINS.map(i => `c${i} = c${i} + excluded.c${i}`).join(", ")}`)
      .bind(body.version, channel, platform, body.scope, JSON.stringify(resolvedEvents), body.batchId, nonce),
    db.prepare(`INSERT INTO telemetry_budget(day, events, batches)
      SELECT ?, ?, 1 FROM analytics_receipts WHERE batch_id = ? AND receipt_nonce = ?
      ON CONFLICT(day) DO UPDATE SET events = telemetry_budget.events + excluded.events, batches = telemetry_budget.batches + 1`)
      .bind(received, resolvedEvents.length, body.batchId, nonce),
    db.prepare(`INSERT INTO ingest_meta (id, last_accepted_at, last_accepted_version, last_accepted_channel)
      SELECT 1, ?, ?, ? FROM analytics_receipts WHERE batch_id = ? AND receipt_nonce = ?
      ON CONFLICT(id) DO UPDATE SET last_accepted_at = excluded.last_accepted_at,
        last_accepted_version = excluded.last_accepted_version,
        last_accepted_channel = excluded.last_accepted_channel`)
      .bind(acceptedAt, body.version, channel, body.batchId, nonce),
    db.prepare("SELECT payload_hash FROM analytics_receipts WHERE batch_id = ?").bind(body.batchId)
  ]);
  if (result.length !== 5 || result.some(row => !row.success)) throw new Error("ingest failed");
  const saved = result[4].results?.[0];
  if (!saved) throw new IngestCapacityError("daily capacity");
  return saved.payload_hash === hash;
}

/** Registra un rechazo 4xx en `ingest_rejections` por motivo cerrado (sin IP ni payload). */
export async function recordRejection(db, reason, now = Date.now()) {
  if (!db || !REJECTION_REASONS.includes(reason)) return;
  try {
    await db.batch([
      db.prepare(`INSERT INTO ingest_rejections (day, hour_utc, reason, count)
        SELECT ?, ?, ?, 1
        WHERE (SELECT COALESCE(SUM(count), 0) FROM ingest_rejections WHERE day = ? AND hour_utc = ?) < ${MAX_HOURLY_REJECTIONS}
        ON CONFLICT(day, hour_utc, reason) DO UPDATE SET count = count + 1`)
        .bind(dayAt(now), hourUtcAt(now), reason, dayAt(now), hourUtcAt(now))
    ]);
  } catch {
    // Nunca impide devolver la respuesta 4xx al cliente ni filtra errores SQL.
  }
}

/** Meta-salud de ingesta: último evento aceptado y rechazos 4xx en las últimas 24 h y 7 d. */
export async function readIngestHealth(db, now = Date.now()) {
  const cutoff24h = hourUtcAt(now - 24 * 3600 * 1000);
  const cutoff7d = dayAt(now, -6);
  try {
    const result = await db.batch([
      db.prepare("SELECT last_accepted_at, last_accepted_version, last_accepted_channel FROM ingest_meta WHERE id = 1").bind(),
      db.prepare("SELECT reason, SUM(count) AS count FROM ingest_rejections WHERE hour_utc >= ? GROUP BY reason ORDER BY count DESC, reason ASC").bind(cutoff24h),
      db.prepare("SELECT reason, SUM(count) AS count FROM ingest_rejections WHERE day >= ? GROUP BY reason ORDER BY count DESC, reason ASC").bind(cutoff7d)
    ]);
    const meta = result[0]?.results?.[0] ?? null;
    const by24h = (result[1]?.results ?? []).map(r => ({ reason: r.reason, count: Number(r.count) || 0 }));
    const by7d = (result[2]?.results ?? []).map(r => ({ reason: r.reason, count: Number(r.count) || 0 }));
    return {
      storeOk: true,
      lastAcceptedAt: meta?.last_accepted_at ?? null,
      lastAcceptedVersion: meta?.last_accepted_version ?? null,
      lastAcceptedChannel: meta?.last_accepted_channel ?? null,
      rejections24h: by24h.reduce((s, r) => s + r.count, 0),
      rejections7d: by7d.reduce((s, r) => s + r.count, 0),
      rejectionsByReason24h: by24h,
      rejectionsByReason7d: by7d
    };
  } catch {
    return {
      storeOk: false,
      lastAcceptedAt: null,
      lastAcceptedVersion: null,
      lastAcceptedChannel: null,
      rejections24h: 0,
      rejections7d: 0,
      rejectionsByReason24h: [],
      rejectionsByReason7d: []
    };
  }
}

export async function purge(db, now = Date.now()) {
  const cutoff = earliestDay(now);
  const receiptCutoff = dayAt(now, -RECEIPT_DAYS);
  const snapshotCutoff = dayAt(now, -90);
  const result = await db.batch([
    db.prepare(`DELETE FROM analytics_totals WHERE (${TOTALS_KEY}) IN (SELECT ${TOTALS_KEY} FROM analytics_totals WHERE day < ? ORDER BY day LIMIT 1000)`).bind(cutoff),
    db.prepare("DELETE FROM analytics_receipts WHERE rowid IN (SELECT rowid FROM analytics_receipts WHERE received_day < ? ORDER BY received_day LIMIT 1000)")
      .bind(receiptCutoff),
    db.prepare("DELETE FROM telemetry_budget WHERE day < ?").bind(receiptCutoff)
  ]);
  if (result.length !== 3 || result.some(row => !row.success)) throw new Error("retention failed");
  try {
    await db.batch([
      db.prepare("DELETE FROM ingest_rejections WHERE day < ?").bind(receiptCutoff),
      db.prepare("DELETE FROM github_download_snapshots WHERE day < ?").bind(snapshotCutoff)
    ]);
  } catch {
    // Tablas opcionales de la migración 0004.
  }
}

const lastDayOfMonth = month => {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
};

function estimateHistogram(metric, counts) {
  const edges = HISTOGRAM_EDGES[metric];
  if (!edges || !Array.isArray(counts) || counts.length !== 9) return null;
  const samples = counts.reduce((a, b) => a + b, 0);
  if (samples <= 0) return null;
  const sum = counts.reduce((acc, n, i) => {
    const lower = i === 0 ? 0 : edges[i - 1] + 1;
    const mid = i === 8 ? lower : (lower + edges[i]) / 2;
    return acc + n * mid;
  }, 0);
  const pct = p => {
    const target = Math.ceil(samples * p);
    let running = 0;
    for (let i = 0; i < 9; i++) {
      running += counts[i];
      if (running >= target) return i === 8 ? MAX_SAMPLE[metric] : edges[i];
    }
    return null;
  };
  return {
    samples,
    mean: Math.round(sum / samples),
    p50Upper: samples >= 5 ? pct(0.5) : null,
    p95Upper: samples >= 10 ? pct(0.95) : null
  };
}

function buildWhere({ from, to, version = "all", platform = "all", channel = "release" }, { ignoreVersion = false, ignorePlatform = false } = {}) {
  const clauses = ["day BETWEEN ? AND ?"];
  const params = [from, to];
  if (channel !== "all") { clauses.push("channel = ?"); params.push(channel); }
  if (!ignoreVersion && version !== "all") { clauses.push("version = ?"); params.push(version); }
  if (!ignorePlatform && platform !== "all") { clauses.push("platform = ?"); params.push(platform); }
  return { sql: "WHERE " + clauses.join(" AND "), params };
}

function growthPct(current, previous) {
  if (current === null || previous === null || !Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(1000 * (current - previous) / previous) / 10;
}

const percent = (part, whole) => (whole > 0 ? Math.round(1000 * part / whole) / 10 : null);

/**
 * Definición única de turno para Resumen, Proveedores y Desenlaces: un mensaje enviado a un agente.
 * - Desde v3 el cliente cuenta cada turno al terminar (`messages/*`, `models/*` y `provider_outcomes/*`
 *   a la vez), así que las tres vistas coinciden por construcción.
 * - 1.0.12–1.0.32 contaban `models/*` al empezar, los desenlaces al terminar y `messages/total` solo con
 *   los mensajes de dirección (steer). Por eso `messages/total` no interviene salvo que sea el único dato
 *   del día, y los turnos sin desenlace registrado se informan en `unresolved`.
 *
 * El cálculo es por día y después se suma: así el total, la suma por proveedor y la serie diaria son la
 * misma cifra. Los turnos sin proveedor conocido van a `other`.
 */
function dailyTurns(rows) {
  const days = new Map();
  for (const row of rows) {
    if (!(row.value > 0) || !["models", "messages", "provider_outcomes"].includes(row.metric)) continue;
    let day = days.get(row.day);
    if (!day) {
      day = { steers: 0, completed: 0, failed: 0, cancelled: 0, models: new Map(), outcomes: new Map() };
      days.set(row.day, day);
    }
    if (row.metric === "models") day.models.set(row.key, (day.models.get(row.key) ?? 0) + row.value);
    else if (row.metric === "provider_outcomes") day.outcomes.set(row.key, (day.outcomes.get(row.key) ?? 0) + row.value);
    else if (row.key === "total") day.steers += row.value;
    else day[row.key] += row.value;
  }
  for (const day of days.values()) {
    day.providers = { claude: 0, codex: 0, google: 0, other: 0 };
    for (const [key, value] of day.models) day.providers[classifyModelProvider(key)] += value;
    for (const provider of PROVIDERS) {
      const finished = ["completed", "failed", "cancelled"].reduce((n, o) => n + (day.outcomes.get(`${provider}_${o}`) ?? 0), 0);
      day.providers[provider] = Math.max(day.providers[provider], finished);
    }
    const attributed = Object.values(day.providers).reduce((a, b) => a + b, 0);
    const finished = day.completed + day.failed + day.cancelled;
    day.total = Math.max(attributed, finished) || day.steers;
    day.providers.other += day.total - attributed;
  }
  return days;
}

function buildTurnsSummary(dayRows, metricsRows = []) {
  const days = dailyTurns(dayRows);
  const sum = pick => [...days.values()].reduce((n, day) => n + pick(day), 0);
  const total = sum(d => d.total);
  const completed = sum(d => d.completed), failed = sum(d => d.failed), cancelled = sum(d => d.cancelled);
  const outcomesTotal = completed + failed + cancelled;
  const models = new Map();
  for (const day of days.values()) for (const [key, value] of day.models) models.set(key, (models.get(key) ?? 0) + value);

  const byProvider = ["claude", "codex", "google", "other"].map(provider => {
    const providerTotal = sum(d => d.providers[provider]);
    const outcome = name => (provider === "other" ? 0 : sum(d => d.outcomes.get(`${provider}_${name}`) ?? 0));
    const done = outcome("completed"), bad = outcome("failed"), stopped = outcome("cancelled");
    const counts = metricsRows.find(r => r.metric === "turn_duration_ms" && r.key === provider)?.counts;
    const duration = counts ? estimateHistogram("turn_duration_ms", counts) : null;
    return {
      provider,
      total: providerTotal,
      share: percent(providerTotal, total) ?? 0,
      completed: done,
      failed: bad,
      cancelled: stopped,
      successRate: percent(done, done + bad + stopped),
      avgDurationMs: duration?.mean ?? null,
      p50DurationMs: duration?.p50Upper ?? null,
      p95DurationMs: duration?.p95Upper ?? null,
      durationSamples: duration?.samples ?? 0,
      models: [...models].filter(([key]) => classifyModelProvider(key) === provider)
        .sort((a, b) => b[1] - a[1])
        .map(([key, value]) => ({ key, value, share: percent(value, providerTotal) ?? 0 }))
    };
  }).filter(p => p.provider !== "other" || p.total > 0);

  return {
    days,
    summary: {
      total,
      rawMessagesTotal: sum(d => d.steers),
      modelsTotal: [...models.values()].reduce((a, b) => a + b, 0),
      outcomesTotal,
      completed,
      failed,
      cancelled,
      unresolved: total - outcomesTotal,
      successRate: percent(completed, outcomesTotal),
      failureRate: percent(failed, outcomesTotal),
      cancelledRate: percent(cancelled, outcomesTotal),
      byProvider
    }
  };
}

/**
 * Estadísticas completas del panel privado.
 * - Cifras exactas siempre: no hay umbral mínimo de aportaciones.
 * - Incluye el día UTC en curso (`live: true` si `range.to === today`).
 * - Soporta filtros combinables `version`, `platform`, `channel` (excluye `dev` por defecto).
 */
export async function readStats(db, rangeInput, now = Date.now()) {
  const range = {
    from: rangeInput.from,
    to: rangeInput.to,
    version: rangeInput.version ?? "all",
    platform: rangeInput.platform ?? "all",
    channel: rangeInput.channel ?? "release"
  };
  const cutoff = earliestDay(now);
  const today = dayAt(now);
  const from = range.from < cutoff ? cutoff : range.from;
  const to = range.to;
  const effectiveRange = { ...range, from, to };

  const mainWhere = buildWhere(effectiveRange);
  const noVerWhere = buildWhere(effectiveRange, { ignoreVersion: true });
  const noPlatWhere = buildWhere(effectiveRange, { ignorePlatform: true });

  const aggregate = `SUM(value) AS value, SUM(reports) AS reports, ${BINS.map(i => `SUM(c${i}) AS c${i}`).join(", ")}`;

  // Periodo inmediatamente anterior de la misma duración para deltas KPI.
  const spanDays = Math.max(1, Math.round((Date.parse(range.to + "T00:00:00Z") - Date.parse(range.from + "T00:00:00Z")) / DAY_MS) + 1);
  const prevTo = dayAt(Date.parse(range.from + "T00:00:00Z"), -1);
  const prevFrom = dayAt(Date.parse(range.from + "T00:00:00Z"), -spanDays);
  const prevAvailable = prevFrom >= cutoff;
  const prevWhere = buildWhere({ ...effectiveRange, from: prevFrom, to: prevTo });

  const queries = [
    // 0: Totales por métrica y categoría
    db.prepare(`SELECT metric, category AS key, ${aggregate} FROM analytics_totals ${mainWhere.sql} GROUP BY metric, category ORDER BY metric, category`).bind(...mainWhere.params),
    // 1: Serie diaria por métrica y categoría
    db.prepare(`SELECT day, metric, category AS key, ${aggregate} FROM analytics_totals ${mainWhere.sql} GROUP BY day, metric, category ORDER BY day, metric, category`).bind(...mainWhere.params),
    // 2: Versiones disponibles (respetando canal y plataforma)
    db.prepare(`SELECT version, SUM(reports) AS reports FROM analytics_totals ${noVerWhere.sql} GROUP BY version ORDER BY version`).bind(...noVerWhere.params),
    // 3: Activos por mes natural
    db.prepare(`SELECT substr(day, 1, 7) AS month, SUM(value) AS value, SUM(reports) AS reports FROM analytics_totals ${mainWhere.sql} AND metric = 'active_installations' AND category = 'month' GROUP BY month ORDER BY month`).bind(...mainWhere.params),
    // 4: Desglose por versión (activos, aperturas, errores, cierres inesperados y primer día observado)
    db.prepare(`SELECT version, metric, SUM(value) AS value, SUM(reports) AS reports, MIN(day) AS first_day
      FROM analytics_totals ${noVerWhere.sql}
      AND ((metric = 'active_installations' AND category = 'day')
        OR (metric = 'opens' AND category = 'total')
        OR metric = 'errors'
        OR (metric = 'unexpected_closes' AND category = 'unclean'))
      GROUP BY version, metric ORDER BY version, metric`).bind(...noVerWhere.params),
    // 5: Desglose por plataforma
    db.prepare(`SELECT platform, metric, SUM(value) AS value, SUM(reports) AS reports
      FROM analytics_totals ${noPlatWhere.sql}
      AND ((metric = 'active_installations' AND category = 'day') OR (metric = 'opens' AND category = 'total'))
      GROUP BY platform, metric ORDER BY platform, metric`).bind(...noPlatWhere.params),
    // 6: Top errores por código × versión × plataforma
    db.prepare(`SELECT category AS code, version, platform, SUM(value) AS count
      FROM analytics_totals ${mainWhere.sql} AND metric = 'errors'
      GROUP BY category, version, platform ORDER BY count DESC, code ASC LIMIT 40`).bind(...mainWhere.params),
    // 7: Salud del auto-updater por plataforma
    db.prepare(`SELECT platform, category AS step, SUM(value) AS count
      FROM analytics_totals ${mainWhere.sql} AND metric = 'updater'
      GROUP BY platform, category ORDER BY platform, category`).bind(...mainWhere.params),
    // 8: Periodo anterior (KPIs principales)
    prevAvailable
      ? db.prepare(`SELECT day, metric, category AS key, SUM(value) AS value FROM analytics_totals ${prevWhere.sql}
          AND metric IN ('active_installations', 'opens', 'messages', 'models', 'provider_outcomes')
          GROUP BY day, metric, category`).bind(...prevWhere.params)
      : db.prepare("SELECT NULL AS day, NULL AS metric, NULL AS key, 0 AS value WHERE 0").bind()
  ];

  const result = await db.batch(queries);
  if (result.length !== queries.length || result.some(row => !row.success)) throw new Error("stats failed");

  const publish = row => {
    const measure = MEASURES.includes(row.metric);
    const counts = BINS.map(i => row["c" + i] ?? 0);
    const samples = counts.reduce((a, b) => a + b, 0);
    const out = { ...(row.day ? { day: row.day } : {}), metric: row.metric, key: row.key };
    return measure ? { ...out, value: null, samples, counts } : { ...out, value: row.value };
  };

  const metrics = result[0].results.map(publish);
  const series = result[1].results.map(publish);

  // Activos diarios y media diaria
  const activeSeries = series
    .filter(row => row.metric === "active_installations" && row.key === "day")
    .map(({ day, value }) => ({ day, value }));
  const observedActive = activeSeries.filter(row => row.value !== null);
  const activeInstallations = to < cutoff || observedActive.length === 0
    ? null
    : Math.round(10 * observedActive.reduce((a, b) => a + b.value, 0) / observedActive.length) / 10;

  // Activos por mes natural
  const activeMonths = result[3].results.map(row => {
    const first = row.month + "-01", last = lastDayOfMonth(row.month);
    const complete = from <= first && (to >= last || (to === today && last > today)) && first >= cutoff;
    return { month: row.month, value: row.value, complete };
  });

  // Desglose por versión (ordenado siempre de la versión más reciente a la más antigua)
  const byVersion = new Map();
  for (const row of result[4].results) {
    let entry = byVersion.get(row.version);
    if (!entry) {
      entry = {
        version: row.version,
        activeDays: 0,
        opens: 0,
        errors: 0,
        unexpectedCloses: 0,
        firstDay: row.first_day ?? null
      };
      byVersion.set(row.version, entry);
    }
    if (row.first_day && (!entry.firstDay || row.first_day < entry.firstDay)) entry.firstDay = row.first_day;
    if (row.metric === "active_installations") entry.activeDays += row.value;
    else if (row.metric === "opens") entry.opens += row.value;
    else if (row.metric === "errors") entry.errors += row.value;
    else if (row.metric === "unexpected_closes") entry.unexpectedCloses += row.value;
  }
  const versionBreakdown = [...byVersion.values()]
    .sort((a, b) => compareVersions(b.version, a.version))
    .map(v => ({
      version: v.version,
      activeDays: v.activeDays,
      opens: v.opens,
      errors: v.errors,
      unexpectedCloses: v.unexpectedCloses,
      uncleanRate: v.opens > 0 ? Math.round(1000 * v.unexpectedCloses / v.opens) / 10 : null,
      errorRate: v.opens > 0 ? Math.round(1000 * v.errors / v.opens) / 10 : null,
      firstDay: v.firstDay
    }));

  const versions = [...new Set(result[2].results.map(r => r.version))].sort((a, b) => compareVersions(b, a));

  // Desglose por plataforma
  const byPlatform = new Map();
  for (const row of result[5].results) {
    let entry = byPlatform.get(row.platform);
    if (!entry) { entry = { platform: row.platform, activeDays: 0, opens: 0 }; byPlatform.set(row.platform, entry); }
    if (row.metric === "active_installations") entry.activeDays += row.value;
    else if (row.metric === "opens") entry.opens += row.value;
  }
  const totalPlatformOpens = [...byPlatform.values()].reduce((s, p) => s + p.opens, 0);
  const totalPlatformActive = [...byPlatform.values()].reduce((s, p) => s + p.activeDays, 0);
  const platformBreakdown = [...byPlatform.values()]
    .sort((a, b) => (b.opens - a.opens) || (b.activeDays - a.activeDays) || a.platform.localeCompare(b.platform))
    .map(p => ({
      ...p,
      share: totalPlatformOpens > 0
        ? Math.round(1000 * p.opens / totalPlatformOpens) / 10
        : (totalPlatformActive > 0 ? Math.round(1000 * p.activeDays / totalPlatformActive) / 10 : 0)
    }));
  const platforms = platformBreakdown.map(p => p.platform);

  // Turnos reconciliados (Resumen = Proveedores = Desenlaces)
  const { days: turnDays, summary: turns } = buildTurnsSummary(series, metrics);
  const opensTotal = metrics.find(m => m.metric === "opens" && m.key === "total")?.value ?? 0;

  // Embudo de activación (5 hitos)
  const activationCounts = ACTIVATION_STEPS.map(step => ({
    key: step,
    count: metrics.find(m => m.metric === "activation" && m.key === step)?.value ?? 0
  }));
  const firstStepCount = activationCounts[0]?.count ?? 0;
  const activationFunnel = {
    steps: activationCounts.map((step, idx) => {
      const prevCount = idx > 0 ? activationCounts[idx - 1].count : step.count;
      return {
        key: step.key,
        count: step.count,
        conversionFromPrev: idx === 0 ? (step.count > 0 ? 100 : null) : (prevCount > 0 ? Math.round(1000 * step.count / prevCount) / 10 : null),
        conversionFromStart: firstStepCount > 0 ? Math.round(1000 * step.count / firstStepCount) / 10 : null
      };
    })
  };

  // Retención anónima por antigüedad (`install_age_bucket`)
  const ageCounts = INSTALL_AGE_BUCKETS.map(bucket => ({
    bucket,
    count: metrics.find(m => m.metric === "install_age_bucket" && m.key === bucket)?.value ?? 0
  }));
  const ageTotal = ageCounts.reduce((s, b) => s + b.count, 0);
  const newCount = ageCounts.find(b => b.bucket === "day_0")?.count ?? 0;
  const returningCount = ageTotal - newCount;
  const retentionBuckets = {
    buckets: ageCounts.map(b => ({
      bucket: b.bucket,
      count: b.count,
      share: ageTotal > 0 ? Math.round(1000 * b.count / ageTotal) / 10 : 0
    })),
    total: ageTotal,
    newCount,
    returningCount,
    returningRate: ageTotal > 0 ? Math.round(1000 * returningCount / ageTotal) / 10 : null
  };

  // Multi-agente y funciones clave
  const comboCounts = CLI_COMBOS.map(key => ({
    key,
    count: metrics.find(m => m.metric === "cli_combo" && m.key === key)?.value ?? 0
  }));
  const comboTotal = comboCounts.reduce((s, c) => s + c.count, 0);
  // El cliente anota `single_provider_day` con el primer proveedor del día y, si usa otro, añade
  // `multi_provider_day`: el primero cuenta todos los días con actividad, también los multi-agente.
  const multiProviderDays = metrics.find(m => m.metric === "multi_agent" && m.key === "multi_provider_day")?.value ?? 0;
  const activeProviderDays = Math.max(multiProviderDays,
    metrics.find(m => m.metric === "multi_agent" && m.key === "single_provider_day")?.value ?? 0);
  const multiAgent = {
    cliCombos: comboCounts.map(c => ({
      key: c.key,
      count: c.count,
      share: comboTotal > 0 ? Math.round(1000 * c.count / comboTotal) / 10 : 0
    })),
    multiProviderDays,
    singleProviderDays: activeProviderDays - multiProviderDays,
    multiAgentRate: percent(multiProviderDays, activeProviderDays)
  };

  const keyFeatures = KEY_FEATURES.map(key => {
    let count = metrics.find(m => m.metric === "features" && m.key === key)?.value ?? 0;
    if (key === "worktree") {
      // Unifica la clave heredada `worktrees` con la nueva `worktree`.
      count += metrics.find(m => m.metric === "features" && m.key === "worktrees")?.value ?? 0;
    }
    return { key, count };
  });

  // Top errores accionables por código × versión × plataforma
  const topErrors = result[6].results.map(r => ({
    code: r.code,
    version: r.version,
    platform: r.platform,
    count: Number(r.count) || 0
  }));

  // Salud del auto-updater
  const updaterByPlatMap = new Map();
  let uAvailable = 0, uInstalled = 0, uFailed = 0;
  for (const r of result[7].results) {
    const count = Number(r.count) || 0;
    let entry = updaterByPlatMap.get(r.platform);
    if (!entry) { entry = { platform: r.platform, available: 0, installed: 0, failed: 0 }; updaterByPlatMap.set(r.platform, entry); }
    if (r.step === "update_available") { entry.available += count; uAvailable += count; }
    else if (r.step === "update_installed") { entry.installed += count; uInstalled += count; }
    else if (r.step === "update_failed") { entry.failed += count; uFailed += count; }
  }
  const updaterAttempts = uInstalled + uFailed;
  const updaterHealth = {
    available: uAvailable,
    installed: uInstalled,
    failed: uFailed,
    installRate: updaterAttempts > 0 ? Math.round(1000 * uInstalled / updaterAttempts) / 10 : null,
    byPlatform: [...updaterByPlatMap.values()].sort((a, b) => (b.available + b.installed + b.failed) - (a.available + a.installed + a.failed))
  };

  // Comparativo del periodo inmediatamente anterior
  let previousPeriod = {
    available: false,
    range: { from: prevFrom, to: prevTo },
    activeInstallations: null,
    opens: null,
    turnsTotal: null,
    successRate: null,
    deltas: { activeInstallations: null, opens: null, turnsTotal: null, successRate: null }
  };
  if (prevAvailable) {
    const prevRows = result[8].results;
    const prevActiveDays = prevRows.filter(r => r.metric === "active_installations" && r.key === "day").map(r => r.value);
    const prevActiveAvg = prevActiveDays.length > 0
      ? Math.round(10 * prevActiveDays.reduce((a, b) => a + b, 0) / prevActiveDays.length) / 10
      : null;
    const prevOpens = prevRows.filter(r => r.metric === "opens").reduce((n, r) => n + r.value, 0);
    const { summary: prevTurns } = buildTurnsSummary(prevRows);
    previousPeriod = {
      available: true,
      range: { from: prevFrom, to: prevTo },
      activeInstallations: prevActiveAvg,
      opens: prevOpens,
      turnsTotal: prevTurns.total,
      successRate: prevTurns.successRate,
      deltas: {
        activeInstallations: growthPct(activeInstallations, prevActiveAvg),
        opens: growthPct(opensTotal, prevOpens),
        turnsTotal: growthPct(turns.total, prevTurns.total),
        successRate: growthPct(turns.successRate, prevTurns.successRate)
      }
    };
  }

  // Sparklines diarias + marcadores de release
  const daysOrdered = [];
  for (let d = range.from; d <= range.to; d = dayAt(Date.parse(d + "T00:00:00Z"), 1)) daysOrdered.push(d);
  const activeByDay = new Map(activeSeries.map(row => [row.day, row.value]));
  const opensByDay = new Map(series.filter(row => row.metric === "opens").map(row => [row.day, row.value]));
  const sparklines = {
    activeInstallations: daysOrdered.map(day => ({ day, value: activeByDay.get(day) ?? 0 })),
    opens: daysOrdered.map(day => ({ day, value: opensByDay.get(day) ?? 0 })),
    turns: daysOrdered.map(day => ({ day, value: turnDays.get(day)?.total ?? 0 })),
    successRate: daysOrdered.map(day => {
      const d = turnDays.get(day);
      return { day, value: d ? percent(d.completed, d.completed + d.failed + d.cancelled) : null };
    }),
    releaseMarkers: versionBreakdown
      .filter(v => v.firstDay && v.firstDay >= range.from && v.firstDay <= range.to)
      .map(v => ({ day: v.firstDay, version: v.version }))
      .sort((a, b) => a.day.localeCompare(b.day))
  };

  // Banda de alerta condicional si la última versión supera umbrales de cierres inesperados o errores.
  const latestVer = versionBreakdown[0] ?? null;
  const alertReasons = [];
  if (latestVer && latestVer.opens >= 5) {
    if (latestVer.uncleanRate !== null && latestVer.uncleanRate >= 10) {
      alertReasons.push({ code: "high_unclean_rate", value: latestVer.uncleanRate, threshold: 10 });
    }
    if (latestVer.errorRate !== null && latestVer.errorRate >= 15) {
      alertReasons.push({ code: "high_error_rate", value: latestVer.errorRate, threshold: 15 });
    }
  }
  if (turns.outcomesTotal >= 10 && turns.failureRate !== null && turns.failureRate >= 20) {
    alertReasons.push({ code: "high_turn_failure_rate", value: turns.failureRate, threshold: 20 });
  }
  const alert = {
    active: alertReasons.length > 0,
    severity: alertReasons.some(r => r.value >= r.threshold * 2) ? "critical" : (alertReasons.length > 0 ? "warning" : "none"),
    latestVersion: latestVer?.version ?? null,
    uncleanRate: latestVer?.uncleanRate ?? null,
    errorRate: latestVer?.errorRate ?? null,
    reasons: alertReasons
  };

  return {
    filters: { version: range.version, platform: range.platform, channel: range.channel },
    live: range.to === today,
    metrics,
    series,
    activeInstallations,
    activeSeries,
    activeMonths,
    versionBreakdown,
    versions,
    platforms,
    platformBreakdown,
    turns,
    activationFunnel,
    retentionBuckets,
    multiAgent,
    keyFeatures,
    topErrors,
    updaterHealth,
    previousPeriod,
    sparklines,
    alert
  };
}
