import { boundedJson } from "./access.mjs";
import { dayAt } from "./contract.mjs";

// Descargas públicas de Duovra en GitHub Releases (yagues1/duovra).
//
// Qué se cuenta: solo los paquetes de la aplicación de cada release publicada (no borradores):
//   · instaladores: setup.exe (Windows), .dmg (macOS), .deb (Linux)
//   · portátiles:   portable.zip (Windows), .AppImage (Linux), .tar.gz (si no es fuente)
// Qué no se cuenta: firmas (.sig), SHA256SUMS.txt, build.json, latest.json (metadatos del
// actualizador), archivos de código fuente ni cualquier otro adjunto.
//
// Además de la caché en D1 (`github_downloads`), cada consulta válida actualiza la instantánea del
// día UTC en `github_download_snapshots` para ofrecer delta diario y evolución acumulada.

const RELEASES = "https://api.github.com/repos/yagues1/duovra/releases";
export const GITHUB_REFRESH_MS = 60 * 60_000;
export const GITHUB_STALE_MS = 3 * 60 * 60_000;
const MIN_BACKOFF_MS = 15 * 60_000, MAX_BACKOFF_MS = 6 * 60 * 60_000;
const MAX_PAGES = 10, DEADLINE_MS = 8_000;
const WIN_ASSET = /^Duovra[-_]v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?[-_](?:windows-)?x64[-_](setup\.exe|portable\.zip)$/i;
const MAC_ASSET = /^Duovra[-_]v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?[-_](?:macos|darwin|aarch64|arm64|x64|universal)[^/]*\.(dmg)$/i;
const LINUX_ASSET = /^Duovra[-_]v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?[-_](?:linux|amd64|x64|x86_64)[^/]*\.(deb|AppImage)$/i;
const TAG = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)$/;

/** "installer", "portable" o null (archivo auxiliar que no se contabiliza). */
export function classifyAsset(name) {
  if (typeof name !== "string" || name.length > 200) return null;
  if (/\.(sig|sha256|txt|json)$/i.test(name)) return null;
  const win = WIN_ASSET.exec(name);
  if (win) return win[1].toLowerCase() === "setup.exe" ? "installer" : "portable";
  if (MAC_ASSET.test(name)) return "installer";
  const lin = LINUX_ASSET.exec(name);
  if (lin) return lin[1].toLowerCase() === "deb" ? "installer" : "portable";
  return null;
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
    const publishedAt = typeof release.published_at === "string" && Number.isFinite(Date.parse(release.published_at))
      ? release.published_at.slice(0, 10)
      : null;
    for (const asset of release.assets) {
      if (!Number.isSafeInteger(asset?.id) || seen.has(asset.id) || !Number.isSafeInteger(asset.download_count) || asset.download_count < 0) {
        throw new Error("invalid asset");
      }
      seen.add(asset.id);
      const kind = classifyAsset(asset.name);
      if (!kind || !tag) continue;
      const row = versions.get(tag[1]) ?? { version: tag[1], installers: 0, portables: 0, ...(publishedAt ? { publishedDay: publishedAt } : {}) };
      if (kind === "installer") { row.installers += asset.download_count; installers += asset.download_count; }
      else { row.portables += asset.download_count; portables += asset.download_count; }
      versions.set(tag[1], row);
    }
  }
  const total = installers + portables;
  if (!Number.isSafeInteger(total)) throw new Error("overflow");
  return {
    total,
    installers,
    portables,
    versions: [...versions.values()].sort((a, b) => compareVersions(b.version, a.version))
  };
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
 * Consulta todas las páginas de releases. Devuelve { ok: true, summary } o
 * { ok: false, error: "rate_limited" | "unavailable", retryAt }.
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

