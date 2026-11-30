-- Caché de las descargas públicas de GitHub Releases (métrica externa, no procede de dispositivos).
-- Una sola fila con el último resultado válido agregado (recuentos por versión de instaladores y
-- portátiles), cuándo se obtuvo, cuándo se intentó por última vez y hasta cuándo no se reintenta
-- tras un límite de peticiones. No contiene datos personales ni credenciales.
-- Migración aditiva: no toca las tablas de estadísticas.
CREATE TABLE IF NOT EXISTS github_downloads (
  id INTEGER PRIMARY KEY NOT NULL CHECK(id = 1),
  summary TEXT,
  observed_at TEXT,
  checked_at TEXT NOT NULL,
  last_error TEXT CHECK(last_error IS NULL OR last_error IN ('rate_limited', 'unavailable')),
  retry_after INTEGER NOT NULL DEFAULT 0 CHECK(typeof(retry_after) = 'integer' AND retry_after >= 0)
);
