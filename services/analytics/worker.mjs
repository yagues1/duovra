import { accessConfig, boundedJson, verifyAccess } from "./access.mjs";
import { batchProblem, dayAt, earliestDay, LIVE_DAYS, MAX_BODY_BYTES, parseRange } from "./contract.mjs";
import {
  budgetLimits, ingest, IngestCapacityError, purge,
  readIngestHealth, readStats, recordRejection
} from "./database.mjs";
import { githubForStats, githubRefreshDue, readGithubCache, refreshGithub } from "./github.mjs";
import {
  clearCookie, completeLogin, FLOW_COOKIE, googleConfig, nativeRedirect, nativeStart,
  nativeToken, SESSION_COOKIE, startLogin, verifyBearer, verifySession, webSessionCookie
} from "./google-auth.mjs";

const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY"
};
function json(status, data, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...HEADERS, ...headers } });
}
function failure(status, error) {
  return json(status, { error }, status === 429 ? { "Retry-After": "60" } : {});
}
async function limited(binding, key) {
  if (!binding || typeof binding.limit !== "function") throw new Error("missing limiter");
  return !(await binding.limit({ key })).success;
}
// Autenticación del panel: Cloudflare Access (por defecto) o inicio de sesión con Google en el propio
// Worker (AUTH_MODE="google", sin Zero Trust). En ambos casos el Worker verifica cada petición.
function authConfig(env) {
  if (env.AUTH_MODE === "google") { const c = googleConfig(env); return c && { mode: "google", ...c }; }
  if (env.AUTH_MODE === undefined || env.AUTH_MODE === "" || env.AUTH_MODE === "access") { const c = accessConfig(env); return c && { mode: "access", ...c }; }
  return null;
}
function authorized(request, config, fetcher, now) {
  return config.mode === "google" ? verifySession(request, config, now) : verifyAccess(request, config, { fetcher, now });
}
async function authorizeApi(request, config, fetcher, now) {
  if (config.mode === "google" && request.headers.has("Authorization")) {
    const bearer = await verifyBearer(request, config, now);
    if (bearer === "invalid") return json(401, { error: "invalid_token" }, { "WWW-Authenticate": 'Bearer error="invalid_token"' });
    if (bearer !== "valid") return failure(403, "forbidden");
    return null;
  }
  if (!await authorized(request, config, fetcher, now)) return failure(403, "forbidden");
  return null;
}
function page(status, title, body, headers = {}) {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#151716;color:#e8ece9;font:16px system-ui,sans-serif}main{max-width:22rem;padding:2rem;text-align:center}a{display:inline-block;margin-top:1rem;padding:.7rem 1.2rem;border-radius:.6rem;background:#C4F25A;color:#151716;text-decoration:none;font-weight:600}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, { status, headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", ...headers } });
}
const SIGNED_OUT = '<h1>Sesión cerrada · Signed out</h1><a href="/auth/login">Iniciar sesión · Sign in</a>';
const DENIED = '<h1>Acceso denegado · Access denied</h1><p>Esta cuenta no está autorizada. · This account is not authorized.</p><a href="/auth/login">Reintentar · Retry</a>';
function originIp(request) {
  const ip = request.headers.get("CF-Connecting-IP");
  // La IP solo se usa como clave efímera del limitador nativo de Cloudflare (60 s). Nunca se guarda
  // en D1, no se registra, no se combina con el lote y no interviene en ninguna estadística.
  return typeof ip === "string" && ip.length <= 45 && /^[\da-f:.]+$/i.test(ip) ? ip : null;
}
export function analyticsRole(env) {
  const role = env.ANALYTICS_ROLE;
  if (role === undefined || role === "") return "combined";
  return role === "ingest" || role === "dashboard" ? role : null;
}
const WORKERS_DEV = /^[a-z0-9](?:[a-z0-9-]{0,62})\.[a-z0-9](?:[a-z0-9-]{0,62})\.workers\.dev$/;
function configuredOrigin(env, role) {
  try {
    const raw = env.ANALYTICS_ORIGIN, url = new URL(raw);
    if (typeof raw !== "string" || url.protocol !== "https:" || raw !== url.origin || url.port || url.username || url.password) return null;
    if (url.hostname.endsWith(".pages.dev")) return null;
    if (url.hostname.endsWith(".workers.dev") && (role === "combined" || !WORKERS_DEV.test(url.hostname))) return null;
    return url.origin;
  } catch { return null; }
}

