import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "./worker.mjs";
import { FLOW_COOKIE, NATIVE_ACCESS_SECONDS, NATIVE_MAX_SECONDS, NATIVE_REFRESH_SECONDS, SESSION_COOKIE } from "./google-auth.mjs";

// Autenticación de la app nativa (Duovra Analytics para iPhone). Proveedor y cuenta sintéticos.
const NOW = Date.parse("2026-11-29T12:00:00Z");
const ORIGIN = "https://duovra-analytics.duovra.workers.dev";
const CLIENT = "123456789012-abcdefghijklmnop.apps.googleusercontent.com";
const EMAIL = "owner@example.org";
const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...await crypto.subtle.exportKey("jwk", keys.publicKey), kid: "g1", alg: "RS256", use: "sig" };
const enc = o => Buffer.from(JSON.stringify(o)).toString("base64url");
async function idToken(claims = {}) {
  const h = enc({ alg: "RS256", kid: "g1", typ: "JWT" });
  const p = enc({ iss: "https://accounts.google.com", aud: CLIENT, azp: CLIENT, sub: "1", email: EMAIL, email_verified: true,
    iat: NOW / 1000 - 5, exp: NOW / 1000 + 3600, ...claims });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, Buffer.from(h + "." + p));
  return h + "." + p + "." + Buffer.from(sig).toString("base64url");
}
const allow = { limit: async () => ({ success: true }) };
const ip = { "CF-Connecting-IP": "192.0.2.10" };
// D1 simulada vacía: la lectura de estadísticas devuelve cuatro consultas sin filas.
const emptyDb = { prepare: () => ({ bind: () => ({}) }), batch: async list => list.map(() => ({ success: true, results: [] })) };
const env = (extra = {}) => ({
  ANALYTICS_ROLE: "dashboard", ANALYTICS_ORIGIN: ORIGIN, AUTH_MODE: "google", GOOGLE_CLIENT_ID: CLIENT,
  GOOGLE_CLIENT_SECRET: "synthetic-client-secret-value", SESSION_SECRET: "s".repeat(64), ACCESS_EMAIL_ALLOWLIST: EMAIL,
  ASSET_LIMIT: allow, STATS_LIMIT: allow, ANALYTICS: emptyDb,
  ASSETS: { fetch: async () => new Response("<html>panel</html>", { headers: { "Content-Type": "text/html" } }) }, ...extra
});
const b64 = bytes => Buffer.from(bytes).toString("base64url");
async function pkce() {
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge, state: b64(crypto.getRandomValues(new Uint8Array(24))) };
}
const get = (path, headers = {}) => new Request(ORIGIN + path, { headers: { ...ip, ...headers } });
const post = (path, body, headers = {}) => new Request(ORIGIN + path, { method: "POST",
  headers: { ...ip, "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const stats = "/api/v1/stats?from=2026-11-23&to=2026-11-29";

/** Recorre el flujo hasta la vuelta a la app; devuelve la URL de esquema propio. */
async function signIn({ claims = {}, clock = NOW, extraEnv = {}, app } = {}) {
  app ??= await pkce();
  let nonce;
  const worker = createWorker({ clock: () => clock, fetcher: async (url) => {
    if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [jwk] });
    if (url === "https://oauth2.googleapis.com/token") return Response.json({ id_token: await idToken({ nonce, ...claims }) });
    return Response.json([]);
  } });
  const start = await worker.fetch(get(`/auth/native/start?code_challenge=${app.challenge}&state=${app.state}`), env(extraEnv));
  assert.equal(start.status, 302);
  const google = new URL(start.headers.get("Location"));
  assert.equal(google.searchParams.get("redirect_uri"), ORIGIN + "/auth/callback", "reutiliza el cliente web ya registrado");
  assert.notEqual(google.searchParams.get("code_challenge"), app.challenge, "el PKCE con Google es del Worker, no de la app");
  nonce = google.searchParams.get("nonce");
  const flow = start.headers.getSetCookie()[0].split(";")[0];
  const cb = await worker.fetch(get(`/auth/callback?state=${google.searchParams.get("state")}&code=synthetic-authorization-code`, { Cookie: flow }), env(extraEnv));
  return { worker, app, cb };
}

test("Nativo: inicio solo con challenge S256 y state válidos", async () => {
  const worker = createWorker({ clock: () => NOW });
  const app = await pkce();
  for (const query of ["", `?code_challenge=${app.challenge}`, `?state=${app.state}`, `?code_challenge=corto&state=${app.state}`,
    `?code_challenge=${app.challenge}&state=x`, `?code_challenge=${app.challenge}&state=${app.state}&extra=1`])
    assert.equal((await worker.fetch(get("/auth/native/start" + query), env())).status, 400, query);
  assert.equal((await worker.fetch(get(`/auth/native/start?code_challenge=${app.challenge}&state=${app.state}`), env({ NATIVE_TOKEN_GENERATION: "0" }))).status, 503);
  const ingest = env({ ANALYTICS_ROLE: "ingest", ANALYTICS_ORIGIN: "https://duovra-analytics-ingest.duovra.workers.dev" });
  assert.equal((await worker.fetch(new Request(`https://duovra-analytics-ingest.duovra.workers.dev/auth/native/start?code_challenge=${app.challenge}&state=${app.state}`, { headers: ip }), ingest)).status, 404);
  assert.equal((await worker.fetch(new Request("https://duovra-analytics-ingest.duovra.workers.dev/auth/native/token", { method: "POST", headers: ip }), ingest)).status, 404);
});

test("Nativo: flujo completo, código efímero ligado al PKCE, tokens y acceso a estadísticas", async () => {
  const { worker, app, cb } = await signIn();
  assert.equal(cb.status, 302);
  const back = new URL(cb.headers.get("Location"));
  assert.equal(back.protocol + "//" + back.host + back.pathname, "duovra-analytics://auth/callback");
  assert.equal(back.searchParams.get("state"), app.state);
  const code = back.searchParams.get("code");
  assert.ok(code && !back.searchParams.has("error"));
  assert.doesNotMatch(cb.headers.get("Location"), /owner|example/, "el código está cifrado");
  assert.ok(!cb.headers.getSetCookie().some(c => c.startsWith(SESSION_COOKIE + "=")), "un flujo nativo no deja sesión web");
  assert.ok(cb.headers.getSetCookie().some(c => c.startsWith(FLOW_COOKIE + "=;")));
  // Verificador incorrecto, código alterado o caducado: invalid_grant.
  const other = await pkce();
  assert.equal((await worker.fetch(post("/auth/native/token", { grant_type: "authorization_code", code, code_verifier: other.verifier }), env())).status, 400);
  assert.equal((await worker.fetch(post("/auth/native/token", { grant_type: "authorization_code", code: code.slice(0, -2) + "AA", code_verifier: app.verifier }), env())).status, 400);
  const late = createWorker({ clock: () => NOW + 121_000 });
  assert.equal((await late.fetch(post("/auth/native/token", { grant_type: "authorization_code", code, code_verifier: app.verifier }), env())).status, 400);
  // Intercambio correcto.
  const res = await worker.fetch(post("/auth/native/token", { grant_type: "authorization_code", code, code_verifier: app.verifier }), env());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Cache-Control"), /no-store/);
  const tokens = await res.json();
  assert.equal(tokens.token_type, "Bearer");
  assert.equal(tokens.expires_in, NATIVE_ACCESS_SECONDS);
  assert.equal(tokens.refresh_expires_in, NATIVE_REFRESH_SECONDS);
  assert.equal(tokens.account, EMAIL);
  // Estadísticas con Bearer.
  const ok = await worker.fetch(get(stats, { Authorization: "Bearer " + tokens.access_token }), env());
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).range, { from: "2026-11-23", to: "2026-11-29" });
  // El token de renovación, la cookie web o un token alterado no sirven como acceso.
  for (const header of ["Bearer " + tokens.refresh_token, "Bearer " + tokens.access_token.slice(0, -2) + "AA", "Basic x", "Bearer "]) {
    const r = await worker.fetch(get(stats, { Authorization: header }), env());
    assert.equal(r.status, 401, header.slice(0, 12));
    assert.match(r.headers.get("WWW-Authenticate"), /invalid_token/);
  }
  // Caducidad del acceso, otra clave, generación revocada.
  assert.equal((await createWorker({ clock: () => NOW + NATIVE_ACCESS_SECONDS * 1000 + 1 }).fetch(get(stats, { Authorization: "Bearer " + tokens.access_token }), env())).status, 401);
  assert.equal((await worker.fetch(get(stats, { Authorization: "Bearer " + tokens.access_token }), env({ SESSION_SECRET: "t".repeat(64) }))).status, 401);
  assert.equal((await worker.fetch(get(stats, { Authorization: "Bearer " + tokens.access_token }), env({ NATIVE_TOKEN_GENERATION: "2" }))).status, 401);
  // Correo retirado de la lista: 403 (acceso denegado, no sesión caducada).
  assert.equal((await worker.fetch(get(stats, { Authorization: "Bearer " + tokens.access_token }), env({ ACCESS_EMAIL_ALLOWLIST: "nuevo@example.org" }))).status, 403);
  // El token nativo no abre el panel web (solo la API).
  assert.equal((await worker.fetch(get("/app.mjs", { Authorization: "Bearer " + tokens.access_token }), env())).status, 403);
});

