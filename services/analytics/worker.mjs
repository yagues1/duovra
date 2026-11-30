import { accessConfig, boundedJson, verifyAccess } from "./access.mjs";
import { dayAt, earliestDay, LIVE_DAYS, MAX_BODY_BYTES, parseRange, validateBatch } from "./contract.mjs";
import { ingest, purge, readStats, IngestCapacityError, budgetLimits, minReports } from "./database.mjs";
import { githubForStats, refreshGithub, readGithubCache, githubRefreshDue } from "./github.mjs";
import { clearCookie, completeLogin, FLOW_COOKIE, googleConfig, nativeRedirect, nativeStart, nativeToken, SESSION_COOKIE,
  startLogin, verifyBearer, verifySession, webSessionCookie } from "./google-auth.mjs";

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
function page(status, title, body, headers = {}) {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#151716;color:#e8ece9;font:16px system-ui,sans-serif}main{max-width:22rem;padding:2rem;text-align:center}a{display:inline-block;margin-top:1rem;padding:.7rem 1.2rem;border-radius:.6rem;background:#C4F25A;color:#151716;text-decoration:none;font-weight:600}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, { status, headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", ...headers } });
}
const SIGNED_OUT = '<h1>Sesión cerrada · Signed out</h1><a href="/auth/login">Iniciar sesión · Sign in</a>';
const DENIED = '<h1>Acceso denegado · Access denied</h1><p>Esta cuenta no está autorizada. · This account is not authorized.</p><a href="/auth/login">Reintentar · Retry</a>';
function originIp(request) {
  const ip = request.headers.get("CF-Connecting-IP");
  // Tratamiento de seguridad separado de Analytics: la IP solo se usa como clave efímera del limitador
  // nativo de Cloudflare (ventana de 60 s, local a cada ubicación). Nunca se escribe en D1, no se
  // registra, no se combina con el contenido del lote y no interviene en ninguna estadística.
  return typeof ip === "string" && ip.length <= 45 && /^[\da-f:.]+$/i.test(ip) ? ip : null;
}
// Rol del despliegue. Sin rol: un único Worker en dominio propio (ingestión pública por ruta y
// panel tras Access). Con rol, dos Workers separados que comparten la D1: "ingest" (público, solo
// POST /api/v1/ingest) y "dashboard" (privado tras Access en todo su hostname, sin ingestión).
// workers.dev solo se admite separado por rol: así ningún hostname mezcla rutas públicas y privadas
// y Access protege el hostname del panel entero, sin excepciones por ruta.
export function analyticsRole(env) {
  const role = env.ANALYTICS_ROLE;
  if (role === undefined || role === "") return "combined";
  return role === "ingest" || role === "dashboard" ? role : null;
}
const WORKERS_DEV = /^[a-z0-9](?:[a-z0-9-]{0,62}).[a-z0-9](?:[a-z0-9-]{0,62}).workers.dev$/;
function configuredOrigin(env, role) {
  try {
    const raw=env.ANALYTICS_ORIGIN,url=new URL(raw);
    if(typeof raw!=="string"||url.protocol!=="https:"||raw!==url.origin||url.port||url.username||url.password)return null;
    if(url.hostname.endsWith(".pages.dev"))return null;
    // workers.dev: solo el hostname de producción <worker>.<subdominio>.workers.dev de un rol separado;
    // nunca URLs de versión/preview (tienen otro hostname y no coinciden con el origen).
    if(url.hostname.endsWith(".workers.dev")&&(role==="combined"||!WORKERS_DEV.test(url.hostname)))return null;
    return url.origin;
  }catch{return null;}
}

