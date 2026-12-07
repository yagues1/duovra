import { batchProblem, canonicalBatch, dayAt, earliestDay, MEASURES, RECEIPT_DAYS } from "./contract.mjs";
// Tope conservador de nuevos agregados aceptados: no equivale a la cuota D1,
// que incluye índices, borrados, lecturas y otras operaciones.
export const MAX_DAILY_EVENTS = 5000;
export const MAX_DAILY_BATCHES = 1000;
/** Umbral mínimo de lotes que deben contribuir a una cifra para mostrarla en el panel. */
export const MIN_REPORTS = 3;
export class IngestCapacityError extends Error {}
export function budgetLimits(env) {
  const limit = (value, maximum) => {
    if (value === undefined) return maximum;
    if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value) || Number(value) > maximum) throw new Error("invalid capacity configuration");
    return Number(value);
  };
  return { events: limit(env.MAX_DAILY_EVENTS, MAX_DAILY_EVENTS), batches: limit(env.MAX_DAILY_BATCHES, MAX_DAILY_BATCHES) };
}
/** Umbral de publicación. Configurable solo al alza (3-20); nunca por debajo de 3 en producción. */
export function minReports(env) {
  const raw = env.MIN_REPORTS;
  if (raw === undefined) return MIN_REPORTS;
  if (typeof raw !== "string" || !/^[0-9]{1,2}$/.test(raw) || Number(raw) < MIN_REPORTS || Number(raw) > 20) throw new Error("invalid threshold");
  return Number(raw);
}
const BINS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
/**
 * Suma el lote a los totales diarios en una sola transacción. Solo queda un recibo (UUID aleatorio del
 * lote, hash y día de recepción) para deduplicar sus reintentos; el contenido se funde con el de los
 * demás lotes y no se guarda por separado. Devuelve false si el UUID ya existía con otro contenido.
 */
export async function ingest(db, body, now = Date.now(), limits = budgetLimits({})) {
  // Defensa en profundidad: la suma en D1 nunca recibe un lote fuera de contrato (p. ej. filas duplicadas).
  if (batchProblem(body, now) !== null) throw new TypeError("invalid batch");
  const normalized = canonicalBatch(body);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized)));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  const nonce = crypto.randomUUID();
  const received = dayAt(now);
  const counts = BINS.map(i => `COALESCE(json_extract(e.value, '$.counts[${i}]'), 0)`).join(", ");
  // D1 batch ejecuta todas las sentencias en una transacción. Solo el ganador del INSERT del recibo
  // puede sumar, incluso si dos peticiones con el mismo UUID llegan a la vez.
  const result = await db.batch([
    db.prepare(`INSERT INTO analytics_receipts (batch_id, payload_hash, received_day, receipt_nonce)
      SELECT ?, ?, ?, ?
      WHERE COALESCE((SELECT events FROM telemetry_budget WHERE day = ?), 0) + ? <= ?
        AND COALESCE((SELECT batches FROM telemetry_budget WHERE day = ?), 0) < ?
      ON CONFLICT(batch_id) DO NOTHING`)
      .bind(body.batchId, hash, received, nonce, received, body.events.length, limits.events, received, limits.batches),
    db.prepare(`INSERT INTO analytics_totals (day, version, scope, metric, category, value, reports, ${BINS.map(i => "c" + i).join(", ")})
      SELECT json_extract(e.value, '$.day'), ?, ?, json_extract(e.value, '$.metric'), json_extract(e.value, '$.key'),
             COALESCE(json_extract(e.value, '$.value'), 0), 1, ${counts}
      FROM analytics_receipts r CROSS JOIN json_each(?) e
      WHERE r.batch_id = ? AND r.receipt_nonce = ?
      ON CONFLICT(day, version, scope, metric, category) DO UPDATE SET value = value + excluded.value,
        reports = reports + 1, ${BINS.map(i => `c${i} = c${i} + excluded.c${i}`).join(", ")}`)
      .bind(body.version, body.scope, JSON.stringify(body.events), body.batchId, nonce),
    db.prepare(`INSERT INTO telemetry_budget(day, events, batches)
      SELECT ?, ?, 1 FROM analytics_receipts WHERE batch_id = ? AND receipt_nonce = ?
      ON CONFLICT(day) DO UPDATE SET events = telemetry_budget.events + excluded.events, batches = telemetry_budget.batches + 1`)
      .bind(received, body.events.length, body.batchId, nonce),
    db.prepare("SELECT payload_hash FROM analytics_receipts WHERE batch_id = ?").bind(body.batchId)
  ]);
  if (result.length !== 4 || result.some(row => !row.success)) throw new Error("ingest failed");
  const saved = result[3].results?.[0];
  if (!saved) throw new IngestCapacityError("daily capacity");
  return saved.payload_hash === hash;
}
export async function purge(db, now = Date.now()) {
  const cutoff = earliestDay(now);
  // Purga acotada: tras una caída prolongada no se intenta una transacción mayor que el presupuesto de D1.
  const result = await db.batch([
    db.prepare("DELETE FROM analytics_totals WHERE rowid IN (SELECT rowid FROM analytics_totals WHERE day < ? ORDER BY day LIMIT 1000)").bind(cutoff),
    db.prepare("DELETE FROM analytics_receipts WHERE rowid IN (SELECT rowid FROM analytics_receipts WHERE received_day < ? ORDER BY received_day LIMIT 1000)")
      .bind(dayAt(now, -RECEIPT_DAYS)),
    db.prepare("DELETE FROM telemetry_budget WHERE day < ?").bind(dayAt(now, -RECEIPT_DAYS))
  ]);
  if (result.length !== 3 || result.some(row => !row.success)) throw new Error("retention failed");
}
const lastDayOfMonth = month => {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
};
/**
 * Estadísticas del panel. Cifras con menos de `threshold` lotes contribuyentes se devuelven como
 * suprimidas (valor null). Las medidas devuelven solo su histograma y el número de muestras.
 */