test("Nativo: renovación con rotación, ventana de 30 días y máximo absoluto de 90", async () => {
  const { worker, app, cb } = await signIn();
  const code = new URL(cb.headers.get("Location")).searchParams.get("code");
  const first = await (await worker.fetch(post("/auth/native/token", { grant_type: "authorization_code", code, code_verifier: app.verifier }), env())).json();
  const day = 86_400_000;
  const at = t => createWorker({ clock: () => NOW + t });
  const refresh = (w, token, e = env()) => w.fetch(post("/auth/native/token", { grant_type: "refresh_token", refresh_token: token }), e);
  const r1 = await refresh(at(20 * day), first.refresh_token);
  assert.equal(r1.status, 200);
  const second = await r1.json();
  assert.notEqual(second.refresh_token, first.refresh_token);
  assert.equal((await at(20 * day).fetch(get(stats, { Authorization: "Bearer " + second.access_token }), env())).status, 200);
  // Pasada la ventana de 30 días sin renovar: invalid_grant.
  assert.equal((await refresh(at(31 * day), first.refresh_token)).status, 400);
  // Renovando cada 25 días, nunca más allá de 90 desde el inicio de sesión.
  let token = second.refresh_token, t = 20 * day;
  for (const step of [25, 25, 19]) {
    t += step * day;
    const r = await refresh(at(t), token);
    assert.equal(r.status, 200, "día " + t / day);
    const body = await r.json();
    assert.ok(body.refresh_expires_in <= NATIVE_MAX_SECONDS - t / 1000);
    token = body.refresh_token;
  }
  assert.equal((await refresh(at(NATIVE_MAX_SECONDS * 1000 + 1), token)).status, 400);
  // Revocación global y correo retirado.
  assert.equal((await refresh(at(day), first.refresh_token, env({ NATIVE_TOKEN_GENERATION: "2" }))).status, 400);
  const denied = await refresh(at(day), first.refresh_token, env({ ACCESS_EMAIL_ALLOWLIST: "nuevo@example.org" }));
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "access_denied" });
  // El token de acceso no sirve para renovar.
  assert.equal((await refresh(worker, first.access_token)).status, 400);
});

