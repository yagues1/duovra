// Contrato v2/v3 retrocompatible (anonimización desde el origen).
// - Mantiene retrocompatibilidad total con lotes v2 enviados por 1.0.12–1.0.32 en producción.
// - Acepta campos enriquecidos opcionales de versiones nuevas: `channel`, `platform` y `provider`.
// - Nunca acepta identificadores personales, prompts, código, rutas, stack traces ni marcas de hora.
export const SCHEMA = 2;
export const VERSION = "1.0.34";
export const MIN_VERSION = "1.0.12";
export const LIVE_DAYS = 82;
export const MAX_EVENTS = 100;
export const MAX_BODY_BYTES = 32_768;
/** Días que se recuerda el UUID de un lote aceptado. El cliente deja de reintentar a los 8. */
export const RECEIPT_DAYS = 10;
const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SEMVER = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const TOTAL = ["total"];

export const CHANNELS = Object.freeze(["release", "dev"]);
export const PLATFORMS = Object.freeze(["win-x64", "macos-arm64", "macos-x64", "linux-appimage", "linux-deb"]);
export const FILTER_PLATFORMS = Object.freeze([...PLATFORMS, "unknown"]);
export const PROVIDERS = Object.freeze(["claude", "codex", "google"]);

export const ERROR_CODES = Object.freeze([
  // Códigos accionables cerrados (v3)
  "cli_not_found", "cli_auth_error", "cli_nonzero_exit", "stream_timeout",
  "git_diff_fail", "updater_sig_fail", "updater_install_fail", "cli_update_fail", "internal_error",
  // Categorías heredadas (1.0.12–1.0.32)
  "storage", "provider", "network", "internal"
]);

export const ACTIVATION_STEPS = Object.freeze([
  "app_opened", "cli_detected", "project_opened", "first_turn_sent", "first_turn_completed"
]);

export const INSTALL_AGE_BUCKETS = Object.freeze([
  "day_0", "day_1_3", "day_4_7", "day_8_30", "day_30_plus"
]);

export const CLI_COMBOS = Object.freeze([
  "none", "claude_only", "codex_only", "google_only", "two_agents", "all_three"
]);

export const KEY_FEATURES = Object.freeze([
  "handoff", "steer", "queue_edit", "worktree", "cli_update"
]);

export const METRICS = Object.freeze(Object.fromEntries(Object.entries({
  opens: TOTAL,
  new_installations: TOTAL,
  active_installations: ["day", "month"],
  models: [
    "claude_haiku", "claude_sonnet", "claude_opus", "claude_other",
    "codex_gpt6", "codex_gpt5", "codex_other",
    "google_neon", "google_carbon", "google_hydrogen", "google_orchestrator", "google_other",
    "other"
  ],
  messages: ["total", "completed", "failed", "cancelled"],
  provider_outcomes: [
    "claude_completed", "claude_failed", "claude_cancelled",
    "codex_completed", "codex_failed", "codex_cancelled",
    "google_completed", "google_failed", "google_cancelled"
  ],
  turn_duration_ms: ["claude", "codex", "google"],
  session_seconds: TOTAL,
  features: [
    "chat", "projects", "context", "activity", "workbench", "live_preview", "settings",
    "plans", "questions", "worktrees", "worktree", "backup", "restore", "export",
    "google", "google_orchestrator", "news", "auto_compact", "quota_exhausted",
    "handoff", "steer", "queue_edit", "cli_update"
  ],
  activation: [...ACTIVATION_STEPS],
  install_age_bucket: [...INSTALL_AGE_BUCKETS],
  cli_combo: [...CLI_COMBOS],
  multi_agent: ["single_provider_day", "multi_provider_day"],
  updater: ["update_available", "update_installed", "update_failed"],
  language: ["es", "en"],
  startup_ms: TOTAL,
  ram_mib: ["backend", "webview", "agents"],
  cpu_percent: ["backend", "webview", "agents"],
  unexpected_closes: ["unclean"],
  errors: [...ERROR_CODES],
  failed_operations: ["send", "queue", "backup", "restore", "worktree", "preview", "update", "cli_update", "export", "other"]
}).map(([metric, keys]) => [metric, Object.freeze(keys)])));

