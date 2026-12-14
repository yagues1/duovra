// Genera y valida la configuración PRIVADA del Worker de Analytics (services/analytics/wrangler.jsonc,
// ignorada por Git) a partir de services/analytics/wrangler.example.jsonc y de los valores reales que
// facilita el responsable. No despliega, no llama a Cloudflare y no guarda secretos (GITHUB_TOKEN se
// configura aparte con `wrangler secret put`). Reglas idénticas a las del Worker (configuredOrigin,
// accessConfig) y a las del cliente (telemetryEndpointProblem).
//
// Uso:
//   node scripts/release/analytics-config.mjs --check                 (valida el archivo privado existente)
//   node scripts/release/analytics-config.mjs --write \
//     --origin=https://analytics.<dominio> --team=<equipo> --aud=<AUD 64 hex> \
//     --email=<correo autorizado> --database-id=<UUID de D1>
//   Sin dominio propio (dos Workers en workers.dev, ver docs/production-setup-1.0.12.md):
//   node scripts/release/analytics-config.mjs --write-split --subdomain=<subdominio workers.dev> \
//     --team=<equipo> --aud=<AUD 64 hex> --email=<correo autorizado> --database-id=<UUID de D1>
//   node scripts/release/analytics-config.mjs --check-split
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { telemetryEndpointProblem } from './production-endpoints.mjs';
import { MAX_DAILY_BATCHES, MAX_DAILY_EVENTS } from '../../services/analytics/database.mjs';

const dir = new URL('../../services/analytics/', import.meta.url);
const examplePath = new URL('wrangler.example.jsonc', dir);
export const privatePath = new URL('wrangler.jsonc', dir);
export const ingestPrivatePath = new URL('wrangler.ingest.jsonc', dir);
const D1_NAMES = ['duovra-analytics', 'duovra-analytics-private'];
const REPORTS_D1 = 'f1279f8f-8bc2-4e03-8a67-137808c3efc0';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISSUER = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,62})\.cloudflareaccess\.com$/;
const WORKERS_DEV = /^[a-z0-9](?:[a-z0-9-]{0,62})\.[a-z0-9](?:[a-z0-9-]{0,62})\.workers\.dev$/;

/** JSONC → JSON (solo comentarios de línea completos, que es lo que usa la plantilla). */
export const parseJsonc = (text) => JSON.parse(text.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'));

export function buildConfig({ origin, team, aud, email, databaseId }) {
  const config = parseJsonc(readFileSync(examplePath, 'utf8'));
  const host = (() => { try { return new URL(origin).hostname; } catch { return ''; } })();
  config.routes = [{ pattern: host, custom_domain: true }];
  Object.assign(config.vars, {
    INGEST_ENABLED: 'false',
    ANALYTICS_ORIGIN: origin,
    ACCESS_ISSUER: `https://${team}.cloudflareaccess.com`,
    ACCESS_AUDIENCE: aud,
    ACCESS_EMAIL_ALLOWLIST: email,
  });
  config.d1_databases[0].database_id = databaseId;
  return config;
}

/** Problemas que impedirían un despliegue cerrado y seguro (lista vacía si es válida). */
export function configProblems(config) {
  const p = [];
  const v = config?.vars ?? {};
  if (config?.name !== 'duovra-analytics') p.push('El Worker debe llamarse duovra-analytics (separado de reportes)');
  if (config?.workers_dev !== false || config?.preview_urls !== false) p.push('workers_dev y preview_urls deben estar desactivados');
  if (config?.observability?.enabled !== false) p.push('La observabilidad debe estar desactivada (sin IP ni payloads en registros)');
  if (config?.assets?.run_worker_first !== true || config?.assets?.directory !== './dashboard/dist') p.push('Los assets deben servirse desde ./dashboard/dist con run_worker_first');
  let origin = null;
  try {
    const url = new URL(v.ANALYTICS_ORIGIN);
    if (url.protocol === 'https:' && v.ANALYTICS_ORIGIN === url.origin && !url.port && !/\.(workers|pages)\.dev$/.test(url.hostname)) origin = url;
  } catch { /* inválido */ }
  if (!origin) p.push('ANALYTICS_ORIGIN debe ser https://<subdominio propio>, sin barra final, puerto ni workers.dev/pages.dev');
  else {
    const endpoint = `${origin.origin}/api/v1/ingest`;
    const problem = telemetryEndpointProblem(endpoint);
    if (problem) p.push(`El endpoint derivado no sería válido para la build firmada: ${problem}`);
    const route = config.routes?.[0];
    if (config.routes?.length !== 1 || route?.pattern !== origin.hostname || route?.custom_domain !== true) p.push('Debe haber una única ruta custom_domain igual al host de ANALYTICS_ORIGIN');
  }
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,62})\.cloudflareaccess\.com$/.test(v.ACCESS_ISSUER ?? '')) p.push('ACCESS_ISSUER debe ser https://<equipo>.cloudflareaccess.com');
  if (!/^[a-f0-9]{64}$/.test(v.ACCESS_AUDIENCE ?? '')) p.push('ACCESS_AUDIENCE debe ser la etiqueta AUD (64 hexadecimales) de la aplicación Access del panel');
  const emails = String(v.ACCESS_EMAIL_ALLOWLIST ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (emails.length !== 1 || !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(emails[0])) p.push('ACCESS_EMAIL_ALLOWLIST debe contener exactamente un correo');
  if (v.INGEST_ENABLED !== 'false') p.push('INGEST_ENABLED debe empezar en "false" (recepción cerrada hasta la apertura autorizada)');
  if (!(Number(v.MAX_DAILY_EVENTS) > 0 && Number(v.MAX_DAILY_EVENTS) <= MAX_DAILY_EVENTS) || !(Number(v.MAX_DAILY_BATCHES) > 0 && Number(v.MAX_DAILY_BATCHES) <= MAX_DAILY_BATCHES)) p.push(`Los presupuestos diarios no pueden superar ${MAX_DAILY_EVENTS} eventos y ${MAX_DAILY_BATCHES} lotes`);
  const d1 = config?.d1_databases ?? [];
  if (d1.length !== 1 || d1[0].binding !== 'ANALYTICS' || !D1_NAMES.includes(d1[0].database_name)
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(d1[0].database_id ?? '')) p.push('D1: binding ANALYTICS, base duovra-analytics y database_id real (UUID)');
  if (d1[0]?.database_id === REPORTS_D1) p.push('D1: nunca reutilizar la base de reportes (studio-bug-reports)');
  if (JSON.stringify(config?.triggers?.crons) !== '["*/15 * * * *"]') p.push('Cron de purga */15 obligatorio');
  if ((config?.ratelimits ?? []).length !== 4) p.push('Faltan limitadores (INGEST_IP, INGEST_SERVICE, STATS, ASSET)');
  if (/token|secret|password/i.test(JSON.stringify(v))) p.push('Ningún secreto en vars: usar wrangler secret put');
  return p;
}

