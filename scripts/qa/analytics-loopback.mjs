// Recepción Analytics local para QA: el Worker real (services/analytics/worker.mjs) con su SQL de
// producción sobre SQLite en memoria, escuchando solo en 127.0.0.1. No es un despliegue ni usa
// Cloudflare, cuentas ni datos reales. Ruta propia del arnés: GET /__qa/stats (no existe en el Worker).
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createWorker } from '../../services/analytics/worker.mjs';
import { readStats } from '../../services/analytics/database.mjs';
import { dayAt } from '../../services/analytics/contract.mjs';

const arg = (name, fallback) => process.argv.find((a) => a.startsWith('--' + name + '='))?.slice(name.length + 3) ?? fallback;
let failFirst = Number(arg('fail-first', '0'));
const sql = new DatabaseSync(':memory:');
for (const migration of ['0001_initial.sql', '0002_anonymous_aggregates.sql', '0003_github_downloads.sql', '0004_telemetry_v3_product_metrics.sql'])
  sql.exec(readFileSync(new URL('../../services/analytics/migrations/' + migration, import.meta.url), 'utf8'));
const db = {
  prepare(query) { return { bind(...args) { return { query, args }; } }; },
  async batch(statements) {
    sql.exec('BEGIN');
    try {
      const result = statements.map(({ query, args }) => {
        const stmt = sql.prepare(query);
        if (/^SELECT\b/i.test(query.trim())) return { success: true, results: stmt.all(...args).map((row) => ({ ...row })) };
        stmt.run(...args);
        return { success: true, results: [] };
      });
      sql.exec('COMMIT');
      return result;
    } catch (error) { sql.exec('ROLLBACK'); throw error; }
  },
};
const allow = { limit: async () => ({ success: true }) };
const env = { ANALYTICS: db, INGEST_ENABLED: 'true', INGEST_IP_LIMIT: allow, INGEST_SERVICE_LIMIT: allow,
  ACCESS_ISSUER: 'https://qa.invalid', ACCESS_AUDIENCE: 'a'.repeat(64), ACCESS_EMAIL_ALLOWLIST: 'qa@example.invalid', ANALYTICS_ORIGIN: 'https://qa.invalid' };
const worker = createWorker();
const log = [];
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  if (req.method === 'GET' && req.url === '/__qa/stats') {
    const today = dayAt();
    // Umbral 1 solo en el arnés (una única instalación sintética); producción exige al menos 3.
    const stats = await readStats(db, { from: dayAt(Date.now(), -1), to: today, version: 'all', platform: 'all', channel: 'all' }, Date.now(), { threshold: 1 });
    const count = (t) => sql.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const accepted = log.filter((e) => e.status === 202 && !e.duplicate).length;
    res.end(JSON.stringify({ stats, batches: count('analytics_receipts'), receipts: count('analytics_receipts'), accepted, totals: count('analytics_totals'), log }));
    return;
  }
  if (req.method === 'POST' && req.url === '/api/v1/ingest' && failFirst > 0) {
    failFirst--;
    log.push({ status: 503, injected: true, body: body.toString('utf8') });
    res.writeHead(503, { 'Content-Length': 0 }); res.end();
    return;
  }
  const headers = { ...req.headers, 'CF-Connecting-IP': '192.0.2.1' };
  const request = new Request('https://qa.invalid' + req.url, { method: req.method, headers, body: req.method === 'POST' ? body : undefined });
  const response = await worker.fetch(request, env);
  const text = await response.text();
  if (req.url === '/api/v1/ingest') log.push({ status: response.status, body: body.toString('utf8') });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(text);
});
server.listen(0, '127.0.0.1', () => console.log('READY ' + server.address().port));
process.stdin.on('end', () => { server.close(); process.exit(0); });
process.stdin.resume();
