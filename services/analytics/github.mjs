import { boundedJson } from "./access.mjs";

// Descargas públicas de Duovra para Windows en GitHub Releases (yagues1/duovra).
//
// Qué se cuenta: solo los paquetes de la aplicación de cada release publicada (no borradores):
//   · instaladores: Duovra-<versión>-windows-x64-setup.exe (y el formato antiguo Duovra_<versión>_x64-setup.exe)
//   · portátiles:   Duovra-<versión>-windows-x64-portable.zip
// Qué no se cuenta: firmas (.sig), SHA256SUMS.txt, build.json, latest.json (metadatos del
// actualizador), archivos de código fuente ni cualquier otro adjunto.
//
// Son descargas de archivos, no instalaciones ni usuarios: incluyen repeticiones y las
// actualizaciones automáticas (el actualizador descarga el instalador). GitHub solo expone el
// acumulado, así que no hay serie histórica.
//
// GitHub no se consulta en cada petición del panel: la tarea programada lo refresca cada hora y
// se sirve el último resultado válido guardado en D1 (solo la primera vez se consulta en línea).

const RELEASES = "https://api.github.com/repos/yagues1/duovra/releases";
export const GITHUB_REFRESH_MS = 60 * 60_000;
export const GITHUB_STALE_MS = 3 * 60 * 60_000;
const MIN_BACKOFF_MS = 15 * 60_000, MAX_BACKOFF_MS = 6 * 60 * 60_000;
const MAX_PAGES = 10, DEADLINE_MS = 8_000;
const ASSET = /^Duovra[-_]v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?[-_](?:windows-)?x64[-_](setup\.exe|portable\.zip)$/i;
const TAG = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)$/;

/** "installer", "portable" o null (archivo auxiliar que no se contabiliza). */
export function classifyAsset(name) {
  const match = typeof name === "string" && name.length <= 200 ? ASSET.exec(name) : null;
  if (!match) return null;
  return match[1].toLowerCase() === "setup.exe" ? "installer" : "portable";
}

export function compareVersions(a, b) {
  const [ca, pa = ""] = a.split("-", 2), [cb, pb = ""] = b.split("-", 2);
  const na = ca.split(".").map(Number), nb = cb.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (na[i] !== nb[i]) return na[i] - nb[i];
  if (pa === pb) return 0;
  if (!pa) return 1; // 1.0.0 > 1.0.0-beta
  if (!pb) return -1;
  return pa.localeCompare(pb, "en", { numeric: true });
}

/** Agrega las releases en recuentos por versión. Lanza si la respuesta no es coherente. */
export function summarize(releases) {
  const seen = new Set(), versions = new Map();
  let installers = 0, portables = 0;
  for (const release of releases) {
    if (release?.draft === true) continue;
    if (!Array.isArray(release?.assets) || release.assets.length > 100) throw new Error("invalid release");
    const tag = typeof release.tag_name === "string" ? TAG.exec(release.tag_name) : null;
    for (const asset of release.assets) {
      if (!Number.isSafeInteger(asset?.id) || seen.has(asset.id) || !Number.isSafeInteger(asset.download_count) || asset.download_count < 0) {
        throw new Error("invalid asset");
      }
      seen.add(asset.id);
      const kind = classifyAsset(asset.name);
      if (!kind || !tag) continue;
      const row = versions.get(tag[1]) ?? { version: tag[1], installers: 0, portables: 0 };
      if (kind === "installer") { row.installers += asset.download_count; installers += asset.download_count; }
      else { row.portables += asset.download_count; portables += asset.download_count; }
      versions.set(tag[1], row);
    }
  }
  const total = installers + portables;
  if (!Number.isSafeInteger(total)) throw new Error("overflow");
  return { total, installers, portables, versions: [...versions.values()].sort((a, b) => compareVersions(b.version, a.version)) };
}

