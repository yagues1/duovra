import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "./worker.mjs";
import { googleConfig, SESSION_COOKIE, FLOW_COOKIE, SESSION_SECONDS } from "./google-auth.mjs";

// Proveedor sintético: ningún valor corresponde a una cuenta o cliente real.
const NOW = Date.parse("2026-11-29T12:00:00Z");
const ORIGIN = "https://duovra-analytics.duovra.workers.dev";
const CLIENT = "123456789012-abcdefghijklmnop.apps.googleusercontent.com";
const EMAIL = "owner@example.org";
const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const other = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...await crypto.subtle.exportKey("jwk", keys.publicKey), kid: "g1", alg: "RS256", use: "sig" };
const enc = o => Buffer.from(JSON.stringify(o)).toString("base64url");
async function idToken(claims = {}, { key = keys.privateKey, kid = "g1" } = {}) {
  const h = enc({ alg: "RS256", kid, typ: "JWT" });
  const p = enc({ iss: "https://accounts.google.com", aud: CLIENT, azp: CLIENT, sub: "1", email: EMAIL, email_verified: true,
    iat: NOW / 1000 - 5, exp: NOW / 1000 + 3600, ...claims });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, Buffer.from(h + "." + p));
  return h + "." + p + "." + Buffer.from(sig).toString("base64url");
}
const allow = { limit: async () => ({ success: true }) };
const ip = { "CF-Connecting-IP": "192.0.2.10" };
const env = (extra = {}) => ({
  ANALYTICS_ROLE: "dashboard", ANALYTICS_ORIGIN: ORIGIN, AUTH_MODE: "google", GOOGLE_CLIENT_ID: CLIENT,
  GOOGLE_CLIENT_SECRET: "synthetic-client-secret-value", SESSION_SECRET: "s".repeat(64), ACCESS_EMAIL_ALLOWLIST: EMAIL,
  ASSET_LIMIT: allow, STATS_LIMIT: allow, ANALYTICS: { prepare() { throw new Error("no db in auth tests"); } },
  ASSETS: { fetch: async () => new Response("<html>panel</html>", { headers: { "Content-Type": "text/html" } }) }, ...extra
});
function provider(claimsFor) {
  const seen = [];
  const fetcher = async (url, init = {}) => {
    seen.push(url);
    if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [jwk] });
    if (url === "https://oauth2.googleapis.com/token") {
      const body = new URLSearchParams(init.body);
      assert.equal(body.get("client_id"), CLIENT);
      assert.equal(body.get("grant_type"), "authorization_code");
      assert.equal(body.get("redirect_uri"), ORIGIN + "/auth/callback");
      assert.ok(body.get("code_verifier")?.length >= 43);
      return Response.json({ id_token: await claimsFor(body) });
    }
    return Response.json([]);
  };
  return { fetcher, seen };
}
const get = (path, headers = {}) => new Request(ORIGIN + path, { headers: { ...ip, ...headers } });
const cookiesOf = res => res.headers.getSetCookie().map(c => c.split(";")[0]);
test("Google: configuración incompleta o inválida deja el panel cerrado (503)", async () => {
  const worker = createWorker({ clock: () => NOW });
  for (const extra of [{ GOOGLE_CLIENT_ID: "x" }, { GOOGLE_CLIENT_SECRET: undefined }, { SESSION_SECRET: "corto" },
    { ACCESS_EMAIL_ALLOWLIST: "a@example.org,b@example.org" }, { AUTH_MODE: "otro" }]) {
    assert.equal((await worker.fetch(get("/"), env(extra))).status, 503, JSON.stringify(Object.keys(extra)));
    if (!("AUTH_MODE" in extra)) assert.equal(googleConfig(env(extra)), null);
  }
});

test("Google: inicio con PKCE, state, nonce y cookie de flujo segura", async () => {
  const worker = createWorker({ clock: () => NOW });
  const res = await worker.fetch(get("/auth/login"), env());
  const url = new URL(res.headers.get("Location"));
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("client_id"), CLIENT);
  assert.equal(url.searchParams.get("redirect_uri"), ORIGIN + "/auth/callback");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), "openid email");
  assert.ok(url.searchParams.get("state").length >= 43 && url.searchParams.get("nonce").length >= 43);
  const raw = res.headers.getSetCookie()[0];
  assert.match(raw, /^__Host-duovra_oauth=.+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
  assert.doesNotMatch(raw + url.href, /synthetic-client-secret/);
  assert.doesNotMatch(url.href, /owner(@|%40)example/, "la redirección pública no revela el correo autorizado");
  assert.equal((await worker.fetch(new Request(ORIGIN + "/auth/login", { method: "POST", headers: ip }), env())).status, 405);
});

