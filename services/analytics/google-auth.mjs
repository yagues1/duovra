// Inicio de sesión con Google (OpenID Connect) para el panel privado, sin Cloudflare Access.
// Flujo de código de autorización con PKCE (S256), `state` y `nonce`. El `id_token` se obtiene del
// endpoint de tokens de Google por TLS y además se verifica criptográficamente (RS256, emisor,
// audiencia, caducidad, nonce, correo verificado y correo autorizado). La sesión es una cookie
// `__Host-` HttpOnly, Secure y SameSite=Strict firmada con HMAC-SHA256; cada petición vuelve a
// comprobar la firma, la caducidad y que el correo siga autorizado. No se guarda nada en D1 ni en
// registros: ni correo, ni tokens, ni códigos. Revocar todas las sesiones = rotar SESSION_SECRET.
import { boundedJson } from "./access.mjs";

export const SESSION_COOKIE = "__Host-duovra_session";
export const FLOW_COOKIE = "__Host-duovra_oauth";
export const SESSION_SECONDS = 8 * 3600;
const FLOW_SECONDS = 600;
const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
const MAX_JWT = 8_192, MAX_JSON = 65_536, MAX_COOKIE = 2_048;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function unb64url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) throw new Error("base64url");
  const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "="));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
const random = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const parseJson = bytes => {
  const value = JSON.parse(decoder.decode(bytes));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("json");
  return value;
};

// Clientes nativos (Duovra Analytics para iPhone). Sin secreto en la app: el Worker hace el intercambio
// con Google con su propio cliente web y devuelve a la app un código efímero cifrado, ligado al
// PKCE de la app y entregado solo a ASWebAuthenticationSession (esquema propio, nunca un WebView).
export const NATIVE_REDIRECT = "duovra-analytics://auth/callback";
export const NATIVE_ACCESS_SECONDS = 3600;
export const NATIVE_REFRESH_SECONDS = 30 * 86400;
export const NATIVE_MAX_SECONDS = 90 * 86400;
const NATIVE_CODE_SECONDS = 120;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/, APP_STATE = /^[A-Za-z0-9_-]{22,128}$/, VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

export function googleConfig(env) {
  const clientId = env.GOOGLE_CLIENT_ID, secret = env.GOOGLE_CLIENT_SECRET, key = env.SESSION_SECRET;
  if (typeof clientId !== "string" || !/^[0-9]{6,32}-[a-z0-9]{8,64}\.apps\.googleusercontent\.com$/.test(clientId)
    || typeof secret !== "string" || secret.length < 16 || secret.length > 256
    || typeof key !== "string" || key.length < 43 || typeof env.ACCESS_EMAIL_ALLOWLIST !== "string") return null;
  const emails = env.ACCESS_EMAIL_ALLOWLIST.split(",").map(x => x.trim().toLowerCase());
  if (emails.length !== 1 || emails.some(x => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(x) || x.length > 254)) return null;
  // Revocación de todas las sesiones nativas sin tocar las del panel: incrementar NATIVE_TOKEN_GENERATION.
  const generation = env.NATIVE_TOKEN_GENERATION ?? "1";
  return { clientId, secret, key, emails: new Set(emails), generation: /^[1-9][0-9]{0,8}$/.test(generation) ? generation : null };
}