/** Métricas elegibles para lotes `automatic`. */
export const AUTOMATIC_METRICS = Object.freeze([
  "opens", "new_installations", "active_installations", "messages", "provider_outcomes",
  "turn_duration_ms", "session_seconds", "startup_ms", "models", "features",
  "activation", "install_age_bucket", "cli_combo", "multi_agent"
]);

export const SCOPES = Object.freeze(["automatic", "optional"]);
const MAX_VALUE = 1_000_000_000;
const MAX_SAMPLES = 100_000;

export const HISTOGRAM_EDGES = Object.freeze({
  session_seconds: Object.freeze([60, 300, 900, 1800, 3600, 7200, 14400, 28800]),
  startup_ms: Object.freeze([250, 500, 1000, 2000, 4000, 8000, 16000, 32000]),
  turn_duration_ms: Object.freeze([1000, 3000, 8000, 15000, 30000, 60000, 120000, 300000]),
  ram_mib: Object.freeze([32, 64, 128, 256, 512, 1024, 2048, 4096]),
  cpu_percent: Object.freeze([1, 5, 10, 20, 35, 50, 75, 90])
});

export const MAX_SAMPLE = Object.freeze({
  session_seconds: 86_400, // Acotado a 24 h (elimina el absurdo <= 2160 h)
  startup_ms: 600_000,
  turn_duration_ms: 1_800_000,
  ram_mib: 1_048_576,
  cpu_percent: 100
});

export const MEASURES = Object.freeze(Object.keys(HISTOGRAM_EDGES));

/** Campos que nunca son admisibles en un lote: el formato v1 y cualquier intento de identificar o seguir. */
export const FORBIDDEN_FIELDS = Object.freeze([
  "installationId", "installation_id", "userId", "sessionId", "deviceId",
  "machineId", "hostname", "ip", "email", "hour", "timestamp", "samples"
]);

export const REJECTION_REASONS = Object.freeze([
  "forbidden_field", "shape", "schema", "batch_id", "version", "channel", "platform",
  "scope", "events", "event_shape", "day", "metric", "key", "provider", "scope_metric",
  "value", "duplicate", "malformed_json", "unsupported_media_type", "body_too_large",
  "batch_conflict", "rate_limited", "invalid_query", "method_not_allowed"
]);