test("Google: flujo completo, sesión firmada y acceso a recursos; sin sesión, redirección o 403", async () => {
  let nonce;
  const { fetcher } = provider(async () => idToken({ nonce }));
  const worker = createWorker({ clock: () => NOW, fetcher: async (url, init) => {
    if (new URL(url).origin === "https://accounts.google.com") throw new Error("no browser");
    return fetcher(url, init);
  } });
  // Sin sesión: la navegación lleva al inicio de sesión; recursos y API, 403.
  const nav = await worker.fetch(get("/"), env());
  assert.equal(nav.status, 302); assert.equal(nav.headers.get("Location"), "/auth/login");
  for (const path of ["/app.mjs", "/manifest.webmanifest", "/sw.js", "/icon-192.png", "/api/v1/stats?from=2026-11-29&to=2026-11-29"])
    assert.equal((await worker.fetch(get(path), env())).status, 403, path);
  const start = await worker.fetch(get("/auth/login"), env());
  nonce = new URL(start.headers.get("Location")).searchParams.get("nonce");
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  const flow = cookiesOf(start)[0];
  const cb = await worker.fetch(get(`/auth/callback?state=${state}&code=synthetic-authorization-code`, { Cookie: flow }), env());
  assert.equal(cb.status, 200);
  assert.match(cb.headers.get("Content-Type"), /^text\/html/);
  assert.equal(cb.headers.get("Refresh"), "0; url=/");
  const set = cb.headers.getSetCookie();
  const session = set.find(c => c.startsWith(SESSION_COOKIE + "="));
  assert.match(session, new RegExp(`; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}$`));
  assert.ok(set.some(c => c.startsWith(FLOW_COOKIE + "=;")), "la cookie de flujo se borra");
  const value = session.split(";")[0];
  assert.doesNotMatch(value, new RegExp(EMAIL.replace(".", "\\.")), "la cookie no lleva el correo en claro");
  const page = await worker.fetch(get("/", { Cookie: value }), env());
  assert.equal(page.status, 200);
  assert.match(page.headers.get("Cache-Control"), /no-store/);
  assert.equal(page.headers.get("X-Frame-Options"), "DENY");
  // Manipulación, otra clave, caducidad, correo retirado y cookies duplicadas: rechazo.
  const [body, sig] = value.slice(SESSION_COOKIE.length + 1).split(".");
  const forged = SESSION_COOKIE + "=" + body.slice(0, -2) + "AA." + sig;
  for (const cookie of [forged, value + "x", `${value}; ${value}`, SESSION_COOKIE + "=" + body + "."])
    assert.equal((await worker.fetch(get("/app.mjs", { Cookie: cookie }), env())).status, 403);
  assert.equal((await worker.fetch(get("/app.mjs", { Cookie: value }), env({ SESSION_SECRET: "t".repeat(64) }))).status, 403);
  assert.equal((await worker.fetch(get("/app.mjs", { Cookie: value }), env({ ACCESS_EMAIL_ALLOWLIST: "nuevo@example.org" }))).status, 403);
  const later = createWorker({ clock: () => NOW + SESSION_SECONDS * 1000 + 1 });
  assert.equal((await later.fetch(get("/app.mjs", { Cookie: value }), env())).status, 403);
  // La cookie de flujo no sirve como sesión.
  assert.equal((await worker.fetch(get("/app.mjs", { Cookie: flow.replace(FLOW_COOKIE, SESSION_COOKIE) }), env())).status, 403);
  // Cierre de sesión: borra cookies y datos del sitio.
  const out = await worker.fetch(get("/auth/logout", { Cookie: value }), env());
  assert.equal(out.status, 200);
  assert.match(out.headers.get("Clear-Site-Data"), /"cache", "cookies", "storage"/);
  assert.ok(out.headers.getSetCookie().some(c => c.startsWith(SESSION_COOKIE + "=;") && /Max-Age=0/.test(c)));
});

