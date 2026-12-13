// Contrato v2 cerrado (anonimización desde el origen). No se aceptan campos o categorías fuera de estas listas.
// Un lote solo lleva un UUID aleatorio propio (deduplicación de sus reintentos), la versión pública, su
// categoría y agregados diarios: ningún identificador de instalación, usuario, sesión ni equipo, ni horas.
export const SCHEMA = 2;
export const VERSION = "1.0.32";
// Versiones publicadas que pueden enviar lotes: 1.0.12 a 1.0.31 y la nueva (las instalaciones
// antiguas siguen enviando hasta actualizarse y la nueva conserva los agregados pendientes con su
// versión de origen).
// Cualquier otra se rechaza con «version».
export const VERSIONS = Object.freeze(["1.0.12", "1.0.13", "1.0.14", "1.0.15", "1.0.16", "1.0.17", "1.0.18", "1.0.19", "1.0.20", "1.0.21", "1.0.22", "1.0.23", "1.0.24", "1.0.25", "1.0.26", "1.0.27", "1.0.28", "1.0.29", "1.0.30", "1.0.31", VERSION]);
export const LIVE_DAYS = 82;
export const MAX_EVENTS = 100;
export const MAX_BODY_BYTES = 32_768;
/** Días que se recuerda el UUID de un lote aceptado. El cliente deja de reintentar a los 8. */
export const RECEIPT_DAYS = 10;
const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOTAL = ["total"];
export const METRICS = Object.freeze(Object.fromEntries(Object.entries({
  opens: TOTAL, new_installations: TOTAL, active_installations: ["day", "month"],
  models: ["claude_haiku", "claude_sonnet", "claude_opus", "codex_gpt6", "codex_gpt5",
    "google_neon", "google_carbon", "google_hydrogen", "google_orchestrator", "google_other", "other"],
  messages: ["total", "completed", "failed", "cancelled"], session_seconds: TOTAL,
  features: ["chat", "projects", "context", "activity", "workbench", "live_preview", "settings", "plans", "questions", "worktrees", "backup", "restore", "export",
    "google", "google_orchestrator", "news", "auto_compact", "quota_exhausted"],
  language: ["es", "en"],
  startup_ms: TOTAL,
  ram_mib: ["backend", "webview", "agents"],
  cpu_percent: ["backend", "webview", "agents"],
  unexpected_closes: ["unclean"],
  errors: ["storage", "provider", "network", "internal"],
  failed_operations: ["send", "queue", "backup", "restore", "worktree", "preview", "update", "export", "other"]
}).map(([metric, keys]) => [metric, Object.freeze(keys)])));
/** Mismas que `AUTOMATIC_ELIGIBLE` en src-tauri/src/telemetry.rs: un lote `automatic` solo puede llevar estas. */
export const AUTOMATIC_METRICS = Object.freeze(["opens", "new_installations", "active_installations", "messages",
  "session_seconds", "startup_ms", "models", "features"]);
export const SCOPES = Object.freeze(["automatic", "optional"]);
const MAX_VALUE = 1_000_000_000;
const MAX_SAMPLES = 100_000;
export const HISTOGRAM_EDGES = Object.freeze({
  session_seconds: Object.freeze([60, 300, 900, 1800, 3600, 7200, 14400, 28800]),
  startup_ms: Object.freeze([250, 500, 1000, 2000, 4000, 8000, 16000, 32000]),
  ram_mib: Object.freeze([32, 64, 128, 256, 512, 1024, 2048, 4096]),
  cpu_percent: Object.freeze([1, 5, 10, 20, 35, 50, 75, 90])
});
export const MEASURES = Object.freeze(Object.keys(HISTOGRAM_EDGES));
/** Campos que nunca son admisibles en un lote: el formato v1 y cualquier intento de identificar o seguir. */
export const FORBIDDEN_FIELDS = Object.freeze(["installationId", "installation_id", "userId", "sessionId", "deviceId",
  "machineId", "hostname", "ip", "email", "hour", "timestamp", "samples"]);