function rateLimitRetry(response, now) {
  const retryAfter = Number(response.headers.get("Retry-After"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return now + retryAfter * 1000;
  const reset = Number(response.headers.get("X-RateLimit-Reset"));
  if (Number.isFinite(reset) && reset > 0) return reset * 1000;
  return now + MIN_BACKOFF_MS;
}
const clampRetry = (at, now) => Math.min(now + MAX_BACKOFF_MS, Math.max(now + MIN_BACKOFF_MS, at));

/**
 * Consulta todas las páginas de releases. Un reintento controlado ante fallos de red o 5xx;
 * nunca ante límites de peticiones (se respeta el momento de reinicio que indica GitHub).
 */
export async function fetchGithubDownloads({ fetcher = fetch, token, now = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "Duovra-Analytics", "X-GitHub-Api-Version": "2022-11-28" };
  if (typeof token === "string" && token.length > 0) headers.Authorization = "Bearer " + token;
  const signal = AbortSignal.timeout(DEADLINE_MS);
  const releases = [];
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      let response;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await fetcher(RELEASES + "?per_page=100&page=" + page, { headers, redirect: "manual", cache: "no-store", signal });
        } catch (error) {
          if (signal.aborted || attempt === 1) throw error;
          await sleep(400);
          continue;
        }
        if (response.status >= 500 && attempt === 0) { await sleep(400); continue; }
        break;
      }
      if (response.status === 403 || response.status === 429) {
        return { ok: false, error: "rate_limited", retryAt: clampRetry(rateLimitRetry(response, now), now) };
      }
      if (!response.ok) return { ok: false, error: "unavailable", retryAt: now + MIN_BACKOFF_MS };
      const body = await boundedJson(response, 5_000_000);
      if (!Array.isArray(body) || body.length > 100) return { ok: false, error: "unavailable", retryAt: now + MIN_BACKOFF_MS };
      releases.push(...body);
      if (!/rel="next"/.test(response.headers.get("Link") ?? "")) {
        return { ok: true, summary: summarize(releases) };
      }
    }
  } catch {
    // Red, tiempo agotado o datos incoherentes: nunca se convierte en cero descargas.
  }
  return { ok: false, error: "unavailable", retryAt: now + MIN_BACKOFF_MS };
}

/** Último estado guardado (una sola fila) o null. */
export async function readGithubCache(db) {
  const [result] = await db.batch([db.prepare("SELECT summary, observed_at, checked_at, last_error, retry_after FROM github_downloads WHERE id = 1").bind()]);
  const row = result?.results?.[0];
  if (!row) return null;
  let summary = null;
  try { summary = row.summary ? JSON.parse(row.summary) : null; } catch { summary = null; }
  return { summary, observedAt: row.observed_at ?? null, checkedAt: row.checked_at, lastError: row.last_error ?? null, retryAfter: Number(row.retry_after) || 0 };
}

export function githubRefreshDue(cache, now) {
  if (!cache) return true;
  if (now < cache.retryAfter) return false;
  const checked = Date.parse(cache.checkedAt);
  return !Number.isFinite(checked) || now - checked >= GITHUB_REFRESH_MS;
}

/** Consulta GitHub y guarda el resultado; un fallo conserva el último resultado válido. */
export async function refreshGithub(db, { fetcher, token, now = Date.now(), sleep } = {}) {
  const result = await fetchGithubDownloads({ fetcher, token, now, sleep });
  const checked = new Date(now).toISOString();
  if (result.ok) {
    await db.batch([db.prepare(`INSERT INTO github_downloads (id, summary, observed_at, checked_at, last_error, retry_after)
      VALUES (1, ?, ?, ?, NULL, 0)
      ON CONFLICT(id) DO UPDATE SET summary = excluded.summary, observed_at = excluded.observed_at,
        checked_at = excluded.checked_at, last_error = NULL, retry_after = 0`).bind(JSON.stringify(result.summary), checked, checked)]);
  } else {
    await db.batch([db.prepare(`INSERT INTO github_downloads (id, summary, observed_at, checked_at, last_error, retry_after)
      VALUES (1, NULL, NULL, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET checked_at = excluded.checked_at, last_error = excluded.last_error,
        retry_after = excluded.retry_after`).bind(checked, result.error, result.retryAt)]);
  }
  return readGithubCache(db);
}

/** Campos de la respuesta de /api/v1/stats. `githubDownloads` = instaladores + portátiles. */
export function githubFields(cache, now = Date.now()) {
  const summary = cache?.summary ?? null;
  const observed = cache?.observedAt ? Date.parse(cache.observedAt) : NaN;
  const status = !summary ? "unavailable" : (Number.isFinite(observed) && now - observed <= GITHUB_STALE_MS ? "fresh" : "stale");
  return {
    githubDownloads: summary ? summary.total : null,
    githubObservedAt: summary ? cache.observedAt : null,
    github: {
      status,
      observedAt: summary ? cache.observedAt : null,
      checkedAt: cache?.checkedAt ?? null,
      lastError: cache?.lastError ?? null,
      total: summary?.total ?? null,
      installers: summary?.installers ?? null,
      portables: summary?.portables ?? null,
      versions: summary?.versions ?? []
    }
  };
}

/**
 * Para /api/v1/stats: sirve la caché. Solo si nunca hubo un resultado válido y toca intentarlo,
 * consulta en línea (primera vez tras el despliegue). Un fallo de caché nunca rompe las estadísticas.
 */
export async function githubForStats(db, { fetcher, token, now = Date.now(), background } = {}) {
  try {
    let cache = await readGithubCache(db);
    if (githubRefreshDue(cache, now)) {
      if (!cache?.summary) cache = await refreshGithub(db, { fetcher, token, now });
      else if (typeof background === "function") background(refreshGithub(db, { fetcher, token, now }).catch(() => {}));
    }
    return githubFields(cache, now);
  } catch {
    return githubFields(null, now);
  }
}