/** Compara dos semver X.Y.Z; devuelve <0 si a<b, 0 si iguales, >0 si a>b. */
export function compareVersions(a, b) {
  const ma = SEMVER.exec(String(a ?? ""));
  const mb = SEMVER.exec(String(b ?? ""));
  if (!ma && !mb) return 0;
  if (!ma) return -1;
  if (!mb) return 1;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(ma[i]) - Number(mb[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Validación semver abierta `^\d+\.\d+\.\d+$` con versión mínima `1.0.12`. */
export function isValidVersion(version) {
  if (typeof version !== "string") return false;
  const match = SEMVER.exec(version);
  if (!match) return false;
  // Rechaza ceros a la izquierda salvo "0"
  for (let i = 1; i <= 3; i++) {
    if (match[i].length > 1 && match[i].startsWith("0")) return false;
  }
  return compareVersions(version, MIN_VERSION) >= 0;
}

/**
 * Clasifica el proveedor de una clave de modelo priorizando siempre el campo explícito `provider`
 * y usando respaldo ampliado por nombre de modelo para no fugar registros a `other`.
 */
export function classifyModelProvider(key, explicitProvider = null) {
  if (typeof explicitProvider === "string" && PROVIDERS.includes(explicitProvider)) {
    return explicitProvider;
  }
  const lower = String(key ?? "").trim().toLowerCase();
  if (!lower || lower === "other") return "other";
  if (
    lower.startsWith("claude") ||
    lower.includes("haiku") ||
    lower.includes("sonnet") ||
    lower.includes("opus") ||
    lower.includes("fable")
  ) return "claude";
  if (
    lower.startsWith("codex") ||
    lower.startsWith("gpt-5") || lower.startsWith("gpt-6") || lower.startsWith("gpt5") || lower.startsWith("gpt6") ||
    lower.includes("codex") || lower.includes("luna") || lower.includes("spark") ||
    /^o[134](?:[-_.]|$)/.test(lower)
  ) return "codex";
  if (
    lower.startsWith("google") ||
    lower.includes("gemini") || lower.includes("antigravity") || lower === "agy" || lower.startsWith("agy_") || lower.startsWith("agy-") ||
    lower.includes("neon") || lower.includes("carbon") || lower.includes("hydrogen") || lower.includes("orchestrator")
  ) return "google";
  return "other";
}

/**
 * Normaliza la clave de `models` combinando `provider` explícito + clave de modelo para que nunca
 * se pierda el proveedor en `other`.
 */
export function normalizeModelKey(key, explicitProvider = null) {
  const lower = String(key ?? "").trim().toLowerCase();
  const provider = classifyModelProvider(lower, explicitProvider);
  if (METRICS.models.includes(lower) && lower !== "other") return lower;
  if (provider === "claude") {
    if (lower.includes("haiku")) return "claude_haiku";
    if (lower.includes("sonnet")) return "claude_sonnet";
    if (lower.includes("opus")) return "claude_opus";
    return "claude_other";
  }
  if (provider === "codex") {
    if (lower.includes("gpt-6") || lower.includes("gpt6") || lower.includes("luna")) return "codex_gpt6";
    if (lower.includes("gpt-5") || lower.includes("gpt5")) return "codex_gpt5";
    return "codex_other";
  }
  if (provider === "google") {
    if (lower.includes("orchestrator")) return "google_orchestrator";
    if (lower.includes("neon")) return "google_neon";
    if (lower.includes("carbon")) return "google_carbon";
    if (lower.includes("hydrogen")) return "google_hydrogen";
    return "google_other";
  }
  return "other";
}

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
function allowedObject(obj, requiredKeys, optionalKeys = []) {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return false;
  const keys = Object.keys(obj);
  if (!requiredKeys.every(key => Object.hasOwn(obj, key))) return false;
  return keys.every(key => requiredKeys.includes(key) || optionalKeys.includes(key));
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

/** Motivo del rechazo o null. Solo para pruebas y contadores internos: el Worker responde 400 sin detalle. */
export function batchProblem(body, now = Date.now()) {
  if (body !== null && typeof body === "object" && FORBIDDEN_FIELDS.some(field => Object.hasOwn(body, field))) return "forbidden_field";
  if (!allowedObject(body, ["schema", "batchId", "version", "scope", "events"], ["channel", "platform"])) return "shape";
  if (body.schema !== SCHEMA) return "schema";
  if (typeof body.batchId !== "string" || !UUID.test(body.batchId)) return "batch_id";
  if (!isValidVersion(body.version)) return "version";
  if (body.channel !== undefined && (typeof body.channel !== "string" || !CHANNELS.includes(body.channel))) return "channel";
  if (body.platform !== undefined && (typeof body.platform !== "string" || !PLATFORMS.includes(body.platform))) return "platform";
  if (!SCOPES.includes(body.scope)) return "scope";
  if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > MAX_EVENTS) return "events";
  const earliest = earliestDay(now), today = dayAt(now);
  const unique = new Set();
  for (const event of body.events) {
    if (event !== null && typeof event === "object" && FORBIDDEN_FIELDS.some(field => Object.hasOwn(event, field))) return "forbidden_field";
    const measure = typeof event?.metric === "string" && Object.hasOwn(HISTOGRAM_EDGES, event.metric);
    if (!allowedObject(event, ["day", "metric", "key", measure ? "counts" : "value"], ["provider"])) return "event_shape";
    if (!validDay(event.day) || event.day < earliest || event.day > today) return "day";
    if (typeof event.metric !== "string" || !Object.hasOwn(METRICS, event.metric)) return "metric";
    if (event.provider !== undefined && (typeof event.provider !== "string" || !PROVIDERS.includes(event.provider))) return "provider";
    if (typeof event.key !== "string" || !METRICS[event.metric].includes(event.key)) return "key";
    if (body.scope === "automatic" && !AUTOMATIC_METRICS.includes(event.metric)) return "scope_metric";
    if (measure ? !validHistogram(event.counts)
      : !Number.isSafeInteger(event.value) || event.value < 1 || event.value > MAX_VALUE) return "value";
    const resolvedKey = event.metric === "models" ? normalizeModelKey(event.key, event.provider ?? null) : event.key;
    const identity = [event.day, event.metric, resolvedKey].join("|");
    if (unique.has(identity)) return "duplicate";
    unique.add(identity);
  }
  return null;
}

export function validateBatch(body, now = Date.now()) {
  return batchProblem(body, now) === null;
}

const PRESET_DAYS = Object.freeze({ today: 1, "24h": 1, "7d": 7, "30d": 30, "90d": 90 });
const ALLOWED_RANGE_PARAMS = new Set(["from", "to", "preset", "version", "platform", "channel", "includeDev"]);

export function parseRange(url, now = Date.now()) {
  const keys = [...url.searchParams.keys()];
  if (keys.some(key => !ALLOWED_RANGE_PARAMS.has(key))) return null;
  for (const k of ALLOWED_RANGE_PARAMS) {
    if (url.searchParams.getAll(k).length > 1) return null;
  }
  const today = dayAt(now);
  const preset = url.searchParams.get("preset");
  let from = url.searchParams.get("from");
  let to = url.searchParams.get("to");

  if (preset !== null) {
    if (!Object.hasOwn(PRESET_DAYS, preset) || from !== null || to !== null) return null;
    const length = PRESET_DAYS[preset];
    to = today;
    from = dayAt(now, 1 - length);
  } else {
    if (from === null || to === null) return null;
  }

  const version = url.searchParams.get("version") ?? "all";
  const platform = url.searchParams.get("platform") ?? "all";
  const includeDev = url.searchParams.get("includeDev");
  let channel = url.searchParams.get("channel");
  if (includeDev !== null) {
    if (!["true", "false", "1", "0"].includes(includeDev) || channel !== null) return null;
    channel = includeDev === "true" || includeDev === "1" ? "all" : "release";
  }
  if (channel === null) channel = "release";

  if (
    !validDay(from) || !validDay(to) || from > to || to > today || from < dayAt(now, -89)
    || (Date.parse(to) - Date.parse(from)) / DAY_MS >= 90
    || (version !== "all" && !isValidVersion(version))
    || (platform !== "all" && !FILTER_PLATFORMS.includes(platform))
    || !["release", "dev", "all"].includes(channel)
  ) return null;

  return { from, to, version, platform, channel };
}

/**
 * Forma canónica que se resume en el recibo. Un lote sin `channel` ni `platform` (1.0.12–1.0.32) produce
 * exactamente la misma que antes de v3: si se aceptó antes del despliegue y se reintenta después, el
 * hash coincide y no se rechaza como conflicto.
 */
export function canonicalBatch(body) {
  const events = body.events.map(({ day, metric, key, provider, value, counts }) => {
    const resolvedKey = metric === "models" ? normalizeModelKey(key, provider ?? null) : key;
    return {
      day,
      metric,
      key: resolvedKey,
      ...(Object.hasOwn(HISTOGRAM_EDGES, metric) ? { counts } : { value })
    };
  });
  events.sort((a, b) => {
    const x = a.day + "|" + a.metric + "|" + a.key, y = b.day + "|" + b.metric + "|" + b.key;
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return JSON.stringify({
    schema: body.schema,
    batchId: body.batchId,
    version: body.version,
    ...(body.channel === undefined ? {} : { channel: body.channel }),
    ...(body.platform === undefined ? {} : { platform: body.platform }),
    scope: body.scope,
    events
  });
}