test("Nativo: cuenta no autorizada, cancelación o error de Google vuelven a la app con error", async () => {
  for (const claims of [{ email: "intruso@example.org" }, { email_verified: false }, { aud: "999-x.apps.googleusercontent.com" }]) {
    const { cb, app } = await signIn({ claims });
    assert.equal(cb.status, 302);
    const back = new URL(cb.headers.get("Location"));
    assert.equal(back.searchParams.get("error"), "access_denied");
    assert.equal(back.searchParams.get("state"), app.state);
    assert.ok(!back.searchParams.has("code"));
  }
});

test("Nativo: el endpoint de tokens valida método, tipo y forma del cuerpo", async () => {
  const worker = createWorker({ clock: () => NOW });
  assert.equal((await worker.fetch(get("/auth/native/token"), env())).status, 405);
  assert.equal((await worker.fetch(post("/auth/native/token", "{}", { "Content-Type": "text/plain" }), env())).status, 400);
  for (const body of ["no-json", "[]", JSON.stringify({ grant_type: "password" }), JSON.stringify({ grant_type: "authorization_code", code: "x" }),
    JSON.stringify({ grant_type: "refresh_token", refresh_token: "a", extra: 1 }), '{"grant_type":"refresh_token","grant_type":"refresh_token","refresh_token":"a"}',
    JSON.stringify({ grant_type: "refresh_token", refresh_token: "x".repeat(5000) })]) {
    assert.equal((await worker.fetch(post("/auth/native/token", body), env())).status, 400, body.slice(0, 40));
  }
  assert.equal((await worker.fetch(post("/auth/native/token?x=1", { grant_type: "refresh_token", refresh_token: "a" }), env())).status, 400);
  const limited = { limit: async () => ({ success: false }) };
  assert.equal((await worker.fetch(post("/auth/native/token", { grant_type: "refresh_token", refresh_token: "a" }), env({ ASSET_LIMIT: limited }))).status, 429);
});

test("Nativo: el panel web conserva su flujo y su cookie sin cambios", async () => {
  let nonce;
  const worker = createWorker({ clock: () => NOW, fetcher: async (url) => {
    if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [jwk] });
    if (url === "https://oauth2.googleapis.com/token") return Response.json({ id_token: await idToken({ nonce }) });
    return Response.json([]);
  } });
  const start = await worker.fetch(get("/auth/login"), env());
  const google = new URL(start.headers.get("Location"));
  nonce = google.searchParams.get("nonce");
  const cb = await worker.fetch(get(`/auth/callback?state=${google.searchParams.get("state")}&code=synthetic-authorization-code`,
    { Cookie: start.headers.getSetCookie()[0].split(";")[0] }), env());
  assert.equal(cb.status, 200);
  const session = cb.headers.getSetCookie().find(c => c.startsWith(SESSION_COOKIE + "=")).split(";")[0];
  assert.equal((await worker.fetch(get(stats, { Cookie: session }), env())).status, 200);
  // La cookie web no se acepta como Bearer ni un Bearer vacío la sustituye.
  assert.equal((await worker.fetch(get(stats, { Cookie: session, Authorization: "Bearer " + session.split("=")[1] }), env())).status, 401);
});