export async function readStats(db, range, now = Date.now(), { threshold = MIN_REPORTS } = {}) {
  const cutoff = earliestDay(now);
  const from = range.from < cutoff ? cutoff : range.from;
  const to = range.to;
  const versionFilter = range.version === "all" ? "" : " AND version = ?";
  const params = range.version === "all" ? [from, to] : [from, to, range.version];
  const scope = `FROM analytics_totals WHERE day BETWEEN ? AND ?${versionFilter}`;
  const aggregate = `SUM(value) AS value, SUM(reports) AS reports, ${BINS.map(i => `SUM(c${i}) AS c${i}`).join(", ")}`;
  const result = await db.batch([
    db.prepare(`SELECT metric, category AS key, ${aggregate} ${scope} GROUP BY metric, category ORDER BY metric, category`).bind(...params),
    db.prepare(`SELECT day, metric, category AS key, ${aggregate} ${scope} GROUP BY day, metric, category ORDER BY day, metric, category`).bind(...params),
    db.prepare(`SELECT version, SUM(reports) AS reports FROM analytics_totals WHERE day BETWEEN ? AND ?
      AND metric = 'active_installations' AND category = 'day' GROUP BY version ORDER BY version`).bind(from, to),
    db.prepare(`SELECT substr(day, 1, 7) AS month, SUM(value) AS value, SUM(reports) AS reports ${scope}
      AND metric = 'active_installations' AND category = 'month' GROUP BY month ORDER BY month`).bind(...params),
    db.prepare(`SELECT version, metric, SUM(value) AS value, SUM(reports) AS reports
      FROM analytics_totals WHERE day BETWEEN ? AND ?
      AND ((metric = 'active_installations' AND category = 'day') OR (metric = 'opens' AND category = 'total'))
      GROUP BY version, metric ORDER BY version, metric`).bind(from, to)
  ]);
  if (result.length !== 5 || result.some(row => !row.success)) throw new Error("stats failed");
  const publish = row => {
    const measure = MEASURES.includes(row.metric);
    const counts = BINS.map(i => row["c" + i] ?? 0);
    const samples = counts.reduce((a, b) => a + b, 0);
    const out = { ...(row.day ? { day: row.day } : {}), metric: row.metric, key: row.key };
    if (row.reports < threshold) return { ...out, value: null, suppressed: true };
    return measure ? { ...out, value: null, samples, counts } : { ...out, value: row.value };
  };
  const metrics = result[0].results.map(publish);
  const series = result[1].results.map(publish);
  const activeSeries = series.filter(row => row.metric === "active_installations" && row.key === "day")
    .map(({ day, value }) => ({ day, value }));
  const observed = activeSeries.filter(row => row.value !== null);
  // Media de las instalaciones activas de cada día con datos publicables. No se suman días: una misma
  // instalación activa varios días contaría varias veces.
  const activeInstallations = to < cutoff || observed.length === 0 ? null
    : Math.round(10 * observed.reduce((a, b) => a + b.value, 0) / observed.length) / 10;
  // Instalaciones activas en el mes natural: cada perfil aporta 1 el primer día que está activo en el mes.
  // Solo es completo si el periodo consultado cubre el mes entero (o hasta hoy) dentro de la retención.
  const today = dayAt(now);
  const activeMonths = result[3].results.map(row => {
    const first = row.month + "-01", last = lastDayOfMonth(row.month);
    const complete = from <= first && (to >= last || (to === today && last > today)) && first >= cutoff;
    return { month: row.month, value: row.reports < threshold ? null : row.value, complete, ...(row.reports < threshold ? { suppressed: true } : {}) };
  });
  const byVersion = new Map();
  for (const row of result[4].results) {
    let entry = byVersion.get(row.version);
    if (!entry) { entry = { version: row.version, activeDays: null, opens: null }; byVersion.set(row.version, entry); }
    if (row.metric === "active_installations" && row.reports >= threshold) entry.activeDays = row.value;
    if (row.metric === "opens" && row.reports >= threshold) entry.opens = row.value;
  }
  const versionBreakdown = [...byVersion.values()].map(entry => ({
    ...entry,
    ...(entry.activeDays === null ? { suppressed: true } : {})
  }));
  return {
    metrics, series, activeInstallations, activeSeries, activeMonths, versionBreakdown,
    versions: result[2].results.filter(row => row.reports >= threshold).map(row => row.version)
  };
}