export function dayAt(now = Date.now(), offset = 0) {
  return new Date(now + offset * DAY_MS).toISOString().slice(0, 10);
}
export function validDay(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const ms = Date.parse(day + "T00:00:00Z");
  return Number.isFinite(ms) && dayAt(ms) === day;
}
export function earliestDay(now = Date.now()) {
  return dayAt(now, 1 - LIVE_DAYS);
}
function exactObject(obj, keys) {
  return obj !== null && typeof obj === "object" && !Array.isArray(obj)
    && Object.keys(obj).length === keys.length
    && keys.every(key => Object.hasOwn(obj, key));
}
export function validHistogram(counts) {
  if (!Array.isArray(counts) || counts.length !== 9) return false;
  let samples = 0;
  for (const count of counts) {
    if (!Number.isSafeInteger(count) || count < 0 || count > MAX_SAMPLES) return false;
    samples += count;
  }
  return samples >= 1 && samples <= MAX_SAMPLES;
}
/** Motivo del rechazo o null. Solo para pruebas y diagnóstico local: el Worker responde 400 sin detalle. */
export function batchProblem(body, now = Date.now()) {
  if (body !== null && typeof body === "object" && FORBIDDEN_FIELDS.some(field => Object.hasOwn(body, field))) return "forbidden_field";
  if (!exactObject(body, ["schema", "batchId", "version", "scope", "events"])) return "shape";
  if (body.schema !== SCHEMA) return "schema";
  if (typeof body.batchId !== "string" || !UUID.test(body.batchId)) return "batch_id";
  if (!VERSIONS.includes(body.version)) return "version";
  if (!SCOPES.includes(body.scope)) return "scope";
  if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > MAX_EVENTS) return "events";
  const earliest = earliestDay(now), today = dayAt(now);
  const unique = new Set();
  for (const event of body.events) {
    if (event !== null && typeof event === "object" && FORBIDDEN_FIELDS.some(field => Object.hasOwn(event, field))) return "forbidden_field";
    const measure = typeof event?.metric === "string" && Object.hasOwn(HISTOGRAM_EDGES, event.metric);
    if (!exactObject(event, ["day", "metric", "key", measure ? "counts" : "value"])) return "event_shape";
    if (!validDay(event.day) || event.day < earliest || event.day > today) return "day";
    if (typeof event.metric !== "string" || !Object.hasOwn(METRICS, event.metric)) return "metric";
    if (typeof event.key !== "string" || !METRICS[event.metric].includes(event.key)) return "key";
    if (body.scope === "automatic" && !AUTOMATIC_METRICS.includes(event.metric)) return "scope_metric";
    if (measure ? !validHistogram(event.counts)
      : !Number.isSafeInteger(event.value) || event.value < 1 || event.value > MAX_VALUE) return "value";
    const identity = [event.day, event.metric, event.key].join("|");
    if (unique.has(identity)) return "duplicate";
    unique.add(identity);
  }
  return null;
}
export function validateBatch(body, now = Date.now()) {
  return batchProblem(body, now) === null;
}
export function parseRange(url, now = Date.now()) {
  const keys = [...url.searchParams.keys()];
  // Sin granularidad horaria: el contrato v2 solo tiene días UTC.
  if (keys.some(key => !["from", "to", "version"].includes(key))
    || !["from", "to"].every(k => url.searchParams.getAll(k).length === 1)
    || url.searchParams.getAll("version").length > 1) return null;
  const from = url.searchParams.get("from"), to = url.searchParams.get("to");
  const version = url.searchParams.get("version") ?? "all";
  if (!validDay(from) || !validDay(to) || from > to || to > dayAt(now) || from < dayAt(now,-89)
    || (Date.parse(to) - Date.parse(from)) / DAY_MS >= 90
    || (version !== "all" && !VERSIONS.includes(version))) return null;
  return { from, to, version };
}
export function canonicalBatch(body) {
  const events = body.events.map(({ day, metric, key, value, counts }) => ({
    day, metric, key, ...(Object.hasOwn(HISTOGRAM_EDGES, metric) ? { counts } : { value })
  }));
  events.sort((a, b) => {
    const x = a.day + "|" + a.metric + "|" + a.key, y = b.day + "|" + b.metric + "|" + b.key;
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return JSON.stringify({ schema: body.schema, batchId: body.batchId, version: body.version, scope: body.scope, events });
}