test("Google: rechaza state, nonce, audiencia, emisor, firma, correo y verificación incorrectos", async () => {
  const cases = [
    ["sin cookie de flujo", null, x => ({ ...x, cookie: null })],
    ["state distinto", null, x => ({ ...x, path: x.path.replace(/state=[^&]+/, "state=otro") })],
    ["error de Google", null, x => ({ ...x, path: x.path + "&error=access_denied" })],
    ["nonce distinto", { nonce: "otro" }], ["otra audiencia", { aud: "999-x.apps.googleusercontent.com" }],
    ["otro azp", { azp: "999-x.apps.googleusercontent.com" }], ["otro emisor", { iss: "https://evil.example" }],
    ["correo no autorizado", { email: "intruso@example.org" }], ["correo no verificado", { email_verified: false }],
    ["caducado", { exp: NOW / 1000 - 1 }], ["emitido en el futuro", { iat: NOW / 1000 + 3600 }],
    ["firma con otra clave", {}, x => x, { key: other.privateKey }], ["kid desconocido", {}, x => x, { kid: "g2" }]];
  for (const [name, claims, mutate = x => x, signing = {}] of cases) {
    const { fetcher } = provider(async () => {
      const nonce = currentNonce;
      return idToken({ nonce, ...(claims ?? {}) }, signing);
    });
    let currentNonce;
    const worker = createWorker({ clock: () => NOW, fetcher });
    const start = await worker.fetch(get("/auth/login"), env());
    currentNonce = new URL(start.headers.get("Location")).searchParams.get("nonce");
    const state = new URL(start.headers.get("Location")).searchParams.get("state");
    const cb = mutate({ path: `/auth/callback?state=${state}&code=synthetic-authorization-code`, cookie: cookiesOf(start)[0] });
    const res = await worker.fetch(get(cb.path, cb.cookie ? { Cookie: cb.cookie } : {}), env());
    assert.equal(res.status, 403, name);
    assert.match(res.headers.get("Content-Type"), /^text\/html/, name);
    assert.ok(!res.headers.getSetCookie().some(c => c.startsWith(SESSION_COOKIE + "=") && !/Max-Age=0/.test(c)), name);
  }
  // Flujo caducado (más de 10 minutos).
  let nonce;
  const { fetcher } = provider(async () => idToken({ nonce }));
  const start = await createWorker({ clock: () => NOW, fetcher }).fetch(get("/auth/login"), env());
  nonce = new URL(start.headers.get("Location")).searchParams.get("nonce");
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  const late = await createWorker({ clock: () => NOW + 601_000, fetcher }).fetch(get(`/auth/callback?state=${state}&code=synthetic-authorization-code`, { Cookie: cookiesOf(start)[0] }), env());
  assert.equal(late.status, 403);
});

test("Google: /auth/* no existe en la ingestión ni en modo Access", async () => {
  const worker = createWorker({ clock: () => NOW });
  const ingest = env({ ANALYTICS_ROLE: "ingest", ANALYTICS_ORIGIN: "https://duovra-analytics-ingest.duovra.workers.dev" });
  assert.equal((await worker.fetch(new Request("https://duovra-analytics-ingest.duovra.workers.dev/auth/login", { headers: ip }), ingest)).status, 404);
  assert.equal((await worker.fetch(get("/auth/login"), env({ AUTH_MODE: "access" }))).status, 404);
});

test("Acceso anónimo: ninguna ruta, método ni credencial falsa devuelve métricas ni llega a leer D1", async () => {
  const touched = { db: 0, assets: 0 };
  const guarded = (extra = {}) => env({
    ANALYTICS: { prepare() { touched.db++; throw new Error("D1"); }, batch() { touched.db++; throw new Error("D1"); } },
    ASSETS: { fetch: async () => { touched.assets++; return new Response("panel"); } }, ...extra
  });
  const access = { AUTH_MODE: undefined, ACCESS_ISSUER: "https://synthetic.cloudflareaccess.com", ACCESS_AUDIENCE: "a".repeat(64) };
  const worker = createWorker({ clock: () => NOW, fetcher: async () => Response.json({ keys: [] }) });
  const paths = ["/", "/index.html", "/app.mjs", "/model.mjs", "/manifest.webmanifest", "/sw.js", "/api/v1/stats",
    "/api/v1/stats?from=2026-11-29&to=2026-11-29&version=all&channel=all", "/api/v1/ingest-health", "/api/v1/ingest", "/api/v1/", "/api/v2/stats",
    "/auth/login", "/auth/logout", "/auth/callback?code=x&state=y", "/auth/native/start", "/auth/native/token", "/auth/otra"];
  const forged = [{}, { Authorization: "Bearer inventado" }, { Cookie: SESSION_COOKIE + "=inventada" }, { "Cf-Access-Jwt-Assertion": "a.b.c" },
    { "Cf-Access-Authenticated-User-Email": EMAIL }];
  for (const extra of [{}, access, { ANALYTICS_ROLE: "ingest" }]) for (const path of paths) for (const method of ["GET", "HEAD", "POST", "OPTIONS"]) for (const headers of forged) {
    const res = await worker.fetch(new Request(ORIGIN + path, { method, headers: { ...ip, ...headers } }), guarded(extra));
    const body = await res.text(), where = `${extra.ANALYTICS_ROLE ?? extra.ACCESS_ISSUER ?? "google"} ${method} ${path} ${res.status}`;
    assert.ok(res.status !== 200 || path === "/auth/logout", where);
    if (path.startsWith("/api/v1/stats") || path === "/api/v1/ingest-health") assert.ok([401, 403, 404, 405].includes(res.status), where);
    assert.doesNotMatch(body, /metrics|series|turns|versionBreakdown|lastAccepted|rejections|githubDownloads/i, where);
  }
  assert.deepEqual(touched, { db: 0, assets: 0 });
});
