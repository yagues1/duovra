// Régimen jurídico de Analytics para la build firmada. Fuente: services/analytics/legal-basis.json (esquema 2).
//
// Categorías por métrica:
// - external: fuente agregada externa (GitHub); no accede al equipo.
// - automatic: recopilación sin consentimiento tras el aviso informativo. Exige métrica elegible
//   (AUTOMATIC_ELIGIBLE en Rust), acreditación con evidencia y todos los requisitos generales.
// - automatic_candidate: podría ser automática, pero mientras no se acredite solo se recoge con consentimiento.
// - optional: solo con consentimiento.
//
// Requisitos generales (`requirements`): responsable identificado, acuerdo de encargado con Cloudflare,
// política publicada y autorización expresa para abrir la recopilación. Mientras falte alguno, la build
// firmada NO incrusta el endpoint de Analytics: no hay aviso, base local ni envíos (Analytics inerte).
// Cualquier incoherencia del manifiesto bloquea la build firmada.
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
export const loadLegalBasis = () => JSON.parse(read('services/analytics/legal-basis.json'));

/** Constantes del cliente Rust, para que manifiesto y binario no puedan divergir. */
export function clientContract(source = read('src-tauri/src/telemetry.rs')) {
  const list = (name) => [...(new RegExp(`const ${name}: \\[&str; \\d+\\] = \\[([^\\]]*)\\]`).exec(source)?.[1] ?? '').matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  return { metrics: list('METRICS'), eligible: list('AUTOMATIC_ELIGIBLE'), noticeRevision: Number(/const NOTICE_REVISION: i64 = (\d+);/.exec(source)?.[1]) };
}

const EXTERNAL = ['github_downloads'];
const CLIENT_CATEGORIES = ['automatic', 'automatic_candidate', 'optional'];
export const REQUIREMENTS = ['controllerIdentified', 'processorAgreement', 'privacyPolicyPublished', 'collectionAuthorized'];

/** Requisitos generales pendientes para poder recopilar cualquier estadística del cliente. */
export function pendingRequirements(basis, privacy = read('docs/privacy.md')) {
  const pending = REQUIREMENTS.filter((name) => basis.requirements?.[name] !== true);
  if (/\[PENDIENTE|\[PENDING/.test(privacy)) pending.push('privacyPolicyComplete');
  return pending;
}
/** La build firmada puede recopilar (incrustar el endpoint) solo con todos los requisitos cumplidos. */
export const collectionReady = (basis, privacy) => pendingRequirements(basis, privacy).length === 0;

/** Métricas del cliente que la build firmada recopilará automáticamente (vacío si no hay recopilación). */
export function automaticMetrics(basis, privacy) {
  if (!collectionReady(basis, privacy)) return [];
  return basis.metrics.filter((m) => m.category === 'automatic' && m.accredited === true).map((m) => m.metric);
}

/** Lista de problemas (vacía si el manifiesto es coherente y cualquier activación automática está acreditada). */
export function regimeProblems(basis, { contract = clientContract(), privacy = read('docs/privacy.md') } = {}) {
  const problems = [];
  const names = basis.metrics?.map((m) => m.metric) ?? [];
  if (basis.schema !== 2) problems.push('Esquema del manifiesto desconocido (se espera 2)');
  if (names.length !== 22 || new Set(names).size !== 22) problems.push('El manifiesto debe declarar exactamente las 22 métricas, sin repetir');
  const expected = [...EXTERNAL, ...contract.metrics];
  for (const name of expected) if (!names.includes(name)) problems.push(`Falta la métrica ${name}`);
  for (const name of names) if (!expected.includes(name)) problems.push(`Métrica desconocida ${name}`);
  if (contract.metrics.length !== 21) problems.push('El cliente debe declarar 21 métricas propias');
  if (!basis.requirements || typeof basis.requirements !== 'object') problems.push('Faltan los requisitos generales');
  else for (const name of REQUIREMENTS) if (typeof basis.requirements[name] !== 'boolean') problems.push(`Requisito ${name} sin valor booleano`);
  for (const m of basis.metrics ?? []) {
    if (EXTERNAL.includes(m.metric)) {
      if (m.category !== 'external') problems.push(`${m.metric}: debe ser una fuente externa`);
      continue;
    }
    if (!CLIENT_CATEGORIES.includes(m.category)) problems.push(`${m.metric}: categoría desconocida`);
    if (['automatic', 'automatic_candidate'].includes(m.category) && !contract.eligible.includes(m.metric))
      problems.push(`${m.metric}: no figura entre las métricas que pueden ser automáticas (AUTOMATIC_ELIGIBLE)`);
    if (m.category === 'automatic' && (m.accredited !== true || typeof m.evidence !== 'string' || m.evidence.trim().length < 20))
      problems.push(`${m.metric}: régimen automático sin base jurídica acreditada y documentada`);
    if (m.category !== 'automatic' && m.accredited === true) problems.push(`${m.metric}: acreditado sin régimen automático`);
  }
  if (basis.noticeRevision !== contract.noticeRevision) problems.push('La revisión del aviso del manifiesto no coincide con NOTICE_REVISION');
  if (basis.metrics?.some((m) => m.category === 'automatic')) {
    const pending = pendingRequirements(basis, privacy);
    if (pending.length) problems.push(`Régimen automático con requisitos pendientes: ${pending.join(', ')}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(basis.reviewedOn ?? '')) problems.push('Falta la fecha de revisión jurídica');
  }
  return problems;
}
