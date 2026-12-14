-- Duovra Analytics v3: separación de canal (release/dev), plataforma exacta, duración de turnos por
-- proveedor, instantáneas diarias de descargas de GitHub y meta-salud de ingesta (sin PII ni IP).
-- Migración aditiva y sin pérdida de datos: conserva todos los registros históricos de analytics_totals
-- con channel = 'release' y platform = 'unknown'.

CREATE TABLE analytics_totals_v3 (
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'release' CHECK(channel IN ('release', 'dev')),
  platform TEXT NOT NULL DEFAULT 'unknown' CHECK(platform IN ('win-x64', 'macos-arm64', 'macos-x64', 'linux-appimage', 'linux-deb', 'unknown')),
  scope TEXT NOT NULL CHECK(scope IN ('automatic', 'optional')),
  metric TEXT NOT NULL,
  category TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0 CHECK(typeof(value) = 'integer' AND value >= 0),
  reports INTEGER NOT NULL CHECK(typeof(reports) = 'integer' AND reports >= 1),
  c0 INTEGER NOT NULL DEFAULT 0, c1 INTEGER NOT NULL DEFAULT 0, c2 INTEGER NOT NULL DEFAULT 0,
  c3 INTEGER NOT NULL DEFAULT 0, c4 INTEGER NOT NULL DEFAULT 0, c5 INTEGER NOT NULL DEFAULT 0,
  c6 INTEGER NOT NULL DEFAULT 0, c7 INTEGER NOT NULL DEFAULT 0, c8 INTEGER NOT NULL DEFAULT 0,
  CHECK((metric IN ('session_seconds', 'startup_ms', 'ram_mib', 'cpu_percent', 'turn_duration_ms') AND value = 0)
    OR (metric NOT IN ('session_seconds', 'startup_ms', 'ram_mib', 'cpu_percent', 'turn_duration_ms') AND c0+c1+c2+c3+c4+c5+c6+c7+c8 = 0)),
  PRIMARY KEY(day, version, channel, platform, scope, metric, category)
) WITHOUT ROWID;

INSERT INTO analytics_totals_v3 (
  day, version, channel, platform, scope, metric, category, value, reports,
  c0, c1, c2, c3, c4, c5, c6, c7, c8
)
SELECT
  day, version, 'release', 'unknown', scope, metric, category, value, reports,
  c0, c1, c2, c3, c4, c5, c6, c7, c8
FROM analytics_totals;

DROP TABLE analytics_totals;
ALTER TABLE analytics_totals_v3 RENAME TO analytics_totals;

-- Sin índices secundarios: D1 cobra una escritura por índice y todas las lecturas acotan por `day`, primera
-- columna de la clave. Así una fila nueva cuesta 1 escritura en lugar de 4.

-- El tope diario vive solo en el código (MAX_DAILY_EVENTS y MAX_DAILY_BATCHES): el CHECK anterior lo fijaba en
-- 5000 filas y 1000 lotes, y subirlo en el código habría hecho fallar la recepción.
CREATE TABLE telemetry_budget_v3 (
  day TEXT PRIMARY KEY NOT NULL,
  events INTEGER NOT NULL CHECK(typeof(events) = 'integer' AND events >= 0),
  batches INTEGER NOT NULL DEFAULT 0 CHECK(typeof(batches) = 'integer' AND batches >= 0)
) WITHOUT ROWID;
INSERT INTO telemetry_budget_v3 (day, events, batches) SELECT day, events, batches FROM telemetry_budget;
DROP TABLE telemetry_budget;
ALTER TABLE telemetry_budget_v3 RENAME TO telemetry_budget;

-- Instantáneas diarias de descargas en GitHub Releases (acumulado por día UTC y desglose por release).
CREATE TABLE IF NOT EXISTS github_download_snapshots (
  day TEXT PRIMARY KEY NOT NULL,
  total INTEGER NOT NULL CHECK(typeof(total) = 'integer' AND total >= 0),
  installers INTEGER NOT NULL CHECK(typeof(installers) = 'integer' AND installers >= 0),
  portables INTEGER NOT NULL CHECK(typeof(portables) = 'integer' AND portables >= 0),
  versions_json TEXT NOT NULL,
  observed_at TEXT NOT NULL
);

-- Meta-salud de ingesta: marca temporal del último lote aceptado (sin IP ni identificadores).
CREATE TABLE IF NOT EXISTS ingest_meta (
  id INTEGER PRIMARY KEY NOT NULL CHECK(id = 1),
  last_accepted_at TEXT,
  last_accepted_version TEXT,
  last_accepted_channel TEXT CHECK(last_accepted_channel IS NULL OR last_accepted_channel IN ('release', 'dev'))
);

-- Contadores cerrados de peticiones rechazadas (4xx) por hora UTC y motivo (sin payload ni IP).
CREATE TABLE IF NOT EXISTS ingest_rejections (
  day TEXT NOT NULL,
  hour_utc TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN (
    'forbidden_field', 'shape', 'schema', 'batch_id', 'version', 'channel', 'platform',
    'scope', 'events', 'event_shape', 'day', 'metric', 'key', 'provider', 'scope_metric',
    'value', 'duplicate', 'malformed_json', 'unsupported_media_type', 'body_too_large',
    'batch_conflict', 'rate_limited', 'invalid_query', 'method_not_allowed'
  )),
  count INTEGER NOT NULL DEFAULT 0 CHECK(typeof(count) = 'integer' AND count >= 0),
  PRIMARY KEY(day, hour_utc, reason)
);
CREATE INDEX IF NOT EXISTS ingest_rejections_day ON ingest_rejections(day, hour_utc);