/**
 * Modo separado sin dominio propio: panel privado `duovra-analytics` (rol dashboard, todo su hostname
 * workers.dev tras Access, sin ingestión) e ingestión pública `duovra-analytics-ingest` (rol ingest,
 * solo POST /api/v1/ingest, sin assets ni Access). Comparten la D1; la purga la ejecuta el panel.
 */
export function buildSplitConfigs({ subdomain, team, aud, email, databaseId, googleClientId }) {
  const example = parseJsonc(readFileSync(examplePath, 'utf8'));
  const panelOrigin = `https://duovra-analytics.${subdomain}.workers.dev`;
  const ingestOrigin = `https://duovra-analytics-ingest.${subdomain}.workers.dev`;
  const d1 = [{ ...example.d1_databases[0], database_name: 'duovra-analytics', database_id: databaseId }];
  const limiters = (names) => example.ratelimits.filter((r) => names.includes(r.name));
  const panel = {
    ...example, workers_dev: true, preview_urls: false, d1_databases: d1,
    vars: { ANALYTICS_ROLE: 'dashboard', ANALYTICS_ORIGIN: panelOrigin,
      // Con googleClientId: inicio de sesión con Google en el propio Worker (sin Zero Trust). Los secretos
      // GOOGLE_CLIENT_SECRET y SESSION_SECRET se configuran con `wrangler secret put`, nunca aquí.
      ...(googleClientId ? { AUTH_MODE: 'google', GOOGLE_CLIENT_ID: googleClientId }
        : { ACCESS_ISSUER: `https://${team}.cloudflareaccess.com`, ACCESS_AUDIENCE: aud }),
      ACCESS_EMAIL_ALLOWLIST: email },
    ratelimits: limiters(['STATS_LIMIT', 'ASSET_LIMIT']),
  };
  const ingest = {
    name: 'duovra-analytics-ingest', main: example.main, compatibility_date: example.compatibility_date,
    workers_dev: true, preview_urls: false, observability: { enabled: false },
    vars: { ANALYTICS_ROLE: 'ingest', ANALYTICS_ORIGIN: ingestOrigin, INGEST_ENABLED: 'false',
      MAX_DAILY_EVENTS: example.vars.MAX_DAILY_EVENTS, MAX_DAILY_BATCHES: example.vars.MAX_DAILY_BATCHES },
    d1_databases: d1.map(({ migrations_dir, ...rest }) => rest),
    ratelimits: limiters(['INGEST_IP_LIMIT', 'INGEST_SERVICE_LIMIT']),
  };
  return { panel, ingest };
}