const WEB_LABEL = "duovra-analytics-session-v1", NATIVE_LABEL = "duovra-analytics-native-v1";
async function hmacKey(secret, label = WEB_LABEL) {
  return crypto.subtle.importKey("raw", encoder.encode(label + "\0" + secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function seal(config, purpose, payload, label = WEB_LABEL) {
  const body = b64url(encoder.encode(JSON.stringify({ ...payload, p: purpose })));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(config.key, label), encoder.encode(body)));
  return body + "." + b64url(sig);
}
async function unseal(config, purpose, value, now, label = WEB_LABEL) {
  if (typeof value !== "string" || value.length > MAX_COOKIE) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  try {
    // crypto.subtle.verify compara en tiempo constante.
    if (!await crypto.subtle.verify("HMAC", await hmacKey(config.key, label), unb64url(parts[1]), encoder.encode(parts[0]))) return null;
    const data = parseJson(unb64url(parts[0]));
    const epoch = Math.floor(now / 1000);
    if (data.p !== purpose || !Number.isSafeInteger(data.exp) || !Number.isSafeInteger(data.iat)
      || data.exp <= epoch || data.iat > epoch + 60) return null;
    return data;
  } catch {
    return null;
  }
}

export function readCookie(request, name) {
  const header = request.headers.get("Cookie");
  if (!header || header.length > 8_192) return null;
  let found = null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    if (found !== null) return null; // Duplicadas: posible inyección de cookies, se rechaza.
    found = part.slice(index + 1).trim();
  }
  return found;
}
const cookie = (name, value, maxAge, sameSite = "Strict") =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}`;
export const clearCookie = (name, sameSite = "Strict") => cookie(name, "", 0, sameSite);

/** Sesión válida: firma, caducidad (≤ 8 h) y correo todavía autorizado. */
export async function verifySession(request, config, now = Date.now()) {
  if (!config) return false;
  const data = await unseal(config, "session", readCookie(request, SESSION_COOKIE), now);
  return !!data && data.v === 1 && data.exp - data.iat <= SESSION_SECONDS
    && typeof data.e === "string" && config.emails.has(data.e);
}

/** Parámetros de un inicio nativo válidos o null. */
export function nativeStart(url) {
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 2 || !keys.includes("code_challenge") || !keys.includes("state")) return null;
  const challenge = url.searchParams.get("code_challenge"), state = url.searchParams.get("state");
  return CHALLENGE.test(challenge) && APP_STATE.test(state) ? { challenge, state } : null;
}

/**
 * Inicio: redirección a Google con PKCE, state y nonce guardados en una cookie firmada de 10 min.
 * `native` ({ challenge, state } de la app) marca el flujo como nativo: la vuelta irá a la app.
 */
export async function startLogin(origin, config, now = Date.now(), native = null) {
  const state = random(), nonce = random(), verifier = random(48);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))));
  const epoch = Math.floor(now / 1000);
  const flow = await seal(config, "flow", { s: state, n: nonce, c: verifier, iat: epoch, exp: epoch + FLOW_SECONDS,
    ...(native ? { m: "native", ac: native.challenge, as: native.state } : {}) });
  const url = new URL(AUTHORIZE);
  for (const [k, v] of Object.entries({ client_id: config.clientId, redirect_uri: origin + "/auth/callback",
    response_type: "code", scope: "openid email", state, nonce, code_challenge: challenge,
    code_challenge_method: "S256", prompt: "select_account" })) url.searchParams.set(k, v);
  // Sin login_hint: la redirección es pública y no debe revelar el correo autorizado.
  // Lax solo para la cookie del flujo: la vuelta desde Google es una navegación de nivel superior.
  return { location: url.href, setCookie: cookie(FLOW_COOKIE, flow, FLOW_SECONDS, "Lax") };
}

async function verifyIdToken(idToken, config, nonce, fetcher, now) {
  if (typeof idToken !== "string" || idToken.length > MAX_JWT) return null;
  const segments = idToken.split(".");
  if (segments.length !== 3) return null;
  const [h, p, s] = segments;
  const header = parseJson(unb64url(h)), claims = parseJson(unb64url(p));
  const epoch = Math.floor(now / 1000);
  const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(header.kid) || Object.hasOwn(header, "crit")
    || !ISSUERS.has(claims.iss) || claims.aud !== config.clientId || (Object.hasOwn(claims, "azp") && claims.azp !== config.clientId)
    || !Number.isSafeInteger(claims.exp) || claims.exp <= epoch
    || !Number.isSafeInteger(claims.iat) || claims.iat > epoch + 60
    || claims.nonce !== nonce || claims.email_verified !== true
    || email.length > 254 || !config.emails.has(email)) return null;
  const response = await fetcher(CERTS, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(5_000) });
  if (!response.ok) return null;
  const certs = await boundedJson(response, MAX_JSON);
  if (!Array.isArray(certs?.keys) || certs.keys.length > 20) return null;
  const matches = certs.keys.filter(key => key?.kid === header.kid);
  if (matches.length !== 1) return null;
  const jwk = matches[0];
  if (jwk.kty !== "RSA" || (jwk.alg && jwk.alg !== "RS256") || (jwk.use && jwk.use !== "sig")
    || typeof jwk.n !== "string" || typeof jwk.e !== "string") return null;
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64url(s), encoder.encode(h + "." + p)) ? email : null;
}

/**
 * Vuelta de Google. Devuelve la cookie de sesión si todo es correcto o `null` ante cualquier fallo
 * (estado ausente o distinto, error de Google, código inválido, token no verificable o correo no
 * autorizado). Nunca distingue el motivo hacia fuera.
 */
export async function finishLogin(request, origin, config, options = {}) {
  const result = await completeLogin(request, origin, config, options);
  return result.email && !result.native ? webSessionCookie(config, result.email, options.now ?? Date.now()) : null;
}
/** Cookie de sesión del panel web (8 h). */
export async function webSessionCookie(config, email, now = Date.now()) {
  const epoch = Math.floor(now / 1000);
  return cookie(SESSION_COOKIE, await seal(config, "session", { v: 1, e: email, iat: epoch, exp: epoch + SESSION_SECONDS }), SESSION_SECONDS);
}

/**
 * Vuelta de Google con el detalle del flujo: `native` ({ challenge, state }) si lo inició la app y
 * `email` autorizado o null. Un flujo nativo nunca produce la cookie de sesión del panel.
 */
export async function completeLogin(request, origin, config, { fetcher = fetch, now = Date.now() } = {}) {
  let native = null;
  try {
    const url = new URL(request.url);
    const flow = await unseal(config, "flow", readCookie(request, FLOW_COOKIE), now);
    if (flow?.m === "native" && CHALLENGE.test(flow.ac) && APP_STATE.test(flow.as)) native = { challenge: flow.ac, state: flow.as };
    else if (flow && flow.m !== undefined) return { native: null, email: null };
    const state = url.searchParams.get("state"), code = url.searchParams.get("code");
    if (!flow || url.searchParams.has("error") || typeof state !== "string" || state !== flow.s
      || typeof code !== "string" || code.length < 10 || code.length > 2_048) return { native, email: null };
    const response = await fetcher(TOKEN, {
      method: "POST", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8_000),
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ code, client_id: config.clientId, client_secret: config.secret,
        redirect_uri: origin + "/auth/callback", grant_type: "authorization_code", code_verifier: flow.c })
    });
    if (!response.ok) return { native, email: null };
    const tokens = await boundedJson(response, MAX_JSON);
    return { native, email: await verifyIdToken(tokens?.id_token, config, flow.n, fetcher, now) };
  } catch {
    return { native, email: null };
  }
}

// --- Sesiones nativas ---------------------------------------------------------------------------
async function codeKey(secret) {
  const raw = await crypto.subtle.digest("SHA-256", encoder.encode("duovra-analytics-native-code-v1\0" + secret));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
/** URL de vuelta a la app: código efímero cifrado (AES-GCM, 120 s) ligado al PKCE de la app, o error. */
export async function nativeRedirect(config, native, email, now = Date.now()) {
  const url = new URL(NATIVE_REDIRECT);
  if (!email || !config.generation) {
    url.searchParams.set("error", "access_denied");
  } else {
    const epoch = Math.floor(now / 1000), iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = encoder.encode(JSON.stringify({ e: email, ac: native.challenge, g: config.generation, iat: epoch, exp: epoch + NATIVE_CODE_SECONDS }));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode("code") }, await codeKey(config.key), plain));
    const out = new Uint8Array(12 + sealed.length);
    out.set(iv);
    out.set(sealed, 12);
    url.searchParams.set("code", b64url(out));
  }
  url.searchParams.set("state", native.state);
  return url.href;
}
async function openCode(config, code, now) {
  if (typeof code !== "string" || code.length < 40 || code.length > 1_024) return null;
  try {
    const bytes = unb64url(code);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: encoder.encode("code") },
      await codeKey(config.key), bytes.slice(12));
    const data = parseJson(new Uint8Array(plain)), epoch = Math.floor(now / 1000);
    return Number.isSafeInteger(data.exp) && Number.isSafeInteger(data.iat) && data.exp > epoch && data.iat <= epoch + 60
      && data.exp - data.iat <= NATIVE_CODE_SECONDS && typeof data.e === "string" && typeof data.ac === "string" ? data : null;
  } catch {
    return null;
  }
}
async function issueTokens(config, email, authTime, epoch) {
  const refreshExp = Math.min(epoch + NATIVE_REFRESH_SECONDS, authTime + NATIVE_MAX_SECONDS);
  const base = { v: 1, e: email, g: config.generation, at: authTime, iat: epoch };
  return {
    token_type: "Bearer",
    access_token: await seal(config, "native-access", { ...base, exp: epoch + NATIVE_ACCESS_SECONDS }, NATIVE_LABEL),
    expires_in: NATIVE_ACCESS_SECONDS,
    refresh_token: await seal(config, "native-refresh", { ...base, exp: refreshExp }, NATIVE_LABEL),
    refresh_expires_in: refreshExp - epoch,
    account: email
  };
}
const nativeError = (status, error) => ({ status, body: { error } });
/**
 * Intercambio de la app: `authorization_code` (código + code_verifier) o `refresh_token` (rotación,
 * ventana deslizante de 30 días y máximo absoluto de 90 desde el inicio de sesión). Cada intercambio
 * vuelve a comprobar que el correo sigue autorizado. Devuelve { status, body }.
 */
export async function nativeToken(body, config, now = Date.now()) {
  if (!config.generation) return nativeError(503, "unavailable");
  if (!body || typeof body !== "object" || Array.isArray(body)) return nativeError(400, "invalid_request");
  const epoch = Math.floor(now / 1000);
  if (body.grant_type === "authorization_code") {
    if (Object.keys(body).length !== 3 || typeof body.code !== "string" || typeof body.code_verifier !== "string"
      || !VERIFIER.test(body.code_verifier)) return nativeError(400, "invalid_request");
    const data = await openCode(config, body.code, now);
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(body.code_verifier))));
    if (!data || data.ac !== challenge || data.g !== config.generation) return nativeError(400, "invalid_grant");
    if (!config.emails.has(data.e)) return nativeError(403, "access_denied");
    return { status: 200, body: await issueTokens(config, data.e, epoch, epoch) };
  }
  if (body.grant_type === "refresh_token") {
    if (Object.keys(body).length !== 2 || typeof body.refresh_token !== "string") return nativeError(400, "invalid_request");
    const data = await unseal(config, "native-refresh", body.refresh_token, now, NATIVE_LABEL);
    if (!data || data.v !== 1 || data.g !== config.generation || !Number.isSafeInteger(data.at) || data.at > epoch + 60
      || data.exp > data.at + NATIVE_MAX_SECONDS || typeof data.e !== "string") return nativeError(400, "invalid_grant");
    if (!config.emails.has(data.e)) return nativeError(403, "access_denied");
    return { status: 200, body: await issueTokens(config, data.e, data.at, epoch) };
  }
  return nativeError(400, "unsupported_grant_type");
}
/** Token Bearer de la app: "valid", "invalid" (ausente, alterado o caducado) o "forbidden" (correo ya no autorizado). */
export async function verifyBearer(request, config, now = Date.now()) {
  const header = request.headers.get("Authorization");
  if (!config?.generation || typeof header !== "string" || header.length > MAX_COOKIE + 7 || !header.startsWith("Bearer ")) return "invalid";
  const data = await unseal(config, "native-access", header.slice(7), now, NATIVE_LABEL);
  if (!data || data.v !== 1 || data.g !== config.generation || data.exp - data.iat > NATIVE_ACCESS_SECONDS || typeof data.e !== "string") return "invalid";
  return config.emails.has(data.e) ? "valid" : "forbidden";
}