export function createWorker({ fetcher = fetch, clock = Date.now } = {}) {
  return {
    async fetch(request, env, ctx) {
      try {
        const url = new URL(request.url), now = clock();
        const role = analyticsRole(env);
        const origin = role && configuredOrigin(env, role);
        if (!origin) return failure(503, "unavailable");
        if (url.origin !== origin) return failure(403, "forbidden");
        // El Worker público de ingestión no sirve nada más; el privado no recibe ingestión.
        if (role === "ingest" && url.pathname !== "/api/v1/ingest") return failure(404, "not_found");
        if (role === "dashboard" && url.pathname === "/api/v1/ingest") return failure(404, "not_found");

        if (url.pathname === "/api/v1/ingest") {
          if (request.method !== "POST") {
            if (env.INGEST_ENABLED === "true" && env.ANALYTICS) await recordRejection(env.ANALYTICS, "method_not_allowed", now);
            return json(405, { error: "method_not_allowed" }, { Allow: "POST" });
          }
          if (env.INGEST_ENABLED !== "true" || !env.ANALYTICS || !env.INGEST_IP_LIMIT || !env.INGEST_SERVICE_LIMIT) return failure(503, "unavailable");
          if (url.search) {
            await recordRejection(env.ANALYTICS, "invalid_query", now);
            return failure(400, "invalid_request");
          }
          const ip = originIp(request);
          if (!ip) return failure(403, "forbidden");
          if (await limited(env.INGEST_IP_LIMIT, ip) || await limited(env.INGEST_SERVICE_LIMIT, "ingest")) {
            await recordRejection(env.ANALYTICS, "rate_limited", now);
            return failure(429, "rate_limited");
          }
          if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")
            || (request.headers.has("content-encoding") && request.headers.get("content-encoding") !== "identity")) {
            await recordRejection(env.ANALYTICS, "unsupported_media_type", now);
            return failure(415, "unsupported_media_type");
          }
          const length = request.headers.get("content-length");
          if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) {
            await recordRejection(env.ANALYTICS, "body_too_large", now);
            return failure(413, "body_too_large");
          }
          let body;
          try {
            body = await boundedJson(request, MAX_BODY_BYTES, true);
          } catch (error) {
            const reason = error?.message === "too_large" ? "body_too_large" : "malformed_json";
            await recordRejection(env.ANALYTICS, reason, now);
            return failure(reason === "body_too_large" ? 413 : 400, reason === "body_too_large" ? "body_too_large" : "invalid_request");
          }
          const problem = batchProblem(body, now);
          if (problem !== null) {
            await recordRejection(env.ANALYTICS, problem, now);
            return failure(400, "invalid_request");
          }
          try {
            if (!await ingest(env.ANALYTICS, body, now, budgetLimits(env))) {
              await recordRejection(env.ANALYTICS, "batch_conflict", now);
              return failure(409, "batch_conflict");
            }
          } catch (error) {
            if (error instanceof IngestCapacityError) {
              await recordRejection(env.ANALYTICS, "rate_limited", now);
              const retryAfter = Math.max(1, Math.ceil((Date.parse(dayAt(now, 1) + "T00:00:00Z") - now) / 1000));
              return json(429, { error: "rate_limited" }, { "Retry-After": String(retryAfter) });
            }
            throw error;
          }
          return json(202, { accepted: true });
        }

        if (url.pathname === "/auth/native/token") {
          const config = authConfig(env);
          if (role === "ingest" || config?.mode !== "google") return failure(404, "not_found");
          if (request.method !== "POST") return json(405, { error: "method_not_allowed" }, { Allow: "POST" });
          if (!env.ASSET_LIMIT) return failure(503, "unavailable");
          const ip = originIp(request);
          if (!ip) return failure(403, "forbidden");
          if (await limited(env.ASSET_LIMIT, ip)) return failure(429, "rate_limited");
          if (url.search || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")) return failure(400, "invalid_request");
          let body;
          try { body = await boundedJson(request, 4_096, true); } catch { return failure(400, "invalid_request"); }
          const exchanged = await nativeToken(body, config, now);
          return json(exchanged.status, exchanged.body);
        }

        if (url.pathname.startsWith("/auth/")) {
          const config = authConfig(env);
          if (role === "ingest" || config?.mode !== "google") return failure(404, "not_found");
          if (request.method !== "GET") return json(405, { error: "method_not_allowed" }, { Allow: "GET" });
          if (!env.ASSET_LIMIT) return failure(503, "unavailable");
          const ip = originIp(request);
          if (!ip) return failure(403, "forbidden");
          if (await limited(env.ASSET_LIMIT, ip)) return failure(429, "rate_limited");
          if (url.pathname === "/auth/native/start") {
            const native = nativeStart(url);
            if (!native) return failure(400, "invalid_request");
            if (!config.generation) return failure(503, "unavailable");
            const { location, setCookie } = await startLogin(origin, config, now, native);
            return new Response(null, { status: 302, headers: { ...HEADERS, Location: location, "Set-Cookie": setCookie } });
          }
          if (url.pathname === "/auth/login") {
            const { location, setCookie } = await startLogin(origin, config, now);
            return new Response(null, { status: 302, headers: { ...HEADERS, Location: location, "Set-Cookie": setCookie } });
          }
          if (url.pathname === "/auth/callback") {
            const completed = await completeLogin(request, origin, config, { fetcher, now });
            if (completed?.native) {
              const location = await nativeRedirect(config, completed.native, completed.email, now);
              return new Response(null, { status: 302, headers: { ...HEADERS, Location: location, "Set-Cookie": clearCookie(FLOW_COOKIE, "Lax") } });
            }
            const session = completed?.email ? await webSessionCookie(config, completed.email, now) : null;
            const response = session
              ? page(200, "Duovra Analytics", '<p>Entrando… · Signing in…</p><a href="/">Continuar · Continue</a>')
              : page(403, "Duovra Analytics", DENIED);
            response.headers.append("Set-Cookie", clearCookie(FLOW_COOKIE, "Lax"));
            if (!session) return response;
            response.headers.append("Set-Cookie", session);
            response.headers.set("Refresh", "0; url=/");
            return response;
          }
          if (url.pathname === "/auth/logout") {
            const response = page(200, "Duovra Analytics", SIGNED_OUT, { "Clear-Site-Data": '"cache", "cookies", "storage"' });
            response.headers.append("Set-Cookie", clearCookie(SESSION_COOKIE));
            response.headers.append("Set-Cookie", clearCookie(FLOW_COOKIE, "Lax"));
            return response;
          }
          return failure(404, "not_found");
        }

        if (url.pathname === "/api/v1/ingest-health") {
          if (request.method !== "GET") return json(405, { error: "method_not_allowed" }, { Allow: "GET" });
          const config = authConfig(env);
          if (!config || !env.ANALYTICS || !env.STATS_LIMIT) return failure(503, "unavailable");
          const ip = originIp(request);
          if (!ip) return failure(403, "forbidden");
          if (await limited(env.STATS_LIMIT, ip)) return failure(429, "rate_limited");
          const authError = await authorizeApi(request, config, fetcher, now);
          if (authError) return authError;
          const health = await readIngestHealth(env.ANALYTICS, now);
          return json(200, { ...health, observedAt: new Date(now).toISOString() });
        }

        if (url.pathname === "/api/v1/stats") {
          if (request.method !== "GET") return json(405, { error: "method_not_allowed" }, { Allow: "GET" });
          const config = authConfig(env);
          if (!config || !env.ANALYTICS || !env.STATS_LIMIT) return failure(503, "unavailable");
          const ip = originIp(request);
          if (!ip) return failure(403, "forbidden");
          if (await limited(env.STATS_LIMIT, ip)) return failure(429, "rate_limited");
          const authError = await authorizeApi(request, config, fetcher, now);
          if (authError) return authError;
          const range = parseRange(url, now);
          if (!range) return failure(400, "invalid_range");
          const stats = await readStats(env.ANALYTICS, range, now);
          const github = await githubForStats(env.ANALYTICS, {
            fetcher, now, token: env.GITHUB_TOKEN, range,
            versionBreakdown: stats.versionBreakdown,
            background: typeof ctx?.waitUntil === "function" ? promise => ctx.waitUntil(promise) : undefined
          });
          const ingestHealth = await readIngestHealth(env.ANALYTICS, now);
          return json(200, {
            range: { from: range.from, to: range.to },
            ...stats,
            ...github,
            ingestHealth,
            threshold: 1,
            retention: { liveDays: LIVE_DAYS, earliestDay: earliestDay(now), today: dayAt(now) }
          });
        }

        if (url.pathname.startsWith("/api/")) return failure(404, "not_found");
        if (!env.ASSETS) return failure(404, "not_found");
        if (request.method !== "GET" && request.method !== "HEAD") return json(405, { error: "method_not_allowed" }, { Allow: "GET, HEAD" });
        const config = authConfig(env);
        if (!config || !env.ASSET_LIMIT) return failure(503, "unavailable");
        const ip = originIp(request);
        if (!ip) return failure(403, "forbidden");
        if (await limited(env.ASSET_LIMIT, ip)) return failure(429, "rate_limited");
        if (!await authorized(request, config, fetcher, now)) {
          const navigation = request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html") && !url.search;
          if (config.mode === "google" && navigation) return new Response(null, { status: 302, headers: { ...HEADERS, Location: "/auth/login" } });
          return failure(403, "forbidden");
        }
        const asset = await env.ASSETS.fetch(request);
        const headers = new Headers(asset.headers);
        for (const [key, value] of Object.entries(HEADERS)) {
          if (key !== "Content-Type") headers.set(key, value);
        }
        return new Response(asset.body, { status: asset.status, headers });
      } catch {
        // Nunca se registran cuerpos, IP, JWT, correo, UUID ni errores SQL.
        return failure(503, "unavailable");
      }
    },
    async scheduled(_event, env) {
      if (!env.ANALYTICS) throw new Error("retention unavailable");
      const now = clock();
      await purge(env.ANALYTICS, now);
      if (analyticsRole(env) === "ingest") return;
      try {
        if (githubRefreshDue(await readGithubCache(env.ANALYTICS), now)) {
          await refreshGithub(env.ANALYTICS, { fetcher, now, token: env.GITHUB_TOKEN });
        }
      } catch {
        // Un fallo de GitHub o de la caché no afecta a la retención; se conserva el último resultado válido.
      }
    }
  };
}
export default createWorker();
