import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createWorker } from "./worker.mjs";
import { validateBatch, batchProblem, earliestDay, parseRange, AUTOMATIC_METRICS, METRICS, RECEIPT_DAYS } from "./contract.mjs";
import { accessConfig, verifyAccess } from "./access.mjs";
import { ingest, readStats, purge, MAX_DAILY_EVENTS, IngestCapacityError, budgetLimits, minReports } from "./database.mjs";
import { classifyAsset, summarize, fetchGithubDownloads, refreshGithub, readGithubCache, githubForStats, githubFields, githubRefreshDue, GITHUB_REFRESH_MS, GITHUB_STALE_MS } from "./github.mjs";

const NOW = Date.parse("2026-11-28T12:00:00Z");
const DAY = "2026-11-28";
const ISSUER = "https://duovra-test.cloudflareaccess.com";
const AUD = "a".repeat(64);
const EMAIL = "synthetic@example.invalid";
const envConfig = { ACCESS_ISSUER: ISSUER, ACCESS_AUDIENCE: AUD, ACCESS_EMAIL_ALLOWLIST: EMAIL, ANALYTICS_ORIGIN:"https://synthetic.invalid" };
const RANGE = { from: DAY, to: DAY, version: "all" };
// Lote sintético de una instalación: activa el día y el mes, con dos aperturas y CPU en histograma.
const base = (scope = "automatic") => ({
  schema: 2, batchId: crypto.randomUUID(), version: "1.0.12", scope,
  events: scope === "automatic" ? [
    { day: DAY, metric: "active_installations", key: "day", value: 1 },
    { day: DAY, metric: "active_installations", key: "month", value: 1 },
    { day: DAY, metric: "opens", key: "total", value: 2 },
    { day: DAY, metric: "startup_ms", key: "total", counts: [0,0,1,0,0,0,0,0,0] }
  ] : [
    { day: DAY, metric: "cpu_percent", key: "backend", counts: [0,0,0,0,2,0,0,0,0] },
    { day: DAY, metric: "errors", key: "internal", value: 1 }
  ]
});
const MIGRATIONS = ["0001_initial.sql", "0002_anonymous_aggregates.sql", "0003_github_downloads.sql"];
function dbFixture(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const m of MIGRATIONS) sql.exec(readFileSync(new URL("./migrations/" + m, import.meta.url), "utf8"));
  // Adapter sin mocks de SQL: ejecuta las consultas reales de producción en SQLite.
  const db = {
    prepare(query) {
      return { bind(...args) { return { query, args }; } };
    },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const result = statements.map(({ query, args }) => {
          const stmt = sql.prepare(query);
          if (/^SELECT\b/i.test(query.trim())) return { success: true, results: stmt.all(...args).map(row => ({ ...row })) };
          stmt.run(...args);
          return { success: true, results: [] };
        });
        sql.exec("COMMIT");
        return result;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    }
  };
  return { db, sql };
}
const count = (sql, table) => sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const allow = { limit: async () => ({ success: true }) };
const deny = { limit: async () => ({ success: false }) };
const ip = { "CF-Connecting-IP": "192.0.2.1" };
const cryptoKeys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...await crypto.subtle.exportKey("jwk", cryptoKeys.publicKey), kid: "synthetic", alg: "RS256", use: "sig" };
const enc = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
async function jwt(overrides = {}, head = {}) {
  const header = enc({ alg: "RS256", kid: jwk.kid, ...head });
  const payload = enc({ iss: ISSUER, aud: [AUD], email: EMAIL, exp: NOW / 1000 + 600, iat: NOW / 1000 - 1, ...overrides });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKeys.privateKey, Buffer.from(header + "." + payload));
  return header + "." + payload + "." + Buffer.from(sig).toString("base64url");
}
const certs = () => Response.json({ keys: [jwk] });
function statsRequest(token, path = "/api/v1/stats?from=" + DAY + "&to=" + DAY + "&version=all") {
  return new Request("https://synthetic.invalid" + path, { headers: { ...ip, ...(token ? { "Cf-Access-Jwt-Assertion": token } : {}) } });
}
function ingestRequest(body, headers = {}) {
  return new Request("https://synthetic.invalid/api/v1/ingest", { method: "POST",
    headers: { ...ip, "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
}

test("SQL real: tres días publican el total, con actividad diaria y mensual suprimida", async t => {
  const { db } = dbFixture(t);
  const from = "2026-11-26";
  const empty = await readStats(db, { ...RANGE, from }, NOW);
  assert.deepEqual(empty.metrics, []);
  assert.deepEqual(empty.activeSeries, []);

  for (const day of [from, "2026-11-27", DAY]) {
    const batch = base("optional");
    batch.events = [
      { day, metric: "active_installations", key: "day", value: 1 },
      { day, metric: "opens", key: "total", value: 2 },
    ];
    if (day === from) batch.events.push({ day, metric: "active_installations", key: "month", value: 1 });
    await ingest(db, batch, NOW);
  }
  const stats = await readStats(db, { ...RANGE, from }, NOW);
  assert.equal(stats.metrics.find(row => row.metric === "opens").value, 6);
  assert.ok(stats.series.every(row => row.suppressed === true && row.value === null));
  assert.equal(stats.activeInstallations, null);
  assert.equal(stats.activeSeries.length, 3);
  assert.ok(stats.activeSeries.every(row => row.value === null));
  assert.deepEqual(stats.activeMonths, [{ month: "2026-11", value: null, complete: false, suppressed: true }]);
});

test("contrato v2: campos cerrados, sin identificadores persistentes ni horas", () => {
  assert.equal(validateBatch(base(), NOW), true);
  assert.equal(validateBatch(base("optional"), NOW), true);
  for (const [mutate, reason] of [
    [b => { b.installationId = crypto.randomUUID(); }, "forbidden_field"],
    [b => { b.userId = "u"; }, "forbidden_field"], [b => { b.sessionId = "s"; }, "forbidden_field"],
    [b => { b.deviceId = "d"; }, "forbidden_field"], [b => { b.hostname = "pc"; }, "forbidden_field"],
    [b => { b.ip = "192.0.2.1"; }, "forbidden_field"], [b => { b.email = "a@b.c"; }, "forbidden_field"],
    [b => { b.events[0].hour = 12; }, "forbidden_field"], [b => { b.events[0].timestamp = NOW; }, "forbidden_field"],
    [b => { b.events[3].samples = 1; }, "forbidden_field"],
    [b => { b.prompt = "synthetic"; }, "shape"], [b => { b.events[0].path = "synthetic"; }, "event_shape"],
    [b => { delete b.schema; }, "shape"], [b => { b.schema = 1; }, "schema"], [b => { b.batchId = "synthetic"; }, "batch_id"],
    [b => { b.version = "1.0.11"; }, "version"], [b => { b.version = "1.0.14"; }, "version"], [b => { b.scope = "mixed"; }, "scope"],
    [b => { b.events = []; }, "events"], [b => { b.events = Array(101).fill(b.events[0]); }, "events"],
    [b => { b.events[0].key = "unknown"; }, "key"], [b => { b.events[0].metric = "__proto__"; }, "metric"],
    [b => { b.events[0].metric = "toString"; }, "metric"],
    [b => { b.events[0].value = -1; }, "value"], [b => { b.events[0].value = 0; }, "value"], [b => { b.events[0].value = 0.5; }, "value"],
    [b => { b.events[0].value = 1_000_000_001; }, "value"], [b => { b.events[0].value = "1"; }, "value"],
    [b => { b.events[3].value = 1; delete b.events[3].counts; }, "event_shape"],
    [b => { b.events[3].counts.pop(); }, "value"], [b => { b.events[3].counts = Array(9).fill(0); }, "value"],
    [b => { b.events[3].counts[0] = -1; }, "value"], [b => { b.events[3].counts[0] = 2.5; }, "value"],
    [b => { b.events[0].day = "2026-02-30"; }, "day"], [b => { b.events[0].day = "2026-11-29"; }, "day"],
    [b => { b.events[0].day = "2026-01-01"; }, "day"], [b => { b.events.push({ ...b.events[0] }); }, "duplicate"],
    // Un lote automático no puede llevar métricas opcionales.
    [b => { b.events.push({ day: DAY, metric: "errors", key: "internal", value: 1 }); }, "scope_metric"],
    [b => { b.events.push({ day: DAY, metric: "language", key: "es", value: 1 }); }, "scope_metric"]
  ]) {
    const body = base(); mutate(body);
    assert.equal(batchProblem(body, NOW), reason, mutate.toString());
    assert.equal(validateBatch(body, NOW), false);
  }
  const v1 = { batchId: crypto.randomUUID(), installationId: crypto.randomUUID(), version: "1.0.12",
    events: [{ day: DAY, hour: 12, metric: "opens", key: "total", value: 2 }] };
  assert.equal(validateBatch(v1, NOW), false, "el formato v1 con identificador de instalación se rechaza");
  const body = base(); body.events[0].day = earliestDay(NOW);
  assert.equal(validateBatch(body, NOW), true);
  // Un lote opcional admite cualquier métrica del catálogo.
  for (const metric of Object.keys(METRICS)) assert.ok(AUTOMATIC_METRICS.includes(metric) || validateBatch({ ...base("optional"),
    events: [{ day: DAY, metric, key: METRICS[metric][0], ...(["session_seconds","startup_ms","ram_mib","cpu_percent"].includes(metric) ? { counts: [1,0,0,0,0,0,0,0,0] } : { value: 1 }) }] }, NOW), metric);
});

test("versiones admitidas: la publicada (1.0.12) y la nueva (1.0.13), nada más", () => {
  for (const version of ["1.0.12", "1.0.13"]) {
    assert.equal(batchProblem({ ...base(), version }, NOW), null, version);
    assert.equal(parseRange(new URL(`https://x.invalid/?from=${DAY}&to=${DAY}&version=${version}`), NOW)?.version, version);
  }
  for (const version of ["1.0.11", "1.0.14", "1.0.13-beta", ""]) {
    assert.equal(batchProblem({ ...base(), version }, NOW), "version", version);
    assert.equal(parseRange(new URL(`https://x.invalid/?from=${DAY}&to=${DAY}&version=${version}`), NOW), null, version);
  }
});

test("rango de consulta: solo días UTC, sin granularidad horaria", () => {
  const valid = "https://synthetic.invalid/?from=" + DAY + "&to=" + DAY + "&version=all";
  assert.deepEqual(parseRange(new URL(valid), NOW), RANGE);
  assert.deepEqual(parseRange(new URL(valid.replace("&version=all", "")), NOW), RANGE);
  for (const url of [valid + "&hours=24", valid + "&offset=24", valid + "&version=all", valid + "&extra=synthetic",
    valid.replace("version=all", "version=foo"), valid.replace("from=" + DAY, "from=2026-01-01"), valid.replace("to=" + DAY, "to=2026-11-29")]) {
    assert.equal(parseRange(new URL(url), NOW), null, url);
  }
});

test("SQL real: agregación al recibir, sin filas por lote ni identificadores", async t => {
  const { db, sql } = dbFixture(t);
  const first = base();
  assert.equal(await ingest(db, first, NOW), true);
  assert.equal(await ingest(db, { ...first, events: [...first.events].reverse() }, NOW), true, "reintento idéntico reordenado");
  assert.equal(await ingest(db, { ...first, events: [{ ...first.events[0], value: 3 }] }, NOW), false, "mismo UUID, otro contenido");
  for (let i = 0; i < 3; i++) assert.equal(await ingest(db, base(), NOW), true);
  assert.equal(await ingest(db, base("optional"), NOW), true);
  assert.equal(count(sql, "analytics_receipts"), 5, "un recibo por lote aceptado");
  // Las contribuciones se funden en una fila por día, versión, categoría, métrica y clave.
  assert.equal(count(sql, "analytics_totals"), 6);
  const opens = sql.prepare("SELECT value, reports FROM analytics_totals WHERE metric='opens'").get();
  assert.deepEqual({ ...opens }, { value: 8, reports: 4 });
  const columns = [
    ...sql.prepare("PRAGMA table_info(analytics_totals)").all(), ...sql.prepare("PRAGMA table_info(analytics_receipts)").all()
  ].map(c => c.name).join(",");
  assert.doesNotMatch(columns, /(^|,)(ip|ip_address|hour|email|user_id|session_id|device_id|installation_id|hostname)(,|$)/i, "el esquema no puede guardar identificadores");
  assert.ok(!sql.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'telemetry_events' OR name LIKE 'telemetry_batches'").get(), "esquema v1 eliminado");
  const stats = await readStats(db, RANGE, NOW);
  assert.equal(stats.activeInstallations, 4, "4 instalaciones activas en el día, sin identificador");
  assert.deepEqual(stats.activeSeries, [{ day: DAY, value: 4 }]);
  assert.deepEqual(stats.activeMonths, [{ month: "2026-11", value: 4, complete: false }]);
  assert.deepEqual(stats.versions, ["1.0.12"]);
  assert.deepEqual(stats.metrics.find(m => m.metric === "startup_ms"), { metric: "startup_ms", key: "total", value: null, samples: 4, counts: [0,0,4,0,0,0,0,0,0] });
  // CPU y errores llegaron en un único lote opcional: por debajo del umbral se suprimen.
  assert.deepEqual(stats.metrics.find(m => m.metric === "cpu_percent"), { metric: "cpu_percent", key: "backend", value: null, suppressed: true });
  assert.doesNotMatch(JSON.stringify(stats), /batch|hash|nonce|receipt/i);
  const failing = base(); failing.events.push({ ...failing.events[0] });
  await assert.rejects(ingest(db, failing, NOW));
  assert.equal(count(sql, "analytics_receipts"), 5, "transacción revertida");
  assert.equal(sql.prepare("SELECT events FROM telemetry_budget WHERE day = ?").get(DAY).events, 18);
  assert.equal(sql.prepare("SELECT batches FROM telemetry_budget WHERE day = ?").get(DAY).batches, 5);
});

test("SQL real: imposible vincular lotes ni reconstruir la contribución de cada uno", async t => {
  const { db, sql } = dbFixture(t);
  const a = base(), b = base();
  a.events[2].value = 5; b.events[2].value = 7;
  await ingest(db, a, NOW); await ingest(db, b, NOW);
  const receipts = sql.prepare("SELECT * FROM analytics_receipts").all().map(r => ({ ...r }));
  assert.deepEqual(Object.keys(receipts[0]).sort(), ["batch_id", "payload_hash", "receipt_nonce", "received_day"]);
  assert.equal(sql.prepare("SELECT value FROM analytics_totals WHERE metric='opens'").get().value, 12, "solo queda la suma");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM analytics_totals WHERE value IN (5, 7)").get().n, 0);
});

test("SQL real: presupuesto global atómico, reintentos idempotentes y reinicio UTC", async t => {
  const { db, sql }=dbFixture(t);
  const first=base();
  sql.prepare("INSERT INTO telemetry_budget(day,events) VALUES (?,?)").run(DAY,MAX_DAILY_EVENTS-4);
  assert.equal(await ingest(db,first,NOW),true);
  assert.equal(await ingest(db,first,NOW),true);
  await assert.rejects(ingest(db,base(),NOW),IngestCapacityError);
  const conflict=structuredClone(first); conflict.events[2].value=3;
  assert.equal(await ingest(db,conflict,NOW),false);
  assert.equal(sql.prepare("SELECT events FROM telemetry_budget WHERE day=?").get(DAY).events,MAX_DAILY_EVENTS);
  assert.equal(count(sql,"analytics_receipts"),1);
  assert.equal(sql.prepare("SELECT value FROM analytics_totals WHERE metric='opens'").get().value,2,"el reintento no suma dos veces");
  const worker=createWorker({clock:()=>NOW});
  const env={ANALYTICS:db,ANALYTICS_ORIGIN:"https://synthetic.invalid",INGEST_ENABLED:"true",INGEST_IP_LIMIT:allow,INGEST_SERVICE_LIMIT:allow};
  const denied=await worker.fetch(ingestRequest(base()),env);
  assert.equal(denied.status,429);
  assert.equal(denied.headers.get("Retry-After"),"43200");
  assert.equal(await ingest(db,base(),NOW+86_400_000),true);
  assert.equal(sql.prepare("SELECT events FROM telemetry_budget WHERE day='2026-11-29'").get().events,4);
});

test("SQL real: peticiones concurrentes y máximo de lotes configurable", async t => {
  const { db, sql }=dbFixture(t);
  const limits=budgetLimits({MAX_DAILY_EVENTS:"10",MAX_DAILY_BATCHES:"1"});
  const first=base(), second=base();
  const results=await Promise.allSettled([ingest(db,first,NOW,limits),ingest(db,first,NOW,limits),ingest(db,second,NOW,limits)]);
  const accepted=sql.prepare("SELECT batch_id FROM analytics_receipts").all();
  assert.equal(accepted.length,1);
  const winner=accepted[0].batch_id;
  for (const [i,b] of [first,first,second].entries()) {
    if (b.batchId===winner) assert.deepEqual(results[i],{status:"fulfilled",value:true});
    else { assert.equal(results[i].status,"rejected"); assert.ok(results[i].reason instanceof IngestCapacityError); }
  }
  assert.equal(sql.prepare("SELECT value FROM analytics_totals WHERE metric='opens'").get().value,2);
  assert.equal(sql.prepare("SELECT batches FROM telemetry_budget WHERE day=?").get(DAY).batches,1);
  for(const env of [{MAX_DAILY_EVENTS:"5001"},{MAX_DAILY_BATCHES:"1001"},{MAX_DAILY_EVENTS:"0"},{MAX_DAILY_BATCHES:"1.5"}]) assert.throws(()=>budgetLimits(env));
  assert.equal(minReports({}),3);
  for(const raw of ["0","1","2","21","3.5","abc"]) assert.throws(()=>minReports({MIN_REPORTS:raw}),raw);
  assert.equal(minReports({MIN_REPORTS:"5"}),5);
});

test("SQL real: histogramas sumados, series diarias, mes natural y umbral por categoría", async t => {
  const { db } = dbFixture(t);
  const lot = (day, extra = []) => ({ ...base(), events: [
    { day, metric: "active_installations", key: "day", value: 1 },
    { day, metric: "session_seconds", key: "total", counts: [0,1,0,0,0,0,0,0,0] }, ...extra] });
  for (let i = 0; i < 3; i++) await ingest(db, lot("2026-11-27", [{ day: "2026-11-27", metric: "active_installations", key: "month", value: 1 }]), NOW);
  for (let i = 0; i < 4; i++) await ingest(db, lot(DAY, i === 0 ? [{ day: DAY, metric: "models", key: "claude_opus", value: 9 }] : []), NOW);
  const stats = await readStats(db, { from: "2026-11-01", to: DAY, version: "all" }, NOW);
  assert.deepEqual(stats.activeSeries, [{ day: "2026-11-27", value: 3 }, { day: DAY, value: 4 }]);
  assert.equal(stats.activeInstallations, 3.5, "media diaria: nunca la suma de días");
  assert.deepEqual(stats.activeMonths, [{ month: "2026-11", value: 3, complete: true }], "mes en curso cubierto desde el día 1 hasta hoy");
  const partial = await readStats(db, { from: "2026-11-02", to: DAY, version: "all" }, NOW);
  assert.equal(partial.activeMonths[0].complete, false, "el mes solo es completo si el periodo lo cubre desde su primer día");
  assert.deepEqual(stats.metrics.find(m => m.metric === "session_seconds").counts, [0,7,0,0,0,0,0,0,0]);
  assert.equal(stats.metrics.find(m => m.metric === "models").suppressed, true, "una categoría aportada por un solo lote no se publica");
  assert.ok(stats.series.every(e => !("hour" in e)));
  const full = await readStats(db, { from: "2026-11-01", to: "2026-11-30", version: "all" }, Date.parse("2026-11-30T12:00:00Z"));
  assert.equal(full.activeMonths[0].complete, true);
  const low = await readStats(db, { from: "2026-11-27", to: "2026-11-27", version: "1.0.12" }, NOW, { threshold: 4 });
  assert.deepEqual(low.activeSeries, [{ day: "2026-11-27", value: null }]);
  assert.deepEqual(low.versions, [], "una versión con pocos lotes no se ofrece como filtro");
});

test("SQL real: retención de totales y recibos; sin filas antiguas en estadísticas", async t => {
  const { db, sql } = dbFixture(t);
  const old = Date.parse("2026-09-01T12:00:00Z");
  const b = base(); b.events.forEach(e => { e.day = "2026-09-01"; });
  for (let i = 0; i < 3; i++) await ingest(db, { ...b, batchId: crypto.randomUUID() }, old);
  for (let i = 0; i < 3; i++) await ingest(db, base(), NOW);
  const oldRange = { from: "2026-09-01", to: "2026-09-01", version: "all" };
  assert.deepEqual((await readStats(db, oldRange, NOW)).metrics, []);
  assert.equal((await readStats(db, oldRange, NOW)).activeInstallations, null);
  await purge(db, NOW);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM analytics_totals WHERE day < ?").get(earliestDay(NOW)).n, 0);
  assert.equal(count(sql, "analytics_receipts"), 3, "los recibos antiguos se purgan");
  await purge(db, NOW + (RECEIPT_DAYS + 1) * 86_400_000);
  assert.equal(count(sql, "analytics_receipts"), 0, `los recibos se conservan como máximo ${RECEIPT_DAYS} días`);
  assert.equal((await readStats(db, RANGE, NOW)).activeInstallations, 3);
});

test("HTTP: ingest desactivado por defecto, límites, validación, idempotencia, no cache", async t => {
  const { db } = dbFixture(t);
  const worker = createWorker({ clock: () => NOW });
  const env = { ...envConfig, ANALYTICS: db, INGEST_ENABLED: "true", INGEST_IP_LIMIT: allow, INGEST_SERVICE_LIMIT: allow };
  const b = base();
  assert.equal((await worker.fetch(ingestRequest(b), { ...env, INGEST_ENABLED: "false" })).status, 503);
  assert.equal((await worker.fetch(ingestRequest(b), { ...env, INGEST_IP_LIMIT: deny })).status, 429);
  assert.equal((await worker.fetch(ingestRequest(b), { ...env, INGEST_SERVICE_LIMIT: deny })).status, 429);
  assert.equal((await worker.fetch(ingestRequest(b, { "Content-Type": "text/plain" }), env)).status, 415);
  assert.equal((await worker.fetch(ingestRequest(" ".repeat(32_769)), env)).status, 400);
  assert.equal((await worker.fetch(ingestRequest(b, { "Content-Length": "32769" }), env)).status, 413);
  assert.equal((await worker.fetch(ingestRequest({ ...b, text: "synthetic" }), env)).status, 400);
  assert.equal((await worker.fetch(ingestRequest({ ...b, installationId: crypto.randomUUID() }), env)).status, 400);
  assert.equal((await worker.fetch(ingestRequest(JSON.stringify(b).replace('"value":2','"value":999,"value":2')),env)).status,400);
  assert.equal((await worker.fetch(ingestRequest(JSON.stringify(b).replace('"value":2','"val\\u0075e":999,"value":2')),env)).status,400);
  const response = await worker.fetch(ingestRequest(b), env);
  assert.equal(response.status, 202);
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(await response.json(), { accepted: true });
  assert.equal((await worker.fetch(ingestRequest(b), env)).status, 202);
  assert.equal((await worker.fetch(ingestRequest({ ...b, events: [{ ...b.events[0], value: 5 }] }), env)).status, 409);
  // La IP solo es clave del limitador: no llega a D1.
  const stored = JSON.stringify((await db.batch([db.prepare("SELECT * FROM analytics_totals").bind(), db.prepare("SELECT * FROM analytics_receipts").bind()])).map(r => r.results));
  assert.doesNotMatch(stored, /192\.0\.2\.1/);
});

test("HTTP: stats y todos los assets requieren JWT válido, sin identificadores ni caché", async t => {
  const { db } = dbFixture(t);
  for (let i = 0; i < 3; i++) { await ingest(db, base(), NOW); await ingest(db, base("optional"), NOW); }
  let served = 0, githubCalls = 0;
  const worker = createWorker({ clock: () => NOW, fetcher: async url => {
    if (new URL(url).origin === ISSUER) return certs();
    githubCalls++;
    assert.match(url, /^https:\/\/api\.github\.com\/repos\/yagues1\/duovra\/releases\?/);
    return Response.json([{ draft: false, tag_name: "v1.0.12", assets: [{ id: 1, name: "Duovra-1.0.12-windows-x64-setup.exe", download_count: 7 }, { id: 2, name: "latest.json", download_count: 40 }] }]);
  } });
  const env = { ...envConfig, ANALYTICS: db, STATS_LIMIT: allow, ASSET_LIMIT: allow,
    ASSETS: { fetch: async () => { served++; return new Response("synthetic", { headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=3600" } }); } } };
  for (const path of ["/", "/index.html", "/manifest.webmanifest", "/sw.js", "/assets/app.js"]) {
    assert.equal((await worker.fetch(statsRequest(undefined, path), env)).status, 403);
  }
  assert.equal(served, 0);
  assert.equal((await worker.fetch(statsRequest(), env)).status, 403);
  assert.equal(githubCalls, 0);
  const token = await jwt();
  const alternate=new Request("https://alternate.invalid/api/v1/stats?from="+DAY+"&to="+DAY,{headers:{...ip,"Cf-Access-Jwt-Assertion":token}});
  assert.equal((await worker.fetch(alternate,env)).status,403);
  assert.equal((await worker.fetch(statsRequest(token),{...env,ANALYTICS_ORIGIN:""})).status,503);
  assert.equal((await worker.fetch(statsRequest(token),{...env,ANALYTICS_ORIGIN:"https://preview.workers.dev"})).status,503);
  const res = await worker.fetch(statsRequest(token), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Cache-Control"), /no-store/);
  const data = await res.json();
  assert.equal(data.activeInstallations, 3);
  assert.deepEqual(data.activeSeries,[{day:DAY,value:3}]);
  assert.equal(data.threshold, 3);
  assert.equal(data.githubDownloads, 7);
  assert.equal(data.retention.liveDays, 82);
  const cpu = data.series.find(row => row.metric === "cpu_percent");
  assert.equal(cpu.samples, 6);
  assert.equal(cpu.value, null);
  assert.deepEqual(cpu.counts,[0,0,0,0,6,0,0,0,0]);
  assert.equal((await worker.fetch(statsRequest(token,"/api/v1/stats?from=2026-11-27&to="+DAY+"&hours=24"),env)).status,400,"sin consulta horaria");
  assert.doesNotMatch(JSON.stringify(data), /installation_id|installationId|batch_id|batchId|payload_hash|receipt|synthetic@example|192\.0\.2\.1/);
  const asset = await worker.fetch(statsRequest(token, "/assets/app.js"), env);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("Cache-Control"), /no-store/);
  assert.equal(asset.headers.get("Content-Type"), "text/html");
  assert.equal(served, 1);
  assert.equal((await worker.fetch(statsRequest(token), { ...env, STATS_LIMIT: deny })).status, 429);
  assert.equal((await worker.fetch(statsRequest(token), { ...env, MIN_REPORTS: "1" })).status, 503, "el umbral no se puede bajar de 3");
});

test("JWT criptográfico: issuer, audiencia, expiración, correo, firma y clave", async () => {
  const config = accessConfig(envConfig);
  assert.ok(config);
  assert.equal(accessConfig({ ...envConfig, ACCESS_ISSUER: "https://synthetic.invalid" }), null);
  const verify = async token => verifyAccess(statsRequest(token), config, { now: NOW, fetcher: async url => {
    assert.equal(url, ISSUER + "/cdn-cgi/access/certs");
    return certs();
  } });
  assert.equal(await verify(await jwt()), true);
  for (const claims of [{ iss: "https://wrong.cloudflareaccess.com" }, { aud: ["b".repeat(64)] }, { exp: NOW / 1000 },
    { nbf: NOW / 1000 + 1 }, { email: "other@example.invalid" }, { email: null }]) {
    assert.equal(await verify(await jwt(claims)), false);
  }
  assert.equal(await verify(await jwt({}, { alg: "none" })), false);
  assert.equal(await verify(await jwt({}, { kid: "other" })), false);
  const token = await jwt(); const parts = token.split(".");
  const sig = Buffer.from(parts[2], "base64url"); sig[0] ^= 1;
  assert.equal(await verify(parts[0] + "." + parts[1] + "." + sig.toString("base64url")), false);
  assert.equal(await verify(undefined), false);
  assert.equal(await verifyAccess(statsRequest(token), config, { now: NOW, fetcher: async () => { throw new Error("offline"); } }), false);
});

const noSleep = async () => {};
const ghRelease = (tag, assets, extra = {}) => ({ draft: false, prerelease: false, tag_name: tag, assets, ...extra });
const ghAsset = (id, name, n) => ({ id, name, download_count: n });
const REAL_NAMES = [
  ["Duovra-1.0.12-windows-x64-setup.exe", "installer"], ["Duovra-1.0.12-windows-x64-portable.zip", "portable"],
  ["Duovra_0.3.1_x64-setup.exe", "installer"], ["Duovra-1.0.12-windows-x64-setup.exe.sig", null], ["SHA256SUMS.txt", null],
  ["build.json", null], ["latest.json", null], ["Source code (zip)", null], ["duovra-1.0.12.tar.gz", null],
  ["Duovra-1.0.12-windows-x64-setup.exe.zip", null], ["Duovra-1.0.12-windows-arm64-setup.exe", null], [undefined, null]
];

test("GitHub: solo se cuentan instaladores y portátiles; auxiliares, firmas y metadatos no", () => {
  for (const [name, kind] of REAL_NAMES) assert.equal(classifyAsset(name), kind, String(name));
  const summary = summarize([
    ghRelease("v1.0.12", [ghAsset(1, "Duovra-1.0.12-windows-x64-setup.exe", 7), ghAsset(2, "Duovra-1.0.12-windows-x64-portable.zip", 6),
      ghAsset(3, "Duovra-1.0.12-windows-x64-setup.exe.sig", 3), ghAsset(4, "latest.json", 15), ghAsset(5, "SHA256SUMS.txt", 3), ghAsset(6, "build.json", 3)]),
    ghRelease("v1.0.9", [ghAsset(7, "Duovra-1.0.9-windows-x64-setup.exe", 13)]),
    ghRelease("v0.3.1", [ghAsset(8, "Duovra_0.3.1_x64-setup.exe", 10), ghAsset(9, "latest.json", 28)]),
    ghRelease("v2.0.0", [ghAsset(10, "Duovra-2.0.0-windows-x64-setup.exe", 99)], { draft: true })
  ]);
  assert.deepEqual(summary, { total: 36, installers: 30, portables: 6, versions: [
    { version: "1.0.12", installers: 7, portables: 6 }, { version: "1.0.9", installers: 13, portables: 0 }, { version: "0.3.1", installers: 10, portables: 0 }] });
  assert.throws(() => summarize([ghRelease("v1.0.0", [ghAsset(1, "a", 1), ghAsset(1, "b", 1)])]), /invalid asset/);
  assert.throws(() => summarize([ghRelease("v1.0.0", [ghAsset(1, "a", -1)])]), /invalid asset/);
});

test("GitHub: paginación, token solo en la cabecera, reintento controlado y límites", async () => {
  const pages = [], seen = [];
  const fetcher = async (url, init) => {
    seen.push(init.headers.Authorization);
    const page = Number(new URL(url).searchParams.get("page"));
    pages.push(page);
    const releases = Array.from({ length: page === 1 ? 100 : 1 }, (_, i) => ghRelease("v1.0." + (page * 100 + i), [ghAsset(page * 1000 + i, "Duovra-1.0." + (page * 100 + i) + "-windows-x64-setup.exe", 1)]));
    return Response.json(releases, { headers: page === 1 ? { Link: "<https://api.github.com/x?page=2>; rel=\"next\"" } : {} });
  };
  const ok = await fetchGithubDownloads({ fetcher, token: "synthetic-token", now: NOW, sleep: noSleep });
  assert.equal(ok.ok, true);
  assert.deepEqual(pages, [1, 2]);
  assert.equal(ok.summary.total, 101);
  assert.ok(seen.every(h => h === "Bearer synthetic-token"));
  // 5xx: un reintento; el segundo intento correcto vale.
  let calls = 0;
  const flaky = await fetchGithubDownloads({ now: NOW, sleep: noSleep, fetcher: async () => ++calls === 1 ? new Response("", { status: 502 }) : Response.json([]) });
  assert.equal(flaky.ok, true); assert.equal(calls, 2);
  // Límite de peticiones: sin reintento, respeta el reinicio indicado (acotado a [15 min, 6 h]).
  calls = 0;
  const limited = await fetchGithubDownloads({ now: NOW, sleep: noSleep, fetcher: async () => { calls++; return new Response("", { status: 403, headers: { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": String(NOW / 1000 + 3600) } }); } });
  assert.deepEqual(limited, { ok: false, error: "rate_limited", retryAt: NOW + 3_600_000 }); assert.equal(calls, 1);
  assert.equal((await fetchGithubDownloads({ now: NOW, sleep: noSleep, fetcher: async () => new Response("", { status: 429, headers: { "Retry-After": "5" } }) })).retryAt, NOW + 15 * 60_000);
  // Red caída dos veces o JSON incoherente: no disponible, nunca cero.
  assert.equal((await fetchGithubDownloads({ now: NOW, sleep: noSleep, fetcher: async () => { throw new TypeError("offline"); } })).ok, false);
  assert.equal((await fetchGithubDownloads({ now: NOW, sleep: noSleep, fetcher: async () => Response.json({ message: "x" }) })).ok, false);
  assert.equal((await fetchGithubDownloads({ now: NOW, sleep: noSleep, fetcher: async () => Response.json([ghRelease("v1.0.0", [ghAsset(1, "a", 1), ghAsset(1, "a", 1)])]) })).ok, false);
});

test("GitHub: caché en D1, último resultado válido conservado y antigüedad", async t => {
  const { db, sql } = dbFixture(t);
  assert.equal(await readGithubCache(db), null);
  assert.equal(githubRefreshDue(null, NOW), true);
  assert.equal(githubFields(null, NOW).github.status, "unavailable");
  assert.equal(githubFields(null, NOW).githubDownloads, null, "desconocido no es cero");
  const good = async () => Response.json([ghRelease("v1.0.12", [ghAsset(1, "Duovra-1.0.12-windows-x64-setup.exe", 7), ghAsset(2, "Duovra-1.0.12-windows-x64-portable.zip", 6)])]);
  let cache = await refreshGithub(db, { fetcher: good, now: NOW, sleep: noSleep });
  assert.equal(cache.summary.total, 13);
  assert.equal(githubFields(cache, NOW).github.status, "fresh");
  assert.equal(githubRefreshDue(cache, NOW + GITHUB_REFRESH_MS - 1), false);
  assert.equal(githubRefreshDue(cache, NOW + GITHUB_REFRESH_MS), true);
  // GitHub limita: se conserva el último resultado y su fecha; no se reintenta antes del reinicio.
  const later = NOW + GITHUB_REFRESH_MS;
  cache = await refreshGithub(db, { fetcher: async () => new Response("", { status: 403, headers: { "X-RateLimit-Reset": String(later / 1000 + 7200) } }), now: later, sleep: noSleep });
  assert.equal(cache.summary.total, 13);
  assert.equal(cache.observedAt, new Date(NOW).toISOString());
  assert.equal(cache.lastError, "rate_limited");
  assert.equal(githubRefreshDue(cache, later + GITHUB_REFRESH_MS), false, "respeta el reinicio del límite");
  assert.equal(githubRefreshDue(cache, later + 7_200_000), true);
  const fields = githubFields(cache, NOW + GITHUB_STALE_MS + 1);
  assert.equal(fields.githubDownloads, 13);
  assert.equal(fields.github.status, "stale");
  assert.equal(fields.github.lastError, "rate_limited");
  assert.equal(count(sql, "github_downloads"), 1);
  assert.doesNotMatch(JSON.stringify(sql.prepare("SELECT * FROM github_downloads").all()), /token|Bearer/i);
  // Las estadísticas solo consultan en línea si nunca hubo resultado; si lo hay, en segundo plano.
  let calls = 0; const background = [];
  const counting = async () => { calls++; return good(); };
  const stats = await githubForStats(db, { fetcher: counting, now: later + 7_200_000, background: p => background.push(p) });
  assert.equal(stats.githubDownloads, 13); assert.equal(background.length, 1);
  await Promise.all(background); assert.equal(calls, 1);
  const fresh = await githubForStats(db, { fetcher: counting, now: later + 7_200_001, background: p => background.push(p) });
  assert.equal(fresh.github.status, "fresh"); assert.equal(calls, 1, "sin consultas repetidas dentro de la hora");
  // Sin tabla (migración no aplicada): no disponible, sin romper las estadísticas.
  const broken = { batch: async () => { throw new Error("no such table"); }, prepare: () => ({ bind: () => ({}) }) };
  assert.equal((await githubForStats(broken, { fetcher: good, now: NOW })).githubDownloads, null);
});

test("Tarea programada: retención y GitHub solo en el panel", async t => {
  const { db } = dbFixture(t);
  let calls = 0;
  const fetcher = async () => { calls++; return Response.json([ghRelease("v1.0.12", [ghAsset(1, "Duovra-1.0.12-windows-x64-setup.exe", 7)])]); };
  const worker = createWorker({ clock: () => NOW, fetcher });
  await worker.scheduled({}, { ANALYTICS: db, ANALYTICS_ROLE: "ingest" });
  assert.equal(calls, 0, "la ingestión pública no consulta GitHub");
  await worker.scheduled({}, { ANALYTICS: db, ANALYTICS_ROLE: "dashboard" });
  assert.equal(calls, 1);
  await worker.scheduled({}, { ANALYTICS: db, ANALYTICS_ROLE: "dashboard" });
  assert.equal(calls, 1, "una vez por hora");
  assert.equal((await readGithubCache(db)).summary.total, 7);
  const failing = createWorker({ clock: () => NOW + GITHUB_REFRESH_MS, fetcher: async () => { throw new TypeError("offline"); } });
  await failing.scheduled({}, { ANALYTICS: db, ANALYTICS_ROLE: "dashboard" });
  assert.equal((await readGithubCache(db)).summary.total, 7, "conserva el último válido");
});

test("Roles separados en workers.dev: ingestión pública aislada y panel privado sin ingestión", async t => {
  const { db } = dbFixture(t);
  let served = 0;
  const worker = createWorker({ clock: () => NOW, fetcher: async url => {
    if (new URL(url).origin === ISSUER) return certs();
    return Response.json([]);
  } });
  const INGEST = "https://duovra-analytics-ingest.duovra.workers.dev", PANEL = "https://duovra-analytics.duovra.workers.dev";
  const assets = { fetch: async () => { served++; return new Response("synthetic", { headers: { "Content-Type": "text/html" } }); } };
  const ingestEnv = { ANALYTICS_ROLE: "ingest", ANALYTICS_ORIGIN: INGEST, ANALYTICS: db, INGEST_ENABLED: "true",
    INGEST_IP_LIMIT: allow, INGEST_SERVICE_LIMIT: allow, ASSETS: assets, STATS_LIMIT: allow, ASSET_LIMIT: allow, ...envConfig };
  ingestEnv.ANALYTICS_ORIGIN = INGEST;
  const panelEnv = { ...envConfig, ANALYTICS_ROLE: "dashboard", ANALYTICS_ORIGIN: PANEL, ANALYTICS: db, INGEST_ENABLED: "true",
    INGEST_IP_LIMIT: allow, INGEST_SERVICE_LIMIT: allow, STATS_LIMIT: allow, ASSET_LIMIT: allow, ASSETS: assets };
  const at = (origin, path, init = {}) => new Request(origin + path, { ...init, headers: { ...ip, ...(init.headers ?? {}) } });
  const post = (origin, body) => at(origin, "/api/v1/ingest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const token = await jwt();
  // Ingestión: acepta, deduplica y nunca expone estadísticas ni assets aunque haya JWT válido.
  const b = base();
  assert.equal((await worker.fetch(post(INGEST, b), ingestEnv)).status, 202);
  assert.equal((await worker.fetch(post(INGEST, b), ingestEnv)).status, 202);
  assert.equal((await worker.fetch(post(INGEST, b), { ...ingestEnv, INGEST_ENABLED: "false" })).status, 503);
  for (const path of ["/", "/index.html", "/sw.js", "/api/v1/stats?from=" + DAY + "&to=" + DAY, "/api/v1/other"]) {
    assert.equal((await worker.fetch(at(INGEST, path, { headers: { "Cf-Access-Jwt-Assertion": token } }), ingestEnv)).status, 404);
  }
  assert.equal(served, 0);
  // Panel: la ingestión no existe en su hostname, y todo lo demás exige JWT válido.
  assert.equal((await worker.fetch(post(PANEL, base()), panelEnv)).status, 404);
  assert.equal((await worker.fetch(at(PANEL, "/"), panelEnv)).status, 403);
  assert.equal((await worker.fetch(at(PANEL, "/api/v1/stats?from=" + DAY + "&to=" + DAY), panelEnv)).status, 403);
  assert.equal(served, 0);
  assert.equal((await worker.fetch(at(PANEL, "/", { headers: { "Cf-Access-Jwt-Assertion": token } }), panelEnv)).status, 200);
  const stats = await worker.fetch(at(PANEL, "/api/v1/stats?from=" + DAY + "&to=" + DAY, { headers: { "Cf-Access-Jwt-Assertion": token } }), panelEnv);
  assert.equal(stats.status, 200);
  assert.equal((await stats.json()).activeInstallations, null, "un único lote no supera el umbral de publicación");
  // Hostnames alternativos: URLs de versión/preview, el otro Worker o un origen distinto → 403.
  for (const other of ["https://abcd1234-duovra-analytics.duovra.workers.dev", INGEST, "https://synthetic.invalid"]) {
    assert.equal((await worker.fetch(at(other, "/", { headers: { "Cf-Access-Jwt-Assertion": token } }), panelEnv)).status, 403);
  }
  assert.equal((await worker.fetch(at(PANEL, "/api/v1/ingest", { method: "POST" }), ingestEnv)).status, 403);
  // workers.dev nunca en el modo combinado, ni roles desconocidos, ni pages.dev, ni hostnames no canónicos.
  assert.equal((await worker.fetch(at(PANEL, "/"), { ...panelEnv, ANALYTICS_ROLE: undefined })).status, 503);
  assert.equal((await worker.fetch(at(PANEL, "/"), { ...panelEnv, ANALYTICS_ROLE: "both" })).status, 503);
  assert.equal((await worker.fetch(at("https://x.pages.dev", "/"), { ...panelEnv, ANALYTICS_ORIGIN: "https://x.pages.dev" })).status, 503);
  assert.equal((await worker.fetch(at("https://a.b.c.workers.dev", "/"), { ...panelEnv, ANALYTICS_ORIGIN: "https://a.b.c.workers.dev" })).status, 503);
});