/** Compatibilidad directa sin caché D1 (tests antiguos). */
export async function githubDownloads({ fetcher = fetch, now = Date.now(), token } = {}) {
  const res = await fetchGithubDownloads({ fetcher, now, token, sleep: () => Promise.resolve() });
  if (!res.ok) return { githubDownloads: null, githubObservedAt: null };
  return { githubDownloads: res.summary.total, githubObservedAt: new Date(now).toISOString() };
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

/** Descargas acumuladas por versión de una instantánea: { "1.0.32": 120, … }. */
function versionTotals(json) {
  try {
    return Object.fromEntries(JSON.parse(json).map(v => [v.version, (v.installers ?? 0) + (v.portables ?? 0)]));
  } catch {
    return {};
  }
}

/** Instantáneas diarias ordenadas por día UTC ascendente (vacío si la tabla aún no existe). */
export async function readGithubSnapshots(db, fromDay = null, toDay = null) {
  try {
    let query = "SELECT day, total, installers, portables, versions_json, observed_at FROM github_download_snapshots";
    const args = [];
    if (fromDay && toDay) {
      // Incluye un día anterior a `fromDay` como línea base para calcular delta del primer día.
      const prevFrom = dayAt(Date.parse(fromDay + "T00:00:00Z"), -1);
      query += " WHERE day BETWEEN ? AND ?";
      args.push(prevFrom, toDay);
    }
    query += " ORDER BY day ASC";
    const [result] = await db.batch([db.prepare(query).bind(...args)]);
    return (result?.results ?? []).map(row => ({
      day: row.day,
      total: Number(row.total) || 0,
      installers: Number(row.installers) || 0,
      portables: Number(row.portables) || 0,
      versions: versionTotals(row.versions_json),
      observedAt: row.observed_at
    }));
  } catch {
    return [];
  }
}

export function githubRefreshDue(cache, now) {
  if (!cache) return true;
  if (now < cache.retryAfter) return false;
  const checked = Date.parse(cache.checkedAt);
  return !Number.isFinite(checked) || now - checked >= GITHUB_REFRESH_MS;
}

/** Consulta GitHub y guarda el resultado + instantánea diaria UTC; un fallo conserva el último válido. */
export async function refreshGithub(db, { fetcher, token, now = Date.now(), sleep } = {}) {
  const result = await fetchGithubDownloads({ fetcher, token, now, sleep });
  const checked = new Date(now).toISOString();
  const today = dayAt(now);
  if (result.ok) {
    const serialized = JSON.stringify(result.summary);
    await db.batch([
      db.prepare(`INSERT INTO github_downloads (id, summary, observed_at, checked_at, last_error, retry_after)
        VALUES (1, ?, ?, ?, NULL, 0)
        ON CONFLICT(id) DO UPDATE SET summary = excluded.summary, observed_at = excluded.observed_at,
          checked_at = excluded.checked_at, last_error = NULL, retry_after = 0`).bind(serialized, checked, checked)
    ]);
    try {
      await db.batch([
        db.prepare(`INSERT INTO github_download_snapshots (day, total, installers, portables, versions_json, observed_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(day) DO UPDATE SET total = excluded.total, installers = excluded.installers,
            portables = excluded.portables, versions_json = excluded.versions_json, observed_at = excluded.observed_at`)
          .bind(today, result.summary.total, result.summary.installers, result.summary.portables,
            JSON.stringify(result.summary.versions), checked)
      ]);
    } catch {
      // Si la migración 0004 aún no se aplicó, no rompe la caché principal.
    }
  } else {
    await db.batch([db.prepare(`INSERT INTO github_downloads (id, summary, observed_at, checked_at, last_error, retry_after)
      VALUES (1, NULL, NULL, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET checked_at = excluded.checked_at, last_error = excluded.last_error,
        retry_after = excluded.retry_after`).bind(checked, result.error, result.retryAt)]);
  }
  return readGithubCache(db);
}

/**
 * Construye los campos de GitHub para `/api/v1/stats`, incluyendo deltas diarios e historial
 * de instantáneas y cruce rápido de la última release frente a aperturas reales.
 */
export function githubFields(cache, now = Date.now(), { snapshots = [], range = null, versionBreakdown = [] } = {}) {
  const summary = cache?.summary ?? null;
  const observed = cache?.observedAt ? Date.parse(cache.observedAt) : NaN;
  const status = !summary ? "unavailable" : (Number.isFinite(observed) && now - observed <= GITHUB_STALE_MS ? "fresh" : "stale");
  const today = dayAt(now);

  // Construye serie diaria con delta entre instantáneas consecutivas.
  const dailySeries = [];
  for (let i = 0; i < snapshots.length; i++) {
    const cur = snapshots[i];
    const prev = i > 0 ? snapshots[i - 1] : null;
    const delta = prev ? Math.max(0, cur.total - prev.total) : null;
    if (!range || (cur.day >= range.from && cur.day <= range.to)) {
      dailySeries.push({ day: cur.day, total: cur.total, delta });
    }
  }
  const todaySnapIdx = snapshots.findIndex(s => s.day === today);
  const todayDelta = todaySnapIdx > 0
    ? Math.max(0, snapshots[todaySnapIdx].total - snapshots[todaySnapIdx - 1].total)
    : null;

  let periodDelta = null, periodVersions = null;
  if (range && snapshots.length >= 2) {
    const inRange = snapshots.filter(s => s.day >= range.from && s.day <= range.to);
    const baseline = [...snapshots].reverse().find(s => s.day < range.from) ?? inRange[0];
    const latestInRange = inRange[inRange.length - 1];
    if (baseline && latestInRange && latestInRange.day > baseline.day) {
      periodDelta = Math.max(0, latestInRange.total - baseline.total);
      // Descargas del periodo por release: una versión ausente en la línea base partía de cero.
      periodVersions = version => Math.max(0, (latestInRange.versions?.[version] ?? 0) - (baseline.versions?.[version] ?? 0));
    }
  }

  const versions = (summary?.versions ?? []).map(v => {
    const vb = versionBreakdown.find(row => row.version === v.version);
    const downloads = (v.installers ?? 0) + (v.portables ?? 0);
    const opens = vb?.opens ?? null;
    return {
      ...v,
      downloads,
      periodDownloads: periodVersions ? periodVersions(v.version) : null,
      opens,
      openToDownloadRatio: downloads > 0 && opens !== null ? Math.round(1000 * opens / downloads) / 10 : null
    };
  });

  const latestRelease = versions[0] ?? null;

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
      todayDelta,
      periodDelta,
      dailySeries,
      latestRelease,
      versions
    }
  };
}

/**
 * Para /api/v1/stats: sirve la caché + instantáneas diarias. Solo si nunca hubo un resultado válido
 * y toca intentarlo, consulta en línea. Un fallo de caché nunca rompe las estadísticas.
 */
export async function githubForStats(db, { fetcher, token, now = Date.now(), background, range = null, versionBreakdown = [] } = {}) {
  try {
    let cache = await readGithubCache(db);
    if (githubRefreshDue(cache, now)) {
      if (!cache?.summary) cache = await refreshGithub(db, { fetcher, token, now });
      else if (typeof background === "function") background(refreshGithub(db, { fetcher, token, now }).catch(() => {}));
    }
    const snapshots = await readGithubSnapshots(db, range?.from ?? null, range?.to ?? null);
    return githubFields(cache, now, { snapshots, range, versionBreakdown });
  } catch {
    return githubFields(null, now);
  }
}