export function createWorker({ fetcher = fetch, clock = Date.now } = {}) {
  return {
    async fetch(request, env, ctx) {
      try {
        const url = new URL(request.url), now = clock();
        const role=analyticsRole(env);
        const origin=role&&configuredOrigin(env,role);
        if(!origin)return failure(503,"unavailable");
        if(url.origin!==origin)return failure(403,"forbidden");
        // El Worker público de ingestión no sirve nada más; el privado no recibe ingestión.
        if (role === "ingest" && url.pathname !== "/api/v1/ingest") return failure(404, "not_found");
        if (role === "dashboard" && url.pathname === "/api/v1/ingest") return failure(404, "not_found");
        if (url.pathname === "/api/v1/ingest") {
          if (request.method !== "POST") return json(405, { error: "method_not_allowed" }, { Allow: "POST" });
          if (env.INGEST_ENABLED !== "true" || !env.ANALYTICS || !env.INGEST_IP_LIMIT || !env.INGEST_SERVICE_LIMIT) return failure(503, "unavailable");
          if (url.search) return failure(400, "invalid_request");
          const ip = originIp(request);
          if (!ip) return failure(403, "forbidden");
          if (await limited(env.INGEST_IP_LIMIT, ip) || await limited(env.INGEST_SERVICE_LIMIT, "ingest")) return failure(429, "rate_limited");
          if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")
            || (request.headers.has("content-encoding") && request.headers.get("content-encoding") !== "identity")) return failure(415, "unsupported_media_type");
          const length = request.headers.get("content-length");
          if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) return failure(413, "body_too_large");
          let body;
          try {
            body = await boundedJson(request, MAX_BODY_BYTES,true);
          } catch {
            return failure(400, "invalid_request");
          }
          if (!validateBatch(body, now)) return failure(400, "invalid_request");
          try {
            if (!await ingest(env.ANALYTICS, body, now, budgetLimits(env))) return failure(409, "batch_conflict");
          } catch (error) {
            if (error instanceof IngestCapacityError) {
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
          const result = await nativeToken(body, config, now);
          return json(result.status, result.body);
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
            const result = await completeLogin(request, origin, config, { fetcher, now });
            if (result.native) {
              // Vuelta a la app (ASWebAuthenticationSession intercepta el esquema): nunca deja sesión web.
              return new Response(null, { status: 302, headers: { ...HEADERS, Location: await nativeRedirect(config, result.native, result.email, now),
                "Set-Cookie": clearCookie(FLOW_COOKIE, "Lax") } });
            }
            const session = result.email ? await webSessionCookie(config, result.email, now) : null;
            const response = session
              ? page(200, "Duovra Analytics", '<p>Entrando… · Signing in…</p><a href="/">Continuar · Continue</a>')
              : page(403, "Duovra Analytics", DENIED);
            response.headers.append("Set-Cookie", clearCookie(FLOW_COOKIE, "Lax"));
            if (!session) return response;
            response.headers.append("Set-Cookie", session);
            // Navegación iniciada por esta página (mismo sitio): así viaja la cookie SameSite=Strict.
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
        if (url.pathname === "/api/v1/stats") {
          if (request.method !== "GET") return json(405, { error: "method_not_allowed" }, { Allow: "GET" });
          const config = authConfig(env);
          if (!config || !env.ANALYTICS || !env.STATS_LIMIT) return failure(503, "unavailable");
          const ip = originIp(request);
          if (!ip) return failure(403, "forbidden");
          if (await limited(env.STATS_LIMIT, ip)) return failure(429, "rate_limited");
          if (config.mode === "google" && request.headers.has("Authorization")) {
            // App nativa: token Bearer de acceso. 401 = renovar o volver a iniciar sesión; 403 = cuenta no autorizada.
            const bearer = await verifyBearer(request, config, now);
            if (bearer === "invalid") return json(401, { error: "invalid_token" }, { "WWW-Authenticate": 'Bearer error="invalid_token"' });
            if (bearer !== "valid") return failure(403, "forbidden");
          } else if (!await authorized(request, config, fetcher, now)) return failure(403, "forbidden");
          const range = parseRange(url, now);
          if (!range) return failure(400, "invalid_range");
          const stats = await readStats(env.ANALYTICS, range, now, { threshold: minReports(env) });
          const github = await githubForStats(env.ANALYTICS, { fetcher, now, token: env.GITHUB_TOKEN,
            background: typeof ctx?.waitUntil === "function" ? promise => ctx.waitUntil(promise) : undefined });
          return json(200, {
            range: { from: range.from, to: range.to },
            ...stats, ...github, threshold: minReports(env),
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
          // Sin sesión, la navegación al panel va al inicio de sesión de Google; el resto, 403.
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
      // Solo el panel consulta GitHub (la ingestión pública no tiene token ni lo necesita).
      if (analyticsRole(env) === "ingest") return;
      try {
        if (githubRefreshDue(await readGithubCache(env.ANALYTICS), now)) await refreshGithub(env.ANALYTICS, { fetcher, now, token: env.GITHUB_TOKEN });
      } catch {
        // Un fallo de GitHub o de la caché no afecta a la retención; se conserva el último resultado válido.
      }
    }
  };
}
export default createWorker();