/**
 * Problemas del modo separado (lista vacía si ambos Workers son seguros y coherentes). La recepción debe
 * estar cerrada salvo con `open: true`, que solo se usa tras la apertura autorizada por el responsable
 * (requisitos de services/analytics/legal-basis.json cumplidos); entonces debe valer exactamente "true".
 */
export function splitProblems(panel, ingest, { open = false } = {}) {
  const p = [];
  const pv = panel?.vars ?? {}, iv = ingest?.vars ?? {};
  const host = (raw) => { try { const u = new URL(raw); return raw === u.origin && u.protocol === 'https:' && !u.port ? u.hostname : null; } catch { return null; } };
  const ph = host(pv.ANALYTICS_ORIGIN), ih = host(iv.ANALYTICS_ORIGIN);
  if (panel?.name !== 'duovra-analytics' || ingest?.name !== 'duovra-analytics-ingest') p.push('Workers: duovra-analytics (panel) y duovra-analytics-ingest (ingestión)');
  if (pv.ANALYTICS_ROLE !== 'dashboard' || iv.ANALYTICS_ROLE !== 'ingest') p.push('ANALYTICS_ROLE: dashboard en el panel e ingest en la ingestión');
  for (const [c, h, name] of [[panel, ph, 'panel'], [ingest, ih, 'ingestión']]) {
    if (!h || !WORKERS_DEV.test(h) || !h.startsWith(c?.name + '.')) p.push(`${name}: ANALYTICS_ORIGIN debe ser https://${c?.name}.<subdominio>.workers.dev`);
    if (c?.workers_dev !== true || c?.preview_urls !== false) p.push(`${name}: workers_dev activo y preview_urls desactivado (sin URLs de versión)`);
    if (c?.observability?.enabled !== false) p.push(`${name}: observabilidad desactivada`);
    if (c?.routes?.length) p.push(`${name}: sin rutas adicionales`);
    const d1 = c?.d1_databases ?? [];
    if (d1.length !== 1 || d1[0].binding !== 'ANALYTICS' || !D1_NAMES.includes(d1[0].database_name) || !UUID.test(d1[0].database_id ?? '') || d1[0].database_id === REPORTS_D1)
      p.push(`${name}: D1 ANALYTICS dedicada (nunca la de reportes)`);
    if (/token|secret|password/i.test(JSON.stringify(c?.vars ?? {}))) p.push(`${name}: ningún secreto en vars`);
  }
  if (ph && ih && ph.split('.').slice(1).join('.') !== ih.split('.').slice(1).join('.')) p.push('Ambos Workers deben estar en el mismo subdominio workers.dev');
  if (panel?.d1_databases?.[0]?.database_id !== ingest?.d1_databases?.[0]?.database_id) p.push('Ambos Workers comparten la misma D1 de Analytics');
  if (panel?.assets?.run_worker_first !== true || panel?.assets?.directory !== './dashboard/dist') p.push('panel: assets desde ./dashboard/dist con run_worker_first');
  if (ingest?.assets) p.push('ingestión: sin assets (no sirve el panel)');
  if (pv.AUTH_MODE === 'google') {
    if (!/^[0-9]{6,32}-[a-z0-9]{8,64}\.apps\.googleusercontent\.com$/.test(pv.GOOGLE_CLIENT_ID ?? '')) p.push('panel: GOOGLE_CLIENT_ID debe ser el ID de cliente OAuth web de Google');
    if ('ACCESS_ISSUER' in pv || 'ACCESS_AUDIENCE' in pv) p.push('panel: en modo Google no se mezcla la configuración de Access');
  } else {
    if (pv.AUTH_MODE !== undefined && pv.AUTH_MODE !== 'access') p.push('panel: AUTH_MODE debe ser access o google');
    if (!ISSUER.test(pv.ACCESS_ISSUER ?? '')) p.push('panel: ACCESS_ISSUER debe ser https://<equipo>.cloudflareaccess.com');
    if (!/^[a-f0-9]{64}$/.test(pv.ACCESS_AUDIENCE ?? '')) p.push('panel: ACCESS_AUDIENCE debe ser la etiqueta AUD (64 hexadecimales)');
  }
  const emails = String(pv.ACCESS_EMAIL_ALLOWLIST ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (emails.length !== 1 || !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(emails[0])) p.push('panel: ACCESS_EMAIL_ALLOWLIST debe contener exactamente un correo');
  if (Object.keys(iv).some((k) => k.startsWith('ACCESS_'))) p.push('ingestión: sin configuración de Access (no sirve datos privados)');
  if ('INGEST_ENABLED' in pv) p.push('panel: no recibe ingestión');
  if (iv.INGEST_ENABLED !== (open ? 'true' : 'false'))
    p.push(open ? 'ingestión: INGEST_ENABLED debe ser "true" tras la apertura autorizada' : 'ingestión: INGEST_ENABLED debe empezar en "false"');
  if (!(Number(iv.MAX_DAILY_EVENTS) > 0 && Number(iv.MAX_DAILY_EVENTS) <= MAX_DAILY_EVENTS) || !(Number(iv.MAX_DAILY_BATCHES) > 0 && Number(iv.MAX_DAILY_BATCHES) <= MAX_DAILY_BATCHES)) p.push(`ingestión: presupuestos ≤ ${MAX_DAILY_EVENTS} eventos y ${MAX_DAILY_BATCHES} lotes`);
  if (JSON.stringify(panel?.triggers?.crons) !== '["*/15 * * * *"]') p.push('panel: cron de purga */15 obligatorio');
  if (ingest?.triggers) p.push('ingestión: sin cron (la purga es del panel)');
  const names = (c) => (c?.ratelimits ?? []).map((r) => r.name).sort().join(',');
  if (names(panel) !== 'ASSET_LIMIT,STATS_LIMIT' || names(ingest) !== 'INGEST_IP_LIMIT,INGEST_SERVICE_LIMIT') p.push('Limitadores: STATS/ASSET en el panel e INGEST_IP/INGEST_SERVICE en la ingestión');
  if (ih) {
    const problem = telemetryEndpointProblem(`https://${ih}/api/v1/ingest`);
    if (problem) p.push(`El endpoint de ingestión no sería válido para la build firmada: ${problem}`);
  }
  return p;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
  if (process.argv.includes('--write-split')) {
    const { panel, ingest } = buildSplitConfigs({ subdomain: arg('subdomain'), team: arg('team'), aud: arg('aud'), email: arg('email'), databaseId: arg('database-id'), googleClientId: arg('google-client-id') });
    const problems = splitProblems(panel, ingest);
    if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
    writeFileSync(privatePath, JSON.stringify(panel, null, 2) + '\n');
    writeFileSync(ingestPrivatePath, JSON.stringify(ingest, null, 2) + '\n');
    console.log('Escritos wrangler.jsonc (panel) y wrangler.ingest.jsonc (ingestión), privados e ignorados por Git.');
    console.log(`TELEMETRY_ENDPOINT: ${ingest.vars.ANALYTICS_ORIGIN}/api/v1/ingest`);
  } else if (process.argv.includes('--check-split')) {
    if (!existsSync(privatePath) || !existsSync(ingestPrivatePath)) { console.error('Faltan los archivos privados: genéralos con --write-split.'); process.exit(1); }
    const open = process.argv.includes('--open');
    const problems = splitProblems(JSON.parse(readFileSync(privatePath, 'utf8')), JSON.parse(readFileSync(ingestPrivatePath, 'utf8')), { open });
    if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
    console.log(`Configuración privada de Analytics (modo separado) válida: recepción ${open ? 'abierta (autorizada)' : 'cerrada'}.`);
  } else if (process.argv.includes('--write')) {
    const config = buildConfig({ origin: arg('origin'), team: arg('team'), aud: arg('aud'), email: arg('email'), databaseId: arg('database-id') });
    const problems = configProblems(config);
    if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
    writeFileSync(privatePath, JSON.stringify(config, null, 2) + '\n');
    console.log(`Escrito ${fileURLToPath(privatePath)} (privado, ignorado por Git).`);
    console.log(`TELEMETRY_ENDPOINT para scripts/release/production-endpoints.mjs: ${config.vars.ANALYTICS_ORIGIN}/api/v1/ingest`);
  } else if (process.argv.includes('--check')) {
    if (!existsSync(privatePath)) { console.error('Falta services/analytics/wrangler.jsonc: genéralo con --write.'); process.exit(1); }
    const problems = configProblems(JSON.parse(readFileSync(privatePath, 'utf8')));
    if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
    console.log('Configuración privada de Analytics válida (recepción cerrada).');
  } else {
    console.error('Uso: --check | --write --origin=… --team=… --aud=… --email=… --database-id=…\n     --check-split [--open] | --write-split --subdomain=… (--team=… --aud=… | --google-client-id=…) --email=… --database-id=…');
    process.exit(2);
  }
}
